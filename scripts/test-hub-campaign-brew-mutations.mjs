import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";

const APP_ORIGIN = "https://tools.example";

function replaceExactOnce (name, from, to) {
	return source => {
		assert.equal(source.split(from).length - 1, 1, `${name} mutation has stale or ambiguous production reach.`);
		process.stdout.write(`MATCHED ${name} exactly one current production callsite.\n`);
		return source.replace(from, to);
	};
}

async function loadVariant ({name, mutations = {}}) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), `hub-brew-mutation-${name}-`));
	await Promise.all([
		fs.cp(path.resolve("js/hub"), path.join(root, "js/hub"), {recursive: true}),
		fs.cp(path.resolve("server/src"), path.join(root, "server/src"), {recursive: true}),
		fs.cp(path.resolve("server/data"), path.join(root, "server/data"), {recursive: true}),
		fs.mkdir(path.join(root, "js/charactersheet"), {recursive: true}),
	]);
	await Promise.all([
		fs.copyFile(
			path.resolve("js/charactersheet/charactersheet.js"),
			path.join(root, "js/charactersheet/charactersheet.js"),
		),
		fs.symlink(path.resolve("node_modules"), path.join(root, "node_modules"), "dir"),
		fs.writeFile(path.join(root, "package.json"), JSON.stringify({type: "module"})),
	]);
	for (const fileName of [
		"parser.js",
		"utils.js",
		"charactersheet/charactersheet-state.js",
		"charactersheet/charactersheet-class-utils.js",
	]) {
		const target = path.join(root, "js", fileName);
		await fs.mkdir(path.dirname(target), {recursive: true});
		await fs.copyFile(path.resolve("js", fileName), target);
	}
	// charactersheet-state.js imports the shared rule helpers (Linguistics, Critical Rolls).
	await fs.cp(path.resolve("js/rules"), path.join(root, "js", "rules"), {recursive: true});
	for (const [relativePath, mutate] of Object.entries(mutations)) {
		const filePath = path.join(root, relativePath);
		const source = await fs.readFile(filePath, "utf8");
		const mutated = mutate(source);
		if (mutated === source) throw new Error(`${name} mutation did not match ${relativePath}.`);
		await fs.writeFile(filePath, mutated);
	}
	return {
		pImport: relativePath => import(`${pathToFileURL(path.join(root, relativePath)).href}?variant=${encodeURIComponent(name)}`),
		cleanup: () => fs.rm(root, {recursive: true, force: true}),
	};
}

function getBrewDocs (source) {
	return [{
		head: {filename: `${source}.json`},
		body: {
			_meta: {sources: [{json: source, abbreviation: source, full: `${source} Campaign`}]},
			race: [{name: `${source} Folk`, source, size: ["M"], speed: 30, entries: ["Safe."]}],
		},
	}];
}

async function pCreateStoreCampaign (variant) {
	const {MemoryHubStore} = await variant.pImport("server/src/memory-hub-store.js");
	const {getCampaignBrewHash, validateCampaignBrewBundle} = await variant.pImport("server/src/campaign-content.js");
	const store = new MemoryHubStore();
	const pAccount = displayName => store.pUpsertOAuthAccount({provider: "test", providerSubject: crypto.randomUUID(), displayName});
	const dm = await pAccount("DM");
	const player = await pAccount("Player");
	const campaign = (await store.pCreateCampaign({accountId: dm.id, name: "Mutant brew", idempotencyKey: crypto.randomUUID()})).campaign;
	const tokenHash = crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex");
	await store.pCreateInvite({
		accountId: dm.id,
		campaignId: campaign.id,
		role: "player",
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 1,
		idempotencyKey: crypto.randomUUID(),
	});
	await store.pRedeemInvite({accountId: player.id, tokenHash, idempotencyKey: crypto.randomUUID()});
	const pPublish = async ({source, isActivate = true}) => {
		const brewDocs = getBrewDocs(source);
		const {brewBundle} = await store.pCreateBrewBundleVersion({
			accountId: dm.id,
			campaignId: campaign.id,
			contentHash: getCampaignBrewHash(brewDocs),
			content: brewDocs,
			manifest: validateCampaignBrewBundle(brewDocs),
			idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()},
		});
		if (isActivate) {
			await store.pActivateBrewBundleVersion({
				accountId: dm.id,
				campaignId: campaign.id,
				brewBundleId: brewBundle.id,
				expectedActiveBrewBundleVersionId: store._campaigns.get(campaign.id).activeBrewBundleVersionId || null,
				idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()},
			});
		}
		return brewBundle;
	};
	return {store, dm, player, campaign, pPublish};
}

