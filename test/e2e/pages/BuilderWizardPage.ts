import {Locator, Page, expect} from "@playwright/test";
import {waitForListItems, uiGate} from "../utils/waitHelpers";
import {fillSpellPickers} from "./spellPickerFill";

export interface SpeciesChoices {
	abilities: string[];
	language: string;
	spellAbility?: string;
}

/**
 * Page Object Model for the Character Builder wizard
 * Provides methods to navigate through each step
 */
export class BuilderWizardPage {
	readonly page: Page;

	// Navigation
	readonly btnPrev: Locator;
	readonly btnNext: Locator;
	readonly wizardContainer: Locator;

	// Step indicators
	readonly stepIndicators: Locator;

	// Race step
	readonly raceSearchInput: Locator;
	readonly raceList: Locator;
	readonly racePreview: Locator;
	readonly subraceSelect: Locator;

	// Class step
	readonly classSearchInput: Locator;
	readonly classList: Locator;
	readonly classPreview: Locator;
	readonly subclassSelect: Locator;
	readonly quickBuildLevelSlider: Locator;
	readonly quickBuildLevelDisplay: Locator;

	// Abilities step
	readonly abilityMethodSelect: Locator;

	// Background step
	readonly backgroundSearchInput: Locator;
	readonly backgroundList: Locator;
	readonly backgroundPreview: Locator;

	// Details step
	readonly nameInput: Locator;
	readonly personalityInput: Locator;
	readonly idealsInput: Locator;
	readonly bondsInput: Locator;
	readonly flawsInput: Locator;

	constructor (page: Page) {
		this.page = page;

		// Navigation
		this.btnPrev = page.locator("#charsheet-builder-prev");
		this.btnNext = page.locator("#charsheet-builder-next");
		this.wizardContainer = page.locator("#charsheet-builder");

		// Step indicators
		this.stepIndicators = page.locator(".charsheet__builder-step");

		// Race step
		this.raceSearchInput = page.locator("#builder-race-search");
		this.raceList = page.locator("#builder-race-list");
		this.racePreview = page.locator("#builder-race-preview");
		this.subraceSelect = page.locator("#builder-subrace-select");

		// Class step
		this.classSearchInput = page.locator("#builder-class-search");
		this.classList = page.locator("#builder-class-list");
		this.classPreview = page.locator("#builder-class-preview");
		this.subclassSelect = page.locator("#builder-subclass-select");
		this.quickBuildLevelSlider = page.locator("#builder-quickbuild-level-slider");
		this.quickBuildLevelDisplay = page.locator("#builder-quickbuild-level-display");

		// Abilities step
		this.abilityMethodSelect = page.locator('[data-testid="builder-ability-method"]');

		// Background step
		this.backgroundSearchInput = page.locator("#builder-bg-search");
		this.backgroundList = page.locator("#builder-bg-list");
		this.backgroundPreview = page.locator("#builder-bg-preview");

		// Details step
		this.nameInput = page.locator("#builder-name");
		this.personalityInput = page.locator("#builder-personality");
		this.idealsInput = page.locator("#builder-ideals");
		this.bondsInput = page.locator("#builder-bonds");
		this.flawsInput = page.locator("#builder-flaws");
	}

	/**
	 * Get the current step number (1-6)
	 */
	async getCurrentStep (): Promise<number> {
		const activeStep = this.page.locator(".charsheet__builder-step.active");
		const stepAttr = await activeStep.getAttribute("data-step");
		return parseInt(stepAttr || "1", 10);
	}

	/**
	 * Click Next to proceed to the next step
	 */
	async clickNext (): Promise<void> {
		await this.btnNext.click();
		// Wait for any toast messages (validation errors) or step change
		await this.page.waitForTimeout(500);
	}

	/**
	 * Click Previous to go back a step
	 */
	async clickPrev (): Promise<void> {
		await this.btnPrev.click();
		await this.page.waitForTimeout(200);
	}

	// ========== NAME STEP ==========

	/**
	 * Complete the Builder's opening "Name Your Character" step and advance.
	 *
	 * Tolerant by design: if the name step is not on screen (either because the
	 * wizard no longer opens on it, or because a caller already advanced past
	 * it) this is a no-op, so the harness survives a step-order change instead
	 * of hanging on a selector that will never appear.
	 *
	 * @returns `true` if the name step was filled and dismissed.
	 */
	async completeNameStep (name: string): Promise<boolean> {
		const input = this.page.locator("#builder-name-step");
		if (!(await input.isVisible().catch(() => false))) return false;
		await input.fill(name);
		await this.clickNext();
		return true;
	}

	// ========== RACE STEP ==========

	/**
	 * Ensure the wizard is on the Race step, dismissing the opening Name step
	 * if it is still showing.
	 *
	 * Called by the race selectors so every caller that drives the wizard
	 * directly (rather than via `createCharacterViaWizard`) is covered. A
	 * placeholder name is used; callers that care set the real one via
	 * `completeNameStep` or the final Details step.
	 */
	private async _ensureOnRaceStep (): Promise<void> {
		if (await this.raceList.isVisible().catch(() => false)) return;
		await this.completeNameStep("E2E Character");
	}

	/**
	 * Select a race by name from the list
	 */
	async selectRace (raceName: string): Promise<void> {
		await this._ensureOnRaceStep();
		await waitForListItems(this.page, "#builder-race-list");
		const raceItem = this.raceList.locator(`.charsheet__builder-list-item`).filter({
			has: this.page.locator(`.charsheet__builder-list-item-name`, {hasText: raceName}),
		});
		await raceItem.click();
		await this.page.waitForTimeout(100);
	}

	/**
	 * Select a race by exact name and source (e.g., "Human", "PHB")
	 */
	async selectRaceExact (raceName: string, sourceAbbv: string): Promise<void> {
		await this._ensureOnRaceStep();
		await waitForListItems(this.page, "#builder-race-list");
		// Skip separator/header rows that have no name node (would otherwise hang).
		const items = this.raceList.locator(`.charsheet__builder-list-item`).filter({
			has: this.page.locator(`.charsheet__builder-list-item-name`),
		});
		const count = await items.count();
		for (let i = 0; i < count; i++) {
			const item = items.nth(i);
			const nameEl = item.locator(`.charsheet__builder-list-item-name`);
			const sourceEl = item.locator(`.charsheet__builder-list-item-source`);
			const nameText = (await nameEl.textContent({timeout: 2000}).catch(() => "")) || "";
			const sourceText = (await sourceEl.textContent({timeout: 2000}).catch(() => "")) || "";
			// Match exact name (not containing subraces info) and source
			if (nameText.startsWith(raceName) && sourceText.includes(sourceAbbv)) {
				// Skip entries with subraces since we want the non-subrace version first
				if (!nameText.includes("subraces")) {
					// Scroll into view and click
					await item.scrollIntoViewIfNeeded();
					await item.click();
					await this.page.waitForTimeout(200);
					return;
				}
			}
		}
		// Fallback: try first match with subraces
		for (let i = 0; i < count; i++) {
			const item = items.nth(i);
			const nameEl = item.locator(`.charsheet__builder-list-item-name`);
			const sourceEl = item.locator(`.charsheet__builder-list-item-source`);
			const nameText = (await nameEl.textContent({timeout: 2000}).catch(() => "")) || "";
			const sourceText = (await sourceEl.textContent({timeout: 2000}).catch(() => "")) || "";
			if (nameText.startsWith(raceName) && sourceText.includes(sourceAbbv)) {
				await item.scrollIntoViewIfNeeded();
				await item.click();
				await this.page.waitForTimeout(200);
				return;
			}
		}
		throw new Error(`Could not find race "${raceName}" with source "${sourceAbbv}"`);
	}

