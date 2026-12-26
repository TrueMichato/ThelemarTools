// Journey Tracker page — the Setup drawer (area, weather, manual party) and the Journeys popover.
// Every field commits on `change` (blur / Enter) through an undoable engine setter, so typing never re-renders
// mid-word; the render loop restores focus by `data-fk`, so each field carries a unique one.
import {R, PACE, SKILL_LABEL, MAX_EXTRA} from "./journeytracker-engine.js";
import {h} from "./journeytracker-ui-dom.js";
import {PARTY_TRACKER_HREF, e, ui, toast, schedule, party, hooks, wx, closePop, setStandingExtraA} from "./journeytracker-ui-core.js";

const num = (v, d = 0) => { const n = parseInt(v, 10); return Number.isNaN(n) ? d : n; };
const field = (label, id, input, hint = null) => h("div", {class: "field"},
	h("label", {class: "field__label", for: id}, label), input, hint ? h("p", {class: "field__hint muted"}, hint) : null);
const sec = (title, ...kids) => h("section", {class: "about__sec setup__sec"}, h("h3", {class: "about__h"}, title), ...kids);

/* ================================ AREA ================================ */
function areaSection () {
	const a = e.s.area;
	const rr = a.riskRanges;
	const names = a.segmentNames;
	const setNames = (list) => e.setArea({segmentNames: list});
	return sec("Area",
		h("div", {class: "setup__grid"},
			field("Name", "set-area-name", h("input", {class: "input",
				id: "set-area-name",
				"data-fk": "set-area-name",
				value: a.name || "",
				placeholder: "e.g. The Greywood",
				onchange: (ev) => e.setArea({name: ev.target.value})})),
			field("Base DC", "set-area-dc", h("input", {class: "input input--num",
				id: "set-area-dc",
				"data-fk": "set-area-dc",
				type: "number",
				min: "1",
				max: "30",
				value: a.baseDc,
				"aria-describedby": "set-area-dc-hint",
				onchange: (ev) => e.setArea({baseDc: num(ev.target.value, a.baseDc)})})),
			h("p", {class: "field__hint muted setup__span", id: "set-area-dc-hint"}, "Base DC: every travel check starts here; pace and weather add to it.")),
		h("div", {class: "field"},
			h("p", {class: "field__label", id: "set-segs-lbl"}, "Travel segments"),
			h("ol", {class: "setup__segs", "aria-labelledby": "set-segs-lbl"}, names.map((n, i) => h("li", {},
				h("label", {class: "sr-only", for: `set-seg-${i}`}, `Segment ${i + 1} name`),
				h("input", {class: "input",
					id: `set-seg-${i}`,
					"data-fk": `set-seg-${i}`,
					value: n,
					onchange: (ev) => setNames(names.map((x, j) => (j === i ? ev.target.value : x)))}),
				names.length > 1 ? h("button", {class: "btn btn--icon btn--ghost", "data-fk": `set-seg-del-${i}`, "aria-label": `Remove ${n}`, onclick: () => setNames(names.filter((_, j) => j !== i))}, "✕") : null))),
			names.length < 6 ? h("button", {class: "btn btn--sm", "data-fk": "set-seg-add", onclick: () => { setNames([...names, `Segment ${names.length + 1}`]); ui.focusNext = `set-seg-${names.length}`; }}, "+ Add a segment") : null,
			h("p", {class: "field__hint muted"}, "Renames today's segments that haven't started; a different count applies from the next day.")),
		h("div", {class: "field"},
			h("p", {class: "field__label", id: "set-rr-lbl"}, "Risk ranges (d12 + Risk)"),
			h("div", {class: "setup__rr", role: "group", "aria-labelledby": "set-rr-lbl"},
				h("span", {class: "chip tone-safe"}, "○ Quiet"), h("span", {class: "num muted"}, `≤ ${rr.mild.min - 1}`),
				...[["mild", "◔ Mild", "mild"], ["moderate", "◑ Moderate", "warning"], ["intense", "● Intense", "danger"]].map(([k, label, tone]) => [
					h("label", {class: `chip tone-${tone}`, for: `set-rr-${k}`}, label),
					h("span", {class: "setup__rrin"}, "from ", h("input", {class: "input input--num input--xs",
						id: `set-rr-${k}`,
						"data-fk": `set-rr-${k}`,
						type: "number",
						min: "1",
						max: "40",
						value: rr[k].min,
						onchange: (ev) => e.setArea({riskRanges: {[k]: {min: num(ev.target.value, rr[k].min)}}})}))]))));
}

