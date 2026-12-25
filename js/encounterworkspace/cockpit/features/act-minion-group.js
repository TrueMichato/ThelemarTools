import {getEncounterEffectiveMonster} from "../../encounterworkspace-state.js";
import {ENCOUNTER_DAMAGE_SOURCES} from "../../encounterworkspace-damage.js";
import {h, replaceKeepingFocus} from "../dom.js";
import {isolateFlowKeys} from "./flow-util.js";
import {
	getCockpitMinionGroupActions,
	getCockpitMinionGroupHit,
	getCockpitMinionGroupPreview,
	getCockpitMinionGroupReceipt,
	rollCockpitMinionGroupAttack,
} from "./act-minion-group-model.js";

const emptyForm = () => ({memberIds: [],
	actionKey: "",
	kind: "normal",
	attackMode: "",
	source: "",
	targetId: "",
	targetName: "",
	ac: "",
	verdict: "",
	modifier: "",
	modifierReason: "",
	manualDamage: "",
	damageReason: "",
	confirmations: {},
	review: {},
	diceChoices: {},
	onHitCondition: "",
	conditionReason: ""});
const nameOf = instance => `${instance.label || getEncounterEffectiveMonster(instance)._displayName || getEncounterEffectiveMonster(instance).name} [${instance.id}]`;

