import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/*
 * ADR 0021 mutation probes: each mutant removes one self-service withdrawal authority guard (intent, role,
 * direction, ownership, policy opt-in, policy pin, async recheck, receipt-first serialization, expired-receipt
 * fence, stock/terminalization, table-activity privacy) or its browser counterpart. Every mutant must be killed.
 * The B4 parity probes guard two PostgreSQL defects the inventory conservation ledger surfaced: resolve disclosing
 * transfer existence before membership authority, and the stash rewrite losing its entry order.
 *
 * The shared sorted participant locks are deliberately not mutated here: a withdrawal always locks stash then its
 * owner's character, and every transfer that sources that character is serialized first by the same actor's
 * membership row lock, so removing them is not observable within withdrawal scope.
 */

const ROOT = process.cwd();
const HAS_POSTGRES = !!process.env.HUB_TEST_POSTGRES_URL;
const IS_POSTGRES_REQUIRED = process.env.HUB_MUTATIONS_REQUIRE_POSTGRES === "1";

const WITHDRAW = "test/jest/hub/HubStashWithdraw.test.js";
const PARITY = "test/jest/hub/HubInventoryStoreParity.test.js";
const WITHDRAW_API = "test/jest/hub/HubStashWithdrawApi.test.js";
const WITHDRAW_POLICY = "test/jest/hub/HubStashWithdrawPolicy.test.js";
const CAPABILITIES = "test/jest/hub/HubCapabilities.test.js";
const POLICY_MANAGER = "test/jest/hub/HubRulesPolicyManager.test.js";
const WORKSPACE = "test/jest/hub/HubInventoryWorkspace.test.js";
const SHEET = "test/jest/charactersheet/CharacterSheetPartyInventory.test.js";
const RECOVERY = "test/jest/hub/HubInventoryRecovery.test.js";

// PostgreSQL mutants run the PostgreSQL variant of the shared describe.each suite.
const PG = name => `\\(PostgreSQL\\).*${name}`;
const MEM = name => `\\(Memory\\).*${name}`;

const ACTIONS = "server/src/hub-actions.js";
const MEMORY_STORE = "server/src/memory-hub-store.js";
const POSTGRES_STORE = "server/src/postgres-hub-store.js";

