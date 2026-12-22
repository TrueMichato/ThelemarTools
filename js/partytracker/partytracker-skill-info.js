/**
 * Rules text for the Party Tracker's skill hover windows.
 *
 * The 18 core skills come from the site's `data/skills.json` (PHB and XPHB), the Thelemar skills from the TGTT brew's
 * `skill` array. Cooking and Harvesting have no site data, so their Arcadia 11 text is kept here. Everything loads
 * lazily, on the first skill hover, and is cached.
 */
import {esc} from "./partytracker-dom.js";

const AR11 = Object.freeze({
	cooking: {page: 23,
		entries: [
			"{@b Wisdom (Cooking)} is the act of preparing, seasoning, and sautéing, baking, stewing, or otherwise turning harvested ingredients into food. Each recipe has its own DC for the Wisdom (Cooking) check required to make it based on its complexity.",
			"A successful Wisdom (Cooking) check grants a benefit to creatures who eat the prepared food. If the check succeeds by 5 or more, the recipe is delicious, granting an alternate benefit a creature may choose instead. If the d20 roll for the check is 20 and the check succeeds, the recipe is extra delicious, granting both previous benefits or a third alternative (as noted in the recipe).",
			"A character attempting to cook a recipe must use cook's utensils, or the ability check is made with disadvantage.",
			"If an ability check that uses Cooking or Harvesting fails, the ingredients are discarded or ruined. Another attempt cannot be made with the same ingredients. You can't unburn food or rebutcher an animal, so give yourself every advantage you can before attempting a meal!",
			{type: "inset", name: "Signature Dish!", entries: ["Any character proficient in the Cooking skill can choose one recipe as their personal specialty. Whenever a character makes their signature dish, they can treat a d20 roll of 9 or lower as a 10. They can change their signature dish with the GM's permission."]},
		]},
	harvesting: {page: 23,
		entries: [
			"{@b Dexterity (Harvesting)} is the act of collecting usable ingredients, either from the earth or from a dead creature. The DC for harvesting usable ingredients from a dead creature is 10 + the creature's challenge rating.",
			"A successful Harvesting check yields one portion. If the check succeeds by 5 or more, it yields two portions. If the d20 roll for a check is 20 and the check succeeds, it yields four portions.",
			"Larger creatures also yield more portions. A Large creature multiplies the portions harvested by two, a Huge creature by four, and a Gargantuan creature by eight.",
			"A character attempting to harvest a dead creature must use a knife, or the check is made with disadvantage. Harvesting plants does not require any special equipment.",
			"If an ability check that uses Cooking or Harvesting fails, the ingredients are discarded or ruined. Another attempt cannot be made with the same ingredients. You can't unburn food or rebutcher an animal, so give yourself every advantage you can before attempting a meal!",
		]},
});

export const SOURCE_FULL = Object.freeze({PHB: "Player's Handbook (2014)", XPHB: "Player's Handbook (2024)", TGTT: "Traveler's Guide to Thelemar", Ar11: "Arcadia 11"});

const skillKey = (name) => String(name).replace(/\s+(\w)/g, (_, ch) => ch.toUpperCase()).replace(/^\w/, ch => ch.toLowerCase());

const fetchJson = async (url) => {
	if (globalThis.DataUtil?.loadJSON) return globalThis.DataUtil.loadJSON(url);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`${url}: ${res.status}`);
	return res.json();
};

let pCore = null;
let pTgtt = null;
const cache = new Map();

/** Index `{key: {phb, xphb, tgtt}}` from a skills array. */
export function indexSkills (list, into = {}) {
	for (const s of list || []) {
		if (!s?.name || !Array.isArray(s.entries)) continue;
		const k = skillKey(s.name);
		const slot = (into[k] ||= {});
		const src = String(s.source || "").toLowerCase();
		slot[src] = {page: s.page ?? null, entries: s.entries};
	}
	return into;
}

const loadCore = () => (pCore ||= fetchJson("data/skills.json").then(d => d.skill || []).catch(() => []));
const loadTgtt = () => (pTgtt ||= fetchJson("homebrew/TravelersGuidetoThelemar.json").then(d => d.skill || []).catch(() => []));

