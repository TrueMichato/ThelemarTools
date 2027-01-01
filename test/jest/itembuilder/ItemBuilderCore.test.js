import "../charactersheet/setup.js";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/render.js";
import {ItemBuilderCore} from "../../../js/itembuilder/itembuilder-core.js";
import {
	getEligibleUpgrades,
	getGemstoneDescriptor,
	isArmor,
	isShield,
	isSocketable,
	isWeapon,
} from "../../../js/itembuilder/itembuilder-upgrade-rules.js";

const ITEMS = [{
	name: "Longsword",
	source: "PHB",
	type: "M",
	rarity: "none",
	weapon: true,
	dmg1: "1d8",
	dmg2: "1d10",
	dmgType: "S",
	weight: 3,
	value: 1500,
	entries: ["A martial melee weapon."],
}];

const MATERIALS = [{
	name: "Starsteel",
	source: "TGTT",
	appliesTo: ["weapon"],
	damage: 1,
	entries: ["Starsteel holds an impossibly keen edge."],
}];

const UPGRADES = [
	{name: "Balanced", source: "TCAH", upgradeType: ["WU:1"], entries: ["You gain a +1 bonus to attack rolls made with this weapon."]},
	{name: "Superior", source: "TCAH", upgradeType: ["WU:2"], entries: ["Increase the weapon's damage die by one size."]},
	{name: "Journey", source: "TGTT", upgradeType: ["GS:R"], entries: ["The gemstone hums on distant roads."]},
	{name: "Arrow-Catcher", source: "TGTT", upgradeType: ["GS:R"], entries: ["The gemstone catches arrows."]},
];

