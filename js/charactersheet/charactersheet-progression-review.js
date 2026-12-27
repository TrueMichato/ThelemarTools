import {CharacterSheetClassUtils} from "./charactersheet-class-utils.js";
import {CharacterSheetProgression} from "./charactersheet-progression.js";

const signed = value => Number.isFinite(value) ? `${value >= 0 ? "+" : ""}${value}` : "unknown";
const union = (a, b) => new Set([...a, ...b]);
const qualified = row => `${row.name}${row.source ? ` [${row.source}]` : ""}`;
const location = row => row?.className && row.className !== "Base"
	? `${row.className}${row.classSource ? ` [${row.classSource}]` : ""}${row.classLevel || row.level ? ` level ${row.classLevel || row.level}` : ""}`
	: "";
const balance = row => row ? `${row.current ?? "?"}/${row.max ?? "?"}` : "none";

/** Compare the two actors, not the authored option lists. Never reconcile the caller's State. */
export class CharacterSheetProgressionReview {
	static compare ({before, after, beforeManifest, afterManifest}) {
		const previous = this._side(before, beforeManifest);
		const next = this._side(after, afterManifest);
		const changes = [];
		this._skills(previous, next, changes);
		this._abilities(previous, next, changes);
		this._counters(previous, next, changes);
		this._grants(previous, next, changes);
		this._dependents(previous, next, changes);
		this._turnUses(previous, next, changes);
		const losses = changes.filter(row => row.loss);
		return {changes, losses};
	}

	static _side (actor, manifest) {
		const state = actor.createDetachedCopy();
		const data = state._data;
		const decisions = manifest?.decisions ?? [
			...(data.characterBase?.decisions || []),
			...(data.levelHistory || []).flatMap(entry => entry.decisions || []),
		];
		const byKey = new Map(decisions.map(row => [row.semanticKey, row]));
		const source = key => {
			const decision = byKey.get(key);
			if (!decision) return "Unrecorded source";
			const root = byKey.get(decision.rootSemanticKey) || decision;
			const origin = ["originRace", "originBackground"].includes(root.type) && root.selection?.name
				? `${root.label}: ${qualified(root.selection)}` : "";
			const label = decision === root && origin ? "" : decision.label;
			return [location(decision) || origin, label].filter(Boolean).join(" · ") || "Unrecorded source";
		};
		return {state, data, byKey, source};
	}

	static _skills (previous, next, changes) {
		const names = new Map(CharacterSheetClassUtils.getChoiceSkillCatalog().map(name => [name.replace(/\s/g, ""), name]));
		const keys = new Set([...names.keys(), ...Object.keys(previous.data.skillProficiencies), ...Object.keys(next.data.skillProficiencies)]);
		const read = ({state, data}, key) => {
			const rank = state.getSkillProficiency(key);
			const owned = data.progressionOwnership?.values;
			const sources = [...new Set([...(owned?.skills?.[key]?.sources || []), ...(owned?.expertise?.[key]?.sources || [])])].sort();
			return {rank, bonus: state.getSkillMod(key), sources};
		};
		for (const key of keys) {
			const before = read(previous, key);
			const after = read(next, key);
			const removed = before.sources.filter(source => !after.sources.includes(source));
			const added = after.sources.filter(source => !before.sources.includes(source));
			if (before.rank === after.rank && !removed.length && !added.length && (before.bonus === after.bonus || !before.rank)) continue;
			if (!before.rank && !after.rank) continue;
			const label = (names.get(key) || key).toTitleCase();
			const loss = after.rank < before.rank || after.bonus < before.bonus;
			const verb = before.rank === after.rank ? "Keep" : after.rank < before.rank ? "Lose" : "Gain";
			const tier = Math.max(before.rank, after.rank) === 2 ? " expertise" : " proficiency";
			const detail = [];
			if (removed.length) detail.push(`Removed: ${removed.map(previous.source).join(", ")}`);
			if (added.length) detail.push(`Added: ${added.map(next.source).join(", ")}`);
			if (after.rank && removed.length) {
				const kept = after.sources.map(next.source);
				for (const origin of [next.data.race, next.data.subrace]) {
					if (origin?.skillProficiencies?.some(group => Object.keys(group).some(name =>
						group[name] === true && next.state.normalizeSkillProficiencyKey(name) === key))) kept.push(`Species: ${qualified(origin)}`);
				}
				detail.push(`Retained: ${kept.join(", ") || "Proficiency remains; source not recorded"}`);
			}
			const effect = before.bonus === after.bonus ? `still ${signed(after.bonus)}` : `${signed(before.bonus)} → ${signed(after.bonus)}`;
			changes.push({
				kind: "skill",
				label,
				before,
				after,
				loss,
				summary: `${verb} ${label}${tier} (${effect})`,
				detail: detail.join(". ") || "No source recorded.",
			});
		}
	}

