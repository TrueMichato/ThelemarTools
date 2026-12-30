/**
 * Party Tracker — the party table ("Command Table").
 *
 * One row per character: HP ring + name, HP (inline editor and ±1 / ±5 quick buttons), AC, condition chips,
 * Passive Perception and the active lens's columns. Downed characters lead in a "Needs attention" group with
 * their death saves and a heal box; everyone else is "Standing". The Skills lens swaps the columns for every
 * skill, grouped by ability (Thelemar skills marked ◆, filtered All · Core · Thelemar).
 *
 * Rendering is markup + `morphHtml`: rows are keyed (`data-fk="row:<id>"`) and patched in place, so focus, the
 * caret in an editor and CSS transitions survive every store change.
 *
 * Extension points for later phases (see the returned API):
 * - `setCheckColumn({title, header, cell, sortVal, rowClass})` — the odds column (Phase 5).
 * - `setCheck` / `getCheck` / `onCheckChange` — the current check (`{kind, key, dc, mode, group}`), shared with the
 *   check bar. A `setCheck` that omits `dc` / `mode` / `group` keeps the current ones, else `setCheckDefaults`'s.
 *   `kind` is skill / ability / save / method; for "method" `dc` holds the target's save bonus.
 * - `highlight(id)` / `showRow(id)` / `focusRow(id)` — row linking for the glance band (Phase 6).
 * - `hooks.onOpen(id)` — open the edit drawer (Phase 7).
 */
import {iconHtml as icon, esc} from "./partytracker-dom.js";
import {morphHtml, cssEscape} from "./partytracker-morph.js";
import {
	ABILITIES,
	ROLL_MODES,
	SPEED_MODES,
	getLoadInfo,
	getMaxExhaustion,
	getPassiveScore,
	getSaveBonus,
	getSkillBonus,
	getSpeedInfo,
	isDowned,
	isTgttOn,
} from "./partytracker-engine.js";
import {
	ABILITY_NAMES,
	ABILITY_SHORT,
	EXH_CHIP,
	HP_STATE_LABEL,
	INCAP,
	LOAD_LABEL,
	SKILL_FILTERS,
	SPEED_LABEL,
	chipItems,
	classLine,
	cycleSort,
	effectiveSkillFilter,
	getColumns,
	hpRatios,
	hpState,
	initials,
	isHomebrewSkill,
	lensCols,
	parseHp,
	parseLoad,
	shortName,
	signed,
	sortRows,
	splitChips,
	CHIP_MAX,
	triageOrder,
} from "./partytracker-view-columns.js";

export const TABLE_STORAGE_KEY = "partyTracker.table";
export const DEFAULT_DC = 15;
const FLASH_MS = 1200;
const CHIP_OUT_MS = 140;
const TICK_MS = 480;

export const HB_MARK = "<svg class=\"hb\" viewBox=\"0 0 10 10\" aria-hidden=\"true\"><path d=\"M5 .9 9.1 5 5 9.1.9 5z\"/></svg><span class=\"pt-sr-only\"> (Thelemar homebrew)</span>";
const LENS_LABEL = {combat: "Combat", exploration: "Exploration", social: "Social", travel: "Travel", skills: "Skills"};

const readUi = (storage) => {
	try {
		const raw = JSON.parse(storage?.getItem(TABLE_STORAGE_KEY) || "null");
		return {sort: raw?.sort?.col ? {col: String(raw.sort.col), dir: raw.sort.dir === "asc" ? "asc" : "desc"} : null, skillFilter: ["all", "core", "tgtt"].includes(raw?.skillFilter) ? raw.skillFilter : "all"};
	} catch {
		return {sort: null, skillFilter: "all"};
	}
};

const idOf = fk => (fk || "").split(":")[1] || null;
const labelHtml = t => esc(t).replace(/\n/g, "<br>");
const runs = (cols, key) => cols.reduce((acc, col) => {
	const last = acc[acc.length - 1];
	if (last && last.k === key(col) && last.cols[0].grp === col.grp) last.cols.push(col);
	else acc.push({k: key(col), cols: [col]});
	return acc;
}, []);

/**
 * @param {object} o
 * @param {HTMLElement} o.root     #pt-root (popups and global listeners live here)
 * @param {HTMLElement} o.mount    the shell's table mount (#pt-table)
 * @param {import("./partytracker-store.js").PartyTrackerStore} o.store
 * @param {{getLens: Function, onLensChange: Function}} o.shell
 * @param {{show: Function}} [o.toasts]
 * @param {Storage} [o.storage]
 * @param {{onOpen?: Function, onRetryCalculation?: Function, isRetrying?: Function, onSkillPick?: Function, onConditions?: Function}} [o.hooks]
 */
