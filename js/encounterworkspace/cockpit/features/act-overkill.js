import {cloneEncounterState} from "../../encounterworkspace-state.js";
import {ENCOUNTER_DAMAGE_TYPES, ENCOUNTER_DAMAGE_SOURCES} from "../../encounterworkspace-damage.js";
import {getEncounterRolledAmount} from "../../encounterworkspace-massroll.js";
import {h} from "../dom.js";
import {applyCockpitOverkillToDraft, getCockpitOverkillIneligibleReason} from "./act-overkill-model.js";

const SOURCE_LABELS = {unspecified: "Unspecified", nonmagicalAttack: "Nonmagical", magicalAttack: "Magical", other: "Other"};

export function createCockpitOverkillTab (api) {
	let form;
	let review = null;
	let status = null;
	let busy = false;
	let applied = false;
	let sequence = 0;
	const amounts = new Map();
	const reset = () => {
		form = {initialId: "",
			extraIds: [],
			weaponKind: "melee",
			range: "5",
			confirmedHit: false,
			opportunity: true,
			geometryConfirmed: false,
			components: [{id: `part${++sequence}`, text: "", damageType: "slashing", source: "nonmagicalAttack"}]};
		amounts.clear();
		review = null;
		status = null;
		applied = false;
	};
	reset();
	const redraw = () => api.render();
	const change = fn => {
		if (busy || applied) return;
		fn();
		review = null;
		status = null;
		applied = false;
		redraw();
	};
	const getRequest = () => ({
		initialId: form.initialId,
		extraIds: [...form.extraIds],
		weaponKind: form.weaponKind,
		range: Number(form.range),
		confirmedHit: form.confirmedHit,
		opportunity: form.opportunity,
		geometryConfirmed: form.geometryConfirmed,
		components: form.components.map(part => {
			if (!amounts.has(part.id)) {
				const value = /^\d+$/.test(part.text.trim()) ? Number(part.text) : part.text;
				amounts.set(part.id, getEncounterRolledAmount(value).amount);
			}
			return {amount: amounts.get(part.id), damageType: part.damageType, source: part.source};
		}),
	});
	const runReview = () => {
		try {
			const captured = api.getState();
			const same = review?.state === captured && JSON.stringify(review.settings) === JSON.stringify(api.getSettings());
			const args = {...getRequest(),
				expectedState: captured,
				expectedSettings: api.getSettings(),
				decisions: same ? review.args.decisions : {},
				allocations: same ? review.args.allocations : {},
				conventions: same ? review.args.conventions : {},
				traitRulings: same ? review.args.traitRulings : {},
				rulingContext: same ? review.args.rulingContext : null};
			review = {state: captured, settings: args.expectedSettings, args, unresolved: [], receipt: null};
			try {
				review.receipt = applyCockpitOverkillToDraft(cloneEncounterState(captured), {...args, settings: args.expectedSettings}).receipt;
				status = {text: "Reviewed. Apply saves the whole attack in one step."};
			} catch (error) {
				review.receipt = error.overkillReceipt;
				if (error.unresolved) {
					review.unresolved = error.unresolved;
					status = {text: "Nothing applied. Complete the decisions below, then Review again."};
				} else if (error.minionTraits) {
					status = {text: "Nothing applied. Apply will ask for the current source-trait ruling before saving."};
				} else throw error;
			}
		} catch (error) {
			review = null;
			status = {error: true, text: error.message};
		}
		redraw();
	};
	const apply = async () => {
		if (busy || !review || review.unresolved.length || applied) return;
		busy = true;
		redraw();
		try {
			const out = await api.actions.pOverkill(review.args);
			if (out?.ok) {
				applied = true;
				review.receipt = out.receipt;
				status = {text: "Attack saved. Undo restores the whole attack (Ctrl/Cmd+Z)."};
			} else {
				if (out?.capturedState === review.state && api.getState() === review.state) {
					review.args.traitRulings = out.traitRulings || {};
					review.args.rulingContext = out.rulingContext;
				} else {
					review.args.traitRulings = {};
					review.args.rulingContext = null;
				}
				review.unresolved = out?.unresolved || [];
				if (out?.receipt) review.receipt = out.receipt;
				status = {error: true, text: "Attack not applied. Review or retry the same rolls; nothing was rerolled."};
			}
		} catch (error) {
			status = {error: true, text: `Attack not applied: ${error.message}`};
		} finally {
			busy = false;
			redraw();
		}
	};
	const button = (text, key, onclick, opts = {}) => h("button.ewc-btn.ewc-btn--sm", {
		type: "button", "data-ewc-fk": `overkill-${key}`, "data-ewc-overkill": key, disabled: busy || (applied && key !== "new"), onclick, ...opts,
	}, text);
	const field = (label, child) => h("label.ewc-field", null, h("span.ewc-field__l", null, label), child);
	const select = (key, value, options, onchange) => h("select.ewc-input.ewc-input--sm", {
		"data-ewc-fk": `overkill-${key}`,
		"data-ewc-overkill": key,
		"aria-label": key,
		disabled: busy || applied,
		onchange: evt => change(() => onchange(evt.target.value)),
	}, options.map(it => h("option", {value: it.value, selected: it.value === value, disabled: it.disabled}, it.label)));
	const check = (text, key, checked, onPick) => h("label.ewc-check", null, h("input", {
		type: "checkbox",
		checked,
		disabled: busy || applied,
		"data-ewc-fk": `overkill-${key}`,
		"data-ewc-overkill": key,
		onchange: evt => change(() => onPick(evt.target.checked)),
	}), text);
	const getDecisions = () => review.unresolved.map(item => {
		const name = api.getCtx().labels.get(item.id) || item.id;
		if (item.kind === "allocation") {
			return h("fieldset.ewc-field", null,
				h("legend.ewc-field__l", null, `${name}: allocate ${item.carry} outgoing damage`),
				item.components.map(part => field(`${part.damageType} (${part.source}), maximum ${part.adjusted}`, h("input.ewc-input.ewc-input--sm", {
					type: "number",
					min: 0,
					max: part.adjusted,
					step: 1,
					disabled: busy || applied,
					value: review.args.allocations[item.id]?.[part.key] ?? "",
					"data-ewc-fk": `overkill-allocate-${item.id}-${part.key}`,
					"data-ewc-allocation": part.key,
					oninput: evt => { (review.args.allocations[item.id] ??= {})[part.key] = evt.target.value === "" ? undefined : Number(evt.target.value); },
				}))));
		}
		if (item.kind === "convention") {
			return h("label.ewc-check", null, h("input", {
				type: "checkbox",
				disabled: busy || applied,
				checked: review.args.conventions[item.id] === item.signature,
				"data-ewc-fk": `overkill-convention-${item.id}`,
				"data-ewc-convention": item.id,
				onchange: evt => { review.args.conventions[item.id] = evt.target.checked ? item.signature : undefined; },
			}), `${name}: ${item.note}`);
		}
		return field(`${name}: ${item.defense} ${item.note}`, h("select.ewc-input.ewc-input--sm", {
			disabled: busy || applied,
			"data-ewc-fk": `overkill-defense-${item.id}-${item.key}`,
			"data-ewc-defense": item.key,
			onchange: evt => { (review.args.decisions[item.id] ??= {})[item.key] = evt.target.value === "" ? undefined : evt.target.value === "yes"; },
		}, h("option", {value: ""}, "Choose..."), h("option", {value: "yes"}, "Applies"), h("option", {value: "no"}, "Does not apply")));
	});
	return {
		id: "overkill",
		label: "Overkill",
		render (ctx, panel) {
			if (!form.initialId && ctx.targetIds.length === 1) form.initialId = ctx.targetIds[0];
			const initial = ctx.state.instances.find(it => it.id === form.initialId);
			const names = instance => ctx.labels.get(instance.id) || instance.id;
			const options = ctx.state.instances.map(instance => {
				const reason = getCockpitOverkillIneligibleReason(instance, initial);
				return {value: instance.id, label: `${names(instance)}${reason ? ` - ${reason}` : ""}`, disabled: !!reason};
			});
			panel.classList.add("ewc-overkill");
			panel.append(h("p.ewc-field__hint", null, "Flee Mortals pp10-11. Weapon hits only; no opportunity attacks. Geometry and ambiguous spill require DM confirmation."),
				field("Initial target", select("initial", form.initialId, [{value: "", label: "Choose a minion"}, ...ctx.state.instances.map(instance => {
					const reason = getCockpitOverkillIneligibleReason(instance);
					return {value: instance.id, label: `${names(instance)}${reason ? ` - ${reason}` : ""}`, disabled: !!reason};
				})], value => { form.initialId = value; form.extraIds = []; form.geometryConfirmed = false; })),
				field("Weapon attack", select("weapon", form.weaponKind, [{value: "melee", label: "Melee weapon"}, {value: "ranged", label: "Ranged weapon"}], value => {
					form.weaponKind = value; form.range = value === "melee" ? "5" : "80"; form.geometryConfirmed = false;
				})),
				check("I confirm this weapon attack hit.", "hit", form.confirmedHit, value => { form.confirmedHit = value; }),
				check("This is not an opportunity attack.", "not-opportunity", !form.opportunity, value => { form.opportunity = !value; }),
				field(form.weaponKind === "melee" ? "Weapon reach (feet)" : "Weapon short range (feet)", h("input.ewc-input.ewc-input--sm", {
					type: "number",
					min: 1,
					step: 1,
					value: form.range,
					disabled: busy || applied,
					"data-ewc-fk": "overkill-range",
					"data-ewc-overkill": "range",
					oninput: evt => change(() => { form.range = evt.target.value; form.geometryConfirmed = false; }),
				})),
				check(form.weaponKind === "melee" ? "All extras are within this attack's reach of the attacker."
					: "All extras are in the line from the attacker through the initial target, within this short range.",
				"geometry", form.geometryConfirmed, value => { form.geometryConfirmed = value; }));
			form.components.forEach(part => panel.append(h("div.ewc-overkill__part", null,
				field("Damage (number or dice)", h("input.ewc-input.ewc-input--sm", {
					type: "text",
					value: part.text,
					placeholder: "13 or 2d6+3",
					disabled: busy || applied,
					"data-ewc-fk": `overkill-amount-${part.id}`,
					"data-ewc-overkill-amount": part.id,
					oninput: evt => change(() => { part.text = evt.target.value; amounts.delete(part.id); }),
				})),
				field("Type", select(`type-${part.id}`, part.damageType, ENCOUNTER_DAMAGE_TYPES.map(value => ({value, label: value})), value => { part.damageType = value; })),
				field("Defense qualifier", select(`source-${part.id}`, part.source, ENCOUNTER_DAMAGE_SOURCES.map(value => ({value, label: SOURCE_LABELS[value]})), value => { part.source = value; })),
				amounts.has(part.id) ? h("small.ewc-field__hint", null, `Kept damage roll: ${amounts.get(part.id)}`) : null,
				form.components.length > 1 ? button("Remove component", `remove-${part.id}`, () => change(() => {
					form.components = form.components.filter(it => it !== part); amounts.delete(part.id);
				})) : null)));
			panel.append(button("Add damage component", "add-component", () => change(() => {
				form.components.push({id: `part${++sequence}`, text: "", damageType: "radiant", source: "magicalAttack"});
			})),
			h("ol.ewc-overkill__extras", {"aria-label": "Ordered extra targets"}, form.extraIds.map((id, ix) => h("li", null,
				h("span", null, ctx.labels.get(id) || id),
				button("Up", `up-${id}`, () => change(() => { [form.extraIds[ix - 1], form.extraIds[ix]] = [id, form.extraIds[ix - 1]]; }), {disabled: busy || applied || ix === 0}),
				button("Down", `down-${id}`, () => change(() => { [form.extraIds[ix + 1], form.extraIds[ix]] = [id, form.extraIds[ix + 1]]; }), {disabled: busy || applied || ix === form.extraIds.length - 1}),
				button("Remove", `remove-extra-${id}`, () => change(() => { form.extraIds.splice(ix, 1); form.geometryConfirmed = false; }))))),
			field("Add an extra (in attack order)", select("extra", "", [{value: "", label: "Choose an eligible extra"}, ...options.filter(it => it.value !== form.initialId && !form.extraIds.includes(it.value))], value => {
				if (value) form.extraIds.push(value); form.geometryConfirmed = false;
			})),
			button("Review", "review", runReview));
			if (review?.receipt) {
				panel.append(h("ol.ewc-overkill__steps", {"aria-label": "Overkill receipt"},
					review.receipt.steps.map(step => h("li", null,
						`${ctx.labels.get(step.id) || step.id}: raw ${step.raw}, adjusted ${step.adjusted}, applied ${step.applied}, HPmax ${step.hpMax}, carry ${step.carry}.`,
						step.components.map(part => h("small", null, `${part.damageType} (${SOURCE_LABELS[part.source]}): ${part.raw} -> ${part.adjusted}${Object.entries(part.defenses).filter(([, on]) => on).map(([key]) => ` ${key}`).join("")}; outgoing ${step.outgoing ? step.outgoing.find(it => it.key === part.key).amount : "pending review"}`)))),
					review.receipt.unspentCarry ? h("li", null, `Unspent carry: ${review.receipt.unspentCarry}. No further extras selected; nothing else was applied.`) : null,
					review.receipt.unusedIds.length ? h("li", null, `Not reached: ${review.receipt.unusedIds.map(id => ctx.labels.get(id) || id).join(", ")}`) : null));
			}
			if (review) {
				panel.append(...getDecisions(),
					button(busy ? "Saving..." : "Apply attack", "apply", apply, {disabled: busy || applied || review.unresolved.length > 0}),
					button("Cancel review", "cancel", () => { review = null; status = {text: "Review canceled. Nothing applied; rolls kept."}; redraw(); }, {disabled: busy || applied}));
			}
			if (status) panel.append(h(`p.ewc-field__hint${status.error ? ".ewc-error" : ""}`, {role: status.error ? "alert" : "status", "data-ewc-overkill-status": ""}, status.text));
			panel.append(button("New attack", "new", () => { reset(); redraw(); }));
			panel.addEventListener("keydown", evt => {
				if (evt.key !== "Escape" || busy || !review || applied) return;
				evt.preventDefault(); evt.stopPropagation();
				review = null; status = {text: "Review canceled. Nothing applied; rolls kept."}; redraw();
			});
		},
	};
}
