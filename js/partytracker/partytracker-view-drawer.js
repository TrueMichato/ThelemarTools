/**
 * The Party Tracker edit drawer: one character's details, in short sections, beside the table.
 *
 * Mounted into the shell's `#pt-drawer` by `registerArea(AREAS.drawer, mountDrawer)`. The table opens it from a
 * row's name (or E / Enter). Each field commits on change (or Enter) through the store, and the drawer re-renders
 * from the store's change events with `morphHtml`, so the focused field, its caret and the scroll position survive.
 * Invalid input puts the field back to the stored value. Closing (Esc or ×) returns focus to the row it came from.
 *
 * Sections: summary, Identity (name, player, race, classes), Vitals (HP, AC, exhaustion, carried weight, journey
 * activities, speeds), Senses, Ability scores, Saving throws, Skills (click to cycle 0 → 1 → 2), Languages & tools,
 * Thelemar (only while TGTT is on: combat traditions, Combat Method DC, Powerful Build), Adjustments (flat bonuses to
 * initiative, saves, passives and skills, collapsed), Notes, and Remove from party (undoable).
 */
import {iconHtml as icon, esc} from "./partytracker-dom.js";
import {morphHtml} from "./partytracker-morph.js";
import {
	ABILITIES,
	SPEED_MODES,
	SKILL_TO_ABILITY,
	getAbilityMod,
	getProficiencyBonus,
	getSkillKeys,
	getSkillBonus,
	getSaveBonus,
	getInitiativeBonus,
	getInitiativeFlatBonus,
	getPassiveScore,
	getCarryCapacity,
	getCombatMethodDc,
	getMaxExhaustion,
	isTgttOn,
} from "./partytracker-engine.js";
import {ABILITY_SHORT, skillName, isHomebrewSkill, signed, classLine, HP_STATE_LABEL, hpState, SPEED_LABEL} from "./partytracker-view-columns.js";
import {PartyTrackerCharacterSerializer as Ser} from "../dmscreen/partytracker/dmscreen-partytracker-serial.js";

export const SENSES = Object.freeze(["darkvision", "blindsight", "tremorsense", "truesight"]);
export const SENSE_LABEL = Object.freeze({darkvision: "Darkvision", blindsight: "Blindsight", tremorsense: "Tremorsense", truesight: "Truesight"});
export const PASSIVE_SKILLS = Object.freeze(["perception", "investigation", "insight"]);
const PROF_TEXT = ["not proficient", "proficient", "expertise"];
const MAX_CLASSES = 6;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const csv = s => String(s || "").split(",").map(x => x.trim()).filter(Boolean);

/** A whole number from `raw`, clamped; `null` for blank or non-numeric input. */
export const parseIntIn = (raw, lo, hi) => {
	const s = String(raw ?? "").trim();
	if (!s || !/^[-+]?\d+(\.\d+)?$/.test(s)) return null;
	return clamp(Math.round(Number(s)), lo, hi);
};

/* ---------- Field model: id → read the stored value, write a raw input value ---------- */

/**
 * Each editable field: `get(char)` is the display value, `set(store, id, raw, char)` commits it and returns false
 * when the input is invalid (the field then shows the stored value again).
 */
const patchFn = fn => (store, id, raw, c) => {
	const next = fn(raw, c);
	if (next === undefined) return false;
	store.updateCharacter(id, next);
	return true;
};
const intField = (lo, hi, get, toPatch) => ({
	get,
	set: patchFn((raw, c) => {
		const n = parseIntIn(raw, lo, hi);
		return n == null ? undefined : toPatch(n, c);
	}),
});
const nested = (key, sub) => (n, c) => ({[key]: {...c[key], [sub]: n}});

