import crypto from "node:crypto";
import fs from "node:fs";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";
import {applySemanticOperation} from "../../../js/hub/hub-semantic-operations.js";
import {resolveReviewedMultiTargetSpell} from "../../../js/hub/hub-multi-target-operations.js";
import {REVIEWED_PEER_SPELLS, resolveReviewedPeerSpell} from "../../../js/hub/hub-reviewed-peer-spells.js";

const registry = createSemanticOperationRegistry();
const SEED = "b".repeat(64);
const WISDOM_MODIFIER = 3;
const catalog = Object.fromEntries(["PHB", "XPHB"].map(source => [
	source,
	JSON.parse(fs.readFileSync(`data/spells/spells-${source.toLowerCase()}.json`, "utf8")).spell,
]));

const HEAL_DICE = [
	{name: "Prayer of Healing", source: "PHB", level: 2, template: "spell.prayer-of-healing.heal", dice: 2, modifier: true, maxTargets: 6, capText: "Up to six creatures"},
	{name: "Prayer of Healing", source: "XPHB", level: 2, template: "spell.prayer-of-healing.heal", dice: 2, modifier: false, maxTargets: 5, capText: "Up to five creatures"},
	{name: "Mass Cure Wounds", source: "PHB", level: 5, template: "spell.mass-cure-wounds.heal", dice: 3, modifier: true, maxTargets: 6, capText: "up to six creatures"},
	{name: "Mass Cure Wounds", source: "XPHB", level: 5, template: "spell.mass-cure-wounds.heal", dice: 5, modifier: true, maxTargets: 6, capText: "up to six creatures"},
];
const HEAL_FIXED = ["PHB", "XPHB"].map(source => ({name: "Heal", source, level: 6, template: "spell.heal.heal"}));
const RESTORATIONS = ["PHB", "XPHB"].flatMap(source => [
	{name: "Lesser Restoration", source, level: 2, prefix: "spell.lesser-restoration.end-", conditions: ["Blinded", "Deafened", "Paralyzed", "Poisoned"]},
	{name: "Greater Restoration", source, level: 5, prefix: "spell.greater-restoration.end-", conditions: ["Charmed", "Petrified"]},
]);