/* ================================ WEATHER ================================ */
function weatherSection () {
	const a = e.s.area;
	const types = e.weatherTypes();
	const rows = e.weatherTable().map(r => ({...r}));
	const tot = rows.reduce((s, r) => s + r.weight, 0) || 1;
	const commit = (next) => e.setWeatherTable(next);
	const unused = Object.keys(types).filter(k => !rows.some(r => r.weatherKey === k));
	return sec("Weather",
		field("Environment", "set-wx-preset", h("select", {class: "select", id: "set-wx-preset", "data-fk": "set-wx-preset", onchange: (ev) => e.setWeatherPreset(ev.target.value)},
			Object.entries(R.WEATHER_TABLE_PRESETS).map(([k, p]) => h("option", {value: k, selected: !a.weatherTable && k === a.weatherTablePreset}, p.label)),
			a.weatherTable ? h("option", {value: "", selected: true, disabled: true}, "Custom table") : null),
		a.weatherTable ? "Your own table. Picking an environment replaces it." : "The table 🎲 rolls from. Change a weight below to make it your own."),
		h("table", {class: "setup__wxt"},
			h("caption", {class: "sr-only"}, "Weather table: chance of each weather"),
			h("thead", {}, h("tr", {}, h("th", {scope: "col"}, "Weather"), h("th", {scope: "col"}, "Weight"), h("th", {scope: "col"}, "Chance"), h("th", {scope: "col"}, h("span", {class: "sr-only"}, "Remove")))),
			h("tbody", {}, rows.map((r, i) => h("tr", {},
				h("td", {}, `${wx(r.weatherKey).icon} ${wx(r.weatherKey).label}`),
				h("td", {}, h("input", {class: "input input--num input--xs",
					type: "number",
					min: "0",
					max: "99",
					value: r.weight,
					"data-fk": `set-wxw-${r.weatherKey}`,
					"aria-label": `Weight for ${wx(r.weatherKey).label}`,
					onchange: (ev) => commit(rows.map((x, j) => (j === i ? {...x, weight: num(ev.target.value, x.weight)} : x)))})),
				h("td", {class: "num muted"}, `${Math.round(r.weight / tot * 100)}%`),
				h("td", {}, rows.length > 1 ? h("button", {class: "btn btn--icon btn--ghost",
					"data-fk": `set-wxdel-${r.weatherKey}`,
					"aria-label": `Remove ${wx(r.weatherKey).label} from the table`,
					onclick: () => commit(rows.filter((_, j) => j !== i))}, "✕") : null))))),
		unused.length ? h("div", {class: "setup__row"},
			h("label", {class: "sr-only", for: "set-wx-add"}, "Add weather to the table"),
			h("select", {class: "select select--sm", id: "set-wx-add", "data-fk": "set-wx-add"}, unused.map(k => h("option", {value: k}, `${types[k].icon} ${types[k].label}`))),
			h("button", {class: "btn btn--sm",
				"data-fk": "set-wx-addbtn",
				onclick: () => {
					const k = document.getElementById("set-wx-add")?.value;
					if (k) commit([...rows, {weatherKey: k, weight: 1}]);
				}}, "+ Add to table")) : null,
		customWeather());
}