export function getField (name) {
	const [kind, arg] = name.split(":");
	switch (kind) {
		case "name": return {
			get: c => c.name,
			set: patchFn(raw => (String(raw).trim() ? {name: String(raw).trim()} : undefined)),
		};
		case "player":
		case "race": return {get: c => c[kind] || "", set: patchFn(raw => ({[kind]: String(raw).trim()}))};
		case "notes": return {get: c => c.notes || "", set: patchFn(raw => ({notes: String(raw)}))};
		case "langs": return {get: c => (c.languages || []).join(", "), set: patchFn(raw => ({languages: csv(raw)}))};
		case "tools": return {get: c => (c.toolProficiencies || []).join(", "), set: patchFn(raw => ({toolProficiencies: csv(raw)}))};
		case "ac": return intField(0, 99, c => c.ac, n => ({ac: n}));
		case "ja": return intField(1, 4, c => c.journeyActions ?? 1, n => ({journeyActions: n}));
		case "abil": return intField(1, 30, c => c.abilities?.[arg] ?? 10, nested("abilities", arg));
		case "spd": return intField(0, 999, c => (arg === "walk" ? (c.speed?.walk ?? 30) : (c.speed?.[arg] || 0)), nested("speed", arg));
		case "sense": return intField(0, 999, c => c.senses?.[arg] || 0, nested("senses", arg));
		case "weight": return {
			get: c => c.currentWeight || 0,
			set: patchFn((raw) => {
				const s = String(raw ?? "").trim();
				const n = Number(s);
				if (!s || !Number.isFinite(n)) return undefined;
				return {currentWeight: Math.max(0, Math.round(n * 10) / 10)};
			}),
		};
		case "clsName": return {
			get: c => c.classes?.[arg]?.name || "",
			set: patchFn((raw, c) => ({classes: c.classes.map((x, i) => (i === +arg ? {...x, name: String(raw).trim()} : x))})),
		};
		case "clsLevel": return intField(1, 20, c => c.classes?.[arg]?.level || 1, (n, c) => ({classes: c.classes.map((x, i) => (i === +arg ? {...x, level: n} : x))}));
		case "clsSrc": return {
			get: c => c.classes?.[arg]?.source || "",
			set: patchFn((raw, c) => ({classes: c.classes.map((x, i) => (i === +arg ? {...x, source: raw || null} : x))})),
		};
		case "bonSave":
		case "bonSkill":
		case "bonPas": {
			const key = {bonSave: "saves", bonSkill: "skills", bonPas: "passives"}[kind];
			return {
				get: c => c.bonuses?.[key]?.[arg] || 0,
				set: patchFn((raw, c) => {
					const n = String(raw ?? "").trim() === "" ? 0 : parseIntIn(raw, -99, 99);
					if (n == null) return undefined;
					const bag = {...(c.bonuses?.[key] || {})};
					if (n) bag[arg] = n;
					else delete bag[arg];
					return {bonuses: {...c.bonuses, [key]: bag}};
				}),
			};
		}
		case "bonInit": return {
			get: c => getInitiativeFlatBonus(c),
			set: patchFn((raw, c) => {
				const n = String(raw ?? "").trim() === "" ? 0 : parseIntIn(raw, -99, 99);
				if (n == null) return undefined;
				const bonuses = {...c.bonuses};
				if (n) bonuses.initiative = n;
				else delete bonuses.initiative;
				return {bonuses};
			}),
		};
		case "hp": return {
			get: c => c.hp?.[arg] || 0,
			set: (store, id, raw, c) => {
				const n = parseIntIn(raw, 0, 9999);
				if (n == null) return false;
				const hp = {...c.hp, [arg]: n};
				if (arg === "max" && hp.max > 0 && hp.current > hp.max) hp.current = hp.max;
				if (arg === "current" && hp.max > 0) hp.current = Math.min(hp.current, hp.max);
				store.setHp(id, hp);
				return true;
			},
		};
		case "exh": return {
			get: c => c.exhaustionLevel || 0,
			set: (store, id, raw) => {
				const n = parseIntIn(raw, 0, 99);
				if (n == null) return false;
				store.setExhaustion(id, n);
				return true;
			},
		};
		default: return null;
	}
}

/* ---------- Markup ---------- */

