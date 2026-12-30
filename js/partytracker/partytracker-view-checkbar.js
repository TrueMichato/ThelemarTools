/**
 * Party Tracker page — the check bar and the odds column (Phase 5).
 *
 * The bar asks one question, "who should roll this?": a roll type (Skill / Ability / Save, plus Method — can my
 * TGTT Combat Methods land on a target?), what to roll, a DC, a roll mode and whether it is a group check. Each
 * character's chance then shows in the table's last column and the party's result in the bar's readout.
 *
 * The table owns the active check (`table.getCheck` / `setCheck` / `onCheckChange`), so a Skills-lens header click
 * and the hover's "Check this skill" show here too. The bar keeps a draft of the same fields while no check is
 * active (no DC set yet), and remembers the last key per roll type. For "method", the check's `dc` holds the
 * target's save bonus; the draft keeps it apart from the DC so switching roll type never mixes the two.
 *
 * Mount with `registerArea(AREAS.checkbar, mountCheckbar)`.
 */

import {explainSkillCheck} from "../shared/check-explanation.js";
import {
	ABILITIES,
	ROLL_MODES,
	STANDARD_SKILLS,
	TGTT_SKILLS,
	SKILL_TO_ABILITY,
	getCharExhaustion,
	getCombatMethodDc,
	getRollBonusSources,
	getRollOdds,
	getRollStatus,
	groupCheckDistribution,
	isDowned,
	isTgttCritsOn,
	isTgttOn,
	pD20Success,
} from "./partytracker-engine.js";
import {ABILITY_NAMES, ABILITY_SHORT, formatOdds, hpState, shortName, signed, skillName} from "./partytracker-view-columns.js";
import {esc, h, iconHtml} from "./partytracker-dom.js";
import {morphHtml} from "./partytracker-morph.js";

export const CHECK_KINDS = Object.freeze([["skill", "Skill"], ["ability", "Ability"], ["save", "Save"], ["method", "Method"]]);
const MODES = Object.freeze([[ROLL_MODES.NORMAL, "Normal", "Normal"], [ROLL_MODES.ADVANTAGE, "Adv", "Advantage"], [ROLL_MODES.DISADVANTAGE, "Dis", "Disadvantage"]]);
const MODE_SHORT = Object.freeze({[ROLL_MODES.ADVANTAGE]: "Adv", [ROLL_MODES.DISADVANTAGE]: "Dis"});
const DEFAULT_KEYS = Object.freeze({skill: "athletics", ability: "str", save: "dex", method: "con"});
/** Value ranges for the stepper: a DC, or (Method) the target's save bonus. */
const RANGE = Object.freeze({dc: [1, 40], method: [-5, 20]});

const clamp = (v, [lo, hi]) => Math.max(lo, Math.min(hi, v));
const byName = (a, b) => skillName(a).localeCompare(skillName(b));

/** "Athletics", "Strength", "DEX save", "Target CON save". */
export function checkKeyLabel ({kind, key}) {
	if (kind === "skill") return skillName(key);
	if (kind === "ability") return ABILITY_NAMES[key] || key;
	if (kind === "save") return `${ABILITY_SHORT[key] || key} save`;
	return `Target ${ABILITY_SHORT[key] || key} save`;
}

/**
 * One character's row for a check. Downed and dead characters do not roll (`off` says why); a Combat Method row
 * is the chance the target FAILS its save against this character's Combat Method DC.
 * @returns {{c: object, off?: string, noDc?: boolean, p?: number, bonus?: number, odds?: object, methodDc?: number}}
 */