describe("ItemBuilderCore", () => {
	test("plain item projection copies once without dropping empty collections or aliasing nested data", () => {
		let copies = 0;
		const item = {
			...ITEMS[0],
			entries: [{type: "entries", name: "Ordinary", entries: ["original"]}],
			toJSON () {
				++copies;
				const {toJSON, ...data} = this;
				return data;
			},
		};
		const projected = ItemBuilderCore.projectItem(item);
		expect(copies).toBe(1);
		projected.entries[0].entries[0] = "changed";
		expect(item.entries[0].entries).toEqual(["original"]);
		const empty = {...ITEMS[0], appliedUpgrades: [], socketedGemstones: []};
		expect(ItemBuilderCore.projectItem(empty)).toEqual(empty);
	});

	test("enhanced catalog projection snapshots variant links before later source loads", () => {
		const specificVariant = {name: "+1 Longsword", _baseValue: undefined, _fullEntries: [{wrapped: ["original", undefined]}]};
		const item = {...ITEMS[0], _isEnhanced: true, variants: [{base: ITEMS[0], specificVariant}]};
		const expected = JSON.parse(JSON.stringify(item));
		const projected = ItemBuilderCore.projectItem(item);

		item.variants.push({base: {name: "Added by brew"}});
		specificVariant._fullEntries[0].wrapped.push("added later");
		expect(projected).toStrictEqual(expected);
		projected.variants[0].base.entries.push("display only");
		expect(item.entries).toEqual(["A martial melee weapon."]);
	});

	test("normalizes legacy canonical items into a versioned draft", () => {
		const draft = ItemBuilderCore.normalizeDraft({name: "Legacy", source: "HB", type: "W"});
		expect(draft.version).toBe(ItemBuilderCore.VERSION);
		expect(draft.item).toEqual(expect.objectContaining({name: "Legacy", source: "HB", type: "W"}));
		expect(draft.upgrades).toEqual([]);
	});

	test("normalizes malformed restored collections before validation and serialization", () => {
		const malformed = {
			item: {
				name: "Restored",
				source: "HB",
				type: "W",
				entries: {},
				additionalEntries: "invalid",
				properties: null,
				property: 42,
				attachedSpells: {},
				focus: "wizard",
				effects: false,
				itemPowers: {},
				appliedUpgrades: "Balanced",
				socketedGemstones: {},
			},
			material: {name: "Malformed Material", entries: "invalid", appliesTo: "weapon"},
			upgrades: {name: "Balanced"},
			gemstone: {name: "Journey", upgradeType: "GS:R", entries: {}},
			materialized: {
				item: {entries: null, effects: "invalid", appliedUpgrades: {}, socketedGemstones: "invalid"},
				material: {name: "Old Material", entries: "invalid"},
				upgrades: "invalid",
				gemstone: {name: "Old Gem", effects: {}},
			},
		};

		const draft = ItemBuilderCore.normalizeDraft(malformed);

		for (const prop of ["entries", "additionalEntries", "properties", "property", "attachedSpells", "focus", "effects", "itemPowers", "appliedUpgrades", "socketedGemstones"]) {
			expect(draft.item[prop]).toEqual([]);
		}
		expect(draft.upgrades).toEqual([]);
		expect(draft.material).toEqual(expect.objectContaining({entries: [], appliesTo: []}));
		expect(draft.gemstone).toEqual(expect.objectContaining({upgradeType: [], entries: []}));
		expect(draft.materialized.item).toEqual(expect.objectContaining({entries: [], effects: [], appliedUpgrades: [], socketedGemstones: []}));
		expect(draft.materialized.upgrades).toEqual([]);
		expect(draft.materialized.gemstone.effects).toEqual([]);
		expect(() => ItemBuilderCore.validate(draft)).not.toThrow();
		expect(() => ItemBuilderCore.serialize(draft)).not.toThrow();
	});

	test("preserves canonical collection data while normalizing nested composition fields", () => {
		const saved = {
			item: {
				name: "Canonical",
				source: "HB",
				type: "M",
				entries: ["Description"],
				additionalEntries: [{type: "entries", entries: ["More"]}],
				property: ["F"],
				attachedSpells: ["fireball|phb"],
				focus: ["Wizard"],
				effects: [{type: "itemTag", tag: "Magical"}],
				itemPowers: [{id: "power", name: "Power"}],
			},
			upgrades: [{name: "Balanced", source: "TCAH", upgradeType: ["WU:1"], prerequisite: [{item: ["any weapon"]}], entries: ["Effect"]}],
			gemstone: {name: "Journey", source: "TGTT", upgradeType: ["GS:R"], effects: [{type: "speedBonus", value: 10}]},
		};

		const draft = ItemBuilderCore.normalizeDraft(saved);

		expect(draft.item.entries).toEqual(saved.item.entries);
		expect(draft.item.additionalEntries).toEqual(saved.item.additionalEntries);
		expect(draft.item.property).toEqual(saved.item.property);
		expect(draft.item.attachedSpells).toEqual(saved.item.attachedSpells);
		expect(draft.item.focus).toEqual(saved.item.focus);
		expect(draft.item.effects).toEqual(saved.item.effects);
		expect(draft.item.itemPowers).toEqual(saved.item.itemPowers);
		expect(draft.upgrades).toEqual(saved.upgrades);
		expect(draft.gemstone).toEqual(saved.gemstone);
	});

	test("preserves the canonical boolean spellcasting focus flag", () => {
		const draft = ItemBuilderCore.normalizeDraft({
			item: {name: "Focus", source: "HB", type: "SCF", focus: true},
		});

		expect(draft.item.focus).toBe(true);
		expect(ItemBuilderCore.serialize(draft).focus).toBe(true);
	});

	test("deduplicates catalog entities by case-insensitive UID", () => {
		const entities = ItemBuilderCore.dedupeCatalog([
			{name: "Adamant", source: "TGTT", marker: "site"},
			{name: "adamant", source: "tgtt", marker: "brew"},
			{name: "Adamant", source: "ALT", marker: "other source"},
		]);

		expect(entities).toEqual([
			{name: "Adamant", source: "TGTT", marker: "site"},
			{name: "Adamant", source: "ALT", marker: "other source"},
		]);
	});

	test("keeps canonical composition reference-only and projects mechanics for previews", () => {
		const preset = structuredClone(ITEMS[0]);
		let draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.item.name = "Wayfarer's Starblade";
		draft.material = {name: "Starsteel", source: "TGTT"};
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		draft.gemstone = {name: "Journey", source: "TGTT"};

		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const out = ItemBuilderCore.serialize(draft, catalogs);

		expect(out).toEqual(expect.objectContaining({
			name: "Wayfarer's Starblade",
			source: "HB",
			baseItem: "Longsword|PHB",
			type: "M|PHB",
			dmg1: "1d8",
			material: {name: "Starsteel", source: "TGTT"},
		}));
		expect(out.appliedUpgrades).toEqual([{name: "Balanced", source: "TCAH"}]);
		expect(out.socketedGemstones).toEqual([{name: "Journey", source: "TGTT"}]);
		expect(out).not.toHaveProperty("bonusWeaponAttack");
		expect(out).not.toHaveProperty("effects");
		expect(out.entries.map(it => it?.name).filter(Boolean)).not.toEqual(expect.arrayContaining([
			"Item Builder: Material - Starsteel",
			"Item Builder: Upgrade - Balanced",
			"Item Builder: Gem - Journey",
		]));

		const preview = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(preview).toEqual(expect.objectContaining({dmg1: "1d10", bonusWeaponAttack: 1}));
		expect(preview.effects).toContainEqual(expect.objectContaining({type: "speedBonus", value: 10}));
		expect(preview.entries.map(it => it?.name).filter(Boolean)).toEqual(expect.arrayContaining([
			"Item Builder: Material - Starsteel",
			"Item Builder: Upgrade - Balanced",
			"Item Builder: Gem - Journey",
		]));
		expect(preset).toEqual(ITEMS[0]);
		expect(MATERIALS[0]).not.toHaveProperty("_materialEffects");
	});

	test("serializing the same draft is deterministic and does not compound bonuses", () => {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		expect(ItemBuilderCore.serialize(draft, catalogs)).toEqual(ItemBuilderCore.serialize(draft, catalogs));
		expect(ItemBuilderCore.serialize(draft, catalogs)).not.toHaveProperty("bonusWeaponAttack");
		expect(ItemBuilderCore.projectForPreview(draft, catalogs).bonusWeaponAttack).toBe(1);
	});

	test("re-importing a serialized item is idempotent", () => {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		draft.gemstone = {name: "Journey", source: "TGTT"};
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const first = ItemBuilderCore.serialize(draft, catalogs);

		expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(first), catalogs)).toEqual(first);
	});

	test("normalizes an already-projected legacy builder item without cumulative drift", () => {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);

		const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(legacyProjected), catalogs);

		expect(canonical.dmg1).toBe("1d8");
		expect(canonical).not.toHaveProperty("bonusWeaponAttack");
		expect(canonical).not.toHaveProperty("effects");
		expect(ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs)).toEqual(legacyProjected);
	});

	test("deprojects additive authored overrides from legacy materialized items idempotently", () => {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.item.bonusWeaponAttack = 2;
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.bonusWeaponAttack).toBe(3);

		const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(legacyProjected), catalogs);
		expect(canonical.bonusWeaponAttack).toBe(2);
		expect(ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs).bonusWeaponAttack).toBe(3);

		const secondCanonical = ItemBuilderCore.serialize(
			ItemBuilderCore.fromItem(ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs)),
			catalogs,
		);
		expect(secondCanonical).toEqual(canonical);
	});

	test.each([["Darkmetal", 19, 1, 1], ["Staradamant", 23, 0, 2]])(
		"preserves authored shield AC when reopening historical and current %s previews",
		(name, protection, historicalBonus, currentBonus) => {
			const material = {name, source: "TGTT", protection, appliesTo: ["shield"]};
			const raw = {name: "Custom Shield", source: "HB", type: "S|XPHB", acBonus: 3, bonusAc: "+1", material: {name, source: "TGTT"}};
			const historical = {
				...raw,
				acBonus: raw.acBonus + historicalBonus,
				entries: [{type: "entries", name: `Item Builder: Material - ${name}`, entries: ["Legacy material rules."]}],
			};
			const catalogs = {materials: [material]};
			const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(historical), catalogs);
			expect(canonical).toMatchObject({acBonus: 3, bonusAc: "+1"});
			const preview = ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs);
			expect(preview.acBonus).toBe(3 + currentBonus);
			expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(preview), catalogs)).toEqual(canonical);
			const projected = ItemBuilderCore.projectItem(canonical, catalogs);
			expect(Renderer.item.getRenderedDamageAndProperties(projected)[0]).toContain(`AC +${3 + currentBonus}`);
		},
	);

	test.each([{}, {acBonus: 0}])("preserves an ac-backed shield's separate AC field (%j)", separateAc => {
		const material = {name: "Staradamant", source: "TGTT", protection: 23, critical: 1, appliesTo: ["shield"]};
		const raw = {
			name: "Custom Shield",
			source: "HB",
			type: "S|XPHB",
			rarity: "none",
			ac: 2,
			critThreshold: 18,
			...separateAc,
			material: {name: material.name, source: material.source},
		};
		const catalogs = {materials: [material]};
		const preview = ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(raw), catalogs);
		expect(preview).toMatchObject({ac: 2, acBonus: 2, critThreshold: 18});
		expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(preview), catalogs)).toEqual(raw);
	});

	test("deprojects material and upgrade damage-die overrides without repeated drift", () => {
		const preset = {...ITEMS[0]};
		delete preset.dmg2;
		const catalogs = {items: [preset], materials: MATERIALS, upgrades: UPGRADES};
		for (const composition of [
			{material: {name: "Starsteel", source: "TGTT"}},
			{upgrades: [{name: "Superior", source: "TCAH"}]},
		]) {
			const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
			draft.item.dmg1 = "1d8";
			Object.assign(draft, composition);
			const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
			expect(legacyProjected.dmg1).toBe("1d10");

			const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(legacyProjected), catalogs);
			expect(canonical.dmg1).toBe("1d8");
			expect(ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs).dmg1).toBe("1d10");
			expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(canonical), catalogs)).toEqual(canonical);
		}
	});

	test.each([
		{
			label: "a clamped Gold damage reduction",
			item: {dmg1: "1d4"},
			composition: {material: {name: "Gold", source: "TGTT"}},
			expectedProjected: {dmg1: "1d4"},
			expectedField: "dmg1",
		},
		{
			label: "a saturated Gold critical threshold",
			item: {critThreshold: 19},
			composition: {material: {name: "Gold", source: "TGTT"}},
			expectedProjected: {critThreshold: 20},
			expectedField: "critThreshold",
		},
		// Superior now walks the Thelemar progression, so the ladder's cap moved from 1d12
		// to 3d10 and these cases moved with it. 1d12, 3d12 and 2d12+3 all invert cleanly
		// now -- pinned below in "formerly clamped Superior dice".
		{
			label: "a clamped Superior damage increase",
			item: {dmg1: "3d10"},
			composition: {upgrades: [{name: "Superior", source: "TCAH"}]},
			expectedProjected: {dmg1: "3d10"},
			expectedField: "dmg1",
		},
		{
			// One rung below the cap: 3d8 and 3d10 BOTH project to 3d10.
			label: "a clamped Superior modified-dice increase",
			item: {dmg1: "3d8 + 2"},
			composition: {upgrades: [{name: "Superior", source: "TCAH"}]},
			expectedProjected: {dmg1: "3d10 + 2"},
			expectedField: "dmg1",
		},
		{
			// Not clamped -- Superior moves this die properly now. It is ambiguous because
			// `DIE_EQUIVALENTS` declares 2d4 to sit on the SAME RUNG as 1d12, so both
			// project to 2d6 and neither is a better guess at what the author typed.
			label: "a Superior increase off a rung shared with an equivalent die",
			item: {dmg1: "1d12"},
			composition: {upgrades: [{name: "Superior", source: "TCAH"}]},
			expectedProjected: {dmg1: "2d6"},
			expectedField: "dmg1",
		},
		{
			// The same collision with a modifier attached: 2d12 and 3d6 share a rung.
			label: "a modified Superior increase off a shared rung",
			item: {dmg1: "2d12 + 3"},
			composition: {upgrades: [{name: "Superior", source: "TCAH"}]},
			expectedProjected: {dmg1: "3d8 + 3"},
			expectedField: "dmg1",
		},
		{
			label: "an unsupported damage expression with no candidate base",
			item: {dmg1: "d8"},
			composition: {upgrades: [{name: "Superior", source: "TCAH"}]},
			expectedProjected: {dmg1: "d8"},
			expectedField: "dmg1",
		},
	])("blocks legacy deprojection of $label without guessing an authored base", ({
		item,
		composition,
		expectedProjected,
		expectedField,
	}) => {
		const gold = {
			name: "Gold",
			source: "TGTT",
			appliesTo: ["weapon"],
			damage: -1,
			critical: -1,
			entries: ["Gold is soft."],
		};
		const catalogs = {items: ITEMS, materials: [...MATERIALS, gold], upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		Object.assign(draft.item, item);
		Object.assign(draft, composition);
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected).toEqual(expect.objectContaining(expectedProjected));
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		const validation = ItemBuilderCore.validate(restored, catalogs);
		expect(validation.isValid).toBe(false);
		expect(validation.errors).toContainEqual(expect.objectContaining({
			field: expectedField,
			message: expect.stringMatching(/cannot be uniquely reversed/i),
		}));

		const failSafe = ItemBuilderCore.serialize(restored, catalogs);
		expect(failSafe).toEqual(expect.objectContaining(expectedProjected));
		expect(failSafe.entries).toEqual(legacyProjected.entries);
		expect(failSafe).not.toHaveProperty("baseItem");
		expect(failSafe).not.toHaveProperty("material");
		expect(failSafe).not.toHaveProperty("appliedUpgrades");
		expect(failSafe).not.toHaveProperty("socketedGemstones");
	});

	test("keeps an unresolved legacy fail-safe serialization idempotent", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.item.dmg1 = "d8";
		draft.upgrades = [{name: "Superior", source: "TCAH"}];
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		const failSafe = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(legacyProjected), catalogs);
		const restored = ItemBuilderCore.fromItem(failSafe);

		expect(ItemBuilderCore.validate(restored, catalogs).errors).toContainEqual(expect.objectContaining({
			field: "composition",
			message: expect.stringMatching(/composition references are no longer available/i),
		}));
		expect(ItemBuilderCore.serialize(restored, catalogs)).toEqual(failSafe);
	});

	test("deprojects an ordinary invertible legacy damage transformation exactly once", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.dmg1).toBe("1d10");
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		expect(ItemBuilderCore.validate(restored, catalogs).isValid).toBe(true);
		const canonical = ItemBuilderCore.serialize(restored, catalogs);
		expect(canonical.dmg1).toBe("1d8");
		expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(canonical), catalogs)).toEqual(canonical);
	});

	// 2d8, not 3d8: 3d8 now sits one rung below the ladder's cap, so 3d8 and 3d10 both
	// project to 3d10 and the migration stops being invertible. Mid-ladder is the only
	// place this claim can be made.
	test("preserves dice count and modifiers through an invertible Superior migration", () => {
		const preset = {...ITEMS[0]};
		delete preset.dmg2;
		const catalogs = {items: [preset], materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.item.dmg1 = "2d8 + 2";
		draft.upgrades = [{name: "Superior", source: "TCAH"}];
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.dmg1).toBe("2d10 + 2");
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		expect(ItemBuilderCore.validate(restored, catalogs).isValid).toBe(true);
		expect(ItemBuilderCore.serialize(restored, catalogs).dmg1).toBe("2d8 + 2");
	});

	/**
	 * `3d12` used to be listed as a "clamped Superior" case, on the reasoning that the
	 * transform did nothing to it and so could not be reversed. Both halves were wrong
	 * together: it IS a fixed point (3d12 is off the Thelemar ladder entirely, so Superior
	 * legitimately cannot move it), but being a fixed point does not make it ambiguous --
	 * nothing else lands on 3d12 either, so the base is recoverable exactly.
	 *
	 * Asserted as a round trip rather than a projection, because "the die did not move" and
	 * "the builder can still get back to what the author typed" are separate claims and only
	 * the second is what the clamped-case list was ever about.
	 */
	test("round-trips an off-ladder 3d12, which Superior legitimately cannot move", () => {
		const preset = {...ITEMS[0]};
		delete preset.dmg2;
		const catalogs = {items: [preset], materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.item.dmg1 = "3d12";
		draft.upgrades = [{name: "Superior", source: "TCAH"}];

		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.dmg1).toBe("3d12");

		const restored = ItemBuilderCore.fromItem(legacyProjected);
		expect(ItemBuilderCore.validate(restored, catalogs).isValid).toBe(true);
		expect(ItemBuilderCore.serialize(restored, catalogs).dmg1).toBe("3d12");
	});

	/**
	 * The regression that the rung-mate fix above exists for.
	 *
	 * Before it, a modifier suppressed the ladder candidates entirely, leaving only
	 * same-count variants. `2d12 + 3` projects to `3d8 + 3`, and `3d6 + 3` -- a same-count
	 * variant sharing 2d12's rung -- projects there too. The search found `3d6 + 3`, called
	 * it unique, and deprojected to it with NO validation error. A silently wrong authored
	 * value is worse than a refusal, so this pins that it is refused.
	 */
	test("refuses a shared-rung deprojection instead of silently picking the wrong base", () => {
		const preset = {...ITEMS[0]};
		delete preset.dmg2;
		const catalogs = {items: [preset], materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.item.dmg1 = "2d12 + 3";
		draft.upgrades = [{name: "Superior", source: "TCAH"}];

		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.dmg1).toBe("3d8 + 3");

		const validation = ItemBuilderCore.validate(ItemBuilderCore.fromItem(legacyProjected), catalogs);
		expect(validation.isValid).toBe(false);
		// Specifically: it names BOTH rung-mates, so the refusal is about the collision and
		// not about the die being unrecognised.
		expect(validation.errors[0].message).toMatch(/2d12/);
		expect(validation.errors[0].message).toMatch(/3d6/);
	});

	test("deprojects composed Gold and Superior damage transforms in forward order without drift", () => {
		const gold = {
			name: "Gold",
			source: "TGTT",
			appliesTo: ["weapon"],
			damage: -1,
			entries: ["Gold is soft."],
		};
		const preset = {...ITEMS[0], dmg1: "3d12", dmg2: "3d12"};
		const catalogs = {items: [preset], materials: [gold], upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.material = {name: "Gold", source: "TGTT"};
		draft.upgrades = [{name: "Superior", source: "TCAH"}];
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected).toEqual(expect.objectContaining({dmg1: "3d12", dmg2: "3d12"}));

		const restored = ItemBuilderCore.fromItem(legacyProjected);
		expect(ItemBuilderCore.validate(restored, catalogs).isValid).toBe(true);
		const canonical = ItemBuilderCore.serialize(restored, catalogs);
		expect(canonical).toEqual(expect.objectContaining({dmg1: "3d12", dmg2: "3d12"}));
		expect(ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs))
			.toEqual(expect.objectContaining({dmg1: "3d12", dmg2: "3d12"}));
		expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(canonical), catalogs)).toEqual(canonical);
	});

	test("blocks a saturated legacy gemstone charge maximum", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.item.charges = 2;
		draft.gemstone = {name: "Arrow-Catcher", source: "TGTT"};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.charges).toBe(3);
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		const validation = ItemBuilderCore.validate(restored, catalogs);
		expect(validation.isValid).toBe(false);
		expect(validation.errors).toContainEqual(expect.objectContaining({
			field: "charges",
			message: expect.stringMatching(/cannot be uniquely reversed/i),
		}));
		expect(ItemBuilderCore.serialize(restored, catalogs)).toEqual(expect.objectContaining({charges: 3}));
	});

	test.each([
		{
			label: "an authored Heavy property duplicated by a material addition",
			authored: ["H"],
			effects: [{type: "addProperty", properties: ["H"]}],
			projected: ["H"],
		},
		{
			label: "an authored Heavy property erased by a material removal",
			authored: ["H"],
			effects: [{type: "removeProperty", properties: ["H"]}],
			projected: [],
		},
		{
			label: "an authored Versatile property duplicated by a property ladder",
			authored: ["2H", "V"],
			effects: [{type: "propertyLadder", ladder: {"2H": "V", "_": "L", "L": "F"}}],
			projected: ["V"],
		},
	])("blocks legacy deprojection of $label", ({authored, effects, projected}) => {
		const preset = {...ITEMS[0], property: []};
		const material = {name: "Property Material", source: "HB", appliesTo: ["weapon"], effects};
		const catalogs = {items: [preset], materials: [material], upgrades: []};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.item.property = authored;
		draft.material = {name: material.name, source: material.source};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected.property).toEqual(projected);
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		expect(ItemBuilderCore.validate(restored, catalogs).errors).toContainEqual(expect.objectContaining({
			field: "property",
			message: expect.stringMatching(/cannot be uniquely reversed/i),
		}));
		const failSafe = ItemBuilderCore.serialize(restored, catalogs);
		expect(failSafe.property).toEqual(projected);
		expect(failSafe).not.toHaveProperty("baseItem");
		expect(failSafe).not.toHaveProperty("material");
	});

	test.each([
		{
			label: "a no-Strength-requirement override",
			preset: {name: "Plate", source: "PHB", type: "HA", armor: true, strength: 13},
			item: {strength: 15},
			material: {effects: [{type: "armorNoStrengthRequirement"}]},
			expectedField: "strength",
			expectedProjected: {strength: null},
		},
		{
			label: "a rounded density projection",
			preset: {...ITEMS[0], weight: 4},
			item: {weight: 6},
			material: {weightMultiplier: 0.5},
			expectedField: "weight",
			expectedProjected: {weight: 3},
		},
		{
			label: "a rounded range projection",
			preset: {...ITEMS[0], type: "R", range: "80/320"},
			item: {range: "81/321"},
			material: {effects: [{type: "rangeMultiplier", value: 1.5}]},
			expectedField: "range",
			expectedProjected: {range: "121/481"},
		},
	])("blocks legacy deprojection of $label", ({preset, item, material, expectedField, expectedProjected}) => {
		material = {name: "Projection Material", source: "HB", appliesTo: ["weapon", "armor"], ...material};
		const catalogs = {items: [preset], materials: [material], upgrades: []};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		Object.assign(draft.item, item);
		draft.material = {name: material.name, source: material.source};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected).toEqual(expect.objectContaining(expectedProjected));
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		expect(ItemBuilderCore.validate(restored, catalogs).errors).toContainEqual(expect.objectContaining({
			field: expectedField,
			message: expect.stringMatching(/cannot be uniquely reversed/i),
		}));
		const failSafe = ItemBuilderCore.serialize(restored, catalogs);
		expect(failSafe).toEqual(expect.objectContaining(expectedProjected));
		expect(failSafe).not.toHaveProperty("material");
	});

	test("does not apply legacy ambiguity checks to a current reference-only draft", () => {
		const preset = {...ITEMS[0], property: ["H"]};
		const material = {
			name: "Darkmetal",
			source: "HB",
			appliesTo: ["weapon"],
			effects: [{type: "addProperty", properties: ["H"]}],
		};
		const catalogs = {items: [preset], materials: [material], upgrades: []};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), preset, {source: "HB"});
		draft.material = {name: material.name, source: material.source};

		expect(ItemBuilderCore.validate(draft, catalogs).isValid).toBe(true);
		expect(ItemBuilderCore.serialize(draft, catalogs).material).toEqual({name: "Darkmetal", source: "HB"});
	});

	test("blocks gemstone recharge overwrites even when the authored charge maximum is invertible", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.item.charges = 5;
		draft.gemstone = {name: "Arrow-Catcher", source: "TGTT"};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		expect(legacyProjected).toEqual(expect.objectContaining({
			charges: 5,
			recharge: "dawn",
			rechargeAmount: "{@dice 1d3}",
		}));

		const restored = ItemBuilderCore.fromItem(legacyProjected);
		expect(ItemBuilderCore.validate(restored, catalogs).errors).toEqual(expect.arrayContaining([
			expect.objectContaining({field: "recharge"}),
			expect.objectContaining({field: "rechargeAmount"}),
		]));
		const failSafe = ItemBuilderCore.serialize(restored, catalogs);
		expect(failSafe).toEqual(expect.objectContaining({
			charges: 5,
			recharge: "dawn",
			rechargeAmount: "{@dice 1d3}",
		}));
		expect(failSafe).not.toHaveProperty("socketedGemstones");
	});

	test("preserves explicit authored mechanics while projecting composition around them", () => {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.item.bonusWeaponAttack = 2;
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};

		const canonical = ItemBuilderCore.serialize(draft, catalogs);

		expect(canonical.bonusWeaponAttack).toBe(2);
		expect(ItemBuilderCore.projectForPreview(draft, catalogs).bonusWeaponAttack).toBe(3);
		expect(ItemBuilderCore.serialize(ItemBuilderCore.fromItem(canonical), catalogs).bonusWeaponAttack).toBe(2);
	});

	test("changing a re-imported composition removes old projections", () => {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		draft.gemstone = {name: "Journey", source: "TGTT"};
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const reimported = ItemBuilderCore.fromItem(ItemBuilderCore.serialize(draft, catalogs));
		reimported.material = null;
		reimported.upgrades = [];
		reimported.gemstone = null;
		reimported.item.name = "Reworked Blade";

		const reworked = ItemBuilderCore.serialize(reimported, catalogs);

		expect(reworked).toEqual(expect.objectContaining({
			name: "Reworked Blade",
			weight: ITEMS[0].weight,
			value: ITEMS[0].value,
			dmg1: ITEMS[0].dmg1,
		}));
		expect(reworked).not.toHaveProperty("bonusWeaponAttack");
		expect(reworked).not.toHaveProperty("material");
		expect(reworked).not.toHaveProperty("appliedUpgrades");
		expect(reworked).not.toHaveProperty("socketedGemstones");
		expect(reworked).not.toHaveProperty("effects");
	});

	test("reports field errors and preserves unresolved references as warnings", () => {
		const draft = ItemBuilderCore.createDraft();
		draft.item.name = "";
		draft.material = {name: "Missing", source: "HB"};
		const result = ItemBuilderCore.validate(draft, {materials: []});
		expect(result.isValid).toBe(false);
		expect(result.errors).toContainEqual(expect.objectContaining({field: "name"}));
		expect(result.errors).toContainEqual(expect.objectContaining({field: "source"}));
		expect(result.warnings).toContainEqual(expect.objectContaining({field: "material"}));
	});

	test("keeps unresolved non-legacy provenance as warnings and serialized references", () => {
		const item = {
			name: "Unavailable Composition",
			source: "HB",
			type: "M|PHB",
			baseItem: "Missing Blade|HB",
			material: {name: "Missing Material", source: "HB"},
			appliedUpgrades: [{name: "Missing Upgrade", source: "HB"}],
			socketedGemstones: [{name: "Missing Gem", source: "HB"}],
		};
		const draft = ItemBuilderCore.fromItem(item);
		const validation = ItemBuilderCore.validate(draft, {items: [], materials: [], upgrades: []});

		expect(validation.isValid).toBe(true);
		expect(validation.errors).toEqual([]);
		expect(validation.warnings.map(it => it.field)).toEqual(["preset", "material", "upgrades", "gemstone"]);
		expect(ItemBuilderCore.serialize(draft, {items: [], materials: [], upgrades: []})).toEqual(expect.objectContaining(item));
	});

	test("blocks unresolved legacy deprojection and serializes without active provenance", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		draft.upgrades = [{name: "Balanced", source: "TCAH"}];
		draft.gemstone = {name: "Journey", source: "TGTT"};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		const restored = ItemBuilderCore.fromItem(legacyProjected);
		const unresolvedCatalogs = {items: [], materials: [], upgrades: []};

		const validation = ItemBuilderCore.validate(restored, unresolvedCatalogs);
		expect(validation.isValid).toBe(false);
		expect(validation.errors).toEqual(expect.arrayContaining([
			expect.objectContaining({field: "preset", message: expect.stringMatching(/legacy projected item/i)}),
			expect.objectContaining({field: "material", message: expect.stringMatching(/legacy projected item/i)}),
			expect.objectContaining({field: "upgrades", message: expect.stringMatching(/legacy projected item/i)}),
			expect.objectContaining({field: "gemstone", message: expect.stringMatching(/legacy projected item/i)}),
		]));
		expect(restored.material).toEqual({name: "Starsteel", source: "TGTT"});
		expect(restored.upgrades).toEqual([{name: "Balanced", source: "TCAH"}]);
		expect(restored.gemstone).toEqual({name: "Journey", source: "TGTT"});

		const failSafe = ItemBuilderCore.serialize(restored, unresolvedCatalogs);
		expect(failSafe).toEqual(expect.objectContaining({
			dmg1: "1d10",
			bonusWeaponAttack: 1,
		}));
		expect(failSafe.effects).toContainEqual(expect.objectContaining({type: "speedBonus", value: 10}));
		expect(failSafe).not.toHaveProperty("baseItem");
		expect(failSafe).not.toHaveProperty("material");
		expect(failSafe).not.toHaveProperty("appliedUpgrades");
		expect(failSafe).not.toHaveProperty("socketedGemstones");
		expect(ItemBuilderCore.projectForPreview(restored, unresolvedCatalogs)).toEqual(failSafe);
	});

	test("rejects same-name wrong-source legacy presets and materials without deprojecting them", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		const restored = ItemBuilderCore.fromItem(legacyProjected);
		const wrongSourceCatalogs = {
			items: [{...ITEMS[0], source: "XPHB", dmg1: "1d12"}],
			materials: [{...MATERIALS[0], source: "ALT", damage: -1}],
			upgrades: UPGRADES,
		};

		const validation = ItemBuilderCore.validate(restored, wrongSourceCatalogs);
		expect(validation.isValid).toBe(false);
		expect(validation.errors).toEqual(expect.arrayContaining([
			expect.objectContaining({field: "preset", message: expect.stringMatching(/unavailable/i)}),
			expect.objectContaining({field: "material", message: expect.stringMatching(/unavailable/i)}),
		]));

		const failSafe = ItemBuilderCore.serialize(restored, wrongSourceCatalogs);
		expect(failSafe.dmg1).toBe(legacyProjected.dmg1);
		expect(failSafe.entries).toEqual(legacyProjected.entries);
		expect(failSafe).not.toHaveProperty("baseItem");
		expect(failSafe).not.toHaveProperty("material");
	});

	test("permits name-only fallback for source-less legacy references", () => {
		const catalogs = {items: ITEMS, materials: MATERIALS, upgrades: UPGRADES};
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), ITEMS[0], {source: "HB"});
		draft.material = {name: "Starsteel", source: "TGTT"};
		const legacyProjected = ItemBuilderCore.projectForPreview(draft, catalogs);
		legacyProjected.baseItem = "longsword|";
		legacyProjected.material = {name: "starsteel", source: ""};
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		expect(ItemBuilderCore.validate(restored, catalogs).isValid).toBe(true);
		const canonical = ItemBuilderCore.serialize(restored, catalogs);
		expect(canonical).toEqual(expect.objectContaining({
			baseItem: "Longsword|PHB",
			dmg1: "1d8",
			material: {name: "starsteel", source: "TGTT"},
		}));
		expect(ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs).dmg1).toBe("1d10");
	});

	test("restores provenance from an emitted item", () => {
		const item = {
			name: "Restored",
			source: "HB",
			type: "M|PHB",
			baseItem: "Longsword|PHB",
			material: {name: "Starsteel", source: "TGTT"},
			appliedUpgrades: [{name: "Balanced", source: "TCAH"}],
			socketedGemstones: [{name: "Journey", source: "TGTT"}],
		};
		const draft = ItemBuilderCore.fromItem(item);
		expect(draft.preset).toEqual({name: "Longsword", source: "PHB"});
		expect(draft.material).toEqual(item.material);
		expect(draft.upgrades).toEqual(item.appliedUpgrades);
		expect(draft.gemstone).toEqual(item.socketedGemstones[0]);
	});

	test("preserves material role, resonance, and incorporated quantity in the canonical reference", () => {
		const draft = ItemBuilderCore.createDraft({source: "HB"});
		draft.material = {
			name: "Dragonbone",
			source: "TGTT",
			role: "strikingSurface",
			resonance: {name: "Ember Domain", source: "TGTT"},
			quantity: 4,
		};

		expect(ItemBuilderCore.serialize(draft).material).toEqual(draft.material);
	});

	test("preserves both equipped resonances in canonical data, item details, and portable exports", () => {
		const refs = [{name: "Ember Domain", source: "TGTT"}, {name: "Storm Domain", source: "TGTT"}];
		const resonances = refs.map(ref => ({...ref, entries: [`${ref.name} rules`]}));
		const item = {...ITEMS[0], material: {name: "Starsteel", source: "TGTT", resonance: refs}};
		const catalogs = {materials: MATERIALS, resonances};
		const draft = ItemBuilderCore.fromItem(item);
		delete draft.material.resonance[1].source;

		expect(ItemBuilderCore.serialize(draft, catalogs).material.resonance).toEqual(refs);
		const projected = ItemBuilderCore.projectItem(item, catalogs);
		expect(projected._compositionRaw.material.resonance).toEqual(refs);
		expect(projected._compositionSearch).toEqual(expect.arrayContaining(refs.map(ref => ref.name)));
		expect(projected._composition.displayEntries.filter(entry => entry.name?.startsWith("Resonance:"))).toEqual(
			resonances.map(ref => ({type: "entries", name: `Resonance: ${ref.name} (TGTT)`, entries: ref.entries})),
		);
		const {brew, missing} = ItemBuilderCore.getPortableBrew({items: [projected], catalogs});
		expect(missing).toEqual([]);
		expect(brew.item[0].material.resonance).toEqual(refs);
		expect(brew.draconicResonance).toEqual(resonances);
		const partial = ItemBuilderCore.resolveComposition(item, {...catalogs, resonances: [resonances[1]]});
		expect(partial.resolved.resonances).toEqual([resonances[1]]);
		expect(partial.missing).toEqual([{kind: "resonance", ref: refs[0]}]);
	});

	test("projects canonical composition idempotently for site rendering and search", () => {
		const item = {
			...ITEMS[0],
			material: {name: "Starsteel", source: "TGTT"},
			appliedUpgrades: [{name: "Balanced", source: "TCAH"}],
			socketedGemstones: [{name: "Journey", source: "TGTT"}],
		};
		const catalogs = {materials: MATERIALS, upgrades: UPGRADES};

		const first = ItemBuilderCore.projectItem(item, catalogs);
		const second = ItemBuilderCore.projectItem(first, catalogs);

		expect(first.dmg1).toBe("1d10");
		expect(first.bonusWeaponAttack).toBe(1);
		expect(second).toEqual(first);
		expect(first._compositionRaw).toEqual(item);
		expect(first._compositionSearch).toEqual(expect.arrayContaining(["Starsteel", "Balanced", "Journey"]));
		expect(first._composition.displayEntries).toHaveLength(3);
		expect(first.entries.map(it => it?.name).filter(Boolean)).not.toEqual(expect.arrayContaining([
			"Item Builder: Material - Starsteel",
			"Item Builder: Upgrade - Balanced",
			"Item Builder: Gem - Journey",
		]));
	});

	test("applies case-variant duplicate upgrade UIDs only once", () => {
		const item = {
			...ITEMS[0],
			appliedUpgrades: [
				{name: "Balanced", source: "TCAH"},
				{name: "balanced", source: "tcah"},
			],
		};

		const projected = ItemBuilderCore.projectItem(item, {upgrades: UPGRADES});

		expect(projected.bonusWeaponAttack).toBe(1);
		expect(projected._compositionRaw.appliedUpgrades).toEqual([{name: "Balanced", source: "TCAH"}]);
	});

	test("migrates generated legacy composition only when the catalog match is unique", () => {
		const legacy = {
			...ITEMS[0],
			entries: [
				...ITEMS[0].entries,
				{type: "entries", name: "Item Builder: Material - Starsteel", entries: ["Legacy material prose."]},
				{type: "entries", name: "Item Builder: Upgrade - Balanced", entries: ["Legacy upgrade prose."]},
			],
		};
		const unique = ItemBuilderCore.migrateLegacyComposition(legacy, {materials: MATERIALS, upgrades: UPGRADES});
		expect(unique.item.material).toEqual({name: "Starsteel", source: "TGTT"});
		expect(unique.item.appliedUpgrades).toEqual([{name: "Balanced", source: "TCAH"}]);
		expect(unique.warnings).toEqual([]);

		const ambiguous = ItemBuilderCore.migrateLegacyComposition(legacy, {
			materials: [...MATERIALS, {...MATERIALS[0], source: "ALT"}],
			upgrades: UPGRADES,
		});
		expect(ambiguous.item).not.toHaveProperty("material");
		expect(ambiguous.item.entries).toEqual(legacy.entries);
		expect(ambiguous.warnings).toContainEqual(expect.objectContaining({kind: "Material", reason: "ambiguous"}));

		const projectedAmbiguous = ItemBuilderCore.projectItem(legacy, {
			materials: [...MATERIALS, {...MATERIALS[0], source: "ALT"}],
			upgrades: UPGRADES,
		});
		expect(projectedAmbiguous.entries).toContainEqual(expect.objectContaining({
			name: "Item Builder: Material - Starsteel",
			entries: ["Legacy material prose."],
		}));
	});

	test("builds an importable portable brew with the exact composition dependency closure", () => {
		const resonance = {name: "Ember Domain", source: "TGTT", entries: ["Embers answer the bearer."], _entityType: "draconicResonance"};
		const item = {
			...ITEMS[0],
			source: "HB",
			material: {
				name: "Starsteel",
				source: "TGTT",
				role: "strikingSurface",
				resonance: {name: resonance.name, source: resonance.source},
			},
			appliedUpgrades: [{name: "Balanced", source: "TCAH"}],
			socketedGemstones: [{name: "Journey", source: "TGTT"}],
			bonusWeaponAttack: undefined,
		};
		const sourceMeta = [{json: "HB", abbreviation: "HB", full: "Homebrew"}, {json: "TGTT", abbreviation: "TGTT", full: "Thelemar"}];
		const {brew, missing} = ItemBuilderCore.getPortableBrew({
			items: [item],
			catalogs: {materials: MATERIALS, upgrades: UPGRADES, resonances: [resonance], sources: sourceMeta},
		});

		expect(missing).toEqual([]);
		expect(brew.item).toEqual([item]);
		expect(brew.itemMaterial).toEqual([MATERIALS[0]]);
		expect(brew.itemUpgrade.map(it => it.name)).toEqual(["Balanced", "Journey"]);
		expect(brew.draconicResonance).toEqual([{name: resonance.name, source: resonance.source, entries: resonance.entries}]);
		expect(brew._meta.sources).toEqual(sourceMeta);
	});
});