async function expectRejectionCode (promise, code) {
	await assert.rejects(promise, error => error?.code === code, `expected ${code}`);
}

async function probeRouteRoleGuard (variant) {
	const {createHubApp} = await variant.pImport("server/src/app.js");
	const {MemoryHubStore} = await variant.pImport("server/src/memory-hub-store.js");
	const identities = {
		dm: {provider: "github", providerSubject: "101", login: "dm", displayName: "DM"},
		player: {provider: "github", providerSubject: "202", login: "player", displayName: "Player"},
	};
	let identity = identities.dm;
	const store = new MemoryHubStore();
	for (const current of Object.values(identities)) await store.pUpsertOAuthAccount(current);
	// The route guard must reject before the store's own role check is ever reached.
	const deactivateCalls = [];
	const pDeactivate = store.pDeactivateBrewBundle.bind(store);
	store.pDeactivateBrewBundle = async args => {
		deactivateCalls.push(args.accountId);
		return pDeactivate(args);
	};
	const app = await createHubApp({
		store,
		oauthProvider: {
			getAuthorizationUrl: ({state}) => `https://github.example/?state=${state}`,
			pExchangeCode: async () => identity,
		},
		config: {appOrigin: APP_ORIGIN, cookieSecret: "x".repeat(32), csrfSecret: "y".repeat(32), inviteTokenSecrets: ["z".repeat(32)]},
	});
	try {
		const getCookie = (response, name) => (response.cookies || []).find(cookie => cookie.name === name)?.value;
		const pSignIn = async nextIdentity => {
			identity = nextIdentity;
			const start = await app.inject({method: "GET", url: "/auth/github/start"});
			const state = new URL(start.headers.location).searchParams.get("state");
			const callback = await app.inject({
				method: "GET",
				url: `/auth/github/callback?code=x&state=${state}`,
				headers: {cookie: `__Host-hub_oauth=${getCookie(start, "__Host-hub_oauth")}`},
			});
			const cookie = `__Host-hub_session=${getCookie(callback, "__Host-hub_session")}`;
			const session = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json();
			return {cookie, ...session};
		};
		const headers = session => ({
			cookie: session.cookie,
			origin: APP_ORIGIN,
			"x-csrf-token": session.csrfToken,
			"x-hub-protocol-version": "3",
			"idempotency-key": crypto.randomUUID(),
		});
		const dm = await pSignIn(identities.dm);
		const player = await pSignIn(identities.player);
		const campaign = (await app.inject({method: "POST", url: "/api/campaigns", headers: headers(dm), payload: {name: "Routes"}})).json().campaign;
		const invite = await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/invites`, headers: headers(dm), payload: {role: "player"}});
		await app.inject({method: "POST", url: "/api/invites/redeem", headers: headers(player), payload: {token: invite.json().token}});
		const created = await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/brew-versions`, headers: headers(dm), payload: {brewDocs: getBrewDocs("CMP")}});
		const {brewBundle} = created.json();
		// The activation precondition is required: an omitted field fails closed instead of activating unconditionally.
		const unfenced = await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/brew-versions/${brewBundle.id}/activate`, headers: headers(dm), payload: {}});
		assert.equal(unfenced.statusCode, 400, "an activation without expectedActiveBrewBundleVersionId was not rejected");
		const activated = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/brew-versions/${brewBundle.id}/activate`,
			headers: headers(dm),
			payload: {expectedActiveBrewBundleVersionId: null},
		});
		assert.equal(activated.statusCode, 200);

		const forbidden = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/brew-versions/deactivate`,
			headers: headers(player),
			payload: {expectedBrewBundleVersionId: brewBundle.id},
		});
		assert.equal(forbidden.statusCode, 403);
		assert.deepEqual(deactivateCalls, [], "the deactivate route reached the store for a player");
	} finally {
		await app.close();
	}
}

async function probeStoreRoleGuard (variant) {
	const {store, player, campaign, pPublish} = await pCreateStoreCampaign(variant);
	const active = await pPublish({source: "CMP"});
	await expectRejectionCode(store.pDeactivateBrewBundle({
		accountId: player.id,
		campaignId: campaign.id,
		expectedBrewBundleVersionId: active.id,
		idempotencyKey: {key: "player-remove", requestHash: "hash"},
	}), "FORBIDDEN");
	assert.equal(store._campaigns.get(campaign.id).activeBrewBundleVersionId, active.id);
}

async function probeStaleRemovalFence (variant) {
	const {store, dm, campaign, pPublish} = await pCreateStoreCampaign(variant);
	const first = await pPublish({source: "CMP"});
	const second = await pPublish({source: "NEXT"});
	await expectRejectionCode(store.pDeactivateBrewBundle({
		accountId: dm.id,
		campaignId: campaign.id,
		expectedBrewBundleVersionId: first.id,
		idempotencyKey: {key: "stale-remove", requestHash: "hash"},
	}), "BREW_VERSION_STALE");
	assert.equal(store._campaigns.get(campaign.id).activeBrewBundleVersionId, second.id);
}

async function probeStaleActivationFence (variant) {
	const {store, dm, campaign, pPublish} = await pCreateStoreCampaign(variant);
	const first = await pPublish({source: "CMP"});
	const draft = await pPublish({source: "NEXT", isActivate: false});
	// A co-DM composed against "no campaign homebrew" before the first version was activated.
	await expectRejectionCode(store.pActivateBrewBundleVersion({
		accountId: dm.id,
		campaignId: campaign.id,
		brewBundleId: draft.id,
		expectedActiveBrewBundleVersionId: null,
		idempotencyKey: {key: "stale-activate", requestHash: "hash"},
	}), "BREW_VERSION_STALE");
	assert.equal(store._campaigns.get(campaign.id).activeBrewBundleVersionId, first.id, "a stale activation replaced the active campaign homebrew");
}

function getReplayRoleProbe (command) {
	return async variant => {
		const {store, dm, campaign, pPublish} = await pCreateStoreCampaign(variant);
		const {getCampaignBrewHash, validateCampaignBrewBundle} = await variant.pImport("server/src/campaign-content.js");
		const active = await pPublish({source: "CMP"});
		const draft = await pPublish({source: "NEXT", isActivate: false});
		const brewDocs = getBrewDocs("REPLAY");
		const idempotencyKey = {key: `replay-${command}`, requestHash: `hash-${command}`};
		const pRun = {
			create: () => store.pCreateBrewBundleVersion({
				accountId: dm.id,
				campaignId: campaign.id,
				contentHash: getCampaignBrewHash(brewDocs),
				content: brewDocs,
				manifest: validateCampaignBrewBundle(brewDocs),
				idempotencyKey,
			}),
			activate: () => store.pActivateBrewBundleVersion({
				accountId: dm.id,
				campaignId: campaign.id,
				brewBundleId: draft.id,
				expectedActiveBrewBundleVersionId: active.id,
				idempotencyKey,
			}),
			deactivate: () => store.pDeactivateBrewBundle({
				accountId: dm.id,
				campaignId: campaign.id,
				expectedBrewBundleVersionId: active.id,
				idempotencyKey,
			}),
		}[command];
		await pRun();
		// The former DM keeps the idempotency key but has lost the role; the stored outcome must not be replayed.
		store._memberships.get(`${campaign.id}::${dm.id}`).role = "player";
		await expectRejectionCode(pRun(), "FORBIDDEN");
	};
}

async function probeRemovalReevaluatesCreates (variant) {
	const {store, dm, player, campaign, pPublish} = await pCreateStoreCampaign(variant);
	const active = await pPublish({source: "CMP"});
	const pCreate = label => store.pCreateCharacter({
		accountId: player.id,
		campaignId: campaign.id,
		data: {name: label, race: {name: "CMP Folk", source: "CMP"}},
		schemaVersion: 1,
		clientImportId: label,
		idempotencyKey: crypto.randomUUID(),
	});
	await pCreate("before");
	await store.pDeactivateBrewBundle({
		accountId: dm.id,
		campaignId: campaign.id,
		expectedBrewBundleVersionId: active.id,
		idempotencyKey: {key: "remove", requestHash: "hash"},
	});
	await expectRejectionCode(pCreate("after"), "CONTENT_POLICY_VIOLATION");
}

async function probeVersionHistoryAudience (variant) {
	const {store, player, campaign, pPublish} = await pCreateStoreCampaign(variant);
	const active = await pPublish({source: "CMP"});
	await pPublish({source: "DRAFT", isActivate: false});
	const visible = await store.pListBrewBundleVersions({accountId: player.id, campaignId: campaign.id});
	assert.deepEqual(visible.versions.map(version => version.id), [active.id], "a player saw inactive campaign brew versions");
}

const MUTANTS = [
	{
		name: "deactivate-route-admits-player",
		probe: probeRouteRoleGuard,
		mutations: {
			"server/src/app.js": replaceExactOnce(
				"deactivate-route-admits-player",
				"app.post(\"/api/campaigns/:campaignId/brew-versions/deactivate\", {\n\t\tpreHandler: [requireMutationSecurity, requireCampaignRole([\"dm\", \"co_dm\"])],",
				"app.post(\"/api/campaigns/:campaignId/brew-versions/deactivate\", {\n\t\tpreHandler: [requireMutationSecurity, requireCampaignRole([\"dm\", \"co_dm\", \"player\"])],",
			),
		},
	},
	{
		name: "deactivate-store-admits-player",
		probe: probeStoreRoleGuard,
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"deactivate-store-admits-player",
				"\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tif (prior) return prior;\n\t\tconst campaign = this._campaigns.get(campaignId);\n\t\tconst activeBrewBundleVersionId = campaign.activeBrewBundleVersionId || null;",
				"\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\", \"player\"]});\n\t\tif (prior) return prior;\n\t\tconst campaign = this._campaigns.get(campaignId);\n\t\tconst activeBrewBundleVersionId = campaign.activeBrewBundleVersionId || null;",
			),
		},
	},
	{
		name: "deactivate-stale-expected-ignored",
		probe: probeStaleRemovalFence,
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"deactivate-stale-expected-ignored",
				"if (!activeBrewBundleVersionId || activeBrewBundleVersionId !== expectedBrewBundleVersionId) {",
				"if (!activeBrewBundleVersionId) {",
			),
		},
	},
	{
		name: "activate-route-precondition-optional",
		probe: probeRouteRoleGuard,
		mutations: {
			"server/src/app.js": replaceExactOnce(
				"activate-route-precondition-optional",
				"\t\t\t\ttype: \"object\",\n\t\t\t\trequired: [\"expectedActiveBrewBundleVersionId\"],\n",
				"\t\t\t\ttype: \"object\",\n",
			),
		},
	},
	{
		name: "activate-stale-expected-ignored",
		probe: probeStaleActivationFence,
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"activate-stale-expected-ignored",
				"if (activeBrewBundleVersionId !== expectedActiveBrewBundleVersionId) {",
				"if (activeBrewBundleVersionId === undefined) {",
			),
		},
	},
	{
		name: "create-replays-receipt-before-role-check",
		probe: getReplayRoleProbe("create"),
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"create-replays-receipt-before-role-check",
				"\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tif (prior) return prior;\n\t\tvalidateCampaignBrewBundle(content);",
				"\t\tif (prior) return prior;\n\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tvalidateCampaignBrewBundle(content);",
			),
		},
	},
	{
		name: "activate-replays-receipt-before-role-check",
		probe: getReplayRoleProbe("activate"),
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"activate-replays-receipt-before-role-check",
				"\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tif (prior) return prior;\n\t\tconst brewBundle = this._brewVersions.get(brewBundleId);",
				"\t\tif (prior) return prior;\n\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tconst brewBundle = this._brewVersions.get(brewBundleId);",
			),
		},
	},
	{
		name: "deactivate-replays-receipt-before-role-check",
		probe: getReplayRoleProbe("deactivate"),
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"deactivate-replays-receipt-before-role-check",
				"\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tif (prior) return prior;\n\t\tconst campaign = this._campaigns.get(campaignId);",
				"\t\tif (prior) return prior;\n\t\tthis._getMembership({accountId, campaignId, roles: [\"dm\", \"co_dm\"]});\n\t\tconst campaign = this._campaigns.get(campaignId);",
			),
		},
	},
	{
		name: "deactivate-leaves-bundle-active",
		probe: probeRemovalReevaluatesCreates,
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"deactivate-leaves-bundle-active",
				"\t\tcampaign.activeBrewBundleVersionId = null;\n\t\tthis._appendAudit({campaignId, actorAccountId: accountId, action: \"brew.deactivated\"",
				"\t\tthis._appendAudit({campaignId, actorAccountId: accountId, action: \"brew.deactivated\"",
			),
		},
	},
	{
		name: "version-history-shown-to-players",
		probe: probeVersionHistoryAudience,
		mutations: {
			"server/src/memory-hub-store.js": replaceExactOnce(
				"version-history-shown-to-players",
				".filter(version => version.campaignId === campaignId && (canManage || version.id === activeBrewBundleVersionId))",
				".filter(version => version.campaignId === campaignId)",
			),
		},
	},
];

for (const mutant of MUTANTS) {
	const baseline = await loadVariant({name: `baseline-${mutant.name}`});
	try {
		await mutant.probe(baseline);
	} finally {
		await baseline.cleanup();
	}

	const variant = await loadVariant(mutant);
	try {
		let killReason = null;
		try {
			await mutant.probe(variant);
		} catch (error) {
			killReason = error?.message || String(error);
		}
		if (killReason == null) throw new Error(`${mutant.name} survived.`);
		process.stdout.write(`${mutant.name}: KILLED (${killReason.split("\n")[0]})\n`);
	} finally {
		await variant.cleanup();
	}
}

process.stdout.write(`${MUTANTS.length}/${MUTANTS.length} campaign brew management mutants killed.\n`);
