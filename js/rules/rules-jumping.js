/**
 * The single definition of standard and Thelemar jump distances for every surface.
 *
 * Before this module the arithmetic existed three times and the copies disagreed: the
 * Character Sheet added Stalker's Prowess and a gemstone standing jump, the PDF export
 * skipped both and floored in a different order, and the DM Screen Party Tracker used a
 * narrower Athletics value, never clamped a negative high jump and halved the unclamped
 * value for standing jumps.
 *
 * {@link computeJumpDistances} owns the arithmetic and is pure: no DOM, no state, no
 * mutation of its input. Each surface only gathers its inputs and keeps its own rule gate
 * (whether Thelemar jumping is in effect) at the call site.
 *
 * The canonical order is the Sheet's: flat bonuses are added before the multiplier, each
 * value is floored once after the multiplier, the high jump is never below 0, and a
 * standing jump is half the (clamped) running jump, rounded down, unless overridden.
 */

export const JUMP_SYSTEM_STANDARD = "standard";
export const JUMP_SYSTEM_THELEMAR = "thelemar";

const _num = (v, fallback = 0) => Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : fallback;

const _signed = v => `${v >= 0 ? "+" : ""}${v}`;

/**
 * @param {object} opts
 * @param {boolean} [opts.isThelemar] Use the Thelemar (Athletics-based) rules. Decided by the caller's gate.
 * @param {number} [opts.strScore] Strength score (standard long jump).
 * @param {number} [opts.strMod] Strength modifier (standard high jump). Derived from `strScore` when omitted.
 * @param {number} [opts.athleticsMod] Athletics modifier (Thelemar rules).
 * @param {number} [opts.multiplier] Jump distance multiplier (e.g. Step of the Wind); non-positive or missing = 1.
 * @param {number} [opts.longJumpBonus] Flat long-jump bonus, added before the multiplier.
 * @param {number} [opts.highJumpBonus] Flat high-jump bonus, added before the multiplier.
 * @param {string} [opts.bonusLabel] Breakdown label for the flat bonuses.
 * @param {?number} [opts.standingLongOverride] Replaces the halved standing long jump when set.
 * @param {?number} [opts.standingHighOverride] Replaces the halved standing high jump when set.
 * @param {string} [opts.standingOverrideLabel] Breakdown label for the standing overrides.
 */
export function computeJumpDistances (
	{
		isThelemar = false,
		strScore = 10,
		strMod = null,
		athleticsMod = 0,
		multiplier = 1,
		longJumpBonus = 0,
		highJumpBonus = 0,
		bonusLabel = "Bonus",
		standingLongOverride = null,
		standingHighOverride = null,
		standingOverrideLabel = "override",
	} = {},
) {
	const score = _num(strScore, 10);
	const mod = strMod == null ? Math.floor((score - 10) / 2) : _num(strMod);
	const ath = _num(athleticsMod);
	const mult = _num(multiplier, 1) > 0 ? _num(multiplier, 1) : 1;
	const bonusLong = _num(longJumpBonus);
	const bonusHigh = _num(highJumpBonus);

	const long = isThelemar
		? [{label: "Base", value: 8}, {label: "Athletics", value: ath}]
		: [{label: "STR score", value: score}];
	// Thelemar high jump is floor(2 + Athletics × 0.5); 2 is whole, so this is 2 + floor(Athletics / 2).
	const high = isThelemar
		? [{label: "Base", value: 2}, {label: "½ Athletics", value: Math.floor(ath * 0.5)}]
		: [{label: "Base", value: 3}, {label: "STR modifier", value: mod}];
	if (bonusLong) long.push({label: bonusLabel, value: bonusLong});
	if (bonusHigh) high.push({label: bonusLabel, value: bonusHigh});

	const sum = terms => terms.reduce((total, it) => total + it.value, 0);
	const longSubtotal = sum(long);
	const highSubtotal = sum(high);

	const longRunning = Math.floor(longSubtotal * mult);
	const highUnclamped = Math.floor(highSubtotal * mult);
	const highRunning = Math.max(0, highUnclamped);

	const hasLongOverride = standingLongOverride != null && Number.isFinite(Number(standingLongOverride));
	const hasHighOverride = standingHighOverride != null && Number.isFinite(Number(standingHighOverride));
	const longStanding = hasLongOverride ? Number(standingLongOverride) : Math.floor(longRunning / 2);
	const highStanding = hasHighOverride ? Number(standingHighOverride) : Math.floor(highRunning / 2);

	const notes = [];
	if (highUnclamped < 0) notes.push("High jump cannot be less than 0 ft.");
	if (mult !== 1) notes.push(`Jump distances are multiplied by ${mult}, rounded down.`);

	return {
		system: isThelemar ? JUMP_SYSTEM_THELEMAR : JUMP_SYSTEM_STANDARD,
		longRunning,
		longStanding,
		highRunning,
		highStanding,
		breakdown: {
			long,
			high,
			longSubtotal,
			highSubtotal,
			highUnclamped,
			multiplier: mult,
			standing: {
				long: hasLongOverride ? "override" : "half",
				high: hasHighOverride ? "override" : "half",
				overrideLabel: hasLongOverride || hasHighOverride ? standingOverrideLabel : null,
			},
			notes,
		},
	};
}

