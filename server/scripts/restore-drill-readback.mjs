import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {isIP} from "node:net";

const fail = (code, cause) => {
	const error = new Error(code, {cause});
	error.code = code;
	throw error;
};

export const readInput = async (stream = process.stdin) => {
	const buffer = Buffer.alloc(64 * 1024);
	let bytes = 0;
	try {
		for await (const chunk of stream) {
			if (!(chunk instanceof Uint8Array)) fail("INPUT_STREAM_NOT_BYTES");
			if (chunk.byteLength > 64 * 1024 - bytes) fail("INPUT_TOO_LARGE");
			buffer.set(chunk, bytes);
			bytes += chunk.byteLength;
		}
	} catch (error) {
		if (["INPUT_TOO_LARGE", "INPUT_STREAM_NOT_BYTES"].includes(error?.code)) throw error;
		fail("INPUT_READ_FAILED", error);
	}
	let text;
	try {
		text = new TextDecoder("utf-8", {fatal: true}).decode(buffer.subarray(0, bytes));
	} catch (error) {
		fail("INVALID_INPUT_UTF8", error);
	}
	try {
		return JSON.parse(text);
	} catch {
		fail("INVALID_INPUT");
	}
};

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const isRecord = value => value != null && typeof value === "object" && !Array.isArray(value);
const canonical = value => JSON.stringify(value, (_key, current) => {
	if (!isRecord(current)) return current;
	return Object.fromEntries(Object.keys(current).sort().map(key => [key, current[key]]));
});
const hasPathAncestor = (filePath, name) => {
	for (let current = filePath; path.dirname(current) !== current; current = path.dirname(current)) {
		if (path.basename(current) === name) return true;
	}
	return false;
};
const assertStatus = (response, expected, code) => {
	if (response.status() !== expected) fail(code);
};
const readJson = async (response, code) => {
	if (!response.ok()) fail(code);
	try {
		return await response.json();
	} catch {
		fail(code);
	}
};
const getHeaders = (session, origin, idempotencyKey = crypto.randomUUID()) => ({
	origin,
	"x-csrf-token": session.csrfToken,
	"x-hub-protocol-version": "5",
	"idempotency-key": idempotencyKey,
});
const openSocket = async ({page, campaignId, origin}) => page.evaluate(({campaignId, origin}) => new Promise((resolve, reject) => {
	const url = new URL(`/ws/campaign/${encodeURIComponent(campaignId)}?v=5`, origin);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	const socket = new WebSocket(url);
	const messages = [];
	const timer = setTimeout(() => reject(new Error("WS_TIMEOUT")), 10_000);
	socket.addEventListener("message", event => {
		try {
			const message = JSON.parse(event.data);
			messages.push(message);
			window.__restoreDrillMessages = messages;
			if (message.type === "subscribed") {
				clearTimeout(timer);
				resolve({role: message.role, membershipId: message.membershipId});
			}
		} catch {
			clearTimeout(timer);
			reject(new Error("WS_INVALID_MESSAGE"));
		}
	});
	socket.addEventListener("error", () => {
		clearTimeout(timer);
		reject(new Error("WS_HANDSHAKE_FAILED"));
	});
	window.__restoreDrillSocket = socket;
}), {campaignId, origin});

const waitForEvent = async ({page, transferId}) => {
	await page.waitForFunction(id => {
		const messages = window.__restoreDrillMessages || [];
		return messages.some(message => message.type === "event"
			&& message.event?.type === "transfer.committed"
			&& message.event?.aggregateId === id);
	}, transferId, {timeout: 10_000});
	return page.evaluate(id => (window.__restoreDrillMessages || [])
		.find(message => message.type === "event"
			&& message.event?.type === "transfer.committed"
			&& message.event?.aggregateId === id), transferId);
};

const requestBoundedDenial = async ({page, url, method, headers, body}) => page.evaluate(async input => {
	const response = await fetch(input.url, {
		method: input.method,
		credentials: "same-origin",
		headers: input.headers,
		body: input.body,
	});
	const reader = response.body?.getReader();
	if (!reader) return {status: response.status, body: "", bytes: 0, truncated: false};
	const decoder = new TextDecoder();
	let text = "";
	let bytes = 0;
	let truncated = false;
	for (;;) {
		const {done, value} = await reader.read();
		if (done) break;
		bytes += value.byteLength;
		if (bytes > 2048) {
			truncated = true;
			await reader.cancel();
			break;
		}
		text += decoder.decode(value, {stream: true});
	}
	if (!truncated) text += decoder.decode();
	return {status: response.status, body: text, bytes: Math.min(bytes, 2049), truncated};
}, {url, method, headers, body});

const assertPrivateDenial = ({denial, code}) => {
	if (denial.status !== 404 || denial.truncated || denial.bytes > 2048 || Buffer.byteLength(denial.body) > 2048) fail(code);
	let body;
	try {
		body = JSON.parse(denial.body);
	} catch {
		fail(code);
	}
	if (!isRecord(body) || Object.keys(body).length !== 1 || body.error !== "CAMPAIGN_NOT_FOUND") fail(code);
};

const findInventoryItem = (inventory, entryId) => {
	if (!Array.isArray(inventory)) fail("INVENTORY_SHAPE_INVALID");
	const matches = inventory.filter(item => item?.id === entryId);
	if (matches.length !== 1) fail("INVENTORY_ITEM_CARDINALITY_INVALID");
	return matches[0];
};

const assertInventory = ({inventory, entryId, quantity}) => {
	const row = findInventoryItem(inventory, entryId);
	if (
		row.quantity !== quantity
		|| row.item?.name !== "Rations"
		|| row.item?.source !== "PHB"
	) fail("INVENTORY_ORACLE_MISMATCH");
	return row.quantity;
};

