import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {HUB_PROTOCOL_VERSION} from "../../../js/hub/hub-capabilities.js";

const DOCS_ROOT = fileURLToPath(new URL("../../../docs/hub/", import.meta.url));

function getMarkdownFiles (dir = DOCS_ROOT) {
	return fs.readdirSync(dir, {withFileTypes: true})
		.flatMap(entry => {
			const absolute = path.join(dir, entry.name);
			if (entry.isDirectory()) return getMarkdownFiles(absolute);
			return entry.name.endsWith(".md") ? [absolute] : [];
		});
}

describe("Campaign Hub documentation contract", () => {
	const required = [
		"README.md",
		"current-system.md",
		"architecture.md",
		"domain-model.md",
		"api-reference.md",
		"realtime-protocol.md",
		"event-catalog.md",
		"data-lifecycle.md",
		"deployment.md",
		"migrations.md",
		"observability.md",
		"implementation-history.md",
		"checkpoint.md",
		"traceability.md",
		"risk-register.md",
		"testing.md",
		"ci-and-provenance.md",
		"contributing.md",
		"staging-plan.md",
		"provider-comparison.md",
		"private-v1-roadmap.md",
		"troubleshooting.md",
		"post-v1-roadmap.md",
		"runbooks/README.md",
		"runbooks/peer-source-cost-rollout.md",
		"runbooks/private-game-day.md",
	];

	it("contains and indexes every required handoff document", () => {
		const index = fs.readFileSync(path.join(DOCS_ROOT, "README.md"), "utf8");
		for (const relative of required) {
			expect(fs.existsSync(path.join(DOCS_ROOT, relative))).toBe(true);
			if (relative !== "README.md") expect(index).toContain(`(${relative})`);
		}
	});

	it("keeps ADR numbering contiguous, records status, and indexes every ADR", () => {
		const adrDir = path.join(DOCS_ROOT, "adr");
		const adrs = fs.readdirSync(adrDir).filter(name => /^\d{4}-.+\.md$/.test(name)).sort();
		expect(adrs.length).toBeGreaterThanOrEqual(9);

		const numbers = adrs.map(name => Number(name.slice(0, 4)));
		expect(numbers).toEqual(numbers.map((_, ix) => ix + 1));

		const index = fs.readFileSync(path.join(DOCS_ROOT, "README.md"), "utf8");
		for (const adr of adrs) {
			const markdown = fs.readFileSync(path.join(adrDir, adr), "utf8");
			expect(markdown).toMatch(/^Status:/m);
			expect(index).toContain(`(adr/${adr})`);
		}
	});

	it("locks the authorization-scoped projection and privacy decision", () => {
		const markdown = fs.readFileSync(
			path.join(DOCS_ROOT, "adr/0011-authorization-scoped-character-projections.md"),
			"utf8",
		);

		for (const anchor of [
			"server/src/projections.js",
			"server/src/realtime.js",
			"js/dmscreen/dmscreen-hub-controller.js",
			"Owner truth",
			"DM truth",
			"Peer profile",
			"recipient-independent",
			"character.projection.invalidated",
			"metadata-only",
			"authorization-scoped",
			"HTTP fetch",
			"editable owner Character Sheet must never",
			"payload is empty",
			"carries no projected character",
			"PROJECTION_POLICY_INVALID",
			"Implementation: Shipped.",
		]) expect(markdown).toContain(anchor);

		for (const mode of ["`share`", "`hide`", "`replace`"]) expect(markdown).toContain(mode);
		for (const preset of ["`table`", "`minimal`", "`open`", "`private`"]) expect(markdown).toContain(preset);
		for (const field of [
			"`identity`",
			"`species`",
			"`classes`",
			"`abilities`",
			"`saves`",
			"`skills`",
			"`ac`",
			"`hp`",
			"`speed`",
			"`senses`",
			"`conditions`",
			"`diseases`",
			"`exhaustion`",
			"`inventorySummary`",
			"`carrySummary`",
		]) expect(markdown).toContain(field);

		for (const boundary of [
			"**HTTP:**",
			"**WebSocket:**",
			"**Activity log:**",
			"**Party Tracker:**",
			"**Targeting:**",
			"**Inventory and carry:**",
		]) expect(markdown).toContain(boundary);
	});

	it("locks the semantic-operation identity, approval, and rebase decision", () => {
		const markdown = fs.readFileSync(
			path.join(DOCS_ROOT, "adr/0012-idempotent-semantic-character-operations.md"),
			"utf8",
		);

		for (const anchor of [
			"server/src/hub-actions.js",
			"js/hub/hub-http-character-repository.js",
			"CharacterSheet._saveCurrentCharacter()",
			"`commandId`",
			"`operationId`",
			"`eventId`",
			"`IDEMPOTENCY_KEY_REUSED`",
			"DM, co-DM, or an allowlisted",
			"internal server workflow",
			"free-authored operation kind or arguments",
			"`sourceCharacterId`",
			"`sourceEntity`",
			"`effectTemplateId`",
			"`choice`",
			"stable entity identity",
			"server, not the peer, derives",
			"actually has the source",
			"Target approval is consent",
			"`SOURCE_COST_UNSUPPORTED`",
			"No actor resource is reserved",
			"`sourceDisplaySnapshot`",
			"`targetDisplaySnapshot`",
			"`effectDisplaySnapshot`",
			"`SOURCE_OR_TARGET_UNAVAILABLE`",
			"later, distinct target-owner approval command",
			"Monster/NPC sources",
			"area/multi-target orchestration",
			"`hp.damage`",
			"`hp.heal`",
			"`condition.add`",
			"`condition.remove`",
			"`spell_slot.spend`",
			"`spell_slot.restore`",
			"R = E(B)",
			"F = E(L)",
			"diff(R, F)",
			"DM/co-DM operation",
			"source-derived peer proposal always enters `proposed`",
			"`LEASE_FENCED`",
			"`CHARACTER_CONFLICT`",
			"`CHARACTER_LIVE_CONFLICT`",
			"replay watermark",
			"revocation",
			"post-clamp effective delta",
			"bounded, non-null expiry",
			"rejection of peer-authored `kind`",
			"Implementation: The original protocol-v3 server/store/API/event substrate is implemented.",
		]) expect(markdown).toContain(anchor);
	});

	it("keeps current realtime and operator probes pinned to the runtime protocol", () => {
		const realtime = fs.readFileSync(path.join(DOCS_ROOT, "realtime-protocol.md"), "utf8");
		const connection = realtime.slice(
			realtime.indexOf("## Connection"),
			realtime.indexOf("## Initial server message"),
		);
		const authProviderRunbook = fs.readFileSync(
			path.join(DOCS_ROOT, "runbooks/auth-provider-registry.md"),
			"utf8",
		);

		expect(realtime).toContain(`> **Protocol version:** \`${HUB_PROTOCOL_VERSION}\``);
		expect(connection).toContain(`GET /ws/campaign/{campaignId}?v=${HUB_PROTOCOL_VERSION}`);
		expect(connection).toContain(`query protocol \`v=${HUB_PROTOCOL_VERSION}\``);
		expect(connection).not.toContain("?v=4");
		expect(connection).not.toContain("query protocol `v=4`");
		expect(realtime).toMatch(/Protocol 4 remains accepted for the\s+source-cost event shapes it introduced\./);
		expect(authProviderRunbook).toContain(`must advertise protocol ${HUB_PROTOCOL_VERSION},`);
		expect(authProviderRunbook).not.toContain("must advertise protocol 4,");
	});

	it("orders the r18 release-engine transition through E18 with the right fallback manifest", () => {
		const runbook = fs.readFileSync(path.join(DOCS_ROOT, "runbooks/deploy-promote.md"), "utf8");
		const section = runbook.slice(
			runbook.indexOf("## r18 release-engine transition"),
			runbook.indexOf("## Protocol-7 qualified fallback (ADR 0023)"),
		);
		const D = "d60b1a9a03d71c47306c06934e8e9d501ea92006";
		const E18 = "0efbf7c5fb8ea81f11183dc3d9a444442886e5fc";
		const R = "eaa97da2a52a56b4a2fdc1272557780263220ee0";
		expect(section.length).toBeGreaterThan(1000);
		for (const anchor of [
			D,
			E18,
			R,
			"306449e28f83603b95da1e594be06f92b014fc45",
			"hub-staging-2026-11-29-r15.2",
			"hub-staging-2026-11-30-r18",
			"hub-maintenance-2026-12-04-r18",
			"139659427afca8361a1936a6fed03d6204d587d0baf3c3234a230d6244bc6f16",
			"45d66f70296364d2508db071586d283084521e44849788bb2aba1b2f21dcc8c0",
			"892bc030642476c4930a5252d7422c9e2b0a2acc7101339c7e4bd9bd471accc1",
			"db6e5cf6d2b7a7534a89d3b3bf8f24bce3be246718d49c398f2bc9c6809549d0",
			"`protocol 7 requires a newly qualified full-workflow fallback`",
			`RELEASE hub-maintenance-2026-12-04-r18 ${E18}`,
			`RELEASE hub-staging-2026-11-30-r18 ${R} FORWARD-FIX`,
			"`active-fallback.tsv`",
			"Never override `HUB_RELEASE_EXPECTED_BRANCH`",
		]) expect(section).toContain(anchor);

		const preserveC = section.indexOf(
			"install -m 600 \"$S/recovery/qualified-fallback.json\" \"$S/recovery-c-hub-fallback-2026-11-30/qualified-fallback.json\"",
		);
		const installB = section.indexOf(
			"install -m 600 \"$S/recovery-b-hub-fallback-2026-10-30/qualified-fallback.json\" \"$S/recovery/qualified-fallback.json\"",
		);
		const maintenanceDryRun = section.indexOf("./deploy/hub/release.sh --dry-run hub-maintenance-2026-12-04-r18");
		const maintenanceRelease = section.indexOf("`./deploy/hub/release.sh hub-maintenance-2026-12-04-r18`");
		const reinstallC = section.indexOf(
			"install -m 600 \"$S/recovery-c-hub-fallback-2026-11-30/qualified-fallback.json\" \"$S/recovery/qualified-fallback.json\"",
		);
		const forwardFixDryRun = section.indexOf(
			`./deploy/hub/release.sh --dry-run --accept-forward-fix=${R} hub-staging-2026-11-30-r18`,
		);
		const forwardFixRelease = section.indexOf(`./deploy/hub/release.sh --accept-forward-fix=${R}`);
		const order = [
			preserveC,
			installB,
			maintenanceDryRun,
			maintenanceRelease,
			reinstallC,
			forwardFixDryRun,
			forwardFixRelease,
		];
		expect(order.every(index => index > -1)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);

		const releaseOrder = runbook.slice(runbook.indexOf("### r18 qualification and release order"));
		const step8 = releaseOrder.slice(releaseOrder.indexOf("8. SCHEMA-WINDOW"), releaseOrder.indexOf("\n9. "));
		expect(step8).toContain("Step 8 runs only after the\n   [r18 release-engine transition](#r18-release-engine-transition)");
	});

	it("documents the DM typed-actions disable/re-enable procedure and keeps fallbacks off", () => {
		const operations = fs.readFileSync(path.join(DOCS_ROOT, "operations.md"), "utf8");
		const switchStart = operations.indexOf("### DM typed-actions switch");
		const procedure = operations.slice(switchStart, operations.indexOf("\n## ", switchStart));
		expect(switchStart).toBeGreaterThan(-1);
		for (const anchor of [
			"HUB_DM_TYPED_ACTIONS_ENABLED=true",
			"HUB_DM_TYPED_ACTIONS_ENABLED=false",
			"$" + "{HUB_DM_TYPED_ACTIONS_ENABLED:-false}",
			"`character.dm_typed_actions.v1`",
			"**The first r19 release ran on r18's engine, which refuses `true` (done).**",
			"./deploy/hub/release.sh --allow-redeploy <r19-tag>",
			"refuses an ambient\n   `HUB_DM_TYPED_ACTIONS_ENABLED`",
			"`recovery_fallback_dm_typed_actions=false`",
			"Never use `--yes`",
		]) expect(procedure).toContain(anchor);
		expect(procedure).toContain("**Party stash stayed enabled across r19.**");
		expect(procedure.indexOf("Party stash stayed enabled across r19"))
			.toBeLessThan(procedure.indexOf("The first r19 release ran on r18's engine"));
		expect(procedure.indexOf("The first r19 release ran on r18's engine"))
			.toBeLessThan(procedure.indexOf("To disable it"));
		expect(procedure.indexOf("To disable it")).toBeLessThan(procedure.indexOf("To enable it again"));

		const runbook = fs.readFileSync(path.join(DOCS_ROOT, "runbooks/deploy-promote.md"), "utf8");
		const fallbackRow = runbook.split("\n").find(line => line.startsWith("| Qualified fallback B or C"));
		expect(fallbackRow).toContain("always exports `false`");
		expect(fallbackRow).toContain("`recovery_fallback_dm_typed_actions=false`");
		const orderStart = runbook.indexOf("### r19 release order (DM typed actions)");
		const order = runbook.slice(orderStart, runbook.indexOf("\n### ", orderStart + 1));
		expect(orderStart).toBeGreaterThan(-1);
		const releaseDryRun = order.indexOf("./deploy/hub/release.sh --dry-run hub-staging-2026-12-04-r19");
		const enableDryRun = order.indexOf("./deploy/hub/release.sh --dry-run --allow-redeploy hub-staging-2026-12-04-r19");
		const enable = order.indexOf("./deploy/hub/release.sh --allow-redeploy hub-staging-2026-12-04-r19");
		expect(order).toContain("`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` and `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true` in `.env.hub`");
		expect(order.indexOf("**Party stash stayed on.**")).toBeGreaterThan(-1);
		expect(order.indexOf("**Party stash stayed on.**")).toBeLessThan(releaseDryRun);
		expect(releaseDryRun).toBeGreaterThan(-1);
		expect(releaseDryRun).toBeLessThan(enableDryRun);
		expect(enableDryRun).toBeLessThan(enable);

		const deployment = fs.readFileSync(path.join(DOCS_ROOT, "deployment.md"), "utf8");
		expect(deployment).toContain("operations.md#dm-typed-actions-switch");
	});

	it("records r19 as deployed with DM typed actions enabled and physical acceptance outstanding", () => {
		const r19Live = "20261204T134532Z-hub-staging-2026-12-04-r19-470361";
		const enableLive = "20261205T172932Z-hub-staging-2026-12-04-r19-987473";
		const status = fs.readFileSync(path.join(DOCS_ROOT, "implementation-status.md"), "utf8");
		const currentStart = status.indexOf("### Current deployment — r19 (2026-12-04)");
		expect(currentStart).toBeGreaterThan(-1);
		const current = status.slice(currentStart, status.indexOf("\n### ", currentStart + 1));
		for (const anchor of [
			"`hub-staging-2026-12-04-r19`",
			"`5235295629b93f10af31e5570f7ba009c2d1b97e`",
			r19Live,
			enableLive,
			"`character.dm_typed_actions.v1`",
		]) expect(current).toContain(anchor);
		expect(current).toMatch(/physical DM game-day acceptance[^.]*outstanding|Outstanding[\s\S]*physical DM/);

		const operations = fs.readFileSync(path.join(DOCS_ROOT, "operations.md"), "utf8");
		const switchStart = operations.indexOf("### DM typed-actions switch");
		const procedure = operations.slice(switchStart, operations.indexOf("\n## ", switchStart));
		expect(procedure).toContain("**Status: enabled in production since 2026-12-05.**");
		expect(procedure).toContain(enableLive);

		const runbook = fs.readFileSync(path.join(DOCS_ROOT, "runbooks/deploy-promote.md"), "utf8");
		const orderStart = runbook.indexOf("### r19 release order (DM typed actions)");
		const order = runbook.slice(orderStart, runbook.indexOf("\n### ", orderStart + 1));
		expect(order).toContain("**Status: done — deployed 2026-12-04, enabled 2026-12-05.**");
		expect(order.indexOf(r19Live)).toBeGreaterThan(order.indexOf("./deploy/hub/release.sh hub-staging-2026-12-04-r19"));
		expect(order.indexOf(enableLive)).toBeGreaterThan(order.indexOf("./deploy/hub/release.sh --allow-redeploy hub-staging-2026-12-04-r19"));
		expect(order).toContain("A physical DM\ngame-day acceptance of the Counters UI is outstanding");

		for (const file of ["README.md", "roadmap.md", "staging-plan.md", "current-system.md"]) {
			const doc = fs.readFileSync(path.join(DOCS_ROOT, file), "utf8");
			expect(doc).toContain("hub-staging-2026-12-04-r19");
			expect(doc).not.toMatch(/r19 candidate|unreleased r19|local r19/);
		}
	});

	it("does not contain broken relative Markdown links", () => {
		for (const file of getMarkdownFiles()) {
			const markdown = fs.readFileSync(file, "utf8");
			for (const match of markdown.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
				const target = match[1].split("#")[0];
				if (!target || /^(?:https?:|mailto:)/i.test(target)) continue;
				expect(fs.existsSync(path.resolve(path.dirname(file), decodeURIComponent(target)))).toBe(true);
			}
		}
	});

	it("keeps session-private paths out of repository documentation", () => {
		for (const file of getMarkdownFiles()) {
			expect(fs.readFileSync(file, "utf8")).not.toContain(".copilot/session-state");
		}
	});
});