/**
 * One-line, human-readable breakdown of a jump result, for tooltips and `title` attributes.
 * e.g. `Long Jump (Thelemar): 8 + Athletics (+5) = 13 ft. running, 6 ft. standing (half)`.
 * @param {ReturnType<typeof computeJumpDistances>} result
 * @param {"long"|"high"} kind
 */
export function formatJumpBreakdown (result, kind) {
	const isLong = kind === "long";
	const {breakdown} = result;
	const terms = isLong ? breakdown.long : breakdown.high;
	const subtotal = isLong ? breakdown.longSubtotal : breakdown.highSubtotal;
	const running = isLong ? result.longRunning : result.highRunning;
	const standing = isLong ? result.longStanding : result.highStanding;
	const standingSource = isLong ? breakdown.standing.long : breakdown.standing.high;

	const expr = terms
		.map((it, i) => {
			if (it.label === "Base") return `${it.value}`;
			return `${i ? "+ " : ""}${it.label} (${i ? _signed(it.value) : it.value})`;
		})
		.join(" ");

	let out = `${isLong ? "Long" : "High"} Jump (${result.system === JUMP_SYSTEM_THELEMAR ? "Thelemar" : "Standard"}): ${expr} = ${subtotal}`;
	if (breakdown.multiplier !== 1) out += ` × ${breakdown.multiplier} (jump multiplier) = ${isLong ? running : breakdown.highUnclamped}`;
	if (!isLong && breakdown.highUnclamped < 0) out += `, minimum 0 = ${running}`;
	out += ` ft. running, ${standing} ft. standing (${standingSource === "override" ? breakdown.standing.overrideLabel : "half"})`;
	return out;
}

/**
 * Adapter from a `CharacterSheetState` to {@link computeJumpDistances} inputs, shared by the
 * Sheet and its PDF export so the two cannot drift. Read-only; the caller decides `isThelemar`.
 * @param {object} state A `CharacterSheetState` (duck-typed).
 * @param {{isThelemar: boolean}} opts
 */
export function getCharacterSheetJumpInputs (state, {isThelemar}) {
	const calc = state.getFeatureCalculations?.() || {};
	// CS-BUG-122: Stalker's Prowess jump bonuses are permanent RAW — only the
	// trailing Improved Predatory Strikes benefit is hybrid-form gated.
	const hasProwess = !!calc.hasStalkersProwess;
	const gemstoneStanding = state.hasGemstoneStandingJumpSpeed?.() ? state.getWalkSpeed() : null;
	return {
		isThelemar: !!isThelemar,
		strScore: state.getAbilityScore("str"),
		strMod: state.getAbilityMod("str"),
		athleticsMod: isThelemar ? state.getSkillMod("athletics") : 0,
		multiplier: state.getJumpMultiplierFromStates?.() || 1,
		longJumpBonus: hasProwess ? (calc.longJumpBonus || 0) : 0,
		highJumpBonus: hasProwess ? (calc.highJumpBonus || 0) : 0,
		bonusLabel: "Stalker's Prowess",
		standingLongOverride: gemstoneStanding,
		standingHighOverride: gemstoneStanding,
		standingOverrideLabel: "walking speed (gemstone)",
	};
}
