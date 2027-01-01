/**
 * Character Sheet Inventory Manager
 * Handles items, equipment, currency, and encumbrance
 */
import {CharacterSheetModal} from "./charactersheet-modal.js";
import {CharacterSheetEfaExperimentalElixirUi} from "./charactersheet-efa-experimental-elixir-ui.js";
import {CharacterSheetItemUtils} from "./charactersheet-item-utils.js";
import {CharacterSheetSpellMaterials} from "./charactersheet-spell-materials.js";
import * as FilterPickerHelpers from "./charactersheet-filter-picker-helpers.js";

const {e_, ee} = /** @type {*} */ (globalThis);

class CharacterSheetInventory {
	constructor (page) {
		this._page = page;
		this._state = page.getState();
		this._allItems = [];
		this._itemFilter = "";
		this._itemTypeFilter = "all";
		this._starredFilter = false;
		this._currentPage = 0;
		this._itemsPerPage = 50; // Increased since we now group by category
		this._sortBy = "rarity"; // name, weight, rarity, value
		this._sortAsc = true;
		this._collapsedCategories = new Set(); // Track collapsed category sections

		this._init();
	}

	/**
	 * `[inventoryRowKey, catalogKey]` for every per-ability bonus family. The two spellings
	 * differ (`bonusSavingThrowInt` on a row vs `bonusSavingThrow_int` in item data), so any
	 * code bridging the two needs this map rather than a shared-name loop.
	 */
	static _PER_ABILITY_BONUS_KEYS = ["Str", "Dex", "Con", "Int", "Wis", "Cha"].flatMap(abl => {
		const lower = abl.toLowerCase();
		return [
			[`bonusSavingThrow${abl}`, `bonusSavingThrow_${lower}`],
			[`bonusAbilityCheck${abl}`, `bonusAbilityCheck_${lower}`],
		];
	});

	/**
	 * Whether an item can show an equip control. Pure (item-only) so the equip affordance can be
	 * unit-tested without DOM. Equippable: weapons, armor, shields, gear, wondrous items, rings,
	 * wands/rods/staves, anything requiring attunement, and anything carrying a bonus — either a
	 * legacy flat bonus or a behavioural entry in the structured `effects[]` array (custom-item
	 * Modifiers & Effects, Bug #8). Bug #3: `ring` (and `wand`) were previously omitted, leaving
	 * custom rings with no way to equip them and so no way to activate their effects.
	 * @param {object} item
	 * @returns {boolean}
	 */
	static canEquipItem (item) {
		if (!item) return false;
		const CustomAbilities = globalThis.CharacterSheetCustomAbilities;
		const hasEffectBehavior = Array.isArray(item.effects) && item.effects.some(eff =>
			CustomAbilities?.effectHasBehavior ? CustomAbilities.effectHasBehavior(eff) : !!(eff && eff.type),
		);
		const hasBonus = item.bonusAc || item.bonusSavingThrow || item.bonusSpellAttack
			|| item.bonusSpellSaveDc || item.bonusAbilityCheck || item.bonusWeapon
			|| item.bonusWeaponAttack || item.bonusWeaponDamage || item.bonusProficiencyBonus
			|| item.bonusSavingThrowConcentration || item.bonusSpellDamage
			|| item.bonusWeaponCritDamage || item.critThreshold
			|| item.resist?.length || item.immune?.length || item.vulnerable?.length
			|| item.conditionImmune?.length || item.modifySpeed
			|| hasEffectBehavior;
		return !!(item.weapon || item.armor || item.shield || item.type === "gear"
			|| item.type === "wondrous" || item.type === "ring" || item.type === "wand"
			|| item.requiresAttunement || hasBonus);
	}

	_init () {
		this._initEventListeners();
	}

	setItems (items) {
		this._allItems = items;
		this._state?.setItemCatalog?.(items);
		// Older saves / pre-effects inventory rows may lack catalog `effects[]`. Rehydrate
		// from the loaded item index (by name|source) so equip/attune registration can apply
		// brew mechanics like Gae Bolg's proficiency-to-initiative without requiring re-add.
		this._rehydrateInventoryItemEffects();
	}

	/**
	 * Copy structured catalog fields onto inventory rows that are missing them (effects,
	 * ability/senses, spell attachments, numeric bonuses). Does not overwrite custom items
	 * or values the player already has. Used so brew buffs (e.g. Necklace of Goibhnie AC/saves)
	 * reach older saves without re-adding the item.
	 * @private
	 */
	_rehydrateInventoryItemEffects () {
		if (!this._allItems?.length || !this._state?.getItems) return;
		const raw = this._state._data?.inventory;
		if (!Array.isArray(raw) || !raw.length) return;

		let changed = false;
		let effectsChanged = false;
		for (const inv of raw) {
			const item = inv?.item;
			if (!item?.name || item._isCustom || item.source === "Custom") continue;
			const nameLower = item.name.toLowerCase();
			const sourceLower = (item.source || "").toLowerCase();
			const match = this._allItems.find(i =>
				i.name?.toLowerCase() === nameLower
				&& (!sourceLower || (i.source || "").toLowerCase() === sourceLower));
			if (!match) continue;

			let rowChanged = false;
			if (typeof this._state._normalizeItemEffects === "function") {
				const catEffects = this._state._normalizeItemEffects(match);
				if (!(Array.isArray(item.effects) && item.effects.length)) {
					if (catEffects.length) {
						item.effects = JSON.parse(JSON.stringify(catEffects));
						rowChanged = true;
						effectsChanged = true;
					}
				} else {
					const have = new Set(item.effects.map(e => `${e?.type || ""}|${e?.name || ""}`));
					let merged = false;
					for (const effect of catEffects) {
						const key = `${effect?.type || ""}|${effect?.name || ""}`;
						if (have.has(key)) continue;
						item.effects.push(JSON.parse(JSON.stringify(effect)));
						have.add(key);
						merged = true;
					}
					for (const invEffect of item.effects) {
						const catEffect = catEffects.find(effect =>
							(effect?.type || "") === (invEffect?.type || "")
							&& (effect?.name || "") === (invEffect?.name || ""));
						if (!catEffect) continue;
						if (catEffect.proficiencyBonus && !invEffect.proficiencyBonus) {
							invEffect.proficiencyBonus = true;
							merged = true;
						}
						if (catEffect.setValue && !invEffect.setValue) {
							invEffect.setValue = catEffect.setValue;
							if (catEffect.value != null && (invEffect.value == null || invEffect.value === 0)) invEffect.value = catEffect.value;
							merged = true;
						}
						if (catEffect.mode && !invEffect.mode) {
							invEffect.mode = catEffect.mode;
							merged = true;
						}
					}
					if (merged) {
						rowChanged = true;
						effectsChanged = true;
					}
				}
			}
			if (typeof this._state._normalizeItemPowers === "function") {
				const powers = this._state._normalizeItemPowers(match);
				if (!(Array.isArray(item.itemPowers) && item.itemPowers.length) && powers.length) {
					item.itemPowers = JSON.parse(JSON.stringify(powers));
					rowChanged = true;
				} else if (item.modifySpeed && Array.isArray(item.itemPowers)
					&& !item.itemPowers.some(power => power.effectType === "modifySpeed")) {
					const speedPower = powers.find(power => power.effectType === "modifySpeed");
					if (speedPower) {
						const oldReferenceId = CharacterSheetState._getItemPowerId(["reference", match.name, speedPower.actionType]);
						item.itemPowers = item.itemPowers.filter(power => power.id !== oldReferenceId || !power.isReferenceOnly);
						item.itemPowers.push(JSON.parse(JSON.stringify(speedPower)));
						rowChanged = true;
					}
				}
			}
			if (!item.ability && match.ability) {
				item.ability = JSON.parse(JSON.stringify(match.ability));
				rowChanged = true;
			}
			if (!item.senses && match.senses) {
				item.senses = JSON.parse(JSON.stringify(match.senses));
				rowChanged = true;
			}
			if (item.attachedSpells == null && match.attachedSpells != null) {
				item.attachedSpells = JSON.parse(JSON.stringify(match.attachedSpells));
				rowChanged = true;
			}
			if (!item.spellImmunitySlots && match.spellImmunitySlots) {
				item.spellImmunitySlots = JSON.parse(JSON.stringify(match.spellImmunitySlots));
				rowChanged = true;
			}
			if ((item.charges == null || item.charges === 0) && match.charges != null) {
				const chargeMaximum = this._state.resolveItemChargeMaximum(match.charges);
				if (chargeMaximum.parsed) {
					item.charges = chargeMaximum.max;
					item.chargesFormula = chargeMaximum.formula;
					item.chargesMaxMode = chargeMaximum.mode;
					delete item.chargesInvalidFormula;
					if (item.chargesCurrent == null) item.chargesCurrent = chargeMaximum.max;
					rowChanged = true;
				} else if (item.chargesInvalidFormula !== chargeMaximum.formula) {
					item.chargesFormula = chargeMaximum.formula;
					item.chargesMaxMode = chargeMaximum.mode;
					item.chargesInvalidFormula = chargeMaximum.formula;
					rowChanged = true;
				}
			}
			if (!item.recharge && match.recharge) {
				item.recharge = match.recharge;
				rowChanged = true;
			}
			if (item.rechargeAmount == null && match.rechargeAmount != null) {
				item.rechargeAmount = match.rechargeAmount;
				rowChanged = true;
			}
			if (!item.chargeName && match.chargeName) {
				item.chargeName = match.chargeName;
				rowChanged = true;
			}
			if (!item.bonusDamageDice && match.bonusDamageDice) {
				item.bonusDamageDice = match.bonusDamageDice;
				if (match.bonusDamageType) item.bonusDamageType = match.bonusDamageType;
				rowChanged = true;
			}
			if (!(Array.isArray(item.damageRiders) && item.damageRiders.length)
				&& Array.isArray(match.damageRiders) && match.damageRiders.length) {
				item.damageRiders = JSON.parse(JSON.stringify(match.damageRiders));
				CharacterSheetState._ensureItemDamageRiderIds(item);
				rowChanged = true;
			}
			if (!item.regeneration && match.regeneration) {
				item.regeneration = JSON.parse(JSON.stringify(match.regeneration));
				rowChanged = true;
			}
			if (!(Array.isArray(item.conditionImmune) && item.conditionImmune.length)
				&& Array.isArray(match.conditionImmune) && match.conditionImmune.length) {
				item.conditionImmune = JSON.parse(JSON.stringify(match.conditionImmune));
				rowChanged = true;
			}
			if (!(Array.isArray(item.resist) && item.resist.length)
				&& Array.isArray(match.resist) && match.resist.length) {
				item.resist = JSON.parse(JSON.stringify(match.resist));
				rowChanged = true;
			}
			if (!(Array.isArray(item.immune) && item.immune.length)
				&& Array.isArray(match.immune) && match.immune.length) {
				item.immune = JSON.parse(JSON.stringify(match.immune));
				rowChanged = true;
			}
			for (const k of [
				"bonusAc", "bonusSavingThrow", "bonusSpellAttack", "bonusSpellSaveDc",
				"bonusSpellDamage", "bonusWeapon", "bonusWeaponAttack", "bonusWeaponDamage",
				"bonusAbilityCheck", "bonusProficiencyBonus", "bonusSavingThrowConcentration",
			]) {
				if ((item[k] == null || item[k] === 0) && match[k] != null) {
					item[k] = typeof match[k] === "string" ? this._parseBonus(match[k]) : match[k];
					rowChanged = true;
				}
			}
			// Per-ability bonuses are spelled differently in the catalog (`bonusSavingThrow_int`)
			// than on an inventory row (`bonusSavingThrowInt`), so they need an explicit map
			// rather than the shared-name loop above.
			for (const [rowKey, catalogKey] of CharacterSheetInventory._PER_ABILITY_BONUS_KEYS) {
				if ((item[rowKey] == null || item[rowKey] === 0) && match[catalogKey] != null) {
					item[rowKey] = this._parseBonus(match[catalogKey]);
					rowChanged = true;
				}
			}
			// `_variantName` is the stable identity of a generic-variant item ("Ioun Blade"),
			// which its generated name ("Ioun Longsword") never carries. The Ioun host registry
			// is keyed on it, so a save written before it was whitelisted needs it restored or
			// the item silently stops being a host.
			if (item._variantName == null && match._variantName != null) {
				item._variantName = match._variantName;
				rowChanged = true;
			}
			if (item.iounHost == null && match.iounHost != null) {
				item.iounHost = JSON.parse(JSON.stringify(match.iounHost));
				rowChanged = true;
			}
			if (rowChanged) changed = true;
		}
		// `reconcileIounHosts` also applies the registry's data corrections.
		this._state.reconcileIounHosts();
		if (effectsChanged && typeof this._state._reapplyItemEffects === "function") {
			this._state._reapplyItemEffects();
		}
		if (changed) this._updateItemBonuses(this._state.getItems());
	}

	_initEventListeners () {
		// Delegated click handler for dynamic inventory elements
		document.addEventListener("click", (/** @type {*} */ e) => {
			// Inventory view toggle buttons
			if (e.target.closest("#charsheet-btn-view-list")) {
				document.querySelector(".charsheet__inventory-list")?.classList.remove("charsheet__inventory-list--compact");
				document.getElementById("charsheet-btn-view-list")?.classList.add("ve-active");
				document.getElementById("charsheet-btn-view-compact")?.classList.remove("ve-active");
				return;
			}
			if (e.target.closest("#charsheet-btn-view-compact")) {
				document.querySelector(".charsheet__inventory-list")?.classList.add("charsheet__inventory-list--compact");
				document.getElementById("charsheet-btn-view-compact")?.classList.add("ve-active");
				document.getElementById("charsheet-btn-view-list")?.classList.remove("ve-active");
				return;
			}

			// Add item button - support both ID variants
			if (e.target.closest("#charsheet-add-item") || e.target.closest("#charsheet-btn-add-item")) {
				this._showItemPicker();
				return;
			}
			// Add custom item button
			if (e.target.closest("#charsheet-btn-add-custom-item")) {
				this._showAddCustomItem();
				return;
			}
			// Harvest / Craft — the two crafting flows live behind the inventory, because a
			// material is just another thing you carry
			if (e.target.closest("#charsheet-btn-harvest")) {
				this._page._crafting?.pShowHarvestModal();
				return;
			}
			if (e.target.closest("#charsheet-btn-craft")) {
				this._page._crafting?.pShowCraftWorkbench();
				return;
			}
			if (e.target.closest("#charsheet-btn-manage-generated-items")) {
				this._pShowGeneratedItemManagement({
					focusRestoreTarget: e.target.closest("#charsheet-btn-manage-generated-items"),
				});
				return;
			}
			if (e.target.closest("#charsheet-btn-efa-tinkers-magic")) {
				this.pShowEfaArtificerTinker({operation: "tinkersMagic"});
				return;
			}

			// --- Item row action buttons (delegated, dynamic) ---
			const _getItemId = (target) => target.closest(".charsheet__item")?.dataset.itemId;

			if (e.target.closest(".charsheet__item-qty-decrease")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._changeQuantity(itemId, -1);
				return;
			}
			if (e.target.closest(".charsheet__item-qty-increase")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._changeQuantity(itemId, 1);
				return;
			}
			if (e.target.closest(".charsheet__item-open-pack")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._openPack(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-equip")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._toggleEquipped(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-attune")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._toggleAttuned(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-remove")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._pConfirmRemoveItem(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-info")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._showItemInfo(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-edit")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._modifyItemById(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-note")) {
				const itemEl = e.target.closest(".charsheet__item");
				const itemId = itemEl?.dataset.itemId;
				if (!itemId) return;
				const item = this._state.getItems().find(i => i.id === itemId);
				const itemName = item?.name || "Item";
				this._page.getNotes()?.showNoteModal("item", itemId, itemName, () => {
					this._renderItemList();
				});
				return;
			}
			if (e.target.closest(".charsheet__item-use-charge")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._useCharge(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-powers")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._showItemPowersModal(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-inline-power")) {
				const button = e.target.closest(".charsheet__item-inline-power");
				const itemId = _getItemId(button);
				const powerId = button?.dataset.powerId;
				if (itemId && powerId) this._pInvokeItemPower(itemId, powerId);
				return;
			}
			if (e.target.closest(".charsheet__item-restore-charge")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._restoreCharge(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-recharge")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._pRechargeItemCharges(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-efa-charge")) {
				const itemId = _getItemId(e.target);
				if (itemId) this.pShowEfaArtificerTinker({operation: "charge", itemId});
				return;
			}
			if (e.target.closest(".charsheet__item-efa-drain")) {
				const itemId = _getItemId(e.target);
				if (itemId) this.pShowEfaArtificerTinker({operation: "drain", itemId});
				return;
			}
			if (e.target.closest(".charsheet__item-efa-transmute")) {
				const itemId = _getItemId(e.target);
				if (itemId) this.pShowEfaArtificerTinker({operation: "transmute", itemId});
				return;
			}
			if (e.target.closest(".charsheet__item-cast-healing")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._pCastHealingStaff(itemId);
				return;
			}
			const gemButton = e.target.closest("[data-gem-action]");
			if (gemButton) return this._pAdjustGem(_getItemId(e.target), gemButton.dataset);
			if (e.target.closest(".charsheet__gem-chalice")) {
				const itemId = _getItemId(e.target);
				const gemInstanceId = e.target.closest(".charsheet__gem-chalice")?.dataset?.gemInstanceId;
				if (itemId && gemInstanceId) this._page.getUpgradesModule()?.showGemstoneChaliceModal(itemId, gemInstanceId);
				return;
			}
			if (e.target.closest(".charsheet__item-use")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._useConsumable(itemId);
				return;
			}
			if (e.target.closest(".charsheet__efa-elixir-consume")) {
				const itemId = _getItemId(e.target);
				if (itemId) {
					CharacterSheetEfaExperimentalElixirUi.pShowConsumeModal({
						state: this._state,
						page: this._page,
						itemId,
					});
				}
				return;
			}
			if (e.target.closest(".charsheet__item-artifact-config")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._showArtifactPropertiesModal(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-spellward")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._showSpellImmunityPicker(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-ioun-settings")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._page?._ioun?.openModal?.({focusHostId: itemId});
				return;
			}
			if (e.target.closest(".charsheet__item-upgrade-config")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._page.getUpgradesModule()?.showUpgradePickerModal(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-mc-config")) {
				e.stopPropagation();
				const itemId = _getItemId(e.target);
				if (itemId) this._page.getMaterialsModule()?.showMagicCapacityModal(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-material-config")) {
				const itemId = _getItemId(e.target);
				if (itemId) this._page.getMaterialsModule()?.showMaterialPickerModal(itemId);
				return;
			}
			if (e.target.closest(".charsheet__item-star")) {
				e.stopPropagation();
				const itemId = _getItemId(e.target);
				if (itemId) this._toggleStarred(itemId);
				return;
			}

			// Category header collapse toggle
			const categoryHeader = e.target.closest(".charsheet__category-header");
			if (categoryHeader) {
				const category = categoryHeader.dataset.category;
				this._toggleCategoryCollapse(category);
				return;
			}

			// Starred filter toggle
			if (e.target.closest("#charsheet-btn-starred-filter")) {
				this._starredFilter = !this._starredFilter;
				e.target.closest("#charsheet-btn-starred-filter").classList.toggle("active", this._starredFilter);
				this._currentPage = 0;
				this._renderItemList();
				return;
			}

			// Empower gemstone button (per-gem in inventory row)
			if (e.target.closest(".charsheet__item-empower-gem")) {
				const itemId = _getItemId(e.target);
				if (itemId) {
					const item = this._state.getItems().find(i => i.id === itemId);
					if (item) {
						this._page.getUpgradesModule()?.showEmpowermentModal({fromInventoryGem: {id: item.id, name: item.name, source: item.source}});
					}
				}
				return;
			}

			// Sort direction toggle
			if (e.target.closest("#charsheet-btn-sort-direction")) {
				this._sortAsc = !this._sortAsc;
				const btn = e.target.closest("#charsheet-btn-sort-direction");
				const icon = btn.querySelector(".glyphicon");
				icon.classList.toggle("glyphicon-sort-by-attributes", this._sortAsc);
				icon.classList.toggle("glyphicon-sort-by-attributes-alt", !this._sortAsc);
				btn.setAttribute("title", this._sortAsc ? "Sort ascending" : "Sort descending");
				this._renderItemList();
			}
		});

		// Currency inputs
		["cp", "sp", "ep", "gp", "pp"].forEach(currency => {
			document.addEventListener("change", (/** @type {*} */ e) => {
				if (e.target.id !== `charsheet-currency-${currency}`) return;
				const value = parseInt(e.target.value) || 0;
				this._state.setCurrency(currency, value);
				this._page.saveCharacter();
			});
		});

		// Filter inputs (delegated)
		document.addEventListener("input", (/** @type {*} */ e) => {
			if (e.target.id === "charsheet-item-search" || e.target.id === "charsheet-ipt-inventory-search") {
				this._itemFilter = e.target.value.toLowerCase();
				this._currentPage = 0;
				this._renderItemList();
			}
		});

		document.addEventListener("change", (/** @type {*} */ e) => {
			if (e.target.id === "charsheet-item-type-filter") {
				this._itemTypeFilter = e.target.value;
				this._currentPage = 0;
				this._renderItemList();
			}
			if (e.target.id === "charsheet-inventory-sort") {
				this._sortBy = e.target.value;
				this._renderItemList();
			}
		});
	}

	_getEfaArtificerTinkerUiError (preview) {
		const messages = {
			"action-economy-unavailable": "That action has already been used this turn.",
			"tinkers-magic-tools-required": "Equip Tinker's Tools (XPHB) and be proficient with them.",
			"tinkers-magic-uses-spent": "No Tinker's Magic uses remain until you finish a Long Rest.",
			"charge-slot-unavailable": "Choose a spell slot that is still available.",
			"charge-slot-pool-required": "Choose whether to spend the ordinary or Pact Magic slot at this level.",
			"charge-target-full": "That item is already at its maximum charges.",
			"charge-target-has-no-charges": "That replicated item has no charge pool to restore.",
			"drain-already-used": "Drain Magic Item has already been used since your last Long Rest.",
			"invalid-drain-rarity": "Drain Magic Item requires a Common, Uncommon, or Rare replicated item.",
			"transmute-already-used": "Transmute Magic Item has already been used since your last Long Rest.",
			"transmute-same-plan": "Choose a different known Replicate Magic Item plan.",
			"transmute-same-item": "Choose a plan that resolves to a different item.",
			"transmute-attunement-requirements-failed": "The replacement cannot preserve this item's attunement because its requirements are not met.",
			"transmute-attunement-cap-reached": "The replacement would exceed your available attunement slots.",
			"transmute-capacity-exceeded": "The replacement does not fit your current replicated-item capacity.",
			"missing-replicate-item": "That replicated item is no longer in your inventory.",
			"invalid-replicate-item": "That item is not an active item created by your exact Replicate Magic Item feature.",
		};
		return messages[preview?.code] || preview?.message || "This Magic Item Tinker transaction is not currently available.";
	}

	_getEfaArtificerTinkerSuccessMessage (result) {
		if (result.operation === "tinkersMagic") return `${result.created.itemUid.split("|")[0]} created with Tinker's Magic.`;
		if (result.operation === "charge") {
			return `Restored ${result.charge.restored} charge${result.charge.restored === 1 ? "" : "s"} by spending a level ${result.charge.paidSlotLevel} spell slot.`;
		}
		if (result.operation === "drain") {
			return `Drained the replicated item and gained one temporary level ${result.drain.slotLevel} spell slot.`;
		}
		return `Transmuted the replicated item into ${result.transmute.toItemUid.split("|")[0]}.`;
	}

	async pShowEfaArtificerTinker ({operation = "tinkersMagic", itemId = null} = {}) {
		const titles = {
			tinkersMagic: "Tinker's Magic",
			charge: "Charge Magic Item",
			drain: "Drain Magic Item",
			transmute: "Transmute Magic Item",
		};
		if (!titles[operation]) return null;

		let resolvedResult = null;
		let isSettled = false;
		let resolveResult;
		const resultPromise = new Promise(resolve => { resolveResult = resolve; });
		const settle = () => {
			if (isSettled) return;
			isSettled = true;
			resolveResult(resolvedResult);
		};
		const {eleModalInner, eleModalFooter, doClose} = await CharacterSheetModal.pGetShow({
			title: titles[operation],
			isMinHeight0: true,
			isWidth100: true,
			isMaxWidth640p: true,
			cbClose: settle,
		});

		const root = e_({tag: "div", clazz: "cs-efa-tinker"});
		const intro = e_({tag: "p", clazz: "cs-efa-tinker__intro"});
		intro.textContent = operation === "tinkersMagic"
			? "Create one published mundane item. Each creation is a distinct temporary inventory row and disappears when you finish a Long Rest."
			: operation === "charge"
				? "Spend one available spell slot of level 1 or higher. The item regains charges equal to the paid slot level, up to its maximum."
				: operation === "drain"
					? "Destroy one replicated item to gain a temporary spell slot until your next Long Rest. Common items grant level 1; Uncommon or Rare items grant level 2."
					: "Replace one replicated item with a different item resolved from another currently known plan. Its ownership and lifecycle order are preserved.";
		root.append(intro);

		const fields = e_({tag: "div", clazz: "cs-efa-tinker__fields"});
		const feedback = e_({tag: "div", clazz: "cs-efa-tinker__feedback"});
		feedback.setAttribute("role", "status");
		feedback.setAttribute("aria-live", "polite");
		root.append(fields, feedback);
		eleModalInner.append(root);

		const selects = {};
		const addSelect = ({key, label, options = []}) => {
			const field = e_({tag: "div", clazz: "cs-efa-tinker__field"});
			const labelEle = e_({tag: "label", clazz: "cs-efa-tinker__label"});
			const select = e_({tag: "select", clazz: "ve-form-control cs-efa-tinker__select"});
			const selectId = `cs-efa-tinker-${operation}-${key}`;
			labelEle.setAttribute("for", selectId);
			labelEle.textContent = label;
			select.id = selectId;
			const setOptions = entries => {
				select.innerHTML = "";
				for (const entry of entries) {
					const option = e_({tag: "option"});
					option.value = entry.value;
					option.textContent = entry.label;
					select.append(option);
				}
				select.value = entries[0]?.value || "";
			};
			setOptions(options);
			field.append(labelEle, select);
			fields.append(field);
			selects[key] = {select, setOptions};
			return select;
		};

		const getOptions = () => this._state.getEfaArtificerTinkerOptions();
		const getReplicateEntries = () => getOptions().magicItemTinker.replicateItems.map(item => ({
			value: item.itemId,
			label: `${item.name} (${String(item.rarity || "unknown").replace(/^\w/, ch => ch.toUpperCase())})`,
		}));
		if (operation === "tinkersMagic") {
			addSelect({
				key: "item",
				label: "Mundane item",
				options: getOptions().tinkersMagic.items
					.filter(option => option.ok)
					.map(option => ({value: option.itemUid, label: option.name})),
			});
		} else if (!itemId) {
			addSelect({key: "target", label: "Replicated item", options: getReplicateEntries()});
		}
		if (operation === "charge") {
			addSelect({
				key: "slot",
				label: "Spell slot to spend",
				options: getOptions().magicItemTinker.chargeSlots.map(slot => ({
					value: `${slot.pool}:${slot.level}`,
					label: `${slot.pool === "pact" ? "Pact Magic" : "Ordinary"} level ${slot.level} (${slot.current} available)`,
				})),
			});
		}
		if (operation === "transmute") {
			addSelect({key: "plan", label: "Different known plan"});
			addSelect({key: "resolved", label: "Replacement item"});
		}

		const getTargetItemId = () => itemId || selects.target?.select.value || "";
		const getTargetPlanOptions = () => {
			const target = getOptions().magicItemTinker.replicateItems.find(item => item.itemId === getTargetItemId());
			const currentSlotId = String(target?.plan?.slotId || "");
			return this._state.getEfaReplicateMagicItemProductionOptions().plans
				.filter(plan => plan.ok && String(plan.plan?.slotId || "") !== currentSlotId);
		};
		const updateTransmuteResolved = () => {
			if (operation !== "transmute") return;
			const plan = getTargetPlanOptions().find(option => String(option.plan.slotId) === selects.plan.select.value);
			selects.resolved.setOptions((plan?.options || []).map(option => ({
				value: option.itemUid,
				label: option.name,
			})));
		};
		const updateTransmutePlans = () => {
			if (operation !== "transmute") return;
			selects.plan.setOptions(getTargetPlanOptions().map(plan => ({
				value: String(plan.plan.slotId),
				label: plan.plan.selection.displayName || plan.plan.selection.name,
			})));
			updateTransmuteResolved();
		};

		const getRequest = () => {
			if (operation === "tinkersMagic") return {operation, itemUid: selects.item?.select.value || ""};
			if (operation === "charge") {
				const [slotPool, slotLevel] = String(selects.slot?.select.value || "").split(":");
				return {
					operation,
					itemId: getTargetItemId(),
					slotLevel: Number(slotLevel),
					slotPool,
				};
			}
			if (operation === "drain") return {operation, itemId: getTargetItemId()};
			return {
				operation,
				itemId: getTargetItemId(),
				targetPlanSlotId: selects.plan?.select.value || "",
				resolvedItemUid: selects.resolved?.select.value || "",
			};
		};

		const btnConfirm = e_({tag: "button", clazz: `ve-btn ${["drain", "transmute"].includes(operation) ? "ve-btn-warning" : "ve-btn-primary"}`});
		btnConfirm.type = "button";
		btnConfirm.textContent = operation === "tinkersMagic"
			? "Create Item"
			: operation === "charge"
				? "Spend Slot and Charge"
				: operation === "drain"
					? "Destroy and Drain"
					: "Replace Item";
		const btnCancel = e_({tag: "button", clazz: "ve-btn ve-btn-default"});
		btnCancel.type = "button";
		btnCancel.textContent = "Cancel";
		const footer = eleModalFooter || e_({tag: "div", clazz: "cs-efa-tinker__footer"});
		footer.append(btnCancel, btnConfirm);
		if (!eleModalFooter) root.append(footer);

		let currentPreview = null;
		const renderPreview = () => {
			currentPreview = this._state.previewEfaArtificerTinkerTransaction(getRequest());
			btnConfirm.disabled = !currentPreview.ok;
			feedback.classList.toggle("cs-efa-tinker__feedback--error", !currentPreview.ok);
			if (!currentPreview.ok) {
				feedback.textContent = this._getEfaArtificerTinkerUiError(currentPreview);
				return;
			}
			if (operation === "tinkersMagic") {
				feedback.textContent = `Create ${currentPreview.item.name}. ${currentPreview.uses.remaining} of ${currentPreview.uses.max} uses remain before this creation.`;
			} else if (operation === "charge") {
				const poolLabel = currentPreview.charge.paidSlotPool === "pact" ? "Pact Magic" : "ordinary";
				feedback.textContent = `Spend one ${poolLabel} level ${currentPreview.charge.paidSlotLevel} slot to restore ${currentPreview.charge.restored} charge${currentPreview.charge.restored === 1 ? "" : "s"} (${currentPreview.charge.previous} to ${currentPreview.charge.next} of ${currentPreview.charge.max}).`;
			} else if (operation === "drain") {
				feedback.textContent = `Destroy this ${currentPreview.drain.rarity} item and gain one temporary level ${currentPreview.drain.slotLevel} spell slot.`;
			} else {
				feedback.textContent = `Replace ${currentPreview.transmute.fromItemUid.split("|")[0]} with ${currentPreview.transmute.toItemUid.split("|")[0]}.`;
			}
		};

		for (const {select} of Object.values(selects)) {
			select.addEventListener("change", () => {
				if (select === selects.target?.select) updateTransmutePlans();
				if (select === selects.plan?.select) updateTransmuteResolved();
				renderPreview();
			});
		}
		updateTransmutePlans();
		renderPreview();

		let isCommitting = false;
		btnCancel.addEventListener("click", () => doClose(false));
		btnConfirm.addEventListener("click", async () => {
			if (isCommitting) return;
			isCommitting = true;
			btnConfirm.disabled = true;
			btnCancel.disabled = true;
			const result = this._state.commitEfaArtificerTinkerTransaction(currentPreview?.request || getRequest());
			if (!result.ok) {
				isCommitting = false;
				currentPreview = result;
				feedback.classList.add("cs-efa-tinker__feedback--error");
				feedback.textContent = this._getEfaArtificerTinkerUiError(result);
				btnConfirm.disabled = true;
				btnCancel.disabled = false;
				return;
			}
			resolvedResult = result;
			JqueryUtil.doToast({type: "success", content: this._getEfaArtificerTinkerSuccessMessage(result)});
			try {
				await this._page.saveCharacter?.();
			} catch (error) {
				feedback.classList.add("cs-efa-tinker__feedback--error");
				feedback.textContent = "The operation committed, but the character could not be saved. Close this dialog and save the character again.";
				btnCancel.disabled = false;
				JqueryUtil.doToast({type: "danger", content: `Magic Item Tinker save failed: ${error.message}`});
				this._page.renderCharacter?.();
				return;
			}
			doClose(true);
			this._page.renderCharacter?.();
		});

		CharacterSheetModal.focusFirst?.(eleModalInner, {preferSelector: "select, button"});
		return resultPromise;
	}

	_renderEfaArtificerTinkerToolbar (options) {
		const button = document.getElementById("charsheet-btn-efa-tinkers-magic");
		if (!button) return;
		const isVisible = options?.classLevel >= 1;
		button.style.display = isVisible ? "" : "none";
		if (!isVisible) return;
		const actionAvailable = !this._state.isInCombat() || this._state.isActionTypeAvailable("action");
		button.disabled = !options.tinkersMagic.available || !actionAvailable;
		button.title = !actionAvailable
			? "Your Action has already been used this turn."
			: options.tinkersMagic.unavailableReason || "Create a published mundane item with Tinker's Magic.";
		button.setAttribute("aria-label", `Tinker's Magic, ${options.tinkersMagic.uses.remaining} of ${options.tinkersMagic.uses.max} uses remaining`);
		const usesLabel = button.querySelector(".charsheet__efa-tinker-toolbar-uses");
		if (usesLabel) usesLabel.textContent = `${options.tinkersMagic.uses.remaining}/${options.tinkersMagic.uses.max}`;
	}

	/**
	 * Toggle starred status for an item.
	 *
	 * Bridges the legacy inventory `item.starred` flag (which drives the local
	 * "Starred" inventory category and filter) to the centralised
	 * `_data.favorites[]` system used by the Overview Favourites section, so
	 * starring an item from the inventory tab also surfaces it in the Overview.
	 * The bridge respects the 8-favourite cap: if at-cap, the inventory star
	 * still toggles (preserving existing UX) but the favourite is not added,
	 * and a toast explains why.
	 *
	 * @param {string} itemId - The item ID
	 */
	_toggleStarred (itemId) {
		const item = this._state.getItems?.().find(i => i.id === itemId)
			|| this._state._data?.inventory?.find(i => i.id === itemId);
		const newStatus = this._state.toggleItemStarred(itemId);

		// Mirror to centralised favourites so the Overview section reflects the change.
		let capHit = false;
		if (item && typeof this._page?._buildFavouriteData === "function") {
			const itemName = item.item?.name || item.name || "Item";
			const favData = this._page._buildFavouriteData("item", item, {nameOverride: itemName});
			if (favData) {
				const isCurrentlyFav = this._state.isFavorite("item", item.id);
				if (newStatus && !isCurrentlyFav) {
					if (!this._state.addFavorite(favData)) capHit = true;
				} else if (!newStatus && isCurrentlyFav) {
					this._state.removeFavorite(favData.id);
				}
				if (typeof this._page._renderFavouritesOverview === "function") {
					this._page._renderFavouritesOverview();
				}
			}
		}

		this._renderItemList();
		this._page?.saveCharacter?.();

		if (capHit) {
			JqueryUtil.doToast({
				type: "warning",
				content: `Item starred (max 8 favourites — not added to Overview).`,
			});
		} else {
			JqueryUtil.doToast({
				type: newStatus ? "info" : "default",
				content: newStatus ? "Item starred!" : "Star removed",
			});
		}
	}

	/**
	 * Toggle category collapse state
	 * @param {string} category - Category name
	 */
	_toggleCategoryCollapse (category) {
		if (this._collapsedCategories.has(category)) {
			this._collapsedCategories.delete(category);
		} else {
			this._collapsedCategories.add(category);
		}
		this._renderItemList();
	}

	async _showItemPicker () {
		await this._pShowItemPickerModal();
	}

	static _escapeGeneratedItemText (value) {
		return String(value ?? "")
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#39;");
	}

	_getGeneratedItemManagementHtml (rows = this._state.getGeneratedFeatureItemManagementRows()) {
		const escape = CharacterSheetInventory._escapeGeneratedItemText;
		const pendingCount = rows.filter(row => row.expiryRecords?.some(record =>
			Number.isSafeInteger(record.daysRemaining)
				&& record.daysRemaining > 0,
		)).length;
		const cards = rows.map(row => {
			const provenance = row.classification?.provenance;
			const owner = provenance?.owner;
			const sourceFeature = owner?.featureUid
				? owner.featureUid.split("|")[0]
				: "Unknown source feature";
			const source = owner?.featureSource || "Unknown source";
			const plan = row.plan?.displayName || row.plan?.name || "No recorded plan";
			const resolved = row.resolvedItem?.name
				? `${row.resolvedItem.name}${row.resolvedItem.source ? ` (${row.resolvedItem.source})` : ""}`
				: "No resolved catalog item";
			const order = row.creation?.order ? `#${row.creation.order}` : "Unknown";
			const expiry = row.expiryRecords?.find(record => record.trigger === "death") || null;
			const expiryText = expiry?.repairRequired
				? "Invalid persisted expiry values; exact repair is required"
				: expiry
					? `Rolled ${expiry.roll?.formula || "1d4"} = ${expiry.roll?.result}; ${expiry.daysRemaining} ${expiry.daysRemaining === 1 ? "day" : "days"} remaining`
					: "Not pending";
			const status = row.repairRequired
				? `Repair required: ${row.issues.join(", ")}`
				: "Lifecycle metadata valid";
			const repairReason = row.repairRequired
				? "Automatic repair is disabled because exact source identity must be restored without guessing."
				: "No repair is required.";
			return `<article class="charsheet__generated-item-card${row.repairRequired ? " charsheet__generated-item-card--repair" : ""}" data-item-id="${escape(row.itemId)}">
				<div class="charsheet__generated-item-card-heading">
					<div>
						<h3 class="charsheet__generated-item-name">${escape(row.name)}</h3>
						<div class="ve-muted ve-small">${escape(sourceFeature)} · ${escape(source)}</div>
					</div>
					<span class="badge ${row.repairRequired ? "badge-danger" : "badge-success"}">${escape(status)}</span>
				</div>
				<dl class="charsheet__generated-item-facts">
					<div><dt>Known plan</dt><dd>${escape(plan)}</dd></div>
					<div><dt>Resolved item</dt><dd>${escape(resolved)}</dd></div>
					<div><dt>Creation order</dt><dd>${escape(order)}</dd></div>
					<div><dt>Death expiry</dt><dd>${escape(expiryText)}</dd></div>
				</dl>
				<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__generated-item-repair" disabled aria-disabled="true" title="${escape(repairReason)}">
					${row.repairRequired ? "Repair requires exact source" : "No repair needed"}
				</button>
			</article>`;
		}).join("");
		const disabledReason = pendingCount
			? ""
			: "No generated items have a pending lifecycle countdown.";
		return `<section class="charsheet__generated-item-manager" aria-label="Generated item lifecycle management">
			<p class="ve-muted">Review generated-item ownership and expiry here. <strong>Long rests do not advance lifecycle days.</strong></p>
			<div class="charsheet__generated-item-actions">
				<button type="button" class="ve-btn ve-btn-primary" data-action="advance-generated-item-day" ${pendingCount ? "" : `disabled aria-disabled="true" title="${escape(disabledReason)}"`}>
					Advance Day
				</button>
				<span class="ve-small ve-muted">${pendingCount ? `${pendingCount} pending ${pendingCount === 1 ? "countdown" : "countdowns"}` : escape(disabledReason)}</span>
			</div>
			<div class="charsheet__generated-item-feedback" role="status" aria-live="polite" aria-atomic="true"></div>
			<div class="charsheet__generated-item-list">
				${cards || `<div class="charsheet__generated-item-empty ve-muted">No supported generated items are present.</div>`}
			</div>
		</section>`;
	}

	async _pAdvanceGeneratedItemLifecycleDaysFromUi (days = 1) {
		const confirmed = await InputUiUtil.pGetUserBoolean({
			title: days === 1 ? "Advance generated-item lifecycle by one day?" : `Advance generated-item lifecycle by ${days} days?`,
			htmlDescription: `<p>This advances explicit generated-item countdowns only. Long rests do not advance these days.</p><p>Items reaching zero days are removed through normal inventory cleanup.</p>`,
			textYes: days === 1 ? "Advance day" : `Advance ${days} days`,
			textNo: "Cancel",
		});
		if (!confirmed) {
			return {
				ok: false,
				code: "lifecycle-day-advance-cancelled",
				message: "No lifecycle days were advanced.",
			};
		}
		const result = this._state.advanceGeneratedFeatureItemLifecycleDays(days);
		if (!result.ok) return {...result, message: result.message || "Lifecycle days could not be advanced."};
		this._renderItemList();
		this._renderEquippedItems();
		this._renderAttunedItems();
		this._updateArmorClass();
		this._page.saveCharacter();
		return {
			...result,
			message: `${result.daysAdvanced} ${result.daysAdvanced === 1 ? "day" : "days"} advanced. ${result.removed.length} expired ${result.removed.length === 1 ? "item was" : "items were"} removed.`,
		};
	}

	async _pShowGeneratedItemManagement ({focusRestoreTarget = null} = {}) {
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Generated Items",
			isMinHeight0: true,
			isWidth100: true,
			focusRestoreTarget,
		});
		const render = (feedback = "", {isFocus = false} = {}) => {
			modalInner.innerHTML = this._getGeneratedItemManagementHtml();
			const liveRegion = modalInner.querySelector(".charsheet__generated-item-feedback");
			if (liveRegion) liveRegion.textContent = feedback;
			const advance = modalInner.querySelector("[data-action=advance-generated-item-day]");
			advance?.addEventListener("click", async () => {
				advance.disabled = true;
				const result = await this._pAdvanceGeneratedItemLifecycleDaysFromUi(1);
				render(result.message || "", {isFocus: true});
			});
			const close = e_({tag: "button", clazz: "ve-btn ve-btn-default mt-3", text: "Close"});
			close.addEventListener("click", () => doClose(true));
			modalInner.querySelector(".charsheet__generated-item-manager")?.append(close);
			if (isFocus) CharacterSheetModal.focusFirst(modalInner, {preferSelector: "[data-action=advance-generated-item-day]:not([disabled])"});
		};
		render();
		CharacterSheetModal.focusFirst(modalInner, {preferSelector: "[data-action=advance-generated-item-day]:not([disabled])"});
	}

	async _pShowItemPickerModal (opts = {}) {
		const {onSelect = null, title = "🎒 Add Item"} = opts;
		const isSelectMode = typeof onSelect === "function";
		// Filter items by allowed sources
		const items = this._page.filterByAllowedSources(this._allItems);

		const events = new AbortController();
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title,
			isMinHeight0: true,
			isWidth100: true,
			cbClose: () => events.abort(),
		});

		// Forward declarations for functions used in tab click handlers
		let updateFilterVisibility;
		let renderList;

		// Classify items into tabs
		const tabItems = {equipment: [], magic: [], consumable: [], component: []};
		for (const item of items) {
			if (this._isVariantComponent(item) || item.spellComponent) tabItems.component.push(item);
			else if (this._isConsumable(item)) tabItems.consumable.push(item);
			else if (this._isMagicItem(item)) tabItems.magic.push(item);
			else tabItems.equipment.push(item);
		}

		// Tab bar
		let currentTab = "equipment";
		const tabBar = e_({outer: `<div class="charsheet__item-tabs"></div>`});
		const tabDefs = [
			{key: "equipment", label: "Equipment", emoji: "⚔️", count: tabItems.equipment.length},
			{key: "magic", label: "Magic Items", emoji: "✨", count: tabItems.magic.length},
			{key: "consumable", label: "Consumables", emoji: "🧪", count: tabItems.consumable.length},
			{key: "component", label: "Components", emoji: "🧫", count: tabItems.component.length},
		];
		const tabBtns = {};
		for (const td of tabDefs) {
			const btn = e_({tag: "button", clazz: `charsheet__item-tab${td.key === currentTab ? " charsheet__item-tab--active" : ""}`});
			btn.innerHTML = `${td.emoji} ${td.label} <span class="charsheet__item-tab-count">${td.count}</span>`;
			btn.addEventListener("click", () => {
				currentTab = td.key;
				for (const [k, b] of Object.entries(tabBtns)) b.classList.toggle("charsheet__item-tab--active", k === td.key);
				updateFilterVisibility();
				renderList();
			});
			tabBtns[td.key] = btn;
			tabBar.append(btn);
		}
		modalInner.append(tabBar);

		// Search input
		const searchWrapper = e_({outer: `<div class="charsheet__modal-search mt-2"></div>`});
		modalInner.append(searchWrapper);
		const search = e_({tag: "input", clazz: "ve-form-control", attr: {type: "text", placeholder: "🔍 Search items by name..."}});
		searchWrapper.append(search);

		// ---- Collapsible filter section ----
		const filterToggle = e_({outer: `<button class="charsheet__filter-toggle" type="button">
			<span class="charsheet__filter-toggle-icon">▶</span>
			<span>Filters</span>
			<span class="charsheet__filter-toggle-count"></span>
		</button>`});
		modalInner.append(filterToggle);

		const filterCollapsible = e_({outer: `<div class="charsheet__filter-collapsible"></div>`});
		modalInner.append(filterCollapsible);

		let filtersOpen = false;
		const _activeFilterCount = () => {
			let count = 0;
			if (selectedTypes.size > 0) count++;
			if (selectedRarities.size > 0) count++;
			if (selectedSources.size > 0) count++;
			if (attunementFilter !== FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.ALL) count++;
			if (selectedWeaponCat) count++;
			if (selectedArmorCat) count++;
			if (selectedProps.size > 0) count++;
			if (selectedMasteries.size > 0) count++;
			if (selectedDmgTypes.size > 0) count++;
			return count;
		};
		const _updateFilterToggle = () => {
			const count = _activeFilterCount();
			const countEl = filterToggle.querySelector(".charsheet__filter-toggle-count");
			countEl.textContent = count > 0 ? `(${count} active)` : "";
			filterToggle.querySelector(".charsheet__filter-toggle-icon").textContent = filtersOpen ? "▼" : "▶";
			filterCollapsible.classList.toggle("charsheet__filter-collapsible--open", filtersOpen);
		};
		filterToggle.addEventListener("click", () => {
			filtersOpen = !filtersOpen;
			_updateFilterToggle();
		});

		// Filter row: Type + Rarity + Source dropdowns
		const filterContainer = e_({outer: `<div class="charsheet__modal-filter charsheet__modal-filter-row mt-2"></div>`});
		filterCollapsible.append(filterContainer);

		// ---- Type filter ----
		const itemTypes = [
			{value: "weapon", label: "Weapons", emoji: "⚔️"},
			{value: "armor", label: "Armor", emoji: "🛡️"},
			{value: "potion", label: "Potions", emoji: "🧪"},
			{value: "scroll", label: "Scrolls", emoji: "📜"},
			{value: "wand", label: "Wands", emoji: "🪄"},
			{value: "staff", label: "Staves", emoji: "🏑"},
			{value: "ring", label: "Rings", emoji: "💍"},
			{value: "wondrous", label: "Wondrous", emoji: "✨"},
			{value: "gear", label: "Gear", emoji: "🎒"},
			{value: "tool", label: "Tools", emoji: "🔧"},
			{value: "gemstone", label: "Gemstones", emoji: "💎"},
		];
		let selectedTypes = new Set();

		const typeDropdownEl = document.createElement("div");
		typeDropdownEl.className = "charsheet__source-multiselect";
		typeDropdownEl.innerHTML = `
			<button class="charsheet__source-multiselect-btn" type="button">
				<span class="charsheet__source-multiselect-icon">📦</span>
				<span class="charsheet__source-multiselect-text">All Types</span>
				<span class="charsheet__source-multiselect-arrow">▼</span>
			</button>
			<div class="charsheet__source-multiselect-dropdown open-right">
				<div class="charsheet__source-multiselect-actions">
					<button class="charsheet__source-action-btn" type="button" data-action="all">Select All</button>
					<button class="charsheet__source-action-btn" type="button" data-action="none">Clear All</button>
				</div>
				<div class="charsheet__source-multiselect-list">
					${itemTypes.map(t => `<label class="charsheet__source-multiselect-item"><input type="checkbox" value="${t.value}" checked><span class="charsheet__source-multiselect-check">✓</span><span class="charsheet__source-multiselect-label">${t.emoji} ${t.label}</span></label>`).join("")}
				</div>
			</div>
		`;
		filterContainer.append(typeDropdownEl);

		const typeBtn = typeDropdownEl.querySelector(".charsheet__source-multiselect-btn");
		const typeDropdownMenu = typeDropdownEl.querySelector(".charsheet__source-multiselect-dropdown");
		const typeText = typeDropdownEl.querySelector(".charsheet__source-multiselect-text");

		// ---- Rarity filter ----
		const rarities = [
			{value: "none", label: "Mundane", emoji: "⚫"},
			{value: "common", label: "Common", emoji: "⚪"},
			{value: "uncommon", label: "Uncommon", emoji: "🟢"},
			{value: "rare", label: "Rare", emoji: "🔵"},
			{value: "very rare", label: "Very Rare", emoji: "🟣"},
			{value: "legendary", label: "Legendary", emoji: "🟠"},
			{value: "artifact", label: "Artifact", emoji: "🔴"},
		];
		let selectedRarities = new Set();

		const rarityDropdownEl = document.createElement("div");
		rarityDropdownEl.className = "charsheet__source-multiselect";
		rarityDropdownEl.innerHTML = `
			<button class="charsheet__source-multiselect-btn" type="button">
				<span class="charsheet__source-multiselect-icon">🌟</span>
				<span class="charsheet__source-multiselect-text">All Rarities</span>
				<span class="charsheet__source-multiselect-arrow">▼</span>
			</button>
			<div class="charsheet__source-multiselect-dropdown">
				<div class="charsheet__source-multiselect-actions">
					<button class="charsheet__source-action-btn" type="button" data-action="all">Select All</button>
					<button class="charsheet__source-action-btn" type="button" data-action="none">Clear All</button>
				</div>
				<div class="charsheet__source-multiselect-list">
					${rarities.map(r => `<label class="charsheet__source-multiselect-item"><input type="checkbox" value="${r.value}" checked><span class="charsheet__source-multiselect-check">✓</span><span class="charsheet__source-multiselect-label">${r.emoji} ${r.label}</span></label>`).join("")}
				</div>
			</div>
		`;
		filterContainer.append(rarityDropdownEl);

		const rarityBtn = rarityDropdownEl.querySelector(".charsheet__source-multiselect-btn");
		const rarityDropdownMenu = rarityDropdownEl.querySelector(".charsheet__source-multiselect-dropdown");
		const rarityText = rarityDropdownEl.querySelector(".charsheet__source-multiselect-text");

		// ---- Source filter ----
		const uniqueSources = [...new Set(items.map(i => i.source))].sort((a, b) => {
			const priority = ["PHB", "DMG", "MM", "XGE", "TCE", "FTD", "XPHB", "XDMG"];
			const aIdx = priority.indexOf(a);
			const bIdx = priority.indexOf(b);
			if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
			if (aIdx !== -1) return -1;
			if (bIdx !== -1) return 1;
			return a.localeCompare(b);
		});
		let selectedSources = new Set();

		const sourceDropdownEl = document.createElement("div");
		sourceDropdownEl.className = "charsheet__source-multiselect";
		sourceDropdownEl.innerHTML = `
			<button class="charsheet__source-multiselect-btn" type="button">
				<span class="charsheet__source-multiselect-icon">📚</span>
				<span class="charsheet__source-multiselect-text">All Sources</span>
				<span class="charsheet__source-multiselect-arrow">▼</span>
			</button>
			<div class="charsheet__source-multiselect-dropdown">
				<div class="charsheet__source-multiselect-actions">
					<button class="charsheet__source-action-btn" type="button" data-action="all">Select All</button>
					<button class="charsheet__source-action-btn" type="button" data-action="none">Clear All</button>
					<button class="charsheet__source-action-btn" type="button" data-action="official">Official Only</button>
				</div>
				<div class="charsheet__source-multiselect-list">
					${uniqueSources.map(s => `<label class="charsheet__source-multiselect-item"><input type="checkbox" value="${s.escapeQuotes()}" checked><span class="charsheet__source-multiselect-check">✓</span><span class="charsheet__source-multiselect-label">${Parser.sourceJsonToAbv(s)}</span><span class="charsheet__source-multiselect-full">${Parser.sourceJsonToFull(s)}</span></label>`).join("")}
				</div>
			</div>
		`;
		filterContainer.append(sourceDropdownEl);

		const sourceBtn = sourceDropdownEl.querySelector(".charsheet__source-multiselect-btn");
		const sourceDropdownMenu = sourceDropdownEl.querySelector(".charsheet__source-multiselect-dropdown");
		const sourceText = sourceDropdownEl.querySelector(".charsheet__source-multiselect-text");

		// ---- Dropdown toggle behavior (fixed popovers — avoid modal clip) ----
		const allMenus = [typeDropdownMenu, rarityDropdownMenu, sourceDropdownMenu];
		const popoverCtl = FilterPickerHelpers.createExclusivePopoverController(allMenus);
		const openDropdown = (menu, btn, e) => {
			const opened = popoverCtl.toggle(menu, btn, e);
			// Auto-expand filters if collapsed when opening a dropdown
			if (opened && !filtersOpen) { filtersOpen = true; _updateFilterToggle(); }
		};
		typeBtn.addEventListener("click", (/** @type {*} */ e) => openDropdown(typeDropdownMenu, typeBtn, e));
		rarityBtn.addEventListener("click", (/** @type {*} */ e) => openDropdown(rarityDropdownMenu, rarityBtn, e));
		sourceBtn.addEventListener("click", (/** @type {*} */ e) => openDropdown(sourceDropdownMenu, sourceBtn, e));

		allMenus.forEach(m => m.addEventListener("click", (/** @type {*} */ e) => e.stopPropagation()));

		// ---- Shared dropdown update helper ----
		const _updateMultiselect = (dropdownEl, optionsList, selectedSet, textEl, allLabel, noneLabel) => {
			const checked = [...dropdownEl.querySelectorAll("input:checked")];
			if (checked.length === 0) {
				textEl.textContent = noneLabel;
				selectedSet.clear();
				selectedSet.add("__NONE__");
			} else if (checked.length === optionsList.length) {
				textEl.textContent = allLabel;
				selectedSet.clear();
			} else if (checked.length <= 2) {
				const labels = checked.map(el => {
					const opt = optionsList.find(o => (o.value || o) === el.value);
					return opt?.label || opt?.value || Parser.sourceJsonToAbv(el.value);
				});
				textEl.textContent = labels.join(", ");
				selectedSet.clear();
				checked.forEach(el => selectedSet.add(el.value));
			} else {
				textEl.textContent = `${checked.length} selected`;
				selectedSet.clear();
				checked.forEach(el => selectedSet.add(el.value));
			}
			_updateFilterToggle();
			renderList();
		};

		const updateTypeText = () => {
			_updateMultiselect(typeDropdownEl, itemTypes, selectedTypes, typeText, "All Types", "No Types");
			// Types gate weapon/armor facet sections
			if (typeof updateFilterVisibility === "function") updateFilterVisibility();
		};
		const updateRarityText = () => _updateMultiselect(rarityDropdownEl, rarities, selectedRarities, rarityText, "All Rarities", "No Rarities");
		const updateSourceText = () => _updateMultiselect(sourceDropdownEl, uniqueSources, selectedSources, sourceText, "All Sources", "No Sources");

		// Wire up checkbox changes and action buttons
		const _wireDropdown = (el, updateFn, extraActions) => {
			el.querySelectorAll("input[type=checkbox]").forEach(cb => cb.addEventListener("change", updateFn));
			el.querySelector("[data-action=all]").addEventListener("click", () => {
				el.querySelectorAll("input").forEach(cb => { cb.checked = true; });
				updateFn();
			});
			el.querySelector("[data-action=none]").addEventListener("click", () => {
				el.querySelectorAll("input").forEach(cb => { cb.checked = false; });
				updateFn();
			});
			if (extraActions) extraActions(el);
		};

		_wireDropdown(typeDropdownEl, updateTypeText);
		_wireDropdown(rarityDropdownEl, updateRarityText);
		_wireDropdown(sourceDropdownEl, updateSourceText, (el) => {
			el.querySelector("[data-action=official]").addEventListener("click", () => {
				const official = ["PHB", "DMG", "MM", "XGE", "TCE", "FTD", "XPHB", "XDMG", "VGM", "MTF", "SCAG", "AI", "EGW", "MOT", "IDRotF"];
				el.querySelectorAll("input").forEach(cb => { cb.checked = official.includes(cb.value); });
				updateSourceText();
			});
		});

		// ---- Quick filter: Attunement (tabs replace Magical/Mundane/Consumable) ----
		const quickFilters = e_({outer: `<div class="charsheet__modal-quick-filters"></div>`});
		filterCollapsible.append(quickFilters);

		quickFilters.append(e_({tag: "span", clazz: "ve-small ve-muted ve-flex-v-center", txt: "Attunement:"}));
		let attunementFilter = FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.ALL;
		const attunementButtons = new Map();
		const setAttunementFilter = (mode) => {
			attunementFilter = mode;
			for (const [buttonMode, button] of attunementButtons) {
				FilterPickerHelpers.setPressed(button, buttonMode === attunementFilter);
			}
			_updateFilterToggle();
			if (typeof renderList === "function") renderList();
		};
		[
			{mode: FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.ALL, label: "All"},
			{mode: FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.REQUIRED, label: "🔗 Requires Attunement"},
			{mode: FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.NONE, label: "No Attunement"},
		].forEach(({mode, label}) => {
			const btn = e_({
				tag: "button",
				clazz: "charsheet__modal-filter-btn",
				txt: label,
				type: "button",
				attrs: {"aria-label": `Attunement: ${label.replace("🔗 ", "")}`},
			});
			FilterPickerHelpers.setPressed(btn, mode === attunementFilter);
			btn.addEventListener("click", () => setAttunementFilter(mode));
			attunementButtons.set(mode, btn);
			quickFilters.append(btn);
		});

		/** Collapsible facet block inside Filters (keeps power, hides chip walls by default). */
		const _makeFacetSection = (title) => {
			const section = e_({outer: `<div class="charsheet__filter-facet"></div>`});
			const toggle = e_({
				tag: "button",
				clazz: "charsheet__filter-facet-toggle",
				type: "button",
			});
			const titleEl = e_({tag: "span", clazz: "charsheet__filter-facet-title", txt: title});
			const summaryEl = e_({tag: "span", clazz: "charsheet__filter-facet-summary"});
			const chevron = e_({tag: "span", clazz: "charsheet__filter-facet-chevron", txt: "▶"});
			toggle.append(chevron, titleEl, summaryEl);
			const body = e_({outer: `<div class="charsheet__filter-facet-body"></div>`});
			section.append(toggle, body);
			filterCollapsible.append(section);

			let open = false;
			const setOpen = (v) => {
				open = !!v;
				section.classList.toggle("charsheet__filter-facet--open", open);
				chevron.textContent = open ? "▼" : "▶";
				toggle.setAttribute("aria-expanded", open ? "true" : "false");
			};
			const setSummary = (text) => {
				summaryEl.textContent = text || "";
			};
			toggle.addEventListener("click", () => setOpen(!open));
			setOpen(false);
			return {section,
				body,
				toggle,
				setOpen,
				isOpen: () => open,
				setSummary,
				setVisible (vis) {
					section.style.display = vis ? "" : "none";
				}};
		};

		// ---- Weapon category filter (simple/martial) ----
		const weaponFacet = _makeFacetSection("Weapon details");
		const weaponCatLabel = e_({tag: "div", clazz: "charsheet__modal-filter-section-label ve-small ve-muted", txt: "Category"});
		weaponFacet.body.append(weaponCatLabel);
		const weaponCatBtns = e_({outer: `<div class="charsheet__modal-quick-filters charsheet__modal-quick-filters--sub"></div>`});
		weaponFacet.body.append(weaponCatBtns);

		let selectedWeaponCat = null;
		["simple", "martial"].forEach(cat => {
			const btn = e_({tag: "button", clazz: "charsheet__modal-filter-btn charsheet__modal-filter-btn--sm", txt: (/** @type {*} */ (cat)).toTitleCase()});
			btn.addEventListener("click", () => {
				selectedWeaponCat = selectedWeaponCat === cat ? null : cat;
				weaponCatBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
				if (selectedWeaponCat) FilterPickerHelpers.setPressed(btn, true);
				_syncFacetSummaries();
				renderList();
			});
			weaponCatBtns.append(btn);
		});

		// ---- Armor category filter (light/medium/heavy) ----
		const armorFacet = _makeFacetSection("Armor details");
		const armorCatLabel = e_({tag: "div", clazz: "charsheet__modal-filter-section-label ve-small ve-muted", txt: "Category"});
		armorFacet.body.append(armorCatLabel);
		const armorCatBtns = e_({outer: `<div class="charsheet__modal-quick-filters charsheet__modal-quick-filters--sub"></div>`});
		armorFacet.body.append(armorCatBtns);

		let selectedArmorCat = null;
		const armorCatMap = {"light": "LA", "medium": "MA", "heavy": "HA"};
		["light", "medium", "heavy"].forEach(cat => {
			const btn = e_({tag: "button", clazz: "charsheet__modal-filter-btn charsheet__modal-filter-btn--sm", txt: (/** @type {*} */ (cat)).toTitleCase()});
			btn.addEventListener("click", () => {
				selectedArmorCat = selectedArmorCat === cat ? null : cat;
				armorCatBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
				if (selectedArmorCat) FilterPickerHelpers.setPressed(btn, true);
				_syncFacetSummaries();
				renderList();
			});
			armorCatBtns.append(btn);
		});

		// ---- Hover helper: build a 5etools-style popover for a property/mastery entity ----
		// Uses Renderer.hover.getMakePredefinedHover() so the chip shows the same nicely
		// formatted popover the rest of the site uses (handles `entries`, `entriesTemplate`,
		// nested lists, @tags, etc. for free).
		const _attachEntityHover = (btn, ent) => {
			if (!ent) return;
			const entries = ent.entries || (ent.entriesTemplate ? MiscUtil.copyFast(ent.entriesTemplate) : null);
			if (!entries?.length) return;
			const hoverEntry = {type: "entries", name: ent.name, entries};
			const hoverMeta = Renderer.hover.getMakePredefinedHover(hoverEntry, {isBookContent: false});
			btn.addEventListener("mouseover", (evt) => hoverMeta.mouseOver(evt, btn));
			btn.addEventListener("mousemove", (evt) => hoverMeta.mouseMove(evt, btn));
			btn.addEventListener("mouseleave", (evt) => hoverMeta.mouseLeave(evt, btn));
			btn.addEventListener("touchstart", (evt) => hoverMeta.touchStart(evt, btn), {passive: true});
		};

		// ---- Weapon property filter (dynamic from data via Renderer.item.getProperty) ----
		const _getProperty = (uid) => Renderer.item.getProperty(uid, {isIgnoreMissing: true});
		const seenProps = new Map(); // name.toLowerCase() → {displayName, ent}
		for (const item of this._allItems) {
			for (const p of (item.property || [])) {
				const uid = typeof p === "string" ? p : (p?.uid || p?.name || "");
				if (!uid) continue;
				const prop = _getProperty(uid);
				const name = prop?.name || uid.split("|")[0];
				if (!name) continue;
				const key = name.toLowerCase();
				if (!seenProps.has(key)) seenProps.set(key, {displayName: name, ent: prop});
			}
		}
		const weaponProps = [...seenProps.entries()].sort((a, b) => a[1].displayName.localeCompare(b[1].displayName));
		let selectedProps = new Set();

		const propsFacet = _makeFacetSection("Weapon properties");
		const propBtns = e_({outer: `<div class="charsheet__modal-quick-filters charsheet__modal-quick-filters--sub"></div>`});
		propsFacet.body.append(propBtns);

		weaponProps.forEach(([key, {displayName, ent}]) => {
			const btn = e_({tag: "button", clazz: "charsheet__modal-filter-btn charsheet__modal-filter-btn--sm", txt: displayName});
			_attachEntityHover(btn, ent);
			btn.addEventListener("click", () => {
				selectedProps.has(key) ? selectedProps.delete(key) : selectedProps.add(key);
				FilterPickerHelpers.setPressed(btn, selectedProps.has(key));
				_syncFacetSummaries();
				renderList();
			});
			propBtns.append(btn);
		});

		// ---- Weapon mastery filter (dynamic from data via Renderer.item._getMastery) ----
		const _getMastery = (uid) => {
			try { return Renderer.item._getMastery(uid); } catch (e) { return null; }
		};
		const seenMasteries = new Map(); // name.toLowerCase() → {displayName, ent}
		for (const item of this._allItems) {
			for (const m of (item.mastery || [])) {
				const uid = typeof m === "string" ? m : (m.uid || m.name || "");
				if (!uid) continue;
				const mastery = _getMastery(uid);
				const name = mastery?.name || uid.split("|")[0];
				if (!name) continue;
				const key = name.toLowerCase();
				if (!seenMasteries.has(key)) seenMasteries.set(key, {displayName: name, ent: mastery});
			}
		}
		const masteryTypes = [...seenMasteries.entries()].sort((a, b) => a[1].displayName.localeCompare(b[1].displayName));
		let selectedMasteries = new Set();

		const masteryFacet = _makeFacetSection("Weapon masteries");
		const masteryBtns = e_({outer: `<div class="charsheet__modal-quick-filters charsheet__modal-quick-filters--sub"></div>`});
		masteryFacet.body.append(masteryBtns);

		masteryTypes.forEach(([key, {displayName, ent}]) => {
			const btn = e_({tag: "button", clazz: "charsheet__modal-filter-btn charsheet__modal-filter-btn--sm", txt: displayName});
			_attachEntityHover(btn, ent);
			btn.addEventListener("click", () => {
				selectedMasteries.has(key) ? selectedMasteries.delete(key) : selectedMasteries.add(key);
				FilterPickerHelpers.setPressed(btn, selectedMasteries.has(key));
				_syncFacetSummaries();
				renderList();
			});
			masteryBtns.append(btn);
		});

		// ---- Damage type filter (dynamic from data via Parser.dmgTypeToFull) ----
		const seenDmgTypes = new Map(); // letter code → display name
		for (const item of this._allItems) {
			if (item.dmgType) {
				const fullName = Parser.dmgTypeToFull(item.dmgType);
				if (fullName) seenDmgTypes.set(item.dmgType, fullName.toTitleCase());
			}
		}
		const dmgTypes = [...seenDmgTypes.entries()].sort((a, b) => a[1].localeCompare(b[1]));
		let selectedDmgTypes = new Set();

		const dmgFacet = _makeFacetSection("Damage type");
		const dmgTypeBtns = e_({outer: `<div class="charsheet__modal-quick-filters charsheet__modal-quick-filters--sub"></div>`});
		dmgFacet.body.append(dmgTypeBtns);

		dmgTypes.forEach(([code, displayName]) => {
			const btn = e_({tag: "button", clazz: "charsheet__modal-filter-btn charsheet__modal-filter-btn--sm", txt: displayName});
			btn.addEventListener("click", () => {
				selectedDmgTypes.has(code) ? selectedDmgTypes.delete(code) : selectedDmgTypes.add(code);
				FilterPickerHelpers.setPressed(btn, selectedDmgTypes.has(code));
				_syncFacetSummaries();
				renderList();
			});
			dmgTypeBtns.append(btn);
		});

		const _syncFacetSummaries = () => {
			const wParts = [];
			if (selectedWeaponCat) wParts.push(selectedWeaponCat.toTitleCase());
			weaponFacet.setSummary(wParts.length ? `· ${wParts.join(", ")}` : "");
			armorFacet.setSummary(selectedArmorCat ? `· ${selectedArmorCat.toTitleCase()}` : "");
			propsFacet.setSummary(selectedProps.size ? `· ${selectedProps.size}` : "");
			masteryFacet.setSummary(selectedMasteries.size ? `· ${selectedMasteries.size}` : "");
			dmgFacet.setSummary(selectedDmgTypes.size ? `· ${selectedDmgTypes.size}` : "");
			// Auto-open facets that already have selections so dirty state stays visible
			if (selectedWeaponCat) weaponFacet.setOpen(true);
			if (selectedArmorCat) armorFacet.setOpen(true);
			if (selectedProps.size) propsFacet.setOpen(true);
			if (selectedMasteries.size) masteryFacet.setOpen(true);
			if (selectedDmgTypes.size) dmgFacet.setOpen(true);
		};

		// ---- Context-sensitive filter visibility (tab + Types multiselect) ----
		updateFilterVisibility = () => {
			const isConsumableTab = currentTab === "consumable";
			rarityDropdownEl.style.display = "";
			const showWeapon = FilterPickerHelpers.shouldShowTypeFamily(selectedTypes, "weapon", {forceHide: isConsumableTab});
			const showArmor = FilterPickerHelpers.shouldShowTypeFamily(selectedTypes, "armor", {forceHide: isConsumableTab});
			// Damage applies mainly to weapons; keep with weapon family
			weaponFacet.setVisible(showWeapon);
			propsFacet.setVisible(showWeapon);
			masteryFacet.setVisible(showWeapon);
			dmgFacet.setVisible(showWeapon);
			armorFacet.setVisible(showArmor);
			_syncFacetSummaries();
		};
		updateFilterVisibility();

		// ---- Sort selector ----
		// Cascading sort: primary key chosen by user, ties always broken by name (asc).
		// Default: rarity desc, then name asc.
		const sortRow = e_({outer: `<div class="charsheet__modal-sort-row ve-flex-v-center mt-2"></div>`});
		filterCollapsible.append(sortRow);
		sortRow.append(e_({tag: "label", clazz: "ve-small ve-muted mr-2 mb-0", txt: "Sort by:"}));
		const SORT_OPTIONS = [
			{value: "rarity-desc", label: "Rarity (high → low), then Name"},
			{value: "rarity-asc", label: "Rarity (low → high), then Name"},
			{value: "name-asc", label: "Name (A → Z)"},
			{value: "name-desc", label: "Name (Z → A)"},
			{value: "type-asc", label: "Type, then Name"},
			{value: "value-desc", label: "Value (high → low), then Name"},
			{value: "value-asc", label: "Value (low → high), then Name"},
			{value: "weight-asc", label: "Weight (light → heavy), then Name"},
			{value: "weight-desc", label: "Weight (heavy → light), then Name"},
			{value: "source-asc", label: "Source, then Name"},
		];
		const sortSelect = e_({tag: "select", clazz: "ve-form-control charsheet__modal-sort-select"});
		SORT_OPTIONS.forEach(opt => {
			const o = e_({tag: "option", attr: {value: opt.value}, txt: opt.label});
			sortSelect.append(o);
		});
		sortSelect.value = "rarity-desc";
		let currentSort = "rarity-desc";
		sortSelect.addEventListener("change", () => { currentSort = sortSelect.value; renderList(); });
		sortRow.append(sortSelect);

		// ---- Results count ----
		const resultsCount = e_({outer: `<div class="charsheet__modal-results-count charsheet__modal-results-toolbar"></div>`});
		modalInner.append(resultsCount);

		// ---- Item list ----
		const list = e_({outer: `<div class="charsheet__modal-list"></div>`});
		modalInner.append(list);

		FilterPickerHelpers.relabelSelectNoneButtons(modalInner);

		const _snapshotChecks = (root) => [...(root?.querySelectorAll("input[type=checkbox]") || [])].map(el => ({value: el.value, checked: !!el.checked}));
		const _restoreChecks = (root, snap) => {
			if (!root || !snap) return;
			const byVal = new Map(snap.map(s => [s.value, s.checked]));
			root.querySelectorAll("input[type=checkbox]").forEach(el => {
				if (byVal.has(el.value)) el.checked = byVal.get(el.value);
			});
		};
		const defaultItemChecks = {
			type: _snapshotChecks(typeDropdownEl),
			rarity: _snapshotChecks(rarityDropdownEl),
			source: _snapshotChecks(sourceDropdownEl),
		};
		const defaultItemSort = currentSort;

		const isItemFiltersDirty = () => FilterPickerHelpers.isFilterDirty({
			search: search.value,
			defaultSearch: "",
			dimensions: [
				{current: selectedTypes, default: new Set()},
				{current: selectedRarities, default: new Set()},
				{current: selectedSources, default: new Set()},
				{current: selectedProps, default: new Set()},
				{current: selectedMasteries, default: new Set()},
				{current: selectedDmgTypes, default: new Set()},
			],
			flags: [
				{current: attunementFilter, default: FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.ALL},
				{current: !!selectedWeaponCat, default: false},
				{current: !!selectedArmorCat, default: false},
				{current: currentSort !== defaultItemSort, default: false},
			],
		});

		const resetItemFilters = () => {
			search.value = "";
			attunementFilter = FilterPickerHelpers.ATTUNEMENT_FILTER_MODES.ALL;
			for (const [mode, button] of attunementButtons) {
				FilterPickerHelpers.setPressed(button, mode === attunementFilter);
			}
			selectedWeaponCat = null;
			weaponCatBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
			selectedArmorCat = null;
			armorCatBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
			selectedProps.clear();
			propBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
			selectedMasteries.clear();
			masteryBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
			selectedDmgTypes.clear();
			dmgTypeBtns.querySelectorAll("button").forEach(b => FilterPickerHelpers.setPressed(b, false));
			weaponFacet.setOpen(false);
			armorFacet.setOpen(false);
			propsFacet.setOpen(false);
			masteryFacet.setOpen(false);
			dmgFacet.setOpen(false);
			currentSort = defaultItemSort;
			sortSelect.value = defaultItemSort;
			_restoreChecks(typeDropdownEl, defaultItemChecks.type);
			_restoreChecks(rarityDropdownEl, defaultItemChecks.rarity);
			_restoreChecks(sourceDropdownEl, defaultItemChecks.source);
			// Keep tab as-is; resync multiselect state (last update triggers render)
			updateTypeText();
			updateRarityText();
			updateSourceText();
			_updateFilterToggle();
			_syncFacetSummaries();
			popoverCtl.closeAll();
		};

		renderList = () => {
			list.innerHTML = "";

			const searchTerm = search.value.toLowerCase();
			const tabPool = tabItems[currentTab];
			if (currentTab === "component") {
				const walletSpells = this._page.filterByAllowedSources(this._page._spellsData || []).filter(spell =>
					(!searchTerm || `${spell.name} ${spell.source} currency wallet copper gold`.toLowerCase().includes(searchTerm))
					&& CharacterSheetSpellMaterials.getRequirements(spell).some(row => row.kind === "currency" || row.options?.some(option => option.kind === "currency")));
				if (walletSpells.length) {
					list.append(e_({
						tag: "div",
						clazz: "ve-muted ve-mb-2",
						txt: `Wallet-backed spell requirements (not inventory products): ${walletSpells.map(spell => `${spell.name} (${spell.source})`).join(", ")}. Consumed currency uses automatic exchange; reusable currency only checks your balance.`,
					}));
				}
			}

			const filterItem = (item) => {
				if (searchTerm && !`${item.name} ${(item.spellComponent?.spells || []).join(" ")}`.toLowerCase().includes(searchTerm)) return false;
				// Multi-select type filter
				if (selectedTypes.has("__NONE__")) return false;
				if (selectedTypes.size > 0 && !selectedTypes.has("__NONE__")) {
					const itemType = this._getItemType(item);
					if (!selectedTypes.has(itemType)) return false;
				}
				// Multi-select rarity filter
				if (selectedRarities.has("__NONE__")) return false;
				if (selectedRarities.size > 0 && !selectedRarities.has("__NONE__")) {
					const rawRarity = (item.rarity || "none").toLowerCase();
					const itemRarity = ["none", "unknown", "unknown (magic)", "varies"].includes(rawRarity) ? "none" : rawRarity;
					if (!selectedRarities.has(itemRarity)) return false;
				}
				// Multi-select source filter
				if (selectedSources.has("__NONE__")) return false;
				if (selectedSources.size > 0 && !selectedSources.has("__NONE__") && !selectedSources.has(item.source)) return false;
				if (!FilterPickerHelpers.itemMatchesAttunementFilter(item, attunementFilter)) return false;
				// Weapon category filter
				if (selectedWeaponCat && (item.weaponCategory || "").toLowerCase() !== selectedWeaponCat) return false;
				// Armor category filter
				if (selectedArmorCat && item.type !== armorCatMap[selectedArmorCat]) return false;
				// Weapon property filter
				if (selectedProps.size > 0) {
					const itemProps = (item.property || []).map(p => {
						const uid = typeof p === "string" ? p : (p?.uid || p?.name || "");
						if (!uid) return "";
						const name = _getProperty(uid)?.name || uid.split("|")[0];
						return name ? name.toLowerCase() : "";
					}).filter(Boolean);
					if (!Array.from(selectedProps).some(p => itemProps.includes(p))) return false;
				}
				// Weapon mastery filter
				if (selectedMasteries.size > 0) {
					const itemMasteries = (item.mastery || []).map(m => {
						const uid = typeof m === "string" ? m : (m.uid || m.name || "");
						if (!uid) return "";
						const name = _getMastery(uid)?.name || uid.split("|")[0];
						return name ? name.toLowerCase() : "";
					}).filter(Boolean);
					if (!Array.from(selectedMasteries).some(m => itemMasteries.includes(m))) return false;
				}
				// Damage type filter
				if (selectedDmgTypes.size > 0) {
					if (!item.dmgType || !selectedDmgTypes.has(item.dmgType)) return false;
				}
				return true;
			};

			const allMatching = tabPool.filter(filterItem);
			const totalMatches = allMatching.length;

			// ---- Cascading sort ----
			// Primary key chosen by user, secondary key always Name (asc) so results stay stable.
			const rarityOrder = {"artifact": 6, "legendary": 5, "very rare": 4, "rare": 3, "uncommon": 2, "common": 1, "none": 0, "unknown": 0};
			const getRarityRank = (it) => rarityOrder[(it.rarity || "none").toLowerCase()] ?? 0;
			const getValue = (it) => (typeof it.value === "number" ? it.value : 0);
			const getWeight = (it) => (typeof it.weight === "number" ? it.weight : 0);
			const getTypeLabel = (it) => {
				try { return Renderer.item.getItemTypeName?.(it.type) || it.type || ""; } catch (e) { return it.type || ""; }
			};
			const byName = (a, b) => a.name.localeCompare(b.name);
			const sortFns = {
				"rarity-desc": (a, b) => (getRarityRank(b) - getRarityRank(a)) || byName(a, b),
				"rarity-asc": (a, b) => (getRarityRank(a) - getRarityRank(b)) || byName(a, b),
				"name-asc": byName,
				"name-desc": (a, b) => byName(b, a),
				"type-asc": (a, b) => getTypeLabel(a).localeCompare(getTypeLabel(b)) || byName(a, b),
				"value-desc": (a, b) => (getValue(b) - getValue(a)) || byName(a, b),
				"value-asc": (a, b) => (getValue(a) - getValue(b)) || byName(a, b),
				"weight-asc": (a, b) => (getWeight(a) - getWeight(b)) || byName(a, b),
				"weight-desc": (a, b) => (getWeight(b) - getWeight(a)) || byName(a, b),
				"source-asc": (a, b) => (a.source || "").localeCompare(b.source || "") || byName(a, b),
			};
			allMatching.sort(sortFns[currentSort] || sortFns["rarity-desc"]);

			const filtered = allMatching.slice(0, 150);

			const countHtml = `<span>${filtered.length}${totalMatches > 150 ? ` of ${totalMatches}` : ""} item${filtered.length !== 1 ? "s" : ""} found</span>${totalMatches > 150 ? `<span class="ml-2" style="opacity: 0.7;">(showing first 150)</span>` : ""}`;
			const dirty = isItemFiltersDirty();
			FilterPickerHelpers.renderResultsToolbar(resultsCount, {
				countContent: countHtml,
				isDirty: dirty,
				onReset: resetItemFilters,
			});

			if (FilterPickerHelpers.shouldShowFilteredEmpty(filtered)) {
				list.append(FilterPickerHelpers.buildEmptyState({
					icon: "🎒",
					title: FilterPickerHelpers.LABELS.emptyFilteredTitle,
					detail: FilterPickerHelpers.LABELS.emptyFilteredDetail,
					onReset: dirty ? resetItemFilters : null,
				}));
				_updateFilterToggle();
				return;
			}

			// Group by type
			const grouped = {};
			filtered.forEach(item => {
				const type = this._getItemTypeTag(item) || "Other";
				if (!grouped[type]) grouped[type] = [];
				grouped[type].push(item);
			});

			const typeOrder = ["Weapon", "Armor", "Shield", "Potion", "Scroll", "Wand", "Staff", "Ring", "Wondrous", "Tool", "Gemstone", "Component", "Other"];
			const typeEmojis = {"Weapon": "⚔️", "Armor": "🛡️", "Shield": "🛡️", "Potion": "🧪", "Scroll": "📜", "Wand": "🪄", "Staff": "🏑", "Ring": "💍", "Wondrous": "✨", "Tool": "🔧", "Gemstone": "💎", "Component": "🧫", "Other": "📦"};

			Object.entries(grouped).sort((a, b) => {
				const aIdx = typeOrder.indexOf(a[0]);
				const bIdx = typeOrder.indexOf(b[0]);
				return (aIdx === -1 ? 999 : aIdx) - (bIdx === -1 ? 999 : bIdx);
			}).forEach(([type, typeItems]) => {
				const section = e_({outer: `<div class="charsheet__modal-section"></div>`});
				list.append(section);
				section.append(e_({outer: `<div class="charsheet__modal-section-title">${typeEmojis[type] || "📦"} ${type} <span style="opacity: 0.6;">(${typeItems.length})</span></div>`}));

				typeItems.forEach(item => {
					const rarity = item.rarity && !["none", "unknown", "unknown (magic)", "varies"].includes(item.rarity.toLowerCase())
						? item.rarity.toTitleCase()
						: "";
					const isMagic = this._isMagicItem(item);

					const tagParts = [];
					if (item.reqAttune) tagParts.push("🔗");
					if (isMagic) tagParts.push("✨");
					if (this._state.isMonkWeapon?.(item)) tagParts.push("🥋");
					const tagsStr = tagParts.length ? ` ${tagParts.join(" ")}` : "";

					const rarityColors = {"common": "#9ca3af", "uncommon": "#22c55e", "rare": "#3b82f6", "very rare": "#a855f7", "legendary": "#f97316", "artifact": "#ef4444"};
					const rarityColor = rarityColors[(item.rarity || "").toLowerCase()] || "";

					const itemHoverLink = item.spellComponent ? CharacterSheetClassUtils.escapeHtml(item.name) : CharacterSheetClassUtils.buildItemHoverNameHtml(item);

					const vcSpellLabels = this._getVariantComponentSpellLabels(item);
					const vcSpellLine = vcSpellLabels.length
						? `<div class="charsheet__modal-list-item-subtitle ${item.spellComponent ? "ve-muted" : ""}"${item.spellComponent ? "" : " style=\"color: #8b5cf6; font-style: italic;\""}>${item.spellComponent ? "" : "🧫 "}${vcSpellLabels.map(label => CharacterSheetClassUtils.escapeHtml(label)).join(", ")}</div>`
						: "";
					const supplySummary = item.spellComponent?.summary
						? `<div class="charsheet__modal-list-item-subtitle ve-muted">${CharacterSheetClassUtils.escapeHtml(item.spellComponent.summary)}</div>`
						: "";

					const itemEl = e_({outer: `
						<div class="charsheet__modal-list-item">
							<div class="charsheet__modal-list-item-icon">${this._getItemTypeEmoji(item)}</div>
							<div class="charsheet__modal-list-item-content">
								<div class="charsheet__modal-list-item-title">${itemHoverLink}${tagsStr}</div>
								<div class="charsheet__modal-list-item-subtitle">
									${rarity ? `<span style="color: ${rarityColor}; font-weight: 500;">${rarity}</span> • ` : ""}${item.value ? `${this._formatValue(item.value)} • ` : ""}${Parser.sourceJsonToAbv(item.source)}
								</div>
								${vcSpellLine}
								${supplySummary}
							</div>
							<button class="ve-btn ve-btn-primary ve-btn-xs item-picker-add">${isSelectMode ? "Select" : "+ Add"}</button>
						</div>
					`});

					itemEl.querySelector(".item-picker-add").addEventListener("click", async (/** @type {*} */ e) => {
						e.stopPropagation();
						if (isSelectMode) {
							onSelect(item);
							doClose(true);
							return;
						}
						if (!await this._pAddItemWithChoices(item)) return;
						JqueryUtil.doToast({type: "success", content: `Added ${item.name} to your inventory!`});
					});

					itemEl.addEventListener("click", (/** @type {*} */ e) => {
						if (e.target.closest("a")) return;
						if (isSelectMode) {
							onSelect(item);
							doClose(true);
							return;
						}
						this._showItemInfoFromData(item);
					});

					section.append(itemEl);
				});
			});

			_updateFilterToggle();
		};

		renderList();
		FilterPickerHelpers.bindPickerEvents({search, modalInner, popovers: popoverCtl, renderList, signal: events.signal});

		// Note: custom-item creation is intentionally NOT shown here. The toolbar has a
		// dedicated "Create Custom Item" button + full modal (_showAddCustomItem) that
		// supports type, weight, charges, attunement, etc. Keep this picker focused on
		// browsing existing items.

		// Close button
		const footer = ee`<div class="charsheet__modal-footer">
			<button class="ve-btn ve-btn-default">Close</button>
		</div>`;
		modalInner.append(footer);
		footer.querySelector("button").addEventListener("click", () => doClose(false));
	}
	_isMagicItem (item) {
		return this._state?.isMagicItem?.(item) ?? CharacterSheetItemUtils.isMagicItem(item);
	}

	_isVariantComponent (item) {
		return CharacterSheetItemUtils.isVariantComponent(item);
	}

	/**
	 * Get human-readable labels for what spells/effects a variant component enhances.
	 * Returns an array of short strings like "Legend Lore", "psychic damage spells", "restoration spells".
	 */
	_getVariantComponentSpellLabels (item) {
		if (item.spellComponent) return item.spellComponent.spells.map(uid => `${uid.split("|")[0]} (required supply)`);
		const vc = item.variantComponent;
		if (!vc?.spellEffects?.length) return [];
		const labels = [];
		for (const se of vc.spellEffects) {
			const m = se.match;
			if (!m) continue;
			if (m.spell) {
				// "legend lore|phb" → "Legend Lore"
				const name = m.spell.split("|")[0];
				labels.push(name.toTitleCase());
			} else if (m.damageType) {
				labels.push(`${m.damageType} damage spells`);
			} else if (m.spellTag) {
				labels.push(`${m.spellTag} spells`);
			}
		}
		return labels;
	}

	_isConsumable (item) {
		const type = item.type?.toLowerCase();
		if (type === "p") return true; // Potion
		if (type === "sc") return true; // Scroll
		if (type === "fd") return true; // Food and drink — an Arcadia 11 dish is eaten, not carried
		if (item.poison) return true;
		if (item.name?.toLowerCase().includes("potion")) return true;
		if (item.name?.toLowerCase().includes("scroll")) return true;
		return false;
	}

	_getItemTypeEmoji (item) {
		const type = this._getItemType(item);
		const emojis = {
			"weapon": "⚔️",
			"armor": "🛡️",
			"potion": "🧪",
			"scroll": "📜",
			"wand": "🪄",
			"staff": "🏑",
			"ring": "💍",
			"wondrous": "✨",
			"gear": "🎒",
			"tool": "🔧",
			"gemstone": "💎",
			"component": "🧫",
		};
		return emojis[type] || "📦";
	}

	_formatValue (value) {
		if (!value) return "";
		// Value is in copper pieces
		const gp = Math.floor(value / 100);
		const sp = Math.floor((value % 100) / 10);
		const cp = value % 10;

		if (gp > 0) return `${gp} gp`;
		if (sp > 0) return `${sp} sp`;
		return `${cp} cp`;
	}

	async _showItemInfoFromData (item) {
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: item.name,
			isMinHeight0: true,
		});

		const typeTag = this._getItemTypeTag(item);
		const rarity = item.rarity && !["none", "unknown", "unknown (magic)", "varies"].includes(item.rarity.toLowerCase())
			? item.rarity.toTitleCase()
			: "";

		modalInner.append(e_({outer: `
			<div class="charsheet__item-info-modal">
				<div class="ve-flex gap-2 mb-2 ve-flex-wrap">
					${typeTag ? `<span class="charsheet__modal-list-item-badge">${typeTag}</span>` : ""}
					${this._getItemSecondaryTags(item).map(tag => `<span class="charsheet__modal-list-item-badge">${tag}</span>`).join("")}
					${rarity ? `<span class="charsheet__modal-list-item-badge">${rarity}</span>` : ""}
					${item.reqAttune ? `<span class="charsheet__modal-list-item-badge">🔗 Attunement</span>` : ""}
					${this._state.isMonkWeapon?.(item) ? `<span class="charsheet__modal-list-item-badge">🥋 Monk Weapon</span>` : ""}
				</div>
				<div class="ve-small mb-3">
					${item.value ? `<div><strong>Value:</strong> ${this._formatValue(item.value)}</div>` : ""}
					${item.weight ? `<div><strong>Weight:</strong> ${item.weight} lb.</div>` : ""}
					${item.ac ? `<div><strong>AC:</strong> ${item.ac}${item.dexterityMax ? ` (max Dex ${item.dexterityMax > 0 ? `+${item.dexterityMax}` : item.dexterityMax})` : ""}</div>` : ""}
					${item.dmg1 ? `<div><strong>Damage:</strong> ${this._state.getWeaponDamageDie(item)}${this._renderVersatileBreakdown(item)} ${item.dmgType ? Parser.dmgTypeToFull(item.dmgType) : ""}</div>` : ""}
					${item.property?.length ? `<div><strong>Properties:</strong> ${item.property.map(p => this._formatProperty(p)).join(", ")}</div>` : ""}
				</div>
				${item.entries?.length ? `
					<hr>
					<div class="rd__b">${Renderer.get().render({entries: item.entries})}</div>
				` : ""}
			</div>
		`}));

		// Empowerment info for base gems (TGTT) — read-only preview since item isn't in inventory yet
		const itemType = item.type?.split("|")[0];
		if (itemType === "$G" && !item._isEmpoweredGemstone) {
			const isTgtt = this._page._state?._data?.settings?.enableTgtt;
			if (isTgtt && this._page._upgrades) {
				const gemPowers = this._page._upgrades.getGemstoneUpgrades()
					.filter(g => g.gemName && g.gemName.toLowerCase() === item.name.toLowerCase());

				if (gemPowers.length) {
					const empowerSection = e_({outer: `<div class="mt-3"></div>`});
					empowerSection.append(e_({outer: `
						<h5 class="mb-2">💎 Empowerment Options</h5>
						<p class="ve-small ve-muted mb-2">Add this gem to your inventory, then empower it with one of the following powers.</p>
					`}));

					const rarityDCs = {"common": 10, "uncommon": 15, "rare": 20, "very rare": 25, "legendary": 30};

					for (const gem of gemPowers) {
						const dc = gem.craftingDC || rarityDCs[gem.rarity] || 10;
						const renderedEntries = gem.entries?.length
							? Renderer.get().render({type: "entries", entries: gem.entries})
							: "";
						const gemLink = CharacterSheetPage.getHoverLink(UrlUtil.PG_ITEM_UPGRADES, gem.name, gem.source);

						empowerSection.append(e_({outer: `
							<div class="charsheet__empower-option mb-2 p-2 stripe-even" style="border-radius: var(--cs-radius-sm, 6px);">
								<div class="ve-flex-v-center mb-1">
									<div class="ve-flex-1">
										<span class="charsheet__upgrade-name">${gemLink}</span>
										<span class="badge badge-success ve-small ml-1">${(gem.rarity || "common").toTitleCase()}</span>
										<span class="ve-muted ve-small ml-1">DC ${dc} · ${gem.cost || "Free"}</span>
										${gem.charges ? `<span class="badge badge-info ve-small ml-1">${gem.charges} charges</span>` : ""}
									</div>
								</div>
								${renderedEntries ? `<div class="ve-small mt-1">${renderedEntries}</div>` : ""}
							</div>
						`}));
					}

					modalInner.append(empowerSection);
				}
			}
		}

		const closeFooter = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			<button class="ve-btn ve-btn-default">Close</button>
		</div>`;
		modalInner.append(closeFooter);
		closeFooter.querySelector("button").addEventListener("click", () => doClose(false));
	}

	_isWeapon (item) {
		return CharacterSheetItemUtils.isWeapon(item);
	}

	_getItemType (item) {
		return CharacterSheetItemUtils.getItemType(item);
	}

	_getItemTypeTag (item) {
		const typeBase = item.type?.split("|")[0];
		if (this._isVariantComponent(item) || item.spellComponent) return "Component";
		if (this._isWeapon(item)) return "Weapon";
		if (item.armor || ["LA", "MA", "HA"].includes(typeBase)) return "Armor";
		if (typeBase === "S") return "Shield";
		if (typeBase === "P") return "Potion";
		if (typeBase === "SC") return "Scroll";
		if (typeBase === "WD") return "Wand";
		if (typeBase === "ST" || item.staff) return "Staff";
		if (typeBase === "RD") return "Rod";
		if (typeBase === "RG") return "Ring";
		if (item.wondrous) return "Wondrous";
		if (typeBase === "AT" || typeBase === "T") return "Tool";
		if (typeBase === "$G") return "Gemstone";
		if (item._isEmpoweredGemstone) return "Empowered Gem";
		if (this._isCraftingMaterial(item)) return "Material";
		return "";
	}

	/**
	 * Extra badges an item earns beyond its primary type tag.
	 *
	 * A spell component that is also a crafting material — an Aboleth Eye enhances *legend lore*
	 * and crafts a Lens of Forgotten History — groups under Spell Components, so without this its
	 * second role would be invisible.
	 *
	 * @returns {string[]}
	 */
	_getItemSecondaryTags (item) {
		const out = [];
		if (this._isVariantComponent(item) && this._isCraftingMaterial(item)) out.push("Material");
		return out;
	}

	/**
	 * Parse a bonus string like "+1", "+2", "+3" into a number
	 * @param {string|number} bonus - The bonus value (e.g., "+1", "2", or a number)
	 * @returns {number} The parsed bonus as a number
	 */
	_parseBonus (bonus) {
		return CharacterSheetItemUtils.parseBonus(bonus);
	}

	_addItem (item) {
		const newItem = CharacterSheetItemUtils.getNormalizedCatalogItem({item, state: this._state});

		this._state.addItem(newItem);
		this._renderItemList();
		this._updateEncumbrance();
		this._page.saveCharacter();
		// Adding ammunition auto-places it into an equipped quiver (state.addItem hook).
		// Re-render the combat attack rows + quiver so the per-weapon ammo selector picks
		// up the new ammo immediately instead of only after a full page refresh.
		this._refreshCombatAmmoViews();
	}

	/** Re-render combat attack rows + quiver so ammo selectors reflect inventory changes. */
	_refreshCombatAmmoViews () {
		const combat = this._page?._combat;
		combat?.renderAttacks?.();
		combat?.renderCombatQuiver?.();
	}

	_addCustomItem (name, quantity = 1, weight = 0, options = {}) {
		const newItem = this._buildCustomItem(name, quantity, weight, options);

		this._state.addItem(newItem);
		this._renderItemList();
		this._page.saveCharacter();
		this._refreshCombatAmmoViews();
	}

	/**
	 * Build a flat custom-item object from the custom-item form options. Extracted from
	 * _addCustomItem so the same construction is reused by the create AND the modify/replace
	 * paths (and is unit-testable without a modal).
	 * @param {string} name
	 * @param {number} quantity
	 * @param {number} weight
	 * @param {object} options
	 * @returns {object} The flat custom item
	 */
	_buildCustomItem (name, quantity = 1, weight = 0, options = {}) {
		// Sanitize ability SET-to scores to their hard domain (1-30). Unlike the freely relaxed
		// +/- bonus fields (Bug #1), a "set ability score to" value has a real floor and ceiling,
		// so guard it here at the data layer — a stray 0/negative/huge value must never be applied.
		let abilityOpt = options.ability || null;
		if (abilityOpt && abilityOpt.static && typeof abilityOpt.static === "object") {
			const cleanStatic = {};
			for (const [abbr, raw] of Object.entries(abilityOpt.static)) {
				const n = parseInt(raw, 10);
				if (Number.isFinite(n) && n >= 1) cleanStatic[abbr] = Math.min(n, 30);
			}
			abilityOpt = {...abilityOpt, static: cleanStatic};
		}
		const newItem = {
			name,
			source: "Custom",
			_isCustom: true,
			quantity,
			equipped: false,
			attuned: false,
			weight,
			value: options.value || 0,
			// Material is a non-destructive `{name, source}` reference resolved at read time,
			// so the numbers entered on the form stay as the item's BASE statistics.
			...(options.material ? {material: options.material} : {}),
			type: options.type || "gear",
			requiresAttunement: options.requiresAttunement || false,
			// Weapon stats. `weapon` is the boolean both the inventory categorizer
			// (_getItemCategory) and Combat attack-detection (filter(i => i.weapon)) key off,
			// so it MUST be set or an edited/created weapon falls into "Other" and loses its attack.
			weapon: options.type === "weapon" || !!options.weaponCategory || !!options.dmg1,
			weaponCategory: options.weaponCategory,
			dmg1: options.dmg1,
			dmgType: options.dmgType,
			damageRiders: options.type === "weapon" ? options.damageRiders : undefined,
			// Friendly damage string used by the inventory row + the Combat "add from inventory"
			// prefill. Derived here so custom weapons (and edited weapons) keep showing damage.
			damage: options.dmg1 ? `${options.dmg1}${options.dmgType ? ` ${Parser.dmgTypeToFull(options.dmgType)}` : ""}` : undefined,
			property: options.property,
			mastery: options.mastery,
			range: options.range,
			// Armor stats
			armor: options.armor || false,
			shield: options.shield || false,
			armorType: options.armorType || null,
			dexterityMax: options.dexterityMax,
			ac: options.ac,
			strength: options.strength,
			stealth: options.stealth,
			// Magic properties
			rarity: options.rarity,
			bonusAc: this._parseBonus(options.bonusAc),
			bonusWeapon: this._parseBonus(options.bonusWeapon),
			bonusWeaponAttack: this._parseBonus(options.bonusWeaponAttack),
			bonusWeaponDamage: this._parseBonus(options.bonusWeaponDamage),
			bonusWeaponCritDamage: options.bonusWeaponCritDamage || 0,
			bonusSpellAttack: this._parseBonus(options.bonusSpellAttack),
			bonusSpellSaveDc: this._parseBonus(options.bonusSpellSaveDc),
			bonusSpellDamage: this._parseBonus(options.bonusSpellDamage),
			bonusSavingThrow: this._parseBonus(options.bonusSavingThrow),
			bonusSavingThrowStr: this._parseBonus(options.bonusSavingThrowStr),
			bonusSavingThrowDex: this._parseBonus(options.bonusSavingThrowDex),
			bonusSavingThrowCon: this._parseBonus(options.bonusSavingThrowCon),
			bonusSavingThrowInt: this._parseBonus(options.bonusSavingThrowInt),
			bonusSavingThrowWis: this._parseBonus(options.bonusSavingThrowWis),
			bonusSavingThrowCha: this._parseBonus(options.bonusSavingThrowCha),
			bonusAbilityCheck: this._parseBonus(options.bonusAbilityCheck),
			bonusAbilityCheckStr: this._parseBonus(options.bonusAbilityCheckStr),
			bonusAbilityCheckDex: this._parseBonus(options.bonusAbilityCheckDex),
			bonusAbilityCheckCon: this._parseBonus(options.bonusAbilityCheckCon),
			bonusAbilityCheckInt: this._parseBonus(options.bonusAbilityCheckInt),
			bonusAbilityCheckWis: this._parseBonus(options.bonusAbilityCheckWis),
			bonusAbilityCheckCha: this._parseBonus(options.bonusAbilityCheckCha),
			bonusProficiencyBonus: this._parseBonus(options.bonusProficiencyBonus),
			bonusSavingThrowConcentration: this._parseBonus(options.bonusSavingThrowConcentration),
			critThreshold: options.critThreshold || null,
			// Ioun host declaration — the user layer of `getIounHostPolicy`, so it wins over
			// both the brew prop and the built-in registry.
			iounSettings: options.iounSettings == null ? null : (Number(options.iounSettings) || 0),
			// Defenses
			resist: options.resist || null,
			immune: options.immune || null,
			vulnerable: options.vulnerable || null,
			conditionImmune: options.conditionImmune || null,
			// Speed modifications
			modifySpeed: options.modifySpeed || null,
			// Ability score modifications
			ability: abilityOpt,
			// Charges & recharge. Bare (undefined when absent) so an edit whose form section is
			// HIDDEN for this item type (charges live in the "magic" section) doesn't clobber the
			// original via the skip-undefined merge in _saveCustomItem.
			charges: options.chargesMaxMode === "abilityMod"
				? Math.max(1, this._state.getAbilityMod?.(options.chargesMaxAbility || "wis") ?? 1)
				: options.charges,
			chargesCurrent: options.chargesMaxMode === "abilityMod"
				? Math.max(1, this._state.getAbilityMod?.(options.chargesMaxAbility || "wis") ?? 1)
				: options.charges,
			// Optional modifier-derived charge max (min 1, computed live by syncDerivedResourceMaxes)
			chargesMaxMode: options.chargesMaxMode,
			chargesMaxAbility: options.chargesMaxAbility,
			recharge: options.recharge,
			rechargeAmount: options.rechargeAmount,
			// Special properties. Bare for the same hidden-section reason: editing a cursed/focus/
			// sentient weapon or armor must not silently strip these (the checkboxes are hidden for
			// non-magic types). The save handler emits explicit booleans where the section is shown.
			focus: options.focus,
			curse: options.curse,
			sentient: options.sentient,
			// Senses
			senses: options.senses || null,
			// Structured modifiers & effects (Bug #8) — applied while equipped via _registerItemEffects
			effects: Array.isArray(options.effects) && options.effects.length ? options.effects : undefined,
			// Explicit active/reference powers authored by homebrew users.
			itemPowers: Array.isArray(options.itemPowers) && options.itemPowers.length ? options.itemPowers : undefined,
			// Attached spells. Bare so editing a non-spell-section item preserves item-granted spells.
			attachedSpells: options.attachedSpells,
			// Misc
			entries: this._normalizeCustomEntries(options.entries),
		};

		return newItem;
	}

	/**
	 * Normalize a free-text or array description into an item `entries` array (or undefined).
	 * @param {string|Array|undefined} entries
	 * @returns {Array|undefined}
	 */
	_normalizeCustomEntries (entries) {
		if (!entries) return undefined;
		if (Array.isArray(entries)) return entries.length ? entries : undefined;
		const str = String(entries).trim();
		return str ? [str] : undefined;
	}

	/**
	 * Persist a custom item built from the form options — either ADDING a new item, or REPLACING
	 * an existing inventory item in place (preserving id/quantity/equipped/starred/note).
	 * @param {string} name
	 * @param {number} quantity
	 * @param {number} weight
	 * @param {object} options
	 * @param {string|null} [editItemId] - When set, replace this inventory item instead of adding
	 * @returns {string|undefined} The inventory id of the saved item, when known
	 */
	_saveCustomItem (name, quantity, weight, options, editItemId = null, {baseItem = null, baseline = null, deferPersistence = false, feedback = []} = {}) {
		const built = this._buildCustomItem(name, quantity, weight, options);
		const patch = baseline
			? this._getCustomItemDraftPatch(baseline, {name, quantity, weight, options})
			: built;

		if (editItemId) {
			const oldItem = this._state.getItemRaw(editItemId);
			if (!oldItem) throw new Error("The item being edited is no longer in the inventory.");
			const upgradesChanged = baseline && (
				JSON.stringify(baseline.options?._pendingUpgrades) !== JSON.stringify(options._pendingUpgrades)
				|| JSON.stringify(baseline.options?._pendingGemstone) !== JSON.stringify(options._pendingGemstone)
			);
			const quantityChanged = baseline && quantity !== baseline.quantity;
			if (baseline && !Object.keys(patch).length && !upgradesChanged && !quantityChanged) return editItemId;
			if (baseline && patch.type && patch.type !== oldItem.type
				&& (oldItem.typeCode || oldItem.damageRiders?.length || oldItem.itemPowers?.length)) {
				throw new Error("Changing this item's type would retain incompatible catalog or power fields. Create a new item from a suitable base instead.");
			}
			if (Object.keys(patch).length) this._validateCustomItemSpeedPower(oldItem, this._mergeEditedItem(oldItem, patch));

			// Capture remaining charges BEFORE replacing — _buildCustomItem resets chargesCurrent to
			// full, which would silently refill a depleted item on edit.
			const oldChargesCurrent = oldItem?.chargesCurrent;

			// Merge the rebuilt payload onto the ORIGINAL item rather than replacing it wholesale.
			// The custom-item form does not model every field (raw type code, weapon `properties[]`,
			// `damage`, addItem-detection fields, container arrays, …) and HIDES whole sections for
			// some types (charges/curse/focus/sentient for weapons/armor). A from-scratch rebuild
			// would drop or clear all of those. _mergeEditedItem keeps the original value for any
			// field the form did not supply (undefined), while letting explicit clears (null / false
			// / 0 / []) through. See bug #2 (+ #8 continuation).
			// De-materialise BEFORE merging. The editor shows an Ioun host's *base* bonuses, so the
			// values coming back are bases too; but the old payload still carries the inflated
			// values for any grant the form does not model. Restoring the pristine bases first
			// makes both halves of the merge speak the same units, and dropping the capture lets
			// `reconcileIounHosts` re-derive it from the freshly-agreed base.
			return this._commitCustomItemMutation(() => {
				if (Object.keys(patch).length) {
					this._state.dematerialiseIounHostBonuses?.(editItemId);
					const mergeBase = this._state.getItemRaw(editItemId);
					const merged = this._mergeEditedItem(mergeBase, patch);
					// Detaching a sparse catalog row must not discard the rules seeded into the form.
					if (!Object.hasOwn(patch, "entries") && !mergeBase.entries?.length) {
						const entries = this._getEffectiveItemEntries(mergeBase);
						if (entries?.length) merged.entries = MiscUtil.copyFast(entries);
					}
					if (Object.hasOwn(patch, "attachedSpells")) this._reconcileCustomItemSpellPowers(mergeBase, merged);
					if (Object.hasOwn(patch, "charges") && merged.charges == null) merged.chargesCurrent = null;
					merged.source = "Custom";
					merged._baseSource = mergeBase._baseSource
					|| (mergeBase.source !== "Custom" ? mergeBase.source : undefined);
					merged.iounBaseBonuses = null;
					this._pruneCustomItemPowerStates(merged, mergeBase);
					if (mergeBase.attuned && merged.requiresAttunement === false && merged.itemPowerStates) {
						for (const power of merged.itemPowers || []) {
							if (power.isToggle && power.effectType === "modifySpeed" && merged.itemPowerStates[power.id]) {
								merged.itemPowerStates[power.id].active = false;
							}
						}
					}
					if (!this._state.replaceItem(editItemId, merged)) throw new Error("The item could not be updated.");
				}
				// Keep the quantity the user set in the form
				if (quantityChanged || !baseline) this._state.setItemQuantity(editItemId, quantity);
				// Restore remaining charges, clamped to the new max (setItemCharges clamps to [0, charges]).
				if (Object.keys(patch).length && oldChargesCurrent != null && this._state.getItemRaw(editItemId)?.charges != null
				&& typeof this._state.setItemCharges === "function") {
					this._state.setItemCharges(editItemId, oldChargesCurrent);
				}
				// Apply the upgrades/gemstone delta selected in the edit modal (#6). replaceItem has
				// already preserved the item's existing appliedUpgrades/socketedGemstones, so this only
				// adds newly-checked entries and removes un-checked ones — idempotently.
				const upgradeFeedback = this._applyEditUpgrades(editItemId, options);
				// An edit can declare or withdraw Ioun settings, so the host layer has to re-settle
				// before anything reads the item's bonuses again.
				if (Object.keys(patch).length) this._state.reconcileIounHosts?.();
				this._syncArmorState();
				this._page.renderCharacter?.();
				if (upgradeFeedback) feedback.push(upgradeFeedback);
				if (!deferPersistence) {
					this._page.saveCharacter?.();
					for (const message of feedback) JqueryUtil.doToast({type: "success", content: message});
				}
				return editItemId;
			});
		}

		const cloneBase = baseItem ? this._getCustomItemBase(baseItem) : null;
		const newItem = cloneBase ? this._mergeEditedItem(cloneBase, patch) : built;
		if (baseItem) {
			this._validateCustomItemSpeedPower(cloneBase, newItem);
			if (Object.hasOwn(patch, "attachedSpells")) this._reconcileCustomItemSpellPowers(cloneBase, newItem);
			newItem.source = "Custom";
			newItem._isCustom = true;
			newItem._baseSource = newItem._baseSource || baseItem._baseSource || baseItem.source;
			newItem.quantity = quantity;
			newItem.equipped = false;
			newItem.attuned = false;
			newItem.containedItems = [];
			newItem.iounSet = [];
			newItem.itemPowerStates = {};
			for (const key of ["starred", "note", "_isGeneratedFeatureItem", "_generatedItemId",
				"_generatedItemProvenance", "_efaArmorerWeaponId", "_gamblerWeaponId"]) delete newItem[key];
		}
		const newId = CryptUtil.uid();
		newItem.id = newId;
		return this._commitCustomItemMutation(() => {
			this._state.addItem(newItem);
			const upgradeFeedback = this._applyCreationUpgrades(newId, options);
			this._syncArmorState();
			this._renderItemList();
			if (upgradeFeedback) feedback.push(upgradeFeedback);
			if (!deferPersistence) {
				this._page.saveCharacter?.();
				for (const message of feedback) JqueryUtil.doToast({type: "success", content: message});
			}
			return newId;
		});
	}

	async _pSaveCustomItem (name, quantity, weight, options, editItemId, {baseItem, baseline}) {
		const token = this._page._editing?.token();
		const generation = this._page._characterLoadGeneration;
		if (this._page._editing && !token) throw new Error("Take over editing before saving an item.");
		const state = this._state;
		const snapshot = MiscUtil.copyFast(state._data);
		const characterId = this._page._currentCharacterId;
		const previousMirror = characterId && this._page._readActiveCharacterMirror?.(characterId);
		const feedback = [];
		let id;
		let staged;
		let attempted;
		try {
			id = this._saveCustomItem(name, quantity, weight, options, editItemId, {
				baseItem, baseline, deferPersistence: true, feedback,
			});
			const save = this._page.saveCharacter();
			staged = this._page._readActiveCharacterMirror?.(characterId);
			attempted = JSON.stringify(state._data);
			if (await save === false) throw new Error("The item could not be saved. Try again.");
		} catch (error) {
			if (this._page.getState?.() === state && this._page._currentCharacterId === characterId
				&& this._page._characterLoadGeneration === generation && token === this._page._editing?.token()
				&& (!attempted || attempted === JSON.stringify(state._data))) {
				state._data = snapshot;
				if (characterId && staged && JSON.stringify(staged) === JSON.stringify(this._page._readActiveCharacterMirror?.(characterId))) {
					if (previousMirror) this._page._writeActiveCharacterMirror?.(previousMirror);
					else this._page._clearActiveCharacterMirror?.(characterId, {expectedSnapshot: staged});
					this._page._acceptedMirror = previousMirror;
				}
				this._page.renderCharacter?.();
			}
			throw error;
		}
		for (const message of feedback) JqueryUtil.doToast({type: "success", content: message});
		return id;
	}

	_commitCustomItemMutation (commit) {
		const snapshot = MiscUtil.copyFast(this._state._data);
		try {
			return commit();
		} catch (error) {
			this._state._data = snapshot;
			throw error;
		}
	}

	_getCustomItemDraftPatch (baseline, current) {
		const before = this._buildCustomItem(baseline.name, baseline.quantity, baseline.weight, baseline.options);
		const after = this._buildCustomItem(current.name, current.quantity, current.weight, current.options);
		const patch = {};
		for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
			if (["source", "_isCustom", "equipped", "attuned", "quantity"].includes(key)) continue;
			const value = after[key];
			if (JSON.stringify(value) === JSON.stringify(before[key])) continue;
			patch[key] = value === undefined
				? (["entries", "effects", "itemPowers", "property", "mastery"].includes(key) ? [] : null)
				: MiscUtil.copyFast(value);
		}
		return patch;
	}

	_getCustomItemBase (item) {
		const raw = (item.id && this._state.getItemRaw(item.id)) || item._compositionRaw || item;
		const base = MiscUtil.copyFast(raw);
		if (base.iounBaseBonuses) {
			Object.assign(base, MiscUtil.copyFast(base.iounBaseBonuses));
			base.iounBaseBonuses = null;
		}
		const normalized = CharacterSheetItemUtils.getNormalizedCatalogItem({item: base, state: this._state});
		const merged = {...base, ...normalized};
		if (!merged.entries?.length) {
			const catalogEntries = this._getEffectiveItemEntries(base);
			if (catalogEntries?.length) merged.entries = MiscUtil.copyFast(catalogEntries);
		}
		merged.itemPowers = MiscUtil.copyFast(this._state._normalizeItemPowers({...base, entries: merged.entries}));
		merged.effects = MiscUtil.copyFast(this._state._normalizeItemEffects({...base, entries: merged.entries}));
		return merged;
	}

	_validateCustomItemSpeedPower (before, after) {
		const hadSpeedToggle = before?.itemPowers?.some(power => power.effectType === "modifySpeed" && power.isToggle && !power.isReferenceOnly);
		const hasSpeedToggle = after?.itemPowers?.some(power => power.effectType === "modifySpeed" && power.isToggle && !power.isReferenceOnly);
		if (hadSpeedToggle && after.modifySpeed && !hasSpeedToggle) {
			throw new Error("Removing the active speed power would make its speed bonus passive. Clear the speed bonus too, or keep the power.");
		}
	}

	_validateCustomItemDraft ({name, quantity, weight, options = {}, speedMode, baseItem}) {
		const errors = [];
		const add = (code, field, message) => errors.push({code, field, message});
		if (!name?.trim()) add("missingName", "#custom-item-name", "Enter an item name.");
		if (quantity != null && (!Number.isInteger(quantity) || quantity < 1)) add("invalidQuantity", "#custom-item-qty", "Quantity must be at least one.");
		if (weight != null && (!Number.isFinite(weight) || weight < 0)) add("invalidWeight", "#custom-item-weight", "Weight cannot be negative.");
		if (options.value < 0) add("invalidValue", "#custom-item-value", "Value cannot be negative.");
		if (options.type === "weapon" && options.dmg1 != null
			&& !/^[1-9]\d*d[1-9]\d*(?:\s*[+-]\s*\d+)?$/i.test(String(options.dmg1).trim())) {
			add("invalidBaseDice", "#custom-item-damage", "Enter base weapon dice such as 1d8.");
		}
		if (baseItem && options.type !== this._getCustomTypeForItem(baseItem)) {
			add("incompatibleType", ".charsheet__custom-item-type-btn.selected", "Changing a catalog base's type could retain incompatible rules. Choose a suitable base instead.");
		}
		if ((options._pendingUpgrades?.length || options._pendingGemstone)
			&& !["weapon", "armor", "shield"].includes(options.type)) {
			add("incompatibleUpgrades", ".charsheet__custom-item-types", "Choose a weapon, armor, or shield to keep the selected upgrades.");
		}
		if (options._pendingUpgrades?.length && this._page?._upgrades?.getEligibleUpgrades
			&& !options._pendingUpgrades.every(upgrade => this._page._upgrades.getEligibleUpgrades({
				weapon: options.type === "weapon", armor: options.type === "armor", shield: options.type === "shield",
			}).some(eligible => eligible.name === upgrade.name && eligible.source === upgrade.source))) {
			add("incompatibleUpgrades", ".charsheet__custom-item-types", "Some selected upgrades do not apply to this item type. Change the type back or remove them.");
		}
		const powers = options.itemPowers || [];
		const powerIds = new Set();
		for (const power of powers) {
			if (!power.name?.trim()) add("missingPowerName", "#custom-item-powers-list", "Give each power a name.");
			if (!power.id || powerIds.has(power.id)) add("duplicatePowerId", "#custom-item-powers-list", "Each power needs a unique, stable ID.");
			powerIds.add(power.id);
		}
		const speed = powers.filter(power => power.effectType === "modifySpeed");
		if (speedMode === "activated" && !speed.length && options.modifySpeed) {
			add("missingSpeedPower", "#custom-item-speed-mode",
				"Removing the active speed power would make its speed bonus passive. Clear the speed bonus too, or keep the power.");
		}
		if (speed.length > 1) add("ambiguousSpeedPower", "#custom-item-speed-mode", "Keep only one speed power.");
		for (const power of speed) {
			if (!power.id || power.kind !== "toggle" || power.isToggle !== true || power.isReferenceOnly !== false
				|| !["action", "bonus", "reaction"].includes(power.actionType)) {
				add("invalidSpeedAction", "#custom-item-speed-action", "Activated speed needs an operational toggle and a valid action cost.");
			}
			if (!options.modifySpeed || !Object.values(options.modifySpeed).some(group => group && Object.keys(group).length)) {
				add("speedWithoutModifier", "#custom-item-speed-mode", "Clear the speed power when removing its speed modifier.");
			}
		}
		const riderIds = new Set();
		for (const [index, rider] of (options.damageRiders || []).entries()) {
			const field = `[data-rider-index="${index}"]`;
			if (!rider.id || riderIds.has(rider.id)) add("duplicateRiderId", `${field} [data-rider-field="dice"]`, "Each damage line needs a unique, stable ID.");
			riderIds.add(rider.id);
			if (!/^[1-9]\d*d[1-9]\d*(?:\s*[+-]\s*\d+)?$/i.test(String(rider.dice || "").trim())) {
				add("invalidDice", `${field} [data-rider-field="dice"]`, "Enter dice such as 1d6 or 2d4+1.");
			}
			if (!CharacterSheetState.DAMAGE_TYPES.has(String(rider.damageType || "").toLowerCase())) {
				add("invalidDamageType", `${field} [data-rider-field="damageType"]`, "Choose a valid damage type.");
			}
			if (rider.conditions?.targetCreatureType && !Parser.MON_TYPES.includes(rider.conditions.targetCreatureType)) {
				add("invalidTargetCreatureType", `${field} [data-rider-field="targetCreatureType"]`, "Choose a valid creature type.");
			}
			if (rider.conditions?.powerId) {
				const power = powers.find(it => it.id === rider.conditions.powerId);
				if (!power || !power.isToggle || power.isReferenceOnly) {
					add("missingPower", `${field} [data-rider-field="powerId"]`, "Choose an operational toggle on this item for the damage line.");
				}
			}
		}
		return errors;
	}

	_pruneCustomItemPowerStates (item, before) {
		if (!item.itemPowerStates) return;
		const powers = new Map((item.itemPowers || []).map(power => [power.id, power]));
		const oldPowers = new Map((before.itemPowers || []).map(power => [power.id, power]));
		for (const id of Object.keys(item.itemPowerStates)) {
			const next = powers.get(id);
			if (!next) {
				delete item.itemPowerStates[id];
				continue;
			}
			const prior = oldPowers.get(id);
			if (prior?.isToggle && (!next.isToggle || next.isReferenceOnly || prior.effectType !== next.effectType)) {
				if (item.itemPowerStates[id]) item.itemPowerStates[id].active = false;
			}
		}
	}

	_reconcileCustomItemSpellPowers (before, after) {
		const derived = item => this._state._normalizeItemPowers({...item, itemPowers: []})
			.filter(power => power.kind === "spell");
		const oldIds = new Set(derived(before).map(power => power.id));
		after.itemPowers = [
			...(after.itemPowers || []).filter(power => power.kind !== "spell" || !oldIds.has(power.id)),
			...derived(after),
		];
	}

	_serializeCustomItemPowers (powers) {
		return powers
			.filter(power => power?.name?.trim())
			.map(power => {
				if (!power.id) power.id = `custom:${CryptUtil.uid()}`;
				const chargesCost = Math.max(0, Number(power.chargesCost) || 0);
				const usesMax = Math.max(0, Number(power.usesMax) || 0);
				return {
					...MiscUtil.copyFast(power),
					name: power.name.trim(),
					kind: power.kind || "ability",
					actionType: power.actionType || "other",
					chargesCost,
					...(usesMax ? {
						usesMax,
						usageType: power.usageType || "limited",
						usesKey: power.usesKey || `custom:${power.id}`,
					} : {}),
					isReferenceOnly: !!power.isReferenceOnly,
				};
			});
	}

	_getCustomItemSpellSelections (attached, spells = []) {
		if (!attached || Array.isArray(attached)) return [];
		const selected = [];
		const add = (ref, usageType, uses = null, recharge = "long") => {
			const [name, source = "PHB"] = String(ref).split("|");
			const match = spells.find(spell => spell.name.toLowerCase() === name.toLowerCase()
				&& spell.source.toLowerCase() === source.toLowerCase());
			selected.push({name: match?.name || name,
				source: match?.source || source,
				level: match?.level ?? 1,
				usageType,
				uses,
				recharge,
				spellRef: ref});
		};
		for (const ref of attached.will || []) add(ref, "will");
		for (const [key, refs] of Object.entries(attached.daily || {})) {
			for (const ref of refs || []) add(ref, "daily", parseInt(key, 10) || 1, key.endsWith("e") ? "long" : "short");
		}
		for (const [key, refs] of Object.entries(attached.charges || {})) {
			for (const ref of refs || []) add(ref, "charges", parseInt(key, 10) || 1);
		}
		return selected;
	}

	/**
	 * Apply creation-time item upgrades and/or gem empowerment (#15) to a freshly-created custom
	 * item, bypassing cost/prerequisites/skill requirements via the upgrades module. No-op when
	 * the upgrades module is unavailable or nothing was selected.
	 * @param {string} itemId - The newly created inventory item id
	 * @param {object} options - The custom-item options (carrying _pendingUpgrades / _pendingGemstone)
	 */
	_applyCreationUpgrades (itemId, options) {
		const upgrades = options?._pendingUpgrades;
		const gemstone = options?._pendingGemstone;
		if (!upgrades?.length && !gemstone) return;
		const upgradesModule = this._page._upgrades;
		if (!upgradesModule?.applyUpgradesToItem) return;

		const {appliedUpgrades, socketed} = upgradesModule.applyUpgradesToItem(itemId, {
			upgrades: upgrades || [],
			gemstone: gemstone || null,
		});

		const parts = [];
		if (appliedUpgrades) parts.push(`${appliedUpgrades} upgrade${appliedUpgrades === 1 ? "" : "s"}`);
		if (socketed) parts.push("1 empowered gemstone");
		return parts.length ? `Applied ${parts.join(" + ")} (requirements bypassed).` : null;
	}

	/**
	 * Apply the upgrades/gemstone selection from the EDIT modal to an existing item (#6),
	 * diffing the desired selection against the item's current persisted state so that:
	 *   - newly-checked upgrades are added (force-apply, no cost; applyItemUpgrade is itself
	 *     duplicate-guarded so an already-applied upgrade is never recorded twice);
	 *   - un-checked upgrades that were previously applied are removed;
	 *   - a newly-chosen gemstone replaces the socketed one (un-socket then socket);
	 *   - clearing the gemstone select un-sockets the current gem.
	 * No-op when the upgrades module is unavailable or the upgrades section was not shown (the
	 * caller only forwards `_pendingUpgrades` in edit mode when the section rendered, so existing
	 * upgrades are left untouched otherwise).
	 * @param {string} itemId - The edited inventory item id
	 * @param {object} options - The custom-item options (carrying _pendingUpgrades / _pendingGemstone)
	 */
	_applyEditUpgrades (itemId, options) {
		// Section not shown / nothing forwarded → leave the item's upgrades exactly as they were.
		if (options?._pendingUpgrades === undefined && options?._pendingGemstone === undefined) return;
		const upgradesModule = this._page._upgrades;
		if (!upgradesModule?.applyUpgradesToItem) return;

		const desiredUpgrades = Array.isArray(options?._pendingUpgrades) ? options._pendingUpgrades : [];
		const desiredGem = options?._pendingGemstone || null;
		const same = (a, b) => a && b && a.name === b.name && a.source === b.source;

		let added = 0;
		let removed = 0;
		let gemChanged = false;

		// Removals: upgrades currently applied but no longer selected.
		const currentUpgrades = (this._state.getItemUpgrades?.(itemId) || []).slice();
		for (const cur of currentUpgrades) {
			if (!desiredUpgrades.some(d => same(d, cur))) {
				if (this._state.removeItemUpgrade?.(itemId, cur.name, cur.source)) removed++;
			}
		}

		// Additions: selected upgrades not yet applied. applyUpgradesToItem → applyItemUpgrade is
		// duplicate-guarded, but pre-filtering keeps the success count accurate.
		const toAdd = desiredUpgrades.filter(d => !currentUpgrades.some(cur => same(cur, d)));

		// Gemstone diff (one socket per item).
		const currentGem = (this._state.getSocketedGemstones?.(itemId) || [])[0] || null;
		let gemToSocket = null;
		if (desiredGem && !same(desiredGem, currentGem)) {
			if (currentGem && this._state.unsocketGemstone?.(itemId, currentGem.name)) gemChanged = true;
			gemToSocket = desiredGem;
		} else if (!desiredGem && currentGem) {
			if (this._state.unsocketGemstone?.(itemId, currentGem.name)) gemChanged = true;
		}

		if (toAdd.length || gemToSocket) {
			const {appliedUpgrades, socketed} = upgradesModule.applyUpgradesToItem(itemId, {
				upgrades: toAdd,
				gemstone: gemToSocket,
			});
			added += appliedUpgrades;
			if (socketed) gemChanged = true;
		}

		const parts = [];
		if (added) parts.push(`${added} upgrade${added === 1 ? "" : "s"} added`);
		if (removed) parts.push(`${removed} upgrade${removed === 1 ? "" : "s"} removed`);
		if (gemChanged) parts.push("gemstone updated");
		return parts.length ? `Item upgrades: ${parts.join(", ")} (requirements bypassed).` : null;
	}

	/**
	 * Overlay a rebuilt custom-item payload onto a clone of the original item, SKIPPING any key
	 * whose new value is `undefined`. Semantics:
	 *   - `undefined` in newItem  => "the form did not supply this" => keep the original value
	 *     (preserves catalog/detection fields + fields whose form section is hidden for the type).
	 *   - explicit `null` / `false` / `0` / `[]` => "the form cleared this" => overlay it.
	 * Wrapper-level props (id/quantity/equipped/attuned/starred/note) are stripped by replaceItem,
	 * so passing the flattened original through is safe.
	 * @param {object|undefined} oldItem - The original flattened inventory item (from getItems())
	 * @param {object} newItem - The payload built by _buildCustomItem from the edit form
	 * @returns {object} The merged item payload
	 */
	_mergeEditedItem (oldItem, newItem) {
		const merged = MiscUtil.copyFast(oldItem || {});
		for (const [k, v] of Object.entries(newItem)) {
			if (v !== undefined) merged[k] = v;
		}
		return merged;
	}

	/**
	 * Map an inventory/base item (flat shape) onto the custom-item form's {name, quantity, weight,
	 * type, options} seed, so "start from base item" and "modify item" can prefill the editor and
	 * round-trip through _buildCustomItem. Inverse of _buildCustomItem's option handling.
	 * @param {object} item - A flat inventory item or catalog item
	 * @returns {{name: string, quantity: number, weight: number, type: string, options: object}}
	 */
	_seedOptionsFromItem (item) {
		const type = this._getCustomTypeForItem(item);
		const options = {type};

		if (item.value != null) options.value = item.value;
		if (item.material?.name) options.material = item.material;
		if (item.rarity) options.rarity = item.rarity;
		// Catalog items use `reqAttune`; normalized inventory items use `requiresAttunement`.
		if (item.requiresAttunement ?? item.reqAttune) options.requiresAttunement = true;

		// Description / entries (prefer explicit entries; re-hydrate from catalog if missing)
		const entries = this._getEffectiveItemEntries(item);
		if (entries?.length) {
			options.entries = entries
				.map(e => CharacterSheetState._getItemRawEntryText(e))
				.filter(Boolean)
				.join("\n\n");
		}

		// Weapon
		if (type === "weapon") {
			if (item.damageRiders) options.damageRiders = MiscUtil.copyFast(item.damageRiders);
			if (item.weaponCategory) options.weaponCategory = item.weaponCategory;
			if (item.dmg1) options.dmg1 = item.dmg1;
			if (item.dmgType) options.dmgType = item.dmgType;
			if (item.range) options.range = item.range;
			if (item.property) options.property = item.property;
			else if (item.properties) options.property = item.properties;
			if (item.mastery) options.mastery = item.mastery;
			// Catalog bonuses may be strings like "+1"; normalize to numbers.
			if (item.bonusWeapon) options.bonusWeapon = this._parseBonus(item.bonusWeapon);
			if (item.bonusWeaponAttack) options.bonusWeaponAttack = this._parseBonus(item.bonusWeaponAttack);
			if (item.bonusWeaponDamage) options.bonusWeaponDamage = this._parseBonus(item.bonusWeaponDamage);
			if (item.bonusWeaponCritDamage) options.bonusWeaponCritDamage = this._parseBonus(item.bonusWeaponCritDamage);
		}

		// Armor / shield
		if (type === "shield") {
			options.shield = true;
			if (item.ac != null) options.ac = item.ac;
			if (item.bonusAc) options.bonusAc = this._parseBonus(item.bonusAc);
		} else if (type === "armor") {
			options.armor = true;
			const _tb = (item.type || "").split("|")[0];
			const _derived = _tb === "HA" ? "heavy" : _tb === "MA" ? "medium" : _tb === "LA" ? "light" : null;
			options.armorType = item.armorType || _derived || "light";
			options.dexterityMax = item.dexterityMax !== undefined
				? item.dexterityMax
				: (options.armorType === "medium" ? 2 : options.armorType === "heavy" ? 0 : null);
			if (item.ac != null) options.ac = item.ac;
			if (item.strength) options.strength = item.strength;
			if (item.stealth) options.stealth = item.stealth;
			if (item.bonusAc) options.bonusAc = this._parseBonus(item.bonusAc);
		}

		// Universal magic bonuses — normalize string bonuses ("+1") to numbers.
		for (const k of [
			"bonusAc", "bonusSpellAttack", "bonusSpellSaveDc", "bonusSpellDamage",
			"bonusSavingThrow", "bonusSavingThrowStr", "bonusSavingThrowDex", "bonusSavingThrowCon",
			"bonusSavingThrowInt", "bonusSavingThrowWis", "bonusSavingThrowCha", "bonusAbilityCheck",
			"bonusAbilityCheckStr", "bonusAbilityCheckDex", "bonusAbilityCheckCon",
			"bonusAbilityCheckInt", "bonusAbilityCheckWis", "bonusAbilityCheckCha",
			"bonusProficiencyBonus", "bonusSavingThrowConcentration",
		]) {
			if (item[k] != null) {
				const v = this._parseBonus(item[k]);
				if (v) options[k] = v;
			}
		}
		if (item.critThreshold) options.critThreshold = item.critThreshold;
		if (item.iounSettings != null) options.iounSettings = item.iounSettings;
		if (item.iounBaseBonuses) options.iounBaseBonuses = item.iounBaseBonuses;

		// Defenses, speed, ability, senses, spells, charges
		if (item.resist) options.resist = item.resist;
		if (item.immune) options.immune = item.immune;
		if (item.vulnerable) options.vulnerable = item.vulnerable;
		if (item.conditionImmune) options.conditionImmune = item.conditionImmune;
		if (item.modifySpeed) options.modifySpeed = item.modifySpeed;
		if (item.ability) options.ability = item.ability;
		if (item.senses) options.senses = item.senses;
		if (item.attachedSpells) options.attachedSpells = item.attachedSpells;
		if (item.charges) options.charges = item.charges;
		if (item.chargesMaxMode) options.chargesMaxMode = item.chargesMaxMode;
		if (item.chargesMaxAbility) options.chargesMaxAbility = item.chargesMaxAbility;
		if (item.recharge) options.recharge = item.recharge;
		if (item.rechargeAmount) options.rechargeAmount = item.rechargeAmount;
		if (item.focus) options.focus = true;
		if (item.curse) options.curse = true;
		if (item.sentient) options.sentient = true;
		// Structured modifiers & effects (Bug #8) — round-trip the effects[] catalog.
		if (Array.isArray(item.effects) && item.effects.length) {
			options.effects = JSON.parse(JSON.stringify(item.effects));
		}
		if (Array.isArray(item.itemPowers) && item.itemPowers.length) {
			options.itemPowers = JSON.parse(JSON.stringify(item.itemPowers));
		}

		return {
			name: item.name || "",
			quantity: item.quantity || 1,
			weight: item.weight || 0,
			type,
			options,
			// The source item itself, so prefill can ask the Ioun resolver questions that only
			// the whole item can answer (registry keys live on `_variantName`/`name`/`source`,
			// none of which survive the flattening into `options`).
			item,
		};
	}

	/**
	 * Map an item's type code / flags to one of the custom-item modal's type keys.
	 * @param {object} item
	 * @returns {string} One of: gear|weapon|armor|shield|wondrous|potion|scroll|ring|wand
	 */
	_getCustomTypeForItem (item) {
		if (item.shield) return "shield";
		if (item.armor) return "armor";
		if (this._isWeapon(item) || item.weaponCategory || item.dmg1) return "weapon";
		const base = (item.type || "").split("|")[0];
		switch (base) {
			case "S": return "shield";
			case "LA": case "MA": case "HA": return "armor";
			case "M": case "R": case "A": return "weapon";
			case "P": return "potion";
			case "SC": return "scroll";
			case "RG": return "ring";
			case "WD": case "RD": case "ST": return "wand";
			case "wondrous": case "W": return "wondrous";
			default:
				// Raw catalog wondrous items carry a `wondrous: true` flag and no `type`.
				if (item.wondrous) return "wondrous";
				if (item.type === "wondrous") return "wondrous";
				if (item.type === "potion") return "potion";
				if (item.type === "scroll") return "scroll";
				if (item.type === "ring") return "ring";
				if (item.type === "wand") return "wand";
				return "gear";
		}
	}

	async _showAddCustomItem (opts = {}) {
		const {prefillItem = null, editItemId = null} = opts;
		const isEdit = !!editItemId;
		let allowClose = false;
		let confirmDiscard = () => {};
		let isDraftDirty = () => false;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: isEdit ? "✏️ Modify Item" : "✨ Create Custom Item",
			isMinHeight0: true,
			isWidth100: true,
			fnCanClose: ({isDataEntered}) => {
				if (!isDataEntered && !allowClose && isDraftDirty()) {
					confirmDiscard();
					return false;
				}
				return true;
			},
		});

		// Item types
		const itemTypes = [
			{value: "gear", label: "Gear/Equipment", icon: "🎒"},
			{value: "weapon", label: "Weapon", icon: "⚔️"},
			{value: "armor", label: "Armor", icon: "🛡️"},
			{value: "shield", label: "Shield", icon: "🔰"},
			{value: "wondrous", label: "Wondrous Item", icon: "✨"},
			{value: "potion", label: "Potion", icon: "🧪"},
			{value: "scroll", label: "Scroll", icon: "📜"},
			{value: "ring", label: "Ring", icon: "💍"},
			{value: "wand", label: "Wand/Rod/Staff", icon: "🪄"},
		];

		// Damage types
		const damageTypes = Parser.DMG_TYPES;

		// Helper to check if property has renderable entries
		const propertyHasEntries = (abbreviation, source) => {
			try {
				const uid = source ? `${abbreviation}|${source}` : abbreviation;
				const propObj = Renderer.item?.getProperty?.(uid, {isIgnoreMissing: true});
				return !!(propObj?.entries?.length);
			} catch (e) { return false; }
		};

		// Helper to check if mastery has renderable entries
		const masteryHasEntries = (name, source) => {
			try {
				const uid = source ? `${name}|${source}` : name;
				const masteryObj = Renderer.item?._getMastery?.(uid);
				return !!(masteryObj?.entries?.length);
			} catch (e) { return false; }
		};

		// Helper to build property hover attributes (only if property has entries)
		const buildPropertyHoverAttrs = (abbreviation, source) => {
			try {
				// Only add hover if property has renderable entries
				if (!propertyHasEntries(abbreviation, source)) return "";
				const hash = UrlUtil.encodeArrayForHash(abbreviation, source);
				return Renderer.hover.getHoverElementAttributes({
					page: "itemProperty",
					source: source,
					hash: hash,
					isFauxPage: true,
				});
			} catch (e) { return ""; }
		};

		// Helper to build mastery hover attributes (only if mastery has entries)
		const buildMasteryHoverAttrs = (name, source) => {
			try {
				// Only add hover if mastery has renderable entries
				if (!masteryHasEntries(name, source)) return "";
				const hash = UrlUtil.encodeArrayForHash(name, source);
				return Renderer.hover.getHoverElementAttributes({
					page: "itemMastery",
					source: source,
					hash: hash,
					isFauxPage: true,
				});
			} catch (e) { return ""; }
		};

		// Standard weapon properties with hover attributes
		const standardProperties = [
			{value: "A|XPHB", label: "Ammunition", hoverAttrs: buildPropertyHoverAttrs("A", "XPHB")},
			{value: "F|XPHB", label: "Finesse", hoverAttrs: buildPropertyHoverAttrs("F", "XPHB")},
			{value: "H|XPHB", label: "Heavy", hoverAttrs: buildPropertyHoverAttrs("H", "XPHB")},
			{value: "L|XPHB", label: "Light", hoverAttrs: buildPropertyHoverAttrs("L", "XPHB")},
			{value: "LD|XPHB", label: "Loading", hoverAttrs: buildPropertyHoverAttrs("LD", "XPHB")},
			{value: "R|XPHB", label: "Range", hoverAttrs: buildPropertyHoverAttrs("R", "XPHB")},
			{value: "RN|XPHB", label: "Reach", hoverAttrs: buildPropertyHoverAttrs("RN", "XPHB")},
			{value: "S|XPHB", label: "Special", hoverAttrs: buildPropertyHoverAttrs("S", "XPHB")},
			{value: "T|XPHB", label: "Thrown", hoverAttrs: buildPropertyHoverAttrs("T", "XPHB")},
			{value: "2H|XPHB", label: "Two-Handed", hoverAttrs: buildPropertyHoverAttrs("2H", "XPHB")},
			{value: "V|XPHB", label: "Versatile", hoverAttrs: buildPropertyHoverAttrs("V", "XPHB")},
		];
		const standardPropCodes = new Set(standardProperties.map(p => p.value.split("|")[0]));

		// Gather additional properties from loaded items (captures homebrew properties)
		const allItems = this._page.getItems?.() || [];
		const homebrewPropertiesMap = new Map(); // uid -> {label, hoverAttrs}
		for (const item of allItems) {
			if (!item.property) continue;
			for (const prop of item.property) {
				// Properties can be "F" or "F|XPHB" format or {uid: "F|XPHB"} object
				const propUid = prop?.uid || prop;
				const propParts = typeof propUid === "string" ? propUid.split("|") : [String(propUid)];
				const propCode = propParts[0];
				// Skip standard properties we already have
				if (standardPropCodes.has(propCode)) continue;

				// Get the actual property object to find its real source and check for entries
				let propObj = null;
				let fullName = propCode;
				let actualSource = propParts[1] || null;
				let hoverAttrs = "";

				try {
					propObj = typeof Renderer !== "undefined" && Renderer.item?.getProperty
						? Renderer.item.getProperty(propUid, {isIgnoreMissing: true})
						: null;
					if (propObj) {
						if (propObj.name) fullName = propObj.name;
						// Use the actual source from the property object
						if (propObj.source) actualSource = propObj.source;
						// Only build hover attrs if property has entries
						if (propObj.entries?.length && actualSource) {
							hoverAttrs = buildPropertyHoverAttrs(propObj.abbreviation || propCode, actualSource);
						}
					}
				} catch (e) {
					// Ignore errors
				}

				// Use the actual source or fallback for the key
				const fullUid = actualSource ? `${propCode}|${actualSource}` : propCode;
				if (homebrewPropertiesMap.has(fullUid)) continue;

				homebrewPropertiesMap.set(fullUid, {
					label: fullName,
					hoverAttrs: hoverAttrs,
				});
			}
		}
		// Convert homebrew properties to array format
		const homebrewProperties = Array.from(homebrewPropertiesMap.entries())
			.map(([uid, data]) => ({value: uid, label: data.label || uid.split("|")[0], hoverAttrs: data.hoverAttrs}))
			.sort((a, b) => String(a.label).localeCompare(String(b.label)));

		// Combine standard + homebrew properties
		const weaponProperties = [...standardProperties, ...homebrewProperties];

		// Standard weapon masteries (2024 rules) with hover
		const standardMasteries = [
			{value: "Cleave|XPHB", label: "Cleave", hoverAttrs: buildMasteryHoverAttrs("Cleave", "XPHB")},
			{value: "Graze|XPHB", label: "Graze", hoverAttrs: buildMasteryHoverAttrs("Graze", "XPHB")},
			{value: "Nick|XPHB", label: "Nick", hoverAttrs: buildMasteryHoverAttrs("Nick", "XPHB")},
			{value: "Push|XPHB", label: "Push", hoverAttrs: buildMasteryHoverAttrs("Push", "XPHB")},
			{value: "Sap|XPHB", label: "Sap", hoverAttrs: buildMasteryHoverAttrs("Sap", "XPHB")},
			{value: "Slow|XPHB", label: "Slow", hoverAttrs: buildMasteryHoverAttrs("Slow", "XPHB")},
			{value: "Topple|XPHB", label: "Topple", hoverAttrs: buildMasteryHoverAttrs("Topple", "XPHB")},
			{value: "Vex|XPHB", label: "Vex", hoverAttrs: buildMasteryHoverAttrs("Vex", "XPHB")},
		];
		const standardMasteryCodes = new Set(standardMasteries.map(m => m.value.split("|")[0].toLowerCase()));

		// Gather additional masteries from loaded items (captures homebrew masteries)
		const homebrewMasteriesMap = new Map(); // uid -> {label, hoverAttrs}
		for (const item of allItems) {
			if (!item.mastery) continue;
			for (const masteryUid of item.mastery) {
				if (typeof masteryUid !== "string") continue;
				const masteryParts = masteryUid.split("|");
				const masteryName = masteryParts[0];
				const masteryCode = masteryName.toLowerCase();
				// Skip standard masteries we already have
				if (standardMasteryCodes.has(masteryCode)) continue;

				// Get the actual mastery object to find its real source and check for entries
				let masteryObj = null;
				let actualSource = masteryParts[1] || null;
				let hoverAttrs = "";

				try {
					masteryObj = typeof Renderer !== "undefined" && Renderer.item?._getMastery
						? Renderer.item._getMastery(masteryUid)
						: null;
					if (masteryObj) {
						// Use the actual source from the mastery object
						if (masteryObj.source) actualSource = masteryObj.source;
						// Only build hover attrs if mastery has entries
						if (masteryObj.entries?.length && actualSource) {
							hoverAttrs = buildMasteryHoverAttrs(masteryObj.name || masteryName, actualSource);
						}
					}
				} catch (e) {
					// Ignore errors - mastery doesn't exist
				}

				// Use the actual source or fallback for the key
				const fullUid = actualSource ? `${masteryName}|${actualSource}` : masteryUid;
				if (homebrewMasteriesMap.has(fullUid)) continue;

				homebrewMasteriesMap.set(fullUid, {
					label: masteryName,
					hoverAttrs: hoverAttrs,
				});
			}
		}
		// Convert homebrew masteries to array format
		const homebrewMasteries = Array.from(homebrewMasteriesMap.entries())
			.map(([uid, data]) => ({value: uid, label: data.label, hoverAttrs: data.hoverAttrs}))
			.sort((a, b) => String(a.label).localeCompare(String(b.label)));

		// Combine standard + homebrew masteries
		const weaponMasteries = [...standardMasteries, ...homebrewMasteries];

		// Rarities
		const rarities = ["common", "uncommon", "rare", "very rare", "legendary", "artifact"];

		// State
		let selectedType = "gear";
		const damageRiders = [];
		let updateDraftSummary = () => {};

		// Build form
		const form = e_({outer: `<div class="charsheet__custom-item-form"></div>`});

		// Top action slot — holds "Start from Base Item" so a base can be chosen BEFORE filling
		// fields. Only meaningful when creating (edit mode is already seeded from the item).
		let topActions = null;
		if (!isEdit) {
			topActions = e_({outer: `
				<div class="charsheet__custom-item-top-actions">
					<div class="charsheet__custom-item-top-actions-caption ve-small ve-muted">
						Want to base this on an existing item? Start from a catalog item, then tweak it.
					</div>
				</div>
			`});
			form.append(topActions);
		}

		// Item Type Selection
		const typeGrid = e_({outer: `<div class="charsheet__custom-item-types"></div>`});
		itemTypes.forEach(type => {
			const btn = e_({outer: `
				<button type="button" class="charsheet__custom-item-type-btn ${type.value === selectedType ? "selected" : ""}" data-type="${type.value}" aria-pressed="${type.value === selectedType}">
					<span class="charsheet__custom-item-type-icon">${type.icon}</span>
					<span class="charsheet__custom-item-type-label">${type.label}</span>
				</button>
			`});
			btn.addEventListener("click", () => {
				typeGrid.querySelectorAll(".charsheet__custom-item-type-btn").forEach(b => {
					b.classList.remove("selected");
					b.setAttribute("aria-pressed", "false");
				});
				btn.classList.add("selected");
				btn.setAttribute("aria-pressed", "true");
				selectedType = type.value;
				updateFieldVisibility();
				updateDraftSummary();
			});
			typeGrid.append(btn);
		});

		form.append(e_({outer: `<div class="charsheet__custom-item-section">
			<div class="charsheet__custom-item-section-title">📦 Item Type</div>
		</div>`}));
		form.querySelector(".charsheet__custom-item-section:last-child").append(typeGrid);

		// Basic Fields Section
		const basicFields = e_({outer: `
			<div class="charsheet__custom-item-section">
				<div class="charsheet__custom-item-section-title">📝 Basic Information</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label for="custom-item-name">Item name *</label>
						<input type="text" id="custom-item-name" class="ve-form-control" placeholder="e.g., Flaming Longsword">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Quantity</label>
						<input type="number" id="custom-item-qty" class="ve-form-control" value="1" min="1">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Weight (lbs)</label>
						<input type="number" id="custom-item-weight" class="ve-form-control" value="0" min="0" step="0.1">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Value (gp)</label>
						<input type="number" id="custom-item-value" class="ve-form-control" value="0" min="0" step="0.01">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Rarity</label>
						<select id="custom-item-rarity" class="ve-form-control">
							<option value="">None</option>
							${rarities.map(r => `<option value="${r}">${r.charAt(0).toUpperCase() + r.slice(1)}</option>`).join("")}
						</select>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Material</label>
						<select id="custom-item-material" class="ve-form-control" title="What the item is made of. Applied non-destructively — the numbers above stay as entered.">
							<option value="">Default</option>
							${this._getCustomItemMaterialOptions()}
						</select>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--checkbox">
						<label>
							<input type="checkbox" id="custom-item-attunement">
							Requires Attunement
						</label>
					</div>
				</div>
			</div>
		`});
		form.append(basicFields);

		// Weapon Fields Section
		const weaponFields = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--weapon" style="display: none;">
				<div class="charsheet__custom-item-section-title">⚔️ Weapon Statistics</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>Weapon Type</label>
						<select id="custom-item-weapon-cat" class="ve-form-control">
							<option value="simple melee">Simple Melee</option>
							<option value="simple ranged">Simple Ranged</option>
							<option value="martial melee">Martial Melee</option>
							<option value="martial ranged">Martial Ranged</option>
						</select>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Base damage dice</label>
						<input type="text" id="custom-item-damage" class="ve-form-control" placeholder="Enter dice, e.g. 1d8" aria-describedby="custom-item-base-dice-hint">
						<span class="charsheet__custom-item-hint" id="custom-item-base-dice-hint">Type a number, then d and the die size: 1d8 means one eight-sided die.</span>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Damage Type</label>
						<select id="custom-item-dmg-type" class="ve-form-control">
							${damageTypes.map(d => `<option value="${d}">${d.charAt(0).toUpperCase() + d.slice(1)}</option>`).join("")}
						</select>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Range (if ranged)</label>
						<input type="text" id="custom-item-range" class="ve-form-control" placeholder="e.g., 80/320">
					</div>
					<div class="charsheet__custom-item-field">
						<label for="custom-item-weapon-bonus">This weapon: attack &amp; damage bonus</label>
						<input type="number" id="custom-item-weapon-bonus" class="ve-form-control charsheet__signed-input" value="0" min="0" placeholder="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label for="custom-item-bonus-attack">This weapon: to-hit bonus only</label>
						<input type="number" id="custom-item-bonus-attack" class="ve-form-control charsheet__signed-input" value="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label for="custom-item-bonus-damage">This weapon: flat damage bonus only</label>
						<input type="number" id="custom-item-bonus-damage" class="ve-form-control charsheet__signed-input" value="0">
					</div>
					<p class="charsheet__custom-item-scope-note charsheet__custom-item-field--full"><strong>Only this weapon:</strong> These flat bonuses apply to attacks made with this weapon. For a bonus to your character's attacks with other weapons, use Modifiers &amp; Effects in Bonuses &amp; Effects.</p>
					<div class="charsheet__custom-item-field">
						<label>Bonus Crit Damage</label>
						<input type="text" id="custom-item-crit-damage" class="ve-form-control" placeholder="e.g., 2d6 or 1d8 fire">
					</div>
					<div class="charsheet__custom-item-field">
						<label for="custom-item-crit-threshold">Critical hit on (this weapon)</label>
						<input type="number" id="custom-item-crit-threshold" class="ve-form-control" value="20" min="1" max="20">
						<span class="charsheet__custom-item-hint">For example, 19 means this weapon crits on 19–20.</span>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label>Weapon Masteries</label>
						<div class="charsheet__custom-item-props">
							${weaponMasteries.map(m => `
								<label class="charsheet__custom-item-prop-check">
									<input type="checkbox" value="${m.value}" class="weapon-mastery-check">
									<span class="charsheet__prop-hover-link" ${m.hoverAttrs || ""}>${m.label}</span>
								</label>
							`).join("")}
						</div>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label>Properties</label>
						<div class="charsheet__custom-item-props">
							${weaponProperties.map(p => `
								<label class="charsheet__custom-item-prop-check">
									<input type="checkbox" value="${p.value}" class="weapon-prop-check">
									<span class="charsheet__prop-hover-link" ${p.hoverAttrs || ""}>${p.label}</span>
								</label>
							`).join("")}
						</div>
					</div>
				</div>
			</div>
		`});
		form.append(weaponFields);

		// Armor Fields Section
		const armorFields = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--armor" style="display: none;">
				<div class="charsheet__custom-item-section-title">🛡️ Armor Statistics</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>Armor Type</label>
						<select id="custom-item-armor-type" class="ve-form-control">
							<option value="light">Light Armor</option>
							<option value="medium">Medium Armor</option>
							<option value="heavy">Heavy Armor</option>
						</select>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Base AC</label>
						<input type="number" id="custom-item-ac" class="ve-form-control" value="10" min="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Magic Bonus</label>
						<input type="number" id="custom-item-armor-bonus" class="ve-form-control charsheet__signed-input" value="0" min="0" placeholder="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>STR Requirement</label>
						<input type="number" id="custom-item-str-req" class="ve-form-control" value="0" min="0">
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--checkbox">
						<label>
							<input type="checkbox" id="custom-item-stealth-dis">
							Stealth Disadvantage
						</label>
					</div>
				</div>
			</div>
		`});
		form.append(armorFields);

		// Shield Fields Section
		const shieldFields = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--shield" style="display: none;">
				<div class="charsheet__custom-item-section-title">🔰 Shield Statistics</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>AC Bonus</label>
						<input type="number" id="custom-item-shield-ac" class="ve-form-control" value="2" min="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Magic Bonus</label>
						<input type="number" id="custom-item-shield-bonus" class="ve-form-control charsheet__signed-input" value="0" min="0" placeholder="0">
					</div>
				</div>
			</div>
		`});
		form.append(shieldFields);

		// All damage types for defenses
		const allDamageTypes = Parser.DMG_TYPES;

		// Get conditions dynamically from the page (includes homebrew with priority source filtering)
		const conditionsRaw = this._page.getConditionsListUnique?.() || [];
		// Build condition data with hover attributes
		const allConditions = conditionsRaw.map(cond => {
			let hoverAttrs = "";
			try {
				const hash = UrlUtil.encodeForHash([cond.name, cond.source].join(HASH_LIST_SEP));
				hoverAttrs = Renderer.hover.getHoverElementAttributes({
					page: UrlUtil.PG_CONDITIONS_DISEASES,
					source: cond.source,
					hash: hash,
				});
			} catch (e) { /* ignore */ }
			return {
				name: cond.name,
				source: cond.source,
				sourceAbbr: cond.sourceAbbr || Parser.sourceJsonToAbv(cond.source),
				hoverAttrs,
			};
		});
		// Fallback to standard conditions if none loaded
		if (allConditions.length === 0) {
			const defaultConditions = ["blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];
			defaultConditions.forEach(name => {
				let hoverAttrs = "";
				try {
					const hash = UrlUtil.encodeForHash([name, Parser.SRC_XPHB].join(HASH_LIST_SEP));
					hoverAttrs = Renderer.hover.getHoverElementAttributes({
						page: UrlUtil.PG_CONDITIONS_DISEASES,
						source: Parser.SRC_XPHB,
						hash: hash,
					});
				} catch (e) { /* ignore */ }
				allConditions.push({
					name: name.charAt(0).toUpperCase() + name.slice(1),
					source: Parser.SRC_XPHB,
					sourceAbbr: "XPHB",
					hoverAttrs,
				});
			});
		}

		const rechargeOptions = [
			{value: "", label: "No Recharge"},
			{value: "dawn", label: "At Dawn"},
			{value: "dusk", label: "At Dusk"},
			{value: "midnight", label: "At Midnight"},
			{value: "restShort", label: "Short Rest"},
			{value: "restLong", label: "Long Rest"},
		];

		// Magic Item Fields Section (expanded)
		const magicFields = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--magic" style="display: none;">
				<div class="charsheet__custom-item-section-title">✨ Magic Properties</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>Charges (0 = no charges)</label>
						<input type="number" id="custom-item-charges" class="ve-form-control" value="0" min="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Max Charges Type</label>
						<select id="custom-item-charges-mode" class="ve-form-control">
							<option value="fixed" selected>Fixed Number</option>
							<option value="abilityMod">Ability Modifier (min 1)</option>
						</select>
					</div>
					<div class="charsheet__custom-item-field" id="custom-item-charges-ability-field" style="display: none;">
						<label>Charges Ability</label>
						<select id="custom-item-charges-ability" class="ve-form-control">
							<option value="str">Strength</option>
							<option value="dex">Dexterity</option>
							<option value="con">Constitution</option>
							<option value="int">Intelligence</option>
							<option value="wis" selected>Wisdom</option>
							<option value="cha">Charisma</option>
						</select>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Recharge</label>
						<select id="custom-item-recharge" class="ve-form-control">
							${rechargeOptions.map(o => `<option value="${o.value}">${o.label}</option>`).join("")}
						</select>
					</div>
					<div class="charsheet__custom-item-field">
						<label>Recharge Amount</label>
						<input type="text" id="custom-item-recharge-amount" class="ve-form-control" placeholder="e.g., 1d6+1 or 3" value="">
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--checkbox">
						<label>
							<input type="checkbox" id="custom-item-focus">
							Spellcasting Focus
						</label>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--checkbox">
						<label>
							<input type="checkbox" id="custom-item-cursed">
							Cursed Item
						</label>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--checkbox">
						<label>
							<input type="checkbox" id="custom-item-sentient">
							Sentient Item
						</label>
					</div>
				</div>
			</div>
		`});
		form.append(magicFields);

		// Toggle the charges-ability picker when the max-charges type is set to "ability modifier".
		const chargesModeSel = /** @type {*} */ (magicFields.querySelector("#custom-item-charges-mode"));
		const chargesAbilityField = /** @type {*} */ (magicFields.querySelector("#custom-item-charges-ability-field"));
		const chargesFixedInput = /** @type {*} */ (magicFields.querySelector("#custom-item-charges"));
		const updateChargesModeVisibility = () => {
			const isAbilityMod = chargesModeSel?.value === "abilityMod";
			if (chargesAbilityField) chargesAbilityField.style.display = isAbilityMod ? "" : "none";
			if (chargesFixedInput) chargesFixedInput.parentElement.style.display = isAbilityMod ? "none" : "";
		};
		chargesModeSel?.addEventListener("change", updateChargesModeVisibility);
		updateChargesModeVisibility();

		// Bonuses Section (spell, saves, checks)
		const bonusesSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--bonuses charsheet__custom-item-section--legacy">
				<div class="charsheet__custom-item-section-title">📈 Quick Bonuses (Optional)</div>
				<div class="ve-muted ve-small mb-2">Shortcuts for spell attacks, save DCs, saving throws and ability checks. Negative and larger values are allowed. For conditional bonuses, scaling, advantage and more, use Modifiers &amp; Effects below.</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>Spell Attack</label>
						<input type="number" id="custom-item-bonus-spell-attack" class="ve-form-control charsheet__signed-input" value="0" placeholder="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Spell Save DC</label>
						<input type="number" id="custom-item-bonus-spell-dc" class="ve-form-control charsheet__signed-input" value="0" placeholder="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>All Saving Throws</label>
						<input type="number" id="custom-item-bonus-save-all" class="ve-form-control charsheet__signed-input" value="0" placeholder="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Concentration Saves</label>
						<input type="number" id="custom-item-bonus-concentration" class="ve-form-control charsheet__signed-input" value="0" placeholder="0">
					</div>
					<div class="charsheet__custom-item-field">
						<label>All Ability Checks</label>
						<input type="number" id="custom-item-bonus-checks" class="ve-form-control charsheet__signed-input" value="0" placeholder="0">
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Individual Saving Throw Bonuses:</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>STR</label>
							<input type="number" id="custom-item-bonus-save-str" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>DEX</label>
							<input type="number" id="custom-item-bonus-save-dex" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>CON</label>
							<input type="number" id="custom-item-bonus-save-con" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>INT</label>
							<input type="number" id="custom-item-bonus-save-int" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>WIS</label>
							<input type="number" id="custom-item-bonus-save-wis" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>CHA</label>
							<input type="number" id="custom-item-bonus-save-cha" class="ve-form-control charsheet__signed-input" value="0">
						</div>
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Individual Ability Check Bonuses:</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>STR</label>
							<input type="number" id="custom-item-bonus-check-str" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>DEX</label>
							<input type="number" id="custom-item-bonus-check-dex" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>CON</label>
							<input type="number" id="custom-item-bonus-check-con" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>INT</label>
							<input type="number" id="custom-item-bonus-check-int" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>WIS</label>
							<input type="number" id="custom-item-bonus-check-wis" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 80px;">
							<label>CHA</label>
							<input type="number" id="custom-item-bonus-check-cha" class="ve-form-control charsheet__signed-input" value="0">
						</div>
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Ioun Stone Settings:</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field" style="width: 110px;">
							<label>Settings</label>
							<input type="number" id="custom-item-ioun-settings" class="ve-form-control" placeholder="0" min="0" max="10">
						</div>
						<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
							<span class="ve-muted ve-small">How many bonded Ioun Stones this item can hold in place of its own gems. Most items: 0. Each stone set raises every bonus above by 1, and keeps conferring its own effect.</span>
							<span class="ve-muted ve-small" id="custom-item-ioun-settings-origin"></span>
						</div>
					</div>
				</div>
			</div>
		`});
		form.append(bonusesSection);

		// Defenses Section
		const defensesSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--defenses">
				<div class="charsheet__custom-item-section-title">🛡️ Defenses (Optional)</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label>Damage Resistances</label>
						<div class="charsheet__custom-item-props">
							${allDamageTypes.map(d => `
								<label class="charsheet__custom-item-prop-check">
									<input type="checkbox" value="${d}" class="resist-check">
									${d.charAt(0).toUpperCase() + d.slice(1)}
								</label>
							`).join("")}
						</div>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label>Damage Immunities</label>
						<div class="charsheet__custom-item-props">
							${allDamageTypes.map(d => `
								<label class="charsheet__custom-item-prop-check">
									<input type="checkbox" value="${d}" class="immune-check">
									${d.charAt(0).toUpperCase() + d.slice(1)}
								</label>
							`).join("")}
						</div>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label>Condition Immunities</label>
						<div class="charsheet__custom-item-props">
							${allConditions.map(c => `
								<label class="charsheet__custom-item-prop-check">
									<input type="checkbox" value="${c.name}|${c.source}" class="condition-immune-check" data-condition-name="${c.name}" data-condition-source="${c.source}">
									<span class="charsheet__prop-hover-link" ${c.hoverAttrs}>${c.name}</span>
									<span class="charsheet__condition-source-badge ve-small">${c.sourceAbbr}</span>
								</label>
							`).join("")}
						</div>
					</div>
				</div>
			</div>
		`});
		form.append(defensesSection);

		// Speed Section
		const speedSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--speed">
				<div class="charsheet__custom-item-section-title">🏃 Speed Modifications (Optional)</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>Walking +/-</label>
						<input type="number" id="custom-item-speed-walk" class="ve-form-control" value="0" step="5">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Flying +/-</label>
						<input type="number" id="custom-item-speed-fly" class="ve-form-control" value="0" step="5">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Swimming +/-</label>
						<input type="number" id="custom-item-speed-swim" class="ve-form-control" value="0" step="5">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Climbing +/-</label>
						<input type="number" id="custom-item-speed-climb" class="ve-form-control" value="0" step="5">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Burrowing +/-</label>
						<input type="number" id="custom-item-speed-burrow" class="ve-form-control" value="0" step="5">
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Grant New Speed (set value):</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field">
							<label>Grant Fly</label>
							<input type="number" id="custom-item-grant-fly" class="ve-form-control" value="0" min="0" step="5" placeholder="e.g., 60">
						</div>
						<div class="charsheet__custom-item-field">
							<label>Grant Swim</label>
							<input type="number" id="custom-item-grant-swim" class="ve-form-control" value="0" min="0" step="5" placeholder="e.g., 60">
						</div>
						<div class="charsheet__custom-item-field">
							<label>Grant Climb</label>
							<input type="number" id="custom-item-grant-climb" class="ve-form-control" value="0" min="0" step="5" placeholder="e.g., 30">
						</div>
						<div class="charsheet__custom-item-field">
							<label>Grant Burrow</label>
							<input type="number" id="custom-item-grant-burrow" class="ve-form-control" value="0" min="0" step="5" placeholder="e.g., 30">
						</div>
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Speed Equal To (like Winged Boots):</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field">
							<label>Fly = </label>
							<select id="custom-item-equal-fly" class="ve-form-control">
								<option value="">None</option>
								<option value="walk">Walk Speed</option>
							</select>
						</div>
						<div class="charsheet__custom-item-field">
							<label>Swim = </label>
							<select id="custom-item-equal-swim" class="ve-form-control">
								<option value="">None</option>
								<option value="walk">Walk Speed</option>
							</select>
						</div>
						<div class="charsheet__custom-item-field">
							<label>Climb = </label>
							<select id="custom-item-equal-climb" class="ve-form-control">
								<option value="">None</option>
								<option value="walk">Walk Speed</option>
							</select>
						</div>
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Speed Multiplier (like Boots of Speed):</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field">
							<label>Walk Speed</label>
							<select id="custom-item-multiply-walk" class="ve-form-control">
								<option value="">Normal</option>
								<option value="2">x2 (Double)</option>
								<option value="0.5">x0.5 (Half)</option>
							</select>
						</div>
					</div>
				</div>
				<div class="charsheet__custom-item-fields mt-2">
					<div class="charsheet__custom-item-field">
						<label for="custom-item-speed-mode">Speed activation</label>
						<select id="custom-item-speed-mode" class="ve-form-control">
							<option value="passive">Passive while equipped / attuned</option>
							<option value="activated">Requires an activated power</option>
						</select>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-speed-action" hidden>
						<label for="custom-item-speed-action">Activation cost</label>
						<select id="custom-item-speed-action" class="ve-form-control">
							<option value="bonus">Bonus Action</option>
							<option value="action">Action</option>
							<option value="reaction">Reaction</option>
						</select>
					</div>
					<div class="charsheet__custom-item-field charsheet__custom-item-speed-action" hidden>
						<label for="custom-item-speed-power-name">Power name</label>
						<input id="custom-item-speed-power-name" class="ve-form-control" placeholder="e.g., Fleet Step">
					</div>
				</div>
				<p class="ve-muted ve-small mt-2">Activated speed applies only while its named power is on. Removing an active power requires clearing its speed modifiers first.</p>
			</div>
		`});
		form.append(speedSection);

		// Ability Scores Section
		const abilitySection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--abilities">
				<div class="charsheet__custom-item-section-title">💪 Ability Score Modifications (Optional)</div>
				<div class="charsheet__custom-item-subsection">
					<div class="ve-small ve-muted mb-1">Set Ability Score To (like Gauntlets of Ogre Power):</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>STR =</label>
							<input type="number" id="custom-item-ability-set-str" class="ve-form-control" value="" min="1" max="30" placeholder="19">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>DEX =</label>
							<input type="number" id="custom-item-ability-set-dex" class="ve-form-control" value="" min="1" max="30" placeholder="19">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>CON =</label>
							<input type="number" id="custom-item-ability-set-con" class="ve-form-control" value="" min="1" max="30" placeholder="19">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>INT =</label>
							<input type="number" id="custom-item-ability-set-int" class="ve-form-control" value="" min="1" max="30" placeholder="19">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>WIS =</label>
							<input type="number" id="custom-item-ability-set-wis" class="ve-form-control" value="" min="1" max="30" placeholder="19">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>CHA =</label>
							<input type="number" id="custom-item-ability-set-cha" class="ve-form-control" value="" min="1" max="30" placeholder="19">
						</div>
					</div>
				</div>
				<div class="charsheet__custom-item-subsection mt-2">
					<div class="ve-small ve-muted mb-1">Ability Score Bonuses (like Belt of Dwarvenkind +2 CON):</div>
					<div class="charsheet__custom-item-fields">
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>STR +/-</label>
							<input type="number" id="custom-item-ability-bonus-str" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>DEX +/-</label>
							<input type="number" id="custom-item-ability-bonus-dex" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>CON +/-</label>
							<input type="number" id="custom-item-ability-bonus-con" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>INT +/-</label>
							<input type="number" id="custom-item-ability-bonus-int" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>WIS +/-</label>
							<input type="number" id="custom-item-ability-bonus-wis" class="ve-form-control charsheet__signed-input" value="0">
						</div>
						<div class="charsheet__custom-item-field" style="width: 90px;">
							<label>CHA +/-</label>
							<input type="number" id="custom-item-ability-bonus-cha" class="ve-form-control charsheet__signed-input" value="0">
						</div>
					</div>
				</div>
			</div>
		`});
		form.append(abilitySection);

		// Senses Section
		const sensesSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--senses">
				<div class="charsheet__custom-item-section-title">👁️ Senses (Optional)</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field">
						<label>Darkvision (ft)</label>
						<input type="number" id="custom-item-sense-darkvision" class="ve-form-control" value="0" min="0" step="30" placeholder="e.g., 60">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Blindsight (ft)</label>
						<input type="number" id="custom-item-sense-blindsight" class="ve-form-control" value="0" min="0" step="10" placeholder="e.g., 30">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Tremorsense (ft)</label>
						<input type="number" id="custom-item-sense-tremorsense" class="ve-form-control" value="0" min="0" step="10" placeholder="e.g., 60">
					</div>
					<div class="charsheet__custom-item-field">
						<label>Truesight (ft)</label>
						<input type="number" id="custom-item-sense-truesight" class="ve-form-control" value="0" min="0" step="10" placeholder="e.g., 120">
					</div>
				</div>
			</div>
		`});
		form.append(sensesSection);

		// ── Modifiers & Effects Section (Bug #8) ───────────────────────────────────────────────
		// Reuses the SAME catalog + effect-row editor as the custom-ability modal so items and
		// abilities produce one identical effect schema and flow through one modifier pipeline.
		// Effects are applied while the item is equipped (and attuned, if it requires attunement).
		const itemEffects = [];
		let seededEffects = [];
		const effectsSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--effects">
				<div class="charsheet__custom-item-section-title">⚙️ Modifiers &amp; Effects <span class="charsheet__custom-item-recommended-badge">Recommended</span></div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<p class="charsheet__custom-item-scope-note"><strong>Bonuses to your character, not just this item.</strong> While equipped (and attuned, if required), Attack Rolls and Damage Rolls here affect your character's matching attacks, including attacks with other weapons. To improve only this weapon's to-hit, flat damage, or extra dice, use Weapon &amp; damage instead.</p>
						<p class="charsheet__custom-item-hint">Choose an effect such as AC, saving throws, skills or attack rolls; you can also add conditions or scaling. An effect left at +0 does nothing.</p>
						<div id="custom-item-effects-list" class="custom-abilities__effects-list"></div>
						<button type="button" id="custom-item-add-effect" class="ve-btn ve-btn-default ve-btn-xs mt-2">+ Add Effect</button>
					</div>
				</div>
			</div>
		`});
		form.append(effectsSection);

		const CustomAbilities = globalThis.CharacterSheetCustomAbilities;
		const effectsListEl = effectsSection.querySelector("#custom-item-effects-list");
		const itemEffectTypeOptionsHtml = CustomAbilities
			? CustomAbilities.getEffectTypeOptionsHtml(this._page, {forItems: true})
			: "";
		const renderItemEffects = () => {
			if (!CustomAbilities || !effectsListEl) return;
			CustomAbilities.mountEffectsEditor({
				sheet: this._page,
				state: this._state,
				listEl: effectsListEl,
				effects: itemEffects,
				typeOptionsHtml: itemEffectTypeOptionsHtml,
				emptyText: "No character bonuses yet. Add an effect to change your character's rolls or stats while this item is active.",
			});
		};
		renderItemEffects();
		effectsSection.querySelector("#custom-item-add-effect")?.addEventListener("click", () => {
			itemEffects.push(CustomAbilities ? CustomAbilities.createDefaultEffect() : {type: "ac", value: 0});
			renderItemEffects();
			updateDraftSummary();
		});

		// Explicit powers use the same runtime item-power contract as catalog and curated definitions.
		const itemPowers = [];
		const riderSection = e_({outer: `
			<div class="charsheet__custom-item-field charsheet__custom-item-field--full charsheet__custom-item-riders">
				<div class="charsheet__custom-item-riders-heading">
					<div><strong>Extra damage on a hit</strong><div class="charsheet__custom-item-hint">Add a separate line for each die and damage type. For example: 1d8 slashing + 1d6 fire. Leave the conditions blank to add it on every hit.</div></div>
					<button type="button" id="custom-item-add-rider" class="ve-btn ve-btn-default ve-btn-sm">+ Add extra damage dice</button>
				</div>
				<div id="custom-item-riders-list"></div>
			</div>
		`});
		weaponFields.querySelector("#custom-item-dmg-type").parentElement.after(riderSection);
		const ridersListEl = riderSection.querySelector("#custom-item-riders-list");
		const renderDamageRiders = () => {
			ridersListEl.innerHTML = damageRiders.length
				? damageRiders.map((rider, index) => {
					const conditions = rider.conditions || {};
					const powers = itemPowers.filter(power => power.isToggle && !power.isReferenceOnly);
					const chosenPower = itemPowers.find(power => power.id === conditions.powerId);
					return `<div class="charsheet__custom-item-rider" data-rider-index="${index}">
						<div class="charsheet__custom-item-rider-fields">
							<label>Extra dice (required) <input class="ve-form-control" data-rider-field="dice" value="${(rider.dice || "").qq()}" placeholder="Enter, e.g. 1d6" aria-label="Extra damage dice ${index + 1}" aria-describedby="custom-item-rider-hint-${index}"><span id="custom-item-rider-hint-${index}" class="charsheet__custom-item-hint">Type 1d6 for one six-sided die.</span></label>
							<label>Damage type <select class="ve-form-control" data-rider-field="damageType" aria-label="Extra damage type ${index + 1}">
								${damageTypes.map(type => `<option value="${type}"${type === rider.damageType ? " selected" : ""}>${type.toTitleCase()}</option>`).join("")}
							</select></label>
							<button type="button" class="ve-btn ve-btn-danger ve-btn-xs" data-rider-remove aria-label="Remove extra damage line ${index + 1}">Remove</button>
						</div>
						<div class="charsheet__custom-item-rider-conditions">
							<label>Only while power is active <select class="ve-form-control" data-rider-field="powerId" aria-label="Required active power for damage line ${index + 1}">
								<option value="">Always</option>
								${conditions.powerId && !chosenPower ? `<option value="${conditions.powerId.qq()}" selected>Missing power (${conditions.powerId.qq()})</option>` : ""}
								${itemPowers.filter(power => power.id && (powers.includes(power) || power.id === conditions.powerId))
		.map(power => `<option value="${power.id.qq()}"${power.id === conditions.powerId ? " selected" : ""}>${(power.name || power.id).qq()}${power.isReferenceOnly || !power.isToggle ? " (unresolved)" : ""}</option>`).join("")}
							</select></label>
							<label>Target type <select class="ve-form-control" data-rider-field="targetCreatureType" aria-label="Required creature type for damage line ${index + 1}">
								<option value="">Any</option>
								${Parser.MON_TYPES.map(type => `<option value="${type}"${type === conditions.targetCreatureType ? " selected" : ""}>${type.toTitleCase()}</option>`).join("")}
							</select></label>
							<label><input type="checkbox" data-rider-field="criticalOnly"${conditions.criticalOnly ? " checked" : ""}> Critical hits only (roll once)</label>
							<label><input type="checkbox" data-rider-field="oncePerTurn"${conditions.oncePerTurn ? " checked" : ""}> Once per turn</label>
						</div>
					</div>`;
				}).join("")
				: `<p class="charsheet__custom-item-hint">No extra damage yet. Your weapon will roll only its base damage.</p>`;
			ridersListEl.querySelectorAll("[data-rider-index]").forEach(row => {
				const rider = damageRiders[Number(row.dataset.riderIndex)];
				row.querySelectorAll("[data-rider-field]").forEach(input => {
					const update = () => {
						const field = input.dataset.riderField;
						if (field === "dice" || field === "damageType") rider[field] = input.value;
						else {
							rider.conditions ||= {};
							if (input.type === "checkbox") {
								if (input.checked) rider.conditions[field] = true;
								else delete rider.conditions[field];
							} else if (input.value) rider.conditions[field] = input.value;
							else delete rider.conditions[field];
						}
						updateDraftSummary();
					};
					input.addEventListener(input.tagName === "INPUT" && input.type !== "checkbox" ? "input" : "change", update);
				});
				row.querySelector("[data-rider-remove]").addEventListener("click", () => {
					damageRiders.splice(Number(row.dataset.riderIndex), 1);
					renderDamageRiders();
					updateDraftSummary();
				});
			});
		};
		riderSection.querySelector("#custom-item-add-rider").addEventListener("click", () => {
			damageRiders.push({id: `rider-${CryptUtil.uid()}`, dice: "", damageType: "acid", conditions: {}});
			renderDamageRiders();
			updateDraftSummary();
			ridersListEl.querySelector(`[data-rider-index="${damageRiders.length - 1}"] [data-rider-field="dice"]`)?.focus();
		});
		renderDamageRiders();
		const powersSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--powers">
				<div class="charsheet__custom-item-section-title">⚡ Powers (Optional)</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<div class="ve-muted ve-small mb-2">Choose Damage toggle for a power that turns extra weapon dice on or off; name it here, then select it on a damage line in Weapon &amp; damage. Reference-only powers show rules text but have no automatic effect.</div>
						<div id="custom-item-powers-list"></div>
						<button type="button" id="custom-item-add-power" class="ve-btn ve-btn-default ve-btn-xs mt-2">+ Add Power</button>
					</div>
				</div>
			</div>
		`});
		form.append(powersSection);
		const powersListEl = powersSection.querySelector("#custom-item-powers-list");
		const renderItemPowers = () => {
			if (!powersListEl) return;
			powersListEl.innerHTML = itemPowers.length
				? itemPowers.map((power, ix) => `
					<div class="ve-flex-col mb-2 p-2 ve-border charsheet__custom-item-power-row" data-power-index="${ix}">
						<div class="ve-flex-v-center mb-1">
							<input class="ve-form-control mr-2" data-power-field="name" aria-label="Power name" value="${(power.name || "").qq()}" placeholder="Power name">
							<label class="ve-small">Operation
								<select class="ve-form-control" data-power-field="operation" aria-label="Power operation" ${power.effectType === "modifySpeed" ? "disabled" : ""}>
									<option value="reference"${!power.isToggle ? " selected" : ""}>Ability / reference</option>
									<option value="damage"${power.isToggle && power.effectType === "damageRiders" ? " selected" : ""}>Damage toggle</option>
									${power.isToggle && power.effectType !== "damageRiders" ? `<option value="existing" selected>Existing toggle</option>` : ""}
								</select>
							</label>
							<label class="ve-small">Action cost
								<select class="ve-form-control mr-2" data-power-field="actionType" aria-label="Power action cost">
									${["action", "bonus", "reaction", "onHit", "other"].map(type => `<option value="${type}"${power.actionType === type ? " selected" : ""}>${type}</option>`).join("")}
								</select>
							</label>
							<button type="button" class="ve-btn ve-btn-danger ve-btn-xs" data-power-remove aria-label="Remove power ${(power.name || "").qq()}">×</button>
						</div>
						<span class="ve-small ve-muted charsheet__custom-item-power-status">${power.isReferenceOnly ? "Reference only (no automatic effect)" : power.isToggle ? `Operational toggle${power.effectType === "modifySpeed" ? " · speed" : ""}` : "Operational power"}</span>
						<textarea class="ve-form-control mb-1" data-power-field="description" rows="2" placeholder="Rules text">${(power.description || "").qq()}</textarea>
						<div class="ve-flex-v-center">
							<label class="mr-2">Charge cost <input type="number" class="ve-form-control input-xs" data-power-field="chargesCost" min="0" value="${Number(power.chargesCost) || 0}"></label>
							<label class="mr-2">Uses <input type="number" class="ve-form-control input-xs" data-power-field="usesMax" min="0" value="${Number(power.usesMax) || 0}"></label>
							<label class="mr-2">Reset
								<select class="ve-form-control input-xs" data-power-field="usageType">
									${["other", "daily", "rest", "limited"].map(type => `<option value="${type}"${power.usageType === type ? " selected" : ""}>${type}</option>`).join("")}
								</select>
							</label>
							<label class="ve-flex-v-center"><input type="checkbox" data-power-field="isReferenceOnly"${power.isReferenceOnly ? " checked" : ""}> <span class="ml-1">Reference only</span></label>
						</div>
					</div>
				`).join("")
				: `<div class="ve-muted ve-small">No powers added.</div>`;
			for (const row of powersListEl.querySelectorAll("[data-power-index]")) {
				const ix = Number(row.dataset.powerIndex);
				for (const input of row.querySelectorAll("[data-power-field]")) {
					input.addEventListener(input.tagName === "TEXTAREA" || input.dataset.powerField === "name" ? "input" : "change", () => {
						const field = input.dataset.powerField;
						if (field === "operation") {
							if (input.value === "damage") {
								itemPowers[ix].kind = "toggle";
								itemPowers[ix].isToggle = true;
								itemPowers[ix].effectType = "damageRiders";
								itemPowers[ix].isReferenceOnly = false;
							} else if (input.value === "reference") {
								itemPowers[ix].kind = "ability";
								itemPowers[ix].isToggle = false;
								delete itemPowers[ix].effectType;
							}
							renderItemPowers();
						} else if (field === "chargesCost" || field === "usesMax") itemPowers[ix][field] = Math.max(0, parseInt(input.value, 10) || 0);
						else if (field === "isReferenceOnly") itemPowers[ix][field] = !!input.checked;
						else itemPowers[ix][field] = input.value;
						if (itemPowers[ix].effectType === "modifySpeed") {
							if (field === "name") form.querySelector("#custom-item-speed-power-name").value = itemPowers[ix].name;
							if (field === "actionType") form.querySelector("#custom-item-speed-action").value = itemPowers[ix].actionType;
						}
						renderDamageRiders();
						updateDraftSummary();
					});
				}
				row.querySelector("[data-power-remove]")?.addEventListener("click", () => {
					itemPowers.splice(ix, 1);
					renderItemPowers();
					renderDamageRiders();
					updateDraftSummary();
				});
			}
		};
		renderItemPowers();
		powersSection.querySelector("#custom-item-add-power")?.addEventListener("click", () => {
			itemPowers.push({
				id: `custom:${CryptUtil.uid()}`,
				name: "New Power",
				kind: "ability",
				actionType: "action",
				description: "",
				chargesCost: 0,
				usesMax: 0,
				usageType: "other",
				isReferenceOnly: true,
				usesKey: `custom:${CryptUtil.uid()}`,
			});
			renderItemPowers();
			renderDamageRiders();
			updateDraftSummary();
		});

		const speedMode = speedSection.querySelector("#custom-item-speed-mode");
		const speedAction = speedSection.querySelector("#custom-item-speed-action");
		const speedPowerName = speedSection.querySelector("#custom-item-speed-power-name");
		const updateSpeedControls = () => {
			speedSection.querySelectorAll(".charsheet__custom-item-speed-action").forEach(el => { el.hidden = speedMode.value !== "activated"; });
		};
		speedMode.addEventListener("change", () => {
			if (speedMode.value === "activated" && !itemPowers.some(power => power.effectType === "modifySpeed")) {
				itemPowers.push({id: `custom:${CryptUtil.uid()}`,
					name: speedPowerName.value.trim() || "Speed Boost",
					kind: "toggle",
					isToggle: true,
					effectType: "modifySpeed",
					actionType: speedAction.value,
					isReferenceOnly: false,
					requiresEquipped: true});
			} else if (speedMode.value === "passive") {
				for (let i = itemPowers.length - 1; i >= 0; i--) {
					if (itemPowers[i].effectType === "modifySpeed") itemPowers.splice(i, 1);
				}
			}
			updateSpeedControls();
			renderItemPowers();
			renderDamageRiders();
			updateDraftSummary();
		});
		speedAction.addEventListener("change", () => {
			const power = itemPowers.find(it => it.effectType === "modifySpeed");
			if (power) power.actionType = speedAction.value;
			renderItemPowers();
			updateDraftSummary();
		});
		speedPowerName.addEventListener("input", () => {
			const power = itemPowers.find(it => it.effectType === "modifySpeed");
			if (power) power.name = speedPowerName.value;
			updateDraftSummary();
		});

		// Attached Spells Section
		const allSpells = this._page.getSpells?.() || [];
		const selectedSpells = [];
		let originalAttachedSpells = null;

		const spellsSection = e_({outer: `
			<div class="charsheet__custom-item-section charsheet__custom-item-section--spells">
				<div class="charsheet__custom-item-section-title">✨ Attached Spells (Optional)</div>
				<p class="charsheet__custom-item-hint">Search for a spell, add it, then set its use limit below. For charged items, Charge cost spends from the item's available charges.</p>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<div class="charsheet__custom-item-spell-filters">
							<input type="text" id="custom-item-spell-search" class="ve-form-control" placeholder="Search spells..." aria-label="Search item spells">
							<select id="custom-item-spell-level-filter" class="ve-form-control" aria-label="Filter spells by level">
								<option value="">All Levels</option>
								<option value="0">Cantrips</option>
								<option value="1">1st Level</option>
								<option value="2">2nd Level</option>
								<option value="3">3rd Level</option>
								<option value="4">4th Level</option>
								<option value="5">5th Level</option>
								<option value="6">6th Level</option>
								<option value="7">7th Level</option>
								<option value="8">8th Level</option>
								<option value="9">9th Level</option>
							</select>
							<select id="custom-item-spell-school-filter" class="ve-form-control" aria-label="Filter spells by school">
								<option value="">All Schools</option>
								<option value="A">Abjuration</option>
								<option value="C">Conjuration</option>
								<option value="D">Divination</option>
								<option value="E">Enchantment</option>
								<option value="V">Evocation</option>
								<option value="I">Illusion</option>
								<option value="N">Necromancy</option>
								<option value="T">Transmutation</option>
							</select>
						</div>
						<div id="custom-item-spell-list" class="charsheet__custom-item-spell-list">
							<div class="charsheet__custom-item-spell-hint">Type to search or use filters above</div>
						</div>
						<div id="custom-item-spell-selected" class="charsheet__custom-item-spell-selected">
							<div class="charsheet__custom-item-spell-empty">No spells selected</div>
						</div>
					</div>
				</div>
			</div>
		`});
		form.append(spellsSection);

		// Spell picker logic
		const renderSpellList = () => {
			const searchTerm = form.querySelector("#custom-item-spell-search")?.value?.toLowerCase() || "";
			const levelFilterVal = form.querySelector("#custom-item-spell-level-filter")?.value || "";
			const schoolFilterVal = form.querySelector("#custom-item-spell-school-filter")?.value || "";

			let filteredSpells = allSpells.filter(s => {
				if (searchTerm && !s.name.toLowerCase().includes(searchTerm)) return false;
				if (levelFilterVal !== "" && String(s.level) !== levelFilterVal) return false;
				if (schoolFilterVal && s.school !== schoolFilterVal) return false;
				// Hide already selected spells
				if (selectedSpells.some(gs => gs.name === s.name && gs.source === s.source)) return false;
				return true;
			}).slice(0, 30);

			const listContainer = form.querySelector("#custom-item-spell-list");

			if (!searchTerm && !levelFilterVal && !schoolFilterVal) {
				listContainer.innerHTML = `<div class="charsheet__custom-item-spell-hint">Type to search or use filters above</div>`;
				return;
			}

			if (!filteredSpells.length) {
				listContainer.innerHTML = `<div class="charsheet__custom-item-spell-empty">No matching spells</div>`;
				return;
			}

			listContainer.innerHTML = filteredSpells.map(s => {
				const levelStr = s.level === 0 ? "Cantrip" : `${s.level}${Parser.getOrdinalForm(s.level)}`;
				const schoolStr = Parser.spSchoolAbvToFull(s.school) || "";
				return `
					<div class="charsheet__custom-item-spell-item" data-name="${s.name}" data-source="${s.source}" data-level="${s.level}">
						<div class="charsheet__custom-item-spell-info">
							<span class="charsheet__custom-item-spell-name">${s.name}</span>
							<span class="charsheet__custom-item-spell-meta">${levelStr} ${schoolStr}</span>
						</div>
						<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__custom-item-spell-add">Add</button>
					</div>
				`;
			}).join("");

			// Bind add buttons
			listContainer.querySelectorAll(".charsheet__custom-item-spell-add").forEach(btn => {
				btn.addEventListener("click", function () {
					const itemEl = this.closest(".charsheet__custom-item-spell-item");
					const name = itemEl.dataset.name;
					const source = itemEl.dataset.source;
					const level = parseInt(itemEl.dataset.level);

					if (!selectedSpells.some(s => s.name === name && s.source === source)) {
						selectedSpells.push({
							name,
							source,
							level,
							usageType: level === 0 ? "will" : "charges",
							uses: level === 0 ? null : 1,
							recharge: "long",
						});
					}
					renderSpellList();
					renderSelectedSpells();
					updateDraftSummary();
				});
			});
		};

		const renderSelectedSpells = () => {
			const selectedContainer = form.querySelector("#custom-item-spell-selected");

			if (!selectedSpells.length) {
				selectedContainer.innerHTML = `<div class="charsheet__custom-item-spell-empty">${originalAttachedSpells
					? "No editable spell uses selected. Other inherited spell grants are preserved."
					: "No spells selected"}</div>`;
				return;
			}

			selectedContainer.innerHTML = selectedSpells.map((s, idx) => {
				const levelStr = s.level === 0 ? "Cantrip" : `${s.level}${Parser.getOrdinalForm(s.level)}`;
				const isCantrip = s.level === 0;

				return `
					<div class="charsheet__custom-item-spell-selected-item" data-idx="${idx}">
						<div class="charsheet__custom-item-spell-selected-info">
							<span class="charsheet__custom-item-spell-name">${s.name}</span>
							<span class="charsheet__custom-item-spell-meta">${levelStr}</span>
						</div>
						<div class="charsheet__custom-item-spell-selected-options">
							${!isCantrip ? `
								<label>Use
								<select class="ve-form-control spell-usage-type" style="width: 90px;">
									<option value="will" ${s.usageType === "will" ? "selected" : ""}>At Will</option>
									<option value="daily" ${s.usageType === "daily" ? "selected" : ""}>X/Day</option>
									<option value="charges" ${s.usageType === "charges" ? "selected" : ""}>Charges</option>
								</select></label>
								${s.usageType !== "will" ? `
									<label>${s.usageType === "charges" ? "Charge cost" : "Uses per day"} <input type="number" class="ve-form-control spell-uses" value="${s.uses || 1}" min="1" style="width: 72px;"></label>
									${s.usageType === "daily" ? `
										<label>Resets on
										<select class="ve-form-control spell-recharge" style="width: 80px;">
											<option value="long" ${s.recharge !== "short" ? "selected" : ""}>Long</option>
											<option value="short" ${s.recharge === "short" ? "selected" : ""}>Short</option>
										</select></label>
									` : ""}
								` : ""}
							` : `<span class="ve-muted ve-small">At will</span>`}
						</div>
						<button type="button" class="ve-btn ve-btn-xs ve-btn-danger charsheet__custom-item-spell-remove" aria-label="Remove spell ${s.name.qq()}">&times;</button>
					</div>
				`;
			}).join("");

			// Bind handlers
			selectedContainer.querySelectorAll(".charsheet__custom-item-spell-selected-item").forEach(itemEl => {
				const idx = parseInt(itemEl.dataset.idx);
				const spell = selectedSpells[idx];
				if (!spell) return;

				// Usage type change
				const usageTypeSelect = itemEl.querySelector(".spell-usage-type");
				if (usageTypeSelect) {
					usageTypeSelect.addEventListener("change", function () {
						spell.usageType = this.value;
						if (spell.usageType === "will") {
							spell.uses = null;
						} else if (!spell.uses) {
							spell.uses = 1;
						}
						renderSelectedSpells();
						updateDraftSummary();
					});
				}

				// Uses input
				const usesInput = itemEl.querySelector(".spell-uses");
				if (usesInput) {
					usesInput.addEventListener("change", function () {
						spell.uses = parseInt(this.value) || 1;
						updateDraftSummary();
					});
				}

				// Recharge select
				const rechargeSelect = itemEl.querySelector(".spell-recharge");
				if (rechargeSelect) {
					rechargeSelect.addEventListener("change", function () {
						spell.recharge = this.value;
						updateDraftSummary();
					});
				}

				// Remove button
				itemEl.querySelector(".charsheet__custom-item-spell-remove")?.addEventListener("click", () => {
					selectedSpells.splice(idx, 1);
					renderSpellList();
					renderSelectedSpells();
					updateDraftSummary();
				});
			});
		};

		// Bind spell filter handlers
		form.querySelector("#custom-item-spell-search")?.addEventListener("input", MiscUtil.debounce(renderSpellList, 100));
		form.querySelector("#custom-item-spell-level-filter")?.addEventListener("change", renderSpellList);
		form.querySelector("#custom-item-spell-school-filter")?.addEventListener("change", renderSpellList);

		// ── Upgrades & Empowerment Section (#15, edit support #6) ───────────────────────────────
		// Lets a custom item be created OR edited with item upgrades and/or an already-empowered
		// gemstone applied. Requirements (gold, prerequisites, the Gem Empowerment skill) are
		// bypassed — this is the counterpart to the #14 escape hatch and is meant for migrating or
		// pre-owned gear. In EDIT mode the checkboxes/select open pre-reflecting the upgrades and
		// socketed gemstone already on the item, and saving applies only the delta (idempotently)
		// so existing upgrades are never double-applied. Shown whenever upgrade data is loaded.
		const upgradesModule = this._page._upgrades;
		const allUpgradesData = this._page.getItemUpgrades?.() || [];
		const upgradesSectionShown = !!(upgradesModule && allUpgradesData.length);
		const pendingUpgrades = [];
		let pendingGemstone = null;
		let renderUpgradeChoices = () => {};
		if (upgradesSectionShown) {
			const upgradesSection = e_({outer: `
				<div class="charsheet__custom-item-section charsheet__custom-item-section--upgrades">
					<div class="charsheet__custom-item-section-title">🔧 Upgrades &amp; Empowerment (Optional)</div>
					<div class="ve-muted ve-small mb-2">Apply item upgrades or socket an already-empowered gemstone${isEdit ? "" : " as part of creation"}. Requirements (gold, prerequisites, the Gem Empowerment skill) are <b>bypassed</b> — intended for migrating or pre-owned gear.${isEdit ? " Upgrades already on this item are pre-checked; un-check to remove." : ""}</div>
					<div class="charsheet__custom-item-upgrades-body"></div>
				</div>
			`});
			const body = upgradesSection.querySelector(".charsheet__custom-item-upgrades-body");
			const UpgradesCls = upgradesModule.constructor;

			renderUpgradeChoices = () => {
				body.innerHTML = "";
				const isSocketable = ["weapon", "armor", "shield"].includes(selectedType);
				if (!isSocketable) {
					body.append(e_({outer: `<div class="ve-muted ve-small">Item upgrades &amp; gem sockets apply to weapons, armor, and shields. Selections stay in this draft if you switch back; Save rejects incompatible choices.</div>`}));
					return;
				}

				const synthItem = {weapon: selectedType === "weapon", armor: selectedType === "armor", shield: selectedType === "shield"};
				const eligible = upgradesModule.getEligibleUpgrades(synthItem);
				// Keep choices until the user explicitly removes them; switching type is reversible.

				if (eligible.length) {
					body.append(e_({outer: `<div class="ve-small ve-bold mb-1">Item Upgrades</div>`}));
					const list = e_({outer: `<div class="charsheet__custom-item-props"></div>`});
					for (const up of eligible) {
						const checked = pendingUpgrades.some(u => u.name === up.name && u.source === up.source);
						const tierLabel = UpgradesCls.getUpgradeTierLabel(up.upgradeType?.[0] || "");
						const costLabel = UpgradesCls.formatCostDisplay(up.cost);
						const lbl = e_({outer: `
							<label class="charsheet__custom-item-prop-check" title="${tierLabel} — ${costLabel}">
								<input type="checkbox" class="charsheet__custom-item-upgrade-check" ${checked ? "checked" : ""}>
								<span>${up.name}</span> <span class="ve-muted ve-small">${tierLabel}</span>
							</label>
						`});
						lbl.querySelector("input").addEventListener("change", (/** @type {*} */ ev) => {
							const idx = pendingUpgrades.findIndex(u => u.name === up.name && u.source === up.source);
							if (ev.target.checked) {
								if (idx < 0) pendingUpgrades.push(up);
							} else if (idx >= 0) {
								pendingUpgrades.splice(idx, 1);
							}
						});
						list.append(lbl);
					}
					body.append(list);
				} else {
					body.append(e_({outer: `<div class="ve-muted ve-small">No item upgrades available for this type.</div>`}));
				}

				// Gemstone empowerment — one socket per item.
				const gemPowers = upgradesModule.getGemstoneUpgrades?.() || [];
				if (gemPowers.length) {
					const gemField = e_({outer: `
						<div class="charsheet__custom-item-field charsheet__custom-item-field--full mt-2">
							<label>💎 Socket Empowered Gemstone <span class="ve-muted ve-small">(bypasses the empowerment check)</span></label>
							<select class="ve-form-control charsheet__custom-item-gem-select">
								<option value="">None</option>
								${gemPowers.map((g, i) => `<option value="${i}" ${pendingGemstone && pendingGemstone.name === g.name && pendingGemstone.source === g.source ? "selected" : ""}>${g.gemName ? `${g.gemName} — ` : ""}${g.name} (${(g.rarity || "common").toTitleCase()})</option>`).join("")}
							</select>
						</div>
					`});
					gemField.querySelector("select").addEventListener("change", (/** @type {*} */ ev) => {
						const v = ev.target.value;
						pendingGemstone = v === "" ? null : gemPowers[parseInt(v)];
					});
					body.append(gemField);
				}
			};

			form.append(upgradesSection);
		}

		// Description Section
		const descSection = e_({outer: `
			<div class="charsheet__custom-item-section">
				<div class="charsheet__custom-item-section-title">📖 Description (Optional)</div>
				<div class="charsheet__custom-item-fields">
					<div class="charsheet__custom-item-field charsheet__custom-item-field--full">
						<label for="custom-item-desc">Rules text and lore</label>
						<textarea id="custom-item-desc" class="ve-form-control" rows="3" placeholder="Describe any special properties, abilities, or lore..."></textarea>
						<div id="custom-item-entries-fidelity" class="ve-muted ve-small mt-1" style="display: none;">
							This item has structured entries (such as tables). Saving without changing this description preserves them; editing the description replaces them with plain text.
						</div>
					</div>
				</div>
			</div>
		`});
		form.append(descSection);

		const groupDefs = [
			{key: "basics", label: "Basics", hint: "Choose the item type and name first. The other identity fields are optional.", sections: [typeGrid.parentElement, basicFields]},
			{key: "stats", label: "Item stats", hint: "Combat stats are available for weapons, armor and shields.", sections: [weaponFields, armorFields, shieldFields]},
			{key: "effects", label: "Bonuses & Effects", hint: "<strong>Bonuses to your character, not just this item.</strong> While equipped (and attuned, if required), attack and damage effects can apply with other weapons too. For only this weapon, use Weapon & damage.", sections: [bonusesSection, effectsSection, defensesSection, speedSection, abilitySection, sensesSection]},
			{key: "powers", label: "Powers & Spells", hint: "Create item powers and set up the spells this item grants.", sections: [magicFields, powersSection, spellsSection, form.querySelector(".charsheet__custom-item-section--upgrades")]},
			{key: "details", label: "Details", hint: "Write rules and lore here. Use the earlier groups for bonuses and effects the sheet should track.", sections: [descSection]},
		];
		const nav = e_({outer: `<nav class="charsheet__custom-item-nav" aria-label="Item editor groups"><span class="charsheet__custom-item-nav-label">Sections</span><div class="charsheet__custom-item-nav-list"></div></nav>`});
		const shell = e_({outer: `<div class="charsheet__custom-item-layout"></div>`});
		const summaryPane = e_({outer: `
			<aside class="charsheet__custom-item-summary" aria-label="Unsaved item summary">
				<button type="button" class="charsheet__custom-item-summary-toggle" aria-expanded="false" aria-controls="custom-item-summary-content">Draft summary <span aria-hidden="true">⌄</span></button>
				<div id="custom-item-summary-content" class="charsheet__custom-item-summary-content">
					<p class="ve-muted ve-small">Preview only — nothing changes on your character until Save.</p>
					<div class="charsheet__custom-item-summary-body"></div>
				</div>
			</aside>
		`});
		const summaryBody = summaryPane.querySelector(".charsheet__custom-item-summary-body");
		const btnSummary = summaryPane.querySelector(".charsheet__custom-item-summary-toggle");
		btnSummary.addEventListener("click", () => {
			const isOpen = summaryPane.classList.toggle("charsheet__custom-item-summary--open");
			btnSummary.setAttribute("aria-expanded", String(isOpen));
		});
		if (topActions) form.append(topActions);
		const setGroupOpen = (group, isOpen) => {
			group.querySelector(".charsheet__custom-item-group-content").hidden = !isOpen;
			const toggle = group.querySelector(".charsheet__custom-item-group-toggle");
			toggle.setAttribute("aria-expanded", String(isOpen));
			toggle.querySelector(".charsheet__custom-item-group-toggle-text").textContent = isOpen ? "Collapse" : "Expand";
			group.classList.toggle("charsheet__custom-item-group--collapsed", !isOpen);
		};
		for (const {key, label, hint, sections} of groupDefs) {
			const group = e_({outer: `<section class="charsheet__custom-item-group" id="custom-item-group-${key}" data-item-group="${key}" aria-labelledby="custom-item-group-title-${key}">
				<h3 id="custom-item-group-title-${key}"><button type="button" class="charsheet__custom-item-group-toggle" aria-expanded="true" aria-controls="custom-item-group-content-${key}"><span class="charsheet__custom-item-group-label">${label}</span><span class="charsheet__custom-item-group-toggle-hint"><span class="charsheet__custom-item-group-toggle-text">Collapse</span> <span aria-hidden="true">⌄</span></span></button></h3>
				<div class="charsheet__custom-item-group-content" id="custom-item-group-content-${key}"></div>
			</section>`});
			const content = group.querySelector(".charsheet__custom-item-group-content");
			content.append(e_({outer: `<p class="charsheet__custom-item-group-intro">${hint}</p>`}));
			for (const section of sections.filter(Boolean)) content.append(section);
			if (key === "basics" && topActions) content.prepend(topActions);
			if (key === "stats") content.append(e_({outer: `<p class="charsheet__custom-item-stats-empty ve-muted ve-small">This item type has no additional statistics. Add effects or powers in the next groups.</p>`}));
			if (key === "details") content.append(e_({outer: `<p class="ve-muted ve-small charsheet__custom-item-provenance"></p>`}));
			form.append(group);
			group.querySelector(".charsheet__custom-item-group-toggle").addEventListener("click", () => {
				setGroupOpen(group, group.querySelector(".charsheet__custom-item-group-content").hidden);
			});
			const btn = e_({tag: "button",
				clazz: "charsheet__custom-item-nav-btn",
				txt: label});
			btn.type = "button";
			btn.setAttribute("aria-controls", group.id);
			btn.addEventListener("click", () => {
				setGroupOpen(group, true);
				group.scrollIntoView({block: "start", behavior: "instant"});
			});
			nav.querySelector(".charsheet__custom-item-nav-list").append(btn);
		}
		shell.append(form, summaryPane);
		modalInner.append(nav, shell);
		const scroller = nav.closest(".ve-ui-modal__scroller");
		const updateCurrentGroup = () => {
			const groups = [...form.querySelectorAll(".charsheet__custom-item-group")];
			const current = groups.reverse().find(group => group.getBoundingClientRect().top <= nav.getBoundingClientRect().bottom + 16) || groups.at(-1);
			nav.querySelectorAll(".charsheet__custom-item-nav-btn").forEach(btn => {
				if (btn.getAttribute("aria-controls") === current.id) btn.setAttribute("aria-current", "location");
				else btn.removeAttribute("aria-current");
			});
		};
		scroller?.addEventListener("scroll", updateCurrentGroup, {passive: true});
		updateCurrentGroup();
		const discardPanel = e_({outer: `<div class="charsheet__custom-item-discard" role="alert" hidden>
			<span>Discard your unsaved item changes?</span>
			<button type="button" class="ve-btn ve-btn-danger" data-discard>Discard changes</button>
			<button type="button" class="ve-btn ve-btn-default" data-keep>Keep editing</button>
		</div>`});
		modalInner.append(discardPanel);
		confirmDiscard = () => {
			discardPanel.hidden = false;
			discardPanel.querySelector("[data-keep]").focus();
		};
		discardPanel.querySelector("[data-keep]").addEventListener("click", () => {
			discardPanel.hidden = true;
			form.querySelector("#custom-item-name")?.focus();
		});
		discardPanel.querySelector("[data-discard]").addEventListener("click", () => {
			allowClose = true;
			doClose(false);
		});
		const emptyFormFields = [...form.querySelectorAll("input, select, textarea")].map(el => ({
			el, value: el.value, checked: el.checked,
		}));

		// Decorate legacy numeric bonus fields with a live signed preview (e.g. "+3" / "-2") so
		// players can tell at a glance that positive AND negative values are accepted (Bug #1).
		this._decorateSignedBonusInputs(form);

		// Field visibility logic
		const updateFieldVisibility = () => {
			form.querySelector(".charsheet__custom-item-section--weapon").style.display = selectedType === "weapon" ? "" : "none";
			form.querySelector(".charsheet__custom-item-section--armor").style.display = selectedType === "armor" ? "" : "none";
			form.querySelector(".charsheet__custom-item-section--shield").style.display = selectedType === "shield" ? "" : "none";
			form.querySelector(".charsheet__custom-item-section--magic").style.display = ["wondrous", "wand", "ring", "potion", "scroll"].includes(selectedType) ? "" : "none";
			const statsLabel = selectedType === "weapon" ? "Weapon & damage"
				: selectedType === "armor" ? "Armor stats"
					: selectedType === "shield" ? "Shield stats" : "Item stats";
			form.querySelector("#custom-item-group-stats .charsheet__custom-item-group-label").textContent = statsLabel;
			form.querySelector("#custom-item-group-stats .charsheet__custom-item-group-intro").textContent = selectedType === "weapon"
				? "These stats change attacks made with this weapon. Character-wide bonuses go in Bonuses & Effects."
				: selectedType === "armor" ? "Set this armor's AC and requirements; wearer-wide effects go in Bonuses & Effects."
					: selectedType === "shield" ? "Set this shield's AC; wearer-wide effects go in Bonuses & Effects."
						: "Combat stats are available for weapons, armor and shields.";
			nav.querySelector("[aria-controls=\"custom-item-group-stats\"]").textContent = statsLabel;
			const emptyStats = form.querySelector(".charsheet__custom-item-stats-empty");
			if (emptyStats) emptyStats.hidden = ["weapon", "armor", "shield"].includes(selectedType);
			renderUpgradeChoices();
		};
		updateFieldVisibility();

		// Apply a seed (base-item clone or edit pre-seed) into the form fields + selected type.
		const applySeed = (seed) => {
			if (!seed) return;
			for (const {el, value, checked} of emptyFormFields) {
				el.value = value;
				if (checked !== undefined) el.checked = checked;
			}
			pendingUpgrades.length = 0;
			pendingGemstone = null;
			selectedType = seed.type || "gear";
			typeGrid.querySelectorAll(".charsheet__custom-item-type-btn").forEach(b => {
				const selected = b.getAttribute("data-type") === selectedType;
				b.classList.toggle("selected", selected);
				b.setAttribute("aria-pressed", String(selected));
			});
			updateFieldVisibility();
			this._prefillCustomItemForm(form, seed);
			const entriesHint = form.querySelector("#custom-item-entries-fidelity");
			if (entriesHint) {
				const entries = this._getEffectiveItemEntries(seed.item || {});
				entriesHint.style.display = entries?.some(entry => entry && typeof entry === "object") ? "" : "none";
			}
			// Re-seed the Modifiers & Effects editor from the seed's effects[] (Bug #8), so cloning
			// a custom item via "Start from Base Item" also carries its structured effects.
			itemEffects.length = 0;
			seededEffects = MiscUtil.copyFast(seed.options?.effects || []);
			for (const effect of seededEffects) itemEffects.push(MiscUtil.copyFast(effect));
			renderItemEffects();
			itemPowers.length = 0;
			const base = seed.item
				? (isEdit ? seed.item : this._getCustomItemBase(seed.item))
				: null;
			for (const power of base?.itemPowers || []) itemPowers.push(MiscUtil.copyFast(power));
			renderItemPowers();
			damageRiders.length = 0;
			for (const rider of seed.options?.damageRiders || base?.damageRiders || []) damageRiders.push(MiscUtil.copyFast(rider));
			renderDamageRiders();
			const speedPower = itemPowers.find(power => power.effectType === "modifySpeed" && power.isToggle && !power.isReferenceOnly);
			speedMode.value = speedPower ? "activated" : "passive";
			if (speedPower) {
				speedAction.value = speedPower.actionType || "bonus";
				speedPowerName.value = speedPower.name || "";
			} else {
				speedAction.value = "bonus";
				speedPowerName.value = "";
			}
			updateSpeedControls();
			selectedSpells.length = 0;
			originalAttachedSpells = base?.attachedSpells ? MiscUtil.copyFast(base.attachedSpells) : null;
			selectedSpells.push(...this._getCustomItemSpellSelections(originalAttachedSpells, allSpells));
			renderSelectedSpells();
			form.querySelector(".charsheet__custom-item-provenance").textContent = seed.item?.source
				? `Based on ${seed.item.name} | ${seed.item.source}. Unmodeled catalog fields and structured entries remain intact until changed.`
				: "Original custom item. Unmodeled fields remain intact until changed.";
		};

		// Pre-seed for edit mode, or an explicitly supplied base item.
		if (prefillItem) applySeed(this._seedOptionsFromItem(prefillItem));

		// EDIT mode (#6): now that applySeed has set the correct item type, pre-reflect the
		// upgrades and socketed gemstone already on the item. Done AFTER applySeed because the
		// first renderUpgradeChoices (run while the type was still the default "gear") clears any
		// pending selections for non-socketable types. Resolve each stored record back to its full
		// upgrade/gemstone entity so checkbox matching (name+source) and the save-time apply path
		// work unchanged, then re-render the choices so the controls open checked/selected.
		if (isEdit && prefillItem && upgradesSectionShown) {
			for (const applied of (prefillItem.appliedUpgrades || [])) {
				const ent = allUpgradesData.find(u => u.name === applied.name && u.source === applied.source);
				if (ent && !pendingUpgrades.some(u => u.name === ent.name && u.source === ent.source)) pendingUpgrades.push(ent);
			}
			const socketed = (prefillItem.socketedGemstones || [])[0];
			if (socketed) {
				const gemEnt = (upgradesModule.getGemstoneUpgrades?.() || []).find(g => g.name === socketed.name && g.source === socketed.source);
				if (gemEnt) pendingGemstone = gemEnt;
			}
			renderUpgradeChoices();
		}

		// Footer buttons
		const btnCancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", txt: "Cancel"});
		btnCancel.addEventListener("click", () => doClose(false));

		// "Start from base item" — only meaningful when creating (edit already starts from the item).
		// Lives at the TOP of the modal (in topActions) so a base can be picked before editing fields.
		let selectedBaseItem = isEdit ? null : prefillItem;
		let draftBaseline = null;
		let btnFromBase = null;
		if (!isEdit) {
			btnFromBase = e_({tag: "button", clazz: "ve-btn ve-btn-default charsheet__custom-item-from-base-btn", txt: "📦 Start from Base Item"});
			btnFromBase.addEventListener("click", async () => {
				if (isDraftDirty()) {
					const replace = await InputUiUtil.pGetUserBoolean({
						title: "Replace item draft?",
						htmlDescription: "Choosing a different base discards all unsaved changes in this editor.",
						textYes: "Replace draft",
						textNo: "Keep editing",
					});
					if (!replace) return;
				}
				await this._pShowItemPickerModal({
					title: "📦 Choose a Base Item",
					onSelect: (baseItem) => {
						selectedBaseItem = baseItem;
						applySeed(this._seedOptionsFromItem(baseItem));
						draftBaseline = getDraft();
						updateDraftSummary();
						JqueryUtil.doToast({type: "info", content: `Loaded "${baseItem.name}" — edit and save as a custom item.`});
					},
				});
			});
			if (topActions) topActions.append(btnFromBase);
		}

		const btnCreate = e_({tag: "button", clazz: "ve-btn ve-btn-primary", txt: isEdit ? "💾 Save Changes" : "✨ Create Item"});
		const getDraft = () => {
			const name = form.querySelector("#custom-item-name")?.value?.trim();
			const options = {
				type: selectedType,
				// Field is entered in gp; store in copper to match catalog items and _formatValue().
				value: Math.round((parseFloat(form.querySelector("#custom-item-value")?.value) || 0) * 100),
				material: this._parseCustomItemMaterial(form.querySelector("#custom-item-material")?.value),
				rarity: form.querySelector("#custom-item-rarity")?.value || undefined,
				requiresAttunement: form.querySelector("#custom-item-attunement")?.checked,
				entries: form.querySelector("#custom-item-desc")?.value?.trim() || undefined,
			};

			// Weapon stats
			if (selectedType === "weapon") {
				options.weaponCategory = form.querySelector("#custom-item-weapon-cat")?.value;
				options.dmg1 = form.querySelector("#custom-item-damage")?.value?.trim() || "";
				options.dmgType = form.querySelector("#custom-item-dmg-type")?.value;
				options.damageRiders = MiscUtil.copyFast(damageRiders);
				const range = form.querySelector("#custom-item-range")?.value?.trim();
				if (range) options.range = range;
				const bonus = parseInt(form.querySelector("#custom-item-weapon-bonus")?.value);
				if (bonus > 0) options.bonusWeapon = bonus;
				const bonusAttack = parseInt(form.querySelector("#custom-item-bonus-attack")?.value) || 0;
				if (bonusAttack) options.bonusWeaponAttack = bonusAttack;
				const bonusDamage = parseInt(form.querySelector("#custom-item-bonus-damage")?.value) || 0;
				if (bonusDamage) options.bonusWeaponDamage = bonusDamage;
				const critDamage = form.querySelector("#custom-item-crit-damage")?.value?.trim();
				if (critDamage) options.bonusWeaponCritDamage = critDamage;
				const masteries = [];
				form.querySelectorAll(".weapon-mastery-check:checked").forEach(cb => {
					masteries.push(cb.value);
				});
				// Always emit (even empty) so unchecking the last mastery clears it via the merge.
				options.mastery = masteries;
				const props = [];
				form.querySelectorAll(".weapon-prop-check:checked").forEach(cb => {
					props.push(cb.value);
				});
				options.property = props;
			}

			// Armor stats
			if (selectedType === "armor") {
				options.armor = true;
				options.armorType = form.querySelector("#custom-item-armor-type")?.value || "light";
				options.dexterityMax = options.armorType === "medium" ? 2 : options.armorType === "heavy" ? 0 : null;
				options.ac = parseInt(form.querySelector("#custom-item-ac")?.value) || 10;
				const bonus = parseInt(form.querySelector("#custom-item-armor-bonus")?.value);
				if (bonus > 0) options.bonusAc = bonus;
				const strReq = parseInt(form.querySelector("#custom-item-str-req")?.value);
				if (strReq > 0) options.strength = strReq;
				if (form.querySelector("#custom-item-stealth-dis")?.checked) options.stealth = true;
			}

			// Shield stats
			if (selectedType === "shield") {
				options.shield = true;
				options.ac = parseInt(form.querySelector("#custom-item-shield-ac")?.value) || 2;
				const bonus = parseInt(form.querySelector("#custom-item-shield-bonus")?.value);
				if (bonus > 0) options.bonusAc = bonus;
			}

			// Magic item properties
			if (["wondrous", "wand", "ring", "potion", "scroll"].includes(selectedType)) {
				const chargesMode = form.querySelector("#custom-item-charges-mode")?.value || "fixed";
				if (chargesMode === "abilityMod") {
					// Charges derived LIVE from an ability modifier (min 1). The numeric `charges`
					// cache is recomputed by state.syncDerivedResourceMaxes(); a placeholder of 1
					// keeps the item magic until the first sync.
					options.chargesMaxMode = "abilityMod";
					options.chargesMaxAbility = form.querySelector("#custom-item-charges-ability")?.value || "wis";
					options.charges = 1;
					const recharge = form.querySelector("#custom-item-recharge")?.value;
					if (recharge) options.recharge = recharge;
					const rechargeAmount = form.querySelector("#custom-item-recharge-amount")?.value?.trim();
					if (rechargeAmount) options.rechargeAmount = rechargeAmount;
				} else {
					options.chargesMaxMode = null;
					options.chargesMaxAbility = null;
					const charges = parseInt(form.querySelector("#custom-item-charges")?.value);
					if (charges > 0) {
						options.charges = charges;
						const recharge = form.querySelector("#custom-item-recharge")?.value;
						if (recharge) options.recharge = recharge;
						const rechargeAmount = form.querySelector("#custom-item-recharge-amount")?.value?.trim();
						if (rechargeAmount) options.rechargeAmount = rechargeAmount;
					}
				}
				// Section is visible for these types, so the checkboxes are authoritative — emit
				// explicit booleans so a magic item can be toggled OFF (non-magic types leave these
				// undefined, which the edit merge preserves from the original).
				options.focus = !!form.querySelector("#custom-item-focus")?.checked;
				options.curse = !!form.querySelector("#custom-item-cursed")?.checked;
				options.sentient = !!form.querySelector("#custom-item-sentient")?.checked;
			}

			// Bonuses
			const bonusSpellAttack = parseInt(form.querySelector("#custom-item-bonus-spell-attack")?.value) || 0;
			if (bonusSpellAttack) options.bonusSpellAttack = bonusSpellAttack;
			const bonusSpellDc = parseInt(form.querySelector("#custom-item-bonus-spell-dc")?.value) || 0;
			if (bonusSpellDc) options.bonusSpellSaveDc = bonusSpellDc;
			const bonusSaveAll = parseInt(form.querySelector("#custom-item-bonus-save-all")?.value) || 0;
			if (bonusSaveAll) options.bonusSavingThrow = bonusSaveAll;
			const bonusConcentration = parseInt(form.querySelector("#custom-item-bonus-concentration")?.value) || 0;
			if (bonusConcentration) options.bonusSavingThrowConcentration = bonusConcentration;
			const bonusChecks = parseInt(form.querySelector("#custom-item-bonus-checks")?.value) || 0;
			if (bonusChecks) options.bonusAbilityCheck = bonusChecks;
			const critThreshold = parseInt(form.querySelector("#custom-item-crit-threshold")?.value);
			if (critThreshold && critThreshold < 20) options.critThreshold = critThreshold;

			// Individual save bonuses
			const saveStr = parseInt(form.querySelector("#custom-item-bonus-save-str")?.value) || 0;
			const saveDex = parseInt(form.querySelector("#custom-item-bonus-save-dex")?.value) || 0;
			const saveCon = parseInt(form.querySelector("#custom-item-bonus-save-con")?.value) || 0;
			const saveInt = parseInt(form.querySelector("#custom-item-bonus-save-int")?.value) || 0;
			const saveWis = parseInt(form.querySelector("#custom-item-bonus-save-wis")?.value) || 0;
			const saveCha = parseInt(form.querySelector("#custom-item-bonus-save-cha")?.value) || 0;
			if (saveStr) options.bonusSavingThrowStr = saveStr;
			if (saveDex) options.bonusSavingThrowDex = saveDex;
			if (saveCon) options.bonusSavingThrowCon = saveCon;
			if (saveInt) options.bonusSavingThrowInt = saveInt;
			if (saveWis) options.bonusSavingThrowWis = saveWis;
			if (saveCha) options.bonusSavingThrowCha = saveCha;

			// Individual ability-check bonuses (the sibling family of the saves above)
			["Str", "Dex", "Con", "Int", "Wis", "Cha"].forEach(abl => {
				const v = parseInt(form.querySelector(`#custom-item-bonus-check-${abl.toLowerCase()}`)?.value) || 0;
				if (v) options[`bonusAbilityCheck${abl}`] = v;
			});

			// A declared setting count is the highest-priority layer of the host resolver, so a
			// DM can make ANY item hold stones without the book shipping data for it.
			// Blank means "no override" — distinct from an explicit 0, which suppresses an
			// inherited setting count on purpose.
			const rawIounSettings = (form.querySelector("#custom-item-ioun-settings")?.value ?? "").trim();
			const iounSettings = rawIounSettings === "" ? null : (parseInt(rawIounSettings) || 0);
			if (iounSettings != null) options.iounSettings = iounSettings;

			// Defenses
			const resist = [];
			form.querySelectorAll(".resist-check:checked").forEach(cb => { resist.push(cb.value); });
			if (resist.length) options.resist = resist;
			const immune = [];
			form.querySelectorAll(".immune-check:checked").forEach(cb => { immune.push(cb.value); });
			if (immune.length) options.immune = immune;
			const conditionImmune = [];
			form.querySelectorAll(".condition-immune-check:checked").forEach(cb => {
				const val = String(cb.value || "");
				const condName = val.includes("|") ? val.split("|")[0] : val;
				conditionImmune.push(condName);
			});
			if (conditionImmune.length) options.conditionImmune = conditionImmune;

			// Speed modifications
			const speedBonus = {};
			const speedWalk = parseInt(form.querySelector("#custom-item-speed-walk")?.value) || 0;
			const speedFly = parseInt(form.querySelector("#custom-item-speed-fly")?.value) || 0;
			const speedSwim = parseInt(form.querySelector("#custom-item-speed-swim")?.value) || 0;
			const speedClimb = parseInt(form.querySelector("#custom-item-speed-climb")?.value) || 0;
			const speedBurrow = parseInt(form.querySelector("#custom-item-speed-burrow")?.value) || 0;
			if (speedWalk) speedBonus.walk = speedWalk;
			if (speedFly) speedBonus.fly = speedFly;
			if (speedSwim) speedBonus.swim = speedSwim;
			if (speedClimb) speedBonus.climb = speedClimb;
			if (speedBurrow) speedBonus.burrow = speedBurrow;

			const speedStatic = {};
			const grantFly = parseInt(form.querySelector("#custom-item-grant-fly")?.value) || 0;
			const grantSwim = parseInt(form.querySelector("#custom-item-grant-swim")?.value) || 0;
			const grantClimb = parseInt(form.querySelector("#custom-item-grant-climb")?.value) || 0;
			const grantBurrow = parseInt(form.querySelector("#custom-item-grant-burrow")?.value) || 0;
			if (grantFly) speedStatic.fly = grantFly;
			if (grantSwim) speedStatic.swim = grantSwim;
			if (grantClimb) speedStatic.climb = grantClimb;
			if (grantBurrow) speedStatic.burrow = grantBurrow;

			// Speed equal-to (fly = walk, etc.)
			const speedEqual = {};
			const equalFly = form.querySelector("#custom-item-equal-fly")?.value;
			const equalSwim = form.querySelector("#custom-item-equal-swim")?.value;
			const equalClimb = form.querySelector("#custom-item-equal-climb")?.value;
			if (equalFly) speedEqual.fly = equalFly;
			if (equalSwim) speedEqual.swim = equalSwim;
			if (equalClimb) speedEqual.climb = equalClimb;

			// Speed multiply (walk x2, etc.)
			const speedMultiply = {};
			const multiplyWalk = parseFloat(form.querySelector("#custom-item-multiply-walk")?.value);
			if (multiplyWalk && multiplyWalk !== 1) speedMultiply.walk = multiplyWalk;

			if (Object.keys(speedBonus).length || Object.keys(speedStatic).length || Object.keys(speedEqual).length || Object.keys(speedMultiply).length) {
				options.modifySpeed = {};
				if (Object.keys(speedBonus).length) options.modifySpeed.bonus = speedBonus;
				if (Object.keys(speedStatic).length) options.modifySpeed.static = speedStatic;
				if (Object.keys(speedEqual).length) options.modifySpeed.equal = speedEqual;
				if (Object.keys(speedMultiply).length) options.modifySpeed.multiply = speedMultiply;
			}

			// Ability score modifications
			const abilityStatic = {};
			const setStr = parseInt(form.querySelector("#custom-item-ability-set-str")?.value);
			const setDex = parseInt(form.querySelector("#custom-item-ability-set-dex")?.value);
			const setCon = parseInt(form.querySelector("#custom-item-ability-set-con")?.value);
			const setInt = parseInt(form.querySelector("#custom-item-ability-set-int")?.value);
			const setWis = parseInt(form.querySelector("#custom-item-ability-set-wis")?.value);
			const setCha = parseInt(form.querySelector("#custom-item-ability-set-cha")?.value);
			if (!isNaN(setStr) && setStr > 0) abilityStatic.str = setStr;
			if (!isNaN(setDex) && setDex > 0) abilityStatic.dex = setDex;
			if (!isNaN(setCon) && setCon > 0) abilityStatic.con = setCon;
			if (!isNaN(setInt) && setInt > 0) abilityStatic.int = setInt;
			if (!isNaN(setWis) && setWis > 0) abilityStatic.wis = setWis;
			if (!isNaN(setCha) && setCha > 0) abilityStatic.cha = setCha;

			const abilityBonus = {};
			const bonusStr = parseInt(form.querySelector("#custom-item-ability-bonus-str")?.value) || 0;
			const bonusDex = parseInt(form.querySelector("#custom-item-ability-bonus-dex")?.value) || 0;
			const bonusCon = parseInt(form.querySelector("#custom-item-ability-bonus-con")?.value) || 0;
			const bonusInt = parseInt(form.querySelector("#custom-item-ability-bonus-int")?.value) || 0;
			const bonusWis = parseInt(form.querySelector("#custom-item-ability-bonus-wis")?.value) || 0;
			const bonusCha = parseInt(form.querySelector("#custom-item-ability-bonus-cha")?.value) || 0;
			if (bonusStr) abilityBonus.str = bonusStr;
			if (bonusDex) abilityBonus.dex = bonusDex;
			if (bonusCon) abilityBonus.con = bonusCon;
			if (bonusInt) abilityBonus.int = bonusInt;
			if (bonusWis) abilityBonus.wis = bonusWis;
			if (bonusCha) abilityBonus.cha = bonusCha;

			if (Object.keys(abilityStatic).length || Object.keys(abilityBonus).length) {
				options.ability = {};
				if (Object.keys(abilityStatic).length) options.ability.static = abilityStatic;
				// Merge bonus into ability object (not nested)
				Object.assign(options.ability, abilityBonus);
			}

			// Senses
			const senses = {};
			const senseDarkvision = parseInt(form.querySelector("#custom-item-sense-darkvision")?.value) || 0;
			const senseBlindight = parseInt(form.querySelector("#custom-item-sense-blindsight")?.value) || 0;
			const senseTremorsense = parseInt(form.querySelector("#custom-item-sense-tremorsense")?.value) || 0;
			const senseTruesight = parseInt(form.querySelector("#custom-item-sense-truesight")?.value) || 0;
			if (senseDarkvision) senses.darkvision = senseDarkvision;
			if (senseBlindight) senses.blindsight = senseBlindight;
			if (senseTremorsense) senses.tremorsense = senseTremorsense;
			if (senseTruesight) senses.truesight = senseTruesight;
			if (Object.keys(senses).length) options.senses = senses;

			// Attached spells
			if (selectedSpells.length) {
				// Convert to the attachedSpells format
				const attachedSpells = {};
				const willSpells = [];
				const dailySpells = {};
				const chargesSpells = {};

				for (const spell of selectedSpells) {
					const spellRef = spell.spellRef || `${spell.name}|${spell.source}`;
					if (spell.usageType === "will") {
						willSpells.push(spellRef);
					} else if (spell.usageType === "daily") {
						const key = `${spell.uses}${spell.recharge === "short" ? "" : "e"}`;
						if (!dailySpells[key]) dailySpells[key] = [];
						dailySpells[key].push(spellRef);
					} else if (spell.usageType === "charges") {
						const key = String(spell.uses);
						if (!chargesSpells[key]) chargesSpells[key] = [];
						chargesSpells[key].push(spellRef);
					}
				}

				if (willSpells.length) attachedSpells.will = willSpells;
				if (Object.keys(dailySpells).length) attachedSpells.daily = dailySpells;
				if (Object.keys(chargesSpells).length) attachedSpells.charges = chargesSpells;

				if (Object.keys(attachedSpells).length) {
					options.attachedSpells = {
						...(originalAttachedSpells && !Array.isArray(originalAttachedSpells)
							? MiscUtil.copyFast(originalAttachedSpells) : {}),
						...attachedSpells,
					};
					for (const key of ["will", "daily", "charges"]) {
						if (!attachedSpells[key]) delete options.attachedSpells[key];
					}
				}
			} else if (originalAttachedSpells && !Array.isArray(originalAttachedSpells)) {
				const retained = MiscUtil.copyFast(originalAttachedSpells);
				for (const key of ["will", "daily", "charges"]) delete retained[key];
				options.attachedSpells = Object.keys(retained).length ? retained : null;
			}

			const quantity = Number(form.querySelector("#custom-item-qty")?.value);
			const weight = Number(form.querySelector("#custom-item-weight")?.value);

			// Structured modifiers & effects (Bug #8) — same schema as custom abilities.
			// Drop empty/no-op rows so we never persist meaningless effects. A row needs both a
			// type AND actual behaviour (non-zero value, advantage, a roll floor, a behavioural
			// family, …) — the neutral `+0` default from createDefaultEffect must never survive
			// (Bug #2a). effectHasBehavior is the single predicate shared with canEquip.
			const hasBehavior = CustomAbilities?.effectHasBehavior
				? (eff) => CustomAbilities.effectHasBehavior(eff)
				: (eff) => eff && eff.type;
			const cleanedEffects = itemEffects
				.filter(eff => eff && eff.type && (hasBehavior(eff)
					|| seededEffects.some(original => JSON.stringify(original) === JSON.stringify(eff))))
				.map(eff => JSON.parse(JSON.stringify(eff)));
			if (cleanedEffects.length) options.effects = cleanedEffects;
			const cleanedPowers = this._serializeCustomItemPowers(itemPowers);
			if (cleanedPowers.length) options.itemPowers = cleanedPowers;

			// Creation-time upgrades & empowerment (#15) — applied AFTER the item is created,
			// bypassing cost/prerequisites. Only populated when the upgrades section was shown.
			// In EDIT mode (#6) ALWAYS forward the (possibly empty) selection when the section was
			// shown, so the save-time diff can ADD newly-checked upgrades AND REMOVE ones the user
			// un-checked. `_pendingGemstone: null` is meaningful in edit mode (un-socket request).
			if (isEdit && upgradesSectionShown) {
				options._pendingUpgrades = pendingUpgrades.slice();
				options._pendingGemstone = pendingGemstone || null;
			} else {
				if (pendingUpgrades.length) options._pendingUpgrades = pendingUpgrades.slice();
				if (pendingGemstone) options._pendingGemstone = pendingGemstone;
			}

			return {name, quantity, weight, options, speedMode: speedMode.value, baseItem: selectedBaseItem};
		};
		draftBaseline = getDraft();
		isDraftDirty = () => JSON.stringify(getDraft()) !== JSON.stringify(draftBaseline);
		const errorsEl = e_({outer: `<div class="charsheet__custom-item-errors" role="alert" hidden></div>`});
		modalInner.insertBefore(errorsEl, nav);
		const focusErrorField = field => {
			const target = form.querySelector(field);
			const group = target?.closest(".charsheet__custom-item-group");
			if (group) setGroupOpen(group, true);
			const control = target?.matches("input, select, textarea, button")
				? target
				: target?.querySelector("input, select, textarea, button");
			control?.scrollIntoView({block: "center"});
			control?.focus();
		};
		const showErrors = (errors) => {
			errorsEl.hidden = !errors.length;
			errorsEl.replaceChildren();
			for (const error of errors) {
				const link = e_({tag: "button",
					clazz: "charsheet__custom-item-error-link",
					txt: error.message,
					attr: {type: "button"}});
				link.addEventListener("click", () => focusErrorField(error.field));
				errorsEl.append(link);
			}
			nav.querySelectorAll(".charsheet__custom-item-nav-btn").forEach(btn => {
				const group = form.querySelector(`#${btn.getAttribute("aria-controls")}`);
				btn.classList.toggle("charsheet__custom-item-nav-btn--invalid",
					errors.some(error => group?.contains(form.querySelector(error.field))));
			});
		};
		updateDraftSummary = () => {
			const draft = getDraft();
			const validation = this._validateCustomItemDraft(draft);
			const item = draft.options;
			const addLine = (label, value) => {
				const row = e_({outer: `<div class="charsheet__custom-item-summary-line"></div>`});
				const heading = document.createElement("strong");
				heading.textContent = label;
				const detail = document.createElement("span");
				detail.textContent = value;
				row.append(heading, detail);
				summaryBody.append(row);
			};
			summaryBody.replaceChildren();
			addLine("Item", `${draft.name || "Unnamed"} · ${selectedType}${selectedBaseItem ? ` · based on ${selectedBaseItem.name} | ${selectedBaseItem.source}` : ""}`);
			addLine("Wear", item.requiresAttunement ? "Equip and attune for effects" : "Equip for effects");
			if (selectedType === "weapon") {
				addLine("Base damage", `${item.dmg1} ${Parser.dmgTypeToFull(item.dmgType)}`);
				for (const rider of item.damageRiders || []) {
					const conditions = rider.conditions || {};
					const power = itemPowers.find(it => it.id === conditions.powerId);
					const gates = [
						conditions.powerId && (power ? `${power.name} active${editItemId && prefillItem?.itemPowerStates?.[power.id]?.active ? " now" : " (off until activated)"}` : "UNRESOLVED power"),
						conditions.criticalOnly && "critical hit (dice roll once)",
						conditions.oncePerTurn && "once per turn",
						conditions.targetCreatureType && `${conditions.targetCreatureType} target (chosen at roll)`,
					].filter(Boolean);
					addLine("Extra dice", `${rider.dice || "Dice needed"} ${rider.damageType} · ${gates.length ? `only if ${gates.join(" AND ")}` : "always on"}`);
				}
			}
			const speedPower = itemPowers.find(it => it.effectType === "modifySpeed");
			if (item.modifySpeed) {
				addLine("Speed", speedPower
					? `${speedPower.name} · ${speedPower.actionType} · only while active${editItemId && prefillItem?.itemPowerStates?.[speedPower.id]?.active ? " now" : " (currently off)"}${speedPower.isReferenceOnly ? " (UNRESOLVED)" : ""}`
					: "Passive while equipped / attuned");
			}
			addLine("Bonuses & effects", `${item.effects?.length || 0} structured effect(s) · ${item.resist?.length || 0} damage resistance(s)`);
			addLine("Powers & spells", `${itemPowers.filter(it => !it.isReferenceOnly).length} operational, ${itemPowers.filter(it => it.isReferenceOnly).length} reference-only · ${selectedSpells.length} selected spell uses`);
			if (item.charges) addLine("Charges", `${item.charges} maximum · ${item.recharge || "manual recharge"}`);
			if (itemPowers.some(it => it.isReferenceOnly)) addLine("Rules to resolve", "Reference-only powers are shown for manual use, not activated automatically.");
			if (validation.length) addLine("Needs attention", validation.map(error => error.message).join(" "));
			const changed = this._getCustomItemDraftPatch(draftBaseline, draft);
			addLine("Changes", isDraftDirty() ? `${Object.keys(changed).length || 1} draft field(s); not saved` : "No unsaved changes");
			if (!errorsEl.hidden) showErrors(validation);
		};
		form.addEventListener("input", updateDraftSummary);
		form.addEventListener("change", updateDraftSummary);
		updateDraftSummary();
		form.querySelectorAll(".charsheet__custom-item-field > label:not([for])").forEach(label => {
			const control = label.parentElement?.querySelector("input[id], select[id], textarea[id]");
			if (control && !label.contains(control)) label.htmlFor = control.id;
		});
		btnCreate.addEventListener("click", async () => {
			const draft = getDraft();
			const {name, quantity, weight, options} = draft;
			const errors = this._validateCustomItemDraft(draft);
			if (errors.length) {
				showErrors(errors);
				focusErrorField(errors[0].field);
				return;
			}
			if (Array.isArray(originalAttachedSpells) && options.attachedSpells) {
				JqueryUtil.doToast({type: "warning", content: "This item uses a legacy spell list. Create a separate item to add selectable spell uses without changing its rules."});
				return;
			}
			btnCreate.disabled = true;
			try {
				await this._pSaveCustomItem(name, quantity, weight, options, editItemId, {
					baseItem: selectedBaseItem,
					baseline: draftBaseline,
				});
			} catch (error) {
				const message = error?.message || "The item could not be saved.";
				showErrors([{field: "#custom-item-name", message}]);
				JqueryUtil.doToast({type: "danger", content: message});
				return;
			} finally {
				btnCreate.disabled = false;
			}
			JqueryUtil.doToast({type: "success", content: isEdit ? `Updated ${name}!` : `Created ${name}!`});
			doClose(true);
		});

		const footer = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3 gap-2 charsheet__custom-item-footer">
			${btnCancel}
			${btnCreate}
		</div>`;
		modalInner.append(footer);
	}

	/**
	 * Attach a live, signed numeric preview (e.g. "+3" / "-2") next to every legacy bonus input
	 * tagged with `.charsheet__signed-input` in the custom-item modal (Bug #1). The preview makes
	 * it obvious that these fields accept negatives as well as larger positives now that their
	 * artificial min/max caps have been relaxed. Pure DOM decoration — it never mutates the input
	 * value, only mirrors it, so save/restore logic is untouched.
	 * @param {HTMLElement} form
	 */
	_decorateSignedBonusInputs (form) {
		if (!form?.querySelectorAll) return;
		const fmt = globalThis.CharacterSheetCustomAbilities?.formatEffectBonus
			|| ((v) => { const n = parseInt(v, 10); return !Number.isFinite(n) || n === 0 ? "0" : (n > 0 ? `+${n}` : `${n}`); });
		form.querySelectorAll(".charsheet__signed-input").forEach(input => {
			if (input.nextElementSibling?.classList?.contains("charsheet__signed-preview")) return;
			const preview = document.createElement("span");
			preview.className = "charsheet__signed-preview ve-muted";
			preview.title = "Signed value — negatives and larger bonuses are allowed";
			const update = () => {
				const raw = input.value;
				preview.textContent = (raw === "" || raw == null) ? "" : fmt(raw);
			};
			input.after(preview);
			input.addEventListener("input", update);
			update();
		});
	}

	/**
	 * Prefill the custom-item form's DOM fields from a {type, options} seed produced by
	 * _seedOptionsFromItem(). Best-effort and defensive: every field access is guarded so a
	 * partially-rendered form (or missing optional sections) never throws.
	 * @param {HTMLElement} form
	 * @param {{name?: string, quantity?: number, weight?: number, type?: string, options?: object}} seed
	 */
	_prefillCustomItemForm (form, seed) {
		if (!form || !seed) return;
		// A host's granted bonuses are MATERIALISED on the row (base + one per set stone), so the
		// raw value is not the number the item actually has — it is the number it has *right now*,
		// with stones in it. Prefilling the editor with that inflated value would invite the player
		// to "correct" it and permanently bake a stone's contribution into the base. Show the base.
		const o = seed.options?.iounBaseBonuses
			? {...seed.options, ...seed.options.iounBaseBonuses}
			: (seed.options || {});
		const numOf = (v) => {
			if (v == null) return "";
			const n = parseInt(String(v).replace("+", ""));
			return isNaN(n) ? "" : n;
		};
		const setVal = (sel, val) => {
			const el = form.querySelector(sel);
			if (el != null && val != null && val !== "") {
				el.value = String(val);
				// Notify any live decorations (e.g. the signed-bonus preview) bound to this input.
				el.dispatchEvent?.(new Event("input", {bubbles: true}));
			}
		};
		const setChk = (sel, val) => {
			const el = form.querySelector(sel);
			if (el) el.checked = !!val;
		};

		// Basic info
		setVal("#custom-item-name", seed.name);
		setVal("#custom-item-qty", seed.quantity || 1);
		setVal("#custom-item-weight", seed.weight || 0);
		setVal("#custom-item-value", o.value != null ? o.value / 100 : "");
		setVal("#custom-item-material", o.material?.name ? `${o.material.name}|${o.material.source || "TGTT"}` : "");
		setVal("#custom-item-rarity", o.rarity);
		setChk("#custom-item-attunement", o.requiresAttunement);
		setVal("#custom-item-desc", o.entries);

		// Weapon
		setVal("#custom-item-weapon-cat", o.weaponCategory);
		setVal("#custom-item-damage", o.dmg1);
		setVal("#custom-item-dmg-type", o.dmgType);
		setVal("#custom-item-range", o.range);
		setVal("#custom-item-weapon-bonus", numOf(o.bonusWeapon));
		setVal("#custom-item-bonus-attack", numOf(o.bonusWeaponAttack));
		setVal("#custom-item-bonus-damage", numOf(o.bonusWeaponDamage));
		setVal("#custom-item-crit-damage", o.bonusWeaponCritDamage);
		// Weapon mastery + properties are checkbox grids — tick the boxes the item carries so the
		// editor faithfully reflects (and on save re-emits) them instead of silently clearing.
		const checkValues = (selBase, values) => {
			if (!values?.length) return;
			const wanted = new Set(values.map(v => String(v).toLowerCase()));
			const wantedCodes = new Set([...wanted].map(value => value.split("|")[0]));
			(form.querySelectorAll?.(selBase) || []).forEach?.(cb => {
				const value = String(cb.value).toLowerCase();
				if (wanted.has(value) || wantedCodes.has(value.split("|")[0])) cb.checked = true;
			});
		};
		checkValues(".weapon-mastery-check", o.mastery);
		checkValues(".weapon-prop-check", o.property);

		// Armor / shield
		if (seed.type === "armor") {
			setVal("#custom-item-armor-type", o.armorType);
			setVal("#custom-item-ac", o.ac);
			setVal("#custom-item-armor-bonus", numOf(o.bonusAc));
			setVal("#custom-item-str-req", o.strength);
			setChk("#custom-item-stealth-dis", o.stealth);
		} else if (seed.type === "shield") {
			setVal("#custom-item-shield-ac", o.ac);
			setVal("#custom-item-shield-bonus", numOf(o.bonusAc));
		}

		// Magic bonuses
		setVal("#custom-item-bonus-spell-attack", numOf(o.bonusSpellAttack));
		setVal("#custom-item-bonus-spell-dc", numOf(o.bonusSpellSaveDc));
		setVal("#custom-item-bonus-save-all", numOf(o.bonusSavingThrow));
		setVal("#custom-item-bonus-concentration", numOf(o.bonusSavingThrowConcentration));
		setVal("#custom-item-bonus-checks", numOf(o.bonusAbilityCheck));
		if (o.critThreshold) setVal("#custom-item-crit-threshold", o.critThreshold);
		setVal("#custom-item-bonus-save-str", numOf(o.bonusSavingThrowStr));
		setVal("#custom-item-bonus-save-dex", numOf(o.bonusSavingThrowDex));
		setVal("#custom-item-bonus-save-con", numOf(o.bonusSavingThrowCon));
		setVal("#custom-item-bonus-save-int", numOf(o.bonusSavingThrowInt));
		setVal("#custom-item-bonus-save-wis", numOf(o.bonusSavingThrowWis));
		setVal("#custom-item-bonus-save-cha", numOf(o.bonusSavingThrowCha));
		["Str", "Dex", "Con", "Int", "Wis", "Cha"].forEach(abl => setVal(`#custom-item-bonus-check-${abl.toLowerCase()}`, numOf(o[`bonusAbilityCheck${abl}`])));
		// The field is an OVERRIDE, not a mirror. An item whose settings come from the built-in
		// registry or from brew data must show that count — but as a placeholder, so saving
		// without touching the field leaves the inherited value inherited rather than freezing
		// today's number into the row.
		const eleIounSettings = /** @type {HTMLInputElement} */ (form.querySelector("#custom-item-ioun-settings"));
		if (eleIounSettings) {
			eleIounSettings.value = o.iounSettings == null ? "" : String(numOf(o.iounSettings));
			const policy = this._state?.getIounHostPolicy?.(seed?.item || o) || null;
			const inherited = (policy && policy.origin !== "user") ? policy.settings : 0;
			eleIounSettings.placeholder = String(inherited || 0);
			if (policy?.isMatrix) {
				eleIounSettings.disabled = true;
				eleIounSettings.value = "";
			} else eleIounSettings.disabled = false;
			const eleOrigin = form.querySelector("#custom-item-ioun-settings-origin");
			if (eleOrigin) {
				if (policy?.isMatrix) {
					eleOrigin.textContent = `This matrix has ${policy.settings} seat${policy.settings === 1 ? "" : "s"} from its incorporated Ioun Sand. Edit the sand amount in the Material picker.`;
				} else {
					eleOrigin.textContent = inherited
						? `This item already provides ${inherited} setting${inherited === 1 ? "" : "s"} from ${policy.origin === "registry" ? "its own rules" : "its item data"}. Leave blank to keep that; enter a number to override it.`
						: "";
				}
			}
		}

		// Charges
		if (o.charges || o.chargesMaxMode === "abilityMod") {
			setVal("#custom-item-charges", o.charges);
			setVal("#custom-item-recharge", o.recharge);
			setVal("#custom-item-recharge-amount", o.rechargeAmount);
			const chargesMode = o.chargesMaxMode === "abilityMod" ? "abilityMod" : "fixed";
			setVal("#custom-item-charges-mode", chargesMode);
			if (o.chargesMaxAbility) setVal("#custom-item-charges-ability", o.chargesMaxAbility);
			const chargesAbilityField = form.querySelector?.("#custom-item-charges-ability-field");
			const chargesFixedInput = form.querySelector?.("#custom-item-charges");
			if (chargesAbilityField) chargesAbilityField.style.display = chargesMode === "abilityMod" ? "" : "none";
			if (chargesFixedInput?.parentElement) chargesFixedInput.parentElement.style.display = chargesMode === "abilityMod" ? "none" : "";
		}
		setChk("#custom-item-focus", o.focus);
		setChk("#custom-item-cursed", o.curse);
		setChk("#custom-item-sentient", o.sentient);

		// Defenses (checkboxes)
		const checkList = (selBase, values, accessor) => {
			if (!values?.length) return;
			const wanted = new Set(values.map(accessor).filter(Boolean).map(s => String(s).toLowerCase()));
			(form.querySelectorAll?.(selBase) || []).forEach?.(cb => {
				if (wanted.has(String(cb.value).toLowerCase())) cb.checked = true;
			});
		};
		const dmgAccessor = (d) => typeof d === "string" ? d : (d?.resist || d?.immune || d?.vulnerable || d?.type || "");
		checkList(".resist-check", o.resist, dmgAccessor);
		checkList(".immune-check", o.immune, dmgAccessor);
		checkList(".condition-immune-check", o.conditionImmune, (c) => {
			const name = typeof c === "string" ? c : (c?.conditionImmune || c?.type || "");
			return name;
		});

		// Speed
		const ms = o.modifySpeed || {};
		setVal("#custom-item-speed-walk", ms.bonus?.walk);
		setVal("#custom-item-speed-fly", ms.bonus?.fly);
		setVal("#custom-item-speed-swim", ms.bonus?.swim);
		setVal("#custom-item-speed-climb", ms.bonus?.climb);
		setVal("#custom-item-speed-burrow", ms.bonus?.burrow);
		setVal("#custom-item-grant-fly", ms.static?.fly);
		setVal("#custom-item-grant-swim", ms.static?.swim);
		setVal("#custom-item-grant-climb", ms.static?.climb);
		setVal("#custom-item-grant-burrow", ms.static?.burrow);
		setVal("#custom-item-equal-fly", ms.equal?.fly);
		setVal("#custom-item-equal-swim", ms.equal?.swim);
		setVal("#custom-item-equal-climb", ms.equal?.climb);
		setVal("#custom-item-multiply-walk", ms.multiply?.walk);

		// Ability scores
		const ab = o.ability || {};
		setVal("#custom-item-ability-set-str", ab.static?.str);
		setVal("#custom-item-ability-set-dex", ab.static?.dex);
		setVal("#custom-item-ability-set-con", ab.static?.con);
		setVal("#custom-item-ability-set-int", ab.static?.int);
		setVal("#custom-item-ability-set-wis", ab.static?.wis);
		setVal("#custom-item-ability-set-cha", ab.static?.cha);
		for (const abbr of ["str", "dex", "con", "int", "wis", "cha"]) {
			if (typeof ab[abbr] === "number" && ab[abbr]) setVal(`#custom-item-ability-bonus-${abbr}`, ab[abbr]);
		}

		// Senses
		const s = o.senses || {};
		setVal("#custom-item-sense-darkvision", s.darkvision);
		setVal("#custom-item-sense-blindsight", s.blindsight);
		setVal("#custom-item-sense-tremorsense", s.tremorsense);
		setVal("#custom-item-sense-truesight", s.truesight);
	}

	_changeQuantity (itemId, delta) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		if (!item) return;

		const newQuantity = Math.max(0, item.quantity + delta);

		if (newQuantity <= 0) {
			this._removeItem(itemId);
		} else {
			this._state.setItemQuantity(itemId, newQuantity);
			this._renderItemList();
			this._updateEncumbrance();
			this._page.saveCharacter();
		}
	}

	static getItemWithSelectedSpell (item, spell) {
		if (!item || !spell?.name) return item;
		return {
			...item,
			selectedSpell: {
				name: spell.name,
				source: spell.source || "PHB",
				level: Number(spell.level ?? item.spellScrollLevel ?? 0),
			},
		};
	}

	_getItemSpellCandidates (item) {
		const targetLevel = Number(item?.spellScrollLevel);
		if (!Number.isInteger(targetLevel) || targetLevel < 0) return [];
		const spells = this._page.getSpells?.() || this._page?._spellsData || [];
		return spells
			.filter(spell => Number(spell.level) === targetLevel)
			.sort((a, b) => a.name.localeCompare(b.name) || String(a.source || "").localeCompare(String(b.source || "")));
	}

	async _pAddItemWithChoices (item) {
		let configured = item;
		if (configured?.spellScrollLevel != null && !configured.attachedSpells && !configured.selectedSpell) {
			const selectedSpell = await this._pChooseSpellForItem(configured);
			if (!selectedSpell) return false;
			configured = CharacterSheetInventory.getItemWithSelectedSpell(configured, selectedSpell);
		}

		if (configured?.ability?.choose?.length && !CharacterSheetState._hasResolvedItemAbilityChoices(configured)) {
			const selectedAbilityChoices = await this._pChooseAbilitiesForItem(configured);
			if (!selectedAbilityChoices) return false;
			configured = {...configured, selectedAbilityChoices};
		}

		if (configured?.grantsLanguage && !CharacterSheetState.getItemGrantedLanguages(configured).length) {
			const selectedLanguage = await this._pChooseLanguageForItem(configured);
			if (!selectedLanguage) return false;
			configured = {...configured, selectedLanguage};
		}

		this._addItem(configured);
		return true;
	}

	async _pChooseAbilitiesForItem (item) {
		const selected = [];
		for (const choice of item.ability?.choose || []) {
			const count = Math.max(1, Number(choice.count) || 1);
			const amount = Number(choice.amount) || 1;
			for (let i = 0; i < count; i++) {
				const available = (choice.from || []).filter(ability => !selected.some(it => it.ability === ability));
				if (!available.length) return null;
				const ability = await InputUiUtil.pGetUserEnum({
					title: `Choose an Ability for ${item.name}`,
					htmlDescription: `Choose ${count > 1 ? `${i + 1} of ${count}: ` : ""}an ability to increase by ${amount}.`,
					values: available,
					fnDisplay: value => Parser.attAbvToFull(value),
					isResolveItem: true,
				});
				if (!ability) return null;
				selected.push({ability, amount});
			}
		}
		return selected;
	}

	async _pChooseLanguageForItem (item) {
		const languages = this._page.getLanguagesList?.() || [];
		const values = languages.map(language => language.name).filter(Boolean);
		if (!values.length) {
			JqueryUtil.doToast({type: "danger", content: `No languages are available for ${item.name}.`});
			return null;
		}
		return InputUiUtil.pGetUserEnum({
			title: `Choose a Language for ${item.name}`,
			htmlDescription: "Choose the language granted while this item is equipped and active.",
			values,
			fnDisplay: value => value,
			isResolveItem: true,
		});
	}

	async _pChooseSpellForItem (item) {
		const candidates = this._getItemSpellCandidates(item);
		if (!candidates.length) {
			JqueryUtil.doToast({
				type: "danger",
				content: `No level ${item.spellScrollLevel} spells are available for ${item.name}.`,
			});
			return null;
		}

		const {eleModalInner: modalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: `Choose the Spell for ${item.name}`,
			isMinHeight0: true,
		});
		let selected = null;
		const search = e_({
			tag: "input",
			clazz: "ve-form-control mb-2",
			attrs: {type: "search", placeholder: `Search level ${item.spellScrollLevel} spells...`},
		});
		const list = e_({tag: "div", clazz: "charsheet__modal-list"});
		const footer = e_({tag: "div", clazz: "ve-flex-v-center ve-flex-h-right mt-3"});
		const cancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Cancel"});
		cancel.addEventListener("click", () => doClose(false));
		footer.append(cancel);

		const render = () => {
			const term = search.value.trim().toLowerCase();
			list.innerHTML = "";
			for (const spell of candidates.filter(candidate =>
				!term
				|| candidate.name.toLowerCase().includes(term)
				|| String(candidate.source || "").toLowerCase().includes(term))) {
				const row = e_({tag: "button", clazz: "charsheet__modal-list-item ve-btn ve-btn-default w-100"});
				const name = e_({tag: "span", clazz: "bold", text: spell.name});
				const source = e_({tag: "span", clazz: "ve-muted ve-small", text: Parser.sourceJsonToAbv(spell.source)});
				row.append(name, source);
				row.addEventListener("click", () => {
					selected = spell;
					doClose(true);
				});
				list.append(row);
			}
			if (!list.childElementCount) list.append(e_({tag: "div", clazz: "ve-muted p-2", text: "No matching spells."}));
		};

		search.addEventListener("input", render);
		render();
		modalInner.append(
			e_({tag: "p", clazz: "ve-small mb-2", text: `Select the level ${item.spellScrollLevel} spell bound to this item. This choice is saved with the inventory item.`}),
			search,
			list,
			footer,
		);
		search.focus();
		await pGetResolved();
		return selected;
	}

	async _toggleEquipped (itemId) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		if (!item) return;
		const modelWeaponStatus = this._state.getEfaArmorerModelWeaponInventoryStatus?.(item);
		if (modelWeaponStatus) {
			JqueryUtil.doToast({
				type: "warning",
				content: `${item.name} is a derived Armor Model component and cannot be equipped independently.`,
			});
			return;
		}
		const arcaneArmorStatus = this._state.getEfaArcaneArmorBindingStatus?.();
		if (arcaneArmorStatus?.boundItemId === itemId) {
			const power = this._state.getItemPowers?.().find(candidate =>
				candidate.itemId === itemId
				&& candidate.efaArcaneArmorAction === (item.equipped ? "doff" : "don"));
			if (power) this._pInvokeItemPower(itemId, power.id);
			return;
		}

		const newEquipped = !item.equipped;
		if (newEquipped && item._summonedSpell?.status === "released") {
			JqueryUtil.doToast({type: "warning", content: `${item.name} was released and cannot be picked back up. Re-summon it from Attacks after it dissipates at the end of the turn.`});
			return;
		}

		if (this._state.getShieldMaterialProfile?.(item)?.flexible) {
			const options = ["bonus", "action"].filter(type => this._state.isActionTypeAvailable(type, {trackOnlyInCombat: true}));
			let action = options[0];
			if (this._state.isInCombat() && options.length > 1) {
				action = await InputUiUtil.pGetUserEnum({
					title: `${newEquipped ? "Don" : "Doff"} Shield`,
					values: options,
					fnDisplay: type => type === "bonus" ? "Bonus Action" : "Action",
				});
				if (action == null) return;
			}
			if (!action) {
				JqueryUtil.doToast({type: "warning", content: "You need an available Action or Bonus Action to don or doff this shield."});
				return;
			}
			const receipt = this._state.donOrDoffFlexibleShield(itemId, newEquipped, action);
			if (!receipt.ok) {
				JqueryUtil.doToast({
					type: "warning",
					content: receipt.reason === "action-unavailable"
						? "That action is no longer available."
						: "The shield changed. Try equipping or unequipping it again.",
				});
				return;
			}
			this._finishEquipmentChange(itemId, ".charsheet__item-equip");
			return;
		}

		// If equipping armor, unequip other armor
		if (newEquipped && item.armor) {
			items.forEach(other => {
				if (other.id !== itemId && other.armor && other.equipped) {
					this._state.setItemEquipped(other.id, false);
				}
			});
		}

		this._state.setItemEquipped(itemId, newEquipped);
		// Equipping a quiver auto-places loose compatible ammunition into it, so the
		// player doesn't have to manually fill it before a ranged attack.
		if (newEquipped && this._state.isQuiver?.(item)) {
			const placed = this._state.autoPlaceAmmunitionInQuiver?.(itemId) || 0;
			if (placed > 0 && typeof JqueryUtil !== "undefined" && JqueryUtil.doToast) {
				JqueryUtil.doToast({type: "success", content: `Placed ${placed} ammunition ${placed === 1 ? "stack" : "stacks"} in ${item.name}.`});
			}
		}
		this._finishEquipmentChange(itemId, ".charsheet__item-equip");
	}

	_finishEquipmentChange (itemId, selector) {
		const active = globalThis.document?.activeElement;
		const focus = active?.matches(selector) && active.closest("[data-item-id]")?.dataset.itemId === itemId;
		// Page synchronizes derived bonuses before painting the sheet, including Inventory.
		this._page.renderCharacter();
		this._page.saveCharacter();
		if (focus) document.querySelector(`#charsheet-inventory-list [data-item-id="${CSS.escape(itemId)}"] ${selector}`)?.focus({preventScroll: true});
	}

	async _toggleAttuned (itemId) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		const requiresGemstoneAttunement = item?.socketedGemstones?.some(gem => CharacterSheetUpgrades?.getGemstoneDescriptor?.(gem)?.requiresAttunement);
		if (!item || (!item.requiresAttunement && !requiresGemstoneAttunement)) return;

		// If trying to attune (not un-attune), check requirements
		if (!item.attuned) {
			const itemData = item.item || item;
			if (this._state.getIounBondPolicy?.(itemData)?.usesBond) {
				JqueryUtil.doToast({type: "info", content: `${item.name} must form an Ioun bond before it becomes attuned.`});
				this._page?._ioun?.openModal?.();
				return;
			}
			// Check attunement limit (base 3, can be higher for Artificers). Items whose own
			// rules exempt them from the limit (e.g. an Ioun bond) bypass this check.
			if (!this._state.isAttunementExempt(itemData)) {
				const currentAttuned = this._state.getAttunedCount();
				const maxAttuned = this._state.getMaxAttunement();
				if (currentAttuned >= maxAttuned) {
					JqueryUtil.doToast({type: "warning", content: `Cannot attune to more than ${maxAttuned} items!`});
					return;
				}
			}

			// Check attunement requirements (class, race, spellcasting, etc.)
			const {canAttune, reasons} = this._state.meetsAttunementRequirements(itemData);
			if (!canAttune && reasons.length > 0) {
				JqueryUtil.doToast({
					type: "warning",
					content: `Cannot attune to ${item.name}: ${reasons.join(", ")}`,
				});
				return;
			}
		}

		// Breaking a bond is not the mirror image of un-attuning. Un-attuning costs a short
		// rest to undo; a broken bond costs days of consecutive orbit to reform, so it must
		// never be one unguarded click on a button the reader may have aimed at "Equip".
		if (item.attuned && this._state.getIounBondPolicy?.(item.item || item)?.usesBond) {
			return this._pWithItemChoice(itemId, async isCurrent => {
				const isConfirmed = await InputUiUtil.pGetUserBoolean({
					title: "End Ioun bond?",
					htmlDescription: `Ending your bond with <b>${(item.name || "this stone").qq()}</b> stops it conferring anything, and reforming the bond takes days of consecutive orbit.`,
					textYes: "End bond",
					textNo: "Keep bond",
				});
				if (!isConfirmed || !isCurrent()) return;
				this._state.setItemAttuned(itemId, false);
				this._finishEquipmentChange(itemId, ".charsheet__item-attune");
			});
		}

		this._state.setItemAttuned(itemId, !item.attuned);
		this._finishEquipmentChange(itemId, ".charsheet__item-attune");
	}

	// Inventory IDs can survive a reload or exist on a different character. Hold
	// the original row only while the choice is open, never across unrelated uses.
	_getItemChoice (itemId) {
		const state = this._state;
		const findRow = () => {
			const matches = state.getInventory().filter(it => it.id === itemId);
			return matches.length === 1 ? matches[0] : null;
		};
		const row = findRow();
		if (!row?.item || row.quantity <= 0) return null;
		const data = state._data;
		const ownerId = state.getId();
		const characterId = this._page._currentCharacterId;
		const generation = this._page._characterLoadGeneration;
		const {item, quantity, equipped, attuned} = row;
		const original = JSON.stringify(item);
		const isOwner = () => this._state === state && state._data === data && state.getId() === ownerId
			&& (!this._page.getState || this._page.getState() === state)
			&& this._page._currentCharacterId === characterId && this._page._characterLoadGeneration === generation;
		const isCurrent = () => isOwner() && findRow() === row && row.item === item && row.equipped === equipped
			&& row.attuned === attuned && row.quantity === quantity && JSON.stringify(item) === original;
		return {isCurrent, isOwner};
	}

	async _pWithItemChoice (itemId, action) {
		const choice = this._getItemChoice(itemId);
		if (!choice?.isOwner()) {
			JqueryUtil.doToast({type: "warning", content: "Can't identify the character or item. Check the inventory."});
			return false;
		}
		this._pendingItemChoices ||= new Map();
		if (this._pendingItemChoices.get(itemId)?.isOwner()) return false;
		const isCurrent = () => {
			if (choice.isCurrent()) return true;
			JqueryUtil.doToast({type: "warning", content: "The item or character changed. Check the inventory and choose again."});
			return false;
		};
		this._pendingItemChoices.set(itemId, choice);
		try {
			return await action(isCurrent, choice);
		} finally {
			if (this._pendingItemChoices.get(itemId) === choice) this._pendingItemChoices.delete(itemId);
		}
	}

	async _pSaveItemStatus () {
		const data = this._state._data;
		const generation = this._page._characterLoadGeneration;
		const characterId = this._page._currentCharacterId;
		let saved;
		try {
			saved = this._page.saveCharacter
				? await this._page.saveCharacter()
				: await this._page._saveCurrentCharacter?.({isReturnStatus: true});
		} catch (error) {
			saved = false;
			// eslint-disable-next-line no-console
			console.error("[CharSheet Inventory] Could not save item use", error);
		}
		if (this._state._data !== data || this._page._characterLoadGeneration !== generation || this._page._currentCharacterId !== characterId) {
			return {warning: true, status: "Character changed. Check the original sheet before repeating."};
		}
		if (saved === true) return {warning: false, status: "Saved"};
		return {warning: true, status: saved === false ? "Not saved. Retry saving or export a backup. Don't repeat the action." : "Save not confirmed"};
	}

	async _pSaveItemResult (message, type = "info") {
		const {warning, status} = await this._pSaveItemStatus();
		JqueryUtil.doToast({
			type: warning ? "warning" : type,
			content: this.constructor._escapeGeneratedItemText(`${message} · ${status}`),
		});
	}

	async _pAdjustGem (itemId, {gemAction, gemInstanceId}) {
		const gems = this._state.getSocketedGemstones(itemId);
		const gem = gems[0];
		if (!gemInstanceId || gems.length !== 1 || gem.gemInstanceId !== gemInstanceId
			|| this._state._findGemstoneByInstanceId(gemInstanceId)?.gem !== gem
			|| !["use-charge", "restore-charge", "use-daily"].includes(gemAction)) {
			JqueryUtil.doToast({type: "warning", content: "The socket changed. Check the item and choose again."});
			return;
		}
		const before = gem.chargesCurrent;
		if (gemAction === "restore-charge") {
			const key = CharacterSheetUpgrades.getGemstoneDescriptor(gem)?.resource?.key || "charges";
			this._state.setResourceCurrent(`gem:${gemInstanceId}:${key}`, before + 1);
		} else {
			const result = gemAction === "use-daily"
				? this._state.useGemstoneDaily(itemId, gem.name)
				: this._state.useGemstoneCharge(itemId, gem.name);
			if (!result.success) {
				JqueryUtil.doToast({type: "warning", content: result.error});
				return;
			}
		}
		if (gem.chargesCurrent === before) {
			JqueryUtil.doToast({type: "warning", content: "No charge changed. Check the gemstone's remaining uses."});
			return;
		}
		const message = `${gem.name} · Uses ${before} → ${gem.chargesCurrent}/${gem.chargesMax}`;
		this._renderItemList();
		this._page._refreshResourceDisplays?.();
		this._page._combat?.renderCombatItemPowers?.();
		await this._pSaveItemResult(message);
	}

	_useCharge (itemId) { return this._pAdjustCharge(itemId, -1); }
	_restoreCharge (itemId) { return this._pAdjustCharge(itemId, 1); }

	async _pAdjustCharge (itemId, delta) {
		const item = this._state.getItemRaw(itemId);
		if (!item?.charges) return;
		const current = item.chargesCurrent ?? item.charges;
		if (current + delta < 0 || current + delta > item.charges) {
			const reason = delta < 0 ? "has no charges remaining" : "is already at full charges";
			JqueryUtil.doToast({type: "warning", content: `${this.constructor._escapeGeneratedItemText(item.name)} ${reason}.`});
			return;
		}

		this._state.setItemCharges(itemId, current + delta);
		this._renderItemList();
		this._page._combat?.renderCombatItemPowers?.();
		const label = item.chargeName ? `${item.chargeName} on ${item.name}` : item.name;
		await this._pSaveItemResult(`${label} · Charges ${current} → ${current + delta}/${item.charges}`);
	}

	/**
	 * Recharge an item via its periodic-recharge formula. Routes through the canonical
	 * `state.rechargeItemCharges()` so the parse/roll/clamp logic is shared with rests.
	 * For dice recharges the roll is previewed (no mutation), confirmed, then committed
	 * reusing the SAME rolled amount (rolled exactly once). Cancelling mutates nothing.
	 * Fixed / to-full recharges apply directly. Committed recharges are logged to the
	 * public roll history.
	 * @param {string} itemId
	 */
	async _pRechargeItemCharges (itemId) {
		return this._pWithItemChoice(itemId, isCurrent => this._pConfirmRecharge(itemId, isCurrent));
	}

	async _pConfirmRecharge (itemId, isCurrent) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		if (!item || !item.charges || !item.recharge) return;

		if ((item.chargesCurrent ?? item.charges) >= item.charges) {
			JqueryUtil.doToast({type: "warning", content: `${item.name} is already at full charges!`});
			return;
		}

		const formula = CharacterSheetState.getItemRechargeFormula(item);
		// Preview without mutating — this performs the single dice roll (if any).
		const preview = this._state.rechargeItemCharges(itemId, {commit: false});
		if (!preview || !preview.didChange) {
			JqueryUtil.doToast({type: "warning", content: `${item.name}: nothing to recharge.`});
			return;
		}

		let result = preview;
		if (preview.isDice) {
			// Show the rolled value and let the user confirm before committing.
			const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
				title: `Recharge ${item.name}`,
				htmlDescription: `
					<p>Rolled <strong>${formula}</strong> → <strong>${preview.rolls.join(" + ")}</strong> = <strong>${preview.amount}</strong> charge${preview.amount === 1 ? "" : "s"}.</p>
					<p>Charges: ${preview.previous} → <strong>${preview.newCharges}</strong> / ${item.charges}</p>
					<p>Apply this recharge?</p>
				`,
				textYes: "Recharge",
				textNo: "Cancel",
			}));
			if (!confirmed || !isCurrent()) return;
			// Commit reusing the previewed roll — do NOT roll again.
			result = this._state.rechargeItemCharges(itemId, {rolledAmount: preview.amount, commit: true});
		} else {
			// Fixed / to-full: apply directly.
			result = this._state.rechargeItemCharges(itemId, {commit: true});
		}

		if (!result?.committed) {
			JqueryUtil.doToast({type: "warning", content: "The recharge could not be applied. Check the item's charges."});
			return;
		}
		this._page._rollHistory?.addRoll({
			title: `Recharge: ${item.name}`,
			total: result.restored,
			breakdown: preview.breakdown,
		});
		this._renderItemList();
		this._page._combat?.renderCombatItemPowers?.();
		await this._pSaveItemResult(`${item.name} · Recharged ${result.previous} → ${result.newCharges}/${item.charges}`, "success");
	}

	/**
	 * Recognize a charged healing staff (Staff of Healing and look-alikes) — an item that
	 * lets the wielder expend charges to cast healing spells. Data-driven where possible:
	 *  - exact name match for the well-known Staff of Healing, OR
	 *  - any charged item whose `attachedSpells.charges` lists a known healing spell.
	 * @param {object} item - Normalized inventory item.
	 * @returns {boolean}
	 */
	_isHealingStaff (item) {
		if (!item) return false;
		const name = String(item.name || "").toLowerCase();
		if (name === "staff of healing") return true;
		// Generic: a charged item that attaches a healing spell as a charge-cost option.
		const charged = item.attachedSpells?.charges;
		if (charged && typeof charged === "object") {
			const healingSpells = ["cure wounds", "mass cure wounds", "lesser restoration"];
			for (const list of Object.values(charged)) {
				if (Array.isArray(list) && list.some(s => healingSpells.includes(String(s).toLowerCase()))) return true;
			}
		}
		return false;
	}

	/**
	 * The wielder's spellcasting ability modifier, used when casting from a healing staff
	 * ("using your spellcasting ability modifier"). Falls back to 0 when the character has
	 * no spellcasting ability set.
	 * @returns {number}
	 */
	_getHealingStaffAbilityMod () {
		const ability = this._state.getSpellcastingAbility?.();
		if (ability && this._state.getAbilityMod) return this._state.getAbilityMod(ability) || 0;
		return 0;
	}

	/**
	 * Roll a healing formula ("{n}d8") plus a flat modifier. Honors the Thelemar
	 * "item utilization" house rule (max dice) when enabled, mirroring potion behavior.
	 * @param {string} diceStr - e.g. "2d8".
	 * @param {number} flatMod - Flat addition (spellcasting ability mod).
	 * @returns {{total: number, rolls: number[], formula: string}}
	 */
	_rollStaffHealing (diceStr, flatMod) {
		const m = String(diceStr).match(/(\d+)d(\d+)/);
		const rolls = [];
		let total = 0;
		if (m) {
			const num = parseInt(m[1], 10);
			const size = parseInt(m[2], 10);
			const settings = this._state.getSettings?.() || {};
			for (let i = 0; i < num; i++) {
				const r = settings.thelemar_itemUtilization ? size : (Math.floor(Math.random() * size) + 1);
				rolls.push(r);
				total += r;
			}
		}
		total += flatMod || 0;
		return {total: Math.max(0, total), rolls, formula: `${diceStr}${flatMod ? ` + ${flatMod}` : ""}`};
	}

	/**
	 * The healing-spell menu a Staff of Healing offers, with charge costs. Returns the
	 * canonical Staff-of-Healing list; kept here so it can later be data-derived from
	 * `attachedSpells.charges` for look-alikes.
	 * @returns {Array<{kind: string, label: string, minCost: number}>}
	 */
	_getHealingStaffSpellMenu () {
		return [
			{kind: "cureWounds", label: "Cure Wounds (1 charge per spell level, up to 4th)", minCost: 1},
			{kind: "lesserRestoration", label: "Lesser Restoration (2 charges)", minCost: 2},
			{kind: "massCureWounds", label: "Mass Cure Wounds (5 charges)", minCost: 5},
		];
	}

	/**
	 * Cast a healing spell from a charged staff: pick a spell (and level, for Cure Wounds),
	 * spend the charges, roll the healing, and surface the result. The rolled value is shown
	 * with a non-blocking "Apply to Self" button (R27 #4) — healing is NOT auto-applied to the
	 * wielder, so a player can direct it to an ally or apply it to themselves, mirroring the
	 * healing-spell cast flow. Honors the RAW "expend the last charge" d20 risk: on a 1 the
	 * staff is destroyed.
	 * @param {string} itemId - The inventory item id.
	 */
	async _pCastHealingStaff (itemId) {
		return this._pWithItemChoice(itemId, (isCurrent, {isOwner}) => this._pChooseStaffSpell(itemId, isCurrent, isOwner));
	}

	async _pChooseStaffSpell (itemId, isCurrent, isOwner) {
		const item = this._state.getItems().find(i => i.id === itemId);
		if (!this._isHealingStaff(item) || !item.equipped || (item.requiresAttunement && !item.attuned)) {
			JqueryUtil.doToast({type: "warning", content: "Check the staff's equipment and attunement before casting."});
			return;
		}
		const name = this.constructor._escapeGeneratedItemText(item.name);
		const remaining = item.chargesCurrent ?? item.charges ?? 0;
		if (remaining <= 0) {
			JqueryUtil.doToast({type: "warning", content: `${name} has no charges remaining.`});
			return;
		}

		const menu = this._getHealingStaffSpellMenu().filter(o => o.minCost <= remaining);
		if (!menu.length) {
			JqueryUtil.doToast({type: "warning", content: `${item.name}: not enough charges (${remaining}) to cast any of its spells.`});
			return;
		}

		const pick = await InputUiUtil.pGetUserEnum(/** @type {*} */ ({
			title: `${item.name} — Cast Spell (${remaining} charge${remaining === 1 ? "" : "s"})`,
			values: menu.map(o => o.label),
			isResolveItem: false,
			default: 0,
		}));
		if (pick == null || !isCurrent()) return;
		const opt = menu[pick];

		const abilityMod = this._getHealingStaffAbilityMod();
		let cost = opt.minCost;
		let spellLabel = "";
		let healing = null;

		if (opt.kind === "cureWounds") {
			const maxLevel = Math.min(4, remaining);
			const levelValues = [];
			for (let l = 1; l <= maxLevel; l++) levelValues.push(`Level ${l} — ${l} charge${l === 1 ? "" : "s"} (${l}d8${abilityMod ? ` + ${abilityMod}` : ""})`);
			const li = await InputUiUtil.pGetUserEnum(/** @type {*} */ ({
				title: "Cure Wounds — Cast at Which Level?",
				values: levelValues,
				isResolveItem: false,
				default: 0,
			}));
			if (li == null || !isCurrent()) return;
			const level = li + 1;
			cost = level;
			spellLabel = `Cure Wounds (level ${level})`;
			healing = this._rollStaffHealing(`${level}d8`, abilityMod);
		} else if (opt.kind === "massCureWounds") {
			cost = 5;
			spellLabel = "Mass Cure Wounds";
			healing = this._rollStaffHealing("3d8", abilityMod);
		} else {
			cost = 2;
			spellLabel = "Lesser Restoration";
		}

		if (cost > remaining) {
			JqueryUtil.doToast({type: "warning", content: `${item.name}: not enough charges (need ${cost}, have ${remaining}).`});
			return;
		}

		const after = remaining - cost;
		this._state.setItemCharges(itemId, after);

		const d20 = after === 0 ? Math.floor(Math.random() * 20) + 1 : null;
		if (d20 === 1) this._state.removeItem(itemId);
		const risk = d20 ? ` · Last charge: rolled ${d20}. Staff ${d20 === 1 ? "destroyed" : "survived"}.` : "";
		this._renderItemList?.();
		this._page?._combat?.renderCombatItemPowers?.();
		const {warning, status} = await this._pSaveItemStatus();
		const summary = `${name}: cast ${spellLabel} · Charges ${remaining} → ${after}/${item.charges}${risk} · ${status}`;
		const type = d20 === 1 ? "danger" : warning ? "warning" : "success";
		if (healing) {
			// (R27 #4) Mirror the healing-SPELL flow: do NOT auto-heal the wielder.
			// A staff of healing can target any creature within reach, so rolling the
			// amount and silently adding it to the wielder's HP was wrong — it gave the
			// player no way to direct the healing to an ally. Surface the rolled total
			// with a non-blocking "Apply to Self" button (heals once, on click) exactly
			// like beneficial spells, so the value is visible for an ally OR applied to self.
			const apply = isOwner() ? `<br><button class="ve-btn ve-btn-xs ve-btn-primary btn-staff-heal-self mt-1" type="button">✨ Apply ${healing.total} HP to Self</button>` : "";
			const healToast = e_({tag: "span", html: `${summary}<br>Rolled <strong>${healing.total}</strong> HP of healing (${healing.formula}).${apply}`});
			const healSelfBtn = healToast.querySelector(".btn-staff-heal-self");
			if (healSelfBtn) {
				healSelfBtn.addEventListener("click", (evt) => {
					evt.stopPropagation();
					if (healSelfBtn.disabled) return;
					healSelfBtn.disabled = true;
					if (!isOwner()) {
						JqueryUtil.doToast({type: "warning", content: "The character changed. Apply the healing on the original sheet."});
						return;
					}
					const before = this._state.getCurrentHp();
					this._state.heal(healing.total);
					healSelfBtn.textContent = "✓ Applied to Self";
					this._page?._renderHp?.();
					void this._pSaveItemResult(`Healed ${this._state.getCurrentHp() - before} HP`, "success");
				});
			}
			JqueryUtil.doToast(/** @type {*} */ ({type, content: healToast, autoHideTime: 12000}));
		} else {
			JqueryUtil.doToast({
				type,
				content: `${summary}<br>Ends one disease or one condition (blinded, deafened, paralyzed, or poisoned).`,
			});
		}
	}

	/**
	 * Normalized primary type code for a consumable, with any `|source` suffix stripped
	 * and lower-cased (so `"P"`, `"p"`, and `"P|DMG"` all collapse to `"p"`).
	 * @param {object} item - The item data
	 * @returns {string}
	 */
	_getConsumableTypeCode (item) {
		return String(item?.type || "").split("|")[0].trim().toLowerCase();
	}

	/**
	 * Whether an item should be USED as a spell scroll. Mirrors the broad detection in
	 * `_isConsumable` (type prefix `sc` or name contains "scroll") so every item the
	 * combat/consumables surfaces list actually routes to a use path.
	 * @param {object} item - The item data
	 * @returns {boolean}
	 */
	_isScrollConsumable (item) {
		if (this._getConsumableTypeCode(item) === "sc") return true;
		if (item?.name?.toLowerCase().includes("scroll")) return true;
		return false;
	}

	/**
	 * Whether an item should be USED as a potion (drink / apply). Mirrors `_isConsumable`
	 * (type prefix `p`, `item.poison`, or name contains "potion"), plus tolerates a
	 * `|source` suffix on the type — the source-suffix case is exactly why clicking "Use"
	 * on a `"P|DMG"` potion previously did nothing (strict `item.type === "P"` failed).
	 * @param {object} item - The item data
	 * @returns {boolean}
	 */
	_isPotionConsumable (item) {
		if (this._getConsumableTypeCode(item) === "p") return true;
		if (item?.poison) return true;
		if (item?.name?.toLowerCase().includes("potion")) return true;
		return false;
	}

	/**
	 * Whether an item should be USED by eating it. Arcadia 11 grants a cooked dish's benefit to
	 * "creatures who eat the prepared food", so the dish is an object that sits in a pack until
	 * somebody does — which only works if the sheet offers a way to.
	 * @param {object} item - The item data
	 * @returns {boolean}
	 */
	_isFoodConsumable (item) {
		return this._getConsumableTypeCode(item) === "fd";
	}

	/**
	 * Eat a dish: show what it does, confirm, consume.
	 *
	 * Most Arcadia 11 benefits are prose that lands on a later roll — "advantage on *a* Strength
	 * ability check", "you can use a bonus action to exhale fire" — and have no honest home on the
	 * sheet. The measurable subset is applied automatically and named above the confirm, so the
	 * player can see exactly where the boundary falls between what the sheet tracks and what they
	 * do. See `CharacterSheetCrafting.getSafeDishEffects`.
	 * @param {object} item - The item data
	 * @returns {Promise<object[]|null>} Effects to apply after consuming the portion.
	 */
	async _useFood (item) {
		const renderer = Renderer.get();
		const benefits = (item.entries || []).filter(e => e?.type === "entries" && e.entries?.length);
		const effects = this._getFoodEffects(item, benefits);

		const isEaten = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
			title: `Eat ${item.name}?`,
			htmlDescription: `${benefits.map(b => `<div class="mb-2">${renderer.render(b, 2)}</div>`).join("")}
				${effects.length ? `<p class="ve-small ve-muted mb-1">The sheet will apply: ${effects.map(e => this.constructor._describeFoodEffect(e)).join(", ").qq()}. Anything else above is yours to invoke.</p>` : ""}
				<p class="ve-small ve-muted">The portion is eaten.</p>`,
			textYes: "Eat it",
			textNo: "Not now",
		}));
		return isEaten ? effects : null;
	}

	/**
	 * The effects of eating that the sheet is willing to apply itself.
	 * Delegated to `CharacterSheetCrafting` so the allowlist has one home; absent that module
	 * (unit tests import inventory alone) eating still works and simply applies nothing.
	 * @param {object} item - The item data
	 * @param {Array<object>} benefits - The rendered benefit blocks
	 * @returns {Array<object>}
	 */
	_getFoodEffects (item, benefits) {
		const fnGet = globalThis.CharacterSheetCrafting?.getSafeDishEffects;
		if (!fnGet) return [];

		const text = benefits
			.flatMap(b => b.entries)
			.map(e => typeof e === "string" ? e : JSON.stringify(e))
			.join(" ");
		return fnGet.call(globalThis.CharacterSheetCrafting, text);
	}

	/** Short human phrase for one applied effect, for the confirmation dialog. */
	static _describeFoodEffect (fx) {
		if (fx.type === "tempHp") return `${fx.value} temporary hit points`;
		if (fx.type === "resistance") return `resistance to ${String(fx.target).replace(/^damage:/, "")}`;
		if (fx.type === "immunity") return `immunity to ${String(fx.target).replace(/^damage:/, "")}`;
		if (fx.type === "advantage") return `advantage on ${String(fx.target).replace(/^(check|skill|save):/, "")}`;
		if (fx.type === "bonus") return `+${fx.value} ${fx.target}`;
		return fx.type;
	}

	/**
	 * Grant what eating grants.
	 *
	 * Temporary hit points are immediate and do not stack (RAW: take the better). Everything else
	 * is a lasting grant, so it becomes one dismissible active state named after the dish — the
	 * durations in Arcadia 11 are almost all "until you finish a long rest", which the active-state
	 * system has no notion of, so the player ends it when the fiction says it ends.
	 * @param {object} item - The item data
	 * @param {Array<object>} effects - Allowlisted effects
	 */
	_applyFoodEffects (item, effects) {
		if (!effects.length) return "";

		const applied = [];

		const tempHp = effects.filter(e => e.type === "tempHp").map(e => parseInt(e.value, 10) || 0).sort((a, b) => b - a)[0];
		if (tempHp > 0) {
			const current = this._state.getTempHp() || 0;
			if (tempHp > current) {
				this._state.grantTempHp(tempHp);
				applied.push(`${tempHp} temp HP`);
			} else {
				// RAW temporary hit points never stack — but silently doing nothing reads as a bug
				// when the dish's whole benefit was the temp HP.
				applied.push(`no temp HP (you already have ${current})`);
			}
		}

		const lasting = effects.filter(e => e.type !== "tempHp");
		if (lasting.length) {
			this._state.addActiveState("custom", {
				name: item.name,
				icon: "\ud83c\udf72",
				description: `From eating ${item.name}.`,
				sourceFeatureId: `dish_${item.name}`,
				customEffects: lasting.map(e => ({...e})),
			});
			applied.push(...lasting.map(e => this.constructor._describeFoodEffect(e)));
		}

		return applied.join(", ");
	}

	/**
	 * Resolve a catalog gear activation using its explicit inventory policy.
	 * @param {string} itemId
	 * @param {string} activationFingerprint
	 * @returns {Promise<boolean>}
	 */
	async _useUsableGear (itemId, activationFingerprint) {
		return this._pWithItemChoice(itemId, isCurrent => this._pConfirmGear(itemId, activationFingerprint, isCurrent));
	}

	async _pConfirmGear (itemId, activationFingerprint, isCurrent) {
		const activation = (this._state.getUsableGear?.() || [])
			.find(entry => entry.itemId === itemId && entry.activationFingerprint === activationFingerprint);
		if (!activation) {
			JqueryUtil.doToast({type: "warning", content: "That usable item action is no longer available."});
			return false;
		}

		const safeName = CharacterSheetClassUtils.escapeHtml(activation.itemName);
		let spent;
		if (activation.policy === "consume") {
			const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
				title: `Use ${activation.itemName}?`,
				htmlDescription: `<p>Use <strong>${safeName}</strong>? One item will be consumed.</p>`,
				textYes: "Use and consume",
				textNo: "Cancel",
			}));
			if (!confirmed || !isCurrent()) return false;
			const before = this._state.getItemRaw(itemId).quantity;
			if (!this._state.consumeItem(itemId)) {
				JqueryUtil.doToast({type: "warning", content: `Could not consume ${safeName}. Check the inventory.`});
				return false;
			}
			spent = `Used ${activation.itemName} · Quantity ${before} → ${this._state.getItemRaw(itemId)?.quantity ?? 0}`;
		} else if (activation.policy === "deploy-recoverable") {
			JqueryUtil.doToast({type: "success", content: `Deployed ${safeName}. It remains in inventory and can be recovered.`});
		} else {
			const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
				title: `Resolve ${activation.itemName}?`,
				htmlDescription: `<p>Resolve <strong>${safeName}</strong> using its rules text. This will not consume or remove the item.</p>`,
				textYes: "Resolve manually",
				textNo: "Cancel",
			}));
			if (!confirmed || !isCurrent()) return false;
			JqueryUtil.doToast({type: "info", content: `Using ${safeName}; resolve its effect manually. The item was not consumed.`});
		}

		this._renderItemList();
		this._updateEncumbrance();
		this._page?._combat?.renderCombatConsumables?.();
		this._page?._combat?.renderCombatItemPowers?.();
		if (spent) await this._pSaveItemResult(spent);
		return true;
	}

	/**
	 * Use a consumable item (potion or scroll).
	 *
	 * Dispatch uses the same robust detection as the list-building `_isConsumable`
	 * (case-insensitive type prefix, `|source` suffix tolerant, name/poison fallback) so
	 * every item shown as a consumable is actually usable — previously the strict
	 * `item.type === "P"`/`"SC"` check silently no-op'd for name-matched / lowercase /
	 * source-suffixed types.
	 * @param {string} itemId - The item ID
	 * @param {object} [opts]
	 * @param {boolean} [opts.maximize=false] - Use as an ACTION per the TGTT item-utilization
	 *   rule: no roll, take the maximum. Threaded to `_usePotion`.
	 */
	async _useConsumable (itemId, {maximize = false} = {}) {
		return this._pWithItemChoice(itemId, async isCurrent => {
			const item = this._state.getItems().find(i => i.id === itemId);
			let outcome;
			if (this._isScrollConsumable(item)) outcome = await this._useScroll(item, isCurrent);
			else if (this._isPotionConsumable(item)) outcome = await this._usePotion(item, {maximize});
			else if (this._isFoodConsumable(item)) {
				const effects = await this._useFood(item);
				if (effects) outcome = {effects};
			}
			if (!outcome || !isCurrent()) return false;
			if (!this._state.consumeItem(itemId)) {
				JqueryUtil.doToast({type: "warning", content: "The item could not be consumed. Check the inventory."});
				return false;
			}

			let message = outcome.message;
			if (outcome.healAmount) {
				const before = this._state.getCurrentHp();
				this._state.heal(outcome.healAmount);
				const healed = this._state.getCurrentHp() - before;
				message = `Drank ${item.name}. Healed ${healed} HP${maximize ? " (max — used as an action)" : ""}`;
			} else if (outcome.effects) {
				const applied = this._applyFoodEffects(item, outcome.effects);
				message = `Ate ${item.name}${applied ? ` — ${applied}` : ""}`;
			} else if (outcome.resistance) {
				const {damageType, minutes} = outcome.resistance;
				this._state._applyItemActivationEffect({
					name: item.name,
					sourceKey: `potion:${item.source}|${item.name}`,
					effect: {type: "resistance", target: `damage:${damageType}`},
					minutes,
				});
				message = `Drank ${item.name} — ${damageType} resistance for ${minutes} minutes`;
			}
			const remaining = this._state.getItemRaw(itemId)?.quantity ?? 0;
			this._renderItemList();
			this._updateEncumbrance();
			this._page._renderHp?.();
			this._page._combat?.renderCombatConsumables?.();
			if (outcome.resistance) this._page.renderCharacter?.();
			await this._pSaveItemResult(`${message} · Quantity ${item.quantity} → ${remaining}`, outcome.type);
			return true;
		});
	}

	/**
	 * Use a potion.
	 * @param {object} item - The item data
	 * @param {object} [opts]
	 * @param {boolean} [opts.maximize=false] - Use as an ACTION per the TGTT item-utilization
	 *   rule: skip the roll and take the MAXIMUM healing. When false (bonus-action use), roll
	 *   normally. This is driven by which button the player clicked, NOT by the global setting —
	 *   the old code maxed EVERY use whenever `thelemar_itemUtilization` was on, which was wrong.
	 * @returns {Promise<object|null>} Outcome to apply after payment, or null on cancellation.
	 */
	async _usePotion (item, {maximize = false} = {}) {
		const healing = this._state.getItemHealingEffect(item.id);

		if (healing) {
			// Roll healing dice
			let healAmount = 0;

			if (healing.dice) {
				// Parse dice string and roll
				const diceMatch = healing.dice.match(/(\d+)d(\d+)(?:\s*\+\s*(\d+))?/);
				if (diceMatch) {
					const [, numDice, dieSize, modifier] = diceMatch;
					const mod = parseInt(modifier) || 0;

					if (maximize) {
						// Used as an action (TGTT item utilization): no roll, take the maximum.
						healAmount = parseInt(numDice) * parseInt(dieSize) + mod;
					} else {
						// Bonus-action use: roll normally.
						for (let i = 0; i < parseInt(numDice); i++) {
							healAmount += Math.floor(Math.random() * parseInt(dieSize)) + 1;
						}
						healAmount += mod;
					}
				}
			}

			if (healAmount > 0) {
				healAmount += this._state.getGemstoneHealingPotionBonus?.() || 0;
				return {healAmount};
			}
		}

		const resistance = CharacterSheetState.getConsumedPotionResistance(item);
		const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
			title: `Use ${item.name}?`,
			htmlDescription: resistance
				? `<p>Drink this potion to gain ${resistance.damageType} resistance for ${resistance.minutes} minutes on the sheet's game clock. One dose will be consumed.</p>`
				: `<p>Use this potion? It will be consumed.</p>`,
			textYes: "Use",
			textNo: "Cancel",
		}));

		return confirmed ? {message: `Used ${item.name}`, ...(resistance ? {resistance} : {})} : null;
	}

	/**
	 * Use a spell scroll.
	 * @param {object} item - The item data
	 * @param {() => boolean} isCurrent Check the actor and stack before rolling.
	 * @returns {Promise<object|null>} An attempted scroll is spent even on a failed Arcana check.
	 */
	async _useScroll (item, isCurrent) {
		const scrollSpell = this._state.getScrollSpell(item.id);

		if (!scrollSpell) {
			// Unknown scroll - just confirm usage
			const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
				title: `Use ${item.name}?`,
				htmlDescription: `<p>Use this scroll? It will be consumed.</p>`,
				textYes: "Use",
				textNo: "Cancel",
			}));

			return confirmed ? {message: `Used ${item.name}`} : null;
		}

		// Get spell level from scroll data
		let spellLevel = scrollSpell.level;
		if (spellLevel === undefined) {
			// Try to determine from scroll name or loaded spell data
			const spellData = await this._loadSpellDataByName(scrollSpell.name, scrollSpell.source);
			if (!isCurrent()) return null;
			spellLevel = spellData?.level ?? 0;
		}

		// Check if character can cast without ability check
		const canCastWithoutCheck = this._state.canCastScrollWithoutCheck(spellLevel);

		if (!canCastWithoutCheck && spellLevel > 0) {
			// Need to make an ability check
			const dc = this._state.getScrollAbilityCheckDc(spellLevel);
			const arcanaBonus = this._state.getSkillModWithAbility("arcana", "int");

			const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
				title: "Arcana Check Required",
				htmlDescription: `
					<p>This scroll contains a level ${spellLevel} spell, which is above your casting ability.</p>
					<p>You must succeed on a <strong>DC ${dc}</strong> Intelligence (Arcana) check to use it.</p>
					<p>Your Arcana modifier: <strong>${arcanaBonus >= 0 ? "+" : ""}${arcanaBonus}</strong></p>
					<p class="ve-muted ve-small">On a failed check, the spell disappears from the scroll with no other effect.</p>
				`,
				textYes: "Roll Arcana Check",
				textNo: "Cancel",
			}));

			if (!confirmed || !isCurrent()) return null;

			const check = await this._page._rollSkillCheck("arcana", "Arcana", null, "int", {dc});
			if (!check) return null;

			if (!check.isSuccess) {
				return {
					type: "danger",
					message: `Arcana check failed! ${check.total} vs DC ${dc}. The scroll crumbles to dust!`,
				};
			}
		}

		return {message: `Cast ${scrollSpell.name} from ${item.name}!`};
	}

	/**
	 * Load spell data by name
	 * @param {string} name - Spell name
	 * @param {string} source - Optional source
	 * @returns {Promise<*>} Spell data or null
	 */
	async _loadSpellDataByName (name, source) {
		// Try to find in any loaded spell data
		if (this._page?._spells?._allSpells) {
			const spell = this._page._spells._allSpells.find(s =>
				s.name.toLowerCase() === name.toLowerCase()
				&& (!source || s.source === source),
			);
			if (spell) return spell;
		}

		// Could add fallback loading here if needed
		return null;
	}

	/**
	 * Confirm before destroying an inventory row.
	 *
	 * Removal is unrecoverable — there is no undo on the sheet — and the ✕ sits in
	 * a tight cluster with equip, attune, info and edit. On a touch screen that
	 * cluster is a minefield: a mis-tap silently deletes an item and everything it
	 * carried (attunement, charges, custom edits, pack contents).
	 *
	 * The confirm is deliberately *not* inside `_removeItem`, because the other
	 * caller — quantity decremented to zero — is incremental and self-evident. The
	 * user watched the count tick down; interrupting the last arrow of twenty with
	 * a dialog would be noise. Only the explicit destroy action asks.
	 *
	 * @param {string} itemId
	 */
	async _pConfirmRemoveItem (itemId) {
		const item = this._state.getItems().find(it => it.id === itemId);
		const name = item?.name || "this item";
		const qty = item?.quantity > 1 ? ` (×${item.quantity})` : "";

		const isConfirmed = await InputUiUtil.pGetUserBoolean({
			title: "Remove Item",
			htmlDescription: `Remove <b>${name.qq()}</b>${qty} from your inventory? This can't be undone.`,
			textYes: "Remove",
			textNo: "Cancel",
		});
		if (!isConfirmed) return;

		this._removeItem(itemId);
	}

	_removeItem (itemId) {
		this._state.removeItem(itemId);
		this._renderItemList();
		this._updateEncumbrance();
		this._updateArmorClass();
		this._page.saveCharacter();
	}

	/**
	 * Get pack contents from the stored row or rehydrate them from the loaded item catalog.
	 * @param {object} item - Flat inventory item.
	 * @returns {Array|null}
	 */
	_getEffectivePackContents (item) {
		if (item?.packContents?.length) return item.packContents;
		if (!item?.name || item._isCustom || item.source === "Custom" || !this._allItems?.length) return null;
		const nameLower = item.name.toLowerCase();
		const sourceLower = (item.source || "").toLowerCase();
		const match = this._allItems.find(catalogItem =>
			catalogItem.name?.toLowerCase() === nameLower
			&& (catalogItem.source || "").toLowerCase() === sourceLower);
		return match?.packContents?.length ? match.packContents : null;
	}

	/**
	 * Resolve every pack entry before state mutation. A single unresolved or malformed UID aborts
	 * the whole operation; special prose entries become custom inventory items.
	 * @param {object} pack - Flat inventory pack item.
	 * @returns {{contents: Array<{item: object, quantity: number}>, errors: string[]}}
	 */
	_resolvePackContents (pack) {
		const packContents = this._getEffectivePackContents(pack);
		const provenance = `${pack.name}|${pack.source}`;
		const contents = [];
		const errors = [];

		for (const entry of packContents || []) {
			if (entry?.special && typeof entry.special === "string") {
				contents.push({
					item: {
						name: entry.special,
						source: "Custom",
						type: "G",
						rarity: "none",
						_isCustom: true,
						_fromPack: provenance,
					},
					quantity: 1,
				});
				continue;
			}

			const uid = typeof entry === "string" ? entry : entry?.item;
			const quantity = typeof entry === "object" && entry !== null ? (entry.quantity ?? 1) : 1;
			const [name, source, ...extraParts] = typeof uid === "string" ? uid.split("|") : [];
			if (!name || !source || extraParts.length || !Number.isInteger(quantity) || quantity < 1) {
				errors.push(typeof uid === "string" ? uid : JSON.stringify(entry));
				continue;
			}

			const nameLower = name.toLowerCase();
			const sourceLower = source.toLowerCase();
			const catalogItem = this._allItems.find(item =>
				item.name?.toLowerCase() === nameLower
				&& (item.source || "").toLowerCase() === sourceLower);
			if (!catalogItem) {
				errors.push(uid);
				continue;
			}

			contents.push({
				item: {
					...MiscUtil.copyFast(catalogItem),
					_fromPack: provenance,
				},
				quantity,
			});
		}

		return {contents: errors.length ? [] : contents, errors};
	}

	_openPack (itemId) {
		const pack = this._state.getItems().find(item => item.id === itemId);
		if (!pack || !this._getEffectivePackContents(pack)?.length) {
			JqueryUtil.doToast({type: "warning", content: "This item has no pack contents to open."});
			return false;
		}

		const resolved = this._resolvePackContents(pack);
		if (resolved.errors.length) {
			JqueryUtil.doToast({
				type: "danger",
				content: `Could not open ${pack.name}; unresolved contents: ${resolved.errors.join(", ")}. No items were changed.`,
			});
			return false;
		}

		const result = this._state.openEquipmentPack(itemId, resolved.contents);
		if (!result.success) {
			JqueryUtil.doToast({type: "danger", content: `Could not open ${pack.name}: ${result.error}`});
			return false;
		}

		this._renderItemList();
		this._updateEncumbrance();
		this._updateArmorClass();
		this._page.saveCharacter();
		JqueryUtil.doToast({
			type: "success",
			content: `Opened ${pack.name}; added ${result.addedQuantity} item${result.addedQuantity === 1 ? "" : "s"}.`,
		});
		return true;
	}

	async _showItemInfo (itemId) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		if (!item) return;

		// Try to find full item data
		const itemData = this._allItems.find(i => i.name === item.name && i.source === item.source);

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: item.name,
			isMinHeight0: true,
		});

		modalInner.append(e_({outer: `<div>${this._renderItemDetails({
			...item,
			entries: this._getEffectiveItemEntries(item) || item.entries,
		})}</div>`}));

		// Material is appended from the INVENTORY item, not the catalog entry. The catalog
		// entry is the platonic "Longsword" and never carries a material reference, so this
		// section has to be built from the thing the character actually owns — and it has to
		// work for custom items too, which never appear in the catalog at all.
		const materialHtml = this._renderItemMaterialDetails(item);
		if (materialHtml) {
			const materialEle = e_({outer: `<div class="charsheet__item-material-details">${materialHtml}</div>`});
			materialEle.addEventListener("click", (evt) => {
				const btn = evt.target.closest(".charsheet__material-repair-btn");
				if (!btn) return;
				if (!this._state.repairItemMaterial(btn.dataset.itemId)) return;
				JqueryUtil.doToast({type: "success", content: `${item.name} repaired.`});
				materialEle.innerHTML = this._renderItemMaterialDetails(this._state.getItemRaw(btn.dataset.itemId) || item);
				this._page.renderCharacter?.();
			});
			modalInner.append(materialEle);
		}

		// Empowerment section for base gems in inventory (TGTT) — show available powers inline
		const itemType = (itemData || item).type?.split("|")[0];
		if ((itemType === "$G" || itemType === "gemstone") && !item._isEmpoweredGemstone) {
			const isTgtt = this._page._state?._data?.settings?.enableTgtt;
			if (isTgtt && this._page._upgrades) {
				const gemPowers = this._page._upgrades.getGemstoneUpgrades()
					.filter(g => g.gemName && g.gemName.toLowerCase() === item.name.toLowerCase());

				if (gemPowers.length) {
					const empowerSection = e_({outer: `<div class="mt-3"></div>`});
					const hasGemEmpowerment = this._page._state?.isProficientInSkill?.("gemempowerment");
					empowerSection.append(e_({outer: `
						<h5 class="mb-2">💎 Empowerment Options</h5>
						<p class="ve-small ve-muted mb-1">Imbue this gem with magical power using your <strong>Gem Empowerment</strong> skill vs the crafting DC.</p>
						<p class="ve-small mb-2" style="color: #d9534f;"><strong>⚠ Warning:</strong> If the crafting check fails, this gemstone is <strong>destroyed</strong>.</p>
						${!hasGemEmpowerment ? `<p class="ve-small mb-2" style="color: #e67e22;"><strong>Note:</strong> You need the "Gem Empowerment" custom skill to roll. To record a gem empowered elsewhere (e.g. migrating a character), use <strong>Already empowered</strong> to bypass the check.</p>` : ""}
					`}));

					const rarityDCs = {"common": 10, "uncommon": 15, "rare": 20, "very rare": 25, "legendary": 30};

					for (const gem of gemPowers) {
						const dc = gem.craftingDC || rarityDCs[gem.rarity] || 10;
						const renderedEntries = gem.entries?.length
							? Renderer.get().render({type: "entries", entries: gem.entries})
							: "";
						const gemLink = CharacterSheetPage.getHoverLink(UrlUtil.PG_ITEM_UPGRADES, gem.name, gem.source);

						const row = e_({outer: `
							<div class="charsheet__empower-option mb-2 p-2 stripe-even" style="border-radius: var(--cs-radius-sm, 6px);">
								<div class="ve-flex-v-center mb-1">
									<div class="ve-flex-1">
										<span class="charsheet__upgrade-name">${gemLink}</span>
										<span class="badge badge-success ve-small ml-1">${(gem.rarity || "common").toTitleCase()}</span>
										<span class="ve-muted ve-small ml-1">DC ${dc}</span>
										${gem.charges ? `<span class="badge badge-info ve-small ml-1">${gem.charges} charges</span>` : ""}
									</div>
									<button type="button"
										class="ve-btn ve-btn-xs ve-btn-default charsheet__empower-inline-force mr-1"
										data-gem-name="${gem.name}"
										data-gem-source="${gem.source}"
										title="Mark as already empowered — bypass the skill check (no roll, no destruction risk)">
										<span class="glyphicon glyphicon-ok"></span> Already empowered
									</button>
									<button type="button"
										class="ve-btn ve-btn-xs ${hasGemEmpowerment ? "ve-btn-success" : "ve-btn-default"} charsheet__empower-inline-btn"
										data-gem-name="${gem.name}"
										data-gem-source="${gem.source}"
										data-gem-dc="${dc}"
										${!hasGemEmpowerment ? `disabled title="Requires Gem Empowerment skill"` : `title="Attempt empowerment (DC ${dc})"`}>
										<span class="glyphicon glyphicon-flash"></span> Empower
									</button>
								</div>
								${renderedEntries ? `<div class="ve-small mt-1">${renderedEntries}</div>` : ""}
							</div>
						`});
						empowerSection.append(row);
					}

					// Event delegation for inline empower buttons
					empowerSection.addEventListener("click", async (e) => {
						// Override (#14): mark as already empowered, bypassing the skill check
						const forceBtn = e.target.closest(".charsheet__empower-inline-force");
						if (forceBtn) {
							doClose(false);
							await this._page._upgrades.forceEmpowerGemstone(
								forceBtn.dataset.gemName,
								forceBtn.dataset.gemSource,
								{fromInventoryGem: {id: item.id, name: item.name, source: item.source}},
							);
							return;
						}
						const btn = e.target.closest(".charsheet__empower-inline-btn");
						if (!btn) return;
						doClose(false);
						await this._page._upgrades._showCraftingRollModal(
							btn.dataset.gemName,
							btn.dataset.gemSource,
							parseInt(btn.dataset.gemDc),
							{fromInventoryGem: {id: item.id, name: item.name, source: item.source}},
						);
					});

					modalInner.append(empowerSection);
				} else {
					modalInner.append(e_({outer: `
						<div class="mt-3 p-2 ve-small ve-muted" style="background: var(--cs-bg-secondary, #f0f7ff); border-radius: 6px;">
							💎 No empowerment recipes found for this gemstone.
						</div>
					`}));
				}
			}
		}

		const closeFooter = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3 gap-2">
			<button class="ve-btn ve-btn-primary charsheet__item-info-modify">✏️ Modify Item</button>
			<button class="ve-btn ve-btn-default charsheet__item-info-close">Close</button>
		</div>`;
		modalInner.append(closeFooter);
		closeFooter.querySelector(".charsheet__item-info-close").addEventListener("click", () => doClose(false));
		closeFooter.querySelector(".charsheet__item-info-modify").addEventListener("click", () => {
			doClose(false);
			this._modifyItemById(itemId);
		});
	}

	/**
	 * Open the unified custom-item editor pre-seeded from an existing inventory item, in EDIT mode.
	 * On save, the item is replaced in place (preserving id/quantity/equipped/starred/note).
	 * @param {string} itemId - The inventory item id to modify
	 */
	async _modifyItemById (itemId) {
		// Seed from the RAW item, not the projection — see `getItemRaw`. Editing a
		// projected item would bake its material's effects into the base statistics.
		const item = this._state.getItemRaw?.(itemId)
			|| this._state.getItems().find(i => i.id === itemId);
		if (!item) return;
		await this._showAddCustomItem({prefillItem: item, editItemId: itemId});
	}

	/**
	 * Configure choose-N spell immunities on an item (e.g. Necklace of Goibhnie
	 * Threefold Spellward). Generic: driven by `item.spellImmunitySlots`.
	 * @param {string} itemId
	 */
	async _showSpellImmunityPicker (itemId) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		const slots = item?.spellImmunitySlots;
		const max = Math.max(0, Number(slots?.count) || 0);
		if (!item || !max) return;

		const label = slots.label || "Spell Immunities";
		const replaceOnSr = Number(slots.replaceOnShortRest) || 0;
		const current = Array.isArray(item.chosenSpellImmunities)
			? item.chosenSpellImmunities.map(s => (typeof s === "string" ? s : s?.name) || "").filter(Boolean)
			: [];
		while (current.length < max) current.push("");

		const allSpells = this._page?.getSpells?.() || this._page?._spellsData || [];
		const spellNames = [...new Set(allSpells.map(s => s.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
		const datalistId = `spellward-dl-${itemId}`;

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `${item.name} — ${label}`,
			isMinHeight0: true,
		});

		const hintParts = [
			`Choose up to <b>${max}</b> spell${max === 1 ? "" : "s"} by name. While attuned and wearing this item, you are immune to those spells.`,
		];
		if (replaceOnSr > 0) {
			hintParts.push(`After a short rest you may replace ${replaceOnSr === 1 ? "one" : replaceOnSr} chosen spell${replaceOnSr === 1 ? "" : "s"}.`);
		}
		if (slots.resetHint === "longRest") {
			hintParts.push("Re-select after each long rest (or keep the current list).");
		}

		modalInner.append(e_({outer: `
			<div class="ve-flex-col w-100">
				<p class="ve-small ve-muted mb-2">${hintParts.join(" ")}</p>
				<datalist id="${datalistId}">${spellNames.slice(0, 800).map(n => `<option value="${n.replace(/"/g, "&quot;")}"></option>`).join("")}</datalist>
				<div class="ve-flex-col w-100 mb-2" id="spellward-slots"></div>
				<div class="ve-flex ve-flex-h-right ve-flex-wrap" style="gap: 6px;">
					<button type="button" class="ve-btn ve-btn-default" id="spellward-cancel">Cancel</button>
					<button type="button" class="ve-btn ve-btn-primary" id="spellward-save">Save</button>
				</div>
			</div>
		`}));

		const slotsEl = modalInner.querySelector("#spellward-slots");
		for (let i = 0; i < max; i++) {
			slotsEl.append(e_({outer: `
				<div class="ve-flex ve-flex-v-center mb-1" style="gap: 8px;">
					<label class="ve-small ve-muted" style="min-width: 4.5rem;">Spell ${i + 1}</label>
					<input type="text" class="ve-form-control spellward-input" list="${datalistId}" value="${(current[i] || "").replace(/"/g, "&quot;")}" placeholder="e.g. Fireball" autocomplete="off">
				</div>
			`}));
		}

		modalInner.querySelector("#spellward-cancel")?.addEventListener("click", () => doClose(false));
		modalInner.querySelector("#spellward-save")?.addEventListener("click", () => {
			const values = [...modalInner.querySelectorAll(".spellward-input")]
				.map(inp => {
					const name = String(inp.value || "").trim();
					if (!name) return null;
					const match = allSpells.find(s => s.name?.toLowerCase() === name.toLowerCase());
					return match ? {name: match.name, source: match.source} : {name};
				})
				.filter(Boolean);
			this._state.setItemChosenSpellImmunities(itemId, values);
			this._updateItemBonuses(this._state.getItems());
			this._renderItemList();
			this._page?.renderCharacter?.();
			this._page?._saveCurrentCharacter?.();
			const names = values.map(v => v.name).join(", ") || "none";
			JqueryUtil.doToast({type: "success", content: `${label}: ${names}`});
			doClose(true);
		});
	}

	/**
	 * Show artifact properties configuration modal
	 * @param {string} itemId - The item ID
	 */
	async _showArtifactPropertiesModal (itemId) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		if (!item || item.rarity !== "artifact") return;

		const requirements = this._state.getArtifactPropertyRequirements(itemId);
		const selectedProperties = this._state.getArtifactProperties(itemId);

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `${item.name} - Artifact Properties`,
			isMinHeight0: true,
			isWidth100: true,
		});

		// Build the modal content
		const content = e_({outer: `<div class="charsheet__artifact-modal"></div>`});

		// Requirements summary
		if (requirements) {
			const requirementsEl = e_({outer: `<div class="charsheet__artifact-requirements mb-3"></div>`});
			requirementsEl.append(e_({outer: `<h5>Property Requirements</h5>`}));
			const reqList = [];
			if (requirements.minorBeneficial > 0) reqList.push(`${requirements.minorBeneficial} Minor Beneficial`);
			if (requirements.majorBeneficial > 0) reqList.push(`${requirements.majorBeneficial} Major Beneficial`);
			if (requirements.minorDetrimental > 0) reqList.push(`${requirements.minorDetrimental} Minor Detrimental`);
			if (requirements.majorDetrimental > 0) reqList.push(`${requirements.majorDetrimental} Major Detrimental`);
			requirementsEl.append(e_({outer: `<p class="ve-muted">${reqList.length ? reqList.join(", ") : "No random properties required"}</p>`}));
			content.append(requirementsEl);
		}

		// Selected properties display
		const selectedSection = e_({outer: `<div class="charsheet__artifact-selected mb-3"></div>`});
		selectedSection.append(e_({outer: `<h5>Selected Properties</h5>`}));
		const selectedList = e_({outer: `<div class="charsheet__artifact-selected-list"></div>`});

		const renderSelectedProperties = () => {
			selectedList.innerHTML = "";
			const props = this._state.getArtifactProperties(itemId);
			if (props.length === 0) {
				selectedList.append(e_({outer: `<p class="ve-muted ve-small">No properties selected yet.</p>`}));
			} else {
				props.forEach((prop, index) => {
					const typeLabels = {
						minorBeneficial: {label: "Minor Beneficial", class: "text-success"},
						majorBeneficial: {label: "Major Beneficial", class: "text-success"},
						minorDetrimental: {label: "Minor Detrimental", class: "text-danger"},
						majorDetrimental: {label: "Major Detrimental", class: "text-danger"},
					};
					const typeInfo = typeLabels[prop.type] || {label: prop.type, class: ""};

					selectedList.append(e_({outer: `
						<div class="charsheet__artifact-property-row ve-flex-v-center mb-1 p-1 stripe-even">
							<div class="ve-flex-1">
								<span class="ve-small ${typeInfo.class}">[${typeInfo.label}]</span>
								<strong>${prop.name}</strong>
								${prop.roll ? `<span class="ve-muted ve-small">(Roll: ${prop.roll})</span>` : ""}
								<p class="ve-small ve-muted mb-0">${prop.description}</p>
							</div>
							<button type="button" class="ve-btn ve-btn-xs ve-btn-danger charsheet__artifact-remove-prop" data-index="${index}" title="Remove property">
								<span class="glyphicon glyphicon-trash"></span>
							</button>
						</div>
					`}));
				});
			}
		};

		renderSelectedProperties();
		selectedSection.append(selectedList);
		content.append(selectedSection);

		// Add property controls
		const addSection = e_({outer: `<div class="charsheet__artifact-add mb-3"></div>`});
		addSection.append(e_({outer: `<h5>Add Property</h5>`}));

		const propertyTypes = [
			{id: "minorBeneficial", label: "Minor Beneficial", class: "ve-btn-success"},
			{id: "majorBeneficial", label: "Major Beneficial", class: "ve-btn-success"},
			{id: "minorDetrimental", label: "Minor Detrimental", class: "ve-btn-danger"},
			{id: "majorDetrimental", label: "Major Detrimental", class: "ve-btn-danger"},
		];

		const typeSelect = e_({outer: `<select class="ve-form-control ve-input-sm mb-2" style="max-width: 200px;"></select>`});
		propertyTypes.forEach(type => {
			typeSelect.append(e_({outer: `<option value="${type.id}">${type.label}</option>`}));
		});
		addSection.append(typeSelect);

		// Property table display
		const tableContainer = e_({outer: `<div class="charsheet__artifact-table mb-2" style="max-height: 200px; overflow-y: auto;"></div>`});

		const renderPropertyTable = (type) => {
			tableContainer.innerHTML = "";
			const table = this._state.getArtifactPropertyTable(type);
			const tableEl = e_({outer: `<table class="table table-sm table-striped ve-small"><thead><tr><th>d100</th><th>Property</th><th></th></tr></thead><tbody></tbody></table>`});
			const tbody = tableEl.querySelector("tbody");

			table.forEach(prop => {
				tbody.append(e_({outer: `
					<tr>
						<td class="ve-muted">${prop.min === prop.max ? prop.min : `${prop.min}-${prop.max}`}</td>
						<td>
							<strong>${prop.name}</strong>
							<br><span class="ve-muted">${prop.description.substring(0, 80)}${prop.description.length > 80 ? "..." : ""}</span>
						</td>
						<td>
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__artifact-select-prop" data-type="${type}" data-min="${prop.min}" title="Select this property">
								<span class="glyphicon glyphicon-plus"></span>
							</button>
						</td>
					</tr>
				`}));
			});

			tableContainer.append(tableEl);
		};

		typeSelect.addEventListener("change", () => renderPropertyTable(typeSelect.value));
		renderPropertyTable("minorBeneficial");

		addSection.append(tableContainer);

		// Roll and Choose buttons
		const buttons = e_({outer: `<div class="ve-flex-v-center gap-2"></div>`});
		const rollBtn = e_({outer: `<button type="button" class="ve-btn ve-btn-sm ve-btn-primary"><span class="glyphicon glyphicon-random"></span> Roll d100</button>`});
		buttons.append(rollBtn);
		addSection.append(buttons);

		content.append(addSection);

		// Event handlers
		content.addEventListener("click", (/** @type {*} */ e) => {
			const removeBtn = e.target.closest(".charsheet__artifact-remove-prop");
			if (removeBtn) {
				const index = parseInt(removeBtn.dataset.index);
				this._state.removeArtifactProperty(itemId, index);
				renderSelectedProperties();
				this._page.saveCharacter();
				return;
			}
			const selectBtn = e.target.closest(".charsheet__artifact-select-prop");
			if (selectBtn) {
				const type = selectBtn.dataset.type;
				const min = parseInt(selectBtn.dataset.min);
				const table = this._state.getArtifactPropertyTable(type);
				const prop = table.find(p => p.min === min);
				if (prop) {
					this._state.setArtifactProperty(itemId, type, {...prop});
					renderSelectedProperties();
					this._page.saveCharacter();
					JqueryUtil.doToast({type: "success", content: `Added: ${prop.name}`});
				}
			}
		});

		rollBtn.addEventListener("click", () => {
			const type = typeSelect.value;
			const prop = this._state.rollArtifactProperty(type);
			if (prop) {
				this._state.setArtifactProperty(itemId, type, prop);
				renderSelectedProperties();
				this._page.saveCharacter();
				JqueryUtil.doToast({type: "success", content: `Rolled ${prop.roll}: ${prop.name}`});
			}
		});

		modalInner.append(content);

		// Close button
		const closeFooter = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			<button class="ve-btn ve-btn-default">Close</button>
		</div>`;
		modalInner.append(closeFooter);
		closeFooter.querySelector("button").addEventListener("click", () => {
			this._renderItemList();
			doClose(false);
		});
	}

	async _pConfirmDestructiveItemPower (power) {
		const {eleModalInner: modalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: `Destroy ${power.itemName}?`,
			isMinHeight0: true,
		});
		let confirmed = false;
		const warning = e_({tag: "p", clazz: "mb-3"});
		warning.textContent = `${power.name} permanently destroys ${power.itemName}. This cannot be undone.`;
		const buttons = e_({tag: "div", clazz: "ve-flex-v-center ve-flex-h-right"});
		const cancel = e_({tag: "button", clazz: "ve-btn ve-btn-default mr-2", text: "Cancel"});
		const confirm = e_({tag: "button", clazz: "ve-btn ve-btn-danger", text: `Destroy and use ${power.name}`});
		cancel.addEventListener("click", () => doClose(false));
		confirm.addEventListener("click", () => {
			confirmed = true;
			doClose(true);
		});
		buttons.append(cancel, confirm);
		modalInner.append(warning, buttons);
		confirm.focus();
		await pGetResolved();
		return confirmed;
	}

	async _pGetSpellStoringItemHolder (power) {
		const self = this._state.getEfaSpellStoringItemSelfHolder?.();
		if (!self) return null;
		const external = {uid: "__external__", label: "Another creature", kind: "external"};
		const picked = await InputUiUtil.pGetUserEnum(/** @type {*} */ ({
			title: `${power.name} — Acting Holder`,
			values: [self, external],
			isResolveItem: true,
			isAllowNull: true,
			fnDisplay: (holder, ix) => (ix === -1 || !holder)
				? "Cancel"
				: holder.uid === external.uid
					? "Another creature — enter an explicit identity"
					: `${holder.label} — this character`,
		}));
		if (!picked || typeof picked === "symbol") return null;
		if (picked.uid !== external.uid) return picked;
		const label = await InputUiUtil.pGetUserString(/** @type {*} */ ({
			title: `${power.name} — External Holder`,
			default: "",
			htmlDescription: "Enter the creature's name or stable table ID. This exact identity owns concentration and the once-per-turn receipt.",
		}));
		const normalizedLabel = String(label || "").trim();
		if (!normalizedLabel) return null;
		return {
			uid: `external:${normalizedLabel.toLowerCase().replace(/\s+/g, "-")}`,
			label: normalizedLabel,
			kind: "external",
		};
	}

	async _pGetEfaPerfectedGuardianContext (power) {
		const {eleModalInner: modalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: "Perfected Armor — Guardian Reaction",
			isMinHeight0: true,
		});
		let resolved = null;
		const form = ee`<div class="ve-flex-col w-100">
			<p class="ve-small ve-muted mb-2">Resolve only a visible Huge-or-smaller creature that just ended its turn within ${power.range} feet. The sheet records the confirmed save and movement; it does not roll for the creature.</p>
			<label class="ve-form-label mb-2">Creature
				<input class="form-control" data-guardian-target aria-label="Guardian target name" placeholder="Ogre, dragon, ...">
			</label>
			<label class="ve-form-label mb-2">Size
				<select class="form-control" data-guardian-size aria-label="Guardian target size">
					${["tiny", "small", "medium", "large", "huge"].map(size => `<option value="${size}">${size.toTitleCase()}</option>`).join("")}
				</select>
			</label>
			<label class="ve-form-label mb-2">Distance when its turn ended (ft.)
				<input class="form-control" data-guardian-distance aria-label="Guardian target distance in feet" type="number" min="0" max="${power.range}" value="${power.range}">
			</label>
			<label class="ve-form-label mb-2">
				<input data-guardian-visible type="checkbox" checked> You can see the creature
			</label>
			<label class="ve-form-label mb-2">
				<input data-guardian-ended-turn type="checkbox" checked> The creature just ended its turn
			</label>
			<label class="ve-form-label mb-2">DC ${power.saveDc} Strength save
				<select class="form-control" data-guardian-save aria-label="Guardian Strength save result">
					<option value="failed">Failed save</option>
					<option value="succeeded">Successful save — spend nothing</option>
				</select>
			</label>
			<label class="ve-form-label mb-2">Pull directly toward you (ft.)
				<input class="form-control" data-guardian-pull aria-label="Guardian pull distance in feet" type="number" min="0" max="${power.maxPullDistance}" value="${power.maxPullDistance}">
			</label>
			<div class="ve-small mb-3" data-guardian-summary role="status" aria-live="polite"></div>
			<div class="ve-flex-v-center ve-flex-h-right">
				<button class="ve-btn ve-btn-default mr-2" data-act="cancel">Cancel</button>
				<button class="ve-btn ve-btn-primary" data-act="resolve">Resolve Guardian</button>
			</div>
		</div>`;
		modalInner.append(form);
		const distanceInput = form.querySelector("[data-guardian-distance]");
		const pullInput = form.querySelector("[data-guardian-pull]");
		const saveInput = form.querySelector("[data-guardian-save]");
		const summary = form.querySelector("[data-guardian-summary]");
		const updateSummary = () => {
			const distance = Math.max(0, Number(distanceInput.value) || 0);
			const pullMax = Math.min(power.maxPullDistance, distance);
			pullInput.max = `${pullMax}`;
			if (Number(pullInput.value) > pullMax) pullInput.value = `${pullMax}`;
			const pull = Math.max(0, Number(pullInput.value) || 0);
			const finalDistance = Math.max(0, distance - pull);
			summary.textContent = saveInput.value === "succeeded"
				? `Successful DC ${power.saveDc} Strength save: no Reaction or use will be spent.`
				: `Failed DC ${power.saveDc} Strength save: pull ${pull} ft. to ${finalDistance} ft. away${finalDistance <= 5 ? "; optional melee weapon attack available" : ""}.`;
		};
		for (const input of [distanceInput, pullInput, saveInput]) {
			input.addEventListener("input", updateSummary);
			input.addEventListener("change", updateSummary);
		}
		form.querySelector("[data-act=cancel]").addEventListener("click", () => doClose(false));
		form.querySelector("[data-act=resolve]").addEventListener("click", () => {
			resolved = {
				targetName: form.querySelector("[data-guardian-target]").value.trim(),
				targetSize: form.querySelector("[data-guardian-size]").value,
				distance: Number(distanceInput.value),
				isVisible: form.querySelector("[data-guardian-visible]").checked,
				endedTurn: form.querySelector("[data-guardian-ended-turn]").checked,
				saveOutcome: saveInput.value,
				pullDistance: Number(pullInput.value),
			};
			doClose(true);
		});
		updateSummary();
		form.querySelector("[data-guardian-target]").focus();
		await pGetResolved();
		return resolved;
	}

	async _pResolveEfaPerfectedGuardianFollowUp (result) {
		const attacks = result?.meleeAttackOptions || [];
		if (!attacks.length) return result;
		try {
			const values = [...attacks.map((_, ix) => `${ix}`), "skip"];
			const picked = await InputUiUtil.pGetUserEnum({
				title: "Perfected Armor — Optional Melee Attack",
				htmlDescription: `The target is ${result.finalDistance} feet away. Choose one eligible melee weapon attack to make as part of the already-spent Reaction, or decline it.`,
				values,
				fnDisplay: value => value === "skip"
					? "Do not make the optional attack"
					: `${attacks[Number(value)].name}${attacks[Number(value)].damage ? ` — ${attacks[Number(value)].damage} ${attacks[Number(value)].damageType || ""}` : ""}`,
				isResolveItem: true,
			});
			if (picked == null || picked === "skip") {
				result.guardianFollowUp = {ok: true, declined: true};
				return result;
			}
			const attack = attacks[Number(picked)];
			result.guardianFollowUp = {ok: true, declined: false, attack};
			result.message += ` Optional follow-up selected: make ${attack.name} now; it costs no additional Reaction.`;
			return result;
		} catch (error) {
			result.followUpFailed = true;
			result.guardianFollowUp = {
				ok: false,
				error: error instanceof Error ? error.message : String(error),
			};
			result.message += " The Guardian use remains committed, but the optional melee-attack selection could not be shown.";
			return result;
		}
	}

	_getItemPowerGuard (power, choice) {
		const state = this._state;
		const link = power.isToggle && power.isActive ? null : power.gemResourceId || power.resourceName;
		const getLinkedId = () => {
			const pools = state.getResources();
			const matches = pools.filter(it => it.name === link || it.id === link);
			if (matches.length !== 1) return null;
			// The legacy lookup accepts a label, but the final writer resolves by ID.
			const {id} = matches[0];
			if (!id || pools.some(it => it !== matches[0] && it.id === id)) return null;
			if (this._page._getPaymentPool && !this._page._getPaymentPool(id)) return null;
			return id;
		};
		const linkedId = link && getLinkedId();
		const keys = [
			"kind", "name", "actionType", "isActive", "itemName", "itemSource", "spellName", "spellSource", "castLevel", "isVariableChargeCast", "isDestructive",
			"chargesCost", "chargesCostMax", "chargesCurrent", "chargesMax", "usesKey", "usesCurrent", "usesMax",
			"resourceName", "resourceCost", "resourceCurrent", "resourceMax", "gemResourceId", "sourceClass", "sourceClassSource",
			"effectType", "minutesRemaining", "flightMinutesRemaining",
		];
		return (caster = state) => {
			if (caster !== state || !choice?.isCurrent()) {
				return "The character or item changed. Reopen the item and choose again.";
			}
			const live = state.getItemPower(power.itemId, power.id);
			if (!live?.isAvailable) return live?.unavailableReason || "This item power is no longer available.";
			if (link && (!linkedId || getLinkedId() !== linkedId)) return "Can't identify a single resource for this item. Check its linked pool.";
			if (keys.some(key => power[key] !== live[key])) {
				const balance = live.chargesMax ? ` (${live.chargesCurrent} charges remaining)` : "";
				return `${power.itemName} changed${balance}. Reopen its powers and choose again.`;
			}
			if (JSON.stringify(power.recoveryOptions) !== JSON.stringify(live.recoveryOptions)) {
				return "The available spell slots changed. Reopen this power and choose again.";
			}
			if (JSON.stringify(power.forcedMovementReduction) !== JSON.stringify(live.forcedMovementReduction)) {
				return "The movement reduction changed. Reopen this power and choose again.";
			}
			return null;
		};
	}

	async _pInvokeItemPower (itemId, powerId, options = {}) {
		const power = this._state.getItemPower?.(itemId, powerId);
		if (!power) {
			JqueryUtil.doToast({type: "warning", content: "That item power is no longer available."});
			return false;
		}
		// Stored effects already reserve capacity per holder, not per inventory row.
		if (power.kind === "storedSpell") return this._pInvokeItemPowerOnce(power, options, this._getItemChoice(itemId));
		return this._pWithItemChoice(itemId, (_isCurrent, choice) => this._pInvokeItemPowerOnce(power, options, choice));
	}

	async _pInvokeItemPowerOnce (power, {closeModal = null, chargesCost = null, returnResult = false, holder = null, powerGuard = null, combatTurn = null, slotRecovery = null}, choice) {
		const {itemId, id: powerId} = power;
		const checkPower = powerGuard || this._getItemPowerGuard(power, choice);
		const action = combatTurn && ["action", "bonus", "reaction"].includes(power.actionType) ? power.actionType : null;
		const getBlock = caster => {
			if (action && (combatTurn.usage !== this._state._data.actionEconomyUsage || !this._state.isActionTypeAvailable(action))) {
				return "The turn or available actions changed. Choose the item power again.";
			}
			return checkPower(caster);
		};
		const canCommit = () => {
			const changed = getBlock();
			if (changed) JqueryUtil.doToast({type: "warning", content: CharacterSheetClassUtils.escapeHtml(changed)});
			return !changed;
		};
		if (!canCommit()) return false;
		let forcedMovement = null;
		let damageType = null;
		if (power.reactionResistance) {
			const priorTurn = this._state._data.actionEconomyUsage;
			damageType = await InputUiUtil.pGetUserEnum({
				title: "Prismatic Resistance — Triggering Damage",
				fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
				htmlDescription: "Choose the damage that triggered your Reaction before applying it. This spends one charge.",
				values: power.reactionResistance,
				fnDisplay: type => type.toTitleCase(),
				isResolveItem: true,
			});
			if (damageType == null || !canCommit()) return false;
			if (priorTurn !== this._state._data.actionEconomyUsage) {
				JqueryUtil.doToast({type: "warning", content: "The turn changed. Choose the Reaction again."});
				return false;
			}
		}
		if (power.materialEnergyStore?.releaseDamageTypes?.length > 1) {
			damageType = await InputUiUtil.pGetUserEnum({
				title: `${power.name} — Damage Type`,
				fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
				htmlDescription: `Release ${power.materialEnergyStore.amount} stored energy into this melee hit as which damage type?`,
				values: power.materialEnergyStore.releaseDamageTypes,
				fnDisplay: type => type.toTitleCase(),
				isResolveItem: true,
			});
			if (damageType == null || !canCommit()) return false;
		}
		if (power.forcedMovementReduction) {
			const distanceFeet = await InputUiUtil.pGetUserNumber({
				title: "Forced movement distance (feet)",
				fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
				min: 1,
				inputMode: "decimal",
			});
			if (distanceFeet == null || !canCommit()) return false;
			if (!Number.isFinite(distanceFeet) || distanceFeet <= 0) {
				JqueryUtil.doToast({type: "warning", content: "Enter the positive distance the effect would move you, in feet."});
				return false;
			}
			const reductionFeet = Math.min(distanceFeet, power.forcedMovementReduction.maxFeet);
			const confirmed = await InputUiUtil.pGetUserBoolean({
				title: "Dwarven armor — Reduce forced movement",
				fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
				htmlDescription: `Is this movement against your will and along the ground? Use your Reaction to prevent ${reductionFeet} feet: ${distanceFeet} → ${distanceFeet - reductionFeet} feet. Resolve the remaining movement on the map; this does not spend your own movement.`,
				textYes: "Use Reaction — reduce movement",
				textNo: "Cancel",
			});
			if (confirmed !== true || !canCommit()) return false;
			forcedMovement = {distanceFeet, alongGround: true, againstWill: true};
		}
		if (power.slotRecovery) {
			if (!slotRecovery) {
				const selected = await InputUiUtil.pGetUserEnum({
					title: "Spell slot to recover",
					fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
					values: power.recoveryOptions,
					fnDisplay: slot => `${slot.pool === "pact" ? "Pact " : ""}Level ${slot.level}${slot.level > slot.recoveredLevel ? ` → level ${slot.recoveredLevel}` : ""}`,
					isResolveItem: true,
				});
				if (!selected || !canCommit()) return false;
				slotRecovery = {pool: selected.pool, level: selected.level};
			}
			const onPerson = await InputUiUtil.pGetUserBoolean({
				title: "Pearl of Power — On Your Person",
				fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
				htmlDescription: "Confirm the attuned pearl is physically on your person. Inventory membership alone does not establish this. Recover the selected slot and spend the pearl's use until dawn?",
				textYes: "On my person — recover slot",
				textNo: "Cancel",
			});
			if (onPerson !== true || !canCommit()) return false;
			slotRecovery = {...slotRecovery, onPerson: true};
		}
		let efaArmorer = null;
		if (power?.kind === "storedSpell") {
			const actingHolder = holder || await this._pGetSpellStoringItemHolder(power);
			if (!actingHolder || !canCommit()) return false;
			const storedResult = await this._page?._spells?.pUseEfaSpellStoringItem?.({itemId, holder: actingHolder, canCommit});
			if (!storedResult?.ok) {
				const message = storedResult?.reason === "alreadyUsed"
					? `${actingHolder.label} already used this exact stored spell this turn.`
					: storedResult?.reason === "cancelled"
						? null
						: storedResult?.reason || "That stored spell cannot be used.";
				if (message) JqueryUtil.doToast({type: "warning", content: message});
				return false;
			}
			if (!choice.isOwner()) {
				JqueryUtil.doToast({type: "warning", content: "The stored spell was used. Check the original sheet before repeating."});
				return false;
			}
			if (action && combatTurn.usage === this._state._data.actionEconomyUsage && !storedResult.actionConsumed) combatTurn.consume(action);
			closeModal?.();
			this._updateItemBonuses(this._state.getItems());
			this._renderItemList();
			this._page?._combat?.renderCombatItemPowers?.();
			this._page?._combat?.renderCombatActionEconomy?.();
			this._page?._playMode?._renderActionsHub?.();
			await this._pSaveItemResult(`Used ${power.name} from ${power.itemName} as ${actingHolder.label} · ${storedResult.usesCurrent}/${storedResult.usesMax} uses remaining`, "success");
			return storedResult;
		}
		// Ordinary items pay synchronously before results or saves. Arcane Armor
		// model transactions own their action and can return an async follow-up.
		const commit = confirmed => {
			const result = this._state.invokeItemPower(itemId, powerId, {
				chargesCost,
				...(confirmed ? {confirmed: true} : {}),
				...(efaArmorer ? {efaArmorer} : {}),
				...(slotRecovery ? {slotRecovery} : {}),
				...(forcedMovement ? {forcedMovement} : {}),
				...(damageType ? {damageType} : {}),
			});
			if (result?.ok && action && !result.actionConsumed) combatTurn.consume(action);
			return result;
		};
		const selectedChargesCost = chargesCost == null ? power.chargesCost : Number(chargesCost);
		if (power?.chargesCostMax && !(power.isToggle && power.isActive) && (
			selectedChargesCost < power.chargesCost
			|| selectedChargesCost > power.chargesCostMax
			|| selectedChargesCost > power.chargesCurrent
		)) {
			JqueryUtil.doToast({type: "warning", content: `Choose an available charge cost for ${power.name}.`});
			return false;
		}
		if (power?.kind === "spell") {
			if (!power.isAvailable || !this._page._spells?.pCastItemSpell) {
				JqueryUtil.doToast({type: "warning", content: power.unavailableReason || "Spell casting is unavailable. Reopen the sheet before using this power."});
				return false;
			}
			if (chargesCost != null && (!Number.isInteger(selectedChargesCost)
				|| selectedChargesCost < (power.chargesCost || 0) || selectedChargesCost > (power.chargesCostMax ?? power.chargesCost ?? 0))) {
				JqueryUtil.doToast({type: "warning", content: "Choose an available charge cost for this spell."});
				return false;
			}
			const castLevel = power.isVariableChargeCast && power.castLevel
				? power.castLevel + selectedChargesCost - power.chargesCost
				: power.castLevel;
			const cast = await this._page._spells.pCastItemSpell({...power, castLevel}, {
				itemPayment: {
					getBlock,
					pConfirm: current => this._pConfirmDestructiveItemPower(current),
					commit,
					refresh: () => {
						closeModal?.();
						this._updateItemBonuses(this._state.getItems());
						this._renderItemList();
						this._page._combat?.renderCombatItemPowers?.();
						this._page._combat?.renderCombatActionEconomy?.();
						if (power.resourceName || power.gemResourceId) this._page._refreshResourceDisplays?.();
						this._page._playMode?._renderActionsHub?.();
					},
				},
			});
			return cast?.result?.ok ? cast.receipt || (returnResult ? cast.result : true) : false;
		}
		if (power?.efaArcaneArmorModelAction === "giant-stature") {
			const roomChoice = await InputUiUtil.pGetUserEnum({
				title: "Giant Stature — Available Space",
				htmlDescription: power.perfected
					? "Choose Large or Huge. Insufficient room prevents only the size change; reach +10 and Advantage on Strength checks and saving throws still apply."
					: "Does the space allow you to become Large? Insufficient room prevents only the size change; the reach increase still applies.",
				values: power.perfected
					? ["Become Large", "Become Huge", "Reach only — insufficient room"]
					: ["Become Large", "Reach only — insufficient room"],
				isResolveItem: true,
			});
			if (roomChoice == null) return false;
			efaArmorer = {
				hasRoom: roomChoice !== "Reach only — insufficient room",
				targetSize: roomChoice === "Become Huge" ? "huge" : "large",
			};
		}
		if (power?.efaArcaneArmorModelAction === "perfected-guardian") {
			efaArmorer = await this._pGetEfaPerfectedGuardianContext(power);
			if (!efaArmorer) return false;
		}
		if (power?.efaArcaneArmorModelAction === "perfected-flight") {
			const confirmed = await CharacterSheetModal.pGetUserBoolean({
				title: "Perfected Armor — Flight",
				htmlDescription: `Spend your Bonus Action and 1 use to gain a ${power.flySpeed}-foot Fly Speed (2 × current ${power.speed}-foot Speed) until the end of this turn?`,
				textYes: `Fly ${power.flySpeed} ft.`,
				textNo: "Cancel",
			});
			if (confirmed !== true) return false;
			efaArmorer = {cancelled: false};
		}
		if (efaArmorer && !canCommit()) return false;
		let result = commit(false);
		if (power.efaArcaneArmorModelAction) result = await result;
		if (result?.needsConfirmation) {
			const confirmed = await this._pConfirmDestructiveItemPower(result.power);
			if (!confirmed || !canCommit()) return false;
			result = commit(true);
		}
		if (!result?.ok) {
			JqueryUtil.doToast({type: "warning", content: result?.reason || "That item power cannot be used."});
			return false;
		}
		if (power?.efaArcaneArmorModelAction === "perfected-guardian") {
			result = await this._pResolveEfaPerfectedGuardianFollowUp(result);
		}
		if (!choice.isOwner()) {
			JqueryUtil.doToast({type: "warning", content: "The item was used. Check the original sheet before repeating."});
			return false;
		}
		const verb = result.power.isToggle
			? result.isActive ? "Activated" : "Deactivated"
			: "Invoked";
		const details = [result.message || `${verb} ${power.name} from ${power.itemName}`];
		if (result.chargesCost) details.push(`Charges ${power.chargesCurrent} → ${result.chargesCurrent}`);
		if (result.usesCurrent != null && power.usesCurrent != null) details.push(`Uses ${power.usesCurrent} → ${result.usesCurrent}`);
		if (result.resourceCurrent != null && power.resourceCurrent != null) details.push(`${power.resourceName || power.name} ${power.resourceCurrent} → ${result.resourceCurrent}`);
		if (result.destroyed) details.push("Item destroyed");
		closeModal?.();
		this._updateItemBonuses(this._state.getItems());
		this._renderItemList();
		if (result.power?.isEfaArcaneArmorPower) {
			this._renderEquippedItems();
			this._updateArmorClass();
			this._updateEncumbrance();
			this._page?.renderCharacter?.();
		} else if (["modifySpeed", "slotRecovery"].includes(result.power?.effectType)
			|| result.power?.reactionResistance || result.power?.timedAbilityBoost) {
			this._page?.renderCharacter?.();
		}
		this._page?._combat?.renderCombatItemPowers?.();
		this._page?._combat?.renderCombatActionEconomy?.();
		this._page?._playMode?._renderActionsHub?.();
		if (result.resourceCurrent != null) this._page._refreshResourceDisplays?.();
		await this._pSaveItemResult(details.join(" · "), result.followUpFailed ? "warning" : "success");
		return choice.isOwner() && (returnResult ? result : true);
	}

	async _pDeclareItemPowerEvent (itemId, event, closeModal) {
		return this._pWithItemChoice(itemId, async (_isCurrent, choice) => {
			const minute = this._state.getGameTimeMinutes();
			let minutes = null;
			if (event === "time") {
				minutes = await InputUiUtil.pGetUserNumber({
					title: "Declare elapsed game time",
					fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
					elePre: e_({tag: "p", txt: "Enter whole minutes elapsed for the entire sheet, not wall-clock time. Active flight consumes this time. Land before declaring unused time for bank recovery. Rests already advance time; do not count them twice."}),
					inputMode: "numeric",
				});
				if (minutes == null) return false;
				if (!Number.isSafeInteger(minutes) || minutes <= 0) {
					JqueryUtil.doToast({type: "warning", content: "Enter a positive whole number of game-time minutes."});
					return false;
				}
			} else {
				const confirmed = await InputUiUtil.pGetUserBoolean({
					title: "Declare dawn",
					fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
					htmlDescription: "Confirm that a new dawn has occurred in the game. This restores all dawn item uses and rolls their charge recharge once; it does not advance time. Do not declare the same dawn twice.",
					textYes: "A new dawn occurred",
					textNo: "Cancel",
				});
				if (confirmed !== true) return false;
			}
			if (!choice.isCurrent() || this._state.getGameTimeMinutes() !== minute) {
				JqueryUtil.doToast({type: "warning", content: "The sheet or game time changed. Reopen the item and declare the event again."});
				return false;
			}
			const result = event === "time"
				? this._state.advanceGameTimeMinutes(minutes, {reason: "item-power-declared-time"})
				: this._state.onDawn();
			if (result?.ok === false) {
				JqueryUtil.doToast({type: "warning", content: result.message || result.reason || "Game time could not be advanced."});
				return false;
			}
			closeModal();
			this.syncItemDerivedState();
			this._renderItemList();
			this._page?.renderCharacter?.();
			const message = event === "time"
				? `Declared ${minutes} minutes elapsed. Check any expired flight and resolve airborne descent manually.`
				: `Declared dawn.${(result.itemRecharges || []).map(recharge => ` ${recharge.name}: ${recharge.breakdown}.`).join("")}`;
			await this._pSaveItemResult(message, "success");
			return true;
		});
	}

	async _showItemPowersModal (itemId, {focusPowerId = null, getFocusRestoreTarget = null, combatTurn = null} = {}) {
		const item = this._state.getItems().find(it => it.id === itemId);
		const powers = this._state.getItemPowers?.()
			.filter(power => power.itemId === itemId && !power.isInlinePrimary) || [];
		if (!item || !powers.length || (focusPowerId && !powers.some(power => power.id === focusPowerId && !power.isReferenceOnly))) {
			if (focusPowerId) JqueryUtil.doToast({type: "warning", content: "This item power is no longer available."});
			return;
		}
		const choice = this._getItemChoice(itemId);
		const powerGuards = new Map(powers.map(power => [power.id, this._getItemPowerGuard(power, choice)]));
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `${item.name} — Powers`,
			isMinHeight0: true,
			isWidth100: true,
			getFocusRestoreTarget,
		});
		const root = e_({tag: "div", clazz: "charsheet__item-powers-modal cs-adaptive-panel"});
		const status = e_({tag: "div", clazz: "charsheet__item-powers-status"});
		const stateLabel = item.requiresAttunement && !item.attuned
			? "Not attuned"
			: !item.equipped
				? powers.every(power => power.requiresEquipped === false)
					? "Carried — confirm on-person eligibility when used"
					: "Unequipped"
				: "Ready";
		status.textContent = item.charges
			? `${stateLabel} · ${item.chargesCurrent ?? item.charges}/${item.charges} charges${item.recharge ? ` · recharges ${item.recharge}` : ""}`
			: stateLabel;
		root.append(status);
		const usesGameTime = powers.some(power => power.timeBank || power.durationMinutes || power.timedAbilityBoost);
		if (usesGameTime || powers.some(power => power.usageType === "dawn")) {
			const maintenance = e_({tag: "div", clazz: "charsheet__item-power-group"});
			maintenance.append(e_({
				tag: "div",
				clazz: "charsheet__item-power-description",
				txt: "Uses declared game time, not a wall-clock timer. Rests already advance time. Dawn is a separate declared event; flight expiry and airborne descent still need your attention.",
			}));
			const controls = e_({tag: "div", clazz: "ve-flex ve-flex-wrap gap-2"});
			for (const [event, label] of [["time", "Declare elapsed time"], ["dawn", "Declare dawn"]]) {
				if (event === "time" && !usesGameTime) continue;
				const button = e_({tag: "button", clazz: "ve-btn ve-btn-default ve-btn-sm", txt: label});
				button.addEventListener("click", () => this._pDeclareItemPowerEvent(itemId, event, () => doClose(true)));
				controls.append(button);
			}
			maintenance.append(controls);
			root.append(maintenance);
		}
		const groups = [
			{key: "action", label: "Action"},
			{key: "bonus", label: "Bonus Action"},
			{key: "reaction", label: "Reaction"},
			{key: "onHit", label: "On Hit"},
			{key: "other", label: "Other"},
		];
		for (const group of groups) {
			const entries = powers.filter(power => power.actionType === group.key);
			if (!entries.length) continue;
			const section = e_({tag: "section", clazz: "charsheet__item-power-group"});
			section.append(e_({tag: "h5", clazz: "charsheet__item-power-group-title", txt: group.label}));
			for (const power of entries) {
				const row = e_({tag: "div", clazz: "charsheet__item-power"});
				CharacterSheetClassUtils.applyItemPowerPreview?.(row, power);
				const body = e_({tag: "div", clazz: "charsheet__item-power-body"});
				body.append(e_({tag: "div", clazz: "charsheet__item-power-name", txt: power.name}));
				const metaParts = [];
				if (power.chargesCost) metaParts.push(`${power.chargesCost} charge${power.chargesCost === 1 ? "" : "s"}`);
				if (power.usesMax) metaParts.push(`${power.usesCurrent}/${power.usesMax} uses`);
				if (power.usageType === "dawn") metaParts.push("restores at declared dawn");
				if (power.actionLabel) metaParts.push(power.actionLabel);
				if (power.minutesRemaining != null) metaParts.push(`${power.minutesRemaining} minutes${power.timeBank ? " banked" : " remaining"}${power.isActive ? " · flight active" : ""}`);
				if (power.castLevel) metaParts.push(`level ${power.castLevel}`);
				if (power.spellSaveDc) metaParts.push(`DC ${power.spellSaveDc}`);
				if (power.spellAttackBonus != null) metaParts.push(`${power.spellAttackBonus >= 0 ? "+" : ""}${power.spellAttackBonus} attack`);
				if (power.isDestructive) metaParts.push("destroys item");
				if (power.isReferenceOnly) metaParts.push("rules reference");
				if (metaParts.length) body.append(e_({tag: "div", clazz: "charsheet__item-power-meta", txt: metaParts.join(" · ")}));
				if (power.description) body.append(e_({tag: "div", clazz: "charsheet__item-power-description", txt: power.description}));
				if (power.unavailableReason && !power.isReferenceOnly) body.append(e_({tag: "div", clazz: "charsheet__item-power-description", txt: power.unavailableReason}));
				if (power.isReferenceOnly) {
					row.append(body);
					section.append(row);
					continue;
				}
				let chargeChoice = null;
				let recoveryChoice = null;
				if (power.slotRecovery && power.recoveryOptions.length) {
					const label = e_({tag: "label", txt: "Spell slot to recover", clazz: "charsheet__item-power-description"});
					recoveryChoice = e_({tag: "select", clazz: "form-control input-sm", "aria-label": "Spell slot to recover"});
					for (const slot of power.recoveryOptions) {
						recoveryChoice.append(e_({
							tag: "option",
							value: `${slot.pool}:${slot.level}`,
							txt: `${slot.pool === "pact" ? "Pact " : ""}Level ${slot.level} (${slot.current}/${slot.max})${slot.level > slot.recoveredLevel ? ` → recover level ${slot.recoveredLevel}` : ""}`,
						}));
					}
					label.append(recoveryChoice);
					body.append(label);
				}
				if (power.chargesCostMax > power.chargesCost && !(power.isToggle && power.isActive)) {
					chargeChoice = e_({tag: "select", clazz: "form-control input-xs", title: `Charges to spend on ${power.name}`});
					const maxSpend = Math.min(power.chargesCostMax, power.chargesCurrent);
					for (let cost = power.chargesCost; cost <= maxSpend; cost++) {
						const castLevel = power.castLevel ? power.castLevel + cost - power.chargesCost : null;
						chargeChoice.append(e_({tag: "option", value: String(cost), txt: `${cost} charge${cost === 1 ? "" : "s"}${castLevel ? ` · level ${castLevel}` : ""}`}));
					}
					body.append(chargeChoice);
				}
				const use = e_({
					tag: "button",
					clazz: `ve-btn ve-btn-sm ${power.isDestructive ? "ve-btn-danger" : "ve-btn-primary"}`,
					txt: power.invokeLabel || (power.isToggle ? (power.isActive ? "Deactivate" : "Activate") : power.kind === "spell" ? "Cast" : power.kind === "storedSpell" ? "Use" : "Invoke"),
				});
				if (power.id === focusPowerId) use.dataset.itemPowerFocus = "";
				use.disabled = !power.isAvailable;
				use.title = power.unavailableReason || `${power.invokeLabel || (power.kind === "spell" ? "Cast" : power.kind === "storedSpell" ? "Use" : "Invoke")} ${power.name}`;
				use.addEventListener("click", async () => {
					const chargesCost = chargeChoice ? Number(chargeChoice.value) : null;
					const selectedRecovery = recoveryChoice?.value;
					const [pool, level] = selectedRecovery?.split(":") || [];
					const guard = powerGuards.get(power.id);
					const used = await this._pInvokeItemPower(itemId, power.id, {
						combatTurn,
						powerGuard: caster => (chargeChoice && Number(chargeChoice.value) !== chargesCost) || recoveryChoice?.value !== selectedRecovery
							? "The selected power options changed. Choose again."
							: guard(caster),
						closeModal: focusPowerId ? null : () => doClose(true),
						chargesCost,
						slotRecovery: selectedRecovery ? {pool, level: Number(level)} : null,
					});
					if (focusPowerId && used) doClose(true);
				});
				row.append(body, use);
				section.append(row);
			}
			root.append(section);
		}
		modalInner.append(root);
		if (focusPowerId) CharacterSheetModal.focusFirst(modalInner, {preferSelector: "[data-item-power-focus]"});
	}

	_renderItemDetails (item) {
		let html = "";
		const arcaneArmorStatus = this._state.getEfaArcaneArmorBindingStatus?.();
		const isActiveArcaneArmor = arcaneArmorStatus?.active && arcaneArmorStatus.boundItemId === item.id;

		// Type and rarity - filter out special rarity values
		const typeStr = this._getItemTypeTag(item) || this._getCustomTypeForItem(item).toTitleCase();
		const displayRarity = item.rarity && !["none", "unknown", "unknown (magic)", "varies"].includes(item.rarity.toLowerCase());
		if (typeStr || displayRarity) {
			html += `<p class="ve-muted">${typeStr}${displayRarity ? `, ${item.rarity.toTitleCase()}` : ""}</p>`;
		}

		// Weapon stats
		if (item.weapon) {
			const damageDie = this._state.getWeaponDamageDie(item);
			// Effective profile so a feature-granted versatile property (Steel Hawk's
			// Nimble Lancer) shows its 1H/2H breakdown here too.
			const dmgProfile = this._state.getEffectiveWeaponDamageProfile?.(item) || {dmg1: item.dmg1, dmg2: item.dmg2};
			const versatileBreakdown = dmgProfile.dmg2 ? ` <span class="ve-muted">(${dmgProfile.dmg1} 1H / ${dmgProfile.dmg2} 2H)</span>` : "";
			html += `<p><strong>Damage:</strong> ${damageDie}${versatileBreakdown} ${item.dmgType ? Parser.dmgTypeToFull(item.dmgType) : ""}</p>`;
			if (item.property?.length) {
				html += `<p><strong>Properties:</strong> ${item.property.map(p => this._formatProperty(p)).join(", ")}</p>`;
			}
			if (item.mastery?.length) {
				html += `<p><strong>Mastery:</strong> ${item.mastery.map(m => this._formatMastery(m)).join(", ")}</p>`;
			}
			if (item.range) {
				html += `<p><strong>Range:</strong> ${item.range}</p>`;
			}
		}

		// Armor stats
		if (item.armor) {
			const armorAc = CharacterSheetItemUtils.parseBonus(item.ac) + CharacterSheetItemUtils.parseBonus(item.bonusAc);
			const armorType = item.armorType || this._state._inferArmorType(item);
			const dexterity = armorType === "light" ? " + Dexterity modifier"
				: armorType === "medium" ? ` + Dexterity modifier (max ${item.dexterityMax ?? 2})` : "";
			html += `<p><strong>AC:</strong> ${armorAc}${dexterity}</p>`;
			if (item.strength) {
				html += `<p><strong>Strength Required:</strong> ${item.strength}${isActiveArcaneArmor ? ` <span class="text-success">— ignored while worn as Arcane Armor</span>` : ""}</p>`;
			}
			if (item.stealth) {
				html += `<p><strong>Stealth:</strong> Disadvantage</p>`;
			}
		}

		// Weight and value
		if (item.weight) {
			html += `<p><strong>Weight:</strong> ${item.weight} lb.</p>`;
		}
		if (item.value) {
			html += `<p><strong>Value:</strong> ${Parser.itemValueToFull(item)}</p>`;
		}

		// Attunement
		const attunement = item.requiresAttunement ?? item.reqAttune;
		if (attunement) {
			const attStr = typeof item.reqAttune === "string" ? item.reqAttune : attunement === true ? "Yes" : attunement;
			html += `<p><strong>Requires Attunement:</strong> ${attStr}</p>`;
		}

		if (item.appliedUpgrades?.length) {
			html += `<p><strong>Upgrades:</strong> ${item.appliedUpgrades
				.map(upgrade => CharacterSheetClassUtils.escapeHtml(upgrade.name)).join(", ")}</p>`;
		}

		// Description
		if (item.entries) {
			html += `<hr>${Renderer.get().render({type: "entries", entries: item.entries})}`;
		}

		return html;
	}

	/**
	 * Material section for the item details modal.
	 * @param {object} item Projected inventory item.
	 * @returns {string} HTML, or "" when the item has no material.
	 */
	_renderItemMaterialDetails (item) {
		if (typeof CharacterSheetMaterials === "undefined") return "";
		const material = this._state.getItemMaterialEntity?.(item);
		if (!material) return "";

		const esc = str => String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
		const notes = CharacterSheetMaterials.getMaterialNotes(item, material);
		const summary = CharacterSheetMaterials.getSummary(material, item);

		let html = `<p><strong>Material:</strong> ${CharacterSheetMaterials.getMaterialHoverHtml(material)}${summary ? ` <span class="ve-muted ve-small">(${esc(summary)})</span>` : ""}</p>`;
		const description = CharacterSheetMaterials.getMaterialDescription(material);
		if (description) html += `<p class="ve-small ve-muted">${esc(description)}</p>`;

		const mc = this._state.getMagicCapacityStatus?.(item.id);
		if (mc) {
			const label = mc.isUnlimited
				? `${mc.count} effects &mdash; unlimited capacity`
				: mc.isSuppressing
					? `${mc.count} effects &mdash; suppresses magic`
					: `${mc.count} / ${mc.capacityDisplay}`;
			html += `<p><strong>Magic Capacity:</strong> ${label}${mc.isOverloaded ? ` <span class="text-danger">(overloaded by ${mc.overage}, interference DC ${mc.dc})</span>` : ""}</p>`;
		}

		if (notes.length) {
			html += `<ul class="ve-small">${notes.map(n => `<li><strong>${esc(n.label)}.</strong> ${esc(n.description)}</li>`).join("")}</ul>`;
		}

		const degradation = this._state.getItemDegradation?.(item.id);
		if (degradation) {
			const summaryTxt = CharacterSheetMaterials.getDegradationSummary(this._state.getItemRaw(item.id));
			const repairTxt = degradation.isDestroyed
				? "Destroyed — it cannot be repaired."
				: degradation.repair?.method === "shortRest"
					? `Repaired over a Short Rest${degradation.repair.tool ? ` with ${esc(degradation.repair.tool)}` : ""}.`
					: "Repaired manually.";
			html += `<p class="charsheet__degradation-line ${degradation.isDestroyed ? "charsheet__degradation-line--destroyed" : "charsheet__degradation-line--worn"}"><strong>Degraded:</strong> ${esc(summaryTxt)}${degradation.stacks > 1 && !degradation.isDestroyed ? ` (${degradation.stacks} events)` : ""} <span class="ve-muted ve-small">${repairTxt}</span> <button type="button" class="ve-btn ve-btn-xxs ve-btn-default charsheet__material-repair-btn" data-item-id="${esc(item.id)}">Repair</button></p>`;
		}
		return html;
	}

	/**
	 * `<option>` markup for the custom-item Material dropdown, grouped by category.
	 * Values are `name|source` so a material is addressable without a second lookup.
	 * @returns {string}
	 */
	_getCustomItemMaterialOptions () {
		if (typeof CharacterSheetMaterials === "undefined") return "";
		if (this._state.getSettings?.()?.enableMaterials === false) return "";
		const materials = this._page.getItemMaterials?.() || [];
		if (!materials.length) return "";

		const esc = str => String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
		const byCategory = new Map();
		for (const mat of materials) {
			const cat = mat.materialCategory || "other";
			if (!byCategory.has(cat)) byCategory.set(cat, []);
			byCategory.get(cat).push(mat);
		}

		return [...byCategory.entries()].map(([cat, mats]) => {
			const label = CharacterSheetMaterials.CATEGORY_LABELS[cat] || cat;
			const opts = mats.map(m => `<option value="${esc(`${m.name}|${m.source}`)}">${esc(m.name)}</option>`).join("");
			return `<optgroup label="${esc(label)}">${opts}</optgroup>`;
		}).join("");
	}

	/**
	 * Tooltip for the Magic Capacity badge — the tally, the state, and the DC when
	 * the item is carrying more than the material can hold.
	 * @param {object} material
	 * @param {object} status From `state.getMagicCapacityStatus`.
	 * @returns {string}
	 */
	_getMagicCapacityTooltip (material, status) {
		const name = material?.name || "Material";
		if (status.isUnlimited) return `${name} holds any number of enchantments — ${status.count} counted. Click for details.`;
		if (status.isSuppressing) return `${name} suppresses magic rather than storing it. Click for details.`;
		if (status.isOverloaded) return `Magic Capacity ${status.count}/${status.capacityDisplay} — overloaded by ${status.overage}. Interference DC ${status.dc}. Click to roll.`;
		return `Magic Capacity ${status.count}/${status.capacityDisplay}. Click for details.`;
	}

	/**
	 * Parse a `name|source` dropdown value into a stored material reference.
	 * @param {string} value
	 * @returns {{name: string, source: string}|undefined} undefined when no material is chosen,
	 *          so the merge leaves an existing material untouched only when the field is absent.
	 */
	_parseCustomItemMaterial (value) {
		if (!value) return undefined;
		const [name, source] = String(value).split("|");
		if (!name) return undefined;
		return {name, source: source || "TGTT"};
	}

	_renderBasicItemDetails (item) {
		let html = `<p class="ve-muted">${item.type || "Item"}</p>`;

		if (item.weight) {
			html += `<p><strong>Weight:</strong> ${item.weight} lb.</p>`;
		}

		if (item.damage) {
			html += `<p><strong>Damage:</strong> ${item.damage}</p>`;
		}

		if (item.ac) {
			html += `<p><strong>AC:</strong> ${item.ac}</p>`;
		}

		return html;
	}

	_updateEncumbrance () {
		// Carry breakdown (respects Thelemar homebrew rules) is the single source of
		// truth. It separates the bearer's physical body capacity from the implicit
		// Bag-of-Holding split: stowable gear fills the bag first (bagLoad), the body
		// carries the overflow plus worn gear and the bag's own weight (bodyLoad).
		const carryBreakdown = this._state.getCarryingCapacityBreakdown();
		const bodyCapacity = carryBreakdown.bodyCapacity;
		const bodyLoad = carryBreakdown.bodyLoad; // on-body weight after filling the bag
		const bagCapacity = carryBreakdown.bagCapacity;
		const bagLoad = carryBreakdown.bagLoad; // weight notionally inside the bag
		const hasBag = carryBreakdown.hasExtradimensional;

		// For encumbrance thresholds, use standard STR-based calculation
		const strScore = this._state.getAbilityTotal("str");
		const encumberedThreshold = strScore * 5;
		const heavilyEncumberedThreshold = strScore * 10;

		// Physical-carry readout: on-body load over body capacity. With no bag this
		// equals total weight over total capacity (unchanged behaviour).
		for (const id of ["charsheet-total-weight", "charsheet-carrying-current"]) {
			const el = document.getElementById(id);
			if (el) el.textContent = bodyLoad.toFixed(1);
		}
		for (const id of ["charsheet-carrying-capacity", "charsheet-carrying-max"]) {
			const el = document.getElementById(id);
			if (el) el.textContent = bodyCapacity;
		}

		// Physical-carry bar (fill = on-body load over body capacity)
		const fillPercent = bodyCapacity > 0 ? Math.min((bodyLoad / bodyCapacity) * 100, 100) : 0;
		const fillEl = document.getElementById("charsheet-carrying-fill");
		if (fillEl) {
			fillEl.style.width = `${fillPercent}%`;

			// Update bar colour based on encumbrance (on-body load vs BODY capacity —
			// extradimensional storage must not mask physical overload).
			fillEl.classList.remove("encumbered", "heavily-encumbered", "over-capacity");
			if (bodyLoad > bodyCapacity) {
				fillEl.classList.add("over-capacity");
			} else if (bodyLoad > heavilyEncumberedThreshold) {
				fillEl.classList.add("heavily-encumbered");
			} else if (bodyLoad > encumberedThreshold) {
				fillEl.classList.add("encumbered");
			}
		}

		// Separate Bag-of-Holding bar: only shown when an extradimensional container
		// is equipped, so it is OBVIOUS which bar is the bag. Distinct violet styling.
		const bagWrap = document.getElementById("charsheet-carrying-bag");
		if (bagWrap) {
			if (hasBag) {
				bagWrap.hidden = false;
				const bagFill = document.getElementById("charsheet-carrying-bagfill");
				if (bagFill) {
					const bagPercent = bagCapacity > 0 ? Math.min((bagLoad / bagCapacity) * 100, 100) : 0;
					bagFill.style.width = `${bagPercent}%`;
				}
				const bagCur = document.getElementById("charsheet-carrying-bag-current");
				if (bagCur) bagCur.textContent = bagLoad.toFixed(1);
				const bagMax = document.getElementById("charsheet-carrying-bag-max");
				if (bagMax) bagMax.textContent = bagCapacity;
			} else {
				bagWrap.hidden = true;
			}
		}

		// Update encumbrance status
		const encumbranceStatus = document.getElementById("charsheet-encumbrance-status");
		if (encumbranceStatus) {
			encumbranceStatus.classList.remove("text-success", "text-warning", "text-danger");

			if (bodyLoad > bodyCapacity) {
				encumbranceStatus.classList.add("text-danger");
				encumbranceStatus.textContent = "Over Capacity!";
			} else if (bodyLoad > heavilyEncumberedThreshold) {
				encumbranceStatus.classList.add("text-danger");
				encumbranceStatus.textContent = "Heavily Encumbered";
			} else if (bodyLoad > encumberedThreshold) {
				encumbranceStatus.classList.add("text-warning");
				encumbranceStatus.textContent = "Encumbered";
			} else {
				encumbranceStatus.classList.add("text-success");
				encumbranceStatus.textContent = "Normal";
			}
		}
	}

	_updateArmorClass () {
		this._syncArmorState();
		this._page.renderCharacter();
	}

	/**
	 * Calculate total bonus of a specific type from equipped/attuned items
	 * @param {string} bonusType - The bonus type to calculate (e.g., "bonusAc", "bonusSavingThrow")
	 * @param {Array} items - All inventory items
	 * @param {Array} excludeItems - Items to exclude (already counted elsewhere)
	 * @returns {number} Total bonus
	 */
	_calculateItemBonuses (bonusType, items, excludeItems = []) {
		const excludeIds = excludeItems.filter(Boolean).map(i => i.id);
		return items
			.filter(item => {
				if (excludeIds.includes(item.id)) return false;
				// Item must be equipped
				if (!item.equipped) return false;
				// If item requires attunement, it must be attuned
				if (item.requiresAttunement && !item.attuned) return false;
				if (bonusType === "bonusAc" && (this._state.isBodyArmorItem(item) || this._state.isShieldItem(item))) return false;
				// Conditional AC bonuses are evaluated by state.getAc() against live armor/shield state.
				if (bonusType === "bonusAc" && item.effects?.some(effect => effect?.type === "acBonusConditional")) return false;
				return CharacterSheetItemUtils.parseBonus(item[bonusType]) !== 0;
			})
			.reduce((sum, item) => sum + CharacterSheetItemUtils.parseBonus(item[bonusType]), 0);
	}

	/**
	 * Update state with all item bonuses from equipped/attuned items
	 */
	_updateItemBonuses (items) {
		// Calculate various bonuses
		// NOTE: AC bonuses are NOT included here — they are handled separately
		// by setItemAcBonus() (which properly excludes armor/shield to avoid double-counting)
		const bonuses = {
			savingThrow: this._calculateItemBonuses("bonusSavingThrow", items, []),
			spellAttack: this._calculateItemBonuses("bonusSpellAttack", items, []),
			spellSaveDc: this._calculateItemBonuses("bonusSpellSaveDc", items, []),
			abilityCheck: this._calculateItemBonuses("bonusAbilityCheck", items, []),
			// Per-ability saving throw bonuses
			savingThrowStr: this._calculateItemBonuses("bonusSavingThrowStr", items, []),
			savingThrowDex: this._calculateItemBonuses("bonusSavingThrowDex", items, []),
			savingThrowCon: this._calculateItemBonuses("bonusSavingThrowCon", items, []),
			savingThrowInt: this._calculateItemBonuses("bonusSavingThrowInt", items, []),
			savingThrowWis: this._calculateItemBonuses("bonusSavingThrowWis", items, []),
			savingThrowCha: this._calculateItemBonuses("bonusSavingThrowCha", items, []),
			// Per-ability ability-check bonuses (mirrors the saves above)
			abilityCheckStr: this._calculateItemBonuses("bonusAbilityCheckStr", items, []),
			abilityCheckDex: this._calculateItemBonuses("bonusAbilityCheckDex", items, []),
			abilityCheckCon: this._calculateItemBonuses("bonusAbilityCheckCon", items, []),
			abilityCheckInt: this._calculateItemBonuses("bonusAbilityCheckInt", items, []),
			abilityCheckWis: this._calculateItemBonuses("bonusAbilityCheckWis", items, []),
			abilityCheckCha: this._calculateItemBonuses("bonusAbilityCheckCha", items, []),
			// Additional bonus types
			proficiencyBonus: this._calculateItemBonuses("bonusProficiencyBonus", items, []),
			savingThrowConcentration: this._calculateItemBonuses("bonusSavingThrowConcentration", items, []),
			spellDamage: this._calculateItemBonuses("bonusSpellDamage", items, []),
		};

		// Calculate the lowest critThreshold from equipped/attuned items (if any)
		const critItems = items.filter(item => {
			if (!item.equipped) return false;
			if (item.requiresAttunement && !item.attuned) return false;
			return item.critThreshold && item.critThreshold < 20;
		});
		if (critItems.length > 0) {
			bonuses.critThreshold = Math.min(...critItems.map(i => i.critThreshold));
		}

		// Collect speed modifications from equipped/attuned items
		const speedMods = this._getItemSpeedModifications(items);
		if (speedMods) {
			bonuses.speedBonus = speedMods.bonus || {};
			bonuses.speedStatic = speedMods.static || {};
			if (Object.keys(speedMods.equal || {}).length) bonuses.speedEqual = speedMods.equal;
			if (Object.keys(speedMods.multiply || {}).length) bonuses.speedMultiply = speedMods.multiply;
		}

		// Collect bonus spell slots from equipped/attuned items
		const spellSlotBonuses = this._getItemSpellSlotBonuses(items);
		if (Object.keys(spellSlotBonuses).length) {
			bonuses.spellSlots = spellSlotBonuses;
		}

		// Collect ability score overrides from equipped/attuned items
		const abilityOverrides = this._getItemAbilityOverrides(items);

		// Collect item-granted spells from equipped/attuned items
		const itemSpells = this._getItemGrantedSpells(items);

		// Collect defensive properties from equipped/attuned items
		const defenses = this._getItemDefenses(items);

		// Collect senses from equipped/attuned items
		const itemSenses = this._getItemSenses(items);
		const itemSenseBonuses = this._getItemSenseBonuses(items);

		// Add prose-derived saving-throw bonuses (structured bonuses already counted above)
		const proseSaveBonus = this._getItemProseSaveBonus(items);
		if (proseSaveBonus) bonuses.savingThrow = (bonuses.savingThrow || 0) + proseSaveBonus;

		// Store bonuses and defenses in state for use by other modules
		this._state.setItemBonuses(bonuses, {isManual: false});
		this._state.setItemDefenses(defenses);
		this._state.setItemAbilityOverrides(abilityOverrides);
		this._state.setItemGrantedSpells(itemSpells);
		this._state.setItemSenses(itemSenses);
		if (typeof this._state.setItemSenseBonuses === "function") this._state.setItemSenseBonuses(itemSenseBonuses);
	}

	/**
	 * Sum passive saving-throw bonuses expressed only in item prose (e.g. Cloak of Protection:
	 * "+1 bonus to AC and saving throws"). Items that express the same effect structurally via
	 * `bonusSavingThrow` are skipped to avoid double-counting.
	 * @param {Array} items - All inventory items
	 * @returns {number} Total prose-derived saving-throw bonus
	 */
	_getItemProseSaveBonus (items) {
		let total = 0;
		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;
			if (item.bonusSavingThrow) continue; // structured wins
			const prose = this._parseItemEffectProse(item);
			total += prose.saveBonus || 0;
		}
		return total;
	}

	/**
	 * Collect defensive properties (resist, immune, vulnerable, conditionImmune) from equipped/attuned items,
	 * plus passive combat display effects and chosen spell-by-name immunities.
	 * @param {Array} items - All inventory items
	 * @returns {object}
	 */
	_getItemDefenses (items) {
		const defenses = {
			resist: [],
			immune: [],
			vulnerable: [],
			conditionImmune: [],
			combatEffects: this._state.getItemCombatEffects(items),
			spellImmunities: [],
			regeneration: [],
		};

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;
			if (CharacterSheetState.isPotionItem(item)) continue;

			const source = item.name || "Magic Item";

			// Each can be an array of strings or an array of objects with type/note
			if (item.resist?.length) {
				for (const r of item.resist) {
					const type = typeof r === "string" ? r : r?.resist || r?.type || r;
					if (type && typeof type === "string") defenses.resist.push({type, source});
				}
			}
			if (item.immune?.length) {
				for (const i of item.immune) {
					const type = typeof i === "string" ? i : i?.immune || i?.type || i;
					if (type && typeof type === "string") defenses.immune.push({type, source});
				}
			}
			if (item.vulnerable?.length) {
				for (const v of item.vulnerable) {
					const type = typeof v === "string" ? v : v?.vulnerable || v?.type || v;
					if (type && typeof type === "string") defenses.vulnerable.push({type, source});
				}
			}
			if (item.conditionImmune?.length) {
				for (const c of item.conditionImmune) {
					const type = typeof c === "string" ? c : c?.conditionImmune || c?.type || c;
					if (type && typeof type === "string") defenses.conditionImmune.push({type, source});
				}
			}

			// Prose defenses fill gaps where the matching structured field is absent
			const prose = this._parseItemEffectProse(item);
			const addProse = (bucket, structuredPresent) => {
				if (structuredPresent) return; // structured wins for this class
				for (const type of prose.defenses[bucket]) {
					if (!defenses[bucket].some(d => d.type === type)) defenses[bucket].push({type, source});
				}
			};
			addProse("resist", item.resist?.length);
			addProse("immune", item.immune?.length);
			addProse("vulnerable", item.vulnerable?.length);
			addProse("conditionImmune", item.conditionImmune?.length);

			// Player-chosen spell-by-name immunities (Threefold Spellward, etc.)
			if (item.spellImmunitySlots?.count && Array.isArray(item.chosenSpellImmunities)) {
				for (const sp of item.chosenSpellImmunities) {
					const name = typeof sp === "string" ? sp : sp?.name;
					if (!name) continue;
					defenses.spellImmunities.push({
						name,
						source: typeof sp === "object" ? sp.source : undefined,
						itemSource: source,
					});
				}
			}

			// Start-of-turn regeneration (applied via getTurnStartEffects)
			if (item.regeneration) {
				const r = item.regeneration;
				const value = r.value ?? r.amount ?? r.hp;
				if (value != null && value !== "") {
					defenses.regeneration.push({
						value,
						name: r.name || source,
						source,
						condition: r.condition || r.note || null,
					});
				}
			}
		}

		return defenses;
	}

	/**
	 * Collect senses from equipped/attuned items
	 * @param {Array} items - All inventory items
	 * @returns {object} { darkvision: N, blindsight: N, tremorsense: N, truesight: N }
	 */
	_getItemSenses (items) {
		const senses = {darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0};

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;

			// Structured senses take precedence
			if (item.senses) {
				if (item.senses.darkvision) senses.darkvision = Math.max(senses.darkvision, item.senses.darkvision);
				if (item.senses.blindsight) senses.blindsight = Math.max(senses.blindsight, item.senses.blindsight);
				if (item.senses.tremorsense) senses.tremorsense = Math.max(senses.tremorsense, item.senses.tremorsense);
				if (item.senses.truesight) senses.truesight = Math.max(senses.truesight, item.senses.truesight);
			}

			// Prose "set/grant" senses fill gaps where no structured value exists for that type
			const prose = this._parseItemEffectProse(item);
			for (const [type, value] of Object.entries(prose.senses.set)) {
				if (item.senses?.[type] || item.effects?.some(effect => [`sense:${type}`, `senseBonus:${type}`].includes(effect?.type))) continue; // typed data wins
				senses[type] = Math.max(senses[type] || 0, value);
			}
		}

		return senses;
	}

	/**
	 * Collect ADDITIVE sense-range bonuses from prose (e.g. Goggles of Night: "if you already
	 * have darkvision, increases its range by 60 feet"). Modeled additively so an item with no
	 * base sense yields the bonus as the effective range, and one with a base adds on top.
	 * @param {Array} items - All inventory items
	 * @returns {object} { darkvision: N, blindsight: N, tremorsense: N, truesight: N }
	 */
	_getItemSenseBonuses (items) {
		const bonuses = {darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0};

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;

			const prose = this._parseItemEffectProse(item);
			for (const [type, value] of Object.entries(prose.senses.increase)) {
				if (item.senses?.[type] || item.effects?.some(effect => [`sense:${type}`, `senseBonus:${type}`].includes(effect?.type))) continue; // typed data wins
				bonuses[type] = (bonuses[type] || 0) + value;
			}
		}

		return bonuses;
	}

	/**
	 * Collect speed modifications from equipped/attuned items
	 * Items use the modifySpeed schema: { bonus: {walk: N, fly: N, ...}, static: {fly: N, ...} }
	 * @param {Array} items - All inventory items
	 * @returns {object|null} Merged speed modifications or null if none
	 */
	_getItemSpeedModifications (items) {
		const bonus = {}; // Additive speed bonuses
		const staticSpeeds = {}; // Static speed grants (e.g., fly 30)
		const equal = {}; // Equal-to speeds (e.g., fly = walk)
		const multiply = {}; // Speed multipliers (e.g., walk x2)

		let hasAny = false;

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;
			const speedPower = item.itemPowers?.find(power => power.effectType === "modifySpeed");
			// Timed movement is projected live by State so expiration cannot leave a cached speed.
			if (speedPower?.timeBank || speedPower?.durationMinutes) continue;

			if (item.modifySpeed) {
				if (speedPower && !this._state.isItemSpeedPowerActive(item, speedPower)) continue;
				hasAny = true;
				CharacterSheetState.mergeItemSpeedModifications({bonus, static: staticSpeeds, equal, multiply}, item.modifySpeed);
			}

			// Prose speed fills gaps where no structured modifySpeed entry exists for that type
			const prose = this._parseItemEffectProse(item);
			const structuredHas = (type) => item.modifySpeed && (
				item.modifySpeed.bonus?.[type] != null
				|| item.modifySpeed.static?.[type] != null
				|| item.modifySpeed.equal?.[type] != null
				|| item.modifySpeed.multiply?.[type] != null);
			for (const [type, value] of Object.entries(prose.speed.bonus)) {
				if (structuredHas(type)) continue;
				bonus[type] = (bonus[type] || 0) + value;
				hasAny = true;
			}
			for (const [type, value] of Object.entries(prose.speed.static)) {
				if (structuredHas(type)) continue;
				staticSpeeds[type] = Math.max(staticSpeeds[type] || 0, value);
				hasAny = true;
			}
			for (const [type, equalTo] of Object.entries(prose.speed.equal)) {
				if (structuredHas(type)) continue;
				equal[type] = equalTo;
				hasAny = true;
			}
		}

		return hasAny ? {bonus, static: staticSpeeds, equal, multiply} : null;
	}

	/**
	 * Collect bonus spell slots from equipped/attuned items
	 * Parses item entries for phrases like "gain an additional 3rd level spell slot"
	 * @param {Array} items - All inventory items
	 * @returns {object} Keyed by spell level, e.g., {3: 1, 5: 2} for +1 3rd-level slot, +2 5th-level slots
	 */
	_getItemSpellSlotBonuses (items) {
		const slotBonuses = {};

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;

			// Parse item entries for spell slot modifiers
			const entriesText = this._getItemEntriesTextForParsing(item);
			if (!entriesText) continue;

			const modifiers = FeatureModifierParser.parseModifiers(entriesText, item.name || "Item");
			for (const mod of modifiers) {
				if (mod.isSpellSlot && mod.slotLevel && mod.slotCount) {
					slotBonuses[mod.slotLevel] = (slotBonuses[mod.slotLevel] || 0) + mod.slotCount;
				}
			}
		}

		return slotBonuses;
	}

	/**
	 * Get entries text from an item for parsing
	 * @param {object} item - The item object
	 * @returns {string} Plain text from entries
	 */
	_getItemEntriesTextForParsing (item) {
		const entries = this._getEffectiveItemEntries(item);
		if (!entries?.length) return "";

		// Convert entries to plain text
		return entries
			.map(e => typeof e === "string" ? e : (e?.entries ? e.entries.join(" ") : JSON.stringify(e)))
			.join(" ")
			.replace(/<[^>]*>/g, " ")
			.replace(/\{@[^}]+\s+([^}|]+)(?:\|[^}]*)?\}/g, "$1") // Strip {@tag text|...} to text
			.replace(/\s+/g, " ")
			.trim();
	}

	/**
	 * Get the effective entries for an item, re-hydrating from the loaded item catalog when an
	 * inventory item is missing its `entries` (e.g. items added before entries were preserved, or
	 * older saved characters). Custom items are never re-hydrated. Lookup is by name|source.
	 * @param {object} item - The item object (flat inventory shape)
	 * @returns {Array|null} The entries array, or null if none available
	 */
	_getEffectiveItemEntries (item) {
		if (item?.entries?.length) return item.entries;
		if (!item?.name) return null;
		// Don't re-hydrate custom items — their text is authoritative as stored.
		if (item._isCustom || item.source === "Custom") return null;
		if (!this._allItems?.length) return null;
		const nameLower = item.name.toLowerCase();
		const sourceLower = (item.source || "").toLowerCase();
		const match = this._allItems.find(i =>
			i.name?.toLowerCase() === nameLower
			&& (!sourceLower || (i.source || "").toLowerCase() === sourceLower));
		return match?.entries?.length ? match.entries : null;
	}

	/**
	 * Parse an equipped/attuned item's prose `entries` for mechanical effects that are not (or not
	 * fully) expressed in structured fields. This is a deliberately item-focused, local parser
	 * (separate from the shared FeatureModifierParser) so item behaviour can be tuned and tested
	 * without affecting feature parsing.
	 *
	 * Precedence: callers apply structured fields first and use prose only to fill gaps.
	 *
	 * @param {object} item - The flat inventory item
	 * @returns {{senses: {set: object, increase: object}, defenses: {resist: string[], immune: string[], vulnerable: string[], conditionImmune: string[]}, speed: {bonus: object, static: object, equal: object}, ability: {static: object, bonus: object}, saveBonus: number}}
	 */
	_parseItemEffectProse (item) {
		const result = {
			senses: {set: {}, increase: {}},
			defenses: {resist: [], immune: [], vulnerable: [], conditionImmune: []},
			speed: {bonus: {}, static: {}, equal: {}},
			ability: {static: {}, bonus: {}},
			saveBonus: 0,
		};

		const text = this._getItemEntriesTextForParsing(item);
		if (!text) return result;
		const lower = text.toLowerCase();

		// ---- Senses (always treated as passive) ----
		const senseNames = ["darkvision", "blindsight", "tremorsense", "truesight"];
		for (const sense of senseNames) {
			// "increase(s) [its/the/your] range by N feet" — Goggles-style conditional grant.
			// Modeled as an additive bonus so: no base => 0 + N; existing base => base + N.
			const increaseRe = new RegExp(`${sense}[^.]*?increases?(?:\\s+(?:its|the|your))?\\s+range\\s+by\\s+(\\d+)\\s*(?:feet|ft)`, "i");
			// Also catch the simpler "{sense} increases by N feet".
			const increaseRe2 = new RegExp(`${sense}\\s+(?:increases?|extends?)\\s+by\\s+(\\d+)\\s*(?:feet|ft)`, "i");
			const incM = increaseRe.exec(lower) || increaseRe2.exec(lower);
			if (incM) result.senses.increase[sense] = Math.max(result.senses.increase[sense] || 0, parseInt(incM[1]));

			// "you have/gain {sense} out to [a range/distance of] N feet" / "{sense} of N feet" /
			// "N feet of {sense}". A plain grant — modeled as a floor (max).
			const setPatterns = [
				new RegExp(`(?:have|gain|grants?|with)\\s+${sense}\\s+(?:out\\s+to\\s+)?(?:a\\s+(?:range|distance)\\s+of\\s+)?(\\d+)\\s*(?:feet|ft)`, "i"),
				new RegExp(`${sense}\\s+(?:with\\s+a\\s+range\\s+of\\s+|range\\s+of\\s+|of\\s+|to\\s+)(\\d+)\\s*(?:feet|ft)`, "i"),
				new RegExp(`(\\d+)\\s*(?:feet|ft)\\.?\\s+of\\s+${sense}`, "i"),
			];
			for (const re of setPatterns) {
				const m = re.exec(lower);
				if (m) { result.senses.set[sense] = Math.max(result.senses.set[sense] || 0, parseInt(m[1])); break; }
			}
			// Self-dedup: if this item describes an "increase" for the sense, that single clause
			// fully captures the effect; drop any floor parsed from the accompanying grant clause.
			if (result.senses.increase[sense]) delete result.senses.set[sense];
		}

		// ---- Passive gate for non-sense effects ----
		// Only apply speed/defense/ability/save prose when it reads as an always-on (passive)
		// property, and never from sentences describing activated/limited use. Gating is done
		// PER SENTENCE so a single activated sentence (e.g. "you can use an action to cast X")
		// does not suppress a passive effect described in a different sentence of the same item.
		const hasPassivePhrase = /\bwhile\s+(?:wearing|wielding|holding|carrying|you\s+wear|you\s+hold|you\s+wield|you\s+carry|attuned)|\bwhile\s+you\s+(?:wear|hold|wield|carry)|\bas\s+long\s+as\s+you\s+wear/.test(lower);
		const activationRe = /\byou\s+can\s+use\b|\bas\s+a\s+(?:bonus\s+)?action\b|\bbonus\s+action\b|\bcommand\s+word\b|\bexpend(?:s|ing)?\s+\d*\s*charges?\b|\bfor\s+\d+\s+(?:minute|hour|round)s?\b/;
		// Passive text = sentences that are NOT activated. Gated by the item having a passive
		// phrase at all (so purely-activated items contribute nothing).
		const passiveText = hasPassivePhrase
			? lower.split(/(?<=[.!?])\s+|\n+/).filter(s => !activationRe.test(s)).join(" ")
			: "";
		const passiveOk = !!passiveText;

		// ---- Saving throw bonus (passive) ----
		// "+N bonus to ... saving throws" and the combined "+N bonus to AC and saving throws".
		if (passiveOk) {
			const saveM = /([+-])\s*(\d+)\s+bonus\s+to\s+(?:[^.]*?\band\s+)?(?:all\s+)?saving\s+throws/i.exec(passiveText);
			if (saveM) {
				const v = parseInt(saveM[2]);
				result.saveBonus += saveM[1] === "-" ? -v : v;
			}
		}

		// ---- Resistances / immunities / vulnerabilities (passive) ----
		if (passiveOk) {
			const dmgTypes = (typeof Parser !== "undefined" && Parser.DMG_TYPES) ? Parser.DMG_TYPES : [
				"acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic",
				"piercing", "poison", "psychic", "radiant", "slashing", "thunder",
			];
			const collectDamage = (verbRe, bucket) => {
				let m;
				const re = new RegExp(verbRe, "gi");
				while ((m = re.exec(passiveText)) !== null) {
					const segment = m[1];
					for (const dt of dmgTypes) {
						if (new RegExp(`\\b${dt}\\b`, "i").test(segment) && !result.defenses[bucket].includes(dt)) {
							result.defenses[bucket].push(dt);
						}
					}
				}
			};
			// "you have resistance to fire [and cold] damage"
			collectDamage("resistance\\s+to\\s+([a-z,\\s]+?)\\s+damage", "resist");
			collectDamage("(?:have|gain)\\s+immunity\\s+to\\s+([a-z,\\s]+?)\\s+damage", "immune");
			collectDamage("vulnerability\\s+to\\s+([a-z,\\s]+?)\\s+damage", "vulnerable");

			const condList = ["charmed", "frightened", "poisoned", "paralyzed", "stunned", "petrified", "blinded", "deafened", "prone", "grappled", "restrained", "incapacitated", "exhaustion"];
			for (const c of condList) {
				if (new RegExp(`(?:immune|immunity)\\s+to\\s+(?:the\\s+|being\\s+)?${c}`, "i").test(passiveText)
					&& !result.defenses.conditionImmune.includes(c)) {
					result.defenses.conditionImmune.push(c);
				}
			}
		}

		// ---- Speed (passive) ----
		if (passiveOk) {
			const speedTypes = [
				{name: "walking", key: "walk"}, {name: "flying", key: "fly"},
				{name: "swimming", key: "swim"}, {name: "climbing", key: "climb"},
				{name: "burrowing", key: "burrow"},
			];
			for (const st of speedTypes) {
				// "your {type} speed increases by N feet"
				const incM = new RegExp(`${st.name}\\s+speed\\s+(?:increases?|is\\s+increased)\\s+by\\s+(\\d+)\\s*(?:feet|ft)`, "i").exec(passiveText);
				if (incM) result.speed.bonus[st.key] = (result.speed.bonus[st.key] || 0) + parseInt(incM[1]);
				// "you have a {type} speed of N feet" / "gain a {type} speed of N feet"
				const grantM = new RegExp(`(?:have|gain)\\s+a\\s+${st.name}\\s+speed\\s+of\\s+(\\d+)\\s*(?:feet|ft)`, "i").exec(passiveText);
				if (grantM && st.key !== "walk") result.speed.static[st.key] = Math.max(result.speed.static[st.key] || 0, parseInt(grantM[1]));
				// "{type} speed equal to your walking speed"
				if (st.key !== "walk" && new RegExp(`${st.name}\\s+speed\\s+equal\\s+to\\s+your\\s+(?:walking\\s+)?speed`, "i").test(passiveText)) {
					result.speed.equal[st.key] = "walk";
				}
			}
		}

		// ---- Ability scores (passive) ----
		if (passiveOk) {
			const abilMap = {strength: "str", dexterity: "dex", constitution: "con", intelligence: "int", wisdom: "wis", charisma: "cha"};
			for (const [full, abbr] of Object.entries(abilMap)) {
				// "your {ability} score is N" — a set (Headband-style prose; structured usually wins)
				const setM = new RegExp(`${full}\\s+score\\s+is\\s+(\\d+)`, "i").exec(passiveText);
				if (setM) result.ability.static[abbr] = Math.max(result.ability.static[abbr] || 0, parseInt(setM[1]));
				// "+N to your {ability} score" / "{ability} score increases by N"
				const bonM = new RegExp(`([+-])\\s*(\\d+)\\s+to\\s+(?:your\\s+)?${full}(?:\\s+score)?\\b`, "i").exec(passiveText)
					|| new RegExp(`${full}\\s+score\\s+increases?\\s+by\\s+(\\d+)`, "i").exec(passiveText);
				if (bonM) {
					const v = bonM.length === 3 ? (bonM[1] === "-" ? -parseInt(bonM[2]) : parseInt(bonM[2])) : parseInt(bonM[1]);
					if (v) result.ability.bonus[abbr] = (result.ability.bonus[abbr] || 0) + v;
				}
			}
		}

		return result;
	}

	/**
	 * Collect ability score overrides from equipped/attuned items
	 * Handles: ability.static (set score to X), direct bonuses (ability.str = +2), ability.choose
	 * @param {Array} items - All inventory items
	 * @returns {object} Numeric static/bonus maps with their contributing item sources, or null.
	 */
	_getItemAbilityOverrides (items) {
		const staticOverrides = {}; // "Set score to X" (take highest per ability)
		const bonuses = {}; // Additive bonuses (stack)
		const sources = {static: {}, bonus: {}};
		const setStatic = (item, ab, value) => {
			const previous = staticOverrides[ab] || 0;
			staticOverrides[ab] = Math.max(previous, value);
			if (staticOverrides[ab] > previous) {
				sources.static[ab] = {itemId: item.id, name: item.name, source: item.source, value: staticOverrides[ab]};
			}
		};

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;
			const itemBonuses = {};
			const addBonus = (ab, amount) => {
				bonuses[ab] = (bonuses[ab] || 0) + amount;
				itemBonuses[ab] = (itemBonuses[ab] || 0) + amount;
			};

			if (item.ability) {
				// Handle static overrides: ability.static = {str: 19}
				if (item.ability.static) {
					for (const [ab, value] of Object.entries(item.ability.static)) {
						setStatic(item, ab, value);
					}
				}

				// Handle direct bonuses: ability.str = 2 (top-level ability keys)
				// These stack with static overrides
				const abilityKeys = ["str", "dex", "con", "int", "wis", "cha"];
				for (const ab of abilityKeys) {
					if (item.ability[ab] && typeof item.ability[ab] === "number") {
						addBonus(ab, item.ability[ab]);
					}
				}
				for (const choice of item.selectedAbilityChoices || []) {
					if (!abilityKeys.includes(choice.ability) || !Number.isFinite(Number(choice.amount))) continue;
					addBonus(choice.ability, Number(choice.amount));
				}
			}

			// Prose ability effects fill gaps where structured `ability` is absent for that score
			const prose = this._parseItemEffectProse(item);
			for (const [ab, value] of Object.entries(prose.ability.static)) {
				if (item.ability?.static?.[ab] != null) continue; // structured wins
				setStatic(item, ab, value);
			}
			for (const [ab, value] of Object.entries(prose.ability.bonus)) {
				if (item.ability?.[ab] != null) continue; // structured wins
				addBonus(ab, value);
			}
			for (const [ab, amount] of Object.entries(itemBonuses)) {
				if (!amount) continue;
				(sources.bonus[ab] ||= []).push({itemId: item.id, name: item.name, source: item.source, amount});
			}
		}

		const hasAny = Object.keys(staticOverrides).length > 0 || Object.keys(bonuses).length > 0;
		return hasAny ? {static: staticOverrides, bonus: bonuses, sources} : null;
	}

	/**
	 * Collect spells granted by equipped/attuned items
	 * Handles both array format and object format (with daily/charges/will/etc.)
	 * @param {Array} items - All inventory items
	 * @returns {Array} Array of { name, source (item name), usageType, usesMax, usesCurrent, chargesCost, itemId }
	 */
	_getItemGrantedSpells (items) {
		const spells = [];

		for (const item of items) {
			if (!item.equipped) continue;
			if (item.requiresAttunement && !item.attuned) continue;
			if (!item.attachedSpells) continue;

			const source = item.name || "Magic Item";
			const itemId = item.id;

			if (Array.isArray(item.attachedSpells)) {
				// Simple array format — "other" usage type
				for (const spellName of item.attachedSpells) {
					spells.push({
						name: typeof spellName === "string" ? spellName : spellName.name || String(spellName),
						sourceItem: source,
						itemId,
						usageType: "other",
					});
				}
			} else if (typeof item.attachedSpells === "object") {
				// Object format with usage categories
				const obj = item.attachedSpells;

				// At-will spells
				if (obj.will) {
					for (const s of obj.will) {
						spells.push({name: s, sourceItem: source, itemId, usageType: "will"});
					}
				}

				// Ritual spells
				if (obj.ritual) {
					for (const s of obj.ritual) {
						spells.push({name: s, sourceItem: source, itemId, usageType: "ritual"});
					}
				}

				// Daily spells: { "1": ["spell1"], "1e": ["spell2", "spell3"] }
				if (obj.daily) {
					for (const [uses, spellList] of Object.entries(obj.daily)) {
						const isEach = uses.endsWith("e");
						const maxUses = parseInt(isEach ? uses.slice(0, -1) : uses);
						for (const s of spellList) {
							spells.push({name: s, sourceItem: source, itemId, usageType: "daily", usesMax: maxUses, isEach});
						}
					}
				}

				// Rest-based spells
				if (obj.rest) {
					for (const [uses, spellList] of Object.entries(obj.rest)) {
						const isEach = uses.endsWith("e");
						const maxUses = parseInt(isEach ? uses.slice(0, -1) : uses);
						for (const s of spellList) {
							spells.push({name: s, sourceItem: source, itemId, usageType: "rest", usesMax: maxUses, isEach});
						}
					}
				}

				// Charge-cost spells: { "3": ["spell1"] } — costs 3 charges
				if (obj.charges) {
					for (const [cost, spellList] of Object.entries(obj.charges)) {
						for (const s of spellList) {
							spells.push({name: s, sourceItem: source, itemId, usageType: "charges", chargesCost: parseInt(cost)});
						}
					}
				}

				// Other spells
				if (obj.other) {
					for (const s of obj.other) {
						spells.push({name: s, sourceItem: source, itemId, usageType: "other"});
					}
				}
			}
		}

		return spells;
	}

	// #region Rendering

	/**
	 * Get display category for an item
	 * @param {object} item - The item
	 * @returns {string} Category name
	 */
	_getItemCategory (item) {
		// Spell components first: an Arcadia 8 component is *also* a crafting material (an Aboleth
		// Eye both enhances legend lore and crafts a Lens of Forgotten History), and the castable
		// role is the rarer, more consequential one. Casting itself never reads this — it resolves
		// purely from `item.variantComponent` — so this is display grouping only.
		//
		// Stored inventory items carry a COARSE `type` produced by `_getItemType()` (e.g.
		// "weapon","staff","wand","ring","potion","wondrous","gear"), NOT the raw 5etools code.
		// Each branch therefore accepts BOTH the coarse stored type AND the raw code, so a stored
		// magic staff/wand/ring/wondrous item no longer collapses into "Other".
		if (this._isVariantComponent(item) || item.spellComponent) return "Spell Components";
		if (item.weapon || item.type === "weapon") return "Weapons";
		const typeBase = item.type?.split("|")[0];
		if (item.armor || item.type === "armor" || ["LA", "MA", "HA"].includes(typeBase)) return "Armor";
		if (typeBase === "S" || item.shield) return "Armor";
		if (item.type === "potion" || typeBase === "P") return "Consumables";
		if (item.type === "scroll" || typeBase === "SC") return "Consumables";
		if (
			["wand", "staff", "rod", "ring", "wondrous"].includes(item.type)
			|| ["WD", "ST", "RD", "RG"].includes(typeBase)
			|| item.wondrous || item.staff || item.wand || item.rod
		) return "Wondrous Items";
		if (item.type === "tool" || typeBase === "AT" || typeBase === "T") return "Tools";
		if (this._isCraftingMaterial(item)) return "Crafting Materials";
		if (item.type === "gear" || typeBase === "G" || typeBase === "SCF") return "Adventuring Gear";
		if (item.type === "gemstone" || typeBase === "$G" || item._isEmpoweredGemstone) return "Gemstones";
		if (item.type === "component") return "Spell Components";
		return "Other";
	}

	/**
	 * A harvested or gathered crafting input that is *not* a spell component.
	 *
	 * Materials the sheet adds itself are marked, because a harvested creature part is otherwise
	 * indistinguishable from ordinary gear by type alone (both are `"G"`).
	 */
	_isCraftingMaterial (item) {
		return !!item._isCraftingMaterial;
	}

	/**
	 * Get icon for a category
	 * @param {string} category - Category name
	 * @returns {string} Emoji icon
	 */
	_getCategoryIcon (category) {
		const icons = {
			"Starred": "⭐",
			"Weapons": "⚔️",
			"Armor": "🛡️",
			"Consumables": "🧪",
			"Wondrous Items": "✨",
			"Tools": "🔧",
			"Spell Components": "🧫",
			"Crafting Materials": "🧺",
			"Adventuring Gear": "🎒",
			"Gemstones": "💎",
			"Other": "📦",
		};
		return icons[category] || "📦";
	}

	/**
	 * Sort items based on current sort settings
	 * @param {Array} items - Items to sort
	 * @returns {Array} Sorted items
	 */
	_sortItems (items) {
		const sortFns = {
			name: (a, b) => a.name.localeCompare(b.name),
			weight: (a, b) => ((a.weight || 0) * a.quantity) - ((b.weight || 0) * b.quantity),
			rarity: (a, b) => {
				const rarityOrder = {none: 0, common: 1, uncommon: 2, rare: 3, "very rare": 4, legendary: 5, artifact: 6};
				const ra = rarityOrder[(a.rarity || "none").toLowerCase()] || 0;
				const rb = rarityOrder[(b.rarity || "none").toLowerCase()] || 0;
				if (ra !== rb) return ra - rb;
				return a.name.localeCompare(b.name);
			},
			value: (a, b) => ((a.value || 0) * a.quantity) - ((b.value || 0) * b.quantity),
		};

		const sorted = [...items];
		const sortFn = sortFns[this._sortBy] || sortFns.name;

		sorted.sort((a, b) => {
			// Always keep starred items at top within their groups
			if (a.starred !== b.starred) return b.starred - a.starred;
			// Then equipped items
			if (a.equipped !== b.equipped) return b.equipped - a.equipped;
			// Then apply chosen sort
			const result = sortFn(a, b);
			return this._sortAsc ? result : -result;
		});

		return sorted;
	}

	_renderItemList (efaTinkerOptions = this._state.getEfaArtificerTinkerStatus?.()) {
		const container = document.getElementById("charsheet-inventory-list");
		if (!container) return;

		container.innerHTML = "";

		const items = this._state.getItems();

		// Apply filters
		let filtered = items;
		if (this._itemFilter) {
			filtered = filtered.filter(i => i.name.toLowerCase().includes(this._itemFilter));
		}
		if (this._itemTypeFilter !== "all") {
			filtered = filtered.filter(i => i.type === this._itemTypeFilter);
		}
		if (this._starredFilter) {
			filtered = filtered.filter(i => i.starred);
		}

		if (!filtered.length) {
			const emptyDiv = e_({tag: "div", clazz: "charsheet__inventory-empty text-center py-3"});
			if (this._starredFilter) {
				emptyDiv.innerHTML = `<span class="ve-muted">No starred items</span>`;
			} else {
				emptyDiv.innerHTML = `<div class="ve-muted mb-2">Your inventory is empty</div>`;
				const addBtn = e_({tag: "button", clazz: "btn btn-primary btn-sm", text: "＋ Add Item"});
				addBtn.addEventListener("click", () => this._showItemPicker());
				emptyDiv.append(addBtn);
			}
			container.append(emptyDiv);
			return;
		}

		// Group items by category
		const categoryOrder = ["Starred", "Weapons", "Armor", "Consumables", "Spell Components", "Wondrous Items", "Gemstones", "Tools", "Crafting Materials", "Adventuring Gear", "Other"];
		const categories = {};

		// Separate starred items for the Starred category (if not filtering by starred)
		if (!this._starredFilter) {
			const starredItems = filtered.filter(i => i.starred);
			if (starredItems.length > 0) {
				categories["Starred"] = this._sortItems(starredItems);
			}
		}

		// Group remaining items by category
		filtered.forEach(item => {
			const category = this._getItemCategory(item);
			if (!categories[category]) categories[category] = [];
			// Don't add to category if already in Starred section (unless filtering by starred)
			if (this._starredFilter || !item.starred || category === "Starred") {
				// Only add non-starred items to regular categories when we have a Starred section
				if (!this._starredFilter && categories["Starred"] && item.starred) return;
				categories[category].push(item);
			}
		});

		// Sort items within each category
		Object.keys(categories).forEach(cat => {
			if (cat !== "Starred") { // Starred already sorted
				categories[cat] = this._sortItems(categories[cat]);
			}
		});

		// Render toolbar
		this._renderInventoryToolbar(container);

		const powers = this._state.getItemPowers?.() || [];
		// Render each category
		categoryOrder.forEach(category => {
			if (!categories[category] || !categories[category].length) return;

			const items = categories[category];
			const isCollapsed = this._collapsedCategories.has(category);
			const icon = this._getCategoryIcon(category);

			const categorySection = e_({outer: `
				<div class="charsheet__inventory-category ${isCollapsed ? "collapsed" : ""}" data-category="${category}">
					<div class="charsheet__category-header" data-category="${category}">
						<span class="charsheet__category-collapse-icon">
							<span class="glyphicon ${isCollapsed ? "glyphicon-chevron-right" : "glyphicon-chevron-down"}"></span>
						</span>
						<span class="charsheet__category-icon">${icon}</span>
						<span class="charsheet__category-title">${category}</span>
						<span class="charsheet__category-count">${items.length}</span>
					</div>
					<div class="charsheet__category-items ${isCollapsed ? "hidden" : ""}"></div>
				</div>
			`});

			const itemsContainer = categorySection.querySelector(".charsheet__category-items");
			items.forEach(item => {
				const itemEl = this._renderItemRow(item, powers, efaTinkerOptions);
				itemsContainer.append(itemEl);
			});

			container.append(categorySection);
		});
	}

	/**
	 * Render the inventory toolbar with filters and sort controls
	 * @param {Element} container - The container to prepend to
	 */
	_renderInventoryToolbar (container) {
		// Check if toolbar already exists in parent
		const existingToolbar = container.parentElement?.querySelector(".charsheet__inventory-toolbar");
		if (existingToolbar) {
			// Update the active state of starred filter
			const starredBtn = existingToolbar.querySelector("#charsheet-btn-starred-filter");
			if (starredBtn) starredBtn.classList.toggle("active", this._starredFilter);
			// Update sort dropdown
			const sortSelect = /** @type {*} */ (existingToolbar.querySelector("#charsheet-inventory-sort"));
			if (sortSelect) sortSelect.value = this._sortBy;
			return;
		}

		const toolbar = e_({outer: `
			<div class="charsheet__inventory-toolbar">
				<div class="charsheet__inventory-toolbar-left">
					<button type="button" class="ve-btn ve-btn-xs ${this._starredFilter ? "ve-btn-warning" : "ve-btn-default"} charsheet__btn-starred-filter" id="charsheet-btn-starred-filter" title="Show only starred items">
						<span class="glyphicon glyphicon-star"></span> Starred
					</button>
				</div>
				<div class="charsheet__inventory-toolbar-right">
					<select class="ve-form-control form-control--minimal charsheet__inventory-sort-select" id="charsheet-inventory-sort" title="Sort by">
						<option value="name" ${this._sortBy === "name" ? "selected" : ""}>Name</option>
						<option value="weight" ${this._sortBy === "weight" ? "selected" : ""}>Weight</option>
						<option value="rarity" ${this._sortBy === "rarity" ? "selected" : ""}>Rarity</option>
						<option value="value" ${this._sortBy === "value" ? "selected" : ""}>Value</option>
					</select>
					<button type="button" class="ve-btn ve-btn-xs ve-btn-default" id="charsheet-btn-sort-direction" title="${this._sortAsc ? "Sort ascending" : "Sort descending"}">
						<span class="glyphicon ${this._sortAsc ? "glyphicon-sort-by-attributes" : "glyphicon-sort-by-attributes-alt"}"></span>
					</button>
				</div>
			</div>
		`});

		container.before(toolbar);
	}

	_renderPagination (container, totalItems, totalPages) {
		// Remove existing pagination
		container.parentElement?.querySelector(".charsheet__inventory-pagination")?.remove();

		// Only show pagination if there's more than one page
		if (totalPages <= 1) return;

		const startIdx = this._currentPage * this._itemsPerPage + 1;
		const endIdx = Math.min((this._currentPage + 1) * this._itemsPerPage, totalItems);

		const pagination = e_({outer: `
			<div class="charsheet__inventory-pagination">
				<button class="ve-btn ve-btn-xs ve-btn-default charsheet__pagination-prev" ${this._currentPage === 0 ? "disabled" : ""}>
					<span class="glyphicon glyphicon-chevron-left"></span> Prev
				</button>
				<span class="charsheet__inventory-pagination-info">
					${startIdx}-${endIdx} of ${totalItems}
				</span>
				<button class="ve-btn ve-btn-xs ve-btn-default charsheet__pagination-next" ${this._currentPage >= totalPages - 1 ? "disabled" : ""}>
					Next <span class="glyphicon glyphicon-chevron-right"></span>
				</button>
			</div>
		`});

		pagination.querySelector(".charsheet__pagination-prev").addEventListener("click", () => {
			if (this._currentPage > 0) {
				this._currentPage--;
				this._renderItemList();
			}
		});

		pagination.querySelector(".charsheet__pagination-next").addEventListener("click", () => {
			if (this._currentPage < totalPages - 1) {
				this._currentPage++;
				this._renderItemList();
			}
		});

		container.after(pagination);
	}

	_renderItemRow (item, powers = this._state.getItemPowers?.() || [], efaTinkerOptions = this._state.getEfaArtificerTinkerStatus?.()) {
		const efaExperimentalElixir = this._state.classifyEfaExperimentalElixir?.(item);
		const isEfaExperimentalElixir = ["valid", "stale"].includes(efaExperimentalElixir?.status);
		const efaExperimentalElixirMetadata = efaExperimentalElixir?.metadata;
		const typeTag = this._getItemTypeTagFromStoredType(item.type);
		const canEquip = CharacterSheetInventory.canEquipItem(item);
		const hasAttunementGemstone = item.socketedGemstones?.some(gem => CharacterSheetUpgrades?.getGemstoneDescriptor?.(gem)?.requiresAttunement);
		const canAttune = item.requiresAttunement || hasAttunementGemstone;
		// An Ioun bond is not attunement. It takes days of consecutive orbit rather than a
		// short rest, it is slot-free, and it is governed entirely by the Ioun Stone manager.
		// Dressing it as the amber attunement control beside it invited exactly the confusion
		// this flag exists to remove, so a bond gets its own label, glyph and hue.
		const usesBond = !!canAttune && !!this._state.getIounBondPolicy?.(item.item || item)?.usesBond;
		const attuneBtnClass = usesBond
			? `charsheet__item-attune--bond${item.attuned ? " is-bonded" : ""}`
			: (item.attuned ? "ve-btn-warning" : "ve-btn-default");
		const attuneBtnGlyph = usesBond
			? `<span aria-hidden="true">${item.attuned ? "◈" : "◇"}</span>`
			: `<span class="glyphicon glyphicon-star-empty"></span>`;
		const attuneBtnLabel = usesBond
			? (item.attuned ? "Bonded" : "Bond")
			: (item.attuned ? "Attuned" : "Attune");
		const attuneBtnTitle = usesBond
			? (item.attuned
				? "End this Ioun bond — reforming it costs days of consecutive orbit"
				: "Form an Ioun bond in the Ioun Stone manager — bonding takes days, and never costs an attunement slot")
			: (item.attuned ? "End attunement" : "Attune");
		const hasCharges = item.charges && item.charges > 0;
		const allItemPowers = powers.filter(power => power.itemId === item.id);
		const hasOperationalChargeUse = allItemPowers.some(power => power.chargesCost && (
			power.reactionResistance || power.timedAbilityBoost || power.durationMinutes
		));
		const inlinePrimaryPower = allItemPowers.find(power => power.isInlinePrimary) || null;
		const itemPowers = allItemPowers.filter(power => !power.isInlinePrimary);
		const hasPowers = itemPowers.length > 0;
		const isBoundArcaneArmor = ["don", "doff"].includes(inlinePrimaryPower?.efaArcaneArmorAction);
		const modelWeaponStatus = this._state.getEfaArmorerModelWeaponInventoryStatus?.(item) || null;
		const showEquipControl = canEquip && !isBoundArcaneArmor && !modelWeaponStatus;
		const canRecharge = hasCharges && !!item.recharge;
		const rechargeFormula = canRecharge ? CharacterSheetState.getItemRechargeFormula(item) : "";
		// Staff of Healing (and similar charged healing staves): a "Cast" affordance lets the
		// wielder expend charges to cast its healing spells. Gated like attunement effects.
		const isHealingStaff = this._isHealingStaff(item);
		const healingStaffActive = isHealingStaff && item.equipped
			&& (!item.requiresAttunement || item.attuned)
			&& (item.chargesCurrent ?? item.charges ?? 0) > 0;
		const hasNote = !!this._state.getItemNote(item.id);
		// The one predicate, not a third stricter copy of it. This was `item.type === "P" || "SC"`,
		// which meant a `"P|DMG"` potion, a lowercase type, a poison, or anything name-matched was
		// listed on the Consumables tab and then offered no way to consume it — the same strictness
		// already fixed in the *dispatch* path but left behind here.
		const isConsumable = !isEfaExperimentalElixir && this._isConsumable(item);
		const isArtifact = item.rarity === "artifact";
		const artifactNeedsConfig = isArtifact && item.artifactProperties?.hasRequirements && !this._state.isArtifactFullyConfigured(item.id);
		const hasSpellward = !!(item.spellImmunitySlots?.count);
		const spellwardCount = hasSpellward ? (item.chosenSpellImmunities?.length || 0) : 0;
		const spellwardMax = hasSpellward ? Number(item.spellImmunitySlots.count) || 0 : 0;
		const spellwardLabel = item.spellImmunitySlots?.label || "Spell Immunities";
		// An Ioun host advertises its settings from the row itself, so a player who is looking
		// at the sword does not have to know the stone manager exists to discover it holds stones.
		const iounHostPolicy = this._state.getIounHostPolicy?.(item);
		const iounSettings = iounHostPolicy?.isHost ? iounHostPolicy.settings : 0;
		const iounSetCount = iounSettings ? (this._state.getIounSetStoneIds?.(item.id)?.length || 0) : 0;
		const iounHost = this._state.getIounHostOfStone?.(item.id);
		const iounMatrixStatus = iounHost ? this._state.getIounMatrixStatus?.(iounHost.id) : null;
		const isIounMatrixDoubled = !!iounMatrixStatus?.doubled?.some(row => row.id === item.id);
		const isIounMatrixExcluded = !!iounMatrixStatus?.excluded?.some(row => row.id === item.id);
		const iounHostName = iounHost?.item?.name || "Ioun host";
		const iounSetStatusTitle = iounHost
			? `Set in ${iounHostName}${isIounMatrixDoubled ? "; coherent numerical effects are doubled" : (isIounMatrixExcluded ? "; fragments are not doubled by Ioun Sand" : "")}`
			: "";
		const chargeUseLabel = item.chargeName || "Use";
		const chargeUseTitle = item.chargeName
			? `Use ${item.chargeName} (${item.chargesCurrent ?? item.charges}/${item.charges})`
			: "Use 1 charge";
		const canUpgrade = CharacterSheetUpgrades.isWeapon(item) || CharacterSheetUpgrades.isArmor(item) || CharacterSheetUpgrades.isShield(item);
		const isBaseGemstone = (item.type === "$G" || item.type === "gemstone") && !item._isEmpoweredGemstone;
		const hasUpgrades = !!(item.appliedUpgrades?.length || item.socketedGemstones?.length);
		// Materials are a separate, orthogonal axis to upgrades — any item can be made of
		// something, so the button is offered wherever the catalog has an eligible material.
		const materialsEnabled = this._state.getSettings?.()?.enableMaterials !== false
			&& !!this._page.getItemMaterials?.()?.length;
		const materialEntity = materialsEnabled ? this._state.getItemMaterialEntity?.(item) : null;
		const mcStatus = materialEntity ? this._state.getMagicCapacityStatus?.(item.id) : null;
		const activeGem = item.socketedGemstones?.[0] || null;
		const gemId = CharacterSheetInventory._escapeGeneratedItemText(activeGem?.gemInstanceId);
		const gemLabel = CharacterSheetInventory._escapeGeneratedItemText(activeGem?.gemName || activeGem?.name);
		const gemHasCharges = activeGem?.chargesMax > 0;
		const gemHasSpellStorage = !!activeGem && !!CharacterSheetUpgrades?.getGemstoneDescriptor?.(activeGem)?.spellStorage;
		const isVariantComponent = !!(item.variantComponent?.spellEffects?.length);
		const vcSpellLabels = isVariantComponent || item.spellComponent ? this._getVariantComponentSpellLabels(item) : [];
		const canOpenPack = !!this._getEffectivePackContents(item)?.length;
		const packProvenanceName = item._fromPack ? item._fromPack.split("|")[0] : "";
		const generatedClassification = this._state.classifyGeneratedFeatureItem?.(item) || {status: "ordinary", reason: "unsupported"};
		const generatedProvenance = generatedClassification.status === "valid"
			? generatedClassification.provenance
			: null;
		const generatedPlan = generatedProvenance?.catalog?.plan?.selection || null;
		const generatedOrder = generatedProvenance?.creation?.order || null;
		const generatedRepairRequired = efaExperimentalElixir?.status === "stale"
			|| generatedClassification.repairRequired
			|| (
				generatedClassification.status === "valid"
				&& generatedProvenance?.lifecycle?.state === "unresolved"
			);
		const generatedRepairReason = efaExperimentalElixir?.status === "stale"
			? `Experimental Elixir: ${CharacterSheetEfaExperimentalElixirUi.formatRepairReason(efaExperimentalElixir.reason)}.`
			: "Generated-item provenance or catalog resolution needs repair.";
		const generatedFeatureLabel = generatedProvenance?.metadata?.sourceFeatureUid
			? String(generatedProvenance.metadata.sourceFeatureUid).split("|")[0]
			: "Generated feature item";
		const generatedFeatureSource = generatedProvenance?.metadata?.sourceFeatureUid
			? String(generatedProvenance.metadata.sourceFeatureUid).split("|").at(-1)
			: null;
		const spellStorage = item._spellStorage || null;
		const spellStorageExpired = spellStorage?.repair?.status === "expired";
		const spellStorageRepair = spellStorage?.repair?.status && !["active", "expired"].includes(spellStorage.repair.status);
		const efaReplicateItem = efaTinkerOptions?.magicItemTinker?.replicateItems
			.find(candidate => candidate.itemId === item.id) || null;
		const efaBonusActionAvailable = !this._state.isInCombat?.() || this._state.isActionTypeAvailable?.("bonus");
		const efaActionAvailable = !this._state.isInCombat?.() || this._state.isActionTypeAvailable?.("action");
		const efaChargeSlotsAvailable = !!efaTinkerOptions?.magicItemTinker?.chargeSlots?.length;
		const efaCanCharge = !!efaReplicateItem
			&& Number(efaReplicateItem.chargesMax) > 0
			&& Number(efaReplicateItem.chargesCurrent) < Number(efaReplicateItem.chargesMax)
			&& efaChargeSlotsAvailable
			&& efaBonusActionAvailable;
		const efaDrainRarityValid = ["common", "uncommon", "rare"].includes(String(efaReplicateItem?.rarity || "").toLowerCase());
		const efaCanDrain = !!efaReplicateItem
			&& !!efaTinkerOptions?.magicItemTinker?.drainAvailable
			&& efaDrainRarityValid
			&& efaBonusActionAvailable;
		const efaCurrentPlanSlotId = String(efaReplicateItem?.plan?.slotId || "");
		const efaHasAlternatePlan = !!efaReplicateItem
			&& this._state.getEfaArtificerPlans().some(plan => String(plan.slotId) !== efaCurrentPlanSlotId);
		const efaCanTransmute = !!efaReplicateItem
			&& !!efaTinkerOptions?.magicItemTinker?.transmuteAvailable
			&& efaHasAlternatePlan
			&& efaActionAvailable;

		const itemNameHtml = item.spellComponent ? CharacterSheetClassUtils.escapeHtml(item.name) : CharacterSheetClassUtils.buildItemHoverNameHtml(item);

		// Get recharge description for tooltip
		const rechargeDescriptions = {
			dawn: "Recharges at dawn",
			dusk: "Recharges at dusk",
			midnight: "Recharges at midnight",
			restShort: "Recharges on short rest",
			restLong: "Recharges on long rest",
			round: "Recharges each round",
			special: "Special recharge",
		};
		const rechargeTooltip = item.recharge ? rechargeDescriptions[item.recharge] || `Recharges: ${item.recharge}` : "";

		// Format properties and mastery for display (check both 'properties' and 'property' for backwards compatibility)
		const itemProperties = item.properties || item.property || [];
		const propertiesStr = itemProperties.length
			? itemProperties.map(p => this._formatPropertyWithHover(p)).join(", ")
			: "";
		const masteryStr = item.mastery?.length
			? item.mastery.map(m => this._formatMasteryWithHover(m)).join(", ")
			: "";

		// `item.damage` is a display string frozen at add-time; a material's die step and an
		// upgrade's bonuses all land afterwards. Derive the line now instead, so the row agrees
		// with the combat tab. Falls back to the stored string only when there is no `dmg1` to
		// derive from (older saves, oddly-shaped custom items).
		const dmg = this._state.getEffectiveWeaponDamage?.(item.id) || null;
		const damageStr = dmg ? dmg.display : (item.damage || "");
		const damageTitle = dmg?.isModified
			? "Includes material and upgrade effects — printed value differs"
			: "Weapon damage";
		const chainedDamage = this._state.getChainedFuryDamageExplanation?.(item.id);

		return e_({outer: `
			<div class="charsheet__item ${item.equipped ? "equipped" : ""} ${item.starred ? "starred" : ""}" data-item-id="${item.id}">
				<div class="charsheet__item-star-wrapper">
					<button type="button" class="charsheet__item-star ${item.starred ? "active" : ""}" title="${item.starred ? "Remove star" : "Star item"}">
						<span class="glyphicon glyphicon-star"></span>
					</button>
				</div>
				<div class="charsheet__item-content">
					<div class="charsheet__item-main">
						<span class="charsheet__item-name">
							${item.attuned ? `<span class="charsheet__item-attuned-badge${usesBond ? " charsheet__item-attuned-badge--bond" : ""}" title="${usesBond ? "Ioun bond — a slot-free form of attunement" : "Attuned"}">◈</span>` : ""}
							${itemNameHtml}
							${item.quantity > 1 ? `<span class="ve-muted">(×${item.quantity})</span>` : ""}
						</span>
						<span class="charsheet__item-meta">
							${typeTag ? `<span class="badge badge-secondary ve-small">${typeTag}</span>` : ""}
							${generatedProvenance ? `<span class="badge badge-warning ve-small" title="Temporary item created by ${generatedFeatureLabel.replace(/"/g, "&quot;")}${generatedFeatureSource ? ` (${generatedFeatureSource.replace(/"/g, "&quot;")})` : ""}">⌛ Temporary</span>` : ""}
							${generatedPlan ? `<span class="badge badge-info ve-small" title="Known plan: ${String(generatedPlan.name || generatedPlan.displayName || "").replace(/"/g, "&quot;")} (${String(generatedPlan.source || "").replace(/"/g, "&quot;")})">Plan: ${String(generatedPlan.displayName || generatedPlan.name || "").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</span>` : ""}
							${generatedOrder ? `<span class="ve-muted ve-small" title="Stable generated-item creation order">Created #${generatedOrder}</span>` : ""}
							${generatedRepairRequired ? `<span class="badge badge-danger ve-small" title="${generatedRepairReason.replace(/"/g, "&quot;")} The item remains in inventory; use the shared generated-item edit/delete/restore controls.">Repair required</span>` : ""}
							${spellStorage ? `<span class="badge ${spellStorageRepair || spellStorageExpired ? "badge-danger" : "badge-info"} ve-small" title="${spellStorageRepair ? `Spell storage needs repair: ${(spellStorage.repair?.reasons || []).join(", ") || "unresolved identity"}` : spellStorageExpired ? `Spell-Storing Item: ${spellStorage.spell.name} has no uses remaining` : `Spell-Storing Item: ${spellStorage.spell.name} (${spellStorage.usesCurrent}/${spellStorage.usesMax} uses)`}">${spellStorageRepair ? "Storage repair required" : spellStorageExpired ? "Storage depleted" : `Stored: ${String(spellStorage.spell.name || "Spell").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`}</span>` : ""}
							${isVariantComponent ? `<span class="badge badge-info ve-small" title="Variant Spell Component — can enhance matching spells when cast">🧪 Component</span>` : ""}
							${item.spellComponent ? `<span class="ve-small ve-muted">Required spell supply</span>` : ""}
							${isArtifact ? `<span class="badge badge-danger ve-small" title="Artifact">⚗️ Artifact</span>` : item.rarity && !["none", "unknown", "unknown (magic)", "varies"].includes(item.rarity.toLowerCase()) ? `<span class="badge badge-info ve-small">${item.rarity.toTitleCase()}</span>` : ""}
							${item.weight ? `<span class="ve-muted ve-small">${(item.weight * item.quantity).toFixed(1)} lb.</span>` : ""}
						</span>
					</div>
					<div class="charsheet__item-details">
						${damageStr ? `<span class="ve-small${dmg?.isModified ? " charsheet__item-dmg--derived" : ""}" title="${damageTitle}">Dmg: ${damageStr}</span>` : ""}
						${chainedDamage?.text ? `<span class="ve-small ve-muted charsheet__chained-fury-damage">${CharacterSheetClassUtils.escapeHtml(chainedDamage.text)}</span>` : ""}
						${dmg?.attackBonus ? `<span class="ve-small charsheet__item-dmg--derived" title="Attack bonus from material and upgrades">Atk: ${dmg.attackBonus > 0 ? "+" : ""}${dmg.attackBonus}</span>` : ""}
						${dmg && dmg.critThreshold < 20 ? `<span class="ve-small charsheet__item-dmg--derived" title="Critical hit range, widened by upgrades">Crit: ${dmg.critThreshold}\u201320</span>` : ""}
						${item.ac ? `<span class="ve-small">AC: ${item.ac}</span>` : ""}
						${(item.bonusDamageDice || (item.damageRiders?.length)) ? `<span class="ve-small text-warning" title="Extra damage on hit">${
		item.damageRiders?.length
			? item.damageRiders.map(r => `+${r.dice}${r.damageType ? ` ${r.damageType}` : ""}`).join(", ")
			: `+${item.bonusDamageDice}${item.bonusDamageType ? ` ${item.bonusDamageType}` : ""}`
	}</span>` : ""}
						${item.regeneration ? `<span class="ve-small text-success" title="${(item.regeneration.condition || item.regeneration.note || "Start of turn").replace(/"/g, "&quot;")}">♥ Regen ${item.regeneration.value ?? item.regeneration.amount ?? item.regeneration.hp}/turn</span>` : ""}
						${propertiesStr ? `<span class="ve-small ve-muted" title="Properties">${propertiesStr}</span>` : ""}
						${efaExperimentalElixir?.status === "valid" ? `
							<span class="ve-small charsheet__efa-elixir-item-status">
								<strong>${CharacterSheetEfaExperimentalElixirUi.getEffectLabel(efaExperimentalElixirMetadata.effectKey)}</strong>
								${CharacterSheetEfaExperimentalElixirUi.formatMetadataEffect(efaExperimentalElixirMetadata, this._state)}
								${CharacterSheetEfaExperimentalElixirUi.formatOrigin(efaExperimentalElixirMetadata)}
							</span>
						` : ""}
						${masteryStr ? `<span class="ve-small text-info" title="Mastery">⚔ ${masteryStr}</span>` : ""}
						${vcSpellLabels.length ? `<span class="ve-small ${item.spellComponent ? "ve-muted" : ""}"${item.spellComponent ? "" : " style=\"color: #8b5cf6; font-style: italic;\""} title="${item.spellComponent ? "Required materials for these spells" : "Enhances these spells when used as a variant component"}">${item.spellComponent ? "" : "🧫 "}${vcSpellLabels.map(label => CharacterSheetClassUtils.escapeHtml(label)).join(", ")}</span>` : ""}
						${packProvenanceName ? `<span class="ve-small ve-muted" title="${item._fromPack.replace(/"/g, "&quot;")}">From ${packProvenanceName}</span>` : ""}
						${hasCharges ? `<span class="ve-small charsheet__item-charges" title="${rechargeTooltip}${item.chargeName ? ` — ${item.chargeName}` : ""}">${item.chargeName ? `${item.chargeName}:` : "Charges:"} <strong>${item.chargesCurrent ?? item.charges}</strong>/${item.charges}</span>` : ""}
						${spellStorage ? `<span class="ve-small ${spellStorageRepair ? "text-danger" : "text-info"}" title="Stored-spell casting statistics">Spell storage: <strong>${spellStorage.usesCurrent}/${spellStorage.usesMax}</strong> uses · DC ${spellStorage.casting?.saveDc ?? "—"} · ${(spellStorage.casting?.attackBonus ?? 0) >= 0 ? "+" : ""}${spellStorage.casting?.attackBonus ?? "—"} attack</span>` : ""}
						${hasSpellward ? `<span class="ve-small" title="${spellwardLabel}">🛡 ${spellwardLabel}: <strong>${spellwardCount}</strong>/${spellwardMax}${spellwardCount ? ` (${(item.chosenSpellImmunities || []).map(s => typeof s === "string" ? s : s.name).filter(Boolean).join(", ")})` : ""}</span>` : ""}
						${inlinePrimaryPower ? `
							<span class="ve-small charsheet__item-inline-power-status charsheet__item-inline-power-status--${inlinePrimaryPower.statusTone}" title="${(inlinePrimaryPower.statusDescription || inlinePrimaryPower.statusLabel).replace(/"/g, "&quot;")}">
								<span aria-hidden="true">${inlinePrimaryPower.statusIcon || "⚙"}</span>
								<span>${inlinePrimaryPower.statusLabel}</span>
							</span>
							${inlinePrimaryPower.statusDescription ? `<span class="ve-small ve-muted">${inlinePrimaryPower.statusDescription}</span>` : ""}
							${inlinePrimaryPower.referenceText ? `<span class="ve-small ve-muted">${inlinePrimaryPower.referenceText}</span>` : ""}
						` : ""}
						${modelWeaponStatus ? `
							<span class="ve-small charsheet__item-inline-power-status charsheet__item-inline-power-status--${modelWeaponStatus.active ? "active" : "suspended"}" title="${modelWeaponStatus.reason.replace(/"/g, "&quot;")}">
								<span aria-hidden="true">${modelWeaponStatus.active ? "⚙" : "○"}</span>
								<span>${modelWeaponStatus.label}</span>
							</span>
						` : ""}
						${materialEntity ? `<span class="ve-small charsheet__item-material-badge"><span class="sr-only">Material:</span>${CharacterSheetMaterials.getMaterialHoverHtml(materialEntity)}<span class="sr-only"> — ${CharacterSheetMaterials.getSummary(materialEntity, item)}</span></span>` : ""}
						${iounHost ? `<span class="ve-small charsheet__item-material-badge" title="${iounSetStatusTitle.qq()}"><span aria-hidden="true">◉</span> Set in ${iounHostName.qq()}${isIounMatrixDoubled ? " · Numeric effects ×2" : (isIounMatrixExcluded ? " · Fragment not doubled" : "")}</span>` : ""}
						${mcStatus ? `<button type="button" class="ve-small charsheet__item-mc-badge charsheet__item-mc-badge--${mcStatus.isSuppressing ? "suppress" : mcStatus.isOverloaded ? "over" : "ok"} charsheet__item-mc-config" title="${this._getMagicCapacityTooltip(materialEntity, mcStatus).replace(/"/g, "&quot;")}" aria-label="${CharacterSheetMaterials.getMagicCapacityAriaLabel(materialEntity, mcStatus).replace(/"/g, "&quot;")}"><span aria-hidden="true">✦ ${mcStatus.count}/${mcStatus.capacityDisplay}</span></button>` : ""}
						${this._page.getMaterialsModule?.()?.getDegradationBadgeHtml(item.id) || ""}
						${item.appliedUpgrades?.length ? `<span class="ve-small charsheet__item-upgrade-badges">${item.appliedUpgrades.map(u => {
		// Bootstrap's global `.badge` is a 2.5rem circular puck with no background, so a
		// multi-word upgrade name rendered as an empty ellipse. These carry their own class.
		const tooltip = typeof CharacterSheetUpgrades !== "undefined" ? CharacterSheetUpgrades.getUpgradeSummary(u) : u.name;
		return `<span class="ve-small charsheet__item-upgrade-badge" title="${tooltip.replace(/"/g, "&quot;")}">${u.name}</span>`;
	}).join(" ")}</span>` : ""}
						${item.socketedGemstones?.length ? `<span class="ve-small charsheet__item-gem-badges">${item.socketedGemstones.map(g => {
		const summary = typeof CharacterSheetUpgrades !== "undefined" ? CharacterSheetUpgrades.getGemstoneSummary(g) : "";
		const chargeStr = g.chargesMax ? ` [${g.chargesCurrent ?? g.chargesMax}/${g.chargesMax}]` : "";
		const usedStr = g.usedToday ? " (Used)" : "";
		const tooltip = `${g.name}${chargeStr}${usedStr}${summary ? `: ${summary}` : ""}`;
		return `<span class="badge badge-success ve-small${g.usedToday ? " charsheet__gem-used" : ""}" title="${tooltip.replace(/"/g, "&quot;")}">💎 ${g.gemName || g.name}${chargeStr}</span>`;
	}).join(" ")}</span>` : ""}
					</div>
					<div class="charsheet__item-actions">
						<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-qty-decrease" title="Decrease quantity">−</button>
						<span class="charsheet__item-qty">${item.quantity}</span>
						<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-qty-increase" title="Increase quantity">+</button>
						${canOpenPack ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__item-open-pack" title="Open ${item.name} and add its contents">
								<span class="glyphicon glyphicon-folder-open"></span> Open pack
							</button>
						` : ""}
						${hasCharges ? `
							${hasOperationalChargeUse ? "" : `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-use-charge" title="${chargeUseTitle.replace(/"/g, "&quot;")}" ${(item.chargesCurrent ?? item.charges) <= 0 ? "disabled" : ""}>
								<span class="glyphicon glyphicon-flash"></span> ${chargeUseLabel}
							</button>`}
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-restore-charge" title="Restore 1 charge" ${(item.chargesCurrent ?? item.charges) >= item.charges ? "disabled" : ""}>
								<span class="glyphicon glyphicon-plus"></span>
							</button>
						` : ""}
						${inlinePrimaryPower ? `
							<button
								type="button"
								class="ve-btn ve-btn-xs ve-btn-primary charsheet__item-inline-power"
								data-power-id="${inlinePrimaryPower.id}"
								title="${(inlinePrimaryPower.unavailableReason || inlinePrimaryPower.description || `${inlinePrimaryPower.invokeLabel} ${item.name}`).replace(/"/g, "&quot;")}"
								aria-label="${(`${inlinePrimaryPower.invokeLabel} ${item.name} — ${inlinePrimaryPower.activationType}${inlinePrimaryPower.unavailableReason ? `: ${inlinePrimaryPower.unavailableReason}` : ""}`).replace(/"/g, "&quot;")}"
								${inlinePrimaryPower.isAvailable ? "" : "disabled"}
							>
								<span aria-hidden="true">${inlinePrimaryPower.statusIcon || "⚙"}</span> ${inlinePrimaryPower.invokeLabel}
							</button>
						` : ""}
						${hasPowers ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__item-powers" title="View and invoke ${itemPowers.length} item power${itemPowers.length === 1 ? "" : "s"}">
								<span class="glyphicon glyphicon-flash"></span> Powers (${itemPowers.length})
							</button>
						` : ""}
						${canRecharge ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-recharge" title="Recharge (${rechargeFormula.replace(/"/g, "&quot;")})" ${(item.chargesCurrent ?? item.charges) >= item.charges ? "disabled" : ""}>
								<span class="glyphicon glyphicon-refresh"></span> ${rechargeFormula}
							</button>
						` : ""}
						${efaReplicateItem ? `
							${Number(efaReplicateItem.chargesMax) > 0 ? `
								<button type="button" class="ve-btn ve-btn-xs ve-btn-info charsheet__item-efa-charge" title="${efaCanCharge ? "Spend a spell slot to restore charges" : "Requires missing charges, an available level 1+ spell slot, and an unused Bonus Action in combat"}" ${efaCanCharge ? "" : "disabled"}>
									Charge
								</button>
							` : ""}
							<button type="button" class="ve-btn ve-btn-xs ve-btn-warning charsheet__item-efa-drain" title="${efaCanDrain ? "Destroy this item to gain a temporary spell slot" : "Requires a Common, Uncommon, or Rare item, an unused Drain, and an unused Bonus Action in combat"}" ${efaCanDrain ? "" : "disabled"}>
								Drain
							</button>
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-efa-transmute" title="${efaCanTransmute ? "Replace this item from another known plan" : "Requires another known plan, an unused Transmute, and an unused Action in combat"}" ${efaCanTransmute ? "" : "disabled"}>
								Transmute
							</button>
						` : ""}
						${hasSpellward ? `
							<button type="button" class="ve-btn ve-btn-xs ${spellwardCount >= spellwardMax ? "ve-btn-success" : "ve-btn-info"} charsheet__item-spellward" title="Configure ${spellwardLabel.replace(/"/g, "&quot;")} (${spellwardCount}/${spellwardMax})">
								🛡 ${spellwardLabel}${spellwardCount ? ` (${spellwardCount})` : ""}
							</button>
						` : ""}
						${iounSettings ? `
							<button type="button" class="ve-btn ve-btn-xs ${iounSetCount ? "ve-btn-info" : "ve-btn-default"} charsheet__item-ioun-settings" title="${iounSetCount} of ${iounSettings} Ioun ${iounSettings === 1 ? "setting" : "settings"} filled — set or pry out stones">
								${iounSetCount ? "◈" : "◇"} Settings (${iounSetCount}/${iounSettings})
							</button>
						` : ""}
						${healingStaffActive ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-success charsheet__item-cast-healing" title="Expend charges to cast a healing spell">
								<span class="glyphicon glyphicon-heart"></span> Cast
							</button>
						` : ""}
						${gemHasCharges ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__gem-use-charge" data-gem-action="use-charge" data-gem-instance-id="${gemId}" title="Use 💎 ${gemLabel} charge" ${(activeGem.chargesCurrent ?? 0) <= 0 ? "disabled" : ""}>
								💎 Use
							</button>
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__gem-restore-charge" data-gem-action="restore-charge" data-gem-instance-id="${gemId}" title="Restore 💎 ${gemLabel} charge" ${(activeGem.chargesCurrent ?? 0) >= activeGem.chargesMax ? "disabled" : ""}>
								💎 +
							</button>
						` : ""}
						${activeGem && !gemHasCharges ? `
							<button type="button" class="ve-btn ve-btn-xs ${activeGem.usedToday ? "ve-btn-default charsheet__gem-used" : "ve-btn-success"} charsheet__gem-use-daily" data-gem-action="use-daily" data-gem-instance-id="${gemId}" title="${activeGem.usedToday ? `${gemLabel} (used, resets at dawn)` : `Use ${gemLabel} ability`}" ${activeGem.usedToday ? "disabled" : ""}>
								💎 ${activeGem.usedToday ? "Used" : "Activate"}
							</button>
						` : ""}
						${gemHasSpellStorage ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__gem-chalice" data-gem-instance-id="${activeGem.gemInstanceId}" title="Manage spells stored in the Chalice">
								💎 Stored Spells
							</button>
						` : ""}
						${showEquipControl ? `
							<button type="button" class="ve-btn ve-btn-xs ${item.equipped ? "ve-btn-success" : "ve-btn-default"} charsheet__item-equip" title="${item.equipped ? "Unequip" : "Equip"}">
								<span class="glyphicon glyphicon-hand-right"></span> ${item.equipped ? "Equipped" : "Equip"}
							</button>
						` : ""}
						${canAttune ? `
							<button type="button" class="ve-btn ve-btn-xs ${attuneBtnClass} charsheet__item-attune" title="${attuneBtnTitle}">
								${attuneBtnGlyph} ${attuneBtnLabel}
							</button>
						` : ""}
						${isConsumable ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__item-use" title="Use ${item.name}">
								<span class="glyphicon glyphicon-play"></span> Use
							</button>
						` : ""}
						${efaExperimentalElixir?.status === "valid" ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__efa-elixir-consume" data-efa-elixir-consume="${item.id}" title="Drink this vial or administer it to a creature within 5 feet">
								Drink / Administer
							</button>
						` : ""}
						${isArtifact ? `
							<button type="button" class="ve-btn ve-btn-xs ${artifactNeedsConfig ? "ve-btn-warning" : "ve-btn-default"} charsheet__item-artifact-config" title="${artifactNeedsConfig ? "Configure artifact properties" : "View/edit artifact properties"}">
								<span class="glyphicon glyphicon-cog"></span> ${artifactNeedsConfig ? "Configure" : "Properties"}
							</button>
						` : ""}
						${isBaseGemstone ? `
							<button type="button" class="ve-btn ve-btn-xs ve-btn-success charsheet__item-empower-gem" title="Empower this gemstone (⚠ destroyed on failure)">
								💎 Empower
							</button>
						` : ""}
						${canUpgrade ? `
							<button type="button" class="ve-btn ve-btn-xs ${hasUpgrades ? "ve-btn-info" : "ve-btn-default"} charsheet__item-upgrade-config" title="${hasUpgrades ? "View/manage upgrades" : "Apply upgrades"}">
								<span class="glyphicon glyphicon-wrench"></span> ${hasUpgrades ? "Upgrades" : "Upgrade"}
							</button>
						` : ""}
						${materialsEnabled ? `
							<button type="button" class="ve-btn ve-btn-xs ${materialEntity ? "ve-btn-info" : "ve-btn-default"} charsheet__item-material-config" title="${materialEntity ? `Made of ${materialEntity.name} — change or remove` : "Choose what this item is made of"}">
								⚙ ${materialEntity ? materialEntity.name : "Material"}
							</button>
						` : ""}
						${mcStatus ? `
							<button type="button" class="ve-btn ve-btn-xs ${mcStatus.isOverloaded ? "ve-btn-danger" : "ve-btn-default"} charsheet__item-mc-config" title="${this._getMagicCapacityTooltip(materialEntity, mcStatus).replace(/"/g, "&quot;")}" aria-label="${CharacterSheetMaterials.getMagicCapacityAriaLabel(materialEntity, mcStatus).replace(/"/g, "&quot;")}">
								<span aria-hidden="true">✦ ${mcStatus.count}/${mcStatus.capacityDisplay}</span>
							</button>
						` : ""}
						<button type="button" class="ve-btn ve-btn-xs ${hasNote ? "ve-btn-primary" : "ve-btn-default"} charsheet__item-note" title="${hasNote ? "View/Edit Note" : "Add Note"}">
							<span class="glyphicon glyphicon-${hasNote ? "comment" : "edit"}"></span>
						</button>
						<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-edit" title="Edit item">
							<span class="glyphicon glyphicon-pencil"></span>
						</button>
						<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__item-info" title="Item details">
							<span class="glyphicon glyphicon-info-sign"></span>
						</button>
						<button type="button" class="ve-btn ve-btn-xs ve-btn-danger charsheet__item-remove" title="Remove item">
							<span class="glyphicon glyphicon-trash"></span>
						</button>
					</div>
				</div>
			</div>
		`});
	}

	/**
	 * The " (1d8 1H / 1d12 2H)" suffix for a versatile weapon, resolved from the
	 * character's EFFECTIVE profile so feature-granted versatility (Steel Hawk's
	 * Nimble Lancer) is shown alongside printed versatility.
	 * @param {object} item
	 * @returns {string}
	 */
	_renderVersatileBreakdown (item) {
		const profile = this._state.getEffectiveWeaponDamageProfile?.(item) || {dmg1: item?.dmg1, dmg2: item?.dmg2};
		if (!profile.dmg2) return "";
		return ` (${profile.dmg1} 1H / ${profile.dmg2} 2H)`;
	}

	/**
	 * Format a weapon property code to display name
	 * @param {string} prop - Property code like "F" or "2H|XPHB"
	 * @returns {string} Formatted property name
	 */
	_formatProperty (prop) {
		// Use Parser if available, otherwise do basic formatting
		if (typeof Parser !== "undefined" && Parser.itemPropertyToFull) {
			try {
				return Parser.itemPropertyToFull(prop);
			} catch (e) {
				// Fall back to basic formatting
			}
		}

		// Basic property code mapping
		const propMap = {
			"A": "Ammunition",
			"AF": "Ammunition (Firearm)",
			"F": "Finesse",
			"H": "Heavy",
			"L": "Light",
			"LD": "Loading",
			"R": "Reach",
			"RLD": "Reload",
			"S": "Special",
			"T": "Thrown",
			"2H": "Two-Handed",
			"V": "Versatile",
		};

		// Extract property code (before |)
		const code = prop.split("|")[0].toUpperCase();
		return propMap[code] || prop;
	}

	/**
	 * Format a weapon mastery code to display name
	 * @param {string} mastery - Mastery code like "Sap|XPHB"
	 * @returns {string} Formatted mastery name
	 */
	_formatMastery (mastery) {
		// Extract mastery name (before |source)
		const name = mastery.split("|")[0];
		return (/** @type {*} */ (name)).toTitleCase();
	}

	/**
	 * Format a weapon property code to HTML with hover attributes if available
	 * @param {string} prop - Property code like "F" or "2H|XPHB"
	 * @returns {string} HTML string with hover attributes or plain text
	 */
	_formatPropertyWithHover (prop) {
		const propUid = (/** @type {*} */ (prop))?.uid || prop;
		const displayName = this._formatProperty(prop);

		try {
			// Get the property object to check for entries and actual source
			const propObj = typeof Renderer !== "undefined" && Renderer.item?.getProperty
				? Renderer.item.getProperty(propUid, {isIgnoreMissing: true})
				: null;

			if (propObj?.entries?.length && propObj.source) {
				const abbreviation = propObj.abbreviation || propUid.split("|")[0];
				const source = propObj.source;
				const hash = UrlUtil.encodeArrayForHash(abbreviation, source);
				const hoverAttrs = Renderer.hover.getHoverElementAttributes({
					page: "itemProperty",
					source: source,
					hash: hash,
					isFauxPage: true,
				});
				return `<span class="charsheet__prop-hover-link" ${hoverAttrs}>${displayName}</span>`;
			}
		} catch (e) {
			// Fall back to plain text
		}

		return displayName;
	}

	/**
	 * Format a weapon mastery code to HTML with hover attributes if available
	 * @param {string} mastery - Mastery code like "Sap|XPHB"
	 * @returns {string} HTML string with hover attributes or plain text
	 */
	_formatMasteryWithHover (mastery) {
		const displayName = this._formatMastery(mastery);
		const masteryParts = mastery.split("|");
		const masteryName = masteryParts[0];

		try {
			// Get the mastery object to check for entries and actual source
			const masteryObj = typeof Renderer !== "undefined" && Renderer.item?._getMastery
				? Renderer.item._getMastery(mastery)
				: null;

			if (masteryObj?.entries?.length && masteryObj.source) {
				const name = masteryObj.name || masteryName;
				const source = masteryObj.source;
				const hash = UrlUtil.encodeArrayForHash(name, source);
				const hoverAttrs = Renderer.hover.getHoverElementAttributes({
					page: "itemMastery",
					source: source,
					hash: hash,
					isFauxPage: true,
				});
				return `<span class="charsheet__prop-hover-link" ${hoverAttrs}>${displayName}</span>`;
			}
		} catch (e) {
			// Fall back to plain text
		}

		return displayName;
	}

	_getItemTypeTagFromStoredType (type) {
		const tags = {
			weapon: "Weapon",
			armor: "Armor",
			potion: "Potion",
			scroll: "Scroll",
			wand: "Wand",
			staff: "Staff",
			rod: "Rod",
			ring: "Ring",
			wondrous: "Wondrous",
			tool: "Tool",
			gear: "Gear",
			gemstone: "Gemstone",
			component: "Component",
		};
		return tags[type] || "";
	}

	_renderCurrency () {
		const currency = this._state.getCurrency();
		["cp", "sp", "ep", "gp", "pp"].forEach(c => {
			// Update inventory tab currency inputs
			const el = /** @type {*} */ (document.getElementById(`charsheet-inv-ipt-${c}`));
			if (el) el.value = currency[c] || 0;
		});

		// Calculate total value in GP
		const totalGP =
			(currency.cp || 0) / 100
			+ (currency.sp || 0) / 10
			+ (currency.ep || 0) / 2
			+ (currency.gp || 0)
			+ (currency.pp || 0) * 10;

		const totalEl = document.getElementById("charsheet-inv-currency-total");
		if (totalEl) {
			if (totalGP > 0) {
				totalEl.textContent = `≈ ${totalGP.toFixed(1)} GP`;
				totalEl.style.display = "";
			} else {
				totalEl.style.display = "none";
			}
		}
	}

	/**
	 * Initialize currency input handlers for inventory tab
	 */
	_initCurrencyInputs () {
		["cp", "sp", "ep", "gp", "pp"].forEach(currency => {
			const el = document.getElementById(`charsheet-inv-ipt-${currency}`);
			if (!el) return;
			// Clone and replace to remove old listeners
			const fresh = el.cloneNode(true);
			el.replaceWith(fresh);
			fresh.addEventListener("change", (/** @type {*} */ e) => {
				const value = parseInt(e.target.value) || 0;
				this._state.setCurrency(currency, value);
				this._renderCurrency();
				// Also update overview currency display
				this._page?._renderCurrency?.();
				this._page?.saveCharacter?.();
			});
		});
	}

	render () {
		const tinker = this._state.getEfaArtificerTinkerStatus?.();
		this._renderItemList(tinker);
		this._renderEfaArtificerTinkerToolbar(tinker);
		this._renderCurrency();
		this._initCurrencyInputs();
		this._updateEncumbrance();
		this._renderEquippedItems();
		this._renderInventoryQuiver();
		this._renderAttunedItems();
		this._syncCraftingButtons();
		// Sync armor state from equipped items (important on character load)
		this._syncArmorState();
	}

	/** Hide the Harvest / Craft buttons when the campaign isn't using crafting. */
	_syncCraftingButtons () {
		const isEnabled = this._page.isCraftingEnabled?.() !== false;
		["#charsheet-btn-harvest", "#charsheet-btn-craft"].forEach(sel => {
			const btn = document.querySelector(sel);
			if (btn) btn.style.display = isEnabled ? "" : "none";
		});
	}

	/**
	 * Render the equipped quiver and its contained ammunition in the Inventory
	 * tab sidebar. Mirrors the Combat-tab quiver (same data, effective bundle
	 * counts) so a player can see/verify their loadout from Inventory too. Hidden
	 * entirely when no quiver is equipped.
	 */
	_renderInventoryQuiver () {
		const section = document.getElementById("charsheet-inventory-quiver-section");
		const container = document.getElementById("charsheet-inventory-quiver");
		if (!container) return;

		const quiver = this._state.getEquippedQuiver?.();
		if (!quiver) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";

		const ammo = this._state.getQuiverAmmunition?.(quiver.id) || [];
		const total = ammo.reduce((sum, a) => sum + (this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0)), 0);

		const nameHtml = CharacterSheetClassUtils.buildItemHoverNameHtml(quiver);

		const rowsHtml = ammo.length
			? ammo.map(a => {
				const aName = CharacterSheetClassUtils.buildItemHoverNameHtml(a);
				const count = this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0);
				return `
					<div class="charsheet__quiver-row ve-flex ve-flex-v-center ve-flex-wrap gap-1">
						<span class="bold">${aName}</span>
						<span class="badge badge-default" title="Remaining">×${count}</span>
					</div>`;
			}).join("")
			: `<div class="ve-muted ve-small">Quiver is empty. Equip ammunition to fill it.</div>`;

		container.innerHTML = `
			<div class="charsheet__quiver">
				<div class="charsheet__quiver-head ve-flex ve-flex-v-center ve-flex-wrap gap-1">
					<span class="bold">${nameHtml}</span>
					<span class="ve-muted ve-small">${total} ${total === 1 ? "round" : "rounds"} total</span>
				</div>
				<div class="charsheet__quiver-list">${rowsHtml}</div>
			</div>
		`;
	}

	/**
	 * Render equipped items in the sidebar
	 */
	_renderEquippedItems () {
		const container = document.getElementById("charsheet-equipped-list");
		if (!container) return;

		container.innerHTML = "";

		const items = this._state.getItems();
		const equippedItems = items.filter(i => i.equipped);

		if (!equippedItems.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No items equipped</div>`}));
			return;
		}

		equippedItems.forEach(item => {
			const itemEl = this._renderEquipmentSummaryRow(item, "equipped");
			container.append(itemEl);
		});
	}

	/**
	 * Render attuned items in the sidebar
	 */
	_renderAttunedItems () {
		const container = document.getElementById("charsheet-attuned-list");
		if (!container) return;

		container.innerHTML = "";

		const items = this._state.getItems();
		// Bonded Ioun Stones are deliberately absent. A bond is slot-free and a collection
		// routinely runs to dozens of stones, so listing them here would bury the 3-6 real
		// attunements this panel exists to track. The manager button above is their doorway.
		const attunedItems = items.filter(i => i.attuned && !this._state.getIounBondPolicy?.(i.item || i)?.usesBond);
		const currentAttuned = this._state.getAttunedCount();
		// Counted from what is actually shown, not from the whole inventory: with stones
		// filtered out, an inventory-wide difference would advertise slot-free attunements
		// the reader cannot see in this list.
		const exemptCount = attunedItems.filter(i => this._state.isAttunementExempt(i.item || i)).length;
		const maxAttuned = this._state.getMaxAttunement();
		const exemptSuffix = exemptCount > 0 ? ` <span class="ve-muted" title="Attunements that the item's own rules exempt from the normal limit (e.g. an Ioun bond)">+${exemptCount} slot-free</span>` : "";

		// Ioun Stones get their own manager: orbit state (not attunement) is what decides
		// whether a stone confers anything, and a collection is far too many rows to govern
		// from this list. Rendered BEFORE the empty return, because a character can have stones
		// part-way through a bond while nothing is attuned yet.
		const ioun = this._page?._ioun;
		if (this._page?._iounEnabled && ioun?.isApplicable?.()) {
			const iounSummary = ioun.getCombatSummary();
			// Now that bonded stones are no longer listed below, this button is their only
			// representation here — so it carries the whole collection, not just the orbit count.
			// A stone set into an item is working just as hard as one in orbit, so the caption
			// counts both — saying "0 of 1 in orbit" beside a stone that is actively raising a
			// sword's bonus would be a lie.
			const iounCaption = iounSummary.setCount
				? `${iounSummary.functioningCount} of ${iounSummary.bondedCount} working`
				: (iounSummary.bondedCount
					? `${iounSummary.orbitingCount} of ${iounSummary.bondedCount} in orbit`
					: `${iounSummary.orbitingCount} in orbit`);
			const btnRow = e_({outer: `<div class="mb-2"><button type="button" class="charsheet__add-btn charsheet__ioun-open" title="Manage Ioun bonds and which stones are in orbit. An Ioun bond is slot-free, so stones are tracked here rather than against your attunement slots.">\u25C7 Ioun Stones <span class="ve-muted">(${iounCaption})</span></button></div>`});
			btnRow.querySelector(".charsheet__ioun-open").addEventListener("click", () => ioun.openModal());
			container.append(btnRow);
		}

		if (!attunedItems.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No attuned items (${currentAttuned}/${maxAttuned})</div>`}));
			return;
		}

		// Show attunement count header
		container.append(e_({outer: `<div class="ve-small ve-muted mb-1">Attunement Slots: ${currentAttuned}/${maxAttuned}${exemptSuffix}</div>`}));

		attunedItems.forEach(item => {
			const itemEl = this._renderEquipmentSummaryRow(item, "attuned");
			container.append(itemEl);
		});
	}

	/**
	 * Render a compact summary row for equipped/attuned item display
	 */
	_renderEquipmentSummaryRow (item, type) {
		const itemNameHtml = CharacterSheetClassUtils.buildItemHoverNameHtml(item);

		// Build bonus info
		const bonusParts = [];
		if (item.bonusAc) bonusParts.push(`AC +${item.bonusAc}`);
		if (item.bonusWeapon || item.bonusWeaponAttack) bonusParts.push(`Atk +${item.bonusWeapon || item.bonusWeaponAttack}`);
		if (item.bonusSavingThrow) bonusParts.push(`Saves +${item.bonusSavingThrow}`);
		if (item.bonusSpellAttack) bonusParts.push(`Spell Atk +${item.bonusSpellAttack}`);
		if (item.bonusSpellSaveDc) bonusParts.push(`Spell DC +${item.bonusSpellSaveDc}`);
		const bonusStr = bonusParts.length ? `<span class="ve-small ve-muted">(${bonusParts.join(", ")})</span>` : "";

		// Format properties and mastery (check both fields for backwards compatibility)
		const itemProperties = item.properties || item.property || [];
		const propertiesStr = itemProperties.length
			? itemProperties.map(p => this._formatPropertyWithHover(p)).join(", ")
			: "";
		const masteryStr = item.mastery?.length
			? item.mastery.map(m => this._formatMasteryWithHover(m)).join(", ")
			: "";

		// Build row with item type icon
		const typeIcon = item.weapon ? "⚔️" : item.armor ? "🛡️" : item.shield ? "🛡️" : "✨";

		// Build details line for weapons
		let detailsHtml = "";
		if (item.weapon && (item.damage || propertiesStr || masteryStr)) {
			const detailParts = [];
			if (item.damage) detailParts.push(item.damage);
			if (propertiesStr) detailParts.push(propertiesStr);
			if (masteryStr) detailParts.push(`<span class="text-info">⚔ ${masteryStr}</span>`);
			detailsHtml = `<div class="ve-small ve-muted">${detailParts.join(" | ")}</div>`;
		}

		return e_({outer: `
			<div class="charsheet__equipment-summary-item" data-item-id="${item.id}">
				<div class="charsheet__equipment-summary-main">
					<span class="charsheet__equipment-icon">${typeIcon}</span>
					<span class="charsheet__equipment-name">${itemNameHtml}</span>
					${bonusStr}
				</div>
				${detailsHtml}
			</div>
		`});
	}

	/**
	 * Sync armor/shield state from equipped items without triggering re-render
	 * Called on initial render to ensure state is in sync with equipped items
	 */
	_syncArmorState () {
		const items = this._state.getItems();
		this._state.syncEquippedAcState();
		this._updateItemBonuses(items);
	}

	/**
	 * Recompute all item-derived state (armor, AC, senses, defenses, ability overrides, speed,
	 * granted spells) WITHOUT triggering any DOM rendering. Safe to call at the very start of a
	 * full character render so derived values are fresh before senses/defenses/AC paint.
	 *
	 * This exists so the controller can avoid a stale first-paint where senses/defenses render
	 * before the inventory module's own render() (which calls _syncArmorState) has run.
	 */
	syncItemDerivedState () {
		if (!this._state) return;
		// Rehydrate catalog effects/bonuses onto inventory AFTER character load.
		// setItems() alone is not enough: it runs at init while inventory is still empty,
		// so brew mechanics like Gae Bolg's initiative + PB never reached older saves.
		this._rehydrateInventoryItemEffects();
		this._syncArmorState();
	}

	/**
	 * Edit an item by its ID - scrolls to the item and opens its info modal
	 * @param {string} itemId - The ID of the item to edit
	 * @returns {Promise<boolean>} True if the item was found and handled
	 */
	async editItemById (itemId) {
		const items = this._state.getItems();
		const item = items.find(i => i.id === itemId);
		if (!item) return false;

		// Scroll to and highlight the item in the inventory list
		const itemEl = document.querySelector(`.charsheet__item[data-item-id="${itemId}"]`);
		if (itemEl) {
			// Scroll the item into view
			itemEl.scrollIntoView({behavior: "smooth", block: "center"});
			// Highlight the item briefly
			itemEl.classList.add("charsheet__item--highlighted");
			setTimeout(() => itemEl.classList.remove("charsheet__item--highlighted"), 2000);
		}

		// Open the item info modal
		await this._showItemInfo(itemId);
		return true;
	}
	// #endregion
}

globalThis.CharacterSheetInventory = CharacterSheetInventory;

export {CharacterSheetInventory};
