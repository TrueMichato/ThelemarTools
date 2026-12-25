import {h} from "../dom.js";
import {isolateFlowKeys} from "./flow-util.js";

/** Explicit source adjudication only. Nothing here interprets a creature's trait as executable rules. */
export function pAskCockpitMinionRulings (api, requests) {
	return new Promise(resolve => {
		let answer = null;
		const rows = [];
		const dlg = isolateFlowKeys(h("dialog.ewc-dialog.ewc-prompt", {"aria-labelledby": "ewc-minion-title", "data-ewc-minion-review": ""}));
		const finish = value => { answer = value; dlg.close(); };
		dlg.addEventListener("close", () => { dlg.remove(); resolve(answer); });
		dlg.addEventListener("click", evt => { if (evt.target === dlg) finish(null); });
		const content = requests.map(request => {
			const trait = h("select.ewc-input", {"aria-label": `${request.name}: source trait`},
				request.traits.map(it => h("option", {value: it.name}, it.name)));
			const kind = h("select.ewc-input", {"aria-label": `${request.name}: ruling`},
				h("option", {value: ""}, "Choose a ruling"),
				h("option", {value: "standard"}, "Confirm defeat; resolve any trigger manually"),
				h("option", {value: "restore"}, "Restore HP after this reduction to zero"),
				h("option", {value: "actAtZeroUntilOwnTurnEnd"}, "Keep active at 0 HP until its own turn ends"));
			const hp = h("input.ewc-input", {type: "number", min: 1, max: request.maxHp, value: request.maxHp, "aria-label": `${request.name}: restored HP`});
			const conditions = h("input.ewc-input", {type: "text", placeholder: "prone, incapacitated", "aria-label": `${request.name}: conditions to add`});
			rows.push({request, trait, kind, hp, conditions});
			return h("li.ewc-prompt__q", null,
				h("h3", null, `${request.name} · ${request.source}`),
				request.traits.map(it => h("details", null, h("summary", null, it.name), h("div", {html: Renderer.get().render({type: "entries", entries: it.entries || []})}))),
				h("label.ewc-field", null, "Source trait", trait),
				h("label.ewc-field", null, "DM ruling", kind),
				h("label.ewc-field", null, "Restored HP (restoration only)", hp),
				h("label.ewc-field", null, "Conditions to add (comma-separated, optional)", conditions));
		});
		const apply = () => {
			const rulings = {};
			for (const {request, trait, kind, hp, conditions} of rows) {
				if (!kind.value) { kind.focus(); return; }
				if (kind.value === "restore" && (!Number.isSafeInteger(hp.valueAsNumber) || hp.valueAsNumber < 1 || hp.valueAsNumber > request.maxHp)) { hp.focus(); return; }
				rulings[request.id] = {kind: kind.value,
					traitName: trait.value,
					...kind.value === "restore" ? {hp: hp.valueAsNumber} : {},
					conditions: conditions.value.split(",").map(it => it.trim()).filter(Boolean)};
			}
			finish(rulings);
		};
		dlg.append(
			h("div.ewc-dialog__head", null, h("h2.ewc-dialog__title", {id: "ewc-minion-title"}, "Review minion source traits")),
			h("p.ewc-prompt__sub", null, "Nothing has been applied. Confirm body integrity, prior uses, damage exceptions and triggered effects from the source. Revival eligibility and condition expiry remain manual."),
			h("ol.ewc-prompt__qs", null, content),
			h("div.ewc-prompt__foot", null,
				h("button.ewc-btn", {type: "button", onclick: () => finish(null)}, "Cancel"),
				h("button.ewc-btn.ewc-btn--primary", {type: "button", onclick: apply}, "Apply ruling and damage")));
		api.getRegion("layer").append(dlg);
		dlg.showModal();
		rows[0]?.kind.focus();
	});
}