	/**
	 * Select a subrace if the preview shows a subrace dropdown
	 */
	async selectSubrace (subraceName: string): Promise<void> {
		// The wizard renders option labels as `${SubraceName} (${SrcAbv})`
		// (e.g. "Clairnian (TGTT)"). Look up the matching <option> value
		// then `selectOption` by value so callers can pass the bare name.
		const opt = this.subraceSelect.locator("option").filter({hasText: subraceName}).first();
		const value = await opt.getAttribute("value");
		if (value == null) {
			throw new Error(`Subrace "${subraceName}" not found in subrace dropdown`);
		}
		await this.subraceSelect.selectOption({value});
		await this.page.waitForTimeout(100);
	}

	/**
	 * Check if subrace selection is available
	 */
	async hasSubraceSelection (): Promise<boolean> {
		return await this.subraceSelect.isVisible();
	}

	/**
	 * Tick the first available checkboxes in every racial-choice block
	 * (skills, tools, languages) until each block's "Selected: N/M" counter
	 * reaches its target. Required because validation in `_validateCurrentStep`
	 * for the race step blocks Next when `_selectedRacialSkills` /
	 * `_selectedRacialTools` are short of `_getRacialSkillChoiceCount` /
	 * `_getRacialToolChoiceCount`. (Languages are not validated but we still
	 * tick them so `Selected: 0/N` doesn't surface in failure diagnostics.)
	 *
	 * Idempotent — safe for races with no choices.
	 */
	async selectAllRacialChoices (choices?: SpeciesChoices): Promise<void> {
		if (choices) {
			const abilities = this.racePreview.locator("select[data-race-asi-key]:visible");
			await expect(abilities).toHaveCount(choices.abilities.length);
			for (const [i, ability] of choices.abilities.entries()) {
				await abilities.nth(i).selectOption(ability);
				await expect(abilities.nth(i)).toHaveValue(ability);
			}
			const languages = this.racePreview.locator(".charsheet__builder-racial-lang-selection");
			const choice = languages.locator(`input[type=checkbox][value=${JSON.stringify(choices.language)}]`);
			await choice.check();
			await expect(choice).toBeChecked();
			await expect(languages.locator("input:checked")).toHaveCount(1);
			if (choices.spellAbility) {
				const casting = this.racePreview.locator(".charsheet__builder-spell-ability-choice select:visible");
				await casting.selectOption(choices.spellAbility);
				await expect(casting).toHaveValue(choices.spellAbility);
			}
		}
		const sections = [
			".charsheet__builder-racial-skill-selection",
			".charsheet__builder-racial-tool-selection",
			...(choices ? [] : [".charsheet__builder-racial-lang-selection"]),
		];
		for (const sectionSel of sections) {
			const sectionLocs = this.page.locator(sectionSel);
			const sectionCount = await sectionLocs.count();
			for (let s = 0; s < sectionCount; s++) {
				const section = sectionLocs.nth(s);
				const checkboxes = section.locator("input[type='checkbox']");
				const cbCount = await checkboxes.count();
				if (cbCount === 0) continue;
				// Parse "Selected: N/M" to find target.
				const counterText = (await section.textContent()) || "";
				const match = counterText.match(/Selected:\s*(\d+)\s*\/\s*(\d+)/i);
				const target = match ? parseInt(match[2], 10) : 1;
				let selected = 0;
				for (let i = 0; i < cbCount && selected < target; i++) {
					const cb = checkboxes.nth(i);
					try {
						if (!(await cb.isVisible())) continue;
						if (await cb.isDisabled()) continue;
						if (await cb.isChecked()) { selected++; continue; }
						await cb.check();
						await this.page.waitForTimeout(40);
						if (await cb.isChecked()) selected++;
					} catch { /* fall through to next checkbox */ }
				}
			}
		}
	}

	// ========== CLASS STEP ==========

	/**
	 * Select a class by name from the list
	 */
	async selectClass (className: string): Promise<void> {
		await waitForListItems(this.page, "#builder-class-list");
		const classItem = this.classList.locator(`.charsheet__builder-list-item`).filter({
			has: this.page.locator(`.charsheet__builder-list-item-name`, {hasText: className}),
		});
		await classItem.click();
		await this.page.waitForTimeout(100);
	}

	/**
	 * Select a class by exact name and source (e.g., "Fighter", "PHB")
	 */
	async selectClassExact (className: string, sourceAbbv: string): Promise<void> {
		await waitForListItems(this.page, "#builder-class-list");
		const items = this.classList.locator(`.charsheet__builder-list-item`).filter({
			has: this.page.locator(`.charsheet__builder-list-item-name`),
		});
		const count = await items.count();
		for (let i = 0; i < count; i++) {
			const item = items.nth(i);
			const nameEl = item.locator(`.charsheet__builder-list-item-name`);
			const sourceEl = item.locator(`.charsheet__builder-list-item-source`);
			const nameText = (await nameEl.textContent({timeout: 2000}).catch(() => "")) || "";
			const sourceText = (await sourceEl.textContent({timeout: 2000}).catch(() => "")) || "";
			if (nameText === className && sourceText.includes(sourceAbbv)) {
				await item.click();
				await this.page.waitForTimeout(100);
				return;
			}
		}
		throw new Error(`Could not find class "${className}" with source "${sourceAbbv}"`);
	}

	/**
	 * Select a subclass from the dropdown
	 */
	async selectSubclass (subclassName: string): Promise<void> {
		await this.subclassSelect.selectOption({label: subclassName});
		await this.page.waitForTimeout(100);
	}

	async setQuickBuildTargetLevel (level: number): Promise<void> {
		await this.quickBuildLevelSlider.waitFor({state: "visible", timeout: 10000});
		await this.quickBuildLevelSlider.evaluate((element, value) => {
			const input = /** @type {HTMLInputElement} */ (element);
			input.value = String(value);
			input.dispatchEvent(new Event("input", {bubbles: true}));
		}, level);
		await expect(this.quickBuildLevelDisplay).toHaveText(String(level));
	}

	async expectDivineSoulAffinityModalVisible (): Promise<void> {
		await expect(this.page.locator(".ui-modal__inner").filter({hasText: "Divine Soul Affinity"}).last()).toBeVisible();
	}

	async selectDivineSoulAffinity (affinityName: string): Promise<void> {
		const modal = this.page.locator(".ui-modal__inner").filter({hasText: "Divine Soul Affinity"}).last();
		await modal.waitFor({state: "visible", timeout: 10000});
		const select = modal.locator("select").first();
		await select.selectOption({label: affinityName});
		await modal.getByRole("button", {name: "OK"}).click();
		await modal.waitFor({state: "hidden", timeout: 10000});
	}

	/**
	 * Check if subclass selection is available
	 */
	async hasSubclassSelection (): Promise<boolean> {
		return await this.subclassSelect.isVisible();
	}

