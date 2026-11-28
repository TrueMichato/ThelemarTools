import {expect, Page, Request} from "@playwright/test";
import {watchHubConsoleErrors} from "../hub/consoleErrorGate";

/**
 * Campaign reads a Character Sheet (or campaign page) may issue. Each one is a full HTTP refetch, so a quiet
 * realtime resync or an own-write echo must not trigger any of them.
 */
export const HUB_SHEET_CHURN_READ_KINDS = [
	"snapshot",
	"party-inventory",
	"transfers",
	"pending-actions",
	"outgoing-actions",
	"multi-target-inbox",
	"multi-target-outgoing",
	"roll-history",
	"character-projections",
	"context",
	"members",
	"character",
] as const;

export type HubSheetChurnReadKind = typeof HUB_SHEET_CHURN_READ_KINDS[number];

export function classifyHubRead (pathname: string): string | null {
	if (!pathname.startsWith("/api/")) return null;
	const campaign = pathname.match(/^\/api\/campaigns\/[^/]+\/(.+)$/);
	if (campaign) {
		const rest = campaign[1];
		const characterScoped = rest.match(/^characters\/[^/]+\/(pending-actions|outgoing-actions|roll-history)$/);
		if (characterScoped) return characterScoped[1];
		if (rest === "multi-target-operations/inbox") return "multi-target-inbox";
		if (rest === "multi-target-operations/outgoing") return "multi-target-outgoing";
		if (["snapshot", "party-inventory", "transfers", "character-projections", "context", "members", "events"].includes(rest)) return rest;
		return `campaign:${rest}`;
	}
	if (/^\/api\/characters\/[^/]+$/.test(pathname)) return "character";
	return `other:${pathname}`;
}

export interface HubSheetChurnMark {
	readIndex: number;
	resyncFrames: number;
	characterPatches: number;
	stashCueIndex: number;
}

export interface HubSheetChurnCounts {
	reads: Record<string, number>;
	resyncFrames: number;
	characterPatches: number;
	/** Received realtime events that may change what the party stash shows (each may cost one stash refetch). */
	stashCues: number;
}

function isStashCue (event: {type?: string; aggregateType?: string} | null | undefined): boolean {
	const type = event?.type || "";
	return type === "party_inventory.invalidated"
		|| type.startsWith("transfer.")
		|| (type === "character.projection.invalidated" && event?.aggregateType === "campaign");
}

export interface HubSheetInstrumentation {
	renders: number;
	partyRootMutations: number;
	flashes: string[];
}

export interface HubSheetTargetPickerState {
	isOpen: boolean;
	focusedTarget: string | null;
	targets: string[];
}

export interface HubSheetInteractionState {
	activeElementId: string | null;
	xpDraft: string | null;
	isXpEditOpen: boolean;
	isRollHistoryOpen: boolean;
	scrollTop: number;
}

/**
 * Records one page's campaign HTTP reads, character autosave PATCHes and realtime resync frames, and (for a
 * Character Sheet) counts full re-renders, party-stash DOM rewrites and transient loading/refresh notices.
 */
export class HubSheetChurnProbe {
	readonly page: Page;
	private readonly reads: Array<{kind: string; path: string}> = [];
	private resyncFrames = 0;
	private characterPatches = 0;
	private readonly stashCues: string[] = [];