describe("shared item upgrade rules", () => {
	test("recognizes canonical type codes with source suffixes", () => {
		expect(isWeapon({type: "M|PHB"})).toBe(true);
		expect(isArmor({type: "HA|PHB"})).toBe(true);
		expect(isShield({type: "S|PHB"})).toBe(true);
		expect(isSocketable({type: "R|PHB"})).toBe(true);
	});

	test("filters upgrade types and applied upgrades", () => {
		const eligible = getEligibleUpgrades({
			item: {type: "M|PHB", appliedUpgrades: [{name: "Balanced"}]},
			upgrades: [
				...UPGRADES,
				{name: "Reinforced", source: "TCAH", upgradeType: ["AU"]},
			],
		});
		expect(eligible.map(it => it.name)).toEqual(["Superior"]);
	});

	test("returns defensive copies of gemstone descriptors", () => {
		const first = getGemstoneDescriptor({name: "Journey"});
		first.effects[0].value = 999;
		expect(getGemstoneDescriptor({name: "Journey"}).effects[0].value).toBe(10);
	});
});

/**
 * `thrownRangeDelta` was added to `applyToItem`'s projection without a matching inverse in the
 * legacy de-projection, which only ever knew how to undo `rangeMultiplier`. A Skyshard dagger
 * therefore gained 20 feet of thrown range on EVERY trip through the builder — 20/60 became
 * 40/80 became 60/100 — and the gain was permanent, because it was baked into the authored
 * value rather than re-derived.
 *
 * The ordering matters and is asserted separately: projection scales and then shifts, so the
 * inverse must unshift before it undivides. A material carrying both would be mis-recovered by
 * the obvious-but-wrong order, and no existing material carries both, so nothing else would
 * catch it.
 */
