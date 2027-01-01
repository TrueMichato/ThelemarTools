import {getAvailableRoles, getItemKind, getShieldMaterialProfile, isEligible, projectMaterialAxes, projectUpgradeStats, UPGRADE_BONUSES} from "../itembuilder/itembuilder-composition-rules.js";
import {getAggregatedUpgradeEffects, getEligibleUpgrades, getGemstoneDescriptor, isSocketable} from "../itembuilder/itembuilder-upgrade-rules.js";
import {getItemReference} from "../itembuilder/itembuilder-identity.js";

const isList = value => value == null || (Array.isArray(value) && value.every(it => typeof it === "string"));
const isNumber = value => Number.isSafeInteger(value) || (typeof value === "string" && /^[+-]?\d+$/.test(value) && Number.isSafeInteger(Number(value)));
const isWalkingBonus = fx => fx?.type === "speedBonus" && fx.speed === "walk" && Number.isSafeInteger(fx.value)
	&& Object.keys(fx).every(key => ["type", "speed", "value"].includes(key));
const upgradeKeys = [...UPGRADE_BONUSES, "bonusWeapon", "damageDieIncrease", "critThresholdReduction"];
const axesKeys = ["damage", "protection", "critical"];

export function fitIssue (item, role, value) {
	if (item._copy || value._copy) return "Unknown fit: inherited fields are not expanded.";
	if (item.type != null && typeof item.type !== "string") return "Unknown fit: check the item type.";
	if (!item.type && !item.weapon && !item.armor && !item.shield) return "Unknown fit: choose an item type first.";
	if (role === "material") {
		if (!isList(value.appliesTo) || !isList(value.roles)) return "Unknown fit: check the material’s appliesTo and roles lists.";
		if (value.appliesTo?.length === 0) return "Reference only; cannot be applied to equipment.";
		if (!isEligible(item, value)) return `Requires: ${value.appliesTo.join(", ")}.`;
		if (!getAvailableRoles(item, value).length) return "No material role fits this item.";
	} else if (role === "gemstone") {
		if (!isSocketable(item)) return "Requires a weapon, armor or shield.";
	} else if (!getEligibleUpgrades({item, upgrades: [value]}).length) {
		return value.upgradeType[0].startsWith("WU") ? "Requires a weapon." : "Requires armor or a shield.";
	}
}

export function prerequisiteNote (value) {
	const requirement = value.prerequisite ?? value.prerequisites;
	if (requirement == null || (Array.isArray(requirement) && !requirement.length)) return "";
	return `Prerequisites unverified: ${JSON.stringify(requirement)}. Check manually. No effects previewed.`;
}

export function slotIssue (item, material, role) {
	if (!material) return "Choose a material first.";
	if (fitIssue(item, "material", material) || prerequisiteNote(material)) return "Material eligibility is unverified.";
	const roles = getAvailableRoles(item, material);
	if (role && !roles.includes(role)) return "Choose a compatible material role.";
	if (material.effects != null && !Array.isArray(material.effects)) return "Unknown slot: check the material’s effects list.";
	const effects = material.effects ?? [];
	const affinity = effects.find(fx => fx?.type === "condensateAffinity")?.role;
	if (material.materialCategory === "condensate" && affinity && affinity !== (role || roles[0])) return "The affinity is dormant in this role.";
	const slot = effects.some(fx => fx?.type === "draconicResonanceSlot" && Number.isSafeInteger(fx.count ?? 1) && (fx.count ?? 1) > 0
		&& isList(fx.appliesTo) && (!fx.appliesTo?.length || fx.appliesTo.includes(getItemKind(item))));
	if (!slot) return "This material grants no active resonance slot.";
}

export function definitionStatus ({item, role, material}, kind, value) {
	if (kind === "resonance") return slotIssue(item, material, role) || "Slot available. Domain and effects not verified.";
	const issue = fitIssue(item, kind, value);
	if (issue) return issue;
	if (prerequisiteNote(value)) return "Host fits. Prerequisites unverified, no preview.";
	if (kind === "material" && role && !getAvailableRoles(item, value).includes(role)) return "Role does not fit. No preview.";
	const supported = kind === "material" ? axesKeys.some(key => Number.isSafeInteger(value[key]))
		: kind === "gemstone" ? Array.isArray(value.effects) && value.effects.some(isWalkingBonus)
			: upgradeKeys.some(key => isNumber(value[key]));
	return supported ? "Host fits. Supported fields checked." : "Host fits. No supported stat fields.";
}

// Accept only fields this preview understands. In particular, don't pass opaque powers,
// prose, or name-based registry entries through a gameplay descriptor.
export function projectComposition ({item, material, role, upgrades = [], gemstone}) {
	const applies = (kind, value) => value && !fitIssue(item, kind, value) && !prerequisiteNote(value);
	const compatible = applies("material", material) && (!role || getAvailableRoles(item, material).includes(role));
	const axes = {};
	if (compatible) {
		for (const key of axesKeys) {
			if (Number.isSafeInteger(material[key])) axes[key] = material[key];
		}
		if (getItemKind(item) === "shield") axes.shieldAcBonus = getShieldMaterialProfile(material, {role})?.acBonus;
	}
	const catalog = upgrades.filter(value => applies("upgrade", value)).map(value => {
		const definition = {...getItemReference(value), upgradeType: value.upgradeType};
		for (const key of upgradeKeys) {
			if (isNumber(value[key])) definition[key] = value[key];
		}
		return definition;
	});
	const effects = getAggregatedUpgradeEffects({appliedUpgrades: catalog.map(getItemReference)}, {catalog, authoredOnly: true});
	const base = {type: item.type, weapon: item.weapon, armor: item.armor, shield: item.shield, acBonus: item.acBonus};
	for (const key of [...UPGRADE_BONUSES, "ac", "critThreshold"]) {
		if (isNumber(item[key])) base[key] = item[key];
	}
	for (const key of ["dmg1", "dmg2"]) {
		if (typeof item[key] === "string") base[key] = item[key];
	}
	const projected = projectUpgradeStats(projectMaterialAxes(base, axes), effects);
	const changes = [];
	if (axes.shieldAcBonus) {
		const before = Number(base.ac ?? base.acBonus ?? 2);
		if (Number.isSafeInteger(before)) changes.push({key: "shieldAc", before, after: before + axes.shieldAcBonus});
	}
	for (const key of ["dmg1", "dmg2", "ac", "critThreshold", ...UPGRADE_BONUSES]) {
		if (item[key] != null && base[key] == null) continue;
		const before = base[key] ?? (key === "critThreshold" ? 20 : 0);
		const after = projected[key];
		if (after != null && after !== before && (typeof after === "string" || Number.isSafeInteger(after))) changes.push({key, before, after});
	}
	if (applies("gemstone", gemstone) && Array.isArray(gemstone.effects)) {
		const ref = getItemReference(gemstone);
		const local = {...ref, effects: gemstone.effects.filter(isWalkingBonus)};
		const descriptor = getGemstoneDescriptor(ref, {catalog: [local], authoredOnly: true});
		const existing = Array.isArray(item.effects) ? item.effects.filter(isWalkingBonus) : [];
		for (const fx of descriptor?.effects ?? []) {
			if (!existing.some(other => other.value === fx.value)) changes.push({key: "walk", after: fx.value});
		}
	}
	return changes;
}