function customWeather () {
	const list = e.s.customWeather;
	const d = ui.wxDraft || null;
	const blank = () => ({label: "", icon: "", template: "", intensity: "", dcMod: 0, rmMod: 0, paceRestrict: "", effects: ""});
	const template = d?.template ? R.WEATHER_PRESETS[d.template] : null;
	const save = () => {
		const def = {...d, effects: String(d.effects || "").split(/\n|;/)};
		const key = e.saveCustomWeather(def);
		if (!key) { ui.wxErr = "Give the weather a name."; ui.focusNext = "set-cw-label"; schedule(); return; }
		toast(`Weather type saved: ${def.label.trim()}`, {undo: true});
		ui.wxDraft = null; ui.wxErr = null; ui.focusNext = "set-cw-new";
	};
	return h("div", {class: "field setup__cw"},
		h("p", {class: "field__label"}, "Your weather types"),
		list.length ? h("ul", {class: "plain-list setup__cwl"}, list.map(w => h("li", {},
			h("span", {}, R.weatherLabel(wx(w.key))),
			h("span", {class: "muted"}, w.template ? `Uses ${R.WEATHER_PRESETS[w.template]?.label} rules` : "No rules template"),
			h("span", {class: "setup__cwbtns"},
				h("button", {class: "btn btn--sm btn--ghost", "data-fk": `set-cw-edit-${w.key}`, onclick: () => { ui.wxDraft = {...w, paceRestrict: w.paceRestrict || "", effects: (w.effects || []).join("\n")}; ui.focusNext = "set-cw-label"; schedule(); }}, "Edit"),
				h("button", {class: "btn btn--sm btn--ghost", "data-fk": `set-cw-del-${w.key}`, onclick: () => { e.removeCustomWeather(w.key); toast(`Removed ${w.label}`, {undo: true}); }}, "Remove"))))) : null,
		d ? h("div", {class: "setup__form inset", role: "group", "aria-label": d.key ? `Edit ${d.label}` : "New weather type"},
			h("div", {class: "setup__grid"},
				field("Rules template", "set-cw-template", h("select", {class: "select",
					id: "set-cw-template",
					"data-fk": "set-cw-template",
					onchange: (ev) => {
						d.template = ev.target.value;
						if (!d.label) d.label = R.WEATHER_PRESETS[d.template]?.label || "";
						ui.focusNext = "set-cw-template";
						schedule();
					}},
				h("option", {value: "", selected: !template}, "None — start from scratch"),
				Object.entries(R.WEATHER_PRESETS).map(([k, w]) => h("option", {value: k, selected: k === d.template}, R.weatherLabel(w)))),
				"Copies check modifiers, pace limits, Risk triggers and hazards."),
				field("Intensity", "set-cw-intensity", h("select", {class: "select", id: "set-cw-intensity", "data-fk": "set-cw-intensity", onchange: (ev) => { d.intensity = ev.target.value; }},
					h("option", {value: "", selected: !d.intensity}, template ? `Same as template (${template.intensity})` : "Not set"),
					R.WEATHER_INTENSITIES.map(level => h("option", {value: level, selected: d.intensity === level}, level)))),
				field("Name", "set-cw-label", h("input", {class: "input", id: "set-cw-label", "data-fk": "set-cw-label", value: d.label, "aria-invalid": ui.wxErr ? "true" : null, oninput: (ev) => { d.label = ev.target.value; }})),
				field("Icon", "set-cw-icon", h("input", {class: "input input--xs", id: "set-cw-icon", "data-fk": "set-cw-icon", value: d.icon, maxlength: "4", placeholder: template?.icon || "❓", oninput: (ev) => { d.icon = ev.target.value; }})),
				field("Additional DC change", "set-cw-dc", h("input", {class: "input input--num input--xs", id: "set-cw-dc", "data-fk": "set-cw-dc", type: "number", min: "-10", max: "10", value: d.dcMod, oninput: (ev) => { d.dcMod = num(ev.target.value); }})),
				field("Suggested Risk adjustment", "set-cw-rm", h("input", {class: "input input--num input--xs", id: "set-cw-rm", "data-fk": "set-cw-rm", type: "number", min: "-5", max: "5", value: d.rmMod || 0, oninput: (ev) => { d.rmMod = num(ev.target.value); }}), "A reminder only. The template’s Risk triggers still apply automatically."),
				field("Pace", "set-cw-pace", h("select", {class: "select", id: "set-cw-pace", "data-fk": "set-cw-pace", onchange: (ev) => { d.paceRestrict = ev.target.value; }},
					h("option", {value: "", selected: !d.paceRestrict}, "No additional restriction"),
					R.PACE_OPTIONS.filter(p => !template || R.weatherPace(template, p.id) === p.id).map(p => h("option", {value: p.id, selected: d.paceRestrict === p.id}, `Forces ${p.label}`))))),
			template ? h("p", {class: "field__hint muted"}, R.weatherDetails(template).join(" · ") || "The template has no mechanical effects.") : null,
			field("Effects (one per line)", "set-cw-fx", h("textarea", {class: "input", id: "set-cw-fx", "data-fk": "set-cw-fx", rows: "2", oninput: (ev) => { d.effects = ev.target.value; }}, d.effects)),
			ui.wxErr ? h("p", {class: "field__err", role: "alert"}, ui.wxErr) : null,
			h("div", {class: "setup__row"},
				h("button", {class: "btn btn--primary btn--sm", "data-fk": "set-cw-save", onclick: save}, d.key ? "Save changes" : "Add weather type"),
				h("button", {class: "btn btn--sm btn--ghost", "data-fk": "set-cw-cancel", onclick: () => { ui.wxDraft = null; ui.wxErr = null; ui.focusNext = "set-cw-new"; schedule(); }}, "Cancel")))
			: h("button", {class: "btn btn--sm", "data-fk": "set-cw-new", onclick: () => { ui.wxDraft = blank(); ui.focusNext = "set-cw-label"; schedule(); }}, "+ New weather type"));
}