const MUTATIONS = [
	{
		name: "authority-legacy-request-becomes-withdraw",
		file: ACTIONS,
		from: "if (intent == null) return false;",
		to: "if (intent == null) return true;",
		test: WITHDRAW,
		pattern: MEM("keeps a legacy request \\(no intent\\)"),
	},
	{
		name: "authority-accepts-unknown-intent",
		file: ACTIONS,
		from: "if (intent !== TRANSFER_INTENT_WITHDRAW) {",
		to: "if (false) {",
		test: WITHDRAW,
		pattern: MEM("rejects an unknown intent"),
	},
	{
		name: "authority-lets-dm-withdraw",
		file: ACTIONS,
		from: "if (role !== \"player\") {",
		to: "if (false) {",
		test: WITHDRAW,
		pattern: "refuses a DM even when the destination is a character the DM owns",
	},
	{
		name: "authority-accepts-wrong-direction",
		file: ACTIONS,
		from: "if (sourceKind !== \"party_inventory\" || targetKind !== \"character\") {",
		to: "if (false) {",
		test: WITHDRAW,
		pattern: MEM("rejects non-owner"),
	},
	{
		name: "authority-skips-destination-ownership",
		file: ACTIONS,
		from: "if (targetOwnerAccountId !== accountId) {",
		to: "if (false) {",
		test: WITHDRAW,
		pattern: MEM("rejects non-owner"),
	},
	{
		name: "authority-ignores-campaign-opt-in",
		file: ACTIONS,
		from: "if (getCampaignStashWithdrawalPolicy(activeRulesVersion).selfServiceWithdrawals !== true) {",
		to: "if (false) {",
		test: WITHDRAW,
		pattern: MEM("rejects Withdraw while no campaign policy"),
	},
	{
		name: "authority-accepts-stale-policy-pin",
		file: ACTIONS,
		from: "if (!rulesVersionId || rulesVersionId !== activeRulesVersionId) {",
		to: "if (!rulesVersionId) {",
		test: WITHDRAW,
		pattern: MEM("requires the exact current policy pin"),
	},
	{
		name: "activity-leaks-private-stack-fields",
		file: ACTIONS,
		from: "name: getStashActivityItemName(entry),",
		to: "name: getStashActivityItemName(entry),\n\t\t\titem: entry.item,",
		test: WITHDRAW,
		pattern: MEM("shows every member the actor's display name"),
	},
	{
		// Unified catalog 2 drops every optional rule at its default during normalization, so a disabled stash
		// selection never reaches the reader; the default-drop comparison is the guard that keeps it Off.
		name: "policy-stores-default-optional-rule",
		file: "js/hub/hub-campaign-rules.js",
		from: "&& JSON.stringify(parameters[definition.parameter.key]) === JSON.stringify(definition.parameter.default)",
		to: "&& JSON.stringify(parameters[definition.parameter.key]) === undefined",
		test: WITHDRAW_POLICY,
		pattern: "shares one catalog 2 with peer targeting",
	},
	{
		name: "policy-opted-out-draft-changes-catalog-1-identity",
		file: "js/hub/hub-campaign-rules.js",
		from: "const OPTIONAL_RULE_IDS = new Set([CAMPAIGN_PEER_TARGETING_RULE_ID, CAMPAIGN_STASH_SELF_SERVICE_RULE_ID]);",
		to: "const OPTIONAL_RULE_IDS = new Set([CAMPAIGN_PEER_TARGETING_RULE_ID]);",
		test: WITHDRAW_POLICY,
		pattern: "stores an opted-out catalog-2 draft as the unchanged catalog-1 identity",
	},
	{
		name: "memory-receipt-disclosed-before-membership",
		file: MEMORY_STORE,
		from: "const membership = this._getMembership({accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\tconst prior = this._getReceipt({accountId, idempotencyKey});\n\t\t\treturn this._projectTransferResponseForViewer",
		to: "const prior = this._getReceipt({accountId, idempotencyKey});\n\t\t\tconst membership = this._getMembership({accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\treturn this._projectTransferResponseForViewer",
		test: WITHDRAW,
		pattern: MEM("fails a changed body under a used key"),
	},
	{
		name: "memory-resolve-receipt-disclosed-before-membership",
		file: MEMORY_STORE,
		from: "const viewerMembership = this._getMembership({accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\treturn this._projectTransferResponseForViewer({response: this._getReceipt({accountId, idempotencyKey}), accountId, membership: viewerMembership});",
		to: "const receipt = this._getReceipt({accountId, idempotencyKey});\n\t\t\tconst viewerMembership = this._getMembership({accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\treturn this._projectTransferResponseForViewer({response: receipt, accountId, membership: viewerMembership});",
		test: RECOVERY,
		pattern: MEM("cancel, response lost, then remove"),
	},
	{
		name: "memory-skips-receipt-recheck-after-async-boundary",
		file: MEMORY_STORE,
		from: "const resumedPrior = getAuthorizedPrior();\n\t\t\tif (resumedPrior) return resumedPrior;\n",
		to: "",
		test: WITHDRAW,
		pattern: MEM("serializes concurrent exact retries"),
	},
	{
		name: "memory-skips-authority-recheck-after-async-boundary",
		file: MEMORY_STORE,
		from: "\t\t\tcurrent = getCurrentState();\n\t\t\tif (!current.isDirectAuthority) enforcement = null;\n",
		to: "",
		test: WITHDRAW,
		pattern: MEM("fences a withdrawal when policy is disabled across the asynchronous boundary"),
	},
	{
		name: "memory-replaces-expired-withdrawal",
		file: MEMORY_STORE,
		from: "if (isWithdraw) this._assertWithdrawalReceiptNotExpired({campaignId, accountId, actorCommandId});",
		to: "",
		test: WITHDRAW,
		pattern: MEM("never creates a replacement withdrawal"),
	},
	{
		name: "memory-withdraw-not-direct",
		file: MEMORY_STORE,
		from: "isDirectAuthority: isWithdraw || isDirectTransferAuthority({",
		to: "isDirectAuthority: isDirectTransferAuthority({",
		test: WITHDRAW,
		pattern: MEM("moves a mixed item/currency payload"),
	},
	{
		name: "memory-withdraw-skips-insufficient-terminalization",
		file: MEMORY_STORE,
		from: "if (isDirectAuthority && sourceKind === \"party_inventory\") {\n\t\t\tthis._cancelInsufficientStashRequests({",
		to: "if (!isWithdraw && isDirectAuthority && sourceKind === \"party_inventory\") {\n\t\t\tthis._cancelInsufficientStashRequests({",
		test: WITHDRAW,
		pattern: MEM("terminalizes only pending requests"),
	},
	{
		name: "memory-withdraw-omits-table-activity",
		file: MEMORY_STORE,
		from: "if (isWithdraw) {\n\t\t\tthis._appendEvent({",
		to: "if (false) {\n\t\t\tthis._appendEvent({",
		test: WITHDRAW,
		pattern: MEM("shows every member the actor's display name"),
	},
	{
		name: "postgres-receipt-disclosed-before-membership",
		file: POSTGRES_STORE,
		from: "const priorMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\t\tconst prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});\n\t\t\t\tconst response = await this._pProjectTransferResponseForViewer",
		to: "const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});\n\t\t\t\tconst priorMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\t\tconst response = await this._pProjectTransferResponseForViewer",
		test: WITHDRAW,
		pattern: PG("fails a changed body under a used key"),
		isPostgres: true,
	},
	{
		name: "postgres-resolve-receipt-disclosed-before-membership",
		file: POSTGRES_STORE,
		from: "const viewerMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});\n\t\t\t\tconst receipt = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});",
		to: "const receipt = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});\n\t\t\t\tconst viewerMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});",
		test: RECOVERY,
		pattern: PG("cancel, response lost, then remove"),
		isPostgres: true,
	},
	{
		name: "postgres-withdraw-skips-receipt-first-lock",
		file: POSTGRES_STORE,
		from: "const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});\n\t\t\tif (lockedPrior) {\n\t\t\t\t// Exact retries keep",
		to: "const lockedPrior = null;\n\t\t\tif (lockedPrior) {\n\t\t\t\t// Exact retries keep",
		test: WITHDRAW,
		pattern: PG("serializes concurrent exact retries"),
		isPostgres: true,
	},
	{
		name: "postgres-policy-read-without-share-lock",
		file: POSTGRES_STORE,
		from: "WHERE c.id = $1 AND c.status = 'active'\n\t\t\tFOR SHARE OF c\n",
		to: "WHERE c.id = $1 AND c.status = 'active'\n",
		test: WITHDRAW,
		pattern: PG("holds the pinned policy under a share lock"),
		isPostgres: true,
	},
	{
		name: "postgres-replaces-expired-withdrawal",
		file: POSTGRES_STORE,
		from: "if (isWithdraw) await this._pAssertWithdrawalReceiptNotExpired({client, campaignId, accountId, actorCommandId});",
		to: "",
		test: WITHDRAW,
		pattern: PG("never creates a replacement withdrawal"),
		isPostgres: true,
	},
	{
		name: "postgres-withdraw-not-direct",
		file: POSTGRES_STORE,
		from: "const isDirectAuthority = isWithdraw || isDirectTransferAuthority({",
		to: "const isDirectAuthority = isDirectTransferAuthority({",
		test: WITHDRAW,
		pattern: PG("moves a mixed item/currency payload"),
		isPostgres: true,
	},
	{
		name: "postgres-withdraw-skips-insufficient-terminalization",
		file: POSTGRES_STORE,
		from: "if (isDirectAuthority && sourceKind === \"party_inventory\") {\n\t\t\t\tawait this._pCancelInsufficientStashRequests({\n\t\t\t\t\tclient,\n\t\t\t\t\tcampaignId,\n\t\t\t\t\tpartyInventoryId: sourceId,\n\t\t\t\t\tcontainer: prepared.container,\n\t\t\t\t\tactorAccountId: accountId,\n\t\t\t\t\texcludeTransferId: transferId,",
		to: "if (!isWithdraw && isDirectAuthority && sourceKind === \"party_inventory\") {\n\t\t\t\tawait this._pCancelInsufficientStashRequests({\n\t\t\t\t\tclient,\n\t\t\t\t\tcampaignId,\n\t\t\t\t\tpartyInventoryId: sourceId,\n\t\t\t\t\tcontainer: prepared.container,\n\t\t\t\t\tactorAccountId: accountId,\n\t\t\t\t\texcludeTransferId: transferId,",
		test: WITHDRAW,
		pattern: PG("terminalizes only pending requests"),
		isPostgres: true,
	},
	{
		name: "postgres-withdraw-omits-table-activity",
		file: POSTGRES_STORE,
		from: "if (isWithdraw) {\n\t\t\t\tawait this._pAppendEvent({",
		to: "if (false) {\n\t\t\t\tawait this._pAppendEvent({",
		test: WITHDRAW,
		pattern: PG("shows every member the actor's display name"),
		isPostgres: true,
	},
	{
		name: "postgres-resolve-discloses-transfer-before-membership",
		file: POSTGRES_STORE,
		from: "const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: [\"dm\", \"co_dm\", \"player\"]});\n\t\t\tconst transferLookup = await client.query(`SELECT * FROM hub.transfers WHERE campaign_id = $1 AND id = $2 AND status IN ('proposed', 'reserved')`, [campaignId, transferId]);\n\t\t\tif (!transferLookup.rowCount) throw new HubStoreError(\"TRANSFER_NOT_FOUND\", `Transfer was not found.`, {status: 404});\n",
		to: "const transferLookup = await client.query(`SELECT * FROM hub.transfers WHERE campaign_id = $1 AND id = $2 AND status IN ('proposed', 'reserved')`, [campaignId, transferId]);\n\t\t\tif (!transferLookup.rowCount) throw new HubStoreError(\"TRANSFER_NOT_FOUND\", `Transfer was not found.`, {status: 404});\n\t\t\tconst membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: [\"dm\", \"co_dm\", \"player\"]});\n",
		test: PARITY,
		pattern: PG("reveals nothing before membership authority"),
		isPostgres: true,
	},
	{
		name: "postgres-stash-rewrite-loses-entry-order",
		file: POSTGRES_STORE,
		from: "now() + $7::integer * interval '1 microsecond'",
		to: "now() + $7::integer * interval '0 microsecond'",
		test: PARITY,
		pattern: PG("keeps its entry order across every rewrite"),
		isPostgres: true,
	},
	{
		name: "context-decision-ignores-pinned-catalog",
		file: "server/src/campaign-content.js",
		from: "rulesVersion: {...publicRulesVersion, catalogVersion: policy.catalogVersion},",
		to: "rulesVersion: publicRulesVersion,",
		test: WITHDRAW_API,
		pattern: "serves the inventory catalog and accepts an opt-in",
	},
	{
		name: "route-accepts-intent-without-capability",
		file: "server/src/app.js",
		from: "if (request.body.intent !== undefined && !config.isPartyStashSelfServiceWithdrawEnabled) {",
		to: "if (false) {",
		test: WITHDRAW_API,
		pattern: "rejects the closed Withdraw intent at the schema boundary unless the capability is supported",
	},
	{
		name: "browser-pin-ignores-policy-opt-in",
		file: "js/hub/hub-capabilities.js",
		from: "if (rulesVersion?.policySummary?.inventory?.selfServiceWithdrawals !== true) return null;",
		to: "",
		test: CAPABILITIES,
		pattern: "pins Withdraw to the installed version only with the capability and an enabling current policy",
	},
	{
		name: "browser-policy-manager-carries-unadvertised-opt-in",
		file: "js/hub/hub-rules-policy-manager.js",
		from: "\tdraft.rules = draft.rules.filter(rule => rule.id !== CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);\n",
		to: "",
		test: POLICY_MANAGER,
		pattern: "never carries an enabled opt-in into a draft when the server stops advertising",
	},
	{
		name: "browser-workspace-hides-player-withdraw-guidance",
		file: "js/hub/hub-inventory-workspace.js",
		from: ": isSelfServiceWithdrawEnabled\n\t\t\t\t\t? \"Use your owned Sheet to deposit, withdraw",
		to: ": false\n\t\t\t\t\t? \"Use your owned Sheet to deposit, withdraw",
		test: WORKSPACE,
		pattern: "keeps approval-required guidance unless the installed policy enables self-service withdrawals",
	},
	{
		name: "browser-workspace-advertises-withdraw-to-spectators",
		file: "js/hub/hub-inventory-workspace.js",
		from: "guidance.textContent = !canPlay\n",
		to: "guidance.textContent = false\n",
		test: WORKSPACE,
		pattern: "does not advertise withdrawals to spectators",
	},
	{
		name: "sheet-withdraw-sends-no-intent",
		file: "js/charactersheet/charactersheet-party-inventory.js",
		from: "...(draft.isWithdraw ? {intent: \"withdraw\"} : {}),",
		to: "",
		test: SHEET,
		pattern: "sends an explicit Withdraw bound to the installed policy pin",
	},
	{
		name: "sheet-withdraw-sends-request-pin",
		file: "js/charactersheet/charactersheet-party-inventory.js",
		from: "const rulesVersionId = draft.isWithdraw ? this._getSelfServiceWithdrawPin() : pinnedRulesVersionId;",
		to: "const rulesVersionId = pinnedRulesVersionId;",
		test: SHEET,
		pattern: "sends an explicit Withdraw bound to the installed policy pin",
	},
];