const readMetrics = async ({request, origin, metricsToken, baselineOutbox}) => {
	const response = await request.get(new URL("/api/metrics", origin).href, {
		headers: {authorization: `Bearer ${metricsToken}`},
	});
	const text = await response.text();
	if (!response.ok()) fail("METRICS_UNAVAILABLE");
	const getMetric = name => {
		const match = text.match(new RegExp(`^hub_${name}(?:\\{[^\\n]*\\})?\\s+([0-9.eE+-]+)$`, "m"));
		if (!match) fail("OUTBOX_METRIC_MISSING");
		const value = Number(match[1]);
		if (!Number.isFinite(value)) fail("OUTBOX_METRIC_INVALID");
		return value;
	};
	const pending = getMetric("outbox_pending");
	const failed = getMetric("outbox_failed");
	if (failed > baselineOutbox.failed) fail("OUTBOX_FAILURES_INCREASED");
	return {pending, failed};
};

const readFixtureOutbox = async ({pool, campaignId, transferId}) => {
	let client;
	let rows;
	try {
		client = await pool.connect();
		await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
		await client.query("SET LOCAL statement_timeout = '5s'");
		const result = await client.query(`
			SELECT outbox.status
			FROM hub.domain_events event
			JOIN hub.outbox_entries outbox
				ON outbox.campaign_id = event.campaign_id
				AND outbox.event_id = event.id
			WHERE event.campaign_id = $1::uuid
				AND event.aggregate_id = $2::uuid
				AND event.aggregate_type = 'transfer'
				AND event.event_type = 'transfer.committed'
			ORDER BY event.sequence
		`, [campaignId, transferId]);
		await client.query("COMMIT");
		rows = result.rows;
	} catch {
		if (client) await client.query("ROLLBACK").catch(() => {});
		fail("FIXTURE_OUTBOX_QUERY_FAILED");
	} finally {
		client?.release();
	}
	if (!Array.isArray(rows) || rows.length !== 1) fail("FIXTURE_OUTBOX_CARDINALITY_INVALID");
	const statuses = rows.map(row => row.status);
	if (statuses.some(status => !["pending", "publishing", "published", "failed"].includes(status))) {
		fail("FIXTURE_OUTBOX_STATUS_INVALID");
	}
	return {
		rows: statuses.length,
		published: statuses.filter(status => status === "published").length,
		pending: statuses.filter(status => status === "pending" || status === "publishing").length,
		failed: statuses.filter(status => status === "failed").length,
	};
};

