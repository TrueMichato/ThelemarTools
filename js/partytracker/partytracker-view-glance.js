/**
 * Party Tracker — the glance band under the table (`#pt-glance`): a few facts for the current lens, from
 * `partytracker-glance.js`. Person-chips light up their table row on hover or focus and jump to it on click. The
 * Skills lens's missing-skill buttons set the check to that skill.
 *
 * Re-renders on store changes, lens changes and table renders (the skill filter lives in the table). Patches with
 * `morphHtml`, so a focused chip keeps focus across re-renders.
 */
import {esc} from "./partytracker-dom.js";
import {morphHtml} from "./partytracker-morph.js";
import {glanceFacts} from "./partytracker-glance.js";
import {LENSES} from "./partytracker-shell.js";
import {HB_MARK} from "./partytracker-view-table.js";
import {LOAD_LABEL, hpState, initials, isHomebrewSkill, shortName, signed, skillName} from "./partytracker-view-columns.js";
import {isDowned} from "./partytracker-engine.js";

const LENS_FADE_MS = 320;
const HB_ICON = HB_MARK.replace(/<span class="pt-sr-only">[^<]*<\/span>/, "");

/** A person-chip: a mini HP-state token and the short name. `fk` must be unique in the band. */
export const chipHtml = (c, fk) => {
	const sn = shortName(c);
	return `<button type="button" class="gl-p${isDowned(c) ? " is-down" : ""}" data-gl="${esc(c.id)}" data-fk="${esc(fk)}" data-tip-text="Show ${esc(sn)} in the table" aria-label="Show ${esc(c.name)} in the table"><span class="gl-tok s-${hpState(c)}" aria-hidden="true">${esc(initials(c.name).slice(0, 1))}</span>${esc(sn)}</button>`;
};
const chips = (list, fk) => list.map(c => chipHtml(c, `${fk}:${c.id}`)).join("");
const muted = s => `<span class="gf__muted">${esc(s)}</span>`;
const big = (v, unit) => `<span class="gf__big">${esc(v)}${unit ? `<small>${esc(unit)}</small>` : ""}</span>`;

const skillBtn = (k) => {
	const hb = isHomebrewSkill(k);
	const name = skillName(k);
	return `<button type="button" class="gl-sk" data-act="skill-pick" data-skill="${esc(k)}" data-fk="gl-sk:${esc(k)}" data-hw="skill:${esc(k)}" aria-label="${esc(name)}${hb ? " (Thelemar homebrew)" : ""}: set the check to this skill">${esc(name)}${hb ? HB_ICON : ""}</button>`;
};