export function evaluateRow (c, settings, check) {
	if (hpState(c) === "dead" || getCharExhaustion(c, settings).isDead) return {c, off: "Dead"};
	if (isDowned(c)) return {c, off: "Down · not rolling"};
	if (check.kind === "method") {
		const methodDc = getCombatMethodDc(c, settings);
		if (methodDc == null) return {c, off: "— · No Combat Method DC", noDc: true};
		const pSaves = pD20Success(methodDc, check.dc, {mode: check.mode, kind: "save", tgttCrits: isTgttCritsOn(settings)});
		return {c, p: 1 - pSaves, bonus: methodDc, methodDc};
	}
	const odds = getRollOdds(c, settings, check);
	return {c, p: odds.p, bonus: odds.rollBonus, odds};
}

/** Explain the displayed odds, including both sides of a cancellation, without resolving a second roll. */
export function explainRow ({c, odds, off}, check, settings) {
	const context = {view: "party", skill: checkKeyLabel(check)};
	if (!odds) {
		const {blocked} = getRollStatus(c, settings, check);
		return explainSkillCheck({...context, unavailable: off === "Dead" && blocked === "0 HP" ? off : blocked || off});
	}
	const {exhaustion, bonus, rollBonus, disadvantage, mode, p} = odds;
	const sources = getRollBonusSources(c, settings, check);
	return explainSkillCheck({
		...context,
		provenance: sources[0]?.override ? "override" : c.importStatus,
		exhaustionRules: exhaustion.variant,
		base: bonus,
		sources,
		adjustments: exhaustion.d20Penalty ? [{name: `Exhaustion ${exhaustion.level}`, value: exhaustion.d20Penalty}] : [],
		effective: rollBonus,
		advantage: check.mode === ROLL_MODES.ADVANTAGE ? ["Check bar"] : [],
		disadvantage: check.mode === ROLL_MODES.DISADVANTAGE ? ["Check bar", ...disadvantage] : disadvantage,
		mode,
		dc: check.dc,
		p,
	});
}

function explanationHtml (row, check, settings) {
	const why = explainRow(row, check, settings);
	if (row.off) return `<b>DC ${check.dc} · ${esc(why.reason)} · not rolling</b><div>Excluded from the group check.</div>`;
	if (why.kind !== "check") return `Breakdown unavailable: ${esc(why.reason)}`;
	const origin = row.c.importStatus === "calculated" ? "Imported sheet snapshot, not live effects."
		: row.c.importStatus === "estimated" ? "Estimated import. Sheet bonuses may be missing."
			: row.c.characterSheetId || row.c.sheetBonuses ? "Import status unknown." : "Party values (manual or older import).";
	const line = ({name, value}) => `<div class="ck-line"><span>${esc(name)}</span> <b>${signed(value)}</b></div>`;
	const dice = why.cancelled ? "Advantage and disadvantage cancel. Roll one d20."
		: why.mode === "normal" ? "Normal roll: one d20." : `Roll two d20s, keep the ${why.mode === "advantage" ? "higher" : "lower"}.`;
	return [
		`<b>DC ${why.dc} · ${esc(formatOdds(why.p))} to pass</b>`,
		row.odds.autoFail ? `<div>Auto-fails: ${esc(row.odds.autoFail)}. No die roll.</div>` : "",
		`<div class="ck-origin">${origin}</div>`,
		...why.sources.map(line),
		...why.adjustments.map(line),
		`<strong class="ck-line">${row.odds.autoFail ? "Unused modifier" : "Current modifier"} <span>${signed(why.effective)}</span></strong>`,
		why.advantage.length ? `<div>Advantage: ${esc(why.advantage.join(", "))}</div>` : "",
		why.disadvantage.length ? `<div>Disadvantage: ${esc(why.disadvantage.join(", "))}</div>` : "",
		row.odds.autoFail ? "" : `<div>${dice}</div>`,
		`<div class="ck-origin">Exhaustion rules: ${esc(row.odds.exhaustion.label)}${isTgttCritsOn(settings) ? " · Thelemar critical rolls on" : ""}</div>`,
	].join("");
}

/**
 * The whole party for a check: every row, the ones rolling, the group distribution (`groupCheckDistribution`)
 * and the best roller (highest chance above 0, never an automatic failure).
 */