	/**
	 * Classes that gain their subclass at LEVEL 1 (PHB-2014 Sorcerer, Warlock, Cleric,
	 * Druid…) render the choice inside the Builder's Class step as a radio list, not as
	 * the `#builder-subclass-select` dropdown `selectSubclass()` drives. Before this
	 * existed the harness had no way to pick one at all: `createCharacterViaWizard`
	 * silently produced `subclass: null`, and only the L3 Level-Up path could ever set a
	 * subclass — so every PHB-2014 preset whose subclass arrives at L1 built a bare class.
	 *
	 * @see js/charactersheet/charactersheet-builder.js `_renderClassSubclassSelection`
	 */
	async hasLevel1SubclassSelection (): Promise<boolean> {
		return await this.page.locator(".charsheet__builder-subclass-list").isVisible().catch(() => false);
	}

	/**
	 * Pick a level-1 subclass from the Builder's Class step.
	 * @param subclassName Exact rendered subclass name.
	 * @param subclassSource Optional JSON source key; disambiguates same-named
	 *   subclasses by the rendered abbreviation next to the label.
	 */
	async selectLevel1Subclass (subclassName: string, subclassSource?: string): Promise<void> {
		const list = this.page.locator(".charsheet__builder-subclass-list");
		await list.waitFor({state: "visible", timeout: 10000});
		let option = list.locator(".charsheet__builder-subclass-option")
			.filter({hasText: subclassName});
		if (subclassSource) {
			const abbv = await this.page.evaluate(
				(src) => (globalThis as any).Parser?.sourceJsonToAbv?.(src) ?? src,
				subclassSource,
			);
			const scoped = option.filter({hasText: abbv});
			if (await scoped.count()) option = scoped;
		}
		const radio = option.first().locator("input[type=radio]");
		if (!await radio.count()) {
			const seen = await list.locator(".charsheet__builder-subclass-option").allInnerTexts();
			throw new Error(`Level-1 subclass "${subclassName}" not offered. seen=[${seen.join(" | ")}]`);
		}
		await radio.check();
		// The change handler resolves the full subclass, may open a named-choice modal,
		// and re-renders the class preview. Give it room before the next picker runs.
		await this.page.waitForTimeout(400);
	}

	/**
	 * Select skill proficiency if available
	 */
	async selectSkillProficiency (skillName: string): Promise<void> {
		const checkbox = this.page.locator(`[data-testid="builder-skill-${skillName.toLowerCase()}"]`);
		if (await checkbox.isVisible()) {
			await checkbox.check();
		}
	}

	/**
	 * Select the first N available skill checkboxes (for class skill proficiency)
	 */
	async selectFirstAvailableSkills (count: number): Promise<void> {
		// Scope to the class-step skill section so we don't accidentally
		// tick checkboxes in the sibling expertise / weapon-mastery / racial
		// sections, which all reuse the `.charsheet__builder-skill-checkbox`
		// label class.
		const classSkillSection = this.page.locator(".charsheet__builder-skill-selection").first();
		const scope = (await classSkillSection.count()) > 0
			? classSkillSection
			: this.page;
		const skillCheckboxes = scope.locator(".charsheet__builder-skill-checkbox input[type='checkbox']");
		const visibleCount = await skillCheckboxes.count();
		let selected = 0;
		for (let i = 0; i < visibleCount && selected < count; i++) {
			const checkbox = skillCheckboxes.nth(i);
			try {
				if (!(await checkbox.isVisible())) continue;
				if (await checkbox.isDisabled()) continue;          // already proficient (e.g. from background)
				if (await checkbox.isChecked()) continue;
				await checkbox.check();
				await this.page.waitForTimeout(50);
				if (await checkbox.isChecked()) selected++;
			} catch {
				// At capacity or option became unavailable — try next.
			}
		}
	}

	/**
	 * Top the class-step skill picker up to the number the class actually
	 * requires, reading the live `Selected: X/Y` counter.
	 *
	 * Presets carry a hand-written `skillCount`, which drifts whenever a class
	 * changes how many skills it grants (and TGTT classes differ from their
	 * PHB counterparts). An under-filled picker silently gates Next, so the
	 * wizard stalls on the Class step rather than failing loudly.
	 */
	async topUpClassSkillsToRequired (): Promise<void> {
		const section = this.page.locator(".charsheet__builder-skill-selection").first();
		if (await section.count() === 0) return;

		const counter = section.locator(".skill-count").first();
		if (await counter.count() === 0) return;

		const text = (await section.textContent().catch(() => "")) || "";
		const match = text.match(/Selected:\s*(\d+)\s*\/\s*(\d+)/);
		if (!match) return;

		const remaining = parseInt(match[2], 10) - parseInt(match[1], 10);
		if (remaining > 0) await this.selectFirstAvailableSkills(remaining);
	}

	async selectClassToolProficiency (category: "artisan" | "instrument"): Promise<void> {
		const section = this.page.locator(".charsheet__builder-tool-choice").first();
		await expect(section).toBeVisible();
		const selects = section.locator("select");
		await selects.first().selectOption(category);
		const tool = selects.nth(1);
		await expect(tool).toBeVisible();
		expect(await tool.locator("option").count()).toBeGreaterThan(1);
		await tool.selectOption({index: 1});
		expect(await tool.inputValue()).not.toBe("");
	}

	async selectClassInstruments (count: number): Promise<void> {
		const selects = this.page.locator(".charsheet__builder-tool-choice select");
		await expect(selects).toHaveCount(count);
		const chosen = new Set<string>();
		for (let ix = 0; ix < count; ++ix) {
			const select = selects.nth(ix);
			const options = await select.locator("option").evaluateAll(items =>
				items.map((item: HTMLOptionElement) => item.value).filter(Boolean));
			const next = options.find(value => !chosen.has(value));
			if (!next) throw new Error(`No distinct starting instrument remains for slot ${ix + 1}`);
			await select.selectOption(next);
			chosen.add(next);
			expect(await select.inputValue()).toBe(next);
		}
	}

	/**
	 * Fill every optional-feature group on the current step up to the count it
	 * declares ("Choose N" / "Selected: x/N"), skipping combat-method DOM.
	 *
	 * `selectFirstAvailableOptionalFeatures(count)` walks labels in document
	 * order until it has ticked `count` boxes, which is fine when a class has a
	 * single group but silently under-fills when it has several — MCDM's Talent
	 * opens with THREE required groups at level 1 (1st-Order Powers ×4, Powers
	 * Known ×2, plus the class skill picker). Under-filling leaves Next gated
	 * and the wizard stalls with no diagnostic.
	 *
	 * Reads each section's own counter, so it is a no-op for every group already
	 * satisfied and never over-picks (the builder rejects clicks past the cap).
	 */
	async topUpOptionalFeatureGroupsToRequired (): Promise<void> {
		const sections = this.page.locator(".charsheet__builder-opt-feat-section");
		const nSections = await sections.count();
		for (let s = 0; s < nSections; s++) {
			const section = sections.nth(s);
			const isCombatMethodSection = await section.evaluate(
				(el: HTMLElement) => !!el.closest(".charsheet__builder-combat-methods"),
			).catch(() => false);
			if (isCombatMethodSection) continue;

			const text = (await section.textContent().catch(() => "")) || "";
			const match = text.match(/Selected:\s*(\d+)\s*\/\s*(\d+)/);
			if (!match) continue;
			let remaining = parseInt(match[2], 10) - parseInt(match[1], 10);
			if (remaining <= 0) continue;

			const boxes = section.locator("input[type='checkbox']");
			const nBoxes = await boxes.count();
			for (let i = 0; i < nBoxes && remaining > 0; i++) {
				const cb = boxes.nth(i);
				try {
					if (!(await cb.isVisible())) continue;
					if (await cb.isChecked()) continue;
					await cb.scrollIntoViewIfNeeded();
					await cb.check({timeout: 1500});
					await this.page.waitForTimeout(100);
					if (await cb.isChecked()) remaining--;
				} catch { /* keep scanning — a rejected click just means the cap was hit */ }
			}
		}
	}

