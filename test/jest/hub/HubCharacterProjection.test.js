import {
	applyProjectionPolicy,
	buildCharacterViewModel,
	canViewSharedCharacterProjection,
	computePeerProfile,
	getDefaultProjectionPolicy,
	getPolicyManagementResponse,
	isPeerVisibleIdentity,
	projectCharacterForRequester,
	PROJECTION_FIELD_KEYS,
	PROJECTION_PRESETS,
	validateProjectionPolicy,
} from "../../../server/src/character-projection.js";

const CANARY = "CANARY-DO-NOT-SHARE";

/**
 * The carry basis these fixtures are authored under. `carrySummary` is projected only from
 * the sheet-materialised `data.carry` block whose basis matches the caller's expectation, so
 * every test that asserts carry has to state which world it is asking about.
 */
const BASIS = Object.freeze({kind: "campaign", rulesVersionId: "rules-1", brewBundleHash: "brew-1", settingsDigest: "digest-1"});

/** A summary as `CharacterSheetState.toJson()` would materialise it. */
function getCarryAuthority (overrides = {}) {
	return {
		schemaVersion: 1,
		basis: BASIS,
		bodyCapacity: 150,
		bodyLoad: 13,
		status: "normal",
		...overrides,
	};
}

function getCharacterData (overrides = {}) {
	return {
		name: "Mira Vale",
		pronouns: "she/her",
		race: {name: "Elf"},
		subrace: {name: "Wood"},
		classes: [{name: "Ranger", level: 5, source: "PHB"}],
		abilities: {str: 10, dex: 16, con: 14, int: 8, wis: 15, cha: 12},
		abilityBonuses: {dex: 2},
		saveProficiencies: ["str", "dex"],
		skillProficiencies: {stealth: 2, perception: 1},
		ac: {base: 12, itemBonus: 2, bonuses: [{value: 1}]},
		hp: {current: 30, max: 44, temp: 5},
		speed: {walk: 35, fly: 0},
		senses: {darkvision: 60, blindsight: 0},
		conditions: ["Poisoned", {name: "Prone"}],
		diseases: ["Sewer Plague"],
		exhaustion: 2,
		inventory: [
			{id: "i1", name: CANARY, quantity: 1, weight: 3},
			{id: "i2", name: "Rope", quantity: 2, weight: 5, isShared: true},
		],
		currency: {gp: 40},
		notes: {backstory: CANARY},
		xp: 6500,
		carry: getCarryAuthority(),
		...overrides,
	};
}

function getCharacter (overrides = {}) {
	return {
		id: "character-1",
		ownerAccountId: "owner-account",
		campaignId: "campaign-1",
		status: "active",
		revision: 7,
		projectionRevision: 3,
		projectionPolicy: getDefaultProjectionPolicy(),
		data: getCharacterData(),
		...overrides,
	};
}

