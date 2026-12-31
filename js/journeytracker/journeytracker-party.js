/* ==============================================================================================
 * Journey Tracker — party adapter.
 *
 * Turns the Party Tracker's shared roster into the engine's players, keeps them live, and checks
 * before substituting a different party after Dawn. ALL roster-field access lives in this
 * file: the views and the engine only ever see the engine's player shape (JourneyPlayer).
 *
 * Roster contract (Party Tracker, v1):
 *   Transport  read through PartyRosterStore (js/partytracker/partytracker-roster.js): `get()` for the
 *              current envelope, `subscribe()` for live updates. It owns the raw localStorage key
 *              "partyRoster.v1", BroadcastChannel("party-roster") and the `storage` event fallback.
 *   Envelope   {v:1, updatedAt, settings:{enableTgtt, exhaustionRules}, characters:[…]}
 *
 * Roster fields this adapter reads (and nothing else — unknown fields are ignored; a missing optional
 * field stays absent, it is never read as zero):
 *   envelope   v (must be 1), characters[], settings.enableTgtt, settings.exhaustionRules
 *   character  id, name                        → id, name, short, initials (required; others skipped)
 *              classes[{name, source, level}]  → classes (level sum also drives the rules' prof bonus)
 *              abilities                       → abilities
 *              profBonus                       → profBonus (crit-forage bonus)
 *              skillProficiencies{key:0|1|2}   → skillProficiencies
 *              skillBonuses{key: total}        → overrides.skillBonuses (the rules read this first)
 *              passives.perception             → passivePerception
 *              toolProficiencies[]             → toolProficiencies (Forage/Cook/… tool bonuses)
 *              journeyActions (1–4)            → journeyActions (default 1)
 *              hp{current,max,temp}, exhaustion, conditions[{name}]
 *                                              → status (Dawn), checkStatus (Survival and Stealth)
 *              importStatus                    → bonus provenance, unknown on older rosters
 *   Not read: abilityMods, speed, currentWeight, carryCapacity.
 *
 * Skill keys are camelCase (SKILL_TO_ABILITY in the rules). The 7 TGTT keys are kept only while the
 * roster says enableTgtt; any other unknown key is dropped.
 * ============================================================================================== */

import {SKILL_TO_ABILITY} from "./journeytracker-rules.js";
import {getRollStatus} from "../partytracker/partytracker-engine.js";
import {PartyRosterStore, ROSTER_KEY, ROSTER_CHANNEL, getPresentPartyMembers, isPartyMemberPresent} from "../partytracker/partytracker-roster.js";

export {ROSTER_KEY, ROSTER_CHANNEL};
export const MANUAL_KEY = "journeyTracker.v1.manualParty";
export const DISPLAY_NAMES_KEY = "journeyTracker.v1.displayNames";
export const TGTT_SKILLS = Object.freeze(["might", "harvesting", "endurance", "engineering", "cooking", "culture", "linguistics"]);

const STD_SKILLS = new Set(Object.keys(SKILL_TO_ABILITY));
const ABILS = ["str", "dex", "con", "int", "wis", "cha"];

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

/** A raw roster value (JSON string or object) → the envelope, or null when missing, garbage or not v1. */
export function parseEnvelope (raw) {
	let env = raw;
	if (typeof raw === "string") {
		try { env = JSON.parse(raw); } catch { return null; }
	}
	if (!isObj(env) || env.v !== 1 || !Array.isArray(env.characters)) return null;
	return env;
}

export function initialsOf (name) {
	const words = `${name}`.trim().split(/\s+/).filter(Boolean);
	if (!words.length) return "?";
	return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}
export const shortOf = (name) => `${name}`.trim().split(/\s+/)[0] || `${name}`;

const pickNums = (obj, keys) => {
	if (!isObj(obj)) return undefined;
	const out = {};
	for (const k of keys) if (isNum(obj[k])) out[k] = obj[k];
	return Object.keys(out).length ? out : undefined;
};

