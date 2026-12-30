import {expect, type Page} from "@playwright/test";

/** A real, validated combat save with one foe and an unlinked ally; attendance must never remove the ally. */
export async function seedAttendanceEncounter (page: Page) {
	await page.goto("/encounterworkspace.html?ew=1");
	await page.locator("#encounter-workspace[aria-busy='false']").waitFor();
	await page.evaluate(async () => {
		const {monster} = await (await fetch("data/bestiary/bestiary-mm.json")).json();
		const goblin = monster.find((it: {name: string}) => it.name === "Goblin");
		if (!goblin) throw new Error("Missing fixture Goblin");
		const {EncounterWorkspaceState, EncounterWorkspaceStore} = await import(new URL("js/encounterworkspace/encounterworkspace-state.js", location.href).href);
		const {createEncounterPartyInstance} = await import(new URL("js/encounterworkspace/encounterworkspace-party.js", location.href).href);
		const state = EncounterWorkspaceState.validate({
			version: 4,
			sourceList: {name: "Attendance encounter", saveId: "attendance"},
			instances: [
				{id: "goblin", hash: "goblin_mm", monster: goblin, conditions: [], areaNotes: [], modifiers: [], statblockOperations: [], hp: {current: 7, max: 7, temp: 0}, initiative: 18},
				createEncounterPartyInstance({id: "manual-ally", name: "Unlinked ally", hpMax: 20, ac: 12, initiative: 1}),
			],
			selectedIds: [], omissions: [], groups: [], ungroupedIds: [], turn: {round: 0, activeId: null},
		});
		await new EncounterWorkspaceStore().pSave(state);
	});
	await page.goto("/encounterworkspace.html?ew=2");
	await page.locator("#ew-cockpit[aria-busy='false']").waitFor();
}

export async function readAttendanceEncounter (page: Page) {
	return page.evaluate(async () => {
		const {EncounterWorkspaceStore} = await import(new URL("js/encounterworkspace/encounterworkspace-state.js", location.href).href);
		return new EncounterWorkspaceStore().pLoad();
	});
}

export async function setAttendanceCombatInitiative (page: Page, name: string, total: number) {
	const row = page.locator(".ewc-row").filter({hasText: name});
	await row.locator(".ewc-row__init").click();
	await row.locator(".ewc-row__initin").fill(String(total));
	await row.locator(".ewc-row__initin").press("Enter");
	await expect(row.locator(".ewc-row__init")).toHaveText(String(total));
}

export type EncounterWorkspaceUi = "legacy" | "cockpit";

/**
 * Makes every load of `encounterworkspace.html` in this page open the given UI (`?ew=1` legacy, `?ew=2` cockpit),
 * including in-app navigation such as Bestiary's "Encounter Workspace" button, which links without `ew`.
 * An explicit `ew` already in the URL is left alone.
 */
export async function pinEncounterWorkspaceUi (page: Page, ui: EncounterWorkspaceUi): Promise<void> {
	await page.addInitScript(ew => {
		const url = new URL(globalThis.location.href);
		if (!url.pathname.endsWith("/encounterworkspace.html") || url.searchParams.has("ew")) return;
		url.searchParams.set("ew", ew);
		globalThis.history.replaceState(globalThis.history.state, "", `${url.pathname}${url.search}${url.hash}`);
	}, ui === "cockpit" ? "2" : "1");
}

/** Keeps a legacy spec guarding the legacy UI (`?ew=1`) whatever the router's default is. */
export const pinEncounterWorkspaceLegacyUi = (page: Page) => pinEncounterWorkspaceUi(page, "legacy");

/** Exercise the same projection and transport as the Party Tracker, including import provenance. */
export async function publishEncounterRoster (page: Page, chars: Record<string, unknown>[], agoMin = 0) {
	await page.evaluate(async ({chars, agoMin}) => {
		const {PartyRosterStore} = await import(new URL("js/partytracker/partytracker-roster.js", location.href).href);
		if (!chars.length) {
			if (!PartyRosterStore.clear()) throw new Error("Could not clear test roster");
			return;
		}
		if (!PartyRosterStore.publish(chars, {enableTgtt: false}, {now: Date.now() - agoMin * 60_000})) throw new Error("Could not publish test roster");
	}, {chars, agoMin});
}

/** Older/partial records don't pass through the current writer, which fills in defaults. */
export async function setEncounterRoster (page: Page, characters: Record<string, unknown>[], {notify = true} = {}) {
	await page.evaluate(async ({characters, notify}) => {
		const {PartyRosterStore} = await import(new URL("js/partytracker/partytracker-roster.js", location.href).href);
		const envelope = {v: 1, updatedAt: 1000, characters};
		if (!notify) localStorage.setItem(PartyRosterStore.ROSTER_KEY, JSON.stringify(envelope));
		else if (!PartyRosterStore.publishEnvelope(envelope)) throw new Error("Could not publish test roster");
	}, {characters, notify});
}