export function evaluateCheck (chars, settings, check) {
	const rows = chars.map(c => evaluateRow(c, settings, check));
	const eligible = rows.filter(r => r.p != null);
	const group = groupCheckDistribution(eligible.map(r => r.p));
	const best = eligible.filter(r => !r.odds?.autoFail && r.p > 0).reduce((b, r) => (!b || r.p > b.p ? r : b), null);
	return {check, rows, byId: new Map(rows.map(r => [r.c.id, r])), eligible, group, best};
}

/** The one note a cell has room for: an automatic failure, else disadvantage, else an exhaustion penalty. */
function cellNote (r, check) {
	const o = r.odds;
	if (!o) return "";
	if (o.autoFail) return `<span class="ck__note bad">Auto-fails · ${esc(o.autoFail)}</span>`;
	if (o.disadvantage.length) {
		const lead = check.mode === ROLL_MODES.ADVANTAGE ? "Adv cancelled" : "Disadvantage";
		return `<span class="ck__note warn">${lead} · ${esc(o.disadvantage.join(", "))}</span>`;
	}
	if (o.exhaustion.d20Penalty) return `<span class="ck__note warn">${signed(o.exhaustion.d20Penalty).replace("-", "−")} exhaustion</span>`;
	return "";
}

export function checkCellHtml (r, ev) {
	if (!r) return "";
	if (r.off) return `<span class="ck ck--off">${esc(r.off)}</span>`;
	const check = ev.check;
	const isM = check.kind === "method";
	const isBest = ev.best?.c.id === r.c.id;
	const b = isM ? String(r.bonus) : signed(r.bonus);
	const label = isM
		? `${r.c.name}: Combat Method DC ${r.bonus}, target fails ${formatOdds(r.p)}`
		: `${r.c.name}: ${b}, ${formatOdds(r.p)} to pass${r.odds?.autoFail ? `, automatically fails (${r.odds.autoFail})` : ""}`;
	const note = isM ? `<span class="ck__note">Method DC ${r.bonus}</span>` : cellNote(r, check);
	return `<span class="ck" role="img" aria-label="${esc(label)}${isBest ? ", best" : ""}"><span class="ck__b" aria-hidden="true">${b}</span>`
		+ `<span class="meter" aria-hidden="true"><span style="transform:translateX(${((r.p - 1) * 100).toFixed(1)}%)"></span></span>`
		+ `<span class="ck__p" aria-hidden="true">${esc(formatOdds(r.p))}</span>${isBest ? `<span class="tag tag--best" aria-hidden="true">Best</span>` : ""}</span>${note}`;
}

/** A tiny bar chart of how many pass (0..n); bars at or above the threshold are accent. Needs three bars or more. */
export function sparkHtml (g) {
	const d = g.dist;
	if (!d || d.length < 3) return "";
	const mx = Math.max(...d) || 1;
	const desc = d.map((p, k) => `${k} pass ${formatOdds(p)}`).join(", ");
	return `<span class="spark" role="img" aria-label="How many pass: ${esc(desc)}" title="How many pass — ${esc(desc)}">${d.map((p, k) =>
		`<i class="${k >= g.threshold ? "pass" : ""}" style="transform:scaleY(${Math.max(0.06, p / mx).toFixed(3)})"></i>`).join("")}</span>`;
}

const stat = (label, odds, mod, title) => `<div class="st st--${mod}" title="${esc(title)}"><span class="st__l">${label}</span> <span class="st__v"><b>${esc(odds)}</b></span></div>`;
const empty = (full, short = full, kbd = false) => `<span class="sum__empty"><span class="l-full">${full}</span><span class="l-short">${short}</span>${kbd ? " <kbd>/</kbd>" : ""}</span>`;

