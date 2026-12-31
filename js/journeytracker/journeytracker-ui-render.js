// Journey Tracker page — the page chrome (drawer, popover layer), the render loop, focus handling and the keyboard map.
import {R, PACE, MAX_EXTRA, jobsText} from "./journeytracker-engine.js";
import {h} from "./journeytracker-ui-dom.js";
import {PARTY_TRACKER_HREF, e, ui, hooks, party, toast, schedule, reduceMotion, fmt, boardIdx, editable, callModel, callSeg, beatOf, riskTarget, stationIds, actName,
	tokensFor, place, carry, doNext, doUndo, doRiskRoll, closeSpot, advanceSpot, autoCall, stepSpot, peekNext, changeCall, relTime, plain,
	openDrawer, closeDrawer, closePop, wx, pl, HELP_SEEN_KEY, actionLabel, grantActionA, segName} from "./journeytracker-ui-core.js";
import {appEl, renderHeader, renderFlow, renderBanner, renderStealth, renderBoard, renderSupplies, riskChip, disc} from "./journeytracker-ui-board.js";
import {renderDawn, restCard} from "./journeytracker-ui-dawn.js";
import {checkPop, renderSpot, renderNightEvent} from "./journeytracker-ui-spot.js";
import {renderRiskCol} from "./journeytracker-ui-risk.js";
import {renderDayEnd} from "./journeytracker-ui-dayend.js";
import {lookPop} from "./journeytracker-ui-look.js";
import {setupBody, journeysPop} from "./journeytracker-ui-setup.js";
import {GUIDE, HELP_KEYS} from "./journeytracker-ui-copy.js";
import {renderImportOffer, renderImportReport} from "./journeytracker-ui-import.js";

let scrim, drawer, popLayer;
let drawerShown = null;
let renderedEngine = null;
const rootEl = () => document.getElementById("jt-root");
const narrowScreen = matchMedia("(width <= 899px)");

export function hasUnfinishedInput () {
	const root = rootEl();
	return !!(root.querySelector("dialog[open]") || ui.wxDraft || ui.note || ui.nudgeReason || ui.editing || ui.nat
		|| [...root.querySelectorAll("input:not(:disabled, [type=file], [type=checkbox]), textarea:not(:disabled, [readonly])")]
			.some(field => field.value !== field.defaultValue || field.validity.badInput));
}

export function pConfirmHandoff (name, signal) {
	return new Promise(resolve => {
		const back = document.activeElement?.closest("[data-fk]")?.dataset.fk || "journey-btn";
		const keep = h("button", {class: "btn btn--primary", "data-fk": "keep-editing", onclick: () => dialog.close()}, "Keep editing");
		const dialog = h("dialog", {class: "imp handoff", "aria-labelledby": "handoff-h", "aria-describedby": "handoff-d"},
			h("div", {class: "imp__form"},
				h("h2", {class: "imp__h display", id: "handoff-h"}, "Allow another tab to edit?"),
				h("p", {class: "imp__lede", id: "handoff-d"}, "Another tab wants to edit ", h("strong", {}, name || "Untitled journey"), ". This tab will switch to view only and its Undo history will clear."),
				h("div", {class: "imp__btns"}, keep,
					h("button", {class: "btn", "data-fk": "allow-takeover", onclick: () => dialog.close("allow")}, "Allow takeover"))));
		const cancel = () => dialog.close();
		signal.addEventListener("abort", cancel, {once: true});
		dialog.addEventListener("close", () => {
			signal.removeEventListener("abort", cancel);
			dialog.remove();
			const allow = dialog.returnValue === "allow" && !signal.aborted;
			ui.focusNext = allow ? "journey-btn" : back;
			schedule();
			resolve(allow);
		}, {once: true});
		rootEl().append(dialog);
		dialog.showModal();
		keep.focus();
	});
}

function renderAccess () {
	const {phase, message, request, cancel, retry, retrySave} = hooks.access();
	rootEl().dataset.jtRole = phase;
	const labels = {
		editor: "Editing here",
		viewer: "View only",
		requesting: "View only · Waiting for approval",
		unavailable: "View only",
		error: "View only",
		loading: "Opening journey…",
		importing: "Reviewing DM Screen import…",
		releasing: "Finishing edits…",
		stopped: "View only",
	};
	const button = (key, label, action) => h("button", {class: "btn btn--sm", "data-fk": key, onclick: action}, label);
	const failed = e.saveError;
	const text = failed ? `Not saved. ${failed.message} Your draft is in this tab.` : `${labels[phase]}${message ? ` · ${message}` : ""}`;
	return h("div", {class: "top__access"},
		h("span", {id: "jt-status", role: failed ? "alert" : "status", "aria-atomic": "true"}, text),
		phase === "viewer" ? button("takeover", "Take over editing", request) : null,
		phase === "requesting" ? button("cancel-request", "Cancel request", cancel) : null,
		phase === "error" || phase === "unavailable" ? button("retry", "Retry", retry) : null,
		failed && !failed.conflict && phase === "editor" ? button("retry-save", "Retry save", retrySave) : null,
		failed || party.manualStatus().error || party.displayStatus().error ? button("export-draft", "Export draft", hooks.journeys.exportJson) : null);
}

