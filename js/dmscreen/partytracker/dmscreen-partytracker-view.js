/* ==============================================================================================
 * DM Screen Party Tracker panel — pure view model and HTML for the read-only roster view.
 *
 * The party lives on its own page (`partytracker.html`), which publishes the shared `partyRoster.v1`
 * roster. The DM Screen panel only shows it. Everything here is pure: no DOM, no site globals, so the
 * panel's output can be unit-tested in Node.
 * ============================================================================================== */

import {getPresentPartyMembers} from "../../partytracker/partytracker-roster.js";

export const PARTY_TRACKER_PAGE = "partytracker.html";

const esc = v => `${v ?? ""}`
	.replace(/&/g, "&amp;")
	.replace(/</g, "&lt;")
	.replace(/>/g, "&gt;")
	.replace(/"/g, "&quot;")
	.replace(/'/g, "&#39;");

const num = (v, dflt = 0) => {
	const n = Number(v);
	return v == null || v === "" || !Number.isFinite(n) ? dflt : n;
};

/** HP percentage → the colour tier the old panel used (green > 50 > yellow > 25 > orange > 10 > red). */
export function getHpTier (pct) {
	if (pct == null || pct < 0) return null;
	if (pct > 50) return "green";
	if (pct > 25) return "yellow";
	if (pct > 10) return "orange";
	return "red";
}

function _toRow (c) {
	const max = num(c?.hp?.max);
	const current = num(c?.hp?.current);
	const temp = num(c?.hp?.temp);
	const pct = max > 0 ? Math.round((current / max) * 100) : null;
	const classes = Array.isArray(c?.classes) ? c.classes : [];
	return {
		id: `${c?.id ?? ""}`,
		name: `${c?.name ?? ""}`.trim() || "Unnamed",
		isEstimated: c?.importStatus === "estimated",
		classLine: classes.filter(cl => cl?.name).map(cl => `${cl.name} ${num(cl.level, 1)}`).join(" / "),
		hp: {current, max, temp},
		hpPct: pct,
		hpTier: getHpTier(pct),
		isDown: max > 0 && current <= 0,
		ac: c?.ac == null ? null : num(c.ac, null),
		conditions: (Array.isArray(c?.conditions) ? c.conditions : [])
			.map(cond => (typeof cond === "string" ? {name: cond, source: null} : {name: `${cond?.name ?? ""}`, source: cond?.source || null}))
			.filter(cond => cond.name),
		exhaustion: num(c?.exhaustion),
	};
}

/**
 * Roster envelope → what the panel shows.
 * @param {object|null} envelope `PartyRosterStore.get()`.
 * @param {object} [opts]
 * @param {number} [opts.legacyCount] Characters still saved in this panel from before the move (shown in the empty state).
 */
export function getRosterPanelModel (envelope, {legacyCount = 0} = {}) {
	if (!envelope) return {hasRoster: false, legacyCount, rows: [], summary: "", updatedAt: null};

	const rows = getPresentPartyMembers(Array.isArray(envelope.characters) ? envelope.characters : []).map(_toRow);
	const n = rows.length;
	let summary = "";
	if (n) {
		const withHp = rows.filter(r => r.hp.max > 0);
		const hpCur = withHp.reduce((s, r) => s + r.hp.current, 0);
		const hpMax = withHp.reduce((s, r) => s + r.hp.max, 0);
		const down = rows.filter(r => r.isDown).length;
		summary = [
			`${n} character${n === 1 ? "" : "s"}`,
			withHp.length ? `HP ${hpCur}/${hpMax}` : null,
			down ? `${down} down` : null,
		].filter(Boolean).join(" \u00b7 ");
	}
	return {hasRoster: true, legacyCount, rows, summary, absentCount: (envelope.characters || []).length - n, updatedAt: num(envelope.updatedAt, null)};
}

const _isCssColor = v => typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v);

function _getRowHtml (r, {conditionColors} = {}) {
	const hpText = r.hp.max > 0 ? `${r.hp.current}/${r.hp.max}` : "\u2014";
	const tempText = r.hp.temp > 0 ? ` <span class="dm-party__ro-temp" title="Temporary hit points">+${r.hp.temp}</span>` : "";
	const hpTitle = r.hp.max > 0
		? `HP: ${r.hp.current}${r.hp.temp > 0 ? ` (+${r.hp.temp} temp)` : ""} / ${r.hp.max} (${Math.max(0, r.hpPct)}%)`
		: "HP not set";
	const hpLabel = r.hp.max > 0
		? `Hit points ${r.hp.current} of ${r.hp.max}${r.hp.temp > 0 ? `, plus ${r.hp.temp} temporary` : ""}`
		: "Hit points not set";
	const hpClass = r.hpTier ? `dm-party__hp-stat--${r.hpTier}` : "";

	const conds = r.conditions.map(c => {
		const hoverAttrs = c.source ? ` data-pt-cond="${esc(c.name)}" data-pt-cond-source="${esc(c.source)}"` : "";
		const color = conditionColors?.[c.name];
		const style = _isCssColor(color) ? ` style="background: ${color}; color: #fff;"` : "";
		return `<span class="dm-party__condition-pill dm-party__ro-cond" title="${esc(c.name)}"${style}${hoverAttrs}>${esc(c.name)}</span>`;
	}).join("");

	const exh = r.exhaustion > 0
		? `<span class="dm-party__char-stat dm-party__char-stat--danger" title="Exhaustion level ${r.exhaustion}" aria-label="Exhaustion level ${r.exhaustion}"><span aria-hidden="true">\u{1F4A4}</span> ${r.exhaustion}</span>`
		: "";

	const bar = r.hp.max > 0
		? `<div class="dm-party__hp-bar" aria-hidden="true"><div class="dm-party__hp-bar-fill ${hpClass}" style="width: ${Math.max(0, Math.min(100, r.hpPct))}%"></div></div>`
		: "";

	return `<div class="dm-party__char-row-wrap dm-party__ro-row${r.isDown ? " dm-party__ro-row--down" : ""}" role="listitem" data-pt-id="${esc(r.id)}">
		<div class="dm-party__char-row">
			<span class="dm-party__char-name" title="${esc(r.name)}">${esc(r.name)}</span>
			${r.isEstimated ? `<span class="dm-party__char-stat" title="Retry calculation in Party Tracker">Estimated</span>` : ""}
			${r.classLine ? `<span class="dm-party__char-meta">${esc(r.classLine)}</span>` : ""}
			${r.isDown ? `<span class="dm-party__char-stat dm-party__char-stat--danger">Down</span>` : ""}
			<span class="dm-party__char-stat ${hpClass}" title="${esc(hpTitle)}" aria-label="${esc(hpLabel)}"><span aria-hidden="true">\u2764</span> ${hpText}${tempText}</span>
			<span class="dm-party__char-stat" title="Armor Class" aria-label="Armor Class ${r.ac ?? "not set"}"><span aria-hidden="true">\u{1F6E1}</span> ${r.ac ?? "\u2014"}</span>
			${exh}
			${conds ? `<span class="dm-party__conditions-summary">${conds}</span>` : ""}
		</div>
		${bar}
	</div>`;
}

function _getEmptyHtml (model) {
	let title;
	let body;
	if (!model.hasRoster && model.legacyCount > 0) {
		const n = model.legacyCount;
		title = "The Party Tracker has moved to its own page";
		body = `This panel's ${n} character${n === 1 ? " is" : "s are"} imported automatically the first time you open it. Nothing here has been deleted.`;
	} else if (!model.hasRoster) {
		title = "No party yet";
		body = "Build your party in the Party Tracker. It shows up here and stays in sync while both are open.";
	} else if (model.absentCount) {
		title = "Everyone is absent";
		body = "Character details are kept. Mark them present in Party Tracker when they return.";
	} else {
		title = "The party is empty";
		body = "Add characters in the Party Tracker and they appear here.";
	}
	return `<div class="dm-party__ro-empty">
		<div class="ve-bold ve-mb-1">${title}</div>
		<div class="ve-muted ve-mb-2">${body}</div>
		<a class="ve-btn ve-btn-primary ve-btn-sm" href="${PARTY_TRACKER_PAGE}" target="_blank" rel="noopener noreferrer">Open Party Tracker</a>
	</div>`;
}

/**
 * The panel's full inner HTML for a model from `getRosterPanelModel`. All roster text is escaped.
 * @param {object} [opts]
 * @param {Object<string, string>} [opts.conditionColors] Condition name → hex colour (the site's `Parser.CONDITION_TO_COLOR`).
 */
export function getRosterPanelHtml (model, opts = {}) {
	const updated = model.updatedAt ? ` title="Last updated ${esc(new Date(model.updatedAt).toLocaleString())}"` : "";
	const toolbar = `<div class="dm-party__toolbar">
		<span class="dm-party__summary" aria-live="polite"${updated}>${esc(model.summary || "Read-only view")}</span>
		<a class="ve-btn ve-btn-default ve-btn-xs ve-ml-auto" href="${PARTY_TRACKER_PAGE}" target="_blank" rel="noopener noreferrer" title="Edit the party on the Party Tracker page"><span class="glyphicon glyphicon-new-window" aria-hidden="true"></span> Open Party Tracker</a>
	</div>`;

	const body = model.rows.length
		? `<div class="dm-party__body" role="list" aria-label="Party characters (read-only)">${model.rows.map(r => _getRowHtml(r, opts)).join("")}</div>`
		: _getEmptyHtml(model);

	return `${toolbar}${body}`;
}