const readFixtureStateDigest = async ({ownerContext, origin, campaignId, characterId}) => {
	const characterBody = await readJson(
		await ownerContext.request.get(new URL(`/api/characters/${characterId}`, origin).href, {
			headers: {"x-hub-protocol-version": "5"},
		}),
		"PRIVACY_CHARACTER_STATE_READ_FAILED",
	);
	const partyBody = await readJson(
		await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/party-inventory`, origin).href),
		"PRIVACY_PARTY_STATE_READ_FAILED",
	);
	if (
		!isRecord(characterBody.projection?.character?.data)
		|| !Array.isArray(partyBody.partyInventory?.inventory)
	) fail("PRIVACY_FIXTURE_STATE_INVALID");
	return sha256(Buffer.from(canonical({
		character: characterBody.projection.character,
		partyInventory: partyBody.partyInventory,
	})));
};

export const bffClientAddressSql = "host(activity.client_addr)";

export const readBffDatabaseRole = async ({pool, address}) => {
	let client;
	let rows;
	try {
		client = await pool.connect();
		await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
		await client.query("SET LOCAL statement_timeout = '5s'");
		const result = await client.query(`
			SELECT
				activity.usename AS current_user,
				${bffClientAddressSql} AS client_address,
				role.rolcanlogin AS can_login,
				role.rolsuper AS superuser,
				role.rolbypassrls AS bypass_rls,
				role.rolcreaterole AS create_role,
				role.rolcreatedb AS create_database,
				has_database_privilege(role.rolname, current_database(), 'CREATE') AS database_create,
				has_schema_privilege(role.rolname, 'hub', 'CREATE') AS schema_create,
				EXISTS (
					SELECT 1 FROM pg_catalog.pg_class relation
					JOIN pg_catalog.pg_namespace namespace ON namespace.oid = relation.relnamespace
					WHERE namespace.nspname = 'hub' AND relation.relkind IN ('r', 'p')
						AND relation.relowner = role.oid
				) AS owns_hub_tables,
				pg_has_role(role.rolname, 'hub_owner', 'MEMBER') AS owner_membership
			FROM pg_catalog.pg_stat_activity activity
			JOIN pg_catalog.pg_roles role ON role.rolname = activity.usename
			WHERE activity.datname = current_database()
				AND activity.backend_type = 'client backend'
				AND activity.client_addr IS NOT NULL
				AND activity.pid <> pg_backend_pid()
				AND activity.usename <> current_user
		`);
		await client.query("COMMIT");
		rows = result.rows;
	} catch {
		if (client) await client.query("ROLLBACK").catch(() => {});
		fail("BFF_DATABASE_ROLE_OBSERVATION_FAILED");
	} finally {
		client?.release();
	}
	if (
		!Array.isArray(rows)
		|| rows.length < 1
		|| rows.some(row => row.current_user !== "hub_runtime"
			|| row.client_address !== address
			|| row.can_login !== true
			|| row.superuser !== false
			|| row.bypass_rls !== false
			|| row.create_role !== false
			|| row.create_database !== false
			|| row.database_create !== false
			|| row.schema_create !== false
			|| row.owns_hub_tables !== false
			|| row.owner_membership !== false)
	) fail("BFF_DATABASE_ROLE_PRIVILEGE_MISMATCH");
	return {
		connectionCount: rows.length,
		currentUser: "hub_runtime",
		sourceAddressMatches: true,
		canLogin: true,
		superuser: false,
		bypassRls: false,
		createRole: false,
		createDatabase: false,
		databaseCreate: false,
		schemaCreate: false,
		ownsHubTables: false,
		ownerMembership: false,
	};
};

export const validateReadbackInput = input => {
	const allowedKeys = ["runId", "phase", "origin", "sessions", "metricsToken", "testSourceRoot", "bffAddress", "baselineOutbox", "auditDatabaseUrl", "toolchain"];
	if (!isRecord(input) || Object.keys(input).some(key => !allowedKeys.includes(key))) fail("INPUT_SCHEMA_INVALID");
	const expectedToolchainKeys = [
		"packageLockSha256", "playwrightVersion", "browserRevision",
		"nodeExecutablePath", "nodeExecutableSha256", "playwrightCliPath", "playwrightCliSha256",
		"browserExecutablePath", "browserExecutableSha256",
	];
	if (
		typeof input.runId !== "string"
		|| !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.runId)
		|| !["r11e", "current-d"].includes(input.phase)
		|| typeof input.origin !== "string"
		|| typeof input.metricsToken !== "string"
		|| input.metricsToken.length < 32
		|| typeof input.bffAddress !== "string"
		|| isIP(input.bffAddress) !== 4
		|| typeof input.auditDatabaseUrl !== "string"
		|| typeof input.testSourceRoot !== "string"
		|| !Array.isArray(input.sessions)
		|| input.sessions.length !== 3
		|| !isRecord(input.baselineOutbox)
		|| !Number.isSafeInteger(input.baselineOutbox.pending)
		|| !Number.isSafeInteger(input.baselineOutbox.failed)
		|| !isRecord(input.toolchain)
		|| canonical(Object.keys(input.toolchain).sort()) !== canonical(expectedToolchainKeys.sort())
		|| ["packageLockSha256", "nodeExecutableSha256", "playwrightCliSha256", "browserExecutableSha256"]
			.some(key => !/^[0-9a-f]{64}$/.test(input.toolchain[key] || ""))
		|| ["playwrightVersion", "browserRevision", "nodeExecutablePath", "playwrightCliPath", "browserExecutablePath"]
			.some(key => typeof input.toolchain[key] !== "string" || input.toolchain[key].length === 0)
	) fail("INPUT_SCHEMA_INVALID");
	let origin;
	try {
		origin = new URL(input.origin);
	} catch {
		fail("ORIGIN_NOT_ISOLATED_LOOPBACK");
	}
	if (
		origin.protocol !== "https:"
		|| !["localhost", "127.0.0.1"].includes(origin.hostname)
		|| origin.username
		|| origin.password
		|| origin.pathname !== "/"
		|| origin.search
		|| origin.hash
	) fail("ORIGIN_NOT_ISOLATED_LOOPBACK");
	let auditDatabaseUrl;
	try {
		auditDatabaseUrl = new URL(input.auditDatabaseUrl);
	} catch {
		fail("AUDIT_DATABASE_URL_INVALID");
	}
	if (
		auditDatabaseUrl.protocol !== "postgresql:"
		|| auditDatabaseUrl.hostname !== "127.0.0.1"
		|| !/^\d{1,5}$/.test(auditDatabaseUrl.port)
		|| auditDatabaseUrl.pathname !== "/hub"
		|| auditDatabaseUrl.search
		|| auditDatabaseUrl.hash
	) fail("AUDIT_DATABASE_URL_NOT_LOOPBACK");
	const roles = ["owner", "player", "outsider"];
	for (let index = 0; index < roles.length; ++index) {
		const session = input.sessions[index];
		if (
			!isRecord(session)
			|| Object.keys(session).some(key => !["role", "accountId", "cookie", "csrfToken"].includes(key))
			|| session.role !== roles[index]
			|| typeof session.accountId !== "string"
			|| !/^[0-9a-f-]{36}$/i.test(session.accountId)
			|| typeof session.cookie !== "string"
			|| !/^__Host-hub_session=[^;\r\n]{1,4096}$/.test(session.cookie)
			|| typeof session.csrfToken !== "string"
			|| session.csrfToken.length < 32
		) fail("SESSION_SET_INVALID");
	}
	if (
		new Set(input.sessions.map(session => session.accountId)).size !== roles.length
		|| new Set(input.sessions.map(session => session.cookie)).size !== roles.length
	) fail("SESSION_SET_INVALID");
	return {origin, auditDatabaseUrl};
};

export const withReadbackResources = async ({chromium, pg, browserPath, auditDatabaseUrl}, run) => {
	let browser;
	let auditPool;
	const contexts = [];
	let result;
	let mainError;
	let mainFailed = false;
	try {
		browser = await chromium.launch({headless: true, executablePath: browserPath});
		auditPool = new pg.Pool({
			connectionString: auditDatabaseUrl,
			ssl: false,
			connectionTimeoutMillis: 5000,
			query_timeout: 10000,
			statement_timeout: 10000,
			max: 1,
		});
		result = await run({browser, auditPool, contexts});
	} catch (error) {
		mainError = error;
		mainFailed = true;
	}
	const cleanupErrors = [];
	const cleanupResources = [];
	const release = async (resource, close) => {
		try {
			await close();
		} catch (error) {
			cleanupErrors.push(error);
			cleanupResources.push(resource);
		}
	};
	for (const context of contexts) await release("context", () => context.close());
	if (browser) await release("browser", () => browser.close());
	if (auditPool) await release("audit-pool", () => auditPool.end());
	if (cleanupErrors.length) {
		const cleanupError = new AggregateError(cleanupErrors, "READBACK_CLEANUP_FAILED");
		cleanupError.code = "READBACK_CLEANUP_FAILED";
		cleanupError.resources = cleanupResources;
		if (!mainFailed) throw cleanupError;
		const error = new AggregateError([mainError, cleanupError], "READBACK_FAILED_WITH_CLEANUP_ERRORS", {cause: mainError});
		error.code = "READBACK_FAILED_WITH_CLEANUP_ERRORS";
		throw error;
	}
	if (mainFailed) throw mainError;
	return result;
};

export const runReadback = async (input, externalIo = {}) => {
	if (!isRecord(externalIo) || Object.keys(externalIo).some(key => !["chromium", "pg"].includes(key))) {
		fail("READBACK_IO_ADAPTER_INVALID");
	}
	const {origin, auditDatabaseUrl} = validateReadbackInput(input);
	const sourceRoot = fs.realpathSync(input.testSourceRoot);
	const packagePath = path.join(sourceRoot, "package.json");
	if (!fs.statSync(packagePath).isFile()) fail("PLAYWRIGHT_SOURCE_UNAVAILABLE");
	let playwright;
	let pgModule;
	try {
		const require = createRequire(packagePath);
		playwright = require("@playwright/test");
		pgModule = require("pg");
	} catch {
		fail("READBACK_TOOLCHAIN_UNAVAILABLE");
	}
	const chromium = externalIo.chromium ?? playwright.chromium;
	const pg = externalIo.pg ?? pgModule;
	const toolchain = input.toolchain;
	const hashFile = filePath => sha256(fs.readFileSync(filePath));
	const nodePath = fs.realpathSync(process.execPath);
	if (nodePath !== fs.realpathSync(toolchain.nodeExecutablePath) || hashFile(nodePath) !== toolchain.nodeExecutableSha256) {
		fail("NODE_EXECUTABLE_IDENTITY_MISMATCH");
	}
	const lockPath = path.join(sourceRoot, "package-lock.json");
	if (hashFile(lockPath) !== toolchain.packageLockSha256) fail("PACKAGE_LOCK_IDENTITY_MISMATCH");
	const playwrightEntry = fs.realpathSync(createRequire(packagePath).resolve("@playwright/test"));
	let playwrightPackageRoot = path.dirname(playwrightEntry);
	let playwrightPackage;
	for (;;) {
		const candidate = path.join(playwrightPackageRoot, "package.json");
		if (fs.existsSync(candidate)) {
			const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
			if (parsed.name === "@playwright/test") {
				playwrightPackage = parsed;
				break;
			}
		}
		const parent = path.dirname(playwrightPackageRoot);
		if (parent === playwrightPackageRoot) fail("PLAYWRIGHT_PACKAGE_IDENTITY_MISMATCH");
		playwrightPackageRoot = parent;
	}
	const cliRelativePath = typeof playwrightPackage.bin === "string"
		? playwrightPackage.bin
		: playwrightPackage.bin?.playwright;
	if (typeof cliRelativePath !== "string") fail("PLAYWRIGHT_CLI_IDENTITY_MISMATCH");
	const cliPath = fs.realpathSync(path.resolve(playwrightPackageRoot, cliRelativePath));
	if (
		cliPath !== fs.realpathSync(toolchain.playwrightCliPath)
		|| hashFile(cliPath) !== toolchain.playwrightCliSha256
		|| playwrightPackage.version !== toolchain.playwrightVersion
	) fail("PLAYWRIGHT_CLI_IDENTITY_MISMATCH");
	const browserPath = fs.realpathSync(chromium.executablePath());
	const revisionDir = `chromium-${toolchain.browserRevision}`;
	if (
		browserPath !== fs.realpathSync(toolchain.browserExecutablePath)
		|| hashFile(browserPath) !== toolchain.browserExecutableSha256
		|| !hasPathAncestor(browserPath, revisionDir)
	) fail("BROWSER_EXECUTABLE_IDENTITY_MISMATCH");
	const observed = {
		sessionCount: 0,
		sessionIdentityChecks: 0,
		campaignsCreated: 0,
		invitesRedeemed: 0,
		charactersCreated: 0,
		itemEntriesCreated: 0,
		itemQuantityBefore: 0,
		itemQuantityAfter: 0,
		partyQuantityAfter: 0,
		transferRequests: 0,
		transferReceipts: 0,
		transferCommits: 0,
		transferEvents: 0,
		peerNotifications: 0,
		websocketMemberships: 0,
		outsiderWebsocketDenials: 0,
		outsiderPartyInventoryDenials: 0,
		outsiderCharacterMutationDenials: 0,
		localModeLoads: 0,
		localMutationRequests: 0,
		localLeaseRequests: 0,
		localWebSockets: 0,
		privacyDenialStateChecks: 0,
	};
	const privacyDenialEffects = [];
	const readPrivacyEffects = async (campaignId, auditPool) => {
		let client;
		try {
			client = await auditPool.connect();
			await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
			await client.query("SET LOCAL statement_timeout = '5s'");
			const result = await client.query(`
				SELECT json_build_object(
					'auditEntries', (SELECT count(*) FROM hub.audit_entries WHERE campaign_id = $1::uuid),
					'domainEvents', (SELECT count(*) FROM hub.domain_events WHERE campaign_id = $1::uuid),
					'outboxEntries', (SELECT count(*) FROM hub.outbox_entries WHERE campaign_id = $1::uuid)
				) AS effects
			`, [campaignId]);
			await client.query("COMMIT");
			const effects = result.rows[0]?.effects;
			if (!effects || !["auditEntries", "domainEvents", "outboxEntries"].every(key =>
				Number.isSafeInteger(Number(effects[key])) && Number(effects[key]) >= 0)) {
				fail("PRIVACY_EFFECT_SNAPSHOT_INVALID");
			}
			return Object.fromEntries(Object.entries(effects).map(([key, value]) => [key, Number(value)]));
		} catch {
			if (client) await client.query("ROLLBACK").catch(() => {});
			fail("PRIVACY_EFFECT_SNAPSHOT_FAILED");
		} finally {
			client?.release();
		}
	};
	return withReadbackResources({
		chromium, pg, browserPath, auditDatabaseUrl: input.auditDatabaseUrl,
	}, async ({browser, auditPool, contexts}) => {
		const contextsByRole = new Map();
		for (const session of input.sessions) {
			const context = await browser.newContext({ignoreHTTPSErrors: true, serviceWorkers: "block"});
			contexts.push(context);
			await context.addCookies([{
				name: "__Host-hub_session",
				value: session.cookie.slice("__Host-hub_session=".length),
				url: origin.origin,
				httpOnly: true,
				secure: true,
				sameSite: "Lax",
			}]);
			contextsByRole.set(session.role, context);
			const response = await context.request.get(new URL("/api/session", origin).href);
			const body = await readJson(response, "SESSION_CHECK_FAILED");
			if (body.signedIn !== true || body.account?.id !== session.accountId) fail("SESSION_IDENTITY_MISMATCH");
			observed.sessionCount++;
			observed.sessionIdentityChecks++;
		}

		const owner = input.sessions[0];
		const player = input.sessions[1];
		const outsider = input.sessions[2];
		const ownerContext = contextsByRole.get("owner");
		const playerContext = contextsByRole.get("player");
		const outsiderContext = contextsByRole.get("outsider");
		const ownerHeaders = getHeaders(owner, origin.origin);
		const created = await ownerContext.request.post(new URL("/api/campaigns", origin).href, {
			headers: ownerHeaders,
			data: {name: `G1 restore ${input.phase} ${input.runId}`},
		});
		assertStatus(created, 201, "CAMPAIGN_CREATE_FAILED");
		observed.campaignsCreated++;
		const campaignBody = await readJson(created, "CAMPAIGN_CREATE_FAILED");
		const campaignId = campaignBody.campaign?.id;
		if (typeof campaignId !== "string" || !/^[0-9a-f-]{36}$/i.test(campaignId)) fail("CAMPAIGN_ID_MISSING");

		const invited = await ownerContext.request.post(new URL(`/api/campaigns/${campaignId}/invites`, origin).href, {
			headers: getHeaders(owner, origin.origin),
			data: {role: "player"},
		});
		assertStatus(invited, 201, "INVITE_CREATE_FAILED");
		const inviteBody = await readJson(invited, "INVITE_CREATE_FAILED");
		if (typeof inviteBody.token !== "string" || !inviteBody.token) fail("INVITE_TOKEN_MISSING");
		const redeemed = await playerContext.request.post(new URL("/api/invites/redeem", origin).href, {
			headers: getHeaders(player, origin.origin),
			data: {token: inviteBody.token},
		});
		assertStatus(redeemed, 200, "INVITE_REDEEM_FAILED");
		await redeemed.body();
		observed.invitesRedeemed++;

		const characterCreated = await ownerContext.request.post(new URL("/api/characters", origin).href, {
			headers: getHeaders(owner, origin.origin),
			data: {
				clientImportId: `g1-${input.runId}-${input.phase}`,
				campaignId,
				schemaVersion: 1,
				data: {
					name: `G1 fixture ${input.phase}`,
					abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
					abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
					classes: [{name: "Fighter", source: "PHB", level: 1}],
					xp: 0,
					hp: {current: 10, max: 10, temp: 0},
					features: [],
					spellcasting: {ability: "int", spellSlots: {}},
					conditions: [],
					settings: {hubRollVisibility: "all_members"},
					inventory: [{
						id: "g1-rations",
						item: {name: "Rations", source: "PHB", page: 153, rarity: "common", weight: 2, value: 50, type: "G", edition: "classic"},
						quantity: 2,
					}],
					currency: {cp: 0, sp: 0, ep: 0, gp: 0, pp: 0},
				},
			},
		});
		assertStatus(characterCreated, 201, "CHARACTER_CREATE_FAILED");
		observed.charactersCreated++;
		const characterBody = await readJson(characterCreated, "CHARACTER_CREATE_FAILED");
		const character = characterBody.character;
		if (!character || !/^[0-9a-f-]{36}$/i.test(character.id)) fail("CHARACTER_ID_MISSING");
		if (!Array.isArray(character.data?.inventory) || character.data.inventory.length !== 1) fail("INVENTORY_ITEM_CARDINALITY_INVALID");
		observed.itemEntriesCreated = character.data.inventory.length;
		const sourceItem = character.data.inventory[0]?.item;
		if (
			sourceItem?.name !== "Rations"
			|| sourceItem?.source !== "PHB"
			|| sourceItem?.page !== 153
			|| sourceItem?.rarity !== "common"
			|| sourceItem?.weight !== 2
			|| sourceItem?.value !== 50
			|| sourceItem?.type !== "G"
			|| sourceItem?.edition !== "classic"
		) fail("SOURCE_ITEM_METADATA_INVALID");
		observed.itemQuantityBefore = assertInventory({inventory: character.data.inventory, entryId: "g1-rations", quantity: 2});

		const partyResponse = await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/party-inventory`, origin).href);
		const partyBody = await readJson(partyResponse, "PARTY_INVENTORY_READ_FAILED");
		const partyInventory = partyBody.partyInventory;
		if (!partyInventory || !/^[0-9a-f-]{36}$/i.test(partyInventory.id)) fail("PARTY_INVENTORY_ID_MISSING");
		if (!Array.isArray(partyInventory.inventory) || partyInventory.inventory.length !== 0) {
			fail("PARTY_INVENTORY_INITIAL_STATE_INVALID");
		}
		if (partyInventory.inventory.some(item => item?.item?.name === "Rations" && item?.item?.source === "PHB")) {
			fail("PARTY_INVENTORY_FIXTURE_COLLISION");
		}

		const ownerPage = await ownerContext.newPage();
		await ownerPage.goto(new URL("/", origin).href, {waitUntil: "domcontentloaded"});
		const ownerSocket = await openSocket({page: ownerPage, campaignId, origin: origin.origin});
		if (ownerSocket.role !== "dm") fail("OWNER_WEBSOCKET_ROLE_MISMATCH");
		observed.websocketMemberships++;
		const playerPage = await playerContext.newPage();
		await playerPage.goto(new URL("/", origin).href, {waitUntil: "domcontentloaded"});
		const playerSocket = await openSocket({page: playerPage, campaignId, origin: origin.origin});
		if (playerSocket.role !== "player") fail("PLAYER_WEBSOCKET_ROLE_MISMATCH");
		observed.websocketMemberships++;
		const outsiderPage = await outsiderContext.newPage();
		const outsiderPageResponse = await outsiderPage.goto(new URL("/", origin).href, {waitUntil: "domcontentloaded"});
		if (!outsiderPageResponse?.ok()) fail("OUTSIDER_PAGE_LOAD_FAILED");
		const websocketUpgrade = await outsiderContext.request.get(
			new URL(`/ws/campaign/${campaignId}?v=5`, origin).href,
			{
				headers: {
					origin: origin.origin,
					connection: "Upgrade",
					upgrade: "websocket",
					"sec-websocket-version": "13",
					"sec-websocket-key": crypto.randomBytes(16).toString("base64"),
				},
			},
		);
		if (websocketUpgrade.status() !== 404) fail("OUTSIDER_WEBSOCKET_NOT_DENIED");
		observed.outsiderWebsocketDenials++;
		await websocketUpgrade.dispose();

		const transferKey = crypto.randomUUID();
		const transferRequest = {
			sourceKind: "character",
			sourceId: character.id,
			targetKind: "party_inventory",
			targetId: partyInventory.id,
			payload: {items: [{entryId: "g1-rations", quantity: 1}]},
		};
		const transfer = await ownerContext.request.post(new URL(`/api/campaigns/${campaignId}/transfers`, origin).href, {
			headers: getHeaders(owner, origin.origin, transferKey),
			data: transferRequest,
		});
		observed.transferRequests++;
		assertStatus(transfer, 201, "TRANSFER_FAILED");
		const transferBody = await readJson(transfer, "TRANSFER_FAILED");
		const transferId = transferBody.transfer?.id;
		if (!/^[0-9a-f-]{36}$/i.test(transferId || "") || transferBody.transfer.status !== "committed") {
			fail("TRANSFER_NOT_COMMITTED");
		}
		observed.transferCommits++;
		await waitForEvent({page: ownerPage, transferId});

		const replay = await ownerContext.request.post(new URL(`/api/campaigns/${campaignId}/transfers`, origin).href, {
			headers: getHeaders(owner, origin.origin, transferKey),
			data: transferRequest,
		});
		observed.transferRequests++;
		assertStatus(replay, 201, "TRANSFER_RECEIPT_REPLAY_FAILED");
		const replayBody = await readJson(replay, "TRANSFER_RECEIPT_REPLAY_FAILED");
		if (replayBody.transfer?.id !== transferId || replayBody.transfer?.status !== "committed") {
			fail("TRANSFER_RECEIPT_IDENTITY_MISMATCH");
		}

		const characterRead = await ownerContext.request.get(new URL(`/api/characters/${character.id}`, origin).href, {
			headers: {"x-hub-protocol-version": "5"},
		});
		const characterProjection = (await readJson(characterRead, "CHARACTER_READ_FAILED")).projection;
		if (characterProjection?.kind !== "owner_truth") fail("CHARACTER_PROJECTION_INVALID");
		if (!Array.isArray(characterProjection.character?.data?.inventory) || characterProjection.character.data.inventory.length !== 1) {
			fail("INVENTORY_ITEM_CARDINALITY_INVALID");
		}
		observed.itemQuantityAfter = assertInventory({inventory: characterProjection.character?.data?.inventory, entryId: "g1-rations", quantity: 1});

		const partyRead = await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/party-inventory`, origin).href);
		const partyReadBody = await readJson(partyRead, "PARTY_INVENTORY_READ_FAILED");
		if (!Array.isArray(partyReadBody.partyInventory?.inventory) || partyReadBody.partyInventory.inventory.length !== 1) {
			fail("PARTY_INVENTORY_ITEM_CARDINALITY_INVALID");
		}
		const destinationRations = partyReadBody.partyInventory.inventory.filter(item =>
			item?.item?.name === "Rations" && item?.item?.source === "PHB");
		if (destinationRations.length !== 1 || destinationRations[0].id === "g1-rations") {
			fail("DESTINATION_STACK_ID_INVALID");
		}
		const destinationStack = destinationRations[0];
		if (
			destinationStack.item?.page !== 153
			|| destinationStack.item?.rarity !== "common"
			|| destinationStack.item?.weight !== 2
			|| destinationStack.item?.value !== 50
			|| destinationStack.item?.typeCode !== "G"
			|| destinationStack.item?.edition !== "classic"
		) fail("TRANSFER_ITEM_METADATA_LOST");
		observed.partyQuantityAfter = assertInventory({
			inventory: partyReadBody.partyInventory.inventory,
			entryId: destinationStack.id,
			quantity: 1,
		});

		const transfersResponse = await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/transfers`, origin).href);
		const transfers = (await readJson(transfersResponse, "TRANSFER_RECEIPT_READ_FAILED")).transfers;
		if (
			!Array.isArray(transfers)
			|| transfers.length !== 1
			|| transfers[0]?.id !== transferId
			|| transfers[0]?.status !== "committed"
		) fail("TRANSFER_RECEIPT_CARDINALITY_INVALID");
		observed.transferReceipts = transfers.length;
		observed.transferCommits = transfers.filter(item => item?.status === "committed").length;

		const eventsBeforeDenials = (await readJson(
			await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/events?afterSequence=0`, origin).href, {
				headers: {"x-hub-protocol-version": "5"},
			}),
			"EVENT_READ_FAILED",
		)).events;
		if (!Array.isArray(eventsBeforeDenials)) fail("EVENT_READ_FAILED");
		const partyEffectsBefore = await readPrivacyEffects(campaignId, auditPool);
		const partyStateBefore = await readFixtureStateDigest({
			ownerContext,
			origin,
			campaignId,
			characterId: character.id,
		});
		const outsiderParty = await requestBoundedDenial({
			page: outsiderPage,
			url: new URL(`/api/campaigns/${campaignId}/party-inventory`, origin).href,
			method: "GET",
			headers: {"x-hub-protocol-version": "5"},
		});
		assertPrivateDenial({denial: outsiderParty, code: "OUTSIDER_PARTY_READ_NOT_PRIVATE_DENIAL"});
		observed.outsiderPartyInventoryDenials++;
		const partyEffectsAfter = await readPrivacyEffects(campaignId, auditPool);
		const partyStateAfter = await readFixtureStateDigest({
			ownerContext,
			origin,
			campaignId,
			characterId: character.id,
		});
		if (
			JSON.stringify(partyEffectsAfter) !== JSON.stringify(partyEffectsBefore)
			|| partyStateAfter !== partyStateBefore
		) fail("OUTSIDER_DENIAL_SIDE_EFFECTS");
		privacyDenialEffects.push({
			before: partyEffectsBefore,
			after: partyEffectsAfter,
			stateSha256Before: partyStateBefore,
			stateSha256After: partyStateAfter,
		});
		observed.privacyDenialStateChecks++;
		const ownerCharacterAfterPartyDenial = await readJson(
			await ownerContext.request.get(new URL(`/api/characters/${character.id}`, origin).href, {
				headers: {"x-hub-protocol-version": "5"},
			}),
			"POST_DENIAL_CHARACTER_READ_FAILED",
		);
		if (assertInventory({
			inventory: ownerCharacterAfterPartyDenial.projection?.character?.data?.inventory,
			entryId: "g1-rations",
			quantity: 1,
		}) !== 1) fail("OUTSIDER_DENIAL_CHANGED_CHARACTER_STATE");
		const characterEffectsBefore = await readPrivacyEffects(campaignId, auditPool);
		const characterStateBefore = await readFixtureStateDigest({
			ownerContext,
			origin,
			campaignId,
			characterId: character.id,
		});
		const outsiderCharacterMutation = await requestBoundedDenial({
			page: outsiderPage,
			url: new URL(`/api/characters/${character.id}`, origin).href,
			method: "PATCH",
			headers: {
				"content-type": "application/json",
				"x-csrf-token": outsider.csrfToken,
				"x-hub-protocol-version": "5",
				"idempotency-key": crypto.randomUUID(),
			},
			body: JSON.stringify({
				baseRevision: 1,
				leaseEpoch: 1,
				patches: [{op: "replace", path: "/data/name", value: "unauthorized mutation"}],
			}),
		});
		assertPrivateDenial({denial: outsiderCharacterMutation, code: "OUTSIDER_CHARACTER_MUTATION_NOT_PRIVATE_DENIAL"});
		observed.outsiderCharacterMutationDenials++;
		const characterEffectsAfter = await readPrivacyEffects(campaignId, auditPool);
		const characterStateAfter = await readFixtureStateDigest({
			ownerContext,
			origin,
			campaignId,
			characterId: character.id,
		});
		if (
			JSON.stringify(characterEffectsAfter) !== JSON.stringify(characterEffectsBefore)
			|| characterStateAfter !== characterStateBefore
		) fail("OUTSIDER_DENIAL_SIDE_EFFECTS");
		privacyDenialEffects.push({
			before: characterEffectsBefore,
			after: characterEffectsAfter,
			stateSha256Before: characterStateBefore,
			stateSha256After: characterStateAfter,
		});
		observed.privacyDenialStateChecks++;
		const ownerPartyAfterCharacterDenial = await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/party-inventory`, origin).href);
		const ownerPartyBodyAfterCharacterDenial = await readJson(ownerPartyAfterCharacterDenial, "POST_DENIAL_PARTY_READ_FAILED");
		if (assertInventory({
			inventory: ownerPartyBodyAfterCharacterDenial.partyInventory?.inventory,
			entryId: destinationStack.id,
			quantity: 1,
		}) !== 1) fail("OUTSIDER_DENIAL_CHANGED_PARTY_STATE");
		const eventsAfterDenials = (await readJson(
			await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/events?afterSequence=0`, origin).href, {
				headers: {"x-hub-protocol-version": "5"},
			}),
			"EVENT_READ_FAILED",
		)).events;
		if (JSON.stringify(eventsAfterDenials) !== JSON.stringify(eventsBeforeDenials)) fail("DENIALS_CREATED_DOMAIN_EVENTS");

		const eventsResponse = await ownerContext.request.get(new URL(`/api/campaigns/${campaignId}/events?afterSequence=0`, origin).href, {
			headers: {"x-hub-protocol-version": "5"},
		});
		const eventsBody = await readJson(eventsResponse, "EVENT_READ_FAILED");
		const committedEvents = (eventsBody.events || []).filter(event =>
			event?.type === "transfer.committed" && event?.aggregateId === transferId);
		if (committedEvents.length !== 1) fail("TRANSFER_EVENT_CARDINALITY_INVALID");
		observed.transferEvents = committedEvents.length;
		let outbox;
		const metricsDeadline = Date.now() + 15_000;
		while (true) {
			outbox = await readMetrics({
				request: ownerContext.request,
				origin,
				metricsToken: input.metricsToken,
				baselineOutbox: input.baselineOutbox,
			});
			if (outbox.pending <= input.baselineOutbox.pending) break;
			if (Date.now() >= metricsDeadline) fail("OUTBOX_NOT_DRAINED");
			await new Promise(resolve => setTimeout(resolve, 250));
		}
		if (outbox.pending > input.baselineOutbox.pending) fail("OUTBOX_NOT_DRAINED");
		let fixtureOutbox;
		const fixtureOutboxDeadline = Date.now() + 15_000;
		while (true) {
			fixtureOutbox = await readFixtureOutbox({pool: auditPool, campaignId, transferId});
			if (fixtureOutbox.failed !== 0) fail("FIXTURE_OUTBOX_FAILED");
			if (fixtureOutbox.published === 1 && fixtureOutbox.pending === 0) break;
			if (Date.now() >= fixtureOutboxDeadline) fail("FIXTURE_OUTBOX_NOT_PUBLISHED");
			await new Promise(resolve => setTimeout(resolve, 250));
		}
		const applicationDatabaseRole = await readBffDatabaseRole({
			pool: auditPool,
			address: input.bffAddress,
		});
		const peerEvent = await waitForEvent({page: playerPage, transferId});
		if (peerEvent?.event?.aggregateId !== transferId || peerEvent?.event?.type !== "transfer.committed") {
			fail("PEER_NOTIFICATION_CAUSALITY_INVALID");
		}
		observed.peerNotifications++;
		const playerParty = await playerContext.request.get(new URL(`/api/campaigns/${campaignId}/party-inventory`, origin).href);
		const playerPartyBody = await readJson(playerParty, "PLAYER_PARTY_READ_FAILED");
		if (!Array.isArray(playerPartyBody.partyInventory?.inventory) || playerPartyBody.partyInventory.inventory.length !== 1) {
			fail("PLAYER_PARTY_INVENTORY_CARDINALITY_INVALID");
		}
		assertInventory({inventory: playerPartyBody.partyInventory?.inventory, entryId: destinationStack.id, quantity: 1});

		const localContext = await browser.newContext({ignoreHTTPSErrors: true, serviceWorkers: "block"});
		contexts.push(localContext);
		const localPage = await localContext.newPage();
		localPage.on("request", request => {
			const url = new URL(request.url());
			if (url.pathname.startsWith("/api/") && request.method() !== "GET") observed.localMutationRequests++;
			if (/\/api\/.*(?:lease|lock)/i.test(url.pathname)) observed.localLeaseRequests++;
		});
		localPage.on("websocket", () => observed.localWebSockets++);
		const localResponse = await localPage.goto(new URL("/charactersheet.html?local=1", origin).href, {waitUntil: "domcontentloaded"});
		if (!localResponse?.ok() || !localPage.url().endsWith("/charactersheet.html?local=1")) fail("LOCAL_MODE_LOAD_FAILED");
		await localPage.waitForFunction(() => Boolean(window.charSheet?._state), null, {timeout: 90_000})
			.catch(() => fail("LOCAL_MODE_INITIALIZATION_FAILED"));
		const localMode = await localPage.evaluate(() => ({
			title: document.title,
			hasCharacterSheet: Boolean(window.charSheet?._state),
			repository: window.charSheet?._characterRepository?.constructor?.name,
			isHubCharacter: window.charSheet?._isHubCharacter,
			hasRealtimeCoordinator: Boolean(window.charSheet?._hubRealtime),
			hasCharacterSelector: Boolean(document.querySelector("#charsheet-sel-character")),
		}));
		if (
			!localMode.hasCharacterSheet
			|| localMode.repository !== "LocalCharacterRepository"
			|| localMode.isHubCharacter !== false
			|| localMode.hasRealtimeCoordinator
			|| !localMode.hasCharacterSelector
			|| !/character/i.test(localMode.title)
		) fail("LOCAL_MODE_SURFACE_MISSING");
		await localPage.waitForTimeout(1000);
		if (observed.localMutationRequests !== 0 || observed.localLeaseRequests !== 0 || observed.localWebSockets !== 0) {
			fail("LOCAL_MODE_ATTEMPTED_HUB_WRITE_OR_LEASE");
		}
		observed.localModeLoads++;

		await ownerPage.evaluate(() => window.__restoreDrillSocket?.close());
		await playerPage.evaluate(() => window.__restoreDrillSocket?.close());
		return {
			runId: input.runId,
			phase: input.phase,
			status: "probes-passed",
			claims: {
				...observed,
				outbox,
				fixtureOutbox,
				privacyDenialEffects,
				applicationDatabaseRole,
			},
			fixtureDigests: {
				campaign: sha256(campaignId),
				character: sha256(character.id),
				transfer: sha256(transferId),
				owner: sha256(owner.accountId),
				player: sha256(player.accountId),
				outsider: sha256(outsider.accountId),
			},
			toolchainObserved: {
				nodeExecutableSha256: hashFile(nodePath),
				packageLockSha256: hashFile(lockPath),
				playwrightVersion: playwrightPackage.version,
				browserRevision: toolchain.browserRevision,
				playwrightCliPath: cliPath,
				playwrightCliSha256: hashFile(cliPath),
				browserExecutablePath: browserPath,
				browserExecutableSha256: hashFile(browserPath),
			},
		};
	});
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const result = await runReadback(await readInput());
		process.stdout.write(`${JSON.stringify(result)}\n`);
	} catch (error) {
		const code = typeof error?.code === "string" && /^[A-Z0-9_]+$/.test(error.code)
			? error.code
			: typeof error?.message === "string" && /^[A-Z0-9_]+$/.test(error.message)
				? error.message
				: "READBACK_FAILED";
		process.stderr.write(`${code}\n`);
		process.exitCode = 1;
	}
}