export function installCockpitMinionGroup (api) {
	let dialog;
	let anchor;
	let candidates = [];
	let form = emptyForm();
	let rolled = null;
	let expectedState = null;
	let decisions = {};
	let unresolved = [];
	let busy = false;
	let consumed = false;
	let status = "";
	let error = "";

	const set = patch => {
		const changed = key => Object.hasOwn(patch, key) && JSON.stringify(patch[key]) !== JSON.stringify(form[key]);
		if (["memberIds", "targetId", "targetName", "actionKey", "attackMode", "kind", "source"].some(changed)) {
			form = {...form, confirmations: {}, review: {}, sameEvent: false};
		} else if (changed("ac")) form = {...form, review: {...form.review, ac: false}};
		else if (changed("manualDamage")) form = {...form, review: {...form.review, source: false}};
		form = {...form, ...patch};
		error = "";
		render();
	};
	const updateMember = (id, patch) => set({confirmations: {...form.confirmations, [id]: {...form.confirmations[id], ...patch}}});
	const select = (key, value, options, onChange = next => set({[key]: next})) => h("select.ewc-input", {
		"data-ewc-fk": `mg-${key}`, onchange: evt => onChange(evt.target.value),
	}, options.map(([v, label]) => h("option", {value: v, selected: `${v}` === `${value}`}, label)));
	const input = (key, value, {type = "text", placeholder = "", onChange = next => set({[key]: next})} = {}) => h("input.ewc-input", {
		type, value: value ?? "", placeholder, "data-ewc-fk": `mg-${key}`, onchange: evt => onChange(evt.target.value),
	});
	const check = (key, label, value, onChange) => h("label.ewc-check", null, h("input", {
		type: "checkbox", checked: !!value, "data-ewc-fk": `mg-${key}`, onchange: evt => onChange(evt.target.checked),
	}), ` ${label}`);
	const field = (label, control) => h("label.ewc-field", null, label, control);
	const close = () => { if (!busy) dialog.close(); };
	const reset = () => {
		form = emptyForm();
		rolled = null;
		expectedState = null;
		decisions = {};
		unresolved = [];
		consumed = false;
		status = "";
		error = "";
		render();
	};

	function getPreview () {
		return getCockpitMinionGroupPreview(api.getState(), form, api.getSettings());
	}

	function roll () {
		try {
			rolled = rollCockpitMinionGroupAttack(api.getState(), form, api.getSettings());
			expectedState = api.getState();
			unresolved = [];
			decisions = {};
			consumed = false;
			error = "";
			status = "Rolled. No damage or receipt has been saved.";
		} catch (e) {
			error = e.message;
		}
		render();
	}

	function reviewAgain () {
		try {
			if (!rolled || getPreview().fingerprint !== rolled.fingerprint) throw new Error("Roll inputs changed. Confirm the new inputs and click Roll new attack.");
			expectedState = api.getState();
			decisions = {};
			unresolved = [];
			error = "";
			status = "Re-reviewed the same dice against the current encounter. Nothing saved yet.";
		} catch (e) { error = e.message; }
		render();
	}

	async function apply () {
		if (busy || consumed || !rolled) return;
		busy = true;
		error = "";
		render();
		try {
			const out = await api.actions.pMinionGroupOutcome({form, rolled, decisions, expectedState});
			if (out?.ok) {
				consumed = true;
				status = out.outcome.receiptOnly ? "Receipt saved only. No target HP changed." : `Attack applied once: ${out.outcome.amount} defended damage.`;
				unresolved = [];
			} else {
				unresolved = out?.unresolved || [];
				error = unresolved.length ? "Nothing applied. Resolve these defenses, then retry the same roll." : "Outcome not applied. The dice are retained; re-review if the encounter changed, then retry.";
			}
		} catch (e) {
			error = `Outcome not applied: ${e.message}. The dice are retained.`;
		} finally {
			busy = false;
			render();
		}
	}

	function render () {
		if (!dialog) return;
		const state = api.getState();
		const selected = form.memberIds.map(id => state.instances.find(it => it.id === id)).filter(Boolean);
		const actionLists = selected.map(it => getCockpitMinionGroupActions(getEncounterEffectiveMonster(it)));
		const actions = [...new Map(actionLists.flat().map(it => [it.key, it])).values()].filter(action => actionLists.every(list => list.some(it => it.key === action.key)));
		let preview;
		let previewError;
		try { preview = getPreview(); } catch (e) { previewError = e.message; }
		const currentRoll = !!rolled && preview?.fingerprint === rolled.fingerprint;
		const stale = !!rolled && expectedState !== state;
		const controls = [
			field("Attack type", select("kind", form.kind, [["normal", "Normal (one canonical turn)"], ["opportunity", "Opportunity (same provoking event)"]])),
			h("fieldset.ewc-minion-group__members", null,
				h("legend", null, "Choose 1-5 participants; no action or reaction ledger is deducted"),
				candidates.map(id => {
					const instance = state.instances.find(it => it.id === id);
					return check(`member-${id}`, instance ? nameOf(instance) : `${id} (missing)`, form.memberIds.includes(id), checked => set({
						memberIds: checked ? [...form.memberIds, id] : form.memberIds.filter(it => it !== id),
					}));
				})),
			field("Current group-attack action", select("actionKey", form.actionKey, [["", "Choose an action"], ...actions.map(it => [it.key, it.name])])),
			preview ? h("details", null, h("summary", null, `${preview.action.source}${preview.action.page ? ` p. ${preview.action.page}` : ""}: source action and riders (${selected.length} participating)`),
				h("div", {html: Renderer.get().render({type: "entries", entries: preview.action.entry.entries})})) : null,
			field("Attack mode", select("attackMode", form.attackMode, [["", "Choose melee or ranged"], ["melee", "Melee"], ["ranged", "Ranged"]])),
			field("Target", select("targetId", form.targetId, [["", "Untracked DM target"], ...state.instances.filter(it => !form.memberIds.includes(it.id)).map(it => [it.id, nameOf(it)])])),
			!form.targetId ? field("Untracked target name", input("targetName", form.targetName)) : null,
			field(`Target AC (blank uses tracked AC${preview?.ac != null ? `: ${preview.ac}` : "; otherwise DM verdict"})`, input("ac", form.ac, {type: "number"})),
			field("Damage source", select("source", form.source, [["", "Choose source"], ...ENCOUNTER_DAMAGE_SOURCES.map(it => [it, it])])),
			...selected.map(member => {
				const c = form.confirmations[member.id] || {};
				const mod = preview?.modifiers.find(it => it.id === member.id);
				return h("fieldset.ewc-minion-group__member", null,
					h("legend", null, nameOf(member)),
					mod ? h("p.ewc-muted", null, `Attack modifier ${mod.modifier}; ${mod.mode}. `,
						mod.parts.map(it => `${it.label}: ${it.value}`).join("; "), ". ",
						mod.notes.map(it => it.label).join("; "),
						mod.damage.bonuses.length ? ` Damage effects: ${mod.damage.bonuses.map(it => `${it.label}: ${it.value}`).join("; ")}. Resolve static damage below.` : "") : null,
					check(`reach-${member.id}`, "Target is within the ORIGINAL attack's reach/range (confirm omitted reach manually)", c.reach, reach => updateMember(member.id, {reach})),
					check(`economy-${member.id}`, `This minion uses its ${form.kind === "opportunity" ? "reaction for this provocation" : "action on this shared turn"}`, c.economy, economy => updateMember(member.id, {economy})),
					field("Cover / concealment from this participant", select(`cover-${member.id}`, c.cover || "", [["", "Choose category"], ["none", "None"], ["half", "Half cover"], ["threeQuarters", "Three-quarters cover"], ["obscured", "Concealment"]], cover => updateMember(member.id, {cover}))),
					preview?.target?.conditions.includes("prone") ? field("Distance to prone target", select(`proximity-${member.id}`, c.proximity || "", [["", "Confirm distance"], ["within5", "Within 5 ft."], ["farther", "Beyond 5 ft."]], proximity => updateMember(member.id, {proximity}))) : null,
					form.attackMode === "ranged" ? check(`long-${member.id}`, "Beyond normal range but within long range", c.longRange, longRange => updateMember(member.id, {longRange})) : null,
					field("Per-member mode adjudication", select(`mode-${member.id}`, c.mode || "auto", [["auto", "Use reviewed contributors"], ["normal", "DM: normal"], ["advantage", "DM: advantage"], ["disadvantage", "DM: disadvantage"]], mode => updateMember(member.id, {mode}))),
					field("Reason / unresolved visibility, fear, charm, nearby-enemy context", input(`reason-${member.id}`, c.reason, {onChange: reason => updateMember(member.id, {reason})})),
					check(`modifiers-${member.id}`, "Reviewed all listed sources and contextual applicability; mode above is correct", c.modifiers, modifiers => updateMember(member.id, {modifiers})));
			}),
			form.kind === "opportunity" ? check("event", "The SAME target provoked these opportunity attacks simultaneously", form.sameEvent, sameEvent => set({sameEvent})) : null,
			field("DM shared modifier (excluding group bonus; blank uses unanimous flat modifier)", input("modifier", form.modifier, {type: "number"})),
			field("Collective modifier ruling reason", input("modifierReason", form.modifierReason)),
			...(preview?.dice || []).map(die => {
				const choice = form.diceChoices[die.key] || {};
				const update = patch => set({diceChoices: {...form.diceChoices, [die.key]: {...choice, ...patch}}});
				return h("div", null, field(`${die.label} (${die.dice})`, select(`dice-${die.key}`, choice.include == null ? "" : `${choice.include}`,
					[["", "Adjudicate source"], ["true", "Include once (roll once)"], ["false", "Exclude"]], value => update({include: value === "" ? undefined : value === "true"}))),
				field("Dice modifier reason", input(`diceReason-${die.key}`, choice.reason, {onChange: reason => update({reason})})));
			}),
			field("DM static damage override (per minion, e.g. 2 bludgeoning, 2 acid)", input("manualDamage", form.manualDamage)),
			field("Static damage / conditional rider ruling reason", input("damageReason", form.damageReason)),
			field("Optional adjudicated on-hit condition (no automatic source scripts)", input("onHitCondition", form.onHitCondition)),
			field("Condition ruling reason (expiry remains manual)", input("conditionReason", form.conditionReason)),
			check("sourceReview", "Reviewed source text and count-dependent riders; secondary effects will be handled manually", form.review.source, source => set({review: {...form.review, source}})),
			check("acReview", "Confirmed final AC includes agreed cover and reviewed defenses; no geometry inferred", form.review.ac, ac => set({review: {...form.review, ac}})),
			check("responses", "Target response affecting one attacker chooses ONE participant; resolve response manually", form.review.responses, responses => set({review: {...form.review, responses}})),
		];
		const questions = [...new Map(unresolved.map(it => [`${it.id}:${it.key}`, it])).values()];
		let receipt;
		if (rolled && currentRoll) {
			try { receipt = getCockpitMinionGroupReceipt(preview, rolled, form); } catch (e) { previewError = e.message; }
		}
		replaceKeepingFocus(dialog, [
			h("div.ewc-dialog__head", null, h("h2.ewc-dialog__title", {id: "ewc-minion-group-title"}, "Minion group attack")),
			h("div.ewc-minion-group__scroll", null,
				h("p.ewc-prompt__sub", null, "One attack roll. Group bonus +N (solo +0). Static damage xN. Minions cannot score critical hits. Geometry, economy and secondary source scripts remain manual."),
				h("fieldset.ewc-minion-group__form", {disabled: busy || consumed}, controls),
				preview ? h("p", {"data-ewc-minion-preview": ""}, `${selected.length} participants; group +${preview.groupBonus}; ${preview.mode}; ${preview.modifier == null ? "DM modifier required" : `modifier ${preview.modifier}`}; damage ${preview.perType.map(it => `${it.base} x${selected.length} = ${it.amount} ${it.damageType}`).join(" + ")}`) : h("p.ewc-muted", null, previewError),
				rolled ? h("section.ewc-minion-group__result", {"aria-label": "Retained attack result"},
					h("p", {"data-ewc-minion-result": ""}, `d20 [${rolled.rolls.join(", ")}] -> ${rolled.natural}; modifier ${rolled.modifier}; group +${rolled.groupBonus}; total ${rolled.total}. No critical hit.`,
						rolled.bonusDice.map(it => ` ${it.label}: [${it.rolled.rolls.join(", ")}] = ${it.rolled.total}.`).join("")),
					currentRoll && preview.ac == null ? field("DM hit/miss ruling", select("verdict", form.verdict, [["", "Choose hit or miss"], ["hit", "Hit"], ["miss", "Miss"]])) : null,
					receipt ? h("details", null, h("summary", null, "Attack receipt"), h("p", null, receipt)) : null,
					stale && !consumed ? h("p", {role: "status"}, "Encounter changed. Re-review the same dice; roll inputs may require a new roll.") : null,
					!currentRoll && !consumed ? h("p", {role: "status"}, "Roll inputs changed. Roll new attack after confirming the new inputs.") : null) : null,
				h("div", questions.map(question => field(`${question.defense}: ${question.note}`, select(`defense-${question.id}-${question.key}`, decisions[question.id]?.[question.key] == null ? "" : `${decisions[question.id][question.key]}`,
					[["", "Choose applicability"], ["true", "Applies"], ["false", "Does not apply"]], value => {
						decisions = {...decisions, [question.id]: {...decisions[question.id], [question.key]: value === "" ? undefined : value === "true"}};
						render();
					}))))),
			h("p", {role: error ? "alert" : "status", "data-ewc-minion-status": ""}, error || status),
			h("div.ewc-prompt__foot", null,
				h("button.ewc-btn", {type: "button", disabled: busy, onclick: close}, "Close (retain result)"),
				h("button.ewc-btn", {type: "button", disabled: busy, onclick: reset}, "New attack"),
				h("button.ewc-btn", {type: "button", disabled: busy || consumed, "data-ewc-minion-roll": "", onclick: roll}, rolled ? "Roll new attack" : "Roll attack"),
				h("button.ewc-btn", {type: "button", disabled: busy || consumed || !rolled, "data-ewc-minion-review": "", onclick: reviewAgain}, "Re-review same dice"),
				h("button.ewc-btn.ewc-btn--primary", {type: "button", disabled: busy || consumed || !currentRoll || stale, "data-ewc-minion-apply": "", onclick: apply}, busy ? "Saving..." : form.targetId && preview && rolled && getVerdict(preview) ? "Apply one attack" : "Record receipt only")),
		]);
	}

	function getVerdict (preview) {
		try { return getCockpitMinionGroupHit(preview, rolled, form); } catch (e) { return false; }
	}

	api.onRender(() => { if (dialog?.open) render(); });
	return {
		open: ({ids = [], anchor: nextAnchor = null} = {}) => {
			anchor = nextAnchor;
			candidates = [...new Set([...ids, ...form.memberIds])];
			if (!dialog) {
				dialog = isolateFlowKeys(h("dialog.ewc-dialog.ewc-prompt.ewc-minion-group", {"aria-labelledby": "ewc-minion-group-title", "data-ewc-minion-group": ""}));
				dialog.addEventListener("cancel", evt => { if (busy) evt.preventDefault(); });
				dialog.addEventListener("close", () => {
					if (anchor?.isConnected) anchor.focus();
					else api.getRegion("layer")?.parentElement?.querySelector("[data-ewc-flow='group-open']")?.focus();
				});
				api.getRegion("layer").append(dialog);
			}
			render();
			if (!dialog.open) dialog.showModal();
			dialog.querySelector("select")?.focus();
		},
	};
}
