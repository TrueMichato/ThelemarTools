import {h} from "./partytracker-dom.js";

const conditions = list => list.map(c => c.source ? `${c.name} (${c.source})` : c.name).join(", ") || "None";

function comparison (live, file) {
	const row = (label, a, b) => h("tr", {class: a !== b ? "is-changed" : null},
		h("th", {scope: "row"}, label), h("td", {}, a), h("td", {}, b));
	return h("table", {"aria-label": "Combat comparison"},
		h("thead", {}, h("tr", {}, h("th", {scope: "col"}, "Combat"), h("th", {scope: "col"}, "Party now"), h("th", {scope: "col"}, "File"))),
		h("tbody", {},
			row("Current HP", live.hp.current, file.hp.current),
			row("Max HP", live.hp.max, file.hp.max),
			row("Temp HP", live.hp.temp, file.hp.temp),
			row("Exhaustion", live.exhaustionLevel, file.exhaustionLevel),
			row("Conditions", conditions(live.conditions), conditions(file.conditions))));
}

/** One decision for both identity and combat. Native modality keeps focus above Settings and the edit drawer. */
export function chooseReimport ({root, match, signal}) {
	const {name, player, live, file, matchedBy, canUpdate, isEstimate, hasConflict, fileName, fileSheetId, characterSheetId} = match;
	const byName = matchedBy === "name";
	const member = `${name || "Unnamed"}${player ? ` (${player})` : ""}`;
	const intro = [];
	if (byName) {
		intro.push("Only the name matches.");
		if (canUpdate && fileSheetId) intro.push("Updating links this sheet to the existing character.");
		if (canUpdate && characterSheetId) intro.push("Updating keeps the existing sheet link.");
	} else if (fileName !== name) intro.push(`The sheet now names this character ${fileName || "Unnamed"}.`);
	if (!canUpdate) intro.push("The sheet could only be estimated. It can’t replace this character.");
	else {
		if (isEstimate) intro.push("The new build is an estimate.");
		intro.push("Updates use the file’s max HP and keep your notes, adjustments and death saves.");
	}

	return new Promise(resolve => {
		let choice = byName ? "add" : "keep";
		const option = (value, title, hint) => h("label", {class: "dlg__opt"},
			h("input", {type: "radio",
				name: "import",
				value,
				"data-fk": `import-${value}`,
				checked: choice === value,
				autofocus: choice === value,
				onchange: () => { choice = value; sync(); }}),
			h("span", {class: "dlg__opt-t"}, h("b", {}, title), hint && h("small", {}, hint)));
		const reduce = h("input", {type: "checkbox", "data-fk": "import-reduce", onchange: () => { apply.disabled = !reduce.checked; }});
		const warning = h("span");
		const resolution = h("label", {class: "pt-reimport__resolve"}, reduce, warning);
		const apply = h("button", {type: "submit", class: "btn btn--primary", "data-fk": "import-apply"});
		const cancel = h("button", {type: "button", class: "btn btn--ghost", "data-fk": "import-cancel", onclick: () => finish(null)}, "Cancel");
		const sync = () => {
			const current = choice === "keep" ? live.hp.current : file.hp.current;
			const max = file.hp.max;
			resolution.hidden = current <= max;
			reduce.checked = false;
			apply.disabled = !resolution.hidden;
			warning.textContent = choice === "keep"
				? `Lower current HP from ${current} to ${max} to fit the new maximum.`
				: `Use ${max} HP instead of the file’s ${current} HP to fit the new maximum.`;
			apply.textContent = choice === "add" ? "Add as new" : "Update character";
		};
		const submit = evt => {
			evt.preventDefault();
			if (!apply.disabled) finish({choice, reduceHp: reduce.checked});
		};
		const form = h("form", {class: "dlg", onsubmit: submit},
			h("div", {class: "dlg__head"}, h("h2", {id: "pt-import-title"}, byName ? `Same character as ${member}?` : `Update ${member}?`)),
			h("div", {class: "dlg__list"},
				h("p", {id: "pt-import-intro"}, intro.join(" ")),
				comparison(live, file),
				byName && option("add", "Add as new", "Leave the existing character unchanged."),
				canUpdate && option("keep", "Update build, keep current combat", byName ? null : "Recommended for a session in progress."),
				canUpdate && hasConflict && option("replace", "Replace from file", "Use the file’s HP, exhaustion and conditions.")),
			resolution,
			h("div", {class: "dlg__foot"}, cancel, apply));
		const dialog = h("dialog", {class: "dlg-scrim pt-reimport",
			"aria-labelledby": "pt-import-title",
			"aria-describedby": "pt-import-intro",
			oncancel: evt => { evt.preventDefault(); finish(null); }}, form);
		const abort = () => finish(null);
		const finish = result => {
			signal.removeEventListener("abort", abort);
			dialog.close();
			dialog.remove();
			resolve(result);
		};
		sync();
		root.append(dialog);
		dialog.showModal();
		signal.addEventListener("abort", abort, {once: true});
	});
}