const fld = ({label, f, value, type = "text", wide = false, attrs = "", hint = ""}) => {
	const fid = `pt-dr-${f.replace(/[:.]/g, "-")}`;
	return `<div class="fld${wide ? " fld--wide" : ""}"><label for="${fid}">${label}</label>`
		+ `<input class="inp" id="${fid}" type="${type}" data-f="${esc(f)}" data-fk="f:${esc(f)}" value="${esc(value)}"${type === "number" ? " inputmode=\"numeric\"" : ""} ${attrs}>${hint}</div>`;
};

const sel = ({label, f, value, options, cls = ""}) => {
	const fid = `pt-dr-${f.replace(/[:.]/g, "-")}`;
	const opts = options.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(value) ? " selected" : ""}>${esc(t)}</option>`).join("");
	return `<div class="fld ${cls}"><label for="${fid}">${label}</label><select class="sel" id="${fid}" data-f="${esc(f)}" data-fk="f:${esc(f)}" data-val="${esc(value)}">${opts}</select></div>`;
};

function heroHtml (c, s) {
	const st = hpState(c);
	const hp = c.hp || {};
	const walk = c.speed?.walk ?? 30;
	return `<section class="dr__sec" data-key="sec:hero" aria-label="Summary"><div class="hero">
		<div><span class="hero__hp" aria-label="Hit points ${hp.current || 0} of ${hp.max || 0}">${hp.max ? (hp.current || 0) : "–"}<small> / ${hp.max || "–"}${hp.temp ? ` · +${hp.temp} temp` : ""}</small></span>
		<div class="hint st-${st}">${hp.max ? HP_STATE_LABEL[st] : "HP not tracked"}</div></div>
		<div class="hero__stats">
			<span class="stat"><b>${c.ac}</b><span>AC</span></span>
			<span class="stat"><b>${signed(getProficiencyBonus(c))}</b><span>Prof</span></span>
			<span class="stat"><b>${signed(getInitiativeBonus(c))}</b><span>Init</span></span>
			<span class="stat"><b>${walk}</b><span>Speed</span></span>
			${isTgttOn(s) ? `<span class="stat"><b>${getCombatMethodDc(c, s)}</b><span>CM DC</span></span>` : ""}
		</div></div></section>`;
}

function identityHtml (c, s) {
	const tgtt = isTgttOn(s);
	const many = c.classes.length > 1;
	const rows = c.classes.map((x, i) => `<div class="cls-row${tgtt ? " cls-row--src" : ""}" data-key="cls:${i}" role="group" aria-label="Class ${i + 1}">
		${fld({label: i ? `Class ${i + 1}` : "Class", f: `clsName:${i}`, value: x.name, attrs: "autocomplete=\"off\""})}
		${fld({label: "Level", f: `clsLevel:${i}`, value: x.level || 1, type: "number", attrs: "min=\"1\" max=\"20\""})}
		${tgtt ? sel({label: "Source", f: `clsSrc:${i}`, value: x.source || "", options: [["", "PHB"], ["TGTT", "TGTT"]]}) : ""}
		${many ? `<button type="button" class="btn btn--ghost btn--icon btn--sm cls-row__x" data-dr="rm-class" data-i="${i}" data-fk="rm-class:${i}" aria-label="Remove class ${esc(x.name || i + 1)}" title="Remove class">${icon("x")}</button>` : ""}
	</div>`).join("");
	return `<section class="dr__sec" data-key="sec:id"><h3>Identity</h3><div class="fgrid">
		${fld({label: "Name", f: "name", value: c.name, wide: true, attrs: "required autocomplete=\"off\""})}
		${fld({label: "Player", f: "player", value: c.player || "", attrs: "autocomplete=\"off\""})}
		${fld({label: "Race / species", f: "race", value: c.race || "", attrs: "autocomplete=\"off\""})}</div>
		<div class="cls-list">${rows}</div>
		${c.classes.length < MAX_CLASSES ? `<button type="button" class="btn btn--ghost btn--sm" data-dr="add-class" data-fk="add-class">${icon("plus")}Add class</button>` : ""}
	</section>`;
}

function vitalsHtml (c, s) {
	const maxExh = getMaxExhaustion(s);
	const cap = getCarryCapacity(c, s);
	const imported = c.characterSheetId || c.importStatus === "calculated" || c.importStatus === "estimated";
	const acHint = imported ? `<span id="pt-dr-ac-hint" class="hint">Party copy. Edit AC here when sheet effects expire.</span>` : "";
	return `<section class="dr__sec" data-key="sec:vitals"><h3>Vitals</h3><div class="fgrid fgrid--3">
		${fld({label: "Current HP", f: "hp:current", value: c.hp?.current || 0, type: "number", attrs: `min="0"${c.hp?.max ? ` max="${c.hp.max}"` : ""}`})}
		${fld({label: "Max HP", f: "hp:max", value: c.hp?.max || 0, type: "number", attrs: "min=\"0\""})}
		${fld({label: "Temp HP", f: "hp:temp", value: c.hp?.temp || 0, type: "number", attrs: "min=\"0\""})}
		${fld({label: "Armor Class", f: "ac", value: c.ac, type: "number", attrs: `min="0" max="99"${imported ? ` aria-describedby="pt-dr-ac-hint"` : ""}`, hint: acHint})}
		${fld({label: `Exhaustion (0–${maxExh})`, f: "exh", value: c.exhaustionLevel || 0, type: "number", attrs: `min="0" max="${maxExh}"`})}
		${sel({label: "Journey activities", f: "ja", value: c.journeyActions ?? 1, options: [[1, "1"], [2, "2"], [3, "3"], [4, "4"]]})}
		${fld({label: "Carried weight (lb)", f: "weight", value: c.currentWeight || 0, type: "number", attrs: "min=\"0\" step=\"any\"", hint: `<span class="hint fld__hint">Capacity ${cap} lb${c.powerfulBuild ? " (Powerful Build)" : ""}</span>`})}
		</div>
		<p class="hint" id="pt-dr-spd-hint">Speeds in feet. Leave a mode at 0 if the character doesn't have it.</p>
		<div class="fgrid fgrid--5" role="group" aria-label="Speeds" aria-describedby="pt-dr-spd-hint">${SPEED_MODES.map(m => fld({label: SPEED_LABEL[m], f: `spd:${m}`, value: m === "walk" ? (c.speed?.walk ?? 30) : (c.speed?.[m] || 0), type: "number", attrs: "min=\"0\" step=\"5\""})).join("")}</div>
		<div class="set-row">
			<span class="set-row__t"><b id="pt-dr-pb-l">Powerful Build</b><span id="pt-dr-pb-d">Counts as one size larger: carry capacity × 2</span></span>
			<button type="button" class="switch" role="switch" data-dr="pb" data-fk="pb" aria-checked="${!!c.powerfulBuild}" aria-labelledby="pt-dr-pb-l" aria-describedby="pt-dr-pb-d"><span class="switch__track" aria-hidden="true"></span></button>
		</div>
	</section>`;
}

const sensesHtml = c => `<section class="dr__sec" data-key="sec:senses"><h3>Senses</h3><div class="fgrid fgrid--4">
	${SENSES.map(k => fld({label: `${SENSE_LABEL[k]} (ft)`, f: `sense:${k}`, value: c.senses?.[k] || 0, type: "number", attrs: "min=\"0\" step=\"5\""})).join("")}</div></section>`;

const abilitiesHtml = c => `<section class="dr__sec" data-key="sec:abil"><h3>Ability scores</h3><div class="fgrid fgrid--6">${ABILITIES.map(a => `<div class="fld abil"><label for="pt-dr-abil-${a}">${ABILITY_SHORT[a]}</label><input class="inp" id="pt-dr-abil-${a}" type="number" inputmode="numeric" min="1" max="30" data-f="abil:${a}" data-fk="f:abil:${a}" value="${c.abilities?.[a] ?? 10}" aria-describedby="pt-dr-mod-${a}"><span class="mod" id="pt-dr-mod-${a}" aria-label="modifier ${signed(getAbilityMod(c, a))}">${signed(getAbilityMod(c, a))}</span></div>`).join("")}</div></section>`;

const savesHtml = c => `<section class="dr__sec" data-key="sec:saves"><h3>Saving throw proficiencies</h3><div class="toggles">${ABILITIES.map(a => `<button type="button" class="tg" data-dr="save" data-ab="${a}" data-fk="sv:${a}" aria-pressed="${!!c.saveProficiencies?.[a]}">${ABILITY_SHORT[a]} <span class="pt-num">${signed(getSaveBonus(c, a))}</span></button>`).join("")}</div></section>`;

function skillsHtml (c, s) {
	const keys = getSkillKeys(s).sort((a, b) => skillName(a).localeCompare(skillName(b)));
	const items = keys.map((k) => {
		const lvl = c.skillProficiencies?.[k] || 0;
		const b = signed(getSkillBonus(c, s, k));
		return `<button type="button" class="sk" data-dr="skill" data-skill="${k}" data-lvl="${lvl}" data-fk="sk:${k}" aria-label="${esc(skillName(k))} ${b}, ${PROF_TEXT[lvl]}. Activate to change"><span class="sk__ind" aria-hidden="true"></span><span class="sk__n">${esc(skillName(k))}<span class="sk__tg">${ABILITY_SHORT[SKILL_TO_ABILITY[k]]}${isHomebrewSkill(k) ? " · TGTT" : ""}</span></span><span class="sk__v pt-num">${b}</span></button>`;
	}).join("");
	return `<section class="dr__sec" data-key="sec:skills"><h3>Skills</h3><p class="hint">Click to cycle: not proficient → proficient (filled) → expertise (ringed).</p><div class="skl">${items}</div></section>`;
}

const langsHtml = c => `<section class="dr__sec" data-key="sec:langs"><h3>Languages &amp; tools</h3><div class="fgrid">
	${fld({label: "Languages (comma-separated)", f: "langs", value: (c.languages || []).join(", "), wide: true})}
	${fld({label: "Tool proficiencies (comma-separated)", f: "tools", value: (c.toolProficiencies || []).join(", "), wide: true})}</div></section>`;

function tgttHtml (c, s) {
	if (!isTgttOn(s)) return "";
	const have = new Set(c.combatTraditions || []);
	const trads = Object.entries(Ser.COMBAT_TRADITIONS).sort((a, b) => a[1].localeCompare(b[1]))
		.map(([code, name]) => `<button type="button" class="tg" data-dr="trad" data-code="${code}" data-fk="trad:${code}" aria-pressed="${have.has(code)}">${esc(name)}</button>`).join("");
	const dc = getCombatMethodDc(c, s);
	return `<section class="dr__sec" data-key="sec:tgtt" data-section="tgtt"><h3>Thelemar</h3>
		<p class="hint">Combat Method DC <b class="pt-num">${dc}</b> = 8 + proficiency + Strength or Dexterity modifier${c.exhaustionLevel ? ", less exhaustion" : ""}.</p>
		<div class="toggles" role="group" aria-label="Combat traditions">${trads}</div></section>`;
}

function adjustmentsHtml (c, s, isOpen) {
	const n = (getInitiativeFlatBonus(c) ? 1 : 0)
		+ Object.values(c.bonuses?.saves || {}).filter(Boolean).length
		+ Object.values(c.bonuses?.skills || {}).filter(Boolean).length
		+ Object.values(c.bonuses?.passives || {}).filter(Boolean).length;
	const num = (f, label, value) => fld({label, f, value, type: "number", attrs: "min=\"-99\" max=\"99\""});
	const keys = getSkillKeys(s).sort((a, b) => skillName(a).localeCompare(skillName(b)));
	return `<section class="dr__sec" data-key="sec:adj"><details class="dr__more" data-dr-details="adj"${isOpen ? " open" : ""}>
		<summary data-fk="adj">Adjustments <span class="hint">${n ? `${n} set` : "magic items, feats, blessings"}</span></summary>
		<p class="hint">Flat bonuses on top of the calculated values. Leave at 0 for none.</p>
		<h4>Initiative</h4><div class="fgrid fgrid--3">${num("bonInit", `Initiative bonus <span class="hint">total ${signed(getInitiativeBonus(c))}</span>`, getInitiativeFlatBonus(c))}</div>
		<h4>Saving throws</h4><div class="fgrid fgrid--6">${ABILITIES.map(a => num(`bonSave:${a}`, ABILITY_SHORT[a], c.bonuses?.saves?.[a] || 0)).join("")}</div>
		<h4>Passive scores</h4><div class="fgrid fgrid--3">${PASSIVE_SKILLS.map(k => num(`bonPas:${k}`, `${skillName(k)} <span class="hint">${getPassiveScore(c, s, k)}</span>`, c.bonuses?.passives?.[k] || 0)).join("")}</div>
		<h4>Skills</h4><div class="fgrid fgrid--3">${keys.map(k => num(`bonSkill:${k}`, esc(skillName(k)), c.bonuses?.skills?.[k] || 0)).join("")}</div>
	</details></section>`;
}

const notesHtml = c => `<section class="dr__sec" data-key="sec:notes"><h3>Notes</h3><div class="fld"><label for="pt-dr-notes" class="pt-sr-only">Notes</label><textarea class="inp" id="pt-dr-notes" data-f="notes" data-fk="f:notes" rows="4" placeholder="Secrets, debts, reminders…" value="${esc(c.notes || "")}">${esc(c.notes || "")}</textarea></div></section>`;

const footHtml = () => `<section class="dr__sec" data-key="sec:foot"><div class="dr__foot"><button type="button" class="btn btn--danger" data-dr="remove" data-fk="dr-remove">${icon("trash")}Remove from party</button></div><p class="hint">You can undo this from the notification.</p></section>`;

export function drawerHtml (c, s, {adjOpen = false} = {}) {
	const sub = [c.importStatus === "estimated" ? "Estimated" : "", classLine(c), c.race, c.player ? `played by ${c.player}` : ""].filter(Boolean).join(" · ");
	return `<div class="dr__head" data-key="head"><div><h2 id="pt-dr-title" class="display" tabindex="-1" data-fk="dr-title">${esc(c.name || "Unnamed")}</h2>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</div>`
		+ `<button type="button" class="btn btn--ghost btn--icon" data-dr="close" data-fk="dr-close" aria-label="Close panel (Esc)" title="Close (Esc)">${icon("x")}</button></div>`
		+ `<div class="dr__body" data-key="body"><section class="dr__sec" data-key="attendance"><h3>Attendance</h3><p>${c.isPresent === false ? "Absent" : "Present"} · <span class="hint">Temporary absence keeps all details and past history.</span></p><button type="button" class="btn btn--sm" data-dr="attendance" data-fk="dr-attendance">${c.isPresent === false ? "Mark present" : "Mark absent"}</button></section>${heroHtml(c, s)}${identityHtml(c, s)}${vitalsHtml(c, s)}${sensesHtml(c)}${abilitiesHtml(c)}${savesHtml(c)}${skillsHtml(c, s)}${langsHtml(c)}${tgttHtml(c, s)}${adjustmentsHtml(c, s, adjOpen)}${notesHtml(c)}${footHtml()}</div>`;
}

/* ---------- Mount ---------- */

/**
 * @param {object} ctx The page context from `registerArea`: `{root, store, table, shell, mount, canEdit}`.
 * @returns {{open(id: string, opts?: {isNew?: boolean}): boolean, close(opts?: {restoreFocus?: boolean}): void, isOpen(id?: string): boolean, getOpenId(): string|null, hasPendingInput(): boolean, render(): void, handleEscape(evt?: KeyboardEvent): boolean, destroy(): void}}
 */
export function mountDrawer ({root, store, table, shell = null, mount, canEdit = () => store.canEdit}) {
	const doc = mount.ownerDocument;
	const stage = mount.closest(".stage") || doc.getElementById("pt-stage");
	let openId = null;
	let opener = null;
	let adjOpen = false;

	mount.setAttribute("role", "dialog");
	mount.setAttribute("aria-labelledby", "pt-dr-title");
	mount.classList.add("drawer--edit");

	const render = () => {
		const c = openId ? store.getCharacter(openId) : null;
		if (!c) return;
		morphHtml(mount, drawerHtml(c, store.getSettings(), {adjOpen}), {fallbackFk: "dr-title"});
		// A select the user has changed ignores its options' `selected` attribute, so set its value directly.
		mount.querySelectorAll("select[data-val]").forEach((s) => {
			if (doc.activeElement !== s && s.value !== s.dataset.val) s.value = s.dataset.val;
		});
		if (!canEdit()) mount.querySelectorAll("[data-f], [data-dr]:not([data-dr=close])").forEach(el => { el.disabled = true; });
	};

	/** Commit one field. Invalid input shows the stored value again. */
	const commit = (el) => {
		if (!openId || !el?.dataset?.f || !canEdit()) return;
		const c = store.getCharacter(openId);
		const field = getField(el.dataset.f);
		if (!c || !field) return;
		if (String(field.get(c)) === el.value) return;
		const ok = field.set(store, openId, el.value, c);
		const now = store.getCharacter(openId);
		if (!ok || (now && String(field.get(now)) !== el.value)) el.value = String(field.get(now || c));
	};

	const commitActive = () => {
		const ae = doc.activeElement;
		if (ae && mount.contains(ae) && ae.dataset?.f) commit(ae);
	};
	const hasPendingInput = () => {
		const el = doc.activeElement;
		if (!openId || !mount.contains(el) || !el.dataset.f) return false;
		return el.validity?.badInput || String(getField(el.dataset.f).get(store.getCharacter(openId))) !== el.value;
	};

	const open = (id, {isNew = false} = {}) => {
		if (!store.getCharacter(id)) return false;
		if (openId && openId !== id) commitActive();
		const ae = doc.activeElement;
		if (!openId || !mount.contains(ae)) opener = ae && ae !== doc.body && !mount.contains(ae) ? ae : null;
		openId = id;
		mount.hidden = false;
		stage?.classList.add("has-drawer");
		mount.scrollTop = 0;
		render();
		table?.render();
		const target = isNew ? mount.querySelector("[data-fk=\"f:name\"]") : mount.querySelector("#pt-dr-title");
		target?.focus({preventScroll: true});
		if (isNew) target?.select?.();
		return true;
	};

	const close = ({restoreFocus = true} = {}) => {
		if (!openId) return;
		commitActive();
		const id = openId;
		const back = opener;
		openId = null;
		opener = null;
		mount.hidden = true;
		mount.replaceChildren();
		stage?.classList.remove("has-drawer");
		table?.render();
		if (!restoreFocus) return;
		const fk = back?.getAttribute?.("data-fk");
		if (back?.isConnected && fk && table?.focusRow(id, {fk, scroll: false})) return;
		if (table?.focusRow(id, {scroll: false})) return;
		if (back?.isConnected) back.focus({preventScroll: true});
	};

	const remove = () => {
		const id = openId;
		const list = store.getCharacters();
		const ix = list.findIndex(c => c.id === id);
		close({restoreFocus: false});
		if (!store.removeCharacter(id)) return;
		table?.offerUndo();
		const rest = store.getCharacters();
		const next = rest[Math.min(ix, rest.length - 1)];
		if (next) table?.focusRow(next.id);
		else root?.querySelector("#pt-empty button")?.focus();
	};

	/* ---------- Events ---------- */

	const onChange = (evt) => {
		const el = evt.target;
		if (el.matches?.("[data-f]")) commit(el);
	};
	const onKeyDown = (evt) => {
		const el = evt.target;
		if (evt.key !== "Enter" || !el.matches?.("input[data-f]")) return;
		evt.preventDefault();
		commit(el);
		el.select?.();
	};
	const onClick = (evt) => {
		const btn = evt.target.closest?.("[data-dr]");
		if (!btn || !mount.contains(btn) || !openId) return;
		if (btn.dataset.dr !== "close" && !canEdit()) return;
		const id = openId;
		switch (btn.dataset.dr) {
			case "attendance":
				commitActive();
				if (store.setAttendance(id, store.getCharacter(id).isPresent === false)) table?.offerUndo();
				return;
			case "close": close(); return;
			case "remove": remove(); return;
			case "save": store.updateCharacter(id, c => ({...c, saveProficiencies: {...c.saveProficiencies, [btn.dataset.ab]: !c.saveProficiencies?.[btn.dataset.ab]}})); return;
			case "skill": store.updateCharacter(id, c => ({...c, skillProficiencies: {...c.skillProficiencies, [btn.dataset.skill]: ((c.skillProficiencies?.[btn.dataset.skill] || 0) + 1) % 3}})); return;
			case "trad": store.updateCharacter(id, (c) => {
				const have = new Set(c.combatTraditions || []);
				if (have.has(btn.dataset.code)) have.delete(btn.dataset.code);
				else have.add(btn.dataset.code);
				return {...c, combatTraditions: Object.keys(Ser.COMBAT_TRADITIONS).filter(k => have.has(k))};
			}); return;
			case "pb": store.updateCharacter(id, c => ({...c, powerfulBuild: !c.powerfulBuild})); return;
			case "add-class": {
				commitActive();
				const n = store.getCharacter(id).classes.length;
				store.updateCharacter(id, c => ({...c, classes: [...c.classes, {name: "", level: 1, source: null}]}));
				mount.querySelector(`[data-fk="f:clsName:${n}"]`)?.focus();
				return;
			}
			case "rm-class": {
				const i = Number(btn.dataset.i);
				store.updateCharacter(id, c => ({...c, classes: c.classes.length > 1 ? c.classes.filter((_, j) => j !== i) : c.classes}));
				const left = store.getCharacter(id).classes.length;
				mount.querySelector(`[data-fk="f:clsName:${Math.min(i, left - 1)}"]`)?.focus();
			}
		}
	};
	const onToggle = (evt) => {
		if (evt.target.dataset?.drDetails === "adj") adjOpen = evt.target.open;
	};

	mount.addEventListener("change", onChange);
	mount.addEventListener("keydown", onKeyDown);
	mount.addEventListener("click", onClick);
	mount.addEventListener("toggle", onToggle, true);

	const unsub = store.addChangeListener((evt) => {
		if (!openId) return;
		if (!store.getCharacter(openId)) {
			const focusWasInside = mount.contains(doc.activeElement);
			close({restoreFocus: false});
			if (focusWasInside) table?.focusRow(store.getCharacters()[0]?.id);
			return;
		}
		if (evt.type === "saveError") return;
		render();
	});

	return {
		open,
		close,
		isOpen: id => (id == null ? !!openId : openId === id),
		getOpenId: () => openId,
		hasPendingInput,
		render,
		/** Esc closes the drawer — unless a popup above it (Settings, a dialog) has the focus. */
		handleEscape: () => {
			if (!openId || shell?.isSettingsOpen?.()) return false;
			const ae = doc.activeElement;
			if (ae && !mount.contains(ae) && ae.closest?.(".drawer--overlay, [role=dialog]:not(#pt-drawer)")) return false;
			close();
			return true;
		},
		destroy: () => {
			close({restoreFocus: false});
			mount.removeEventListener("change", onChange);
			mount.removeEventListener("keydown", onKeyDown);
			mount.removeEventListener("click", onClick);
			mount.removeEventListener("toggle", onToggle, true);
			if (typeof unsub === "function") unsub();
		},
	};
}