	static _abilities (previous, next, changes) {
		for (const ability of Parser.ABIL_ABVS) {
			const before = previous.state.getAbilityScore(ability);
			const after = next.state.getAbilityScore(ability);
			const grants = side => ["abilityDelta", "abilityBonusDelta"].flatMap(type =>
				side.state._getAbilityAcquisitionComponents(ability, type).map(row => {
					const cap = row.requestedAmount > row.amount && Number.isFinite(row.maximum) ? ` (capped at ${row.maximum})` : "";
					return `${row.label}: ${signed(row.amount)}${cap}`;
				})).sort();
			const oldGrants = grants(previous);
			const newGrants = grants(next);
			if (before === after && JSON.stringify(oldGrants) === JSON.stringify(newGrants)) continue;
			const label = Parser.attAbvToFull(ability);
			changes.push({
				kind: "ability",
				label,
				before,
				after,
				loss: after < before,
				summary: `${label} ${before === after ? `stays ${after}` : `${before} → ${after}`}`,
				detail: [`Before: ${oldGrants.join("; ") || "No recorded increases"}`, `After: ${newGrants.join("; ") || "No recorded increases"}`].join(". "),
			});
		}
	}

	static _counters (previous, next, changes) {
		const pools = side => {
			const rows = new Map();
			const add = (key, label, value, detail = "") => {
				const known = rows.get(key);
				if (!known) return rows.set(key, {label, value, detail});
				// An ambiguous link is evidence of balances, not evidence of which one changed.
				known.ambiguous ||= [`${known.label} ${balance(known.value)}`];
				known.ambiguous.push(`${label} ${balance(value)}`);
				known.ambiguous.sort();
			};
			add("hp", "HP", side.state.getHp());
			add("temp", "Temporary HP", {current: side.data.hp.temp});
			for (const [level, slots] of Object.entries(side.state.getSpellSlots())) add(`slot:${level}`, `Level ${level} slots`, slots);
			const pact = side.state.getPactSlots();
			if (pact.max) add("pact", `Level ${pact.level} Pact slots`, pact);
			const resources = side.state.getResourcePoolSnapshot();
			const linked = new Set(resources.map(row => row.featureId).filter(Boolean));
			const innate = new Set(resources.map(row => row.linkedInnateSpellId).filter(Boolean));
			for (const pool of resources) {
				const feature = pool.featureId && side.data.features.find(row => row.id === pool.featureId);
				const owner = feature?.sourceDecisionKey ? side.source(feature.sourceDecisionKey) : location(feature);
				const detail = pool.kind === "unresolved" ? "Stored balance; its owner or uses could not be verified." : owner;
				add(`resource:${pool.id}`, pool.name || "Unnamed resource", pool, detail);
			}
			for (const feature of side.data.features) {
				if (feature.uses && !linked.has(feature.id)) add(`feature:${feature.id}`, qualified(feature), feature.uses, location(feature));
			}
			for (const spell of side.data.spellcasting.innateSpells || []) {
				if (spell.uses && !innate.has(spell.id)) add(`innate:${spell.id}`, qualified(spell), spell.uses, "Innate spell");
			}
			return rows;
		};
		const oldPools = pools(previous);
		const newPools = pools(next);
		for (const key of union(oldPools.keys(), newPools.keys())) {
			const oldRow = oldPools.get(key);
			const newRow = newPools.get(key);
			const before = oldRow?.value;
			const after = newRow?.value;
			const {label, detail} = newRow || oldRow;
			const kind = key.split(":")[0];
			if (oldRow?.ambiguous || newRow?.ambiguous) {
				const describe = row => row?.ambiguous?.join(", ") || (row ? `${row.label} ${balance(row.value)}` : "none");
				if (describe(oldRow) !== describe(newRow)) {
					changes.push({
						kind,
						label: "Unverified uses",
						loss: true,
						summary: "Uses changed; the owner could not be verified",
						detail: `Before: ${describe(oldRow)}. After: ${describe(newRow)}.`,
					});
				}
				continue;
			}
			const same = balance(before) === balance(after) && oldRow?.label === newRow?.label;
			if (same && (!before?.max || before.current === before.max || ["hp", "slot", "pact"].includes(kind))) continue;
			if (!before?.max && !after?.max && !before?.current && !after?.current) continue;
			const loss = !!before && (!after || after.current < before.current || after.max < before.max || (kind === "pact" && after.level < before.level));
			const from = kind === "pact" && before && after && oldRow.label !== label ? oldRow.label : label;
			const format = row => kind === "temp" ? row?.current : balance(row);
			changes.push({
				kind,
				label,
				before,
				after,
				loss,
				unchanged: same,
				summary: same ? `${label} stays ${balance(after)}` : `${from} ${format(before)} → ${from === label ? "" : `${label} `}${format(after)}`,
				detail: detail || (kind === "temp" ? "Temporary hit points" : "Current / maximum"),
			});
		}
	}