export function createTable ({root, mount, store, shell, toasts = null, storage = globalThis.localStorage, hooks = {}}) {
	const doc = mount.ownerDocument;
	const win = doc.defaultView;
	const reduceMotion = () => !!win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

	const wrap = doc.createElement("div");
	wrap.className = "wrap";
	wrap.id = "pt-wrap";
	mount.replaceChildren(wrap);

	const ui = readUi(storage);
	let check = null;
	let checkCol = null;
	let checkDefaults = {mode: "normal", group: false, dc: null};
	let activeRowId = null;
	let hpEdit = null;
	let loadEdit = null;
	let linkId = null;
	let colLit = null;
	let popId = null;
	let pendingFocus = null;
	let rendering = false;
	let chipMax = CHIP_MAX;
	let compact = false;
	let showStats = false;
	const flashes = new Map();
	const prevConds = new Map();
	const checkListeners = new Set();
	const renderListeners = new Set();

	const S = () => store.getSettings();
	const chars = () => store.getPresentCharacters();
	const byId = id => store.getCharacter(id);
	const lens = () => shell.getLens();
	const saveUi = () => { try { storage?.setItem(TABLE_STORAGE_KEY, JSON.stringify(ui)); } catch { /* storage full or blocked */ } };
	const q = sel => wrap.querySelector(sel);
	const fkSel = fk => `[data-fk="${cssEscape(fk)}"]`;

	/* ---------- Cells ---------- */

	const tokenHtml = (c, st) => {
		const down = isDowned(c);
		const {r, tw} = hpRatios(c.hp);
		const tmp = tw > 0 ? `<circle class="ring__tmp" cx="22" cy="22" r="20.5" pathLength="100" stroke-dasharray="${(tw * 100).toFixed(2)} 100" style="stroke-dashoffset:${(-r * 100).toFixed(2)}"/>` : "";
		const arcs = down ? "" : `<circle class="ring__hp s-${st}" cx="22" cy="22" r="20.5" pathLength="100" stroke-dasharray="100 100" style="stroke-dashoffset:${(100 - r * 100).toFixed(2)}"/>${tmp}`;
		const mod = st === "dead" ? " tok--dead" : st === "stable" ? " tok--stable" : down ? " tok--down" : "";
		return `<span class="tok${mod}" aria-hidden="true"><svg class="ring" viewBox="0 0 44 44"><circle class="ring__track" cx="22" cy="22" r="20.5" pathLength="100"/>${arcs}</svg><span class="tok__in">${down ? icon("alert") : esc(initials(c.name))}</span></span>`;
	};

	const nameCell = (c, rv) => {
		const st = hpState(c);
		const id = esc(c.id);
		const tag = isDowned(c) ? (st === "dead" ? `<span class="tag tag--dead">Dead</span>` : st === "stable" ? `<span class="tag tag--stable">Stable</span>` : `<span class="tag tag--dying">Dying</span>`) : "";
		const name = c.name || "Unnamed";
		const cl = classLine(c);
		const busy = c.importStatus === "estimated" && hooks.isRetrying?.(c.id);
		const estimate = c.importStatus === "estimated"
			? `<button type="button" class="who__estimate" data-act="retry-calculation" data-fk="retry:${id}" tabindex="${rv}" aria-label="Estimated · Retry calculation for ${esc(name)}" title="Some speeds or bonuses may be missing. Choose the original export if prompted."${busy ? " aria-busy=\"true\" aria-disabled=\"true\"" : ""}>Estimated · <span>${busy ? "Calculating…" : "Retry calculation"}</span></button>`
			: "";
		if (lens() === "skills" && !compact) {
			return `<th scope="row" class="c-name"><div class="who who--sk">${tokenHtml(c, st)}<div class="who__t"><span class="who__line"><button type="button" class="nm" data-act="open" data-fk="open:${id}" tabindex="${rv}" aria-haspopup="dialog" aria-label="${esc(name)}${cl ? `, ${esc(cl)}` : ""}. Open (E)" title="${esc(name)}${cl ? ` · ${esc(cl)}` : ""} (E opens)">${esc(shortName(c) || name)}</button></span>${tag ? `<span class="sub who__sub">${tag}</span>` : ""}${estimate}</div></div></th>`;
		}
		const sub = [cl, c.player].filter(Boolean).join(" · ");
		return `<th scope="row" class="c-name"><div class="who">${tokenHtml(c, st)}<div class="who__t"><span class="who__line"><button type="button" class="nm" data-act="open" data-fk="open:${id}" tabindex="${rv}" aria-haspopup="dialog" title="Open ${esc(name)} (E)">${esc(name)}</button></span><span class="sub${tag ? " who__sub" : ""}">${tag}${tag ? `<span>${esc(sub)}</span>` : esc(sub)}</span>${estimate}</div></div></th>`;
	};

	const hpEditHtml = (c) => {
		const id = esc(c.id);
		const err = hpEdit.err;
		return `<div class="hp-edit" data-hpedit="${id}" data-key="hp-edit">
			<div class="hp-edit__row">
				<button type="button" class="dmg" data-act="hp-apply" data-sign="-" data-fk="hp-dmg:${id}" aria-label="Apply as damage">${icon("minus")}</button>
				<input type="text" inputmode="numeric" autocomplete="off" data-fk="hp-input:${id}" value="${esc(hpEdit.value)}" placeholder="−7 dmg / +5 heal" aria-label="Change HP for ${esc(c.name)}" aria-describedby="pt-hp-hint-${id}"${err ? " aria-invalid=\"true\"" : ""}>
				<button type="button" class="heal" data-act="hp-apply" data-sign="+" data-fk="hp-heal:${id}" aria-label="Apply as healing">${icon("plus")}</button>
			</div>
			<span class="hp-edit__hint${err ? " err" : ""}" id="pt-hp-hint-${id}">${err ? esc(err) : "Bare number = damage · +5 heal · t6 temp"}</span>
		</div>`;
	};

	const hpCell = (c, rv) => {
		const {current = 0, max = 0, temp = 0} = c.hp || {};
		const st = hpState(c);
		const {r, tw} = hpRatios(c.hp);
		const id = esc(c.id);
		const stTxt = ["bloodied", "critical"].includes(st) ? `<span class="hp-st st-${st}">${HP_STATE_LABEL[st]}</span>` : "";
		const label = `HP ${current} of ${max}${temp ? `, plus ${temp} temporary` : ""}, ${HP_STATE_LABEL[st]}. Edit HP (H)`;
		const quick = isDowned(c) ? "" : `<span class="hp-q">${[-5, -1, 1, 5].map(d =>
			`<button type="button" class="${d < 0 ? "dmg" : "heal"}" data-act="hp-q" data-d="${d}" data-fk="hp-q:${id}:${d}" tabindex="${rv}" aria-label="${d < 0 ? `${-d} damage to` : `Heal ${d} on`} ${esc(c.name)}">${d < 0 ? `−${-d}` : `+${d}`}</button>`).join("")}</span>`;
		const edit = hpEdit?.id === c.id ? hpEditHtml(c) : "";
		return `<td class="c-hp"><div class="hpc"><button type="button" class="hp-btn" data-act="hp" data-fk="hp:${id}" tabindex="${rv}" aria-label="${esc(label)}" aria-expanded="${hpEdit?.id === c.id}"><span class="hp-num"><b data-tick>${current}</b><span class="hp-max">/${max}${compact ? " HP" : ""}</span>${temp ? `<span class="hp-tmp">+${temp}</span>` : ""}${stTxt}</span><span class="hp-bar" aria-hidden="true"><span class="hp-fill s-${st}" style="transform:scaleX(${r.toFixed(3)})"></span>${tw > 0 ? `<span class="hp-tfill" style="left:${(r * 100).toFixed(1)}%;width:${(tw * 100).toFixed(1)}%"></span>` : ""}</span></button>${quick}${edit}</div></td>`;
	};

	const condCell = (c, rv) => {
		const id = esc(c.id);
		const seen = prevConds.get(c.id);
		const isNew = k => !!seen && !seen.has(k) && !reduceMotion();
		const items = chipItems(c);
		if (compact) {
			const names = items.map(x => x.name === EXH_CHIP ? `Exhaustion ${c.exhaustionLevel}` : x.name);
			const noun = items.length === 1 ? "condition" : "conditions";
			const label = `${c.name}: ${items.length} ${noun}${names.length ? `, ${names.join(", ")}` : ""}. Edit conditions (C)`;
			return `<td class="c-cond"><button type="button" class="chip-add${items.length ? " has-effects" : ""}" data-act="cond-add" data-fk="cond-add:${id}" tabindex="${rv}" aria-haspopup="dialog" aria-expanded="${popId === c.id}" aria-label="${esc(label)}"><b>${items.length}</b><span>${noun}</span></button></td>`;
		}
		const {shown, rest} = splitChips(items, chipMax);
		const maxExh = getMaxExhaustion(S());
		const chips = shown.map(x => {
			if (x.name === EXH_CHIP) {
				return `<span class="chip chip--gold${isNew(EXH_CHIP) ? " chip--in" : ""}" role="group" data-key="chip:${EXH_CHIP}" aria-label="Exhaustion level ${c.exhaustionLevel}"><button type="button" data-act="exh" data-d="-1" data-fk="exh:${id}:-" tabindex="${rv}" aria-label="Lower exhaustion for ${esc(c.name)}">${icon("minus")}</button><button type="button" class="chip__t" data-hw="exh:${id}" data-fk="cond-tip:${id}:${EXH_CHIP}" tabindex="${rv}" aria-label="Exhaustion ${c.exhaustionLevel} of ${maxExh}: show rules, Enter pins">Exhaustion ${c.exhaustionLevel}</button><button type="button" data-act="exh" data-d="1" data-fk="exh:${id}:+" tabindex="${rv}" aria-label="Raise exhaustion for ${esc(c.name)}"${c.exhaustionLevel >= maxExh ? " disabled" : ""}>${icon("plus")}</button></span>`;
			}
			const n = esc(x.name);
			const cls = (INCAP.includes(x.name) ? " chip--red" : x.name === "Concentrating" ? " chip--acc" : "") + (isNew(x.name) ? " chip--in" : "");
			return `<span class="chip${cls}" data-key="chip:${n}"><button type="button" class="chip__t" data-hw="cond:${id}:${n}" data-fk="cond-tip:${id}:${n}" tabindex="${rv}" aria-label="${n}: show rules, Enter pins">${n}</button><button type="button" data-act="cond-rm" data-name="${n}" data-fk="cond-rm:${id}:${n}" tabindex="${rv}" aria-label="Remove ${n} from ${esc(c.name)}">${icon("x")}</button></span>`;
		});
		if (rest.length) {
			const names = rest.map(x => (x.name === EXH_CHIP ? `Exhaustion ${c.exhaustionLevel}` : x.name));
			chips.push(`<button type="button" class="chip-more" data-act="cond-more" data-tip="more:${id}:${chipMax}" data-fk="cond-more:${id}" tabindex="${rv}" aria-haspopup="dialog" aria-label="${rest.length} more: ${esc(names.join(", "))}. Open conditions">+${rest.length}</button>`);
		}
		chips.push(`<button type="button" class="chip-add" data-act="cond-add" data-fk="cond-add:${id}" tabindex="${rv}" aria-haspopup="dialog" aria-expanded="${popId === c.id}" aria-label="Add condition or exhaustion to ${esc(c.name)} (C)" data-tip-text="Add condition (C)">${icon("plus")}</button>`);
		return `<td class="c-cond"><div class="chips${items.length ? "" : " chips--empty"}">${chips.join("")}</div></td>`;
	};

	const statLabel = col => compact ? `<span class="stat-label">${esc(col.aria || col.label)}</span>` : "";

	const speedCell = (col, c) => {
		const info = getSpeedInfo(c, S());
		const sp = info.effective;
		const slow = sp.walk < info.base.walk;
		const why = slow ? `Walk ${sp.walk} ft · reduced from ${info.base.walk} ft${info.reasons.length ? ` (${info.reasons.map(r => r.label).join("; ")})` : ""}` : "";
		const badges = SPEED_MODES.filter(m => m !== "walk" && info.base[m] > 0).map(m =>
			`<span class="spd-b" data-tip-text="${SPEED_LABEL[m]} ${sp[m]} ft">${icon(m)}<span aria-hidden="true">${sp[m]}</span><span class="pt-sr-only">${SPEED_LABEL[m]} ${sp[m]} feet</span></span>`).join("");
		return `<td class="${col.cls}">${statLabel(col)}<span class="spd"><span class="spd__w${slow ? " is-slow" : ""}"${slow ? ` data-tip-text="${esc(why)}"` : ""}><b>${sp.walk}</b><small>ft</small>${slow ? "<span class=\"pt-sr-only\"> (reduced)</span>" : ""}</span>${badges}</span></td>`;
	};

	const loadEditHtml = (c) => {
		const id = esc(c.id);
		const err = loadEdit.err;
		return `<div class="hp-edit ld-edit" data-ldedit="${id}" data-key="ld-edit">
			<div class="hp-edit__row">
				<input type="text" inputmode="decimal" autocomplete="off" data-fk="load-input:${id}" value="${esc(loadEdit.value)}" placeholder="${c.currentWeight || 0} lb · +10 / −10" aria-label="Carried weight for ${esc(c.name)} in pounds" aria-describedby="pt-ld-hint-${id}"${err ? " aria-invalid=\"true\"" : ""}>
				<button type="button" data-act="load-apply" data-fk="load-go:${id}" aria-label="Set carried weight">${icon("check")}</button>
			</div>
			<span class="hp-edit__hint${err ? " err" : ""}" id="pt-ld-hint-${id}">${err ? esc(err) : "62 sets · +10 adds · −10 drops"}</span>
		</div>`;
	};

	const loadCell = (col, c, rv) => {
		const l = getLoadInfo(c, S());
		const id = esc(c.id);
		const lbl = LOAD_LABEL[l.level] || "";
		const aria = `Carrying ${l.weight} of ${l.capacity} pounds, ${l.pct}%${lbl ? `, ${lbl}` : ""}. Edit carried weight`;
		const edit = loadEdit?.id === c.id ? loadEditHtml(c) : "";
		return `<td class="${col.cls}">${statLabel(col)}<div class="ldc"><button type="button" class="ld-btn lv-${l.level}" data-act="load" data-fk="load:${id}" tabindex="${rv}" aria-label="${esc(aria)}" aria-expanded="${loadEdit?.id === c.id}"><span class="ld-t"><b>${l.weight}</b><span class="ld-cap">/${l.capacity} lb</span>${lbl ? `<span class="ld-lvl">${lbl}</span>` : ""}</span><span class="ld-bar" aria-hidden="true"><span class="ld-fill lv-${l.level}" style="transform:scaleX(${Math.min(1, l.pct / 100).toFixed(3)})"></span></span></button>${edit}</div></td>`;
	};

	const lensCell = (col, c) => {
		if (col.lens.kind === "saves") {
			return `<td class="${col.cls}">${statLabel(col)}<div class="sv">${ABILITIES.map(a => {
				const prof = !!c.saveProficiencies?.[a];
				return `<span class="sv__i${prof ? " prof" : ""}"${prof ? ` title="${ABILITY_NAMES[a]} save · proficient"` : ""}>${compact ? `<span aria-hidden="true">${ABILITY_SHORT[a]}</span>` : ""}<span class="pt-sr-only">${ABILITY_NAMES[a]} save </span>${signed(getSaveBonus(c, a))}${prof ? "<span class=\"pt-sr-only\"> proficient</span>" : ""}</span>`;
			}).join("")}</div></td>`;
		}
		const v = col.lens.get(c, S());
		const value = v === "" || v == null || v === "—" ? `<span class="none">—</span>`
			: col.w ? `<span class="nv" style="--w:${col.w}">${esc(v)}</span>` : esc(v);
		return `<td class="${col.cls}">${statLabel(col)}${value}</td>`;
	};

	const skillCell = (col, c, rv) => {
		const b = getSkillBonus(c, S(), col.skill);
		const p = Math.min(2, c.skillProficiencies?.[col.skill] || 0);
		const top = col.top != null && b === col.top && !isDowned(c);
		const prof = p >= 2 ? "expertise" : p >= 1 ? "proficient" : "";
		const pick = compact ? `<button type="button" class="btn btn--ghost" data-act="skill-pick" data-skill="${col.skill}" data-fk="skh:${esc(c.id)}:${col.skill}" tabindex="${rv}" aria-pressed="${check?.kind === "skill" && check.key === col.skill}">${esc(col.label)}${isHomebrewSkill(col.skill) ? HB_MARK : ""}</button>` : "";
		return `<td class="${col.cls}${p >= 1 ? " is-prof" : ""}${top ? " is-top" : ""}${colLit === col.id ? " is-col" : ""}" data-col="${col.id}">${pick}<span class="skv"><i class="pm${p >= 1 ? ` pm--${p}` : ""}" aria-hidden="true"></i><span><span class="pt-sr-only">${esc(col.label)} </span>${signed(b)}${prof ? `<span class="pt-sr-only">, ${prof}</span>` : ""}${top ? "<span class=\"pt-sr-only\">, party best</span>" : ""}</span></span></td>`;
	};

	const checkCell = (c, rv) => {
		if (!checkCol || !check) return `<td class="c-check"></td>`;
		const odds = checkCol.cell(c, check) ?? "";
		const edit = compact && checkCol.onEdit;
		const result = edit ? `<button type="button" data-act="edit-check" data-fk="check:${esc(c.id)}" tabindex="${rv}">${checkCol.header(check)}${odds}<span class="pt-sr-only">Edit check</span></button>` : odds;
		if (!checkCol.onExplain || check.kind === "method") return `<td class="c-check">${result}</td>`;
		return `<td class="c-check"><div class="ck-row">${edit ? result : `<div>${result}</div>`}<button type="button" data-act="explain-check" data-fk="why:${esc(c.id)}" tabindex="${rv}" aria-haspopup="dialog" aria-label="Why these odds for ${esc(c.name || "Unnamed")}">Why?</button></div></td>`;
	};

	const rowHtml = (c, cols) => {
		const rv = c.id === activeRowId ? 0 : -1;
		const st = hpState(c);
		const cls = ["row",
			isDowned(c) && st !== "dead" ? "is-down" : "", st === "dead" ? "is-dead" : "",
			hooks.isOpen?.(c.id) ? "is-open" : "",
			checkCol?.rowClass && check ? checkCol.rowClass(c, check) || "" : "",
			flashes.has(c.id) ? "flash" : "",
			linkId === c.id ? "is-linked" : ""].filter(Boolean).join(" ");
		const cells = cols.map(col => {
			if (col.id === "name") return nameCell(c, rv);
			if (col.id === "hp") return hpCell(c, rv);
			if (col.id === "ac") return `<td class="${col.cls}">${statLabel(col)}<span class="nv" style="--w:${col.w}">${c.ac ?? 10}</span></td>`;
			if (col.id === "cond") return condCell(c, rv);
			if (col.id === "pp") return `<td class="${col.cls}">${statLabel(col)}<span class="nv" style="--w:${col.w}">${getPassiveScore(c, S(), "perception")}</span></td>`;
			if (col.id === "check") return checkCell(c, rv);
			if (col.id === "pad") return `<td class="c-pad" aria-hidden="true"></td>`;
			if (col.skill) return skillCell(col, c, rv);
			if (col.lens.kind === "speed") return speedCell(col, c);
			if (col.lens.kind === "load") return loadCell(col, c, rv);
			return lensCell(col, c);
		}).join("");
		return `<tr class="${cls}" data-id="${esc(c.id)}" data-fk="row:${esc(c.id)}" tabindex="${rv}" aria-label="${esc(c.name || "Unnamed")}">${cells}</tr>`;
	};

	const attnDetailHtml = (c, cols) => {
		const n = cols.length;
		const hpAt = cols.findIndex(x => x.id === "hp");
		const id = esc(c.id);
		const st = hpState(c);
		const ds = c.deathSaves || {success: 0, fail: 0};
		const msg = st === "dead" ? "Three failed death saves. Healing here assumes a revival spell."
			: st === "stable" ? "Stable at 0 HP. Regains 1 HP after 1d4 hours."
				: "Unconscious at 0 HP. Roll a death save on their turn; damage adds a failure.";
		// Success = circle + check, failure = rounded square + cross: shape, colour and label all differ.
		const pips = (kind, lbl) => `<span class="pips pips--${kind[0]}" role="group" aria-label="Death save ${lbl.toLowerCase()} for ${esc(c.name)}"><span class="pips__l" aria-hidden="true">${lbl}</span>${[1, 2, 3].map(i =>
			`<button type="button" class="pip" data-act="ds" data-kind="${kind}" data-i="${i}" data-fk="ds:${id}:${kind}:${i}" aria-pressed="${(ds[kind] || 0) >= i}" aria-label="${lbl} ${i}" title="${lbl} ${i}"><span class="pip__m">${icon(kind === "success" ? "check" : "x")}</span></button>`).join("")}</span>`;
		const heal = `<form class="heal" data-act="heal" data-id="${id}"><label for="pt-heal-${id}" class="pt-sr-only">Heal ${esc(c.name)} by</label><input id="pt-heal-${id}" type="number" min="1" inputmode="numeric" placeholder="HP" data-fk="heal-in:${id}"><button type="submit" class="btn btn--sm" data-fk="heal-go:${id}">Heal</button></form>`;
		// Pips sit under Character and the heal box under HP; without an HP column (Skills) it joins the pips.
		const onGrid = hpAt === 1 && n > 2;
		const lead = `<td class="c-name"><div class="ad-ds">${pips("success", "Successes")}${pips("fail", "Failures")}${onGrid ? "" : `<div class="ad-heal">${heal}</div>`}</div></td>${onGrid ? `<td class="c-hp">${heal}</td>` : ""}`;
		return `<tr class="attn-detail${st === "dead" ? " is-dead" : ""}" data-for="${id}" data-key="ad:${id}">${lead}<td colspan="${Math.max(1, n - (onGrid ? 2 : 1))}"><div class="ad-msg"><span>${msg}</span>${st === "down" ? `<button type="button" class="btn btn--sm btn--ghost" data-act="stabilize" data-fk="stab:${id}">Mark stable</button>` : ""}</div></td></tr>`;
	};

	/* ---------- Header ---------- */

	const moreHtml = (hidden) => {
		const names = hidden.map(c => (c.span ? `${c.span} ${c.label}` : c.label).replace(/\n/g, " ")).join(", ");
		return `<span class="more-cols" data-tip-text="Hidden to fit: ${esc(names)}. Widen the window to see them." tabindex="0"><span class="pt-sr-only">Hidden to fit: ${esc(names)}</span><span aria-hidden="true">+${hidden.length}</span></span>`;
	};

	const headCell = (col, rowspan = 1) => {
		const rs = rowspan > 1 ? ` rowspan="${rowspan}"` : "";
		const sorted = ui.sort?.col === col.id;
		const ariaSort = sorted ? ` aria-sort="${ui.sort.dir === "asc" ? "ascending" : "descending"}"` : "";
		const ic = icon(sorted ? (ui.sort.dir === "asc" ? "up" : "down") : "sort");
		const full = (col.aria || col.label || "").replace(/\n/g, " ");
		if (col.id === "pad") return `<td class="c-pad"${rs} aria-hidden="true"></td>`;
		if (col.skill) {
			const picked = check?.kind === "skill" && check.key === col.skill;
			const hb = isHomebrewSkill(col.skill);
			return `<th scope="col" class="${col.cls}${picked ? " is-picked" : ""}${colLit === col.id ? " is-col" : ""}" data-col="${col.id}"${rs}><button type="button" class="skh" data-act="skill-pick" data-skill="${col.skill}" data-fk="skh:${col.skill}" data-hw="skill:${col.skill}" aria-pressed="${picked}" aria-label="${esc(col.label)}${hb ? " (Thelemar homebrew)" : ""}: check everyone against the DC"><span class="skh__t">${esc(col.label)}${hb ? HB_MARK : ""}</span></button></th>`;
		}
		if (col.id === "check") {
			const inner = checkCol?.header?.(check) ?? esc(col.label);
			if (!checkCol?.sortVal) return `<th scope="col" class="c-check"${rs}>${inner}</th>`;
			return `<th scope="col" class="c-check"${rs}${ariaSort}><button type="button" class="th-b" data-act="sort" data-col="check" data-fk="sort:check" aria-label="Sort by chance">${inner}${ic}</button></th>`;
		}
		if (col.lens?.kind === "saves") return `<th scope="col" class="${col.cls}"${rs}><span class="th-saves" data-tip-text="A dot marks a proficient save"><span class="pt-sr-only">Saving throws</span><span class="sv" aria-hidden="true">${ABILITIES.map(a => `<span class="sv__h">${ABILITY_SHORT[a]}</span>`).join("")}</span></span></th>`;
		if (!col.val) return `<th scope="col" class="${col.cls}"${rs}><span class="th-static" aria-label="${esc(full)}">${labelHtml(col.label)}</span></th>`;
		return `<th scope="col" class="${col.cls}"${rs}${ariaSort}><button type="button" class="th-b" data-act="sort" data-col="${col.id}" data-fk="sort:${col.id}" aria-label="Sort by ${esc(full)}"><span aria-hidden="true">${labelHtml(col.label)}</span>${ic}</button></th>`;
	};

	const skillFilterHtml = (s) => {
		const f = effectiveSkillFilter(ui.skillFilter, s);
		return `<div class="skf" role="group" aria-label="Show skills">${SKILL_FILTERS.map(([v, l]) =>
			`<button type="button" data-act="skill-filter" data-v="${v}" data-fk="skf:${v}" aria-pressed="${f === v}">${v === "tgtt" ? HB_MARK.replace(/<span class="pt-sr-only">[^<]*<\/span>/, "") : ""}${l}</button>`).join("")}</div>`;
	};

	const headHtml = (cols, hidden) => {
		const more = hidden.length ? moreHtml(hidden) : "";
		const hasLens = cols.some(c => c.grp === "lens");
		const s = S();
		if (compact) {
			const stats = `<button type="button" class="th-b" data-act="stats" data-fk="stats" aria-expanded="${showStats}">${LENS_LABEL[lens()]} stats${icon(showStats ? "up" : "down")}</button>`;
			const sorts = cols.filter(c => ["name", "hp", "check"].includes(c.id) && c.val).map(col => {
				const label = col.id === "name" ? "Name" : col.label;
				const dir = ui.sort?.col === col.id ? ui.sort.dir : null;
				return `<button type="button" class="th-b" data-act="sort" data-col="${col.id}" data-fk="sort:${col.id}" aria-label="Sort by ${label}${dir ? `, ${dir === "asc" ? "ascending" : "descending"}` : ""}">${label}${dir ? icon(dir === "asc" ? "up" : "down") : ""}</button>`;
			}).join("");
			const filter = showStats && lens() === "skills" && isTgttOn(s) ? `<tr><td colspan="${cols.length}">${skillFilterHtml(s)}</td></tr>` : "";
			return `<tr><td colspan="${cols.length}">${stats}<span class="sorts">Sort: ${sorts}</span></td></tr>${filter}`;
		}
		const cg = runs(cols, c => c.grp).map(({k, cols: g}) => {
			const n = g.length;
			const gs = g[0].cls.includes("g-start") ? " g-start" : "";
			if (k === "name") {
				if (lens() !== "skills" || !isTgttOn(s)) return `<td class="c-name" aria-hidden="true"></td>`;
				return `<td class="c-name cg-filt">${skillFilterHtml(s)}</td>`;
			}
			if (k === "pad") return `<td class="c-pad" aria-hidden="true"></td>`;
			if (k === "check") return `<th scope="col" class="c-check">${checkCol?.title?.(check) ?? ""}</th>`;
			if (k === "vitals") return `<th scope="colgroup" colspan="${n}">Vitals${hasLens ? "" : more}</th>`;
			if (k === "lens") return `<th scope="colgroup" colspan="${n}" class="cg-lens${gs}">${esc(LENS_LABEL[lens()] || "")}${more}</th>`;
			const ab = k.slice(3);
			const full = ABILITY_NAMES[ab];
			const abl = n >= 3 || (n === 2 && full.length <= 9) ? esc(full) : `<span aria-hidden="true">${ABILITY_SHORT[ab]}</span><span class="pt-sr-only">${esc(full)}</span>`;
			return `<th scope="colgroup" colspan="${n}" class="cg-ab${gs}${g[0].cls.includes("sk-alt") ? " sk-alt" : ""}">${abl}</th>`;
		}).join("");
		const groups = `<tr class="cg">${cg}</tr>`;
		if (!cols.some(c => c.span)) return `${groups}<tr class="hd solo">${cols.map(col => headCell(col)).join("")}</tr>`;
		const sp = runs(cols, c => c.span || `_${c.id}`).map(({k, cols: g}) => {
			if (!g[0].span) return headCell(g[0], 2);
			const gs = g[0].cls.includes("g-start") ? " g-start" : "";
			const isLens = g[0].grp === "lens" ? " c-lens" : "";
			return `<th scope="colgroup" colspan="${g.length}" class="sp-h${gs}${isLens}"><span>${esc(k)}</span></th>`;
		}).join("");
		return `${groups}<tr class="sp">${sp}</tr><tr class="hd">${cols.filter(c => c.span).map(col => headCell(col)).join("")}</tr>`;
	};

	/* ---------- Table ---------- */

	const allColumns = () => {
		const s = S();
		const cols = getColumns({chars: chars(), settings: s, lens: lens(), skillFilter: effectiveSkillFilter(ui.skillFilter, s), check: !!(checkCol && check), compact});
		const ck = cols.find(c => c.id === "check");
		if (ck && checkCol?.sortVal) ck.val = c => checkCol.sortVal(c, check);
		return cols;
	};

	const tableHtml = (collapse = 0) => {
		const list = chars();
		const absent = store.getCharacters().filter(c => c.isPresent === false);
		const absentHtml = absent.length ? `<section class="pt-absent" data-key="absent" aria-labelledby="pt-absent-title"><h2 id="pt-absent-title">Absent <span>${absent.length}</span></h2><p class="hint">Details are kept. Mark a character present when they return.</p><ul>${absent.map(c => `<li data-key="absent:${esc(c.id)}"><button type="button" class="nm" data-act="open" data-id="${esc(c.id)}" data-fk="absent-open:${esc(c.id)}" aria-haspopup="dialog">${esc(c.name || "Unnamed")}</button><button type="button" class="btn btn--sm" data-act="return" data-id="${esc(c.id)}" data-fk="return:${esc(c.id)}" aria-label="Mark ${esc(c.name || "Unnamed")} present"${store.canEdit ? "" : " disabled"}>Mark present</button></li>`).join("")}</ul></section>` : "";
		if (!list.length) return `<p class="pt-absent-empty" data-key="all-absent" role="status">Everyone is absent. No one is included in party checks or shared participation.</p>${absentHtml}`;
		const allCols = allColumns();
		const hidden = collapse ? allCols.filter(c => c.lens).slice(-collapse) : [];
		let cols = allCols.filter(c => !hidden.includes(c));
		if (compact) {
			const primary = allCols.filter(c => ["name", "hp", "cond", "check"].includes(c.id));
			cols = showStats ? [...primary, ...allCols.filter(c => !primary.includes(c))] : primary;
		}
		const ordered = triageOrder(list);
		const down = ordered.filter(isDowned);
		const up = sortRows(ordered.filter(c => !isDowned(c)), allCols, ui.sort);
		const n = cols.length;
		let body = "";
		if (down.length) {
			body += `<tbody aria-label="Needs attention" data-key="tb-attn"><tr class="grp grp--attn" data-key="grp-attn"><td colspan="${n}"><span class="grp__in">${icon("alert")}Needs attention <span class="grp__n">${down.length}</span></span></td></tr>`;
			body += down.map(c => rowHtml(c, cols) + attnDetailHtml(c, cols)).join("");
			body += `</tbody><tbody aria-label="Standing" data-key="tb-stand">`;
			body += up.length ? `<tr class="grp" data-key="grp-stand"><td colspan="${n}"><span class="grp__in">Standing <span class="grp__n">${up.length}</span></span></td></tr>` : "";
		} else {
			body += `<tbody data-key="tb-stand">`;
		}
		body += `${up.map(c => rowHtml(c, cols)).join("")}</tbody>`;
		const cls = ["grid", checkCol && check ? "has-check" : "", compact ? "is-compact" : lens() === "skills" ? "is-skills" : ""].filter(Boolean).join(" ");
		return `<table class="${cls}" aria-label="Party, ${list.length} character${list.length === 1 ? "" : "s"}" data-key="grid"><thead data-key="thead">${headHtml(cols, hidden)}</thead>${body}</table>${absentHtml}`;
	};

	const ticks = new WeakMap();
	const tickNumber = (el, before, after) => {
		const a = Number(before);
		const b = Number(after);
		if (!Number.isFinite(a) || !Number.isFinite(b) || reduceMotion() || !win.requestAnimationFrame) return;
		const token = {};
		ticks.set(el, token);
		const t0 = win.performance.now();
		el.textContent = String(a);
		const step = (t) => {
			if (ticks.get(el) !== token || !el.isConnected) return;
			const k = Math.min(1, Math.max(0, (t - t0) / TICK_MS));
			el.textContent = String(Math.round(a + (b - a) * (1 - (1 - k) ** 3)));
			if (k < 1) win.requestAnimationFrame(step);
			else ticks.delete(el);
		};
		win.requestAnimationFrame(step);
	};

	const render = () => {
		const list = chars();
		if (!store.getCharacters().length) {
			wrap.replaceChildren();
			hpEdit = loadEdit = null;
			activeRowId = null;
			renderListeners.forEach(fn => fn({cols: [], chars: list}));
			return;
		}
		if (!activeRowId || !list.some(c => c.id === activeRowId)) activeRowId = triageOrder(list)[0]?.id || null;
		if (hpEdit && !byId(hpEdit.id)) hpEdit = null;
		if (loadEdit && !byId(loadEdit.id)) loadEdit = null;
		rendering = true;
		const st = wrap.scrollTop;
		const sl = wrap.scrollLeft;
		wrap.style.setProperty("--wrap-w", `${wrap.clientWidth}px`);
		const focusFk = doc.activeElement && wrap.contains(doc.activeElement) ? doc.activeElement.getAttribute("data-fk") : null;
		const fallbackFk = focusFk && idOf(focusFk) ? `row:${idOf(focusFk)}` : null;
		// Below the minimum width of the pinned columns and vitals, stack instead of pinning over HP.
		compact = win.innerWidth < 900 || (wrap.clientWidth > 0 && wrap.clientWidth < 864);
		const lensCount = compact || lens() === "skills" ? 0 : lensCols(lens(), S()).length;
		const overflows = () => wrap.scrollWidth > wrap.clientWidth + 1;
		wrap.classList.remove("is-tight");
		chipMax = CHIP_MAX;
		let collapse = 0;
		for (; collapse <= lensCount; collapse++) {
			morphHtml(wrap, tableHtml(collapse), {onText: tickNumber, fallbackFk});
			if (!overflows()) break;
		}
		if (!compact && lens() !== "skills" && overflows()) {
			// Still too wide with every lens column folded: show one chip fewer, then let chips wrap.
			chipMax = CHIP_MAX - 1;
			morphHtml(wrap, tableHtml(lensCount), {onText: tickNumber, fallbackFk});
			if (overflows()) wrap.classList.add("is-tight");
		}
		wrap.scrollTop = st;
		wrap.scrollLeft = sl;
		const nameTh = q("thead tr.hd .c-name, thead tr.sp .c-name");
		if (nameTh) wrap.style.setProperty("--name-w", `${nameTh.offsetWidth}px`);
		if (linkId && !q(`tr.row[data-id="${cssEscape(linkId)}"]`)) linkId = null;
		wrap.classList.toggle("is-linking", !!linkId);
		prevConds.clear();
		for (const c of list) prevConds.set(c.id, new Set([...(c.conditions || []).map(x => x.name), ...(c.exhaustionLevel ? [EXH_CHIP] : [])]));
		if (pendingFocus) {
			const fk = pendingFocus;
			pendingFocus = null;
			const el = q(fkSel(fk)) || (idOf(fk) && q(fkSel(`row:${idOf(fk)}`)));
			if (el) {
				el.focus({preventScroll: true});
				el.scrollIntoView?.({block: "nearest", inline: "nearest"});
			}
		}
		rendering = false;
		renderListeners.forEach(fn => fn({cols: allColumns(), chars: list}));
	};

	const renderWithFocus = (fk) => { pendingFocus = fk; render(); };

	/* ---------- Rows: active row, linking, flashing ---------- */

	const setActiveRow = (id) => {
		if (!id || id === activeRowId) return;
		activeRowId = id;
		wrap.querySelectorAll("tr.row").forEach(tr => {
			const on = tr.dataset.id === id ? "0" : "-1";
			tr.tabIndex = Number(on);
			tr.querySelectorAll("[data-fk]").forEach(b => { if (b.closest("tr.row") === tr && b.hasAttribute("tabindex")) b.setAttribute("tabindex", on); });
		});
	};

	const flash = (id) => {
		if (!id) return;
		flashes.set(id, true);
		const tr = q(`tr.row[data-id="${cssEscape(id)}"]`);
		if (tr) { tr.classList.remove("flash"); void tr.offsetWidth; tr.classList.add("flash"); }
		win.setTimeout(() => {
			flashes.delete(id);
			q(`tr.row[data-id="${cssEscape(id)}"]`)?.classList.remove("flash");
		}, FLASH_MS);
	};

	/** Light up one row (and dim the rest), e.g. while a glance-band name is hovered. `null` clears. */
	const highlight = (id) => {
		linkId = id && byId(id) ? id : null;
		wrap.querySelectorAll("tr.row").forEach(tr => tr.classList.toggle("is-linked", tr.dataset.id === linkId));
		wrap.classList.toggle("is-linking", !!linkId);
	};

	const focusRow = (id, {fk = null, scroll = true} = {}) => {
		if (!byId(id)) return false;
		setActiveRow(id);
		const el = q(fkSel(fk || `row:${id}`)) || q(fkSel(`absent-open:${id}`));
		if (!el) return false;
		el.focus({preventScroll: true});
		if (scroll) el.scrollIntoView?.({block: "nearest", inline: "nearest", behavior: reduceMotion() ? "auto" : "smooth"});
		return true;
	};

	/** Scroll to a row, flash it and focus it (glance band, down pill, undo). */
	const showRow = (id) => {
		if (!byId(id)) return false;
		focusRow(id);
		flash(id);
		return true;
	};

	/* ---------- HP / load editors ---------- */

	const openHpEdit = (id) => {
		loadEdit = null;
		hpEdit = {id, value: "", err: null};
		setActiveRow(id);
		renderWithFocus(`hp-input:${id}`);
	};
	const closeHpEdit = (refocus) => {
		if (!hpEdit) return false;
		const id = hpEdit.id;
		hpEdit = null;
		if (refocus) renderWithFocus(`hp:${id}`);
		else render();
		return true;
	};
	const applyHp = (id, raw, forcedSign = null) => {
		const r = parseHp(raw, forcedSign);
		if (r.error) {
			hpEdit = {id, value: raw, err: r.error};
			renderWithFocus(`hp-input:${id}`);
			return;
		}
		const wasUp = !isDowned(byId(id));
		hpEdit = null;
		pendingFocus = `hp:${id}`;
		if (r.temp != null) store.setHp(id, {temp: r.temp});
		else if (r.delta < 0) {
			if (store.applyDamage(id, -r.delta)) offerUndo();
		} else if (store.applyHealing(id, r.delta)) offerUndo();
		if (pendingFocus) render();
		if (wasUp && isDowned(byId(id))) flash(id);
	};

	const openLoadEdit = (id) => {
		hpEdit = null;
		loadEdit = {id, value: "", err: null};
		setActiveRow(id);
		renderWithFocus(`load-input:${id}`);
	};
	const closeLoadEdit = (refocus) => {
		if (!loadEdit) return false;
		const id = loadEdit.id;
		loadEdit = null;
		if (refocus) renderWithFocus(`load:${id}`);
		else render();
		return true;
	};
	const applyLoad = (id, raw) => {
		const c = byId(id);
		if (!c) return;
		const r = parseLoad(raw, c.currentWeight || 0);
		if (r.error) {
			loadEdit = {id, value: raw, err: r.error};
			renderWithFocus(`load-input:${id}`);
			return;
		}
		loadEdit = null;
		pendingFocus = `load:${id}`;
		store.updateCharacter(id, {currentWeight: r.weight});
		if (pendingFocus) render();
	};

	/* ---------- Undo ---------- */

	// Only the newest undo toast stays up: its Undo must revert exactly the action it names.
	let undoToast = null;
	const offerUndo = () => {
		const u = store.peekUndo();
		if (!u || !toasts) return;
		if (undoToast) toasts.dismiss(undoToast);
		undoToast = toasts.show({msg: u.label,
			onUndo: () => {
				const top = store.peekUndo();
				if (top && top.label === u.label && top.id === u.id) undo();
			}});
	};
	const undo = () => {
		const u = store.undo();
		if (!u) { toasts?.show({msg: "Nothing to undo"}); return null; }
		toasts?.show({msg: `Undone: ${u.label}`});
		if (u.id && byId(u.id)) showRow(u.id);
		return u;
	};

	/* ---------- Check ---------- */

	const setCheck = (next) => {
		const prev = check;
		const base = prev || checkDefaults;
		const kind = next?.kind || "skill";
		// A Combat Method check's number is the target's save bonus, so a DC is never carried across that line.
		const prevDc = prev && (prev.kind === "method") === (kind === "method") ? prev.dc : null;
		check = next ? {
			kind,
			key: next.key,
			dc: Number.isFinite(next.dc) ? next.dc : (prevDc ?? (kind === "method" ? 0 : (checkDefaults.dc ?? DEFAULT_DC))),
			mode: [next.mode, base.mode].find(m => Object.values(ROLL_MODES).includes(m)) || ROLL_MODES.NORMAL,
			group: !!(next.group ?? base.group),
		} : null;
		render();
		checkListeners.forEach(fn => fn(check, prev));
	};
	const pickSkill = (key) => {
		if (hooks.onSkillPick) { hooks.onSkillPick(key); return; }
		setCheck(check?.kind === "skill" && check.key === key ? null : {kind: "skill", key});
	};

	/* ---------- Events ---------- */

	const onClick = (evt) => {
		const t = evt.target;
		const tr = t.closest("tr.row, tr.attn-detail");
		const rowId = tr?.dataset.id || tr?.dataset.for || null;
		if (rowId) setActiveRow(rowId);
		const a = t.closest("[data-act]");
		if (!a || !wrap.contains(a)) {
			if (tr?.matches("tr.row") && !t.closest("button, input, a, label, [data-hw], [tabindex]:not(tr)")) tr.focus({preventScroll: true});
			return;
		}
		const id = rowId || a.dataset.id;
		switch (a.dataset.act) {
			case "return":
				if (!store.canEdit) return;
				pendingFocus = `open:${id}`;
				if (store.setAttendance(id, true)) offerUndo();
				break;
			case "stats":
				showStats = !showStats;
				renderWithFocus("stats");
				break;
			case "edit-check":
				checkCol.onEdit();
				break;
			case "explain-check":
				checkCol.onExplain(id, a);
				break;
			case "sort":
				ui.sort = cycleSort(ui.sort, a.dataset.col);
				saveUi();
				renderWithFocus(`sort:${a.dataset.col}`);
				break;
			case "skill-pick":
				if (evt.shiftKey) return;
				pickSkill(a.dataset.skill);
				break;
			case "skill-filter":
				ui.skillFilter = a.dataset.v;
				saveUi();
				hooks.onHideHover?.();
				renderWithFocus(`skf:${a.dataset.v}`);
				break;
			case "open":
				hooks.onOpen?.(id);
				break;
			case "retry-calculation":
				hooks.onRetryCalculation?.(id);
				break;
			case "hp":
				if (hpEdit?.id === id) closeHpEdit(true);
				else openHpEdit(id);
				break;
			case "hp-q": {
				const d = Number(a.dataset.d);
				const wasUp = !isDowned(byId(id));
				pendingFocus = a.dataset.fk;
				if (d < 0) store.applyDamage(id, -d);
				else store.applyHealing(id, d);
				pendingFocus = null;
				if (wasUp && isDowned(byId(id))) flash(id);
				break;
			}
			case "hp-apply": {
				const input = q(fkSel(`hp-input:${id}`));
				applyHp(id, input?.value || "", a.dataset.sign);
				break;
			}
			case "load":
				if (loadEdit?.id === id) closeLoadEdit(true);
				else openLoadEdit(id);
				break;
			case "load-apply":
				applyLoad(id, q(fkSel(`load-input:${id}`))?.value || "");
				break;
			case "cond-add":
			case "cond-more":
				hooks.onConditions?.(id, a);
				break;
			case "cond-rm": {
				const name = a.dataset.name;
				const chip = a.closest(".chip");
				const next = chip?.nextElementSibling?.matches(".chip") ? chip.nextElementSibling.querySelector(".chip__t") : null;
				const target = next?.dataset.fk || `cond-add:${id}`;
				const token = hooks.getEditToken?.();
				const go = () => {
					if (hooks.getEditToken && (!token || token !== hooks.getEditToken())) { render(); return; }
					pendingFocus = target;
					if (store.removeCondition(id, name)) offerUndo();
					if (pendingFocus) render();
				};
				if (reduceMotion() || !chip) go();
				else {
					chip.classList.add("chip--out");
					q(fkSel(target))?.focus({preventScroll: true});
					win.setTimeout(go, CHIP_OUT_MS);
				}
				break;
			}
			case "exh": {
				const c = byId(id);
				const nv = (c?.exhaustionLevel || 0) + Number(a.dataset.d);
				pendingFocus = nv <= 0 ? `cond-add:${id}` : a.dataset.fk;
				store.setExhaustion(id, nv);
				pendingFocus = null;
				break;
			}
			case "ds": {
				const c = byId(id);
				const kind = a.dataset.kind;
				const i = Number(a.dataset.i);
				const count = c?.deathSaves?.[kind] || 0;
				pendingFocus = a.dataset.fk;
				store.setDeathSaves(id, {[kind]: count >= i ? i - 1 : i});
				pendingFocus = null;
				break;
			}
			case "stabilize":
				pendingFocus = `ds:${id}:success:3`;
				store.setDeathSaves(id, {success: 3});
				pendingFocus = null;
				break;
			default:
				break;
		}
	};

	const onSubmit = (evt) => {
		const form = evt.target.closest("form[data-act='heal']");
		if (!form) return;
		evt.preventDefault();
		const id = form.dataset.id;
		const n = Math.round(Number(form.querySelector("input")?.value));
		if (!(n >= 1)) { form.querySelector("input")?.focus(); return; }
		pendingFocus = `hp:${id}`;
		if (store.applyHealing(id, n)) offerUndo();
		if (pendingFocus) render();
		flash(id);
	};

	const onFocusIn = (evt) => {
		if (rendering) return;
		const tr = evt.target.closest("tr.row, tr.attn-detail");
		const id = tr?.dataset.id || tr?.dataset.for;
		if (id) setActiveRow(id);
		litColumn(evt.target.closest("[data-col^='sk:']")?.dataset.col || null);
	};

	const onFocusOut = (evt) => {
		if (rendering) return;
		const box = evt.target.closest(".hp-edit");
		if (!box) return;
		const to = evt.relatedTarget;
		if (to && box.contains(to)) return;
		// Moving to the field's own trigger is a toggle handled by its click.
		if (to && (to.dataset.act === "hp" || to.dataset.act === "load") && idOf(to.dataset.fk) === (hpEdit?.id || loadEdit?.id)) return;
		win.setTimeout(() => {
			if (box.contains(doc.activeElement)) return;
			if (box.dataset.hpedit && hpEdit?.id === box.dataset.hpedit) closeHpEdit(false);
			if (box.dataset.ldedit && loadEdit?.id === box.dataset.ldedit) closeLoadEdit(false);
		}, 0);
	};

	const onInput = (evt) => {
		const fk = evt.target.dataset.fk || "";
		if (fk.startsWith("hp-input:") && hpEdit) {
			hpEdit.value = evt.target.value;
			if (hpEdit.err) { hpEdit.err = null; render(); }
		} else if (fk.startsWith("load-input:") && loadEdit) {
			loadEdit.value = evt.target.value;
			if (loadEdit.err) { loadEdit.err = null; render(); }
		}
	};

	const rowsInOrder = () => [...wrap.querySelectorAll("tr.row")];

	const onKeyDown = (evt) => {
		if (evt.ctrlKey || evt.metaKey || evt.altKey) return;
		const t = evt.target;
		const fk = t.dataset?.fk || "";
		if (fk.startsWith("hp-input:")) {
			const id = idOf(fk);
			if (evt.key === "Enter") { evt.preventDefault(); applyHp(id, t.value); } else if (evt.key === "Escape") { evt.preventDefault(); closeHpEdit(true); }
			return;
		}
		if (fk.startsWith("load-input:")) {
			const id = idOf(fk);
			if (evt.key === "Enter") { evt.preventDefault(); applyLoad(id, t.value); } else if (evt.key === "Escape") { evt.preventDefault(); closeLoadEdit(true); }
			return;
		}
		if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
		const tr = t.closest("tr.row");
		if (!tr) return;
		const id = tr.dataset.id;
		const rows = rowsInOrder();
		const i = rows.indexOf(tr);
		const move = (to) => {
			const r = rows[Math.max(0, Math.min(rows.length - 1, to))];
			if (!r) return;
			evt.preventDefault();
			setActiveRow(r.dataset.id);
			// Keep the same control when it exists on the target row (e.g. moving down the HP column).
			const same = t !== tr && fk ? r.querySelector(fkSel(fk.replace(`:${id}`, `:${r.dataset.id}`))) : null;
			(same || r).focus();
		};
		switch (evt.key) {
			case "ArrowDown": move(i + 1); return;
			case "ArrowUp": move(i - 1); return;
			case "Home": if (t === tr) move(0); return;
			case "End": if (t === tr) move(rows.length - 1); return;
			default: break;
		}
		if (t !== tr) return;
		const key = evt.key.toLowerCase();
		if (key === "e" || evt.key === "Enter") { evt.preventDefault(); hooks.onOpen?.(id); } else if (key === "h") {
			if (!q(fkSel(`hp:${id}`))) return;
			evt.preventDefault();
			openHpEdit(id);
		} else if (key === "c") {
			const btn = q(fkSel(`cond-add:${id}`));
			if (!btn) return;
			evt.preventDefault();
			hooks.onConditions?.(id, btn);
		}
	};

	const onMouseDown = (evt) => {
		// Keep focus in the editor's input while its − / + / ✓ buttons are pressed.
		if (evt.target.closest(".hp-edit button")) evt.preventDefault();
	};

	const litColumn = (col) => {
		if (col === colLit) return;
		colLit = col;
		wrap.querySelectorAll(".is-col").forEach(el => el.classList.remove("is-col"));
		if (col) wrap.querySelectorAll(`[data-col="${cssEscape(col)}"]`).forEach(el => el.classList.add("is-col"));
	};
	const onMouseOver = (evt) => litColumn(evt.target.closest?.("[data-col^='sk:']")?.dataset.col || null);
	const onMouseLeave = () => litColumn(null);

	wrap.addEventListener("click", onClick);
	wrap.addEventListener("submit", onSubmit);
	wrap.addEventListener("focusin", onFocusIn);
	wrap.addEventListener("focusout", onFocusOut);
	wrap.addEventListener("input", onInput);
	wrap.addEventListener("keydown", onKeyDown);
	wrap.addEventListener("mousedown", onMouseDown);
	wrap.addEventListener("mouseover", onMouseOver);
	wrap.addEventListener("mouseleave", onMouseLeave);

	let resizeRaf = 0;
	const onResize = () => {
		win.cancelAnimationFrame?.(resizeRaf);
		resizeRaf = win.requestAnimationFrame ? win.requestAnimationFrame(render) : (render(), 0);
	};
	win.addEventListener("resize", onResize);
	// The wrap also changes width without a window resize (empty → populated, header wrapping, a drawer
	// opening, late CSS/fonts); re-fit the columns whenever its width actually changes.
	let lastWrapW = -1;
	const ro = win.ResizeObserver ? new win.ResizeObserver(() => {
		const cw = wrap.clientWidth;
		if (cw === lastWrapW || rendering) return;
		lastWrapW = cw;
		onResize();
	}) : null;
	ro?.observe(wrap);
	const offStore = store.addChangeListener((evt) => {
		if (evt.type === "saveError") return;
		if (evt.type === "remove" && hpEdit?.id === evt.id) hpEdit = null;
		render();
	});
	const offLens = shell.onLensChange(() => {
		hooks.onHideHover?.();
		const t = q("table.grid");
		render();
		const nt = q("table.grid");
		if (nt && t === nt && !reduceMotion()) { nt.classList.remove("lens-in"); void nt.offsetWidth; nt.classList.add("lens-in"); }
	});

	return {
		el: wrap,
		render,
		/** Escape for the table's own state: closes an open HP / load editor. Returns true if it did something. */
		handleEscape: () => closeHpEdit(true) || closeLoadEdit(true),
		closeEditors: () => { const had = !!(hpEdit || loadEdit); hpEdit = loadEdit = null; if (had) render(); },
		openHpEditor: openHpEdit,
		highlight,
		setLink: highlight,
		showRow,
		focusRow,
		flash,
		getActiveRow: () => activeRowId,
		/** Mark which row's condition popover is open (for aria-expanded). */
		setConditionsOpen: (id) => {
			popId = id;
			wrap.querySelectorAll("[data-act='cond-add']").forEach(b => b.setAttribute("aria-expanded", String(idOf(b.dataset.fk) === id)));
		},
		/** The element a condition popover for `id` should anchor to. */
		getConditionsAnchor: (id) => {
			const a = q(fkSel(`cond-add:${id}`));
			if (!a) return null;
			return win.getComputedStyle(a).opacity === "0" ? (a.closest(".chips") || a) : a;
		},
		focusConditionsButton: (id) => q(fkSel(`cond-add:${id}`))?.focus(),
		getCheck: () => (check ? {...check} : null),
		setCheck,
		pickSkill,
		onCheckChange: (fn) => { checkListeners.add(fn); return () => checkListeners.delete(fn); },
		/** What a check started from the table (a Skills-lens header, the hover) uses for an omitted `mode` / `group`. */
		setCheckDefaults: (d) => { checkDefaults = {...checkDefaults, ...d}; },
		/**
		 * Phase 5: the odds column. `{title(check)?, header(check), cell(char, check), onEdit?(), sortVal?(char, check),
		 * rowClass?(char, check)}` returning markup (`rowClass` a class name for the row); null removes it.
		 */
		setCheckColumn: (def) => { checkCol = def || null; render(); },
		onRender: (fn) => { renderListeners.add(fn); return () => renderListeners.delete(fn); },
		getSkillFilter: () => effectiveSkillFilter(ui.skillFilter, S()),
		undo,
		offerUndo,
		isRendering: () => rendering,
		destroy: () => {
			offStore?.();
			offLens?.();
			win.removeEventListener("resize", onResize);
			ro?.disconnect();
			wrap.remove();
		},
	};
}
