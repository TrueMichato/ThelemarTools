// A modal keeps Next, automatic rolls and live Undo out of a correction. The form survives roster renders.
import {R, RANGE, OUTCOME, SKILL_LABEL, signed, stealthHistoryIssue} from "./journeytracker-engine.js";
import {e, ui, toast, schedule, segName, condText, actName, stealthHeroes, showStep} from "./journeytracker-ui-core.js";
import {h} from "./journeytracker-ui-dom.js";

const number = (key, label, value, attrs = {}) => h("input", {class: "input input--num",
	type: "number",
	step: 1,
	"data-fk": key,
	"aria-label": label,
	value: value ?? "",
	...attrs});
const readNumber = input => input.value === "" ? null : input.valueAsNumber;
const check = (key, checked) => h("input", {type: "checkbox", class: "imp__check", "data-fk": key, checked});
const row = (...kids) => h("div", {class: "setup__row correction__row"}, ...kids);
const heading = text => h("h3", {class: "about__h"}, text);
const note = (...kids) => h("p", {class: "imp__note"}, ...kids);
const option = (value, text, selected) => h("option", {value, selected}, text);
const action = (key, text, onclick) => h("button", {type: "button", class: "btn", "data-fk": key, onclick}, text);
const change = (before, after) => before === after ? before : `${before} → ${after}`;

function jobField (i, {id: pid, label, actions}, k) {
	const sl = e.slots(i, pid)[k];
	const key = `${pid}-${k}`;
	const who = actions > 1 ? `${label} · ${k + 1}` : label;
	const select = h("select", {class: "select", "data-fk": `correct-job-${key}`, "aria-label": `${who} job`},
		option("", "No job", !sl), e.actList(i).map(def => option(def.id, actName(i, def.id), sl?.activity === def.id)));
	const fields = h("div", {class: "setup__row"});
	let read;
	const sync = () => {
		const activity = select.value || null;
		const original = sl?.activity === activity ? sl : null;
		const def = e.actDef(i, activity);
		const job = {pid, k, activity};
		fields.replaceChildren();
		read = () => job;
		if (!def) return;
		if (activity === "custom") {
			const name = h("input", {class: "input", "data-fk": `correct-name-${key}`, "aria-label": `${who} activity name`, value: original?.customName || ""});
			fields.append(name);
			read = () => ({...job, customName: name.value});
			return;
		}
		if (!e.needsRoll(i, job)) return;
		const total = number(`correct-total-${key}`, `${who} ${def.label} total`, original?.total, {placeholder: "Total", min: -10, max: 60});
		const nat = h("select", {class: "select", "data-fk": `correct-nat-${key}`, "aria-label": `${who} natural roll`},
			option("", "No crit", !original?.nat), [1, 20].map(n => option(n, `Nat ${n}`, original?.nat === n)));
		const terrain = h("select", {class: "select", "data-fk": `correct-terrain-${key}`, "aria-label": `${who} terrain`},
			R.TRACKING_TERRAINS.map(t => option(t.key, `${t.label} · DC ${e.trackingDc(i, t)}`, t.key === (original?.terrain || "common"))));
		const helper = original && e.helperResult(i, pid, k);
		const dc = original && (helper?.dc ?? e.dc(i, activity, sl).dc);
		fields.append(h("label", {}, "Total ", total), def.isTracking && !helper ? terrain : nat,
			note(helper ? `Helper · ${SKILL_LABEL[helper.skill]} · ${R.ASSIST_TIER_LABEL[helper.tier]} · DC ${dc}` : dc != null ? `Recorded DC ${dc}` : "See DC in preview"));
		read = () => ({...job, total: readNumber(total), nat: Number(nat.value) || null, terrain: terrain.value});
	};
	select.addEventListener("change", sync);
	sync();
	return {el: row(h("strong", {}, who), select, fields), read: () => read()};
}