	/**
	 * Pick traditions then methods inside the TGTT
	 * `.charsheet__builder-combat-methods` region. No-op when absent.
	 * Reads `Selected: N/M` counters to know how many to pick.
	 */
	async selectCombatTraditionsAndMethods (): Promise<void> {
		const section = this.page.locator(".charsheet__builder-combat-methods").first();
		if ((await section.count()) === 0) return;

		const parseCount = async (label: string): Promise<number> => {
			const txt = await section.locator(label).first().textContent({timeout: 1000}).catch(() => "");
			const m = (txt || "").match(/(\d+)/);
			return m ? parseInt(m[1], 10) : 0;
		};

		// 1) Traditions — `Selected: <span class="tradition-count">N</span>/M`
		const tradHeader = await section.locator(".charsheet__builder-traditions").first().textContent().catch(() => "");
		const tradTarget = (() => {
			const m = (tradHeader || "").match(/Choose\s+(\d+)/i);
			return m ? parseInt(m[1], 10) : 2;
		})();
		const tradBoxes = section.locator(".charsheet__builder-tradition-list input[type='checkbox']");
		const nTrad = await tradBoxes.count();
		let pickedTrad = 0;
		for (let i = 0; i < nTrad && pickedTrad < tradTarget; i++) {
			const cb = tradBoxes.nth(i);
			try {
				if (!(await cb.isVisible())) continue;
				if (await cb.isChecked()) { pickedTrad++; continue; }
				await cb.check();
				await this.page.waitForTimeout(80);
				if (await cb.isChecked()) pickedTrad++;
			} catch { /* capacity */ }
		}

		// Wait for the methods list to render after traditions are picked.
		await this.page.waitForTimeout(250);

		// 2) Methods — header reads "Choose N (max degree: …)"
		const methHeader = await section.locator(".charsheet__builder-methods").first().textContent().catch(() => "");
		const methTarget = (() => {
			const m = (methHeader || "").match(/Choose\s+(\d+)/i);
			return m ? parseInt(m[1], 10) : 3;
		})();
		const methBoxes = section.locator(".charsheet__builder-method-list input[type='checkbox']");
		const nMeth = await methBoxes.count();
		let pickedMeth = 0;
		for (let i = 0; i < nMeth && pickedMeth < methTarget; i++) {
			const cb = methBoxes.nth(i);
			try {
				if (!(await cb.isVisible())) continue;
				if (await cb.isChecked()) { pickedMeth++; continue; }
				await cb.check();
				await this.page.waitForTimeout(50);
				if (await cb.isChecked()) pickedMeth++;
			} catch { /* capacity */ }
		}
	}


	/**
	 * Pick a value for every empty class-feature language dropdown
	 * (`#class-lang-choice-*`), e.g. Ranger's Deft Explorer. Picks the first
	 * non-empty option per dropdown to avoid duplicate-language validation.
	 */
	async selectAllClassFeatureLanguages (): Promise<void> {
		const sections = this.page.locator(".charsheet__builder-class-lang-selection");
		const nSections = await sections.count();
		if (nSections === 0) return;

		for (let s = 0; s < nSections; s++) {
			const section = sections.nth(s);

			// Drive off the section's OWN live counter ("Selected: 0/1") rather
			// than a guessed count — both the Thieves' Cant and Forked Tongue
			// regions render it, with different counter spans but identical text.
			const readCounts = async (): Promise<{sel: number; req: number}> => {
				const txt = (await section.textContent().catch(() => "")) || "";
				const m = /Selected:\s*(\d+)\s*\/\s*(\d+)/.exec(txt);
				return m ? {sel: Number(m[1]), req: Number(m[2])} : {sel: 0, req: 0};
			};

			let {sel, req} = await readCounts();
			if (req === 0 || sel >= req) continue;

			// Primary: the grouped checkbox-pill widget this picker actually
			// uses (same one as the race / background language choosers).
			// Skip pills the product has hidden (source/search filter) or
			// disabled (max reached) — clicking those is what produced the
			// "You can only choose 1 options." toasts.
			const pills = section.locator(
				".charsheet__builder-lang-pill:not(.charsheet__builder-lang-pill--hidden)"
				+ ":not(.charsheet__builder-lang-pill--disabled) input[type='checkbox']",
			);
			const nPills = await pills.count();
			for (let i = 0; i < nPills && sel < req; i++) {
				const cb = pills.nth(i);
				try {
					if (await cb.isChecked()) continue;
					await cb.check({timeout: uiGate(2000)});
					await this.page.waitForTimeout(60);
				} catch { continue; }
				({sel} = await readCounts());
			}
			if (sel >= req) continue;

			// Fallback: legacy <select>-based pickers. Never touch the source
			// filter — selecting a source hides most of the language list and
			// leaves the picker unfillable.
			const selects = section.locator("select:not(.charsheet__builder-lang-source-filter)");
			const total = await selects.count();
			const used = new Set<string>();
			for (let i = 0; i < total && sel < req; i++) {
				const sl = selects.nth(i);
				const current = await sl.inputValue().catch(() => "");
				if (current) { used.add(current); continue; }
				const opts = sl.locator("option");
				const optCount = await opts.count();
				for (let j = 1; j < optCount; j++) {
					const v = await opts.nth(j).getAttribute("value");
					if (!v || used.has(v)) continue;
					await sl.selectOption(v).catch(() => null);
					used.add(v);
					break;
				}
				({sel} = await readCounts());
			}
		}
	}

	/**
	 * Tick the first N available expertise checkboxes inside the class step's
	 * `.charsheet__builder-expertise-selection` region. No-op when the
	 * selected class doesn't expose early-level expertise (Rogue/Bard/Ranger).
	 */
	async selectFirstAvailableExpertise (count: number = 4): Promise<void> {
		const expertiseSection = this.page.locator(".charsheet__builder-expertise-selection").first();
		if ((await expertiseSection.count()) === 0) return;
		await this.page.waitForTimeout(150);
		const boxes = expertiseSection.locator("input[type='checkbox']");
		const total = await boxes.count();
		let selected = 0;
		for (let i = 0; i < total && selected < count; i++) {
			const cb = boxes.nth(i);
			try {
				if (!(await cb.isVisible())) continue;
				if (await cb.isDisabled()) continue;
				if (await cb.isChecked()) continue;
				await cb.check();
				await this.page.waitForTimeout(50);
				if (await cb.isChecked()) selected++;
			} catch { /* capacity hit */ }
		}
	}