// New controls default to disabled for readers. Keep navigation and explanations on the same board.
const viewControls = new Set([
	"journey-btn", "jr-export", "sync-btn", "open-area", "open-setup", "open-timeline", "theme-btn", "help-btn",
	"drawer-close", "copy-md", "dl-md", "itinerary-btn", "dw-yesterday", "dw-area", "back-active", "pop-done",
	"ledger-toggle", "ledger-day", "evening-toggle", "imp-dismiss", "dawn-setup",
]);
function applyViewOnly () {
	if (e.canEdit()) return;
	for (const region of [appEl(), drawer, popLayer]) {
		for (const el of region.querySelectorAll("button, input, select, textarea")) {
			const fk = el.dataset.fk || "";
			if (viewControls.has(fk) || el.closest(".top__access, .popover--look") || el.matches(".oc__btn, .rail__btn, .rpill[aria-haspopup], [readonly]")) continue;
			if (fk.startsWith("why-") || fk.startsWith("jr-go-") || (fk === "next-btn" && ui.view != null)) continue;
			el.disabled = true;
		}
		for (const el of region.querySelectorAll("[draggable=true]")) el.draggable = false;
	}
	appEl().classList.remove("is-dragging");
}

/* ================================ DRAWERS ================================ */
const todayLog = (s) => s.log.filter(l => l.t === `Day ${s.day}` || l.t.startsWith(`Day ${s.day} ·`)).slice(0, 12);

/* GUIDE items are static, trusted copy with <b>/<kbd> markup — never user text — so innerHTML is safe here. */
function guideSection (sec) {
	let list = null;
	if (sec.items) {
		list = h(sec.list, {class: "about__list"});
		sec.items.forEach(x => { const li = h("li"); li.innerHTML = x; list.append(li); });
	}
	return h("section", {class: "about__sec"}, h("h3", {class: "about__h"}, sec.h),
		sec.body ? sec.body.map(p => { const el = h("p"); el.innerHTML = p; return el; }) : null,
		list);
}

function helpBody () {
	return [
		h("section", {class: "about__sec"}, h("h3", {class: "about__h"}, "Keyboard"),
			h("dl", {class: "keys"}, HELP_KEYS.map(([k, d]) => [h("dt", {}, h("kbd", {class: "kbd"}, k)), h("dd", {}, d)])),
			h("p", {class: "muted"}, "Shortcuts are ignored while you type in a field.")),
		h("section", {class: "about__sec"}, h("h3", {class: "about__h"}, "Three ways to place a hero"),
			h("ol", {class: "about__list"},
				h("li", {}, "Drag a hero onto a job — one in play, or one from “Available jobs”."),
				h("li", {}, "Click a hero (it lights up), then click a job or press its number. The next idle hero is selected for you."),
				h("li", {}, "Click an available job (or “+ Place a hero” on a job in play) and pick from the list."))),
		h("section", {class: "about__sec"}, h("h3", {class: "about__h"}, "What each result does"),
			h("p", {}, "Every job, the campfire, the watch and the spotlight have an ⓘ button. Hover it or Tab to it to see what a crit success, success, fail and crit fail each do, with their Risk changes.")),
		h("section", {class: "about__sec"}, h("h3", {class: "about__h"}, "Two ways to enter a roll"),
			h("p", {}, "In the spotlight, type the total the player called out and press Enter (mark Natural 20 or Natural 1 if it was one), or press Space to let the tracker roll d20 plus that hero's bonus. Advantage and disadvantage are applied for you.")),
		...GUIDE.map(guideSection),
	];
}

/* A finished day's jobs, one line per step (older saves have none). */
function tlJobs (d) {
	const rows = [...d.segments.filter(sg => !sg.dropped && sg.jobs?.length).map(sg => [sg.kind === "rest" ? "Rest stop" : sg.name, sg.jobs]),
		...(d.campJobs?.length ? [["Camp", d.campJobs]] : [])];
	if (!rows.length) return null;
	return h("details", {class: "tl__jobs"}, h("summary", {}, "Who did what"),
		h("ul", {}, rows.map(([name, jobs]) => h("li", {}, h("span", {class: "tl__sn"}, name), " ", jobsText(jobs)))));
}

function openTimelineDay (day, returnFk) {
	openDrawer("timeline", returnFk);
	ui.focusNext = `tl-day-${day}`;
}

function tlFlags (day) {
	// A cached older engine still has the original location-only Timeline.
	const locations = e.archivedEncounterLocations?.(day) ?? day.unresolved?.map(u => u.where);
	return locations?.length ? h("p", {class: "tl__meta tl__locations"}, `⚡ Left flagged: ${locations.join("; ")}`) : null;
}

