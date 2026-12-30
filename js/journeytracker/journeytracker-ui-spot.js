// Journey Tracker page — the spotlight (one roll at a time) and the night-event card.
import {R, OUTCOME, RANGE, signed} from "./journeytracker-engine.js";
import {h} from "./journeytracker-ui-dom.js";
import {e, ui, reduceMotion, FLASH_MS, schedule, ap, bonusStr, dcls, segName, boardIdx, editable, callModel, explainCall, openPop, closePop, walkKind, liveCalls, pendingOf,
	openSpot, closeSpot, holdFlash, commitCall, autoCall, changeCall, peekNext, advanceSpot, stepSpot, rollAllHere, setShift, rerollShift, outcomeRows, pl} from "./journeytracker-ui-core.js";
import {rtone, outcomePop} from "./journeytracker-ui-board.js";

/* ================================ SPOTLIGHT ================================ */
const chanceText = p => `${Math.round(p * 10000) / 100}%`;

function needText (m) {
	if (m.tracking) return {v: "Terrain", n: "The trail's terrain sets the DC — the result tells you how far they follow it."};
	const need = Math.max(m.assist?.role === "helper" ? 2 : 1, Math.ceil(m.dc - m.bonus));
	const roll = m.adv.mode === "adv" ? "the higher d20" : m.adv.mode === "dis" ? "the lower d20" : "the d20";
	if (need <= 1) return {v: "100%", n: `Even a natural 1 reaches DC ${m.dc}.`};
	if (need > 20) return {v: "0%", n: `Even a natural 20 falls short of DC ${m.dc}.`};
	const chance = m.chance == null ? "" : `${chanceText(m.chance)} · `;
	return {v: `${need}+`, n: `${chance}${need} or more on ${roll}`};
}
function advFact (adv) {
	if (adv.mode === "adv") return {v: h("span", {class: "chip tone-good"}, "▲ Advantage"), n: adv.adv.join(" · ")};
	if (adv.mode === "dis") return {v: h("span", {class: "chip tone-warning"}, "▼ Disadvantage"), n: adv.dis.join(" · ")};
	if (adv.adv.length && adv.dis.length) return {v: "Normal", n: `Advantage (${adv.adv.join(", ")}) and disadvantage (${adv.dis.join(", ")}) cancel out`};
	return {v: "Normal", n: "One d20"};
}
function howText (m) {
	if (m.mode === "typed" && m.d20 == null) return `typed${m.nat ? ` · natural ${m.nat}` : ""}`;
	if (!Number.isFinite(m.d20)) return "Die not recorded";
	const bonus = m.total - m.d20;
	return `🎲 d20${m.dice?.length > 1 ? ` (${m.dice.join(", ")})` : ""} → ${m.d20} ${bonus < 0 ? "−" : "+"} ${Math.abs(bonus)}`;
}