/* ================================ PARTY (manual) ================================ */
const SKILLS = Object.keys(R.SKILL_TO_ABILITY).filter(k => SKILL_LABEL[k]);
function displayNameField (p) {
	const id = `set-p-display-${p.id}`;
	return field(`Display name for ${p.name}`, id, h("input", {class: "input",
		id,
		"data-fk": id,
		value: party.displayNameFor(p.id),
		placeholder: "Use the default name",
		onchange: (ev) => party.setDisplayName(p.id, ev.target.value)}));
}
function partySection () {
	const st = party.status();
	if (st.source === "roster") {
		return sec("Party",
			h("p", {}, party.choice()?.pending ? "Using the last known party in this tab. Its stats are no longer live." : "Party Tracker is live in this browser. Changes apply from the next roll."),
			h("a", {href: PARTY_TRACKER_HREF, class: "linkish", "data-fk": "setup-open-pt", target: "_blank", rel: "noopener"}, "Open Party Tracker"),
			h("p", {class: "muted"}, "Display names only change what you see in Journey Tracker."),
			h("div", {class: "setup__grid"}, e.players.map(displayNameField)));
	}
	const list = party.manualList();
	const upd = (i, patch) => party.setManual(party.manualList().map(p => (p.id === list[i].id ? {...p, ...patch} : p)));
	return sec("Party",
		h("p", {class: "setup__banner"}, "Manual party shared by journeys in this browser. ", h("a", {href: PARTY_TRACKER_HREF, class: "linkish", "data-fk": "setup-open-pt", target: "_blank", rel: "noopener"}, "Open Party Tracker")),
		list.length ? h("ul", {class: "setup__party"}, list.map((p, i) => h("li", {class: "setup__hero inset"},
			h("div", {class: "setup__grid setup__grid--hero"},
				field("Name", `set-p-name-${p.id}`, h("input", {class: "input", id: `set-p-name-${p.id}`, "data-fk": `set-p-name-${p.id}`, value: p.name, onchange: (ev) => upd(i, {name: ev.target.value.trim() || p.name})})),
				field("Level", `set-p-lvl-${p.id}`, h("input", {class: "input input--num input--xs",
					id: `set-p-lvl-${p.id}`,
					"data-fk": `set-p-lvl-${p.id}`,
					type: "number",
					min: "1",
					max: "20",
					value: p.level,
					onchange: (ev) => upd(i, {level: Math.max(1, Math.min(20, num(ev.target.value, p.level)))})})),
				field("Road actions", `set-p-act-${p.id}`, h("input", {class: "input input--num input--xs",
					id: `set-p-act-${p.id}`,
					"data-fk": `set-p-act-${p.id}`,
					type: "number",
					min: "1",
					max: "4",
					value: p.journeyActions,
					onchange: (ev) => upd(i, {journeyActions: Math.max(1, Math.min(4, num(ev.target.value, p.journeyActions)))})})),
				h("button", {class: "btn btn--sm btn--ghost setup__del",
					"data-fk": `set-p-del-${p.id}`,
					"aria-label": `Remove ${p.name}`,
					onclick: async () => {
						const current = e;
						ui.focusNext = "set-p-add";
						const result = await party.setManual(party.manualList().filter(hero => hero.id !== p.id));
						if (result.applied && current === e) toast(`Removed ${p.name}`);
					}}, "Remove")),
			displayNameField(p),
			h("details", {class: "setup__skills", open: ui.skillsOpen === p.id, ontoggle: (ev) => { ui.skillsOpen = ev.target.open ? p.id : (ui.skillsOpen === p.id ? null : ui.skillsOpen); }},
				h("summary", {}, "Skill bonuses & proficiency", h("span", {class: "muted"}, ` · ${Object.keys(p.skillBonuses || {}).length || "none"} set`)),
				h("p", {class: "muted setup__tierhint"}, "Proficiency only decides what a hero adds when they help (+2 none · +4 proficient · +6 expertise); it never changes the bonus."),
				h("div", {class: "setup__skillgrid"}, SKILLS.map(k => h("label", {class: "setup__skill"},
					h("span", {}, SKILL_LABEL[k]),
					h("input", {class: "input input--num input--xs",
						type: "number",
						min: "-5",
						max: "30",
						"data-fk": `set-p-sk-${p.id}-${k}`,
						value: p.skillBonuses?.[k] ?? "",
						placeholder: "+0",
						onchange: (ev) => {
							const sb = {...(p.skillBonuses || {})};
							if (ev.target.value === "") delete sb[k]; else sb[k] = num(ev.target.value);
							upd(i, {skillBonuses: sb});
						}}),
					h("select", {class: "select select--sm",
						"data-fk": `set-p-tier-${p.id}-${k}`,
						"aria-label": `${p.name}'s proficiency in ${SKILL_LABEL[k]}`,
						onchange: (ev) => {
							const st = {...(p.skillTiers || {})};
							const v = Number(ev.target.value);
							if (v) st[k] = v; else delete st[k];
							upd(i, {skillTiers: st});
						}}, R.ASSIST_TIER_LABEL.map((_, t) => h("option", {value: String(t), selected: (p.skillTiers?.[k] || 0) === t}, ["—", "Prof.", "Exp."][t])))))))))) : h("p", {class: "muted"}, "No heroes yet."),
		h("button", {class: "btn btn--sm",
			"data-fk": "set-p-add",
			onclick: () => {
				const id = party.newManualId();
				const draft = party.manualList();
				party.setManual([...draft, {id, name: `Hero ${draft.length + 1}`, level: 1, journeyActions: 1, skillBonuses: {}}]);
				ui.focusNext = `set-p-name-${id}`;
			}}, "+ Add a hero"));
}