const BODY = {
	order: f => `<ol class="gl-init">${f.rows.map(({c, v}) => `<li>${chipHtml(c, `gl:${f.id}:${c.id}`)}<span class="gl-ord">${signed(v)}</span></li>`).join("")}</ol>`,
	people: f => `<div class="gf__v">${f.who.length ? chips(f.who, `gl:${f.id}`) : muted(f.empty)}</div>`,
	big: f => `<div class="gf__v">${big(f.v, f.unit)}${chips(f.who, `gl:${f.id}`)}</div>`,
	rank: f => (f.rows.length
		? `<dl class="gl-rank">${f.rows.map(r => `<dt>${esc(r.label)}</dt><dd class="n">${f.signed ? signed(r.v) : r.v}</dd><dd>${chips(r.who, `gl:${f.id}:${r.key}`)}</dd>${r.lo ? `<dd class="lo">lowest <span class="pt-num">${f.signed ? signed(r.lo.v) : r.lo.v}</span> · ${r.lo.who.map(c => esc(shortName(c))).join(", ")}</dd>` : ""}`).join("")}</dl>`
		: `<div class="gf__v">${muted(f.empty)}</div>`),
	darkvision: f => `<div class="gf__v">${f.who.length ? chips(f.who, `gl:${f.id}`) : muted("No one")}</div>${f.without.length ? `<div class="gf__v">${muted("Needs light:")} ${chips(f.without, `gl:${f.id}:nl`)}</div>` : ""}`,
	langs: f => `<div class="gf__v">${f.shared.length ? `<span class="gl-lang">${f.shared.map(esc).join(", ")}<i>everyone</i></span>` : ""}${f.rest.map(({lang, who}) => `<span class="gl-lang" data-tip-text="${esc(`${lang}: ${who.map(c => c.name).join(", ")}`)}">${esc(lang)}<i>${who.length === 1 ? esc(shortName(who[0])) : who.length}</i></span>`).join("")}</div>`,
	load: (f) => {
		const lvl = f.level === "ok" ? "" : ` ld-lvl lv-${f.level}`;
		const shareTxt = f.shares.map(r => `${shortName(r.c)} ${r.weight} lb`).join(", ");
		const stack = f.shares.length
			? `<span class="ld-stack" role="img" aria-label="Share of party load: ${esc(shareTxt)}" data-tip-text="${esc(shareTxt)}">${f.shares.map(r => `<span class="lv-${r.level}" style="flex:${r.weight} 1 0"></span>`).join("")}</span>`
			: "";
		return `<div class="gf__v">${big(f.weight, `/ ${f.capacity} lb`)}<span class="pt-num${lvl}">${f.pct}%${f.level !== "ok" ? ` · ${LOAD_LABEL[f.level]}` : ""}</span></div>${stack}`;
	},
	closest: f => `<div class="gf__v">${big(f.pct, "%")}${chips(f.who, `gl:${f.id}`)}${f.level !== "ok" ? `<span class="ld-lvl lv-${f.level}">${LOAD_LABEL[f.level]}</span>` : ""}</div>${f.who.length === 1 ? muted(`${f.weight} of ${f.capacity} lb`) : ""}`,
	exhaustion: f => `<div class="gf__v">${f.rows.length
		? f.rows.map(({c, level, d20}) => `<span class="gl-item">${chipHtml(c, `gl:${f.id}:${c.id}`)} <b class="pt-num">${level}</b>${d20 ? muted(` (${signed(d20)} d20)`) : ""}</span>`).join("")
		: muted(f.empty)}</div>`,
	coverage: f => `<div class="gf__v">${big(f.core.have, `/ ${f.core.total}`)}${muted("core")}${f.tgtt.total ? `<span class="gf__sep" aria-hidden="true">·</span>${big(f.tgtt.have, `/ ${f.tgtt.total}`)}${muted("Thelemar")}` : ""}<span class="pt-sr-only">skills have someone trained</span></div>`
		+ `<div class="gf__v">${f.gaps.length ? `<span class="gl-gaps">${muted("Nobody trained:")} ${f.gaps.map(skillBtn).join(`${muted(",")} `)}</span>` : muted("Every skill is covered")}</div>`,
	expertise: f => `<div class="gf__v gl-exp">${f.rows.map(({c, keys}) => `<span class="gl-item">${chipHtml(c, `gl:${f.id}:${c.id}`)}${muted(keys.map(skillName).join(", "))}</span>`).join("")}</div>`,
};

function journeyStatus (count, {save, share, dirty}) {
	const party = `${count} character${count === 1 ? "" : "s"}`;
	if (save === "saved" && !dirty && share === "shared") return `${party} · Live in this browser`;
	if (save === "saving") return `${party} here · Saving before sharing…`;
	if (dirty) return `${party} here · Not saved or shared`;
	if (share === "failed") return `${party} here · Saved, not shared`;
	if (share === "pending") return `${party} here · Sharing…`;
	return `${party} here · Journey uses the last roster shared in this browser`;
}