function timelineBody () {
	const s = e.s;
	const md = e.timelineMarkdown();
	const log = todayLog(s);
	const usedText = (used) => Object.entries(used || {}).map(([k, v]) => `${v} ${k}`).join(", ") || "nothing";
	return [
		h("div", {class: "tl__actions"},
			h("button", {class: "btn btn--primary",
				"data-fk": "copy-md",
				onclick: () => {
					(navigator.clipboard?.writeText(md) || Promise.reject(new Error("no clipboard"))).then(() => toast("Timeline copied as Markdown")).catch(() => { ui.mdFallback = true; schedule(); });
				}}, "Copy as Markdown"),
			h("button", {class: "btn btn--ghost", "data-fk": "dl-md", onclick: () => downloadText(md, `${(s.journeyName || "journey").replace(/[^\w-]+/g, "-")}-timeline.md`, "text/markdown")}, "Download .md")),
		ui.mdFallback ? h("textarea", {class: "input tl__md", readonly: true, rows: "8", "aria-label": "Timeline Markdown — select and copy"}, md) : null,
		h("section", {class: "about__sec"}, h("h3", {class: "about__h"}, `Today so far · Day ${s.day}`),
			h("ul", {class: "tl__log"}, (log.length ? log : [{t: "", text: "Nothing logged yet today."}]).map(l => h("li", {}, h("span", {class: "muted"}, l.t.replace(/^Day \d+ · /, "")), " ", plain(l.text))))),
		s.timeline.length ? null : h("p", {class: "muted"}, "Finished days appear here, newest first."),
		...[...s.timeline].reverse().map(d => h("section", {class: "tl__day inset"},
			h("h3", {class: "tl__dh", "data-fk": `tl-day-${d.day}`, tabindex: "-1"}, `Day ${d.day}`, d.date && d.date !== `Day ${d.day}` ? h("span", {class: "muted"}, ` · ${d.date}`) : null),
			h("ul", {class: "tl__segs"},
				d.segments.map(sg => (sg.dropped ? h("li", {}, h("span", {class: "tl__sn"}, h("s", {}, sg.name)), h("span", {class: "muted"}, "lost to rest stops"), h("span"))
					: sg.kind === "rest" ? h("li", {}, h("span", {class: "tl__sn"}, "⛺ Rest stop"), h("span", {class: "muted"}, "a short pause"), h("span", {class: "muted"}, "no roll"))
						: h("li", {}, h("span", {class: "tl__sn"}, sg.name), h("span", {class: "muted"}, `${PACE[sg.pace]?.label || ""} · ${sg.history?.weather?.label ?? wx(sg.weather).label}`), sg.range ? riskChip({range: sg.range, total: sg.total}) : h("span", {class: "muted"}, "no roll")))),
				d.camp || d.fire ? h("li", {}, h("span", {class: "tl__sn"}, "Camp"), h("span", {class: "muted"}, [d.fire, d.campWeather?.label].filter(Boolean).join(" · ")), d.camp ? riskChip(d.camp) : h("span", {class: "muted"}, "no roll")) : null),
			d.segments.some(sg => !sg.dropped && (!sg.history || sg.history.uncertain)) ? h("p", {class: "tl__meta"}, "Incomplete history · some original checks are unknown.") : null,
			tlJobs(d),
			h("p", {class: "tl__meta muted"}, `Encounters ${d.encounters} · Risk at end ${fmt(d.rmEnd)} · used ${usedText(d.used)}`),
			tlFlags(d),
			d.note ? h("blockquote", {class: "tl__note"}, d.note) : null)),
	];
}