describe("thrown-range de-projection", () => {
	const SKYSHARD = {
		name: "Skyshard",
		source: "TGTT",
		appliesTo: ["weapon"],
		effects: [{type: "thrownRangeDelta", value: 20}],
		entries: ["Skyshard longs for the horizon."],
	};
	const DAGGER = {
		name: "Dagger",
		source: "PHB",
		type: "M",
		rarity: "none",
		weapon: true,
		dmg1: "1d4",
		dmgType: "P",
		property: ["T"],
		range: "20/60",
		weight: 1,
		value: 200,
		entries: ["A simple melee weapon."],
	};

	function project (catalogs, presetItem, materialRef) {
		const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), presetItem, {source: "HB"});
		if (materialRef) draft.material = materialRef;
		return ItemBuilderCore.projectForPreview(draft, catalogs);
	}

	test("recovers the authored thrown range instead of compounding it", () => {
		const catalogs = {items: [DAGGER], materials: [SKYSHARD], upgrades: []};
		const legacyProjected = project(catalogs, DAGGER, {name: "Skyshard", source: "TGTT"});
		expect(legacyProjected.range).toBe("40/80");

		const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(legacyProjected), catalogs);
		expect(canonical.range).toBe("20/60");
	});

	test("stays put across repeated round trips", () => {
		const catalogs = {items: [DAGGER], materials: [SKYSHARD], upgrades: []};
		let projected = project(catalogs, DAGGER, {name: "Skyshard", source: "TGTT"});

		for (let i = 0; i < 3; ++i) {
			const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(projected), catalogs);
			expect(canonical.range).toBe("20/60");
			projected = ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(canonical), catalogs);
			expect(projected.range).toBe("40/80");
		}
	});

	test("leaves a non-thrown weapon's range alone", () => {
		const bow = {...DAGGER, name: "Shortbow", type: "R", property: [], range: "80/320"};
		const catalogs = {items: [bow], materials: [SKYSHARD], upgrades: []};
		const legacyProjected = project(catalogs, bow, {name: "Skyshard", source: "TGTT"});
		expect(legacyProjected.range).toBe("80/320");

		const canonical = ItemBuilderCore.serialize(ItemBuilderCore.fromItem(legacyProjected), catalogs);
		expect(canonical.range).toBe("80/320");
	});

	test("unshifts before it undivides when a material both scales and shifts", () => {
		// 20/60 → ×2 → 40/120 → +20 → 60/140. The inverse must subtract 20 and THEN halve;
		// halving first gives 30/70 − 20 = 10/50, which is wrong and which nothing else would
		// catch, because no shipped material both scales and shifts.
		expect(ItemBuilderCore._deprojectRange("60/140", 2, 20)).toBe("20/60");
	});

	test("still refuses a multiplier-only range, whose floor rounding is genuinely lossy", () => {
		const scaled = {...SKYSHARD, name: "Skyglass", effects: [{type: "rangeMultiplier", value: 1.5}]};
		const catalogs = {items: [DAGGER], materials: [scaled], upgrades: []};
		const legacyProjected = project(catalogs, DAGGER, {name: "Skyglass", source: "TGTT"});
		const restored = ItemBuilderCore.fromItem(legacyProjected);

		expect(ItemBuilderCore.validate(restored, catalogs).errors).toContainEqual(expect.objectContaining({
			field: "range",
		}));
	});

	// `armorForceHeavy` is the one material projection that overwrites a *category* rather
	// than a number, and it is the only one whose loss is invisible in the projected item:
	// a forced-heavy leather armour is indistinguishable from authored plate, because
	// forcing is idempotent (heavy -> heavy). `_getLegacyDeprojectionAmbiguities` already
	// declares it non-invertible, correctly, and nothing pinned that.
	//
	// The material here carries ONLY the force effect. Darkmetal also blocks on `ac`,
	// `stealth`, `weight` and `value`, so a test built on the real material would still
	// report `isValid === false` with this branch deleted — passing while guarding nothing.
	// Isolating the effect makes `armorType` the sole reason the save is refused.
	describe("a material that overwrites the armor category blocks the round trip", () => {
		const LEATHER = {
			name: "Leather Armor",
			source: "PHB",
			type: "LA",
			rarity: "none",
			armor: true,
			ac: 11,
			armorType: "light",
			weight: 10,
			value: 1000,
			entries: ["Light armor."],
		};
		const FORCER = {
			name: "Forcer",
			source: "TGTT",
			appliesTo: ["armor"],
			effects: [{type: "armorForceHeavy"}],
			entries: ["Forcer armour is unwieldy."],
		};
		const INERT = {
			name: "Inert",
			source: "TGTT",
			appliesTo: ["armor"],
			entries: ["Inert armour is ordinary."],
		};

		const restoreProjected = material => {
			const catalogs = {items: [LEATHER], materials: [FORCER, INERT], upgrades: UPGRADES};
			const draft = ItemBuilderCore.applyPreset(ItemBuilderCore.createDraft({source: "HB"}), LEATHER, {source: "HB"});
			draft.material = {name: material.name, source: material.source};
			const projected = ItemBuilderCore.projectForPreview(draft, catalogs);
			return {projected, validation: ItemBuilderCore.validate(ItemBuilderCore.fromItem(projected), catalogs)};
		};

		test("projects light armor to heavy, losing the authored category", () => {
			const {projected} = restoreProjected(FORCER);
			expect(projected.armorType).toBe("heavy");
		});

		test("refuses the save, naming the armor category as the only unreversible field", () => {
			const {validation} = restoreProjected(FORCER);
			expect(validation.isValid).toBe(false);
			expect(validation.errors.map(e => e.field)).toEqual(["armorType"]);
			expect(validation.errors[0].message).toMatch(/armor category cannot be uniquely reversed/i);
		});

		test("does not block an armor material that leaves the category alone", () => {
			const {projected, validation} = restoreProjected(INERT);
			expect(projected.armorType).toBe("light");
			expect(validation.errors.map(e => e.field)).not.toContain("armorType");
		});
	});
});