/** Change the roster after the button's check, while the queued recipe is reading the saved fight. */
export async function changeRosterDuringReviewSave (page: Page, characters: Record<string, unknown>[]) {
	await page.evaluate(chars => {
		const {StorageUtil} = globalThis as typeof globalThis & {StorageUtil: {pGetForPage: (key: string, options: {page: string}) => Promise<unknown>}};
		const read = StorageUtil.pGetForPage.bind(StorageUtil);
		StorageUtil.pGetForPage = async (key, options) => {
			if (key === "encounterWorkspaceState") {
				StorageUtil.pGetForPage = read;
				localStorage.setItem("partyRoster.v1", JSON.stringify({v: 1, updatedAt: 1000, characters: chars}));
			}
			return read(key, options);
		};
	}, characters);
}

type PartyFight = {instances: {id: string, party?: {characterId: string, ac: number}, hp: {current: number, max: number, temp: number}}[]};

export async function savedPartyCopies (page: Page) {
	return page.evaluate(async () => {
		const {EncounterWorkspaceStore} = await import(new URL("js/encounterworkspace/encounterworkspace-state.js", location.href).href);
		const saved: PartyFight = await new EncounterWorkspaceStore().pLoad();
		return saved.instances.filter(it => it.party).map(it => ({characterId: it.party?.characterId, hp: it.hp, ac: it.party?.ac}));
	});
}

/** A combat edit from the running engine, or one saved independently in another workspace. */
export async function changePartyCopyHp (page: Page, current: number, {external = false} = {}) {
	await page.evaluate(async ({current, external}) => {
		const {EncounterWorkspaceState, EncounterWorkspaceStore} = await import(new URL("js/encounterworkspace/encounterworkspace-state.js", location.href).href);
		const update = (fight: PartyFight) => {
			const member = fight.instances.find(it => it.party);
			if (!member) throw new Error("No party copy");
			return EncounterWorkspaceState.withHp(fight, {id: member.id, prop: "current", value: current});
		};
		if (external) {
			const store = new EncounterWorkspaceStore();
			await store.pSave(update(await store.pLoad()));
		} else {
			const {ewCockpit} = globalThis as typeof globalThis & {ewCockpit: {pCommit: (label: string, recipe: typeof update) => Promise<PartyFight | null>}};
			if (!await ewCockpit.pCommit("Edit combat HP", update)) throw new Error("Fight edit failed");
		}
	}, {current, external});
}

export async function reviewOverflow (page: Page, {night, largeText}: {night: boolean, largeText: boolean}) {
	return page.locator("dialog.ewc-add").evaluate((dialog, {night, largeText}) => {
		document.documentElement.classList.toggle("ve-night-mode", night);
		if (largeText) {
			const sizes = [dialog, ...dialog.querySelectorAll<HTMLElement>("*")].map(el => [el, parseFloat(getComputedStyle(el).fontSize)] as const);
			for (const [el, px] of sizes) el.style.fontSize = `${px * 2}px`;
		}
		return Math.max(...[dialog, ...dialog.querySelectorAll(".ewc-add__review, th, td, caption, button")].map(el => el.scrollWidth - el.clientWidth));
	}, {night, largeText});
}

export async function readEncounterCockpitLayout (page: Page) {
	return page.evaluate(() => {
		const rect = (selector: string) => {
			const el = document.querySelector<HTMLElement>(selector);
			if (!el) throw new Error(`Missing cockpit element: ${selector}`);
			const {left, top, right, bottom, width, height} = el.getBoundingClientRect();
			return {left, top, right, bottom, width, height, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth};
		};
		const bar = rect(".ewc-bar");
		const clusters = [".ewc-bar__enc", ".ewc-bar__turn", ".ewc-bar__tools"].map(rect);
		const turn = clusters[1];
		const turnChildren = [...document.querySelectorAll(".ewc-bar__turn > *")].map(el => el.getBoundingClientRect());
		return {
			bar,
			clusters,
			stage: rect(".ewc-stage"),
			statblock: rect(".ewc-sb"),
			turnChip: rect(".ewc-turnchip"),
			rail: rect(".ewc-rail"),
			dock: rect(".ewc-dock"),
			log: rect(".ewc-log"),
			viewportHeight: innerHeight,
			documentWidth: document.documentElement.scrollWidth,
			turnFits: turnChildren.every(child => child.left >= turn.left - 1 && child.right <= turn.right + 1),
		};
	});
}