describe("authorization-scoped character projections", () => {
	it("authorizes invalidation for identity-hidden partial projections", () => {
		const character = {
			...getCharacter(),
			projectionPolicy: {
				version: 1,
				preset: "private",
				overrides: {hp: {mode: "share"}},
			},
		};
		expect(canViewSharedCharacterProjection({character, accountId: "peer", role: "player"})).toBe(true);
		expect(canViewSharedCharacterProjection({
			character: {...character, projectionPolicy: {version: 1, preset: "private", overrides: {}}},
			accountId: "peer",
			role: "player",
		})).toBe(false);
		expect(canViewSharedCharacterProjection({character, accountId: character.ownerAccountId, role: "player"})).toBe(true);
		expect(canViewSharedCharacterProjection({character, accountId: "dm", role: "dm"})).toBe(true);
	});

	describe("field catalog", () => {
		it("derives typed values from truth instead of copying source objects", () => {
			const viewModel = buildCharacterViewModel(getCharacterData());

			// Ability totals, not the stored base scores: `dex` is 16 base + 2 racial.
			expect(viewModel.abilities.dex).toBe(18);
			// Saves and skills are derived modifiers, not raw proficiency flags. Their exact
			// values are pinned against a real CharacterSheetState in
			// HubProjectionSheetParity; here the point is the derived *shape*.
			expect(viewModel.saves.dex).toEqual({modifier: expect.any(Number), proficient: true});
			expect(viewModel.saves.con).toEqual({modifier: expect.any(Number), proficient: false});
			expect(viewModel.skills.stealth.rank).toBe("expertise");
			expect(viewModel.skills.perception.rank).toBe("proficient");
			expect(viewModel.skills.arcana.rank).toBe("none");
			expect(viewModel.ac.value).toEqual(expect.any(Number));
			expect(viewModel.species).toEqual({name: "Elf (Wood)"});
			expect(viewModel.senses).toEqual([{name: "darkvision", range: 60}]);
			expect(viewModel.conditions).toEqual(["Poisoned", "Prone"]);
			expect(viewModel.identity).toEqual({name: "Mira Vale", pronouns: "she/her"});
		});

		it("keeps unshared item truth out of the inventory summary", () => {
			const viewModel = buildCharacterViewModel(getCharacterData());

			// A coarse count is shareable; only explicitly shared entries are named, and no
			// item id, weight, note or currency ever appears.
			expect(viewModel.inventorySummary).toEqual({entryCount: 2, publicItems: [{name: "Rope", quantity: 2}]});
			expect(JSON.stringify(viewModel)).not.toContain(CANARY);
			expect(JSON.stringify(viewModel)).not.toContain("i1");
		});

		it("strips markup and control characters from display labels", () => {
			const viewModel = buildCharacterViewModel(getCharacterData({
				name: "<b>Mira</b>\u0000 Vale",
				conditions: ["<script>alert(1)</script>Poisoned"],
			}));

			expect(viewModel.identity.name).toBe("Mira Vale");
			expect(viewModel.conditions).toEqual(["alert(1) Poisoned"]);
		});

		it("rejects an unsafe avatar reference", () => {
			expect(buildCharacterViewModel(getCharacterData({avatar: "javascript:alert(1)"})).identity.avatar).toBeUndefined();
			expect(buildCharacterViewModel(getCharacterData({avatar: "https://cdn.example/p.png"})).identity.avatar).toEqual({url: "https://cdn.example/p.png"});
		});

		it("never emits a catalog key outside the fixed list", () => {
			const viewModel = buildCharacterViewModel(getCharacterData({secretPlan: CANARY}));
			expect(Object.keys(viewModel).sort()).toEqual([...PROJECTION_FIELD_KEYS].sort());
		});
	});

	describe("presets and overrides", () => {
		it("shares exactly the documented fields per preset", () => {
			// Basis supplied: this asserts preset FIELD COVERAGE, and carry now fails closed
			// without one, which would otherwise remove the field for an unrelated reason.
			const viewModel = buildCharacterViewModel(getCharacterData(), {expectedBasis: BASIS});
			for (const [preset, expected] of Object.entries(PROJECTION_PRESETS)) {
				const data = applyProjectionPolicy({viewModel, policy: {version: 1, preset, overrides: {}}});
				expect({preset, keys: Object.keys(data).sort()}).toEqual({preset, keys: [...expected].sort()});
			}
		});

		it("applies share, hide, and typed replace overrides", () => {
			const character = getCharacter({
				projectionPolicy: {
					version: 1,
					preset: "table",
					overrides: {
						hp: {mode: "replace", value: {state: "healthy"}},
						identity: {mode: "replace", value: {name: "The Masked One"}},
						conditions: {mode: "hide"},
						carrySummary: {mode: "share"},
					},
				},
			});
			const {data} = computePeerProfile({character, expectedBasis: BASIS});

			expect(data.hp).toEqual({state: "healthy"});
			expect(data.identity).toEqual({name: "The Masked One"});
			expect(data.conditions).toBeUndefined();
			expect(data.carrySummary).toEqual({carried: 13, capacity: 150, state: "normal"});
			// A replacement is emitted verbatim: no truth-derived calculation survives.
			expect(JSON.stringify(data)).not.toContain("Mira");
			expect(JSON.stringify(data)).not.toContain("30");
		});

		it("carries the applicable maximum only alongside an authorized base maximum", () => {
			const shared = computePeerProfile({
				character: getCharacter({data: getCharacterData({hp: {current: 30, max: 44, temp: 5, effectiveMax: 54}})}),
			});
			expect(shared.data.hp).toEqual({current: 30, max: 44, temp: 5, effectiveMax: 54});

			const legacy = computePeerProfile({
				character: getCharacter({
					data: getCharacterData({
						classes: [{name: "Fighter", level: 1, source: "PHB"}],
						hp: {current: 20, max: 25, temp: 0},
					}),
				}),
			});
			expect(legacy.data.hp).toEqual({current: 20, max: 25, temp: 0, effectiveMax: 25});

			// A policy that withholds the maximum must not leak it back through the derived value.
			const replaced = computePeerProfile({
				character: getCharacter({
					data: getCharacterData({hp: {current: 30, max: 44, temp: 5, effectiveMax: 54}}),
					projectionPolicy: {version: 1, preset: "table", overrides: {hp: {mode: "replace", value: {state: "healthy"}}}},
				}),
			});
			expect(replaced.data.hp).toEqual({state: "healthy"});
			expect(JSON.stringify(replaced.data)).not.toContain("54");

			// A document that carries only a derived maximum exposes neither.
			const orphaned = computePeerProfile({
				character: getCharacter({data: getCharacterData({hp: {current: 30, effectiveMax: 54}})}),
			});
			expect(orphaned.data.hp?.effectiveMax).toBeUndefined();
		});

		it("preserves authoritative fractional HP while transient states are stripped for baseline stats", () => {
			const data = getCharacterData({
				classes: [{name: "Wizard", level: 1, source: "PHB"}],
				hp: {current: 8.5, max: 0, temp: 0, effectiveMax: 16.5},
				activeStates: [{
					id: "aid-state",
					name: "Aid",
					active: true,
					customEffects: [{type: "hpMaxIncrease", value: 10.5}],
				}],
			});
			const viewModel = buildCharacterViewModel(data, {expectedBasis: BASIS});

			expect(viewModel.hp).toEqual({current: 8.5, max: 0, temp: 0, effectiveMax: 16.5});
		});

		it("rejects invalid presets, fields, modes, and replacement values", () => {
			const invalid = [
				{version: 2, preset: "table", overrides: {}},
				{version: 1, preset: "everything", overrides: {}},
				{version: 1, preset: "table", overrides: {notAField: {mode: "hide"}}},
				{version: 1, preset: "table", overrides: {hp: {mode: "reveal"}}},
				{version: 1, preset: "table", overrides: {hp: {mode: "replace"}}},
				{version: 1, preset: "table", overrides: {hp: {mode: "hide", value: {state: "x"}}}},
				{version: 1, preset: "table", overrides: {hp: {mode: "replace", value: {state: "x", extra: 1}}}},
				{version: 1, preset: "table", overrides: {hp: {mode: "replace", value: {current: "lots"}}}},
				{version: 1, preset: "table", overrides: {ac: {mode: "replace", value: {value: -1}}}},
				{version: 1, preset: "table", overrides: {identity: {mode: "replace", value: {name: "<b>x</b>"}}}},
				{version: 1, preset: "table", overrides: {identity: {mode: "replace", value: {name: "x", avatar: {url: "javascript:1"}}}}},
				{version: 1, preset: "table", overrides: {skills: {mode: "replace", value: {stealth: {modifier: 1, rank: "godlike"}}}}},
				{version: 1, preset: "table", overrides: {abilities: {mode: "replace", value: {str: 10}}}},
				{version: 1, preset: "table", extra: true, overrides: {}},
			];
			for (const policy of invalid) {
				let code = null;
				try {
					validateProjectionPolicy(policy);
				} catch (error) {
					code = error.code;
				}
				expect({policy: JSON.stringify(policy), code}).toEqual({policy: JSON.stringify(policy), code: "PROJECTION_POLICY_INVALID"});
			}
		});

		it("accepts a full typed replacement for every catalog field", () => {
			const viewModel = buildCharacterViewModel(getCharacterData(), {expectedBasis: BASIS});
			for (const field of PROJECTION_FIELD_KEYS) {
				const policy = {version: 1, preset: "open", overrides: {[field]: {mode: "replace", value: viewModel[field]}}};
				expect({field, valid: !!validateProjectionPolicy(policy)}).toEqual({field, valid: true});
			}
		});
	});

	describe("carry summary is projected, never recomputed", () => {
		// The projector used to derive capacity as `abilities.str * 15 * (powerfulBuild ? 2 : 1)`.
		// That was a second implementation of a formula the Character Sheet owns, and it knew
		// nothing about the Thelemar passive-Might rule, creature size, flat bonuses, item
		// multipliers or extradimensional containers — so a DM saw a different capacity than
		// the player did. ADR 0011 requires reading the authoritative sheet calculation.
		it("reports the sheet's materialised body pair", () => {
			const viewModel = buildCharacterViewModel(getCharacterData(), {expectedBasis: BASIS});
			expect(viewModel.carrySummary).toEqual({carried: 13, capacity: 150, state: "normal"});
		});

		it("does not derive capacity from the Strength score", () => {
			// STR 10 would have given the old formula 150 by coincidence, so move it: the
			// projected capacity must follow the materialised summary, not the ability.
			const data = getCharacterData({abilities: {str: 20, dex: 16, con: 14, int: 8, wis: 15, cha: 12}});
			const viewModel = buildCharacterViewModel(data, {expectedBasis: BASIS});
			expect(viewModel.carrySummary.capacity).toBe(150);
		});

		it("omits the field entirely for a legacy document with no summary", () => {
			const {carry, ...legacy} = getCharacterData();
			expect(carry).toBeDefined();
			// Omission, not zero: a consumer must be able to tell "not synced" from
			// "carrying nothing", and any fallback formula would be a guess.
			expect(buildCharacterViewModel(legacy, {expectedBasis: BASIS}).carrySummary).toBeUndefined();
		});

		it("omits the field when the campaign rules version has rotated underneath it", () => {
			const viewModel = buildCharacterViewModel(getCharacterData(), {
				expectedBasis: {...BASIS, rulesVersionId: "rules-2"},
			});
			expect(viewModel.carrySummary).toBeUndefined();
		});

		it("omits the field when the brew bundle has rotated, since material weights can change", () => {
			const viewModel = buildCharacterViewModel(getCharacterData(), {
				expectedBasis: {...BASIS, brewBundleHash: "brew-2"},
			});
			expect(viewModel.carrySummary).toBeUndefined();
		});

		it("omits the field when no expected basis can be resolved at all", () => {
			expect(buildCharacterViewModel(getCharacterData()).carrySummary).toBeUndefined();
		});

		it("leaks no formula factors or item truth into the projection", () => {
			const data = getCharacterData({
				carry: getCarryAuthority({bodyCapacity: 480, bodyLoad: 100, status: "encumbered"}),
			});
			const summary = buildCharacterViewModel(data, {expectedBasis: BASIS}).carrySummary;
			// Only the body pair crosses the boundary — no multipliers, no bag capacity, no
			// stack counts a peer could use to reason about hidden inventory.
			expect(Object.keys(summary).sort()).toEqual(["capacity", "carried", "state"]);
		});
	});

	describe("fail-closed behaviour", () => {
		it("emits no data fields when the persisted policy cannot be validated", () => {
			for (const projectionPolicy of [null, undefined, "table", {version: 99}, {version: 1, preset: "open", overrides: {hp: {mode: "nope"}}}]) {
				const profile = computePeerProfile({character: getCharacter({projectionPolicy})});
				expect(profile.data).toEqual({});
				// Indistinguishable from `private`, so a corrupt policy is not enumerable.
				expect(profile.kind).toBe("peer_profile");
				expect(profile.error).toBeUndefined();
			}
		});

		it("never falls back to a more permissive preset", () => {
			const profile = computePeerProfile({character: getCharacter({projectionPolicy: {version: 1, preset: "open", overrides: {hp: {mode: "bogus"}}}})});
			expect(profile.data).toEqual({});
		});

		it("reports the failure code to owner management without recording truth", () => {
			const response = getPolicyManagementResponse(getCharacter({projectionPolicy: {version: 1}}));
			expect(response.error).toBe("PROJECTION_POLICY_INVALID");
			expect(response.policy).toBeNull();
			expect(response.preview.data).toEqual({});
			expect(JSON.stringify(response)).not.toContain(CANARY);
		});
	});

	describe("authorization outcomes", () => {
		it("returns owner truth with the persisted policy", () => {
			const result = projectCharacterForRequester({character: getCharacter(), authorizationClass: "owner"});

			expect(result.kind).toBe("owner_truth");
			expect(result.character.data.notes.backstory).toBe(CANARY);
			expect(result.policy).toEqual(getDefaultProjectionPolicy());
			// The policy is returned once, in its own field, not embedded in the document.
			expect(result.character.projectionPolicy).toBeUndefined();
		});

		it("returns DM truth beside the exact peer preview, without the raw policy", () => {
			const character = getCharacter();
			const dm = projectCharacterForRequester({character, authorizationClass: "dm"});
			const peer = projectCharacterForRequester({character, authorizationClass: "peer"});

			expect(dm.kind).toBe("dm_truth");
			expect(dm.character.data.notes.backstory).toBe(CANARY);
			expect(dm.peerPreview).toEqual(peer);
			expect(dm.policy).toBeUndefined();
			expect(dm.character.projectionPolicy).toBeUndefined();
		});

		it("gives two different peers byte-identical profiles", () => {
			const character = getCharacter();
			const first = projectCharacterForRequester({character, authorizationClass: "peer"});
			const second = projectCharacterForRequester({character, authorizationClass: "peer"});

			expect(JSON.stringify(first)).toBe(JSON.stringify(second));
			expect(first.ownerAccountId).toBeUndefined();
			expect(JSON.stringify(first)).not.toContain("owner-account");
		});

		it("keeps the peer envelope to its documented keys", () => {
			const peer = computePeerProfile({character: getCharacter()});
			expect(Object.keys(peer).sort()).toEqual(["campaignId", "data", "id", "kind", "projectionRevision", "revision"]);
		});
	});

	describe("identity gating", () => {
		it("treats a hidden identity as non-peer-visible", () => {
			expect(isPeerVisibleIdentity(getCharacter())).toBe(true);
			expect(isPeerVisibleIdentity(getCharacter({projectionPolicy: {version: 1, preset: "private", overrides: {}}}))).toBe(false);
			expect(isPeerVisibleIdentity(getCharacter({projectionPolicy: {version: 1, preset: "table", overrides: {identity: {mode: "hide"}}}}))).toBe(false);
			// A replaced identity is still peer-visible: an alias is something to target.
			expect(isPeerVisibleIdentity(getCharacter({projectionPolicy: {version: 1, preset: "private", overrides: {identity: {mode: "replace", value: {name: "Alias"}}}}}))).toBe(true);
			// A corrupt policy fails closed here too.
			expect(isPeerVisibleIdentity(getCharacter({projectionPolicy: null}))).toBe(false);
		});
	});
});