/* Standing extra actions: on every travel segment, or at every camp and rest stop, for the whole journey. */
function extraSection () {
	if (!e.players.length) return null;
	const input = (p, kind, label) => {
		const id = `set-x-${kind === "journey" ? "j" : "c"}-${p.id}`;
		return h("label", {class: "setup__xa", for: id}, h("span", {class: "muted"}, label),
			h("input", {class: "input input--num input--xs",
				id,
				"data-fk": id,
				type: "number",
				min: "0",
				max: String(MAX_EXTRA),
				value: e.standingExtra(p.id, kind),
				"aria-label": `${p.name}: extra ${kind === "journey" ? "road" : "camp and rest-stop"} actions for the whole journey`,
				onchange: (ev) => setStandingExtraA(p.id, kind, num(ev.target.value))}));
	};
	return sec("Extra actions",
		h("p", {class: "muted"}, "For a feature or spell that lasts the whole journey. For one step only, use ＋ Extra action on the board. Lowering a number drops jobs that no longer fit on steps not yet rolled."),
		h("ul", {class: "setup__xalist"}, e.players.map(p => h("li", {class: "setup__xarow"},
			h("span", {class: "display setup__xaname"}, p.short),
			h("span", {class: "muted setup__xabase"}, `${p.journeyActions || 1} on the road`),
			input(p, "journey", "+ road"),
			input(p, "camp", "+ camp")))));
}