	/**
	 * Select the first N available weapon mastery checkboxes (for PHB'24 Fighter/other martial classes)
	 */
	async selectFirstAvailableWeaponMasteries (count: number): Promise<void> {
		// Weapon mastery checkboxes have a title attribute with "Mastery:" on parent label
		const masteryCheckboxes = this.page.locator(".charsheet__builder-skill-checkbox input[type='checkbox']").filter({
			has: this.page.locator("xpath=ancestor::label[@title]"),
		});

		if (await masteryCheckboxes.count() === 0) {
			return;
		}

		let selected = 0;
		const visibleCount = await masteryCheckboxes.count();
		for (let i = 0; i < visibleCount && selected < count; i++) {
			const checkbox = masteryCheckboxes.nth(i);
			try {
				if (await checkbox.isVisible() && !(await checkbox.isChecked())) {
					await checkbox.check();
					await this.page.waitForTimeout(50);
					if (await checkbox.isChecked()) {
						selected++;
					}
				}
			} catch {
				// Handler may reject — at capacity, stop trying
				break;
			}
		}
	}

	/**
	 * Select first available optional features (fighting styles, divine order, eldritch invocations, etc.)
	 * Handles multiple UI patterns: label-wrapped checkboxes and bare checkbox containers.
	 *
	 * IMPORTANT: This helper deliberately EXCLUDES combat-method DOM
	 * (`.charsheet__builder-method-item`, `.charsheet__builder-combat-methods label`).
	 * Combat traditions and methods are owned exclusively by
	 * `selectCombatTraditionsAndMethods()` because they have strict per-level
	 * grant counts that this generic picker would over-fill, exhausting the
	 * 1st-degree pool before subclass features arrive (e.g. Arcane Archer L3).
	 * See CS-BUG-003 for context.
	 */
	async selectFirstAvailableOptionalFeatures (count: number): Promise<void> {
		await this.page.waitForTimeout(300);

		let selected = 0;

		// Broad approach: find clickable labels/containers with checkboxes
		// across optional feature sections (fighting styles, EI, divine order, etc.).
		// Combat method selectors are intentionally absent — see method docstring.
		//
		// NOTE: `.charsheet__builder-optional-features` is a parent container
		// that *also* wraps the Combat Methods sub-section, so a naive
		// descendant `label` selector still bleeds into combat-method DOM.
		// We filter those out at runtime by skipping any label that is
		// inside a `.charsheet__builder-combat-methods` ancestor or that
		// IS a combat-method item.
		const allOptFeatLabels = this.page.locator(
			".charsheet__builder-opt-feat-item, " +
			".charsheet__builder-opt-feat-section label, " +
			".charsheet__builder-optional-features label",
		);

		const labelCount = await allOptFeatLabels.count();
		for (let i = 0; i < labelCount && selected < count; i++) {
			const label = allOptFeatLabels.nth(i);

			// Hard-skip any combat-method DOM — these are owned by
			// `selectCombatTraditionsAndMethods()`. See docstring above.
			const isCombatMethodLabel = await label.evaluate((el: HTMLElement) => {
				return el.classList.contains("charsheet__builder-method-item")
					|| el.classList.contains("charsheet__builder-tradition-item")
					|| !!el.closest(".charsheet__builder-combat-methods");
			}).catch(() => false);
			if (isCombatMethodLabel) continue;

			const checkbox = label.locator("input[type='checkbox']");
			if (await label.isVisible() && await checkbox.count() > 0 && !(await checkbox.isChecked())) {
				await label.scrollIntoViewIfNeeded();
				// Click the checkbox directly — hover-link <a> tags inside
				// the label can intercept label clicks otherwise.
				try {
					await checkbox.check({timeout: 1500});
				} catch {
					try { await label.click({timeout: 1500}); } catch { /* ignore */ }
				}
				await this.page.waitForTimeout(120);
				if (await checkbox.isChecked()) selected++;
			}
		}

		if (selected >= count) return;

		// Fallback: try known Fighting Style names
		const knownFightingStyles = ["Archery", "Defense", "Dueling", "Great Weapon Fighting", "Protection", "Two-Weapon Fighting"];
		for (const styleName of knownFightingStyles) {
			if (selected >= count) break;
			const label = this.page.locator(`label:has(input[type="checkbox"]):has-text("${styleName}")`);
			if (await label.count() > 0 && await label.first().isVisible()) {
				const cb = label.first().locator("input[type='checkbox']");
				if (await cb.count() > 0 && !(await cb.isChecked())) {
					await label.first().click();
					await this.page.waitForTimeout(100);
					if (await cb.isChecked()) selected++;
				}
			}
		}
	}

	/**
	 * Fill every empty class-feat progression dropdown (Fighter "Class Feats",
	 * TGTT feat progressions, etc.).
	 *
	 * These render as `.charsheet__opt-feat-progression-slot > select` and gate
	 * the Class step: `_validateOptFeatureFeatProgressionPicks` requires both a
	 * chosen feat AND a complete choice-spec for it. To stay deterministic and
	 * fast the helper prefers the first option that renders NO additional
	 * choices; only if every candidate needs sub-choices does it fall back to
	 * the first option plus a best-effort auto-fill.
	 *
	 * No-op when no progression slots are present.
	 *
	 * @param maxCandidates - cap on how many options to probe per slot.
	 * @param preferredNamePattern - optional regex tested against each
	 *   option's visible text (e.g. `/^archery /i`). Matching candidates are
	 *   tried FIRST, before falling back to DOM order. Some homebrew sources
	 *   (e.g. GrimHollowPG24) inject extra same-category feats that can sort
	 *   alphabetically ahead of the "obvious" pick (e.g. "Advanced Weapon
	 *   Proficiency (FS)" sorts before "Archery" for XPHB Fighting Style) —
	 *   pass this when a test needs a SPECIFIC, deterministic pick to probe
	 *   that pick's mechanical effect, rather than whatever lands first.
	 */
	async selectClassFeatProgressions (maxCandidates = 30, preferredNamePattern?: RegExp): Promise<void> {
		const slots = this.page.locator(".charsheet__opt-feat-progression-slot");
		const slotCount = await slots.count();

		for (let i = 0; i < slotCount; i++) {
			const slot = slots.nth(i);
			const select = slot.locator("select").first();
			if (await select.count() === 0) continue;
			if (await select.inputValue()) continue; // already chosen

			const options: {value: string; text: string}[] = await select
				.locator("option")
				.evaluateAll(opts => (opts as HTMLOptionElement[])
					.filter(o => o.value)
					.map(o => ({value: o.value, text: o.textContent || ""})));
			if (!options.length) continue;

			let values = options.map(o => o.value);
			if (preferredNamePattern) {
				const preferred = options.filter(o => preferredNamePattern.test(o.text)).map(o => o.value);
				if (preferred.length) {
					const rest = values.filter(v => !preferred.includes(v));
					values = [...preferred, ...rest];
				}
			}

			const choices = slot.locator(".charsheet__opt-feat-progression-choices");
			let settled = false;
			for (const value of values.slice(0, maxCandidates)) {
				await select.selectOption(value);
				await this.page.waitForTimeout(80);
				// A choice-free feat leaves the choices container empty — nothing
				// else to satisfy, so this pick can't block validation.
				if (await choices.locator("select, button, input").count() === 0) {
					settled = true;
					break;
				}
			}

			if (!settled) {
				await select.selectOption(values[0]);
				await this.page.waitForTimeout(150);
				await this.autoFillRemainingSelections();
			}
		}
	}

