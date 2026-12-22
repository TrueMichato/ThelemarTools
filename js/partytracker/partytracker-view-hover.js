/**
 * Party Tracker — rules hover windows.
 *
 * `[data-hw]` triggers in the table:
 * - `skill:<key>`        Skill rules plus "At the table": everyone ranked by bonus, with passive and, while a check
 *                        is set, the chance against its DC. A "Check this skill" button picks the skill.
 * - `exh:<id>`           Exhaustion under the table's rules variant, with the character's level marked.
 * - `cond:<id>:<name>`   A condition. With the pointer, standard conditions open the site's own hover window
 *                        (`Renderer.hover`, the same as anywhere on 5etools). Keyboard focus and the extra statuses
 *                        use the in-page window below.
 *
 * The in-page window (`.hwin`) follows the site's `.ve-hwin` anatomy. It shows 150 ms after hover / keyboard focus
 * and has a 220 ms grace on leave, so the pointer can travel into it. Click, Enter or Shift-click (skill headers)
 * pins a copy as a draggable window; pinned windows stay live as the party changes.
 */
import {esc, iconHtml as icon} from "./partytracker-dom.js";
import {ROLL_MODES, getCharExhaustion, getExhaustionRules, getPassiveScore, getRollOdds, getSkillBonus, isDowned, isTgttOn} from "./partytracker-engine.js";
import {ABILITY_NAMES, CONDITIONS, CONDITION_RULES, hpState, initials, isHomebrewSkill, shortName, signed, skillName} from "./partytracker-view-columns.js";
import {SOURCE_FULL, pGetSkillData, peekSkillData, skillRules} from "./partytracker-skill-info.js";
import {SKILL_TO_ABILITY} from "./partytracker-engine.js";

const SHOW_MS = 150;
const HIDE_GRACE_MS = 220;
const Z_BASE = 1080;
const MODE_LABEL = Object.freeze({[ROLL_MODES.ADVANTAGE]: "Advantage", [ROLL_MODES.DISADVANTAGE]: "Disadvantage"});

const pct = p => `${Math.round(p * 100)}%`;
const miniTok = c => `<span class="mt-tok st-${hpState(c)}" aria-hidden="true">${esc(initials(c.name))}</span>`;
const hwBtn = (act, label, attrs = "", primary = false) => `<button type="button" class="hwin__act${primary ? " is-primary" : ""}" data-hw-act="${act}" ${attrs}>${label}</button>`;
const para = s => `<p>${esc(s)}</p>`;
const items = list => list.map(([t, s]) => `<p><b><i>${esc(t)}.</i></b> ${esc(s)}</p>`).join("");

/** Site hover link data for a standard condition, or null when the site renderer isn't on the page. */
export function siteConditionLink (name, source) {
	const {Renderer, UrlUtil} = globalThis;
	if (!CONDITIONS.includes(name) || !Renderer?.hover?.pHandleLinkMouseOver || !UrlUtil?.URL_TO_HASH_BUILDER) return null;
	const page = UrlUtil.PG_CONDITIONS_DISEASES;
	const src = source || "XPHB";
	return {isSpecifiedLinkData: true, page, source: src, hash: UrlUtil.URL_TO_HASH_BUILDER[page]({name, source: src})};
}