/** Resolve the rule data for one skill: `{phb?, xphb?, tgtt?, ar11?}` or null. */
export async function pGetSkillData (key, {isTgtt = false} = {}) {
	if (AR11[key]) return {ar11: AR11[key]};
	if (cache.has(key)) return cache.get(key);
	const idx = indexSkills(await loadCore());
	if (isTgtt) indexSkills(await loadTgtt(), idx);
	for (const [k, v] of Object.entries(idx)) cache.set(k, v);
	return cache.get(key) || null;
}

/** Synchronous peek at already-loaded data (hover windows render immediately and fill in once loaded). */
export const peekSkillData = (key) => (AR11[key] ? {ar11: AR11[key]} : cache.get(key) || null);

/* ---------- Entry rendering ---------- */

const stripTags = (s) => String(s).replace(/\{@(\w+) ([^}]*)\}/g, (_, tag, body) => {
	const text = body.split("|")[0];
	return tag === "b" || tag === "bold" ? `**${text}**` : text;
});

const inline = (s) => esc(stripTags(s)).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

/** A small, safe entry renderer: strings, lists, entries/inset sections and tables. Tags render as plain text. */
export function renderEntriesLite (entries) {
	const one = (e) => {
		if (typeof e === "string") return `<p>${inline(e)}</p>`;
		if (!e || typeof e !== "object") return "";
		if (e.type === "list") return `<ul>${(e.items || []).map(i => `<li>${typeof i === "string" ? inline(i) : i?.name ? `<b>${inline(i.name)}.</b> ${inline(i.entry || (i.entries || []).join(" "))}` : one(i)}</li>`).join("")}</ul>`;
		if (e.type === "table") {
			const head = (e.colLabels || []).map(l => `<th scope="col">${inline(l)}</th>`).join("");
			const rows = (e.rows || []).map(r => `<tr>${r.map(c => `<td>${inline(typeof c === "string" ? c : c?.entry || "")}</td>`).join("")}</tr>`).join("");
			return `<table class="rd-tbl">${head ? `<thead><tr>${head}</tr></thead>` : ""}<tbody>${rows}</tbody></table>`;
		}
		if (e.type === "inset" || e.type === "insetReadaloud") return `<aside class="rd-inset">${e.name ? `<p class="rd-sub">${inline(e.name)}</p>` : ""}${renderEntriesLite(e.entries || [])}</aside>`;
		if (Array.isArray(e.entries)) return `${e.name ? `<p><b>${inline(e.name)}.</b></p>` : ""}${renderEntriesLite(e.entries)}`;
		if (e.entry) return one(e.entry);
		return "";
	};
	return (entries || []).map(one).join("");
}

/** Render with the site renderer when present (real tags and links), else the lite renderer. */
export function renderEntries (entries) {
	const R = globalThis.Renderer;
	if (R?.get) {
		try {
			return R.get().setFirstSection(true).render({type: "entries", entries});
		} catch { /* fall through */ }
	}
	return renderEntriesLite(entries);
}

/**
 * The rules body for a skill. The 2014 / 2024 lead follows the table's exhaustion variant ("standard" = 2014);
 * a one-line XPHB entry gets the fuller 2014 paragraph underneath.
 * @returns {{src: string, page: number|null, body: string}|null}
 */
export function skillRules (data, {classic = false, render = renderEntries} = {}) {
	if (!data) return null;
	if (data.tgtt) return {src: "TGTT", page: data.tgtt.page, body: render(data.tgtt.entries)};
	if (data.ar11) return {src: "Ar11", page: data.ar11.page, body: render(data.ar11.entries)};
	const lead = (classic ? data.phb : data.xphb) || data.xphb || data.phb;
	const other = lead === data.xphb ? data.phb : data.xphb;
	if (!lead) return null;
	let body = render(lead.entries);
	if (other && lead === data.xphb && lead.entries.length === 1) body += `<section class="rd-alt"><p class="rd-sub">From the 2014 rules <span class="rd-pg">PHB p${esc(other.page)}</span></p>${render(other.entries)}</section>`;
	else if (other && lead === data.phb) body += `<section class="rd-alt"><p class="rd-sub">In the 2024 rules <span class="rd-pg">XPHB p${esc(other.page)}</span></p>${render(other.entries)}</section>`;
	return {src: lead === data.xphb ? "XPHB" : "PHB", page: lead.page, body};
}