	/**
	 * Select first available feature options (specialties embedded in class features).
	 * These are different from optional features - they're choices within a feature itself.
	 * Uses .charsheet__builder-feat-opt-* selectors.
	 */
	async selectFirstAvailableFeatureOptions (count: number): Promise<void> {
		await this.page.waitForTimeout(300);

		let selected = 0;

		// Feature options use label elements with checkboxes inside
		// Clicking the label toggles the checkbox
		let featureOptLabels = this.page.locator(".charsheet__builder-feat-opt-item");

		if (await featureOptLabels.count() === 0) {
			// Try the container
			featureOptLabels = this.page.locator(".charsheet__builder-feat-opt-section label");
		}

		const visibleCount = await featureOptLabels.count();
		for (let i = 0; i < visibleCount && selected < count; i++) {
			const label = featureOptLabels.nth(i);
			const checkbox = label.locator("input[type='checkbox']");
			if (await label.isVisible() && await checkbox.count() > 0 && !(await checkbox.isChecked())) {
				await label.click();
				await this.page.waitForTimeout(100);
				selected++;
			}
		}
	}

	/**
	 * Auto-fill all remaining required selections on the current builder step.
	 * Uses jQuery to trigger checkbox changes (the app uses jQuery event handlers).
	 */
	async autoFillRemainingSelections (): Promise<void> {
		// Strategy: Find all "Selected: X / Y" where X < Y, then walk up the DOM
		// to find and check unchecked checkboxes until the count is met.
		// Run multiple passes to handle cascading dependencies.
		for (let pass = 0; pass < 3; pass++) {
			for (let pick = 0; pick < 12; pick++) {
				const clicked = await this.page.evaluate(() => {
					for (const grid of Array.from(document.querySelectorAll<HTMLElement>("[data-feat-ability-grid]"))) {
						if (!grid.offsetHeight) continue;
						const required = Number(grid.dataset.required);
						const selected = grid.querySelectorAll('[aria-pressed="true"]').length;
						if (selected >= required) continue;
						const next = grid.querySelector<HTMLButtonElement>('button:not(:disabled)[aria-pressed="false"]');
						if (next) { next.click(); return true; }
					}
					return false;
				});
				if (!clicked) break;
			}
			await this.page.evaluate(() => {
				const $ = (window as any).jQuery || (window as any).$;
				if (!$) return;

				// Use a more aggressive approach: find ALL text nodes matching the pattern
				const walker = document.createTreeWalker(
					document.body,
					NodeFilter.SHOW_TEXT,
					null,
				);

				const matchingNodes: {node: Node; current: number; max: number}[] = [];
				let textNode;
				while ((textNode = walker.nextNode())) {
					const text = (textNode.textContent || "").trim();
					const match = text.match(/^Selected:\s*(\d+)\s*\/\s*(\d+)$/);
					if (match) {
						const current = parseInt(match[1]);
						const max = parseInt(match[2]);
						if (current < max) {
							matchingNodes.push({node: textNode, current, max});
						}
					}
				}

				for (const {node, current, max} of matchingNodes) {
					const needed = max - current;
					// Walk up from the text node to find checkboxes at increasing depths
					let el: Element | null = node.parentElement;
					let filled = 0;
					for (let depth = 0; depth < 6 && el && filled < needed; depth++) {
						el = el.parentElement;
						if (!el) break;
						const checkboxes = el.querySelectorAll("input[type='checkbox']:not(:checked)");
						if (checkboxes.length > 0) {
							for (const cb of checkboxes) {
								if (filled >= needed) break;
								// Click the parent clickable element (label or div) to trigger jQuery handlers
								const clickTarget = cb.closest("label") || cb.parentElement;
								if (clickTarget) {
									(clickTarget as HTMLElement).click();
								} else {
									(cb as HTMLElement).click();
								}
								filled++;
							}
							break;
						}
					}
				}
			});
			await this.page.waitForTimeout(300);
		}
	}

	/**
	 * Fill the builder's step-6 "Starting Spells" picker to its declared
	 * requirement.
	 *
	 * CS-BUG-016: this used to read the pick counts out of prose with a
	 * `|| "0"` fallback, and `_renderSpellsStep` renders an intro
	 * paragraph ("Choose your starting spells as a <b>Bard</b>.") that
	 * ALSO matches the `/Choose .* spells/i` filter and sorts ahead of
	 * the real one inside the picker. `.first()` therefore selected a
	 * digit-free decoy, both counts became `0`, and the method returned
	 * claiming success having picked nothing — for every caster class,
	 * not just the TGTT ones. (The tail of the old method looked for a
	 * `button[name=/add/i]` that has never existed in this widget, so it
	 * would have hung had the counts ever parsed.)
	 *
	 * It now delegates to the shared, verifying `fillSpellPickers`
	 * driver, which throws rather than under-filling. The only silent
	 * no-op left is the one we can PROVE: a non-caster, identified by
	 * the explicit notice `_renderSpellsStep` emits for that branch.
	 */
	async autoFillStartingSpells (opts?: {divineSoulAffinity?: string; signatureSpells?: string[]}): Promise<void> {
		const builderRoot = this.page.locator("#charsheet-builder");
		const startingHeading = builderRoot.getByRole("heading", {name: "Starting Spells"});
		const hasStartingSpells = await startingHeading.count() > 0 && await startingHeading.first().isVisible();

		if (!hasStartingSpells) {
			// `_renderSpellsStep` has exactly two branches. The
			// non-caster one renders `<h4>Spells</h4>` plus this notice,
			// and is a legitimate no-op. Anything else means we were
			// called somewhere that is not the spells step at all, which
			// the caller must hear about.
			const nonCasterNotice = builderRoot.locator("p")
				.filter({hasText: /does not require spell selection/i});
			if (await nonCasterNotice.count() > 0) return;

			const headings = await builderRoot.locator("h4, h5").allTextContents();
			throw new Error(
				`autoFillStartingSpells: neither the "Starting Spells" heading nor the non-caster `
				+ `notice ("...does not require spell selection at level 1") is present, so this is `
				+ `not the builder's spells step. Headings seen: [${headings.map(h => h.trim()).filter(Boolean).join(" | ")}]`,
			);
		}

		if (opts?.divineSoulAffinity) {
			// Selecting an affinity re-renders the whole step, so it has
			// to happen before we read any picker state.
			const affinitySection = builderRoot.locator(".charsheet__builder-feat-opt-section").filter({hasText: "Divine Soul Affinity"}).first();
			if (await affinitySection.count()) {
				const affinitySelect = affinitySection.locator("select").first();
				await affinitySelect.selectOption({label: opts.divineSoulAffinity});
				await this.page.waitForTimeout(300);
			}
		}

		await fillSpellPickers(this.page, "#charsheet-builder", {
			context: "builder step 6 (Starting Spells)",
			expectPickers: true,
			preferredNames: opts?.signatureSpells,
		});
	}

	async getStartingSpellSelections (): Promise<{
		spells: Array<{name: string; source: string; level: number}>;
		cantrips: Array<{name: string; source: string; level: number}>;
	}> {
		return this.page.evaluate(() => {
			const builder = (globalThis as any).charSheet?._builder;
			if (!builder) throw new Error("The Builder is not available");
			const identities = (entries: Array<{name: string; source: string; level: number}>) =>
				entries.map(({name, source, level}) => ({name, source, level}));
			return {
				spells: identities(builder._selectedKnownSpells),
				cantrips: identities(builder._selectedKnownCantrips),
			};
		});
	}

