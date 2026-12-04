import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const read = path => fs.readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const pullBackupsPath = fileURLToPath(new URL("../../../deploy/hub/pull-backups.sh", import.meta.url));

describe("Hub portable deployment contract", () => {
	const dockerfile = read("server/Dockerfile");
	const dockerignore = read("server/Dockerfile.dockerignore");
	const compose = read("compose.hub.yml");
	const publicCompose = read("compose.hub.public.yml");
	const recoveryModeCompose = read("compose.hub.recovery-mode.yml");
	const caddy = read("deploy/hub/Caddyfile");
	const publicCaddy = read("deploy/hub/Caddyfile.public");
	const staticDockerfile = read("deploy/hub/static.Dockerfile");
	const staticDockerignore = read(".dockerignore");
	const serviceWorkerBuild = read("node/build-sw.mjs");
	const opsDockerfile = read("server/ops.Dockerfile");
	const opsDockerignore = read("server/ops.Dockerfile.dockerignore");
	const opsImagePermissionSmoke = read("scripts/test-hub-ops-image-permissions.mjs");
	const roles = read("deploy/hub/init-roles.sh");
	const monitor = read("deploy/hub/monitor-host.sh");
	const pullBackups = read("deploy/hub/pull-backups.sh");
	const backupService = read("deploy/hub/systemd/thelemar-hub-backup.service");
	const backupTimer = read("deploy/hub/systemd/thelemar-hub-backup.timer");
	const maintenanceService = read("deploy/hub/systemd/thelemar-hub-maintenance.service");
	const maintenanceTimer = read("deploy/hub/systemd/thelemar-hub-maintenance.timer");
	const monitorTimer = read("deploy/hub/systemd/thelemar-hub-monitor.timer");
	const oracleOperations = read("docs/hub/runbooks/oracle-operations.md");
	const backupRestore = read("docs/hub/runbooks/backup-restore.md");

	it("builds a separate pinned non-root Node BFF image with safe health checking", () => {
		expect(dockerfile).toContain("FROM node:24.20.0-bookworm-slim@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e");
		expect(dockerfile).toContain("ARG MIN_PCRE2_VERSION=10.42-1+deb12u1");
		expect(dockerfile).toContain("ARG MIN_PERL_BASE_VERSION=5.36.0-7+deb12u4");
		expect(dockerfile).toContain("ARG MIN_APT_VERSION=2.6.2");
		expect(dockerfile).toContain("ARG MIN_PAM_VERSION=1.5.2-6+deb12u3");
		expect(dockerfile).toContain("ARG MIN_ZSTD_VERSION=1.5.4+dfsg2-5+deb12u1");
		expect(dockerfile).toContain("ARG MIN_ZLIB_VERSION=1:1.2.13.dfsg-1+deb12u1");
		expect(dockerfile).toContain("apt-get install --yes --no-install-recommends libpcre2-8-0 perl-base \\\n\t\tapt libapt-pkg6.0 libpam-modules libpam-modules-bin libpam-runtime libpam0g libzstd1 zlib1g");
		expect(dockerfile).toContain("dpkg --compare-versions \"$actual_pcre2\" ge \"$MIN_PCRE2_VERSION\"");
		expect(dockerfile).toContain("dpkg --compare-versions \"$actual_perl\" ge \"$MIN_PERL_BASE_VERSION\"");
		expect(dockerfile).toContain("for pkg in apt libapt-pkg6.0; do");
		expect(dockerfile).toContain("dpkg --compare-versions \"$actual\" ge \"$MIN_APT_VERSION\"");
		expect(dockerfile).toContain("for pkg in libpam-modules libpam-modules-bin libpam-runtime libpam0g; do");
		expect(dockerfile).toContain("dpkg --compare-versions \"$actual\" ge \"$MIN_PAM_VERSION\"");
		expect(dockerfile).toContain("dpkg --compare-versions \"$actual_zstd\" ge \"$MIN_ZSTD_VERSION\"");
		expect(dockerfile).toContain("dpkg --compare-versions \"$actual_zlib\" ge \"$MIN_ZLIB_VERSION\"");
		expect(dockerfile).not.toMatch(/libpcre2-8-0=10\.42-1\+deb12u\d+/);
		expect(dockerfile).not.toMatch(/apt-get\s+(?:dist-)?upgrade/);
		expect(dockerfile).toContain("USER 10001:10001");
		expect(dockerfile).toContain("npm ci --omit=dev --ignore-scripts");
		expect(dockerfile).toContain("--fetch-retries=5");
		expect(dockerfile).toContain("ARG NPM_REGISTRY=https://registry.npmjs.org/");
		expect(dockerfile).toContain("org.opencontainers.image.revision");
		expect(dockerfile).toContain("/api/live");
		expect(dockerfile).toContain(`CMD ["node", "server/src/index.js"]`);
	});

	it("keeps package-manager tooling and the build lockfile out of the BFF runtime", () => {
		for (const path of [
			"/usr/local/lib/node_modules",
			"/usr/local/bin/corepack",
			"/usr/local/bin/npm",
			"/usr/local/bin/npx",
			"/usr/local/bin/yarn",
			"/usr/local/bin/yarnpkg",
			"/opt/yarn-v*",
		]) expect(dockerfile).toContain(path);
		expect(dockerfile).toContain("COPY --chown=hub:hub package.json ./");
		expect(dockerfile).not.toContain("COPY --chown=hub:hub package.json package-lock.json ./");
	});

	it("limits the BFF build context to runtime files and its shared patch helper", () => {
		expect(dockerignore).toContain("!server/**");
		expect(dockerignore).toContain("!js/hub/hub-json-patch.js");
		expect(dockerignore).not.toContain("!data");
	});

	it("packages every shared browser module the server imports, transitively", () => {
		// A server module importing `../../js/...` that the image never copies boots fine in tests
		// and then crashes the container with ERR_MODULE_NOT_FOUND. Derive the list instead of
		// pinning names so a new shared helper cannot be added without being packaged.
		//
		// The walk deliberately does THREE things a naive scan does not, each of which has
		// already shipped a broken image or was one edit away from doing so:
		//
		//   1. follows DYNAMIC `await import("../../js/...")`, not just static `from "..."`.
		//      `character-derived-stats.js` reaches the Character Sheet state that way.
		//   2. follows imports TRANSITIVELY through the packaged `js/` files themselves. A
		//      packaged module is not self-contained: `charactersheet-state.js` imports the
		//      carry contract, so packaging only its direct importer is not enough.
		//   3. resolves those relative specifiers against the importing file's own directory,
		//      since inside `js/` they are siblings (`./x.js`) or cousins (`../hub/x.js`)
		//      rather than the `../../js/...` form used from `server/src`.
		const testDockerignore = read("server/test.Dockerfile.dockerignore");
		const serverDir = new URL("../../../server/src/", import.meta.url);

		const RE_STATIC = /from\s+"([^"]+)"/g;
		const RE_DYNAMIC = /\bimport\s*\(\s*"([^"]+)"\s*\)/g;

		const getSpecifiers = source => [
			...[...source.matchAll(RE_STATIC)].map(m => m[1]),
			...[...source.matchAll(RE_DYNAMIC)].map(m => m[1]),
		];

		/** Resolve a relative specifier against a repo-relative directory. */
		const resolveFrom = (fromDir, specifier) => {
			if (!specifier.startsWith(".")) return null; // bare package specifier
			const parts = `${fromDir}/${specifier}`.split("/");
			const out = [];
			for (const part of parts) {
				if (!part || part === ".") continue;
				if (part === "..") out.pop();
				else out.push(part);
			}
			return out.join("/");
		};

		const required = new Set();
		const queue = [];

		for (const file of fs.readdirSync(serverDir).filter(name => name.endsWith(".js"))) {
			for (const specifier of getSpecifiers(read(`server/src/${file}`))) {
				const resolved = resolveFrom("server/src", specifier);
				if (!resolved?.startsWith("js/")) continue;
				if (required.has(resolved)) continue;
				required.add(resolved);
				queue.push(resolved);
			}
		}

		while (queue.length) {
			const current = queue.pop();
			const dir = current.slice(0, current.lastIndexOf("/"));
			let source;
			try {
				source = read(current);
			} catch {
				continue; // a missing file is caught by the packaging assertions below
			}
			for (const specifier of getSpecifiers(source)) {
				const resolved = resolveFrom(dir, specifier);
				if (!resolved?.startsWith("js/")) continue;
				if (required.has(resolved)) continue;
				required.add(resolved);
				queue.push(resolved);
			}
		}

		expect(required.size).toBeGreaterThan(0);
		for (const specifier of required) {
			expect(dockerfile).toContain(`COPY --chown=hub:hub ${specifier} ./${specifier}`);
			expect(dockerignore).toContain(`!${specifier}`);
			expect(testDockerignore).toContain(`!${specifier}`);
		}
	});

	it("the traversal actually reaches a transitive dynamic dependency", () => {
		// Guards the guard. `character-derived-stats.js` reaches `charactersheet-state.js`
		// through a dynamic import, and that file in turn imports the carry contract — the
		// exact two-hop path that shipped an unhealthy BFF. If either link stops being
		// followed, the test above would silently pass while the image lost a module.
		expect(read("server/src/character-derived-stats.js")).toMatch(/await import\("\.\.\/\.\.\/js\/charactersheet\/charactersheet-state\.js"\)/);
		expect(read("js/charactersheet/charactersheet-state.js")).toMatch(/from "\.\.\/hub\/hub-carry-contract\.js"/);
		expect(dockerfile).toContain("COPY --chown=hub:hub js/hub/hub-carry-contract.js ./js/hub/hub-carry-contract.js");
	});

	it("keeps event snapshot enrichment inside the packaged server tree", () => {
		const memoryStore = read("server/src/memory-hub-store.js");
		const postgresStore = read("server/src/postgres-hub-store.js");
		for (const source of [memoryStore, postgresStore]) {
			expect(source).toContain("from \"./hub-event-snapshots.js\"");
			expect(source).not.toContain("../../js/hub/hub-event-presentation.js");
		}
		expect(dockerfile).toContain("COPY --chown=hub:hub server ./server");
	});

	it("orders database, migration, grants, BFF, static site, and edge services", () => {
		for (const service of ["db:", "migrate:", "grant-roles:", "bff:", "static:", "edge:"]) expect(compose).toContain(`  ${service}`);
		expect(compose).toContain("service_completed_successfully");
		expect(compose).toContain("postgres:17.6-bookworm");
		expect(compose).toContain("pg_isready -h 127.0.0.1");
		expect(compose).toContain("start_period: 30s");
		expect(compose).toContain("read_only: true");
		expect(compose).toContain("hub_runtime:");
		expect(compose).toContain("internal: true");
		expect(compose).toContain("hub-public:");
		expect(compose).toContain("hub-egress:");
		expect(compose).toContain("172.30.0.10");
		expect(compose).toMatch(/bff:[\s\S]*?networks:\n\s+- hub-private\n\s+- hub-egress[\s\S]*?static:/);
		expect(compose).toMatch(/edge:[\s\S]*?networks:\n\s+hub-private:\n\s+ipv4_address: \$\{HUB_EDGE_PRIVATE_IP:-172\.30\.0\.10\}\n\s+hub-public:/);
		expect(compose).toMatch(/HUB_TRUST_PROXY: \$\{HUB_TRUST_PROXY:-172\.30\.0\.10}/);
		expect(compose).toContain("HUB_INVITE_TOKEN_SECRET: $" + "{HUB_INVITE_TOKEN_SECRET:?Set HUB_INVITE_TOKEN_SECRET}");
		expect(compose).toContain("HUB_INVITE_TOKEN_PREVIOUS_SECRETS: $" + "{HUB_INVITE_TOKEN_PREVIOUS_SECRETS:-}");
		expect(compose).toContain("HUB_INVITE_ACCOUNT_ADMISSION_ENABLED: $" + "{HUB_INVITE_ACCOUNT_ADMISSION_ENABLED:-false}");
		expect(compose).toContain("HUB_ACCOUNT_ENTITLEMENTS_ENABLED: $" + "{HUB_ACCOUNT_ENTITLEMENTS_ENABLED:-false}");
		expect(compose).toContain("HUB_OPERATOR_ACCOUNT_IDS: $" + "{HUB_OPERATOR_ACCOUNT_IDS:-}");
		expect(compose).toContain("HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: $" + "{HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS:-}");
		expect(compose).toContain("HUB_CAMPAIGN_RULES_POLICY_ENABLED: $" + "{HUB_CAMPAIGN_RULES_POLICY_ENABLED:-false}");
		expect(compose).toContain("HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED: $" + "{HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED:-false}");
		// character.dm_typed_actions.v1 is operable from the reviewed .env.hub (default off), like the stash switch.
		expect(compose).toMatch(/^ {6}HUB_DM_TYPED_ACTIONS_ENABLED: \$\{HUB_DM_TYPED_ACTIONS_ENABLED:-false\}$/m);
		expect(compose).not.toMatch(/HUB_DM_TYPED_ACTIONS_ENABLED: "false"/);
		expect(compose).toContain("HUB_ALLOWED_OAUTH_SUBJECTS: $" + "{HUB_ALLOWED_OAUTH_SUBJECTS:-}");
		expect(compose).toContain("subnet: $" + "{HUB_PRIVATE_SUBNET:-172.30.0.0/24}");
		expect(compose).toContain("$" + "{HUB_EDGE_PORT:-8443}:8443");
	});

	it("documents default-off campaign rollout switches in the BFF environment example", () => {
		const envExample = read("server/.env.example");
		expect(envExample).toMatch(/^HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS=$/m);
		expect(envExample).toMatch(/^HUB_CAMPAIGN_RULES_POLICY_ENABLED=false$/m);
		expect(envExample).toMatch(/^HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false$/m);
	});

	it("runs every BFF-image service without package-manager tooling", () => {
		const serviceBlocks = [...compose.matchAll(/^ {2}([a-z0-9-]+):\n([\s\S]*?)(?=^ {2}[a-z0-9-]+:|^volumes:)/gm)]
			.filter(([, , block]) => block.includes("dockerfile: server/Dockerfile"));
		expect(serviceBlocks.map(([, name]) => name)).toEqual(["migrate", "grant-roles", "bff"]);
		for (const [, , block] of serviceBlocks) expect(block).not.toMatch(/\b(?:npm|npx|corepack|yarn|yarnpkg)\b/);
		expect(compose).toContain(`command: ["node", "server/scripts/migrate.mjs"]`);
		expect(compose).toContain(`command: ["node", "server/scripts/grant-roles.mjs"]`);
		expect(compose).toContain(`command: ["node", "server/scripts/maintenance.mjs"]`);
		expect(compose).toMatch(/maintenance:\n[\s\S]*?image: thelemartools-hub-bff[\s\S]*?command: \["node", "server\/scripts\/maintenance\.mjs"\]/);
		expect(compose).not.toMatch(/maintenance:\n[\s\S]*?build:[\s\S]*?command: \["node", "server\/scripts\/maintenance\.mjs"\]/);
	});

	it("keeps API, auth, WebSocket, and static traffic on one edge origin", () => {
		for (const prefix of ["/api/*", "/auth/*", "/ws/*"]) expect(caddy).toContain(`handle ${prefix}`);
		expect(caddy).toContain("reverse_proxy bff:5052");
		expect(caddy).toContain("reverse_proxy static:80");
		expect(caddy).toContain("tls internal");
		for (const config of [caddy, publicCaddy]) {
			expect(config).toContain("header Cache-Control \"public, max-age=0, must-revalidate\"");
			expect(config.indexOf("header Cache-Control")).toBeGreaterThan(config.indexOf("handle {"));
		}
	});

	it("generates production service workers inside the static image build", () => {
		expect(staticDockerfile).toContain("FROM node:24.7.0-bookworm-slim AS service-worker");
		expect(staticDockerfile).toContain("deploy/hub/static-build/package-lock.json");
		expect(staticDockerfile).toContain("npm ci --ignore-scripts");
		expect(staticDockerfile).toContain("node node/build-sw.mjs prod");
		expect(staticDockerfile).toContain("rm -rf deploy node node_modules");
		expect(staticDockerfile).toContain("FROM caddy:2.8.4-alpine");
		expect(staticDockerfile).toContain("COPY --from=service-worker /site /srv");
		expect(staticDockerfile).toContain(`"file-server"`);
		expect(compose).toContain("dockerfile: deploy/hub/static.Dockerfile");
		for (const required of [
			"!package.json",
			"!package-lock.json",
			"!node",
			"!sw-template.js",
			"!sw-injector-template.js",
			"!*.ico",
			"!deploy/hub/static-build/package-lock.json",
		]) expect(staticDockerignore).toContain(required);
		expect(serviceWorkerBuild).toContain(`"*.ico"`);
	});

	it("creates runtime and backup identities without embedding passwords", () => {
		expect(roles).toContain("CREATE ROLE hub_runtime");
		expect(roles).toContain("CREATE ROLE hub_backup");
		expect(roles).toContain("CREATE ROLE hub_operations");
		expect(roles).toContain(":'runtime_password'");
		expect(roles).not.toMatch(/PASSWORD\s+'[^']+'/);
	});

	it("provides one-shot maintenance and encrypted backup profiles", () => {
		expect(compose).toContain(`profiles: ["maintenance"]`);
		expect(compose).toContain(`profiles: ["backup"]`);
		expect(compose).toContain("server/scripts/maintenance.mjs");
		expect(compose).toContain("backup-encrypted.mjs");
		expect(backupRestore).toMatch(/--profile backup \\\n\s+run --interactive=false -T --rm --no-deps --pull never backup/);
		expect(opsDockerfile).toContain("FROM postgres:17.6-bookworm");
		expect(opsDockerfile).toContain("find /app/server/scripts -type d -exec chmod 0755 {} +");
		expect(opsDockerfile).toContain("find /app/server/scripts -type f -exec chmod 0644 {} +");
		expect(opsDockerfile).toContain("USER postgres");
		expect(opsDockerignore).toContain("!server/scripts/**");
	});

	it("admits only the required operations validator and copies matching ignore rules into the actual smoke build context", () => {
		expect(opsDockerignore.trim().split(/\r?\n/)).toEqual([
			"*",
			"!server",
			"!server/scripts",
			"!server/scripts/**",
			"!server/src",
			"!server/src/recovery-evidence.js",
		]);
		expect(opsDockerfile).toContain("COPY --chown=postgres:postgres server/src/recovery-evidence.js ./server/src/recovery-evidence.js");
		expect(opsImagePermissionSmoke).toContain(
			"fs.copyFileSync(path.join(repoRoot, \"server\", \"ops.Dockerfile\"), path.join(serverDir, \"ops.Dockerfile\"));",
		);
		expect(opsImagePermissionSmoke).toContain(
			"fs.copyFileSync(path.join(repoRoot, \"server\", \"ops.Dockerfile.dockerignore\"), path.join(serverDir, \"ops.Dockerfile.dockerignore\"));",
		);
		expect(opsImagePermissionSmoke).toContain([
			"copyRestrictiveScripts();",
			"\trun(\"docker\", [",
			"\t\t\"build\",",
			"\t\t\"--file\", path.join(tempDir, \"server\", \"ops.Dockerfile\"),",
			"\t\t\"--tag\", imageTag,",
			"\t\ttempDir,",
			"\t]);",
		].join("\n"));
	});

	it("makes Oracle backup output host-readable and safe to copy off-machine", () => {
		expect(publicCompose).toContain("HUB_BACKUP_DIR:-./.hub-backups");
		expect(publicCompose).toContain("HUB_BACKUP_UID:-1000");
		expect(pullBackups).toContain("--ignore-existing");
		expect(pullBackups).toContain("--include='hub-*.dump.enc'");
		expect(pullBackups).not.toContain("--delete");
		expect(pullBackups).toContain("-mmin -1800");
		expect(oracleOperations).toContain("Run this on a different trusted computer, not on the Oracle VM.");
		expect(oracleOperations).toContain("Never restore over the production database.");
	});

	it("reports the newest copied backup by modification time across scheduled and prerelease names", () => {
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-pull-backups-"));
		const binDir = path.join(tempDir, "bin");
		const backupDir = path.join(tempDir, "backups");
		fs.mkdirSync(binDir);
		fs.mkdirSync(backupDir);
		const rsyncPath = path.join(binDir, "rsync");
		fs.writeFileSync(rsyncPath, "#!/bin/sh\nexit 0\n");
		fs.chmodSync(rsyncPath, 0o755);

		const olderPrerelease = path.join(backupDir, "hub-prerelease-hub-staging-r7-20260911T075748Z.dump.enc");
		const newerScheduled = path.join(backupDir, "hub-20260912T092100Z.dump.enc");
		fs.writeFileSync(olderPrerelease, "HUBENC1 older");
		fs.writeFileSync(newerScheduled, "HUBENC1 newer");
		const now = Date.now() / 1000;
		fs.utimesSync(olderPrerelease, now - 120, now - 120);
		fs.utimesSync(newerScheduled, now - 60, now - 60);

		try {
			const result = spawnSync("sh", [pullBackupsPath], {
				encoding: "utf8",
				env: {
					...process.env,
					HUB_BACKUP_REMOTE: "unused.example",
					HUB_BACKUP_LOCAL_DIR: backupDir,
					PATH: `${binDir}:${process.env.PATH}`,
				},
			});
			expect(result.status).toBe(0);
			expect(result.stdout).toContain(`Latest off-machine backup: ${newerScheduled}`);
			expect(result.stdout).not.toContain(`Latest off-machine backup: ${olderPrerelease}`);
		} finally {
			fs.rmSync(tempDir, {recursive: true, force: true});
		}
	});

	it("ships persistent Oracle maintenance, backup, and monitoring timers", () => {
		for (const timer of [backupTimer, maintenanceTimer, monitorTimer]) expect(timer).toContain("Persistent=true");
		expect(recoveryModeCompose).toContain("build: !reset null");
		for (const {
			source,
			image,
			imageVariable,
			lock,
			profile,
			service,
		} of [
				{
					source: maintenanceService,
					image: "thelemartools-hub-bff",
					imageVariable: "HUB_RECOVERY_BFF_IMAGE",
					lock: "maintenance.lock",
					profile: "maintenance",
					service: "maintenance",
				},
				{
					source: backupService,
					image: "thelemartools-hub-backup",
					imageVariable: "HUB_RECOVERY_BACKUP_IMAGE",
					lock: "backup.lock",
					profile: "backup",
					service: "backup",
				},
			]) {
			expect(source).toContain("RuntimeDirectory=thelemar-hub");
			expect(source).not.toMatch(/^ExecStartPre=\/usr\/bin\/docker image inspect\b/m);
			expect(recoveryModeCompose).toContain(`image: \${${imageVariable}:-${image}}`);
			const execStart = source.match(/^ExecStart=(.+)$/m)?.[1];
			expect(execStart).toBe([
				"/usr/bin/python3 /home/ubuntu/ThelemarTools/deploy/hub/release-helper.py recovery-job-run",
				"--state /home/ubuntu/.local/state/thelemar-hub/recovery/active-fallback.tsv",
				"--env /home/ubuntu/.local/state/thelemar-hub/recovery/active-fallback.env",
				"--blocked /home/ubuntu/.local/state/thelemar-hub/recovery/active-fallback.blocked",
				"--admission-lock /run/lock/thelemar-hub-release.lock",
				`--job-lock /run/thelemar-hub/${lock}`,
				"-- /usr/bin/docker compose",
				"--project-directory /home/ubuntu/ThelemarTools",
				"--env-file .env.hub",
				"-f compose.hub.yml",
				"-f compose.hub.public.yml",
				"-f /etc/thelemar-hub/compose.hub.recovery-mode.yml",
				`--profile ${profile} run --interactive=false -T --rm --no-deps --pull never ${service}`,
			].join(" "));
			expect(execStart).not.toMatch(/\s--build(?:\s|$)/);
		}
		expect(monitor).toMatch(/curl --silent --show-error --fail --max-time 15 "\$\{base_url\}\/api\/ready"/);
		expect(monitor).toMatch(/--header "Authorization: Bearer \$\{HUB_METRICS_TOKEN\}"/);
		expect(monitor).toMatch(/--header "Origin: \$\{base_url\}"/);
		expect(monitor).toContain("openssl x509 -in \"$certificate_file\" -noout -checkend 1209600");
		for (const metric of [
			"hub_outbox_oldest_age_seconds",
			"hub_outbox_failed",
			"hub_last_maintenance_age_seconds",
			"hub_last_backup_age_seconds",
			"hub_last_restore_drill_age_seconds",
		]) expect(monitor).toContain(metric);
		expect(monitor).not.toContain("character");
	});

	it("uses a portable load-average variable and enforces the CPU threshold", () => {
		const program = "BEGIN {exit !(cpus > 0 && load_value <= cpus * 2)}";
		expect(monitor).not.toMatch(/\b-v load=/);
		expect(monitor).toContain("-v load_value=\"$load_one\"");
		expect(monitor).toContain(program);

		for (const [loadValue, cpuCount, expectedStatus] of [
			["0.10", "1", 0],
			["2.00", "1", 0],
			["2.01", "1", 1],
			["0.10", "0", 1],
		]) {
			const result = spawnSync("awk", [
				"-v", `load_value=${loadValue}`,
				"-v", `cpus=${cpuCount}`,
				program,
			]);
			expect(result.status).toBe(expectedStatus);
		}
	});

	it("keeps local secrets out of Git and the BFF image context", () => {
		const gitignore = read(".gitignore");
		expect(gitignore).toContain("**/.env.*");
		expect(dockerignore).toContain("server/.env*");
		expect(dockerignore).toContain("!server/.env*.example");
	});
});
