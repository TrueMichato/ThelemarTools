/**
 * Projected derived statistics follow the campaign's active rules, not the owner's personal
 * settings.
 *
 * The Character Sheet lays the campaign rules overlay over a character's own settings while
 * it is open in a campaign; `toJson()` restores the originals, so the stored document always
 * holds the PERSONAL settings. The server projector loads that document into a real
 * `CharacterSheetState`, so without re-applying the overlay every TGTT-gated derived value —
 * Linguistics is the visible one — would follow the owner's private toggle while the carry
 * basis beside it followed the campaign.
 *
 * The overlay is resolved on every read from the campaign's live rules version, so a DM
 * activating a new version changes the projected value without any character write.
 */

import crypto from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import pg from "pg";

import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {
	buildCharacterViewModel,
	computePeerProfile,
	getDefaultProjectionPolicy,
	getPolicyManagementResponse,
	projectCharacterForRequester,
} from "../../../server/src/character-projection.js";
import * as carryBasis from "../../../server/src/carry-basis.js";
import {computeCarrySettingsDigest} from "../../../js/hub/hub-carry-authority.js";
import {
	CAMPAIGN_RULES_POLICY_SCHEMA_VERSION,
	createDefaultCampaignRulesPolicy,
} from "../../../js/hub/hub-campaign-rules.js";
import "../charactersheet/setup.js";
import "../../../js/charactersheet/charactersheet-state.js";

const {Pool} = pg;
const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;
const CharacterSheetState = globalThis.CharacterSheetState;
const LANGUAGES = ["Common", "Elvish", "Dwarvish"];
const LINGUISTICS_BONUS = 2;

/** A stored campaign document whose OWNER has the Linguistics bonus set to `isPersonalOn`. */
function getCharacterData ({isPersonalOn}) {
	const state = new CharacterSheetState();
	state.setName("Polyglot");
	Object.assign(state._data, {
		abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 14, cha: 10},
		classes: [{name: "Bard", source: "PHB", level: 4}],
		languages: [...LANGUAGES],
	});
	state._data.settings.enableTgtt = true;
	state._data.settings.thelemar_linguisticsBonus = isPersonalOn;
	return JSON.parse(JSON.stringify(state.toJson()));
}

function getPolicy ({isLinguisticsOn}) {
	const policy = createDefaultCampaignRulesPolicy();
	for (const rule of policy.rules) {
		if (rule.id === "tgtt.enabled") rule.parameters.enabled = true;
		if (rule.id === "tgtt.linguistics-bonus") rule.parameters.enabled = isLinguisticsOn;
	}
	return policy;
}

function getRulesVersion ({id = "rules-1", version = 1, isLinguisticsOn}) {
	const rules = getPolicy({isLinguisticsOn});
	return {id, version, schemaVersion: CAMPAIGN_RULES_POLICY_SCHEMA_VERSION, catalogVersion: rules.catalogVersion, rules};
}

/** The Linguistics modifier with no campaign involved: the plain WIS + proficiency baseline. */
function getBaselineModifier () {
	return buildCharacterViewModel(getCharacterData({isPersonalOn: false})).skills.linguistics.modifier;
}

/** Resolve the projection context the stores use, through the shared carry-basis module. */
function getProjectionContext ({character, rulesVersion}) {
	return carryBasis.getCharacterProjectionContext({character, rulesVersion});
}