async function copyTree (root) {
	for (const entry of ["js", "server", "test/jest"]) {
		await fs.cp(path.join(ROOT, entry), path.join(root, entry), {recursive: true});
	}
	for (const file of ["package.json", "jest.config.json"]) {
		await fs.copyFile(path.join(ROOT, file), path.join(root, file));
	}
	for (const entry of ["node_modules", "data", "homebrew"]) {
		await fs.symlink(path.join(ROOT, entry), path.join(root, entry), "dir");
	}
}

function runProbe ({root, mutation}) {
	const result = spawnSync(process.execPath, [
		"--localstorage-file", "test/localstorage.tmp",
		"--experimental-vm-modules",
		"node_modules/jest/bin/jest.js",
		mutation.test,
		"--runInBand",
		"--no-coverage",
		"--forceExit",
		"--testNamePattern", mutation.pattern,
	], {
		cwd: root,
		encoding: "utf8",
		env: {...process.env, FORCE_COLOR: "0"},
	});
	const output = `${result.stdout}\n${result.stderr}`;
	// A probe whose targeted tests were skipped proves nothing; require at least one executed test.
	const summary = /^Tests:.*$/m.exec(output)?.[0] || "";
	const executed = Number(/(\d+) failed/.exec(summary)?.[1] || 0) + Number(/(\d+) passed/.exec(summary)?.[1] || 0);
	assert.ok(executed > 0, `${mutation.name} probe executed no tests:\n${output}`);
	return result.status === 0;
}