/** One roster character → a JourneyPlayer, or null if it has no usable id/name. */
export function mapCharacter (c, {enableTgtt = false, exhaustionRules} = {}) {
	if (!isObj(c)) return null;
	const id = typeof c.id === "string" || isNum(c.id) ? `${c.id}` : null;
	const name = typeof c.name === "string" ? c.name.trim() : "";
	if (!id || !name) return null;
	const skillOk = (k) => STD_SKILLS.has(k) || (enableTgtt && TGTT_SKILLS.includes(k));
	const skillKeys = (obj) => (isObj(obj) ? Object.keys(obj).filter(skillOk) : []);

	const p = {id, name, short: shortOf(name), initials: initialsOf(name), journeyActions: isNum(c.journeyActions) ? clampInt(c.journeyActions, 1, 4) : 1};
	p.importStatus = ["calculated", "estimated"].includes(c.importStatus) ? c.importStatus : "unknown";
	if (Array.isArray(c.classes)) {
		p.classes = c.classes.filter(isObj).map(cl => ({name: typeof cl.name === "string" ? cl.name : "", ...(cl.source ? {source: cl.source} : {}), level: isNum(cl.level) ? cl.level : 0}));
	}
	const abilities = pickNums(c.abilities, ABILS);
	if (abilities) p.abilities = abilities;
	if (isNum(c.profBonus)) p.profBonus = c.profBonus;
	const profs = pickNums(c.skillProficiencies, skillKeys(c.skillProficiencies));
	if (profs) p.skillProficiencies = profs;
	const bonuses = pickNums(c.skillBonuses, skillKeys(c.skillBonuses));
	if (bonuses) p.overrides = {skillBonuses: bonuses};
	if (isNum(c.passives?.perception)) p.passivePerception = c.passives.perception;
	if (Array.isArray(c.toolProficiencies)) p.toolProficiencies = c.toolProficiencies.filter(t => typeof t === "string");

	const status = {};
	if (isObj(c.hp) && isNum(c.hp.max)) status.hp = {current: isNum(c.hp.current) ? c.hp.current : c.hp.max, max: c.hp.max, ...(isNum(c.hp.temp) ? {temp: c.hp.temp} : {})};
	if (isNum(c.exhaustion)) status.exhaustion = c.exhaustion;
	if (Array.isArray(c.conditions)) status.conditions = c.conditions.map(x => (typeof x === "string" ? x : x?.name)).filter(x => typeof x === "string" && x);
	if (Object.keys(status).length) {
		p.status = status;
		const {exhaustion, disadvantage, blocked} = getRollStatus({
			hp: status.hp,
			exhaustionLevel: status.exhaustion,
			conditions: status.conditions?.map(name => ({name})),
		}, {exhaustionRules}, {kind: "skill"});
		p.checkStatus = {
			exhaustionRules: exhaustion.variant,
			penalty: exhaustion.d20Penalty,
			exhaustion: exhaustion.level ? `Exhaustion ${exhaustion.level} (${exhaustion.label}${exhaustion.variant === exhaustionRules ? "" : " default"})` : null,
			disadvantage,
			blocked,
		};
	}
	if (enableTgtt) p.criticalRollNote = "Journey uses the usual d20 total. If you use Thelemar critical modifiers, enter the adjusted total.";
	return p;
}

/** Envelope → players (duplicates by id keep the first). */
export function mapRoster (env) {
	const seen = new Set();
	return getPresentPartyMembers(env?.characters).map(c => mapCharacter(c, env?.settings ?? {})).filter(p => p && !seen.has(p.id) && seen.add(p.id));
}

/** Chips show the short (first) name; where two heroes share one ("Hero 1", "Hero 2"), both show their full name. */
export function distinctShorts (players) {
	const counts = new Map();
	const key = p => p.short.toLowerCase();
	players.forEach(p => counts.set(key(p), (counts.get(key(p)) || 0) + 1));
	return players.map(p => counts.get(key(p)) > 1
		? {...p, short: p.preferredName ? `${p.short} (${p.name})` : p.name}
		: p);
}