/** Travel links the whole party, even when nobody counts towards the pace and load facts. */
export function glanceHtml (facts, lens, {fade = false, partySize = 0, status} = {}) {
	const journey = lens === "travel" && partySize
		? `<div class="gf" data-gf="journey">
			<div class="gf__v"><a class="btn" data-fk="gl-journey" href="journeytracker.html" target="_blank" rel="noopener" aria-describedby="pt-journey-status">Continue journey<span class="pt-sr-only"> (opens in a new tab)</span></a></div>
			<span class="gf__v" id="pt-journey-status">${esc(journeyStatus(partySize, status))}</span>
		</div>`
		: "";
	if (!facts.length && !journey) return "";
	const label = LENSES.find(l => l.id === lens)?.label || "";
	return `<div class="glance${fade ? " lens-in" : ""}" role="group" aria-label="Party at a glance, ${esc(label)}">${journey}${facts.map(f => `<div class="gf${f.grow ? " gf--grow" : ""}" data-gf="${esc(f.id)}"><span class="gf__l">${esc(f.label)}${f.note ? ` ${muted(`· ${f.note}`)}` : ""}</span>${BODY[f.kind](f)}</div>`).join("")}</div>`;
}

/** Mount the glance band. `registerArea(AREAS.glance, mountGlance)` passes the page context. */
export function mountGlance ({mount, store, shell, table}) {
	if (!mount) return {};
	const win = mount.ownerDocument.defaultView || globalThis;
	const reduceMotion = () => !!win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
	let fade = false;
	let fadeTimer = null;
	let last = null;
	let hoverId = null;

	const render = () => {
		const lens = shell.getLens();
		const chars = store.getPresentCharacters();
		const html = glanceHtml(glanceFacts(chars, store.getSettings(), lens), lens, {fade, partySize: chars.length, status: store.getPersistenceStatus()});
		if (html === last) return;
		last = html;
		morphHtml(mount, html);
	};

	const setHover = (id) => {
		if (id === hoverId) return;
		hoverId = id;
		table.highlight(id);
	};

	const onOver = (evt) => {
		const chip = evt.target.closest?.("[data-gl]");
		setHover(chip && mount.contains(chip) ? chip.dataset.gl : null);
	};
	const onLeave = () => setHover(null);
	const onFocusIn = (evt) => {
		const chip = evt.target.closest?.("[data-gl]");
		if (!chip || table.isRendering?.()) return;
		setHover(chip.dataset.gl);
	};
	const onFocusOut = (evt) => {
		if (evt.relatedTarget?.closest?.("[data-gl]") && mount.contains(evt.relatedTarget)) return;
		setHover(null);
	};
	const onClick = (evt) => {
		const sk = evt.target.closest?.(".gl-sk[data-skill]");
		if (sk) { table.pickSkill(sk.dataset.skill); return; }
		const chip = evt.target.closest?.("[data-gl]");
		if (!chip) return;
		hoverId = null;
		table.showRow(chip.dataset.gl);
	};

	mount.addEventListener("mouseover", onOver);
	mount.addEventListener("mouseleave", onLeave);
	mount.addEventListener("focusin", onFocusIn);
	mount.addEventListener("focusout", onFocusOut);
	mount.addEventListener("click", onClick);

	const offStore = store.addChangeListener((evt) => { if (evt?.type !== "saveError") render(); });
	const offPersistence = store.addPersistenceListener(() => { if (shell.getLens() === "travel") render(); });
	const offLens = shell.onLensChange(() => {
		fade = !reduceMotion();
		render();
		win.clearTimeout(fadeTimer);
		if (fade) fadeTimer = win.setTimeout(() => { fade = false; }, LENS_FADE_MS);
	});
	const offTable = table.onRender?.(render);

	render();

	return {
		render,
		destroy () {
			offStore?.();
			offPersistence();
			offLens?.();
			offTable?.();
			win.clearTimeout(fadeTimer);
			mount.removeEventListener("mouseover", onOver);
			mount.removeEventListener("mouseleave", onLeave);
			mount.removeEventListener("focusin", onFocusIn);
			mount.removeEventListener("focusout", onFocusOut);
			mount.removeEventListener("click", onClick);
			if (hoverId) table.highlight(null);
			mount.textContent = "";
		},
	};
}