describe("projected derived statistics follow the campaign rules overlay", () => {
	const baseline = getBaselineModifier();

	it("personal setting off, campaign on: the projection includes the Linguistics bonus", () => {
		const character = {
			id: "c1",
			campaignId: "campaign",
			data: getCharacterData({isPersonalOn: false}),
			projectionPolicy: getDefaultProjectionPolicy(),
		};
		const context = getProjectionContext({character, rulesVersion: getRulesVersion({isLinguisticsOn: true})});

		expect(computePeerProfile({character, ...context}).data.skills.linguistics.modifier)
			.toBe(baseline + LINGUISTICS_BONUS);
	});

	it("personal setting on, campaign off: the projection drops the Linguistics bonus", () => {
		const character = {
			id: "c1",
			campaignId: "campaign",
			data: getCharacterData({isPersonalOn: true}),
			projectionPolicy: getDefaultProjectionPolicy(),
		};
		// Sanity: outside a campaign the owner's own setting applies.
		expect(buildCharacterViewModel(character.data).skills.linguistics.modifier).toBe(baseline + LINGUISTICS_BONUS);

		const context = getProjectionContext({character, rulesVersion: getRulesVersion({isLinguisticsOn: false})});
		expect(computePeerProfile({character, ...context}).data.skills.linguistics.modifier).toBe(baseline);
	});

	it("applies the same overlay to the DM preview and the owner's sharing preview", () => {
		const character = {
			id: "c1",
			campaignId: "campaign",
			data: getCharacterData({isPersonalOn: false}),
			projectionPolicy: getDefaultProjectionPolicy(),
		};
		const context = getProjectionContext({character, rulesVersion: getRulesVersion({isLinguisticsOn: true})});

		const dm = projectCharacterForRequester({character, authorizationClass: "dm", ...context});
		expect(dm.peerPreview.data.skills.linguistics.modifier).toBe(baseline + LINGUISTICS_BONUS);
		const peer = projectCharacterForRequester({character, authorizationClass: "peer", ...context});
		expect(peer.data.skills.linguistics.modifier).toBe(baseline + LINGUISTICS_BONUS);
		expect(getPolicyManagementResponse(character, context).preview.data.skills.linguistics.modifier)
			.toBe(baseline + LINGUISTICS_BONUS);
	});

	it("never persists the overlay into the projected owner document", () => {
		const character = {
			id: "c1",
			campaignId: "campaign",
			data: getCharacterData({isPersonalOn: false}),
			projectionPolicy: getDefaultProjectionPolicy(),
		};
		const context = getProjectionContext({character, rulesVersion: getRulesVersion({isLinguisticsOn: true})});

		const owner = projectCharacterForRequester({character, authorizationClass: "owner", ...context});
		expect(owner.character.data.settings.thelemar_linguisticsBonus).toBe(false);
		expect(character.data.settings.thelemar_linguisticsBonus).toBe(false);
	});

	it("a detached character, or a campaign with no active rules, keeps the owner's settings", () => {
		const data = getCharacterData({isPersonalOn: true});
		for (const character of [
			{id: "c1", campaignId: null, data, projectionPolicy: getDefaultProjectionPolicy()},
			{id: "c1", campaignId: "campaign", data, projectionPolicy: getDefaultProjectionPolicy()},
		]) {
			const context = getProjectionContext({character, rulesVersion: null});
			expect(context.campaignSettingsOverlay ?? null).toBeNull();
			expect(computePeerProfile({character, ...context}).data.skills.linguistics.modifier)
				.toBe(baseline + LINGUISTICS_BONUS);
		}
	});

	it("derives skills from exactly the effective settings the carry basis digests", () => {
		const character = {campaignId: "campaign", data: getCharacterData({isPersonalOn: false})};
		const rulesVersion = getRulesVersion({isLinguisticsOn: true});
		const context = getProjectionContext({character, rulesVersion});

		expect(context.expectedBasis).toEqual(carryBasis.getExpectedCarryBasis({character, rulesVersion}));
		expect(context.campaignSettingsOverlay).toMatchObject({enableTgtt: true, thelemar_linguisticsBonus: true});
		// The state the projector derives skills from reports exactly the settings the carry
		// digest hashes, so carry and skills cannot be computed under different rules.
		// `setCampaignSettingsOverlay()` writes the overlay over the stored settings.
		const derivedUnder = {...character.data.settings, ...context.campaignSettingsOverlay};
		expect(computeCarrySettingsDigest(derivedUnder)).toBe(context.expectedBasis.settingsDigest);
	});

	it("fails closed on a rules version the server cannot evaluate rather than using personal settings", () => {
		const character = {campaignId: "campaign", data: getCharacterData({isPersonalOn: true})};
		const rulesVersion = {...getRulesVersion({isLinguisticsOn: false}), catalogVersion: 999};
		rulesVersion.rules = {...rulesVersion.rules, catalogVersion: 999};

		expect(() => getProjectionContext({character, rulesVersion})).toThrow(expect.objectContaining({code: "RULES_CATALOG_UNSUPPORTED"}));
	});
});

function command (key) {
	return {key, requestHash: `hash:${key}`};
}

async function pActivateLegacyRules ({store, dm, campaign, isLinguisticsOn, label}) {
	const {rulesVersion} = await store.pCreateRulesVersion({
		accountId: dm.id,
		campaignId: campaign.id,
		schemaVersion: 1,
		rules: {enableTgtt: true, thelemar_linguisticsBonus: isLinguisticsOn},
		idempotencyKey: command(`${label}:rules`),
	});
	await store.pActivateRulesVersion({
		accountId: dm.id,
		campaignId: campaign.id,
		rulesVersionId: rulesVersion.id,
		idempotencyKey: command(`${label}:activate`),
	});
}

/**
 * Every projection surface's Linguistics modifier, read before and after a rules activation
 * that touches nothing but the campaign's active rules version. Store-agnostic so the
 * PostgreSQL run can be compared against the deterministic memory run.
 */