const sourceEntityOf = ({name, source}) => ({type: "spell", uid: `${name}|${source}`.toLowerCase(), version: source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1"});

function args ({name, source, level, template, castLevel = level, count = 1, conditions = []}) {
	const targetCharacters = Array.from({length: count}, (_, index) => ({id: `target-${index}`, targetRef: `ref-${index}`, data: {hp: {current: 5, max: 200}, conditions: structuredClone(conditions)}}));
	return {
		sourceCharacter: {
			id: "source",
			data: {
				abilities: {wis: 16},
				classes: [{name: "Cleric", source, level: 17, spellcastingAbility: "wis"}],
				spellcasting: {
					spellsKnown: [{name, source, level, prepared: true, sourceClass: "Cleric"}],
					spellSlots: {[castLevel]: {current: 1, max: 1}},
				},
			},
		},
		sourceEntity: sourceEntityOf({name, source}),
		effectTemplateId: template,
		choice: {castLevel},
		operationId: crypto.randomUUID(),
		effectResolutionSeed: SEED,
		targetCharacter: targetCharacters[0],
		targetRef: targetCharacters[0].targetRef,
		targetCharacters,
		targetRefs: targetCharacters.map(target => target.targetRef),
		targetProfiles: targetCharacters.map(() => ({data: {identity: {name: "Twin"}}})),
	};
}

function d8Total (count) {
	return Array.from({length: count}, (_, index) => crypto.createHash("sha256").update(`${SEED}:${index}`).digest().readUInt32BE(0) % 8 + 1)
		.reduce((sum, roll) => sum + roll, 0);
}

describe("Reviewed Group 1 peer spell templates", () => {
	it("registers exactly the reviewed Group 1 template set alongside the unchanged production templates", () => {
		const keys = REVIEWED_PEER_SPELLS.flatMap(definition => (definition.conditions || [null]).map(condition => {
			const effectTemplateId = condition ? `${definition.effectTemplateIdPrefix}${condition.toLowerCase()}` : definition.effectTemplateId;
			return `${definition.sourceEntity.uid}#${effectTemplateId}`;
		}));
		expect(keys).toHaveLength(18);
		for (const definition of REVIEWED_PEER_SPELLS) {
			for (const condition of definition.conditions || [null]) {
				const effectTemplateId = condition ? `${definition.effectTemplateIdPrefix}${condition.toLowerCase()}` : definition.effectTemplateId;
				const template = registry.getTemplate({sourceEntity: definition.sourceEntity, effectTemplateId});
				expect(template.display.tableRules.length).toBeLessThanOrEqual(500);
				expect(template.display.tableRules).toMatch(/server does not check/i);
			}
		}
		expect(() => registry.getTemplate({sourceEntity: sourceEntityOf({name: "Lesser Restoration", source: "PHB"}), effectTemplateId: "spell.lesser-restoration.end-disease"})).toThrow();
		expect(() => registry.getTemplate({sourceEntity: sourceEntityOf({name: "Greater Restoration", source: "XPHB"}), effectTemplateId: "spell.greater-restoration.end-exhaustion"})).toThrow();
		expect(() => registry.getTemplate({sourceEntity: sourceEntityOf({name: "Greater Restoration", source: "XPHB"}), effectTemplateId: "spell.greater-restoration.end-poisoned"})).toThrow();
		expect(() => registry.getTemplate({sourceEntity: sourceEntityOf({name: "Heal", source: "PHB"}), effectTemplateId: "spell.heal.end-blinded"})).toThrow();
	});

	it.each(HEAL_DICE)("$name $source matches checked-in data and heals the exact dice count, modifier and cap at every slot level", definition => {
		const spell = catalog[definition.source].find(entry => entry.name === definition.name && entry.source === definition.source);
		expect(spell.level).toBe(definition.level);
		expect(JSON.stringify(spell.entries)).toContain(`{@dice ${definition.dice}d8}`);
		expect(JSON.stringify(spell.entries)).toContain(definition.capText);
		expect(JSON.stringify(spell.entriesHigherLevel)).toContain(`{@scaledice ${definition.dice}d8|${definition.level}-9|1d8}`);
		for (let castLevel = definition.level; castLevel <= 9; ++castLevel) {
			const options = args({...definition, castLevel, count: definition.maxTargets});
			const derived = registry.deriveMultiTarget(options);
			expect(derived.sourceCost).toEqual({version: 1, components: [{kind: "spell_slot", pool: "standard", level: castLevel, amount: 1}]});
			expect(derived.allowTargetNoOp).toBe(true);
			const expected = d8Total(definition.dice + castLevel - definition.level) + (definition.modifier ? WISDOM_MODIFIER : 0);
			expect(derived.targets.map(target => target.operation)).toEqual(derived.targets.map(target => expect.objectContaining({kind: "hp.heal", arguments: {amount: expected}, targetCharacterId: target.operation.targetCharacterId})));
			expect(options.sourceCharacter.data.spellcasting.spellSlots[castLevel].current).toBe(1);
		}
		expect(() => registry.deriveMultiTarget(args({...definition, count: definition.maxTargets + 1}))).toThrow();
		expect(() => registry.deriveMultiTarget(args({...definition, count: 0}))).toThrow();
		expect(() => registry.deriveMultiTarget(args({...definition, castLevel: definition.level - 1}))).toThrow();
		expect(() => registry.derive(args(definition))).toThrow();
	});

	it.each(HEAL_DICE)("$name $source floors the total at 1 HP (Cure Wounds convention), not at the dice count", definition => {
		const rollFor = seed => Array.from({length: definition.dice}, (_, index) => crypto.createHash("sha256").update(`${seed}:${index}`).digest().readUInt32BE(0) % 8 + 1).reduce((sum, value) => sum + value, 0);
		const modifier = definition.modifier ? -5 : 0;
		const seed = Array.from({length: 5000}, (_, index) => String(index).padStart(64, "0"))
			.find(candidate => definition.modifier ? rollFor(candidate) + modifier < Math.min(1, definition.dice - 1) || (definition.dice > 3 && rollFor(candidate) + modifier < definition.dice) : rollFor(candidate) === definition.dice);
		expect(seed).toBeDefined();
		const options = args({...definition, count: 1});
		options.sourceCharacter.data.abilities.wis = 1;
		options.effectResolutionSeed = seed;
		const amount = registry.deriveMultiTarget(options).targets[0].operation.arguments.amount;
		expect(amount).toBe(Math.max(1, rollFor(seed) + modifier));
		if (definition.modifier) expect(amount).toBeLessThan(definition.dice);
		else expect(amount).toBe(definition.dice);
	});

	it.each(HEAL_FIXED)("$name $source restores exactly 70 HP plus 10 per slot level above 6th and stays single-target", definition => {
		const spell = catalog[definition.source].find(entry => entry.name === definition.name && entry.source === definition.source);
		expect(spell.level).toBe(6);
		expect(JSON.stringify(spell.entries)).toMatch(/70 (\{@variantrule )?hit points/i);
		for (let castLevel = 6; castLevel <= 9; ++castLevel) {
			const derived = registry.derive(args({...definition, castLevel}));
			expect(derived.operation).toMatchObject({kind: "hp.heal", arguments: {amount: 70 + 10 * (castLevel - 6)}});
			expect(derived.sourceCost.components[0]).toMatchObject({pool: "standard", level: castLevel});
		}
		expect(() => registry.derive(args({...definition, castLevel: 5}))).toThrow();
		expect(() => registry.deriveMultiTarget(args({...definition, count: 2}))).toThrow();
		const template = registry.getTemplate(args(definition));
		expect(template.display.tableRules).toMatch(/does NOT end/);
	});

	it.each(RESTORATIONS)("$name $source removes each supported condition exactly as the target stores it", definition => {
		for (const condition of definition.conditions) {
			const template = `${definition.prefix}${condition.toLowerCase()}`;
			for (const stored of [
				{name: condition, source: "PHB"},
				{name: condition, source: "XPHB"},
				{name: condition.toLowerCase(), source: "TGTT"},
				{name: condition, source: null},
				condition.toLowerCase(),
			]) {
				const options = args({...definition, template, conditions: [{name: "Prone", source: "XPHB"}, stored]});
				const derived = registry.derive(options);
				expect(derived.operation.kind).toBe("condition.remove");
				expect(derived.operation.arguments.condition.name).toBe(condition);
				const applied = applySemanticOperation({data: options.targetCharacter.data, operation: derived.operation});
				expect(applied.conditions).toEqual([{name: "Prone", source: "XPHB"}]);
			}
		}
	});

	it.each(RESTORATIONS)("$name $source derives a bounded no-op for an absent condition without throwing on target state", definition => {
		const [condition] = definition.conditions;
		const template = `${definition.prefix}${condition.toLowerCase()}`;
		for (const conditions of [[], [{name: "Prone", source: "XPHB"}], [{name: condition, source: "X".repeat(31)}], [{}], [null]]) {
			const options = args({...definition, template, conditions});
			const derived = registry.derive(options);
			expect(derived.operation.arguments.condition).toEqual({name: condition, source: definition.source});
			expect(applySemanticOperation({data: options.targetCharacter.data, operation: derived.operation}).conditions)
				.toEqual(options.targetCharacter.data.conditions);
		}
		const withoutConditions = args({...definition, template});
		delete withoutConditions.targetCharacter.data.conditions;
		expect(registry.derive(withoutConditions).operation.arguments.condition).toEqual({name: condition, source: definition.source});
	});

	it.each(RESTORATIONS)("$name $source keeps the pre-consent outcome label independent of the target's stored condition", definition => {
		const [condition] = definition.conditions;
		const template = `${definition.prefix}${condition.toLowerCase()}`;
		const labels = [[], [{name: condition.toLowerCase(), source: "TGTT"}], [condition.toUpperCase()]].map(conditions => {
			const derived = registry.derive(args({...definition, template, conditions}));
			return derived.operation.arguments.condition.name;
		});
		expect(new Set(labels)).toEqual(new Set([condition]));
	});

	it.each([...HEAL_DICE, ...HEAL_FIXED, ...RESTORATIONS])("$name $source fails closed for unreviewed identity, preparation, pact or under-level slots", definition => {
		const template = definition.template || `${definition.prefix}${definition.conditions[0].toLowerCase()}`;
		const derive = options => definition.template && HEAL_DICE.includes(definition) ? registry.deriveMultiTarget(options) : registry.derive(options);
		expect(() => derive(args({...definition, template}))).not.toThrow();
		for (const mutate of [
			options => { options.choice = {castLevel: definition.level - 1}; },
			options => { options.choice = {castLevel: 10}; },
			options => { options.choice.condition = "Poisoned"; },
			options => { options.choice.pool = "pact"; },
			options => { options.sourceEntity.version = "wrong"; },
			options => { options.sourceCharacter.data.spellcasting.spellsKnown[0].source = "TGTT"; },
			options => { options.sourceCharacter.data.spellcasting.spellsKnown[0].prepared = false; },
			options => { options.sourceCharacter.data.spellcasting.spellsKnown[0].uid = "fireball|phb"; },
			options => { options.sourceCharacter.data.spellcasting.spellsKnown[0].brewBundleVersionId = "unreviewed-brew"; },
			options => { options.sourceCharacter.data.spellcasting.spellsKnown[0].brewContentHash = "a".repeat(64); },
			options => { options.sourceCharacter.data.spellcasting.spellSlots[definition.level].current = 0; },
		]) {
			const options = args({...definition, template});
			mutate(options);
			expect(() => derive(options)).toThrow();
		}
	});

	describe("client resolvers", () => {
		it.each(HEAL_DICE)("$name $source resolves only through the multi-target route with its exact cap", definition => {
			const options = {spell: {name: definition.name, source: definition.source, level: definition.level}, selectedSlot: {level: definition.level + 1}};
			expect(resolveReviewedMultiTargetSpell(options)).toMatchObject({
				sourceEntity: sourceEntityOf(definition),
				effectTemplateId: definition.template,
				choice: {castLevel: definition.level + 1},
				maxTargets: definition.maxTargets,
			});
		});

		it.each([...HEAL_DICE, ...HEAL_FIXED, ...RESTORATIONS])("$name $source rejects brew, pact, no-slot, capstone, Metamagic, variant and under-level casts", definition => {
			const options = {spell: {name: definition.name, source: definition.source, level: definition.level}, selectedSlot: {level: definition.level}};
			expect(resolveReviewedPeerSpell(options)).not.toBeNull();
			for (const invalid of [
				{...options, spell: {...options.spell, source: "TGTT"}},
				{...options, spell: {...options.spell, level: definition.level + 1}},
				{...options, spell: {...options.spell, brewBundleVersionId: "brew"}},
				{...options, spell: {...options.spell, uid: "fireball|phb"}},
				{...options, selectedSlot: {level: definition.level - 1}},
				{...options, selectedSlot: {level: 10}},
				{...options, selectedSlot: {level: definition.level, isPact: true}},
				{...options, selectedSlot: {level: definition.level, isNoSlotResource: true}},
				{...options, selectedSlot: {level: definition.level, isWizardCapstone: true}},
				{...options, hasMetamagic: true},
				{...options, hasVariantComponent: true},
			]) expect(resolveReviewedPeerSpell(invalid)).toBeNull();
		});

		it.each(HEAL_FIXED)("$name $source never resolves as a multi-target spell", definition => {
			expect(resolveReviewedMultiTargetSpell({spell: {name: definition.name, source: definition.source, level: 6}, selectedSlot: {level: 6}})).toBeNull();
		});

		it.each(RESTORATIONS)("$name $source requires an explicit supported condition and never offers excluded options as choices", definition => {
			const options = {spell: {name: definition.name, source: definition.source, level: definition.level}, selectedSlot: {level: definition.level}};
			const pending = resolveReviewedPeerSpell(options);
			expect(pending).toMatchObject({requiresCondition: true, effectTemplateId: null, conditionOptions: definition.conditions});
			for (const condition of definition.conditions) {
				expect(resolveReviewedPeerSpell({...options, condition: condition.toLowerCase()})).toMatchObject({
					condition,
					effectTemplateId: `${definition.prefix}${condition.toLowerCase()}`,
					choice: {castLevel: definition.level},
				});
			}
			for (const excluded of ["disease", "Exhaustion", "curse", "Frightened", definition.name === "Lesser Restoration" ? "Charmed" : "Poisoned"]) {
				expect(resolveReviewedPeerSpell({...options, condition: excluded})).toBeNull();
			}
			if (definition.name === "Greater Restoration") {
				expect(pending.unsupportedOptions).toEqual(expect.arrayContaining([expect.stringMatching(/Exhaustion/), expect.stringMatching(/curse/), expect.stringMatching(/ability score/), expect.stringMatching(/hit point maximum/)]));
			} else if (definition.source === "PHB") expect(pending.unsupportedOptions).toEqual(["End one disease"]);
			else expect(pending.unsupportedOptions).toEqual([]);
		});
	});
});