export function createHover ({root, store, table, onConditions}) {
	const doc = root.ownerDocument;
	const win = doc.defaultView;
	const S = () => store.getSettings();
	const chars = () => store.getCharacters();
	const reduceMotion = () => !!win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

	/* ---------- Content ---------- */

	const condWho = (name) => {
		const has = chars().filter(x => (name === "Exhaustion" ? x.exhaustionLevel > 0 : (x.conditions || []).some(y => y.name === name)));
		if (!has.length) return "";
		const who = has.map(x => `<span class="mt-chip">${miniTok(x)}${esc(shortName(x) || x.name)}${name === "Exhaustion" ? ` <b class="pt-num">${x.exhaustionLevel}</b>` : ""}</span>`).join("");
		return `<section class="hwin__sec"><p class="rd-sub">At the table</p><div class="mt-chips">${who}</div></section>`;
	};

	const exhEntry = (c) => {
		const rules = getExhaustionRules(S().exhaustionRules);
		const lvl = c.exhaustionLevel || 0;
		const now = i => (i === lvl ? " class=\"is-now\"" : i < lvl ? " class=\"is-on\"" : " class=\"is-off\"");
		const nowTag = i => (i === lvl ? `<span class="rd-now">${esc(shortName(c) || c.name)}</span>` : "");
		const meta = `${shortName(c) || c.name} is at level ${lvl} of ${rules.maxLevel}`;
		const tbl = (heads, rows) => `<table class="rd-tbl"><thead><tr>${heads.map(x => `<th scope="col">${x}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
		if (rules.variant === "standard") {
			const fx = ["Disadvantage on ability checks", "Speed halved", "Disadvantage on attack rolls and saving throws", "Hit point maximum halved", "Speed reduced to 0", "Death"];
			return {name: "Exhaustion",
				src: "PHB",
				meta,
				body: para("Some special abilities and environmental hazards can lead to exhaustion, measured in six levels. Effects are cumulative.")
				+ tbl(["Level", "Effect"], fx.map((t, i) => `<tr${now(i + 1)}><td>${i + 1}</td><td>${esc(t)}${nowTag(i + 1)}</td></tr>`).join(""))
				+ para("Finishing a long rest reduces exhaustion by 1 level, provided you have also had some food and drink.")};
		}
		if (rules.variant === "2024") {
			const rows = `${[1, 2, 3, 4, 5].map(i => `<tr${now(i)}><td>${i}</td><td>−${2 * i}</td><td>−${5 * i} ft${nowTag(i)}</td></tr>`).join("")}<tr${now(6)}><td>6</td><td colspan="2">Death${nowTag(6)}</td></tr>`;
			return {name: "Exhaustion",
				src: "XPHB",
				meta,
				body: items([
					["Exhaustion Levels", "This condition is cumulative. Each time you receive it, you gain 1 level of exhaustion. You die if your Exhaustion level is 6."],
					["D20 Tests Affected", "When you make a D20 Test, the roll is reduced by 2 times your Exhaustion level."],
					["Speed Reduced", "Your Speed is reduced by a number of feet equal to 5 times your Exhaustion level."],
					["Removing Exhaustion Levels", "Finishing a Long Rest removes 1 of your Exhaustion levels. When your Exhaustion level reaches 0, the condition ends."]]) + tbl(["Level", "D20 Tests", "Speed"], rows)};
		}
		const rows = Array.from({length: rules.maxLevel}, (_, k) => k + 1).map(i => `<tr${now(i)}><td>${i}</td><td>−${i}</td><td>−${i}${nowTag(i)}</td></tr>`).join("");
		return {name: "Exhaustion",
			src: "TGTT",
			meta,
			body: items([
				["Levels of Exhaustion", "This condition is cumulative. Each time you receive it, you gain 1 level of exhaustion. You die if your exhaustion level exceeds 10."],
				["d20 Rolls Affected", "When you make a d20 Test, you subtract your exhaustion level from the d20 roll."],
				["Spell Save DCs Affected", "Subtract your exhaustion level from the spell save DC of any spell you cast."],
				["Ending the Condition", "Finishing a Long Rest removes 1 of your levels of exhaustion."]]) + tbl(["Level", "d20 rolls", "Spell save DC"], rows)};
	};

	const skillTable = (k) => {
		const check = table.getCheck();
		// A Combat Method check's number is the target's save bonus, not a DC.
		const dc = check && check.kind !== "method" && Number.isFinite(check.dc) ? check.dc : null;
		const mode = check?.mode || ROLL_MODES.NORMAL;
		const rows = chars().map(c => {
			const down = isDowned(c);
			const b = getSkillBonus(c, S(), k);
			const p = dc != null && !down ? getRollOdds(c, S(), {kind: "skill", key: k, dc, mode}).p : null;
			return {c, b, p, down, passive: getPassiveScore(c, S(), k)};
		}).sort((x, y) => (x.down - y.down) || (y.b - x.b) || x.c.name.localeCompare(y.c.name));
		if (!rows.length) return "";
		const live = rows.filter(r => !r.down);
		const bestOf = dc != null ? Math.max(...live.map(r => r.p ?? -1)) : Math.max(...live.map(r => r.b));
		const isBest = r => !r.down && live.length > 1 && (dc != null ? r.p != null && r.p === bestOf && r.p > 0 : r.b === bestOf);
		const pm = p => `<i class="pm${p ? ` pm--${p}` : ""}" aria-hidden="true"></i><span class="pt-sr-only">${["untrained", "proficient", "expertise"][p]}</span>`;
		const body = rows.map(r => {
			const p = Math.max(0, Math.min(2, Math.round(r.c.skillProficiencies?.[k] || 0)));
			const odds = dc == null ? "" : r.down ? `<td class="mt-p"><span class="mt-down">down</span></td>`
				: `<td class="mt-p"><span class="mt-pw"><span class="mt-bar" aria-hidden="true"><i style="width:${Math.round(r.p * 100)}%"></i></span><span class="pt-num">${pct(r.p)}</span></span></td>`;
			return `<tr class="${isBest(r) ? "is-best" : ""}${r.down ? " is-down" : ""}"><th scope="row" class="mt-who">${miniTok(r.c)}<span class="mt-nm">${esc(shortName(r.c) || r.c.name)}</span>${r.down && dc == null ? "<span class=\"mt-down\">down</span>" : ""}${isBest(r) ? "<span class=\"pt-sr-only\">, best</span>" : ""}</th>`
				+ `<td class="mt-pm">${pm(p)}</td><td class="mt-n pt-num">${signed(r.b)}</td><td class="mt-n pt-num">${r.passive}</td>${odds}</tr>`;
		}).join("");
		const modeTxt = dc != null && MODE_LABEL[mode] ? ` · ${MODE_LABEL[mode]}` : "";
		return `<section class="hwin__sec"><p class="rd-sub">At the table${dc != null ? ` <span class="rd-pg">vs DC ${dc}${modeTxt}</span>` : ""}</p>`
			+ `<table class="mt"><thead><tr><th scope="col">Character</th><th scope="col"><span class="pt-sr-only">Proficiency</span></th><th scope="col" class="mt-n">Bonus</th><th scope="col" class="mt-n">Passive</th>${dc != null ? "<th scope=\"col\" class=\"mt-p\">Chance</th>" : ""}</tr></thead><tbody>${body}</tbody></table></section>`;
	};

	const skillEntry = (k) => {
		const ab = SKILL_TO_ABILITY[k];
		if (!ab) return null;
		const data = peekSkillData(k);
		const r = data ? skillRules(data, {classic: S().exhaustionRules === "standard"}) : null;
		const src = r?.src || (isHomebrewSkill(k) ? "TGTT" : "XPHB");
		const where = src === "TGTT" ? "Thelemar homebrew" : r?.page ? `${src} p${r.page}` : src;
		const picked = table.getCheck()?.kind === "skill" && table.getCheck()?.key === k;
		if (!data) pGetSkillData(k, {isTgtt: isTgttOn(S())}).then(() => refresh(`skill:${k}`)).catch(() => {});
		return {
			name: skillName(k),
			src,
			page: r?.page,
			meta: `${ABILITY_NAMES[ab]} skill · ${where}`,
			body: (r?.body || (data ? "" : `<p class="rd-loading">Loading rules…</p>`)) + skillTable(k),
			act: hwBtn("check", picked ? `${icon("check")}Checking this skill` : "Check this skill", `data-skill="${esc(k)}" aria-pressed="${picked}"`, true),
			pick: true,
		};
	};

	const condEntry = (c, name) => {
		const isStd = CONDITIONS.includes(name);
		const src = (c.conditions || []).find(x => x.name === name)?.source || (isStd ? (S().exhaustionRules === "standard" ? "PHB" : "XPHB") : ["Bleeding", "Dazed"].includes(name) ? "TGTT" : "XPHB");
		let body = para(CONDITION_RULES[name] || "");
		if (name === "Concentrating") body += `<p class="rd-sub">At the table</p>${para(`${shortName(c) || c.name} is concentrating. Damage forces a Constitution save: DC 10 or half the damage taken, whichever is higher.`)}`;
		return {name, src, meta: isStd ? "Condition" : "Status", body: body + condWho(name)};
	};

	const hwData = (spec) => {
		const [kind, a, ...rest] = String(spec || "").split(":");
		if (kind === "skill") return skillEntry(a);
		const c = store.getCharacter(a);
		if (!c) return null;
		const edit = hwBtn("conds", "Edit conditions", `data-id="${esc(c.id)}"`);
		if (kind === "exh") {
			if (!(c.exhaustionLevel > 0)) return null;
			const d = exhEntry(c);
			return {...d, body: d.body + condWho("Exhaustion"), act: edit};
		}
		if (kind === "cond") {
			const name = rest.join(":");
			if (!(c.conditions || []).some(x => x.name === name)) return null;
			return {...condEntry(c, name), act: edit};
		}
		return null;
	};

	const hwInner = (d, pinned) => {
		const n = esc(d.name);
		const btns = pinned
			? `<button type="button" data-hw-act="close" aria-label="Close ${n}" title="Close (Esc)">${icon("x")}</button>`
			: `<button type="button" data-hw-act="pin" aria-label="Pin ${n} as a window" title="Pin">${icon("pin")}</button>`;
		const src = `<span class="hwin__src" title="${esc(SOURCE_FULL[d.src] || d.src)}">${esc(d.src)}${d.page ? `<small>p${esc(d.page)}</small>` : ""}</span>`;
		const keys = pinned ? "Drag the title bar to move · Esc closes" : d.pick ? "Shift-click to pin" : "Click or Enter to pin";
		return `<div class="hwin__bar"${pinned ? " data-hw-drag" : ""}><span class="hwin__bar-t">${n}</span>${btns}</div>`
			+ `<div class="hwin__body"><div class="hwin__head"><span class="hwin__name">${n}</span>${src}</div>`
			+ `${d.meta ? `<p class="hwin__meta">${esc(d.meta)}</p>` : ""}<div class="hwin__rd">${d.body}</div></div>`
			+ `<div class="hwin__foot"><span class="hwin__keys">${keys}</span>${d.act || ""}</div>`;
	};

	/* ---------- Windows ---------- */

	const hover = doc.createElement("div");
	hover.className = "hwin";
	hover.id = "pt-hwin";
	hover.setAttribute("role", "tooltip");
	hover.hidden = true;
	root.append(hover);

	let hwFor = null;
	let showT = 0;
	let hideT = 0;
	let z = 0;
	const pinned = [];
	let siteFor = null;

	const placeWin = (w, el) => {
		const r = el.getBoundingClientRect();
		const ww = w.offsetWidth;
		const wh = w.offsetHeight;
		const th = el.closest?.("th.c-sk");
		if (th) {
			// Skill headers: beside the column, never on top of it, top-aligned with the header band.
			const c = th.getBoundingClientRect();
			let left = c.right + 10;
			if (left + ww > win.innerWidth - 12) left = c.left - ww - 10;
			w.style.left = `${Math.round(Math.max(12, Math.min(left, win.innerWidth - ww - 12)))}px`;
			w.style.top = `${Math.round(Math.max(12, Math.min(c.top, win.innerHeight - wh - 76)))}px`;
			return;
		}
		let top = r.bottom + 8;
		if (top + wh > win.innerHeight - 64) top = Math.max(12, r.top - wh - 8);
		w.style.left = `${Math.round(Math.max(12, Math.min(r.left, win.innerWidth - ww - 12)))}px`;
		w.style.top = `${Math.round(Math.max(12, Math.min(top, win.innerHeight - wh - 12)))}px`;
	};

	const show = (el) => {
		const d = hwData(el.dataset.hw);
		if (!d) return;
		win.clearTimeout(hideT); hideT = 0;
		hwFor = el;
		hover.innerHTML = hwInner(d, false);
		// The transient window's buttons are pointer conveniences; keyboard users pin with Enter instead.
		hover.querySelectorAll("button").forEach(b => { b.tabIndex = -1; });
		hover.hidden = false;
		el.setAttribute("aria-describedby", hover.id);
		placeWin(hover, el);
	};

	function hide () {
		win.clearTimeout(showT); showT = 0;
		win.clearTimeout(hideT); hideT = 0;
		if (hwFor?.getAttribute("aria-describedby") === hover.id) hwFor.removeAttribute("aria-describedby");
		hwFor = null;
		hover.hidden = true;
		leaveSite();
	}

	const hideSoon = () => {
		win.clearTimeout(showT); showT = 0;
		if (!hwFor || hideT) return;
		hideT = win.setTimeout(() => { hideT = 0; hide(); }, HIDE_GRACE_MS);
	};

	const queue = (el) => {
		win.clearTimeout(showT);
		win.clearTimeout(hideT); hideT = 0;
		if (hwFor === el) return;
		showT = win.setTimeout(() => {
			showT = 0;
			if (!el.isConnected) return;
			if (hwFor) hide();
			show(el);
		}, SHOW_MS);
	};

	const bump = (w) => { w.style.zIndex = String(Z_BASE + ++z); };

	const pin = (el) => {
		const spec = el.dataset.hw;
		const same = pinned.find(w => w.dataset.spec === spec);
		if (same) {
			bump(same);
			same.classList.remove("is-nudged");
			void same.offsetWidth;
			if (!reduceMotion()) same.classList.add("is-nudged");
			hide();
			return;
		}
		const d = hwData(spec);
		if (!d) return;
		const at = !hover.hidden && hwFor === el ? hover.getBoundingClientRect() : null;
		hide();
		const w = doc.createElement("div");
		w.className = "hwin is-pinned";
		w.dataset.spec = spec;
		w.setAttribute("role", "dialog");
		w.setAttribute("aria-label", `${d.name} (pinned)`);
		w.innerHTML = hwInner(d, true);
		bump(w);
		root.append(w);
		pinned.push(w);
		if (at) {
			w.style.left = `${Math.round(at.left)}px`;
			w.style.top = `${Math.round(Math.max(12, Math.min(at.top, win.innerHeight - w.offsetHeight - 12)))}px`;
		} else placeWin(w, el);
		// Stagger new windows so a second pin doesn't land exactly on the first.
		const off = (pinned.length - 1) % 5 * 18;
		if (off) {
			w.style.left = `${Math.round(Math.min(parseFloat(w.style.left) + off, win.innerWidth - w.offsetWidth - 12))}px`;
			w.style.top = `${Math.round(Math.min(parseFloat(w.style.top) + off, win.innerHeight - w.offsetHeight - 12))}px`;
		}
		w.querySelector("[data-hw-act='close']")?.focus({preventScroll: true});
	};

	const closePinned = (w, refocus = false) => {
		const i = pinned.indexOf(w);
		if (i >= 0) pinned.splice(i, 1);
		w.remove();
		if (refocus && pinned.length) topPinned()?.querySelector("[data-hw-act='close']")?.focus();
	};
	const topPinned = () => pinned.reduce((t, w) => (!t || Number(w.style.zIndex) > Number(t.style.zIndex) ? w : t), null);

	/** Re-render live windows (pinned ones, and the hover window) whose spec matches, or all of them. */
	function refresh (spec = null) {
		pinned.slice().forEach(w => {
			if (spec && w.dataset.spec !== spec) return;
			const d = hwData(w.dataset.spec);
			if (!d) { closePinned(w); return; }
			const ae = doc.activeElement;
			const act = w.contains(ae) ? ae.dataset.hwAct : null;
			const sc = w.querySelector(".hwin__body")?.scrollTop || 0;
			w.innerHTML = hwInner(d, true);
			w.setAttribute("aria-label", `${d.name} (pinned)`);
			w.querySelector(".hwin__body").scrollTop = sc;
			if (act) w.querySelector(`[data-hw-act="${act}"]`)?.focus();
		});
		if (hwFor && !hover.hidden && (!spec || hwFor.dataset.hw === spec)) {
			if (!hwFor.isConnected) { hide(); return; }
			const d = hwData(hwFor.dataset.hw);
			if (!d) { hide(); return; }
			hover.innerHTML = hwInner(d, false);
			hover.querySelectorAll("button").forEach(b => { b.tabIndex = -1; });
			placeWin(hover, hwFor);
		}
	}

	/* ---------- Site hover (standard conditions, pointer only) ---------- */

	const siteLinkFor = (el) => {
		const [kind, id, ...rest] = String(el.dataset.hw || "").split(":");
		if (kind !== "cond") return null;
		const name = rest.join(":");
		const c = store.getCharacter(id);
		const stored = c?.conditions?.find(x => x.name === name)?.source;
		return siteConditionLink(name, stored || (S().exhaustionRules === "standard" ? "PHB" : "XPHB"));
	};
	function leaveSite (evt = null) {
		if (!siteFor) return;
		try { globalThis.Renderer.hover.handleLinkMouseLeave(evt || new win.MouseEvent("mouseleave"), siteFor); } catch { /* site hover gone */ }
		siteFor = null;
	}

	/* ---------- Events ---------- */

	const trigger = t => {
		const el = t?.closest?.("[data-hw]");
		return el && root.contains(el) && !el.closest(".hwin") ? el : null;
	};

	const onOver = (evt) => {
		if (evt.target.closest?.("#pt-hwin")) { win.clearTimeout(hideT); hideT = 0; win.clearTimeout(showT); showT = 0; return; }
		const el = trigger(evt.target);
		if (el) {
			const link = siteLinkFor(el);
			if (link) {
				if (hwFor) hide();
				if (siteFor !== el) {
					leaveSite();
					siteFor = el;
					globalThis.Renderer.hover.pHandleLinkMouseOver(evt, el, link);
				}
				return;
			}
			queue(el);
			return;
		}
		if (hwFor || showT) hideSoon();
	};
	const onOut = (evt) => {
		if (siteFor && evt.target.closest?.("[data-hw]") === siteFor && !siteFor.contains(evt.relatedTarget)) leaveSite(evt);
	};
	const onMove = (evt) => {
		if (siteFor && siteFor.contains(evt.target)) globalThis.Renderer.hover.handleLinkMouseMove(evt, siteFor);
	};
	const onFocusIn = (evt) => {
		if (evt.target.closest?.(".hwin")) return;
		if (table.isRendering?.()) return;
		const el = trigger(evt.target);
		let visible = false;
		try { visible = !!el?.matches(":focus-visible"); } catch { visible = true; }
		if (el && el === evt.target && visible) { queue(el); return; }
		if (hwFor) hide();
	};
	const onFocusOut = (evt) => {
		if (hwFor && evt.target === hwFor && !hover.contains(evt.relatedTarget)) hide();
	};

	const onClick = (evt) => {
		const act = evt.target.closest?.("[data-hw-act]");
		if (act && root.contains(act)) {
			const w = act.closest(".hwin");
			const kind = act.dataset.hwAct;
			if (kind === "close") closePinned(w, true);
			else if (kind === "pin") { if (hwFor) pin(hwFor); } else if (kind === "check") {
				table.pickSkill(act.dataset.skill);
				refresh();
			} else if (kind === "conds") {
				const id = act.dataset.id;
				hide();
				onConditions?.(id, table.getConditionsAnchor(id));
			}
			return;
		}
		const pw = evt.target.closest?.(".hwin.is-pinned");
		if (pw) { bump(pw); return; }
		if (evt.target.closest?.("#pt-hwin")) return;
		const el = trigger(evt.target);
		if (!el) return;
		const isPick = el.matches("[data-act='skill-pick']");
		if (isPick && !evt.shiftKey) return;
		const link = siteLinkFor(el);
		if (link && evt.detail > 0) {
			// Pointer click on a standard condition: pin the site's own window.
			evt.preventDefault();
			leaveSite(evt);
			globalThis.Renderer.hover.pHandleLinkMouseOver(evt, el, {...link, isForceOpenPermanent: true});
			return;
		}
		evt.preventDefault();
		pin(el);
	};

	const onPointerDown = (evt) => {
		const bar = evt.target.closest?.("[data-hw-drag]");
		if (!bar || evt.target.closest("button") || evt.button !== 0) return;
		const w = bar.closest(".hwin");
		bump(w);
		const r = w.getBoundingClientRect();
		const dx = evt.clientX - r.left;
		const dy = evt.clientY - r.top;
		bar.setPointerCapture?.(evt.pointerId);
		const move = (ev) => {
			w.style.left = `${Math.round(Math.max(0, Math.min(ev.clientX - dx, win.innerWidth - 60)))}px`;
			w.style.top = `${Math.round(Math.max(0, Math.min(ev.clientY - dy, win.innerHeight - 30)))}px`;
		};
		const up = () => {
			bar.removeEventListener("pointermove", move);
			bar.removeEventListener("pointerup", up);
			bar.removeEventListener("pointercancel", up);
		};
		bar.addEventListener("pointermove", move);
		bar.addEventListener("pointerup", up);
		bar.addEventListener("pointercancel", up);
		evt.preventDefault();
	};

	const onScroll = (evt) => {
		if (evt.target?.closest?.(".hwin")) return;
		if (hwFor || showT) hide();
	};

	root.addEventListener("mouseover", onOver);
	root.addEventListener("mouseout", onOut);
	root.addEventListener("mousemove", onMove);
	root.addEventListener("focusin", onFocusIn);
	root.addEventListener("focusout", onFocusOut);
	root.addEventListener("click", onClick);
	root.addEventListener("pointerdown", onPointerDown);
	win.addEventListener("scroll", onScroll, {capture: true, passive: true});
	const offStore = store.addChangeListener(() => refresh());
	const offCheck = table.onCheckChange?.(() => refresh());

	return {
		hide,
		refresh,
		pinnedCount: () => pinned.length,
		/** Escape, in priority order: the hover window, then the top pinned window. */
		handleEscape: () => {
			if (hwFor || showT) { const el = hwFor; hide(); if (el?.isConnected && doc.activeElement !== el) el.focus({preventScroll: true}); return true; }
			const w = doc.activeElement?.closest?.(".hwin.is-pinned") || null;
			if (w) { closePinned(w, true); return true; }
			return false;
		},
		closePinned: () => {
			const w = topPinned();
			if (!w) return false;
			closePinned(w, true);
			return true;
		},
		destroy: () => {
			hide();
			offStore?.();
			offCheck?.();
			win.removeEventListener("scroll", onScroll, {capture: true});
			pinned.slice().forEach(w => w.remove());
			hover.remove();
		},
	};
}