	static _grants (previous, next, changes) {
		const collect = side => {
			const rows = new Map();
			const add = (kind, key, label, source) => {
				const id = `${kind}:${key}`;
				if (!rows.has(id)) rows.set(id, {kind, label, sources: []});
				rows.get(id).sources.push(source);
			};
			for (const [kind, grants] of [["feature", side.data.features], ["feat", side.data.feats]]) {
				for (const row of grants) {
					const owner = row.sourceDecisionKey ? side.source(row.sourceDecisionKey) : location(row);
					const uid = kind === "feat" ? CharacterSheetProgression.getEntityUid(row) : CharacterSheetClassUtils.getSourceAwareFeatureOwnerUid(row).toLowerCase();
					add(kind, uid, qualified(row), owner || "Source not recorded");
				}
			}
			for (const spell of [...side.state.getSpells(), ...(side.data.spellcasting.innateSpells || [])]) {
				const uid = CharacterSheetProgression.getEntityUid(spell);
				const evidence = side.data.progressionOwnership?.values?.[spell.level === 0 ? "cantrips" : "spells"]?.[uid];
				const sources = spell.sourceDecisionKey ? [spell.sourceDecisionKey] : evidence?.sources || [];
				const owner = sources.map(side.source).sort().join(", ") || [spell.sourceClass, spell.sourceFeature].filter(Boolean).join(" · ");
				add("spell", uid, qualified(spell), owner || "Source not recorded");
				if (spell.level && (spell.prepared || spell.alwaysPrepared)) add("prepared", uid, `${qualified(spell)} prepared`, owner || "Prepared spell");
			}
			for (const row of side.data.companions || []) {
				if (!side.state.constructor._isFeatureOwnedCompanionActive(row) || ["vanished", "retired"].includes(row.lifecycle?.status)) continue;
				add("companion", row.id, row.name || "Companion", location(row.featureGrant) || row.sourceFeature || "Active companion");
			}
			for (const [type, values] of [["tool", side.data.toolProficiencies], ["language", side.data.languages]]) {
				for (const value of values || []) {
					const name = typeof value === "string" ? value : value.name;
					if (name) add(type, name.toLowerCase(), name, type === "tool" ? "Tool proficiency" : "Language");
				}
			}
			return rows;
		};
		const oldRows = collect(previous);
		const newRows = collect(next);
		for (const key of union(oldRows.keys(), newRows.keys())) {
			const {kind, label} = newRows.get(key) || oldRows.get(key);
			const before = (oldRows.get(key)?.sources || []).sort();
			const after = (newRows.get(key)?.sources || []).sort();
			if (JSON.stringify(before) === JSON.stringify(after)) continue;
			if (kind === "prepared" && (!oldRows.has(key.replace(/^prepared:/, "spell:")) || !newRows.has(key.replace(/^prepared:/, "spell:")))) continue;
			changes.push({
				kind,
				label,
				before,
				after,
				loss: !after.length,
				summary: `${!after.length ? "Lose" : !before.length ? "Gain" : "Keep"} ${label}`,
				detail: `Before: ${before.join(", ") || "none"}. After: ${after.join(", ") || "none"}.`,
			});
		}
	}