	async chooseStartingSpells (picks: {
		spells: Array<{name: string; source: string}>;
		cantrips: Array<{name: string; source: string}>;
	}, {deselect = false}: {deselect?: boolean} = {}): Promise<void> {
		await expect(this.page.locator("#builder-spell-picker .charsheet__spell-picker-container")).toBeVisible();
		for (const [kind, entries] of [["spells", picks.spells], ["cantrips", picks.cantrips]] as const) {
			for (const pick of entries) {
				const sourceLabel = await this.page.evaluate(
					source => (globalThis as any).Parser.sourceJsonToAbv(source), pick.source,
				);
				const search = this.page.locator("#builder-spell-picker input.charsheet__spell-picker-search");
				await search.fill(pick.name);
				const row = this.page.locator("#builder-spell-picker .charsheet__spell-picker-item")
					.filter({has: this.page.locator(".charsheet__spell-picker-item-name").getByText(pick.name, {exact: true})})
					.filter({has: this.page.locator(".charsheet__spell-picker-item-source").getByText(sourceLabel, {exact: true})});
				await expect(row, `Builder picker must offer ${pick.name}|${pick.source}`).toHaveCount(1);
				await row.locator("button.spell-toggle").click();
				await expect.poll(async () => (await this.getStartingSpellSelections())[kind]
					.some(selected => selected.name === pick.name && selected.source === pick.source)).toBe(!deselect);
				await search.fill("");
			}
		}
		const selected = await this.getStartingSpellSelections();
		expect(selected.spells.map(({name, source}) => ({name, source}))).toEqual(deselect ? [] : picks.spells);
		expect(selected.cantrips.map(({name, source}) => ({name, source}))).toEqual(deselect ? [] : picks.cantrips);
	}

	// ========== ABILITIES STEP ==========

	/**
	 * Select ability score method (standard-array, point-buy, or roll)
	 */
	async selectAbilityMethod (method: "standard-array" | "point-buy" | "roll"): Promise<void> {
		const methodSelect = this.page.locator(`[data-testid="builder-ability-method"]`);
		if (await methodSelect.isVisible()) {
			await methodSelect.selectOption(method);
		} else {
			// Fallback: click the method button/tab if it exists
			const methodTab = this.page.locator(`[data-method-id="${method}"]`);
			if (await methodTab.isVisible()) {
				await methodTab.click();
			}
		}
		await this.page.waitForTimeout(100);
	}

	/**
	 * Assign an ability score value to an ability (for standard array assignment)
	 */
	async assignAbilityScore (ability: string, value: number): Promise<void> {
		const select = this.page.locator(`[data-testid="builder-ability-${ability.toLowerCase()}"]`);
		if (await select.isVisible()) {
			await select.selectOption(String(value));
		}
	}

	/**
	 * Assign standard array ability scores using a sensible default distribution.
	 * Standard array: 15, 14, 13, 12, 10, 8
	 * Default assigns: STR=15, DEX=14, CON=13, INT=12, WIS=10, CHA=8
	 *
	 * `priority` overrides the ability order the array is poured into, best
	 * score first. Presets for spellcasters should set it (e.g.
	 * `["cha", "dex", "con", "wis", "int", "str"]`) — the STR-first default
	 * otherwise builds every caster with an 8 in its spellcasting ability,
	 * which makes save DCs and mod-scaled pools unrepresentative.
	 * Unlisted abilities keep their default relative order.
	 */
	async assignStandardArrayDefaults (priority?: string[]): Promise<void> {
		const DEFAULT_ORDER = ["str", "dex", "con", "int", "wis", "cha"];
		const order = priority?.length
			? [...priority.map(it => it.toLowerCase()), ...DEFAULT_ORDER.filter(it => !priority.map(p => p.toLowerCase()).includes(it))]
			: DEFAULT_ORDER;
		const scores = [15, 14, 13, 12, 10, 8];
		const assignments: Array<{score: number; ability: string}> = order
			.slice(0, scores.length)
			.map((ability, i) => ({score: scores[i], ability}));

		for (const {score, ability} of assignments) {
			// Per-iteration retry — the badge layout reflows after each
			// successful assignment (the assigned badge is removed and
			// siblings shift), and on slower / more-feature-laden builds
			// (e.g. Theocracian Warlock) a stale node can hang a click
			// while waiting for "stable". Re-resolve the locator every
			// attempt and verify the dropzone took the score before
			// moving on, instead of relying on a blind 100 ms wait.
			let assigned = false;
			for (let attempt = 0; attempt < 3 && !assigned; attempt++) {
				const scoreBadge = this.page.locator(
					`.charsheet__builder-score-badge[data-score="${score}"]`,
				).first();
				const dropzone = this.page.locator(
					`.charsheet__builder-ability-dropzone[data-ability="${ability}"]`,
				).first();

				try {
					await scoreBadge.waitFor({state: "visible", timeout: 5000});
				} catch {
					// Badge not present — score may already be assigned
					// elsewhere (e.g. user re-ran the helper) or the
					// step doesn't render the standard array. Bail this
					// assignment cleanly.
					break;
				}

				try {
					await scoreBadge.click({timeout: 5000});
					await dropzone.click({timeout: 5000});
				} catch {
					await this.page.waitForTimeout(150);
					continue;
				}

				// Verify the dropzone now reflects the assigned score
				// before advancing. Polling beats a blind sleep — on
				// fast renders we move on immediately, on slow ones
				// we wait up to the timeout for the DOM to settle.
				try {
					await this.page.waitForFunction(
						({abil, sc}) => {
							const dz = document.querySelector(
								`.charsheet__builder-ability-dropzone[data-ability="${abil}"]`,
							);
							if (!dz) return false;
							const txt = (dz.textContent || "").trim();
							return txt.includes(String(sc));
						},
						{abil: ability, sc: score},
						{timeout: 3000},
					);
					assigned = true;
				} catch {
					// Click succeeded but the dropzone never reflected
					// the score — re-resolve and retry.
					await this.page.waitForTimeout(150);
				}
			}
		}
	}

	// ========== BACKGROUND STEP ==========

	/**
	 * Select a background by name
	 */
	async selectBackground (backgroundName: string): Promise<void> {
		await waitForListItems(this.page, "#builder-bg-list");
		const bgItem = this.backgroundList.locator(`.charsheet__builder-list-item`).filter({
			has: this.page.locator(`.charsheet__builder-list-item-name`, {hasText: backgroundName}),
		});
		await bgItem.click();
		await this.page.waitForTimeout(100);
	}

