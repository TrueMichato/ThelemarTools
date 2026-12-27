const named = name => typeof name === "string" && !!name.trim();
const reasons = list => Array.isArray(list) && list.every(named);
const contributions = list => Array.isArray(list) && list.every(row => named(row?.name) && Number.isFinite(row.value));
const sum = list => list.reduce((total, row) => total + row.value, 0);
const copyRows = list => list.map(({name, value}) => ({name, value}));

/**
 * Project a reader's resolved skill check, never an actor or an instruction to roll.
 * Supply base/sources and effective/adjustments independently: the sums are checks,
 * not extra bonuses. Mode and optional odds (p in [0, 1]) belong to the reader too.
 * Reasons are the surviving sources AFTER removals, BEFORE mutual cancellation.
 *
 * For history pass {view, skill, recorded: {...facts}}. Never fill gaps in a
 * recorded result with live facts. A typedTotal is already final, even when zero.
 */
export function explainSkillCheck (input) {
	const {view, skill} = input;
	const recorded = Object.hasOwn(input, "recorded");
	const facts = recorded ? input.recorded : input;
	const context = {view, skill, recorded};
	const unknown = reason => ({
		...context,
		kind: "unknown",
		reason,
		...(recorded && Number.isFinite(facts?.total) ? {total: facts.total} : {}),
	});
	if (!["sheet", "party", "journey"].includes(view) || !named(skill)) return unknown("Unknown skill check");
	if (!facts) return unknown("No recorded check");
	if (Object.hasOwn(facts, "typedTotal")) {
		return Number.isFinite(facts.typedTotal)
			? {...context, kind: "typed", total: facts.typedTotal}
			: unknown("Missing typed total");
	}
	if (named(facts.unavailable)) return unknown(facts.unavailable);

	const {
		exhaustionRules = null, provenance = "unknown", base, sources, adjustments, effective,
		advantage, disadvantage, mode, dc = null, p = null,
	} = facts;
	const classic = view === "sheet" ? "2014" : "standard";
	if (![null, classic, "2024", "thelemar"].includes(exhaustionRules)) return unknown("Unrecognized exhaustion rules");
	if (!contributions(sources) || !sources.length || !contributions(adjustments)) return unknown("Missing modifier sources");
	if (!Number.isFinite(base) || !Number.isFinite(effective) || sum(sources) !== base || base + sum(adjustments) !== effective) {
		return unknown("Modifier sources do not match the check");
	}
	if (!reasons(advantage) || !reasons(disadvantage)) return unknown("Missing dice sources");
	const cancelled = !!advantage.length && !!disadvantage.length;
	if (!["normal", "advantage", "disadvantage"].includes(mode)
		|| (mode === "advantage") !== (!!advantage.length && !cancelled)
		|| (mode === "disadvantage") !== (!!disadvantage.length && !cancelled)) {
		return unknown("Dice sources do not match the roll mode");
	}
	if ((dc !== null && !Number.isFinite(dc)) || (p !== null && (dc === null || !Number.isFinite(p) || p < 0 || p > 1))) {
		return unknown("Invalid DC or odds");
	}
	return {
		...context,
		kind: "check",
		exhaustionRules,
		provenance: ["sheet", "calculated", "estimated", "manual", "override"].includes(provenance) ? provenance : "unknown",
		base,
		sources: copyRows(sources),
		adjustments: copyRows(adjustments),
		effective,
		advantage: [...advantage],
		disadvantage: [...disadvantage],
		cancelled,
		mode,
		dc,
		p,
		...(recorded && Number.isFinite(facts.total) ? {total: facts.total} : {}),
	};
}