	constructor (page: Page) {
		this.page = page;
		watchHubConsoleErrors(page.context());
		page.on("request", (request: Request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "PATCH" && /^\/api\/characters\/[^/]+$/.test(pathname)) {
				this.characterPatches++;
				return;
			}
			if (request.method() !== "GET") return;
			const kind = classifyHubRead(pathname);
			if (kind) this.reads.push({kind, path: pathname});
		});
		page.on("websocket", socket => {
			socket.on("framesent", frame => {
				if (typeof frame.payload === "string" && frame.payload.includes(`"type":"resync"`)) this.resyncFrames++;
			});
			socket.on("framereceived", frame => {
				if (typeof frame.payload !== "string" || !frame.payload.includes(`"event`)) return;
				let message: {event?: {type?: string; aggregateType?: string}; events?: Array<{type?: string; aggregateType?: string}>};
				try {
					message = JSON.parse(frame.payload);
				} catch {
					return;
				}
				for (const event of [message.event, ...(message.events || [])]) {
					if (isStashCue(event)) this.stashCues.push(`${event!.type}:${event!.aggregateType}`);
				}
			});
		});
	}

	mark (): HubSheetChurnMark {
		return {
			readIndex: this.reads.length,
			resyncFrames: this.resyncFrames,
			characterPatches: this.characterPatches,
			stashCueIndex: this.stashCues.length,
		};
	}

	countsSince (mark: HubSheetChurnMark): HubSheetChurnCounts {
		const reads: Record<string, number> = {};
		for (const {kind} of this.reads.slice(mark.readIndex)) reads[kind] = (reads[kind] || 0) + 1;
		return {
			reads,
			resyncFrames: this.resyncFrames - mark.resyncFrames,
			characterPatches: this.characterPatches - mark.characterPatches,
			stashCues: this.stashCues.length - mark.stashCueIndex,
		};
	}

	pathsSince (mark: HubSheetChurnMark): string[] {
		return this.reads.slice(mark.readIndex).map(({path}) => path);
	}

	/** Campaign read counts for every churn-prone endpoint (zero-filled), for exact comparisons. */
	static pickChurnReads (counts: HubSheetChurnCounts): Record<HubSheetChurnReadKind, number> {
		return Object.fromEntries(HUB_SHEET_CHURN_READ_KINDS.map(kind => [kind, counts.reads[kind] || 0])) as Record<HubSheetChurnReadKind, number>;
	}

	async waitForResyncTicks (mark: HubSheetChurnMark, ticks: number, {timeoutMs = 45_000}: {timeoutMs?: number} = {}): Promise<void> {
		await expect.poll(() => this.resyncFrames - mark.resyncFrames, {timeout: timeoutMs, intervals: [500]})
			.toBeGreaterThanOrEqual(ticks);
		// Let anything the last tick schedules issue its requests before the window closes.
		await this.page.waitForTimeout(1_500);
	}

	/** Wait until no campaign read has started for `quietMs`. */
	async waitForQuiet ({quietMs = 2_500, timeoutMs = 30_000}: {quietMs?: number; timeoutMs?: number} = {}): Promise<void> {
		const startedAt = Date.now();
		let lastCount = this.reads.length;
		let lastChangeAt = Date.now();
		while (Date.now() - lastChangeAt < quietMs) {
			if (Date.now() - startedAt > timeoutMs) throw new Error(`Campaign reads did not settle: ${JSON.stringify(this.reads.slice(-10))}`);
			await this.page.waitForTimeout(250);
			if (this.reads.length !== lastCount) {
				lastCount = this.reads.length;
				lastChangeAt = Date.now();
			}
		}
	}

	async getRealtimeSequence (): Promise<number> {
		return this.page.evaluate(() => (window as any).charSheet?._hubRealtime?._active?.client?._lastSequence ?? -1);
	}

	/**
	 * Count full Character Sheet re-renders, party-stash DOM rewrites and any transient loading/refresh notice
	 * (busy panels or "Refreshing"/"Rechecking"/"Loading"/"Retrying"/"Reconnecting" text) from now on.
	 */
	async installSheetInstrumentation (): Promise<void> {
		await this.page.evaluate(() => {
			const host = window as any;
			const sheet = host.charSheet;
			if (!sheet?._renderCharacter) throw new Error("Character Sheet is not loaded.");
			if (host.__hubSheetChurn) return;
			const record = {renders: 0, partyRootMutations: 0, flashes: [] as string[], renderSources: [] as string[]};
			host.__hubSheetChurn = record;
			const renderCharacter = sheet._renderCharacter;
			sheet._renderCharacter = function (...args: unknown[]) {
				record.renders++;
				record.renderSources.push((new Error().stack || "").split("\n").slice(2, 8).map(line => line.trim().replace(/\(https?:\/\/[^/]+\//, "(")).join(" < "));
				return renderCharacter.apply(this, args);
			};
			const flashText = /refreshing|rechecking|loading|retrying|reconnecting/i;
			const describe = (element: Element | null) => element
				? element.id || element.getAttribute("data-charsheet-party-inventory") !== null && "party-inventory" || String(element.className || element.nodeName).slice(0, 60)
				: "?";
			new MutationObserver(mutations => {
				const partyRoot = document.querySelector("[data-charsheet-party-inventory]");
				for (const mutation of mutations) {
					const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
					if (mutation.type === "attributes") {
						if (mutation.attributeName === "aria-busy" && target?.getAttribute("aria-busy") === "true") {
							record.flashes.push(`aria-busy:${describe(target)}`);
						}
						continue;
					}
					if (mutation.type === "characterData") {
						if (flashText.test(mutation.target.textContent || "")) record.flashes.push(`text:${describe(target)}:${(mutation.target.textContent || "").trim().slice(0, 80)}`);
						continue;
					}
					if (partyRoot && target && partyRoot.contains(target)) record.partyRootMutations++;
					for (const node of mutation.addedNodes) {
						const text = (node.textContent || "").trim();
						if (flashText.test(text)) record.flashes.push(`added:${describe(target)}:${text.slice(0, 80)}`);
					}
				}
			}).observe(document.body, {
				subtree: true,
				childList: true,
				characterData: true,
				attributes: true,
				attributeFilter: ["aria-busy"],
			});
		});
	}

	async resetSheetInstrumentation (): Promise<void> {
		await this.page.evaluate(() => {
			const record = (window as any).__hubSheetChurn;
			if (!record) throw new Error("Sheet instrumentation is not installed.");
			record.renders = 0;
			record.partyRootMutations = 0;
			record.flashes = [];
			record.renderSources = [];
		});
	}

	/** Call sites of every full re-render since the last reset, for diagnosing an unexpected one. */
	async readRenderSources (): Promise<string[]> {
		return this.page.evaluate(() => [...((window as any).__hubSheetChurn?.renderSources || [])]);
	}

	async readSheetInstrumentation (): Promise<HubSheetInstrumentation> {
		return this.page.evaluate(() => {
			const record = (window as any).__hubSheetChurn;
			if (!record) throw new Error("Sheet instrumentation is not installed.");
			return {renders: record.renders, partyRootMutations: record.partyRootMutations, flashes: [...record.flashes]};
		});
	}

	/** Autosave a current-HP edit on this page's open sheet and wait for the server to accept it. */
	async editSheetHp ({hp, fnGetServerHp}: {hp: number; fnGetServerHp: () => Promise<number>}): Promise<void> {
		await this.page.locator("#charsheet-ipt-hp-current").evaluate((input: HTMLInputElement, value) => {
			input.value = `${value}`;
			input.dispatchEvent(new Event("change", {bubbles: true}));
		}, hp);
		await expect.poll(fnGetServerHp, {timeout: 15_000}).toBe(hp);
	}

	/**
	 * Put the player mid-interaction: the header XP editor disclosure open with a typed but uncommitted amount
	 * focused, and the sheet scrolled away from the top.
	 */
	async beginInteraction ({xpDraft, scrollTop}: {xpDraft: string; scrollTop: number}): Promise<HubSheetInteractionState> {
		const details = this.page.locator("details.charsheet__xp-edit");
		await details.locator("summary").click();
		await expect(details).toHaveJSProperty("open", true);
		const input = this.page.locator("#charsheet-ipt-xp-add");
		await input.focus();
		await input.press("ControlOrMeta+a");
		await this.page.keyboard.type(xpDraft);
		await expect(input).toHaveValue(xpDraft);
		await this.page.evaluate(top => document.scrollingElement?.scrollTo(0, top), scrollTop);
		const state = await this.captureInteractionState();
		expect(state.activeElementId).toBe("charsheet-ipt-xp-add");
		expect(state.scrollTop, "The sheet must be scrollable for the scroll-position check to mean anything").toBeGreaterThan(0);
		return state;
	}

	/**
	 * Open the peer-target picker for a known spell and move keyboard selection onto one target, without choosing it.
	 */
	async beginPeerTargetSelection ({spellName, targetName}: {spellName: string; targetName: string}): Promise<HubSheetTargetPickerState> {
		await this.page.locator('a[href="#charsheet-tab-spells"]').click();
		const spell = this.page.locator(".charsheet__spell-item").filter({hasText: spellName}).first();
		await expect(spell).toBeVisible();
		await spell.locator(".charsheet__spell-cast").click();
		const picker = this.page.locator(".charsheet__peer-target-picker");
		await expect(picker).toBeVisible();
		const target = picker.getByRole("button", {name: `Request ${spellName} for ${targetName}`});
		await target.focus();
		await expect(target).toBeFocused();
		return this.capturePeerTargetPickerState();
	}

	async capturePeerTargetPickerState (): Promise<HubSheetTargetPickerState> {
		return this.page.evaluate(() => {
			const picker = document.querySelector(".charsheet__peer-target-picker");
			const isOpen = !!picker && picker.getClientRects().length > 0;
			const active = document.activeElement;
			return {
				isOpen,
				focusedTarget: isOpen && active && picker!.contains(active) ? active.getAttribute("aria-label") : null,
				targets: [...(picker?.querySelectorAll(".charsheet__peer-target-option") || [])].map(option => option.getAttribute("aria-label") || ""),
			};
		});
	}

	/** Confirm the keyboard-selected picker target and wait for the server to accept the request. */
	async confirmSelectedPeerTarget (): Promise<void> {
		const picker = this.page.locator(".charsheet__peer-target-picker");
		const response = this.page.waitForResponse(response => response.request().method() === "POST" && /\/actions$/.test(new URL(response.url()).pathname));
		await this.page.keyboard.press("Enter");
		const created = await response;
		expect(created.status(), await created.text()).toBe(201);
		await expect(picker).toBeHidden();
	}

	async captureInteractionState (): Promise<HubSheetInteractionState> {
		return this.page.evaluate(() => ({
			activeElementId: document.activeElement?.id || null,
			xpDraft: (document.getElementById("charsheet-ipt-xp-add") as HTMLInputElement | null)?.value ?? null,
			isXpEditOpen: !!(document.querySelector("details.charsheet__xp-edit") as HTMLDetailsElement | null)?.open,
			isRollHistoryOpen: !!document.querySelector(".charsheet__roll-history-wrapper")?.classList.contains("charsheet__roll-history--open"),
			scrollTop: Math.round(document.scrollingElement?.scrollTop ?? 0),
		}));
	}
}