export function checkPop ({key}) {
	const m = callModel(key);
	if (!m?.breakdown) return null;
	const why = explainCall(m);
	const helper = m.assist?.role === "helper";
	const dc = m.dc == null ? "DC unknown" : `${m.historical ? "Recorded" : "Current"} ${helper ? "helper " : ""}DC ${m.dc}`;
	const odds = why.p == null ? "" : ` · ${chanceText(why.p)} ${helper ? "to help" : m.assist?.helpers.length ? "before help" : "to pass"}`;
	const note = text => h("p", {class: "pop__note"}, text);
	const rows = [
		h("div", {class: "pop__row"},
			h("h3", {class: "pop__h", id: "pop-h"}, `${m.p.short} · ${m.act}`),
			h("button", {class: "btn btn--sm", "data-fk": "pop-done", onclick: closePop}, "Close")),
		h("strong", {class: "num"}, `${dc}${odds}`),
		m.dc != null && m.dcNotes.length ? note(m.dcNotes.join(" · ")) : null,
	];
	if (why.kind === "typed") {
		rows.push(note(`Typed total ${why.total}. Used as entered, with no modifiers added.${m.nat ? ` Natural ${m.nat}.` : ""}`));
	} else if (why.kind === "unknown") {
		rows.push(note(`${why.total != null ? `Recorded total ${why.total}. ` : ""}${why.reason}`));
		if (why.recorded && m.d20 != null) rows.push(note(`Recorded d20: ${m.d20}.`));
		if (!why.recorded && m.manualOnly) rows.push(note("Enter the final total at the table."));
	} else {
		const origin = why.provenance === "estimated" ? "Estimated import" : why.provenance === "calculated" ? "Imported sheet snapshot"
			: why.provenance === "manual" ? "Manual party" : why.recorded ? "Source not recorded" : "Import status unknown";
		const rule = why.exhaustionRules === "standard" ? "2014" : why.exhaustionRules === "thelemar" ? "Thelemar" : why.exhaustionRules;
		const reminder = !why.recorded && checkNote(m);
		rows.push(
			note(`${why.recorded ? "Recorded roll" : "Next roll"} · ${origin}`),
			!why.recorded && m.p.overrides?.skillBonuses?.[why.skill] == null ? note("No supplied skill total. Journey uses its own calculation.") : null,
			h("div", {class: "num"}, [...why.sources, ...why.adjustments].map(row => `${row.name} ${bonusStr(row.value)}`).join(" · ")),
			m.breakdown.hasToolProf && m.breakdown.toolBonus === 0 ? note("Skill proficiency already counts. Tools add nothing.") : null,
			h("strong", {class: "num"}, `${why.recorded ? "Applied" : "Current"} modifier ${bonusStr(why.effective)}`),
			note(why.cancelled ? advFact(m.adv).n : why.mode === "normal" ? "Normal · one d20" : `${why.mode === "advantage" ? "Advantage" : "Disadvantage"}: ${advFact(m.adv).n}`),
			why.recorded ? h("strong", {class: "num"}, m.d20 == null ? `Recorded total ${why.total}. Die unknown.` : `${howText(m)} = ${why.total}`) : null,
			rule && !m.breakdown.penalty ? note(`Exhaustion rules: ${rule}`) : null,
			reminder ? note(reminder) : null,
		);
	}
	if (m.assist?.helpers.length && m.historical) {
		const checks = e.seg(m.i).history.checks;
		const primary = checks[m.assist.leadPid]?.[m.assist.leadK];
		const contribution = checks[m.pid]?.[m.k]?.helper;
		if (helper && contribution && Number.isFinite(contribution.mod)) {
			rows.push(note(`${R.ASSIST_TIER_LABEL[contribution.tier] ?? "Tier unknown"} · ${signed(contribution.mod)} on ${m.assist.lead}'s total.`));
		} else if (e.isHelper(m.i, m.pid, m.k)) rows.push(note("Helper contribution unknown."));
		const applied = primary?.assisted;
		rows.push(note(Number.isFinite(applied?.total) && Number.isFinite(applied.mod)
			? `Recorded job total: ${applied.total}, including ${signed(applied.mod)} from helpers.`
			: "Assisted total not recorded."));
		return rows;
	}
	if (helper) {
		const contribution = m.assist.helpers.find(x => x.pid === m.pid && x.k === m.k);
		const tier = R.ASSIST_TIER_LABEL[m.assist.tier];
		if (!tier || !contribution) rows.push(note("Helper contribution unknown."));
		else if (contribution.kind === "pending") rows.push(note(`${tier}: meet the DC for +${R.ASSIST_BONUS[m.assist.tier]}. A natural 1 gives ${signed(-R.ASSIST_PENALTY[m.assist.tier])} instead.`));
		else rows.push(note(`${tier} · ${signed(contribution.mod)} on ${m.assist.lead}'s total.`));
	}
	if (m.assist?.helpers.length) rows.push(note(`One result for the job: ${m.assist.breakdown}`));
	return rows;
}

function bonusText (m) {
	const bo = m.breakdown;
	const base = bo?.penalty || bo?.toolBonus || bo?.weatherBonus ? ` ${bonusStr(bo.skillBonus)}` : "";
	return [
		`${m.skill}${base}`,
		m.tool ? `${bonusStr(bo.toolBonus)} tool proficiency` : null,
		bo?.weatherBonus ? `${bonusStr(bo.weatherBonus)} from ${bo.weatherLabel}` : null,
		bo?.penalty ? `${bonusStr(bo.penalty)} ${bo.exhaustion}` : null,
	].filter(Boolean).join(" · ");
}
function checkNote (m) {
	if (!m.breakdown) return null;
	if (m.manualOnly) return `The tracker won't roll for ${m.p.short}. Enter a final total to count this check.`;
	if (!["survival", "stealth"].includes(m.breakdown.skill)) {
		const status = m.p.checkStatus;
		return status?.penalty || status?.disadvantage.length || status?.blocked ? "For this skill, apply conditions and exhaustion at the table and enter the final total." : null;
	}
	if (!m.p.checkStatus) return "No synced status. If conditions or exhaustion apply, include them in the total you enter.";
	return m.p.criticalRollNote;
}