	static _turnUses (previous, next, changes) {
		const oldUses = previous.data.turnReceipts?.receipts || {};
		const newUses = next.data.turnReceipts?.receipts || {};
		for (const key of union(Object.keys(oldUses), Object.keys(newUses))) {
			const before = oldUses[key];
			const after = newUses[key];
			const receipt = after || before;
			const label = receipt.actionUid?.split("|")[0] || "Action";
			changes.push({
				kind: "turn",
				label,
				before: !!before,
				after: !!after,
				unchanged: !!before && !!after,
				loss: !before || !after,
				summary: after ? `${label} ${before ? "remains " : ""}used this turn` : `${label} loses its once-per-turn record`,
				detail: receipt.sourceUid?.split("|")[0] || "Source not recorded",
			});
		}
	}

	static _dependents (previous, next, changes) {
		for (const [key, row] of previous.byKey) {
			if (!row.parentSemanticKey || row.selection == null || (Array.isArray(row.selection) && !row.selection.length)
				|| next.byKey.get(key)?.selection != null) continue;
			const grants = previous.state._getProgressionDecisionOwnedValues(row);
			if (grants.length && grants.every(({type, value}) => {
				const id = next.state._getProgressionOwnershipKey(type, value);
				const entry = next.data.progressionOwnership?.values?.[type]?.[id];
				return entry?.sources?.some(source => source !== key && next.byKey.has(source));
			})) continue;
			changes.push({
				kind: "dependent",
				label: row.label,
				semanticKey: key,
				before: row.selection,
				after: null,
				loss: true,
				summary: `Remove ${row.label}: ${CharacterSheetProgression.getDecisionDisplayValue(row)}`,
				detail: previous.source(row.parentSemanticKey),
			});
		}
	}

	static render ({review, expanded = false}) {
		const {e_} = globalThis;
		const details = e_({tag: "details", clazz: "charsheet__progression-review"});
		details.open = expanded;
		const ordered = [...review.losses, ...review.changes.filter(row => !row.loss && !row.unchanged), ...review.changes.filter(row => row.unchanged)];
		const count = review.losses.length;
		const summary = e_({tag: "summary", txt: `What changes${count ? ` · ${count} ${count === 1 ? "loss" : "losses"} to review` : ""}`});
		const preview = ordered.slice(0, 3).map(row => row.summary).join(" · ");
		if (preview) summary.append(e_({tag: "span", txt: preview}));
		const list = e_({tag: "ul"});
		for (const row of ordered) {
			const item = e_({tag: "li"});
			item.append(e_({tag: "strong", txt: row.summary}), e_({tag: "div", txt: row.detail}));
			list.append(item);
		}
		details.append(summary, list);
		return details;
	}

	static async pConfirm ({review, issues = [], action = "Apply", title, zIndex = null}) {
		if (!issues.length && !review.losses.length) return true;
		const list = lines => `<ul>${lines.map(text => `<li>${CharacterSheetClassUtils.escapeHtml(text)}</li>`).join("")}</ul>`;
		const parts = [];
		if (review.losses.length) {
			parts.push("<p>These changes remove or reduce something on your sheet:</p>", list(review.losses.map(row => row.summary)));
		}
		if (issues.length) {
			parts.push(`<p>${issues.length} unchanged issue${issues.length === 1 ? "" : "s"} will remain after ${CharacterSheetClassUtils.escapeHtml(action)}:</p>`,
				list(issues.map(issue => `${issue.level ? `Level ${issue.level}: ` : ""}${issue.message}`)),
				"<p>The unresolved choices and their repair controls will be preserved.</p>");
		}
		return await InputUiUtil.pGetUserBoolean({
			title: title || `Confirm ${action}`,
			...(zIndex != null ? {zIndex} : {}),
			htmlDescription: parts.join(""),
			textYes: issues.length ? `${action} Changes and Keep Issues` : `${action} Changes`,
			textNo: "Keep Reviewing",
		}) === true;
	}
}

globalThis.CharacterSheetProgressionReview = CharacterSheetProgressionReview;