/** The readout: Best + Anyone, or the group threshold, distribution and All pass / All fail. */
export function summaryHtml (ev, {tgtt}) {
	const check = ev.check;
	const g = ev.group;
	const anyone = formatOdds(1 - g.pAllFail, g.pAllFail > 0);
	if (check.kind === "method") {
		if (!ev.eligible.length) {
			if (!tgtt) return empty("Combat Methods need TGTT enabled in Settings", "Needs TGTT");
			return ev.rows.some(r => r.noDc) && ev.rows.every(r => r.noDc || r.off)
				? empty("No one conscious has a Combat Method DC", "No Method DC") : empty("No one is conscious to roll", "No one conscious");
		}
		const t = `Target ${ABILITY_SHORT[check.key]} save ${signed(check.dc)} vs each Combat Method DC`;
		const who = ev.best ? esc(shortName(ev.best.c)) : "No one";
		return stat(`Best · ${who} lands`, formatOdds(ev.best?.p ?? 0), "hero", t) + stat("Anyone lands", anyone, "big", t);
	}
	if (!ev.eligible.length) return empty("No one is conscious to roll", "No one conscious");
	const modeTxt = check.mode !== ROLL_MODES.NORMAL ? ` with ${check.mode}` : "";
	const desc = `${checkKeyLabel(check)} vs DC ${check.dc}${modeTxt} · ${g.n} rolling`;
	if (check.group) {
		const t = `Group check: ${desc}, at least ${g.threshold} must pass`;
		const chance = formatOdds(g.pPass, g.dist.slice(0, g.threshold).some(p => p > 0));
		const hero = `<div class="st st--hero" title="${esc(t)}"><span class="st__l">At least ${g.threshold} of ${g.n} needed</span> <span class="st__v"><b>${esc(chance)}</b> <span class="st__l">chance</span>${sparkHtml(g)}</span></div>`;
		const pair = `<div class="st st--pair" title="${esc(t)}"><div><span class="st__l">All pass</span> <b>${esc(formatOdds(g.pAllPass))}</b></div><div><span class="st__l">All fail</span> <b>${esc(formatOdds(g.pAllFail))}</b></div></div>`;
		return `${hero}${pair}`;
	}
	const who = ev.best ? esc(shortName(ev.best.c)) : "No one";
	return stat(`Best · ${who}`, formatOdds(ev.best?.p ?? 0), "hero", desc) + stat("Anyone passes", anyone, "big", desc);
}