function stakesRow (m) {
	const hit = m.outcome?.key;
	const kids = [h("span", {class: "stakes__lead"}, m.stakesLead || "At stake:")];
	if (m.stakes.length) {
		kids.push(...m.stakes.map(s => {
			const O = OUTCOME[s.key];
			const on = hit === s.key;
			return h("span", {class: `stake${on ? ` is-hit tone-${O.tone}` : ""}`},
				h("span", {"aria-hidden": "true"}, O.icon), h("span", {class: "stake__k"}, O.short || O.label),
				s.text ? h("span", {class: "stake__t"}, `· ${s.text}`) : null,
				s.delta ? h("span", {class: `delta ${dcls(s.delta)}`}, `${signed(s.delta)} Risk${s.why ? ` (${s.why})` : ""}`) : null);
		}));
	} else kids.push(h("span", {class: "muted"}, "No Risk change either way — it's about what they find."));
	if (m.always) kids.push(h("span", {class: "stake"}, h("span", {class: `delta ${dcls(m.always)}`}, `Always ${signed(m.always)} Risk`), h("span", {class: "stake__t"}, "(noise)")));
	return h("div", {class: "stakes"}, kids);
}

export function renderSpot () {
	const key = ui.spot;
	const m = key && callModel(key);
	if (!m) return null;
	const kind = walkKind(key);
	const list = liveCalls(m.i, kind);
	const idx = list.findIndex(x => x.key === key);
	const flashing = ui.flash?.key === key;
	const editing = ui.editing === key;
	const showResult = m.done && !editing;
	const nx = peekNext(key);
	const riskDone = !!e.seg(m.i).risk;
	const entering = !ui.spotWasOpen;
	const swapped = ui.spotWasOpen && ui.lastSpotKey !== key;
	const showRoll = m.dc != null && (showResult ? !m.breakdown || m.recorded : !m.manualOnly);
	const adv = showRoll && advFact(m.adv); const need = showRoll && needText(m);
	const note = !showResult && checkNote(m);
	const remaining = pendingOf(m.i, kind).filter(x => !x.manualOnly).length;
	const err = ui.err?.key === key ? ui.err.text : null;
	const natOn = ui.natFor === key ? ui.nat : null;
	const title = kind === "stealth" ? "Party stealth" : kind === "guards" ? "The night" : m.i === "camp" ? "Camp rolls" : `${segName(m.i)} rolls`;
	const nxLabel = nx ? `Next: ${nx.p.short} · ${nx.act}` : riskDone ? "Close the spotlight" : kind === "stealth" ? "All in — on to the Risk roll" : "All rolls in — continue";

	const bar = h("div", {class: "spot__bar"},
		h("span", {class: "spot__title"}, h("span", {"aria-hidden": "true"}, "◉ "), title),
		h("ol", {class: "dots", "aria-label": "Rolls in this step"}, list.map((x, n) => h("li", {}, h("button", {
			class: `dot${x.key === key ? " is-current" : ""}${x.done ? ` is-done tone-${x.outcome?.tone || "neutral"}` : ""}`,
			"data-fk": `dot-${x.key}`,
			"aria-current": x.key === key ? "true" : null,
			"aria-label": `${n + 1}. ${x.p.short} · ${x.act}${x.done ? `: ${x.total}${x.outcome ? `, ${x.outcome.word}` : ""}` : ": not rolled"}`,
			title: `${x.p.short} · ${x.act}`,
			onclick: () => openSpot(x.key),
		}, x.p.initials)))),
		h("span", {class: "spot__count num"}, `${idx + 1} of ${list.length}`),
		h("span", {class: "spot__nav"},
			h("button", {class: "btn btn--icon btn--ghost", "data-fk": "spot-prev", "aria-label": "Previous roll", title: "Previous roll (←)", disabled: idx <= 0, onclick: () => stepSpot(-1)}, "←"),
			h("button", {class: "btn btn--icon btn--ghost", "data-fk": "spot-nextbtn", "aria-label": "Next roll", title: "Next roll (→)", disabled: idx >= list.length - 1, onclick: () => stepSpot(1)}, "→"),
			(!riskDone || kind === "guards") && remaining > 1 ? h("button", {class: "btn btn--sm btn--ghost", "data-fk": "spot-rollall", onclick: () => rollAllHere(m.i)}, `🎲 Roll all remaining (${remaining})`) : null,
			h("button", {class: "btn btn--sm btn--ghost", "data-fk": "spot-close", "aria-label": "Close the spotlight (Esc)", onclick: () => closeSpot()}, "✕ Close", h("kbd", {class: "kbd"}, "Esc"))));

	const who = h("div", {class: "spot__who"},
		h("span", {class: "spot__disc", "aria-hidden": "true"}, m.p.initials),
		h("div", {class: "spot__whotxt"},
			h("h2", {class: "spot__name display", id: "spot-h"}, m.p.short),
			h("p", {class: "spot__what"}, h("span", {"aria-hidden": "true"}, m.icon), h("strong", {}, m.act),
				m.breakdown ? h("button", {class: "btn btn--sm btn--ghost",
					"data-fk": "spot-why",
					"aria-haspopup": "dialog",
					"aria-expanded": ap(ui.pop?.type === "why"),
					onclick: () => {
						if (ui.pop?.type === "why") { closePop(); return; }
						if (flashing) holdFlash();
						openPop("why", "spot-why", {key});
					}}, "Why?") : null,
				outcomePop(outcomeRows(m.i, kind === "stealth" ? "stealth" : m.actId === "campfire" ? "fire" : m.actId), {title: m.act, fk: "oc-spot", label: "what each result does"})),
			m.skill || m.multi ? h("p", {class: "spot__sub"}, [m.skill, m.multi].filter(Boolean).join(" · ")) : null,
			m.group ? h("p", {class: "spot__group"}, `Group check with ${m.group.join(" & ")} — one result for the group`) : null,
			m.assist?.role === "helper" ? h("p", {class: "spot__group"}, `Helping ${m.assist.lead} · DC ${m.dc} · meets it: ${signed(R.ASSIST_BONUS[m.assist.tier])}, natural 1: ${signed(-R.ASSIST_PENALTY[m.assist.tier])} on ${m.assist.lead}'s total (${R.ASSIST_TIER_LABEL[m.assist.tier].toLowerCase()} in ${m.skill})`) : null,
			m.assist?.role === "primary" && m.assist.helpers.length ? h("p", {class: "spot__group", "data-fk": "spot-assist"}, `Primary — helped by ${m.assist.helpers.map(x => x.name).join(", ")} · ${m.assist.breakdown}`) : null,
			m.watchMates ? h("p", {class: "spot__group"}, `Shares the watch with ${m.watchMates.join(" & ")} — one group check for the watch`) : null,
			m.watch ? h("p", {class: "spot__group num"}, `🌙 ${m.watch.label}`) : null));

	const facts = h("dl", {class: "sfacts"},
		h("div", {class: "sfact"}, h("dt", {}, "DC"), h("dd", {class: "sfact__v num"}, m.tracking ? "Terrain" : m.dc ?? "Unknown"),
			h("dd", {class: "sfact__n"}, m.dcNotes.length ? m.dcNotes.join(" · ") : (e.s.area.name ? `Base DC of ${e.s.area.name}` : "The area's base DC"))),
		showRoll ? [
			h("div", {class: "sfact"}, h("dt", {}, m.breakdown?.estimated ? "Estimated bonus" : "Their bonus"), h("dd", {class: "sfact__v num"}, bonusStr(m.bonus)),
				h("dd", {class: "sfact__n"}, bonusText(m))),
			h("div", {class: "sfact"}, h("dt", {}, "Roll with"), h("dd", {class: "sfact__v sfact__v--ui"}, adv.v), h("dd", {class: "sfact__n"}, adv.n)),
			h("div", {class: "sfact sfact--need"}, h("dt", {}, "To pass"), h("dd", {class: "sfact__v num"}, need.v), h("dd", {class: "sfact__n"}, need.n)),
		] : h("div", {class: "sfact"}, h("dt", {}, showResult ? "Final total" : "Manual entry only"),
			h("dd", {class: "sfact__n"}, m.dc == null && m.type === "guard" ? "Decide surprise at the table." : showResult ? m.mode === "auto" ? "Roll details not recorded." : "Used as entered. No modifiers added." : m.manualOnly)));

	let entry;
	if (showResult) {
		const o = m.outcome;
		entry = h("div", {class: "spot__res"},
			h("div", {class: `result tone-${o ? o.tone : "neutral"}`},
				h("span", {class: "result__icon", "aria-hidden": "true"}, o ? o.icon : "•"),
				h("div", {class: "result__txt"},
					h("span", {class: "result__word"}, o ? o.word : "Recorded"),
					o?.sub ? h("span", {class: "result__sub"}, o.sub) : null,
					o && (o.delta || o.deltaNote) ? h("span", {class: "result__delta"},
						o.delta != null ? h("span", {class: `delta ${dcls(o.delta)}`}, o.delta ? `${signed(o.delta)} Risk` : "±0 Risk") : null,
						o.deltaNote ? h("span", {class: "muted"}, `${o.delta != null ? " · " : ""}${o.deltaNote}`) : null) : null),
				h("div", {class: "result__num"}, h("span", {class: "result__total display num"}, m.total), h("span", {class: "result__how"}, howText(m)))),
			flashing && !ui.flash.hold ? h("div", {class: "autobar", "aria-hidden": "true", style: {"--flash": `${FLASH_MS}ms`}}, h("i")) : null,
			h("div", {class: "spot__actions"},
				h("button", {class: "btn btn--primary", "data-fk": "spot-next", onclick: () => advanceSpot(key)}, nxLabel, h("kbd", {class: "kbd"}, "Enter")),
				flashing && !ui.flash.hold ? h("button", {class: "btn btn--ghost", "data-fk": "spot-hold", onclick: holdFlash}, "Stay here")
					: h("button", {class: "btn btn--ghost", "data-fk": "spot-change", onclick: () => changeCall(key)}, "Change this result"),
				h("span", {class: "muted spot__hint"}, flashing && !ui.flash.hold ? "Moves on by itself." : "The board shows this result too.")));
	} else {
		entry = h("div", {class: "spot__entry"},
			h("form", {class: "entry", onsubmit: (ev) => { ev.preventDefault(); commitCall(key, ev.target.elements.total.value); }},
				h("label", {class: "entry__lbl", for: "spot-in"}, `${m.p.short}'s total`),
				h("div", {class: "entry__row"},
					h("input", {class: "big-input num",
						id: "spot-in",
						name: "total",
						type: "text",
						inputmode: "numeric",
						autocomplete: "off",
						"data-fk": "spot-input",
						value: editing ? String(m.total) : "",
						placeholder: "—",
						"aria-invalid": err ? "true" : null,
						"aria-describedby": err ? "spot-err" : "spot-hint",
						onkeydown: (ev) => {
							if (ev.key === " ") { ev.preventDefault(); autoCall(key); } else if ((ev.key === "ArrowLeft" || ev.key === "ArrowRight") && !ev.target.value) { ev.preventDefault(); stepSpot(ev.key === "ArrowLeft" ? -1 : 1); }
						}}),
					h("button", {class: "btn entry__ok", type: "submit"}, "Enter ↵"),
					m.natAllowed ? h("div", {class: "entry__nat", role: "group", "aria-label": "Was it a natural 20 or 1?"}, [20, 1].map(n => h("button", {
						type: "button",
						class: `btn btn--sm nat nat--${n}`,
						"aria-pressed": ap(natOn === n),
						"data-fk": `nat-${n}`,
						onclick: () => { ui.nat = natOn === n ? null : n; ui.natFor = key; ui.focusNext = "spot-input"; schedule(); },
					}, `Natural ${n}`))) : null),
				err ? h("p", {class: "err", id: "spot-err", role: "alert"}, err) : h("p", {class: "entry__hint", id: "spot-hint"}, m.breakdown?.weatherBonus ? "Enter the final total, including weather and all other modifiers." : "Enter the final total, including all modifiers.")),
			h("div", {class: "entry__or"},
				m.manualOnly ? null : [
					h("span", {class: "entry__lbl"}, "…or let the tracker roll"),
					h("button", {type: "button", class: "btn btn--primary btn--lg roll-btn", "data-fk": "spot-roll", onclick: () => autoCall(key)}, `🎲 Roll for ${m.p.short}`, h("kbd", {class: "kbd"}, "Space")),
					h("span", {class: "entry__hint mono"}, `${m.adv.mode ? `2d20 keep ${m.adv.mode === "adv" ? "higher" : "lower"}` : "d20"} ${m.bonus < 0 ? "−" : "+"} ${Math.abs(m.bonus)}`),
				],
				editing ? h("button", {type: "button", class: "btn btn--ghost btn--sm", "data-fk": "spot-cancel", onclick: () => { ui.editing = null; ui.focusNext = "spot-next"; schedule(); }}, "Keep the current result") : null));
	}

	return h("section", {class: `spot card${entering && !reduceMotion ? " is-entering" : ""}`, "aria-labelledby": "spot-h", "data-fk": "spot"},
		bar,
		h("div", {class: `spot__card${swapped && !reduceMotion ? " is-swap" : ""}`},
			h("div", {class: "spot__grid"}, who, facts, entry),
			note ? h("p", {class: "spot__note muted"}, note) : null,
			stakesRow(m),
			m.note ? h("p", {class: "spot__note muted"}, m.note) : null));
}