function editFields (i) {
	const seg = e.seg(i);
	const history = seg.history;
	const jobs = history.uncertain ? [] : history.participants.flatMap(p =>
		Array.from({length: Math.max(p.actions, e.slots(i, p.id).length)}, (_, k) => jobField(i, p, k)));
	const issue = stealthHistoryIssue(seg);
	const sneak = !issue && e.stealthAvailable(i) ? check("correct-stealth", seg.stealth.on) : null;
	const stealth = sneak ? stealthHeroes(i).map(p => ({...p, input: number(`correct-stealth-${p.id}`, `${p.short} Stealth`, seg.stealth.rolls[p.id], {disabled: !sneak.checked, min: -10, max: 60})})) : [];
	sneak?.addEventListener("change", () => { for (const p of stealth) p.input.disabled = !sneak.checked; });
	const manual = history.entries.filter(x => x.kind === "manual" && x.id).map(x => ({...x, input: check(`correct-remove-${x.id}`, false)}));
	const adjust = number("correct-adjust", "Additional Risk", 0);
	const resolve = seg.risk?.range === "intense" && !seg.encounterResolved ? check("correct-resolve", false) : null;
	const el = h("div", {class: "correction__body"},
		history.uncertain ? h("p", {class: "imp__lede"}, history.uncertain, " Keep the saved rolls and enter a ruling for the Risk carried forward.")
			: note(`${condText(seg.cond, history)} · Base DC ${history.baseDc}. Use totals from the table. Nothing is rolled or saved here.`),
		jobs.length ? [heading("Jobs and totals"), jobs.map(x => x.el)] : null,
		sneak ? [heading(`Party stealth · DC ${history.stealth.dc} · ${history.stealth.of} heroes`),
			row(h("label", {}, sneak, " Count Stealth"), stealth.map(p => h("label", {}, p.short, " ", p.input)))] : issue ? note(issue) : null,
		heading("Risk"),
		manual.map(m => h("label", {}, m.input, ` Remove ${m.label} (${signed(m.value)})`)),
		row(h("label", {}, "Additional Risk ", adjust), note("After the recorded roll and any reset.")),
		resolve ? h("label", {}, resolve, ` Mark the Intense ${seg.risk.total} encounter resolved and reset Risk`) : null);
	const read = () => ({
		jobs: jobs.map(x => x.read()),
		stealthOn: sneak?.checked,
		stealth: sneak?.checked ? stealth.map(p => ({pid: p.id, total: readNumber(p.input)})) : [],
		removeManual: manual.filter(m => m.input.checked).map(m => m.id),
		adjustment: readNumber(adjust) ?? 0,
		resolve: !!resolve?.checked,
		forage: [],
		helpers: [],
		carry: {},
	});
	return {el, read};
}

function requiredFields (required, edits) {
	return required.map(({index, before, pid, slotIdx, label, needDie, needBonus, skills}) => {
		if (index != null) {
			const input = number(`correct-carry-${index}`, `Risk after ${segName(index)}`, null, {required: true});
			return {el: row(h("label", {}, `Risk after ${segName(index)} `, input), note(`Incomplete history. The ledger shows ${signed(before)}. Enter the total to carry forward, including any reset.`)),
				commit: () => { edits.carry[index] = readNumber(input); }};
		}
		const key = `${pid}-${slotIdx}`;
		if (skills) {
			const skill = h("select", {class: "select", "data-fk": `correct-skill-${key}`, required: true},
				skills.length > 1 ? option("", "Choose skill", true) : null,
				skills.map(sk => option(sk, SKILL_LABEL[sk], false)));
			const tier = h("select", {class: "select", "data-fk": `correct-tier-${key}`, required: true},
				option("", "Choose proficiency", true), R.ASSIST_TIER_LABEL.map((text, t) => option(String(t), text, false)));
			return {el: row(h("strong", {}, `${label} · Helper ${slotIdx + 1}`), h("label", {}, "Original skill ", skill), h("label", {}, "Original proficiency ", tier)),
				commit: () => edits.helpers.push({pid, slotIdx, skill: skill.value, tier: Number(tier.value)})};
		}
		const die = number(`correct-die-${key}`, `${label} Forage d4`, null, {min: 1, max: 4, required: true});
		const bonus = number(`correct-bonus-${key}`, `${label} proficiency at the time`, null, {min: 1, required: true});
		return {el: row(h("strong", {}, `${label} · Forage ${slotIdx + 1}`), needDie ? h("label", {}, "d4 ", die) : note("Keeping the recorded d4."),
			needBonus ? h("label", {}, "Original proficiency ", bonus) : null),
		commit: () => edits.forage.push({pid, slotIdx, die: readNumber(die), bonus: readNumber(bonus)})};
	});
}