/** A manual record from Setup ({id, name, level, journeyActions, skillBonuses, skillTiers?}) → a JourneyPlayer. */
export function mapManual (rec) {
	const name = `${rec?.name || ""}`.trim() || "Hero";
	const level = isNum(rec?.level) ? clampInt(rec.level, 1, 20) : 1;
	const p = {
		id: `${rec.id}`,
		manual: true,
		name,
		short: shortOf(name),
		initials: initialsOf(name),
		journeyActions: isNum(rec?.journeyActions) ? clampInt(rec.journeyActions, 1, 4) : 1,
		classes: [{name: "", level}],
		profBonus: Math.floor((level - 1) / 4) + 2,
	};
	const sb = pickNums(rec?.skillBonuses, Object.keys(rec?.skillBonuses || {}).filter(k => STD_SKILLS.has(k)));
	if (sb) p.overrides = {skillBonuses: sb};
	/* Tiers only decide a helper's +2/+4/+6; they never change the bonuses typed above. */
	const tiers = pickNums(rec?.skillTiers, Object.keys(rec?.skillTiers || {}).filter(k => STD_SKILLS.has(k)));
	if (tiers) p.skillTiers = Object.fromEntries(Object.entries(tiers).map(([k, v]) => [k, clampInt(v, 0, 2)]));
	p.passivePerception = 10 + (sb?.perception ?? 0);
	return p;
}

export const defaultManualParty = () => [1, 2, 3, 4].map(n => ({id: `m${n}`, name: `Hero ${n}`, level: 1, journeyActions: 1, skillBonuses: {}}));

/** What changed between two rosters, for the "Last change" line: "Kira joined · Bram left". */
export function rosterNotice (prev, next) {
	const before = new Map(prev.map(p => [p.id, p]));
	const after = new Map(next.map(p => [p.id, p]));
	const joined = next.filter(p => !before.has(p.id)).map(p => `${p.short} joined`);
	const left = prev.filter(p => !after.has(p.id)).map(p => `${p.short} left the party`);
	const changed = next.filter(p => before.has(p.id) && JSON.stringify(before.get(p.id)) !== JSON.stringify(p)).length;
	const bits = [...joined, ...left];
	if (changed) bits.push(changed === 1 ? `${next.find(p => before.has(p.id) && JSON.stringify(before.get(p.id)) !== JSON.stringify(p)).short} updated` : `${changed} heroes updated`);
	return bits.length ? bits.join(" · ") : null;
}

/* ---------- transport ---------- */

/* The roster is read through the Party Tracker's own reader, so the two pages share one transport. Its envelope is
   parsed again here: this file's parseEnvelope is what the mapping relies on, whatever the store accepts. */
function readRoster (rosterStore) {
	try { return parseEnvelope(rosterStore?.get()); } catch { return null; }
}

/* ---------- adapter ---------- */

// Pre-identity v1 saves can still identify today's heroes. Never infer a match from display names.
function legacyIds (s) {
	for (const step of [s.camp, ...s.segments.slice().reverse()]) {
		const recorded = step.history?.participants.filter(p => !p.absent).map(p => p.id);
		if (recorded?.length) return recorded;
		const ids = [
			...Object.keys(step.slots), ...Object.keys(step.stealth?.rolls || {}), ...(step.guards || []), ...Object.values(step.watchMates || {}).flat(),
		];
		if (ids.length) return ids;
	}
	return [];
}

/**
 * @param {object} opts
 * @param {{pGet:(k:string)=>Promise<any>, pSet:(k:string,v:any)=>Promise<void>}} opts.store Where the manual party is kept.
 * @param {{get:() => object|null, subscribe:(fn:(env:object|null) => void) => () => void}} [opts.rosterStore]
 *   The roster reader; defaults to the Party Tracker's PartyRosterStore. Tests pass a fake, or a
 *   createPartyRosterStore() bound to fake storage, channel and window.
 * @param {() => void} [opts.onChange] Called after players change (e.g. to re-render).
 * @param {(err: Error) => void} [opts.onDisplayNamesLoadError] Called when the saved display names cannot be read.
 */