export function mountCheckbar (ctx) {
	const {store, table, mount} = ctx;
	if (!mount) return {};
	const doc = mount.ownerDocument;
	const S = () => store.getSettings();
	const phone = doc.defaultView.matchMedia?.("(width < 900px)");
	const phoneReadout = doc.createElement("div");
	let expanded = false;

	const draft = {kind: "skill", key: DEFAULT_KEYS.skill, dc: null, targetBonus: null, mode: ROLL_MODES.NORMAL, group: true};
	const keyMemory = {...DEFAULT_KEYS};
	let muted = false;

	const isM = () => draft.kind === "method";
	const value = () => (isM() ? draft.targetBonus : draft.dc);
	const syncDefaults = () => table.setCheckDefaults?.({mode: draft.mode, group: draft.group, dc: draft.dc});

	/** The check the draft describes, or null while it has no number yet. */
	const draftCheck = () => (value() == null ? null
		: {kind: draft.kind, key: draft.key, dc: value(), mode: draft.mode, group: isM() ? false : draft.group});

	const push = () => {
		syncDefaults();
		const next = draftCheck();
		if (next) { table.setCheck(next); return; }
		if (!table.getCheck()) { render(); return; }
		muted = true;
		try { table.setCheck(null); } finally { muted = false; }
	};

	/* ---------- Odds column ---------- */

	// Every cell, sort comparison and the readout read one evaluation, recomputed only when its inputs change.
	let evMemo = null;
	const evaluate = (check) => {
		const chars = store.getPresentCharacters();
		const s = S();
		const sig = JSON.stringify([check, chars, s]);
		if (evMemo?.sig === sig) return evMemo.ev;
		const ev = evaluateCheck(chars, s, check);
		evMemo = {sig, ev};
		return ev;
	};

	let explanation = null;
	const closeWhy = (restore = true) => {
		if (!explanation) return false;
		const {pop, trigger} = explanation;
		explanation = null;
		pop.remove();
		if (restore) trigger.focus({preventScroll: true});
		return true;
	};
	const refreshWhy = () => {
		if (!explanation) return;
		const {id, trigger, body, title} = explanation;
		const check = table.getCheck();
		const row = check && evaluate(check).byId.get(id);
		if (!row || check.kind === "method" || !trigger.isConnected) { closeWhy(false); return; }
		title.textContent = `${row.c.name || "Unnamed"} · ${checkKeyLabel(check)}`;
		morphHtml(body, explanationHtml(row, check, S()));
	};
	const openWhy = (id, trigger) => {
		if (explanation?.id === id) { closeWhy(); return; }
		closeWhy(false);
		const title = h("strong", {id: "pt-why-title"});
		const body = h("div", {class: "ck-facts", id: "pt-why-facts", "aria-live": "polite"});
		const close = h("button", {type: "button", class: "btn btn--ghost", "data-fk": "ck-close", onclick: () => closeWhy()}, "Close");
		const pop = h("div", {id: "pt-check-why", class: "pop", role: "dialog", "aria-labelledby": title.id, "aria-describedby": body.id},
			h("div", {class: "pop__head"}, title, close), body);
		explanation = {id, trigger, body, title, pop};
		ctx.root.append(pop);
		refreshWhy();
		close.focus({preventScroll: true});
	};
	const dismissWhy = evt => {
		if (explanation && !explanation.pop.contains(evt.target) && !explanation.trigger.contains(evt.target)) closeWhy(false);
	};
	doc.addEventListener("pointerdown", dismissWhy, true);
	doc.addEventListener("focusin", dismissWhy);

	table.setCheckColumn({
		title: check => (check.kind === "method" ? `Lands vs ${signed(check.dc)}` : `Odds vs DC ${check.dc}`),
		header: check => `<span>${esc(checkKeyLabel(check))}${MODE_SHORT[check.mode] ? ` · ${MODE_SHORT[check.mode]}` : ""}</span>`,
		cell: (c, check) => { const ev = evaluate(check); return checkCellHtml(ev.byId.get(c.id), ev); },
		onEdit: () => focusDc(),
		onExplain: openWhy,
		sortVal: (c, check) => evaluate(check).byId.get(c.id)?.p ?? -1,
		rowClass: (c, check) => (evaluate(check).best?.c.id === c.id ? "is-best" : ""),
	});

	/* ---------- Bar ---------- */

	const keyOptions = (tgtt) => {
		if (draft.kind !== "skill") return ABILITIES.map(a => `<option value="${a}"${a === draft.key ? " selected" : ""}>${ABILITY_NAMES[a]}</option>`).join("");
		const opt = k => `<option value="${k}"${k === draft.key ? " selected" : ""}>${esc(skillName(k))} (${ABILITY_SHORT[SKILL_TO_ABILITY[k]]})</option>`;
		const core = `<optgroup label="Core">${[...STANDARD_SKILLS].sort(byName).map(opt).join("")}</optgroup>`;
		return tgtt ? `${core}<optgroup label="Thelemar (homebrew)">${[...TGTT_SKILLS].sort(byName).map(opt).join("")}</optgroup>` : core;
	};

	const toggleHtml = () => {
		const target = isM() ? (value() == null ? "Set bonus" : signed(value())) : (value() == null ? "Set DC" : `DC ${value()}`);
		const label = [checkKeyLabel(draft), target, MODE_SHORT[draft.mode], !isM() && (draft.group ? "Group" : "Individual")].filter(Boolean).join(" · ");
		return `<button type="button" class="btn btn--ghost ck-toggle" data-fk="ck-toggle" aria-controls="pt-ck-fields" aria-expanded="${expanded}"><span>${esc(label)}</span>${expanded ? "Done" : iconHtml("down")}</button>`;
	};

	const barHtml = (readout) => {
		const s = S();
		const tgtt = isTgttOn(s);
		const m = isM();
		const check = table.getCheck();
		const kinds = CHECK_KINDS.filter(([k]) => k !== "method" || tgtt).map(([k, l]) => `<button type="button" data-ck-kind="${k}" data-fk="ck-kind:${k}" aria-pressed="${draft.kind === k}"${k === "method" ? ` title="TGTT: can your Combat Methods land on a target?"` : ""}>${l}</button>`).join("");
		const keyLbl = draft.kind === "skill" ? "Skill" : draft.kind === "ability" ? "Ability" : draft.kind === "save" ? "Saving throw" : "Target's save";
		const [lo, hi] = m ? RANGE.method : RANGE.dc;
		const modes = MODES.map(([k, l, aria]) => `<button type="button" data-ck-mode="${k}" data-fk="ck-mode:${k}" aria-pressed="${draft.mode === k}" aria-label="${aria}">${l}</button>`).join("");
		const groupOn = draft.group && !m;
		return `<section class="checkbar" aria-label="Check odds">
			${phone?.matches ? toggleHtml() : ""}
			<fieldset data-key="fields" id="pt-ck-fields"${phone?.matches && !expanded ? " hidden" : ""}>
				<div class="cf"><span class="lbl" id="pt-ck-kind-lbl">Roll</span><div class="seg seg--sm" role="group" aria-labelledby="pt-ck-kind-lbl">${kinds}</div></div>
				<div class="cf"><label for="pt-ck-key">${keyLbl}</label><select class="sel" id="pt-ck-key" data-fk="ck-key" data-ck-sig="${draft.kind}|${tgtt}">${keyOptions(tgtt)}</select></div>
				<div class="cf"><label for="pt-ck-dc">${m ? "Target save bonus" : "DC"}</label>
					<div class="stepper">
						<button type="button" data-ck-step="-1" data-fk="ck-dn" aria-label="${m ? "Lower target bonus" : "Lower DC"}">${iconHtml("minus")}</button>
						<input type="number" id="pt-ck-dc" data-fk="ck-dc" inputmode="numeric" min="${lo}" max="${hi}" placeholder="${m ? "+0" : "—"}" aria-describedby="pt-ck-sum">
						<button type="button" data-ck-step="1" data-fk="ck-up" aria-label="${m ? "Raise target bonus" : "Raise DC"}">${iconHtml("plus")}</button>
					</div>
				</div>
				<div class="cf"><span class="lbl" id="pt-ck-mode-lbl">Roll mode</span><div class="seg seg--sm" role="group" aria-labelledby="pt-ck-mode-lbl">${modes}</div></div>
				<div class="cf"><span class="lbl" id="pt-ck-grp-lbl"><span class="l-full">Group check</span><span class="l-short">Group</span></span><button type="button" class="switch" role="switch" data-ck-group data-fk="ck-group" aria-checked="${groupOn}" aria-labelledby="pt-ck-grp-lbl pt-ck-grp-txt"${m ? " disabled" : ""}><span class="switch__track" aria-hidden="true"></span><span id="pt-ck-grp-txt">${m ? "n/a for methods" : "At least half must pass"}</span></button></div>
			</fieldset>
			<div class="sum">
				${readout}
				<button type="button" class="btn btn--ghost btn--icon" data-ck-clear data-fk="ck-clear" aria-label="Clear check (Esc)" title="Clear check (Esc)"${check ? "" : " hidden"}>${iconHtml("x")}</button>
			</div>
		</section>`;
	};

	const dcInput = () => mount.querySelector("[data-fk='ck-dc']");

	function render () {
		refreshWhy();
		const hasParty = store.getPresentCharacters().length > 0;
		mount.hidden = !hasParty;
		if (!hasParty) { mount.replaceChildren(); phoneReadout.remove(); expanded = false; return; }
		const sel = mount.querySelector("[data-fk='ck-key']");
		// The option list is rebuilt only when it changes shape, so an open menu is not torn down by a re-render.
		const sig = `${draft.kind}|${isTgttOn(S())}`;
		if (sel && sel.dataset.ckSig !== sig) sel.replaceChildren();
		const check = table.getCheck();
		const sum = check ? summaryHtml(evaluate(check), {tgtt: isTgttOn(S())})
			: isM() ? empty("Enter the target's save bonus", "Target's save bonus", true) : empty("Set a DC to see everyone's odds", "Set a DC", true);
		const readout = `<div class="sum__txt" id="pt-ck-sum" aria-live="polite" aria-atomic="true">${sum}</div>`;
		// Keep one live region, in reading order between the roster and the glance band on phones.
		if (!phone?.matches) phoneReadout.remove();
		morphHtml(mount, barHtml(phone?.matches ? "" : readout));
		if (phone?.matches) {
			if (!phoneReadout.parentElement) table.el.after(phoneReadout);
			phoneReadout.hidden = !check;
			morphHtml(phoneReadout, readout);
		}
		const keySel = mount.querySelector("[data-fk='ck-key']");
		if (keySel && keySel.value !== draft.key) keySel.value = draft.key;
		const inp = dcInput();
		const v = value();
		const want = v == null ? "" : String(v);
		if (inp && doc.activeElement !== inp && inp.value !== want) inp.value = want;
	}

	/* ---------- Draft ---------- */

	const setKind = (kind) => {
		if (draft.kind === kind) return;
		keyMemory[draft.kind] = draft.key;
		draft.kind = kind;
		draft.key = keyMemory[kind] || DEFAULT_KEYS[kind];
		if (kind === "skill" && !(SKILL_TO_ABILITY[draft.key] && (STANDARD_SKILLS.includes(draft.key) || isTgttOn(S())))) draft.key = DEFAULT_KEYS.skill;
		push();
	};

	const setValue = (v) => {
		if (isM()) draft.targetBonus = v; else draft.dc = v;
		push();
	};

	const step = (d) => {
		const range = isM() ? RANGE.method : RANGE.dc;
		const cur = value();
		const v = clamp(cur == null ? (isM() ? 0 : 10) : cur + d, range);
		const inp = dcInput();
		if (inp) inp.value = String(v);
		setValue(v);
	};

	/** Esc, the clear button, or picking the active skill again: the number goes, the rest stays for next time. */
	const onCheckChange = (check) => {
		if (check) {
			draft.kind = check.kind;
			draft.key = check.key;
			keyMemory[check.kind] = check.key;
			if (check.kind === "method") draft.targetBonus = check.dc; else draft.dc = check.dc;
			draft.mode = check.mode;
			if (check.kind !== "method") draft.group = check.group;
			syncDefaults();
		} else if (!muted) {
			draft.dc = null;
			draft.targetBonus = null;
			syncDefaults();
		}
		render();
	};

	/* ---------- Events ---------- */

	const toggle = () => mount.querySelector("[data-fk='ck-toggle']");
	const collapse = () => {
		expanded = false;
		render();
		toggle()?.focus();
	};
	const onClick = (evt) => {
		const t = evt.target;
		if (t.closest("[data-fk='ck-toggle']")) {
			if (expanded) collapse();
			else { expanded = true; render(); }
			return;
		}
		const kindBtn = t.closest("[data-ck-kind]");
		if (kindBtn) { setKind(kindBtn.dataset.ckKind); return; }
		const modeBtn = t.closest("[data-ck-mode]");
		if (modeBtn) { draft.mode = modeBtn.dataset.ckMode; push(); return; }
		const stepBtn = t.closest("[data-ck-step]");
		if (stepBtn) { step(Number(stepBtn.dataset.ckStep)); return; }
		if (t.closest("[data-ck-group]")) {
			if (isM()) return;
			draft.group = !draft.group;
			push();
			return;
		}
		if (t.closest("[data-ck-clear]")) {
			table.setCheck(null);
			(phone?.matches && !expanded ? toggle() : dcInput())?.focus();
		}
	};

	const onChange = (evt) => {
		if (evt.target.matches("[data-fk='ck-key']")) {
			draft.key = evt.target.value;
			keyMemory[draft.kind] = draft.key;
			push();
		}
	};

	const onInput = (evt) => {
		if (!evt.target.matches("[data-fk='ck-dc']")) return;
		const raw = evt.target.value.trim();
		const n = raw === "" ? null : Number(raw);
		if (n != null && !Number.isFinite(n)) return;
		setValue(n == null ? null : clamp(Math.round(n), isM() ? RANGE.method : RANGE.dc));
	};

	// A typed value outside the range is clamped on the way in; show the clamped number once focus leaves.
	const onFocusOut = (evt) => {
		if (!evt.target.matches?.("[data-fk='ck-dc']")) return;
		queueMicrotask(render);
	};

	const onKeyDown = (evt) => {
		if (phone?.matches && evt.key === "Enter" && evt.target === dcInput()) {
			evt.preventDefault();
			collapse();
		}
	};
	const onResize = () => {
		expanded = !!mount.querySelector("fieldset:focus-within");
		const restoreFocus = doc.activeElement === toggle();
		render();
		if (restoreFocus) dcInput()?.focus();
	};
	phone?.addEventListener?.("change", onResize);
	mount.addEventListener("keydown", onKeyDown);
	mount.addEventListener("click", onClick);
	mount.addEventListener("change", onChange);
	mount.addEventListener("input", onInput);
	mount.addEventListener("focusout", onFocusOut);

	const offCheck = table.onCheckChange(onCheckChange);
	const offStore = store.addChangeListener(() => {
		const s = S();
		// TGTT switched off under a Method check or a Thelemar skill: fall back to what still exists.
		if (!isTgttOn(s) && (draft.kind === "method" || (draft.kind === "skill" && TGTT_SKILLS.includes(draft.key)))) {
			if (draft.kind === "method") keyMemory.method = draft.key;
			draft.kind = "skill";
			draft.key = STANDARD_SKILLS.includes(keyMemory.skill) ? keyMemory.skill : DEFAULT_KEYS.skill;
			push();
			return;
		}
		render();
	});

	const sync = table.getCheck();
	if (sync) onCheckChange(sync); else { syncDefaults(); render(); }

	const focusDc = () => {
		if (phone?.matches && !expanded && !mount.hidden) { expanded = true; render(); }
		const inp = dcInput();
		if (!inp || mount.hidden) return false;
		inp.focus();
		inp.select();
		return true;
	};

	return {
		focusDc,
		getDraft: () => ({...draft}),
		handleEscape: () => {
			if (closeWhy()) return true;
			if (!phone?.matches || !expanded || !mount.contains(doc.activeElement)) return false;
			collapse();
			return true;
		},
		/** `/` or `d`: jump to the DC (or the target's save bonus). */
		handleKey: (evt) => (evt.key === "/" || evt.key === "d" || evt.key === "D" ? focusDc() : false),
		destroy: () => {
			closeWhy(false);
			doc.removeEventListener("pointerdown", dismissWhy, true);
			doc.removeEventListener("focusin", dismissWhy);
			phone?.removeEventListener?.("change", onResize);
			phoneReadout.remove();
			mount.removeEventListener("keydown", onKeyDown);
			mount.removeEventListener("click", onClick);
			mount.removeEventListener("change", onChange);
			mount.removeEventListener("input", onInput);
			mount.removeEventListener("focusout", onFocusOut);
			offCheck?.();
			offStore?.();
			table.setCheckColumn(null);
			mount.replaceChildren();
			mount.hidden = true;
		},
	};
}