function resultLines (facts) {
	const {history, slots, stealth} = facts;
	const issue = stealthHistoryIssue(facts);
	const lines = [];
	let n = 0;
	for (const {id, label, absent} of history.participants) {
		(slots[id] || []).forEach((sl, k) => {
			const job = facts.jobs[n++];
			const recorded = history.checks[id]?.[k];
			const dc = recorded?.helper?.dc ?? recorded?.difficulty.dc;
			const result = R.TRACKING_DEGREES.find(d => d.key === recorded?.degree)?.label || OUTCOME[job.result]?.label || job.result;
			const assisted = recorded?.assisted;
			lines.push(`${label}: ${job.act}${sl.total != null ? ` ${sl.total}` : ""}${sl.nat ? ` (nat ${sl.nat})` : ""}${assisted ? ` ${signed(assisted.mod)} = ${assisted.total}` : ""}${dc != null ? ` vs DC ${dc}` : ""}${result ? ` · ${result}` : ""}`);
		});
		if (stealth.on && stealth.rolls[id] != null) lines.push(`${label}: Stealth ${stealth.rolls[id]}${absent && !issue ? " (left before closure, not counted)" : ""}`);
	}
	const g = history.stealth;
	if (stealth.on) lines.push(issue || (g.of == null ? "Stealth · incomplete history" : `Stealth · ${g.passes}/${g.of} pass · ${g.complete && g.outcome ? OUTCOME[g.outcome].label : "incomplete"} · ${signed(g.rm)} Risk`));
	for (const x of history.entries) lines.push(`${x.label}: ${signed(x.value)} Risk`);
	for (const f of history.forage) lines.push(`${history.participants.find(p => p.id === f.pid)?.label ?? f.pid}: ${f.found} rations`);
	return lines.length ? lines : ["No recorded jobs or adjustments"];
}

export function projectedRoll (review) {
	if (review.unknown) return "original roll details or timing unknown";
	if (!review.range) return `${review.total} (${signed(review.rm)} Risk, range unknown)`;
	return `${RANGE[review.range].label} ${review.total} (${signed(review.rm)} Risk)`;
}

function previewFields ({before, after, steps}) {
	const results = (title, facts) => h("div", {}, heading(title), h("ul", {class: "about__list"}, resultLines(facts).map(text => h("li", {}, text))));
	const flags = facts => facts.encounters.map(x => segName(x.index)).join(", ") || "none";
	return h("div", {class: "correction__body"},
		before.history.weather ? note(R.weatherLabel(before.history.weather), " · ", before.history.uncertain || "Totals already include weather adjustments.") : null,
		h("div", {class: "correction__results"}, results("Recorded", before), results("Proposed", after)),
		heading(`Risk now: ${change(signed(before.risk), signed(after.risk))}`),
		steps.map(step => h("div", {},
			h("strong", {}, `${segName(step.index)} · carry ${change(signed(step.before), signed(step.after))}`),
			step.reset ? note(`${step.reset.label}: ${change(signed(step.reset.before), signed(step.reset.after))}`) : null,
			step.risk ? note(step.review ? h("strong", {}, "Review: ") : null,
				`Keep d12 ${step.risk.d12 ?? "unknown"} · ${RANGE[step.risk.range].label} ${step.risk.total}${step.risk.range === "intense" ? step.resolved ? " · resolved" : " · flagged" : ""}${step.risk.rm != null ? ` (${signed(step.risk.rm)} Risk)` : ""}.`,
				step.projected ? ` With corrected Risk: ${projectedRoll(step.projected)}. No event changes automatically.` : null) : null)),
		note(`Flagged encounters: ${change(flags(before), flags(after))}.`),
		heading(`Rations found today: ${change(before.forage, after.forage)}`),
		after.rations ? note(`Projected at day's end: ${change(before.rations.after, after.rations.after)} rations (${after.rations.used} needed). Nothing is spent now.`) : null);
}