async function pRunRulesRotationScenario (store, prefix) {
	const run = `${prefix}-${crypto.randomUUID()}`;
	const account = async name => store.pUpsertOAuthAccount({provider: "test", providerSubject: `${run}-${name}`, displayName: name});
	const dm = await account("dm");
	const player = await account("player");
	const peer = await account("peer");
	const {campaign} = await store.pCreateCampaign({accountId: dm.id, name: "Linguistics", idempotencyKey: command(`${run}:campaign`)});
	const tokenHash = crypto.randomBytes(32).toString("hex");
	await store.pCreateInvite({
		accountId: dm.id,
		campaignId: campaign.id,
		role: "player",
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 2,
		idempotencyKey: command(`${run}:invite`),
	});
	await store.pRedeemInvite({accountId: player.id, tokenHash, idempotencyKey: command(`${run}:redeem-player`)});
	await store.pRedeemInvite({accountId: peer.id, tokenHash, idempotencyKey: command(`${run}:redeem-peer`)});
	const {character} = await store.pCreateCharacter({
		accountId: player.id,
		campaignId: campaign.id,
		// The owner's personal toggle is OFF; only the campaign turns the bonus on.
		data: getCharacterData({isPersonalOn: false}),
		schemaVersion: 1,
		clientImportId: `${run}-character`,
		idempotencyKey: command(`${run}:create`),
	});

	const pRead = async () => {
		const {projections} = await store.pListCampaignCharacterProjections({accountId: peer.id, campaignId: campaign.id});
		const dmList = await store.pListCampaignCharacterProjections({accountId: dm.id, campaignId: campaign.id});
		const single = await store.pGetCharacter({accountId: peer.id, characterId: character.id});
		const dmRead = await store.pGetCharacter({accountId: dm.id, characterId: character.id});
		const ownerPreview = await store.pGetProjectionPolicy({accountId: player.id, characterId: character.id});
		const owner = await store.pGetCharacter({accountId: player.id, characterId: character.id});
		const peerSnapshot = await store.pGetCampaignSnapshot({accountId: peer.id, campaignId: campaign.id});
		const dmSnapshot = await store.pGetCampaignSnapshot({accountId: dm.id, campaignId: campaign.id});
		return {
			peerList: projections.find(it => it.id === character.id)?.data?.skills?.linguistics?.modifier,
			dmList: dmList.projections.find(it => it.character?.id === character.id)?.peerPreview?.data?.skills?.linguistics?.modifier,
			peerSingle: single.data?.skills?.linguistics?.modifier,
			dmSingle: dmRead.peerPreview?.data?.skills?.linguistics?.modifier,
			ownerPreview: ownerPreview.preview?.data?.skills?.linguistics?.modifier,
			peerSnapshot: peerSnapshot.characters.find(it => it.id === character.id)?.data?.skills?.linguistics?.modifier,
			dmSnapshot: dmSnapshot.characters.find(it => it.character?.id === character.id)?.peerPreview?.data?.skills?.linguistics?.modifier,
			// The snapshot resolves the same campaign context as the single-character reads, so
			// every derived field (overlay statistics and carry basis alike) is identical.
			isPeerSnapshotEqualToSingle: isDeepStrictEqual(
				peerSnapshot.characters.find(it => it.id === character.id),
				single,
			),
			isDmSnapshotEqualToSingle: isDeepStrictEqual(
				dmSnapshot.characters.find(it => it.character?.id === character.id),
				dmRead,
			),
			revision: owner.character.revision,
			personalSetting: owner.character.data.settings.thelemar_linguisticsBonus,
		};
	};

	await pActivateLegacyRules({store, dm, campaign, isLinguisticsOn: true, label: `${run}:v1`});
	const before = await pRead();
	await pActivateLegacyRules({store, dm, campaign, isLinguisticsOn: false, label: `${run}:v2`});
	const after = await pRead();
	return {before, after};
}

function getExpectedRotation () {
	const baseline = getBaselineModifier();
	const surfaces = bonus => ({
		peerList: baseline + bonus,
		dmList: baseline + bonus,
		peerSingle: baseline + bonus,
		dmSingle: baseline + bonus,
		ownerPreview: baseline + bonus,
		peerSnapshot: baseline + bonus,
		dmSnapshot: baseline + bonus,
		isPeerSnapshotEqualToSingle: true,
		isDmSnapshotEqualToSingle: true,
	});
	return {before: surfaces(LINGUISTICS_BONUS), after: surfaces(0)};
}

describe("memory store: a rules activation alone changes the projected value", () => {
	it("peer, DM and owner-preview projections drop the bonus when v2 turns it off", async () => {
		const {before, after} = await pRunRulesRotationScenario(new MemoryHubStore(), "memory");

		expect({before, after}).toMatchObject(getExpectedRotation());
		// No character write happened; only the campaign's active rules moved, and the
		// owner's canonical document still carries their personal choice.
		expect(after.revision).toBe(before.revision);
		expect(after.personalSetting).toBe(false);
	});
});

describePostgres("PostgreSQL store: a rules activation alone changes the projected value", () => {
	let pool;

	beforeAll(() => {
		pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 4});
	});

	afterAll(async () => pool.end());

	it("matches the memory store on every projection surface", async () => {
		const store = new PostgresHubStore({pool});
		await store.pCheckHealth();
		const postgres = await pRunRulesRotationScenario(store, "postgres");
		const memory = await pRunRulesRotationScenario(new MemoryHubStore(), "memory");

		expect(postgres).toMatchObject(getExpectedRotation());
		expect(postgres.after.revision).toBe(postgres.before.revision);
		expect(postgres).toEqual(memory);
	});
});