export function downloadText (text, filename, type = "application/json") {
	const url = URL.createObjectURL(new Blob([text], {type}));
	const a = h("a", {href: url, download: filename});
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DRAWER_TITLE = {help: "Shortcuts & help", setup: "Setup", timeline: "Timeline"};
const DRAWER_BODY = {help: helpBody, setup: setupBody, timeline: timelineBody};

function saveNotice ({saving, error}, kind, retry) {
	if (saving) return h("p", {class: "setup__banner", role: "status"}, kind === "manual" ? "Saving manual party… Play still uses the saved list." : "Saving display names… Play still uses the saved names.");
	if (!error) return null;
	return h("div", {class: "banner banner--warn party-change", role: "alert"},
		h("p", {}, error, " Your edits are still in this tab."),
		h("button", {class: "btn btn--sm", "data-fk": `${ui.drawer === "setup" ? "set-" : ""}${kind}-retry`, onclick: retry}, "Retry save"));
}

const saveNotices = () => [
	saveNotice(party.manualStatus(), "manual", party.retryManual),
	saveNotice(party.displayStatus(), "display", party.retryDisplayNames),
].filter(Boolean);

function renderDrawer () {
	const open = !!ui.drawer;
	scrim.classList.toggle("is-open", open);
	drawer.classList.toggle("is-open", open);
	drawer.inert = !open;
	if (!open) { drawerShown = null; return; }
	const body = drawer.querySelector(".drawer__body");
	const keep = drawerShown === ui.drawer && body ? body.scrollTop : 0;
	drawer.replaceChildren(
		h("div", {class: "drawer__head"}, h("h2", {class: "drawer__h", id: "drawer-h"}, DRAWER_TITLE[ui.drawer]),
			h("button", {class: "btn btn--icon btn--ghost", "data-fk": "drawer-close", "aria-label": "Close", onclick: closeDrawer}, "✕")),
		...(ui.drawer === "setup" ? saveNotices() : []),
		h("div", {class: `drawer__body drawer__body--${ui.drawer}`}, (DRAWER_BODY[ui.drawer] || (() => []))()));
	drawer.querySelector(".drawer__body").scrollTop = keep;
	drawerShown = ui.drawer;
}

/* ================================ POPOVERS ================================ */
function supplyPop (P) {
	const it = e.s.supplies.items.find(x => x.id === P.id);
	if (!it) return null;
	const need = e.dailyNeed(it);
	const commit = (v) => { const n = parseInt(v, 10); if (!Number.isNaN(n) && n !== it.count) { e.setSupply(it.id, n); toast(`${it.name}: ${Math.max(0, n)}`, {undo: true}); } };
	return [
		h("h3", {class: "pop__h", id: "pop-h"}, it.name),
		h("div", {class: "pop__row"},
			h("button", {class: "btn btn--icon", "aria-label": `One less ${it.name}`, "data-fk": "sup-minus", onclick: () => e.setSupply(it.id, it.count - 1)}, "−"),
			h("label", {class: "sr-only", for: "sup-in"}, `${it.name} count`),
			h("input", {class: "input input--num",
				id: "sup-in",
				type: "number",
				min: "0",
				value: it.count,
				"data-fk": "sup-in",
				onkeydown: (ev) => { if (ev.key === "Enter") { ev.preventDefault(); commit(ev.target.value); } },
				onchange: (ev) => commit(ev.target.value)}),
			h("button", {class: "btn btn--icon", "aria-label": `One more ${it.name}`, "data-fk": "sup-plus", onclick: () => e.setSupply(it.id, it.count + 1)}, "+"),
			h("span", {class: "muted"}, it.unit)),
		h("p", {class: "muted pop__note"}, `Expedition stock only. Uses ${need} a day${it.heatDoubles ? " (double in Extreme Heat)" : ""} → about ${e.daysLeft(it)} days.`),
		h("button", {class: "btn btn--sm", "data-fk": "pop-done", onclick: closePop}, "Done")];
}

const partyNames = names => names.length ? `${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}` : "empty list";

function partyOptions (choice, inPop = false) {
	const manual = e.s.party.source === "manual" && !choice.paused;
	const {saving, error} = party.manualStatus();
	const canKeep = choice.pending && !choice.paused && !choice.kept;
	const canLink = choice.hasRoster && (manual || choice.pending);
	const choose = (action, text) => h("button", {class: "btn btn--sm",
		"data-fk": `${inPop ? "sync" : "party"}-${action}`,
		disabled: saving || !!error,
		onclick: async ev => {
			const current = e;
			ev.currentTarget.disabled = true;
			const result = await party.decide(choice, action);
			if (current !== e) return;
			if (result.error) {
				ui.partyError = result.error;
				schedule();
				return;
			}
			ui.partyError = null;
			if (action !== "keep") { ui.sel = null; closeSpot(false); }
			ui.pop = null;
			ui.focusNext = inPop ? "sync-btn" : "next-btn";
			toast(action === "keep" ? "Kept the current party" : action === "manual" ? "Using the manual party" : "Using the live party");
		}}, text);
	return [
		canLink ? h("p", {}, h("strong", {}, "Live in this browser: "), partyNames(choice.roster)) : null,
		manual ? null : h("p", {}, h("strong", {}, "Manual party: "), partyNames(choice.manual)),
		h("div", {class: "banner__actions"},
			canKeep ? choose("keep", manual ? "Keep manual party" : "Keep current party") : null,
			canLink ? choose("roster", "Use live party") : null,
			manual ? null : choose("manual", "Use manual party"),
			choice.paused && !inPop ? h("a", {class: "btn btn--sm btn--ghost", href: PARTY_TRACKER_HREF, "data-fk": "party-open-pt", target: "_blank", rel: "noopener"}, "Open Party Tracker") : null),
		ui.partyError ? h("p", {role: "alert"}, ui.partyError) : null,
	];
}

function partyChange (choice) {
	const manual = e.s.party.source === "manual";
	const reason = choice.paused ? "Journey paused." : manual ? "A live party is available." : choice.roster.length ? "Party Tracker has a different party." : "The live party is unavailable.";
	const detail = choice.paused ? manual ? "The saved manual party is missing or has changed. Choose a party to continue."
		: "Journey can’t match the saved party. Restore it in Party Tracker or choose a party to continue."
		: manual ? "Your manual party is still in play."
			: `Still using ${partyNames(e.players.map(p => p.name))}. These stats are no longer live and won’t survive a reload or journey switch.`;
	return h("section", {class: "banner banner--warn party-change", "aria-label": "Party change"},
		h("p", {role: "status"}, h("strong", {}, reason), ` ${detail}`),
		partyOptions(choice));
}

function syncPop () {
	const choice = party.choice();
	if (!choice) return null;
	const roster = e.s.party.source === "roster";
	const info = choice.paused ? "Play is paused until you restore or choose a party."
		: !roster ? "Manual party. Edit heroes in Setup. This list is shared by journeys in this browser."
			: choice.pending ? "Last known party in this tab. Stats are not live. Reloading or switching journeys will pause play if the party is still missing."
				: `Live in this browser. Last read ${relTime(e.s.party.syncedAt)}. Party Tracker shares HP and skill bonuses. Journey applies status to Survival and Stealth only.`;
	return [
		h("h3", {class: "pop__h", id: "pop-h"}, "Journey party"),
		h("p", {class: "pop__note"}, info),
		roster && !choice.pending && e.s.party.notice ? h("p", {class: "pop__note"}, h("strong", {}, "Last change: "), e.s.party.notice) : null,
		partyOptions(choice, true),
		h("div", {class: "pop__row"},
			h("a", {class: "btn btn--sm", href: PARTY_TRACKER_HREF, "data-fk": "open-pt", target: "_blank", rel: "noopener"}, "Open Party Tracker"),
			roster || choice.paused ? null : h("button", {class: "btn btn--sm btn--ghost", "data-fk": "edit-manual", onclick: () => openDrawer("setup", "sync-btn")}, "Edit the party"))];
}

function placePop (P) {
	const i = P.i;
	const toks = e.players.flatMap(p => tokensFor(i, p.id));
	toks.sort((a, b) => (!!a.slot - !!b.slot));
	return [
		h("h3", {class: "pop__h", id: "pop-h"}, `Who goes to ${actName(i, P.act)}?`),
		toks.length ? null : h("p", {class: "pop__note muted"}, e.s.party.source === "roster" ? "No present heroes. Mark characters present in Party Tracker when they return." : "No heroes in the party yet — add some in Setup."),
		h("ul", {class: "pop__list"}, toks.map(t => {
			const p = pl(t.pid);
			const here = t.slot?.activity === P.act;
			const multi = actionLabel(i, t.pid, t.k);
			return h("li", {}, h("button", {class: "pop__pick", "data-fk": `pick-${t.pid}-${t.k}`, disabled: here, onclick: () => { ui.pop = null; place(i, t.pid, t.k, P.act); }},
				disc(p, "sm"),
				h("span", {class: "display"}, p.short), multi ? h("span", {class: "muted"}, multi) : null,
				h("span", {class: "muted pop__where"}, here ? "already here" : t.slot ? `move from ${actName(i, t.slot.activity)}` : "idle")));
		}))];
}

/* Extra actions for one step: a feature, a spell or a DM ruling gives a hero another action here. */
function extraPop (P) {
	const i = P.i;
	if (!e.seg(i) || !editable(i)) return null;
	const kind = e.actionKind(i);
	return [
		h("h3", {class: "pop__h", id: "pop-h"}, `Extra actions · ${segName(i)}`),
		h("p", {class: "pop__note muted"}, "A feature, a spell or your ruling gives a hero another action. Their new token joins the idle heroes; taking one back drops their last job."),
		h("ul", {class: "pop__list xa"}, e.players.map(p => {
			const n = e.actionsAt(i, p.id); const step = e.stepExtra(i, p.id); const stand = e.standingExtra(p.id, kind);
			const fire = i === "camp" && e.s.camp.fire?.by === p.id;
			const why = [stand ? `+${stand} all journey` : null, step ? `+${step} here` : null, fire ? "fire uses one" : null].filter(Boolean).join(" · ");
			return h("li", {class: "xa__row"},
				disc(p, "sm"),
				h("span", {class: "xa__who"}, h("span", {class: "display"}, p.short), why ? h("span", {class: "muted xa__why"}, why) : null),
				h("button", {class: "btn btn--icon btn--sm", "data-fk": `xa-minus-${p.id}`, "aria-label": `One less action for ${p.short}`, disabled: !step, onclick: () => grantActionA(i, p.id, -1)}, "−"),
				h("span", {class: "xa__n num", "aria-live": "polite", "aria-label": `${p.short}: ${n} action${n === 1 ? "" : "s"}`}, `${n} action${n === 1 ? "" : "s"}`),
				h("button", {class: "btn btn--icon btn--sm", "data-fk": `xa-plus-${p.id}`, "aria-label": `One more action for ${p.short}`, disabled: step >= MAX_EXTRA, onclick: () => grantActionA(i, p.id, 1)}, "+"));
		})),
		h("div", {class: "pop__row"},
			h("button", {class: "btn btn--sm", "data-fk": "pop-done", onclick: closePop}, "Done"),
			h("button", {class: "btn btn--sm btn--ghost", "data-fk": "xa-setup", onclick: () => openDrawer("setup", "extra-btn")}, "Every step? Set it in Setup"))];
}

const POP_BODY = {supply: supplyPop, sync: syncPop, look: lookPop, place: placePop, journeys: journeysPop, extra: extraPop, why: checkPop};

function renderPop () {
	popLayer.replaceChildren();
	const P = ui.pop;
	if (!P) return;
	const anchor = appEl().querySelector(`[data-fk="${CSS.escape(P.anchor)}"]`);
	const content = anchor ? POP_BODY[P.type]?.(P) : null;
	if (!content) { ui.pop = null; return; }
	const pop = h("div", {class: `popover popover--${P.type}`, role: "dialog", "aria-labelledby": "pop-h"}, content);
	popLayer.append(pop);
	const r = anchor.getBoundingClientRect();
	const w = pop.offsetWidth; const hgt = pop.offsetHeight;
	const left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
	let top = r.bottom + 6;
	if (top + hgt > innerHeight - 8) top = Math.max(8, r.top - hgt - 6);
	Object.assign(pop.style, {left: `${left}px`, top: `${top}px`});
}

/* ================================ RENDER ================================ */
/* The flow strip is sticky; the Risk column sticks just below it. */
function syncFlowH () {
	const app = appEl();
	const f = app.querySelector(".flow");
	app.style.setProperty("--jt-flow-h", `${f && getComputedStyle(f).position === "sticky" ? f.offsetHeight : 0}px`);
	app.style.setProperty("--jt-assign-h", `${app.querySelector(".assigning")?.offsetHeight || 0}px`);
}
function validateUi () {
	if (ui.view != null) {
		const st = ui.view === "camp" ? e.s.camp.status : e.s.segments[ui.view]?.status;
		if (!st || st === "upcoming" || ui.view === e.activeIndex()) ui.view = null;
	}
	const bi = boardIdx();
	if (ui.sel && (!editable(bi) || e.seg(bi).risk || !e.player(ui.sel.pid))) ui.sel = null;
	if (ui.sel && ui.sel.k >= Math.max(e.jobCapacity(bi, ui.sel.pid), e.slots(bi, ui.sel.pid).length)) ui.sel = null;
	if (ui.spot) {
		const m = callModel(ui.spot);
		if (!m || m.impossible || !editable(m.i) || callSeg(ui.spot) !== bi) { ui.spot = null; ui.flash = null; ui.editing = null; }
	}
	if (ui.editing && ui.editing !== ui.spot) ui.editing = null;
}

function render () {
	const app = appEl();
	if (!app || !e) return;
	const bi0 = ui.lastBi;
	const wasDawn = rootEl().classList.contains("is-dawn");
	const oldRects = new Map();
	app.querySelectorAll("[data-tok]").forEach(el => oldRects.set(el.dataset.tok, el.getBoundingClientRect()));
	const ae = document.activeElement;
	const fkEl = ae?.closest?.("[data-fk]");
	const focus = fkEl ? {fk: fkEl.dataset.fk, value: renderedEngine === e && ae.matches("input, textarea") ? ae.value : null} : null;
	renderedEngine = e;
	const riskScroll = app.querySelector(".riskcol")?.scrollTop || 0;

	validateUi();
	const bi = boardIdx();
	const isCamp = bi === "camp";
	const dawn = e.isDawn;
	const narrow = narrowScreen.matches;
	const dayEnd = !dawn && isCamp && editable("camp") && beatOf("camp") === "dayend";
	const spot = dawn ? null : renderSpot();
	// Focus moves into the explanation and back, so the focused-input restoration below cannot keep this draft.
	if (spot && ui.spot === ui.lastSpotKey && (ui.pop?.type === "why" || popLayer.querySelector(".popover--why"))) {
		const input = spot.querySelector("#spot-in");
		const previous = app.querySelector("#spot-in");
		if (input && previous) input.value = previous.value;
	}
	const compact = !!spot || dayEnd;
	/* Camp is night: a distinct ground, with a firelight glow that follows the fire's state. */
	const fs = e.fireState();
	const night = !dawn && isCamp;
	const root = rootEl();
	root.classList.toggle("is-camp-night", night);
	root.classList.toggle("is-dawn", dawn);
	root.dataset.fire = night ? (fs.lit ? (fs.key === "critSuccess" ? "bright" : fs.key === "fail" ? "dim" : "lit") : "off") : "";
	const choice = party.choice();
	const banner = choice?.pending && !choice.kept ? partyChange(choice) : null;
	const imports = [renderImportOffer(), renderImportReport()].filter(Boolean);
	const content = choice?.paused ? [...imports, banner] : [
		...renderFlow(narrow, narrow && dawn && ui.itineraryOpen ? restCard() : null),
		dawn ? h("div", {class: "layout layout--dawn"}, h("div", {class: "maincol"}, imports, renderDawn(narrow, openTimelineDay)), renderRiskCol()) : h("div", {class: "layout"},
			h("div", {class: "maincol"},
				banner,
				imports,
				renderBanner(bi),
				dayEnd ? renderDayEnd() : null,
				renderNightEvent(),
				renderStealth(bi),
				spot,
				renderBoard(bi, {compact, narrow}),
				renderSupplies()),
			renderRiskCol()),
	];
	const header = renderHeader(narrow);
	header.querySelector(".top__id").append(renderAccess());
	app.replaceChildren(header, ...(ui.drawer === "setup" ? [] : saveNotices()), ...content.filter(Boolean));
	renderDrawer();
	renderPop();
	applyViewOnly();
	const rc = app.querySelector(".riskcol");
	if (rc) rc.scrollTop = riskScroll;
	syncFlowH();
	ui.spotWasOpen = !!spot;
	ui.lastSpotKey = ui.spot;

	/* focus */
	const fk = ui.focusNext;
	ui.focusNext = null;
	let target = null;
	if (fk === "pop-first") target = popLayer.querySelector("input:not(:disabled), select:not(:disabled), button:not(:disabled), a[href], [tabindex='0']");
	else if (fk === "drawer-close") target = drawer.querySelector("[data-fk='drawer-close']");
	else if (fk) target = document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
	if (narrow && ui.sel && target?.matches(".place .token__main")) target = app.querySelector(".assigning button") || target;
	if (target && !target.disabled) {
		target.focus({preventScroll: true});
		if (target.matches("input:not([type='file'])")) target.select?.();
		const spotEl = target.closest(".spot");
		const behavior = reduceMotion ? "auto" : "smooth";
		// The site can scroll the viewport wrapper instead of window. Honor both sticky offsets via scroll-margin.
		if (target.matches(".tl__dh")) {
			target.closest(".tl__day").scrollIntoView({block: "start"});
		} else if (narrow && fk === "itinerary-btn" && ui.itineraryOpen) {
			app.querySelector("#jt-itinerary").scrollIntoView({block: "start"});
		} else if (narrow && fk === "next-btn" && (bi0 !== bi || dawn !== wasDawn)) {
			app.querySelector(".flow__context").scrollIntoView({block: "start"});
		} else if (narrow && target.matches(".token__main, .assigning button")) {
			target.scrollIntoView({block: "start"});
		} else if (narrow && rc?.contains(target)) {
			target.scrollIntoView({block: "center", behavior});
		} else if (spotEl) {
			(spotEl.offsetHeight > innerHeight - app.querySelector(".flow").offsetHeight ? target : spotEl).scrollIntoView({block: "nearest", behavior});
		} else if (rc && rc.contains(target) && !narrow) {
			/* Inside the Risk column: nudge only that column, and only as far as needed, so the big Risk number stays in view. */
			const cr = rc.getBoundingClientRect(); const r = target.getBoundingClientRect();
			if (r.bottom > cr.bottom) rc.scrollBy({top: r.bottom - cr.bottom + 12, behavior});
			else if (r.top < cr.top) rc.scrollBy({top: r.top - cr.top - 12, behavior});
		} else if (!target.closest(".flow")) target.scrollIntoView({block: "nearest", behavior});
	} else if (focus && (document.activeElement === document.body || !document.activeElement?.isConnected)) {
		const el = document.querySelector(`[data-fk="${CSS.escape(focus.fk)}"]`) ??
			(ae.closest(".top__access") ? app.querySelector(".top__access button") || app.querySelector(".top__journey") : null);
		if (el && !el.disabled) {
			el.focus({preventScroll: true});
			if (focus.value != null && el.matches("input, textarea") && el.value !== focus.value && (el.type !== "number" || focus.fk.startsWith("set-p-") || ae.value !== ae.defaultValue)) el.value = focus.value;
		}
	}

	/* token FLIP: tokens that changed station glide into place */
	const now = new Map();
	app.querySelectorAll(".board [data-tok]").forEach(el => {
		const [pid, k] = el.dataset.tok.split(":");
		now.set(el.dataset.tok, e.slots(bi, pid)[+k]?.activity || "idle");
	});
	if (!narrow && !reduceMotion && bi0 === bi && ui.placementsBi === bi) {
		app.querySelectorAll(".board [data-tok]").forEach(el => {
			const tok = el.dataset.tok;
			const before = ui.placements.get(tok);
			if (before == null || before === now.get(tok)) return;
			const o = oldRects.get(tok);
			if (!o) return;
			const n = el.getBoundingClientRect();
			const dx = o.left - n.left; const dy = o.top - n.top;
			if (Math.abs(dx) + Math.abs(dy) < 2) return;
			el.animate([{transform: `translate(${dx}px, ${dy}px) scale(1.04)`}, {transform: "none"}], {duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)"});
		});
	}
	ui.placements = now; ui.placementsBi = bi;

	/* Risk number tick */
	const numEl = app.querySelector(".risk__num");
	const t = riskTarget();
	if (numEl) {
		const to = +numEl.dataset.risk;
		const from = ui.riskShown;
		if (from != null && ui.riskShownT === t && from !== to && !reduceMotion) {
			numEl.classList.add(to > from ? "is-up" : "is-down");
			const t0 = performance.now();
			numEl.textContent = fmt(from);
			const step = (tt) => {
				const p = Math.min(1, (tt - t0) / 260);
				numEl.textContent = fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
				if (p < 1) requestAnimationFrame(step);
				else setTimeout(() => numEl.classList.remove("is-up", "is-down"), 600);
			};
			requestAnimationFrame(step);
		}
		ui.riskShown = to; ui.riskShownT = t;
	}
	/* marker + ghost slide from their previous position */
	app.querySelectorAll("[data-anim]").forEach(el => {
		const k = el.dataset.anim;
		const left = +el.dataset.left; const width = el.dataset.width != null ? +el.dataset.width : null;
		const prev = ui.animPrev[k];
		if (prev && !reduceMotion) {
			el.style.left = `${prev.left}%`;
			if (width != null) el.style.width = `${prev.width}%`;
			void el.offsetWidth;
		}
		el.style.left = `${left}%`;
		if (width != null) el.style.width = `${width}%`;
		ui.animPrev[k] = {left, width};
	});
	ui.justResolved.clear();
	ui.lastBi = bi;
}

/* ================================ KEYBOARD ================================ */
/* Popovers are small non-modal dialogs: Tab cycles inside them; Esc (or a click outside) returns to the opener. */
function trapPopTab (ev) {
	const pop = popLayer.querySelector(".popover");
	if (!pop || !pop.contains(ev.target)) return false;
	const items = [...pop.querySelectorAll("button:not(:disabled), input:not([type='file']), select, textarea, a[href], [tabindex='0'], input[type='file']")]
		.filter(el => !el.disabled && ((el.tabIndex >= 0 && el.offsetParent !== null) || el.matches("input[type='file']")));
	if (!items.length) return false;
	const at = items.indexOf(ev.target);
	const next = ev.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at === items.length - 1 ? 0 : at + 1);
	ev.preventDefault();
	items[next].focus();
	return true;
}

function onKeyDown (ev) {
	if (ev.defaultPrevented) return;
	const tgt = ev.target;
	/* Even when Tab moves focus to browser chrome, a modal must keep live shortcuts paused. */
	if (tgt.closest?.("dialog[open]") || rootEl()?.querySelector("dialog[open]")) return;
	const typing = !!tgt.matches?.("input:not([type='file']), textarea, select, [contenteditable]");
	if (ev.key === "Tab" && ui.pop && trapPopTab(ev)) return;
	if (ev.key === "Escape") {
		if (ui.pop) { closePop(); ev.preventDefault(); return; }
		if (ui.drawer) { closeDrawer(); ev.preventDefault(); return; }
		if (ui.itineraryOpen && !typing) { ui.itineraryOpen = false; ui.focusNext = "itinerary-btn"; schedule(); return; }
		if (ui.sel) { ui.focusNext = `tok-${ui.sel.pid}-${ui.sel.k}`; ui.sel = null; schedule(); return; }
		if (ui.spot) { ev.preventDefault(); closeSpot(); return; }
		if (typing) tgt.blur();
		return;
	}
	if (!typing && ev.key === "?") { ev.preventDefault(); if (ui.drawer === "help") closeDrawer(); else openDrawer("help"); return; }
	if (!e.canEdit() || party.choice()?.paused) return;
	if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "z") {
		if (typing) return;
		ev.preventDefault(); doUndo(); return;
	}
	if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
	if (ui.drawer || ui.pop) return;
	if (ev.shiftKey) return; /* Shift+letters belong to the browser and the site, not to the tracker */
	if (!rootEl()?.contains(tgt) && tgt !== document.body) return;
	const k = ev.key.toLowerCase();
	const onBtn = !!tgt.closest?.("button, a, [role='radio']");
	if (ui.spot) {
		if (ev.key === " " && !onBtn) { ev.preventDefault(); if (ui.flash) advanceSpot(ui.flash.key); else if (!callModel(ui.spot)?.done || ui.editing) autoCall(ui.spot); return; }
		if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); stepSpot(ev.key === "ArrowLeft" ? -1 : 1); return; }
		if (/^[0-9-]$/.test(ev.key) && !ui.sel) {
			const m = callModel(ui.spot);
			ev.preventDefault();
			if (ui.flash && !ui.flash.hold && peekNext(ui.flash.key)) advanceSpot(ui.flash.key);
			else if (m?.done && !ui.editing) changeCall(ui.spot);
			let inp = document.querySelector("[data-fk='spot-input']");
			if (!inp || !inp.isConnected || ui.focusNext) { ui.focusNext = "spot-input"; render(); inp = document.querySelector("[data-fk='spot-input']"); }
			if (inp) { inp.focus(); inp.value = ev.key; }
			return;
		}
	}
	if (k === "r") { ev.preventDefault(); doRiskRoll(); } else if (k === "n") { ev.preventDefault(); doNext(); } else if (k === "c") { ev.preventDefault(); carry(); } else if (k === "z") { ev.preventDefault(); doUndo(); } else if (/^[1-9]$/.test(ev.key)) {
		const bi = boardIdx();
		const id = stationIds(bi)[+ev.key - 1];
		if (!id || !editable(bi)) return;
		ev.preventDefault();
		if (!ui.sel) { toast("Select a hero token first: click it, or press N."); return; }
		place(bi, ui.sel.pid, ui.sel.k, id);
	}
}