export function setupBody () {
	return [areaSection(), weatherSection(), partySection(), extraSection()];
}

/* ================================ JOURNEYS popover ================================ */
export function journeysPop () {
	const J = hooks.journeys;
	if (!J) return [h("p", {}, "Loading…")];
	const list = J.list();
	const cur = J.current();
	const act = (p, fk) => { closePop(); Promise.resolve(p).then(() => { if (fk) ui.focusNext = fk; schedule(); }).catch(err => toast(err?.message || String(err))); };
	return [
		h("h3", {class: "pop__h", id: "pop-h"}, "Journeys"),
		h("div", {class: "field"},
			h("label", {class: "field__label", for: "jr-name"}, "This journey's name"),
			h("input", {class: "input",
				id: "jr-name",
				"data-fk": "jr-name",
				value: e.s.journeyName || "",
				placeholder: "Untitled journey",
				onkeydown: (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.target.blur(); } },
				onchange: (ev) => J.rename(ev.target.value)})),
		list.length > 1 ? h("ul", {class: "pop__list jr__list", "aria-label": "Switch journey"}, list.map(j => h("li", {class: "jr__item"},
			h("button", {class: "pop__pick", "data-fk": `jr-go-${j.id}`, "aria-current": j.id === cur ? "true" : null, disabled: j.id === cur, onclick: () => act(J.pSwitch(j.id), "journey-btn")},
				h("span", {class: "display"}, j.name || "Untitled journey"), h("span", {class: "muted pop__where"}, j.id === cur ? "open now" : "switch")),
			j.id !== cur ? h("button", {class: "btn btn--icon btn--ghost",
				"data-fk": `jr-del-${j.id}`,
				"aria-label": `Delete ${j.name || "Untitled journey"}`,
				onclick: () => { if (confirm(`Delete “${j.name || "Untitled journey"}”? This can't be undone.`)) act(J.pDelete(j.id), "journey-btn"); }}, "🗑") : null))) : null,
		h("div", {class: "pop__row jr__btns"},
			h("button", {class: "btn btn--sm", "data-fk": "jr-new", onclick: () => act(J.pNew(), "jr-name")}, "+ New journey"),
			h("button", {class: "btn btn--sm btn--ghost", "data-fk": "jr-export", onclick: () => { J.exportJson(); closePop(); }}, "Export"),
			h("label", {class: "btn btn--sm btn--ghost", "data-fk": "jr-import"}, "Import…",
				h("input", {type: "file",
					accept: "application/json,.json",
					class: "sr-only",
					onchange: (ev) => {
						const f = ev.target.files?.[0];
						if (f) act(J.pImport(f), "journey-btn");
					}}))),
		J.pImportDmScreen ? h("button", {class: "btn btn--sm btn--ghost jr__dm", "data-fk": "jr-dm-import", onclick: () => act(J.pImportDmScreen(), "journey-btn")}, "Import from DM Screen…") : null,
		h("p", {class: "pop__note muted"}, "Journeys are saved in this browser. Export one to keep a copy or move it to another device. Importing from the DM Screen only reads it, and skips journeys already brought over.")];
}
