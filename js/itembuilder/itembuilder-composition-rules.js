// The file workspace has neither Parser nor a Sheet. The Sheet supplies its own progression.
export const DIE_LADDER = ["1d4", "1d6", "1d8", "1d10", "1d12", "2d6", "2d8", "2d10", "2d12", "3d8", "3d10"];
export const DIE_EQUIVALENTS = {"2d4": 4, "3d6": 8};

export function stepDamageDie (damageDie, steps = 1, ladder = DIE_LADDER, equivalents = DIE_EQUIVALENTS) {
	if (!damageDie || !steps) return damageDie;
	const match = String(damageDie).trim().toLowerCase().match(/^(\d+)d(\d+)$/);
	if (!match) return damageDie;
	const canonical = `${parseInt(match[1])}d${parseInt(match[2])}`;
	let idx = ladder.indexOf(canonical);
	if (idx === -1) idx = equivalents[canonical] ?? -1;
	if (idx === -1) return damageDie;
	return ladder[Math.max(0, Math.min(idx + steps, ladder.length - 1))];
}

export const KIND_ROLES = {
	weapon: ["strikingSurface", "focus"],
	armor: ["protectiveLayer"],
	shield: ["protectiveLayer"],
	other: ["focus"],
};

export const isWeapon = item => !!(item?.weapon || item?.type === "M" || item?.type === "R");
export const isArmor = item => !!(item?.armor || item?.type === "LA" || item?.type === "MA" || item?.type === "HA" || (item?.ac != null && item?.acBonus == null));
export const isShield = item => !!(item?.shield || item?.type === "S" || item?.acBonus != null);

export function getItemKind (item) {
	if (isShield(item)) return "shield";
	if (isArmor(item)) return "armor";
	if (isWeapon(item)) return "weapon";
	return "other";
}

export function isEligible (item, material) {
	return !!material && (!Array.isArray(material.appliesTo) || material.appliesTo.includes(getItemKind(item)));
}

export function getAvailableRoles (item, material) {
	const kindRoles = KIND_ROLES[getItemKind(item)];
	return kindRoles.filter(role => !material?.roles?.length || material.roles.includes(role));
}

export function projectMaterialAxes (item, {damage, protection, critical}, stepDie = stepDamageDie) {
	const kind = getItemKind(item);
	const out = {...item};
	if (damage && kind === "weapon") {
		if (out.dmg1) out.dmg1 = stepDie(out.dmg1, damage);
		if (out.dmg2) out.dmg2 = stepDie(out.dmg2, damage);
	}
	if (protection && kind === "armor") out.ac = protection;
	if (critical && kind === "weapon") out.critThreshold = Math.max(2, Math.min(20, (Number(out.critThreshold) || 20) - critical));
	return out;
}

export function parseDamageDie (damageDie) {
	const match = String(damageDie || "").match(/^(\s*)(\d+)d(\d+)(\s*[+-]\s*\d+)?(\s*)$/i);
	if (!match) return null;
	return {
		prefix: match[1],
		count: Number(match[2]),
		sides: Number(match[3]),
		modifier: match[4] || "",
		suffix: match[5],
	};
}

export function formatDamageDie ({prefix = "", count, sides, modifier = "", suffix = ""}) {
	return `${prefix}${count}d${sides}${modifier}${suffix}`;
}

// Upgrade steps preserve the author's surrounding whitespace and modifier. Material
// steps accept bare dice only. Both walk the same ladder, including 1d12 -> 2d6.
export function increaseDamageDie (damageDie, steps = 1, stepDie = stepDamageDie) {
	if (!damageDie || !steps) return damageDie;
	const parsed = parseDamageDie(damageDie);
	if (!parsed) return damageDie;
	const stepped = stepDie(`${parsed.count}d${parsed.sides}`, steps);
	const match = /^(\d+)d(\d+)$/.exec(stepped);
	if (!match) return damageDie;
	return formatDamageDie({...parsed, count: Number(match[1]), sides: Number(match[2])});
}

export const UPGRADE_BONUSES = [
	"bonusWeaponAttack",
	"bonusWeaponDamage",
	"bonusSpellAttack",
	"bonusSpellSaveDc",
	"bonusAc",
	"bonusSavingThrow",
	"bonusAbilityCheck",
	"bonusProficiencyBonus",
	"bonusSavingThrowConcentration",
	"bonusSpellDamage",
];

export function projectUpgradeStats (item, effects, stepDie = stepDamageDie) {
	const out = {...item};
	for (const prop of UPGRADE_BONUSES) {
		if (effects[prop]) out[prop] = (Number(out[prop]) || 0) + effects[prop];
	}
	if (effects.critThresholdReduction) out.critThreshold = Math.max(2, (Number(out.critThreshold) || 20) - effects.critThresholdReduction);
	if (effects.damageDieIncrease) {
		out.dmg1 = increaseDamageDie(out.dmg1, effects.damageDieIncrease, stepDie);
		out.dmg2 = increaseDamageDie(out.dmg2, effects.damageDieIncrease, stepDie);
	}
	return out;
}