	/**
	 * Select a background by exact name and source (e.g., "Soldier", "PHB'24")
	 */
	async selectBackgroundExact (backgroundName: string, sourceAbbv: string): Promise<void> {
		await waitForListItems(this.page, "#builder-bg-list");
		// Filter out separator/header rows that lack a name node so the
		// per-item textContent() lookup below can't hang on an empty cell.
		const items = this.backgroundList.locator(`.charsheet__builder-list-item`).filter({
			has: this.page.locator(`.charsheet__builder-list-item-name`),
		});
		const count = await items.count();
		for (let i = 0; i < count; i++) {
			const item = items.nth(i);
			const nameEl = item.locator(`.charsheet__builder-list-item-name`);
			const sourceEl = item.locator(`.charsheet__builder-list-item-source`);
			const nameText = (await nameEl.textContent({timeout: 2000}).catch(() => "")) || "";
			const sourceText = (await sourceEl.textContent({timeout: 2000}).catch(() => "")) || "";
			if (nameText.trim() === backgroundName && sourceText.includes(sourceAbbv)) {
				await item.scrollIntoViewIfNeeded();
				await item.click();
				await this.page.waitForTimeout(100);
				return;
			}
		}
		throw new Error(`Background "${backgroundName}" with source "${sourceAbbv}" not found`);
	}

	async selectBackgroundAbilityBonuses (): Promise<void> {
		const selects = this.backgroundPreview.locator(".charsheet__builder-asi-choices select");
		await expect(selects).toHaveCount(2);
		await selects.nth(0).selectOption("dex");
		await selects.nth(1).selectOption("con");
		expect(await selects.nth(0).inputValue()).toBe("dex");
		expect(await selects.nth(1).inputValue()).toBe("con");
	}

	// ========== EQUIPMENT STEP ==========

	/**
	 * Select equipment option (starting equipment or gold)
	 */
	async selectEquipmentOption (option: "equipment" | "gold"): Promise<void> {
		const btn = this.page.locator(`[data-testid="builder-equipment-${option}"]`);
		if (await btn.isVisible()) {
			await btn.click();
		}
	}

	// ========== DETAILS STEP ==========

	/**
	 * Fill in character name
	 */
	async fillName (name: string): Promise<void> {
		await this.nameInput.fill(name);
	}

	/**
	 * Fill in character details
	 */
	async fillDetails (details: {
		name?: string;
		personality?: string;
		ideals?: string;
		bonds?: string;
		flaws?: string;
	}): Promise<void> {
		if (details.name && await this.nameInput.isVisible()) {
			// The builder's name input persists state on the `change` event,
			// not `input`. Use clear+type+blur via the page so the input,
			// change, and blur events all fire in the natural order.
			await this.nameInput.click({clickCount: 3});
			await this.nameInput.press("Delete");
			await this.nameInput.pressSequentially(details.name, {delay: 10});
			await this.nameInput.press("Tab");
			await this.nameInput.dispatchEvent("change");
			await this.page.waitForTimeout(200);
		}
		if (details.personality && await this.personalityInput.isVisible()) {
			await this.personalityInput.fill(details.personality);
		}
		if (details.ideals && await this.idealsInput.isVisible()) {
			await this.idealsInput.fill(details.ideals);
		}
		if (details.bonds && await this.bondsInput.isVisible()) {
			await this.bondsInput.fill(details.bonds);
		}
		if (details.flaws && await this.flawsInput.isVisible()) {
			await this.flawsInput.fill(details.flaws);
		}
	}

	/**
	 * Complete the wizard by clicking Finish
	 */
	async finishWizard (): Promise<void> {
		// On the last step, the Next button becomes "Finish"
		await this.btnNext.click();
		// Wait for the character sheet to load
		await this.page.waitForTimeout(500);
		// `_finishCharacterCore` drains the pending spell/feature choice queues BEFORE
		// it saves, so an unresolved picker strands the whole creation.
		await this.resolvePostFinishChoices();
	}

	/**
	 * Resolve any choice modal the Builder raises AFTER Finish is clicked.
	 *
	 * `_finishCharacterCore` drains both pending-choice queues
	 * (`processPendingSpellChoices` then `processPendingFeatureChoices`) and only THEN
	 * calls `saveCharacter()`. Any subclass that grants a player-chosen spell — an
	 * `additionalSpells` `{choose}` block such as the Arcana Domain's two wizard cantrips,
	 * or a seeded Moon-Bard-style bonus cantrip — therefore blocks creation on a modal
	 * that nothing in the harness was clicking, and `createCharacterViaWizard`'s wait for
	 * `_currentCharacterId` times out.
	 *
	 * Mirrors `LevelUpPage.resolvePendingFeatureChoices`: same DOM contract, same
	 * top-most-first ordering (picks can chain, and a chained modal stacks above its
	 * parent), and the same preference for a CONCRETE option over "Decide later" so
	 * downstream effect probes have something to assert against. A no-op when no modal
	 * is open, so it is safe on every existing build.
	 * @returns the number of prompts resolved.
	 */
	async resolvePostFinishChoices (maxPrompts = 12): Promise<number> {
		let resolved = 0;
		for (let i = 0; i < maxPrompts; i++) {
			const clicked = await this.page.evaluate(() => {
				const prompts = Array.from(document.querySelectorAll<HTMLElement>(".charsheet__feature-choice, .spell-choice-list"));
				const wrp = prompts[prompts.length - 1];
				if (!wrp) return false;
				const btn = wrp.querySelector<HTMLButtonElement>(".charsheet__feature-choice-opt")
					|| wrp.querySelector<HTMLButtonElement>(".spell-choice-select")
					|| wrp.querySelector<HTMLButtonElement>('[data-act="defer"]');
				if (!btn) return false;
				btn.click();
				return true;
			}).catch(() => false);
			if (!clicked) break;
			resolved++;
			await this.page.waitForTimeout(250);
		}
		return resolved;
	}

	/**
	 * If the spell-step "Skip Spell Selection?" confirm dialog appeared,
	 * click its primary (Skip) button. No-op if the dialog isn't open.
	 */
	async acceptSkipSpellsDialog (): Promise<void> {
		// The modal title is "Skip Spell Selection?" and the primary button
		// label is "Skip" (with a leading icon span).  Scope the lookup to
		// the modal so the heading text doesn't accidentally match.
		const modal = this.page.locator(".ve-ui-modal__overlay").last();
		const skipBtn = modal.getByRole("button", {name: /Skip/i}).first();
		try {
			await skipBtn.waitFor({state: "visible", timeout: 3000});
			await skipBtn.click();
			await this.page.waitForTimeout(300);
		} catch { /* dialog never appeared — fully populated spells */ }
	}

	/**
	 * Verify that the wizard completed successfully.
	 * Waits for the character record to be saved and selected (mirrors the
	 * `waitForFunction` block in `createCharacterViaWizard`).
	 */
	async expectWizardComplete (): Promise<void> {
		// `_finishCharacter` calls `saveCharacter()` then switches to the
		// overview tab — both async. Wait for the character to be loaded
		// before asserting visibility, otherwise the overview tab may still
		// be in its placeholder/hidden state.
		await this.page.waitForFunction(
			() => {
				const cs: any = (globalThis as any).charSheet;
				return !!cs?._currentCharacterId && !!cs?._state?.getName?.();
			},
			null,
			{timeout: 10_000},
		);
		// Force-switch to overview so downstream assertions on overview
		// controls (name input, level display, etc.) operate against the
		// active pane. The post-finish toast can transiently cover the
		// pane and trip a strict `toBeVisible()` check, so we don't
		// assert pane visibility here — the caller's specific assertions
		// (expectCharacterName / expectLevel) will fail loudly enough.
		await this.page.evaluate(() => {
			const cs: any = (globalThis as any).charSheet;
			cs?.switchToTab?.("#charsheet-tab-overview");
		});
	}
}