/* ================================ INIT ================================ */
/** Build the drawer and popover layer, wire global listeners and draw the first frame. Call once, after the engine is set. */
export function initChrome () {
	const root = rootEl();
	scrim = h("div", {class: "drawer-scrim", onclick: closeDrawer});
	drawer = h("aside", {class: "drawer", role: "dialog", "aria-modal": "false", "aria-labelledby": "drawer-h"});
	drawer.inert = true;
	popLayer = h("div", {class: "poplayer"});
	root.append(scrim, drawer, popLayer);
	root.addEventListener("submit", ev => {
		if (!e.canEdit() && !ev.target.closest("dialog")) { ev.preventDefault(); ev.stopPropagation(); }
	}, true);
	hooks.render = render;

	document.addEventListener("pointerdown", (ev) => {
		if (!ui.pop) return;
		if (ev.target.closest(".popover")) return;
		const anchor = appEl().querySelector(`[data-fk="${CSS.escape(ui.pop.anchor)}"]`);
		if (anchor && anchor.contains(ev.target)) return;
		ui.pop = null; schedule();
	});
	addEventListener("resize", () => { syncFlowH(); if (ui.pop) schedule(); });
	narrowScreen.addEventListener("change", () => { ui.itineraryOpen = false; schedule(); });
	document.addEventListener("keydown", onKeyDown);

	try {
		ui.firstVisit = !localStorage.getItem(HELP_SEEN_KEY);
		if (ui.firstVisit && e.canEdit()) localStorage.setItem(HELP_SEEN_KEY, "1");
	} catch { /* Storage blocked: help is still available on demand. */ }
	render();
	setInterval(() => { if (!ui.pop && !ui.spot && !ui.drawer && !document.activeElement?.matches?.("input, textarea, select")) schedule(); }, 60000);
}

export {R};