if (IS_POSTGRES_REQUIRED) assert.ok(HAS_POSTGRES, "HUB_MUTATIONS_REQUIRE_POSTGRES=1 requires HUB_TEST_POSTGRES_URL.");
const mutations = MUTATIONS.filter(mutation => HAS_POSTGRES || !mutation.isPostgres);
const skipped = MUTATIONS.filter(mutation => !mutations.includes(mutation));
for (const mutation of skipped) process.stdout.write(`SKIPPED ${mutation.name} (set HUB_TEST_POSTGRES_URL to run PostgreSQL mutants).\n`);

const root = await fs.mkdtemp(path.join(process.env.HUB_MUTATION_TMPDIR || os.tmpdir(), "hub-stash-withdraw-mutations-"));
try {
	await copyTree(root);
	const baseline = new Map();
	for (const mutation of mutations) {
		if (!baseline.has(mutation.file)) {
			baseline.set(mutation.file, await fs.readFile(path.join(root, mutation.file), "utf8"));
		}
		assert.equal(runProbe({root, mutation}), true, `Baseline probe failed: ${mutation.name}`);
	}

	const survivors = [];
	for (const mutation of mutations) {
		const source = baseline.get(mutation.file);
		const matches = source.split(mutation.from).length - 1;
		assert.equal(matches, 1, `${mutation.name} has stale or ambiguous reach in ${mutation.file}`);
		const changed = source.replace(mutation.from, mutation.to);
		assert.notEqual(changed, source, `${mutation.name} mutation did not match ${mutation.file}`);
		let survived;
		try {
			await fs.writeFile(path.join(root, mutation.file), changed);
			survived = runProbe({root, mutation});
		} finally {
			await fs.writeFile(path.join(root, mutation.file), source);
		}
		if (survived) {
			survivors.push(mutation.name);
			process.stderr.write(`SURVIVED ${mutation.name}\n`);
		} else {
			process.stdout.write(`KILLED ${mutation.name}\n`);
		}
	}

	assert.deepEqual(survivors, [], `Mutation survivors: ${survivors.join(", ")}`);
	process.stdout.write(`${mutations.length}/${mutations.length} stash-withdraw mutants killed${skipped.length ? ` (${skipped.length} PostgreSQL mutants skipped)` : ""}.\n`);
} finally {
	await fs.rm(root, {recursive: true, force: true});
}