export function createPartyAdapter ({store, rosterStore = PartyRosterStore, onChange = () => {}, onDisplayNamesLoadError} = {}) {
	let engine = null;
	let env = null;
	let roster = [];
	let manual = [];
	let manualDefault = false;
	let manualDraft = null;
	let manualError = null;
	let manualWrite = Promise.resolve();
	let choice = null;
	let unsub = null;
	let offEngine = null;
	const names = new Map();
	const shorts = new Map();
	let displayNames = new Map();
	let displayDraft = null;
	let displayError = null;
	let displayWrite = Promise.resolve();
	let deciding = false;
	let seq = 0;

	const displayKey = (pid, source = engine?.s.party.source) => `${source}:${pid}`;
	const withDisplayNames = (source, players) => distinctShorts(players.map(({preferredName: _old, ...p}) => {
		const preferredName = displayNames.get(displayKey(p.id, source));
		return preferredName ? {...p, preferredName, short: preferredName, initials: initialsOf(preferredName)}
			: {...p, short: shortOf(p.name), initials: initialsOf(p.name)};
	}));
	const remember = (source, players) => {
		for (const p of players) {
			const key = displayKey(p.id, source);
			names.set(key, p.name);
			shorts.set(key, p.short);
		}
	};
	const manualPlayers = () => withDisplayNames("manual", manual.map(mapManual));
	const stale = {error: "The party changed. Review the current choices."};

	async function readNames () {
		const saved = await store?.pGet(DISPLAY_NAMES_KEY);
		return new Map(isObj(saved) ? Object.entries(saved).filter(([, value]) => typeof value === "string" && value.trim()) : []);
	}

	function saveNames (draft) {
		if (!engine?.canEdit()) return Promise.resolve(stale);
		displayDraft = draft;
		displayError = null;
		onChange();
		displayWrite = displayWrite.then(async () => {
			try {
				const update = (raw) => {
					const next = new Map(Object.entries(raw || {}));
					for (const [key, name] of draft) {
						if (next.get(key) !== displayNames.get(key)) throw new Error("This name changed in another journey. Export your draft before reloading");
						if (name) next.set(key, name); else next.delete(key);
					}
					return Object.fromEntries(next);
				};
				if (store.pUpdate) displayNames = new Map(Object.entries(await store.pUpdate(DISPLAY_NAMES_KEY, update)));
				else {
					const next = update(await store.pGet(DISPLAY_NAMES_KEY));
					await store.pSet(DISPLAY_NAMES_KEY, next);
					displayNames = new Map(Object.entries(next));
				}
			} catch (err) {
				const error = `Display name not saved: ${err.message || err}.`;
				if (displayDraft === draft) {
					displayError = error;
					onChange();
				}
				return {error};
			}
			if (displayDraft === draft) displayDraft = null;
			// The roster can be an unaccepted replacement. Relabel only the party actually in play.
			roster = withDisplayNames("roster", roster);
			if (choice && !choice.paused) {
				const {source, notice} = engine.s.party;
				apply(source, withDisplayNames(source, engine.players), notice);
				publishChoice(choice);
			} else onChange();
			return {applied: true};
		});
		return displayWrite;
	}

	function loadManual (saved) {
		manualDefault = !Array.isArray(saved);
		manual = manualDefault ? defaultManualParty() : saved.filter(isObj);
	}

	const copyManual = list => list.filter(isObj).map(r => ({...r, skillBonuses: {...r.skillBonuses}, ...(r.skillTiers ? {skillTiers: {...r.skillTiers}} : {})}));
	function setManual (list) {
		if (!engine?.canEdit()) return Promise.resolve(stale);
		const owner = engine;
		const next = copyManual(list);
		manualDraft = next;
		manualError = null;
		onChange();
		// Setup can keep editing the newest draft. Only a completed write may reach play or a party offer.
		manualWrite = manualWrite.then(async () => {
			try {
				if (store.pUpdate) {
					await store.pUpdate(MANUAL_KEY, saved => {
						if (JSON.stringify(saved ?? null) !== JSON.stringify(manualDefault ? null : manual)) throw new Error("The manual party changed in another journey. Export your draft before reloading");
						return next;
					});
				} else await store.pSet(MANUAL_KEY, next);
			} catch (err) {
				const error = `Manual party not saved: ${err.message || err}.`;
				if (manualDraft === next) {
					manualError = error;
					onChange();
				}
				return {error};
			}
			if (manualDraft === next) manualDraft = null;
			loadManual(next);
			if (choice) reconcile({editedManual: engine === owner && engine.s.party.source === "manual" && !choice.paused});
			return {applied: true};
		});
		return manualWrite;
	}

	function apply (source, players, notice = null) {
		remember(source, players);
		engine.setPlayers(players, {source, notice, manualDefault, ...attendanceMeta(source)});
	}

	const rosterIds = () => (env?.characters || []).map(c => mapCharacter(c, env?.settings)).filter(Boolean).map(p => p.id);
	const attendanceMeta = source => source === "roster" ? {
		ids: rosterIds(),
		absentIds: (env?.characters || []).filter(c => !isPartyMemberPresent(c)).map(c => `${c.id}`),
	} : {};

	function publishChoice ({pending = false, kept = false, paused = false} = {}) {
		choice = {
			pending,
			kept,
			paused,
			hasRoster: !!env,
			roster: roster.map(p => p.name),
			manual: manual.map(p => p.name),
		};
		onChange();
	}

	function reconcile ({initial = false, editedManual = false, kept = false} = {}) {
		const prior = engine.s.party;
		const paper = manualPlayers();
		const live = !prior.preferManual && !!env && (engine.isDawn || roster.length > 0 || env.characters.some(c => !isPartyMemberPresent(c)));
		const source = live ? "roster" : "manual";
		const players = live ? roster : paper;
		const ids = new Set(prior.ids ?? legacyIds(engine.s));
		const matches = (kind, list) => (!prior.source || kind === prior.source) && list.some(p => ids.has(p.id));
		// Setup edits retain m1–m4. A missing manual save must not turn those heroes back into placeholders.
		const sameManual = editedManual || ((!manualDefault || prior.manualDefault) && matches("manual", paper))
			|| (prior.source === "manual" && !paper.length && !ids.size);
		const sameRoster = prior.source === "roster" && rosterIds().some(id => ids.has(id));
		const pending = !engine.isDawn && !(live ? sameRoster || matches("roster", roster) : sameManual);
		if (pending) {
			// Restore a known manual party even when a live roster arrived while this journey was closed.
			if (live && sameManual && (initial || editedManual)) apply("manual", paper);
			const paused = !engine.players.length || (prior.source === "manual" && !sameManual);
			publishChoice({pending, kept: kept && !paused, paused});
			return;
		}
		const notice = initial || editedManual ? null
			: live && prior.source === "roster" ? rosterNotice(engine.players, players)
				: live ? "Linked to the Party Tracker"
					: prior.source === "roster" ? "The Party Tracker's party is gone — using the manual party" : null;
		if (initial || editedManual || !prior.preferManual) apply(source, players, notice);
		publishChoice();
	}

	// Both transports may fire, in either order. Read the published value, not an older queued message.
	function refreshRoster () {
		const next = readRoster(rosterStore);
		const players = withDisplayNames("roster", mapRoster(next));
		const absent = value => (value?.characters || []).filter(c => !isPartyMemberPresent(c));
		const changed = (!!env !== !!next && engine.isDawn) || JSON.stringify(absent(env)) !== JSON.stringify(absent(next)) || JSON.stringify(roster) !== JSON.stringify(players);
		const kept = choice?.kept && players.some(p => roster.some(r => r.id === p.id));
		env = next;
		roster = players;
		if (changed) reconcile({kept});
	}

	function isCurrentChoice (proposal) {
		if (choice !== proposal || manualDraft) return false;
		refreshRoster();
		return choice === proposal;
	}

	function listen () {
		if (unsub) return;
		try { unsub = rosterStore?.subscribe(refreshRoster) || null; } catch { unsub = null; }
	}
	function suspend () { unsub?.(); unsub = null; }

	function setEngine (eng) {
		offEngine?.();
		engine = eng;
		choice = null;
		env = readRoster(rosterStore);
		roster = withDisplayNames("roster", mapRoster(env));
		let dawn = engine.isDawn;
		offEngine = eng.subscribe(() => {
			if (dawn === eng.isDawn) return;
			dawn = eng.isDawn;
			if (dawn || !eng.players.length) reconcile({initial: true});
		});
		reconcile({initial: true});
	}

	async function decide (proposal, action) {
		if (!engine?.canEdit() || !proposal || proposal !== choice) return stale;
		if (manualDraft) return {error: manualError || "Wait for the manual party to finish saving."};
		const owner = engine;
		const keep = action === "keep";
		if (keep && (!choice.pending || choice.paused)) return stale;
		const source = keep ? engine.s.party.source : action;
		if (source === "manual" && store) {
			let saved;
			try { saved = await store.pGet(MANUAL_KEY); } catch (err) { return {error: `Couldn't check the manual party: ${err.message}`}; }
			if (choice !== proposal || manualDraft) return stale;
			const changed = Array.isArray(saved) ? manualDefault || JSON.stringify(saved.filter(isObj)) !== JSON.stringify(manual) : !manualDefault;
			if (changed) {
				loadManual(saved);
				reconcile({initial: true});
				return stale;
			}
		}
		const players = keep ? engine.players : source === "manual" ? manualPlayers() : roster;
		if (!["manual", "roster"].includes(source) || (!keep && source === "roster" && !env)) return stale;
		const attendance = keep && source === "roster" ? {ids: engine.s.party.ids} : attendanceMeta(source);
		const result = await engine.pChooseParty(players, {source, manualDefault, isCurrent: () => isCurrentChoice(proposal), ...attendance});
		if (result.applied && owner === engine && choice) {
			remember(source, players);
			const held = keep && source === "roster";
			if (choice === proposal) publishChoice({pending: held, kept: held});
			else reconcile({initial: true});
		}
		return result;
	}

	return {
		/** Load the roster or manual party, start listening, and give the players to this engine. */
		async pStart (eng) {
			await Promise.all([manualWrite, displayWrite]);
			const saved = await store?.pGet(MANUAL_KEY);
			try { displayNames = await readNames(); } catch (err) {
				if (!onDisplayNamesLoadError) throw err;
				onDisplayNamesLoadError(err);
			}
			loadManual(saved);
			setEngine(eng);
			listen();
		},
		setEngine,
		choice: () => choice,
		isCurrentChoice,
		acceptImportedManual (saved) {
			loadManual(saved);
			// Importing another trip is not consent to change a pending party decision.
			if (engine.s.party.source === "manual" && !choice.paused) apply("manual", manualPlayers());
			publishChoice(choice);
		},
		async decide (proposal, action) {
			if (deciding) return stale;
			deciding = true;
			try { return await decide(proposal, action); } finally { deciding = false; }
		},
		isDeciding: () => deciding,
		async pFlush () {
			await Promise.all([manualWrite, displayWrite]);
			return !deciding && !manualDraft && !displayDraft;
		},
		drafts: () => ({
			...(manualDraft ? {manualParty: copyManual(manualDraft)} : {}),
			...(displayDraft ? {displayNames: Object.fromEntries(displayDraft)} : {}),
		}),
		suspend,
		resume () { refreshRoster(); listen(); },
		stop () { suspend(); offEngine?.(); offEngine = null; choice = null; },
		status: () => ({
			source: engine?.s.party.source,
			count: engine?.players.length || 0,
			updatedAt: !choice?.pending && engine?.s.party.source === "roster" ? env?.updatedAt ?? null : null,
		}),
		/** Name of anyone who has been in the party this session (so a hero who left still has a name). */
		nameFor: (pid) => names.get(displayKey(pid)) ?? null,
		shortFor: (pid) => shorts.get(displayKey(pid)) ?? null,
		displayNameFor: (pid) => displayDraft?.get(displayKey(pid)) ?? displayNames.get(displayKey(pid)) ?? "",
		setDisplayName: (pid, value) => saveNames(new Map(displayDraft).set(displayKey(pid), value.trim())),
		displayStatus: () => ({saving: !!displayDraft && !displayError, error: displayError}),
		retryDisplayNames: () => displayError && displayDraft ? saveNames(displayDraft) : displayWrite,
		manualList: () => copyManual(manualDraft ?? manual),
		manualStatus: () => ({saving: !!manualDraft && !manualError, error: manualError}),
		retryManual: () => manualError && manualDraft ? setManual(manualDraft) : manualWrite,
		setManual,
		newManualId: () => `m-${Date.now().toString(36)}-${(seq++).toString(36)}`,
	};
}