/* ================================ NIGHT EVENT ================================ */
export function renderNightEvent () {
	const r = e.seg("camp").risk;

	if (!r || boardIdx() !== "camp") return null;
	const ev = e.nightEvent();
	if (!ev) return null;
	const ed = editable("camp");
	const RG = RANGE[ev.range];
	const w = ev.watch;
	const n = e.s.camp.guards.length;
	const team = w.pids ? w.pids.map(x => pl(x).short).join(" & ") : null;
	const due = w.pids?.find(x => e.s.camp.guardRolls[x]?.total == null) || ev.pid;
	return h("section", {class: `nightev tone-${ev.pending ? "warning" : ev.tone}`, "aria-labelledby": "nightev-h", tabindex: "-1", "data-fk": "night-card"},
		h("div", {class: "nightev__main"},
			h("span", {class: "nightev__icon", "aria-hidden": "true"}, "⚡"),
			h("div", {class: "nightev__txt"},
				h("h2", {class: "nightev__h", id: "nightev-h"}, ev.reached ? "Something comes in the night " : "Something will come tonight ", h("span", {class: `chip tone-${rtone(ev.range)}`}, RG.icon, " ", RG.label)),
				h("p", {class: "nightev__when"}, w.unwatched
					? ["Nobody is on watch ", h("span", {class: "num"}, `(${w.label})`), "."]
					: ["During ", h("strong", {}, `watch ${w.idx + 1} of ${w.n}`), " ", h("span", {class: "num"}, `(${w.label})`), " — ", h("strong", {}, `${team}'s watch`), "."]),
				h("p", {class: `nightev__out${ev.pending ? " is-pending" : ""}`}, ev.pending && ev.pid ? [h("span", {class: "nightev__spin", "aria-hidden": "true"}, "◌ "), `Waiting for ${team}'s Perception — it decides whether the party is surprised.`] : ev.text),
				ev.outcome ? h("p", {class: "muted"}, "A guard's roll only decides surprise — it never changes Risk.") : null)),
		h("div", {class: "nightev__side"},
			ev.pending && ed ? h("button", {class: "btn btn--primary", "data-fk": "night-roll", onclick: () => openSpot(`guard:${due}`)}, e.guardDc().dc == null ? `Enter ${pl(due).short}'s total` : `🎲 Roll ${pl(due).short}'s Perception`) : null,
			h("p", {class: "nightev__die"}, `Which watch: 1d${ev.die} → `, h("strong", {class: "num"}, ev.rolledShift), ev.by === "typed" ? " · typed" : " · rolled by the tracker"),
			ed && n > 1 ? h("form", {class: "nightev__form", onsubmit: (evt) => { evt.preventDefault(); setShift(evt.target.elements.shift.value); }},
				h("label", {for: "shift-in", class: "nightev__lbl"}, "Rolled it at the table? Watch"),
				h("input", {class: "input input--num",
					id: "shift-in",
					name: "shift",
					type: "number",
					min: "1",
					max: String(n),
					inputmode: "numeric",
					placeholder: `1–${n}`,
					"data-fk": "shift-in",
					"aria-invalid": ui.shiftErr ? "true" : null,
					"aria-describedby": ui.shiftErr ? "shift-err" : null}),
				h("button", {class: "btn btn--sm", type: "submit"}, "Use"),
				h("button", {class: "btn btn--sm btn--ghost", type: "button", "data-fk": "shift-reroll", onclick: rerollShift}, "🎲 Reroll")) : null,
			ui.shiftErr ? h("p", {class: "err", id: "shift-err", role: "alert"}, ui.shiftErr) : null,
			ed && n <= 1 ? h("p", {class: "muted"}, n ? "Only one watch, so it lands there." : "Add guards next time — nobody was watching.") : null));
}