export function openCorrection (i, returnFk) {
	const engine = e;
	const draft = engine.reopen(i);
	if (!draft) { toast("That step is no longer available for correction."); return; }
	const title = h("h2", {class: "imp__h display", id: "correct-h", tabindex: "-1"});
	const form = h("form", {class: "imp__form"});
	const dialog = h("dialog", {class: "imp correction", "aria-labelledby": "correct-h"}, form);
	const edit = editFields(i);
	const reason = h("input", {class: "input", "data-fk": "correct-reason", required: true, placeholder: "What changed at the table?"});
	const error = h("p", {class: "err", role: "alert", hidden: true});
	const fail = message => { error.hidden = false; error.textContent = message; error.scrollIntoView({block: "nearest"}); };
	const page = (name, body, submit, run, secondary = null) => {
		title.textContent = `${name} · ${segName(i)}`;
		error.hidden = true;
		const button = h("button", {type: "submit", class: "btn btn--primary", "data-fk": "correct-submit"}, submit);
		form.replaceChildren(title, ...[body].flat(), error, h("div", {class: "imp__btns"},
			action("correct-cancel", "Cancel", () => { draft.cancel(); dialog.close(); }), secondary,
			button));
		form.onsubmit = ev => { ev.preventDefault(); if (!button.disabled) run(button); };
		dialog.scrollTop = 0;
		title.focus();
	};
	const editPage = () => page("Reopen", edit.el, "Preview correction", () => preview(edit.read()));
	const preview = edits => {
		const report = draft.preview(edits);
		if (report.error) { fail(report.error); return; }
		const backButton = action("correct-edit", "Back to edit", editPage);
		if (report.required) {
			const fields = requiredFields(report.required, edits);
			page("Ruling needed", h("div", {class: "correction__body"}, note("Use the table’s results. The tracker won’t roll on your behalf."), fields.map(x => x.el)),
				"Preview correction", () => { fields.forEach(x => x.commit()); preview(edits); }, backButton);
			return;
		}
		page("Preview correction", [previewFields(report), h("label", {class: "field"}, "Reason for correction", reason)], "Confirm correction", async button => {
			if (engine !== e) { fail("The journey changed. Cancel and reopen the step."); return; }
			button.disabled = backButton.disabled = true;
			const result = await report.confirm(reason.value);
			if (engine !== e || !dialog.open) return;
			if (result.unsaved) { dialog.close(); return; }
			if (!result.applied) { button.disabled = backButton.disabled = false; fail(result.error); return; }
			dialog.close("applied");
			showStep(engine.activeIndex());
			ui.focusNext = "undo-btn";
			toast(`${segName(i)} corrected`, {undo: true});
		}, backButton);
	};
	dialog.addEventListener("close", () => {
		draft.cancel();
		dialog.remove();
		if (!dialog.returnValue) { ui.focusNext = returnFk; schedule(); }
	}, {once: true});
	dialog.addEventListener("cancel", () => draft.cancel());
	document.getElementById("jt-root").append(dialog);
	dialog.showModal();
	editPage();
}
