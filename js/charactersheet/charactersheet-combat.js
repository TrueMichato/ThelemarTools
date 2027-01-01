/**
 * Character Sheet Combat Manager
 * Handles attacks, weapons, and combat-related actions
 */
import {CharacterSheetModal} from "./charactersheet-modal.js";
import {getAttackMode, getD20Sources, getInitiativeModifiers, getInitiativeRoll, getSpellAttackRoll, isStandardWeaponAttack, replaceLowerD20, rollAttackBonusDice, rollDeathSave, rollFeatureSave} from "./charactersheet-d20.js";
import {renderStrainTracker, renderActiveManifestations} from "./charactersheet-psionics-ui.js";

const {e_, ee} = /** @type {*} */ (globalThis);

/* ========================================================================
   Combat Section Shell — icon system (Phase 0)
   ------------------------------------------------------------------------
   Semantic icon keys → emoji glyphs. The sheet owner deliberately uses
   emoji as the sheet's iconography (matching the `charsheet__section-icon`
   emoji across the rest of the sheet), so the combat shell renders emoji
   here too rather than Font Awesome marks — a design choice restored per
   the owner's request (see docs/charactersheet/14-design-system-overhaul.md).
   The shell's a11y contract is unchanged: every glyph is decorative
   (`aria-hidden`) and always paired with a visible text label or an
   explicit `aria-label` on its control, so no glyph is ever load-bearing.
   Keys are a shared vocabulary — a semantic name maps to one representative
   emoji everywhere it is used. Unknown names fall through as a raw glyph, so
   a caller can pass an emoji directly. ======================================================================== */
const CS_COMBAT_ICONS = {
	"sneak": "🗡️",
	"bolt": "⚡",
	"off": "⭕",
	"used": "✅",
	"check": "✔️",
	"cross": "✖️",
	"ban": "🚫",
	"warning": "⚠️",
	"ally": "👥",
	"dice": "🎲",
	"dc": "🛡️",
	"none": "➖",
	// Action-economy trio.
	"action": "⚔️",
	"bonus": "⚡",
	"reaction": "🔄",
	// Verb vocabulary shared across the class surfaces (Fighter/Vitality/
	// Barbarian/Method migrations, Phase C).
	"heal": "💗",
	"surge": "🔥",
	"reset": "↩️",
	"refresh": "🔄",
	"rest": "🛏️",
	"stance": "✊",
	"weapon": "⚔️",
	"spark": "✨",
	"info": "ℹ️",
	"lock": "🔒",
	// Druid nature-magic vocabulary.
	"beast": "🐻",
	"familiar": "🧚",
	// Illrigger vocabulary (Interdiction + Conduit panels).
	"fire": "🔥",
	"move": "↪️",
	"charm": "🎭",
	"recycle": "♻️",
	"blood": "🩸",
	// Ranger Primal Focus vocabulary.
	"target": "🎯",
	"shield": "🛡️",
	"edit": "✏️",
	// Channeled cantrip vocabulary (rider row).
	"clear": "✖️",
	"cannon": "💥",
};

/**
 * Action-economy vocabulary — the shared chip (emoji + word) used across the
 * class panels. One icon + one word per cost so "what does this cost me" reads
 * identically everywhere.
 */
const CS_COMBAT_ACTION_META = {
	"action": {icon: "action", label: "Action"},
	"bonus": {icon: "bonus", label: "Bonus Action"},
	"reaction": {icon: "reaction", label: "Reaction"},
	"free": {icon: "spark", label: "No Action"},
};

/**
 * Render a small full-border action-economy chip (icon + label). Decorative
 * icon + a visible word, so the cost never rides on a glyph alone.
 * @param {"action"|"bonus"|"reaction"|"free"} kind
 * @param {{labelOverride?: string, cls?: string}} [opts]
 * @returns {string}
 */
function csCombatActionChip (kind, {labelOverride, cls = ""} = {}) {
	const meta = CS_COMBAT_ACTION_META[kind];
	if (!meta) return "";
	const label = labelOverride || meta.label;
	return `<span class="cs-combat-chip${cls ? ` ${cls}` : ""}" title="Action economy: ${label}">${csCombatIcon(meta.icon)}<span>${label}</span></span>`;
}

/**
 * Render a Combat Section Shell icon as an HTML string. Decorative by
 * contract (`aria-hidden="true"`); the calling control supplies the
 * accessible text. Renders the mapped emoji glyph (see {@link CS_COMBAT_ICONS});
 * an unmapped value is rendered verbatim so a caller can pass an emoji directly.
 * @param {string} name Semantic key from {@link CS_COMBAT_ICONS}, or a raw glyph.
 * @param {{cls?: string}} [opts]
 * @returns {string}
 */
function csCombatIcon (name, {cls = ""} = {}) {
	const mapped = CS_COMBAT_ICONS[name];
	const glyph = mapped != null ? mapped : (name == null ? "" : String(name));
	return `<span class="cs-combat-icon cs-combat-icon--glyph${cls ? ` ${cls}` : ""}" aria-hidden="true">${glyph}</span>`;
}

/**
 * Render a canonical PoolDisplay caption (`N / M` with an optional recharge
 * note) as an HTML string. One caption grammar across every pool surface —
 * generic pools, synthetics, and bespoke pools (Seals, Conduit dice, Wild
 * Shape, SP) — so "how many do I have left" always reads the same. The
 * count/max split is spanned so screen readers announce "3 of 5". Marks
 * itself `--empty` at 0 so exhausted pools read consistently.
 * @param {number} current
 * @param {number} max
 * @param {{recharge?: string, cls?: string}} [opts] recharge e.g. "short rest".
 * @returns {string}
 */
function csCombatPoolCaption (current, max, {recharge = "", cls = ""} = {}) {
	const cur = Number(current) || 0;
	const mx = Number(max) || 0;
	const empty = cur <= 0 ? " cs-combat-pool--empty" : "";
	const rechargeHtml = recharge ? ` <span class="cs-combat-pool__recharge">(${recharge})</span>` : "";
	return `<span class="cs-combat-pool${empty}${cls ? ` ${cls}` : ""}"><span class="cs-combat-pool__count">${cur}</span><span class="cs-combat-pool__sep" aria-hidden="true"> / </span><span class="cs-combat-pool__max">${mx}</span><span class="ve-hidden"> remaining</span>${rechargeHtml}</span>`;
}

/* ========================================================================
   Combat Section Shell — accessibility spine (Phase B)
   ------------------------------------------------------------------------
   The Rogue vertical slice (Phase 0) hand-built the a11y-bearing chrome
   inline: a labelled `role="region"` section, a colour+icon+text state
   toggle with `aria-pressed`, a `role="group"` status strip, and condition
   pills. Those markup contracts are the single riskiest thing to re-author
   per class in the Phase-C fan-out (one forgotten `aria-pressed` or missing
   `aria-labelledby` and a whole class surface goes silent for assistive
   tech). These functions centralise that contract so every class surface
   inherits it for free; the class keeps authoring its own inner controls
   and wiring its own behaviour. Byte-compatible with the Rogue reference,
   which is migrated onto them below to prove them and prevent divergence.
   All return HTML strings (composing with this file's `e_({outer})`
   templating) except {@link csCombatSection}, which returns the region
   element the caller appends its body to.
   ======================================================================== */

/** Monotonic counter backing auto-generated, collision-free section title ids. */
let _csCombatSectionSeq = 0;

/**
 * Default StateToggle vocabulary — `ON / OFF / USED` (engaged / available /
 * spent), each encoded by colour + icon + text (never colour alone) so the
 * same concept always reads the same. A class may override any entry (label
 * and/or icon) via the `vocab` argument where a different word carries real
 * game meaning (e.g. `ACTIVE` vs `PASSIVE`, a mode name) — the shell still
 * enforces the `aria-pressed` + colour/icon/text encoding.
 */
const CS_COMBAT_TOGGLE_VOCAB = {
	"on": {label: "ON", icon: "bolt", pressed: "true", cls: "cs-combat-toggle--on"},
	"off": {label: "OFF", icon: "off", pressed: "false", cls: "cs-combat-toggle--off"},
	"used": {label: "USED", icon: "used", pressed: "false", cls: "cs-combat-toggle--used"},
};

/**
 * SectionShell — build a labelled region card with the shared header
 * (themed icon + title + right-aligned primary-action slot). The title
 * carries the `id` that the region's `aria-labelledby` points at, so
 * assistive tech can jump to the section and hear its name.
 * @param {object} opts
 * @param {string} opts.title Visible, accessible section name.
 * @param {string} opts.icon Semantic key from {@link CS_COMBAT_ICONS}.
 * @param {string} [opts.domClass] Extra class(es) on the region (e.g. the
 *        test-/CSS-contract class a surface already relies on).
 * @param {string} [opts.titleId] Override the auto-generated title id.
 * @param {string} [opts.actionsHtml] Primary-action slot markup (e.g. a
 *        {@link csCombatStateToggle}); omitted → no actions container.
 * @returns {HTMLElement} The region element (header inserted; body is the
 *          caller's to append).
 */
function csCombatSection ({title, icon, domClass = "", titleId, actionsHtml = ""} = {}) {
	const id = titleId || `cs-combat-section-title-${++_csCombatSectionSeq}`;
	const section = e_({outer: `<div class="${domClass ? `${domClass} ` : ""}cs-combat-section" role="region" aria-labelledby="${id}"></div>`});
	section.insertAdjacentHTML("beforeend", `
			<div class="cs-combat-section__header">
				<span class="cs-combat-section__icon">${csCombatIcon(icon)}</span>
				<span class="cs-combat-section__title" id="${id}">${title}</span>
				${actionsHtml ? `<div class="cs-combat-section__actions">${actionsHtml}</div>` : ""}
			</div>
		`);
	return section;
}

/**
 * StateToggle — a state chip encoded by colour + icon + text with
 * `aria-pressed`, using the default {@link CS_COMBAT_TOGGLE_VOCAB} unless a
 * class overrides it. Returns markup only; the caller wires the click.
 * @param {object} opts
 * @param {"on"|"off"|"used"} opts.state Current state.
 * @param {string} [opts.labelPrefix] Prefixes the `aria-label` (e.g. the
 *        feature name) so the announcement is self-describing.
 * @param {string} [opts.ariaState] Spoken state for the current state,
 *        overriding the vocabulary label in the `aria-label` (e.g. "armed",
 *        "already used this round").
 * @param {string} [opts.title] Native tooltip.
 * @param {boolean} [opts.disabled]
 * @param {string} [opts.domClass] Extra class(es) (e.g. a behaviour hook).
 * @param {Partial<Record<"on"|"off"|"used", {label?: string, icon?: string}>>} [opts.vocab]
 *        Per-state label/icon overrides.
 * @param {Record<string, string|number>} [opts.attrs] Extra HTML attributes
 *        (e.g. a `data-*` hook the caller's click handler reads).
 * @returns {string}
 */
function csCombatStateToggle ({state, labelPrefix = "", ariaState, title = "", disabled = false, domClass = "", vocab, attrs} = {}) {
	const base = CS_COMBAT_TOGGLE_VOCAB[state] || CS_COMBAT_TOGGLE_VOCAB.off;
	const meta = {...base, ...(vocab?.[state] || {})};
	const spoken = ariaState || meta.label;
	const ariaLabel = labelPrefix ? `${labelPrefix}: ${spoken}` : spoken;
	const attrsHtml = attrs
		? Object.entries(attrs).map(([k, v]) => ` ${k}="${String(v).replace(/"/g, "&quot;")}"`).join("")
		: "";
	return `<button type="button" class="cs-combat-toggle ${meta.cls}${domClass ? ` ${domClass}` : ""}" aria-pressed="${meta.pressed}" aria-label="${ariaLabel}"${title ? ` title="${title}"` : ""}${attrsHtml}${disabled ? " disabled" : ""}>${csCombatIcon(meta.icon)}<span>${meta.label}</span></button>`;
}

/**
 * StatusStrip — the canonical full-border at-a-glance bar (DC / pool / range
 * / save), a `role="group"` with an `aria-label` so it reads as one unit.
 * @param {Array<{label: string, value: string|number, valueWas?: string|number}>} items
 *        `valueWas` renders a struck previous value before the current one
 *        (e.g. a base pool superseded by an effective pool).
 * @param {object} opts
 * @param {string} opts.ariaLabel Group name for assistive tech.
 * @param {string} [opts.domClass]
 * @returns {string}
 */
function csCombatStatusStrip (items, {ariaLabel, domClass = ""} = {}) {
	const itemsHtml = (items || []).map(it => {
		const wasHtml = it.valueWas != null && it.valueWas !== ""
			? `<span class="cs-combat-strip__value-was">${it.valueWas}</span>`
			: "";
		return `
				<div class="cs-combat-strip__item">
					<span class="cs-combat-strip__label">${it.label}</span>
					${wasHtml}<span class="cs-combat-strip__value">${it.value}</span>
				</div>`;
	}).join("");
	return `<div class="cs-combat-strip${domClass ? ` ${domClass}` : ""}" role="group"${ariaLabel ? ` aria-label="${ariaLabel}"` : ""}>${itemsHtml}
			</div>`;
}

/**
 * ConditionPill — a small state pill (met / blocked / none). When `isToggle`
 * is set it renders an interactive `<button>` with `aria-pressed` (the
 * caller wires the click); otherwise a static `<span>`. Icon + text always
 * travel together so state never relies on colour alone.
 * @param {object} opts
 * @param {"met"|"blocked"|"none"} opts.variant
 * @param {string} opts.label
 * @param {string} [opts.icon] Semantic key from {@link CS_COMBAT_ICONS}.
 * @param {string} [opts.title]
 * @param {boolean} [opts.isToggle] Render as an interactive pressed toggle.
 * @param {boolean} [opts.pressed] `aria-pressed` value when `isToggle`.
 * @param {string} [opts.domClass]
 * @returns {string}
 */
function csCombatConditionPill ({variant = "none", label, icon, title = "", isToggle = false, pressed = false, domClass = ""} = {}) {
	const cls = `cs-combat-cond cs-combat-cond--${variant}${isToggle ? " cs-combat-cond--toggle" : ""}${domClass ? ` ${domClass}` : ""}`;
	const iconHtml = icon ? csCombatIcon(icon) : "";
	const titleAttr = title ? ` title="${title}"` : "";
	if (isToggle) return `<button type="button" class="${cls}" aria-pressed="${pressed ? "true" : "false"}"${titleAttr}>${iconHtml}${label}</button>`;
	return `<span class="${cls}"${titleAttr}>${iconHtml}${label}</span>`;
}

/**
 * Focus the first actionable control inside a freshly-opened modal. The
 * shared site modal util blurs the trigger on open but does not move focus
 * into the dialog, so without this a keyboard/AT user lands on `<body>` and
 * must tab from the top of the page to reach the choices. Guarded for
 * node/jsdom (no `focus`). Prefer an explicit selector when the desired
 * initial control isn't the first in DOM order.
 * @param {HTMLElement} modalInner
 * @param {{preferSelector?: string}} [opts]
 * @returns {HTMLElement|null} The focused element, if any.
 */
function csFocusModalOnOpen (modalInner, {preferSelector} = {}) {
	if (!modalInner || typeof modalInner.querySelector !== "function") return null;
	const prefer = preferSelector ? modalInner.querySelector(preferSelector) : null;
	const el = prefer || modalInner.querySelector(`button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])`);
	if (el && typeof el.focus === "function") {
		try { el.focus(); } catch (ignored) { /* jsdom */ }
		return el;
	}
	return null;
}

/**
 * Return focus to a modal's triggering control after it closes — but only if
 * that control is still in the document (a resolve that re-renders the
 * surface may have replaced it, in which case refocusing a detached node is
 * a no-op we skip). Pair with capturing `document.activeElement` *before*
 * opening the modal.
 * @param {Element|null} trigger
 */
function csRestoreModalFocus (trigger, getFallback = null) {
	setTimeout(() => {
		const target = trigger?.isConnected
			? trigger
			: (typeof getFallback === "function" ? getFallback() : null);
		if (target && target.isConnected && typeof (/** @type {*} */ (target).focus) === "function") {
			try { /** @type {*} */ (target).focus({preventScroll: true}); } catch (ignored) { /* jsdom */ }
		}
	}, 0);
}

function csGetAttackFocusTrigger (attack) {
	const attackId = attack?.id;
	if (typeof document === "undefined") return null;
	const rows = [...(document.querySelectorAll?.(".charsheet__attack-item") || [])];
	const attackName = String(attack?.name || "").trim().toLowerCase();
	const row = (attackId ? rows.find(it => it.dataset?.attackId === String(attackId)) : null)
		|| (attackName
			? rows.find(it => (it.querySelector?.(".charsheet__attack-name")?.textContent || it.textContent || "")
				.toLowerCase().includes(attackName))
			: null);
	return row?.querySelector?.(".charsheet__attack-roll, button, [role=button]") || null;
}

class CharacterSheetCombat {
	/**
	 * Fighter action-economy features that are owned by the dedicated `renderCombatFighter`
	 * panel. They are classified "combat" (so the static PDF lists them and they stay out of
	 * the interactive Active-States panel), but every OTHER interactive combat surface
	 * (the generic "Abilities" list, the Overview Actions list) must exclude them so they
	 * have exactly one interactive home with the correct heal / stamina / Action-Surge logic.
	 */
	static FIGHTER_OWNED_COMBAT_FEATURES = ["second wind", "action surge", "tactical mind", "stamina enthusiast"];

	constructor (page, {isHeadless = false} = {}) {
		this._page = page;
		this._state = page.getState();
		this._allItems = [];
		this._cachedAttacks = [];
		this._sneakAttackEnabled = false; // Toggle for including Sneak Attack in damage rolls
		this._lastSneakAttackRoundUsed = null;
		this._lastAttackContext = null;
		this._pendingBrutalStrike = null;
		this._sneakAttackHasAdjacentAlly = false;
		this._selectedCunningStrikes = []; // Active CS option selections for current attack
		this._weaponRiderEnabled = {}; // riderId -> bool: include this weapon damage rider in next damage roll
		this._lastRiderRoundUsed = {}; // riderId -> combat round: per-rider once-per-turn bookkeeping
		this._turnActionUsage = {action: false, bonus: false, reaction: false};
		this._turnAttackUsage = {
			hasAttackAction: false,
			attackActionCount: 0,
			attackActionFeatureIds: new Set(),
			lastAttack: null,
			replacements: new Map(),
		};
		this._handOfHarmUsedThisTurn = false;
		this._relentlessUsedThisTurn = false;
		this._pendingBattleMasterDamage = null;
		this._pendingBattleMasterCheck = null;
		this._pendingBattleMasterAttackAdvantage = false;
		this._attackRollSequence = 0;
		this._battleMasterManeuverRollId = null;
		this._flankingEnabled = false; // Toggle: add +2 to-hit on melee attacks while flanking (RAW optional rule)
		// TRANSIENT per-tactic conditional-attack toggles (e.g. High Ground +2 ranged).
		// Map of tactic name -> bool. Combat-local and never persisted, exactly like
		// `_flankingEnabled`: the situational condition (elevation, position) is only
		// known to the player, so each conditional battle-tactic to-hit bonus is opt-in
		// per combat. Consumed in `_getCombatLocalAttackBonus`, scoped melee/ranged.
		this._battleTacticToggles = {};
		// TRANSIENT channeled-spell rider (Booming/Green-Flame Blade). Lives only on the
		// combat instance — never persisted. Armed by the per-weapon ✨ button AFTER its
		// attack roll, consumed by the next matching weapon damage roll, and discarded by
		// any fresh attack roll or re-render.
		this._pendingSpellRider = null;
		this._channelCantripsCache = null; // per-render cache of known weapon-channel cantrips

		if (!isHeadless) this._init();
	}

	_init () {
		this._initEventListeners();
	}

	setItems (items) {
		this._allItems = items.filter(i => i.weapon);
	}

	_initEventListeners () {
		document.getElementById("charsheet-combat-edit-defenses")?.addEventListener("click", () => this._showDefenseEditorModal());

		// Add attack button - support both ID variants
		document.getElementById("charsheet-add-attack")?.addEventListener("click", () => this._showAttackCreator());
		document.getElementById("charsheet-btn-add-attack")?.addEventListener("click", () => this._showAttackCreator());

		// Roll attack (Shift=Advantage, Ctrl=Disadvantage)
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-roll");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			this._rollAttack(attackId, e);
		});

		document.addEventListener("click", (/** @type {*} */ e) => {
			const button = e.target.closest(".charsheet__attack-throw");
			if (!button) return;
			const attackId = button.closest(".charsheet__attack-item")?.dataset.attackId;
			void this._rollAttack(attackId, e, {thrown: true});
		});

		document.addEventListener("click", (/** @type {*} */ e) => {
			const button = e.target.closest(".charsheet__attack-dim-target");
			if (!button) return;
			const attackId = button.closest(".charsheet__attack-item")?.dataset.attackId;
			const attack = this._findAttackById(attackId);
			if (this.toggleSummonedWeaponDimTarget(attack)) this._page._playMode?._renderActionsHub?.();
		});

		document.addEventListener("click", (/** @type {*} */ e) => {
			if (!e.target.closest(".charsheet__resummon-spell-weapon")) return;
			const spell = this._state.getSummonedSpellWeaponToResummon?.();
			if (!spell) return;
			const result = this._state.resummonSpellWeapon(spell);
			if (!result.ok) {
				JqueryUtil.doToast({
					type: "warning",
					content: result.code === "action-unavailable"
						? "Your Bonus Action is already used this turn."
						: `Could not re-summon ${spell.name}: ${result.code}.`,
				});
				return;
			}
			this.renderAttacks();
			this._page._inventory?.render?.();
			this._page._renderActiveStates?.();
			this._page._playMode?._renderActionsHub?.();
			this._page.saveCharacter?.();
		});

		// Roll attack recklessly (Bug #7): activate the recklessAttack state (if needed)
		// then roll via the normal path. Isolated, append-only delegated handler.
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-reckless");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			this._rollRecklessAttack(attackId, e);
		});

		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-brutal");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			void this._rollRecklessAttack(attackId, e, {brutalStrike: true});
		});

		// Roll damage (Shift=Critical)
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-damage");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			this._rollDamage(attackId, e.shiftKey);
		});

		// Active ammunition selector (Bug #3) — on a ranged ammunition weapon, the
		// per-attack-row <select> chooses which ammo is loaded: "Regular" (no bonus,
		// no special consumption) or a quiver ammo whose bonuses ride the attack AND
		// damage rolls (consumed on the damage roll). Persist + re-render on change.
		document.addEventListener("change", (/** @type {*} */ e) => {
			const target = e.target.closest?.(".charsheet__attack-ammo-select");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			if (!attackId) return;
			const attack = this._findAttackById(attackId);
			const weaponId = attack?.sourceItem?.id;
			if (!weaponId) return;
			this._state.setSelectedAmmoId?.(weaponId, target.value || null);
			this._page?.saveCharacter?.();
			this.renderAttacks();
			this.renderCombatQuiver?.();
		});

		// Channel a weapon-attack spell (Booming/Green-Flame Blade) into a weapon attack.
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-channel-spell");
			if (!target) return;
			e.preventDefault();
			e.stopPropagation();
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			this._onChannelSpellButton(attackId, e);
		});

		// Clear a pending channeled-spell rider from its section.
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__channeled-spell-clear");
			if (!target) return;
			this._clearPendingSpellRider();
		});

		// Edit attack
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-edit");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			this._editAttack(attackId);
		});

		// Remove attack
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-remove");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			this._removeAttack(attackId);
		});

		// (R22 #5) Right-click a weapon attack to apply Guided Strike (+10) to a fresh roll of
		// it. Only intercepts when the character actually has an available Guided Strike use;
		// otherwise the normal browser context menu is left untouched.
		document.addEventListener("contextmenu", (/** @type {*} */ e) => {
			const item = e.target.closest(".charsheet__attack-item");
			if (!item) return;
			if (e.target.closest("a")) return; // keep real link context menus working
			const attackId = item.dataset.attackId;
			if (!attackId) return;
			const gs = this._page?._resolveGuidedStrikeAbility?.();
			if (!gs || !gs.available) return;
			e.preventDefault();
			const menu = ContextUtil.getMenu([
				new ContextUtil.Action(
					"⚔️ Guided Strike (+10)",
					() => this._page?._pUseGuidedStrikeOnAttack?.(attackId),
				),
			]);
			void ContextUtil.pOpenMenu(e, menu);
		});

		// Attack note
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__attack-note");
			if (!target) return;
			const attackId = target.closest(".charsheet__attack-item")?.dataset.attackId;
			if (!attackId) return;
			void this._showAttackNoteModal(attackId);
		});

		// Initiative roll (Shift=Advantage, Ctrl=Disadvantage)
		document.getElementById("charsheet-roll-initiative")?.addEventListener("click", (/** @type {*} */ e) => this._rollInitiative(e));

		// Quick spell-attack roll from the Combat-tab "Spell Attack" badge
		// (Shift=Advantage, Ctrl=Disadvantage). The badge is a static element whose
		// text/title/class are re-rendered in place, so a single direct listener is safe.
		const elSpellAttack = document.getElementById("charsheet-combat-spell-attack");
		elSpellAttack?.addEventListener("click", (/** @type {*} */ e) => this._rollSpellAttack(e));
		elSpellAttack?.addEventListener("keydown", (/** @type {*} */ e) => {
			if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
			if (e.repeat) return;
			e.preventDefault();
			this._rollSpellAttack(e);
		});

		// Death save buttons
		document.getElementById("charsheet-death-save-success")?.addEventListener("click", () => this._rollDeathSave(true));
		document.getElementById("charsheet-death-save-failure")?.addEventListener("click", () => this._rollDeathSave(false));
		document.getElementById("charsheet-death-save-reset")?.addEventListener("click", () => this._resetDeathSaves());

		// Combat spell casting
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__combat-spell-cast");
			if (!target) return;
			const spellId = target.dataset.spellId;
			this._castCombatSpell(spellId);
		});

		// Combat Methods: use method (spend stamina)
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__method-use");
			if (!target) return;
			const methodId = target.dataset.methodId;
			this._useMethod(methodId);
		});

		// Combat Methods: choose weapon for weapon-modifier methods
		document.addEventListener("click", (/** @type {*} */ e) => {
			const target = e.target.closest(".charsheet__method-choose-weapon");
			if (!target) return;
			const methodId = target.dataset.methodId;
			this._chooseWeaponForMethod(methodId);
		});

		// Stamina controls
		document.getElementById("charsheet-stamina-add")?.addEventListener("click", () => this._modifyStamina(1));
		document.getElementById("charsheet-stamina-remove")?.addEventListener("click", () => this._modifyStamina(-1));

		// Combat Methods: add/manage methods
		document.getElementById("charsheet-btn-add-method")?.addEventListener("click", () => this._showMethodPicker());

		// Add condition button in combat tab
		document.getElementById("charsheet-combat-add-condition")?.addEventListener("click", event => this._onAddCondition(event.currentTarget));
		document.getElementById("charsheet-combat-efa-cannon-create")?.addEventListener("click", (event) => {
			void this._pShowEfaEldritchCannonCreationModal(event.currentTarget);
		});
	}

	/**
	 * Add a condition from the combat tab
	 */
	async _onAddCondition (focusRestoreTarget = null) {
		// Delegate to main page's add condition method
		await this._page._onAddCondition?.(focusRestoreTarget);
		// Sync the combat tab
		this.renderCombatConditions();
		this.renderCombatEffects();
		this.renderCombatDefenses();
	}

	async _castCombatSpell (spellId) {
		// Delegate to the spells module if available
		if (this._page._spells) {
			await this._page._spells._castSpell(spellId);
			this.renderCombatSpells(); // Refresh to update slot display
			this.renderCombatStates(); // Refresh to show concentration
			this.renderCombatEffects(); // Refresh effects
		} else {
			JqueryUtil.doToast({type: "warning", content: "Spells module not available."});
		}
	}

	async _showAttackCreator () {
		await this._pShowAttackModal();
	}

	async _pShowAttackModal (existingAttack = null) {
		const isEdit = !!existingAttack;
		const attack = existingAttack || {
			name: "",
			attackBonus: 0,
			damage: "1d6",
			damageType: "slashing",
			damageBonus: 0,
			range: "",
			properties: [],
			isMelee: true,
			abilityMod: "str",
		};

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `${isEdit ? "⚔️ Edit" : "➕ Add"} Attack`,
			isMinHeight0: true,
		});

		// Add custom modal class
		modalInner.classList.add("charsheet__attack-modal");

		// Build enhanced form with sections
		const content = e_({tag: "div", clazz: "charsheet__attack-form"});
		modalInner.append(content);

		// Main Info Section
		const mainSection = e_({outer: `
			<div class="charsheet__attack-section">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">📋</span>
					<span class="charsheet__attack-section-title">Basic Information</span>
				</div>
				<div class="charsheet__attack-field">
					<label class="charsheet__attack-label">Attack Name</label>
					<input type="text" class="charsheet__attack-input charsheet__attack-input--name" value="${attack.name}" placeholder="e.g., Longsword, Eldritch Blast">
				</div>
				<div class="charsheet__attack-field-row">
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Type</label>
						<select class="charsheet__attack-select">
							<option value="melee" ${attack.isMelee ? "selected" : ""}>⚔️ Melee</option>
							<option value="ranged" ${!attack.isMelee ? "selected" : ""}>🏹 Ranged</option>
						</select>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Ability</label>
						<select class="charsheet__attack-select charsheet__attack-select--ability">
							<option value="finesse" ${attack.abilityMod === "finesse" ? "selected" : ""}>Finesse (STR/DEX)</option>
							<option value="spellcasting" ${attack.abilityMod === "spellcasting" ? "selected" : ""}>Spellcasting (INT/WIS/CHA)</option>
							${Parser.ABIL_ABVS.map(a => `<option value="${a}" ${attack.abilityMod === a ? "selected" : ""}>${Parser.attAbvToFull(a)} (${a.toUpperCase()})</option>`).join("")}
						</select>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Range</label>
						<input type="text" class="charsheet__attack-input charsheet__attack-input--range" value="${attack.range || ""}" placeholder="5 ft. or 30/120 ft.">
					</div>
				</div>
			</div>
		`});
		content.append(mainSection);

		// Combat Stats Section
		const combatSection = e_({outer: `
			<div class="charsheet__attack-section">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">🎯</span>
					<span class="charsheet__attack-section-title">Combat Statistics</span>
				</div>
				<div class="charsheet__attack-field-row">
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Attack Bonus</label>
						<div class="charsheet__attack-number-input">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--minus" data-field="bonus">−</button>
							<input type="number" class="charsheet__attack-input charsheet__attack-input--bonus" value="${attack.attackBonus}">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--plus" data-field="bonus">+</button>
						</div>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Damage Dice</label>
						<input type="text" class="charsheet__attack-input charsheet__attack-input--damage" value="${attack.damage}" placeholder="1d8, 2d6, etc.">
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Damage Type</label>
						<select class="charsheet__attack-select charsheet__attack-select--dmgtype">
							${["bludgeoning", "piercing", "slashing", "fire", "cold", "lightning", "thunder", "poison", "acid", "necrotic", "radiant", "force", "psychic"].map(t =>
		`<option value="${t}" ${attack.damageType === t ? "selected" : ""}>${this._getDamageTypeEmoji(t)} ${(/** @type {*} */ (t)).toTitleCase()}</option>`,
	).join("")}
						</select>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Damage Bonus</label>
						<div class="charsheet__attack-number-input">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--minus" data-field="dmgbonus">−</button>
							<input type="number" class="charsheet__attack-input charsheet__attack-input--dmgbonus" value="${attack.damageBonus}">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--plus" data-field="dmgbonus">+</button>
						</div>
					</div>
				</div>
			</div>
		`});
		content.append(combatSection);

		// Properties Section
		const hasMonkLevels = (this._state.getClassLevel("Monk") || 0) > 0;
		const propsSection = e_({outer: `
			<div class="charsheet__attack-section">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">✨</span>
					<span class="charsheet__attack-section-title">Properties</span>
				</div>
				<div class="charsheet__attack-field">
					<label class="charsheet__attack-label">Weapon Properties</label>
					<input type="text" class="charsheet__attack-input charsheet__attack-input--properties" value="${(attack.properties || []).join(", ")}" placeholder="e.g., versatile, finesse, light, two-handed">
					<div class="charsheet__attack-properties-hint">Common: finesse, light, heavy, reach, thrown, two-handed, versatile</div>
				</div>
				${hasMonkLevels ? `
				<div class="charsheet__attack-field">
					<label class="charsheet__attack-label charsheet__attack-label--checkbox">
						<input type="checkbox" class="charsheet__attack-checkbox--monk-weapon" ${attack.isMonkWeapon ? "checked" : ""}>
						\u{1F94B} Monk Weapon
					</label>
				</div>
				` : ""}
			</div>
		`});
		content.append(propsSection);

		// Quick Add Section
		const inventoryItems = this._state.getItems();
		const inventoryWeapons = inventoryItems.filter(i => i.weapon);

		const quickSection = e_({outer: `
			<div class="charsheet__attack-section charsheet__attack-section--quick">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">⚡</span>
					<span class="charsheet__attack-section-title">Quick Select</span>
				</div>
				<div class="charsheet__attack-quick-grid">
					${inventoryWeapons.length ? `
						<div class="charsheet__attack-quick-group">
							<label class="charsheet__attack-label">🎒 From Inventory</label>
							<select class="charsheet__attack-select charsheet__attack-select--inventory">
								<option value="">— Select weapon —</option>
								${inventoryWeapons.map(weapon => {
		const eff = this._state.getEffectiveItemBonuses?.(weapon.id);
		const bonus = eff ? (eff.totalAttackBonus || 0) : (this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponAttack));
		const label = bonus > 0 ? `${weapon.name} (+${bonus})` : weapon.name;
		return `<option value="inv:${weapon.name}">${label}</option>`;
	}).join("")}
							</select>
						</div>
					` : ""}
					<div class="charsheet__attack-quick-group">
						<label class="charsheet__attack-label">📚 From Catalog</label>
						<select class="charsheet__attack-select charsheet__attack-select--catalog">
							<option value="">— Select from all weapons —</option>
							${this._allItems
		.filter(i => i.weapon)
		.sort((a, b) => a.name.localeCompare(b.name))
		.map(weapon => {
			const bonus = this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponAttack);
			const label = bonus > 0 ? `${weapon.name} (+${bonus})` : weapon.name;
			return `<option value="${weapon.name}|${weapon.source}">${label}</option>`;
		}).join("")}
						</select>
					</div>
				</div>
			</div>
		`});
		content.append(quickSection);

		// Get form elements
		const nameInput = content.querySelector(".charsheet__attack-input--name");
		const typeSelect = content.querySelector(".charsheet__attack-section:first-child .charsheet__attack-select");
		const abilitySelect = content.querySelector(".charsheet__attack-select--ability");
		const rangeInput = content.querySelector(".charsheet__attack-input--range");
		const bonusInput = content.querySelector(".charsheet__attack-input--bonus");
		const damageInput = content.querySelector(".charsheet__attack-input--damage");
		const damageTypeSelect = content.querySelector(".charsheet__attack-select--dmgtype");
		const dmgBonusInput = content.querySelector(".charsheet__attack-input--dmgbonus");
		const propertiesInput = content.querySelector(".charsheet__attack-input--properties");
		const monkWeaponCheckbox = content.querySelector(".charsheet__attack-checkbox--monk-weapon");
		const inventorySelect = content.querySelector(".charsheet__attack-select--inventory");
		const weaponSelect = content.querySelector(".charsheet__attack-select--catalog");

		// Number input +/- buttons
		content.querySelectorAll(".charsheet__attack-number-btn").forEach(btn => btn.addEventListener("click", () => {
			const field = btn.dataset.field;
			const input = field === "bonus" ? bonusInput : dmgBonusInput;
			const delta = btn.classList.contains("charsheet__attack-number-btn--plus") ? 1 : -1;
			input.value = parseInt(input.value || 0) + delta;
		}));

		// Inventory weapon select handler
		if (inventorySelect) {
			inventorySelect.addEventListener("change", () => {
				if (!inventorySelect.value) return;
				const weaponName = inventorySelect.value.replace("inv:", "");
				const weapon = inventoryWeapons.find(i => i.name === weaponName);
				if (weapon) {
					nameInput.value = weapon.name;
					// Use property (5etools format) or properties (normalized format)
					const props = weapon.property || weapon.properties || [];
					// Ranged for ability purposes = true ranged weapon only. A thrown MELEE
					// weapon (Thrown property, or a melee weapon's thrown `range`) still uses
					// STR/finesse unless its Special rule makes every attack a throw.
					const alwaysThrown = this._state.isWeaponAlwaysThrown?.(weapon);
					const isRanged = props.some(p => p === "A" || p.startsWith("A|") || p.toLowerCase().includes("ammunition")) || ["R", "RW"].includes((weapon.type || "").split("|")[0]) || weapon.isMelee === false || alwaysThrown;
					typeSelect.value = isRanged ? "ranged" : "melee";
					const hasFinesse = props.some(p => p.includes("F") || p.toLowerCase().includes("finesse"));
					abilitySelect.value = alwaysThrown ? (hasFinesse ? "finesse" : "str") : isRanged ? "dex" : (hasFinesse ? "finesse" : "str");
					if (weapon.damage) {
						const dmgMatch = weapon.damage.match(/(\d+d\d+)/);
						if (dmgMatch) damageInput.value = dmgMatch[1];
						const typeMatch = weapon.damage.match(/\d+d\d+\s*(\w+)/);
						if (typeMatch) damageTypeSelect.value = typeMatch[1].toLowerCase();
					}
					if (weapon.range) rangeInput.value = weapon.range;
					if (props.length) propertiesInput.value = props.map(p => typeof p === "string" ? p : Parser.itemPropertyToFull(p)).join(", ");
					const eff = this._state.getEffectiveItemBonuses?.(weapon.id);
					let attackBonusVal;
					let damageBonusVal;
					if (eff) {
						attackBonusVal = eff.totalAttackBonus || 0;
						damageBonusVal = eff.totalDamageBonus || 0;
					} else {
						attackBonusVal = this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponAttack);
						damageBonusVal = this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponDamage);
					}
					bonusInput.value = attackBonusVal;
					dmgBonusInput.value = damageBonusVal;
					weaponSelect.value = "";
					if (monkWeaponCheckbox) monkWeaponCheckbox.checked = !!this._state.isMonkWeapon?.(weapon);
				}
			});
		}

		// Catalog weapon select handler
		weaponSelect.addEventListener("change", () => {
			if (!weaponSelect.value) return;
			const [name, source] = weaponSelect.value.split("|");
			const weapon = this._allItems.find(i => i.name === name && i.source === source);
			if (weapon) {
				nameInput.value = weapon.name;
				const alwaysThrown = this._state.isWeaponAlwaysThrown?.(weapon);
				const isRanged = weapon.property?.some(p => p === "A" || p.startsWith("A|")) || ["R", "RW"].includes((weapon.type || "").split("|")[0]) || weapon.isMelee === false || alwaysThrown;
				typeSelect.value = isRanged ? "ranged" : "melee";
				const hasFinesse = weapon.property?.includes("F");
				abilitySelect.value = alwaysThrown ? (hasFinesse ? "finesse" : "str") : isRanged ? "dex" : (hasFinesse ? "finesse" : "str");
				if (weapon.dmg1) damageInput.value = this._state.getWeaponDamageDie(weapon);
				if (weapon.dmgType) damageTypeSelect.value = Parser.dmgTypeToFull(weapon.dmgType).toLowerCase();
				if (weapon.range) rangeInput.value = weapon.range;
				if (weapon.property) propertiesInput.value = weapon.property.map(p => Parser.itemPropertyToFull(p)).join(", ");
				const attackBonusVal = this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponAttack);
				const damageBonusVal = this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponDamage);
				bonusInput.value = attackBonusVal;
				dmgBonusInput.value = damageBonusVal;
				if (inventorySelect) inventorySelect.value = "";
				if (monkWeaponCheckbox) monkWeaponCheckbox.checked = !!this._state.isMonkWeapon?.(weapon);
			}
		});

		// Footer buttons
		const footer = e_({outer: `
			<div class="charsheet__attack-footer">
				<button class="charsheet__attack-btn charsheet__attack-btn--cancel">Cancel</button>
				<button class="charsheet__attack-btn charsheet__attack-btn--save">${isEdit ? "💾 Save Changes" : "➕ Add Attack"}</button>
			</div>
		`});
		content.append(footer);

		footer.querySelector(".charsheet__attack-btn--cancel").addEventListener("click", () => doClose(false));
		footer.querySelector(".charsheet__attack-btn--save").addEventListener("click", () => {
			const newAttack = {
				id: existingAttack?.id || CryptUtil.uid(),
				name: nameInput.value.trim(),
				isMelee: typeSelect.value === "melee",
				abilityMod: abilitySelect.value,
				attackBonus: parseInt(bonusInput.value) || 0,
				range: rangeInput.value.trim(),
				damage: damageInput.value.trim(),
				damageType: damageTypeSelect.value,
				damageBonus: parseInt(dmgBonusInput.value) || 0,
				properties: propertiesInput.value.split(",").map(p => p.trim()).filter(Boolean),
				isMonkWeapon: monkWeaponCheckbox?.checked || false,
			};

			if (!newAttack.name) {
				JqueryUtil.doToast({type: "warning", content: "Please enter an attack name."});
				return;
			}

			if (isEdit) {
				this._state.updateAttack(newAttack);
			} else {
				this._state.addAttack(newAttack);
			}

			doClose(true);
			this.renderAttacks();
			this._page.saveCharacter();
		});

		// Focus name field
		setTimeout(() => nameInput.focus(), 100);
	}

	_getDamageTypeEmoji (type) {
		const emojis = {
			bludgeoning: "🔨",
			piercing: "🗡️",
			slashing: "⚔️",
			fire: "🔥",
			cold: "❄️",
			lightning: "⚡",
			thunder: "💥",
			poison: "☠️",
			acid: "🧪",
			necrotic: "💀",
			radiant: "✨",
			force: "💫",
			psychic: "🧠",
		};
		return emojis[type] || "⚔️";
	}

	async _editAttack (attackId) {
		// Check if it's an auto-generated attack from equipped weapon
		if (attackId?.startsWith?.("auto_")) {
			// Extract the weapon ID from the attack ID (format: auto_weaponId)
			const weaponId = attackId.substring(5); // Remove "auto_" prefix
			const weapon = this._state.getItems().find(item => item.id === weaponId);

			if (!weapon) {
				JqueryUtil.doToast({type: "warning", content: "Weapon not found in inventory."});
				return;
			}

			// Open the full attack edit modal for the weapon (same as unarmed strike)
			await this._pShowWeaponAttackModal(weapon);
			return;
		}

		const attacks = this._state.getAttacks();
		const attack = attacks.find(a => a.id === attackId);
		if (!attack) {
			// eslint-disable-next-line no-console
			console.warn("[Combat] Attack not found:", attackId);
			return;
		}

		await this._pShowAttackModal(attack);
	}

	/**
	 * Show a full attack edit modal for a weapon - same fields as unarmed strike / manual attacks
	 * Changes are stored as overrides on the weapon item in inventory
	 */
	async _pShowWeaponAttackModal (weapon) {
		// Build the current attack stats from weapon data + any existing overrides
		// Handle both raw 5etools items (property) and normalized inventory items (properties)
		const props = weapon.property || weapon.properties || [];
		// Thrown (T) does NOT make a weapon ranged for ability purposes — a thrown melee
		// weapon uses STR/finesse unless its Special rule forces every attack to be thrown.
		const alwaysThrown = this._state.isWeaponAlwaysThrown?.(weapon);
		const isRanged = props.some(p => p === "A" || p.startsWith("A|")) || ["R", "RW"].includes((weapon.type || "").split("|")[0]) || weapon.isMelee === false || alwaysThrown;
		const hasFinesse = props.some(p => p === "F" || p.startsWith("F|"));

		// Get weapon's base stats with overrides
		const overrides = weapon.attackOverrides || {};
		// Derivation, not the raw entry — see `_pShowWeaponBonusModal`.
		const effBonuses = this._state.getEffectiveItemBonuses?.(weapon.id);
		const magicBonus = effBonuses
			? (effBonuses.totalAttackBonus || 0)
			: this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponAttack);
		const magicDmgBonus = effBonuses
			? (effBonuses.totalDamageBonus || 0)
			: this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponDamage);

		const rawDamageDie = this._state.getWeaponDamageDie(weapon);
		const rawDamageType = weapon.dmgType
			? Parser.dmgTypeToFull(weapon.dmgType).toLowerCase()
			: (weapon.damageType || (weapon.damage ? weapon.damage.split(" ").slice(1).join(" ").toLowerCase() : null) || "slashing");

		const attack = {
			name: overrides.name ?? weapon.name,
			attackBonus: overrides.attackBonus ?? (weapon.customAttackBonus || 0),
			damage: overrides.damage ?? rawDamageDie,
			damageType: overrides.damageType ?? rawDamageType,
			damageBonus: overrides.damageBonus ?? (weapon.customDamageBonus || 0),
			range: overrides.range ?? (weapon.range || ""),
			properties: overrides.properties ?? (props.map(p => this._formatProperty(p)) || []),
			isMelee: overrides.isMelee ?? !isRanged,
			abilityMod: overrides.abilityMod ?? (alwaysThrown ? (hasFinesse ? "finesse" : "str") : isRanged ? "dex" : (hasFinesse ? "finesse" : "str")),
		};

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `⚔️ Edit ${weapon.name}`,
			isMinHeight0: true,
		});

		modalInner.classList.add("charsheet__attack-modal");

		const content = e_({tag: "div", clazz: "charsheet__attack-form"});
		modalInner.append(content);

		// Info about magic item bonuses
		if (magicBonus > 0 || magicDmgBonus > 0) {
			content.append(e_({outer: `
				<div class="ve-small ve-muted mb-2 p-2 rounded" style="background: var(--cs-bg-surface, #1e293b);">
					<strong>Magic Item Bonuses (auto-applied):</strong> 
					${magicBonus > 0 ? `+${magicBonus} to hit` : ""}
					${magicBonus > 0 && magicDmgBonus > 0 ? ", " : ""}
					${magicDmgBonus > 0 ? `+${magicDmgBonus} damage` : ""}
				</div>
			`}));
		}

		// Main Info Section
		const mainSection = e_({outer: `
			<div class="charsheet__attack-section">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">📋</span>
					<span class="charsheet__attack-section-title">Basic Information</span>
				</div>
				<div class="charsheet__attack-field">
					<label class="charsheet__attack-label">Attack Name</label>
					<input type="text" class="charsheet__attack-input charsheet__attack-input--name" value="${attack.name}" placeholder="e.g., Longsword">
				</div>
				<div class="charsheet__attack-field-row">
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Type</label>
						<select class="charsheet__attack-select charsheet__attack-select--type">
							<option value="melee" ${attack.isMelee ? "selected" : ""}>⚔️ Melee</option>
							<option value="ranged" ${!attack.isMelee ? "selected" : ""}>🏹 Ranged</option>
						</select>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Ability</label>
						<select class="charsheet__attack-select charsheet__attack-select--ability">
							<option value="finesse" ${attack.abilityMod === "finesse" ? "selected" : ""}>Finesse (STR/DEX)</option>
							<option value="spellcasting" ${attack.abilityMod === "spellcasting" ? "selected" : ""}>Spellcasting (INT/WIS/CHA)</option>
							${Parser.ABIL_ABVS.map(a => `<option value="${a}" ${attack.abilityMod === a ? "selected" : ""}>${Parser.attAbvToFull(a)} (${a.toUpperCase()})</option>`).join("")}
						</select>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Range</label>
						<input type="text" class="charsheet__attack-input charsheet__attack-input--range" value="${attack.range || ""}" placeholder="5 ft. or 30/120 ft.">
					</div>
				</div>
			</div>
		`});
		content.append(mainSection);

		// Combat Stats Section
		const combatSection = e_({outer: `
			<div class="charsheet__attack-section">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">🎯</span>
					<span class="charsheet__attack-section-title">Combat Statistics</span>
				</div>
				<div class="charsheet__attack-field-row">
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Attack Bonus</label>
						<div class="charsheet__attack-number-input">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--minus" data-field="bonus">−</button>
							<input type="number" class="charsheet__attack-input charsheet__attack-input--bonus" value="${attack.attackBonus}">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--plus" data-field="bonus">+</button>
						</div>
						<div class="ve-small ve-muted">Custom bonus (${magicBonus > 0 ? `+${magicBonus} magic added auto` : "no magic bonus"})</div>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Damage Dice</label>
						<input type="text" class="charsheet__attack-input charsheet__attack-input--damage" value="${attack.damage}" placeholder="1d8, 2d6, etc.">
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Damage Type</label>
						<select class="charsheet__attack-select charsheet__attack-select--dmgtype">
							${["bludgeoning", "piercing", "slashing", "fire", "cold", "lightning", "thunder", "poison", "acid", "necrotic", "radiant", "force", "psychic"].map(t =>
		`<option value="${t}" ${attack.damageType === t ? "selected" : ""}>${this._getDamageTypeEmoji(t)} ${(/** @type {*} */ (t)).toTitleCase()}</option>`,
	).join("")}
						</select>
					</div>
					<div class="charsheet__attack-field">
						<label class="charsheet__attack-label">Damage Bonus</label>
						<div class="charsheet__attack-number-input">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--minus" data-field="dmgbonus">−</button>
							<input type="number" class="charsheet__attack-input charsheet__attack-input--dmgbonus" value="${attack.damageBonus}">
							<button class="charsheet__attack-number-btn charsheet__attack-number-btn--plus" data-field="dmgbonus">+</button>
						</div>
						<div class="ve-small ve-muted">Custom bonus (${magicDmgBonus > 0 ? `+${magicDmgBonus} magic added auto` : "no magic bonus"})</div>
					</div>
				</div>
			</div>
		`});
		content.append(combatSection);

		// Properties Section
		const hasMonkLevels2 = (this._state.getClassLevel("Monk") || 0) > 0;
		const propsSection = e_({outer: `
			<div class="charsheet__attack-section">
				<div class="charsheet__attack-section-header">
					<span class="charsheet__attack-section-icon">✨</span>
					<span class="charsheet__attack-section-title">Properties</span>
				</div>
				<div class="charsheet__attack-field">
					<label class="charsheet__attack-label">Weapon Properties</label>
					<input type="text" class="charsheet__attack-input charsheet__attack-input--properties" value="${(attack.properties || []).join(", ")}" placeholder="e.g., versatile, finesse, light, two-handed">
					<div class="charsheet__attack-properties-hint">Common: finesse, light, heavy, reach, thrown, two-handed, versatile</div>
				</div>
				${hasMonkLevels2 ? `
				<div class="charsheet__attack-field">
					<label class="charsheet__attack-label charsheet__attack-label--checkbox">
						<input type="checkbox" class="charsheet__attack-checkbox--monk-weapon" ${this._state.isMonkWeapon?.(weapon) ? "checked" : ""}>
						\u{1F94B} Monk Weapon
					</label>
				</div>
				` : ""}
			</div>
		`});
		content.append(propsSection);

		// Get form elements
		const nameInput = content.querySelector(".charsheet__attack-input--name");
		const typeSelect = content.querySelector(".charsheet__attack-select--type");
		const abilitySelect = content.querySelector(".charsheet__attack-select--ability");
		const rangeInput = content.querySelector(".charsheet__attack-input--range");
		const bonusInput = content.querySelector(".charsheet__attack-input--bonus");
		const damageInput = content.querySelector(".charsheet__attack-input--damage");
		const damageTypeSelect = content.querySelector(".charsheet__attack-select--dmgtype");
		const dmgBonusInput = content.querySelector(".charsheet__attack-input--dmgbonus");
		const propertiesInput = content.querySelector(".charsheet__attack-input--properties");

		// Number input +/- buttons
		content.querySelectorAll(".charsheet__attack-number-btn").forEach(btn => btn.addEventListener("click", () => {
			const field = btn.dataset.field;
			const input = field === "bonus" ? bonusInput : dmgBonusInput;
			const delta = btn.classList.contains("charsheet__attack-number-btn--plus") ? 1 : -1;
			input.value = parseInt(input.value || 0) + delta;
		}));

		// Footer buttons
		const footer = e_({outer: `
			<div class="charsheet__attack-footer">
				<button class="charsheet__attack-btn charsheet__attack-btn--reset" title="Reset to weapon defaults">🔄 Reset</button>
				<button class="charsheet__attack-btn charsheet__attack-btn--cancel">Cancel</button>
				<button class="charsheet__attack-btn charsheet__attack-btn--save">💾 Save Changes</button>
			</div>
		`});
		content.append(footer);

		// Reset button - clear all overrides
		footer.querySelector(".charsheet__attack-btn--reset").addEventListener("click", () => {
			delete weapon.attackOverrides;
			delete weapon.customAttackBonus;
			delete weapon.customDamageBonus;
			// Persist the clear onto the backing inventory item — `weapon` is a shallow
			// copy from getItems(), so deleting here alone would not survive save/reload.
			this._persistWeaponAttackOverrides(weapon.id, {
				attackOverrides: null,
				customAttackBonus: null,
				customDamageBonus: null,
			});
			this.renderAttacks();
			this._page._inventory?.render?.();
			this._page._saveCurrentCharacter?.();
			JqueryUtil.doToast({type: "success", content: `Reset ${weapon.name} to default stats.`});
			doClose(true);
		});

		footer.querySelector(".charsheet__attack-btn--cancel").addEventListener("click", () => doClose(false));
		footer.querySelector(".charsheet__attack-btn--save").addEventListener("click", () => {
			// Save overrides to the weapon item
			weapon.attackOverrides = {
				name: nameInput.value.trim(),
				isMelee: typeSelect.value === "melee",
				abilityMod: abilitySelect.value,
				range: rangeInput.value.trim(),
				damage: damageInput.value.trim(),
				damageType: damageTypeSelect.value,
				properties: propertiesInput.value.split(",").map(p => p.trim()).filter(Boolean),
			};
			// Also update legacy custom bonus fields for backward compatibility
			weapon.customAttackBonus = parseInt(bonusInput.value) || 0;
			weapon.customDamageBonus = parseInt(dmgBonusInput.value) || 0;

			// Persist the overrides onto the backing inventory item. `weapon` is a shallow
			// copy from getItems(), so without this the edits never reach _data.inventory
			// and are lost on save/reload (and unseen by the auto-attack read-sites).
			this._persistWeaponAttackOverrides(weapon.id, {
				attackOverrides: weapon.attackOverrides,
				customAttackBonus: weapon.customAttackBonus,
				customDamageBonus: weapon.customDamageBonus,
			});

			this.renderAttacks();
			this._page._inventory?.render?.();
			this._page._saveCurrentCharacter?.();

			JqueryUtil.doToast({type: "success", content: `Updated ${weapon.name}.`});
			doClose(true);
		});

		// Focus name field
		setTimeout(() => nameInput.focus(), 100);
	}

	/**
	 * Show a modal to edit weapon bonuses (attack bonus, damage bonus)
	 * This is for equipped weapons - we store custom bonuses on the inventory item
	 * @deprecated Use _pShowWeaponAttackModal instead for full editing
	 */
	async _pShowWeaponBonusModal (weapon) {
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `⚔️ Edit ${weapon.name} Bonuses`,
			isMinHeight0: true,
		});

		// Get current custom bonuses (these are player-added bonuses, separate from magic item bonuses)
		const customAttackBonus = weapon.customAttackBonus || 0;
		const customDamageBonus = weapon.customDamageBonus || 0;

		// Show the weapon's base stats and allow editing bonuses. Read the DERIVATION rather than
		// the raw entry, so applied upgrades are counted here too — reading `weapon.*` directly
		// told the player "none" for a weapon carrying three upgrades.
		const effBonuses = this._state.getEffectiveItemBonuses?.(weapon.id);
		const magicBonus = effBonuses
			? (effBonuses.totalAttackBonus || 0)
			: this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponAttack);
		const magicDmgBonus = effBonuses
			? (effBonuses.totalDamageBonus || 0)
			: this._parseBonus(weapon.bonusWeapon) + this._parseBonus(weapon.bonusWeaponDamage);

		const content = e_({outer: `
			<div class="charsheet__weapon-bonus-modal">
				<div class="ve-small ve-muted mb-3">
					Edit custom bonuses for this weapon. Magic item bonuses (${magicBonus > 0 ? `+${magicBonus}` : "none"}) are applied automatically.
				</div>
				
				<div class="charsheet__attack-section">
					<div class="charsheet__attack-section-header">
						<span class="charsheet__attack-section-icon">📋</span>
						<span class="charsheet__attack-section-title">Weapon Info</span>
					</div>
					<div class="ve-flex gap-3 mb-2">
						<div><strong>Damage:</strong> ${this._state.getWeaponDamageDie(weapon)} ${weapon.dmgType || ""}</div>
						${weapon.property?.length ? `<div><strong>Properties:</strong> ${weapon.property.map(p => this._formatProperty(p)).join(", ")}</div>` : ""}
					</div>
				</div>

				<div class="charsheet__attack-section">
					<div class="charsheet__attack-section-header">
						<span class="charsheet__attack-section-icon">🎯</span>
						<span class="charsheet__attack-section-title">Custom Bonuses</span>
					</div>
					<div class="charsheet__attack-field-row">
						<div class="charsheet__attack-field">
							<label class="charsheet__attack-label">Attack Bonus</label>
							<div class="charsheet__attack-number-input">
								<button class="charsheet__attack-number-btn charsheet__attack-number-btn--minus" data-field="attack">−</button>
								<input type="number" class="charsheet__attack-input charsheet__weapon-bonus-attack" value="${customAttackBonus}">
								<button class="charsheet__attack-number-btn charsheet__attack-number-btn--plus" data-field="attack">+</button>
							</div>
							<div class="ve-small ve-muted">Added to attack rolls</div>
						</div>
						<div class="charsheet__attack-field">
							<label class="charsheet__attack-label">Damage Bonus</label>
							<div class="charsheet__attack-number-input">
								<button class="charsheet__attack-number-btn charsheet__attack-number-btn--minus" data-field="damage">−</button>
								<input type="number" class="charsheet__attack-input charsheet__weapon-bonus-damage" value="${customDamageBonus}">
								<button class="charsheet__attack-number-btn charsheet__attack-number-btn--plus" data-field="damage">+</button>
							</div>
							<div class="ve-small ve-muted">Added to damage rolls</div>
						</div>
					</div>
				</div>
			</div>
		`});
		modalInner.append(content);

		// Number input buttons
		content.querySelectorAll(".charsheet__attack-number-btn").forEach(btn => btn.addEventListener("click", () => {
			const field = btn.dataset.field;
			const isMinus = btn.classList.contains("charsheet__attack-number-btn--minus");
			const input = field === "attack"
				? content.querySelector(".charsheet__weapon-bonus-attack")
				: content.querySelector(".charsheet__weapon-bonus-damage");
			const current = parseInt(input.value) || 0;
			input.value = current + (isMinus ? -1 : 1);
		}));

		// Buttons
		const buttons = e_({outer: `
			<div class="ve-flex-v-center ve-flex-h-right mt-3 gap-2">
				<button class="ve-btn ve-btn-default">Cancel</button>
				<button class="ve-btn ve-btn-primary">Save</button>
			</div>
		`});
		modalInner.append(buttons);

		buttons.querySelector(".ve-btn-default").addEventListener("click", () => doClose(false));
		buttons.querySelector(".ve-btn-primary").addEventListener("click", () => {
			// Save the custom bonuses to the weapon in inventory
			weapon.customAttackBonus = parseInt(content.querySelector(".charsheet__weapon-bonus-attack").value) || 0;
			weapon.customDamageBonus = parseInt(content.querySelector(".charsheet__weapon-bonus-damage").value) || 0;

			// Re-render attacks and save
			this.renderAttacks();
			this._page._inventory?.render?.();
			this._page._saveCurrentCharacter?.();

			JqueryUtil.doToast({type: "success", content: `Updated bonuses for ${weapon.name}.`});
			doClose(true);
		});
	}

	_removeAttack (attackId) {
		// If the weapon being removed/unequipped is the one a channeled-spell rider is armed
		// for, discard the rider so its "if it hits" indicator can't outlive the weapon.
		if (this._pendingSpellRider?.attackId === attackId) this._clearPendingSpellRider();

		// Check if it's a temporary attack
		const tempAttacks = this._state.getTemporaryAttacks?.() || [];
		const tempAttack = tempAttacks.find(a => a.id === attackId);
		if (tempAttack) {
			this._state.removeTemporaryAttack(attackId);
			this.renderAttacks();
			this._page.saveCharacter();
			JqueryUtil.doToast({type: "success", content: `Dismissed temporary attack: ${tempAttack.name}`});
			return;
		}

		// Check if it's an auto-generated attack from equipped weapon
		if (attackId?.startsWith?.("auto_")) {
			// Extract the weapon ID and unequip it
			const weaponId = attackId.substring(5);
			const invItem = this._state.getInventory().find(item => item.id === weaponId);
			if (invItem) {
				const weaponName = invItem.item?.name || invItem.name || "item";
				this._state.unequip(weaponId);
				this._page._inventory?.render?.();
				this.renderAttacks();
				this._page._saveCurrentCharacter?.();
				JqueryUtil.doToast({type: "success", content: `Unequipped ${weaponName}.`});
			}
			return;
		}

		this._state.removeAttack(attackId);
		this.renderAttacks();
		this._page.saveCharacter();
	}

	/**
	 * Resolve the concrete ability key (str/dex/…) used for an attack's to-hit roll,
	 * so the scoped attack type ("attack:melee:str") reflects reality. A "finesse"
	 * weapon resolves to the better of STR/DEX (mirrors `getWeaponAbilityMod`);
	 * "spellcasting" resolves to the best casting ability. Any explicit ability key or
	 * the melee/ranged default is returned as-is.
	 * @param {*} attack
	 * @param {boolean} isMelee
	 * @returns {string}
	 */
	_resolveAttackAbilityKey (attack, isMelee) {
		const key = attack?.abilityMod || (isMelee ? "str" : "dex");
		const abilityMod = (a) => this._state.getAbilityMod?.(a) ?? 0;
		if (key === "finesse") return abilityMod("str") >= abilityMod("dex") ? "str" : "dex";
		if (key === "finesseWis") return ["str", "dex", "wis"].reduce((best, a) => (abilityMod(a) > abilityMod(best) ? a : best), "str");
		if (key === "spellcasting") {
			return ["int", "wis", "cha"].reduce((best, a) => (abilityMod(a) > abilityMod(best) ? a : best), "int");
		}
		return key;
	}

	async _rollAttack (attackId, event, opts = {}) {
		const attacks = this._state.getAttacks();
		let attack = attacks.find(a => a.id === attackId);
		if (!attack && this._cachedAttacks?.length) {
			attack = this._cachedAttacks.find(a => a.id === attackId);
		}
		// Check temporary attacks
		if (!attack) {
			const tempAttacks = this._state.getTemporaryAttacks?.() || [];
			attack = tempAttacks.find(a => a.id === attackId);
		}
		// Check active-state-granted attacks (e.g. Bee Zodiac Form)
		if (!attack) {
			const stateAttacks = this._state.getActiveStateAttacks?.() || [];
			attack = stateAttacks.find(a => a.id === attackId);
		}
		if (!attack) return false;
		const summonedBenefits = this._state.getSummonedSpellWeaponAttackBenefits?.(attack);
		if (attack.sourceItem?._summonedSpell && !summonedBenefits) {
			JqueryUtil.doToast({type: "warning", content: "That summoned weapon is no longer in hand."});
			return false;
		}
		if (opts.thrown && (!summonedBenefits || !attack.isThrown)) return false;
		if (opts.thrown) attack = {...attack, isMelee: false, isRanged: true, isThrown: true};
		if (!this._canRollAttackActionAttack(attack)) {
			JqueryUtil.doToast({type: "warning", content: "No attacks remain in this Attack action."});
			return false;
		}

		// Active ammunition (Bug #3). The selected quiver ammo's bonuses ride BOTH
		// the attack and the damage roll, but ammo is consumed ONLY on the damage
		// roll — a to-hit roll never spends a round. "Regular" (no selection) adds
		// nothing here. (The old inline attack-time consume was removed so attacking
		// no longer spends ammo.)
		const selectedAmmo = this._getSelectedAmmoForWeapon(attack.sourceItem?.id);
		const ammoAttackBonus = selectedAmmo ? this._getAmmoAttackBonus(selectedAmmo) : 0;

		// Determine attack type for advantage/disadvantage matching.
		// Honor an explicit ranged flag first (active-state / spell attacks set isRanged:true
		// with a plain "60 ft." range that the heuristic below would otherwise read as melee).
		const classification = this._state.getAttackClassification?.(attack);
		const {isMelee} = classification || this._getAttackRollKind(attack);
		let abilityResolution = this._state.getWeaponAbilityResolution?.(attack) || {
			modifier: this._state.getWeaponAbilityMod(attack),
			ability: this._resolveAttackAbilityKey(attack, isMelee),
			source: null,
		};
		const abilityUsed = abilityResolution.ability;
		const attackType = `attack:${isMelee ? "melee" : "ranged"}:${abilityUsed}`;
		const isWeaponAttack = isStandardWeaponAttack(attack, classification);
		const conditionalProbe = this._state.aggregateModifiers?.(attackType, {isWeaponAttack}) || {};
		let appliedConditionalIds = new Set();
		let appliedConditionals = [];
		if (conditionalProbe.conditionalsAvailable?.length) {
			const picked = await this._page._pPickConditionalModifiers?.({
				rollLabel: attack.name || "Attack",
				conditionalsAvailable: conditionalProbe.conditionalsAvailable,
			});
			if (picked?.cancelled) return false;
			appliedConditionalIds = picked?.appliedConditionalIds || new Set();
			appliedConditionals = picked?.applied || [];
		}
		const conditionalAggregate = appliedConditionalIds.size
			? this._state.aggregateModifiers(attackType, {appliedConditionalIds, isWeaponAttack})
			: conditionalProbe;

		// Check for advantage/disadvantage from active states and conditions. The
		// hierarchical matcher in hasAdvantageFromStates already resolves a generic
		// "attack" effect from this specific query, so we must NOT also query a bare
		// "attack" — doing so would wrongly bubble a SPECIFIC effect (e.g. Reckless's
		// "attack:melee:str") onto every roll, granting advantage to ranged attacks.
		const pendingAttackStates = (this._state.getPendingAttackRiders?.() || [])
			.filter(rider => rider.qualifier !== "nextAttackAction" || !attack.isSpell);
		const advantageSources = pendingAttackStates.filter(rider => rider.advantage).map(rider => rider.source);
		if (this._pendingBattleMasterAttackAdvantage) advantageSources.push("Battle Master maneuver");
		if (this._shadowKnightDarkTarget && attack.isManifestShadowWeapon) advantageSources.push("Shadow Knight");
		if (summonedBenefits?.targetLightAdvantage && (
			opts.targetInDimLightOrDarkness ?? !!this._summonedWeaponDimTargets?.has(attack.sourceItem?.id)
		)) advantageSources.push("Dim light or darkness");
		const barbarian = this._getBrutalStrikeBarbarian();
		const resoluteWeaponDisadvantage = this._state.isStateTypeActive?.("resoluteStance") && !attack.isSpell;
		const sources = getD20Sources(this._state, attackType, {
			event,
			attack,
			aggregate: conditionalAggregate,
			advantage: advantageSources.length > 0,
			disadvantage: resoluteWeaponDisadvantage,
			explain: true,
		});
		const {stateAdvantage: hasAdvantage, stateDisadvantage: hasDisadvantage} = sources;
		const isBrutalRequested = opts.brutalStrike === true;
		const brutalDescriptor = isBrutalRequested && ["XPHB", "TGTT"].includes(barbarian?.source)
			? this._getBrutalStrikeReceipt()
			: null;
		const brutalUsed = brutalDescriptor && this._state.queryTurnReceipt(brutalDescriptor.key).used;
		const isBrutalEligible = isBrutalRequested
			&& opts.isOwnTurn !== false
			&& ["XPHB", "TGTT"].includes(barbarian?.source)
			&& barbarian.level >= 9
			&& !attack.isSpell
			&& !attack.isSpellAttack
			&& abilityUsed === "str"
			&& (this._state.isStateTypeActive?.("recklessAttack") || opts.activateRecklessOnCommit)
			&& !hasDisadvantage
			&& !brutalUsed;
		if (isBrutalRequested && !isBrutalEligible) {
			const reason = brutalUsed
				? "already used this turn"
				: hasDisadvantage
					? "a Disadvantage source is present"
					: "this attack does not qualify";
			JqueryUtil.doToast({type: "warning", content: `Brutal Strike unavailable: ${reason}. No attack rolled; Reckless Attack unchanged.`});
			return false;
		}
		let brutalReceipt = null;
		if (isBrutalEligible) {
			const accepted = await CharacterSheetModal.pGetUserBoolean({
				title: "Brutal Strike — forgo Advantage?",
				htmlDescription: `Only on your turn: use Reckless Attack but forgo <strong>all</strong> Advantage on this Strength-based attack, rolling one normal d20. If the attack misses, this turn's Brutal Strike is still spent. Attacks against you still have Advantage until your next turn.`,
				textYes: "My turn — use Brutal Strike",
				textNo: "Cancel attack",
			});
			if (accepted !== true) return false;
			const committed = this._state.commitTurnReceipt(brutalDescriptor);
			if (!committed.committed) {
				JqueryUtil.doToast({
					type: "warning",
					content: committed.reason === "alreadyUsed"
						? "Brutal Strike is already used this turn; no attack was rolled."
						: `Could not commit Brutal Strike (${committed.reason}); no attack was rolled.`,
				});
				return false;
			}
			brutalReceipt = committed.receipt;
			if (opts.activateRecklessOnCommit && !this._state.isStateTypeActive?.("recklessAttack")) {
				try {
					this._state.activateState("recklessAttack");
				} catch (error) {
					this._state.rollbackTurnReceipt(brutalReceipt);
					throw error;
				}
				if (!this._state.isStateTypeActive("recklessAttack")) {
					this._state.rollbackTurnReceipt(brutalReceipt);
					JqueryUtil.doToast({type: "danger", content: "Reckless Attack could not be activated; no Brutal Strike attack was rolled."});
					return false;
				}
			}
		}

		const attackBreakdown = this._state.getAttackBonusBreakdown?.(attack);
		abilityResolution = attackBreakdown?.abilityResolution
			|| this._state.getWeaponAbilityResolution?.(attack);
		const attackContributions = attackBreakdown?.passiveFeatureContributions || [];
		const externalItemContributions = attackBreakdown?.externalItemContributions || [];
		const conditionalAttackBonus = appliedConditionals.reduce((sum, conditional) => sum + (conditional.bonus || 0), 0);

		// Combat-tab-local contributors (e.g. Flanking) feed the SAME total via a
		// generic pre-roll hook so other positional/tactical modifiers can plug in.
		const localContribution = this._getCombatLocalAttackBonus({isMelee, attack});
		const localAttackBonus = localContribution.bonus || 0;

		// One-shot externally-supplied bonus (e.g. Guided Strike's +10). Generic: any caller
		// can add a labelled flat bonus to a single attack roll without it being a persistent
		// modifier/state. Surfaced in the roll title + breakdown so the player sees it.
		const extraBonus = (opts?.extraBonus && Number.isFinite(opts.extraBonus.value)) ? opts.extraBonus : null;
		const extraBonusValue = extraBonus ? extraBonus.value : 0;

		const totalBonus = (attackBreakdown?.total || 0) + conditionalAttackBonus + localAttackBonus + extraBonusValue + ammoAttackBonus;
		const exhaustionPenalty = this._state._getExhaustionD20Penalty?.() || 0;

		// A committed fresh attack roll discards any pending channeled-spell
		// on-hit rider that has not yet been consumed by a damage roll
		// (Booming/Green-Flame Blade timing: the on-hit damage must ride the SAME
		// attack's damage roll). Keep it armed while cancellable pre-roll prompts
		// are open; cancelling a conditional choice is not an attack.
		if (this._pendingSpellRider) this._clearPendingSpellRider();

		// Gestures are new Advantage/Disadvantage sources, not unconditional overrides.
		// Brutal Strike alone removes every Advantage source before the roll.
		let rollResult;
		try {
			const mode = brutalReceipt ? "normal" : CharacterSheetClassUtils.resolveD20Mode(sources);
			const preventAdvantage = !!brutalReceipt || sources.preventAdvantage || (hasAdvantage && hasDisadvantage);
			rollResult = this._page.rollD20({mode, isAttack: true, preventAdvantage});
		} catch (error) {
			if (brutalReceipt) this._state.rollbackTurnReceipt(brutalReceipt);
			throw error;
		}
		const attackHasAdvantage = rollResult.mode === "advantage";
		const attackHasDisadvantage = rollResult.mode === "disadvantage";
		const bladesongEnded = this._state.endBladesongForWeaponAttack(attack);
		this._pendingBrutalStrike = null;
		this._dismissPostAttackOffer();
		this._pendingBattleMasterAttackAdvantage = false;
		const bonusDice = rollAttackBonusDice(this._page, attackType, isWeaponAttack ? appliedConditionals : []);
		const flatRollModifier = totalBonus - exhaustionPenalty;
		const rollModifier = flatRollModifier + bonusDice.total;
		const total = rollResult.roll + rollModifier;
		for (const source of advantageSources) sources.modeSources?.push({effect: "advantage", source});
		if (resoluteWeaponDisadvantage) sources.modeSources?.push({effect: "disadvantage", source: "Resolute Stance"});
		if (brutalReceipt) sources.modeSources?.push({effect: "removeAdvantage", source: "Brutal Strike"});
		const localAdjustments = (localContribution.parts || []).map(({label, value}) => ({name: label, value}));
		if (extraBonusValue) localAdjustments.push({name: extraBonus.label, value: extraBonusValue});
		if (ammoAttackBonus) localAdjustments.push({name: selectedAmmo.name, value: ammoAttackBonus});
		const receipt = this._page.getAttackRollReceipt?.({
			attack,
			attackBreakdown,
			attackType,
			mode: rollResult.mode,
			modeSources: sources.modeSources,
			flatRollModifier,
			exhaustionPenalty,
			probe: conditionalProbe,
			appliedConditionalIds,
			appliedConditionals,
			bonusDice,
			localAdjustments,
		});

		// Check for crit/fumble
		const critRange = this._state.getCriticalRange?.({attack}) || 20;
		let resultClass = "";
		let resultNote = "";
		if (rollResult.roll >= critRange) {
			resultClass = "charsheet__dice-result-total--crit";
			resultNote = "Critical Hit!";
			if (!attack.isSpell && this._state.restoreBloodMaledictOnRiteCritical?.(attack.riteWeaponId || attack.id)) {
				this._page._renderResources?.();
				void this._page._saveCurrentCharacter?.();
			}
		} else if (rollResult.roll === 1) {
			resultClass = "charsheet__dice-result-total--fumble";
			resultNote = "Critical Miss!";
		}
		const conditionalNote = this._page._formatAppliedConditionalsNote?.(appliedConditionals, {asSelection: !!receipt?.explanation});
		if (conditionalNote) resultNote = resultNote ? `${resultNote}\n${conditionalNote}` : conditionalNote;

		// Build state effect label for display
		const gestureCancelled = hasAdvantage && hasDisadvantage;
		const stateEffectLabel = brutalReceipt
			? " (Brutal Strike: all Advantage forgone)"
			: gestureCancelled ? " (adv+disadv cancel)" : receipt?.explanation ? "" : this._getStateEffectLabel(hasAdvantage, hasDisadvantage);
		// Always-on prose riders ride the roll title so the player is reminded at the
		// moment the roll resolves (e.g. "ignores half cover" on a ranged coin attack).
		const riderNotes = this._state.getAttackRiderNotes?.(attack) || [];
		const riderLabel = riderNotes.length
			? ` <span class="ve-muted">(${riderNotes.map(r => `${r.icon} ${r.label}`).join(", ")})</span>`
			: "";
		const localLabel = localContribution.parts?.length
			? ` <span class="ve-muted">(${localContribution.parts.map(p => `${p.label} ${p.value >= 0 ? "+" : ""}${p.value}`).join(", ")})</span>`
			: "";
		const extraBonusLabel = extraBonus
			? ` <span class="ve-muted">(${extraBonus.label} ${extraBonusValue >= 0 ? "+" : ""}${extraBonusValue})</span>`
			: "";
		// Itemize each scoped named attack modifier (e.g. "Archery +2") so the player
		// sees exactly which feature contributed — and, crucially, that ranged-only
		// bonuses appear on ranged rolls but not melee.
		const featureModLabel = attackContributions.length
			? ` <span class="ve-muted">(${attackContributions.map(c => `${c.name} ${c.value >= 0 ? "+" : ""}${c.value}`).join(", ")})</span>`
			: "";
		const externalItemLabel = externalItemContributions.length
			? ` <span class="ve-muted">(${externalItemContributions.map(c => `${c.name} ${c.value >= 0 ? "+" : ""}${c.value}`).join(", ")})</span>`
			: "";
		const substitutionLabel = abilityResolution?.source
			? ` <span class="ve-muted">(${CharacterSheetClassUtils.escapeHtml(abilityResolution.attribution || `${String(abilityResolution.ability).toUpperCase()} via ${abilityResolution.source}`)})</span>`
			: "";
		// Itemize the active ammunition's to-hit bonus explicitly (the user asked for
		// attack bonuses to be broken out) — e.g. "(Healing Arrow +1)".
		const ammoLabel = (selectedAmmo && ammoAttackBonus)
			? ` <span class="ve-muted">(${selectedAmmo.name} ${ammoAttackBonus >= 0 ? "+" : ""}${ammoAttackBonus})</span>`
			: "";
		const exhaustionStr = exhaustionPenalty > 0 ? ` - ${exhaustionPenalty} (exhaustion)` : "";

		// Show result
		const modeLabel = this._page.getModeLabel(rollResult.mode);
		const diceBonusStr = bonusDice.breakdownStr ? ` ${bonusDice.breakdownStr}` : "";
		const rollBreakdown = `${this._page.formatD20Breakdown(rollResult, totalBonus, exhaustionStr)}${diceBonusStr}`;
		void this._page.pAnimateD20?.(rollResult);
		const resultEl = this._page.showDiceResult({
			title: `${attack.name} Attack${modeLabel}${stateEffectLabel}${substitutionLabel}${localLabel}${extraBonusLabel}${featureModLabel}${externalItemLabel}${ammoLabel}${riderLabel}`,
			roll: rollResult.roll,
			modifier: rollModifier,
			total,
			resultClass,
			resultNote: resultNote,
			subtitle: rollBreakdown,
			...receipt,
		});
		const rollFollowup = CharacterSheetModal.buildRollFollowup({
			label: `${attack.name} Attack`,
			total,
			naturalRoll: rollResult.roll,
			breakdown: rollBreakdown,
			outcome: resultNote,
		});

		// (R26 #8) Non-blocking post-roll Guided Strike offer. FLAG (overlap #9 roll
		// pipeline): single insertion point on the shared `_rollAttack` result path —
		// attaches an "Apply Guided Strike (+10)" affordance to the dice toast above so
		// the player adds +10 to THIS roll after seeing it (never a fresh random roll).
		// `isGuidedStrikeApplication` guards against offering on a roll that already
		// baked in the bonus via `extraBonus`.
		this._page._offerGuidedStrikePostAttack?.({
			resultEl,
			total,
			isGuidedStrikeApplication: extraBonus?.label === "Guided Strike",
		});

		const attackRollId = (this._attackRollSequence || 0) + 1;
		this._attackRollSequence = attackRollId;
		if (this._pendingBattleMasterDamage) {
			if (this._pendingBattleMasterDamage.rollId == null) {
				this._pendingBattleMasterDamage.rollId = attackRollId;
				this._battleMasterManeuverRollId = attackRollId;
			} else if (this._pendingBattleMasterDamage.rollId !== attackRollId) this._pendingBattleMasterDamage = null;
		}
		this._lastAttackContext = {
			attackId,
			rollId: attackRollId,
			mode: rollResult.mode || "normal",
			hasAdvantage: attackHasAdvantage,
			hasDisadvantage: attackHasDisadvantage,
			total,
		};
		if (brutalReceipt) void this._page._saveCurrentCharacter?.();
		this._recordAttackForTurn(attack);
		if (this._state.isStateTypeActive?.("awakenedAstralSelf")) this.renderAttacks();

		// Auto-refresh SA section to show updated advantage status
		this._renderSneakAttackToggle?.();

		// Auto-enable SA when conditions are met after attack
		const sneakAttackInfo = this._state.getFeatureCalculations?.()?.sneakAttack;
		if (sneakAttackInfo && !this._sneakAttackEnabled && this._isSneakAttackAvailableThisTurn()) {
			// A state may licence Sneak Attack without the usual trigger (e.g. the
			// Belly Dancer's Dance of the Country, in melee) — see
			// `canSneakAttackWithoutAdvantage`.
			const stateLicence = !attackHasDisadvantage
				&& this._state.canSneakAttackWithoutAdvantage?.({isMelee: attack?.isMelee !== false && !attack?.isRanged});
			const triggerMet = attackHasAdvantage || this._sneakAttackHasAdjacentAlly || stateLicence;
			if (triggerMet && this._isSneakAttackWeaponEligible(attack)) {
				this._sneakAttackEnabled = true;
				this._renderSneakAttackToggle?.();
				JqueryUtil.doToast({type: "success", content: `Sneak Attack auto-enabled (${sneakAttackInfo.dice}). Disable before damage roll if unwanted.`});
			}
		}

		const activeStateDamageRiders = pendingAttackStates
			.map(rider => ({
				name: rider.source,
				dice: rider.damageDice,
				damageType: rider.damageType,
			}))
			.filter(rider => rider.dice);
		if (activeStateDamageRiders.length) {
			this._pendingActiveStateDamageRiders = {
				attackId,
				rollId: attackRollId,
				riders: activeStateDamageRiders,
			};
		}
		this._state.consumePendingAttackRiders?.({stateIds: pendingAttackStates.map(rider => rider.stateId)});

		// Consume "next attack only" states (e.g. Steady Aim or Laughing Lunge).
		this._consumeOnAttackStates();

		// Roll-changing interventions resolve before dependent hit/crit decisions;
		// independent optional choices wait in the per-roll offer until explicitly opened.
		const postCtx = {
			attack,
			attackId,
			isMelee,
			isRanged: !isMelee,
			hasAdvantage: attackHasAdvantage,
			hasDisadvantage: attackHasDisadvantage,
			rollResult,
			total,
			totalBonus,
			flatRollModifier,
			rollModifier,
			bonusDice,
			rollFollowup,
			isCrit: rollResult.roll >= critRange,
			isNat20: rollResult.roll === 20,
			isFumble: rollResult.roll === 1,
		};
		await this._runPostAttackHooks(postCtx, {blocking: true});
		if (brutalReceipt && !postCtx.isFumble) {
			this._pendingBrutalStrike = {
				state: this._state,
				data: this._state._data,
				characterId: this._state.getId(),
				turnId: this._state.queryTurnReceipt(brutalReceipt.key).turnId,
				attackId,
				rollId: attackRollId,
				isCrit: postCtx.isCrit,
				damageDice: this._state.getFeatureCalculations().brutalStrikeDamage,
				barbarianLevel: barbarian.level,
				rollFollowup: postCtx.rollFollowup,
			};
		}
		// Material Penetration is a deferred, toast-attached prompt. Read the live context when
		// the player clicks it so a preceding fortune intervention cannot leave a stale total.
		this._offerPenetratingBlow({
			resultEl,
			attack,
			getRollContext: () => ({total: postCtx.total, rollFollowup: postCtx.rollFollowup}),
		});
		this._stagePostAttackOffers(postCtx);
		void this._runPostAttackHooks(postCtx, {blocking: false, deferred: false}).catch(e => {
			// eslint-disable-next-line no-console
			console.error("[CharSheet Combat] post-attack hook error", e);
		});
		if (bladesongEnded) {
			this._page._renderCharacter();
			this._page._saveCurrentCharacter();
		}
		if (opts.thrown && this._state.releaseSummonedSpellWeapon(attack.sourceItem.id)) {
			this._pendingSummonedWeaponThrow = {
				attackId,
				attack,
				itemId: attack.sourceItem.id,
				castId: attack.sourceItem._summonedSpell.castId,
				turnId: this._state.queryTurnReceipt("summoned-weapon-throw").turnId,
			};
			this.renderAttacks();
			this._page._inventory?.render?.();
			this._page._playMode?._renderActionsHub?.();
			this._page.saveCharacter?.();
		}
		return true;
	}

	/**
	 * Roll a weapon attack "recklessly": ensure the persistent `recklessAttack` active
	 * state is on, then roll through the normal `_rollAttack` path so the state's
	 * advantage (scoped to qualifying Strength attacks) resolves via the standard
	 * advantage/disadvantage pipeline and still cancels with any disadvantage — we
	 * never force raw advantage. The state is left ON (Reckless Attack lasts until the
	 * character's next turn), matching the existing quick-toggle behaviour.
	 * @param {string} attackId
	 * @param {*} event
	 * @returns {Promise<boolean>}
	 */
	async _rollRecklessAttack (attackId, event, opts = {}) {
		// Validate the attack first so we never flip the state on without a roll.
		const attack = this._findAttackById?.(attackId);
		if (!attack) return this._rollAttack(attackId, event);

		// Ordinary Reckless needs its state before resolving Advantage. Brutal
		// Strike activates it only after eligibility and the player's choice.
		const didActivate = !this._state.isStateTypeActive?.("recklessAttack");
		if (opts.isOwnTurn === false && !opts.brutalStrike) return this._rollAttack(attackId, event, opts);
		if (didActivate && !opts.brutalStrike) this._state.activateState?.("recklessAttack");

		let didRoll;
		try {
			didRoll = await this._rollAttack(attackId, event, {
				...opts,
				activateRecklessOnCommit: opts.brutalStrike === true && didActivate,
			});
		} catch (e) {
			if (didActivate && this._state.isStateTypeActive?.("recklessAttack")) this._state.deactivateState?.("recklessAttack", {reason: "cancelled attack"});
			throw e;
		}
		if (didRoll === false) {
			if (didActivate && this._state.isStateTypeActive?.("recklessAttack")) this._state.deactivateState?.("recklessAttack", {reason: "cancelled attack"});
			return false;
		}

		if (didActivate) {
			this.renderCombatStates?.();
			this.renderCombatEffects?.();
			this.renderCombatDefenses?.();
			this._page?._renderActiveStates?.();
			this._page?._saveCurrentCharacter?.();
			this._updateQuickButtonStates?.();
		}
		return didRoll;
	}

	_getBrutalStrikeBarbarian () {
		return (this._state.getClasses?.() || []).find(cls => cls.name === "Barbarian") || null;
	}

	_getBrutalStrikeReceipt () {
		const classSource = this._getBrutalStrikeBarbarian()?.source;
		const sourceUid = "Brutal Strike|Barbarian|XPHB|9";
		return {
			key: `${sourceUid}:Barbarian|${classSource}:attack`,
			ownerUid: `Barbarian|${classSource}`,
			sourceUid,
			actionUid: "attack",
		};
	}

	_getPendingBrutalStrikeForAttack (attackId) {
		const pending = this._pendingBrutalStrike;
		if (!pending) return null;
		const receipt = this._state.queryTurnReceipt?.(this._getBrutalStrikeReceipt().key);
		if (pending.state !== this._state
			|| pending.data !== this._state._data
			|| pending.characterId !== this._state.getId?.()
			|| pending.turnId !== receipt?.turnId
			|| !receipt?.used
			|| pending.attackId !== attackId
			|| pending.rollId !== this._lastAttackContext?.rollId
			|| pending.attackId !== this._lastAttackContext?.attackId) {
			this._pendingBrutalStrike = null;
			return null;
		}
		return pending;
	}

	async _pChooseBrutalStrikeOutcome (pending) {
		const didHit = await CharacterSheetModal.pGetUserBoolean({
			title: "Brutal Strike — did this attack hit?",
			htmlDescription: "Confirm the hit before rolling Brutal Strike damage or choosing target effects. A miss spends this turn's Brutal Strike but adds no damage.",
			textYes: "Hit — apply Brutal Strike",
			textNo: "Miss — no extra damage",
			rollFollowup: pending.rollFollowup,
		});
		if (didHit === false) {
			this._pendingBrutalStrike = null;
			return null;
		}
		if (didHit !== true) return false;
		const target = (await InputUiUtil.pGetUserString({
			title: "Brutal Strike — target name (display only)",
		}))?.trim();
		if (!target) {
			JqueryUtil.doToast({type: "warning", content: "Name the target to resolve Brutal Strike; no enemy state is stored."});
			return false;
		}
		const walkSpeed = this._state.getWalkSpeed();
		const options = [
			["Forceful Blow", `pushed 15 feet straight away from you; you may move up to ${Math.floor(walkSpeed / 2)} feet (half your current ${walkSpeed}-foot Speed) straight toward it without provoking Opportunity Attacks (move manually)`],
			["Hamstring Blow", "Speed reduced by 15 feet until the start of your next turn; only the most recent Hamstring Blow applies"],
		];
		if (pending.barbarianLevel >= 13) {
			options.push(
				["Staggering Blow", "Disadvantage on its next saving throw; can't make Opportunity Attacks until the start of your next turn"],
				["Sundering Blow", "before the start of your next turn, the next attack roll made by another creature against it gains +5; at most one Sundering Blow bonus per attack roll"],
			);
		}
		const selected = [];
		for (let index = 0; index < (pending.barbarianLevel >= 17 ? 2 : 1); index++) {
			const available = options.filter(([name]) => !selected.some(([chosen]) => chosen === name));
			const choice = await CharacterSheetModal.pGetUserEnum({
				title: `Brutal Strike — effect ${index + 1}`,
				values: available.map(([name]) => name),
				isResolveItem: false,
				rollFollowup: pending.rollFollowup,
			});
			if (!Number.isInteger(choice) || choice < 0 || choice >= available.length) return false;
			selected.push(available[choice]);
		}
		return {
			target,
			text: `Brutal Strike on ${target}: ${selected.map(([name, effect]) => `${name} — ${target} ${effect}`).join("; ")}. Resolve on the target manually; no enemy stats were changed.`,
		};
	}

	/**
	 * Determine whether the character has a rollable flat spell-attack bonus for a
	 * `d20 + bonus` quick roll, and what numeric bonus to use. Mirrors the badge
	 * display logic in `renderCombatSpells` so the affordance and the roll agree.
	 *
	 * @returns {{bonus: (number|null), varies: boolean, gambler: boolean}}
	 *   - `bonus`: the flat spell-attack bonus to roll (null when not rollable).
	 *   - `varies`: true for multiclass casters whose classes disagree (no single
	 *     value to roll — caller should roll from the specific spell/attack entry).
	 *   - `gambler`: true when spell attacks use a dice formula (Gambler) rather
	 *     than a flat bonus, so a `d20 + bonus` quick roll does not apply.
	 */
	_getSpellAttackRollInfo () {
		const calcs = this._state.getFeatureCalculations?.();
		if (calcs?.hasGamblerSpellcasting) return {bonus: null, varies: false, gambler: true};

		const breakdown = this._state.getSpellcastingClassBreakdown?.() || [];
		if (breakdown.length) {
			// Gambler cards carry a dice formula rather than a flat bonus — exclude them.
			const numeric = breakdown
				.filter(c => !(c.isRolledPrepared && calcs?.gamblerSpellAttackFormula))
				.map(c => c.attackBonus)
				.filter(v => Number.isFinite(v));
			const distinct = [...new Set(numeric)];
			if (distinct.length === 1) return {bonus: distinct[0], varies: false, gambler: false};
			if (distinct.length > 1) return {bonus: null, varies: true, gambler: false};
			return {bonus: null, varies: false, gambler: true};
		}

		const bonus = this._state.getSpellAttackBonus?.();
		return {bonus: Number.isFinite(bonus) ? bonus : null, varies: false, gambler: false};
	}

	/**
	 * Quick spell-attack roll triggered from the Combat-tab "Spell Attack" badge.
	 * Mirrors `_rollAttack`'s roll path (advantage/disadvantage from active states +
	 * shift/ctrl keys, crit/fumble notes, shared dice animation + toast) but uses the
	 * character's spell attack bonus instead of a weapon's.
	 * @param {*} event - The triggering click/keyboard event (for shift/ctrl modifiers).
	 */
	async _rollSpellAttack (event) {
		const info = this._getSpellAttackRollInfo();
		if (info.gambler) {
			JqueryUtil?.doToast?.({type: "info", content: "Spell attacks use a dice formula — roll it from the spell entry."});
			return;
		}
		if (info.varies) {
			JqueryUtil?.doToast?.({type: "info", content: "Spell attack bonus varies by class — roll from the specific spell or attack."});
			return;
		}
		if (info.bonus == null) return;

		// Advantage/disadvantage from active states/conditions. Query ONLY the specific
		// "attack:spell" type: the hierarchical matcher already resolves a genuinely
		// generic "attack" effect (e.g. Bless) from this query, so we must NOT also
		// query a bare "attack" — that would wrongly bubble a SPECIFIC effect (e.g.
		// Reckless Attack's "attack:melee:str") onto spell-attack rolls.
		const probe = this._state.aggregateModifiers?.("attack:spell");
		const picked = probe?.conditionalsAvailable?.length
			? await this._page._pPickConditionalModifiers({rollLabel: "Spell Attack", conditionalsAvailable: probe.conditionalsAvailable})
			: null;
		if (picked?.cancelled) return;
		const {mode, stateAdvantage, stateDisadvantage, conditionalBonus, penalty: exhaustionPenalty} = getSpellAttackRoll(this._state, event, probe, picked);

		// Numeric "+N to attacks" bonuses from active states (generic + spell-specific).
		const stateAttackBonus = (this._state.getBonusFromStates?.("attack") || 0)
			+ (this._state.getBonusFromStates?.("attack:spell") || 0);
		const totalBonus = info.bonus + stateAttackBonus + conditionalBonus;

		// Spell attacks ARE attacks: pass isAttack so the Thelemar Nat1/Nat20 ±5
		// check/save rule does not leak into the breakdown.
		const rollResult = this._page.rollD20({mode, isAttack: true});
		const stateDice = this._page._rollStateDiceBonuses?.("attack:spell") || null;
		const stateDiceTotal = stateDice?.total || 0;
		const rollModifier = totalBonus - exhaustionPenalty + stateDiceTotal;
		const total = rollResult.roll + rollModifier;

		// "spell" kind: Champion Improved/Superior Critical never expands the crit
		// range for spell attacks (RAW text is weapon/Unarmed Strike only) — see
		// `getCriticalRange(kind)`.
		const critRange = this._state.getCriticalRange?.({kind: "spell"}) || 20;
		let resultClass = "";
		let resultNote = "";
		if (rollResult.roll >= critRange) {
			resultClass = "charsheet__dice-result-total--crit";
			resultNote = "Critical Hit!";
		} else if (rollResult.roll === 1) {
			resultClass = "charsheet__dice-result-total--fumble";
			resultNote = "Critical Miss!";
		}

		const stateEffectLabel = this._getStateEffectLabel(stateAdvantage, stateDisadvantage);
		const modeLabel = this._page.getModeLabel(rollResult.mode);
		const exhaustionStr = exhaustionPenalty > 0 ? ` - ${exhaustionPenalty} (exhaustion)` : "";
		const diceBonusStr = stateDice?.breakdownStr ? ` ${stateDice.breakdownStr}` : "";
		void this._page.pAnimateD20?.(rollResult);
		this._page.showDiceResult({
			title: `Spell Attack${modeLabel}${stateEffectLabel}`,
			roll: rollResult.roll,
			modifier: rollModifier,
			total,
			resultClass,
			resultNote,
			subtitle: `${this._page.formatD20Breakdown(rollResult, totalBonus, exhaustionStr)}${diceBonusStr}`,
		});
	}

	/**
	 * Toggle the interactive quick-roll affordance on the Combat-tab spell-attack
	 * badge. Adds button semantics + a roll hint when a flat `d20 + bonus` roll is
	 * available; removes them (and restores plain-badge semantics) otherwise.
	 * @param {HTMLElement|null} el - The `#charsheet-combat-spell-attack` element.
	 */
	_applySpellAttackRollAffordance (el) {
		if (!el) return;
		const info = this._getSpellAttackRollInfo();
		const isRollable = info.bonus != null;
		el.classList.toggle("charsheet__spell-attack--clickable", isRollable);
		if (isRollable) {
			el.setAttribute("role", "button");
			el.setAttribute("tabindex", "0");
			el.style.cursor = "pointer";
			// Preserve any multiclass breakdown title while signalling the roll action.
			const baseTitle = el.title && !el.title.includes("Roll spell attack") ? `${el.title} • ` : "";
			el.title = `${baseTitle}Roll spell attack (Shift = Advantage, Ctrl = Disadvantage)`;
		} else {
			el.classList.remove("charsheet__spell-attack--clickable");
			el.removeAttribute("role");
			el.removeAttribute("tabindex");
			el.style.cursor = "";
		}
	}

	/**
	 * Attach a "Penetrating Blow?" affordance to an attack's dice toast when the weapon
	 * has a material Penetration rating.
	 *
	 * @param {object} opts
	 * @param {HTMLElement|null} opts.resultEl The dice-result toast.
	 * @param {object} opts.attack
	 * @param {number} [opts.total] Fallback attack total for direct callers.
	 * @param {object} [opts.rollFollowup] Fallback roll context for direct callers.
	 * @param {() => {total:number, rollFollowup:object}} [opts.getRollContext] Reads the latest
	 *        total/context if another post-roll feature revised the attack.
	 * @returns {boolean} Whether an offer was attached.
	 */
	_offerPenetratingBlow ({resultEl = null, attack = null, total = 0, rollFollowup = null, getRollContext = null} = {}) {
		if (!resultEl) return false;
		if (typeof document === "undefined" || !document.body?.contains(resultEl)) return false;
		if (resultEl.__penetrationOffered) return false;
		const pen = this._getAttackPenetration(attack);
		if (!pen) return false;
		resultEl.__penetrationOffered = true;

		const offer = e_({outer: `
			<div class="charsheet__dice-result-gs">
				<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__penetration-btn" title="If this missed by ${pen} or less, the attack penetrates.">\uD83E\uDE93 Missed? Penetration ${pen}</button>
			</div>
		`});
		const btn = offer.querySelector(".charsheet__penetration-btn");
		btn.addEventListener("click", async () => {
			const currentRoll = getRollContext?.() || {total, rollFollowup};
			const margin = await CharacterSheetModal.pGetUserNumber({
				inputMode: "numeric",
				title: "Penetrating Blow",
				default: 1,
				min: 1,
				int: true,
				rollFollowup: currentRoll.rollFollowup,
			});
			if (margin == null) return;
			const ignoresMagicalAc = attack?.isShieldBash ? attack.penetrationIgnoresMagicalAc
				: this._state.getEffectiveItemBonuses(attack?.sourceItem?.id)?.penetrationIgnoresMagicalAc;
			const isMagicalAc = margin <= pen && !ignoresMagicalAc
				? await CharacterSheetModal.pGetUserBoolean({
					title: "Was the target's Armor Class magical?",
					textYes: "Magical",
					textNo: "Nonmagical",
					rollFollowup: currentRoll.rollFollowup,
				})
				: false;
			if (isMagicalAc == null) return;
			const isPenetrating = margin <= pen && !isMagicalAc;
			const damage = isPenetrating ? Math.max(0, this._state.getAttackAbilityBreakdown(attack).total) : 0;
			JqueryUtil.doToast(/** @type {*} */ ({
				type: isPenetrating ? "success" : "info",
				content: isPenetrating
					? `Penetrating Blow: ${damage} piercing damage. The attack still misses; no on-hit effects apply.`
					: isMagicalAc ? "No penetration against magical Armor Class."
						: `Missed by ${margin}, beyond Penetration ${pen}. No penetration.`,
			}));
			offer.remove();
		});

		resultEl.appendChild(offer);
		this._page._scheduleDiceResultDismiss?.(resultEl, 15000);
		return true;
	}

	// =========================================================================
	// Generic post-attack hook pipeline (#7). Each hook is {id, predicate, handler}.
	// `predicate(ctx)` is a cheap sync gate; `handler(ctx)` may show a modal or
	// spend a resource. `deferred` hooks only run when the player opens their
	// individually labelled option in the shared, non-blocking offer.
	// =========================================================================

	/**
	 * @returns {Array<{id: string, label?: string, blocking?: boolean, deferred?: boolean, predicate: (ctx: *) => boolean, handler: (ctx: *) => Promise<*>}>}
	 */
	_getPostAttackHooks () {
		return [
			{
				// Resolve roll-changing fortune features first so every later hit/crit/fumble
				// predicate and prompt sees the revised roll rather than the discarded one.
				id: "fortuneIntervention",
				blocking: true,
				predicate: (ctx) => (this._state.getD20InterventionOffers?.({
					naturalRoll: ctx.rollResult?.roll,
					effectiveRoll: ctx.rollResult?.roll,
					isAdvantage: ctx.hasAdvantage && !ctx.hasDisadvantage,
					rollType: "attack",
				}) || []).length > 0,
				handler: (ctx) => this._pOfferFortuneIntervention(ctx),
			},
			{
				id: "triggeredFeatCriticalHit",
				label: "Critical-hit feat die",
				deferred: true,
				predicate: (ctx) => ctx.isCrit
					&& (this._state.getTriggeredFeatDieOptions?.("criticalHit", {isCriticalHit: true, attack: ctx.attack}) || []).length > 0,
				handler: (ctx) => this._pApplyTriggeredFeatCriticalHit(ctx),
			},
			{
				id: "arcaneShot",
				label: "Arcane Shot",
				deferred: true,
				predicate: (ctx) => ctx.isRanged
					&& this._state.hasArcaneShot?.()
					&& (this._state.getArcaneShotRemaining?.() || 0) > 0
					&& (this._state.getKnownArcaneShots?.()?.length || 0) > 0
					&& this._isArcaneArcherWeapon(ctx.attack),
				handler: (ctx) => this._pPickArcaneShot(ctx),
			},
			{
				// Crit / nat-20 weapon riders (e.g. Rapier of Life Stealing → extra
				// necrotic + temp HP on a natural 20). Generic + data-driven via
				// `getCritWeaponRiders`; the offer is non-blocking and never alters the
				// already-resolved attack roll. Reusable for any crit-triggered weapon
				// effect (append-friendly for future combat-method crit riders).
				id: "critWeaponRider",
				label: "Critical weapon effect",
				deferred: true,
				predicate: (ctx) => !ctx.attack?.isSpell
					&& (this._state.getCritWeaponRiders?.(ctx.attack) || [])
						.some(r => (r.trigger === "nat20" ? ctx.isNat20 : ctx.isCrit)),
				handler: (ctx) => this._pOfferCritWeaponRiders(ctx),
			},
			{
				// EFA Battle Smith Arcane Jolt. The cheap gate proves exact feature
				// ownership, remaining uses, the shared once-per-turn receipt, and a
				// live canonically-classified magic-weapon source. The handler then asks
				// whether the attack actually hit before opening the shared Page flow.
				id: "efaArcaneJolt",
				label: "Arcane Jolt",
				deferred: true,
				predicate: (ctx) => !ctx.isFumble
					&& this._state.canOfferEfaArcaneJoltForAttack?.(ctx.attack) === true,
				handler: (ctx) => this._pOfferEfaArcaneJolt(ctx),
			},
			{
				// Illrigger Baleful Interdict: on a weapon-attack hit, once per turn, offer
				// to place a seal (no action). Non-blocking and purely additive — it never
				// alters the attack/damage math. Spell attacks are excluded (weapon only).
				id: "balefulInterdict",
				label: "Baleful Interdict",
				deferred: true,
				predicate: (ctx) => !ctx.attack?.isSpell
					&& this._state.hasBalefulInterdict?.()
					&& this._state.canPlaceSealThisTurn?.()
					&& (this._state.getSealsAvailable?.() || 0) > 0,
				handler: (ctx) => this._pPlaceBalefulInterdictSeal(ctx),
			},
			{
				// XPHB Champion Fighter L3 — Remarkable Athlete: immediately after scoring a
				// critical hit with a weapon or Unarmed Strike attack, you may move up to
				// half your Speed without provoking Opportunity Attacks. This hook only ever
				// runs from the weapon-attack roller (`_rollAttack`, which also covers Unarmed
				// Strike attacks), so `!ctx.attack?.isSpell` is a defensive, RAW-faithful
				// guard rather than a functional necessity today. Purely a reminder/toast —
				// the sheet does not track battle-map positioning, so it surfaces the
				// computed half-Speed distance rather than mutating movement state.
				id: "championRemarkableAthleteMove",
				predicate: (ctx) => ctx.isCrit
					&& !ctx.attack?.isSpell
					&& !!this._state.getFeatureCalculations?.().hasRemarkableAthlete,
				handler: (ctx) => this._pShowRemarkableAthleteMoveReminder(ctx),
			},
			{
				// Generic, data-driven on-hit rider options. Any class/subclass can declare
				// `getFeatureCalculations().attackOnHitOptions` entries scoped to an attack's
				// `sourceFeature` (or unscoped for every weapon attack); each surfaces as an
				// opt-in offer after the attack lands. Nothing is auto-applied: whether the
				// attack actually hit, and whether the player WANTS the rider, are facts the
				// sheet cannot know. Powers Chained Fury's grapple / shove / restrain /
				// reposition riders.
				id: "featureOnHitOptions",
				label: "On-hit effect",
				deferred: true,
				predicate: (ctx) => !ctx.attack?.isSpell
					&& !ctx.isFumble
					&& this._getEligibleOnHitOptions(ctx.attack).length > 0,
				handler: (ctx) => this._pOfferFeatureOnHitOptions(ctx),
			},
			{
				id: "shadowKnightTriggers",
				label: "Shadow weapon effects",
				deferred: true,
				predicate: (ctx) => (!!ctx.attack?.isShadowWeapon || !!ctx.attack?.countsAsShadowWeapon)
					&& !!this._state.getFeatureCalculations?.().hasShadowKnight,
				handler: (ctx) => this._pHandleShadowKnightHit(ctx),
			},
			{
				// Material degradation (Stone and Flint, Obsidian, Ordinary Glass, …).
				// Data-driven off the material's authored `degradation` block, so no
				// material is named here. Never auto-applied: whether the fumble actually
				// chipped the blade — and, for Ordinary Glass, whether that critical hit
				// landed at all — is the table's call.
				id: "materialDegradation",
				label: "Material degradation",
				deferred: true,
				predicate: (ctx) => !ctx.attack?.isSpell
					&& this._getDegradationCandidates(ctx).length > 0,
				handler: (ctx) => this._pOfferMaterialDegradation(ctx),
			},
			{
				// Material instability backlash (Vitriol Crystal, Stormprism, …). The sibling
				// of degradation: that one hurts the ITEM, this one hurts the CARRIER. Also
				// data-driven off an authored block, also only ever offered.
				id: "materialInstability",
				label: "Material instability",
				deferred: true,
				predicate: (ctx) => !ctx.attack?.isSpell
					&& this._getInstabilityCandidates(ctx).length > 0,
				handler: (ctx) => this._pOfferMaterialInstability(ctx),
			},
			{
				// Quiverium-family stored energy: "once per turn, when the wearer hits a
				// creature with a melee attack, they can release the stored energy". Offered,
				// never auto-spent — a full store is worth saving for the right blow.
				id: "materialEnergyRelease",
				label: "Release stored energy",
				deferred: true,
				predicate: (ctx) => ctx.isMelee
					&& !ctx.attack?.isSpell
					&& !ctx.isFumble
					&& (this._state.getMaterialEnergyStores?.() || []).some(store => store.canRelease),
				handler: (ctx) => this._pOfferMaterialEnergyRelease(ctx),
			},
		];
	}

	async _pOfferMaterialEnergyRelease (ctx) {
		const stores = (this._state.getMaterialEnergyStores?.() || []).filter(store => store.canRelease);
		if (!stores.length) return false;
		const didHit = await CharacterSheetModal.pGetUserBoolean({
			title: `${ctx.attack?.name || "Melee attack"} — Release stored energy`,
			htmlDescription: `Stored energy releases only when the attack hits a creature. ${stores.map(store => `${store.materialName} holds ${store.amount}.`).join(" ")}`,
			textYes: "Hit",
			textNo: "Miss",
			rollFollowup: ctx.rollFollowup,
		});
		if (!didHit) return false;
		const store = stores.length === 1
			? stores[0]
			: await InputUiUtil.pGetUserEnum({
				title: "Release which store?",
				fnGetShowModal: opts => CharacterSheetModal.pGetShow(opts),
				values: stores,
				fnDisplay: it => `${it.materialName} (${it.itemName}) — ${it.amount} stored`,
				isResolveItem: true,
			});
		if (!store) return false;
		return this._page?._inventory?._pInvokeItemPower?.(store.itemId, "mat:energy", {returnResult: true});
	}

	async _pOfferEfaArcaneJolt (ctx) {
		const didHit = await CharacterSheetModal.pGetUserBoolean({
			title: `${ctx.attack?.name || "Magic weapon"} — Arcane Jolt`,
			htmlDescription: "Did this magic-weapon attack hit? Arcane Jolt is available only after a confirmed hit.",
			textYes: "Hit",
			textNo: "Miss",
			rollFollowup: ctx.rollFollowup,
		});
		if (!didHit) return false;
		const focusRestoreTarget = ctx.offerButton?.isConnected ? ctx.offerButton : csGetAttackFocusTrigger(ctx.attack)
			|| (typeof document !== "undefined"
				? document.activeElement?.closest?.("button, [role=button]")
				: null);
		const outcome = await this._page.pOfferEfaArcaneJolt?.({
			trigger: {
				type: "summonerMagicWeaponHit",
				hitConfirmed: true,
				attack: ctx.attack,
			},
			rollFollowup: ctx.rollFollowup,
			focusRestoreTarget,
			getFocusRestoreTarget: () => csGetAttackFocusTrigger(ctx.attack),
		});
		return outcome?.committed === true;
	}

	/**
	 * Carried items whose material degrades on this attack roll.
	 * @param {object} ctx Post-attack context.
	 * @returns {Array<{id: string, name: string, material: object}>}
	 */
	_getDegradationCandidates (ctx) {
		if (!this._state.getDegradationCandidates) return [];
		const itemId = ctx.attack?.sourceItem?.id;
		if (!itemId) return [];
		return this._state.getDegradationCandidates(
			{type: "attackRoll", natural: ctx.rollResult?.roll, isCrit: ctx.isCrit},
			{itemId},
		);
	}

	/**
	 * Offer to record a degradation event against the weapon just swung.
	 * @param {object} ctx Post-attack context.
	 */
	async _pOfferMaterialDegradation (ctx) {
		const candidates = this._getDegradationCandidates(ctx);
		if (!candidates.length) return false;

		let applied = false;
		for (const cand of candidates) {
			const spec = CharacterSheetMaterials.getDegradationSpec(cand.material);
			const what = spec?.destroys
				? `<b>${cand.name}</b> (${cand.material.name}) shatters.`
				: `<b>${cand.name}</b> (${cand.material.name}) degrades.`;
			const isConfirm = await CharacterSheetModal.pGetUserBoolean({
				title: spec?.destroys ? "Material Shatters" : "Material Degrades",
				htmlDescription: `<div>${what}</div><div class="ve-muted ve-small mt-1">${spec?.note || ""}</div><div class="mt-2">Apply it?</div>`,
				textYes: "Apply",
				textNo: "Skip",
				rollFollowup: ctx.rollFollowup,
			});
			if (!isConfirm) continue;

			const status = this._state.degradeItemMaterial(cand.id);
			if (!status) {
				JqueryUtil.doToast({type: "warning", content: `${cand.name} could not be degraded; the material is no longer eligible.`});
				continue;
			}
			applied = true;
			const summary = status?.isDestroyed
				? "Destroyed"
				: CharacterSheetMaterials.getDegradationSummary(this._state.getItemRaw(cand.id), cand.material);
			JqueryUtil.doToast({
				type: "warning",
				content: `${cand.name}: ${summary}${status?.repair?.method === "shortRest" ? " — repairable on a Short Rest" : ""}`,
			});
			this._page.renderCharacter?.();
		}
		return applied;
	}

	/**
	 * Carried items whose material bites the carrier on this attack roll.
	 * @param {object} ctx Post-attack context.
	 */
	_getInstabilityCandidates (ctx) {
		if (!this._state.getInstabilityCandidates) return [];
		const itemId = ctx.attack?.sourceItem?.id;
		if (!itemId) return [];
		return this._state.getInstabilityCandidates(
			{type: "attackRoll", natural: ctx.rollResult?.roll, isCrit: ctx.isCrit},
			{itemId},
		);
	}

	/**
	 * Offer the backlash from an unstable material after a fumble.
	 * @param {object} ctx Post-attack context.
	 */
	async _pOfferMaterialInstability (ctx) {
		return this.pResolveMaterialInstability(this._getInstabilityCandidates(ctx), {rollFollowup: ctx.rollFollowup});
	}

	/**
	 * Offer, then resolve, each instability that fired.
	 *
	 * Public because the trigger is not always an attack: `damageTaken` instabilities are
	 * offered from the sheet's Damage flow. Both callers hand in candidates and get the same
	 * confirm-then-apply treatment, so a Magmaheart chill and a Vitriol fumble read alike.
	 *
	 * Self-damage routes through `takeDamage`, so the carrier's own resistances apply — being
	 * fire-immune should protect you from your own scabbard too.
	 *
	 * @param {Array<{id, name, material, spec}>} candidates
	 */
	async pResolveMaterialInstability (candidates, {rollFollowup = null, isDamageIntake = false} = {}) {
		if (!candidates?.length) return false;

		let applied = false;
		for (const cand of candidates) {
			const context = isDamageIntake ? this._page._getConcentrationContext() : this._page._getResourceActionOwner?.();
			const effect = cand.spec?.effect || {};
			const isDamage = effect.type === "selfDamage";
			const what = isDamage
				? `<b>${cand.name}</b> (${cand.material.name}) lashes back for ${effect.damage} ${effect.damageType} damage.`
				: `<b>${cand.name}</b> (${cand.material.name}) destabilises.`;

			const isConfirm = await CharacterSheetModal.pGetUserBoolean({
				title: "Material Instability",
				htmlDescription: `<div>${what}</div><div class="ve-muted ve-small mt-1">${Renderer.stripTags(cand.spec?.note || "")}</div><div class="mt-2">Apply it?</div>`,
				textYes: "Apply",
				textNo: "Skip",
				rollFollowup,
			});
			if (context && !context.isCurrent()) return applied;
			if (!isConfirm) continue;

			if (isDamage) {
				const roll = await Renderer.dice.pRoll2(effect.damage, {isUser: false, name: `${cand.material.name} backlash`}, {isResultUsed: true});
				if (context && !context.isCurrent()) return applied;
				const amount = Math.max(0, Number(roll) || 0);
				if (isDamageIntake) {
					if (amount) await this._page._pApplyDamage(amount, {damageType: effect.damageType, isMaterialReaction: true});
					if (!context.owner.isCurrent()) return true;
				} else this._state.takeDamage(amount, {damageType: effect.damageType});
				JqueryUtil.doToast({type: "warning", content: `${cand.material.name}: ${amount} ${effect.damageType} damage to you`});
			} else if (effect.type === "save") {
				const abil = Parser.attAbvToFull?.(effect.ability) || String(effect.ability || "").toUpperCase();
				JqueryUtil.doToast({
					type: "warning",
					content: `${cand.material.name}: DC ${effect.dc} ${abil} saving throw${effect.onFail ? ` or ${effect.onFail}` : ""}`,
				});
			}

			applied = true;
			if (!isDamageIntake) this._page.renderCharacter?.();
		}
		return applied;
	}

	/**
	 * On-hit rider options eligible for this attack.
	 *
	 * An option is eligible when its `attackSourceFeature` matches the attack's
	 * `sourceFeature` (or it declares none, meaning "any weapon attack") AND its
	 * optional `requiresState` gate is satisfied.
	 *
	 * @param {*} attack
	 * @returns {Array<*>}
	 */
	_getEligibleOnHitOptions (attack) {
		if (!attack || attack.isSpell) return [];
		const options = this._state.getFeatureCalculations?.()?.attackOnHitOptions || [];
		const sourceFeature = (attack.sourceFeature || "").trim().toLowerCase();
		return options.filter(opt => {
			if (!this._doesAttackMatchExactIds(opt?.attackIds || opt?.attackId, attack)) return false;
			if (!opt?.attackIds && !opt?.attackId && opt?.attackSourceFeature && opt.attackSourceFeature.toLowerCase() !== sourceFeature) return false;
			const requiredStates = opt?.requiresStates || (opt?.requiresState ? [opt.requiresState] : []);
			if (requiredStates.some(requiredId => !this._state.isStateTypeActive?.(requiredId))) return false;
			return true;
		});
	}

	_getAttackExactIds (attack) {
		return new Set([
			attack?.id,
			attack?._efaArmorerWeaponId,
			attack?.sourceItem?._efaArmorerWeaponId,
			attack?.sourceItem?._generatedItemId,
		].filter(Boolean).map(id => String(id)));
	}

	_doesAttackMatchExactIds (selector, attack) {
		const required = (Array.isArray(selector) ? selector : selector ? [selector] : [])
			.map(id => String(id))
			.filter(Boolean);
		if (!required.length) return true;
		const attackIds = this._getAttackExactIds(attack);
		return required.some(id => attackIds.has(id));
	}

	/**
	 * Offer this attack's on-hit rider options after the roll resolves. Purely
	 * additive: the player confirms the attack hit, picks one option (or skips), and
	 * the resolved wording — save DC, recurring damage, distances — is surfaced as a
	 * toast. Nothing here mutates the attack or damage math, because these riders are
	 * resolved against a target the sheet does not model.
	 *
	 * @param {*} ctx - Post-attack context from `_rollAttack`.
	 */
	async _pOfferFeatureOnHitOptions (ctx) {
		const options = this._getEligibleOnHitOptions(ctx.attack);
		if (!options.length) return false;
		const focusTrigger = (ctx.offerButton?.isConnected ? ctx.offerButton : null)
			|| csGetAttackFocusTrigger(ctx.attack)
			|| document?.activeElement?.closest?.("button, [role=button]");

		const labels = options.map(opt => {
			const bits = [opt.name];
			if (opt.save?.dc) bits.push(`DC ${opt.save.dc} ${Parser.attAbvToFull(opt.save.ability).slice(0, 3).toUpperCase()}`);
			return bits.join(" — ");
		});
		const didHit = await CharacterSheetModal.pGetUserBoolean({
			title: `${ctx.attack?.name || "Attack"} — On Hit`,
			htmlDescription: `Did this attack hit? On a hit you may use one of: ${labels.join("; ")}.`,
			textYes: "Hit",
			textNo: "Miss",
			rollFollowup: ctx.rollFollowup,
		});
		if (!didHit) return false;

		const picked = await CharacterSheetModal.pGetUserEnum(/** @type {*} */ ({
			title: `${ctx.attack?.name || "Attack"} — Choose an On-Hit Effect`,
			values: [...labels, "Skip"],
			isResolveItem: false,
			rollFollowup: ctx.rollFollowup,
		}));
		if (picked == null || picked >= options.length) return false;

		const opt = options[picked];
		if (!opt) return false;
		if (opt.resolutionKind === "forcedMovement") {
			return this._pOfferForcedMovementOnHit(ctx, opt);
		}
		if (opt.targetAware && opt.targetEffect?.source) {
			return this._pOfferTargetEffect({...ctx, focusTrigger}, opt);
		}
		const parts = [opt.description || opt.name];
		if (opt.save?.dc) {
			parts.push(`Save: DC ${opt.save.dc} ${Parser.attAbvToFull(opt.save.ability)}.`);
		}
		if (opt.recurringDamage?.amount) {
			parts.push(`Recurring: ${opt.recurringDamage.amount} ${opt.recurringDamage.type || ""} damage at the ${opt.recurringDamage.when || "start of each of its turns"}.`);
		}
		JqueryUtil.doToast({type: "success", content: `${opt.name}: ${parts.join(" ")}`});
		return true;
	}

	async _pOfferForcedMovementOnHit (ctx, opt) {
		const targetSize = await CharacterSheetModal.pGetUserEnum({
			title: `${opt.name} — Target Size`,
			values: ["tiny", "small", "medium", "large", "huge", "gargantuan"],
			fnDisplay: value => value.toTitleCase(),
			isResolveItem: true,
			rollFollowup: ctx.rollFollowup,
		});
		if (targetSize == null || typeof targetSize === "symbol") return false;
		const direction = await CharacterSheetModal.pGetUserEnum({
			title: `${opt.name} — Direction`,
			values: ["push", "pull"],
			fnDisplay: value => value === "push" ? "Push away" : "Pull toward",
			isResolveItem: true,
			rollFollowup: ctx.rollFollowup,
		});
		if (direction == null || typeof direction === "symbol") return false;
		const distance = await CharacterSheetModal.pGetUserNumber({
			title: `${opt.name} — Distance`,
			inputMode: "numeric",
			min: 1,
			max: Number(opt.distanceMax) || 10,
			int: true,
			default: Number(opt.distanceMax) || 10,
			rollFollowup: ctx.rollFollowup,
		});
		if (distance == null) return false;
		const result = this._state.resolveEfaForceDemolisherHitRider?.({
			attackId: ctx.attack?.id,
			hit: true,
			targetSize,
			direction,
			distance,
		});
		if (!result?.applied) {
			JqueryUtil.doToast({
				type: "warning",
				content: result?.reason === "target-not-smaller"
					? `Force Demolisher requires a target at least one size smaller than you (${result.ownerSize}).`
					: "Force Demolisher is no longer eligible for this hit.",
			});
			return false;
		}
		JqueryUtil.doToast({type: "success", content: result.message});
		return true;
	}

	/**
	 * Resolve an opt-in target-aware rider. The target record is owned by
	 * CharacterSheetState, so Combat and Play Mode remain synchronized and a
	 * save/load round-trip preserves the effect.
	 */
	async _pOfferTargetEffect (ctx, opt) {
		const state = this._state;
		const source = String(opt.targetEffect?.source || "").trim().toLowerCase();
		const effect = String(opt.targetEffect?.effect || "target").trim().toLowerCase();
		const existing = state.getTargetEffects?.({source}) || [];
		const calc = state.getFeatureCalculations?.() || {};
		const trigger = ctx.focusTrigger?.isConnected
			? ctx.focusTrigger
			: csGetAttackFocusTrigger(ctx.attack);
		let finishModal = null;
		// InputUiUtil resolves its promise as soon as the enum choice is made, while
		// the closing modal can remain mounted for one animation frame. Wait for that
		// previous dialog to leave the document before opening the target form; otherwise
		// its cleanup can close the newly-created target modal as well.
		await new Promise(resolve => {
			const started = performance.now();
			const waitForPreviousModal = () => {
				const hasVisibleModal = [...(document?.querySelectorAll?.(".ve-ui-modal__inner, .ui-modal__inner") || [])]
					.some(el => el.offsetParent !== null);
				if (!hasVisibleModal || performance.now() - started >= 1000) return resolve();
				setTimeout(waitForPreviousModal, 16);
			};
			waitForPreviousModal();
		});
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetRollFollowup({
			title: `${opt.name} — Choose Target`,
			isMinHeight0: true,
			rollFollowup: ctx.rollFollowup,
			focusRestoreTarget: trigger,
			getFocusRestoreTarget: () => csGetAttackFocusTrigger(ctx.attack),
			cbClose: () => finishModal?.(false),
		});
		modalInner.classList.add("cs-combat-target-modal");
		modalInner.style.maxHeight = "calc(100dvh - 2rem)";
		modalInner.style.overflowY = "auto";
		modalInner.style.boxSizing = "border-box";
		modalInner.style.paddingBottom = "max(1.5rem, env(safe-area-inset-bottom, 0px))";
		return new Promise(resolve => {
			let resolved = false;
			const finish = (applied = false) => {
				if (resolved) return false;
				resolved = true;
				resolve(applied);
				return true;
			};
			finishModal = finish;
			const targetOptions = existing.map(t => `<option value="${t.id}">${t.targetName}</option>`).join("");
			const isRestrain = effect === "restrain";
			modalInner.innerHTML = `
				<div class="cs-combat-target-effect" role="form" aria-label="Target effect">
					<p class="cs-combat-target-effect__lede">Optional bookkeeping only. Resolve the saves at the table, then record the result if you want the sheet to remember it.</p>
					${existing.length ? `<label class="ve-form-label">Creature
						<select class="form-control" data-target-id aria-label="Existing target">
							<option value="">New creature</option>${targetOptions}
						</select>
					</label>` : ""}
					<label class="ve-form-label">Creature name
						<input class="form-control" data-target-name aria-label="Creature name" placeholder="Ogre, cultist, dragon...">
					</label>
					<label class="ve-form-label">Did the creature fail its grapple save against DC ${calc.chainGrappleDc || "—"}?
						<select class="form-control" data-grapple-outcome aria-label="Grapple save outcome">
							<option value="">Choose the outcome</option>
							<option value="failed">Yes — it failed</option>
							<option value="succeeded">No — it succeeded</option>
						</select>
					</label>
					${isRestrain ? `<label class="ve-form-label">If grappled, did it fail the Chain Imprisonment Strength save against DC ${calc.chainImprisonmentSaveDc || calc.chainRestrainDc || "—"}?
						<select class="form-control" data-restraint-outcome aria-label="Chain Imprisonment save outcome">
							<option value="">Choose the outcome</option>
							<option value="failed">Yes — it failed</option>
							<option value="succeeded">No — it succeeded</option>
						</select>
					</label>` : ""}
					<div class="ve-flex-h-right cs-combat-target-modal__footer mt-2">
						<button class="cs-combat-btn" data-act="cancel">Cancel</button>
						<button class="cs-combat-btn cs-combat-btn--primary ml-2" data-act="apply">Save result</button>
					</div>
				</div>`;
			const targetSelect = modalInner.querySelector("[data-target-id]");
			const nameInput = modalInner.querySelector("[data-target-name]");
			targetSelect?.addEventListener("change", () => {
				const target = existing.find(t => t.id === targetSelect?.value);
				if (!target) return;
				nameInput.value = target.targetName;
			});
			modalInner.querySelector("[data-act=cancel]").addEventListener("click", async () => { finish(); await doClose(); });
			modalInner.querySelector("[data-act=apply]").addEventListener("click", async () => {
				const grappleOutcome = modalInner.querySelector("[data-grapple-outcome]")?.value;
				const restraintOutcome = modalInner.querySelector("[data-restraint-outcome]")?.value;
				if (!grappleOutcome) {
					JqueryUtil.doToast({type: "warning", content: "Choose whether the creature failed its grapple save."});
					return;
				}
				if (isRestrain && grappleOutcome === "failed" && !restraintOutcome) {
					JqueryUtil.doToast({type: "warning", content: "Choose whether the creature failed its Chain Imprisonment save."});
					return;
				}
				const result = state.applyTargetEffect({
					targetId: targetSelect?.value || undefined,
					source,
					targetName: nameInput.value.trim() || undefined,
					riderId: opt.id,
					targetEffect: {...opt.targetEffect, source, effect},
					effect,
					grappleSaveFailed: grappleOutcome === "failed",
					restraintSaveFailed: restraintOutcome ? restraintOutcome === "failed" : null,
				});
				if (!result.ok) {
					const messages = {
						"chain-capacity": "All available chains are already holding creatures.",
						"target-name-required": "Enter a creature name before saving it.",
						"tracking-disabled": "Optional chain tracking is currently off.",
						"chains-inactive": "Rage, manifest, and equip your Spectral Chains before recording a creature.",
						"effect-unavailable": "That Spectral Chains effect is not currently available.",
						"effect-metadata-mismatch": "That Spectral Chains choice changed. Close this window and choose the hit effect again.",
						"invalid-save-ability": "Choose Strength or Dexterity for the grapple save.",
						"outcome-required": "Choose each required save outcome before saving.",
					};
					JqueryUtil.doToast({type: "warning", content: messages[result.reason] || "The creature result could not be saved."});
					return;
				}
				finish(true);
				await doClose();
				const outcome = result.target
					? `${result.target.targetName} recorded as ${result.target.restrained ? "restrained" : "grappled"}.`
					: "The creature resisted; no chain was recorded.";
				JqueryUtil.doToast({type: "success", content: `${outcome} ${opt.description || ""}`.trim()});
				this._page.renderCharacter?.();
				this._page._saveCurrentCharacter?.();
			});
			csFocusModalOnOpen(modalInner, {preferSelector: "[data-target-name]"});
		});
	}

	_pOfferChainedTargetEffect (ctx, opt) {
		return this._pOfferTargetEffect(ctx, opt);
	}

	/**
	 * Post-attack fortune intervention (see the `fortuneIntervention` hook).
	 *
	 * Delegates the offer + prompt + spend to the page's generic
	 * `_pMaybeApplyFortuneIntervention`, then re-displays the attack result with the new
	 * die. Crit / fumble classification is recomputed from the changed natural roll so a
	 * Master of Fortune 1 → 20 actually reads (and crits) as a natural 20.
	 * @param {*} ctx Post-attack context from `_rollAttack`.
	 */
	async _pOfferFortuneIntervention (ctx) {
		const flatRollModifier = ctx.flatRollModifier ?? ctx.rollModifier ?? ctx.totalBonus ?? 0;
		const rollModifier = ctx.rollModifier ?? flatRollModifier + (ctx.bonusDice?.total || 0);
		const diceBonusStr = ctx.bonusDice?.breakdownStr ? ` ${ctx.bonusDice.breakdownStr}` : "";
		const result = await this._page._pMaybeApplyFortuneIntervention?.({
			rollResult: ctx.rollResult,
			effectiveRoll: ctx.rollResult.roll,
			rollLabel: `${ctx.attack?.name || "Attack"} Attack`,
			rollType: "attack",
			totalMod: rollModifier,
			exhaustionPenalty: 0,
		});
		if (!result?.applied) return;

		const critRange = this._state.getCriticalRange?.({attack: ctx.attack}) || 20;
		const newTotal = result.effectiveRoll + rollModifier;
		const revisedRollResult = {...ctx.rollResult, roll: result.effectiveRoll};
		const breakdown = `${this._page.formatD20Breakdown(revisedRollResult, flatRollModifier)}${diceBonusStr}`;
		let resultClass = "";
		let resultNote = "";
		if (result.effectiveRoll >= critRange) {
			resultClass = "charsheet__dice-result-total--crit";
			resultNote = "Critical Hit!";
		} else if (result.effectiveRoll === 1) {
			resultClass = "charsheet__dice-result-total--fumble";
			resultNote = "Critical Miss!";
		}
		resultNote = resultNote ? `${resultNote}\n${result.note}` : result.note;

		this._page.showDiceResult({
			title: `${ctx.attack?.name || "Attack"} Attack (revised)`,
			rollType: ctx.bonusDice?.modifierParts?.length ? "ATTACK" : undefined,
			roll: result.effectiveRoll,
			modifier: rollModifier,
			total: newTotal,
			resultClass,
			resultNote,
			subtitle: breakdown,
		});
		ctx.total = newTotal;
		ctx.rollResult = revisedRollResult;
		ctx.isCrit = result.effectiveRoll >= critRange;
		ctx.isNat20 = result.effectiveRoll === 20;
		ctx.isFumble = result.effectiveRoll === 1;
		ctx.rollFollowup = CharacterSheetModal.buildRollFollowup({
			label: `${ctx.attack?.name || "Attack"} Attack`,
			total: newTotal,
			naturalRoll: result.effectiveRoll,
			breakdown,
			outcome: resultNote,
		});

		// Keep the recorded attack context in step so Sneak Attack / damage riders that
		// read `_lastAttackContext` see the revised total.
		if (this._lastAttackContext?.attackId === ctx.attackId) {
			this._lastAttackContext.total = newTotal;
			this._lastAttackContext.mode = ctx.rollResult.mode || this._lastAttackContext.mode;
		}
		this.renderAttacks?.();
	}

	async _pHandleShadowKnightHit (ctx) {
		if (ctx.isFumble) return false;
		const didAttackHaveAdvantage = ctx.rollResult?.mode === "advantage";
		let applied = false;
		if (!ctx.isCrit) {
			const didHit = await CharacterSheetModal.pGetUserBoolean({
				title: "Shadow Weapon Attack",
				htmlDescription: "Did this shadow weapon attack hit its target?",
				textYes: "Hit",
				textNo: "Miss",
				rollFollowup: ctx.rollFollowup,
			});
			if (!didHit) return false;
		}

		const shadowcasting = this._state.getShadowcastingResource?.();
		if ((shadowcasting?.current || 0) > 0) {
			const useShadowbite = await CharacterSheetModal.pGetUserBoolean({
				title: "Shadowbite",
				htmlDescription: `Use Shadowbite on this hit? The target makes a DC ${this._state.getFeatureCalculations().shadowcastingSaveDc} Constitution save${didAttackHaveAdvantage ? " with disadvantage" : ""}. On a failure, roll 1d8 psychic damage and its next attack has disadvantage.`,
				textYes: "Use Shadowbite",
				textNo: "Skip",
				rollFollowup: ctx.rollFollowup,
			});
			if (useShadowbite) {
				const result = this._state.useShadowbite?.({hadAttackAdvantage: didAttackHaveAdvantage});
				if (result) {
					applied = true;
					const damage = this._page.rollDice?.(1, 8) ?? 0;
					JqueryUtil.doToast({
						type: "success",
						content: `Shadowbite: DC ${result.saveDc} CON save${result.saveDisadvantage ? " with disadvantage" : ""}. On failure: ${damage} psychic damage; target's next attack has disadvantage before the end of your next turn.`,
					});
				}
			}
		}

		const shadowSneak = this._state.getShadowSneakResource?.();
		if ((shadowSneak?.current || 0) > 0) {
			const useShadowSneak = await CharacterSheetModal.pGetUserBoolean({
				title: "Shadow Sneak",
				htmlDescription: "Teleport to an unoccupied space within 5 feet of the target and become invisible until the start of your next turn, or until you attack or cast a spell?",
				textYes: "Use Shadow Sneak",
				textNo: "Skip",
				rollFollowup: ctx.rollFollowup,
			});
			if (useShadowSneak && this._state.useShadowSneak?.()) {
				applied = true;
				JqueryUtil.doToast({type: "success", content: "Shadow Sneak: teleport within 5 feet of the target; you are now Invisible."});
			}
		}
		this._page.saveCharacter?.();
		this._page.renderCharacter?.();
		return applied;
	}

	/**
	 * Remarkable Athlete (XPHB Champion Fighter L3) post-crit affordance: surface a
	 * toast reminding the player they may move up to half their Speed without
	 * provoking Opportunity Attacks. Non-blocking; never mutates movement/speed
	 * state (the sheet does not model battle-map position).
	 * @param {*} ctx
	 */
	async _pShowRemarkableAthleteMoveReminder (ctx) {
		const halfSpeed = Math.floor((this._state.getWalkSpeed?.() || 0) / 2);
		JqueryUtil.doToast({
			type: "success",
			content: `Remarkable Athlete: critical hit with ${ctx.attack?.name || "your attack"}! `
				+ `You may move up to ${halfSpeed} ft. without provoking Opportunity Attacks.`,
		});
	}

	/**
	 * Run all post-attack hooks in order. Hooks whose predicate fails are skipped.
	 * Errors in one hook never abort the others (or the roll).
	 * @param {*} ctx
	 * @param {{blocking?: ?boolean, deferred?: ?boolean}} opts
	 * @returns {Promise<void>}
	 */
	async _runPostAttackHooks (ctx, {blocking = null, deferred = null} = {}) {
		const hooks = this._getPostAttackHooks();
		for (const hook of hooks) {
			if (blocking != null && !!hook.blocking !== blocking) continue;
			if (deferred != null && !!hook.deferred !== deferred) continue;
			let applies = false;
			try { applies = !!hook.predicate(ctx); } catch (e) { applies = false; }
			if (!applies) continue;
			try {
				// eslint-disable-next-line no-await-in-loop
				await hook.handler(ctx);
			} catch (e) {
				// eslint-disable-next-line no-console
				console.error(`[CharSheet Combat] post-attack hook "${hook.id}" failed`, e);
			}
		}
	}

	_dismissPostAttackOffer () {
		CharacterSheetModal.removeRollSideOffer(this._postAttackOffer?.element);
		this._postAttackOffer = null;
	}

	_stagePostAttackOffers (ctx) {
		const hooks = this._getPostAttackHooks().filter(hook => {
			if (!hook.deferred) return false;
			try { return !!hook.predicate(ctx); } catch (e) {
				// eslint-disable-next-line no-console
				console.error(`[CharSheet Combat] post-attack offer "${hook.id}" failed`, e);
				return false;
			}
		});
		if (!hooks.length) return;

		const escape = CharacterSheetModal._escapeHtml;
		const offer = CharacterSheetModal.createRollSideOffer({
			title: `${ctx.attack?.name || "Attack"} · Optional follow-ups`,
			caption: `Natural ${ctx.rollFollowup.naturalRoll} · Total ${ctx.rollFollowup.total}${ctx.isCrit ? " · Critical hit" : ""}`,
			breakdown: ctx.rollFollowup.breakdown,
			choicesLabel: "Available post-attack effects",
		});
		const choices = offer.querySelector(".cs-post-roll-offer__choices");
		const pending = {rollId: this._lastAttackContext.rollId, state: this._state, ctx, element: offer, options: new Map(), inFlight: false};
		for (const hook of hooks) {
			const row = e_({outer: `<div class="cs-post-roll-offer__row">
				<span>${escape(hook.label || hook.id)}</span>
				<button type="button" class="cs-post-roll-offer__open ve-btn ve-btn-xs ve-btn-default" aria-label="Open ${escape(hook.label || hook.id)} for ${escape(ctx.attack?.name || "attack")}">Open</button>
			</div>`});
			const button = row.querySelector(".cs-post-roll-offer__open");
			button.addEventListener("click", () => {
				void this._pOpenPostAttackOffer(pending, hook.id);
			});
			pending.options.set(hook.id, {hook, row, button});
			choices.append(row);
		}
		offer.querySelector(".cs-post-roll-offer__dismiss").addEventListener("click", () => this._dismissPostAttackOffer());
		this._postAttackOffer = pending;
	}

	async _pOpenPostAttackOffer (pending, hookId) {
		if (this._postAttackOffer !== pending || this._lastAttackContext?.rollId !== pending.rollId) return false;
		if (this._state !== pending.state) {
			this._dismissPostAttackOffer();
			return false;
		}
		const option = pending.options.get(hookId);
		if (!option || pending.inFlight) return false;
		const {hook, button, row} = option;
		let isEligible;
		try { isEligible = !!hook.predicate(pending.ctx); } catch (e) {
			// eslint-disable-next-line no-console
			console.error(`[CharSheet Combat] post-attack offer "${hookId}" failed`, e);
			JqueryUtil.doToast({type: "danger", content: `${hook.label} could not be checked. Try again.`});
			return false;
		}
		if (!isEligible) {
			JqueryUtil.doToast({type: "warning", content: `${hook.label} is no longer available for this attack.`});
			row.remove();
			pending.options.delete(hookId);
			if (!pending.options.size) this._dismissPostAttackOffer();
			return false;
		}
		pending.inFlight = true;
		for (const {button: openButton} of pending.options.values()) openButton.disabled = true;
		try {
			const applied = await hook.handler({...pending.ctx, offerButton: button});
			if (applied === true) {
				row.remove();
				pending.options.delete(hookId);
				if (!pending.options.size && this._postAttackOffer === pending) this._dismissPostAttackOffer();
				else if (this._postAttackOffer === pending) {
					setTimeout(() => {
						if (this._postAttackOffer !== pending) return;
						(pending.options.values().next().value?.button || pending.element.querySelector(".cs-post-roll-offer__dismiss"))?.focus({preventScroll: true});
					}, 0);
				}
			}
			return applied === true;
		} catch (e) {
			// eslint-disable-next-line no-console
			console.error(`[CharSheet Combat] post-attack offer "${hookId}" failed`, e);
			JqueryUtil.doToast({type: "danger", content: `${hook.label} could not be applied. Review the current state and try again.`});
			return false;
		} finally {
			pending.inFlight = false;
			for (const {button: openButton} of pending.options.values()) openButton.disabled = false;
		}
	}

	async _pApplyTriggeredFeatCriticalHit (ctx) {
		const die = await this._page._pRollTriggeredFeatDie?.({
			trigger: "criticalHit",
			context: {isCriticalHit: true, attack: ctx.attack},
			rollLabel: `${ctx.attack?.name || "Attack"} critical hit`,
			rollFollowup: ctx.rollFollowup,
		});
		if (!die) return false;
		const granted = this._state.grantTempHp(die.roll);
		await this._page._saveCurrentCharacter?.();
		this._page._renderHp?.();
		if (this._state.getViewMode?.() === "play") this._page._playMode?.render?.();
		this._page._renderResources?.();
		this._page._features?._renderResources?.();
		this.renderCombatResources?.();
		JqueryUtil.doToast({
			type: granted ? "success" : "info",
			content: granted
				? `${die.sourceName}: gained ${die.roll} temporary hit points.`
				: `${die.sourceName}: rolled ${die.roll} temporary hit points; kept existing ${this._state.getTempHp()} (temporary hit points don't stack).`,
		});
		return true;
	}

	/**
	 * Is this attack made with a bow eligible for Arcane Shot? RAW: shortbow or
	 * longbow only (crossbows excluded). Generous on name so homebrew bows qualify,
	 * but explicitly excludes crossbows.
	 * @param {*} attack
	 * @returns {boolean}
	 */
	_isArcaneArcherWeapon (attack) {
		if (!attack || attack.isSpell) return false;
		const name = `${attack.name || ""} ${attack.sourceItem?.name || ""} ${attack.sourceItem?.baseItem || ""}`.toLowerCase();
		if (/crossbow/.test(name)) return false;
		return /\bbow\b/.test(name) || /\b(short|long)bow\b/.test(name);
	}

	/**
	 * Post-roll Arcane Shot picker. Sneak-attack-style list of known shot options
	 * (each hoverable). Selecting one spends a use, rolls any `{@damage}` found in
	 * the option's entries, and shows the result with the save DC. Control-only
	 * options (no damage) still apply — their effect text is shown instead.
	 * @param {*} ctx Post-attack context from `_rollAttack`.
	 * @returns {Promise<void>}
	 */
	async _pPickArcaneShot (ctx) {
		// Re-validate at prompt time (state may have changed between roll and modal).
		if (!this._state.hasArcaneShot?.() || (this._state.getArcaneShotRemaining?.() || 0) <= 0) return false;
		const shots = this._state.getKnownArcaneShots?.() || [];
		if (!shots.length) return false;

		const calcs = this._state.getFeatureCalculations?.() || {};
		const dc = calcs.arcaneShotSaveDc;
		const ability = (calcs.arcaneShotAbility || "int").toUpperCase();

		let resolveOuter = null;
		let isResolved = false;
		let applied = false;
		const trigger = (typeof document !== "undefined" && document.activeElement) || null;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetRollFollowup({
			title: `Arcane Shot — ${ctx.attack?.name || "Ranged Attack"}`,
			isMinHeight0: true,
			rollFollowup: ctx.rollFollowup,
			cbClose: () => { if (resolveOuter && !isResolved) { isResolved = true; resolveOuter(); } csRestoreModalFocus(trigger); },
		});

		await new Promise((resolve) => {
			resolveOuter = resolve;
			const finalize = () => { if (isResolved) return false; isResolved = true; resolve(); return true; };

			const remaining = this._state.getArcaneShotRemaining?.() || 0;
			const rowsHtml = shots.map((shot, i) => {
				const dmg = this._extractArcaneShotDamage(shot);
				const dmgBadge = dmg
					? `<span class="badge badge-danger ml-1" title="Arcane Shot damage">${dmg.dice}${dmg.type ? ` ${dmg.type}` : ""}</span>`
					: `<span class="badge badge-default ml-1" title="No direct damage — effect only">effect</span>`;
				const srcAbbr = shot.source ? Parser.sourceJsonToAbv(shot.source) : "";
				// Hover link for the name (full effect text on hover) — kept OUTSIDE
				// any <button> so the <a> isn't nested in interactive content.
				let nameHtml = shot.name;
				if (this._page?.getHoverLink && shot.source) {
					try { nameHtml = this._page.getHoverLink(UrlUtil.PG_OPT_FEATURES, shot.name, shot.source); } catch (e) { nameHtml = shot.name; }
				}
				return `
					<div class="charsheet__arcaneshot-opt-row ve-flex ve-flex-v-center ve-flex-wrap gap-1">
						<span class="bold">${nameHtml}</span>
						${srcAbbr ? `<span class="ve-muted ve-small">(${srcAbbr})</span>` : ""}
						${dmgBadge}
						<button class="cs-combat-btn cs-combat-btn--primary charsheet__arcaneshot-opt ml-auto" data-idx="${i}" title="Apply this Arcane Shot">${csCombatIcon("target")}<span>Apply</span></button>
					</div>`;
			}).join("");

			modalInner.innerHTML = `
				<div class="charsheet__arcaneshot-pick">
					<p class="ve-small ve-muted charsheet__arcaneshot-pick__lede">
						Choose the Arcane Shot you loosed with this attack. Spends one use
						(${remaining} remaining)${dc != null ? `; targets must make a DC ${dc} ${ability} save where noted` : ""}. Hover a name for its effect.
					</p>
					<div class="charsheet__arcaneshot-pick__opts">${rowsHtml}</div>
					<div class="ve-flex-h-right charsheet__arcaneshot-pick__footer">
						<button class="cs-combat-btn" data-act="none">None / cancel</button>
					</div>
				</div>
			`;

			modalInner.querySelectorAll(".charsheet__arcaneshot-opt").forEach((/** @type {*} */ el) => {
				el.addEventListener("click", () => {
					const idx = Number(el.getAttribute("data-idx"));
					const shot = shots[idx];
					if (!finalize()) return; // guard against rapid double-click double-spend
					doClose();
					applied = this._applyArcaneShot(shot, ctx, {dc, ability});
				});
			});
			modalInner.querySelector(`[data-act="none"]`).addEventListener("click", () => { finalize(); doClose(); });

			// Move keyboard focus onto the first Apply so the picker is operable
			// without a mouse (the site util blurs the trigger but doesn't focus in).
			csFocusModalOnOpen(modalInner, {preferSelector: ".charsheet__arcaneshot-opt"});
		});
		return applied;
	}

	/**
	 * Spend a use and resolve the chosen Arcane Shot: roll its damage (if any) and
	 * surface the result + save DC. Data-driven (parses the option's own `{@damage}`),
	 * so homebrew shots work without per-option code.
	 * @param {*} shot
	 * @param {*} ctx
	 * @param {{dc: number, ability: string}} saveInfo
	 */
	_applyArcaneShot (shot, ctx, saveInfo) {
		if (!shot) return false;
		if (!this._state.useArcaneShot?.()) {
			JqueryUtil.doToast({type: "warning", content: "No Arcane Shot uses remaining!"});
			return false;
		}

		const dmg = this._extractArcaneShotDamage(shot);
		const dcNote = saveInfo?.dc != null ? ` — DC ${saveInfo.dc} ${saveInfo.ability} save` : "";
		if (dmg) {
			// Roll the actual dice so the animation shows the real dice (not a d20).
			const roll = this._parseDamage(dmg.dice);
			const total = roll.total || 0;
			const animGroups = [];
			this._pushDiceGroup(animGroups, roll);
			void this._page.pAnimateDamageDice?.(animGroups);
			this._page.showDiceResult?.({
				title: `${shot.name}${dcNote}`,
				roll: total,
				modifier: 0,
				total,
				resultNote: dmg.type ? `${dmg.type} damage` : "",
				subtitle: roll.rolls?.length ? `${dmg.dice} → [${roll.rolls.join(", ")}] = ${total}` : dmg.dice,
			});
		} else {
			JqueryUtil.doToast({type: "info", content: `${shot.name} applied${dcNote}.`});
		}

		this._page.saveCharacter?.();
		this.renderCombatResources();
		return true;
	}

	/**
	 * Apply a single crit / nat-20 weapon rider (e.g. Life Stealing): compute its
	 * extra damage and grant any temporary hit points. Temp HP uses D&D
	 * take-higher semantics (never reduces existing temp HP). Pure mechanic +
	 * display; the offer/confirmation UX lives in `_pOfferCritWeaponRiders`.
	 *
	 * Reusable by other crit-triggered weapon effects (and append-friendly for
	 * future combat-method crit riders). Returns what it applied for testing.
	 * @param {*} attack
	 * @param {*} rider
	 * @returns {{damage: number, damageType: string, tempHpGranted: number}|null}
	 */
	_applyCritWeaponRider (attack, rider) {
		if (!rider) return null;

		// Extra damage: rolled dice or a flat amount.
		let damage = 0;
		let diceLabel = "";
		if (rider.damageDice) {
			const roll = this._parseDamage(rider.damageDice, false);
			damage = roll.total || 0;
			diceLabel = roll.rolls?.length ? `${rider.damageDice} → [${roll.rolls.join(", ")}] = ${damage}` : rider.damageDice;
		} else if (typeof rider.damageAmount === "number") {
			damage = rider.damageAmount;
			diceLabel = `${damage}`;
		}

		// Temporary hit points (take-higher: never reduce existing temp HP). A
		// `tempHp` of "damage" mirrors the necrotic dealt; a number is granted flat.
		let tempHpGranted = 0;
		let tempHpApplied = false;
		if (rider.tempHp != null) {
			const want = rider.tempHp === "damage" ? damage : (Number(rider.tempHp) || 0);
			tempHpGranted = Math.max(0, want);
			if (tempHpGranted > 0) tempHpApplied = this._state.grantTempHp(tempHpGranted);
		}

		const typeWord = rider.damageType ? ` ${rider.damageType}` : "";
		if (damage > 0) {
			this._page.showDiceResult?.({
				title: `${rider.name} (nat 20)`,
				roll: damage,
				modifier: 0,
				total: damage,
				resultClass: "charsheet__dice-result-total--crit",
				resultNote: `Extra${typeWord} damage${rider.note ? ` — ${rider.note}` : ""}`,
				subtitle: diceLabel,
			});
		}
		if (tempHpGranted > 0) {
			JqueryUtil.doToast({
				type: tempHpApplied ? "success" : "info",
				content: tempHpApplied
					? `${rider.name}: gained ${tempHpGranted} temporary hit points.`
					: `${rider.name}: retained ${this._state.getTempHp()} temporary hit points (offered ${tempHpGranted}).`,
			});
		}

		this._page.saveCharacter?.();
		this._page.renderCharacter?.();
		return {damage, damageType: rider.damageType, tempHpGranted, tempHpApplied};
	}

	/**
	 * Non-blocking post-attack offer for crit / nat-20 weapon riders. Modeled on
	 * the Arcane Shot picker: lists each applicable rider with an Apply button so
	 * the player can opt in (a target may be immune — e.g. Constructs/Undead take
	 * no necrotic and grant no Life Stealing temp HP), or dismiss. Fire-and-forget.
	 * @param {*} ctx Post-attack context from `_rollAttack`.
	 * @returns {Promise<void>}
	 */
	async _pOfferCritWeaponRiders (ctx) {
		const riders = (this._state.getCritWeaponRiders?.(ctx.attack) || [])
			.filter(r => (r.trigger === "nat20" ? ctx.isNat20 : ctx.isCrit));
		if (!riders.length) return false;

		let resolveOuter = null;
		let isResolved = false;
		let applied = false;
		const trigger = (typeof document !== "undefined" && document.activeElement) || null;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetRollFollowup({
			title: `Critical Hit Effect — ${ctx.attack?.name || "Weapon"}`,
			isMinHeight0: true,
			rollFollowup: ctx.rollFollowup,
			cbClose: () => { if (resolveOuter && !isResolved) { isResolved = true; resolveOuter(); } csRestoreModalFocus(trigger); },
		});

		await new Promise((resolve) => {
			resolveOuter = resolve;
			const finalize = () => { if (isResolved) return false; isResolved = true; resolve(); return true; };

			const rowsHtml = riders.map((r, i) => {
				const dmgStr = r.damageDice ? r.damageDice : (typeof r.damageAmount === "number" ? `${r.damageAmount}` : "");
				const dmgBadge = dmgStr
					? `<span class="badge badge-danger ml-1" title="Extra critical damage">+${dmgStr} ${r.damageType || ""}</span>`
					: "";
				const tempBadge = r.tempHp != null
					? `<span class="badge badge-success ml-1" title="Temporary hit points">temp HP</span>`
					: "";
				return `
					<div class="charsheet__critrider-opt-row ve-flex ve-flex-v-center ve-flex-wrap gap-1" style="margin-bottom:6px;">
						<span class="bold">${r.name}</span>
						${dmgBadge}
						${tempBadge}
						${r.note ? `<span class="ve-muted ve-small">${r.note}</span>` : ""}
						<button class="ve-btn ve-btn-xs ve-btn-danger charsheet__critrider-opt ml-auto" data-idx="${i}" title="Apply this critical-hit effect">Apply</button>
					</div>`;
			}).join("");

			modalInner.innerHTML = `
				<div class="charsheet__critrider-pick">
					<p class="ve-small ve-muted charsheet__critrider-pick__lede">
						You rolled a natural 20. Apply the weapon's critical-hit effect if the
						target is a valid target (some creatures are immune).
					</p>
					<div class="charsheet__critrider-pick__opts">${rowsHtml}</div>
					<div class="ve-flex-h-right" style="gap: 8px; margin-top: 12px;">
						<button class="ve-btn ve-btn-default" data-act="none">None / skip</button>
					</div>
				</div>
			`;

			modalInner.querySelectorAll(".charsheet__critrider-opt").forEach((/** @type {*} */ el) => {
				el.addEventListener("click", () => {
					const idx = Number(el.getAttribute("data-idx"));
					const rider = riders[idx];
					if (!finalize()) return; // guard against rapid double-click
					doClose();
					applied = !!this._applyCritWeaponRider(ctx.attack, rider);
				});
			});
			modalInner.querySelector(`[data-act="none"]`).addEventListener("click", () => { finalize(); doClose(); });

			// Move keyboard focus onto the first Apply so the picker is operable
			// without a mouse (the site util blurs the trigger but doesn't focus in).
			csFocusModalOnOpen(modalInner, {preferSelector: ".charsheet__critrider-opt"});
		});
		return applied;
	}

	/**
	 * Human-readable effect blurb for an ammunition item (magic arrows etc.),
	 * shown in the quiver picker so the player knows what each arrow does.
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {string} Short effect text, or "" when mundane.
	 */
	_getAmmoEffectText (ammo) {
		if (!ammo) return "";
		const parts = [];
		// `bonusWeapon` is +X to BOTH attack AND damage (e.g. "+1 Arrow"), so it
		// must NOT be mislabeled "to attack" only. `bonusWeaponAttack` is attack-only.
		if (ammo.bonusWeapon) {
			parts.push(`${ammo.bonusWeapon} to attack and damage`);
		} else if (ammo.bonusWeaponAttack) {
			parts.push(`${ammo.bonusWeaponAttack} to attack`);
		}
		if (ammo.bonusWeaponDamage) parts.push(`${ammo.bonusWeaponDamage} damage`);
		// The arrow's COMPLETE description (every entry), tags stripped — not just
		// the first sentence (Bug #2). Mundane ammo has no entries, so this stays
		// empty and the helper reports no effect (keeps "no fake effect" honest).
		const desc = this._getAmmoDescriptionText(ammo);
		if (desc) parts.push(desc);
		return parts.join("; ");
	}

	/**
	 * The to-hit bonus an ammunition item contributes (Bug #3). `bonusWeapon` is
	 * "+X to attack AND damage"; `bonusWeaponAttack` is attack-only. Both are
	 * parsed to an integer; mundane ammo (or damage-only ammo) yields 0.
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {number}
	 */
	_getAmmoAttackBonus (ammo) {
		if (!ammo) return 0;
		const raw = ammo.bonusWeapon ?? ammo.bonusWeaponAttack;
		const n = parseInt(raw, 10);
		return Number.isFinite(n) ? n : 0;
	}

	/**
	 * The FLAT damage bonus an ammunition item contributes to the weapon's own
	 * damage type (Bug #3): `bonusWeapon` (the +X also applies to damage) plus a
	 * `bonusWeaponDamage` that is a flat number (NOT a dice expression — dice are
	 * handled separately via `_extractAmmoBonusDamage` so they crit-double). Mundane
	 * ammo yields 0.
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {number}
	 */
	_getAmmoFlatDamageBonus (ammo) {
		if (!ammo) return 0;
		let total = 0;
		const wb = parseInt(ammo.bonusWeapon, 10);
		if (Number.isFinite(wb)) total += wb;
		const raw = ammo.bonusWeaponDamage;
		if (raw != null && !/d\d/i.test(String(raw))) {
			const n = parseInt(raw, 10);
			if (Number.isFinite(n)) total += n;
		}
		return total;
	}

	/**
	 * Resolve the ACTIVE ammunition a weapon is set to fire (Bug #3). Reads the
	 * per-weapon selection and returns the matching flattened quiver ammo object,
	 * validating it is still in the equipped quiver with stock remaining. Returns
	 * null for "Regular" (no selection) or a stale/depleted selection.
	 * @param {string} weaponId - The weapon inventory item ID.
	 * @returns {object|null}
	 */
	_getSelectedAmmoForWeapon (weaponId) {
		if (!weaponId) return null;
		const ammoId = this._state.getSelectedAmmoId?.(weaponId);
		if (!ammoId) return null;
		const ammo = (this._state.getQuiverAmmunitionForWeapon?.(weaponId) || [])
			.find(a => a.id === ammoId);
		if (!ammo) return null;
		const count = this._state.getEffectiveAmmoCount?.(ammo) ?? (ammo.quantity || 0);
		return count > 0 ? ammo : null;
	}

	/**
	 * Full plain-text description of an ammunition item: every string entry
	 * (recursively), `{@tag ...}`-stripped and whitespace-collapsed. Returns ""
	 * when the item carries no descriptive entries (mundane ammo).
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {string}
	 */
	_getAmmoDescriptionText (ammo) {
		const entries = ammo.entries || ammo.item?.entries;
		if (!Array.isArray(entries) || !entries.length) return "";
		const collect = (e) => {
			if (typeof e === "string") return e;
			if (Array.isArray(e)) return e.map(collect).join(" ");
			if (e && typeof e === "object" && Array.isArray(e.entries)) return e.entries.map(collect).join(" ");
			return "";
		};
		let txt = entries.map(collect).join(" ");
		txt = txt.replace(/\{@[^}]+\}/g, (m) => m.replace(/^\{@\w+\s+/, "").replace(/\|[^}]*/, "").replace(/\}$/, ""));
		return txt.replace(/\s+/g, " ").trim();
	}

	/**
	 * Resolve an attack object by id across the four sources `_rollAttack` /
	 * `_rollDamage` consult (configured, cached, temporary, active-state).
	 * @param {string} attackId
	 * @returns {*} the attack, or undefined.
	 */
	_findAttackById (attackId) {
		if (attackId?.startsWith("shield-bash:")) {
			const bash = this._state.getShieldBashAttack?.();
			return bash?.id === attackId ? bash : undefined;
		}
		const attacks = this._state.getAttacks?.() || [];
		let attack = attacks.find(a => a.id === attackId);
		if (!attack && this._cachedAttacks?.length) attack = this._cachedAttacks.find(a => a.id === attackId);
		if (!attack) attack = (this._state.getTemporaryAttacks?.() || []).find(a => a.id === attackId);
		if (!attack) attack = (this._state.getActiveStateAttacks?.() || []).find(a => a.id === attackId);
		return attack;
	}

	/**
	 * Resolve where an attack note can be stored. Manual attacks own their note
	 * directly; generated weapon attacks persist it with the backing item's attack
	 * overrides. Transient attacks have no durable storage and therefore no note action.
	 * @param {string|object} attackOrId
	 * @returns {{attack: object, storage: "stateAttack"|"itemOverride"|null, itemId?: string}|null}
	 */
	_resolveAttackNoteStorage (attackOrId) {
		return CharacterSheetCombat.resolveAttackNoteStorage(this._state, attackOrId, {
			findAttackById: attackId => this._findAttackById(attackId),
		});
	}

	static resolveAttackNoteStorage (state, attackOrId, {findAttackById = null} = {}) {
		const attackId = typeof attackOrId === "string" ? attackOrId : attackOrId?.id;
		if (!attackId) return null;

		const stateAttack = (state.getAttacks?.() || []).find(it => it.id === attackId);
		if (stateAttack) return {attack: stateAttack, storage: "stateAttack"};

		const attack = typeof attackOrId === "object"
			? attackOrId
			: findAttackById?.(attackId);
		const isGeneratedWeapon = attack?.isAutoGenerated || attackId.startsWith("auto_");
		if (!isGeneratedWeapon) return {attack, storage: null};

		const itemId = attack?.sourceItem?.id
			|| (attackId.startsWith("auto_") ? attackId.slice(5) : null);
		if (!itemId) return {attack, storage: null};
		const item = state.getItemRaw?.(itemId);
		return item ? {attack: attack || {id: attackId, name: item.name || "Attack"}, storage: "itemOverride", itemId} : {attack, storage: null};
	}

	_getAttackNote (attackOrId) {
		return CharacterSheetCombat.getAttackNote(this._state, attackOrId, {
			findAttackById: attackId => this._findAttackById(attackId),
		});
	}

	static getAttackNote (state, attackOrId, opts) {
		const resolved = CharacterSheetCombat.resolveAttackNoteStorage(state, attackOrId, opts);
		if (!resolved?.storage) return "";
		if (resolved.storage === "stateAttack") return state.getAttackNote?.(resolved.attack.id) || "";
		return state.getItemRaw?.(resolved.itemId)?.attackOverrides?.note || "";
	}

	/**
	 * Persist weapon attack overrides without allowing a stat edit/reset to erase
	 * the generated attack's note.
	 */
	_persistWeaponAttackOverrides (itemId, {attackOverrides, customAttackBonus, customDamageBonus} = {}) {
		const current = this._state.getItemRaw?.(itemId);
		if (!current) return false;

		const currentNote = current.attackOverrides?.note;
		let nextOverrides = attackOverrides;
		if (attackOverrides === null) {
			nextOverrides = currentNote === undefined ? null : {note: currentNote};
		} else if (attackOverrides !== undefined && currentNote !== undefined && attackOverrides.note === undefined) {
			nextOverrides = {...attackOverrides, note: currentNote};
		}

		return this._state.updateInventoryItemAttackOverrides?.(itemId, {
			attackOverrides: nextOverrides,
			customAttackBonus,
			customDamageBonus,
		}) || false;
	}

	_saveAttackNote (attackId, note) {
		const isUpdated = CharacterSheetCombat.updateAttackNote(this._state, attackId, note, {
			findAttackById: attackIdInner => this._findAttackById(attackIdInner),
		});
		if (!isUpdated) return false;
		this.renderAttacks();
		if (this._page?._saveCurrentCharacter) this._page._saveCurrentCharacter();
		else this._page?.saveCharacter?.();
		return true;
	}

	static updateAttackNote (state, attackOrId, note, opts) {
		const resolved = CharacterSheetCombat.resolveAttackNoteStorage(state, attackOrId, opts);
		if (!resolved?.storage) return false;

		const cleanNote = note?.trim() || "";
		if (resolved.storage === "stateAttack") return state.updateAttackNote?.(resolved.attack.id, cleanNote) || false;

		const current = state.getItemRaw?.(resolved.itemId);
		if (!current) return false;
		const nextOverrides = {...(current.attackOverrides || {})};
		if (cleanNote) nextOverrides.note = cleanNote;
		else delete nextOverrides.note;
		return state.updateInventoryItemAttackOverrides?.(resolved.itemId, {
			attackOverrides: Object.keys(nextOverrides).length ? nextOverrides : null,
		}) || false;
	}

	async _showAttackNoteModal (attackId) {
		const resolved = this._resolveAttackNoteStorage(attackId);
		if (!resolved?.storage) return;

		const currentNote = this._getAttackNote(resolved.attack);
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `📝 Note: ${resolved.attack.name}`,
			isMinHeight0: true,
		});

		const textarea = e_({tag: "textarea", clazz: "ve-form-control"});
		textarea.rows = 6;
		textarea.placeholder = "Add notes about this attack...";
		textarea.value = currentNote;
		modalInner.append(textarea);

		const btnRow = e_({tag: "div", clazz: "ve-flex ve-flex-h-right mt-3", style: "gap: 8px;"});
		modalInner.append(btnRow);

		if (currentNote) {
			e_({
				tag: "button",
				clazz: "ve-btn ve-btn-danger",
				txt: "Clear Note",
				click: () => {
					if (!this._saveAttackNote(attackId, "")) {
						JqueryUtil.doToast({type: "warning", content: "Could not clear the note for this attack."});
						return;
					}
					JqueryUtil.doToast({type: "info", content: "Note cleared."});
					doClose();
				},
			}).appendTo(btnRow);
		}

		e_({tag: "button", clazz: "ve-btn ve-btn-default", txt: "Cancel", click: () => doClose()}).appendTo(btnRow);
		e_({
			tag: "button",
			clazz: "ve-btn ve-btn-primary",
			txt: "Save Note",
			click: () => {
				if (!this._saveAttackNote(attackId, textarea.value)) {
					JqueryUtil.doToast({type: "warning", content: "Could not save the note for this attack."});
					return;
				}
				JqueryUtil.doToast({type: "success", content: "Note saved!"});
				doClose();
			},
		}).appendTo(btnRow);

		textarea.focus();
	}

	/**
	 * Extract an explicit bonus-damage DICE expression carried by an ammunition
	 * item (e.g. a magic arrow that deals extra dice on a hit). Returns null for
	 * mundane ammo or flat numeric bonuses — we never invent dice the data lacks.
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {{dice: string, type: string}|null}
	 */
	_extractAmmoBonusDamage (ammo) {
		if (!ammo) return null;
		const raw = ammo.bonusWeaponDamage;
		if (typeof raw === "string" && /\dd\d/i.test(raw)) {
			const m = /([+-]?\d*d\d+(?:[+-]\d+)?)\s*([a-z]+)?/i.exec(raw);
			if (m) return {dice: m[1].replace(/^\+/, ""), type: (m[2] || "").toLowerCase()};
		}
		// CRITICAL (Bug #3): real site ammo carries its extra damage in `entries`
		// TEXT, not `bonusWeaponDamage`. Fall back to parsing an explicit
		// "extra/additional NdM <type> damage" phrase so magic-arrow dice are never
		// "wasted". Still returns null for mundane ammo — we never invent dice.
		return this._extractAmmoEntriesDamage(ammo);
	}

	/**
	 * Parse an explicit extra-damage DICE expression from an ammunition item's
	 * `entries` text — e.g. "deals an extra 1d6 fire damage" / "an additional 2d6
	 * poison damage" / "an extra {@damage 1d4} cold damage". Returns null when no
	 * such phrase is present (so save-or-condition arrows and mundane ammo yield
	 * no dice — we never invent damage the data doesn't state).
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {{dice: string, type: string}|null}
	 */
	_extractAmmoEntriesDamage (ammo) {
		const entries = ammo.entries || ammo.item?.entries;
		if (!Array.isArray(entries) || !entries.length) return null;
		const collect = (e) => {
			if (typeof e === "string") return e;
			if (Array.isArray(e)) return e.map(collect).join(" ");
			if (e && typeof e === "object" && Array.isArray(e.entries)) return e.entries.map(collect).join(" ");
			return "";
		};
		const text = entries.map(collect).join(" ");
		if (!text) return null;
		// "extra"/"additional" + dice (optionally wrapped in {@damage ...}/{@dice ...})
		// + optional damage-type word + "damage".
		const re = /(?:extra|additional)\s+(?:\{@(?:damage|dice)\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?)(?:\|[^}]*)?\}?\s*([a-z]+)?\s*damage/i;
		const m = re.exec(text);
		if (!m) return null;
		return {dice: m[1].replace(/\s+/g, ""), type: (m[2] || "").toLowerCase()};
	}

	/**
	 * Render the combat-tab quiver section: shows the equipped quiver and the
	 * ammunition it currently holds, with per-stack counts and effect blurbs.
	 * Hidden entirely when no quiver is equipped.
	 */
	/**
	 * Build the full rich quiver markup (head + per-stack rows with counts and
	 * effect blurbs). Shared by the compact-summary fallback and the full-quiver
	 * modal (`_showQuiverModal`).
	 * @param {object} quiver - The equipped quiver wrapper.
	 * @returns {string} HTML for the full quiver.
	 */
	_buildQuiverFullHtml (quiver) {
		const ammo = this._state.getQuiverAmmunition?.(quiver.id) || [];
		const total = ammo.reduce((sum, a) => sum + (this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0)), 0);

		const nameHtml = CharacterSheetClassUtils.buildItemHoverNameHtml(quiver);

		const rowsHtml = ammo.length
			? ammo.map(a => {
				const aName = CharacterSheetClassUtils.buildItemHoverNameHtml(a);
				const count = this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0);

				// Full per-arrow info (Bug #2): effective count, +X attack/damage
				// bonuses (from data fields or parseable extra-damage dice), and the
				// COMPLETE description (every entry), not just the first sentence.
				const bonusBits = [];
				if (a.bonusWeapon || a.bonusWeaponAttack) bonusBits.push(`${a.bonusWeapon || a.bonusWeaponAttack} attack`);
				if (a.bonusWeaponDamage) bonusBits.push(`${a.bonusWeaponDamage} damage`);
				const extra = this._extractAmmoBonusDamage(a);
				if (extra && !a.bonusWeaponDamage) bonusBits.push(`+${extra.dice}${extra.type ? ` ${extra.type}` : ""} damage`);
				const bonusHtml = bonusBits.length
					? `<span class="ve-muted ve-small charsheet__quiver-row-bonus">${bonusBits.join(", ")}</span>`
					: "";
				const descHtml = this._getAmmoFullDescriptionHtml(a);

				return `
					<div class="charsheet__quiver-row charsheet__quiver-row--full">
						<div class="ve-flex ve-flex-v-center ve-flex-wrap gap-1">
							<span class="bold">${aName}</span>
							<span class="badge badge-default" title="Remaining">×${count}</span>
							${bonusHtml}
						</div>
						${descHtml ? `<div class="ve-muted ve-small charsheet__quiver-row-desc">${descHtml}</div>` : ""}
					</div>`;
			}).join("")
			: `<div class="ve-muted ve-small">Quiver is empty. Add ammunition from Inventory.</div>`;

		return `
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
	 * Rich HTML for an ammunition item's COMPLETE description (every entry),
	 * rendered through the site Renderer when available, with a tag-stripped
	 * plain-text fallback (so it still works in minimal/test environments).
	 * Returns "" for mundane ammo (no entries).
	 * @param {object} ammo - Flattened ammunition item.
	 * @returns {string}
	 */
	_getAmmoFullDescriptionHtml (ammo) {
		const entries = ammo.entries || ammo.item?.entries;
		if (!Array.isArray(entries) || !entries.length) return "";
		try {
			if (typeof Renderer !== "undefined" && Renderer.get) {
				const html = Renderer.get().render({entries});
				if (html) return html;
			}
		} catch (e) { /* fall through to the plain-text fallback */ }
		const txt = this._getAmmoDescriptionText(ammo);
		return txt ? txt.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : "";
	}

	/**
	 * Render the COMPACT quiver summary at the top of "Weapons & Attacks": the
	 * equipped quiver's name plus its ammunition with counts, on one line. The full
	 * quiver (rich rows + effects) is reachable via the 🏹 Quiver header button
	 * (`_showQuiverModal`). The summary container is emptied and the header button
	 * hidden when no quiver is equipped. (R33 — replaces the old standalone section.)
	 */
	renderCombatQuiver () {
		const container = document.getElementById("charsheet-combat-quiver-summary");
		const openBtn = document.getElementById("charsheet-combat-quiver-open");
		if (!container) return;

		const quiver = this._state.getEquippedQuiver?.();
		if (!quiver) {
			if (openBtn) openBtn.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (openBtn) {
			openBtn.style.display = "";
			if (!openBtn.dataset.bound) {
				openBtn.dataset.bound = "1";
				openBtn.addEventListener("click", () => { void this._showQuiverModal(); });
			}
		}

		const ammo = this._state.getQuiverAmmunition?.(quiver.id) || [];
		const total = ammo.reduce((sum, a) => sum + (this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0)), 0);

		const nameHtml = CharacterSheetClassUtils.buildItemHoverNameHtml(quiver);

		const pillsHtml = ammo.length
			? ammo.map(a => {
				const count = this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0);
				const safeName = CharacterSheetClassUtils.escapeHtml(a.name);
				return `<span class="charsheet__quiver-summary-pill" title="${safeName}: ${count} remaining">${safeName} <span class="badge badge-default">×${count}</span></span>`;
			}).join("")
			: `<span class="ve-muted ve-small">empty</span>`;

		container.innerHTML = `
			<div class="charsheet__quiver-summary ve-flex ve-flex-v-center ve-flex-wrap gap-1">
				<span class="charsheet__quiver-summary-icon" title="Equipped quiver">🏹</span>
				<span class="bold">${nameHtml}</span>
				<span class="ve-muted ve-small">${total} ${total === 1 ? "round" : "rounds"}</span>
				<span class="charsheet__quiver-summary-sep">·</span>
				${pillsHtml}
			</div>
		`;
	}

	/**
	 * Open the FULL quiver (rich rows with counts + effect blurbs) in a modal,
	 * launched from the 🏹 Quiver header button in "Weapons & Attacks" (R33).
	 */
	async _showQuiverModal () {
		const quiver = this._state.getEquippedQuiver?.();
		if (!quiver) return;
		const {eleModalInner: modalInner} = await CharacterSheetModal.pGetShow({
			title: `🏹 Quiver — ${quiver.name}`,
			isMinHeight0: true,
		});
		modalInner.innerHTML = this._buildQuiverFullHtml(quiver);
	}

	/**
	 * (R37 #9) Combat-tab consumables quick-use panel. Lists every consumable the
	 * character carries (potions, scrolls, poisons, & similarly-named items —
	 * detected by the inventory module's own `_isConsumable` so the two surfaces
	 * never drift) with a one-click "Use" button that routes through the existing
	 * inventory `_useConsumable` pipeline (roll healing / cast scroll / decrement
	 * quantity / persist). Hidden when the character carries no consumables.
	 */
	renderCombatConsumables () {
		const section = document.getElementById("charsheet-combat-consumables-section");
		const container = document.getElementById("charsheet-combat-consumables");
		if (!container) return;

		const inv = this._page?._inventory;
		const usableGear = this._state.getUsableGear?.() || [];
		const usableItemIds = new Set(usableGear.map(activation => activation.itemId));
		const items = (this._state.getItems?.() || [])
			.filter(it => !usableItemIds.has(it.id) && inv?._isConsumable?.(it));

		if (!items.length && !usableGear.length) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";
		const title = section?.querySelector?.(".charsheet__section-title");
		if (title) {
			title.textContent = items.length && usableGear.length
				? "🎒 Consumables & Usable Gear"
				: usableGear.length
					? "🎒 Usable Items"
					: "🧪 Consumables";
		}

		container.innerHTML = "";
		const settings = this._state.getSettings?.() || {};
		items.forEach((item) => {
			const qty = item.quantity || 1;
			const emoji = inv?._getItemTypeEmoji?.(item) || "🧪";
			const nameHtml = CharacterSheetClassUtils.buildItemHoverNameHtml(item);
			const safeName = CharacterSheetClassUtils.escapeHtml(item.name);
			const safeId = CharacterSheetClassUtils.escapeHtml(item.id);
			// (Bug 2) Offer the "Use (Action)" MAX button only when the TGTT item-utilization
			// house rule is on AND the item actually rolls a heal on use — that's the only case
			// where taking the maximum (action) differs from a normal (bonus-action) roll.
			const canMaximize = !!settings.thelemar_itemUtilization && !!this._state.getItemHealingEffect?.(item.id);
			const btnsHtml = canMaximize
				? `<span class="ve-flex ve-flex-wrap gap-1 ml-auto">
						<button class="ve-btn ve-btn-xs ve-btn-primary charsheet__combat-consumable-use" data-maximize="0" title="Use ${safeName} as a bonus action (roll normally)">Use (Bonus Action)</button>
						<button class="ve-btn ve-btn-xs ve-btn-default charsheet__combat-consumable-use" data-maximize="1" title="Use ${safeName} as an action — no roll, take the maximum (TGTT item utilization)">Use (Action)</button>
					</span>`
				: `<button class="ve-btn ve-btn-xs ve-btn-primary ml-auto charsheet__combat-consumable-use" data-maximize="0" title="Use ${safeName}">Use</button>`;
			const row = e_({outer: `
				<div class="charsheet__combat-consumable ve-flex ve-flex-v-center ve-flex-wrap gap-1" data-item-id="${safeId}">
					<span class="charsheet__combat-consumable-icon" title="Consumable">${emoji}</span>
					<span class="bold charsheet__combat-consumable-name">${nameHtml}</span>
					<span class="ve-muted ve-small charsheet__combat-consumable-qty">×${qty}</span>
					${btnsHtml}
				</div>
			`});
			row.querySelectorAll(".charsheet__combat-consumable-use").forEach((useBtn) => {
				useBtn.addEventListener("click", (/** @type {*} */ evt) => {
					evt.stopPropagation();
					const maximize = useBtn.getAttribute("data-maximize") === "1";
					Promise.resolve(inv?._useConsumable?.(item.id, {maximize}))
						.then(() => this.renderCombatConsumables())
						.catch((err) => {
							// eslint-disable-next-line no-console
							console.error("[CharSheet Combat] Error using consumable:", err);
						});
				});
			});
			container.append(row);
		});

		usableGear.forEach((activation) => {
			const item = activation.itemHoverData;
			const qty = activation.quantity || 1;
			const nameHtml = CharacterSheetClassUtils.buildItemHoverNameHtml(item);
			const safeName = CharacterSheetClassUtils.escapeHtml(activation.itemName);
			const safeId = CharacterSheetClassUtils.escapeHtml(activation.itemId);
			const safeFingerprint = CharacterSheetClassUtils.escapeHtml(activation.activationFingerprint);
			const policyMeta = {
				"consume": {label: "Consumed on use", button: "Use"},
				"deploy-recoverable": {label: "Recoverable", button: "Deploy"},
				"reference-only": {label: "Rules reference", button: "Resolve"},
			}[activation.policy] || {label: "Rules reference", button: "Resolve"};
			const activationLabel = activation.label && activation.label !== activation.itemName
				? `<span class="ve-muted ve-small">${CharacterSheetClassUtils.escapeHtml(activation.label)}</span>`
				: "";
			const row = e_({outer: `
				<div class="charsheet__combat-consumable ve-flex ve-flex-v-center ve-flex-wrap gap-1" data-item-id="${safeId}" data-activation="${safeFingerprint}">
					<span class="charsheet__combat-consumable-icon" title="Usable gear">🎒</span>
					<span class="bold charsheet__combat-consumable-name">${nameHtml}</span>
					${activationLabel}
					<span class="ve-muted ve-small charsheet__combat-consumable-qty">×${qty}</span>
					<span class="badge badge-secondary ve-small">${policyMeta.label}</span>
					<button class="ve-btn ve-btn-xs ve-btn-primary ml-auto charsheet__combat-gear-use" title="${policyMeta.button} ${safeName}">${policyMeta.button}</button>
				</div>
			`});
			row.querySelector(".charsheet__combat-gear-use")?.addEventListener("click", (/** @type {*} */ evt) => {
				evt.stopPropagation();
				Promise.resolve(inv?._useUsableGear?.(activation.itemId, activation.activationFingerprint))
					.then(() => this.renderCombatConsumables())
					.catch((err) => {
						// eslint-disable-next-line no-console
						console.error("[CharSheet Combat] Error using gear:", err);
					});
			});
			container.append(row);
		});
	}

	/**
	 * Pull the first `{@damage ...}`/`{@dice ...}` expression from an Arcane Shot
	 * option's entries/description, plus a trailing damage-type word if present.
	 * @param {{entries?: *, description?: string}} shot
	 * @returns {{dice: string, type: string}|null}
	 */
	_extractArcaneShotDamage (shot) {
		const text = this._getArcaneShotRawText(shot);
		if (!text) return null;
		const m = /\{@(?:damage|dice)\s+([^}|]+)(?:\|[^}]*)?\}\s*([a-z]+)?\s*(damage)?/i.exec(text);
		if (!m) return null;
		const dice = m[1].trim();
		// Damage type is the word immediately following the dice when it precedes "damage".
		let type = "";
		if (m[3] && m[2]) type = m[2].toLowerCase();
		return {dice, type};
	}

	/** Raw text (tags intact) for an Arcane Shot option. */
	_getArcaneShotRawText (shot) {
		if (Array.isArray(shot.entries)) {
			const collect = (entry) => {
				if (typeof entry === "string") return entry;
				if (Array.isArray(entry)) return entry.map(collect).join(" ");
				if (entry && typeof entry === "object" && Array.isArray(entry.entries)) return entry.entries.map(collect).join(" ");
				return "";
			};
			const joined = shot.entries.map(collect).join(" ");
			if (joined.trim()) return joined;
		}
		return typeof shot.description === "string" ? shot.description : "";
	}

	/**
	 * Deactivate active states flagged with consumeOnAttack (e.g. Steady Aim).
	 * For Steady Aim: removes advantage after the next attack, but keeps speedZero
	 * until end of turn by removing only the advantage effect rather than deactivating entirely.
	 */
	_consumeOnAttackStates () {
		const activeStates = this._state.getActiveStates?.() || [];
		for (const state of activeStates) {
			if (!state.active) continue;
			const typeDef = CharacterSheetState.ACTIVE_STATE_TYPES[state.stateTypeId];
			if (!typeDef?.consumeOnAttack && !state.consumeOnAttack) continue;

			// Most consume-on-attack states only lose their advantage component (Steady Aim).
			// States whose rules end on any attack (Shadow Sneak invisibility, the
			// Improved Shadowcasting attack permission) deactivate completely.
			const endsOnAttack = state.consumeOnAttack
				|| typeDef?.endConditions?.some(condition => /make an attack|until.*attack/i.test(condition));
			const remaining = (typeDef?.effects || []).filter(e => e.type !== "advantage");
			if (!endsOnAttack && remaining.length > 0) {
				// Keep the state active but without advantage
				this._state.updateActiveStateEffects?.(state.stateTypeId, remaining);
			} else {
				this._state.deactivateState(state.stateTypeId);
			}

			// Re-render combat UI to reflect the change
			this.renderCombatActions?.();
			this.renderCombatStates?.();
			this.renderCombatEffects?.();
		}
	}

	/**
	 * Get label showing state effects on roll
	 */
	_getStateEffectLabel (hasAdvantage, hasDisadvantage) {
		if (hasAdvantage && hasDisadvantage) return " (adv+disadv cancel)";
		if (hasAdvantage) return " (from states)";
		if (hasDisadvantage) return " (from states)";
		return "";
	}

	/**
	 * Resolve the weapon's own riders and its upgrade riders without re-reading the
	 * legacy single-die alias when a structured list is present.
	 */
	_getWeaponUpgradeDamageRiders (attack, effectiveBonuses = null) {
		const itemId = attack?.sourceItem?.id;
		if (!itemId) return [];
		const eff = effectiveBonuses || this._state.getEffectiveItemBonuses?.(itemId) || {};
		const riders = [];
		if (Array.isArray(eff.damageRiders) && eff.damageRiders.length) {
			const item = this._state.getItemRaw?.(itemId);
			for (const r of eff.damageRiders) {
				if (!r?.dice) continue;
				const conditions = r.conditions || {};
				if (conditions.oncePerTurn && (!r.id || !item?.name || !item?.source)) {
					throw new Error("Once-per-turn item damage rider requires an exact item and rider identity.");
				}
				riders.push({
					id: r.id,
					source: r.name || r.source || "Weapon Upgrade",
					dice: r.dice,
					damageType: r.damageType || attack.damageType,
					conditions,
					...(conditions.oncePerTurn ? {
						turnReceipt: {
							key: r.id,
							ownerUid: `item:${itemId}`,
							sourceUid: `item:${item.name}|${item.source}`,
							actionUid: `damage-rider:${r.id}`,
							trackOnlyInCombat: true,
						},
					} : {}),
				});
			}
			return riders;
		}
		if (eff.bonusDamageDice) {
			riders.push({
				source: "Weapon Upgrade",
				dice: eff.bonusDamageDice,
				damageType: eff.bonusDamageType || attack.damageType,
			});
		}
		return riders;
	}

	async _pSelectDeferredFlatDamageRiderForAttack (attack) {
		const rider = this._state.getDeferredFlatDamageRiderOptions?.({route: "attack", attack})?.[0];
		if (!rider) return null;

		const targetSpellName = rider.requiresOwnSpellTargetUid
			? rider.requiresOwnSpellTargetUid.split("|")[0].toTitleCase()
			: null;
		const isApply = await CharacterSheetModal.pGetUserBoolean({
			title: rider.name,
			htmlDescription: targetSpellName
				? `<p>Did this attack hit a creature affected by <strong>your own ${targetSpellName}</strong>?</p><p>Choose Apply to confirm the target and add this rider to the attack's damage.</p>`
				: `<p>Apply ${rider.name} to this attack's damage?</p>`,
			textYes: `Apply ${rider.name}`,
			textNo: "Decline",
		});
		return isApply === true ? rider : null;
	}

	async _rollDamage (attackId, isCrit = false) {
		const attacks = this._state.getAttacks();
		let attack = attacks.find(a => a.id === attackId);
		if (!attack && this._cachedAttacks?.length) {
			attack = this._cachedAttacks.find(a => a.id === attackId);
		}
		if (!attack && this._pendingSummonedWeaponThrow?.attackId === attackId) attack = this._pendingSummonedWeaponThrow.attack;
		// Check temporary attacks
		if (!attack) {
			const tempAttacks = this._state.getTemporaryAttacks?.() || [];
			attack = tempAttacks.find(a => a.id === attackId);
		}
		// Check active-state-granted attacks (e.g. Bee Zodiac Form)
		if (!attack) {
			const stateAttacks = this._state.getActiveStateAttacks?.() || [];
			attack = stateAttacks.find(a => a.id === attackId);
		}
		if (!attack || !attack.damage) return;
		const owner = this._page?._getResourceActionOwner?.();
		if (attack.sourceItem?._summonedSpell) {
			const pending = this._pendingSummonedWeaponThrow;
			const canFinishThrow = pending?.attackId === attackId
				&& pending.itemId === attack.sourceItem.id
				&& pending.castId === attack.sourceItem._summonedSpell.castId
				&& pending.turnId === this._state.queryTurnReceipt("summoned-weapon-throw").turnId
				&& this._state.getItemRaw(pending.itemId)?._summonedSpell?.status === "released";
			if (!this._state.isSummonedSpellWeaponAttack(attack) && !canFinishThrow) return;
		}

		const pendingBrutalStrike = this._getPendingBrutalStrikeForAttack(attackId);
		const brutalStrikeOutcome = pendingBrutalStrike
			? await this._pChooseBrutalStrikeOutcome(pendingBrutalStrike)
			: null;
		if (pendingBrutalStrike && !brutalStrikeOutcome) return;
		if (brutalStrikeOutcome) isCrit = isCrit || pendingBrutalStrike.isCrit;

		// Ask before any of the other prompts: Hand of Harm and combat methods can
		// spend resources, while dismissing this question must leave the roll untouched.
		const targetTypes = await this._pChooseTargetTypeContext(attack);
		if (targetTypes === null) return;

		// Per-component roll objects captured for the dice animation (each carries
		// {sides, rolls:[…]}). Populated as each damage component is rolled below.
		let sneakRollForAnim = null;
		const riderRollsForAnim = [];
		const extraRollsForAnim = [];
		let handOfHarmRollForAnim = null;
		let methodRollForAnim = null;

		// Monk: Hand of Harm — prompt BEFORE rolling damage for unarmed strikes
		// Per-turn limit only applies during active combat; outside combat always allow
		let handOfHarmDamage = 0;
		let handOfHarmFormula = null;
		if (attack.isUnarmedStrike) {
			const harmCalc = this._state.getFeatureCalculations?.() || {};
			const inCombat = this._state.isInCombat?.();
			const harmBlocked = inCombat && this._handOfHarmUsedThisTurn;
			if (harmCalc.hasHandOfHarm && !harmBlocked) {
				const accepted = await this._promptHandOfHarm(harmCalc);
				if (accepted) {
					handOfHarmFormula = harmCalc.handOfHarmDamage;
					const harmRoll = this._parseDamage(handOfHarmFormula);
					handOfHarmDamage = harmRoll.total;
					handOfHarmRollForAnim = harmRoll;
				}
			}
		}

		// Combat method effects (e.g. Wounding Strike) — prompt if weapon has active effect
		let methodEffectApplied = null;
		const activeMethodEffect = (this._state.getActiveCombatMethodEffects?.() || []).find(e => e.weaponId === attack.id);
		if (activeMethodEffect) {
			const accepted = await this._promptApplyMethodEffect(activeMethodEffect);
			if (accepted) {
				methodEffectApplied = activeMethodEffect;
			}
		} else {
			// No active effect yet — check for weapon-modifier methods targeting this weapon
			methodEffectApplied = await this._promptUseCombatMethod(attack);
		}
		const juggernautTarget = await this._pChooseJuggernautTargetContext(attack);

		const damageExpression = this._getAttackDamageExpression(attack);
		const chainedDamage = this._state.getChainedFuryDamageExplanation?.(attack.sourceItem?.id, {attack});
		const weaponDamageTypes = this._state.getWeaponDamageTypeChoices?.(attack.riteWeaponId || attack.id, attack.damageType) || [attack.damageType];
		let weaponDamageType = weaponDamageTypes[0];
		if (weaponDamageTypes.length > 1) {
			weaponDamageType = await InputUiUtil.pGetUserEnum({
				title: `${attack.name} — Choose Damage Type`,
				values: weaponDamageTypes,
				fnDisplay: it => it.charAt(0).toUpperCase() + it.slice(1),
				isResolveItem: true,
			});
			if (!weaponDamageType) return;
		}
		const brutalStrikeRoll = brutalStrikeOutcome
			? this._parseDamage(pendingBrutalStrike.damageDice, isCrit)
			: null;
		const brutalStrikeDamage = brutalStrikeRoll?.total || 0;
		const acceptedDeferredFlatDamageRider = await this._pSelectDeferredFlatDamageRiderForAttack(attack);
		const triggeredFeatDamage = await this._page._pRollTriggeredFeatDie?.({
			trigger: "damage",
			context: {
				damageSource: attack.isSpell ? "spell" : "weapon",
				attack,
				isCriticalHit: isCrit,
			},
			rollLabel: `${attack.name} damage`,
		});
		if (owner && !owner.isCurrent()) return this._page._warnResourceChange();
		const pendingMaximization = this._state.getPendingDamageMaximization?.();
		let destructiveWrathApplied = false;
		const rollTypedDamage = (formula, damageType, crit = isCrit) => {
			const maximize = !destructiveWrathApplied && this._state.canApplyPendingDamageMaximization?.(damageType);
			const roll = this._parseDamage(formula, crit, {maximize});
			if (maximize && this._state.consumePendingDamageMaximization?.(damageType)) destructiveWrathApplied = true;
			return roll;
		};
		const damageRoll = rollTypedDamage(damageExpression, weaponDamageType);
		const deferredFlatDamageRider = acceptedDeferredFlatDamageRider
			? this._state.consumeDeferredFlatDamageRider?.(acceptedDeferredFlatDamageRider)
			: null;
		// Exploding weapon dice (Brutal). Only the weapon's OWN dice explode — riders, sneak
		// attack and Doubleshot are separate rolls and are left alone. A maximized roll is
		// excluded: those dice were set to their maximum, not rolled to it.
		const explodedDice = (!destructiveWrathApplied && attack.sourceItem?.id != null
			&& this._state.getEffectiveItemBonuses?.(attack.sourceItem.id)?.explodingDamageDice)
			? this._explodeDamageDice(damageRoll)
			: [];
		const abilityResolution = this._state.getWeaponAbilityResolution?.(attack) || {
			modifier: this._state.getWeaponAbilityMod(attack),
			ability: attack.abilityMod || "str",
			source: null,
		};
		const abilityMod = abilityResolution.modifier;

		// Doubleshot (#20, S4-owned): a pending one-shot rider that grants +1 weapon
		// damage die on the NEXT ranged WEAPON attack. S4 owns the pending flag, the
		// rider lookup, the parse, AND the one-shot consume helper
		// (`_consumePendingWeaponDamageDie`) — which returns a weapon damage-die STRING
		// (e.g. "1d8") or null/undefined. S5 owns only this fold-in on the damage path
		// (S4 must not edit `_rollDamage`'s body), guaranteeing: (a) ranged-weapon
		// gating, (b) crit-doubling via `isCrit`, (c) the die is added to the weapon's
		// OWN damage-type total (not a separate fixed type). One-shot consumption lives
		// in the helper, so on a miss / no call the die is simply never spent. The `?.`
		// keeps this an inert no-op until S4 ships the helper.
		let doubleshotDamage = 0;
		let doubleshotRoll = null;
		let doubleshotDie = null;
		// Ranged gating MUST use the canonical classifier, not the raw `attack.isRanged`
		// flag: auto-generated (renderAttacks) and modal-built weapon attacks only set
		// `isMelee` (ranged → `isMelee:false`) and never carry an explicit `isRanged`, so
		// `attack.isRanged` is `undefined` for the very weapons Doubleshot targets. Using
		// `_getAttackRollKind` keeps this gate in agreement with the rider resolver
		// (`getDoubleshotRiderForAttack` → `_isMeleeWeaponAttack`); the helper still
		// self-gates (melee/spell/damage-format) and owns the one-shot consume.
		if (this._getAttackRollKind(attack).isRanged && !attack.isSpell) {
			doubleshotDie = this._consumePendingWeaponDamageDie?.(attack);
			if (doubleshotDie) {
				doubleshotRoll = this._parseDamage(doubleshotDie, isCrit);
				doubleshotDamage = doubleshotRoll.total;
			}
		}

		const standingDamage = this._state.getWeaponDisplayDamageBreakdown?.(attack) || {
			base: Number(attack.damageBonus) || 0,
			feature: (this._state.getNamedModifiersByType?.("damage", {includeConditional: false}) || [])
				.filter(mod => !mod.manual && !mod.isManual && !mod.requiresChoice && !mod.requiresActivation && !mod.oncePerTurn && mod.perTurn !== true && !mod.critOnly && !mod.onCrit)
				.reduce((sum, mod) => sum + (typeof mod.value === "number" ? mod.value : 0), 0),
			itemContributions: this._state.getItemWeaponScopedDamageContributions?.(attack) || [],
			externalItemContributions: this._state.getExternalItemDamageContributions?.(attack) || [],
			state: this._state.getBonusFromStates?.("damage", {weaponId: attack.riteWeaponId || attack.id}) || 0,
			rage: this._state.getRageDamageBonus?.(!attack.isRanged && !attack.isSpell, attack.abilityMod || "str") || 0,
			hybrid: 0,
		};
		const standingDamageTotal = standingDamage.total ?? (
			standingDamage.base
				+ standingDamage.feature
				+ standingDamage.itemContributions.reduce((sum, it) => sum + (it.value || 0), 0)
				+ standingDamage.externalItemContributions.reduce((sum, it) => sum + (it.value || 0), 0)
				+ standingDamage.state
				+ standingDamage.rage
				+ standingDamage.hybrid
		);
		const featureDamageBonus = standingDamage.feature;
		const itemWeaponDamageContribs = [
			...(standingDamage.itemContributions || []),
			...(standingDamage.externalItemContributions || []),
		];
		const stateDamageBonus = standingDamage.state;
		const rageBonus = standingDamage.rage;
		const hybridDamageBonus = standingDamage.hybrid;

		// Check for Sneak Attack
		let sneakAttackDamage = 0;
		let sneakAttackDice = "";
		let cunningStrikeEffects = [];
		const sneakAttackInfo = this._state.getFeatureCalculations?.()?.sneakAttack;
		if (this._canApplySneakAttack(attack, sneakAttackInfo)) {
			// Subtract Cunning Strike dice cost from SA dice
			const baseSneakDice = parseInt(sneakAttackInfo.dice) || 0;
			const csDiceCost = this._selectedCunningStrikes.reduce((sum, cs) => sum + cs.cost, 0);
			const effectiveDice = Math.max(0, baseSneakDice - csDiceCost);

			if (effectiveDice > 0) {
				const effectiveDiceStr = `${effectiveDice}d6`;
				const sneakRoll = this._parseDamage(effectiveDiceStr, isCrit);
				sneakAttackDamage = sneakRoll.total;
				sneakAttackDice = effectiveDiceStr;
				sneakRollForAnim = sneakRoll;
			}

			// Record CS effects for display
			if (this._selectedCunningStrikes.length) {
				const saveDC = 8 + this._state.getProficiencyBonus() + this._state.getAbilityMod("dex");
				cunningStrikeEffects = this._selectedCunningStrikes.map(cs => ({
					name: cs.name,
					cost: cs.cost,
					save: cs.save,
					saveDC,
					desc: cs.desc,
				}));
			}

			this._markSneakAttackUsedThisTurn();
		}

		// Weapon damage riders (Colossus Slayer, Focused Quarry, …) — generic per-rider
		// manual toggles, each once per turn, gated by the active Hunter's Prey option /
		// Primal Focus mode via getFeatureCalculations().weaponDamageRiders. Never
		// auto-applied: the trigger conditions ("target below max HP", "is your Quarry")
		// aren't knowable from attack data, so the player opts in per rider.
		let riderDamageTotal = 0;
		const riderParts = [];
		const usedRiderIds = [];
		const pendingItemRiderReceipts = [];
		const pendingStateRiders = this._pendingActiveStateDamageRiders?.attackId === attackId
			? this._pendingActiveStateDamageRiders.riders || []
			: [];
		for (const rider of pendingStateRiders) {
			const riderRoll = rollTypedDamage(rider.dice, rider.damageType || weaponDamageType);
			riderDamageTotal += riderRoll.total;
			riderParts.push({name: rider.name, dice: rider.dice, total: riderRoll.total, type: rider.damageType || weaponDamageType});
			riderRollsForAnim.push(riderRoll);
		}
		if (pendingStateRiders.length) this._pendingActiveStateDamageRiders = null;
		// Active ammunition (Bug #3): resolved once so its flat bonus folds into the
		// weapon-typed total and its dice ride the riderParts pipeline. Null = Regular.
		const ammoForDamage = !attack.isSpell ? this._getSelectedAmmoForWeapon(attack.sourceItem?.id) : null;
		const weaponDamageTypeForAmmo = weaponDamageType;
		let ammoFlatDamageBonus = 0;
		if (!attack.isSpell) {
			const weaponRiders = this._state.getFeatureCalculations?.()?.weaponDamageRiders || [];
			for (const rider of weaponRiders) {
				if (!this._weaponRiderEnabled[rider.id]) continue;
				if (!this._isWeaponDamageRiderEligible(rider, attack)) continue;
				// Most riders are once-per-turn; some (e.g. Terrorizing Force) apply on EVERY
				// hit (rider.perTurn === false) and are never marked used.
				const oncePerTurn = rider.perTurn !== false;
				if (oncePerTurn && !this._isRiderAvailableThisTurn(rider)) continue;
				const useCommit = oncePerTurn && rider.turnReceipt
					? this._markRiderUsedThisTurn(rider, {attackId: attack.id})
					: null;
				if (oncePerTurn && rider.turnReceipt && !useCommit?.committed) continue;
				let riderRoll;
				try {
					riderRoll = rollTypedDamage(rider.dice, rider.damageType || weaponDamageType);
				} catch (error) {
					if (useCommit?.receipt && typeof this._state?.rollbackTurnReceipt === "function") {
						this._state.rollbackTurnReceipt(useCommit.receipt);
					}
					throw error;
				}
				riderDamageTotal += riderRoll.total;
				riderParts.push({name: rider.name, dice: rider.dice, total: riderRoll.total, type: rider.damageType});
				riderRollsForAnim.push(riderRoll);
				usedRiderIds.push(rider.id);
				if (oncePerTurn && !rider.turnReceipt) this._markRiderUsedThisTurn(rider);
			}

			if (juggernautTarget === "construct") {
				const constructDice = this._state.getFeatureCalculations?.().demolishingMightConstructDamage;
				if (constructDice) {
					const constructRoll = rollTypedDamage(constructDice, weaponDamageType);
					riderDamageTotal += constructRoll.total;
					riderParts.push({name: "Demolishing Might", dice: constructDice, total: constructRoll.total, type: weaponDamageType});
					riderRollsForAnim.push(constructRoll);
				}
			}

			// Authored and upgrade dice share the typed rider pipeline. A crit-only
			// line is itself the critical bonus, so its dice are rolled only once.
			for (const rider of this._getWeaponUpgradeDamageRiders(attack)) {
				if (!rider?.dice) continue;
				const {criticalOnly, targetCreatureType, oncePerTurn} = rider.conditions || {};
				if (criticalOnly && !isCrit) continue;
				if (targetCreatureType && !targetTypes.includes(targetCreatureType.trim().toLowerCase())) continue;
				if (oncePerTurn && !this._isRiderAvailableThisTurn(rider)) continue;
				const riderRoll = this._parseDamage(rider.dice, isCrit && !criticalOnly);
				riderDamageTotal += riderRoll.total;
				riderParts.push({name: rider.source || "Weapon Upgrade", dice: rider.dice, total: riderRoll.total, type: rider.damageType});
				riderRollsForAnim.push(riderRoll);
				if (oncePerTurn) pendingItemRiderReceipts.push(rider.turnReceipt);
			}

			// Material damage riders. Two shapes, both authored per material:
			//
			// - `materialExtraDiceVsType` (Cold Iron: +1 weapon damage die vs fey) adds N of
			//   the WEAPON'S OWN dice, under the weapon's own damage type — the same "+1
			//   weapon damage die" idea Doubleshot implements above. Gated on the target
			//   type the player already answered once for this attack.
			// - `materialCritDamage` (Stout Blackwood: +1d4 on a crit) fires only on a crit,
			//   and is deliberately NOT crit-doubled: it IS the crit bonus, so doubling it
			//   would pay the critical out twice.
			const materialEff = attack.sourceItem?.id != null
				? (this._state.getEffectiveItemBonuses?.(attack.sourceItem.id) || {})
				: {};

			for (const rider of materialEff.materialExtraDiceVsType || []) {
				if (!targetTypes.includes(rider.creatureType)) continue;
				const singleDie = this._getSingleWeaponDie(damageExpression);
				if (!singleDie) continue;
				const count = Number(rider.dice) || 1;
				const formula = count > 1 ? `${count}${singleDie}` : `1${singleDie}`;
				const riderRoll = rollTypedDamage(formula, weaponDamageType);
				riderDamageTotal += riderRoll.total;
				riderParts.push({name: `${rider.name} (vs ${rider.creatureType})`, dice: formula, total: riderRoll.total, type: weaponDamageType});
				riderRollsForAnim.push(riderRoll);
			}

			if (isCrit && materialEff.materialCritDamage?.dice) {
				const critRider = materialEff.materialCritDamage;
				// `damageType: null` means "the weapon's own type" — only this site knows it.
				const critType = critRider.damageType || weaponDamageType;
				const riderRoll = this._parseDamage(critRider.dice, false);
				riderDamageTotal += riderRoll.total;
				riderParts.push({name: `${critRider.name} (crit)`, dice: critRider.dice, total: riderRoll.total, type: critType});
				riderRollsForAnim.push(riderRoll);
			}

			for (const rider of this._state.getGemstoneDamageRidersForAttack?.(attack, {targetTypes}) || []) {
				if (!rider?.dice) continue;
				const riderId = `gemstone:${rider.gemInstanceId}`;
				if (rider.perTurn && !this._isRiderAvailableThisTurn(riderId)) continue;
				const damageType = rider.damageType === "weapon" ? weaponDamageType : rider.damageType;
				const riderRoll = rollTypedDamage(rider.dice, damageType);
				riderDamageTotal += riderRoll.total;
				riderParts.push({name: rider.sourceName, dice: rider.dice, total: riderRoll.total, type: damageType});
				riderRollsForAnim.push(riderRoll);
				usedRiderIds.push(riderId);
				if (rider.perTurn) this._markRiderUsedThisTurn(riderId);
			}

			// Active ammunition damage (Bug #3): the selected quiver ammo's bonuses
			// ride this weapon's damage. Any DICE it carries (bonusWeaponDamage dice
			// or an "extra NdM <type> damage" phrase in its entries text) join the
			// SAME riderParts pipeline so they crit-double (via `isCrit`) and report
			// under their own type; its FLAT bonus (bonusWeapon's +X, or a flat
			// bonusWeaponDamage) folds into the weapon's own damage type below. The
			// round is consumed on this damage roll (after the result), never here.
			if (ammoForDamage) {
				ammoFlatDamageBonus = this._getAmmoFlatDamageBonus(ammoForDamage);
				const ammoDice = this._extractAmmoBonusDamage(ammoForDamage);
				if (ammoDice?.dice) {
					const ammoRoll = this._parseDamage(ammoDice.dice, isCrit);
					riderDamageTotal += ammoRoll.total;
					riderParts.push({name: ammoForDamage.name, dice: ammoDice.dice, total: ammoRoll.total, type: ammoDice.type || weaponDamageTypeForAmmo});
					riderRollsForAnim.push(ammoRoll);
				}
			}
		}

		// Magic item crit damage bonus (e.g., bonusWeaponCritDamage on the weapon)
		let critDamageBonus = 0;
		if (isCrit && attack.sourceItem?.bonusWeaponCritDamage) {
			critDamageBonus = attack.sourceItem.bonusWeaponCritDamage;
		}

		// Spell damage bonus from magic items (e.g., Wand of the War Mage, Rod of the Pact Keeper)
		let spellDamageBonus = 0;
		if (attack.isSpell) {
			spellDamageBonus = this._state.getItemBonus?.("spellDamage") || 0;
		}

		const totalBonus = abilityMod + standingDamageTotal + critDamageBonus + spellDamageBonus + ammoFlatDamageBonus + (deferredFlatDamageRider?.value || 0);

		// Get extra damage dice from active states (e.g., Hex, Flame Tongue)
		const isMeleeForExtraDamage = this._getAttackRollKind(attack).isMelee && !attack.isSpell;
		const extraDamageEntries = (this._state.getExtraDamageFromStates?.() || [])
			.filter(entry => !entry.weaponId || entry.weaponId === (attack.riteWeaponId || attack.id))
			.filter(entry => !attack.isSpell || !entry.isCrimsonRite)
			// `meleeOnly` riders (e.g. Steel Hawk's Launch bonus damage) only apply to
			// melee weapon attacks.
			.filter(entry => !entry.meleeOnly || isMeleeForExtraDamage);
		let extraDamageTotal = 0;
		const extraDamageParts = [];
		for (const entry of extraDamageEntries) {
			let extraRoll = this._parseDamage(entry.dice, isCrit);
			if (entry.isCrimsonRite && this._state.canUseSanguineMasteryReroll?.()) {
				const reroll = this._parseDamage(entry.dice, isCrit);
				if (reroll.total > extraRoll.total) extraRoll = reroll;
				this._state.markSanguineMasteryRerollUsed?.();
			}
			extraDamageTotal += extraRoll.total;
			extraDamageParts.push({dice: entry.dice, total: extraRoll.total, type: entry.damageType, source: entry.source});
			extraRollsForAnim.push(extraRoll);
		}

		// Roll ongoing damage from combat method effect (e.g. Wounding Strike 1d4)
		let methodEffectDamage = 0;
		let methodEffectFormula = null;
		if (methodEffectApplied?.ongoingDamage) {
			methodEffectFormula = methodEffectApplied.ongoingDamage;
			const methodRoll = this._parseDamage(methodEffectFormula);
			methodEffectDamage = methodRoll.total;
			methodRollForAnim = methodRoll;
		}

		// Channeled-spell on-hit rider (Booming/Green-Flame Blade). Armed by the per-weapon
		// ✨ button AFTER its attack roll; consumed by the FIRST matching weapon damage roll.
		// Added as a SEPARATE damage type (its own crit handling + display), like Hand of Harm.
		const channelRiderResult = this._resolveChannelRiderDamage(attack, attackId, isCrit);
		const {
			channelSpell,
			channelSpellRoll,
			riderMatched,
			maximized: channelSpellMaximized,
			triggeredEffects: channelSpellTriggeredEffects = [],
		} = channelRiderResult;
		let {channelSpellDamage} = channelRiderResult;
		const arcaneFirearmResult = await this._pApplyEfaArcaneFirearmToChannelRider({
			channelSpell,
			channelSpellDamage,
		});
		if (arcaneFirearmResult?.ok) channelSpellDamage = arcaneFirearmResult.total;

		// Weapon damage riders carry their own damage type (e.g. Hellish Avenger → fire,
		// Terrorizing Force → a chosen element). Riders whose type differs from the weapon's
		// must be reported under THEIR type, not folded into the weapon-typed total (bugs
		// #10/#12: Terrorizing Force / Hellish Avenger printed the weapon's type). Riders with
		// no type (Colossus Slayer, Focused Quarry, …) share the weapon's type as before.
		let riderSameTypeTotal = 0;
		const riderTypedParts = [];
		for (const rp of riderParts) {
			if (!rp.type || rp.type === weaponDamageType) riderSameTypeTotal += rp.total;
			else riderTypedParts.push(rp);
		}
		const riderDiffTypeTotal = riderDamageTotal - riderSameTypeTotal;

		const {damage: battleMasterDamage, name: battleMasterName} = this._consumeBattleMasterDamage(attackId, isCrit);
		const baseDamageTotal = damageRoll.total + totalBonus + sneakAttackDamage + extraDamageTotal + riderSameTypeTotal + doubleshotDamage + battleMasterDamage + brutalStrikeDamage;
		const totalBeforeTargetMultiplier = baseDamageTotal
			+ riderDiffTypeTotal
			+ handOfHarmDamage
			+ methodEffectDamage
			+ channelSpellDamage
			+ (triggeredFeatDamage?.roll || 0);
		const targetMultiplier = ["object", "structure"].includes(juggernautTarget)
			? (this._state.getFeatureCalculations?.().demolishingMightObjectMultiplier || 1)
			: 1;
		const total = totalBeforeTargetMultiplier * targetMultiplier;
		let juggernautOutcome = "";

		// Build subtitle with breakdown
		const abilityLabel = abilityResolution.source
			? `${abilityResolution.ability.toUpperCase()} via ${abilityResolution.source}`
			: String(abilityResolution.ability || attack.abilityMod || "str").toUpperCase();
		let subtitle = `${damageExpression}${isCrit ? " (crit)" : ""} + ${abilityMod} (${abilityLabel})`;
		if (explodedDice.length) subtitle += ` <strong style="color:#f39c12">+ ${explodedDice.reduce((a, b) => a + b, 0)} (exploding: ${explodedDice.join(", ")})</strong>`;
		if (attack.damageBonus) subtitle += ` + ${attack.damageBonus} (weapon)`;
		if (featureDamageBonus) subtitle += ` + ${featureDamageBonus} (features)`;
		for (const c of itemWeaponDamageContribs) subtitle += ` + ${c.value} (${c.name})`;
		if (rageBonus) subtitle += ` + ${rageBonus} (rage)`;
		if (stateDamageBonus) subtitle += ` + ${stateDamageBonus} (states)`;
		if (hybridDamageBonus) subtitle += ` + ${hybridDamageBonus} (hybrid transformation)`;
		if (critDamageBonus) subtitle += ` + ${critDamageBonus} (crit bonus)`;
		if (spellDamageBonus) subtitle += ` + ${spellDamageBonus} (spell item)`;
		if (ammoFlatDamageBonus) subtitle += ` + ${ammoFlatDamageBonus} (${ammoForDamage?.name || "ammunition"})`;
		if (deferredFlatDamageRider) subtitle += ` + ${deferredFlatDamageRider.value} (${deferredFlatDamageRider.name})`;
		if (sneakAttackDamage) subtitle += ` + ${sneakAttackDamage} (sneak attack ${sneakAttackDice})`;
		for (const rp of riderParts) {
			subtitle += ` + ${rp.total} (${rp.name} ${rp.dice}${rp.type ? ` ${rp.type}` : ""})`;
		}
		for (const ep of extraDamageParts) {
			subtitle += ` + ${ep.total} (${ep.source}${ep.type ? ` ${ep.type}` : ""})`;
		}
		// Doubleshot rides under the weapon's own damage type, so it is itemized BEFORE
		// the trailing weapon-type word below.
		if (doubleshotDamage) subtitle += ` + ${doubleshotDamage} (Doubleshot 2nd arrow ${doubleshotDie})`;
		if (battleMasterDamage) subtitle += ` + ${battleMasterDamage} (${battleMasterName})`;
		if (brutalStrikeRoll) subtitle += ` + ${brutalStrikeDamage} (Brutal Strike ${isCrit ? `${brutalStrikeRoll.numDice}d10` : pendingBrutalStrike.damageDice} ${weaponDamageType})`;
		subtitle += ` ${weaponDamageType}`;
		if (chainedDamage?.text) subtitle += ` | ${CharacterSheetClassUtils.escapeHtml(chainedDamage.text)}`;
		if (brutalStrikeOutcome) subtitle += ` | ${CharacterSheetClassUtils.escapeHtml(brutalStrikeOutcome.text)}`;
		if (handOfHarmDamage) subtitle += ` | <strong style="color:#9b59b6">+${handOfHarmDamage} necrotic</strong> (Hand of Harm ${handOfHarmFormula})`;
		if (methodEffectDamage) subtitle += ` | <strong style="color:#c44">+${methodEffectDamage} ongoing</strong> (${methodEffectApplied.name} ${methodEffectFormula}${methodEffectApplied.ongoingSaveType ? `, ${methodEffectApplied.ongoingSaveType.charAt(0).toUpperCase() + methodEffectApplied.ongoingSaveType.slice(1)} DC ${methodEffectApplied.saveDc} to end` : ""})`;
		if (channelSpellDamage) subtitle += ` | <strong style="color:#e056fd">+${channelSpellDamage} ${channelSpell.damageType}</strong> (${channelSpell.spellName} on hit ${channelSpell.dice}${arcaneFirearmResult?.ok ? ` + Arcane Firearm 1d8 (${arcaneFirearmResult.firearmRoll})` : ""})`;
		if (triggeredFeatDamage) subtitle += ` | ${triggeredFeatDamage.sourceName} ${triggeredFeatDamage.die}: +${triggeredFeatDamage.roll} untyped`;
		if (channelSpellMaximized) subtitle += " | <strong>Destructive Wrath: maximized</strong>";
		if (destructiveWrathApplied) subtitle += " | <strong>Destructive Wrath: maximized</strong>";
		if (targetMultiplier > 1) subtitle += ` | <strong>Demolishing Might: ×${targetMultiplier} vs ${juggernautTarget}</strong>`;
		const damageRollFollowup = CharacterSheetModal.buildRollFollowup({
			label: `${attack.name} Damage`,
			total,
			breakdown: Renderer.stripTags(subtitle).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
			outcome: isCrit ? "Critical-hit damage" : "",
		});
		juggernautOutcome = await this._pResolveJuggernautHitEffects(attack, {rollFollowup: damageRollFollowup});
		if (juggernautOutcome) subtitle += ` | ${juggernautOutcome}`;
		const triggeredDamageTypes = new Set([weaponDamageType, ...riderParts.map(it => it.type), channelSpell?.damageType].filter(Boolean));
		const triggeredEffects = [...triggeredDamageTypes].flatMap(type => this._state.getTriggeredDamageEffects?.(type) || []);
		triggeredEffects.push(...channelSpellTriggeredEffects);
		const thunderboltStrike = triggeredEffects.find(it => it.type === "forcedMovement");
		if (thunderboltStrike) subtitle += ` | Thunderbolt Strike: may push a ${thunderboltStrike.maxTargetSize} or smaller target up to ${thunderboltStrike.distance} ft ${thunderboltStrike.direction}`;

		// Append Cunning Strike effects to subtitle
		if (cunningStrikeEffects.length) {
			const csDesc = cunningStrikeEffects.map(cs => {
				if (cs.save) return `${cs.name} (DC ${cs.saveDC} ${cs.save.toUpperCase()})`;
				return cs.name;
			}).join(", ");
			subtitle += ` | Cunning Strike: ${csDesc}`;
		}

		// Show result — separate damage types in title when multi-type damage is present
		const typedExtras = [];
		// Differently-typed weapon riders (e.g. Terrorizing Force psychic, Hellish Avenger fire)
		// surface under their own type so the title reflects the real damage breakdown.
		for (const rp of riderTypedParts) typedExtras.push(`${rp.total} ${rp.type}`);
		if (handOfHarmDamage) typedExtras.push(`${handOfHarmDamage} necrotic`);
		if (methodEffectDamage) typedExtras.push(`${methodEffectDamage} ongoing`);
		if (channelSpellDamage) typedExtras.push(`${channelSpellDamage} ${channelSpell.damageType}`);
		let totalTitle;
		if (typedExtras.length) {
			const displayedExtras = [...typedExtras];
			if (triggeredFeatDamage) displayedExtras.push(`${triggeredFeatDamage.roll} untyped`);
			totalTitle = `${baseDamageTotal} ${weaponDamageType} + ${displayedExtras.join(" + ")} = ${totalBeforeTargetMultiplier}`;
		}
		if (targetMultiplier > 1) totalTitle = `${totalTitle || totalBeforeTargetMultiplier} × ${targetMultiplier} = ${total}`;
		// Collect the actual dice rolled (count + type + per-die values) so the
		// animation reflects the real roll (e.g. 1d8 + 2d6 sneak) rather than a
		// single hard-coded d20. Each damage component contributes a group.
		const diceGroups = [];
		this._pushDiceGroup(diceGroups, damageRoll);
		this._pushDiceGroup(diceGroups, brutalStrikeRoll);
		this._pushDiceGroup(diceGroups, doubleshotRoll);
		this._pushDiceGroup(diceGroups, sneakRollForAnim);
		for (const rr of riderRollsForAnim) this._pushDiceGroup(diceGroups, rr);
		for (const er of extraRollsForAnim) this._pushDiceGroup(diceGroups, er);
		this._pushDiceGroup(diceGroups, handOfHarmRollForAnim);
		this._pushDiceGroup(diceGroups, methodRollForAnim);
		this._pushDiceGroup(diceGroups, channelSpellRoll);
		this._pushDiceGroup(diceGroups, arcaneFirearmResult?.rollForAnimation);
		if (triggeredFeatDamage) {
			const sides = Number(/^d(\d+)$/i.exec(triggeredFeatDamage.die)?.[1] || 0);
			if (sides) this._pushDiceGroup(diceGroups, {sides, rolls: [triggeredFeatDamage.roll]});
		}
		await this._page.pAnimateDamageDice?.(diceGroups);

		const committedItemRiderReceipts = [];
		for (const descriptor of pendingItemRiderReceipts) {
			const result = this._state.commitTurnReceipt?.(descriptor, {trackOnlyInCombat: true});
			if (!result?.committed) {
				for (const receipt of committedItemRiderReceipts) this._state.rollbackTurnReceipt(receipt);
				throw new Error(`Could not commit damage rider turn receipt: ${result?.reason || "receipt API unavailable"}`);
			}
			if (result.receipt) committedItemRiderReceipts.push(result.receipt);
		}
		try {
			this._page.showDiceResult({
				title: `${attack.name} Damage`,
				roll: damageRoll.total + sneakAttackDamage + riderDamageTotal + doubleshotDamage + brutalStrikeDamage + (triggeredFeatDamage?.roll || 0),
				modifier: totalBonus,
				total: totalTitle || total,
				subtitle,
			});
		} catch (error) {
			for (const receipt of committedItemRiderReceipts) this._state.rollbackTurnReceipt(receipt);
			throw error;
		}
		const paidMaximization = destructiveWrathApplied || channelSpellMaximized;
		if (committedItemRiderReceipts.length && !paidMaximization) this._page.saveCharacter?.();
		if (channelSpell?.committedSpellCastReceipt && channelSpellDamage > 0) {
			const spellController = this._page._spells;
			const evidence = spellController?._getCommittedSpellDamageEvidence({
				damageResult: {total: channelSpellDamage, damageType: channelSpell.damageType},
			});
			if (this._state.recordImprovedPotentSpellcastingDamage(channelSpell.committedSpellCastReceipt, evidence)) {
				spellController.stageImprovedPotentSpellcasting(channelSpell.committedSpellCastReceipt);
			}
		}
		if (pendingBrutalStrike) this._pendingBrutalStrike = null;
		if (this._pendingSummonedWeaponThrow?.attackId === attackId) {
			this._pendingSummonedWeaponThrow = null;
			this.renderAttacks?.();
		}

		// Auto-disable sneak attack after use (once per turn)
		if (sneakAttackDamage > 0 || cunningStrikeEffects.length) {
			this._sneakAttackEnabled = false;
			this._sneakAttackHasAdjacentAlly = false;
			this._resetCunningStrikeSelections();
			this._renderSneakAttackToggle?.();
		}

		// Auto-disable used weapon damage riders after the roll (once-per-turn riders only;
		// every-hit riders like Terrorizing Force stay enabled so they keep applying).
		if (usedRiderIds.length) {
			const ridersById = Object.fromEntries((this._state.getFeatureCalculations?.()?.weaponDamageRiders || []).map(r => [r.id, r]));
			let changed = false;
			usedRiderIds.forEach(id => {
				if (ridersById[id]?.perTurn === false) return;
				this._weaponRiderEnabled[id] = false;
				changed = true;
			});
			if (changed) this._renderWeaponDamageRiders?.();
		}

		// Consume the channeled-spell on-hit rider — it rides exactly ONE damage roll for its
		// weapon. Clear whenever it matched this attack, even below level 5 (no on-hit dice yet).
		if (riderMatched) this._clearPendingSpellRider();

		// Active ammunition (Bug #3): a selected quiver ammo is consumed EXACTLY ONCE
		// here — on the damage roll, never on the attack roll. If that empties the
		// stack, revert the weapon's selection to "Regular" so a depleted ammo isn't
		// silently re-fired. Persist + refresh the Inventory tab and quiver so counts
		// don't look stale / reset on reload.
		if (ammoForDamage) {
			const weaponId = attack.sourceItem?.id;
			if (this._state.consumeAmmunition?.(ammoForDamage.id, 1)) {
				const remaining = this._state.getEffectiveAmmoCount?.(
					this._state.getItems?.().find(i => i.id === ammoForDamage.id),
				) ?? 0;
				if (remaining <= 0) this._state.setSelectedAmmoId?.(weaponId, null);
				if (!paidMaximization) this._page?.saveCharacter?.();
				this._page?._inventory?.render?.();
				this.renderCombatQuiver?.();
				// Re-render the attack rows so the per-weapon ammo selector reflects the
				// decremented count (and drops a now-depleted ammo / reverts to Regular).
				// Without this the <select> keeps a stale count until a full page refresh.
				this.renderAttacks?.();
			}
		}
		if (paidMaximization) {
			if (owner) await this._page._pFinishResourceAction(owner, `${pendingMaximization.sourceName} · ${pendingMaximization.resourceCost} ${pendingMaximization.resourceName} spent`);
			else await this._page.saveCharacter?.();
		}
		await this._pOfferEfaLightningLauncherGlimmerAfterDamage(attack, {rollFollowup: damageRollFollowup});
	}

	async _pOfferEfaLightningLauncherGlimmerAfterDamage (attack, {rollFollowup = null} = {}) {
		const expectedAttackId = "efa-armorer:infiltrator:lightning-launcher";
		const stableAttackId = attack?.sourceItem?._efaArmorerWeaponId || attack?.id;
		if (stableAttackId !== expectedAttackId) return;
		if (!this._state.getFeatureCalculations?.().hasEfaLightningLauncherGlimmer) return;
		await this._pOfferTargetEffect(
			{attack, rollFollowup},
			{
				id: "efa-armorer-lightning-launcher-glimmer",
				name: "Lightning Launcher Glimmer",
				targetAware: true,
				allowTrackOnly: false,
				targetEffect: {
					source: "efa-armorer-lightning-launcher-glimmer",
					effect: "glimmer",
					attackId: expectedAttackId,
				},
				description: "The damaged creature sheds dim light for 5 feet and has disadvantage on attack rolls against you until the start of your next turn.",
			},
		);
	}

	async _pChooseJuggernautTargetContext (attack) {
		const calc = this._state.getFeatureCalculations?.() || {};
		if (!calc.hasDemolishingMight || attack.isSpell || !this._getAttackRollKind(attack).isMelee) return "normal";
		const choice = await this._showCombatActionChoiceModal(
			{name: "Demolishing Might — Target"},
			[
				{id: "normal", name: "Creature", description: "Resolve normal weapon damage."},
				{id: "construct", name: "Construct", description: `Add ${calc.demolishingMightConstructDamage} weapon damage (doubled on a critical hit).`},
				{id: "object", name: "Object", description: `Double the final damage total (×${calc.demolishingMightObjectMultiplier}).`},
				{id: "structure", name: "Structure", description: `Double the final damage total (×${calc.demolishingMightObjectMultiplier}).`},
			],
		);
		return choice?.id || "normal";
	}

	async _pResolveJuggernautHitEffects (attack, {rollFollowup = null} = {}) {
		const calc = this._state.getFeatureCalculations?.() || {};
		if (!calc.hasThunderousBlows
				|| !this._state.isStateTypeActive?.("rage")
				|| attack.isSpell
				|| !this._getAttackRollKind(attack).isMelee) return "";
		const pChoose = (feature, choices) => rollFollowup
			? this._showCombatActionChoiceModal(feature, choices, null, {rollFollowup})
			: this._showCombatActionChoiceModal(feature, choices);

		const usePush = await pChoose(
			{name: "Thunderous Blows"},
			[
				{id: "push", name: "Push", description: `Push the target up to ${calc.thunderousBlowsDistance} feet.`},
				{id: "skip", name: "Do Not Push", description: "Resolve the hit without forced movement."},
			],
		);
		if (usePush?.id !== "push") return "";

		const distances = [];
		for (let distance = 5; distance <= calc.thunderousBlowsDistance; distance += 5) {
			distances.push({id: `${distance}`, name: `${distance} ft`, description: `Push the target ${distance} feet.`});
		}
		const distanceChoice = await pChoose({name: "Thunderous Blows — Distance"}, distances);
		if (!distanceChoice) return "";
		const distance = Number(distanceChoice.id);
		const directionChoice = await pChoose(
			{name: "Thunderous Blows — Direction"},
			[
				{id: "away", name: "Away", description: "Push directly away from you."},
				{id: "left", name: "Left", description: "Push to your left."},
				{id: "right", name: "Right", description: "Push to your right."},
				{id: "toward", name: "Toward", description: "Push toward you."},
			],
		);
		if (!directionChoice) return "";

		const sizeChoice = await pChoose(
			{name: "Thunderous Blows — Target Size"},
			[
				{id: "large", name: "Large or Smaller", description: "The push succeeds without a save."},
				{id: "huge", name: "Huge or Larger", description: `The target must fail a DC ${calc.juggernautSaveDc} Strength save.`},
			],
		);
		let pushed = true;
		let saveText = "";
		if (sizeChoice?.id === "huge") {
			const saveChoice = await pChoose(
				{name: `Thunderous Blows — DC ${calc.juggernautSaveDc} Strength Save`},
				[
					{id: "fail", name: "Failed Save", description: "Apply the push."},
					{id: "success", name: "Successful Save", description: "The target resists the push."},
				],
			);
			pushed = saveChoice?.id === "fail";
			saveText = `; Huge+ target ${pushed ? "failed" : "passed"} DC ${calc.juggernautSaveDc} STR`;
		}
		if (!pushed) return `Thunderous Blows: no push${saveText}`;

		let outcome = `Thunderous Blows: pushed ${distance} ft ${directionChoice.id}${saveText}`;
		if (!calc.hasHurricaneStrike || distance < 5 || !this._isActionTypeAvailable("reaction")) return outcome;

		const hurricaneChoice = await pChoose(
			{name: "Hurricane Strike"},
			[
				{id: "use", name: "Use Reaction", description: "Leap into the vacated space; the target makes the same Strength save against being knocked Prone."},
				{id: "skip", name: "Keep Reaction", description: "Do not leap or attempt to knock the target Prone."},
			],
		);
		if (hurricaneChoice?.id !== "use") return outcome;
		this._consumeActionType("reaction");
		const hurricaneSave = await pChoose(
			{name: `Hurricane Strike — DC ${calc.juggernautSaveDc} Strength Save`},
			[
				{id: "fail", name: "Failed Save", description: "The target is knocked Prone."},
				{id: "success", name: "Successful Save", description: "The target remains standing."},
			],
		);
		const prone = hurricaneSave?.id === "fail";
		outcome += `; Hurricane Strike reaction spent, leap resolved, target ${prone ? "Prone" : "standing"} (DC ${calc.juggernautSaveDc} STR); one ally may spend its reaction to make a melee attack`;
		return outcome;
	}

	_isSneakAttackWeaponEligible (attack) {
		if (!attack || attack.isSpell) return false;

		if (attack.isRanged) return true;
		if (attack.abilityMod === "dex" || attack.abilityMod === "finesse") return true;

		const properties = attack.properties || [];
		return properties.includes("F") || properties.includes("T")
			|| properties.some?.(prop => typeof prop === "string" && /^(F|T)(\||$)/.test(prop));
	}

	_isSneakAttackAvailableThisTurn () {
		if (!this._state?.isInCombat?.()) return true;

		const round = this._state.getCombatRound?.() || 0;
		if (!round) return true;
		return this._lastSneakAttackRoundUsed !== round;
	}

	_markSneakAttackUsedThisTurn () {
		if (!this._state?.isInCombat?.()) return;
		const round = this._state.getCombatRound?.() || 0;
		if (!round) return;
		this._lastSneakAttackRoundUsed = round;
	}

	_isRiderAvailableThisTurn (riderOrId) {
		const rider = typeof riderOrId === "object" ? riderOrId : null;
		const riderId = rider?.id || riderOrId;
		if (rider?.turnReceipt) {
			if (typeof this._state?.queryTurnReceipt !== "function") return false;
			const query = rider.turnReceipt.trackOnlyInCombat
				? this._state.queryTurnReceipt(rider.turnReceipt.key, {trackOnlyInCombat: true})
				: this._state.queryTurnReceipt(rider.turnReceipt.key);
			return !!query?.ok && !query.used;
		}
		if (!this._state?.isInCombat?.()) return true;
		const round = this._state.getCombatRound?.() || 0;
		if (!round) return true;
		return this._lastRiderRoundUsed[riderId] !== round;
	}

	_markRiderUsedThisTurn (riderOrId, {attackId = null} = {}) {
		const rider = typeof riderOrId === "object" ? riderOrId : null;
		const riderId = rider?.id || riderOrId;
		if (rider?.turnReceipt) {
			if (typeof this._state?.commitTurnReceipt !== "function") {
				return {ok: false, committed: false, reason: "turnReceiptApiUnavailable", receipt: null};
			}
			const descriptor = {
				...rider.turnReceipt,
				metadata: {
					...(rider.turnReceipt.metadata || {}),
					...(attackId ? {attackId} : {}),
				},
			};
			return rider.turnReceipt.trackOnlyInCombat
				? this._state.commitTurnReceipt(descriptor, {trackOnlyInCombat: true})
				: this._state.commitTurnReceipt(descriptor);
		}
		if (!this._state?.isInCombat?.()) return {ok: true, committed: true, receipt: null};
		const round = this._state.getCombatRound?.() || 0;
		if (!round) return;
		this._lastRiderRoundUsed[riderId] = round;
		return {ok: true, committed: true, receipt: null};
	}

	_isSneakAttackContextDisadvantaged (attackId) {
		if (!this._lastAttackContext || this._lastAttackContext.attackId !== attackId) return false;
		return this._lastAttackContext.mode === "disadvantage" || this._lastAttackContext.hasDisadvantage;
	}

	_isSneakAttackContextAdvantaged (attackId) {
		if (!this._lastAttackContext || this._lastAttackContext.attackId !== attackId) return false;
		return this._lastAttackContext.mode === "advantage" || this._lastAttackContext.hasAdvantage;
	}

	_isSneakAttackTriggerSatisfied (attackId, {showWarnings = true, isMelee = true} = {}) {
		const hasAdvantage = this._isSneakAttackContextAdvantaged(attackId);
		const hasDisadvantage = this._isSneakAttackContextDisadvantaged(attackId);

		if (hasDisadvantage) {
			if (showWarnings) {
				JqueryUtil.doToast({
					type: "warning",
					content: "Sneak Attack can't apply when this attack has disadvantage.",
				});
			}
			return false;
		}

		if (hasAdvantage || this._sneakAttackHasAdjacentAlly) return true;

		// An active state may licence Sneak Attack without the usual trigger — the
		// Belly Dancer's Dance of the Country lets you Sneak Attack creatures within
		// melee range without needing advantage. Generic via the
		// `sneakAttackWithoutAdvantage` state effect.
		if (this._state.canSneakAttackWithoutAdvantage?.({isMelee})) return true;

		if (showWarnings) {
			JqueryUtil.doToast({
				type: "warning",
				content: "Sneak Attack requires advantage or an adjacent ally threatening the target.",
			});
		}
		return false;
	}

	_resetTurnActionUsage () {
		this._turnActionUsage = {action: false, bonus: false, reaction: false};
		this.resetTurnAttackUsage();
		this._handOfHarmUsedThisTurn = false;
		this._relentlessUsedThisTurn = false;
		this._pendingBattleMasterDamage = null;
		this._pendingBattleMasterAttackAdvantage = false;
	}

	resetTurnAttackUsage () {
		this._turnAttackUsage = {
			hasAttackAction: false,
			attackActionCount: 0,
			attackActionFeatureIds: new Set(),
			lastAttack: null,
			replacements: new Map(),
		};
	}

	toggleSummonedWeaponDimTarget (attack) {
		if (!this._state.getSummonedSpellWeaponAttackBenefits?.(attack)?.targetLightAdvantage) return false;
		this._summonedWeaponDimTargets ||= new Set();
		const id = attack.sourceItem.id;
		if (this._summonedWeaponDimTargets.has(id)) this._summonedWeaponDimTargets.delete(id);
		else this._summonedWeaponDimTargets.add(id);
		this.renderAttacks();
		return true;
	}

	async rollSummonedSpellWeaponAttack (attack, event, opts = {}) {
		if (!this._state.isSummonedSpellWeaponAttack(attack)) return false;
		this._cachedAttacks = [...(this._cachedAttacks || []).filter(it => it.id !== attack.id), attack];
		return this._rollAttack(attack.id, event, opts);
	}

	getPendingSummonedWeaponThrow () {
		const pending = this._pendingSummonedWeaponThrow;
		if (!pending) return null;
		if (pending.turnId === this._state.queryTurnReceipt("summoned-weapon-throw").turnId
			&& this._state.getItemRaw(pending.itemId)?._summonedSpell?.status === "released") return pending;
		this._pendingSummonedWeaponThrow = null;
		return null;
	}

	canUseBattleMasterAction (actionType) {
		return this._isActionTypeAvailable(actionType);
	}

	canUseBattleMasterManeuver (definition) {
		if (definition?.damageTiming === "nextAttack") return !this._pendingBattleMasterDamage;
		if (!definition?.attackBound) return true;
		const rollId = this._lastAttackContext?.rollId;
		return rollId != null && this._battleMasterManeuverRollId !== rollId;
	}

	consumeBattleMasterAction (actionType) {
		this._consumeActionType(actionType);
	}

	canUseRelentless () {
		return !!this._state.getFeatureCalculations?.().relentlessDie
			&& (!this._state.isInCombat?.() || !this._relentlessUsedThisTurn);
	}

	consumeBattleMasterCheckBonus (rollType) {
		const pending = this._pendingBattleMasterCheck;
		if (!pending?.targets?.includes(rollType)) return null;
		this._pendingBattleMasterCheck = null;
		return pending;
	}

	_consumeBattleMasterDamage (attackId, isCrit = false) {
		const pending = this._pendingBattleMasterDamage;
		this._pendingBattleMasterDamage = null;
		if (!pending
			|| pending.rollId !== this._lastAttackContext?.rollId
			|| this._lastAttackContext?.attackId !== attackId) return {damage: 0, name: null};
		const criticalDamage = isCrit ? this._parseDamage(pending.die || "d8").total : 0;
		return {damage: pending.roll + criticalDamage, name: pending.name};
	}

	applyBattleMasterManeuver ({feature, definition, roll, die = "d8", dc = null, modifier = 0, modifierAbility = null, target = "self", usedRelentless = false}) {
		if (definition.action && definition.action !== "special") this._consumeActionType(definition.action);
		if (usedRelentless && this._state.isInCombat?.()) this._relentlessUsedThisTurn = true;
		if (definition.attackBound && this._lastAttackContext?.rollId != null) {
			this._battleMasterManeuverRollId = this._lastAttackContext.rollId;
		}

		if (definition.rollKind === "attack" && this._lastAttackContext?.total != null) {
			const adjusted = this._lastAttackContext.total + roll;
			this._page._showDiceResult?.(
				`${feature.name} — Adjusted Attack`,
				adjusted,
				`${this._lastAttackContext.total} + ${roll} Superiority Die`,
			);
		} else if (definition.rollKind === "damage") {
			this._pendingBattleMasterDamage = {
				name: feature.name,
				roll,
				die,
				rollId: definition.damageTiming === "nextAttack" ? null : this._lastAttackContext?.rollId,
			};
			if ((feature.name || "").toLowerCase() === "feinting attack") this._pendingBattleMasterAttackAdvantage = true;
		} else if (definition.rollKind === "allyDamage" || definition.rollKind === "secondaryDamage") {
			this._page._showDiceResult?.(`${feature.name} — Damage`, roll, `${roll} Superiority Die damage`);
		} else if (definition.rollKind === "allyTempHp") {
			const fighterLevel = this._state.getClassLevel("Fighter") || 0;
			const levelBonus = Math.floor(fighterLevel / 2);
			const total = Math.max(0, roll + levelBonus);
			this._page._showDiceResult?.(`${feature.name} — Ally Temporary HP`, total, `${roll} + ${levelBonus} (half Fighter level)`);
		} else if (definition.rollKind === "reduction") {
			const total = Math.max(0, roll + modifier);
			this._page._showDiceResult?.(
				`${feature.name} — Damage Reduction`,
				total,
				`${roll} + ${modifier >= 0 ? `+${modifier}` : modifier} ${modifierAbility?.toUpperCase() || ""}`.trim(),
			);
		} else if (definition.rollKind === "check") {
			this._pendingBattleMasterCheck = {name: feature.name, roll, targets: definition.rollTargets || []};
			this._page._showDiceResult?.(`${feature.name} — Check Bonus`, roll, `+${roll} to ${definition.appliesTo}`);
		} else if (definition.rollKind === "ac") {
			if (target === "self") {
				this._state.addActiveState("custom", {
					name: feature.name,
					icon: "🛡️",
					sourceFeatureId: feature.id,
					description: `+${roll} AC; end this state when the maneuver's duration expires.`,
					customEffects: [{type: "bonus", target: "ac", value: roll}],
					duration: "Until the start of your next turn",
				});
			}
			this._page._showDiceResult?.(
				`${feature.name} — ${target === "self" ? "AC Bonus" : "Ally AC Bonus"}`,
				roll,
				`+${roll} AC`,
			);
		} else {
			this._page._showDiceResult?.(
				`${feature.name} — Superiority Die`,
				roll,
				`+${roll} to ${definition.appliesTo}`,
			);
		}

		const saveText = definition.save && dc != null
			? ` Target makes a DC ${dc} ${definition.save.toUpperCase()} saving throw.`
			: "";
		JqueryUtil.doToast({
			type: "info",
			content: `${feature.name}: ${definition.appliesTo}.${saveText}`,
			autoHideTime: 10000,
		});
	}

	_recordAttackForTurn (attack) {
		if (!this._state?.isInCombat?.()) return;
		if (!this._turnAttackUsage) this._resetTurnActionUsage();
		if (!this._isAttackActionRoll(attack)) return;
		this._turnAttackUsage.hasAttackAction = true;
		if (!Number.isFinite(this._turnAttackUsage.attackActionCount)) this._turnAttackUsage.attackActionCount = 0;
		this._turnAttackUsage.attackActionCount++;
		this._turnAttackUsage.lastAttack = attack;
		const id = attack?.isFeatureAttack
			? (attack.sourceFeature || attack.name || "").trim().toLowerCase()
			: "__other__";
		if (id) this._turnAttackUsage.attackActionFeatureIds.add(id);
	}

	/**
	 * Expose the canonical Attack-action budget for operations which replace one
	 * remaining attack. Callers must not maintain a parallel attack counter.
	 */
	getAttackActionReplacementAvailability () {
		if (!this._state?.isInCombat?.()) {
			return {
				available: false,
				hasAttackAction: false,
				used: 0,
				allowance: 0,
				remaining: 0,
				reason: "Attack replacement is available only during combat.",
			};
		}
		const used = Number.isFinite(this._turnAttackUsage?.attackActionCount)
			? this._turnAttackUsage.attackActionCount
			: 0;
		const allowance = this._getAttackActionAllowance(this._turnAttackUsage?.lastAttack);
		const remaining = Math.max(0, allowance - used);
		const hasAttackAction = !!this._turnAttackUsage?.hasAttackAction;
		return {
			available: hasAttackAction && remaining > 0,
			hasAttackAction,
			used,
			allowance,
			remaining,
			reason: !hasAttackAction
				? "Start the Attack action before replacing one of its attacks."
				: remaining <= 0
					? "No attacks remain in the current Attack action."
					: null,
		};
	}

	consumeAttackActionReplacement ({replacementUid} = {}) {
		const availability = this.getAttackActionReplacementAvailability();
		if (!replacementUid || !availability.available) {
			return {
				ok: false,
				reason: !replacementUid ? "missingReplacementUid" : "attackReplacementUnavailable",
				availability,
			};
		}

		const receipt = {
			id: `attack-replacement-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
			replacementUid,
			previousCount: availability.used,
			nextCount: availability.used + 1,
		};
		this._turnAttackUsage.attackActionCount = receipt.nextCount;
		this._turnAttackUsage.replacements.set(receipt.id, receipt);
		return {
			ok: true,
			receipt: {...receipt},
			availability: this.getAttackActionReplacementAvailability(),
		};
	}

	rollbackAttackActionReplacement (receipt) {
		const stored = receipt?.id ? this._turnAttackUsage?.replacements?.get(receipt.id) : null;
		if (!stored || stored.replacementUid !== receipt.replacementUid) {
			return {ok: false, reason: "replacementReceiptNotFound"};
		}
		if (this._turnAttackUsage.attackActionCount !== stored.nextCount) {
			return {
				ok: false,
				reason: "attackBudgetChanged",
				expectedCount: stored.nextCount,
				actualCount: this._turnAttackUsage.attackActionCount,
			};
		}
		this._turnAttackUsage.attackActionCount = stored.previousCount;
		this._turnAttackUsage.replacements.delete(stored.id);
		return {ok: true, restoredCount: stored.previousCount};
	}

	_isAttackActionRoll (attack) {
		if (!attack) return false;
		if (attack.actionType && attack.actionType !== "action") return false;
		const featureId = (attack.sourceFeature || attack.name || "").trim().toLowerCase();
		if (attack.isFeatureAttack && featureId === "radiant sun bolt") return true;
		if (attack.isSpellAttack || attack.isSpell || attack.source === "spell" || attack.sourceSpell || attack.abilityMod === "spellcasting") return false;
		return true;
	}

	_hasQualifyingAttackThisTurn ({sourceFeature = null} = {}) {
		if (!this._state?.isInCombat?.()) return true;
		if (!this._turnAttackUsage?.hasAttackAction) return false;
		if (!sourceFeature) return true;
		return this._turnAttackUsage.attackActionFeatureIds.has(sourceFeature.trim().toLowerCase());
	}

	/**
	 * How many attacks the Attack action may buy THIS turn, given what has already
	 * been swung with.
	 *
	 * Data-driven from `getFeatureCalculations().attackActionAllowances`: each entry
	 * is `{sourceFeature, count, requiresState?}` and means "if EVERY attack-action
	 * attack this turn came from `sourceFeature`, the budget is `count` instead of the
	 * default". Covers the Astral Self's Astral Barrage (3 arm attacks) and the
	 * Chained Fury's Unchained Fury (3 chain attacks) identically.
	 *
	 * @param {*} attack
	 * @returns {number}
	 */
	_getAttackActionAllowance (attack) {
		const calculations = this._state.getFeatureCalculations?.() || {};
		const base = Math.max(2, Number(calculations.attackCount) || 2);
		const sourceFeature = (attack?.sourceFeature || "").trim().toLowerCase();
		if (!sourceFeature) return base;

		const allowances = [...(calculations.attackActionAllowances || [])];
		// Legacy: Astral Barrage predates the declarative contract.
		if (calculations.hasAwakenedAstralSelf) {
			allowances.push({
				sourceFeature: "Astral Arms",
				count: calculations.astralBarrageAttackCount || 3,
				requiresState: "awakenedAstralSelf",
			});
		}

		const used = this._turnAttackUsage?.attackActionFeatureIds || new Set();
		let best = base;
		for (const allowance of allowances) {
			if ((allowance.sourceFeature || "").toLowerCase() !== sourceFeature) continue;
			const requiredStates = allowance.requiresStates || (allowance.requiresState ? [allowance.requiresState] : []);
			if (requiredStates.some(requiredId => !this._state.isStateTypeActive?.(requiredId))) continue;
			// The bigger budget is conditional on EVERY attack-action attack this turn
			// coming from the same feature ("…if all the attacks are made with your chains").
			if (![...used].every(id => id === sourceFeature)) continue;
			best = Math.max(best, Number(allowance.count) || base);
		}
		return best;
	}

	_isWeaponDamageRiderEligible (rider, attack) {
		if (!this._doesAttackMatchExactIds(rider?.attackIds || rider?.attackId, attack)) return false;
		return !!(rider?.attackIds || rider?.attackId)
			|| !rider?.attackSourceFeature
			|| (attack?.sourceFeature || "").toLowerCase() === rider.attackSourceFeature.toLowerCase();
	}

	/**
	 * Ask once what the target is, for every rider on this attack that cares.
	 *
	 * Pool authored item dice, gemstones, and materials into one creature-type choice.
	 *
	 * Returns [] for no qualifying type or no gated riders; null means Cancel.
	 */
	async _pChooseTargetTypeContext (attack) {
		const effects = this._state.getGemstoneEffects?.({hostItemId: attack?.sourceItem?.id}) || [];
		const gemTypes = effects.flatMap(effect => effect.rider?.targetTypes || []);

		const itemEff = attack?.sourceItem?.id != null
			? (this._state.getEffectiveItemBonuses?.(attack.sourceItem.id) || {})
			: {};
		const materialTypes = (itemEff.materialExtraDiceVsType || []).map(it => it.creatureType).filter(Boolean);
		const authoredTypes = (itemEff.damageRiders || []).map(it => it.conditions?.targetCreatureType).filter(Boolean);

		const targetTypes = [...new Set([...gemTypes, ...materialTypes, ...authoredTypes].map(it => String(it).trim().toLowerCase()))];
		if (!targetTypes.length) return [];
		const selected = await InputUiUtil.pGetUserEnum({
			title: `${attack.name} — Target Type`,
			values: ["none", ...targetTypes],
			fnDisplay: value => value === "none" ? "No qualifying type" : value.toTitleCase(),
			isResolveItem: true,
		});
		if (selected == null) return null;
		if (selected === "none") return [];
		if (!targetTypes.includes(selected)) throw new Error(`Unknown target creature type: ${selected}`);
		return [selected];
	}

	/**
	 * The Attack-action allowance this feature attack advertises, or null when it
	 * grants nothing above the character's normal attack count. Unlike
	 * {@link _getAttackActionAllowance} this ignores what has already been swung
	 * this turn — it answers "what does this attack unlock", for display.
	 * @param {*} attack
	 * @returns {number|null}
	 */
	_getFeatureAttackActionAllowance (attack) {
		const calculations = this._state.getFeatureCalculations?.() || {};
		const sourceFeature = (attack?.sourceFeature || "").trim().toLowerCase();
		if (!sourceFeature) return null;
		const base = Math.max(1, Number(calculations.attackCount) || 1);

		const allowances = [...(calculations.attackActionAllowances || [])];
		if (calculations.hasAwakenedAstralSelf) {
			allowances.push({
				sourceFeature: "Astral Arms",
				count: calculations.astralBarrageAttackCount || 3,
				requiresState: "awakenedAstralSelf",
			});
		}

		let best = null;
		for (const allowance of allowances) {
			if ((allowance.sourceFeature || "").toLowerCase() !== sourceFeature) continue;
			const requiredStates = allowance.requiresStates || (allowance.requiresState ? [allowance.requiresState] : []);
			if (requiredStates.some(requiredId => !this._state.isStateTypeActive?.(requiredId))) continue;
			const count = Number(allowance.count) || 0;
			if (count > base) best = Math.max(best || 0, count);
		}
		return best;
	}

	_canRollAttackActionAttack (attack) {
		if (!this._state?.isInCombat?.() || !this._isAttackActionRoll(attack)) return true;
		const count = this._turnAttackUsage?.attackActionCount || 0;
		return count < this._getAttackActionAllowance(attack);
	}

	_isActionTypeAvailable (actionType) {
		if (!actionType || actionType === "free") return true;
		if (this._state?.isInCombat && !this._state.isInCombat()) return true;
		if (typeof this._state?.isActionTypeAvailable === "function") {
			return this._state.isActionTypeAvailable(actionType);
		}
		return !this._turnActionUsage?.[actionType];
	}

	isActionTypeAvailable (actionType) {
		return this._isActionTypeAvailable(actionType);
	}

	_consumeActionType (actionType) {
		if (!actionType || actionType === "free") return;
		if (this._state?.isInCombat && !this._state.isInCombat()) return true;
		if (typeof this._state?.consumeActionType === "function") {
			const consumed = this._state.consumeActionType(actionType);
			if (!consumed) return false;
			if (this._turnActionUsage) this._turnActionUsage[actionType] = true;
			return true;
		}
		if (!this._turnActionUsage) this._resetTurnActionUsage();
		if (Object.hasOwn(this._turnActionUsage, actionType)) this._turnActionUsage[actionType] = true;
		return true;
	}

	consumeActionType (actionType) {
		this._consumeActionType(actionType);
	}

	_getFeatureActionType (feature, entry = null) {
		if (entry?.activationInfo?.deferredDamageMaximization) return "free";
		if (entry?.activationInfo?.interactionKind) return entry.activationInfo.activationAction;
		const desc = feature?.description?.toLowerCase() || "";
		if (/bonus action/i.test(desc)) return "bonus";
		if (/reaction/i.test(desc)) return "reaction";
		if (/no action required|free/i.test(desc)) return "free";
		return "action";
	}

	_canApplySneakAttack (attack, sneakAttackInfo, {showWarnings = true} = {}) {
		if (!sneakAttackInfo || !this._sneakAttackEnabled) return false;

		if (!this._isSneakAttackWeaponEligible(attack)) {
			if (showWarnings) {
				JqueryUtil.doToast({
					type: "warning",
					content: "Sneak Attack requires a finesse or ranged weapon attack.",
				});
			}
			return false;
		}

		if (!this._isSneakAttackAvailableThisTurn()) {
			if (showWarnings) {
				JqueryUtil.doToast({
					type: "warning",
					content: "Sneak Attack has already been used this round.",
				});
			}
			return false;
		}

		if (!this._isSneakAttackTriggerSatisfied(attack.id, {showWarnings, isMelee: attack?.isMelee !== false && !attack?.isRanged})) return false;

		return true;
	}

	/**
	 * Explode a weapon's own damage dice, in place.
	 *
	 * A die that comes up its maximum is rerolled and the reroll added; if the reroll is also
	 * maximum it explodes again. Granted by upgrades that author `explodingDamageDice` (Brutal).
	 *
	 * Mutates `roll.rolls` and `roll.total`, so every downstream consumer — the damage total, the
	 * dice animation groups, the roll log — picks the extra dice up for free.
	 *
	 * Crit is already resolved before this runs: `_parseDamage` doubles `numDice` for a crit, so
	 * the doubled dice are present in `rolls` and explode exactly once each, with no risk of a
	 * second pass double-exploding them.
	 *
	 * @param {{rolls: number[], total: number, sides: number}|null} roll A `_parseDamage` result.
	 * @param {object} [opts]
	 * @param {number} [opts.maxExplosions] Hard ceiling. A d2 explodes half the time and a
	 *   pathological d1 would explode forever, so the loop is bounded rather than trusted.
	 * @returns {number[]} The values added by explosions, in order. Empty if nothing exploded.
	 */
	_explodeDamageDice (roll, {maxExplosions = 20} = {}) {
		const sides = Number(roll?.sides);
		if (!roll || !Array.isArray(roll.rolls) || !Number.isFinite(sides) || sides < 2) return [];

		const added = [];
		// Snapshot: only the dice actually rolled explode. Rerolls are appended as we go and are
		// themselves re-examined through `pending`, not by re-scanning a growing array.
		let pending = roll.rolls.filter(v => Number(v) === sides).length;
		while (pending > 0 && added.length < maxExplosions) {
			pending--;
			const reroll = this._page.rollDice(1, sides);
			added.push(reroll);
			roll.rolls.push(reroll);
			roll.total += reroll;
			if (reroll === sides) pending++;
		}
		return added;
	}

	/**
	 * Extract ONE of a weapon's own damage dice from its damage expression.
	 *
	 * "+1 weapon damage die" is a real rules phrase (Cold Iron vs fey, Doubleshot, Half-Orc
	 * Savage Attacks) and it means one more of whatever the weapon already rolls — a greataxe
	 * adds `d12`, a maul rolling `2d6` adds `d6`, NOT another `2d6`. Returns the bare die
	 * (`"d6"`) so callers can prefix their own count, or `null` for a weapon with no dice at
	 * all (a flat-damage entry), where the phrase has no meaning.
	 */
	_getSingleWeaponDie (damageExpression) {
		const match = String(damageExpression || "").match(/(\d+)d(\d+)/);
		return match ? `d${match[2]}` : null;
	}

	_parseDamage (damageStr, isCrit = false, {maximize = false} = {}) {
		// Parse dice notation like "1d8", "2d6+2", etc.
		const match = damageStr.match(/(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?/);
		if (!match) {
			return {total: 0, rolls: []};
		}

		let numDice = parseInt(match[1]);
		const dieSize = parseInt(match[2]);
		const modifier = match[4] ? parseInt(match[4]) * (match[3] === "-" ? -1 : 1) : 0;

		// Double dice on crit
		if (isCrit) numDice *= 2;

		const rolls = [];
		let total = 0;

		for (let i = 0; i < numDice; i++) {
			const roll = maximize ? dieSize : this._page.rollDice(1, dieSize);
			rolls.push(roll);
			total += roll;
		}

		total += modifier;

		return {total, rolls, modifier, sides: dieSize, numDice};
	}

	/**
	 * Push a damage-roll's dice into an animation groups accumulator. Accepts a
	 * `_parseDamage` result (`{sides, rolls:[…]}`); no-op for null/empty rolls or
	 * static-only components (no dice). Merges into an existing same-sides group
	 * so the notation stays compact.
	 * @param {Array<{sides:number, values:number[]}>} groups
	 * @param {{sides?:number, rolls?:number[]}|null} roll
	 */
	_pushDiceGroup (groups, roll) {
		if (!roll || !Array.isArray(roll.rolls) || !roll.rolls.length) return;
		const sides = Number(roll.sides);
		if (!Number.isFinite(sides) || sides < 2) return;
		const values = roll.rolls.map(Number).filter(Number.isFinite);
		if (!values.length) return;
		const existing = groups.find(g => g.sides === sides);
		if (existing) existing.values.push(...values);
		else groups.push({sides, values});
	}

	/**
	 * Resolve an ability modifier key, handling special cases like "finesse" and "spellcasting"
	 * @param {string} abilityKey - The ability key (e.g., "str", "dex", "finesse", "spellcasting")
	 * @returns {number} The resolved ability modifier
	 */
	_resolveAbilityMod (abilityKey) {
		if (abilityKey === "finesse") {
			return Math.max(this._state.getAbilityMod("str"), this._state.getAbilityMod("dex"));
		} else if (abilityKey === "spellcasting") {
			return Math.max(
				this._state.getAbilityMod("int"),
				this._state.getAbilityMod("wis"),
				this._state.getAbilityMod("cha"),
			);
		}
		return this._state.getAbilityMod(abilityKey);
	}

	/**
	 * Parse a bonus string like "+1", "+2", "+3" into a number
	 * @param {string|number} bonus - The bonus value (e.g., "+1", "2", or a number)
	 * @returns {number} The parsed bonus as a number
	 */
	_parseBonus (bonus) {
		if (bonus == null) return 0;
		if (typeof bonus === "number") return bonus;
		// Parse strings like "+1", "+2", "-1"
		const parsed = parseInt(bonus.toString().replace(/\s/g, ""), 10);
		return isNaN(parsed) ? 0 : parsed;
	}

	_getAttackDamageExpression (attack) {
		return this._state.getAttackDamageExpression?.(attack) ?? attack.damage;
	}

	async _rollInitiative (event) {
		const probe = getInitiativeModifiers(this._state);
		const picked = probe.conditionalsAvailable.length
			? await this._page._pPickConditionalModifiers({rollLabel: "Initiative", conditionalsAvailable: probe.conditionalsAvailable})
			: null;
		if (picked?.cancelled) return;
		const {mod, sources, aggregate} = getInitiativeRoll(this._state, event, probe, picked);
		const exhaustionPenalty = this._state._getExhaustionD20Penalty?.() || 0;
		const rollResult = this._page.rollD20(sources);

		// Buff dice (e.g. Gift of Alacrity's 1d8) rolled into the total.
		const stateDiceList = this._state.getRollBonusDice?.("initiative") || this._state.getRollBonusDiceFromStates?.("initiative") || [];
		let diceTotal = 0;
		let diceStr = "";
		for (const d of stateDiceList) {
			const value = Renderer.dice.parseRandomise2(d.dice) * d.sign;
			diceTotal += value;
			diceStr += ` ${d.sign > 0 ? "+" : "-"} ${Math.abs(value)} [${d.dice} ${d.source}]`;
		}

		const maneuverBonus = this.consumeBattleMasterCheckBonus("initiative");
		const modifierDice = this._page._rollModifierDiceBonuses?.(aggregate);
		const total = rollResult.roll + mod - exhaustionPenalty + (rollResult.thelemar_critBonus || 0) + diceTotal + (modifierDice?.total || 0) + (maneuverBonus?.roll || 0);

		const modeLabel = this._page.getModeLabel(rollResult.mode);
		const exhaustionStr = exhaustionPenalty > 0 ? ` - ${exhaustionPenalty} (exhaustion)` : "";
		void this._page.pAnimateD20?.(rollResult);
		this._page.showDiceResult({
			title: `Initiative${modeLabel}`,
			roll: rollResult.roll,
			modifier: mod - exhaustionPenalty,
			total,
			resultNote: picked?.applied.length ? this._page._formatAppliedConditionalsNote(picked.applied) : "",
			subtitle: this._page.formatD20Breakdown(rollResult, mod, exhaustionStr)
				+ diceStr
				+ (modifierDice ? ` ${modifierDice.breakdownStr}` : "")
				+ (maneuverBonus ? ` + ${maneuverBonus.roll} [${maneuverBonus.name}]` : ""),
		});

		// Update initiative display
		document.getElementById("charsheet-initiative-value").textContent = total;

		// Trigger initiative-based focus/ki recovery features
		this._triggerInitiativeRecovery();
	}

	/**
	 * Trigger recovery features that activate on initiative rolls.
	 * Superior Inspiration (PHB Bard 20): If Bardic Inspiration is empty, regain 1 use.
	 * Superior Inspiration (XPHB/TGTT Bard 18): Restore Bardic Inspiration to 2 uses.
	 * Uncanny Metabolism (XPHB Monk 2+): Regain all focus points + heal (Martial Arts die + Monk level). 1/long rest.
	 * Perfect Focus (XPHB Monk 15+): If UM not used and focus <= 3, regain up to 4.
	 * Perfect Self (PHB Monk 20): If ki = 0, regain 4.
	 */
	async _triggerInitiativeRecovery () {
		const calc = this._state.getFeatureCalculations?.() || {};
		const kiMax = this._state.getKiPoints?.() || 0;
		const kiCurrent = this._state.getKiPointsCurrent?.() || 0;

		// Superior Inspiration is automatic and must resolve before any optional prompt
		// can return early from this shared initiative hook.
		const inspirationRegained = this._state.restoreBardicInspirationOnInitiative?.() || 0;
		if (inspirationRegained > 0) {
			this.renderCombatResources();
			this._page._renderResources?.();
			if (this._page._features) this._page._features.render();
			this._page.saveCharacter?.();
			JqueryUtil.doToast({
				type: "success",
				content: `Superior Inspiration: regained ${inspirationRegained} use${inspirationRegained === 1 ? "" : "s"} of Bardic Inspiration.`,
			});
		}

		// Predatory Instinct (Steel Hawk Fighter 15): automatic, no prompt — "when you
		// roll initiative and have no uses of Launch remaining, you regain one use".
		// Runs first so it can't be short-circuited by an awaited Monk prompt below.
		const launchRegained = this._state.restoreLaunchOnInitiative?.() || 0;
		if (launchRegained > 0) {
			this._page.renderCharacter?.();
			JqueryUtil.doToast({
				type: "success",
				content: `Predatory Instinct: regained ${launchRegained} use of Launch.`,
			});
		}

		// Uncanny Metabolism (1/long rest, optional — player chooses)
		if (calc.hasUncannyMetabolism && kiCurrent < kiMax) {
			const feature = this._state.getFeature("Uncanny Metabolism");

			// Backfill uses for existing saves that have the feature but no .uses tracking
			if (feature && !feature.uses) {
				feature.uses = {max: 1, current: 1, recharge: "long"};
			}
			// Feature may not be in _data.features for old saves — trust getFeatureCalculations
			const hasUsesLeft = feature ? feature.uses.current > 0 : true;

			if (hasUsesLeft) {
				const pointName = calc.focusPoints ? "Focus" : "Ki";
				const chosen = await this._showCombatActionChoiceModal(
					{name: "Uncanny Metabolism"},
					[
						{
							id: "use",
							name: `Use Uncanny Metabolism`,
							description: `Regain all ${pointName} Points (${kiMax}) and heal ${calc.uncannyMetabolismHealing || "1d6+level"} HP. (1/Long Rest)`,
						},
						{
							id: "skip",
							name: "Skip",
							description: "Don't use Uncanny Metabolism this time.",
						},
					],
					() => {},
				);

				if (!chosen || chosen.id !== "use") return;

				// Restore all focus/ki points
				this._state.setKiPointsCurrent(kiMax);

				// Roll martial arts die for healing
				const martialArtsDice = calc.martialArtsDie || "1d6";
				const dieMatch = martialArtsDice.match(/(\d+)d(\d+)/);
				const dieCount = dieMatch ? parseInt(dieMatch[1]) : 1;
				const dieSize = dieMatch ? parseInt(dieMatch[2]) : 6;
				let healRoll = 0;
				for (let i = 0; i < dieCount; i++) {
					healRoll += this._page.rollDice(1, dieSize);
				}

				const monkLevel = this._state.getClassLevel?.("Monk") || 0;
				const totalHeal = healRoll + monkLevel;

				// Apply healing
				const currentHp = this._state.getCurrentHp();
				const maxHp = this._state.getMaxHp();
				this._state.setCurrentHp(Math.min(maxHp, currentHp + totalHeal));

				// Consume the use via proper state method
				if (feature?.uses && feature.id) {
					this._state.setFeatureUses(feature.id, Math.max(0, feature.uses.current - 1));
				} else if (feature?.uses) {
					feature.uses.current = Math.max(0, feature.uses.current - 1);
				}

				JqueryUtil.doToast({
					type: "success",
					content: `Uncanny Metabolism: Regained all ${pointName} Points (${kiMax}) and healed ${totalHeal} HP (${martialArtsDice}+${monkLevel})`,
				});

				this.renderCombatActions();
				this.renderCombatResources();
				this._page._renderResources?.();
				if (this._page._features) this._page._features.render();
				this._page.saveCharacter?.();
				return;
			}
		}

		// Perfect Focus (XPHB Monk 15+): regain focus up to 4 if at 3 or fewer
		if (calc.hasPerfectFocus && kiCurrent <= 3 && kiMax > 0) {
			const newKi = Math.min(kiMax, calc.perfectFocusRecovery || 4);
			if (newKi > kiCurrent) {
				this._state.setKiPointsCurrent(newKi);
				JqueryUtil.doToast({
					type: "info",
					content: `Perfect Focus: Regained Focus Points (now ${newKi}/${kiMax})`,
				});
				this.renderCombatActions();
				return;
			}
		}

		// Perfect Self (PHB Monk 20): regain 4 ki if at 0
		if (calc.hasPerfectSelf && kiCurrent === 0 && kiMax > 0) {
			const recovery = Math.min(kiMax, calc.perfectSelfRecovery || 4);
			this._state.setKiPointsCurrent(recovery);
			JqueryUtil.doToast({
				type: "info",
				content: `Perfect Self: Regained ${recovery} Ki Points`,
			});
			this.renderCombatActions();
		}
	}

	_rollDeathSave (isManualSuccess = null) {
		const deathSaves = this._state.getDeathSaves();

		if (isManualSuccess !== null) {
			// Manual success/failure marking
			if (isManualSuccess) {
				deathSaves.successes = Math.min(3, deathSaves.successes + 1);
			} else {
				deathSaves.failures = Math.min(3, deathSaves.failures + 1);
			}
		} else {
			const {rollResult, profBonus, penalty: exhaustionPenalty, total, subtitle, natRange} = rollDeathSave(this._page, this._state);
			const roll = rollResult.roll;
			void this._page.pAnimateD20?.(rollResult);

			const modeLabel = this._page.getModeLabel?.(rollResult.mode) || "";
			const profNote = profBonus > 0 ? ` (+${profBonus} prof)` : "";

			if (roll >= natRange) {
				// Natural 20 (or Defy Death's 18-20): regain 1 HP
				this._state.heal(1);
				this._resetDeathSaves();
				const defyDeathNote = roll < 20 ? " (Defy Death!)" : "";
				JqueryUtil.doToast({type: "success", content: `Natural 20${defyDeathNote}! You regain 1 HP and are stable!`});
				this._page.renderCharacter();
				return;
			} else if (roll === 1) {
				// Natural 1: 2 failures
				deathSaves.failures = Math.min(3, deathSaves.failures + 2);
				this._page.showDiceResult({
					title: `Death Save${modeLabel}`,
					roll,
					modifier: profBonus - exhaustionPenalty,
					total,
					resultClass: "text-danger",
					resultNote: ` (2 Failures!)${profNote}`,
					subtitle,
				});
			} else if (total >= 10) {
				deathSaves.successes = Math.min(3, deathSaves.successes + 1);
				this._page.showDiceResult({
					title: `Death Save${modeLabel}`,
					roll,
					modifier: profBonus - exhaustionPenalty,
					total,
					resultClass: "text-success",
					resultNote: ` (Success)${profNote}`,
					subtitle,
				});
			} else {
				deathSaves.failures = Math.min(3, deathSaves.failures + 1);
				this._page.showDiceResult({
					title: `Death Save${modeLabel}`,
					roll,
					modifier: profBonus - exhaustionPenalty,
					total,
					resultClass: "text-danger",
					resultNote: ` (Failure)${profNote}`,
					subtitle,
				});
			}
		}

		this._state.setDeathSaves(deathSaves);

		// Check for stabilization or death
		if (deathSaves.successes >= 3) {
			JqueryUtil.doToast({type: "success", content: "You have stabilized!"});
			this._resetDeathSaves();
		} else if (deathSaves.failures >= 3) {
			JqueryUtil.doToast({type: "danger", content: "Your character has died."});
		}

		this.renderDeathSaves();
		this._page.saveCharacter();
	}

	_resetDeathSaves () {
		this._state.setDeathSaves({successes: 0, failures: 0});
		this.renderDeathSaves();
		this._page.saveCharacter();
	}

	// #region Rendering
	/**
	 * Render the armor non-proficiency warning banner into the attacks container.
	 * 5e RAW: wearing armor / wielding a shield you lack proficiency with imposes
	 * disadvantage on STR/DEX ability checks, saving throws, and attack rolls, and
	 * prevents spellcasting. AC is not reduced. Prepended into the attacks list so the
	 * warning sits near the attacks/AC without needing a dedicated HTML anchor.
	 * @param {HTMLElement} container - The attacks list container.
	 * @private
	 */
	_renderArmorProficiencyWarning (container) {
		if (!container) return;
		const badArmor = this._state.isWearingNonProficientArmor?.();
		const badShield = this._state.isWearingNonProficientShield?.();
		if (!badArmor && !badShield) return;

		const gear = badArmor && badShield ? "armor and shield" : (badArmor ? "armor" : "shield");
		const banner = document.createElement("div");
		banner.className = "charsheet__armor-penalty-warning ve-small mb-2 p-2 rounded";
		banner.setAttribute("role", "alert");
		banner.style.cssText = "background: var(--cs-warning-light, rgba(245,158,11,0.12)); border: 1px solid var(--cs-warning, #f59e0b); color: var(--cs-warning, #f59e0b);";
		banner.innerHTML = `
			<div class="bold">⚠️ Non-Proficient ${gear === "shield" ? "Shield" : (gear === "armor" ? "Armor" : "Armor & Shield")}</div>
			<div class="ve-muted mt-1">Disadvantage on Strength- and Dexterity-based attacks, ability checks, and saving throws. You <span class="bold">cannot cast spells</span> while wearing ${gear} you are not proficient with.</div>
		`;
		container.prepend(banner);
	}

	/**
	 * Penetration badge for an attack row.
	 * @param {object} attack
	 * @returns {string} HTML, or "" when the weapon has no penetration.
	 */
	_getAttackPenetrationHtml (attack) {
		const pen = this._getAttackPenetration(attack);
		if (!pen) return "";
		return `<span class="badge badge-default charsheet__attack-penetration" title="Penetration ${pen}: on a miss, if you missed by ${pen} or less, the attack may still penetrate. Ask your DM.">Pen ${pen}</span>`;
	}

	/**
	 * @param {object} attack
	 * @returns {number} The weapon's material Penetration rating, or 0.
	 */
	_getAttackPenetration (attack) {
		if (typeof CharacterSheetMaterials === "undefined") return 0;
		const settings = this._state.getSettings?.() || {};
		if (settings.enableMaterials === false || settings.materials_penetration === false) return 0;
		if (attack?.isShieldBash) return attack.penetration || 0;

		const itemId = attack?.sourceItem?.id;
		if (!itemId) return 0;
		const item = this._state.getItems().find(i => i.id === itemId);
		return Number(item?.penetration) || 0;
	}

	renderAttacks () {
		const container = document.getElementById("charsheet-attacks-list") || document.getElementById("charsheet-combat-attacks");
		if (!container) return;

		this._initAttackHandsListener(container);
		container.innerHTML = "";

		// Armor non-proficiency warning (5e RAW): if the character wears armor / wields a
		// shield they lack proficiency with, surface a prominent banner near the attacks
		// list. Covers both the disadvantage indicator and the "cannot cast spells" warning.
		this._renderArmorProficiencyWarning(container);

		// Get configured attacks
		let attacks = this._state.getAttacks();

		// Also add attacks from equipped weapons if not already configured
		const items = this._state.getItems();
		const equippedWeapons = items.filter(i => i.weapon
			&& i.equipped
			&& (this._state.isItemAttackAvailable?.(i) ?? true));

		equippedWeapons.forEach(weapon => {
			// Check if we already have an attack for this weapon
			const existingAttack = attacks.find(a => a.sourceItem?.id === weapon.id
				|| (!weapon._summonedSpell && a.name === weapon.name));
			if (!existingAttack) {
				const autoAttack = this._state.buildAutoAttackFromWeapon?.(weapon);
				if (autoAttack) attacks.push(autoAttack);
			}
		});

		const shieldBash = this._state.getShieldBashAttack?.();
		if (shieldBash) attacks.push(shieldBash);

		// Append always-available attacks granted by class/subclass mechanics. The state
		// owns the descriptors and scaling; Combat only merges them into the canonical
		// attack roll/damage path.
		const featureAttacks = this._state.getFeatureGrantedAttacks?.() || [];
		for (const attack of featureAttacks) {
			if (!attacks.some(existing => existing.id === attack.id)) attacks.push(attack);
		}

		const coatedWeapon = this._state.getUmbralCoatedWeapon?.();
		if (coatedWeapon?.weaponId) {
			attacks = attacks.map(attack => attack.id === coatedWeapon.weaponId
				? {
					...attack,
					range: "Melee or 20/60 ft.",
					countsAsShadowWeapon: true,
					properties: [...new Set([...(attack.properties || []), "Thrown"])],
					umbralCoated: true,
				}
				: attack);
		}

		this._cachedAttacks = [...attacks];

		// Append temporary attacks (from variant spell components, etc.)
		const tempAttacks = this._state.getTemporaryAttacks?.() || [];
		for (const ta of tempAttacks) {
			attacks.push({...ta, isTemporary: true});
		}

		// Append attacks granted by active states / forms (e.g. Bee Zodiac Form's
		// bonus-action ranged spell attack). These appear/disappear with the form and
		// are not independently removable (see _renderAttackItem badge + button gating).
		const activeStateAttacks = this._state.getActiveStateAttacks?.() || [];
		for (const asa of activeStateAttacks) attacks.push(asa);

		const pendingThrow = this.getPendingSummonedWeaponThrow();
		if (pendingThrow) attacks.push({...pendingThrow.attack, pendingThrownDamage: true});

		const spellToResummon = this._state.getSummonedSpellWeaponToResummon?.();
		const resummonHtml = spellToResummon
			? `<button type="button" class="ve-btn ve-btn-sm ve-btn-primary charsheet__resummon-spell-weapon mb-2" title="Use a Bonus Action to bring ${CharacterSheetClassUtils.escapeHtml(spellToResummon.name)} back into your hand">Re-summon ${CharacterSheetClassUtils.escapeHtml(spellToResummon.name)} (Bonus Action)</button>`
			: "";
		if (!attacks.length) {
			container.innerHTML = `
				${resummonHtml}
				<p class="ve-muted text-center">
					No attacks configured. Equip weapons from Inventory or add custom attacks.
					<br>
					<button class="ve-btn ve-btn-primary ve-btn-sm mt-2" id="charsheet-add-attack-empty">
						<span class="glyphicon glyphicon-plus"></span> Add Attack
					</button>
				</p>
			`;

			document.getElementById("charsheet-add-attack-empty")?.addEventListener("click", () => this._showAttackCreator());
			return;
		}
		if (resummonHtml) container.insertAdjacentHTML("beforeend", resummonHtml);

		// Compute reach context once for this render pass (avoids re-walking
		// features/feats/active states per attack).
		const reachCtx = {
			meleeReach: this._state.getMeleeReach?.() ?? 5,
			reachBonus: this._state.getReachBonus?.() ?? 0,
		};

		// Cache known weapon-channel cantrips (Booming/Green-Flame Blade) once per render
		// so the per-weapon ✨ button can be gated without re-scanning per attack.
		this._channelCantripsCache = this._page._spells?.getKnownWeaponChannelCantrips?.() || [];

		// Attacks-per-action banner (Extra Attack and scaling variants). Surfaces how many
		// attacks the character can make with the Attack action, near the weapon list.
		const attackCount = this._state.getFeatureCalculations?.()?.attackCount || 1;
		if (attackCount > 1) {
			const banner = e_({outer: `
				<div class="charsheet__attacks-per-action ve-flex ve-flex-v-center gap-1 mb-2" title="Number of attacks you can make when you take the Attack action (Extra Attack)">
					<span>⚔️</span>
					<span class="bold">${attackCount} attacks</span>
					<span class="ve-muted ve-small">per Attack action</span>
				</div>`});
			container.append(banner);
		}

		container.append(e_({outer: `<p class="charsheet__damage-crit-hint">Shift-click <strong>Damage</strong> (or press Shift+Enter) for critical damage. On touch, long-press an attack for the critical option.</p>`}));

		attacks.forEach(attack => {
			const item = this._renderAttackItem(attack, reachCtx);
			container.append(item);
		});
	}

	/**
	 * Whether an attack should show the active ammunition SELECTOR (Bug #3): a
	 * RANGED WEAPON attack (not melee, not a spell) sourced from a weapon that
	 * uses ammunition. Shown for ANY such weapon — even when the quiver holds no
	 * special ammo, the selector still offers "Regular" as the sole option (so
	 * blowguns and hand crossbows always get a selector). Pure predicate (no DOM)
	 * so it's unit-testable. Deliberately NOT gated on
	 * `isAmmunitionTrackingEnabled` — the quiver is its own always-on feature.
	 * @param {*} attack
	 * @param {boolean} [isMelee] - Precomputed melee classification (optional).
	 * @returns {boolean}
	 */
	_isAmmoSelectorEligible (attack, isMelee) {
		if (!attack || attack.isSpell) return false;
		const melee = isMelee != null ? isMelee : this._getAttackRollKind(attack).isMelee;
		if (melee) return false;
		const weaponId = attack.sourceItem?.id;
		if (!weaponId || !attack.sourceItem?.ammoType) return false;
		return true;
	}

	/**
	 * Per-weapon active ammunition selector (Bug #3) — a `<select>` listing
	 * "Regular" (default, no bonus/no consume) plus each ammo in the equipped
	 * quiver with its remaining count. The current selection reflects state; the
	 * change handler folds the chosen ammo's bonuses into BOTH the attack and the
	 * damage roll and consumes one round on the damage roll. Returns "" when the
	 * weapon isn't an eligible ranged ammunition user.
	 * @param {*} attack
	 * @param {boolean} [isMelee]
	 * @returns {string}
	 */
	_renderAmmoSelector (attack, isMelee) {
		if (!this._isAmmoSelectorEligible(attack, isMelee)) return "";
		const weaponId = attack.sourceItem?.id;
		const ammo = this._state.getQuiverAmmunitionForWeapon?.(weaponId) || [];
		const selectedId = this._state.getSelectedAmmoId?.(weaponId) || "";
		// Drop a stale/depleted selection back to Regular for display purposes.
		const selectedValid = ammo.some(a => a.id === selectedId
			&& (this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0)) > 0);
		const curVal = selectedValid ? selectedId : "";
		const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
		const opts = [`<option value=""${curVal === "" ? " selected" : ""}>Regular</option>`];
		for (const a of ammo) {
			const count = this._state.getEffectiveAmmoCount?.(a) ?? (a.quantity || 0);
			opts.push(`<option value="${esc(a.id)}"${curVal === a.id ? " selected" : ""}>${esc(a.name)} (×${count})</option>`);
		}
		return `<select class="charsheet__attack-ammo-select" title="Active ammunition — its bonuses ride this weapon's attack and damage rolls; one round is spent on the damage roll">${opts.join("")}</select>`;
	}

	getAvailableWeaponAttacks () {
		this.renderAttacks();
		const activeStateAttacks = this._state.getActiveStateAttacks?.() || [];
		const attacks = [...(this._cachedAttacks || []), ...activeStateAttacks]
			.filter(attack => !attack.isSpell && attack.id)
			.map(attack => attack.riteWeaponId
				? {...attack, id: attack.riteWeaponId, name: "Predatory Strikes"}
				: attack);
		return attacks.filter((attack, ix) => attacks.findIndex(it => it.id === attack.id) === ix);
	}

	_resolveHybridBloodlustAtTurnStart () {
		const check = this._state.getHybridBloodlustCheck?.();
		if (!check) return;
		if (check.automaticFailure) {
			JqueryUtil.doToast({type: "danger", content: "Bloodlust automatically fails: move toward the nearest creature and take the Attack action against it."});
			return;
		}
		const {rollResult, total, breakdown} = rollFeatureSave(this._page, this._state, "wis", check.bonus, check.advantage);
		const failed = total < check.dc;
		this._page.showDiceResult({
			title: `Bloodlust Wisdom Save${this._page.getModeLabel(rollResult.mode)}`,
			roll: rollResult.roll,
			modifier: total - rollResult.roll,
			total,
			resultClass: failed ? "charsheet__dice-result-total--fumble" : "",
			resultNote: failed ? "Failure — attack the nearest creature." : "Success — you retain control.",
			subtitle: breakdown,
		});
	}

	_renderAttackItem (attack, reachCtx = {}) {
		if (attack.pendingThrownDamage) {
			return e_({outer: `
				<div class="charsheet__attack-item" data-attack-id="${attack.id}">
					<span class="charsheet__attack-name">${CharacterSheetClassUtils.escapeHtml(attack.name)} (thrown; resolve damage)</span>
					<button type="button" class="ve-btn ve-btn-sm ve-btn-danger charsheet__attack-damage" aria-label="Roll damage for thrown ${CharacterSheetClassUtils.escapeHtml(attack.name)}">Damage</button>
				</div>`});
		}
		const {isMelee: attackIsMelee} = this._getAttackRollKind(attack);
		const attackBreakdown = this._state.getAttackBonusBreakdown?.(attack);
		const abilityResolution = attackBreakdown?.abilityResolution
			|| this._state.getWeaponAbilityResolution?.(attack)
			|| {
				modifier: this._state.getWeaponAbilityMod(attack),
				ability: attack.abilityMod || "str",
				source: null,
			};
		const totalAttackBonus = attackBreakdown?.total ?? 0;
		const totalDamageBonus = (attackBreakdown?.effectiveAbility ?? this._state.getWeaponAbilityMod(attack))
			+ (this._state.getWeaponDisplayDamageBonus?.(attack) ?? (Number(attack.damageBonus) || 0));
		// Itemized tooltip for the to-hit badge so each contributing source is visible.
		const atkBreakdownParts = [
			`${abilityResolution.modifier >= 0 ? "+" : ""}${abilityResolution.modifier} ${String(abilityResolution.ability || "str").toUpperCase()}${abilityResolution.source ? ` via ${abilityResolution.source}` : ""}`,
			`+${attackBreakdown?.proficiency || 0} prof`,
		];
		if (attackBreakdown?.abilitySubstitution && !abilityResolution.source) {
			atkBreakdownParts.push(`${attackBreakdown.abilitySubstitution.value >= 0 ? "+" : ""}${attackBreakdown.abilitySubstitution.value} ${attackBreakdown.abilitySubstitution.name}`);
		}
		if (attack.attackBonus) atkBreakdownParts.push(`${attack.attackBonus >= 0 ? "+" : ""}${attack.attackBonus} weapon`);
		attackBreakdown?.passiveFeatureContributions?.forEach(c => atkBreakdownParts.push(`${c.value >= 0 ? "+" : ""}${c.value} ${c.name}`));
		attackBreakdown?.activeStateContributions?.forEach(c => atkBreakdownParts.push(`${c.value >= 0 ? "+" : ""}${c.value} ${c.name}`));
		attackBreakdown?.externalItemContributions?.forEach(c => atkBreakdownParts.push(`${c.value >= 0 ? "+" : ""}${c.value} ${c.name}`));
		const atkBadgeTitle = atkBreakdownParts.join(", ");
		const isAutoGenerated = attack.isAutoGenerated || attack.id?.startsWith?.("auto_");
		const isNaturalWeapon = attack.isNaturalWeapon;

		// Get critical range
		const critRange = this._state.getCriticalRange?.({attack}) || 20;
		const critRangeHtml = critRange < 20
			? `<span class="badge badge-warning" title="Critical Hit Range: ${critRange}-20">Crit ${critRange}+</span>`
			: "";

		// Format properties using the same logic as inventory
		const propertyNames = (attack.properties || [])
			.map(p => this._formatProperty(p))
			.filter(Boolean);
		const propertiesHtml = propertyNames.length
			? `<span class="ve-small ve-muted">(${propertyNames.join(", ")})</span>`
			: "";

		// Reach-aware range display. Melee attacks derive their reach from the
		// character's current melee reach plus the weapon "Reach" property. Only
		// override the stored range string when reach is actually modified
		// (character reach bonus or a Reach-property weapon) and the attack isn't a
		// thrown weapon (range like "20/60 ft."), to avoid regressions for the
		// default 5 ft. case and ranged/thrown ranges.
		const {rangeHtml: rangeDisplayHtml} = this._buildAttackRangeDisplay(attack, reachCtx);

		// Format mastery — each mastery property is a real 5etools hover target on the
		// `itemMastery` faux-page (Sap / Cleave / Vex / …), not a static title.
		const masteryHtml = (attack.mastery || []).length
			? `<span class="ve-small text-info charsheet__attack-mastery">⚔ ${(attack.mastery || []).map(m => this._formatMasteryLink(m)).filter(Boolean).join(", ")}</span>`
			: "";

		// Material penetration. The sheet tracks no target AC, so this can only ever be a
		// readout plus the post-miss offer wired up in `_offerPenetratingBlow` — it is never
		// resolved automatically.
		const penetrationHtml = this._getAttackPenetrationHtml(attack);

		// Hoverable name. Routed through the SHARED builder, which decides for itself whether an
		// item still matches its catalog entity: a custom weapon has no catalog entry to link to,
		// and a materialled or upgraded one would resolve to the pristine version and quietly
		// misreport its own damage. Hard-coding `{@item …}` here opted this surface out of both.
		// Only weapon-backed rows go through it — a feature or spell attack is not an item and
		// must not be resolved against the item catalog.
		const nameHtml = attack.sourceItem?.name
			? CharacterSheetClassUtils.buildItemHoverNameHtml(attack.sourceItem, {displayLabel: attack.name})
			: CharacterSheetClassUtils.escapeHtml(attack.name);

		// Determine badge type
		let badgeHtml = "";
		if (attack.isActiveStateAttack) {
			const label = attack.sourceState || "Form";
			const actionLabel = attack.actionType === "bonus" ? " (Bonus Action)"
				: attack.actionType === "reaction" ? " (Reaction)"
					: attack.actionType === "action" ? " (Action)" : "";
			badgeHtml = ` <span class="badge badge-warning" title="Granted by ${label}${actionLabel} — ends when the form does">${attack.sourceStateIcon || "🌟"} ${label}${actionLabel}</span>`;
		} else if (attack.isFeatureAttack) {
			badgeHtml = ` <span class="badge badge-info" title="Granted by ${attack.sourceFeature || attack.name}">✨ Feature</span>`;
		} else if (attack.isTemporary) {
			const srcParts = [attack.sourceComponent, attack.sourceSpell, attack.sourceDuration].filter(Boolean);
			const srcTitle = srcParts.length ? srcParts.join(" — ") : "Temporary Attack";
			badgeHtml = ` <span class="badge badge-info" title="${srcTitle}">🧪 Temp</span>`;
		} else if (attack.isMonkWeapon) {
			const title = attack.isUnarmedStrike ? "Monk Unarmed Strike with Martial Arts" : "Monk Weapon \u2014 uses Martial Arts die and DEX";
			badgeHtml = ` <span class="badge badge-warning" title="${title}">Monk</span>`;
		} else if (isNaturalWeapon) {
			badgeHtml = " <span class=\"badge badge-info\" title=\"Natural Weapon from feature\">Natural</span>";
		} else if (isAutoGenerated) {
			badgeHtml = " <span class=\"badge badge-secondary\">Auto</span>";
		}

		// Generic "counts as magical" badge — any attack descriptor (feature-granted or
		// otherwise) that sets `countsAsMagical` advertises that it overcomes resistance
		// and immunity to nonmagical attacks and damage. Materials (Orichalcum, Orichaline)
		// reach it through the item derivation rather than the descriptor.
		const itemEff = attack.sourceItem?.id != null
			? (this._state.getEffectiveItemBonuses?.(attack.sourceItem.id) || {})
			: {};
		const extraDamageHtml = this._getWeaponUpgradeDamageRiders(attack, itemEff).map(rider => {
			const conditions = rider.conditions || {};
			const powerName = conditions.powerId
				? this._state.getItemRaw?.(attack.sourceItem.id)?.itemPowers?.find(power => power.id === conditions.powerId)?.name
				: null;
			const qualifiers = [
				conditions.powerId && `while ${powerName || "power"} is active`,
				conditions.criticalOnly && "crit only",
				conditions.oncePerTurn && "once/turn",
				conditions.targetCreatureType && `vs ${conditions.targetCreatureType}`,
			].filter(Boolean);
			const label = `+${rider.dice} ${rider.damageType}${qualifiers.length ? ` (${qualifiers.join(", ")})` : ""}`;
			const detail = qualifiers.length ? `Additional item damage; ${qualifiers.join(", ")}` : "Adds damage on every hit";
			return `<span class="badge charsheet__attack-extra-damage" title="${CharacterSheetClassUtils.escapeHtml(detail)}">${CharacterSheetClassUtils.escapeHtml(label)}</span>`;
		}).join("");
		if (attack.countsAsMagical || itemEff.countsAsMagical) {
			badgeHtml += " <span class=\"badge badge-success\" title=\"Counts as magical for overcoming resistance and immunity to nonmagical attacks and damage\">✧ Magical</span>";
		}
		if (abilityResolution.source) {
			const attribution = CharacterSheetClassUtils.escapeHtml(abilityResolution.attribution || `${String(abilityResolution.ability).toUpperCase()} via ${abilityResolution.source}`);
			badgeHtml += ` <span class="badge badge-info charsheet__attack-ability-source" title="${attribution}">${attribution}</span>`;
		}
		if (itemEff.countsAsSilvered) {
			badgeHtml += " <span class=\"badge badge-secondary\" title=\"Counts as silvered, where a creature's rules specifically call for silver\">◈ Silvered</span>";
		}

		// Show active combat method effect badge
		const methodEffects = this._state.getActiveCombatMethodEffects?.() || [];
		const activeMethod = methodEffects.find(e => e.weaponId === attack.id);
		if (activeMethod) {
			const methodTitle = `${activeMethod.name}${activeMethod.ongoingDamage ? `: ${activeMethod.ongoingDamage} ongoing damage` : ""}`;
			badgeHtml += ` <span class="badge badge-danger" title="${methodTitle}">🩸 ${activeMethod.name}</span>`;
		}

		// Show upgrade/gemstone badges for auto-generated attacks with upgraded items
		let upgradeNotesHtml = "";
		if (attack.sourceItem?.appliedUpgrades?.length) {
			if (typeof CharacterSheetUpgrades !== "undefined") {
				const eff = CharacterSheetUpgrades.getUpgradeEffects(attack.sourceItem);
				const parts = [];
				if (eff.bonusWeaponAttack) parts.push(`+${eff.bonusWeaponAttack} atk`);
				if (eff.bonusWeaponDamage) parts.push(`+${eff.bonusWeaponDamage} dmg`);
				if (eff.critThresholdReduction) parts.push(`crit ${20 - eff.critThresholdReduction}-20`);
				if (eff.damageDieIncrease) parts.push(`die +${eff.damageDieIncrease}`);
				if (eff.bonusDamageDice) parts.push(`+${eff.bonusDamageDice} ${eff.bonusDamageType}`);
				const tagStr = eff.tags.length ? eff.tags.join(", ") : "";
				const bonusStr = parts.length ? parts.join(", ") : "";
				const tooltip = [bonusStr, tagStr].filter(Boolean).join(" | ");
				badgeHtml += ` <span class="badge badge-info" title="${tooltip || "Upgrades"}">⚒ ${attack.sourceItem.appliedUpgrades.length}</span>`;
				for (const tag of eff.tags) {
					badgeHtml += ` <span class="badge badge-secondary" title="${tag}">${tag}</span>`;
				}
				if (eff.notes.length) upgradeNotesHtml = eff.notes.map(n => `<div class="ve-small ve-muted charsheet__attack-upgrade-note">${n}</div>`).join("");
			} else {
				const upgradeNames = attack.sourceItem.appliedUpgrades.map(u => u.name).join(", ");
				badgeHtml += ` <span class="badge badge-info" title="Upgrades: ${upgradeNames}">⚒ ${attack.sourceItem.appliedUpgrades.length}</span>`;
			}
		}
		if (attack.sourceItem?.socketedGemstones?.length) {
			const gem = attack.sourceItem.socketedGemstones[0];
			const summary = typeof CharacterSheetUpgrades !== "undefined" ? CharacterSheetUpgrades.getGemstoneSummary(gem) : "";
			const chargeStr = gem.chargesMax ? ` [${gem.chargesCurrent ?? gem.chargesMax}/${gem.chargesMax}]` : "";
			badgeHtml += ` <span class="badge badge-success" title="${gem.name}${chargeStr}${summary ? `: ${summary}` : ""}">💎 ${gem.gemName || gem.name}${chargeStr}</span>`;
			if (summary && !upgradeNotesHtml) upgradeNotesHtml = `<div class="ve-small ve-muted charsheet__attack-upgrade-note">💎 ${summary}</div>`;
		}

		// PHB requires a melee weapon; XPHB/TGTT also allow Strength-based
		// ranged attacks and Unarmed Strikes. A non-qualifying row should not
		// invite the player to expose themself for no roll benefit.
		const recklessActive = this._state.isStateTypeActive?.("recklessAttack");
		const barbarian = this._getBrutalStrikeBarbarian();
		const is2024Barbarian = ["XPHB", "TGTT"].includes(barbarian?.source);
		const hasReckless = barbarian?.level >= 2 && !attack.isSpell && !attack.isSpellAttack
			&& abilityResolution.ability === "str"
			&& (is2024Barbarian || (this._getAttackRollKind(attack).isMelee && !attack.isUnarmedStrike));
		const recklessBtnHtml = hasReckless
			? `<button class="ve-btn ve-btn-sm ${recklessActive ? "ve-btn-warning" : "ve-btn-default"} charsheet__attack-reckless" title="Reckless Attack: advantage on ${is2024Barbarian ? "Strength-based attack rolls" : "melee weapon attacks using Strength"}; attack rolls against you have advantage until your next turn. Rolls this attack and keeps Reckless active.">
						<span>⚡</span> Reckless
					</button>`
			: "";
		const brutalBtnHtml = is2024Barbarian && barbarian.level >= 9
			&& !attack.isSpell && !attack.isSpellAttack && abilityResolution.ability === "str"
			? `<button class="ve-btn ve-btn-sm ve-btn-default charsheet__attack-brutal" title="Brutal Strike: on your turn, use Reckless Attack but forgo all Advantage on this Strength-based roll with no Disadvantage. On a confirmed hit, add ${barbarian.level >= 17 ? "2d10 and two different effects" : "1d10 and one effect"}; once per turn.">Brutal Strike</button>`
			: "";
		const handsUsedHtml = this._renderHandsUsedToggle(attack);
		const summonedBenefits = this._state.getSummonedSpellWeaponAttackBenefits?.(attack);
		const targetIsDim = summonedBenefits?.targetLightAdvantage && !!this._summonedWeaponDimTargets?.has(attack.sourceItem.id);
		const summonedControls = summonedBenefits
			? `<button type="button" class="ve-btn ve-btn-sm ${targetIsDim ? "ve-btn-warning" : "ve-btn-default"} charsheet__attack-dim-target" aria-pressed="${!!targetIsDim}" title="Target in dim light or darkness: ${targetIsDim ? "advantage on this sword's attacks" : "toggle on to grant this sword advantage"}">Dim target: ${targetIsDim ? "ON" : "OFF"}</button>
				<button type="button" class="ve-btn ve-btn-sm ve-btn-default charsheet__attack-throw" title="Throw ${CharacterSheetClassUtils.escapeHtml(attack.name)} (range 20/60); it dissipates at the end of the turn">Throw</button>`
			: "";
		// Always-on prose riders (e.g. Gambler's Coins ricochet ignoring half cover).
		// Generic + data-driven via `getAttackRiderNotes`; surfaced as badges so the
		// player can see, at a glance, how this weapon resolves differently.
		const attackRiders = this._state.getAttackRiderNotes?.(attack) || [];
		const escRider = (str) => String(str == null ? "" : str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
		const riderHtml = attackRiders.length
			? `<div class="ve-small ve-muted charsheet__attack-rider-note">${attackRiders.map(r => `<span title="${escRider(r.description)}">${r.icon} ${escRider(r.label)}</span>`).join(" \u00b7 ")}</div>`
			: "";
		// Attack-action budget badge. Generic: any feature attack that unlocks a larger
		// Attack-action allowance (Astral Barrage, Unchained Fury's three chain swings)
		// advertises it on its own row so the player can see the bigger budget exists.
		const attackActionAllowance = attack.isFeatureAttack
			? this._getFeatureAttackActionAllowance(attack)
			: null;
		const attackNoteStorage = this._resolveAttackNoteStorage(attack);
		const attackNote = attackNoteStorage?.storage ? this._getAttackNote(attack) : "";
		const chainedDamage = this._state.getChainedFuryDamageExplanation?.(attack.sourceItem?.id, {attack});

		return e_({outer: `
			<div class="charsheet__attack-item" data-attack-id="${attack.id}">
				<div class="charsheet__attack-info">
					<span class="charsheet__attack-name">${nameHtml}${badgeHtml}</span>
					<span class="charsheet__attack-details">
						${rangeDisplayHtml}
						<span class="badge badge-primary" title="${atkBadgeTitle}">+${totalAttackBonus}</span>
						<span class="badge badge-danger">${this._getAttackDamageExpression(attack)}${totalDamageBonus >= 0 ? "+" : ""}${totalDamageBonus} ${attack.damageType}</span>
						${extraDamageHtml}
						${critRangeHtml}
						${penetrationHtml}
						${propertiesHtml}
						${masteryHtml}
					</span>
					${upgradeNotesHtml}
					${chainedDamage?.text ? `<div class="ve-small ve-muted charsheet__chained-fury-damage">${CharacterSheetClassUtils.escapeHtml(chainedDamage.text)}</div>` : ""}
					${riderHtml}
				</div>
				<div class="charsheet__attack-actions">
					<button class="ve-btn ve-btn-sm ve-btn-primary charsheet__attack-roll" title="Roll Attack">
						<span class="glyphicon glyphicon-screenshot"></span> Attack${attackActionAllowance ? ` (${attackActionAllowance}/action)` : ""}
					</button>
					${recklessBtnHtml}
					${brutalBtnHtml}
					${summonedControls}
					<button class="ve-btn ve-btn-sm ve-btn-danger charsheet__attack-damage" title="Roll Damage (Shift-click or Shift+Enter for critical damage)" aria-label="Roll damage; Shift-click or press Shift+Enter for critical damage">
						<span class="glyphicon glyphicon-fire"></span> Damage
					</button>
					${handsUsedHtml}
					${this._renderAmmoSelector(attack, attackIsMelee)}
					${this._renderChannelSpellButton(attack)}
					${attackNoteStorage?.storage ? `<button class="ve-btn ve-btn-sm ${attackNote ? "ve-btn-warning" : "ve-btn-default"} charsheet__attack-note" title="${attackNote ? "Edit Note" : "Add Note"}">
						<span class="glyphicon glyphicon-comment"></span>
					</button>` : ""}
					${attack.isTemporary || attack.isActiveStateAttack || attack.isFeatureAttack || attack.isShieldBash ? "" : `<button class="ve-btn ve-btn-sm ve-btn-default charsheet__attack-edit" title="${isAutoGenerated ? "Edit in Inventory" : "Edit"}">
						<span class="glyphicon glyphicon-pencil"></span>
					</button>`}
					${attack.isActiveStateAttack || attack.isFeatureAttack || attack.isShieldBash ? "" : `<button class="ve-btn ve-btn-sm ve-btn-default charsheet__attack-remove" title="${attack.isTemporary ? "Dismiss Temporary Attack" : isAutoGenerated ? "Unequip Weapon" : "Remove"}">
						<span class="glyphicon glyphicon-trash"></span>
					</button>`}
				</div>
			</div>
		`});
	}

	_initAttackHandsListener (container) {
		if (!container?.dataset || !container.addEventListener) return;
		if (container.dataset.handsUsedListener === "true") return;
		container.dataset.handsUsedListener = "true";
		container.addEventListener("click", (event) => {
			const button = event.target.closest(".charsheet__attack-hands-btn");
			if (!button || !container.contains(button)) return;

			const group = button.closest(".charsheet__attack-hands");
			const itemId = group?.dataset.itemId;
			const handsUsed = Number(button.dataset.handsUsed);
			if (!itemId || !this._state.setItemHandsUsed?.(itemId, handsUsed)) {
				const blocked = handsUsed === 2 && this._state.getWeaponGrip().shieldBlocksTwoHands;
				const content = blocked
					? "Unequip your shield to use two hands."
					: "Could not update that weapon's hand count.";
				JqueryUtil.doToast({type: "warning", content});
				return;
			}

			this.renderAttacks();
			this._page._renderAttacks?.();
			if (this._state.getViewMode?.() === "play") this._page.getPlayMode?.()?.render?.();
			this._page.saveCharacter?.();
		});
	}

	_renderHandsUsedToggle (attack) {
		const weapon = attack?.sourceItem;
		if (!weapon?.id || !(attack.isAutoGenerated || attack.id?.startsWith?.("auto_")) || weapon.attackOverrides?.damage != null) return "";
		// Effective profile, so a feature-granted versatile property (Steel Hawk's
		// Nimble Lancer) surfaces the 1H/2H toggle on a weapon whose printed statblock
		// has no `dmg2`.
		const profile = this._state.getEffectiveWeaponDamageProfile?.(weapon) || {dmg1: weapon.dmg1, dmg2: weapon.dmg2};
		if (!profile.dmg2) return "";

		const {handsUsed, shieldBlocksTwoHands} = this._state.getWeaponGrip(weapon);
		const button = (count) => `<button
			type="button"
			class="charsheet__attack-hands-btn${handsUsed === count ? " charsheet__attack-hands-btn--active" : ""}"
			data-hands-used="${count}"
			aria-pressed="${handsUsed === count}"${count === 2 && shieldBlocksTwoHands ? " disabled" : ""}
			title="${count === 1 ? "Use one hand" : shieldBlocksTwoHands ? "Unequip your shield first" : "Use two hands"}"
		>${count}H</button>`;

		return `<div class="charsheet__attack-hands ve-flex-wrap" data-item-id="${weapon.id}" role="group" aria-label="${CharacterSheetClassUtils.escapeHtml(weapon.name || attack.name)}: hands used">
			${button(1)}
			${button(2)}
			${shieldBlocksTwoHands ? `<span class="ve-small ve-muted">Unequip your shield to use 2H.</span>` : ""}
		</div>`;
	}

	/* -------------------------------------------------------------------------- */
	/* Channeled weapon-attack spells (Booming/Green-Flame Blade)                  */
	/* -------------------------------------------------------------------------- */

	/**
	 * Legacy non-thrown melee predicate used by Doubleshot.
	 * Channeling separately allows melee attacks with an optional thrown range.
	 * @returns {boolean}
	 */
	_isMeleeWeaponAttack (attack) {
		if (!attack || attack.isSpell) return false;
		if (attack.isUnarmedStrike || attack.isNaturalWeapon) return false;
		if (attack.isRanged === true) return false;
		const rangeStr = attack.range != null ? String(attack.range) : "";
		if (rangeStr.includes("/")) return false; // thrown
		return attack.isMelee || attack.type === "melee" || attack.range === "melee" || (rangeStr !== "" && !rangeStr.includes("/")) || rangeStr === "";
	}

	_canChannelSpellThroughAttack (attack) {
		if (!attack || attack.isSpell || attack.isSpellAttack || attack.abilityMod === "spellcasting"
			|| attack.isUnarmedStrike || attack.isNaturalWeapon) return false;
		// Preserve legacy/manual melee rows, while canonical melee mode can carry a thrown range.
		return this._isMeleeWeaponAttack(attack) || this._getAttackRollKind(attack).isMelee;
	}

	/**
	 * Render the per-weapon "✨ Channel" button shown on melee weapon attacks when the
	 * character knows at least one weapon-channel cantrip. Empty string otherwise.
	 * @returns {string}
	 */
	_renderChannelSpellButton (attack) {
		const cantrips = this._channelCantripsCache || [];
		if (!cantrips.length) return "";
		if (!this._canChannelSpellThroughAttack(attack)) return "";
		const label = cantrips.length === 1 ? cantrips[0].spell.name : "Channel Spell";
		return `<button class="ve-btn ve-btn-sm ve-btn-default charsheet__attack-channel-spell" title="Cast ${label} through this weapon: roll the attack, then arm its on-hit spell damage">
			<span aria-hidden="true">✨</span> Channel
		</button>`;
	}

	/**
	 * Handle the per-weapon ✨ button: pick the cantrip (if more than one is known), roll
	 * the weapon attack, then arm the on-hit rider so the next damage roll carries it.
	 */
	async _onChannelSpellButton (attackId, event) {
		const cantrips = (this._channelCantripsCache && this._channelCantripsCache.length)
			? this._channelCantripsCache
			: (this._page._spells?.getKnownWeaponChannelCantrips?.() || []);
		if (!cantrips.length) return;

		let choice = cantrips[0];
		if (cantrips.length > 1) {
			const picked = await InputUiUtil.pGetUserEnum(/** @type {*} */ ({
				title: "Channel Which Spell?",
				values: cantrips.map(c => c.spell.name),
				isResolveItem: false,
			}));
			if (picked == null) return;
			choice = cantrips[picked];
		}

		// Roll the weapon attack first (this clears any stale rider), THEN arm the new one.
		const didRoll = await this._rollAttack(attackId, event);
		if (didRoll === false) return;
		this._armChannelSpellRider(attackId, choice);
	}

	/**
	 * Bridge a Spells-tab cast into the same weapon attack and transient rider used by
	 * the Combat-tab channel button.
	 *
	 * @param {{spell: object, spellData: object}} choice
	 * @param {object} [event]
	 * @returns {Promise<boolean>}
	 */
	async pChannelSpellFromCast (choice, event = {}) {
		if (!choice?.spell || !choice?.spellData) return false;
		if (!this._cachedAttacks?.length) this.renderAttacks();

		const eligibleAttacks = (this._cachedAttacks || []).filter(attack => this._canChannelSpellThroughAttack(attack));
		if (!eligibleAttacks.length) {
			JqueryUtil.doToast({
				type: "warning",
				content: `${choice.spell.name} requires an equipped melee weapon. Equip one in Inventory, then cast again.`,
			});
			return false;
		}

		let attack = eligibleAttacks[0];
		if (eligibleAttacks.length > 1) {
			const picked = await InputUiUtil.pGetUserEnum(/** @type {*} */ ({
				title: `Channel ${choice.spell.name} Through Which Weapon?`,
				values: eligibleAttacks.map(it => `${it.name} (${it.damage} ${it.damageType})`),
				isResolveItem: false,
			}));
			if (picked == null) return false;
			attack = eligibleAttacks[picked];
		}

		const didRoll = await this._rollAttack(attack.id, event);
		if (didRoll === false) return false;
		this._armChannelSpellRider(attack.id, choice);
		return true;
	}

	attachCommittedSpellCastToPendingChannelRider (receipt) {
		if (!this._pendingSpellRider || !receipt?.receiptId) return false;
		this._pendingSpellRider.committedSpellCastReceipt = MiscUtil.copyFast(receipt);
		return true;
	}

	/**
	 * Clear the transient channeled-spell rider and refresh its section. Single source of
	 * truth for discard (fresh attack roll, post-consume, manual Clear button).
	 */
	_clearPendingSpellRider () {
		this._pendingSpellRider = null;
		this.renderCombatChanneledSpell?.();
	}

	/**
	 * Resolve the channeled-spell on-hit rider damage for a weapon damage roll. Returns the
	 * matching rider (+ its rolled damage) only when an armed rider targets THIS weapon attack
	 * and actually has on-hit dice (≥ level 5); otherwise nulls/zero. Pure aside from the
	 * dice roll — does NOT clear the rider (the caller does, after the roll/animation).
	 * @returns {{channelSpell: (object|null), channelSpellRoll: (object|null), channelSpellDamage: number}}
	 */
	_resolveChannelRiderDamage (attack, attackId, isCrit) {
		const rider = this._pendingSpellRider;
		// A rider "matches" this weapon damage roll if it was armed for this weapon attack
		// (regardless of whether it carries on-hit dice — below level 5 there is none yet).
		const riderMatched = !!(attack && !attack.isSpell && rider?.attackId === attackId);
		const channelSpell = (riderMatched && rider?.dice) ? rider : null;
		if (!channelSpell) return {channelSpell: null, channelSpellRoll: null, channelSpellDamage: 0, riderMatched};
		const maximize = this._state.canApplyPendingDamageMaximization?.(channelSpell.damageType);
		const channelSpellRoll = this._parseDamage(channelSpell.dice, isCrit, {maximize});
		const maximized = maximize && this._state.consumePendingDamageMaximization?.(channelSpell.damageType);
		const triggeredEffects = this._state.getTriggeredDamageEffects?.(channelSpell.damageType) || [];
		return {channelSpell, channelSpellRoll, channelSpellDamage: channelSpellRoll.total, riderMatched, maximized, triggeredEffects};
	}

	async _pApplyEfaArcaneFirearmToChannelRider ({channelSpell, channelSpellDamage} = {}) {
		const receipt = channelSpell?.committedSpellCastReceipt;
		if (!receipt || !Number.isFinite(Number(channelSpellDamage))) return null;
		const damageResult = {total: Number(channelSpellDamage), dice: channelSpell.dice};
		const eligibility = this._state.getEfaArcaneFirearmDamageEligibility?.({receipt, damageResult});
		if (!eligibility?.ok) return eligibility || null;

		const firearmRoll = this._page.rollDice
			? this._page.rollDice(1, 8)
			: Renderer.dice.parseRandomise2("1d8");
		const applied = this._state.commitEfaArcaneFirearmDamage?.({receipt, damageResult, firearmRoll});
		if (!applied?.ok) return applied || null;

		try {
			const saveResult = this._page._saveCurrentCharacter
				? await this._page._saveCurrentCharacter({isReturnStatus: true})
				: await this._page.saveCharacter?.();
			if (saveResult === false) throw new Error("saveFailed");
		} catch {
			this._state.rollbackEfaArcaneFirearmTurnReceipt?.(applied.turnReceipt);
			return {ok: false, code: "saveFailed"};
		}

		JqueryUtil.doToast({
			type: "info",
			content: `🔥 Arcane Firearm (EFA): 1d8 (${applied.firearmRoll}) added to ${channelSpell.spellName}.`,
		});
		return {
			...applied,
			rollForAnimation: {sides: 8, rolls: [applied.firearmRoll], total: applied.firearmRoll},
		};
	}

	/**
	 * Arm the transient on-hit rider for a channeled blade cantrip on a specific weapon.
	 * The rider lives only on the combat instance; it is consumed by the next matching
	 * damage roll and discarded by any fresh attack roll / re-render.
	 */
	_armChannelSpellRider (attackId, choice) {
		const channel = this._page._spells?.getWeaponChannelCantripForCharacter?.(choice.spell, choice.spellData);
		if (!channel) return;

		this._pendingSpellRider = {
			attackId,
			spellName: choice.spell.name,
			dice: channel.onHitDice || null, // null below level 5 (no extra on-hit damage yet)
			damageType: channel.onHitDamageType,
			secondaryLabel: channel.secondaryLabel,
			armedRound: this._state.getCombatRound?.() ?? null,
		};
		this.renderCombatChanneledSpell();

		const onHitStr = channel.onHitDice
			? `+${channel.onHitDice} ${channel.onHitDamageType} on hit`
			: "no extra on-hit damage yet (gained at 5th level)";
		if (typeof JqueryUtil !== "undefined" && JqueryUtil.doToast) {
			JqueryUtil.doToast(/** @type {*} */ ({
				type: "info",
				content: `✨ ${choice.spell.name} channeled — if the attack hits, roll Damage to add ${onHitStr}.`,
			}));
		}
	}

	/**
	 * Additive combat section: shows the currently-armed channeled-spell on-hit rider with
	 * an "if the attack hits" indicator and a manual clear button. Hidden when no rider is
	 * armed. Reads/clears a transient combat-instance field only (never persisted).
	 */
	renderCombatChanneledSpell () {
		const section = document.getElementById("charsheet-combat-channeled-spell-section");
		const container = document.getElementById("charsheet-combat-channeled-spell");
		if (!container) return;

		const rider = this._pendingSpellRider;
		if (!rider) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}

		if (section) section.style.display = "";
		const onHitStr = rider.dice
			? `<span class="badge badge-danger">+${rider.dice} ${rider.damageType}</span> on hit`
			: `<span class="ve-muted">no extra on-hit damage yet (gained at 5th level)</span>`;
		container.innerHTML = `
			<div class="charsheet__channeled-spell-row ve-flex-v-center ve-flex-wrap">
				<span class="mr-2">${csCombatIcon("spark")} <strong>${rider.spellName}</strong> is channeled into your next damage roll — ${onHitStr}.</span>
				<span class="ve-muted ve-small mr-2">${csCombatIcon("weapon")} if the attack hits</span>
				<button class="cs-combat-btn charsheet__channeled-spell-clear" type="button" title="Clear channeled spell">${csCombatIcon("clear")}<span>Clear</span></button>
			</div>
		`;
	}

	/**
	 * Illrigger Baleful Interdict — post-hit "place a seal?" prompt. Surfaced by the
	 * generic post-attack hook pipeline AFTER a weapon attack roll (never alters the
	 * attack/damage math). The player names the creature hit and confirms; placement
	 * spends one seal from the pool and is gated to once per turn. Fully skippable.
	 * @param {*} ctx Post-attack context from `_rollAttack`.
	 * @returns {Promise<void>}
	 */
	async _pPlaceBalefulInterdictSeal (ctx) {
		// Re-validate at prompt time (state may have changed between roll and modal).
		if (!this._state.hasBalefulInterdict?.() || (this._state.getSealsAvailable?.() || 0) <= 0) return false;
		if (!this._state.canPlaceSealThisTurn?.()) return false;

		const calcs = this._state.getFeatureCalculations?.() || {};
		const dc = calcs.interdictDc;
		const avail = this._state.getSealsAvailable?.() || 0;

		let resolveOuter = null;
		let isResolved = false;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetRollFollowup({
			title: `Baleful Interdict — ${ctx.attack?.name || "Weapon Attack"}`,
			isMinHeight0: true,
			rollFollowup: ctx.rollFollowup,
			cbClose: () => { if (resolveOuter && !isResolved) { isResolved = true; resolveOuter(); } },
		});

		return new Promise((resolve) => {
			resolveOuter = resolve;
			const finalize = (applied = false) => { if (isResolved) return; isResolved = true; resolve(applied); };

			const placeholder = ctx.attack?.name ? `creature hit by ${ctx.attack.name}` : "creature";
			const sealOptions = {attack: ctx.attack, naturalRoll: ctx.rollResult?.roll ?? ctx.rollFollowup?.naturalRoll};
			const canPlaceExtra = this._state.canPlaceTrueNameExtraSeal?.(sealOptions);
			modalInner.innerHTML = `
				<div class="charsheet__interdict-place">
					<p class="mb-2">On a hit you may place a <strong>magical seal</strong> on the target (no action, once per turn). The seal lasts 1 minute or until burned.</p>
					<div class="ve-flex ve-flex-v-center mb-2">
						<label class="mr-2 mb-0">Target:</label>
						<input type="text" class="form-control input-sm charsheet__interdict-target-ipt" placeholder="${placeholder}" style="max-width: 16rem;">
					</div>
					<div class="ve-muted ve-small mb-2">Seals available: <strong>${avail}</strong>${dc != null ? ` &middot; Interdict save DC <strong>${dc}</strong>` : ""}</div>
					${canPlaceExtra ? `<label class="ve-flex-v-center mb-2"><input type="checkbox" class="mr-2 charsheet__interdict-true-name-extra"><span>True Name: place an additional seal (spend 2 seals total)</span></label>` : ""}
					<div class="ve-flex ve-flex-h-right gap-2">
						<button class="ve-btn ve-btn-default ve-btn-sm charsheet__interdict-skip" type="button">Skip</button>
						<button class="ve-btn ve-btn-primary ve-btn-sm charsheet__interdict-confirm" type="button">Place Seal</button>
					</div>
				</div>`;

			const ipt = /** @type {HTMLInputElement} */ (modalInner.querySelector(".charsheet__interdict-target-ipt"));
			modalInner.querySelector(".charsheet__interdict-skip")?.addEventListener("click", () => { finalize(); doClose(false); });
			modalInner.querySelector(".charsheet__interdict-confirm")?.addEventListener("click", () => {
				const target = (ipt?.value || "").trim() || (ctx.attack?.name ? `Target of ${ctx.attack.name}` : "Target");
				const extraSeal = !!modalInner.querySelector(".charsheet__interdict-true-name-extra")?.checked;
				const placed = this._state.placeSeal?.(target, {...sealOptions, extraSeal});
				if (placed) {
					JqueryUtil.doToast({type: "success", content: `🔥 Baleful Interdict seal placed on ${placed.target}. Seals left: ${this._state.getSealsAvailable?.()}`});
					this.renderCombatInterdiction();
					this._page.saveCharacter?.();
				} else {
					JqueryUtil.doToast({type: "warning", content: "Could not place a seal (none available, or already placed this turn)."});
				}
				finalize(!!placed);
				doClose(true);
			});
			setTimeout(() => { try { ipt?.focus(); } catch (e) { /* ignore */ } }, 50);
		});
	}

	/**
	 * Best-effort Passive/Active classification for an interdict boon, from its entry
	 * text; drives the display tag in the panel. Each boon's computed effect is surfaced
	 * separately via {@link CharacterSheetState#getFeatureEffectSummary}, and boons with a
	 * discrete on-sheet effect expose an Apply button (see
	 * {@link CharacterSheetState#applyInterdictBoonActivation}).
	 * @param {object} boon
	 * @returns {"Active"|"Passive"}
	 */
	_getInterdictBoonActivation (boon) {
		const text = JSON.stringify(boon?.entries || boon?.description || "").toLowerCase();
		if (/\b(bonus action|reaction|as an action|you can|when you|you may)\b/.test(text)) return "Active";
		return "Passive";
	}

	/**
	 * Additive combat-tab Interdiction panel (Illrigger Baleful Interdict). Shows the
	 * seal pool (available / max), the Interdict save DC, controls to place / burn / move
	 * seals, and the list of KNOWN interdict boons (name + Passive/Active tag + the boon's
	 * computed effect summary + an Apply button for boons with a discrete on-sheet effect,
	 * e.g. Soul Eater temp HP). Hidden entirely unless the character has Baleful Interdict.
	 */
	renderCombatInterdiction () {
		const section = document.getElementById("charsheet-combat-interdiction-section");
		const container = document.getElementById("charsheet-combat-interdiction");
		if (!container) return;

		if (!this._state.hasBalefulInterdict?.()) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";

		const calcs = this._state.getFeatureCalculations?.() || {};
		const dc = calcs.interdictDc;
		const sealDamage = calcs.sealDamage || "1d6";
		const max = this._state.getSealsMax?.() || 0;
		const avail = this._state.getSealsAvailable?.() || 0;
		const placements = this._state.getSealPlacements?.() || [];
		const selectedBoons = this._state.getInterdictBoons?.() || [];
		// (R22 #8) Moloch's Interdiction free boons are always-known and budget-free, so they
		// live OUTSIDE getInterdictBoons() (which feeds the known-boon budget). Surface them
		// in the panel alongside selected boons, deduped, flagged via `_molochGranted`.
		const molochBoons = this._state.getMolochInterdictionBoons?.() || [];
		const redundantBoonNames = new Set((this._state.getRedundantInterdictBoonPicks?.() || []).map(b => (b.name || "").toLowerCase()));
		const seenBoonNames = new Set(selectedBoons.map(b => (b.name || "").toLowerCase()));
		const boons = [...selectedBoons, ...molochBoons.filter(b => !seenBoonNames.has((b.name || "").toLowerCase()))];

		const placementsHtml = placements.length
			? placements.map(p => `
				<div class="charsheet__interdict-seal-row ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-1" data-placement-id="${p.id}">
					<span class="bold mr-1">${p.target}</span>
					<span class="badge badge-danger" title="Seals on this creature">${p.count} seal${p.count === 1 ? "" : "s"}</span>
					${p.soulsDoom ? `<span class="badge badge-warning charsheet__interdict-souls-doom-badge" title="Soul's Doom: +${calcs.soulsDoomDamage} damage whenever this creature takes damage while sealed (added to seal burns automatically)">Soul's Doom</span>` : ""}
					<input type="number" class="form-control input-sm charsheet__interdict-burn-count" min="1" max="${p.count}" value="${p.count}" style="width: 4rem;" title="Seals to burn">
					<select class="form-control input-sm charsheet__interdict-burn-type" style="width: 7rem;" title="Damage type">
						<option value="fire">fire</option>
						<option value="necrotic">necrotic</option>
					</select>
					<button class="cs-combat-btn cs-combat-btn--danger charsheet__interdict-burn" type="button" title="Burn seals: ${sealDamage} per seal when the creature takes damage from another source">${csCombatIcon("fire")}<span>Burn</span></button>
					<button class="cs-combat-btn charsheet__interdict-move" type="button" title="On this creature's death, move all its seals to a new creature within 30 ft (bonus action)">${csCombatIcon("move")}<span>Move</span></button>
				</div>`).join("")
			: `<div class="ve-muted ve-small">No creatures are currently interdicted.</div>`;

		const activatableBoonEntries = this._state.getActivatableFeatures?.() || [];
		const boonsHtml = boons.length
			? boons.map(b => {
				const activation = this._getInterdictBoonActivation(b);
				const badgeCls = activation === "Active" ? "badge-primary" : "badge-secondary";
				let nameHtml = b.name;
				if (this._page?.getHoverLink && b.source) {
					try { nameHtml = this._page.getHoverLink(UrlUtil.PG_OPT_FEATURES, b.name, b.source); } catch (e) { nameHtml = b.name; }
				}
				// (R22 #8) Free boons granted by Moloch's Interdiction are always known and
				// don't count against the boon budget — flag them so the player can tell them
				// apart from selected boons.
				const grantedHtml = b._molochGranted
					? `<span class="badge badge-info charsheet__interdict-boon-granted" title="Free boon granted by Moloch's Interdiction — always known, doesn't count against the boons you know">Moloch's Interdiction</span>`
					: redundantBoonNames.has((b.name || "").toLowerCase())
						? `<span class="badge badge-warning charsheet__interdict-boon-redundant" title="Moloch's Interdiction already grants this boon for free, but this pick still counts against the boons you know — replace it with another boon on your next Illrigger level-up">Duplicate pick — replace on level-up</span>`
						: "";
				const summary = this._state.getFeatureEffectSummary?.(b, calcs) || "";
				const summaryHtml = summary
					? `<span class="badge badge-success charsheet__interdict-boon-effect" title="Computed effect">${summary}</span>`
					: "";
				const canActivate = this._state.hasInterdictBoonActivation?.(b.name);
				const canApplyNow = canActivate ? (this._state.canApplyInterdictBoonActivation?.(b.name, calcs) ?? true) : false;
				const applyLabel = canActivate ? (this._state.getInterdictBoonActivationLabel?.(b.name) || "Apply") : "Apply";
				const applyTitle = canActivate
					? (canApplyNow ? `${applyLabel} — apply this boon's effect to your sheet` : "No seals available")
					: "";
				const activateBtn = canActivate
					? `<button class="cs-combat-btn cs-combat-btn--primary charsheet__interdict-boon-activate ml-auto" type="button" data-boon-name="${(b.name || "").replace(/"/g, "&quot;")}" ${canApplyNow ? "" : "disabled"} title="${applyTitle}">${applyLabel}</button>`
					: "";
				// (R22 #6) Durational boons (Veil of Lies, Shadow Shroud, Hellish Frenzy,
				// Hellsight) are named toggle states that expend a seal. Surface a one-click
				// Invoke/End button here so they are usable directly from the Interdiction
				// panel (the canonical home), routed through the same seal-spend + state
				// activation path as the abilities area.
				const boonAf = activatableBoonEntries.find(a => a.feature?.name === b.name && CharacterSheetState.isInterdictBoonEntry?.(a));
				let toggleBtn = "";
				if (boonAf) {
					const nm = (b.name || "").replace(/"/g, "&quot;");
					if (boonAf.isActive) {
						toggleBtn = `<button class="cs-combat-btn cs-combat-btn--danger charsheet__interdict-boon-toggle ml-auto" type="button" data-boon-name="${nm}" title="End this boon's effect">End</button>`;
					} else {
						const canAfford = avail > 0;
						toggleBtn = `<button class="cs-combat-btn cs-combat-btn--primary charsheet__interdict-boon-toggle ml-auto" type="button" data-boon-name="${nm}" ${canAfford ? "" : "disabled"} title="${canAfford ? "Expend a seal to activate this boon" : "No seals available"}">Invoke (1 seal)</button>`;
					}
				}
				return `
					<div class="charsheet__interdict-boon-row ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-1">
						<span class="bold mr-1">${nameHtml}</span>
						${grantedHtml}
						<span class="badge ${badgeCls} charsheet__interdict-boon-status" title="${activation === "Active" ? "Requires an action/trigger to use" : "Always-on benefit"}">${activation}</span>
						${summaryHtml}
						${toggleBtn || activateBtn}
					</div>`;
			}).join("")
			: `<div class="ve-muted ve-small">No interdict boons known yet.</div>`;

		// Charm Enemy (Illrigger L3): when seal-placing on a Humanoid the target makes a
		// Charisma save or is charmed. The charmed condition lands on the TARGET, never the
		// caster, so it is surfaced here as a tracked target-effect (not a self condition).
		const charmEnemyHtml = calcs.hasCharmEnemy
			? (() => {
				const ceDc = calcs.charmEnemyDc != null ? calcs.charmEnemyDc : dc;
				const ce = (this._state.getResources?.() || []).find(r => (r.name || "").toLowerCase() === "charm enemy");
				const ceMax = ce?.max != null ? ce.max : (calcs.charmEnemyUses != null ? calcs.charmEnemyUses : null);
				const ceCur = ce?.current;
				const usesStr = ceMax != null
					? (ceCur != null ? `${ceCur} / ${ceMax}` : `${ceMax}`)
					: "—";
				const canCharm = ceCur == null || ceCur > 0;
				return `
				<div class="charsheet__interdict-charm mb-2">
					<div class="ve-muted ve-small mb-1">Charm Enemy</div>
					<div class="charsheet__interdict-charm-row ve-flex ve-flex-v-center ve-flex-wrap gap-2">
						<span title="When you seal a Humanoid you may attempt to charm it">${csCombatIcon("charm")}Target makes a <strong>DC ${ceDc != null ? ceDc : "—"}</strong> Charisma save or is <strong>charmed</strong> (1 hour)</span>
						<span class="charsheet__interdict-charm-uses ve-muted ve-small" title="Uses = Charisma modifier (min 1); regained on a long rest">Uses <strong>${usesStr}</strong></span>
						<button class="cs-combat-btn cs-combat-btn--primary charsheet__interdict-charm-use ml-auto" type="button" ${canCharm ? "" : "disabled"} title="${canCharm ? "Spend a use to attempt to charm a sealed Humanoid" : "No uses remaining (regained on a long rest)"}">${csCombatIcon("charm")}<span>Charm a target</span></button>
					</div>
				</div>`;
			})()
			: "";

		// Superior Interdict (Illrigger L14): seal damage ignores resistance + a
		// bonus-action seal regain (1/long rest, only when you have none). Surface both in
		// the panel — the passive note plus a usable Regain button — so the feature isn't a
		// dead "does nothing" entry (R22 #11).
		const superiorInterdictHtml = calcs.hasSuperiorInterdict
			? (() => {
				const canRegain = this._state.canRegainSealViaSuperiorInterdict?.();
				const usedUp = avail <= 0 && !canRegain;
				const title = avail > 0
					? "You can only regain a seal with Superior Interdict when you have none remaining"
					: usedUp
						? "Already used since your last long rest"
						: "Bonus action: regain 1 seal (once per long rest)";
				return `
				<div class="charsheet__interdict-superior mb-2">
					<div class="ve-muted ve-small mb-1">Superior Interdict</div>
					<div class="charsheet__interdict-superior-row ve-flex ve-flex-v-center ve-flex-wrap gap-2">
						<span title="Your seal damage ignores the target's resistances">${csCombatIcon("weapon")}Seal damage <strong>ignores resistance</strong></span>
						<button class="cs-combat-btn cs-combat-btn--primary charsheet__interdict-superior-regain ml-auto" type="button" ${canRegain ? "" : "disabled"} title="${title}">${csCombatIcon("recycle")}<span>Regain a seal (bonus action)</span></button>
					</div>
				</div>`;
			})()
			: "";

		const trueNameHtml = (this._state.getTrueNameWeapons?.() || []).filter(item => item.tier >= 2).map(item => `
			<div class="ve-flex ve-flex-v-center ve-flex-wrap gap-2 mb-2">
				<span class="ve-small">${CharacterSheetClassUtils.escapeHtml(item.name)}: when you reduce an enemy to 0 HP, regain ${item.tier === 3 ? "2 seals and gain temporary HP equal to your Illrigger level" : "1 seal"} (no action; once until the following dusk).</span>
				<button type="button" class="cs-combat-btn charsheet__interdict-true-name-regain" data-item-id="${CharacterSheetClassUtils.escapeHtml(item.id)}" ${item.recoveryAvailable ? "" : "disabled"}>True Name recovery</button>
				${!item.recoveryAvailable ? `<button type="button" class="cs-combat-btn charsheet__interdict-true-name-dusk" data-item-id="${CharacterSheetClassUtils.escapeHtml(item.id)}">Recharge at dusk</button>` : ""}
			</div>`).join("");

		container.innerHTML = `
			<div class="charsheet__interdict-panel">
				<div class="charsheet__interdict-summary ve-flex ve-flex-v-center ve-flex-wrap gap-2 mb-2">
					<span class="charsheet__interdict-dc" title="Interdict save DC = 8 + proficiency + CHA">${csCombatIcon("dc")}Save DC <strong>${dc != null ? dc : "—"}</strong></span>
					<span class="charsheet__interdict-pool" title="Seals refresh on a short or long rest">${csCombatIcon("fire")}Seals <strong>${avail}</strong> / ${max}</span>
					<span class="ve-muted ve-small" title="Burn damage per seal">${sealDamage} per seal</span>
					<button class="cs-combat-btn charsheet__interdict-regain" type="button" ${avail < max ? "" : "disabled"} title="Manual recovery when a rule or your DM grants a seal; does not end existing placements">Regain 1 (manual)</button>
					<button class="cs-combat-btn cs-combat-btn--primary charsheet__interdict-place-btn ml-auto" type="button" ${avail > 0 ? "" : "disabled"} title="Place a seal on a creature (bonus action, or no action on a weapon hit)">Place seal</button>
				</div>
				<div class="charsheet__interdict-seals mb-2">
					<div class="ve-muted ve-small mb-1">Interdicted creatures</div>
					${placementsHtml}
				</div>
				${charmEnemyHtml}
				${superiorInterdictHtml}
				${trueNameHtml}
				<div class="charsheet__interdict-boons">
					<div class="ve-muted ve-small mb-1">Known interdict boons</div>
					${boonsHtml}
				</div>
			</div>`;

		container.querySelector(".charsheet__interdict-regain")?.addEventListener("click", () => {
			const regained = this._state.regainSeals(1);
			JqueryUtil.doToast({type: regained ? "success" : "warning", content: regained ? "Regained 1 seal (manual adjustment)." : "Your seal pool is already full."});
			this.renderCombatInterdiction();
			this._page._features?._renderResources();
			this._page.saveCharacter?.();
		});
		container.querySelectorAll(".charsheet__interdict-true-name-regain").forEach(btn => btn.addEventListener("click", async () => {
			const enemyDefeated = await CharacterSheetModal.pGetUserBoolean({
				title: "True Name recovery",
				htmlDescription: "Have you reduced an enemy to 0 HP? This uses this weapon's recovery until the following dusk.",
				textYes: "Yes — use recovery",
				textNo: "Cancel",
			});
			if (enemyDefeated !== true) return;
			const result = this._state.regainSealsFromTrueName(btn.dataset.itemId, {enemyDefeated: true});
			JqueryUtil.doToast({type: result.ok ? "success" : "warning", content: result.label});
			this.renderCombatInterdiction();
			this._page._renderHp?.();
			this._page._features?._renderResources();
			this._page.saveCharacter?.();
		}));
		container.querySelectorAll(".charsheet__interdict-true-name-dusk").forEach(btn => btn.addEventListener("click", async () => {
			const isDusk = await CharacterSheetModal.pGetUserBoolean({
				title: "Recharge True Name at dusk",
				htmlDescription: "Has the following dusk occurred since this weapon's recovery was used? A rest alone does not recharge it.",
				textYes: "Dusk has occurred — recharge",
				textNo: "Cancel",
			});
			if (isDusk !== true) return;
			if (!this._state.resetTrueNameRecovery(btn.dataset.itemId)) {
				JqueryUtil.doToast({type: "warning", content: "That True Name weapon is no longer in your inventory."});
				return;
			}
			this.renderCombatInterdiction();
			this._page.saveCharacter?.();
		}));

		// --- Superior Interdict: regain a seal (bonus action, 1/long rest) ---
		container.querySelector(".charsheet__interdict-superior-regain")?.addEventListener("click", () => {
			const result = this._state.regainSealViaSuperiorInterdict?.();
			if (!result?.ok) { JqueryUtil.doToast({type: "warning", content: result?.label || "Could not regain a seal."}); return; }
			JqueryUtil.doToast({type: "success", content: result.label});
			this.renderCombatInterdiction();
			this._page.saveCharacter?.();
		});

		// --- Place seal ---
		container.querySelector(".charsheet__interdict-place-btn")?.addEventListener("click", () => {
			void this._pPlaceSealFromPanel();
		});

		// --- Burn seals ---
		container.querySelectorAll(".charsheet__interdict-burn").forEach((btn) => {
			btn.addEventListener("click", () => {
				const row = btn.closest(".charsheet__interdict-seal-row");
				const id = row?.dataset.placementId;
				const count = parseInt(/** @type {HTMLInputElement} */ (row?.querySelector(".charsheet__interdict-burn-count"))?.value || "1", 10);
				const type = /** @type {HTMLSelectElement} */ (row?.querySelector(".charsheet__interdict-burn-type"))?.value || "fire";
				const result = this._state.burnSeals?.(id, count, type);
				if (!result) { JqueryUtil.doToast({type: "warning", content: "Could not burn seals."}); return; }
				let rolled = null;
				try { rolled = this._parseDamage(result.dice, false); } catch (e) { rolled = null; }
				if (rolled && typeof rolled.total === "number") {
					// Animate the ACTUAL seal-damage dice (NdN d6) — not a phantom d20 — and
					// pass an explicit `subtitle` so the result popup's breakdown shows the
					// damage roll. Without a subtitle, showDiceResult defaults the breakdown
					// to a hardcoded "1d20 (…)", which is the d20 players were seeing here.
					const diceGroups = [];
					this._pushDiceGroup(diceGroups, rolled);
					if (diceGroups.length) void this._page.pAnimateDamageDice?.(diceGroups);
					this._page.showDiceResult?.({
						title: `Baleful Interdict — Burn ${result.count} Seal${result.count === 1 ? "" : "s"}`,
						subtitle: `${result.dice} ${result.damageType}`,
						roll: rolled.total,
						total: rolled.total,
						resultClass: "text-danger",
						resultNote: `${result.damageType} damage on ${result.target}`,
					});
				}
				JqueryUtil.doToast({type: "info", content: `Burned ${result.count} seal${result.count === 1 ? "" : "s"} on ${result.target}: ${result.dice} ${result.damageType}${rolled && typeof rolled.total === "number" ? ` → ${rolled.total}` : ""} damage${result.soulsDoomBonus ? ` (includes Soul's Doom +${result.soulsDoomBonus})` : ""}${result.ignoresResistance ? " — ignores resistance (Superior Interdict)" : ""}.`});
				this.renderCombatInterdiction();
				this._page.saveCharacter?.();
			});
		});

		// --- Move seals (on death) ---
		container.querySelectorAll(".charsheet__interdict-move").forEach((btn) => {
			btn.addEventListener("click", () => {
				const row = btn.closest(".charsheet__interdict-seal-row");
				const id = row?.dataset.placementId;
				void this._pMoveSealFromPanel(id);
			});
		});

		// --- Apply a boon's discrete on-sheet effect (e.g. Soul Eater temp HP) ---
		container.querySelectorAll(".charsheet__interdict-boon-activate").forEach((btn) => {
			btn.addEventListener("click", async () => {
				const boonName = btn.dataset.boonName || "";
				// (S3 #10) Slippery Ploy is a seal PLACEMENT reaction, not a bare seal-spend —
				// route it to the target-prompt flow so a real, tracked placement is created.
				if (/^slippery ploy$/i.test(boonName.trim())) { await this._pSlipperyPloyPlaceSeal(); return; }
				const result = this._state.applyInterdictBoonActivation?.(boonName);
				if (!result) { JqueryUtil.doToast({type: "warning", content: `No on-sheet effect to apply for "${boonName || "this boon"}".`}); return; }
				JqueryUtil.doToast({type: "success", content: result.label});
				this._page._renderHp?.();
				this.renderCombatInterdiction();
				this._page.saveCharacter?.();
			});
		});

		// --- (R22 #6) Invoke / End a durational interdict boon (spend a seal + toggle the
		// named buff state) directly from the panel. Reuses the canonical features-area
		// invoke path so the seal spend + state activation stay identical everywhere. ---
		container.querySelectorAll(".charsheet__interdict-boon-toggle").forEach((btn) => {
			btn.addEventListener("click", async () => {
				const boonName = btn.dataset.boonName || "";
				const feature = (this._state.getFeatures?.() || []).find(f => (f.name || "") === boonName);
				if (!feature) { JqueryUtil.doToast({type: "warning", content: `Could not find "${boonName}".`}); return; }
				const af = (this._state.getActivatableFeatures?.() || []).find(a => a.feature?.id === feature.id && CharacterSheetState.isInterdictBoonEntry?.(a));
				if (af?.isActive) {
					if (af.stateTypeId) this._state.deactivateState?.(af.stateTypeId);
					JqueryUtil.doToast({type: "info", content: `${boonName} ended.`});
				} else {
					const ok = await this._page._pUseFeatureAbility?.(feature);
					if (!ok) { JqueryUtil.doToast({type: "warning", content: `Could not invoke ${boonName}.`}); return; }
				}
				this._page._renderActiveStates?.();
				this.renderCombatStates?.();
				this.renderCombatInterdiction();
				// (S3 #12) A sense-granting boon (Hellsight → truesight) lives on the boon's
				// active state, so ending it must repaint the Overview senses display — the
				// targeted renders above don't touch it, which left a stale "Truesight 60 ft."
				// row after End. The invoke path already refreshes senses via _renderCharacter.
				this._page._renderSenses?.();
				this._page.saveCharacter?.();
			});
		});

		// --- (R22 #5) Charm Enemy: spend a use and prompt for the sealed Humanoid target,
		// surfacing the save it must make. The charmed condition lands on the TARGET, so we
		// report it rather than apply a self condition. ---
		container.querySelector(".charsheet__interdict-charm-use")?.addEventListener("click", async () => {
			const ce = (this._state.getResources?.() || []).find(r => (r.name || "").toLowerCase() === "charm enemy");
			if (ce && ce.current <= 0) { JqueryUtil.doToast({type: "warning", content: "Charm Enemy has no uses remaining (regained on a long rest)."}); return; }
			const target = await InputUiUtil.pGetUserString({title: "Charm Enemy — name the sealed Humanoid"});
			if (target == null) return;
			if (ce) this._state.setResourceCurrent(ce.id, Math.max(0, ce.current - 1));
			const ceDc = calcs.charmEnemyDc != null ? calcs.charmEnemyDc : dc;
			JqueryUtil.doToast({type: "info", content: `${target || "The target"} must make a DC ${ceDc != null ? ceDc : "—"} Charisma save or be charmed by you for 1 hour.`, autoHideTime: 10000});
			this.renderCombatInterdiction();
			this._page.saveCharacter?.();
		});
	}

	/**
	 * Build the selectable destination list for the Place-seal modal: every currently
	 * interdicted creature (so the player can stack another seal) is offered, and the
	 * caller always also exposes a "new creature" free-text entry. Pure (no DOM) so the
	 * option set is unit-testable.
	 * @returns {Array<{id:string, target:string, count:number}>}
	 */
	_getSealPlaceTargets () {
		return (this._state.getSealPlacements?.() || []).map(p => ({id: p.id, target: p.target, count: p.count}));
	}

	/**
	 * Build the selectable destination list for the Move-seal modal: every interdicted
	 * creature EXCEPT the source placement (you cannot move a creature's seals onto
	 * itself). Pure (no DOM) so the option set is unit-testable.
	 * @param {string} sourceId the placement id whose seals are being moved.
	 * @returns {Array<{id:string, target:string, count:number}>}
	 */
	_getSealMoveTargets (sourceId) {
		return (this._state.getSealPlacements?.() || [])
			.filter(p => p.id !== sourceId)
			.map(p => ({id: p.id, target: p.target, count: p.count}));
	}

	/**
	 * Interdiction-panel "Place seal" flow. Replaces the old bare name-prompt with a
	 * clear modal that explains the action, lists already-interdicted creatures as
	 * one-click "add another seal" options, and offers a free-text field for a new
	 * creature. Out of combat the once-per-turn gate is inert; in combat a second placement
	 * in the same round needs an explicit DM-ruling confirmation before it is forced.
	 * Soul's Doom (bonus-action placement) can mark the placement so burns add +PB.
	 * @returns {Promise<void>}
	 */
	async _pPlaceSealFromPanel () {
		if ((this._state.getSealsAvailable?.() || 0) <= 0) {
			JqueryUtil.doToast({type: "warning", content: "No seals available — take a short or long rest to recover them."});
			return;
		}

		let force = false;
		if (this._state.canPlaceSealThisTurn && !this._state.canPlaceSealThisTurn()) {
			const override = await CharacterSheetModal.pGetUserBoolean({
				title: "Seal already placed this turn",
				htmlDescription: "Baleful Interdict places a seal once on each of your turns. Place another anyway (for example a reaction or a DM ruling)?",
				textYes: "Place anyway",
				textNo: "Cancel",
			});
			if (override !== true) return;
			force = true;
		}

		const calcs = this._state.getFeatureCalculations?.() || {};
		const dc = calcs.interdictDc;
		const avail = this._state.getSealsAvailable?.() || 0;
		const existing = this._getSealPlaceTargets();
		let soulsDoomCb = null;

		const place = (target) => {
			const soulsDoom = !!soulsDoomCb?.checked;
			const placed = this._state.placeSeal?.((target || "").trim() || "Target", {force, soulsDoom});
			if (placed) {
				const notes = [];
				if (placed.soulsDoom && soulsDoom) notes.push(`Soul's Doom: +${calcs.soulsDoomDamage} damage whenever it takes damage while sealed`);
				if (calcs.hasDissOnslaught) notes.push("Dis's Onslaught: if you used your action to attack, make one weapon attack as part of this bonus action");
				JqueryUtil.doToast({type: "success", content: `Seal placed on ${placed.target}. Seals left: ${this._state.getSealsAvailable?.()}${notes.length ? `. ${notes.join(". ")}.` : ""}`, autoHideTime: notes.length ? 10000 : undefined});
				this.renderCombatInterdiction();
				this._page.saveCharacter?.();
			} else {
				JqueryUtil.doToast({type: "warning", content: "Could not place a seal."});
			}
		};

		const existingHtml = existing.length
			? `<div class="charsheet__interdict-modal-sublabel">Add a seal to an already-interdicted creature:</div>
				<div class="charsheet__interdict-modal-chips ve-flex ve-flex-wrap gap-1 mb-2">
					${existing.map(p => `<button class="ve-btn ve-btn-default ve-btn-xs charsheet__interdict-place-existing" type="button" data-target="${(p.target || "").replace(/"/g, "&quot;")}">${p.target} <span class="ve-muted">(${p.count})</span></button>`).join("")}
				</div>`
			: "";

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Place Baleful Interdict Seal",
			isMinHeight0: true,
		});

		modalInner.innerHTML = `
			<div class="charsheet__interdict-place charsheet__interdict-modal">
				<p class="charsheet__interdict-modal-lead">Place a <strong>magical seal</strong> on a creature. The seal lasts 1 minute or until burned for ${calcs.sealDamage || "1d6"} fire or necrotic damage.</p>
				${existingHtml}
				<label class="charsheet__interdict-modal-field">
					<span class="charsheet__interdict-modal-label">${existing.length ? "…or seal a new creature" : "Name the creature to seal"}</span>
					<div class="charsheet__interdict-modal-inputrow ve-flex ve-flex-v-center">
						<input type="text" class="form-control input-sm charsheet__interdict-target-ipt" placeholder="creature name">
						<button class="ve-btn ve-btn-primary ve-btn-sm ml-2 charsheet__interdict-confirm" type="button">Place Seal</button>
					</div>
				</label>
				<div class="charsheet__interdict-modal-meta">Seals available: <strong>${avail}</strong>${dc != null ? ` &middot; Interdict save DC <strong>${dc}</strong>` : ""}</div>
				${calcs.hasSoulsDoom ? `<label class="charsheet__interdict-modal-field ve-flex ve-flex-v-center mt-2" title="Soul's Doom: when you place seals with a bonus action, the creature takes extra damage equal to your proficiency bonus whenever it takes damage until the seals are removed. Burns from this sheet add it automatically.">
					<input type="checkbox" class="charsheet__interdict-souls-doom mr-1">
					<span>Soul's Doom (bonus-action placement): +${calcs.soulsDoomDamage} damage while sealed</span>
				</label>` : ""}
			</div>`;
		soulsDoomCb = /** @type {HTMLInputElement} */ (modalInner.querySelector(".charsheet__interdict-souls-doom"));

		modalInner.querySelectorAll(".charsheet__interdict-place-existing").forEach((btn) => {
			btn.addEventListener("click", () => { place(btn.dataset.target); doClose(true); });
		});
		const ipt = /** @type {HTMLInputElement} */ (modalInner.querySelector(".charsheet__interdict-target-ipt"));
		const confirm = () => {
			const target = (ipt?.value || "").trim();
			if (!target) { JqueryUtil.doToast({type: "warning", content: "Enter a creature name (or pick an existing one)."}); return; }
			place(target);
			doClose(true);
		};
		modalInner.querySelector(".charsheet__interdict-confirm")?.addEventListener("click", confirm);
		ipt?.addEventListener("keydown", (e) => { if (e.key === "Enter") confirm(); });
		setTimeout(() => { try { ipt?.focus(); } catch (e) { /* ignore */ } }, 50);
	}

	/**
	 * Interdiction-panel "Move seals" flow (on a sealed creature's death, move all its
	 * seals to a new creature within 30 ft). Replaces the old bare name-prompt with a
	 * modal that names the source creature, lists the OTHER interdicted creatures as
	 * one-click destinations, and offers a free-text field for a brand-new creature.
	 * @param {string} sourceId the placement id whose seals are moving.
	 * @returns {Promise<void>}
	 */
	async _pMoveSealFromPanel (sourceId) {
		const source = (this._state.getSealPlacements?.() || []).find(p => p.id === sourceId);
		if (!source) { JqueryUtil.doToast({type: "warning", content: "Could not find the seals to move."}); return; }

		const destinations = this._getSealMoveTargets(sourceId);

		const move = (target) => {
			const moved = this._state.moveSeals?.(sourceId, (target || "").trim());
			if (moved) {
				JqueryUtil.doToast({type: "success", content: `Seals moved to ${moved.target}.`});
				this.renderCombatInterdiction();
				this._page.saveCharacter?.();
			} else {
				JqueryUtil.doToast({type: "warning", content: "Could not move seals."});
			}
		};

		const destHtml = destinations.length
			? `<div class="charsheet__interdict-modal-sublabel">Move to another interdicted creature:</div>
				<div class="charsheet__interdict-modal-chips ve-flex ve-flex-wrap gap-1 mb-2">
					${destinations.map(p => `<button class="ve-btn ve-btn-default ve-btn-xs charsheet__interdict-move-existing" type="button" data-target="${(p.target || "").replace(/"/g, "&quot;")}">${p.target} <span class="ve-muted">(${p.count})</span></button>`).join("")}
				</div>`
			: "";

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Move Seals (within 30 ft)",
			isMinHeight0: true,
		});

		modalInner.innerHTML = `
			<div class="charsheet__interdict-place charsheet__interdict-modal">
				<p class="charsheet__interdict-modal-lead">Move all <strong>${source.count} seal${source.count === 1 ? "" : "s"}</strong> from <strong>${source.target}</strong> to another creature within 30 ft (a bonus action on that creature's death).</p>
				${destHtml}
				<label class="charsheet__interdict-modal-field">
					<span class="charsheet__interdict-modal-label">${destinations.length ? "…or move to a new creature" : "Name the new creature"}</span>
					<div class="charsheet__interdict-modal-inputrow ve-flex ve-flex-v-center">
						<input type="text" class="form-control input-sm charsheet__interdict-target-ipt" placeholder="creature name">
						<button class="ve-btn ve-btn-primary ve-btn-sm ml-2 charsheet__interdict-confirm" type="button">Move Seals</button>
					</div>
				</label>
			</div>`;

		modalInner.querySelectorAll(".charsheet__interdict-move-existing").forEach((btn) => {
			btn.addEventListener("click", () => { move(btn.dataset.target); doClose(true); });
		});
		const ipt = /** @type {HTMLInputElement} */ (modalInner.querySelector(".charsheet__interdict-target-ipt"));
		const confirm = () => {
			const target = (ipt?.value || "").trim();
			if (!target) { JqueryUtil.doToast({type: "warning", content: "Enter a creature name (or pick an existing one)."}); return; }
			move(target);
			doClose(true);
		};
		modalInner.querySelector(".charsheet__interdict-confirm")?.addEventListener("click", confirm);
		ipt?.addEventListener("keydown", (e) => { if (e.key === "Enter") confirm(); });
		setTimeout(() => { try { ipt?.focus(); } catch (e) { /* ignore */ } }, 50);
	}

	/**
	 * (S3 #10) Slippery Ploy reaction flow: when a creature targets you, place a seal on
	 * that creature (forcing it to make a Charisma save or retarget / lose the effect). The
	 * seal is a REAL, tracked placement — routed through the shared
	 * {@link CharacterSheetState#applyInterdictBoonActivation} → `placeSeal` path so it spends
	 * a seal AND appears in the interdicted-creatures list. Mirrors the Place-seal modal:
	 * the attacker can be an already-interdicted creature (stack a seal) or a new one.
	 * @returns {Promise<void>}
	 */
	async _pSlipperyPloyPlaceSeal () {
		if ((this._state.getSealsAvailable?.() || 0) <= 0) {
			JqueryUtil.doToast({type: "warning", content: "No seals available — take a short or long rest to recover them."});
			return;
		}

		const calcs = this._state.getFeatureCalculations?.() || {};
		const dc = calcs.slipperyPloyDc != null ? calcs.slipperyPloyDc : calcs.interdictDc;
		const avail = this._state.getSealsAvailable?.() || 0;
		const existing = this._getSealPlaceTargets();

		const place = (target) => {
			const result = this._state.applyInterdictBoonActivation?.("Slippery Ploy", calcs, {target: (target || "").trim() || "Attacker"});
			if (result?.placement) {
				JqueryUtil.doToast({type: "success", content: result.label});
				this.renderCombatInterdiction();
				this._page.saveCharacter?.();
			} else {
				JqueryUtil.doToast({type: "warning", content: "Could not place a Slippery Ploy seal."});
			}
		};

		const existingHtml = existing.length
			? `<div class="ve-muted ve-small mb-1">Add a seal to an already-interdicted creature:</div>
				<div class="ve-flex ve-flex-wrap gap-1 mb-2">
					${existing.map(p => `<button class="ve-btn ve-btn-default ve-btn-xs charsheet__interdict-place-existing" type="button" data-target="${(p.target || "").replace(/"/g, "&quot;")}">${p.target} <span class="ve-muted">(${p.count})</span></button>`).join("")}
				</div>`
			: "";

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Slippery Ploy — Place a Seal (reaction)",
			isMinHeight0: true,
		});

		modalInner.innerHTML = `
			<div class="charsheet__interdict-place">
				<p class="mb-2">A creature targeted you with an attack, spell, or other magical effect. As a <strong>reaction</strong>, place a seal on it and force a <strong>DC ${dc != null ? dc : "—"}</strong> Charisma save. On a failed save it must choose a new target or lose the attack or effect.</p>
				${existingHtml}
				<div class="ve-muted ve-small mb-1">${existing.length ? "…or seal a new creature:" : "Name the creature to seal:"}</div>
				<div class="ve-flex ve-flex-v-center mb-2">
					<input type="text" class="form-control input-sm charsheet__interdict-target-ipt" placeholder="creature name" style="max-width: 16rem;">
					<button class="ve-btn ve-btn-primary ve-btn-sm ml-2 charsheet__interdict-confirm" type="button">Place Seal</button>
				</div>
				<div class="ve-muted ve-small">Seals available: <strong>${avail}</strong></div>
			</div>`;

		modalInner.querySelectorAll(".charsheet__interdict-place-existing").forEach((btn) => {
			btn.addEventListener("click", () => { place(btn.dataset.target); doClose(true); });
		});
		const ipt = /** @type {HTMLInputElement} */ (modalInner.querySelector(".charsheet__interdict-target-ipt"));
		const confirm = () => {
			const target = (ipt?.value || "").trim();
			if (!target) { JqueryUtil.doToast({type: "warning", content: "Enter a creature name (or pick an existing one)."}); return; }
			place(target);
			doClose(true);
		};
		modalInner.querySelector(".charsheet__interdict-confirm")?.addEventListener("click", confirm);
		ipt?.addEventListener("keydown", (e) => { if (e.key === "Enter") confirm(); });
		setTimeout(() => { try { ipt?.focus(); } catch (e) { /* ignore */ } }, 50);
	}

	/**
	 * Additive combat-tab Infernal Conduit panel (Illrigger L6). Shows the d10 dice pool
	 * (available / max), the interdict save DC, the conduit range, and controls to spend
	 * dice on the Invigorate or Devour effect. The self-side HP swing is applied to the
	 * sheet; the target-side numbers are surfaced for the player/DM to apply manually
	 * (no target entity exists on the character sheet). Hidden unless the character has
	 * Infernal Conduit.
	 */
	renderCombatConduit () {
		const section = document.getElementById("charsheet-combat-conduit-section");
		const container = document.getElementById("charsheet-combat-conduit");
		if (!container) return;

		if (!this._state.hasInfernalConduit?.()) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";

		const calcs = this._state.getFeatureCalculations?.() || {};
		const dc = calcs.interdictDc;
		const die = this._state.getInfernalConduitDie?.() || 10;
		const max = this._state.getInfernalConduitMax?.() || 0;
		const avail = this._state.getInfernalConduitAvailable?.() || 0;
		const range = this._state.getInfernalConduitRange?.() || "Touch";
		const improved = this._state.hasInfernalConduitImprovement?.();

		container.innerHTML = `
			<div class="charsheet__conduit-panel">
				<div class="charsheet__conduit-summary ve-flex ve-flex-v-center ve-flex-wrap gap-2 mb-2">
					<span title="Conduit dice refresh on a long rest">${csCombatIcon("blood")} Dice <strong>${avail}</strong> / ${max} <span class="ve-muted">d${die}</span></span>
					<span title="Constitution save DC = 8 + proficiency + CHA">${csCombatIcon("dc")} Save DC <strong>${dc != null ? dc : "—"}</strong></span>
					<span class="ve-muted ve-small" title="Range to touch/affect a creature">Range: <strong>${range}</strong></span>
				</div>
				<div class="charsheet__conduit-controls ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-2">
					<label class="charsheet__conduit-field">
						<span class="charsheet__conduit-field-label">Dice</span>
						<input type="number" class="form-control input-sm charsheet__conduit-count" min="1" max="${Math.max(1, avail)}" value="1" ${avail > 0 ? "" : "disabled"}>
					</label>
					<label class="charsheet__conduit-field">
						<span class="charsheet__conduit-field-label">Effect</span>
						<select class="form-control input-sm charsheet__conduit-effect" title="Choose the conduit effect">
							<option value="invigorate">Invigorate (heal ally)</option>
							<option value="devour">Devour (drain enemy)</option>
						</select>
					</label>
					<label class="charsheet__conduit-field">
						<span class="charsheet__conduit-field-label">Target save</span>
						<select class="form-control input-sm charsheet__conduit-save" title="Target's Constitution save result">
							<option value="fail">Save failed</option>
							<option value="success">Save succeeded</option>
						</select>
					</label>
					<button class="cs-combat-btn cs-combat-btn--spend charsheet__conduit-spend" type="button" ${avail > 0 ? "" : "disabled"} title="Spend conduit dice and resolve the effect">${csCombatIcon("blood")}<span>Spend</span></button>
				</div>
				<div class="charsheet__conduit-notes">
					<div class="charsheet__conduit-note">
						<span class="charsheet__conduit-note-key charsheet__conduit-note-key--heal">Invigorate</span>
						<span>target heals (fail: full, success: half); you take that-roll necrotic (unpreventable; 0 HP &rarr; unconscious &amp; stabilized).</span>
					</div>
					<div class="charsheet__conduit-note">
						<span class="charsheet__conduit-note-key charsheet__conduit-note-key--drain">Devour</span>
						<span>target takes necrotic (fail: full, success: half); you heal the damage dealt${improved ? "; on a failed save the target gains 1 level of exhaustion" : ""}.</span>
					</div>
				</div>
			</div>`;

		container.querySelector(".charsheet__conduit-spend")?.addEventListener("click", () => {
			if ((this._state.getInfernalConduitAvailable?.() || 0) <= 0) {
				JqueryUtil.doToast({type: "warning", content: "No conduit dice left — take a long rest to recover them."});
				return;
			}
			const count = parseInt(/** @type {HTMLInputElement} */ (container.querySelector(".charsheet__conduit-count"))?.value || "1", 10);
			const effect = /** @type {HTMLSelectElement} */ (container.querySelector(".charsheet__conduit-effect"))?.value || "invigorate";
			const saveResult = /** @type {HTMLSelectElement} */ (container.querySelector(".charsheet__conduit-save"))?.value || "fail";

			// Roll the dice for real in the UI; pass the rolled total to the state so its
			// deterministic-average default is only used in headless/test contexts.
			const n = Math.max(1, Math.min(count || 1, this._state.getInfernalConduitAvailable?.() || 1));
			let rolled = null;
			try { rolled = this._parseDamage(`${n}d${die}`, false); } catch (e) { rolled = null; }
			const rollTotal = rolled && typeof rolled.total === "number" ? rolled.total : undefined;

			const res = this._state.spendInfernalConduitDice?.(n, effect, {saveResult, roll: rollTotal});
			if (!res) { JqueryUtil.doToast({type: "warning", content: "Could not spend conduit dice."}); return; }

			const isInvig = res.effect === "invigorate";
			const targetWord = isInvig ? "heals" : "takes";
			const targetAmt = Math.abs(res.targetHpDelta);
			const selfWord = res.selfHpDelta < 0 ? "take" : "regain";
			const selfAmt = Math.abs(res.selfHpDelta);

			// Animate the ACTUAL NdN conduit dice (e.g. 5d10) and pass an explicit `subtitle`
			// so the result popup's breakdown shows the conduit roll. Without a subtitle,
			// showDiceResult defaults the breakdown to a hardcoded "1d20", which is the d20
			// players were seeing here (same class as the R20-S4 seal-burn fix).
			if (rolled) {
				const diceGroups = [];
				this._pushDiceGroup(diceGroups, rolled);
				if (diceGroups.length) void this._page.pAnimateDamageDice?.(diceGroups);
			}

			this._page.showDiceResult?.({
				title: `Infernal Conduit — ${isInvig ? "Invigorate" : "Devour"} (${res.dice})`,
				subtitle: `${res.dice} necrotic`,
				roll: res.total,
				total: res.total,
				resultClass: isInvig ? "text-success" : "text-danger",
				resultNote: ` Target ${targetWord} ${targetAmt} HP · you ${selfWord} ${selfAmt} HP`,
			});

			let toast = `${isInvig ? "Invigorate" : "Devour"} (${res.dice} → ${res.total}, save ${res.saveResult}): target ${targetWord} ${targetAmt} HP, you ${selfWord} ${selfAmt} HP.`;
			if (res.appliesExhaustion) toast += " Target gains 1 level of exhaustion.";
			if (res.selfDroppedToZero) toast += " You drop to 0 HP — unconscious and stabilized.";
			JqueryUtil.doToast({type: isInvig ? "info" : "success", content: toast});

			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});
	}

	/**
	 * Additive combat-tab Lunar Sorcery panel (DSotDQ Sorcerer). The lunar phase is a
	 * choice the player re-makes every long rest (and, from 6, every turn they are
	 * willing to pay a sorcery point for), so it gets a real control here rather than a
	 * static note on the Features tab. The panel owns the phase the way the Metamagic
	 * Dashboard owns metamagic — which is also why the three `lunarPhase*` active states
	 * are `noNameDetect` and never appear as generic toggle rows.
	 *
	 * Surfaces, in order: the phase selector, the free lunar casts, Lunar Boons (6), the
	 * Lunar Empowerment switches (14) and Lunar Phenomenon (18). Hidden entirely unless
	 * the character has Lunar Embodiment.
	 */
	/**
	 * The Psionics cockpit (MCDM Talent).
	 *
	 * The Powers tab is the library — browse, read, learn. This is the surface a Talent
	 * needs *during* a turn, on the tab they are already on: how close strain is to killing
	 * them, what is currently running, and the powers they can actually manifest right now.
	 *
	 * It renders the strain tracker and the running list through the shared psionics
	 * renderers, so the two homes cannot drift, and it lists only powers whose
	 * manifestation time fits inside a turn — a ten-minute ritual is a Powers-tab concern.
	 * Manifesting delegates to the Powers module's dialog: three entry points, one decision
	 * surface.
	 */
	renderCombatPsionics () {
		const section = document.getElementById("charsheet-combat-psionics-section");
		const container = document.getElementById("charsheet-combat-psionics");
		if (!container) return;

		if (!this._state.isPsionicManifester?.()) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";
		container.innerHTML = "";

		const state = this._state;
		const powers = this._page._powers;
		const commit = () => {
			this._page._saveCurrentCharacter?.();
			this._page._renderCharacter?.();
		};

		const calc = state.getFeatureCalculations();
		const concMax = state.getPowerConcentrationMax();
		const concNow = state.getPowerConcentrations().length;
		const stats = [
			calc.powerSaveDc ? `Save DC <strong>${calc.powerSaveDc}</strong>` : null,
			calc.powerAttackBonus != null ? `Attack <strong>+${calc.powerAttackBonus}</strong>` : null,
			`Die <strong>${state.getManifestationDie()}</strong>`,
			concMax ? `Concentrating <strong>${concNow}/${concMax}</strong>` : null,
		].filter(Boolean);
		container.append(e_({outer: `<div class="cs-psi-combat__stats">${stats.join("<span class=\"cs-psi-combat__sep\">·</span>")}</div>`}));

		renderStrainTracker(container, {
			state,
			compact: true,
			onChange: commit,
			pPickTrack: prompt => this._page._pPickStrainTrack?.(prompt),
			onStrainToMaintain: () => powers?._pStrainToMaintain?.(),
		});

		const running = e_({outer: `<div class="cs-psi-combat__running"></div>`});
		const nRunning = renderActiveManifestations(running, {
			state,
			compact: true,
			onChange: commit,
			onExert: m => powers?._pApplyOutcomeExertion?.(m),
		});
		if (nRunning) {
			container.append(e_({outer: `<div class="cs-psi-combat__label">Running</div>`}));
			container.append(running);
		}

		// Only what can be manifested inside a turn. `meta.actionType === "long"` means a
		// minute or more, which belongs to prep, not to the round in progress.
		const manifestable = state.getKnownPowers().filter(p => p.meta?.actionType !== "long");
		container.append(e_({outer: `<div class="cs-psi-combat__label">Manifest</div>`}));

		if (!manifestable.length) {
			container.append(e_({outer: `<div class="ve-muted ve-small">No powers you can manifest in a turn. Learn powers in the Powers tab.</div>`}));
			return;
		}

		// A level-20 Talent knows 26 powers. Listing all of them turns the cockpit into the
		// library it was supposed to be an alternative to, so group by what the power costs
		// this turn — the question being asked — and collapse everything past the first
		// bucket behind a disclosure.
		const byCost = [
			{key: "action", label: "Action", powers: manifestable.filter(p => (p.meta?.actionType || "action") === "action")},
			{key: "bonus", label: "Bonus action", powers: manifestable.filter(p => p.meta?.actionType === "bonus")},
			{key: "reaction", label: "Reaction", powers: manifestable.filter(p => p.meta?.actionType === "reaction")},
		].filter(g => g.powers.length);

		const list = e_({outer: `<div class="cs-psi-combat__powers"></div>`});
		const renderGroup = (group, host) => {
			if (byCost.length > 1) host.append(e_({outer: `<div class="cs-psi-combat__cost">${group.label}</div>`}));
			for (const power of group.powers) host.append(buildRow(power));
		};
		const buildRow = power => {
			const isRunning = state.getActiveManifestations().some(m => m.powerId === power.id);
			const cost = power.isFirstOrder ? "at will" : `${power.order} strain on a failure`;
			const row = e_({outer: `
				<div class="cs-psi-combat__power ${isRunning ? "cs-psi-combat__power--running" : ""}">
					<span class="cs-psi-combat__power-name">${CharacterSheetClassUtils.getPsionicPowerHoverLink(power, this._page) || power.name}</span>
					<button class="cs-psi-combat__power-btn js-manifest" title="Manifest ${power.name}">
						<span class="cs-psi-combat__power-cost">${cost}</span>
						<span class="cs-psi-combat__power-go">Manifest</span>
					</button>
					<span class="cs-psi-combat__power-tags">
						${power.meta?.actionType === "bonus" ? `<span class="cs-psi-combat__tag">bonus</span>` : ""}
						${power.meta?.actionType === "reaction" ? `<span class="cs-psi-combat__tag">reaction</span>` : ""}
						${power.concentrates ? `<span class="cs-psi-combat__tag">conc.</span>` : ""}
						${isRunning ? `<span class="cs-psi-combat__tag cs-psi-combat__tag--running">running</span>` : ""}
					</span>
				</div>
			`});
			row.querySelector(".js-manifest").addEventListener("click", () => powers?._pManifest?.(power));
			return row;
		};

		// The first bucket (nearly always Action) stays open; the rest are one tap away.
		const PRIMARY_CAP = 8;
		const primary = byCost[0];
		const primaryShown = primary.powers.slice(0, PRIMARY_CAP);
		renderGroup({...primary, powers: primaryShown}, list);

		const overflowPowers = primary.powers.slice(PRIMARY_CAP);
		const rest = byCost.slice(1);
		const nHidden = overflowPowers.length + rest.reduce((n, g) => n + g.powers.length, 0);
		if (nHidden) {
			const more = e_({outer: `
				<details class="cs-psi-combat__more">
					<summary>${nHidden} more</summary>
					<div class="cs-psi-combat__more-body"></div>
				</details>`});
			const body = more.querySelector(".cs-psi-combat__more-body");
			if (overflowPowers.length) renderGroup({...primary, powers: overflowPowers, label: `${primary.label} (continued)`}, body);
			for (const group of rest) renderGroup(group, body);
			list.append(more);
		}
		container.append(list);
	}

	renderCombatLunar () {
		const section = document.getElementById("charsheet-combat-lunar-section");
		const container = document.getElementById("charsheet-combat-lunar");
		if (!container) return;

		if (!this._state.hasLunarSorcery?.()) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";

		const level = this._state.getLunarSorceryLevel();
		const phases = this._state.getLunarPhases() || [];
		const current = this._state.getLunarPhase();
		const canShift = level >= 6;
		const shiftCost = CharacterSheetState.LUNAR_PHASE_CHANGE_COST;
		const sp = this._state.getSorceryPoints?.()?.current ?? 0;
		const freeCasts = this._state.getLunarFreeCastOptions() || [];
		const boons = this._state.getLunarBoonUses();
		const boonSchools = this._state.getLunarBoonSchools();
		const phenomenon = this._state.getLunarPhenomenon();
		const moonFire = this._state.getMoonFireInfo();
		const currentInfo = this._state.getLunarPhaseInfo();

		const phaseBtns = phases.map(p => {
			const isCur = p.id === current;
			const disabled = isCur || (canShift && sp < shiftCost);
			const title = isCur
				? `Current phase — discounts ${p.schoolNames.join(" and ")} spells`
				: (canShift
					? `Waxing and Waning: bonus action, ${shiftCost} sorcery point`
					: "Your phase changes when you finish a long rest");
			return `<button class="cs-combat-btn charsheet__lunar-phase${isCur ? " cs-combat-btn--active" : ""}" type="button"
				data-lunar-phase="${p.id}" ${disabled ? "disabled" : ""} title="${title}">
				<span aria-hidden="true">${p.icon}</span><span>${p.name}</span></button>`;
		}).join("");

		const castBtns = freeCasts.length
			? freeCasts.map(o => `<button class="cs-combat-btn cs-combat-btn--spend charsheet__lunar-cast" type="button"
				data-lunar-cast="${o.phase}" ${o.available ? "" : "disabled"}
				title="${o.available ? `Cast ${o.spell} without a spell slot` : (o.reason || "")}">
				${csCombatIcon(o.used ? "used" : "spark")}<span>${o.spell}</span></button>`).join("")
			: "";

		const empowermentRows = [];
		if (level >= 14 && current === "full") {
			empowermentRows.push(`<label class="charsheet__lunar-switch" title="Bonus action: shed or douse 10 ft of bright moonlight (advantage on Investigation and Perception inside it)">
				<input type="checkbox" class="charsheet__lunar-moonlight" ${currentInfo?.moonlightShed ? "checked" : ""}>
				<span>🔆 Shedding moonlight (10 ft bright / 20 ft dim)</span></label>`);
		}
		if (level >= 14 && current === "new") {
			empowermentRows.push(`<label class="charsheet__lunar-switch" title="While you are entirely in darkness, attack rolls against you have disadvantage">
				<input type="checkbox" class="charsheet__lunar-darkness" ${currentInfo?.inDarkness ? "checked" : ""}>
				<span>🌑 Entirely in darkness</span></label>`);
		}

		container.innerHTML = `
			<div class="charsheet__lunar-panel">
				<div class="charsheet__lunar-phases ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-2">${phaseBtns}</div>
				<div class="charsheet__lunar-summary ve-flex ve-flex-v-center ve-flex-wrap gap-2 mb-2 ve-small">
					<span title="Lunar Boons discounts metamagic on spells of these schools">${csCombatIcon("spark")} Phase schools:
						<strong>${boonSchools.schoolNames.length ? boonSchools.schoolNames.join(" &amp; ") : (currentInfo?.schoolNames || []).join(" &amp; ")}</strong></span>
					${moonFire ? `<span title="Moon Fire: you know ${moonFire.spell}, and can split it between two creatures within ${moonFire.targetSeparation} ft of each other">🔥 Moon Fire: <strong>${moonFire.spell}</strong> (${moonFire.maxTargets} targets)</span>` : ""}
					${level >= 6 ? `<span title="Lunar Boons: one sorcery point off a metamagic on a phase-school spell; returns on a long rest">🌘 Lunar Boons <strong>${boons.current}</strong> / ${boons.max}</span>` : ""}
				</div>
				${castBtns ? `<div class="charsheet__lunar-casts ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-2">
					<span class="ve-muted ve-small" title="Once per long rest per phase, cast the phase's 1st-level lunar spell without a slot">Free lunar cast:</span>${castBtns}</div>` : ""}
				${empowermentRows.length ? `<div class="charsheet__lunar-empowerment mb-2">${empowermentRows.join("")}</div>` : ""}
				${phenomenon ? `<div class="charsheet__lunar-phenomenon ve-flex ve-flex-v-center ve-flex-wrap gap-1">
					<button class="cs-combat-btn cs-combat-btn--spend charsheet__lunar-phenomenon-use" type="button"
						${phenomenon.available ? "" : "disabled"}
						title="Bonus action. Free once per long rest, then ${phenomenon.reuseCost} sorcery points.">
						${csCombatIcon("bonus")}<span>${phenomenon.phaseName} Phenomenon</span></button>
					<span class="ve-muted ve-small">${phenomenon.usesRemaining} / ${phenomenon.usesMax} free${phenomenon.saveDc != null ? ` · DC ${phenomenon.saveDc}` : ""} · then ${phenomenon.reuseCost} SP</span>
					<div class="ve-small w-100 mt-1">${phenomenon.summary}</div>
				</div>` : ""}
			</div>`;

		container.querySelectorAll("[data-lunar-phase]").forEach(btn => btn.addEventListener("click", () => {
			const phaseId = /** @type {HTMLElement} */ (btn).dataset.lunarPhase;
			const res = canShift ? this._state.changeLunarPhase(phaseId) : this._state.chooseLunarPhaseOnRest(phaseId);
			if (!res?.ok) { JqueryUtil.doToast({type: "warning", content: res?.error || "Could not change phase."}); return; }
			const def = CharacterSheetState.getLunarPhaseDefinition(res.phase);
			JqueryUtil.doToast({
				type: "success",
				content: `${def?.icon || ""} ${def?.name || res.phase}${res.spent ? ` — spent ${res.spent} sorcery point` : ""}.`,
			});
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		}));

		container.querySelectorAll("[data-lunar-cast]").forEach(btn => btn.addEventListener("click", () => {
			const phaseId = /** @type {HTMLElement} */ (btn).dataset.lunarCast;
			const res = this._state.castLunarFreeSpell(phaseId);
			if (!res?.ok) { JqueryUtil.doToast({type: "warning", content: res?.error || "Could not cast that spell."}); return; }
			JqueryUtil.doToast({type: "success", content: `Cast ${res.spell} without expending a spell slot.`});
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		}));

		container.querySelector(".charsheet__lunar-moonlight")?.addEventListener("change", (evt) => {
			const on = /** @type {HTMLInputElement} */ (evt.target).checked;
			const res = this._state.toggleLunarMoonlight(on);
			if (!res?.ok) { JqueryUtil.doToast({type: "warning", content: res?.error || "Could not toggle moonlight."}); }
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});

		container.querySelector(".charsheet__lunar-darkness")?.addEventListener("change", (evt) => {
			this._state.setLunarInDarkness(/** @type {HTMLInputElement} */ (evt.target).checked);
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});

		container.querySelector(".charsheet__lunar-phenomenon-use")?.addEventListener("click", () => {
			const res = this._state.useLunarPhenomenon();
			if (!res?.ok) { JqueryUtil.doToast({type: "warning", content: res?.error || "Could not use Lunar Phenomenon."}); return; }
			const info = CharacterSheetState.getLunarPhaseDefinition(res.phase);
			const dmg = info?.phenomenon?.damage;
			const heal = info?.phenomenon?.healing;
			let rolled = null;
			const diceExpr = dmg || heal;
			if (diceExpr) { try { rolled = this._parseDamage(diceExpr, false); } catch (e) { rolled = null; } }
			if (rolled) {
				const diceGroups = [];
				this._pushDiceGroup(diceGroups, rolled);
				if (diceGroups.length) void this._page.pAnimateDamageDice?.(diceGroups);
				this._page.showDiceResult?.({
					title: `Lunar Phenomenon — ${info?.name || res.phase}`,
					subtitle: dmg ? `${dmg} ${info.phenomenon.damageType}` : `${heal} healing`,
					roll: rolled.total,
					total: rolled.total,
					resultClass: dmg ? "text-danger" : "text-success",
					resultNote: res.saveDc != null ? ` DC ${res.saveDc} ${(info.phenomenon.saveAbility || "").toUpperCase()} save` : "",
				});
			}
			JqueryUtil.doToast({
				type: "success",
				content: res.usedFreeUse
					? `${info?.name || "Lunar"} Phenomenon (free use).`
					: `${info?.name || "Lunar"} Phenomenon — spent ${res.spentSorceryPoints} sorcery points.`,
			});
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});
	}

	/**
	 * Additive combat-tab Combat Masteries panel (Illrigger IllMastery). Surfaces the
	 * interactive masteries — the Lies weapon-type choice and the Inexorable adjacent-hostile
	 * count — plus informational notes for the narrative masteries (Brutal, Lissome) and the
	 * Unfettered range changes. Hidden unless the character has at least one mastery.
	 */
	renderCombatMasteries () {
		const section = document.getElementById("charsheet-combat-masteries-section");
		const container = document.getElementById("charsheet-combat-masteries-panel");
		if (!container) return;

		const calcs = this._state.getFeatureCalculations?.() || {};
		const masteries = this._state.getIllriggerMasteries?.() || [];
		if (!masteries.length) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";

		const rows = [];

		// Lies — weapon-type choice (CHA for attack/damage)
		if (calcs.hasLiesMastery) {
			// Offer ALL the character's melee weapons: configured non-spell attacks PLUS
			// equipped melee weapons (which may not yet be configured attacks). Ranged-only
			// weapons are excluded since Lies applies to melee weapons. Deduped by name.
			const fromAttacks = (this._state.getAttacks?.() || [])
				.filter(a => this._state.getLiesAttackWeaponType(a))
				.map(a => a.name);
			const fromEquipped = (this._state.getItems?.() || [])
				.filter(i => i.equipped && this._state.getLiesAttackWeaponType({sourceItem: i}))
				.map(i => i.name);
			const seen = new Set();
			const weapons = [...fromAttacks, ...fromEquipped].filter(w => {
				if (!w) return false;
				const key = w.toLowerCase();
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			});
			const chosen = this._state.getLiesWeaponType?.() || "";
			const opts = [`<option value="">— none —</option>`]
				.concat(weapons.map(w => `<option value="${(w || "").replace(/"/g, "&quot;")}"${w.toLowerCase() === chosen.toLowerCase() ? " selected" : ""}>${w}</option>`))
				.join("");
			rows.push(`
				<div class="charsheet__mastery-row ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-2">
					<span class="bold mr-1">${csCombatIcon("weapon")} Lies</span>
					<span class="ve-muted ve-small mr-1">use CHA for attack &amp; damage with</span>
					<select class="form-control input-sm charsheet__mastery-lies" title="Choose a melee weapon type (changeable on a long rest)">${opts}</select>
					<span class="charsheet__mastery-or ve-muted ve-small">or</span>
					<input type="text" class="form-control input-sm charsheet__mastery-lies-custom" placeholder="type a weapon" value="" title="Free-text weapon type (overrides the dropdown)">
				</div>`);
		}

		// Inexorable — adjacent-hostile count (+1 save each, max +5)
		if (calcs.hasInexorableMastery) {
			const cur = this._state.getIllriggerAdjacentHostiles?.() || 0;
			const bonus = this._state.getInexorableSaveBonus?.() || 0;
			rows.push(`
				<div class="charsheet__mastery-row ve-flex ve-flex-v-center ve-flex-wrap gap-1 mb-2">
					<span class="bold mr-1">${csCombatIcon("dc")} Inexorable</span>
					<span class="ve-muted ve-small mr-1">hostiles within 5 ft</span>
					<input type="number" class="form-control input-sm charsheet__mastery-inexorable" min="0" max="5" value="${cur}" style="width: 4rem;" title="+1 to all saves per hostile within 5 ft (max +5)">
					<span class="badge badge-info" title="Current bonus to all saving throws">+${bonus} to saves</span>
				</div>`);
		}

		// Informational / narrative masteries
		const notes = [];
		if (calcs.hasBravadoMastery) notes.push(`<strong>Bravado:</strong> while unarmored, AC = 10 + DEX + CHA (shield allowed) — applied automatically to your AC.`);
		if (calcs.hasBrutalMastery) notes.push(`<strong>Brutal:</strong> on a two-handed melee hit vs a creature no more than one size larger, you may shove it 5 ft and follow into its space.`);
		if (calcs.hasLissomeMastery) notes.push(`<strong>Lissome:</strong> on a melee hit, you may spend your movement to move 5 ft without provoking opportunity attacks.`);
		if (calcs.hasUnfetteredMastery) notes.push(`<strong>Unfettered:</strong> Baleful Interdict range is 60 ft (was 30 ft) and Infernal Conduit range is 30 ft (was touch); ranged attacks within 5 ft of a hostile suffer no disadvantage.`);
		const notesHtml = notes.length ? `<div class="ve-muted ve-small">${notes.map(n => `<div class="mb-1">${n}</div>`).join("")}</div>` : "";

		container.innerHTML = `<div class="charsheet__mastery-panel">${rows.join("")}${notesHtml}</div>`;

		// --- Lies dropdown ---
		container.querySelector(".charsheet__mastery-lies")?.addEventListener("change", (e) => {
			const val = /** @type {HTMLSelectElement} */ (e.target).value || "";
			this._state.setLiesWeaponType?.(val);
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});
		// --- Lies free-text override ---
		container.querySelector(".charsheet__mastery-lies-custom")?.addEventListener("change", (e) => {
			const val = /** @type {HTMLInputElement} */ (e.target).value || "";
			if (!val.trim()) return;
			this._state.setLiesWeaponType?.(val.trim());
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});
		// --- Inexorable count ---
		container.querySelector(".charsheet__mastery-inexorable")?.addEventListener("change", (e) => {
			const val = parseInt(/** @type {HTMLInputElement} */ (e.target).value || "0", 10);
			this._state.setIllriggerAdjacentHostiles?.(val);
			this._page.renderCharacter?.();
			this._page.saveCharacter?.();
		});
	}

	/**
	 * Build the range/reach display for an attack row.
	 *
	 * For melee attacks the effective reach is derived from the character's current
	 * melee reach (state.getAttackReach) plus the weapon "Reach" property. The stored
	 * free-text range string is only overridden when reach is actually modified
	 * (character reach bonus ≠ 0 OR the weapon has the Reach property) and the attack
	 * is not a thrown weapon (range containing "/"). Otherwise the original range is
	 * shown unchanged, so there is no regression for the default 5 ft. case, ranged
	 * weapons, or thrown ranges.
	 *
	 * @param {object} attack
	 * @param {{meleeReach?: number, reachBonus?: number}} [reachCtx]
	 * @returns {{rangeHtml: string, reach: (number|null)}}
	 */
	_buildAttackRangeDisplay (attack, reachCtx = {}) {
		const rawRange = attack.range ? `<span class="ve-muted">${attack.range}</span>` : "";
		const projection = this._state.getAttackRangeProjection?.(attack, {meleeReach: reachCtx.meleeReach});
		const reach = projection?.reach ?? null;
		if (!projection?.isEffectiveReach) return {rangeHtml: rawRange, reach};

		const hasReachProp = (attack.properties || []).some(p => String(p).split("|")[0].toUpperCase() === "R");
		const structuredReach = Number(attack.reach) || 0;
		const reachBonus = reachCtx.reachBonus ?? (this._state.getReachBonus?.() ?? 0);
		const attackReachBonus = Number(attack.reachBonus) || 0;

		const breakdown = [`Base ${structuredReach || CharacterSheetState.BASE_MELEE_REACH} ft`];
		if (reachBonus) breakdown.push(`${reachBonus > 0 ? "+" : ""}${reachBonus} ft (reach modifiers)`);
		if (!structuredReach && hasReachProp) breakdown.push(`+${CharacterSheetState.REACH_PROPERTY_BONUS} ft (Reach property)`);
		if (attackReachBonus) breakdown.push(`+${attackReachBonus} ft${attack.reachCondition === "onYourTurn" ? " (on your turn)" : ""}`);
		const title = `Melee reach: ${reach} ft\n${breakdown.join("\n")}`;
		return {rangeHtml: `<span class="ve-muted" title="${title}">${projection.display}</span>`, reach};
	}

	/**
	 * Format a weapon property code to display name
	 * @param {string} prop - Property code like "2H|XPHB" or just "2H"
	 * @returns {string} Formatted property name
	 */
	_formatProperty (prop) {
		// Try using Parser if available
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
		return propMap[code] || code;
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
	 * 5etools hover attributes targeting a weapon-mastery PROPERTY on the
	 * `itemMastery` faux-page (e.g. Sap, Cleave, Vex). Mirrors the condition/Dodge
	 * hover pattern used elsewhere in the sheet. Falls back to a plain `title` if the
	 * hover subsystem is unavailable so rendering never breaks.
	 * @param {string} masteryName - Display name of the mastery property (e.g. "Sap").
	 * @param {string} [source] - Source of the mastery property (default XPHB).
	 * @returns {string} Attribute string to splice into an element tag.
	 */
	_getMasteryHoverAttrs (masteryName, source = Parser.SRC_XPHB) {
		const fallback = `title="Weapon Mastery: ${masteryName}"`;
		try {
			if (!Renderer.item?._getMastery?.(`${masteryName}|${source}`, {isIgnoreMissing: true})?.entries?.length) return fallback;
			const hash = UrlUtil.encodeForHash([masteryName, source].join(HASH_LIST_SEP));
			return Renderer.hover.getHoverElementAttributes({
				page: "itemMastery",
				source,
				hash,
				isFauxPage: true,
			});
		} catch (e) {
			return fallback;
		}
	}

	/**
	 * Render a single weapon-mastery entry ("Name|Source") as a hoverable element
	 * that opens the mastery property's 5etools tooltip. Default source XPHB.
	 * @param {string} mastery - Mastery entry string (e.g. "Sap|XPHB").
	 * @returns {string} HTML for a hoverable mastery span.
	 */
	_formatMasteryLink (mastery) {
		if (!mastery) return "";
		// Masteries may be plain "Name|Source" strings or object entries ({uid, note}).
		const uid = (typeof mastery === "object") ? mastery.uid : mastery;
		if (!uid) return "";
		const [rawName, rawSource] = String(uid).split("|");
		const name = (/** @type {*} */ (rawName)).toTitleCase();
		const source = rawSource || Parser.SRC_XPHB;
		const attrs = this._getMasteryHoverAttrs(name, source);
		const hoverClass = attrs.includes("data-vet-page=") ? " charsheet__mastery-link" : "";
		return `<span class="help-subtle${hoverClass}" ${attrs}>${name}</span>`;
	}

	renderDeathSaves () {
		const deathSaves = this._state.getDeathSaves();

		// Render success pips
		document.querySelectorAll(".charsheet__death-save-success .charsheet__death-save-pip").forEach((el, i) => {
			el.classList.toggle("filled", i < deathSaves.successes);
		});

		// Render failure pips
		document.querySelectorAll(".charsheet__death-save-failure .charsheet__death-save-pip").forEach((el, i) => {
			el.classList.toggle("filled", i < deathSaves.failures);
		});

		// C9: Render Disciplined Survivor reroll button + proficiency note
		const calc = this._state.getFeatureCalculations?.() || {};
		const rerollContainer = document.querySelector(".charsheet__death-save-reroll");
		if (rerollContainer) {
			rerollContainer.innerHTML = "";
			if (calc.hasDisciplinedSurvivor) {
				const profBonus = this._state.getProficiencyBonus?.() || 0;
				if (profBonus > 0) {
					rerollContainer.append(e_({outer: `<span class="ve-small ve-muted mr-2">+${profBonus} prof</span>`}));
				}
				const rerollCost = calc.disciplinedSurvivorRerollCost || 1;
				const btn = e_({outer: `<button class="ve-btn ve-btn-xs ve-btn-primary" title="Spend ${rerollCost} Focus Point to reroll a failed death save">Reroll (${rerollCost} Focus)</button>`});
				btn.addEventListener("click", () => {
					const focusPoints = this._state.getKiPointsCurrent?.() || 0;
					if (focusPoints < rerollCost) {
						JqueryUtil.doToast({type: "warning", content: "Not enough Focus Points to reroll!"});
						return;
					}
					this._state.useKiPoint(rerollCost);
					this._rollDeathSave();
					JqueryUtil.doToast({type: "info", content: `Spent ${rerollCost} Focus Point to reroll death save`});
				});
				rerollContainer.append(btn);
			}
		}
	}

	renderCombatSpells () {
		const container = document.getElementById("charsheet-combat-spells");
		const section = document.getElementById("charsheet-combat-spells-section");
		if (!container) return;

		container.innerHTML = "";

		// Get spells - cantrips and prepared attack spells
		const spells = this._state.getSpells();

		// Hide the entire section if character has no spells at all
		if (!spells.length) {
			if (section) section.style.display = "none";
			return;
		}
		if (section) section.style.display = "";

		// Spell attack / save DC. Each spellcasting class has its own ability,
		// so for multiclass casters these can differ — show the shared value when
		// all classes agree, otherwise "Varies" with a per-class tooltip. Gambler
		// uses a dice formula rather than a static value.
		const calcs = this._state.getFeatureCalculations?.();
		const breakdown = this._state.getSpellcastingClassBreakdown?.() || [];

		const elSpellAttack = document.getElementById("charsheet-combat-spell-attack");
		const elSpellDc = document.getElementById("charsheet-combat-spell-dc");

		const fmtAttack = (card) => card.isRolledPrepared && calcs?.gamblerSpellAttackFormula
			? calcs.gamblerSpellAttackFormula
			: `+${card.attackBonus}`;
		const fmtDc = (card) => card.isRolledPrepared && calcs?.gamblerSpellDcFormula
			? calcs.gamblerSpellDcFormula
			: `${card.saveDc}`;

		const applyStat = (el, cards, fmt, fallback) => {
			if (!el) return;
			if (!cards.length) {
				el.textContent = fallback;
				el.removeAttribute("title");
				return;
			}
			const labelled = cards.map(c => `${c.displayName || c.className}: ${fmt(c)}`);
			const distinct = [...new Set(cards.map(fmt))];
			if (distinct.length === 1) {
				el.textContent = distinct[0];
				el.title = cards.length > 1 ? labelled.join(" • ") : "";
			} else {
				el.textContent = "Varies";
				el.title = labelled.join(" • ");
			}
		};

		if (breakdown.length) {
			applyStat(elSpellAttack, breakdown, fmtAttack, "+0");
			applyStat(elSpellDc, breakdown, fmtDc, "10");
		} else {
			const isGambler = calcs?.hasGamblerSpellcasting;
			if (isGambler) {
				if (elSpellAttack) elSpellAttack.textContent = calcs.gamblerSpellAttackFormula;
				if (elSpellDc) elSpellDc.textContent = calcs.gamblerSpellDcFormula;
			} else {
				const spellAttack = this._state.getSpellAttackBonus?.() || 0;
				const spellDC = this._state.getSpellSaveDc?.() || 10;
				if (elSpellAttack) elSpellAttack.textContent = `+${spellAttack}`;
				if (elSpellDc) elSpellDc.textContent = spellDC;
			}
		}

		// Make the spell-attack badge a clickable quick-roll when a flat bonus is
		// rollable (single-class / agreeing multiclass; not Gambler/"Varies").
		this._applySpellAttackRollAffordance(elSpellAttack);

		// Filter to combat-relevant spells: cantrips + prepared leveled spells
		const combatSpells = spells.filter(spell => {
			// Always show cantrips
			if (spell.level === 0) return true;
			// Show prepared leveled spells
			return spell.prepared;
		}).sort((a, b) => {
			// Sort by level, then name
			if (a.level !== b.level) return a.level - b.level;
			return a.name.localeCompare(b.name);
		});

		if (!combatSpells.length) {
			container.innerHTML = `<p class="ve-muted text-center">No prepared spells. Prepare spells from the Spells tab to use them in combat.</p>`;
			return;
		}

		// Group by level
		const spellsByLevel = {};
		combatSpells.forEach(spell => {
			const level = spell.level === 0 ? "Cantrips" : `Level ${spell.level}`;
			if (!spellsByLevel[level]) spellsByLevel[level] = [];
			spellsByLevel[level].push(spell);
		});

		// Get spell slots for display
		const slots = this._state.getSpellSlots();
		const pactSlots = this._state.getPactSlots();

		// Render each group
		Object.entries(spellsByLevel).forEach(([level, levelSpells]) => {
			const group = e_({tag: "div", clazz: "charsheet__combat-spell-group mb-2"});

			// Build level header with slot info
			let slotInfo = "";
			if (level !== "Cantrips") {
				const levelNum = parseInt(level.replace("Level ", ""));
				const slotData = slots[levelNum];
				if (slotData && slotData.max > 0) {
					slotInfo = ` <span class="ve-muted">(${slotData.current}/${slotData.max} slots)</span>`;
				}
				// Also show pact slots if character has them and this is the pact slot level
				if (pactSlots && pactSlots.level === levelNum && pactSlots.max > 0) {
					slotInfo += ` <span class="ve-muted" style="color: #9b59b6">(${pactSlots.current}/${pactSlots.max} pact)</span>`;
				}
			}

			group.append(e_({outer: `<div class="charsheet__combat-spell-level ve-small">${level}${slotInfo}</div>`}));

			levelSpells.forEach(spell => {
				const spellEl = this._renderCombatSpellItem(spell);
				group.append(spellEl);
			});

			container.append(group);
		});
	}

	_renderCombatSpellItem (spell) {
		const isCantrip = spell.level === 0;
		const spellId = spell.id || `${spell.name}|${spell.source}`;

		// Look up full spell data for metamagic and hover
		const spellData = this._page._spells?._allSpells?.find(s => s.name === spell.name && s.source === spell.source);
		const modStats = this._state.getModifiedSpellStats?.(spellData);

		// Create hoverable spell name — uses custom predefined hover with metamagic + rarity/legality
		let spellLink;
		try {
			if (this._page?.getSpellHoverLink) {
				spellLink = this._page.getSpellHoverLink(
					spell.name,
					spell.source || Parser.SRC_XPHB,
					spellData,
					spell,
				);
			} else if (this._page?.getHoverLink) {
				spellLink = this._page.getHoverLink(
					UrlUtil.PG_SPELLS,
					spell.name,
					spell.source || Parser.SRC_XPHB,
				);
			} else {
				spellLink = Renderer.get().render(`{@spell ${spell.name}|${spell.source || "PHB"}}`);
			}
		} catch (e) {
			spellLink = spell.name;
		}

		// Get school full name
		const schoolFull = spell.school ? Parser.spSchoolAbvToFull(spell.school) : "";

		// Build details string — apply tuned passive metamagic stat overrides
		const detailParts = [];
		const castingTime = spell.castingTime || "";
		if (castingTime) detailParts.push(castingTime);

		if (modStats?.range?.changed) {
			detailParts.push(modStats.range.modified);
		} else if (spell.range) {
			detailParts.push(spell.range);
		}

		if (modStats?.duration?.changed) {
			detailParts.push(modStats.duration.modified);
		} else if (spell.duration) {
			detailParts.push(spell.duration);
		}

		const components = spell.components || "";
		if (components) detailParts.push(components);
		const details = detailParts.join(" · ");

		const metamagicNotesHtml = modStats?.notes?.length
			? `<div class="charsheet__metamagic-mod ve-small">${modStats.notes.join(" · ")}</div>`
			: "";

		const el = e_({outer: `
			<div class="charsheet__combat-spell-item" data-spell-id="${spellId}">
				<div class="charsheet__combat-spell-info">
					<div class="charsheet__combat-spell-header">
						<span class="charsheet__combat-spell-name">${spellLink}</span>
						${schoolFull ? `<span class="badge badge-secondary ve-small ml-1">${schoolFull}</span>` : ""}
						${spell.concentration ? `<span class="badge badge-info ve-small ml-1" title="Concentration">C</span>` : ""}
					</div>
					${details ? `<div class="charsheet__combat-spell-details ve-muted ve-small">${details}</div>` : ""}
					${metamagicNotesHtml}
				</div>
				<button class="ve-btn ve-btn-xs ve-btn-success charsheet__combat-spell-cast" data-spell-id="${spellId}" title="Cast Spell">
					<span class="glyphicon glyphicon-flash"></span> Cast
				</button>
			</div>
		`});

		// Add click handler on spell name to show metamagic-aware info modal
		const nameEl = el.querySelector(".charsheet__combat-spell-name");
		if (nameEl && spellData && this._page._spells) {
			nameEl.style.cursor = "pointer";
			nameEl.addEventListener("click", (/** @type {*} */ e) => {
				e.preventDefault();
				e.stopPropagation();
				this._page._spells._showSpellInfoFromData(spellData);
			});
		}

		return el;
	}

	static _getEfaCannonFormLabel (form) {
		return {
			flamethrower: "Flamethrower",
			forceBallista: "Force Ballista",
			protector: "Protector",
		}[form] || "Eldritch Cannon";
	}

	static _getEfaCannonPlacementLabel (cannon) {
		if (cannon.placement === "carried") return "Carried";
		return `Deployed on ${cannon.mobility === "legs" ? "legs" : "wheels"}`;
	}

	static _formatEfaCannonDuration (minutes) {
		const value = Math.max(0, Number(minutes) || 0);
		if (value >= 60 && value % 60 === 0) return `${value / 60} hr`;
		return `${value} min`;
	}

	static _escapeEfaCannonHtml (value) {
		return String(value ?? "")
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#039;");
	}

	static _getEfaCannonCreationReason (state) {
		return {
			slotOccupied: "Dismiss, destroy, or end the active cannon before creating another.",
			actionUnavailable: "Your Action is already spent this turn.",
			paymentUnavailable: "No free creation use or spell slot is available.",
			toolUnavailable: "Equip a positive-quantity Smith's Tools or Woodcarver's Tools item and gain proficiency with it.",
			sourceMismatch: "This control is only available to the EFA Artillerist.",
			ownerRemoved: "Add the EFA Artillerist subclass to create a cannon.",
			levelReduced: "Eldritch Cannon becomes available at Artificer level 3.",
		}[state?.reason] || "";
	}

	_setEfaCannonFeedback (message, {isError = false} = {}) {
		const feedback = document.getElementById("charsheet-combat-efa-cannon-feedback");
		if (!feedback) return;
		feedback.textContent = message || "";
		feedback.classList.toggle("charsheet__efa-cannon-feedback--error", !!isError);
	}

	async _pSaveEfaCannonState () {
		try {
			if (this._page?._saveCurrentCharacter) {
				return (await this._page._saveCurrentCharacter({isReturnStatus: true})) !== false;
			}
			this._page?.saveCharacter?.();
			return true;
		} catch (error) {
			return false;
		}
	}

	_refreshEfaCannonSurfaces () {
		this.renderCombatEfaCannon();
		this.renderCombatActionEconomy?.();
		this._page?._renderResources?.();
		this._page?._features?._renderResources?.();
		this._page?._spells?.render?.();
		if (this._state.getViewMode?.() === "play") this._page?.getPlayMode?.()?.render?.();
	}

	async _pCommitEfaCannonMutation (mutate) {
		const snapshot = this._state.toJson();
		const result = mutate();
		if (!result?.ok) return result;
		if (await this._pSaveEfaCannonState()) return result;
		this._state.loadFromJson(snapshot);
		await this._pSaveEfaCannonState();
		return {ok: false, committed: false, reason: "saveFailed"};
	}

	_rollEfaCannonFormula (formula) {
		const match = /^(\d+)d(\d+)(?:\+(-?\d+))?$/.exec(String(formula || "").replace(/\s+/g, ""));
		if (!match) return null;
		const count = Number(match[1]);
		const sides = Number(match[2]);
		const bonus = Number(match[3] || 0);
		const rolls = Array.from({length: count}, () => this._page.rollDice(1, sides));
		return {
			formula,
			rolls,
			bonus,
			total: rolls.reduce((sum, roll) => sum + roll, 0) + bonus,
			groups: [{sides, rolls}],
			breakdown: `${rolls.join(" + ")}${bonus ? ` ${bonus >= 0 ? "+" : "−"} ${Math.abs(bonus)}` : ""}`,
		};
	}

	async _pShowEfaEldritchCannonCreationModal () {
		const creationState = this._state.getEfaEldritchCannonCreationState();
		if (!creationState.available) return;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Create Eldritch Cannon",
			isMinHeight0: true,
			isWidth100: true,
		});
		modalInner.classList.add("charsheet__efa-cannon-modal");

		const slotOptions = creationState.spellSlots
			.map(slot => `<option value="${slot.kind}:${slot.level}">${slot.kind === "pact" ? "Pact" : `Level ${slot.level}`} slot — ${slot.current} remaining</option>`)
			.join("");
		const toolOptions = creationState.tools
			.map(({reference}) => `<option value="${CharacterSheetCombat._escapeEfaCannonHtml(reference.inventoryItemId)}">${CharacterSheetCombat._escapeEfaCannonHtml(reference.name)} · equipped and proficient</option>`)
			.join("");
		const freeDisabled = creationState.freeUse.available ? "" : " disabled";
		const slotDisabled = creationState.spellSlots.length ? "" : " disabled";
		const defaultPayment = creationState.freeUse.available ? "freeUse" : "spellSlot";
		const getCannonFields = index => `
			<fieldset class="charsheet__efa-cannon-fieldset" data-efa-cannon-config="${index}"${index === 1 ? " hidden" : ""}>
				<legend>Cannon ${index + 1}</legend>
				<div class="charsheet__efa-cannon-radio-grid">
					<label><input type="radio" name="efa-cannon-${index}-form" value="flamethrower" checked> <span><strong>Flamethrower</strong><small>15-ft cone · Dex save · fire damage</small></span></label>
					<label><input type="radio" name="efa-cannon-${index}-form" value="forceBallista"> <span><strong>Force Ballista</strong><small>120-ft spell attack · force damage · 5-ft push</small></span></label>
					<label><input type="radio" name="efa-cannon-${index}-form" value="protector"> <span><strong>Protector</strong><small>Temporary HP to a target within 10 ft</small></span></label>
				</div>
				<div class="charsheet__efa-cannon-form-row">
					<label class="charsheet__efa-cannon-field">
						<span>Size</span>
						<select class="ve-form-control" name="efa-cannon-${index}-size">
							<option value="T">Tiny</option>
							<option value="S">Small</option>
						</select>
					</label>
					<label class="charsheet__efa-cannon-field">
						<span>Placement</span>
						<select class="ve-form-control" name="efa-cannon-${index}-placement">
							<option value="deployed">Deployed</option>
							<option value="carried">Carried</option>
						</select>
					</label>
					<label class="charsheet__efa-cannon-field" data-efa-cannon-mobility-field>
						<span>Mobility</span>
						<select class="ve-form-control" name="efa-cannon-${index}-mobility">
							<option value="legs">Legs</option>
							<option value="wheels">Wheels</option>
						</select>
					</label>
					<label class="charsheet__efa-cannon-field" data-efa-cannon-distance-field>
						<span>Initial distance from you (0–5 ft)</span>
						<input class="ve-form-control" type="number" name="efa-cannon-${index}-distance" min="0" max="5" step="1" value="0" inputmode="numeric">
					</label>
					<label class="charsheet__efa-cannon-field" data-efa-cannon-slot-field>
						<span>Spell slot for Cannon ${index + 1}</span>
						<select class="ve-form-control" name="efa-cannon-${index}-slot"${slotDisabled}>${slotOptions || "<option>No spell slots available</option>"}</select>
					</label>
				</div>
			</fieldset>`;
		modalInner.innerHTML = `
			<form class="charsheet__efa-cannon-create-form" novalidate>
				<p class="charsheet__efa-cannon-modal-intro">Choose the cannon setup, equipped creation tool, and payment. Every choice is checked before any Magic Action, free use, or spell slot is spent.</p>
				<fieldset class="charsheet__efa-cannon-fieldset">
					<legend>Creation</legend>
					<div class="charsheet__efa-cannon-form-row">
						<label class="charsheet__efa-cannon-field">
							<span>Equipped creation tool</span>
							<select class="ve-form-control" name="efa-cannon-tool"${creationState.tools.length ? "" : " disabled"}>
								${toolOptions || "<option>No eligible tool equipped</option>"}
							</select>
							<small>${CharacterSheetCombat._escapeEfaCannonHtml(creationState.toolRequirement.ui.unavailableMessage)}</small>
						</label>
						${creationState.canCreateTwo
		? `<label class="charsheet__efa-cannon-field">
								<span>Number of cannons</span>
								<select class="ve-form-control" name="efa-cannon-count">
									<option value="1">One cannon</option>
									<option value="2">Two cannons with this Magic Action</option>
								</select>
							</label>`
		: `<input type="hidden" name="efa-cannon-count" value="1">`}
					</div>
				</fieldset>
				${getCannonFields(0)}
				${getCannonFields(1)}
				<fieldset class="charsheet__efa-cannon-fieldset">
					<legend>Creation payment</legend>
					<div class="charsheet__efa-cannon-payment-options">
						<label><input type="radio" name="efa-cannon-payment" value="freeUse"${defaultPayment === "freeUse" ? " checked" : ""}${freeDisabled}> Free use <span>${creationState.freeUse.current} / 1 remaining · creates one or two cannons</span></label>
						<label><input type="radio" name="efa-cannon-payment" value="spellSlot"${defaultPayment === "spellSlot" ? " checked" : ""}${slotDisabled}> Spell slot <span>one selected slot per cannon</span></label>
					</div>
				</fieldset>
				<div class="charsheet__efa-cannon-cost-summary" data-efa-cannon-cost-summary></div>
				<div class="charsheet__efa-cannon-modal-feedback" role="status" aria-live="polite" aria-atomic="true" data-efa-cannon-modal-feedback></div>
				<div class="charsheet__efa-cannon-modal-actions">
					<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-cancel>Cancel</button>
					<button type="submit" class="ve-btn ve-btn-primary" data-efa-cannon-submit>Create Cannon</button>
				</div>
			</form>
		`;

		const form = modalInner.querySelector(".charsheet__efa-cannon-create-form");
		const feedback = form.querySelector("[data-efa-cannon-modal-feedback]");
		const summary = form.querySelector("[data-efa-cannon-cost-summary]");
		const submit = form.querySelector("[data-efa-cannon-submit]");
		const countControl = form.elements.namedItem("efa-cannon-count");
		const toolControl = form.elements.namedItem("efa-cannon-tool");
		const configs = [...form.querySelectorAll("[data-efa-cannon-config]")];

		const update = () => {
			const count = Number(countControl.value) === 2 ? 2 : 1;
			const payment = form.querySelector("[name=efa-cannon-payment]:checked")?.value;
			configs.forEach((config, index) => {
				const isActive = index < count;
				config.hidden = !isActive;
				for (const control of config.querySelectorAll("input, select")) control.disabled = !isActive;
				if (!isActive) return;
				const placement = form.elements.namedItem(`efa-cannon-${index}-placement`);
				const mobility = form.elements.namedItem(`efa-cannon-${index}-mobility`);
				const distance = form.elements.namedItem(`efa-cannon-${index}-distance`);
				const isCarried = placement.value === "carried";
				mobility.disabled = isCarried;
				distance.disabled = isCarried;
				if (isCarried) {
					mobility.value = "legs";
					distance.value = "0";
				}
				config.querySelector("[data-efa-cannon-mobility-field]").hidden = isCarried;
				config.querySelector("[data-efa-cannon-distance-field]").hidden = isCarried;
				const slotField = config.querySelector("[data-efa-cannon-slot-field]");
				slotField.hidden = payment !== "spellSlot";
				form.elements.namedItem(`efa-cannon-${index}-slot`).disabled = payment !== "spellSlot";
			});
			const actionCost = creationState.action.tracked ? "Magic Action (your Action)" : "Magic Action (not tracked outside combat)";
			const paymentText = payment === "freeUse"
				? "one free creation use"
				: `${count} spell slot${count === 1 ? "" : "s"} (one per cannon)`;
			summary.textContent = `${actionCost} · ${paymentText} · ${toolControl?.selectedOptions?.[0]?.textContent || "eligible tool required"}`;
			feedback.textContent = "";
			submit.textContent = count === 2 ? "Create Both Cannons" : "Create Cannon";
			submit.disabled = !creationState.action.available
				|| !creationState.tools.length
				|| (payment === "spellSlot" && !creationState.spellSlots.length);
		};
		form.addEventListener("change", update);
		form.addEventListener("input", update);
		form.querySelector("[data-efa-cannon-cancel]").addEventListener("click", () => doClose(false));
		form.addEventListener("submit", async event => {
			event.preventDefault();
			const count = Number(countControl.value) === 2 ? 2 : 1;
			const payment = form.querySelector("[name=efa-cannon-payment]:checked")?.value;
			const requests = Array.from({length: count}, (_, index) => {
				const placement = form.elements.namedItem(`efa-cannon-${index}-placement`).value;
				const slot = form.elements.namedItem(`efa-cannon-${index}-slot`);
				const [slotKind, slotLevel] = payment === "spellSlot" ? String(slot.value || "").split(":") : [null, null];
				return {
					form: form.querySelector(`[name=efa-cannon-${index}-form]:checked`)?.value,
					size: form.elements.namedItem(`efa-cannon-${index}-size`).value,
					placement,
					mobility: placement === "carried" ? null : form.elements.namedItem(`efa-cannon-${index}-mobility`).value,
					distanceFromOwnerFt: placement === "carried" ? 0 : Number(form.elements.namedItem(`efa-cannon-${index}-distance`).value),
					createdWith: payment,
					createdWithSlotLevel: payment === "spellSlot" ? Number(slotLevel) : null,
					createdWithSlotKind: payment === "spellSlot" ? slotKind : "spell",
				};
			});
			submit.disabled = true;
			feedback.textContent = `Creating ${count === 2 ? "both cannons" : "cannon"}…`;
			feedback.classList.remove("charsheet__efa-cannon-modal-feedback--error");
			const result = await this._state.pCreateEfaEldritchCannons({
				requests,
				toolInventoryItemId: toolControl?.value || null,
				pCommit: () => this._pSaveEfaCannonState(),
				pRollback: () => this._pSaveEfaCannonState(),
			});
			if (!result.ok) {
				feedback.textContent = result.reason === "saveFailed"
					? "The character could not be saved. The Action, payment, revisions, and every cannon record were rolled back."
					: result.reason === "toolUnavailable"
						? creationState.toolRequirement.ui.unavailableMessage
						: result.reason === "invalidState"
							? "Check each cannon's form, size, placement, mobility, and 0–5 ft starting distance."
							: ["invalidPayment", "freeUseUnavailable", "spellSlotUnavailable"].includes(result.reason)
								? "Choose enough available free-use or spell-slot payment for every cannon."
								: CharacterSheetCombat._getEfaCannonCreationReason(result) || "Check every choice and try again.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				submit.disabled = false;
				return;
			}
			const labels = result.summons.map((cannon, index) => `Cannon ${cannon.generatedClassSummon.generatedSlot + 1}: ${CharacterSheetCombat._getEfaCannonFormLabel(cannon.form)}, ${CharacterSheetCombat._getEfaCannonPlacementLabel(cannon)}, ${cannon.hp.current}/${cannon.hp.max} HP`).join("; ");
			const message = `${labels}. Created with ${result.tool.name}; ${CharacterSheetCombat._formatEfaCannonDuration(result.summons[0].durationRemainingMinutes)} duration. ${result.action.spent ? "Magic Action spent." : "Magic Action not tracked outside combat."}`;
			doClose(true);
			this._refreshEfaCannonSurfaces();
			this._setEfaCannonFeedback(message);
			this._announceCombat(message);
		});
		update();
		form.querySelector("input:not([type=hidden]), select:not([disabled]), button")?.focus();
	}

	async _pShowEfaEldritchCannonActivationModal (instanceId) {
		const cannon = this._state.getEfaEldritchCannon(instanceId);
		if (!cannon) return;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `Activate ${CharacterSheetCombat._getEfaCannonFormLabel(cannon.form)}`,
			isMinHeight0: true,
			isWidth100: true,
		});
		modalInner.classList.add("charsheet__efa-cannon-modal");
		const isProtector = cannon.form === "protector";
		const isBallista = cannon.form === "forceBallista";
		const movementFields = cannon.placement === "deployed"
			? `
				<div class="charsheet__efa-cannon-form-row">
					<label class="charsheet__efa-cannon-field">
						<span>Optional movement</span>
						<select class="ve-form-control" name="efa-cannon-movement-timing">
							<option value="none">No movement</option>
							<option value="before">Move before activation</option>
							<option value="after">Move after activation</option>
						</select>
					</label>
					<label class="charsheet__efa-cannon-field" data-efa-cannon-movement-distance hidden>
						<span>New distance from you (within 15 ft)</span>
						<input class="ve-form-control" type="number" min="0" step="1" name="efa-cannon-movement-distance" value="${cannon.distanceFromOwnerFt}" inputmode="numeric">
					</label>
				</div>`
			: "";
		const targetFields = isProtector
			? `
				<fieldset class="charsheet__efa-cannon-fieldset">
					<legend>Target within 10 ft of the cannon</legend>
					<div class="charsheet__efa-cannon-payment-options">
						<label><input type="radio" name="efa-cannon-target-type" value="self" checked> Self</label>
						<label><input type="radio" name="efa-cannon-target-type" value="creature"> Another creature</label>
					</div>
					<div class="charsheet__efa-cannon-form-row" data-efa-cannon-target-details hidden>
						<label class="charsheet__efa-cannon-field"><span>Target name</span><input class="ve-form-control" name="efa-cannon-target-name" type="text" autocomplete="off"></label>
						<label class="charsheet__efa-cannon-field"><span>Distance from cannon (ft)</span><input class="ve-form-control" name="efa-cannon-target-distance" type="number" min="0" max="10" step="1" value="0" inputmode="numeric"></label>
					</div>
				</fieldset>`
			: `
				<div class="charsheet__efa-cannon-form-row">
					<label class="charsheet__efa-cannon-field"><span>Target name (optional)</span><input class="ve-form-control" name="efa-cannon-target-name" type="text" autocomplete="off"></label>
					${isBallista ? `<label class="charsheet__efa-cannon-field"><span>Distance from cannon (0–120 ft)</span><input class="ve-form-control" name="efa-cannon-target-distance" type="number" min="0" max="120" step="1" value="0" inputmode="numeric"></label>` : ""}
				</div>`;
		const operationText = cannon.form === "flamethrower"
			? `15-ft cone · DC ${cannon.calculations.saveDc} Dexterity save · ${cannon.calculations.damageDice} fire · half on success`
			: cannon.form === "forceBallista"
				? `+${cannon.calculations.attackBonus} ranged spell attack · 120 ft · ${cannon.calculations.damageDice} force · 5-ft push`
				: `${cannon.calculations.tempHpDice} + ${cannon.calculations.tempHpBonus} temporary HP · replacement, not stacking`;
		modalInner.innerHTML = `
			<form class="charsheet__efa-cannon-activate-form" novalidate>
				<div class="charsheet__efa-cannon-operation-summary">${operationText}</div>
				${targetFields}
				${movementFields}
				<div class="charsheet__efa-cannon-cost-summary">${this._state.isInCombat() ? "Bonus Action" : "Bonus Action (not tracked outside combat)"} · owner must remain within 60 ft</div>
				<div class="charsheet__efa-cannon-modal-feedback" role="status" aria-live="polite" aria-atomic="true" data-efa-cannon-modal-feedback></div>
				<div class="charsheet__efa-cannon-modal-actions">
					<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-cancel>Cancel</button>
					<button type="submit" class="ve-btn ve-btn-primary" data-efa-cannon-submit>Activate Cannon</button>
				</div>
			</form>
		`;
		const form = modalInner.querySelector(".charsheet__efa-cannon-activate-form");
		const feedback = form.querySelector("[data-efa-cannon-modal-feedback]");
		const submit = form.querySelector("[data-efa-cannon-submit]");
		const movementTiming = form.elements.namedItem("efa-cannon-movement-timing");
		const movementDistance = form.elements.namedItem("efa-cannon-movement-distance");
		const targetDetails = form.querySelector("[data-efa-cannon-target-details]");
		const update = () => {
			if (movementTiming && movementDistance) {
				const field = form.querySelector("[data-efa-cannon-movement-distance]");
				field.hidden = movementTiming.value === "none";
				movementDistance.disabled = movementTiming.value === "none";
			}
			if (targetDetails) targetDetails.hidden = form.querySelector("[name=efa-cannon-target-type]:checked")?.value !== "creature";
			feedback.textContent = "";
			feedback.classList.remove("charsheet__efa-cannon-modal-feedback--error");
		};
		form.addEventListener("change", update);
		form.querySelector("[data-efa-cannon-cancel]").addEventListener("click", () => doClose(false));
		form.addEventListener("submit", async event => {
			event.preventDefault();
			const targetType = isProtector ? form.querySelector("[name=efa-cannon-target-type]:checked")?.value : "creature";
			const targetName = form.elements.namedItem("efa-cannon-target-name")?.value || "";
			const targetDistance = form.elements.namedItem("efa-cannon-target-distance");
			const request = {
				instanceId,
				targetType,
				targetName,
				targetDistanceFromCannonFt: targetDistance ? Number(targetDistance.value) : null,
				movementTiming: movementTiming?.value || "none",
				movementDistanceFromOwnerFt: movementTiming?.value && movementTiming.value !== "none"
					? Number(movementDistance.value)
					: null,
			};
			const validation = this._state.validateEfaEldritchCannonActivation(request);
			if (!validation.ok) {
				feedback.textContent = {
					ownerOutOfRange: "Move the cannon to within 60 ft of you before activating it.",
					actionUnavailable: "Your Bonus Action is already spent this turn.",
					targetOutOfRange: `The target must be within ${validation.rangeFt} ft of the cannon.`,
					invalidTarget: "Choose a target and provide its name and distance.",
					invalidMovement: "Choose a non-negative new distance no more than 15 ft from the cannon's current distance.",
				}[validation.reason] || "Check the target and movement details, then try again.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				return;
			}
			const effectFormula = cannon.form === "protector"
				? `${cannon.calculations.tempHpDice}+${cannon.calculations.tempHpBonus}`
				: cannon.calculations.damageDice;
			const effectRoll = this._rollEfaCannonFormula(effectFormula);
			const attackRoll = cannon.form === "forceBallista" ? this._page.rollD20({isAttack: true, mode: getAttackMode(this._state, "attack:spell")}) : null;
			submit.disabled = true;
			feedback.textContent = "Activating cannon…";
			const result = await this._pCommitEfaCannonMutation(() => this._state.activateEfaEldritchCannon({
				...request,
				attackRoll: attackRoll?.roll ?? null,
				effectRoll: effectRoll.total,
			}));
			if (!result.ok) {
				feedback.textContent = result.reason === "saveFailed"
					? "The character could not be saved, so the activation, movement, Bonus Action, and temporary HP were rolled back."
					: "The cannon could not activate. Check its range and action availability.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				submit.disabled = false;
				return;
			}

			if (attackRoll) {
				void this._page.pAnimateD20?.(attackRoll);
				this._page.showDiceResult?.({
					title: `${CharacterSheetCombat._getEfaCannonFormLabel(cannon.form)} Attack`,
					roll: attackRoll.roll,
					modifier: result.result.attack.bonus,
					total: result.result.attack.total,
					subtitle: this._page.formatD20Breakdown?.(attackRoll, result.result.attack.bonus),
				});
			}
			void this._page.pAnimateDamageDice?.(effectRoll.groups);
			const outcome = cannon.form === "flamethrower"
				? `${result.result.damage} fire; ${result.result.damageOnSuccess} on a successful DC ${result.result.saveDc} Dexterity save`
				: cannon.form === "forceBallista"
					? `${result.result.damage} force; push 5 ft on hit`
					: result.result.target.type === "self"
						? `${result.result.tempHp} temporary HP rolled; ${result.result.applied ? "replaced your current temporary HP" : `kept your existing ${result.result.currentTempHp}`}`
						: `${result.result.tempHp} temporary HP for ${result.result.target.name}`;
			this._page.showDiceResult?.({
				title: `${CharacterSheetCombat._getEfaCannonFormLabel(cannon.form)} ${cannon.form === "protector" ? "Temporary HP" : "Damage"}`,
				roll: effectRoll.total - effectRoll.bonus,
				modifier: effectRoll.bonus,
				total: effectRoll.total,
				subtitle: `${effectRoll.formula}: ${effectRoll.breakdown}. ${outcome}`,
			});
			doClose(true);
			this._refreshEfaCannonSurfaces();
			this._setEfaCannonFeedback(outcome);
			this._announceCombat(outcome);
		});
		update();
		form.querySelector("input, select, button")?.focus();
	}

	async _pShowEfaEldritchCannonsActivationModal (instanceIds) {
		const cannons = (instanceIds || []).map(instanceId => this._state.getEfaEldritchCannon(instanceId)).filter(Boolean);
		if (cannons.length !== 2) return;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Activate Both Eldritch Cannons",
			isMinHeight0: true,
			isWidth100: true,
		});
		modalInner.classList.add("charsheet__efa-cannon-modal");
		const getFields = (cannon, index) => {
			const isProtector = cannon.form === "protector";
			const isBallista = cannon.form === "forceBallista";
			const operation = cannon.form === "flamethrower"
				? `15-ft cone · DC ${cannon.calculations.saveDc} Dexterity save · ${cannon.calculations.damageDice} fire · half on success`
				: isBallista
					? `+${cannon.calculations.attackBonus} ranged spell attack · 120 ft · ${cannon.calculations.damageDice} force · 5-ft push`
					: `${cannon.calculations.tempHpDice} + ${cannon.calculations.tempHpBonus} temporary HP · target within 10 ft`;
			return `
				<fieldset class="charsheet__efa-cannon-fieldset" data-efa-cannon-activation-config="${index}">
					<legend>Cannon ${cannon.generatedClassSummon.generatedSlot + 1} — ${CharacterSheetCombat._getEfaCannonFormLabel(cannon.form)}</legend>
					<div class="charsheet__efa-cannon-operation-summary">${operation}</div>
					${isProtector
		? `<div class="charsheet__efa-cannon-form-row">
							<label class="charsheet__efa-cannon-field"><span>Target</span><select class="ve-form-control" name="efa-dual-${index}-target-type"><option value="self">Self</option><option value="creature">Another creature</option></select></label>
							<label class="charsheet__efa-cannon-field" data-efa-dual-target-name hidden><span>Target name</span><input class="ve-form-control" name="efa-dual-${index}-target-name" type="text" autocomplete="off"></label>
							<label class="charsheet__efa-cannon-field" data-efa-dual-target-distance hidden><span>Distance from cannon (0–10 ft)</span><input class="ve-form-control" name="efa-dual-${index}-target-distance" type="number" min="0" max="10" step="1" value="0" inputmode="numeric"></label>
						</div>`
		: `<div class="charsheet__efa-cannon-form-row">
							<label class="charsheet__efa-cannon-field"><span>Target name (optional)</span><input class="ve-form-control" name="efa-dual-${index}-target-name" type="text" autocomplete="off"></label>
							${isBallista ? `<label class="charsheet__efa-cannon-field"><span>Distance from cannon (0–120 ft)</span><input class="ve-form-control" name="efa-dual-${index}-target-distance" type="number" min="0" max="120" step="1" value="0" inputmode="numeric"></label>` : ""}
						</div>`}
					${cannon.placement === "deployed"
		? `<div class="charsheet__efa-cannon-form-row">
							<label class="charsheet__efa-cannon-field"><span>Optional movement</span><select class="ve-form-control" name="efa-dual-${index}-movement-timing"><option value="none">No movement</option><option value="before">Move before activation</option><option value="after">Move after activation</option></select></label>
							<label class="charsheet__efa-cannon-field" data-efa-dual-movement-distance hidden><span>New distance from you (move up to 15 ft)</span><input class="ve-form-control" name="efa-dual-${index}-movement-distance" type="number" min="0" step="1" value="${cannon.distanceFromOwnerFt}" inputmode="numeric"></label>
						</div>`
		: ""}
				</fieldset>`;
		};
		modalInner.innerHTML = `
			<form class="charsheet__efa-cannon-activate-form" novalidate>
				<p class="charsheet__efa-cannon-modal-intro">Resolve each cannon separately, then commit both activations with one Bonus Action. If either request or roll is invalid, neither cannon activates.</p>
				${cannons.map(getFields).join("")}
				<div class="charsheet__efa-cannon-cost-summary">${this._state.isInCombat() ? "One Bonus Action for both cannons" : "Bonus Action not tracked outside combat"} · owner must be within 60 ft of each cannon</div>
				<div class="charsheet__efa-cannon-modal-feedback" role="status" aria-live="polite" aria-atomic="true" data-efa-cannon-modal-feedback></div>
				<div class="charsheet__efa-cannon-modal-actions">
					<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-cancel>Cancel</button>
					<button type="submit" class="ve-btn ve-btn-primary" data-efa-cannon-submit>Activate Both</button>
				</div>
			</form>`;
		const form = modalInner.querySelector(".charsheet__efa-cannon-activate-form");
		const feedback = form.querySelector("[data-efa-cannon-modal-feedback]");
		const submit = form.querySelector("[data-efa-cannon-submit]");
		const configs = [...form.querySelectorAll("[data-efa-cannon-activation-config]")];
		const update = () => {
			configs.forEach((config, index) => {
				const targetType = form.elements.namedItem(`efa-dual-${index}-target-type`);
				const isCreatureTarget = targetType?.value === "creature";
				config.querySelector("[data-efa-dual-target-name]")?.toggleAttribute("hidden", !isCreatureTarget);
				config.querySelector("[data-efa-dual-target-distance]")?.toggleAttribute("hidden", !isCreatureTarget);
				const movementTiming = form.elements.namedItem(`efa-dual-${index}-movement-timing`);
				config.querySelector("[data-efa-dual-movement-distance]")?.toggleAttribute("hidden", movementTiming?.value === "none");
			});
			feedback.textContent = "";
			feedback.classList.remove("charsheet__efa-cannon-modal-feedback--error");
		};
		form.addEventListener("change", update);
		form.querySelector("[data-efa-cannon-cancel]").addEventListener("click", () => doClose(false));
		form.addEventListener("submit", async event => {
			event.preventDefault();
			const requests = cannons.map((cannon, index) => {
				const targetType = cannon.form === "protector"
					? form.elements.namedItem(`efa-dual-${index}-target-type`).value
					: "creature";
				const movementTiming = form.elements.namedItem(`efa-dual-${index}-movement-timing`)?.value || "none";
				return {
					instanceId: cannon.instanceId,
					targetType,
					targetName: form.elements.namedItem(`efa-dual-${index}-target-name`)?.value || "",
					targetDistanceFromCannonFt: form.elements.namedItem(`efa-dual-${index}-target-distance`)
						? Number(form.elements.namedItem(`efa-dual-${index}-target-distance`).value)
						: null,
					movementTiming,
					movementDistanceFromOwnerFt: movementTiming === "none"
						? null
						: Number(form.elements.namedItem(`efa-dual-${index}-movement-distance`).value),
				};
			});
			const validation = this._state.validateEfaEldritchCannonActivations(requests);
			if (!validation.ok) {
				feedback.textContent = {
					ownerOutOfRange: "Move each cannon to within 60 ft of you before activating both.",
					actionUnavailable: "Your Bonus Action is already spent this turn.",
					targetOutOfRange: `A target must be within ${validation.rangeFt} ft of its cannon.`,
					invalidTarget: "Complete the target name and distance for each Protector target.",
					invalidMovement: "Each deployed cannon can move no more than 15 ft before or after activation.",
				}[validation.reason] || "Check both cannon requests, then try again.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				return;
			}
			const rolls = cannons.map(cannon => ({
				effect: this._rollEfaCannonFormula(cannon.form === "protector"
					? `${cannon.calculations.tempHpDice}+${cannon.calculations.tempHpBonus}`
					: cannon.calculations.damageDice),
				attack: cannon.form === "forceBallista" ? this._page.rollD20({isAttack: true, mode: getAttackMode(this._state, "attack:spell")}) : null,
			}));
			submit.disabled = true;
			feedback.textContent = "Activating both cannons…";
			const result = await this._pCommitEfaCannonMutation(() => this._state.activateEfaEldritchCannons({
				requests: requests.map((request, index) => ({
					...request,
					attackRoll: rolls[index].attack?.roll ?? null,
					effectRoll: rolls[index].effect.total,
				})),
			}));
			if (!result.ok) {
				feedback.textContent = result.reason === "saveFailed"
					? "The save failed, so both activations, all movement, temporary HP, and the Bonus Action were rolled back."
					: "Neither cannon activated. Check both requests and try again.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				submit.disabled = false;
				return;
			}
			const outcomes = result.results.map((activation, index) => {
				const cannon = cannons[index];
				const roll = rolls[index];
				if (roll.attack) {
					void this._page.pAnimateD20?.(roll.attack);
					this._page.showDiceResult?.({
						title: `Cannon ${cannon.generatedClassSummon.generatedSlot + 1} — Force Ballista Attack`,
						roll: roll.attack.roll,
						modifier: activation.result.attack.bonus,
						total: activation.result.attack.total,
						subtitle: this._page.formatD20Breakdown?.(roll.attack, activation.result.attack.bonus),
					});
				}
				void this._page.pAnimateDamageDice?.(roll.effect.groups);
				const outcome = cannon.form === "flamethrower"
					? `${activation.result.damage} fire (${activation.result.damageOnSuccess} on successful DC ${activation.result.saveDc} Dex save)`
					: cannon.form === "forceBallista"
						? `${activation.result.damage} force and 5-ft push on hit`
						: activation.result.target.type === "self"
							? `${activation.result.tempHp} temporary HP rolled for you`
							: `${activation.result.tempHp} temporary HP for ${activation.result.target.name}`;
				this._page.showDiceResult?.({
					title: `Cannon ${cannon.generatedClassSummon.generatedSlot + 1} — ${CharacterSheetCombat._getEfaCannonFormLabel(cannon.form)}`,
					roll: roll.effect.total - roll.effect.bonus,
					modifier: roll.effect.bonus,
					total: roll.effect.total,
					subtitle: `${roll.effect.formula}: ${roll.effect.breakdown}. ${outcome}`,
				});
				return `Cannon ${cannon.generatedClassSummon.generatedSlot + 1}: ${outcome}`;
			});
			const message = `${outcomes.join("; ")}. One Bonus Action${result.action.spent ? " spent" : " not tracked outside combat"}.`;
			doClose(true);
			this._refreshEfaCannonSurfaces();
			this._setEfaCannonFeedback(message);
			this._announceCombat(message);
		});
		update();
		form.querySelector("input, select, button")?.focus();
	}

	async _pShowEfaCannonDetonationModal (opportunity) {
		const pending = this._state.getPendingEfaCannonDetonation();
		if (!pending || pending.triggerId !== opportunity?.triggerId) return;
		const cannonLabel = `Cannon ${pending.cannon.generatedClassSummon.generatedSlot + 1}`;
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Explosive Cannon — Reaction",
			isMinHeight0: true,
			isWidth100: true,
		});
		modalInner.classList.add("charsheet__efa-cannon-modal");
		const reactionSummary = pending.reaction.tracked
			? "You may spend your Reaction to detonate it now."
			: "You may detonate it now; action economy is not tracked outside combat.";
		const detonateLabel = pending.reaction.tracked ? "Spend Reaction and Detonate" : "Detonate Cannon";
		modalInner.innerHTML = `
			<div class="charsheet__efa-cannon-activate-form">
				<p class="charsheet__efa-cannon-modal-intro">${cannonLabel} survived ${pending.damageAmount} damage and is within 60 ft. ${reactionSummary}</p>
				<div class="charsheet__efa-cannon-operation-summary"><strong>Detonate:</strong> destroy the cannon; creatures in a 20-ft radius make a DC ${pending.saveDc} Dexterity save, taking 3d10 force damage on a failure or half on a success.</div>
				<div class="charsheet__efa-cannon-cost-summary">Optional one-shot trigger · Reaction spent only in combat · declining preserves the damaged cannon</div>
				<div class="charsheet__efa-cannon-modal-feedback" role="status" aria-live="polite" aria-atomic="true" data-efa-cannon-modal-feedback></div>
				<div class="charsheet__efa-cannon-modal-actions">
					<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-decline>Keep Cannon</button>
					<button type="button" class="ve-btn ve-btn-danger" data-efa-cannon-detonate>${detonateLabel}</button>
				</div>
			</div>`;
		const feedback = modalInner.querySelector("[data-efa-cannon-modal-feedback]");
		const decline = modalInner.querySelector("[data-efa-cannon-decline]");
		const detonate = modalInner.querySelector("[data-efa-cannon-detonate]");
		decline.addEventListener("click", async () => {
			const result = await this._state.pDeclineEfaCannonDetonation({
				triggerId: pending.triggerId,
				pCommit: () => this._pSaveEfaCannonState(),
				pRollback: () => this._pSaveEfaCannonState(),
			});
			if (!result.ok) {
				feedback.textContent = result.reason === "saveFailed" ? "The decline could not be saved; the Reaction opportunity remains available." : "This Reaction opportunity is no longer available.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				return;
			}
			doClose(true);
			this._refreshEfaCannonSurfaces();
			this._setEfaCannonFeedback(`${cannonLabel} remains at ${pending.currentHp} HP. No Reaction was spent.`);
		});
		detonate.addEventListener("click", async () => {
			const roll = this._rollEfaCannonFormula("3d10");
			decline.disabled = true;
			detonate.disabled = true;
			feedback.textContent = "Detonating cannon…";
			const result = await this._state.pDetonateEfaEldritchCannon({
				triggerId: pending.triggerId,
				damageRoll: roll.total,
				pCommit: () => this._pSaveEfaCannonState(),
				pRollback: () => this._pSaveEfaCannonState(),
			});
			if (!result.ok) {
				feedback.textContent = result.reason === "saveFailed"
					? "The save failed. The damaged cannon and your Reaction were restored; you may try again."
					: "This Reaction opportunity is no longer available.";
				feedback.classList.add("charsheet__efa-cannon-modal-feedback--error");
				decline.disabled = false;
				detonate.disabled = false;
				return;
			}
			void this._page.pAnimateDamageDice?.(roll.groups);
			this._page.showDiceResult?.({
				title: "Explosive Cannon",
				roll: roll.total,
				modifier: 0,
				total: roll.total,
				subtitle: `3d10 force: ${roll.breakdown}. DC ${result.result.saveDc} Dexterity save in a 20-ft radius; ${result.result.damageOnSuccess} damage on success.`,
			});
			const message = `${cannonLabel} detonated for ${result.result.damage} force damage in a 20-ft radius (DC ${result.result.saveDc} Dexterity save; ${result.result.damageOnSuccess} on success).${result.action.spent ? " Reaction spent." : " Reaction not tracked outside combat."}`;
			doClose(true);
			this._refreshEfaCannonSurfaces();
			this._setEfaCannonFeedback(message);
			this._announceCombat(message);
		});
		decline.focus();
	}

	renderCombatEfaCannon () {
		const section = document.getElementById("charsheet-combat-efa-cannon-section");
		const container = document.getElementById("charsheet-combat-efa-cannon");
		const createButton = document.getElementById("charsheet-combat-efa-cannon-create");
		if (!section || !container || !createButton) return;
		const creationState = this._state.getEfaEldritchCannonCreationState();
		section.style.display = creationState.available ? "" : "none";
		if (!creationState.available) return;

		const cannons = creationState.activeCannons;
		createButton.disabled = !creationState.canCreate;
		createButton.title = creationState.canCreate
			? creationState.canCreateTwo ? "Create one or two EFA Eldritch Cannons" : "Create an EFA Eldritch Cannon in the next free slot"
			: CharacterSheetCombat._getEfaCannonCreationReason(creationState);
		container.innerHTML = "";

		if (!cannons.length) {
			const paymentText = creationState.freeUse.available
				? "Your free creation use is ready."
				: creationState.spellSlots.length
					? "Your free use is spent; choose an available spell slot."
					: "Your free use is spent and no spell slots are available.";
			const toolText = creationState.tools.length
				? `Creation tool ready: ${CharacterSheetCombat._escapeEfaCannonHtml(creationState.tools.map(({reference}) => reference.name).join(" or "))}.`
				: CharacterSheetCombat._escapeEfaCannonHtml(creationState.toolRequirement.ui.unavailableMessage);
			container.innerHTML = `
				<div class="charsheet__efa-cannon-empty">
					<strong>No active cannon</strong>
					<span>${paymentText}</span>
					<span>${toolText}</span>
					${creationState.maxCannons === 2 ? "<span>Double Firepower can create both cannons with one Magic Action.</span>" : ""}
					${creationState.action.tracked ? `<span>${creationState.action.available ? "Your Action is available." : "Your Action is already spent this turn."}</span>` : ""}
				</div>
			`;
			return;
		}

		const cover = this._state.getCoverProjection?.();
		const getCard = cannon => {
			const slotNumber = cannon.generatedClassSummon.generatedSlot + 1;
			const formLabel = CharacterSheetCombat._getEfaCannonFormLabel(cannon.form);
			const payment = cannon.createdWith === "freeUse"
				? "Free creation use"
				: cannon.createdWithSlotKind === "pact"
					? `Level ${cannon.createdWithSlotLevel} Pact slot`
					: `Level ${cannon.createdWithSlotLevel} spell slot`;
			const operation = cannon.form === "flamethrower"
				? `DC ${cannon.calculations.saveDc} Dex · ${cannon.calculations.damageDice} fire · 15-ft cone · half on success`
				: cannon.form === "forceBallista"
					? `+${cannon.calculations.attackBonus} spell attack · ${cannon.calculations.damageDice} force · 120 ft · 5-ft push`
					: `${cannon.calculations.tempHpDice} + ${cannon.calculations.tempHpBonus} temp HP · target within 10 ft`;
			const coverSource = cover?.sources?.find(source => source.id === `efa-cannon:${cannon.instanceId}`);
			const coverText = creationState.artificerLevel >= 15
				? coverSource
					? "Half Cover active for you: +2 AC and +2 Dex saves while within 10 ft"
					: "This cannon's Shimmering Field is out of range: move within 10 ft"
				: null;
			return `
				<article class="charsheet__efa-cannon-card" data-efa-cannon-id="${cannon.instanceId}" aria-label="Cannon ${slotNumber}, ${formLabel}">
					<div class="charsheet__efa-cannon-identity">
						<div>
							<h5>Cannon ${slotNumber} · ${formLabel}</h5>
							<span class="charsheet__efa-cannon-status">Active · AC ${cannon.ac} · Revision ${cannon.instanceRevision}</span>
						</div>
						<span class="cs-combat-chip">${csCombatIcon("cannon")}<span>${cannon.size === "T" ? "Tiny" : "Small"}</span></span>
					</div>
					<div class="charsheet__efa-cannon-vitals" role="group" aria-label="Cannon ${slotNumber} hit points and duration">
						<div><span>Hit Points</span><strong>${cannon.hp.current} / ${cannon.hp.max}</strong></div>
						<div><span>Duration</span><strong>${CharacterSheetCombat._formatEfaCannonDuration(cannon.durationRemainingMinutes)}</strong></div>
					</div>
					<div class="charsheet__efa-cannon-meta">
						<span><strong>Placement:</strong> ${CharacterSheetCombat._getEfaCannonPlacementLabel(cannon)}</span>
						<span><strong>Distance:</strong> ${cannon.distanceFromOwnerFt} ft from you</span>
						<span><strong>Payment:</strong> ${payment}</span>
						<span><strong>Tool:</strong> ${CharacterSheetCombat._escapeEfaCannonHtml(cannon.creationTool?.name || "Legacy record — not stored")}</span>
						<span><strong>Defenses:</strong> immune to poison and psychic damage</span>
					</div>
					${coverText ? `<div class="charsheet__efa-cannon-cover ${coverSource ? "charsheet__efa-cannon-cover--active" : ""}">${coverText}. Allies within 10 ft also have Half Cover; ally state is not automated.</div>` : ""}
					<div class="charsheet__efa-cannon-operation">${operation}</div>
					<button type="button" class="ve-btn ve-btn-primary charsheet__efa-cannon-activate" data-efa-cannon-activate>
						${csCombatIcon("bonus")} Activate Cannon ${slotNumber}
					</button>
					<div class="charsheet__efa-cannon-secondary" aria-label="Cannon ${slotNumber} controls">
						<div class="charsheet__efa-cannon-control">
							<label for="efa-cannon-distance-${cannon.instanceId}">Distance from you</label>
							<div>
								<input class="ve-form-control" id="efa-cannon-distance-${cannon.instanceId}" data-efa-cannon-distance type="number" min="0" step="1" value="${cannon.distanceFromOwnerFt}" inputmode="numeric" ${cannon.placement === "carried" ? "disabled" : ""}>
								<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-update-distance ${cannon.placement === "carried" ? "disabled" : ""}>Update</button>
							</div>
						</div>
						<div class="charsheet__efa-cannon-control">
							<label for="efa-cannon-hp-${cannon.instanceId}">HP amount</label>
							<div>
								<input class="ve-form-control" id="efa-cannon-hp-${cannon.instanceId}" data-efa-cannon-hp-amount type="number" min="1" step="1" value="1" inputmode="numeric">
								<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-damage>Damage</button>
								<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-heal>Heal</button>
							</div>
						</div>
						<div class="charsheet__efa-cannon-control">
							<label for="efa-cannon-time-${cannon.instanceId}">Game time</label>
							<div>
								<input class="ve-form-control" id="efa-cannon-time-${cannon.instanceId}" data-efa-cannon-time type="number" min="0.5" step="0.5" value="1" inputmode="decimal">
								<button type="button" class="ve-btn ve-btn-default" data-efa-cannon-time-advance>Decrement</button>
							</div>
						</div>
					</div>
					<div class="charsheet__efa-cannon-actions">
						<button type="button" class="cs-combat-btn cs-combat-btn--heal" data-efa-cannon-mending>${csCombatIcon("heal")} Mending (2d6)</button>
						<button type="button" class="cs-combat-btn" data-efa-cannon-end>${csCombatIcon("clear")} End Duration</button>
						<button type="button" class="cs-combat-btn cs-combat-btn--danger" data-efa-cannon-dismiss>${csCombatIcon("action")} Dismiss (Magic Action)</button>
					</div>
				</article>`;
		};
		container.innerHTML = `
			${cannons.length === 2
		? `<div class="charsheet__efa-cannon-dual-toolbar">
					<button type="button" class="ve-btn ve-btn-primary charsheet__efa-cannon-activate" data-efa-cannon-activate-both>${csCombatIcon("bonus")} Activate Both · One Bonus Action</button>
				</div>`
		: ""}
			<div class="charsheet__efa-cannon-grid">${cannons.map(getCard).join("")}</div>`;

		const reportFailure = result => {
			const message = result.reason === "saveFailed"
				? "The character could not be saved, so the cannon change was rolled back."
				: result.reason === "actionUnavailable"
					? "Your Action is already spent this turn."
					: "The cannon could not be updated. Check the entered value and try again.";
			this._setEfaCannonFeedback(message, {isError: true});
		};
		const finish = message => {
			this._refreshEfaCannonSurfaces();
			this._setEfaCannonFeedback(message);
			this._announceCombat(message);
		};
		container.querySelector("[data-efa-cannon-activate-both]")?.addEventListener("click", () => {
			void this._pShowEfaEldritchCannonsActivationModal(cannons.map(cannon => cannon.instanceId));
		});
		for (const card of container.querySelectorAll("[data-efa-cannon-id]")) {
			const cannon = cannons.find(candidate => candidate.instanceId === card.dataset.efaCannonId);
			if (!cannon) continue;
			const slotLabel = `Cannon ${cannon.generatedClassSummon.generatedSlot + 1}`;
			card.querySelector("[data-efa-cannon-activate]").addEventListener("click", () => {
				void this._pShowEfaEldritchCannonActivationModal(cannon.instanceId);
			});
			card.querySelector("[data-efa-cannon-update-distance]").addEventListener("click", async () => {
				const nextDistance = Number(card.querySelector("[data-efa-cannon-distance]").value);
				const result = await this._pCommitEfaCannonMutation(() => this._state.setEfaEldritchCannonPosition(cannon.instanceId, {distanceFromOwnerFt: nextDistance}));
				if (!result.ok) return reportFailure(result);
				finish(`${slotLabel} distance updated to ${result.distanceFromOwnerFt} ft from you; cover status recalculated.`);
			});
			const applyHp = async kind => {
				const amount = Number(card.querySelector("[data-efa-cannon-hp-amount]").value);
				const result = await this._pCommitEfaCannonMutation(() => kind === "damage"
					? this._state.damageEfaEldritchCannon(cannon.instanceId, amount)
					: this._state.healEfaEldritchCannon(cannon.instanceId, amount));
				if (!result.ok) return reportFailure(result);
				finish(kind === "damage"
					? (result.action === "retired" ? `${slotLabel} was destroyed at 0 HP.` : `${slotLabel} took ${result.amount} damage; ${result.currentHp} HP remains.`)
					: `${slotLabel} healed for ${result.healed}; ${result.currentHp}/${result.maxHp} HP.`);
				if (result.detonationOpportunity) void this._pShowEfaCannonDetonationModal(result.detonationOpportunity);
			};
			card.querySelector("[data-efa-cannon-damage]").addEventListener("click", () => void applyHp("damage"));
			card.querySelector("[data-efa-cannon-heal]").addEventListener("click", () => void applyHp("heal"));
			card.querySelector("[data-efa-cannon-mending]").addEventListener("click", async () => {
				const roll = this._rollEfaCannonFormula("2d6");
				const result = await this._pCommitEfaCannonMutation(() => this._state.mendEfaEldritchCannon(cannon.instanceId, {roll: roll.total}));
				if (!result.ok) return reportFailure(result);
				void this._page.pAnimateDamageDice?.(roll.groups);
				this._page.showDiceResult?.({
					title: `Mending — ${slotLabel}`,
					roll: roll.total,
					modifier: 0,
					total: result.healed,
					subtitle: `2d6: ${roll.breakdown}. Restored ${result.healed} HP, capped at ${result.maxHp}.`,
				});
				finish(`Mending restored ${result.healed} HP to ${slotLabel}; ${result.currentHp}/${result.maxHp} HP.`);
			});
			card.querySelector("[data-efa-cannon-time-advance]").addEventListener("click", async () => {
				const minutes = Number(card.querySelector("[data-efa-cannon-time]").value);
				const result = await this._pCommitEfaCannonMutation(() => {
					if (!Number.isFinite(minutes) || minutes <= 0) return {ok: false, reason: "invalidAmount"};
					const [advance] = this._state.advanceClassSummonGameTime(minutes)
						.filter(it => it.instanceId === cannon.instanceId);
					return advance ? {ok: true, ...advance} : {ok: false, reason: "notFound"};
				});
				if (!result.ok) return reportFailure(result);
				finish(result.action === "retired"
					? `${slotLabel}'s duration expired.`
					: `${slotLabel}'s duration reduced by ${minutes} minutes; ${CharacterSheetCombat._formatEfaCannonDuration(result.details.durationRemainingMinutes)} remains.`);
			});
			card.querySelector("[data-efa-cannon-end]").addEventListener("click", async () => {
				const isConfirm = await CharacterSheetModal.pGetUserBoolean({
					title: `End ${slotLabel} Duration?`,
					htmlDescription: "The cannon will expire immediately. This does not spend an Action.",
					textYes: "End Duration",
					textNo: "Keep Cannon",
				});
				if (!isConfirm) return;
				const result = await this._pCommitEfaCannonMutation(() => this._state.endEfaEldritchCannonDuration(cannon.instanceId));
				if (!result.ok) return reportFailure(result);
				finish(`${slotLabel}'s duration ended.`);
			});
			card.querySelector("[data-efa-cannon-dismiss]").addEventListener("click", async () => {
				const isConfirm = await CharacterSheetModal.pGetUserBoolean({
					title: `Dismiss ${slotLabel}?`,
					htmlDescription: `${this._state.isInCombat() ? "This spends your Action. " : ""}The cannon will be removed.`,
					textYes: "Dismiss Cannon",
					textNo: "Keep Cannon",
				});
				if (!isConfirm) return;
				const result = await this._pCommitEfaCannonMutation(() => this._state.dismissEfaEldritchCannonWithMagicAction(cannon.instanceId));
				if (!result.ok) return reportFailure(result);
				finish(`${slotLabel} was dismissed.`);
			});
		}
	}

	renderCombatEfaArcaneFirearm () {
		const section = document.getElementById("charsheet-combat-arcane-firearm-section");
		const container = document.getElementById("charsheet-combat-arcane-firearm");
		if (!section || !container) return;

		const status = this._state.getEfaArcaneFirearmStatus?.();
		if (!status?.available) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}

		section.style.display = "";
		container.innerHTML = "";
		const card = e_({tag: "div", clazz: `charsheet__arcane-firearm-card charsheet__arcane-firearm-card--${status.code || "unbound"}`});
		const header = e_({tag: "div", clazz: "charsheet__arcane-firearm-header"});
		header.appendChild(e_({
			tag: "strong",
			clazz: "charsheet__arcane-firearm-name",
			txt: status.item?.name || status.lastKnownItem?.name || "No carved item",
		}));
		header.appendChild(e_({
			tag: "span",
			clazz: `charsheet__arcane-firearm-badge${status.active ? " charsheet__arcane-firearm-badge--active" : ""}`,
			txt: status.active ? "Active" : status.code === "unequipped" ? "Not equipped" : "Needs attention",
		}));
		card.appendChild(header);

		if (status.item) {
			card.appendChild(e_({
				tag: "div",
				clazz: "charsheet__arcane-firearm-meta",
				txt: this._state.getEfaArcaneFirearmItemLabel?.(status.item) || status.item.name,
			}));
		}
		card.appendChild(e_({
			tag: "p",
			clazz: "charsheet__arcane-firearm-message mb-0",
			txt: status.message,
		}));
		card.appendChild(e_({
			tag: "p",
			clazz: "ve-small ve-muted mt-1 mb-0",
			txt: "Carving can only be changed when you finish a Long Rest.",
		}));
		container.appendChild(card);
	}

	render () {
		// Always refresh state reference from page at start of render
		const nextState = this._page.getState();
		if (nextState !== this._state) this._dismissPostAttackOffer();
		this._state = nextState;

		// A full re-render means we've left the in-the-moment attack→damage flow (tab switch,
		// long rest, condition toggle, etc.). Discard any armed channeled-spell rider so a
		// stale "if it hits" indicator can't linger across unrelated UI. The arm→damage flow
		// itself never triggers a full render(), so a just-armed rider is never lost mid-cast.
		this._clearPendingSpellRider();

		this._runRenderSteps([
			() => this.renderAttacks(),
			() => this.renderCombatQuiver(),
			() => this.renderChainedTargets(),
			() => this.renderCombatConsumables(),
			() => this.renderDeathSaves(),
			() => this.renderCombatChanneledSpell(),
			() => this.renderCombatSpells(),
			() => this.renderCombatMethods(),
			() => this.renderCombatRanger(),
			() => this.renderCombatDruidResources(),
			() => this.renderCombatIoun(),
			() => this.renderCombatFighter(),
			() => this.renderCombatEfaCannon(),
			() => this.renderCombatEfaArcaneFirearm(),
			() => this.renderCombatVitality(),
			() => this.renderCombatDefenses(),
			() => this.renderCombatConditions(),
			() => this.renderCombatEffects(),
			() => this.renderCombatResources(),
			() => this.renderCombatActions(),
			() => this.renderCombatActionEconomy(),
			() => this.renderCombatItemPowers(),
			() => this.renderCombatMetamagic(),
			() => this.renderCombatStates(),
		]);

		// Render combat stats
		const initiative = this._state.getInitiative();
		const elInitiative = document.getElementById("charsheet-initiative");
		if (elInitiative) elInitiative.textContent = `${initiative >= 0 ? "+" : ""}${initiative}`;
	}

	/**
	 * Run a sequence of combat sub-render steps with per-step error isolation.
	 *
	 * The combat tab paints ~16 independent panels in order. Previously a throw
	 * in any earlier panel aborted the whole chain, so a later panel (e.g. the
	 * Arcane Shot section in renderCombatResources) could silently disappear
	 * because of an unrelated upstream failure. Wrapping each step keeps one
	 * broken panel from suppressing its siblings; failures are logged, never
	 * propagated.
	 * @param {Array<Function>} steps - render methods (called with `this`)
	 */
	_runRenderSteps (steps) {
		for (const step of steps) {
			if (typeof step !== "function") continue;
			try {
				step.call(this);
			} catch (e) {
				// eslint-disable-next-line no-console
				console.error("Combat render step failed:", e);
			}
		}
	}

	renderChainedTargets () {
		const section = document.getElementById("charsheet-combat-chained-targets-section");
		const container = document.getElementById("charsheet-combat-chained-targets");
		if (!section || !container) return;
		container.setAttribute("role", "region");
		container.setAttribute("aria-label", "Optional Chained Fury bookkeeping");
		const calc = this._state.getFeatureCalculations?.() || {};
		const isEligible = !!calc.hasManifestChains;
		section.style.display = isEligible ? "" : "none";
		container.innerHTML = "";
		if (!isEligible) return;

		const trackingEnabled = this._state.isChainedFuryTargetTrackingEnabled?.() === true;
		const optIn = document.createElement("div");
		optIn.className = "charsheet__chain-tracker-optin";
		const optInCopy = document.createElement("div");
		optInCopy.className = "charsheet__chain-tracker-optin-copy";
		const optInTitle = document.createElement("div");
		optInTitle.className = "bold";
		optInTitle.textContent = "Remember chained creatures";
		const optInDescription = document.createElement("div");
		optInDescription.className = "ve-muted ve-small";
		optInDescription.textContent = "Optional bookkeeping. Spectral Chains attacks and hit effects work normally without it.";
		optInCopy.append(optInTitle, optInDescription);
		optIn.appendChild(optInCopy);

		const toggle = document.createElement("label");
		toggle.className = "charsheet__chain-tracker-toggle";
		const toggleInput = document.createElement("input");
		toggleInput.type = "checkbox";
		toggleInput.checked = trackingEnabled;
		toggleInput.setAttribute("aria-label", "Remember chained creatures");
		const toggleText = document.createElement("span");
		toggleText.textContent = trackingEnabled ? "On" : "Off";
		toggle.append(toggleInput, toggleText);
		optIn.appendChild(toggle);
		container.appendChild(optIn);

		toggleInput.addEventListener("change", () => {
			this._state.setChainedFuryTargetTrackingEnabled?.(toggleInput.checked);
			this._page.saveCharacter?.();
			this.renderChainedTargets();
			container.querySelector(".charsheet__chain-tracker-toggle input")?.focus();
		});
		if (!trackingEnabled) return;

		const targets = this._state.getChainedTargets?.() || [];
		const targetState = this._state.getChainedTargetState?.() || {};
		const summary = document.createElement("div");
		summary.className = "charsheet__chain-tracker-summary";
		summary.textContent = `${targetState.used || 0} of ${targetState.capacity || calc.chainCount || 0} chains holding creatures · Grapple DC ${targetState.grappleDc || calc.chainGrappleDc || "—"}`;
		container.appendChild(summary);

		const isAvailable = this._state.isStateTypeActive?.("manifestChains")
			&& this._state.isStateTypeActive?.("rage")
			&& this._state.getItems?.().some(it => it._generatedItemId === CharacterSheetState.CHAINED_FURY_CHAIN_ITEM_ID && it.equipped);
		if (!isAvailable) {
			const idle = document.createElement("div");
			idle.className = "charsheet__chain-tracker-empty ve-muted ve-small";
			idle.textContent = "Tracking is ready. Rage, manifest, and equip your Spectral Chains to record a creature.";
			container.appendChild(idle);
			return;
		}
		if (!targets.length) {
			const empty = document.createElement("div");
			empty.className = "charsheet__chain-tracker-empty ve-muted ve-small";
			empty.textContent = "No creatures recorded. After a Spectral Chains hit, choose a grapple or restraint rider and save the outcome.";
			container.appendChild(empty);
			return;
		}
		if (targetState.used >= targetState.capacity) {
			const warning = document.createElement("div");
			warning.className = "charsheet__chain-tracker-warning ve-small";
			warning.setAttribute("role", "status");
			warning.textContent = `All ${targetState.capacity} chains are holding creatures. Release one before recording another.`;
			container.appendChild(warning);
		}

		for (const target of targets) {
			const row = document.createElement("div");
			row.className = "charsheet__chained-target-row";
			row.dataset.targetId = target.id;
			row.setAttribute("role", "group");
			row.setAttribute("aria-label", `${target.targetName}, ${target.restrained ? "restrained" : "grappled"}`);

			const details = document.createElement("div");
			details.className = "charsheet__chained-target-details";
			const name = document.createElement("span");
			name.className = "charsheet__chained-target-name";
			name.textContent = target.targetName;
			const statuses = document.createElement("div");
			statuses.className = "charsheet__chained-target-statuses";
			for (const statusText of ["Grappled", ...(target.restrained ? ["Restrained"] : [])]) {
				const status = document.createElement("span");
				status.className = "charsheet__chained-target-status";
				status.textContent = statusText;
				statuses.appendChild(status);
			}
			details.append(name, statuses);
			if (target.restrained && target.recurringDamage?.amount) {
				const reminder = document.createElement("div");
				reminder.className = "charsheet__chained-target-reminder";
				reminder.textContent = `Start of its turn: ${target.recurringDamage.amount} ${target.recurringDamage.type || "force"} damage.`;
				details.appendChild(reminder);
			}
			row.appendChild(details);

			const release = document.createElement("button");
			release.type = "button";
			release.className = "ve-btn ve-btn-xs ve-btn-default charsheet__chained-target-release";
			release.textContent = "Release";
			release.setAttribute("aria-label", `Release ${target.targetName}`);
			release.addEventListener("click", () => {
				this._state.releaseChainedTarget(target.id);
				this._page.saveCharacter?.();
				this.renderChainedTargets();
			});
			row.appendChild(release);
			container.appendChild(row);
		}
	}

	/**
	 * Render combat actions - race/class/feat abilities that use action economy
	 * (e.g., Aggressive, Charge, Ram, Breath Weapon, Relentless Endurance, etc.)
	 */
	_renderEfaArtificerTinkerActions (container, options = this._state.getEfaArtificerTinkerStatus?.()) {
		if (!options || options.classLevel < 1) return 0;

		const actionAvailable = !this._state.isInCombat() || this._state.isActionTypeAvailable("action");
		const bonusAvailable = !this._state.isInCombat() || this._state.isActionTypeAvailable("bonus");
		const hasChargeSlot = !!options.magicItemTinker.chargeSlots.length;
		const chargedTargets = options.magicItemTinker.replicateItems.filter(item =>
			Number(item.chargesMax) > 0 && Number(item.chargesCurrent) < Number(item.chargesMax),
		);
		const drainTargets = options.magicItemTinker.replicateItems.filter(item =>
			["common", "uncommon", "rare"].includes(String(item.rarity || "").toLowerCase()),
		);
		const knownPlanCount = this._state.getEfaArtificerPlans?.().length || 0;

		const rows = [{
			name: "Tinker's Magic",
			description: `${options.tinkersMagic.uses.remaining}/${options.tinkersMagic.uses.max} uses`,
			actionKind: "action",
			actionLabel: "Magic Action",
			buttonLabel: "Create Item",
			operation: "tinkersMagic",
			disabled: !options.tinkersMagic.available || !actionAvailable,
			title: !actionAvailable ? "Your Action has already been used this turn." : options.tinkersMagic.unavailableReason,
		}];
		if (options.classLevel >= 6) {
			rows.push(
				{
					name: "Charge Magic Item",
					description: "Spend one level 1+ spell slot; restore exactly that slot level in charges.",
					actionKind: "bonus",
					actionLabel: "Bonus Action",
					buttonLabel: "Charge",
					operation: "charge",
					disabled: !chargedTargets.length || !hasChargeSlot || !bonusAvailable,
					title: !bonusAvailable
						? "Your Bonus Action has already been used this turn."
						: !chargedTargets.length
							? "No replicated charged item is missing charges."
							: !hasChargeSlot
								? "No level 1 or higher spell slot is available."
								: null,
				},
				{
					name: "Drain Magic Item",
					description: options.magicItemTinker.drainAvailable ? "Destroy a replicated item to gain a temporary spell slot." : "Used until your next Long Rest.",
					actionKind: "bonus",
					actionLabel: "Bonus Action",
					buttonLabel: "Drain",
					operation: "drain",
					disabled: !options.magicItemTinker.drainAvailable || !drainTargets.length || !bonusAvailable,
					title: !bonusAvailable
						? "Your Bonus Action has already been used this turn."
						: !options.magicItemTinker.drainAvailable
							? "Drain Magic Item has already been used since your last Long Rest."
							: !drainTargets.length
								? "No Common, Uncommon, or Rare replicated item is available."
								: null,
				},
				{
					name: "Transmute Magic Item",
					description: options.magicItemTinker.transmuteAvailable ? "Replace a replicated item from another known plan." : "Used until your next Long Rest.",
					actionKind: "action",
					actionLabel: "Magic Action",
					buttonLabel: "Transmute",
					operation: "transmute",
					disabled: !options.magicItemTinker.transmuteAvailable
						|| !options.magicItemTinker.replicateItems.length
						|| knownPlanCount < 2
						|| !actionAvailable,
					title: !actionAvailable
						? "Your Action has already been used this turn."
						: !options.magicItemTinker.transmuteAvailable
							? "Transmute Magic Item has already been used since your last Long Rest."
							: knownPlanCount < 2
								? "Learn another Replicate Magic Item plan before transmuting."
								: null,
				},
			);
		}

		for (const rowData of rows) {
			const row = e_({outer: `
				<div class="charsheet__combat-action-item charsheet__combat-action-item--efa-tinker">
					<div class="charsheet__combat-action-header">
						<span class="glyphicon glyphicon-wrench charsheet__combat-action-icon" aria-hidden="true"></span>
						<span class="charsheet__combat-action-name">${rowData.name}</span>
						<span class="badge badge-secondary">Artificer</span>
						${csCombatActionChip(rowData.actionKind, {labelOverride: rowData.actionLabel})}
						<span class="ve-small ve-muted">${rowData.description}</span>
					</div>
				</div>
			`});
			const button = e_({tag: "button", clazz: "ve-btn ve-btn-xs ve-btn-primary"});
			button.type = "button";
			button.textContent = rowData.buttonLabel;
			button.disabled = rowData.disabled;
			if (rowData.title) button.title = rowData.title;
			button.addEventListener("click", () => this._page?._inventory?.pShowEfaArtificerTinker?.({operation: rowData.operation}));
			row.append(button);
			container.append(row);
		}
		return rows.length;
	}

	renderCombatActions () {
		const container = document.getElementById("charsheet-combat-actions");
		const section = document.getElementById("charsheet-combat-actions-section");
		if (!container) return;

		const features = this._state.getFeatures();

		// Share the lazy scan only while filtering. Card availability and clicks read live state.
		let entries;
		const combatActions = features.filter(f => {
			const nameLower = f.name?.toLowerCase() || "";
			if (this._state.isFeatureActiveForCurrentForm?.(f) === false) return false;

			// (R22 #4) Features with a dedicated panel (Interdiction: Baleful Interdict /
			// Charm Enemy / boons) or passive "<X> Improvement" riders must not also appear
			// in the generic "Abilities" list — they have a canonical home elsewhere.
			if (CharacterSheetState.isHiddenFromGenericAbilitySurfaces(f, features)) return false;

			// Fighter action features own their dedicated Combat-tab section
			// (renderCombatFighter); skip them here so they don't double-render in
			// "Abilities". This must run BEFORE the combat/reaction override short-circuit
			// below (Second Wind / Action Surge are classified "combat") and also covers the
			// "passive" riders (Tactical Mind / Stamina Enthusiast) that fall through to the
			// heuristics.
			if (CharacterSheetCombat.FIGHTER_OWNED_COMBAT_FEATURES.includes(nameLower)) return false;

			// (R37 #5) Pure TOGGLE active-states (Bladesong, Rage, Wild Shape, combat stances)
			// belong EXCLUSIVELY to the Active-States panel, where they are flipped on/off and
			// their resource/uses are tracked. They must not ALSO appear in the generic
			// "Abilities" list — Bladesong was double-surfaced because it carries a bonus-action
			// + limited uses, satisfying the action-economy heuristic below. Explicitly
			// classified abilities / combat / reaction overrides are NOT toggles
			// (detectActivatableFeature returns isToggle:false for them via the classification
			// override branch, which runs BEFORE the ACTIVE_STATE_TYPES toggle loop), so the
			// early-return paths below are unaffected.
			if (CharacterSheetState.detectActivatableFeature(f)?.isToggle) return false;

			// Features explicitly classified as combat actions or reactions via overrides
			// are always included regardless of other heuristics
			const classificationOverride = CharacterSheetState.FEATURE_CLASSIFICATION_OVERRIDES?.[nameLower];
			if (classificationOverride === "combat" || classificationOverride === "reaction") return true;

			// (S1) Features the sheet classifies as activatable ABILITIES (Healing Hands,
			// War God's Blessing, Guided Strike, Forked Tongue, Purge Toxins, …) must ALSO
			// surface in this generic "Abilities" list. The legacy heuristic below keys off a
			// fragile hardcoded `combatKeywords` roster plus action-economy phrasing, so genuine
			// one-shot abilities whose name isn't hardcoded (Purge Toxins, Guided Strike, Forked
			// Tongue) were silently dropped. Key off the REAL classification instead: an
			// "ability" override, or a resolved limited-use / interdict-boon activatable entry
			// (_getActivatableAbilityForFeature). The panel-hidden (Interdiction-managed /
			// redundant-improvement) and Fighter-owned exclusions already ran above, and combat
			// methods / metamagic are re-checked here, so this surfaces abilities by genuine
			// classification without flooding the list with passive features.
			const isClassifiedAbility = classificationOverride === "ability"
				|| !!this._page?._getActivatableAbilityForFeature?.(f, entries ??= this._state.getActivatableFeatures?.());
			if (isClassifiedAbility) {
				if (CharacterSheetClassUtils.isCombatMethod(f)) return false;
				if (f.optionalFeatureTypes?.includes("MM")) return false;
				return true;
			}

			// Get description - render entries as fallback if description missing
			let desc = f.description;
			if (!desc && f.entries) {
				try {
					desc = Renderer.get().render({entries: f.entries});
				} catch (e) {
					desc = "";
				}
			}
			if (!desc) return false;
			// Strip HTML tags so rendered {@variantrule Bonus Action|XPHB} etc. don't break regex matching
			desc = desc.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

			// Skip combat methods (they have their own section)
			if (CharacterSheetClassUtils.isCombatMethod(f)) return false;

			// Skip metamagic features (managed via metamagic dashboard)
			if (f.optionalFeatureTypes?.includes("MM")) return false;

			// Exclude non-combat features explicitly
			const excludePatterns = [
				"suggested characteristics",
				"personality trait",
				"ideal",
				"bond",
				"flaw",
				"equipment",
				"tool proficiency",
				"skill proficiency",
				"languages",
				"starting equipment",
				"proficiencies",
				"background feature",
				"feature:",
				"you gain proficiency",
				"you are proficient",
				"you have proficiency",
				"you can speak",
				"you can read",
				"darkvision",
				"creature type",
				"size",
				"speed",
				"ability score",
			];
			if (excludePatterns.some(pattern => nameLower.includes(pattern) || (desc.includes(pattern) && !desc.includes("action")))) {
				// Only exclude if there's no action economy
				if (!/\b(bonus action|as an action|use your action|as a reaction)\b/i.test(desc)) {
					return false;
				}
			}

			// Must have actual action economy to be considered a combat action
			// More strict: require specific action phrasing, not just "you can use"
			const hasActionEconomy = /\b(as a bonus action|bonus action to|as an action|use your action|take the \w+ action|take a bonus action|take a reaction|take an action|as a reaction|use your reaction)\b/i.test(desc);

			// Check for combat-specific keywords in NAME (not description, too broad)
			const combatKeywords = [
				"aggressive", "charge", "ram", "breath weapon", "relentless",
				"fury of the small", "savage attacks", "hellish rebuke", "healing hands",
				"celestial revelation", "infernal legacy", "fey step", "misty step",
				"stone's endurance", "lucky",
				"fighting spirit", "cunning action", "uncanny dodge",
				"tantalizing shivers", // Belly Dancer (TGTT Rogue)
				"patient defense", "step of the wind",
				"flurry of blows", "stunning strike", "deflect missiles", "deflect attacks", "slow fall",
				"hand of healing", "hand of harm", "hand of ultimate mercy",
				"wild shape", "channel divinity", "divine smite", "lay on hands",
				"hex", "hexblade's curse",
				"rage", "reckless attack",
				"bardic inspiration",
				"arcane recovery",
				"tireless",
			];

			const hasCombatKeyword = combatKeywords.some(kw => nameLower.includes(kw));

			// Include if:
			// 1. Has explicit action economy AND (has uses OR combat keyword in name), OR
			// 2. Has combat keyword in name AND has uses
			const hasLimitedUses = f.uses && f.uses.max > 0;

			return (hasActionEconomy && (hasLimitedUses || hasCombatKeyword))
				|| (hasCombatKeyword && (hasLimitedUses || hasActionEconomy));
		});

		// Sort: features with uses first, then by feature type, then by name
		combatActions.sort((a, b) => {
			const aHasUses = a.uses && a.uses.max > 0;
			const bHasUses = b.uses && b.uses.max > 0;
			if (aHasUses && !bHasUses) return -1;
			if (!aHasUses && bHasUses) return 1;

			const typeOrder = ["Species", "Subrace", "Class", "Background", "Other"];
			const aType = typeOrder.indexOf(a.featureType) !== -1 ? typeOrder.indexOf(a.featureType) : 999;
			const bType = typeOrder.indexOf(b.featureType) !== -1 ? typeOrder.indexOf(b.featureType) : 999;
			if (aType !== bType) return aType - bType;

			return (a.name || "").localeCompare(b.name || "");
		});

		// Get limited-use custom abilities
		const customAbilities = this._state.getCustomAbilities?.() || [];
		const limitedAbilities = customAbilities.filter(a => a.mode === "limited");
		const tinker = this._state.getEfaArtificerTinkerStatus?.();
		const hasEfaArtificerTinker = tinker?.classLevel >= 1;

		// Hide section if no combat actions or custom abilities
		if (!combatActions.length && !limitedAbilities.length && !hasEfaArtificerTinker) {
			section.style.display = "none";
			return;
		}

		section.style.display = "";
		container.innerHTML = "";
		this._renderEfaArtificerTinkerActions(container, tinker);

		// Render class/race/feat actions first
		for (const feature of combatActions) {
			// Enrich feature with parsed combat action effects if not already present
			if (!feature.combatActionEffects) {
				const desc = feature.description || "";
				const textClean = desc.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").toLowerCase();
				feature.combatActionEffects = CharacterSheetState._parseCombatActionEffects?.(textClean, desc) || null;
			}
			this._resolveCombatActionEffects(feature.combatActionEffects, feature);

			// Merge calculation-driven effects for features with pre-computed data
			const calc = this._state.getFeatureCalculations?.() || {};
			const nameLower = feature.name?.toLowerCase() || "";
			if (nameLower === "wall walk" && calc.wallWalkSpiderClimbEffects) {
				feature.combatActionEffects = {...(feature.combatActionEffects || {}), ...calc.wallWalkSpiderClimbEffects};
			}
			if (nameLower === "instant step" && calc.instantStepEffects) {
				feature.combatActionEffects = {...(feature.combatActionEffects || {}), ...calc.instantStepEffects};
			}
			if (nameLower === "tireless" && calc.tirelessEffects) {
				feature.combatActionEffects = {...(feature.combatActionEffects || {}), ...calc.tirelessEffects};
			}

			const actionEl = this._createCombatActionElement(feature);
			container.append(actionEl);
		}

		// Render limited-use custom abilities
		for (const ability of limitedAbilities) {
			const actionEl = this._createCustomAbilityElement(ability);
			container.append(actionEl);
		}
	}

	/**
	 * Resolve the character-dependent placeholders `_parseCombatActionEffects` cannot fill in.
	 *
	 * That parser is static (no character context), so features whose prose says
	 * "must make a Wisdom saving throw" without a literal DC, or "regains hit points equal to
	 * 1d6 + your Charisma modifier", come back with `dc: null` / a symbolic `abilityMod`. The
	 * action modal previously fell back to a hardcoded **DC 10** and dropped the ability
	 * modifier entirely, so e.g. Champion Challenge advertised the wrong DC and Turn the Tide
	 * offered no healing button at all.
	 *
	 * Mutates in place (the effects object is cached on the feature).
	 * @param {object|null} effects
	 * @returns {object|null} the same effects object
	 */
	_resolveCombatActionEffects (effects, feature = null) {
		const roll = effects?.rollDice;
		if (!roll) return effects;

		// A feature that forces a save without naming a DC uses the character's own save DC.
		if (roll.saveAbility && (roll.dc == null)) {
			const dc = this._state.getFeatureSaveDc?.(feature);
			if (Number.isFinite(dc) && dc > 0) roll.dc = dc;
		}

		// "+ your <ability> modifier" → a concrete number the dice roller understands.
		if (roll.abilityMod && !roll._abilityModResolved) {
			const mod = this._state.getAbilityMod?.(roll.abilityMod) ?? 0;
			if (mod) roll.formula = `${roll.formula}${mod > 0 ? "+" : "-"}${Math.abs(mod)}`;
			roll._abilityModResolved = true;
		}

		return effects;
	}

	/* ====================================================================
	   Action Economy overview (B9) — a read-only "what can I do this turn"
	   division that buckets the character's attacks, spells, features, and
	   custom abilities under Action / Bonus Action / Reaction headers.
	   This aggregates DIRECTLY from four independent sources; it deliberately
	   does NOT reuse the "Available to Activate" activatable filter (which
	   excludes combat/reaction-typed items) nor the renderCombatActions
	   suppression filter (which drops toggles like Bladesong that ARE part of
	   the action economy). It mutates no shared classifier — every read is
	   non-destructive.
	   ==================================================================== */

	/**
	 * Normalize an action-economy cost token to one of "action" | "bonus" |
	 * "reaction" | "free", or null when it carries no turn-economy meaning.
	 * @param {*} value e.g. "bonus", "1 bonus action", "reaction", "action".
	 * @returns {("action"|"bonus"|"reaction"|"free"|null)}
	 */
	_normalizeActionType (value) {
		const s = String(value == null ? "" : value).toLowerCase();
		if (!s) return null;
		if (s.includes("bonus")) return "bonus";
		if (s.includes("reaction")) return "reaction";
		if (s.includes("free") || s.includes("no action")) return "free";
		if (s.includes("action")) return "action";
		return null;
	}

	/**
	 * Bucket a spell's stored casting-time string (e.g. "1 action", "1 bonus",
	 * "1 reaction") to an action-economy cost. Longer-than-turn casts
	 * (minute / hour / round / ritual-only) return null — they are not part of
	 * turn action economy and are excluded from the overview.
	 * @param {*} castingTime
	 * @returns {("action"|"bonus"|"reaction"|null)}
	 */
	_bucketSpellCastingTime (castingTime) {
		const t = this._normalizeActionType(castingTime);
		return t === "action" || t === "bonus" || t === "reaction" ? t : null;
	}

	/**
	 * Curated universal combat actions shown for each rules edition.
	 */
	static get ACTION_ECONOMY_STANDARD_ACTION_NAMES_BY_EDITION () {
		return {
			classic: [
				"Attack",
				"Dash",
				"Disengage",
				"Dodge",
				"Grapple",
				"Help",
				"Hide",
				"Ready",
				"Search",
				"Shove",
				"Two-Weapon Fighting",
				"Use an Object",
				"Opportunity Attack",
			],
			one: [
				"Attack",
				"Dash",
				"Disengage",
				"Dodge",
				"Help",
				"Hide",
				"Influence",
				"Ready",
				"Search",
				"Study",
				"Two-Weapon Fighting",
				"Unarmed Strike",
				"Utilize",
				"Opportunity Attack",
			],
		};
	}

	static get ACTION_ECONOMY_OPTIONAL_ACTION_NAMES () {
		return ["Disarm", "Overrun", "Tumble"];
	}

	static get ACTION_ECONOMY_TGTT_ACTION_NAMES () {
		return ["Strangle", "Disruptive Strike"];
	}

	static get ACTION_ECONOMY_FEATURE_PROMOTIONS () {
		return [{
			featureName: "cunning action",
			targetType: "bonus",
			actionNames: ["Dash", "Disengage", "Hide"],
		}];
	}

	_getActionEconomyStartingClass () {
		const classes = this._state?.getClasses?.() || [];
		const chronologicalFirst = this._state?.getChronologicalFirstClass?.();
		return chronologicalFirst
			? classes.find(cls => cls?.name === chronologicalFirst.name && cls?.source === chronologicalFirst.source) || chronologicalFirst
			: classes.find(cls => cls?.isStartingClass) || classes[0] || null;
	}

	/**
	 * Action-economy rules are modern by default. This intentionally does not
	 * broaden CharacterSheetClassUtils.is2024Source, whose exact matching is
	 * relied on by unrelated systems such as Illrigger epic-boon handling.
	 * @param {*} cls
	 * @returns {boolean}
	 */
	_is2024ActionEconomyClass (cls) {
		if (!cls) return true;
		const edition = String(cls.edition || "").toLowerCase();
		if (edition === "classic") return false;
		if (edition === "one") return true;

		const source = String(cls.source || "").trim();
		const sourceUpper = source.toUpperCase();
		if (sourceUpper.includes("2014")) return false;
		if (sourceUpper.includes("2024")) return true;
		if (sourceUpper === "TGTT" || sourceUpper.startsWith("TGTT-")) return true;
		if (sourceUpper === String(Parser.SRC_PHB || "PHB").toUpperCase()) return false;
		if (globalThis.SourceUtil?.isClassicSource?.(source)) return false;
		return true;
	}

	/**
	 * Resolve whether the character uses the 2024/TGTT standard-action rules.
	 * The chronological starting class is authoritative for mixed-edition
	 * multiclass characters. Legacy saves fall back to their marked or first
	 * stored class; classless sheets use the current 2024 rules.
	 * @returns {boolean}
	 */
	_is2024ActionEconomy () {
		return this._is2024ActionEconomyClass(this._getActionEconomyStartingClass());
	}

	_isTgttActionEconomy () {
		const startingClass = this._getActionEconomyStartingClass();
		if (!this._is2024ActionEconomyClass(startingClass)) return false;
		const source = String(startingClass?.source || "").toUpperCase();
		return source === "TGTT" || source.startsWith("TGTT-");
	}

	/**
	 * Resolve one canonical entity for each standard action in the character's
	 * rules edition. Missing catalog entries are skipped rather than replaced
	 * with an action from the other edition.
	 * @returns {Array<object>}
	 */
	_getStandardActionEconomyEntities () {
		const is2024 = this._is2024ActionEconomy();
		const names = CharacterSheetCombat.ACTION_ECONOMY_STANDARD_ACTION_NAMES_BY_EDITION[is2024 ? "one" : "classic"];
		const actions = this._page?._actionsData || [];
		const sourcePreferences = is2024
			? [Parser.SRC_TGTT || "TGTT", Parser.SRC_XPHB, Parser.SRC_PHB]
			: [Parser.SRC_PHB];
		const resolve = (name, sources, meta = {}) => {
			if (name === "Unarmed Strike" && is2024) {
				return {
					name,
					source: Parser.SRC_XPHB,
					time: [{number: 1, unit: "action"}],
					_actionEconomyHoverPage: UrlUtil.PG_VARIANTRULES,
					_actionEconomySubtitle: "Damage · Grapple · Shove",
					...meta,
				};
			}
			const action = sources
				.map(source => actions.find(it => it?.name === name && it?.source === source))
				.find(Boolean);
			return action ? {...action, ...meta} : null;
		};

		const resolved = [
			...names.map(name => resolve(name, sourcePreferences, {_actionEconomyCategory: "core"})),
			...CharacterSheetCombat.ACTION_ECONOMY_OPTIONAL_ACTION_NAMES
				.map(name => resolve(name, [Parser.SRC_DMG || "DMG"], {
					_actionEconomyCategory: "optional",
					_actionEconomySubtitle: "DMG optional",
				})),
			...(this._isTgttActionEconomy()
				? CharacterSheetCombat.ACTION_ECONOMY_TGTT_ACTION_NAMES.map(name => resolve(name, [Parser.SRC_TGTT || "TGTT"], {
					_actionEconomyCategory: "tgtt",
					_actionEconomySubtitle: "TGTT rule",
				}))
				: []),
		];
		const seen = new Set();
		return resolved
			.filter(action => {
				if (!action) return false;
				const key = action.name.toLowerCase();
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			});
	}

	/**
	 * Read an action entity's structured time entries into supported economy
	 * buckets. String-form "Varies"/"Free" entries and unknown units are ignored.
	 * @param {*} action
	 * @returns {Array<"action"|"bonus"|"reaction">}
	 */
	_getStandardActionTypes (action) {
		const out = [];
		for (const time of action?.time || []) {
			if (!time || typeof time !== "object") continue;
			const type = this._normalizeActionType(time.unit);
			if (!["action", "bonus", "reaction"].includes(type) || out.includes(type)) continue;
			out.push(type);
		}
		return out;
	}

	_applyActionEconomyFeaturePromotions (buckets, standardEntries) {
		for (const promotion of CharacterSheetCombat.ACTION_ECONOMY_FEATURE_PROMOTIONS) {
			const parent = buckets[promotion.targetType]
				.find(entry => entry.kind === "feature" && entry.name?.toLowerCase() === promotion.featureName);
			if (!parent || parent.children?.length) continue;

			const children = promotion.actionNames
				.map(actionName => standardEntries.find(entry => entry.name === actionName && entry.actionType === "action"))
				.filter(Boolean)
				.map(entry => ({
					...entry,
					id: `${parent.id}:promoted:${entry.id}`,
					actionType: promotion.targetType,
					kindLabel: `Bonus Action granted by ${parent.name}`,
					subtitle: `Bonus Action · via ${parent.name}`,
					parentId: parent.id,
					relation: "promoted-action",
					promotedFrom: entry.actionType,
				}));
			if (children.length) parent.children = children;
		}
	}

	/**
	 * Positive relevance test: does this feature genuinely carry turn action
	 * economy (so it belongs in the overview)? This is the INVERSE intent of
	 * the renderCombatActions suppression filter — here toggles (Bladesong),
	 * reaction/combat overrides, and resolved activatable abilities all count,
	 * while passive traits (Darkvision, ability bumps) do not. Read-only.
	 * @param {*} feature
	 * @param {function} [getEntries] Resolve abilities only if classification needs them.
	 * @returns {boolean}
	 */
	_isActionEconomyFeature (feature, getEntries) {
		if (!feature) return false;
		const nameLower = feature.name?.toLowerCase() || "";

		// Metamagic modifies spells rather than costing an independent action;
		// it has its own dashboard and is excluded from the economy overview.
		if (feature.optionalFeatureTypes?.includes("MM")) return false;

		// Explicit classification wins.
		const override = CharacterSheetState.FEATURE_CLASSIFICATION_OVERRIDES?.[nameLower];
		if (override === "combat" || override === "reaction" || override === "ability") return true;

		// Toggles (Bladesong, stances) and other activatable features carry a
		// real activation cost. detectActivatableFeature returns null for pure
		// passives.
		try {
			if (CharacterSheetState.detectActivatableFeature?.(feature)) return true;
		} catch (e) { /* defensive: never let classification abort aggregation */ }

		// Resolved limited-use / boon abilities (Guided Strike, Purge Toxins, …).
		if (this._page?._getActivatableAbilityForFeature?.(feature, getEntries?.())) return true;

		// Fall back to explicit action-economy phrasing in the feature text.
		const text = this._resolveFeatureText(feature);
		return /\b(as an? action|as a bonus action|bonus action to|take a bonus action|use your action|take an action|as a reaction|use your reaction|take a reaction)\b/i.test(text);
	}

	/**
	 * Resolve a feature's descriptive text, preferring `description` and falling
	 * back to rendered `entries`, stripped of markup and lower-cased. Shared by
	 * relevance + classification so the two never disagree on entries-only
	 * features.
	 * @param {*} feature
	 * @returns {string}
	 */
	_resolveFeatureText (feature) {
		let text = feature?.description;
		if (!text && feature?.entries) {
			try { text = Renderer.get().render({entries: feature.entries}); } catch (e) { text = ""; }
		}
		return String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
	}

	/**
	 * Classify a feature's action-economy cost. Honors an explicit reaction
	 * override, then reads the resolved text (description OR entries) so a
	 * reaction/bonus feature whose economy lives in `entries` is not silently
	 * defaulted to Action.
	 * @param {*} feature
	 * @returns {("action"|"bonus"|"reaction"|"free")}
	 */
	_classifyFeatureActionType (feature) {
		const nameLower = feature?.name?.toLowerCase() || "";
		if (CharacterSheetState.FEATURE_CLASSIFICATION_OVERRIDES?.[nameLower] === "reaction") return "reaction";

		// A psionic power states its cost in a `Manifestation Time` header, which the
		// psionics parser already lifts into `meta.actionType`. Reading it beats the text
		// scan below, which sees the power's whole BODY and mistakes an effect that
		// mentions a reaction for a power that costs one — 17 of the 103 `TalPsi` powers
		// classify wrongly that way (CS-BUG-165).
		const psionic = this._classifyPsionicPowerActionType(feature);
		if (psionic) return psionic;

		const text = this._resolveFeatureText(feature);
		if (/bonus action/.test(text)) return "bonus";
		if (/reaction/.test(text)) return "reaction";
		if (/no action required|\bfree action\b/.test(text)) return "free";
		return "action";
	}

	/**
	 * The action-economy bucket for a psionic power, read from its parsed manifestation
	 * time rather than guessed from its prose.
	 *
	 * Returns `"long"` for a power that takes a minute or more to manifest. That is not an
	 * action-economy bucket at all, and the caller drops it: a 10-minute ritual has no
	 * business in a panel captioned "everything you can do this turn".
	 *
	 * @param {*} feature
	 * @returns {string|null} null when the feature is not a psionic power
	 */
	_classifyPsionicPowerActionType (feature) {
		if (!CharacterSheetState.isPsionicPowerFeature?.(feature)) return null;
		const power = this._state.getKnownPower?.(`${feature.name}|${feature.source || ""}`);
		const actionType = power?.meta?.actionType;
		if (!actionType) return null;
		return actionType === "long" ? "long" : actionType;
	}

	/**
	 * Aggregate every turn-usable option the character has into action-economy
	 * buckets. Pure and read-only: no state is mutated and no shared classifier
	 * is touched. Returns `{action, bonus, reaction}`, each an array of
	 * normalized entries `{kind, id, name, source, subtitle, actionType, entity}`.
	 * `kind` ∈ "action" | "attack" | "spell" | "feature" | "custom" | "item".
	 * @returns {{action: Array<object>, bonus: Array<object>, reaction: Array<object>}}
	 */
	getCombatActionEconomy () {
		const buckets = {action: [], bonus: [], reaction: []};
		const push = (type, entry) => { if (buckets[type]) buckets[type].push(entry); };

		// (1) Attacks — configured + equipped weapons + temporary + active-state.
		// Weapon attacks default to Action; honor any explicit `actionType`
		// (active-state form attacks can be bonus actions).
		const seenAttackNames = new Set();
		const addAttack = (atk, fallbackType) => {
			if (!atk) return;
			const type = this._normalizeActionType(atk.actionType) || fallbackType;
			if (type !== "action" && type !== "bonus" && type !== "reaction") return;
			const damage = atk.damage ? `${atk.damage}${atk.damageType ? ` ${atk.damageType}` : ""}` : "";
			push(type, {
				kind: "attack",
				id: atk.id || atk.name,
				name: atk.name || "Attack",
				source: atk.sourceState || "",
				subtitle: damage || (atk.isSpell ? "Spell attack" : "Weapon attack"),
				actionType: type,
				entity: atk,
			});
		};

		const configured = this._state.getAttacks?.() || [];
		for (const atk of configured) {
			seenAttackNames.add((atk.name || "").toLowerCase());
			addAttack(atk, "action");
		}
		// Equipped weapons not already configured — name-only (no damage-math
		// duplication; the Attacks panel remains the authority on numbers).
		const items = this._state.getItems?.() || [];
		for (const weapon of items.filter(i => i.weapon
			&& i.equipped
			&& (this._state.isItemAttackAvailable?.(i) ?? true))) {
			const key = (weapon.name || "").toLowerCase();
			if (seenAttackNames.has(key)) continue;
			seenAttackNames.add(key);
			addAttack({name: weapon.name, damage: this._state.getWeaponDamageDie(weapon), damageType: weapon.dmgType || weapon.damageType}, "action");
		}
		for (const ta of (this._state.getTemporaryAttacks?.() || [])) addAttack(ta, "action");
		for (const asa of (this._state.getActiveStateAttacks?.() || [])) addAttack(asa, "action");

		// (2) Spells — cantrips + prepared leveled, bucketed by casting time.
		// A spell can appear more than once in the list (granted by several
		// sources, or as both its 2014 and 2024 edition); collapse by name so the
		// overview shows one row per affordance — a player casts "Guidance" once
		// regardless of which edition entry backs it.
		const spells = this._state.getSpells?.() || [];
		const seenSpellKeys = new Set();
		for (const spell of spells) {
			if (spell.level !== 0 && !spell.prepared) continue;
			const type = this._bucketSpellCastingTime(spell.castingTime);
			if (!type) continue;
			const spellKey = (spell.name || "").toLowerCase();
			if (seenSpellKeys.has(spellKey)) continue;
			seenSpellKeys.add(spellKey);
			push(type, {
				kind: "spell",
				id: spell.id || `${spell.name}|${spell.source}`,
				name: spell.name,
				source: spell.source || "",
				subtitle: spell.level === 0 ? "Cantrip" : `Level ${spell.level}`,
				actionType: type,
				entity: spell,
			});
		}

		// (3) Features — positive relevance test, then classify.
		const features = this._state.getFeatures?.() || [];
		let entries;
		const getEntries = () => entries ??= this._state.getActivatableFeatures?.();
		for (const feature of features) {
			if (this._state.isFeatureActiveForCurrentForm?.(feature) === false) continue;
			if (!this._isActionEconomyFeature(feature, getEntries)) continue;
			const type = this._classifyFeatureActionType(feature);
			// "free" costs no action; "long" takes a minute or more. Neither belongs in a
			// panel that answers "what can I do this turn".
			if (type === "free" || type === "long") continue;
			const psionic = CharacterSheetState.isPsionicPowerFeature?.(feature)
				? this._state.getKnownPower?.(`${feature.name}|${feature.source || ""}`)
				: null;
			push(type, {
				kind: psionic ? "power" : "feature",
				id: feature.id || feature.name,
				name: feature.name,
				source: psionic ? "Power" : (feature.featureType || feature.source || ""),
				subtitle: psionic ? this._psionicEconomySubtitle(psionic) : this._featureEconomySubtitle(feature),
				subtitleTitle: psionic ? this._psionicEconomyTitle(psionic) : null,
				flag: psionic?.concentrates ? {glyph: "⏳", label: "Concentration"} : null,
				actionType: type,
				entity: feature,
				// The feature carries no `modes`, and a power's rules text lives there, so the
				// hover needs the projected power rather than the feature it was learned as.
				psionic,
			});
		}

		// (4) Custom abilities — bucket by declared activation action.
		const customAbilities = this._state.getCustomAbilities?.() || [];
		for (const ability of customAbilities) {
			const type = this._normalizeActionType(ability.activationAction);
			if (type !== "action" && type !== "bonus" && type !== "reaction") continue;
			push(type, {
				kind: "custom",
				id: ability.id || ability.name,
				name: ability.name,
				source: "",
				subtitle: ability.mode === "limited" ? "Limited use" : "At will",
				actionType: type,
				entity: ability,
			});
		}

		// (5) Magic-item powers — normalized by state from attached spells and named powers.
		for (const power of this._state.getItemPowers?.({activeOnly: true}) || []) {
			const type = this._normalizeActionType(power.actionType);
			if (type !== "action" && type !== "bonus" && type !== "reaction") continue;
			const cost = power.chargesCost
				? `${power.chargesCost} charge${power.chargesCost === 1 ? "" : "s"} · ${power.chargesCurrent}/${power.chargesMax}`
				: power.itemName;
			push(type, {
				kind: "item",
				id: `${power.itemId}:${power.id}`,
				name: power.name,
				source: power.itemSource || "",
				subtitle: cost,
				actionType: type,
				entity: power,
			});
		}

		// (6) Feature rules which replace a normal action cost.
		for (const override of this._state.getActionEconomyOverrides?.() || []) {
			const type = this._normalizeActionType(override.cost);
			if (!["action", "bonus", "reaction"].includes(type)) continue;
			push(type, {
				kind: "feature",
				id: `override:${override.activity}:${override.source}`,
				name: override.activity,
				source: override.source,
				subtitle: override.targets ? `${override.source} · up to ${override.targets} targets` : override.source,
				actionType: type,
				entity: {name: override.activity, description: `${override.source}: use this as a ${type} action instead of ${override.normalCost || "its normal cost"}.`},
			});
		}

		// (7) Standard actions — append universal rules options after the
		// character-specific affordances already collected above.
		const standardEntries = [];
		for (const action of this._getStandardActionEconomyEntities()) {
			for (const type of this._getStandardActionTypes(action)) {
				const entry = {
					kind: "action",
					id: `${action.name}|${action.source}`,
					name: action.name,
					source: action.source,
					subtitle: action._actionEconomySubtitle || "Standard action",
					actionType: type,
					entity: action,
					rulesCategory: action._actionEconomyCategory || "core",
				};
				standardEntries.push(entry);
				push(type, entry);
			}
		}
		this._applyActionEconomyFeaturePromotions(buckets, standardEntries);

		return buckets;
	}

	/**
	 * Short trailing descriptor for a feature economy entry — its remaining
	 * uses when limited, else its feature category.
	 * @param {*} feature
	 * @returns {string}
	 */
	/**
	 * The one line a Talent needs beside a power mid-turn: what it costs them.
	 *
	 * A power has no `uses`, so the generic subtitle fell through to `featureType` and
	 * leaked the internal code `PsiPH`. What actually decides the choice is the order (and
	 * therefore the strain a failed manifestation charges), the discipline, and whether it
	 * will tie up concentration.
	 *
	 * @param {*} power a `getKnownPowers()` projection entry
	 * @returns {string}
	 */
	/**
	 * The Action Economy answers "what can I do this turn", in a column barely 250px wide
	 * next to a name that must stay legible. So the subtitle carries only what bears on the
	 * decision, as densely as it can be said honestly:
	 *
	 * - **order and strain** — `2nd · 2 strain`. By rule these are the same number, but both
	 *   are load-bearing: the order gates what you may manifest, the strain is the price.
	 *   Spelling it "2nd-order · 2 strain on a failure" is the same two facts in 2.5× the
	 *   width, and at this column size it truncated to "2nd-order · …" — strictly less
	 *   information than the short form fits whole.
	 * - **concentration** — not here at all, but as a separate `⏳` flag element, so that a
	 *   long name truncates the order/strain text and never the flag. Whether a power ties
	 *   up concentration is the one fact that can invalidate the whole plan.
	 * - **discipline** — dropped. Taxonomy, not turn planning; it is on the hover card and
	 *   the Powers tab, and it was the longest segment.
	 *
	 * The unabbreviated wording, including "if the manifestation test fails", lives on the
	 * row's `title` via `_psionicEconomyTitle`.
	 */
	_psionicEconomySubtitle (power) {
		if (!power) return "";
		return power.isFirstOrder
			? "at will"
			: `${CharacterSheetState._ordinalOrder(power.order)} · ${power.order} strain`;
	}

	/** The unabbreviated form, for the row's `title` — nothing is lost to the ellipsis. */
	_psionicEconomyTitle (power) {
		if (!power) return "";
		return [
			power.isFirstOrder
				? "At will — no test, no strain"
				: `${CharacterSheetState._ordinalOrder(power.order)}-order — costs ${power.order} strain if the manifestation test fails`,
			power.disciplineLabel,
			power.concentrates ? "Concentration" : null,
		].filter(Boolean).join(" · ");
	}

	_featureEconomySubtitle (feature) {
		if (feature?.uses && feature.uses.max > 0) {
			const cur = feature.uses.current ?? feature.uses.max;
			return `${cur}/${feature.uses.max} uses`;
		}
		if (globalThis.CharacterSheetClassUtils?.isCombatMethod?.(feature)) {
			return feature.staminaCost ? `Combat Method · ${feature.staminaCost} stamina` : "Combat Method";
		}
		return feature?.featureType || "";
	}

	/**
	 * Metadata for the Action Economy overview kinds — one dot glyph + label per
	 * source so a reader can tell an attack from a spell at a glance without the
	 * cost chip carrying the whole load.
	 */
	/**
	 * Entity kinds that collapse into a single disclosure in the **Action** column.
	 *
	 * These are the kinds a character accumulates dozens of and reads as a set rather than
	 * one at a time. Bonus-action and reaction entries of the same kind are deliberately
	 * absent: there are few of them and forgetting one is the actual failure mode.
	 */
	static ACTION_ECONOMY_COLLAPSIBLE_KINDS = Object.freeze([
		{kind: "spell", label: "Spells", labelOne: "spell"},
		{kind: "power", label: "Powers", labelOne: "power"},
	]);

	static get ACTION_ECONOMY_KIND_META () {
		return {
			action: {label: "Standard action", glyph: "●"},
			attack: {label: "Attack", glyph: "⚔"},
			spell: {label: "Spell", glyph: "✦"},
			feature: {label: "Feature", glyph: "★"},
			power: {label: "Psionic power", glyph: "🧠"},
			custom: {label: "Custom", glyph: "✨"},
			item: {label: "Item", glyph: "◆"},
		};
	}

	/**
	 * Build the rules-hover name for one economy row. Catalog-backed entities
	 * use the sheet's canonical link helper; local-only abilities use their own
	 * stored rules text so they remain informative without a dead data-page key.
	 * @param {*} entry
	 * @returns {string}
	 */
	_getActionEconomyNameHtml (entry) {
		const safeName = CharacterSheetClassUtils.escapeHtml(entry?.name || "");
		try {
			switch (entry?.kind) {
				case "action": {
					const action = entry.entity || {};
					if (action._actionEconomyHoverPage) {
						return this._page?.getHoverLink?.(action._actionEconomyHoverPage, entry.name, entry.source, null, safeName) || safeName;
					}
					if (entry.name === "Utilize" && action._actionEconomySupplementalRules?.length && action.entries?.length) {
						const supplementalEntries = action._actionEconomySupplementalRules.map(rule => ({
							type: "entries",
							name: rule.name,
							entries: rule.entries,
						}));
						return CharacterSheetClassUtils.buildInlineEntriesHoverLink(
							entry.name,
							entry.name,
							[...action.entries, ...supplementalEntries],
						) || safeName;
					}
					return this._page?.getHoverLink?.(UrlUtil.PG_ACTIONS, entry.name, entry.source, null, safeName) || safeName;
				}
				case "attack": {
					const attackAction = this._getStandardActionEconomyEntities().find(action => action.name === "Attack");
					if (!attackAction) return safeName;
					const hash = UrlUtil.encodeForHash([attackAction.name, attackAction.source].join(HASH_LIST_SEP));
					return this._page?.getHoverLink?.(UrlUtil.PG_ACTIONS, attackAction.name, attackAction.source, hash, safeName) || safeName;
				}
				case "spell":
					return this._page?.getHoverLink?.(UrlUtil.PG_SPELLS, entry.name, entry.source, null, safeName) || safeName;
				case "power":
					return CharacterSheetClassUtils.getPsionicPowerHoverLink(entry.psionic || entry.entity, this._page) || safeName;
				case "feature":
					return this._page?._getFeatureHoverLink?.(entry.entity) || safeName;
				case "item": {
					const power = entry.entity || {};
					return this._page?.getHoverLink?.(UrlUtil.PG_ITEMS, power.itemName, power.itemSource, null, safeName) || safeName;
				}
				case "custom": {
					const ability = entry.entity || {};
					const entries = ability.entries?.length
						? ability.entries
						: [ability.description || entry.subtitle || "Custom ability."];
					return CharacterSheetClassUtils.buildInlineEntriesHoverLink(entry.name, entry.name, entries) || safeName;
				}
				default: return safeName;
			}
		} catch (e) {
			// eslint-disable-next-line no-console
			console.warn("[Combat] Error building action-economy hover:", e);
			return safeName;
		}
	}

	/**
	 * Render the Action Economy overview (B9): the character's attacks, spells,
	 * features and custom abilities grouped under Action / Bonus Action /
	 * Reaction. Read-only; the existing Attacks / Combat Spells / Abilities
	 * panels stay the interactive roll/cast surfaces.
	 */
	renderCombatActionEconomy () {
		const section = document.getElementById("charsheet-combat-action-economy-section");
		const container = document.getElementById("charsheet-combat-action-economy");
		if (!container) return;

		const buckets = this.getCombatActionEconomy();
		const total = buckets.action.length + buckets.bonus.length + buckets.reaction.length;

		// Hide the whole panel when the character has nothing to show (matches
		// the sibling combat sections' empty behavior).
		if (!total) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}

		if (section) section.style.display = "";
		container.innerHTML = "";

		const movementOverrides = this._state.getMovementOverrides?.() || [];
		if (movementOverrides.length) {
			const movement = e_({tag: "div", clazz: "ve-small ve-muted mb-2"});
			movement.textContent = movementOverrides.map(override => {
				if (override.kind === "hostileSpacePermission") return `${override.source}: move through hostile creatures' spaces this turn`;
				if (override.costFeet != null) return `${override.source}: ${override.activity} costs ${override.costFeet} ft.`;
				return `${override.source}: ${override.activity}`;
			}).join(" · ");
			container.appendChild(movement);
		}

		const kindMeta = CharacterSheetCombat.ACTION_ECONOMY_KIND_META;
		const columns = [
			{key: "action", chip: "action"},
			{key: "bonus", chip: "bonus"},
			{key: "reaction", chip: "reaction"},
		];

		// One row builder shared by flat rows and the collapsed spell disclosure so
		// glyph + hover name + subtitle stay identical wherever a spell surfaces.
		const buildRow = (entry) => {
			const baseMeta = kindMeta[entry.kind] || {label: "", glyph: "•"};
			const meta = entry.kindLabel ? {...baseMeta, label: entry.kindLabel} : baseMeta;
			const categoryClass = entry.rulesCategory ? ` cs-combat-action-economy__item--${entry.rulesCategory}` : "";
			const row = e_({tag: "div", clazz: `cs-combat-action-economy__item cs-combat-action-economy__item--${entry.kind}${categoryClass}`});

			const badge = e_({tag: "span", clazz: "cs-combat-action-economy__kind"});
			badge.setAttribute("title", meta.label);
			badge.setAttribute("aria-label", meta.label);
			badge.textContent = meta.glyph;
			row.appendChild(badge);

			const name = e_({tag: "span", clazz: "cs-combat-action-economy__name"});
			name.innerHTML = this._getActionEconomyNameHtml(entry);
			row.appendChild(name);

			if (entry.subtitle) {
				const sub = e_({tag: "span", clazz: "cs-combat-action-economy__sub"});
				sub.textContent = entry.subtitle;
				// The subtitle is the element that truncates now, so the full wording lives
				// one hover away rather than being lost to the ellipsis.
				const full = entry.subtitleTitle || entry.subtitle;
				if (full) sub.setAttribute("title", full);
				row.appendChild(sub);
			}

			// A flag is a single bounded glyph, so it can be unshrinkable without risking
			// the crush that unshrinkable prose caused: it marks a fact that must survive
			// however narrow the column gets.
			if (entry.flag) {
				const flag = e_({tag: "span", clazz: "cs-combat-action-economy__flag"});
				flag.textContent = entry.flag.glyph;
				flag.setAttribute("title", entry.flag.label);
				flag.setAttribute("aria-label", entry.flag.label);
				row.appendChild(flag);
			}
			return row;
		};

		const buildEntry = (entry) => {
			const row = buildRow(entry);
			if (!entry.children?.length) return row;

			const family = e_({tag: "div", clazz: "cs-combat-action-economy__family"});
			family.setAttribute("role", "group");
			family.setAttribute("aria-label", `${entry.name} — Bonus Actions it grants`);
			family.appendChild(row);

			const children = e_({tag: "div", clazz: "cs-combat-action-economy__children"});
			children.setAttribute("role", "list");
			for (const child of entry.children) {
				const childRow = buildRow(child);
				childRow.setAttribute("role", "listitem");
				childRow.setAttribute("aria-label", `${child.name}, Bonus Action granted by ${entry.name}`);
				children.appendChild(childRow);
			}
			family.appendChild(children);
			return family;
		};

		for (const col of columns) {
			const entries = buckets[col.key];
			const visibleCount = entries.reduce((count, entry) => count + 1 + (entry.children?.length || 0), 0);
			const group = e_({tag: "div", clazz: "cs-combat-action-economy__group"});

			const header = e_({outer: `<div class="cs-combat-action-economy__head">${csCombatActionChip(col.chip)}<span class="cs-combat-action-economy__count">${visibleCount}</span></div>`});
			group.appendChild(header);

			const list = e_({tag: "div", clazz: "cs-combat-action-economy__list"});
			if (!entries.length) {
				const empty = e_({tag: "div", clazz: "cs-combat-action-economy__empty"});
				empty.textContent = "None";
				list.appendChild(empty);
			} else {
				// Action-cost spells and powers are numerous and unsurprising, so in the
				// Action column each kind collapses into one compact disclosure to keep the
				// panel from flooding; the rare, easy-to-forget Bonus/Reaction ones stay as
				// individual rows because those are the ones that drive turn planning.
				//
				// Driven by a list rather than a per-kind branch: a Talent knows up to 26
				// powers, exactly the flooding spells already had, and the next entity type
				// to hit the same wall should need a table entry and not a third copy of
				// this block.
				const collapsible = col.key === "action" ? CharacterSheetCombat.ACTION_ECONOMY_COLLAPSIBLE_KINDS : [];
				const collapsedKinds = collapsible.filter(it => entries.some(e => e.kind === it.kind));
				const collapsedSet = new Set(collapsedKinds.map(it => it.kind));

				for (const entry of entries.filter(e => !collapsedSet.has(e.kind))) list.appendChild(buildEntry(entry));

				for (const {kind, label, labelOne} of collapsedKinds) {
					const kindEntries = entries.filter(e => e.kind === kind);
					const meta = kindMeta[kind] || {label: "", glyph: "•"};

					const details = e_({tag: "details", clazz: "cs-combat-action-economy__spells"});
					const summary = e_({tag: "summary", clazz: "cs-combat-action-economy__spell-summary"});

					const badge = e_({tag: "span", clazz: "cs-combat-action-economy__kind"});
					badge.setAttribute("title", meta.label);
					badge.setAttribute("aria-label", meta.label);
					badge.textContent = meta.glyph;
					summary.appendChild(badge);

					summary.appendChild(e_({tag: "span", clazz: "cs-combat-action-economy__name", text: label}));

					const count = e_({tag: "span", clazz: "cs-combat-action-economy__spell-count", text: String(kindEntries.length)});
					count.setAttribute("aria-label", `${kindEntries.length} action-cost ${kindEntries.length === 1 ? labelOne : label.toLowerCase()}`);
					summary.appendChild(count);

					const chevron = e_({tag: "span", clazz: "cs-combat-action-economy__spell-chevron"});
					chevron.setAttribute("aria-hidden", "true");
					chevron.textContent = "\u203A";
					summary.appendChild(chevron);

					details.appendChild(summary);

					const children = e_({tag: "div", clazz: "cs-combat-action-economy__spell-children"});
					for (const entry of kindEntries) children.appendChild(buildRow(entry));
					details.appendChild(children);

					list.appendChild(details);
				}
			}

			group.appendChild(list);
			container.appendChild(group);
		}
	}

	async _pInvokeCombatItemPower (power) {
		if (!power?.isAvailable) {
			JqueryUtil.doToast({type: "warning", content: power?.unavailableReason || "That item power is unavailable."});
			return false;
		}
		const actionType = ["action", "bonus", "reaction"].includes(power.actionType) ? power.actionType : null;
		if (actionType && !this._isActionTypeAvailable(actionType)) {
			const actionLabel = {action: "Action", bonus: "Bonus Action", reaction: "Reaction"}[actionType];
			JqueryUtil.doToast({type: "warning", content: `${actionLabel} already used this turn.`});
			return false;
		}
		const combatTurn = this._state?.isInCombat?.() ? {
			usage: this._state._data.actionEconomyUsage,
			consume: type => this._consumeActionType(type),
		} : null;
		if (power.chargesCostMax > power.chargesCost) {
			await this._page?._inventory?._showItemPowersModal?.(power.itemId, {combatTurn});
			return false;
		}
		const used = await this._page?._inventory?._pInvokeItemPower?.(power.itemId, power.id, {returnResult: true, ...(combatTurn ? {combatTurn} : {})});
		if (!used) return false;
		this.renderCombatItemPowers();
		this.renderCombatActionEconomy();
		return true;
	}

	renderCombatItemPowers () {
		const section = document.getElementById("charsheet-combat-item-powers-section");
		const container = document.getElementById("charsheet-combat-item-powers");
		if (!container) return;
		const powers = this._state.getItemPowers?.({activeOnly: true}) || [];
		if (!powers.length) {
			if (section) section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		if (section) section.style.display = "";
		container.innerHTML = "";
		const order = ["action", "bonus", "reaction", "onHit", "other"];
		const labels = {action: "Action", bonus: "Bonus Action", reaction: "Reaction", onHit: "On Hit", other: "Other"};
		// Grouping must be exhaustive. This used to filter by `actionType` against `order`, so a
		// power carrying any other type — condensate affinity cards are `special` — was computed,
		// returned by the API, and then silently dropped by the only surface that lists it.
		// Anything unrecognised now falls into "Other" rather than vanishing.
		const grouped = new Map(order.map(t => [t, []]));
		for (const power of powers) {
			const type = grouped.has(power.actionType) ? power.actionType : "other";
			grouped.get(type).push(power);
		}
		for (const type of order) {
			const groupPowers = grouped.get(type) || [];
			if (!groupPowers.length) continue;
			const group = e_({tag: "div", clazz: "cs-combat-item-powers__group"});
			group.append(e_({tag: "div", clazz: "cs-combat-item-powers__title", txt: labels[type]}));
			for (const power of groupPowers) {
				const row = e_({tag: "div", clazz: "cs-combat-item-power"});
				CharacterSheetClassUtils.applyItemPowerPreview?.(row, power);
				const body = e_({tag: "div", clazz: "cs-combat-item-power__body"});
				body.append(e_({tag: "div", clazz: "cs-combat-item-power__name", txt: power.name}));
				const meta = power.materialEnergyStore
					? `${power.itemName} · ${power.resourceCurrent}/${power.resourceMax} stored`
					: power.chargesCost
						? `${power.itemName} · ${power.chargesCost} charge${power.chargesCost === 1 ? "" : "s"} · ${power.chargesCurrent}/${power.chargesMax}`
						: power.usesMax
							? `${power.itemName} · ${power.usesCurrent}/${power.usesMax} uses${power.spellSaveDc ? ` · DC ${power.spellSaveDc}` : ""}${power.spellAttackBonus != null ? ` · ${power.spellAttackBonus >= 0 ? "+" : ""}${power.spellAttackBonus} attack` : ""}`
							: `${power.itemName}${power.isReferenceOnly ? " · rules reference" : ""}`;
				body.append(e_({tag: "div", clazz: "cs-combat-item-power__meta", txt: meta}));
				if (power.isReferenceOnly) {
					row.append(body);
					group.append(row);
					continue;
				}
				const actionAvailable = ["action", "bonus", "reaction"].includes(type) ? this._isActionTypeAvailable(type) : true;
				const use = e_({
					tag: "button",
					clazz: "ve-btn ve-btn-xs ve-btn-primary",
					txt: power.isToggle
						? (power.isActive ? "Deactivate" : "Activate")
						: power.invokeLabel || (power.kind === "spell" ? "Cast" : power.kind === "storedSpell" ? "Use" : "Invoke"),
				});
				use.disabled = !power.isAvailable || !actionAvailable;
				use.title = power.unavailableReason || (!actionAvailable ? `${labels[type]} already used this turn.` : `${use.textContent} ${power.name}`);
				use.addEventListener("click", async () => {
					await this._pInvokeCombatItemPower(power);
				});
				row.append(body, use);
				group.append(row);
			}
			container.append(group);
		}
	}

	/**
	 * Create an element for a limited-use custom ability
	 */
	_createCustomAbilityElement (ability) {
		const uses = this._state.getCustomAbilityUsesDisplay?.(ability.id);
		if (!uses) return document.createDocumentFragment();

		const activationAction = ability.activationAction || "free";
		const hasActionAvailable = this._isActionTypeAvailable(activationAction);
		const canUseResource = this._state.canUseCustomAbility?.(ability.id) ?? uses.current > 0;
		const canUse = canUseResource && hasActionAvailable;

		// Determine action type
		let actionIcon = "✨";
		let actionType = "Free";
		if (activationAction === "action") {
			actionIcon = "⚔️";
			actionType = "Action";
		} else if (activationAction === "bonus") {
			actionIcon = "⚡";
			actionType = "Bonus Action";
		} else if (activationAction === "reaction") {
			actionIcon = "🔄";
			actionType = "Reaction";
		}

		// Recharge icon
		const rechargeIcon = uses.recharge === "short" ? "☀️" : "🌙";

		// Category badge
		const categories = CharacterSheetState.CUSTOM_ABILITY_CATEGORIES || {};
		const category = categories[ability.category];
		const categoryBadge = category
			? `<span class="badge badge-secondary mr-1 ve-small">${category.icon} ${category.name}</span>`
			: "";

		const action = e_({outer: `
			<div class="charsheet__combat-action-item charsheet__combat-action-item--custom charsheet__combat-action-clickable" 
				data-ability-id="${ability.id}">
				<div class="charsheet__combat-action-header">
					<span class="charsheet__combat-action-icon" title="${actionType}">${ability.icon || actionIcon}</span>
					<span class="charsheet__combat-action-name">${ability.name}</span>
					${categoryBadge}
				</div>
				<div class="charsheet__combat-action-info">
					<div class="charsheet__combat-action-uses">
						<span class="charsheet__combat-action-uses-label">${uses.current}/${uses.max}</span>
						<span class="charsheet__combat-action-uses-recharge" title="${uses.recharge} rest">${rechargeIcon}</span>
					</div>
					<button class="ve-btn ve-btn-xs ve-btn-primary charsheet__combat-action-use" 
						${!canUse ? "disabled" : ""} title="Use this ability">${this._page?._getLimitedAbilityUseLabel?.(ability) || "Use"}</button>
				</div>
			</div>
		`});

		// Click on card to show modal with description
		action.addEventListener("click", (/** @type {*} */ e) => {
			// Don't trigger if clicking the Use button
			if (e.target.classList.contains("charsheet__combat-action-use")) return;
			this._showAbilityModal(ability);
		});

		// Use button handler
		action.querySelector(".charsheet__combat-action-use").addEventListener("click", (/** @type {*} */ e) => {
			e.stopPropagation();
			this._useCustomAbility(ability);
		});

		return action;
	}

	/**
	 * Use a limited-use custom ability
	 */
	_useCustomAbility (ability) {
		const actionType = ability.activationAction || "free";
		if (!this._isActionTypeAvailable(actionType)) {
			const actionName = actionType === "bonus" ? "Bonus Action" : actionType === "reaction" ? "Reaction" : "Action";
			JqueryUtil.doToast({type: "warning", content: `${actionName} already used this round.`});
			return;
		}

		if (!this._state.canUseCustomAbility?.(ability.id)) {
			JqueryUtil.doToast({type: "warning", content: `No uses remaining for ${ability.name}!`});
			return;
		}

		if (this._page?._pUseLimitedAbility) return this._page._pUseLimitedAbility(ability.id, {combatAction: actionType});
		if (this._state.useCustomAbility(ability.id)) {
			this._consumeActionType(actionType);
			this._page?._saveCurrentCharacter?.();
			this._page?._refreshResourceDisplays?.();

			JqueryUtil.doToast({type: "success", content: `Used ${ability.name}!`});
		}
	}

	/**
	 * Show a modal with ability details
	 */
	_showAbilityModal (ability) {
		const owner = this._page?._getResourceActionOwner?.();
		const uses = this._state.getCustomAbilityUsesDisplay?.(ability.id);
		const categories = CharacterSheetState.CUSTOM_ABILITY_CATEGORIES || {};
		const category = categories[ability.category];

		// Build effects summary
		let effectsSummary = "";
		if (ability.effects?.length) {
			const effectsList = ability.effects.map(e => {
				if (e.type === "sizeIncrease") return `Size +${e.value || 1} category`;
				if (e.type === "sizeDecrease") return `Size -${e.value || 1} category`;
				if (e.type === "reach") return `Reach +${e.value || 5} ft.`;
				if (e.type?.startsWith("extraDamage:")) return `+${e.dice || "1d6"} ${e.type.replace("extraDamage:", "")} damage`;
				if (e.type?.startsWith("reroll:")) return `Reroll ${e.type.replace("reroll:", "")}`;
				return `${e.type}: ${e.value > 0 ? "+" : ""}${e.value}`;
			});
			effectsSummary = `<div class="mt-2"><strong>Effects:</strong> ${effectsList.join(", ")}</div>`;
		}

		// Build defensive traits summary
		let defenseSummary = "";
		if (ability.defensiveTraits) {
			const parts = [];
			if (ability.defensiveTraits.resistances?.length) {
				parts.push(`Resist: ${ability.defensiveTraits.resistances.join(", ")}`);
			}
			if (ability.defensiveTraits.immunities?.length) {
				parts.push(`Immune: ${ability.defensiveTraits.immunities.join(", ")}`);
			}
			if (parts.length) {
				defenseSummary = `<div class="mt-2"><strong>Defenses:</strong> ${parts.join("; ")}</div>`;
			}
		}

		const modalContent = `
			<div class="charsheet__ability-modal-header">
				<span class="charsheet__ability-modal-icon">${ability.icon || "⚡"}</span>
				<h4 class="charsheet__ability-modal-title">${ability.name}</h4>
				${category ? `<span class="badge badge-secondary ml-2">${category.icon} ${category.name}</span>` : ""}
			</div>
			<div class="charsheet__ability-modal-body">
				<div class="charsheet__ability-modal-description">
					${Renderer.get().render(ability.description || "No description.")}
				</div>
				${ability.instability ? `<div class="mt-2 charsheet__ability-modal-instability"><strong>Instability:</strong> ${Renderer.get().render(ability.instability)}</div>` : ""}
				${effectsSummary}
				${defenseSummary}
				${uses ? `<div class="mt-2"><strong>Uses:</strong> ${uses.current}/${uses.max} (${uses.recharge} rest)</div>` : ""}
			</div>
		`;

		// Create and show modal
		const modal = e_({outer: `
			<div class="modal-overlay charsheet__ability-detail-modal">
				<div class="modal-content charsheet__ability-detail-content">
					<div class="modal-header">
						<button class="modal-close" title="Close">&times;</button>
					</div>
					<div class="modal-body">
						${modalContent}
					</div>
					<div class="modal-footer">
						<button class="ve-btn ve-btn-primary charsheet__ability-modal-use" 
							${!this._state.canUseCustomAbility?.(ability.id) ? "disabled" : ""}>Use Ability</button>
						<button class="ve-btn ve-btn-default charsheet__ability-modal-close">Close</button>
					</div>
				</div>
			</div>
		`});

		modal.querySelectorAll(".modal-close, .charsheet__ability-modal-close").forEach(el => {
			el.addEventListener("click", () => {
				modal.remove();
			});
		});

		modal.querySelector(".charsheet__ability-modal-use").addEventListener("click", () => {
			modal.remove();
			if (owner && !owner.isCurrent()) return this._page._warnResourceChange();
			this._useCustomAbility(ability);
		});

		// Close on background click
		modal.addEventListener("click", (/** @type {*} */ e) => {
			if (e.target.classList.contains("modal-overlay")) {
				modal.remove();
			}
		});

		document.body.append(modal);
	}

	/**
	 * Create a combat action element for a feature
	 */
	_createCombatActionElement (feature) {
		const featureId = `${feature.name}-${feature.source || ""}`.replace(/\s+/g, "-").toLowerCase();
		// Suppress the per-feature `uses` counter for Fighter pools whose uses are shown
		// authoritatively as a synthetic combat resource in the Resources section (Second Wind /
		// Arcane Shot / Indomitable). Rendering `feature.uses` here would duplicate that counter
		// (and for Second Wind show the same number twice). Defense-in-depth: even if a save's
		// baked `feature.uses` survived the load migration ((c) in _migrateStalePassiveData),
		// the runtime render still never double-counts.
		const isSyntheticTracked = CharacterSheetState.isSyntheticTrackedResourceFeature?.(feature.name);
		const hasUses = !isSyntheticTracked && feature.uses && feature.uses.max > 0;
		const entry = this._page?._getActivatableAbilityForFeature?.(feature);
		const actionTypeKey = this._getFeatureActionType(feature, entry);
		const actionIsAvailable = this._isActionTypeAvailable(actionTypeKey);
		const usesAvailable = this._page?._canUseFeature?.(feature, entry) ?? (!hasUses || feature.uses.current > 0);
		const canUse = usesAvailable && actionIsAvailable;

		// Determine action type icon
		let actionIcon = "⚔️";
		let actionType = "Action";
		if (entry?.activationInfo?.deferredDamageMaximization) {
			actionIcon = "✨";
			actionType = "On damage";
		} else if (actionTypeKey === "bonus") {
			actionIcon = "⚡";
			actionType = "Bonus Action";
		} else if (actionTypeKey === "reaction") {
			actionIcon = "🔄";
			actionType = "Reaction";
		} else if (actionTypeKey === "free") {
			actionIcon = "✨";
			actionType = "Free";
		}

		// Get feature type badge
		const typeBadge = feature.featureType
			? `<span class="badge badge-${this._getFeatureTypeBadgeClass(feature.featureType)} mr-1 ve-small">${feature.featureType}</span>` : "";

		// Build uses display if applicable
		let usesHtml = "";
		if (hasUses) {
			const rechargeIcon = feature.uses.recharge === "short" ? "☀️"
				: (feature.uses.recharge === "long" ? "🌙" : "");
			usesHtml = `
				<div class="charsheet__combat-action-uses">
					<span class="charsheet__combat-action-uses-label">${feature.uses.current}/${feature.uses.max}</span>
					<span class="charsheet__combat-action-uses-recharge" title="${feature.uses.recharge} rest">${rechargeIcon}</span>
				</div>
			`;
		}

		// Get hover link if possible. Delegate to the page's canonical resolver
		// (`_getFeatureHoverLink`) so every feature type — Species/Race Channel-Divinity
		// abilities (War God's Blessing, Healing Hands, Guided Strike), class/subclass
		// features, optional features, and any classified ability carrying its own `entries` —
		// resolves to the SAME hover the Features panel uses. The previous bespoke logic only
		// handled optional-feature and Class shapes, so Species abilities silently degraded to
		// plain text (R22 #4).
		let nameHtml = feature.name;
		if (typeof this._page?._getFeatureHoverLink === "function") {
			try {
				const link = this._page._getFeatureHoverLink(feature);
				if (link) nameHtml = link;
			} catch {
				// Fallback to plain name
			}
		}

		// If no hover link, show description in a tooltip on click
		const tooltipDesc = this._cleanDescriptionForTooltip(feature.description);

		// (R25 #8) Label options that draw on a shared named pool (e.g. Invoke Hell options
		// Honey-Sweet Blades / Turncoat carry `consumes: {name: "Invoke Hell"}`, Divine
		// Manifestation options carry `consumes: {name: "Divine Manifestation"}`) with a badge
		// naming the pool, so the card visually communicates which resource the Use button
		// spends. Generic and data-driven — any option using the `consumes` convention is
		// labelled automatically.
		const poolName = entry?.resource?.name || feature.consumes?.name;
		const price = entry?.resource?.cost ?? feature.consumes?.amount ?? entry?.activationInfo?.resourceCost ?? 1;
		const poolBadge = poolName && poolName !== feature.name
			? `<span class="badge badge-outline-info mr-1 ve-small">${CharacterSheetClassUtils.escapeHtml(`${price} ${poolName}`)}</span>`
			: "";

		const action = e_({outer: `
			<div class="charsheet__combat-action-item charsheet__combat-action-clickable" 
				data-action-id="${featureId}">
				<div class="charsheet__combat-action-header">
					<span class="charsheet__combat-action-icon" title="${actionType}">${actionIcon}</span>
					<span class="charsheet__combat-action-name">${nameHtml}</span>
					${typeBadge}
					${poolBadge}
				</div>
				<div class="charsheet__combat-action-info">
					<span class="badge badge-outline-secondary ve-small mr-1">${actionIcon} ${actionType}</span>
					${usesHtml}
					<button class="ve-btn ve-btn-xs ve-btn-primary charsheet__combat-action-use" data-action-id="${featureId}" title="${canUse ? "Use this ability" : usesAvailable ? `No ${actionType} available` : "Not enough uses remaining"}" ${canUse ? "" : "disabled"}>Use</button>
				</div>
			</div>
		`});

		// Click on card opens the detail modal
		action.addEventListener("click", (/** @type {*} */ e) => {
			if (e.target.classList.contains("charsheet__combat-action-use")) return;
			this._showCombatActionModal(feature);
		});

		// Add click handler for use button
		action.querySelector(".charsheet__combat-action-use").addEventListener("click", (/** @type {*} */ e) => {
			e.stopPropagation();
			this._useCombatAction(feature);
		});

		return action;
	}

	/**
	 * Get badge class for feature type
	 */
	_getFeatureTypeBadgeClass (featureType) {
		switch (featureType) {
			case "Species":
			case "Subrace":
				return "info";
			case "Class":
				return "primary";
			case "Background":
				return "secondary";
			default:
				return "light";
		}
	}

	/**
	 * Use a combat action (spend a use if applicable, deduct ki/focus/stamina)
	 */
	async _useCombatAction (feature) {
		if (!this._page?._pRunResourceAction || !feature.id) return this._pUseCombatActionOnce(feature, null);
		return this._page._pRunResourceAction(`combat:${feature.id}`, owner => this._pUseCombatActionOnce(feature, owner));
	}

	async _pUseCombatActionOnce (feature, owner) {
		try {
			if (this._state.isFeatureActiveForCurrentForm?.(feature) === false) {
				JqueryUtil.doToast({type: "warning", content: `${feature.name} requires its active Zodiac Form.`});
				return;
			}
			const activatableAbility = this._page?._getActivatableAbilityForFeature?.(feature);
			const actionType = this._getFeatureActionType(feature, activatableAbility);
			if (!this._isActionTypeAvailable(actionType)) {
				const actionName = actionType === "bonus" ? "Bonus Action" : actionType === "reaction" ? "Reaction" : "Action";
				JqueryUtil.doToast({type: "warning", content: `${actionName} already used this round.`});
				return;
			}

			// (R25) Route classified activatable ABILITIES through the SAME canonical pipeline
			// the Features tab uses (_pUseFeatureAbility → _pHandleR20FeatureActivation → the
			// generic limited-use / shared-pool / stamina consumption). This is where the
			// specialized effects live — Guided Strike's weapon-attack chooser + roll +10,
			// Forked Tongue's language-swap modal, the shared Divine Manifestation / Invoke Hell
			// pool decrement, manifestation save prompts, and stamina-spending abilities such as
			// Purge Toxins. The legacy Monk-centric fall-through below never reached that
			// pipeline, so those abilities silently no-op'd from the Abilities-tab card. The card
			// only owns action economy; the pipeline owns the ability's use/resource consumption.
			// Keyed off the genuine classification (_getActivatableAbilityForFeature), not names,
			// so every current and future classified ability routes here automatically. Monk
			// abilities (Patient Defense, Flurry of Blows, Hand of Healing/Harm, Step of the Wind,
			// Whirlpool Strike) are NOT classified activatable abilities and fall through unchanged.
			if (activatableAbility) {
				const handled = await this._page._pUseFeatureAbility(feature, {combatAction: actionType});
				if (handled?.handledByPage || (owner && !owner.isCurrent())) return handled;
				if (handled) {
					const isAtomicTransaction = typeof handled === "object" && Object.hasOwn(handled, "committed");
					const isCommitted = !isAtomicTransaction || handled.committed;
					// Structured interactions own an atomic choose/validate/commit flow in
					// CharacterSheetPage. Do not consume their action a second time here,
					// and do not charge a cancelled modal.
					if (isCommitted) {
						if (!isAtomicTransaction && !activatableAbility.activationInfo?.interactionKind) this._consumeActionType(actionType);
						this.renderCombatActions();
						this.renderCombatResources();
						this._page._renderFeatures?.();
						this._page._renderResources?.();
						this._page._saveCurrentCharacter?.();
					}
				}
				return handled;
			}

			if (feature.uses && feature.uses.current <= 0) {
				JqueryUtil.doToast({type: "warning", content: `No uses remaining for ${feature.name}!`});
				return;
			}

			const before = feature.uses?.current;
			const isCurrent = () => {
				if (!owner) return true;
				if (!owner.isCurrent() || this._page.getState() !== this._state || !this._isActionTypeAvailable(actionType)) return false;
				const live = this._state.getFeatures().find(it => it.id === feature.id);
				return live && live.name === feature.name && live.source === feature.source
					&& live.description === feature.description && live.uses?.current === before;
			};
			let combatActionEffects = feature.combatActionEffects;
			const damageTypeChoices = combatActionEffects?.rollDice?.damageTypeChoices;
			if (damageTypeChoices?.length) {
				const chosenDamageType = await InputUiUtil.pGetUserEnum({
					title: `${feature.name} — Choose Damage Type`,
					values: damageTypeChoices,
					fnDisplay: it => it.charAt(0).toUpperCase() + it.slice(1),
					isResolveItem: true,
				});
				if (!chosenDamageType) return;
				if (!isCurrent()) return this._page._warnResourceChange();
				combatActionEffects = {
					...combatActionEffects,
					rollDice: {...combatActionEffects.rollDice, damageType: chosenDamageType},
				};
			}

			// Check and deduct ki/focus cost from description
			const calc = this._state.getFeatureCalculations?.() || {};
			const nameLower = feature.name?.toLowerCase() || "";
			const requiredAttack = nameLower === "radiant sun bolt"
				? {sourceFeature: "Radiant Sun Bolt", label: "a Radiant Sun Bolt attack"}
				: nameLower === "searing arc strike"
					? {label: "the Attack action"}
					: null;
			if (requiredAttack && !this._hasQualifyingAttackThisTurn(requiredAttack)) {
				JqueryUtil.doToast({
					type: "warning",
					content: `${feature.name} requires ${requiredAttack.label} earlier this turn.`,
				});
				return;
			}
			const variableSpendConfig = this._getVariablePointSpendConfig(feature, calc);
			const variableSpend = variableSpendConfig
				? await this._pChooseVariablePointSpend(feature, variableSpendConfig)
				: null;
			if (variableSpendConfig && variableSpend == null) return;
			if (!isCurrent()) return this._page._warnResourceChange();

			// Hand of Healing/Harm manage their own focus cost inside their handlers
			const selfManagedCost = nameLower === "hand of healing"
				|| nameLower === "hand of harm"
				|| !!variableSpendConfig;

			const kiCost = selfManagedCost ? 0 : this._parseResourceCost(feature, "ki");
			const focusCost = selfManagedCost ? 0 : this._parseResourceCost(feature, "focus");
			const staminaCost = selfManagedCost ? 0 : this._parseResourceCost(feature, "stamina");
			let resourceCost = variableSpendConfig ? variableSpend : (kiCost || focusCost || staminaCost);

			// Unhindered Flurry (TGTT level 8+): Flurry of Blows costs 0 focus
			if (nameLower === "flurry of blows" && calc.hasUnhinderedFlurry) {
				resourceCost = 0;
			}

			const pointsBefore = resourceCost > 0 ? this._state.getKiPointsCurrent?.() : null;
			if (resourceCost > 0) {
				if (variableSpendConfig || kiCost > 0 || focusCost > 0) {
					const amount = variableSpendConfig ? variableSpend : (kiCost || focusCost);
					if (!this._state.useKiPoint(amount)) {
						const pointName = variableSpendConfig?.resourceName?.toLowerCase() || (focusCost > 0 ? "focus" : "ki");
						JqueryUtil.doToast({type: "warning", content: `Not enough ${pointName} points for ${feature.name}!`});
						return;
					}
				} else if (staminaCost > 0) {
					if (this._state.canUseFocusForStamina?.()) {
						if (!this._state.useFocusForStamina(staminaCost)) {
							JqueryUtil.doToast({type: "warning", content: `Not enough focus/stamina for ${feature.name}!`});
							return;
						}
					} else {
						JqueryUtil.doToast({type: "warning", content: `No stamina resource available for ${feature.name}!`});
						return;
					}
				}
			}

			// Spend a use if this feature has uses
			if (feature.uses && feature.id) this._state.setFeatureUses(feature.id, before - 1);
			else if (feature.uses) feature.uses.current--;

			this._consumeActionType(actionType);

			// Apply combat action effects (conditions, temp HP, state activation)
			// Sun Soul features drive their own attack/save/damage execution
			// below, so the generic effect applier must not double-fire them.
			const isManagedSunSoulAction = ["radiant sun bolt", "searing arc strike", "searing sunburst"].includes(nameLower);
			if (combatActionEffects && !isManagedSunSoulAction) {
				this._applyCombatActionEffects(feature, combatActionEffects);
			}

			if (nameLower === "radiant sun bolt") {
				this._executeFeatureAttackVolley(feature, {
					attack: this._state.getFeatureGrantedAttacks?.().find(it => it.sourceFeature === "Radiant Sun Bolt"),
					count: calc.radiantSunBoltBonusActionAttacks || 2,
				});
			}

			if (nameLower === "searing arc strike") {
				const spellLevel = Math.max(1, resourceCost - 1);
				this._executeFeatureSaveDamage(feature, {
					dc: calc.searingArcStrikeDc || calc.kiSaveDc || calc.focusSaveDc,
					saveAbility: "dex",
					damage: `${spellLevel + 2}d6`,
					damageType: "fire",
					label: `Burning Hands (level ${spellLevel})`,
				});
			}

			if (nameLower === "searing sunburst") {
				this._executeFeatureSaveDamage(feature, {
					dc: calc.searingSunburstDc || calc.kiSaveDc || calc.focusSaveDc,
					saveAbility: "con",
					damage: `${2 + (resourceCost * 2)}d6`,
					damageType: "radiant",
					label: "Searing Sunburst",
				});
			}

			// Monk: Patient Defense — activate toggle state (disadvantage on attacks, advantage on DEX saves)
			if (nameLower === "patient defense") {
				this._state.activateState("patientDefense");
				this._page._renderActiveStates?.();
			}

			// Monk: Flurry of Blows — roll unarmed strike attacks
			// Await so Hand of Harm prompt completes before re-render/toast
			if (nameLower === "flurry of blows") {
				const flurryOk = await this._executeFlurryOfBlows(feature, calc);
				if (flurryOk === false) {
					// User cancelled the choice modal — refund resources
					if (resourceCost > 0) this._state.setKiPointsCurrent(this._state.getKiPointsCurrent() + resourceCost);
					if (feature.uses && feature.id) this._state.setFeatureUses(feature.id, before);
					else if (feature.uses) feature.uses.current++;
					if (this._state.isInCombat?.() && actionType && this._turnActionUsage) {
						this._turnActionUsage[actionType] = false;
					}
					this.renderCombatActions();
					this.renderCombatResources();
					this._page._renderResources?.();
					return;
				}
			}

			// Monk: Step of the Wind — activate speed-doubling state
			if (nameLower === "step of the wind") {
				this._state.activateState("stepOfTheWind");
				this._page._renderActiveStates?.();
				this._page._renderCombatStats?.();
			}

			// Monk: Hand of Healing — handler manages its own focus cost
			if (nameLower === "hand of healing") {
				await this._executeHandOfHealing(calc);
			}

			// Monk: Hand of Harm — handler manages its own focus cost
			if (nameLower === "hand of harm") {
				this._executeHandOfHarm(calc);
			}

			// C11: Whirlpool Strike — show multi-target workflow
			if (nameLower === "whirlpool strike") {
				await this._showWhirlpoolStrikeModal(feature);
			}

			if (owner && (feature.uses || resourceCost > 0)) {
				const note = [feature.name];
				if (feature.uses) note.push(`${before} → ${before - 1}`);
				if (resourceCost > 0) note.push(`${variableSpendConfig?.resourceName || (kiCost ? "Ki" : "Focus")} ${pointsBefore} → ${pointsBefore - resourceCost}`);
				await this._page._pFinishResourceAction(owner, note.join(" · "));
				return {committed: true, handledByPage: true};
			}
			// Re-render
			this.renderCombatActions();
			this.renderCombatResources();
			this._page._renderFeatures?.();
			this._page._renderResources?.();
			this._page._saveCurrentCharacter?.();

			// Toast notification
			const remaining = feature.uses?.current;
			const remainingText = feature.uses ? ` (${remaining}/${feature.uses.max} remaining)` : "";
			const costText = resourceCost > 0
				? ` (${resourceCost} ${variableSpendConfig?.resourceName?.toLowerCase() || (kiCost ? "ki" : focusCost ? "focus" : "stamina")} spent)`
				: "";
			JqueryUtil.doToast({
				type: "success",
				content: `Used ${feature.name}!${remainingText}${costText}`,
			});
		} catch (ex) {
			// eslint-disable-next-line no-console
			console.error(`[CharSheet] Error using combat action "${feature?.name}":`, ex);
			JqueryUtil.doToast({type: "danger", content: `Error using ${feature?.name}: ${ex.message}`});
		}
	}

	// region Combat Action Effects Pipeline

	/**
	 * Apply combat action effects after resource deduction.
	 * Processes conditions, temp HP, state activation, and dice rolls.
	 * @param {object} feature - The feature being used
	 * @param {object} effects - The combatActionEffects object
	 */
	_applyCombatActionEffects (feature, effects) {
		if (!effects) return;

		// Apply condition (e.g., Instant Step → invisible)
		if (effects.applyCondition) {
			const cond = effects.applyCondition;
			// Only conditions the action inflicts on the CASTER are tracked on this
			// sheet. Target-applied conditions (cond.self === false, e.g. Charm Enemy's
			// "the target ... or be charmed") must NOT be added to the character — that
			// would wrongly charm/stun/etc. the Illrigger themselves. Surface them as an
			// informational prompt instead so the player can enforce the target's save.
			if (cond.self === false) {
				const durationText = cond.duration ? ` (${cond.duration})` : "";
				JqueryUtil.doToast({
					type: "info",
					content: `${feature.name}: Target is ${cond.name}${durationText} on a failed save.`,
				});
			} else {
				const added = this._state.addCondition?.({
					name: cond.name,
					source: feature.name,
				}, {resolveThelemarVariant: true});
				if (added) {
					const durationText = cond.duration ? ` (${cond.duration})` : "";
					JqueryUtil.doToast({
						type: "info",
						content: `${feature.name}: Applied ${cond.name}${durationText}`,
					});
				}
			}
		}

		// Activate a toggle state (e.g., a stance)
		if (effects.activateState) {
			this._page._activateState?.(effects.activateState);
		}

		// Grant temporary HP
		if (effects.grantTempHp) {
			const tempHp = this._resolveTempHp(effects.grantTempHp, feature);
			if (tempHp > 0) {
				const granted = this._state.grantTempHp(tempHp);
				JqueryUtil.doToast({
					type: "info",
					content: granted
						? `${feature.name}: Gained ${tempHp} temporary HP`
						: `${feature.name}: Retained ${this._state.getTempHp()} temporary HP (offered ${tempHp})`,
				});
			}
		}

		// Remove a condition
		if (effects.removeCondition) {
			const removed = this._state.removeCondition?.(effects.removeCondition);
			if (removed) {
				JqueryUtil.doToast({
					type: "info",
					content: `${feature.name}: Removed ${effects.removeCondition}`,
				});
			}
		}

		// Roll dice (damage, healing, etc.)
		if (effects.rollDice) {
			this._rollCombatActionDice(feature, effects.rollDice);
		}
	}

	/**
	 * Resolve a temp HP formula to a concrete number.
	 * Supports static numbers and simple formulas like "1d8+WIS".
	 * @param {object} config - {formula: string} or {value: number}
	 * @param {object} feature - The source feature (for context)
	 * @returns {number} Resolved temp HP value
	 */
	_resolveTempHp (config, feature) {
		if (typeof config.value === "number") return config.value;
		if (!config.formula) return 0;

		// Parse dice formula: NdX+MOD
		const diceMatch = config.formula.match(/(\d+)d(\d+)(?:\s*\+\s*(\w+))?/i);
		if (diceMatch) {
			const numDice = parseInt(diceMatch[1]);
			const dieSize = parseInt(diceMatch[2]);
			const modStr = diceMatch[3];
			let roll = 0;
			for (let i = 0; i < numDice; i++) {
				roll += (typeof RollerUtil !== "undefined" ? RollerUtil.randomise(dieSize) : Math.ceil(Math.random() * dieSize));
			}
			let mod = 0;
			if (modStr) {
				const abilityMod = this._state.getAbilityMod?.(modStr.toLowerCase());
				mod = typeof abilityMod === "number" ? abilityMod : (parseInt(modStr) || 0);
			}
			return roll + mod;
		}

		// Static number
		const num = parseInt(config.formula);
		return isNaN(num) ? 0 : num;
	}

	/**
	 * Roll dice for a combat action and display the result.
	 * Supports attack rolls (d20 with bonus), save prompts (DC display), and damage dice.
	 * @param {object} feature - The feature being used
	 * @param {object} diceConfig - Configuration for the roll
	 * @param {string} [diceConfig.type] - "attack", "save", "damage", "healing"
	 * @param {string} [diceConfig.formula] - Dice formula (e.g., "2d6+3")
	 * @param {string} [diceConfig.label] - Display label for the roll
	 * @param {number} [diceConfig.dc] - DC for save-type rolls
	 * @param {string} [diceConfig.saveAbility] - Ability for save-type rolls
	 * @param {number} [diceConfig.attackBonus] - Bonus for attack-type rolls
	 * @param {"advantage"|"disadvantage"|"normal"} [diceConfig.mode] - Roll mode
	 */
	_rollCombatActionDice (feature, diceConfig) {
		if (!diceConfig) return;
		this._resolveCombatActionEffects({rollDice: diceConfig}, feature);

		const type = diceConfig.type || "damage";

		if (type === "attack") {
			const bonus = diceConfig.attackBonus || 0;
			const critRange = diceConfig.critRange || 20;
			const mode = getAttackMode(this._state, diceConfig.attackType || "attack:feature", {
				advantage: diceConfig.mode === "advantage",
				disadvantage: diceConfig.mode === "disadvantage",
				event: diceConfig.event,
			});
			const result = this._page.rollD20({mode, isAttack: true});
			const penalty = this._state._getExhaustionD20Penalty?.() || 0;
			const total = result.roll + bonus - penalty;
			const bonusStr = bonus >= 0 ? `+${bonus}` : `${bonus}`;
			const modeNote = mode !== "normal" ? ` (${mode})` : "";
			void this._page.pAnimateD20?.(result);
			this._page._showDiceResult?.(
				`${feature.name} — Attack Roll`,
				total,
				this._page.formatD20Breakdown?.(result, bonus, penalty ? ` - ${penalty} (exhaustion)` : "") || `d20(${result.roll}) ${bonusStr}${modeNote}`,
				result.roll >= critRange ? "charsheet__dice-crit" : result.roll === 1 ? "charsheet__dice-fumble" : "",
			);
			return {type: "attack", total, roll: result.roll, isCritical: result.roll >= critRange, isNat20: result.roll === 20, isNat1: result.roll === 1};
		}

		if (type === "save") {
			const dc = diceConfig.dc || 10;
			const ability = diceConfig.saveAbility || "con";
			const abilityName = ability.charAt(0).toUpperCase() + ability.slice(1).toUpperCase();
			this._page._showDiceResult?.(
				`${feature.name} — Save Required`,
				`DC ${dc}`,
				`${abilityName} saving throw`,
			);
			return {type: "save", dc, saveAbility: ability};
		}

		if (type === "damage" || type === "healing") {
			const formula = diceConfig.formula;
			if (!formula) return null;
			const damageType = diceConfig.damageType || null;
			const shouldMaximize = type === "damage" && this._state.canApplyPendingDamageMaximization?.(damageType);
			const result = this._parseDamage(formula, false, {maximize: shouldMaximize});
			if (diceConfig.minimum != null && result.total < diceConfig.minimum) result.total = diceConfig.minimum;
			if (shouldMaximize) this._state.consumePendingDamageMaximization?.(damageType);
			const label = diceConfig.label || (type === "healing" ? "Healing" : "Damage");
			const saveDc = diceConfig.saveAbility ? (diceConfig.dc || this._state.getSpellSaveDC?.("Cleric")) : null;
			const triggered = type === "damage" ? (this._state.getTriggeredDamageEffects?.(damageType) || []) : [];
			const push = triggered.find(it => it.type === "forcedMovement");
			const detailParts = [`${formula} = [${result.rolls.join(", ")}]`];
			if (damageType) detailParts.push(damageType);
			if (saveDc) detailParts.push(`DC ${saveDc} ${diceConfig.saveAbility.toUpperCase()} save`);
			if (shouldMaximize) detailParts.push("maximized");
			if (push) detailParts.push(`may push a ${push.maxTargetSize} or smaller target up to ${push.distance} ft ${push.direction}`);
			const animGroups = [];
			this._pushDiceGroup(animGroups, result);
			void this._page.pAnimateDamageDice?.(animGroups);
			this._page._showDiceResult?.(
				`${feature.name} — ${label}`,
				result.total,
				detailParts.join(" • "),
			);
			return {type, total: result.total, rolls: result.rolls, damageType, maximized: shouldMaximize, triggeredEffects: triggered};
		}

		return null;
	}

	/**
	 * Show a choice modal for combat actions with multiple sub-options.
	 * Used for abilities like Flurry of Healing/Harm where the user picks a variant.
	 * @param {object} feature - The parent feature
	 * @param {Array<{name: string, description?: string, effects?: object, id?: string}>} choices - Available sub-actions
	 * @param {Function} [onChoice] - Callback receiving the chosen option
	 * @param {{rollFollowup?: object}} [opts]
	 * @returns {Promise<object|null>} The chosen option, or null if cancelled
	 */
	async _showCombatActionChoiceModal (feature, choices, onChoice, {rollFollowup = null} = {}) {
		if (!choices?.length) return null;

		// Capture the trigger BEFORE the modal opens (the site util blurs it),
		// so focus can return there when the choice is made or cancelled.
		const trigger = (typeof document !== "undefined" && document.activeElement) || null;

		const modalOpts = {
			title: `${feature.name} — Choose`,
			isMinHeight0: true,
			zIndex: 10003,
			isUncappedHeight: true,
		};
		const {eleModalInner: modalInner, doClose, pGetResolved} = rollFollowup
			? await CharacterSheetModal.pGetRollFollowup({...modalOpts, rollFollowup})
			: await CharacterSheetModal.pGetShow(modalOpts);

		let resolved = null;

		for (const choice of choices) {
			const btn = e_({outer: `<button class="ve-btn ve-btn-default w-100 mb-2 text-left p-2">
				<div class="bold">${choice.name}</div>
				${choice.description ? `<div class="ve-muted ve-small mt-1">${choice.description}</div>` : ""}
			</button>`});

			btn.addEventListener("click", () => {
				resolved = choice;
				if (onChoice) onChoice(choice);
				doClose(true);
			});

			modalInner.append(btn);
		}

		// Dismiss button — "Close" (not "Cancel"): backing out of a choice modal
		// discards nothing, so it reads like the other use/info modals' Close.
		const cancelBtn = e_({outer: `<button class="ve-btn ve-btn-default w-100 mt-2">Close</button>`});
		cancelBtn.addEventListener("click", () => doClose(false));
		modalInner.append(cancelBtn);

		// Move keyboard focus into the dialog so it's operable without a mouse.
		csFocusModalOnOpen(modalInner);

		await pGetResolved();
		csRestoreModalFocus(trigger);
		return resolved;
	}

	// endregion

	// region Feature-Specific Modal Flows (Phase C)

	/**
	 * Execute Flurry of Blows: roll unarmed strike attacks.
	 * 2 strikes normally, 3 with Heightened Focus (level 10+).
	 * If the monk has Flurry of Healing and Harm, shows a choice modal
	 * to replace one strike with Hand of Healing or Hand of Harm.
	 * If Hand of Harm is available, prompts after hits.
	 */
	async _executeFlurryOfBlows (feature, calc) {
		const unarmedStrike = this._state.getUnarmedStrike?.();
		if (!unarmedStrike) return;

		let strikes = calc.heightenedFlurryAttacks || 2;

		// Mercy Monk: unified choice modal before rolling
		// Level 3+: Hand of Healing replaces 1 strike (free); Hand of Harm adds necrotic (1 focus)
		// Level 11+: Hand of Healing can replace ALL strikes (free); Both option available
		let useHarm = false;
		let healingStrikes = 0; // number of strikes replaced by Hand of Healing
		const inCombat = this._state.isInCombat?.();
		const canHarm = calc.hasHandOfHarm && !(inCombat && this._handOfHarmUsedThisTurn);
		const canHeal = calc.hasHandOfHealing;
		const canHealAll = calc.hasFlurryOfHealingAndHarm; // level 11+

		if (canHeal || canHarm) {
			const harmFormula = calc.handOfHarmDamage || "?";
			const healFormula = calc.handOfHealingAmount || "?";
			const choices = [];
			if (canHealAll && canHarm) {
				choices.push({name: "Both", key: "both", description: `Healing (${healFormula} HP, free) + Harm (${harmFormula} necrotic, 1 Focus)`});
			}
			if (canHarm) {
				choices.push({name: "Hand of Harm", key: "harm", description: `Add ${harmFormula} necrotic to one strike (1 Focus Point)`});
			}
			if (canHealAll) {
				choices.push({name: "All Healing", key: "healall", description: `Replace all ${strikes} strikes with ${healFormula} HP healing each (free)`});
			}
			if (canHeal) {
				choices.push({name: "Hand of Healing", key: "healing", description: `Replace one strike with ${healFormula} HP healing (free)`});
			}
			choices.push({name: "Normal Strikes", key: "skip", description: `${strikes} unarmed strikes only`});

			const chosen = await this._showCombatActionChoiceModal(feature, choices, () => {});
			if (!chosen) return false; // Cancel — abort Flurry entirely
			const key = chosen.key;
			useHarm = key === "harm" || key === "both";
			if (key === "healall") {
				healingStrikes = strikes;
			} else if (key === "healing" || key === "both") {
				healingStrikes = 1;
			}
		}

		// Handle Hand of Harm: deduct focus, calculate bonus damage
		let handOfHarmDamage = 0;
		if (useHarm) {
			if (!this._state.useKiPoint(1)) {
				JqueryUtil.doToast({type: "warning", content: "Not enough focus points for Hand of Harm!"});
				useHarm = false;
			} else {
				const harmRoll = this._parseDamage(calc.handOfHarmDamage);
				handOfHarmDamage = harmRoll.total;
				this._handOfHarmUsedThisTurn = true;
				if (calc.hasPhysiciansTouch) {
					JqueryUtil.doToast({type: "info", content: "Physician's Touch: target is also poisoned until end of your next turn"});
				}
				this.renderCombatResources();
				this._page._renderResources?.();
			}
		}

		// Handle Hand of Healing: replace strikes with healing rolls (suppress individual dice results)
		const healResults = [];
		for (let h = 0; h < healingStrikes; h++) {
			strikes--;
			const result = await this._executeHandOfHealing(calc, {free: true, showResult: false});
			if (result) healResults.push(result);
		}

		// If all strikes were replaced by healing, show consolidated healing display
		if (strikes <= 0) {
			if (healResults.length) {
				const healLines = healResults.map((r, i) => {
					const label = r.isSelf ? "Self" : "Other";
					return `<div style="margin:3px 0"><strong style="color:#28a745">Heal ${i + 1} (${label}):</strong> [${r.rolls.join(", ")}]${r.modifier ? ` + ${r.modifier}` : ""} = <strong style="color:#28a745">${r.total} HP</strong>${r.conditionNote}</div>`;
				});
				const totalHealing = healResults.reduce((sum, r) => sum + r.total, 0);
				this._page._showDiceResult?.(
					"Flurry of Blows — Healing",
					`${totalHealing} total HP`,
					healLines.join(""),
					"", "", {duration: 12000},
				);
			}
			return true;
		}

		// Resolve attack parameters once. Unarmed strikes are melee, so use
		// melee-scoped contributions — a ranged-only modifier (Archery) must never
		// buff Flurry of Blows.
		const attackBreakdown = this._state.getAttackBonusBreakdown?.(unarmedStrike);
		const totalBonus = (attackBreakdown?.total || 0) - (this._state._getExhaustionD20Penalty?.() || 0);

		// Resolve damage parameters once
		const damageBreakdown = this._state.getWeaponDisplayDamageBreakdown?.(unarmedStrike);
		const totalDamageBonus = (attackBreakdown?.effectiveAbility ?? this._state.getWeaponAbilityMod(unarmedStrike))
			+ (damageBreakdown?.total ?? (Number(unarmedStrike.damageBonus) || 0));

		// Check advantage/disadvantage
		const ability = this._state.getWeaponAbilityResolution?.(unarmedStrike)?.ability || "str";
		const sources = getD20Sources(this._state, `attack:melee:${ability}`, {attack: unarmedStrike});
		const {stateAdvantage: hasAdvantage, stateDisadvantage: hasDisadvantage} = sources;
		const rollMode = CharacterSheetClassUtils.resolveD20Mode(sources);

		// Roll all strikes and collect results
		const results = [];
		const critRange = this._state.getCriticalRange?.({attack: unarmedStrike, kind: "unarmed"}) || 20;
		let handOfHarmApplied = false;
		const dmgType = unarmedStrike.damageType || "bludgeoning";
		for (let i = 0; i < strikes; i++) {
			const rollResult = this._page.rollD20({mode: rollMode, isAttack: true});
			const attackTotal = rollResult.roll + totalBonus;
			const isCrit = rollResult.roll >= critRange;
			const isFumble = rollResult.roll === 1;

			// Roll damage
			const damageRoll = this._parseDamage(unarmedStrike.damage || "1d6", isCrit);
			const baseDamage = damageRoll.total + totalDamageBonus;

			// Apply Hand of Harm to the first non-fumble strike
			let harmOnThisStrike = 0;
			if (handOfHarmDamage > 0 && !handOfHarmApplied && !isFumble) {
				harmOnThisStrike = handOfHarmDamage;
				handOfHarmApplied = true;
			}

			results.push({roll: rollResult.roll, attackTotal, isCrit, isFumble, baseDamage, harmDamage: harmOnThisStrike, damageRolls: damageRoll.rolls, damageSides: damageRoll.sides});
		}

		// Build consolidated display with separated damage types
		const stateEffectLabel = this._getStateEffectLabel?.(hasAdvantage, hasDisadvantage) || "";
		const modeLabel = this._page.getModeLabel?.(rollMode || "normal") || "";
		const attackBonusStr = totalBonus >= 0 ? `+${totalBonus}` : `${totalBonus}`;

		const strikeLines = results.map((r, i) => {
			const num = i + 1;
			if (r.isFumble) {
				return `<div style="margin:3px 0"><strong>Strike ${num}:</strong> <span style="color:#dc3545">💀 Miss! (nat 1)</span></div>`;
			}
			const totalStrikeDmg = r.baseDamage + r.harmDamage;
			const harmNote = r.harmDamage ? ` + <strong style="color:#9b59b6">${r.harmDamage} necrotic</strong> = <strong>${totalStrikeDmg}</strong>` : "";
			if (r.isCrit) {
				const critDice = `[${r.damageRolls.join(", ")}]`;
				return `<div style="margin:3px 0"><strong>Strike ${num}:</strong> <span style="color:#e5c100">⚡ CRIT! ${r.attackTotal} to hit</span> — <strong style="color:#e5c100">${r.baseDamage}</strong> ${dmgType}${harmNote} <span style="opacity:0.7">(${critDice} double dice)</span></div>`;
			}
			return `<div style="margin:3px 0"><strong>Strike ${num}:</strong> ${r.attackTotal} to hit — <strong>${r.baseDamage}</strong> ${dmgType}${harmNote}</div>`;
		});

		const totalBaseDamage = results.reduce((sum, r) => sum + r.baseDamage, 0);
		const totalHarmDamage = results.reduce((sum, r) => sum + r.harmDamage, 0);
		const grandTotal = totalBaseDamage + totalHarmDamage;

		// Add healing lines if any strikes were replaced
		const healLines = healResults.map((r, i) => {
			const label = r.isSelf ? "Self" : "Other";
			return `<div style="margin:3px 0"><strong style="color:#28a745">Heal (${label}):</strong> [${r.rolls.join(", ")}]${r.modifier ? ` + ${r.modifier}` : ""} = <strong style="color:#28a745">${r.total} HP</strong>${r.conditionNote}</div>`;
		});

		const totalLine = totalHarmDamage
			? `${totalBaseDamage} ${dmgType} + ${totalHarmDamage} necrotic = ${grandTotal} total`
			: `${grandTotal} total damage`;
		const formulaLine = `<div style="margin-bottom:4px;opacity:0.7"><em>Attack ${attackBonusStr} to hit, ${unarmedStrike.damage}${totalDamageBonus >= 0 ? "+" : ""}${totalDamageBonus} damage per strike</em></div>`;
		const breakdown = formulaLine + strikeLines.join("") + healLines.join("");

		this._page._showDiceResult?.(
			`Flurry of Blows${modeLabel}${stateEffectLabel}`,
			totalLine,
			breakdown,
			"", "", {duration: 12000},
		);

		// Animate the aggregate damage dice across all strikes.
		const flurryGroups = [];
		for (const r of results) this._pushDiceGroup(flurryGroups, {sides: r.damageSides, rolls: r.damageRolls});
		void this._page.pAnimateDamageDice?.(flurryGroups);

		return true;
	}

	/**
	 * Show an interactive confirmation modal prompting to use Hand of Harm.
	 * Deducts 1 focus point on accept, marks used this turn.
	 * @returns {boolean} True if the user accepted and focus was deducted.
	 */
	/**
	 * Check if any weapon-modifier combat methods are configured for this weapon
	 * and prompt the user to activate one during the damage roll.
	 * Spends stamina on acceptance and creates the effect.
	 * @param {object} attack - The attack being rolled
	 * @returns {Promise<*>} The activated effect, or null
	 */
	async _promptUseCombatMethod (attack) {
		const methods = this._state.getCombatMethods?.() || [];
		const matchingMethods = methods.filter(m => {
			if (m.methodCategory !== "weaponModifier") return false;
			const remembered = this._state.getCombatMethodWeapon(m.name);
			return remembered?.weaponId === attack.id;
		});

		if (!matchingMethods.length) return null;

		for (const method of matchingMethods) {
			const cost = this._getMethodStaminaCost(method);
			const currentStamina = this._state.getStaminaCurrent();
			const dmgDesc = method.ongoingDamage || "effect";
			const saveDesc = method.ongoingSaveType
				? ` (${method.ongoingSaveType.charAt(0).toUpperCase() + method.ongoingSaveType.slice(1)} save to end)`
				: "";

			const canPayWithKi = this._state.canUseFocusForStamina?.() && (this._state.getKiPointsCurrent?.() ?? 0) >= cost;
			if (currentStamina < cost && !canPayWithKi) continue;

			const costLabel = currentStamina >= cost ? `${cost} EP` : `${cost} ki/focus`;
			const choices = [
				{name: "Yes", description: `Use ${method.name}: ${dmgDesc}${saveDesc} (costs ${costLabel})`},
				{name: "No", description: `Attack normally`},
			];

			const chosen = await this._showCombatActionChoiceModal({name: `⚔️ ${method.name}`}, choices);
			if (!chosen || chosen.name !== "Yes") continue;

			// Spend stamina (or ki)
			if (currentStamina >= cost) {
				this._state.setStaminaCurrent(currentStamina - cost);
			} else if (canPayWithKi) {
				if (!this._state.useFocusForStamina(cost)) continue;
			}
			this._updateStaminaDisplay();
			if (this._page?._features) this._page._features._renderResources();

			const calcs = this._state.getFeatureCalculations?.() || {};
			const saveDc = calcs.combatMethodDc || 10;

			const effect = {
				name: method.name,
				weaponId: attack.id,
				weaponName: attack.name,
				ongoingDamage: method.ongoingDamage || null,
				ongoingSaveType: method.ongoingSaveType || method.saveType || null,
				saveDc,
				alternativeEndCheck: method.alternativeEndCheck || null,
				description: method.entries ? JSON.stringify(method.entries) : "",
			};

			this._state.activateCombatMethodEffect(effect);
			this.renderCombatEffects();
			this._page._saveCurrentCharacter?.();

			JqueryUtil.doToast({type: "success", content: `${method.name} applied to ${attack.name}!`});
			return effect;
		}

		return null;
	}

	/**
	 * Prompt player to apply an active combat method effect (e.g. Wounding Strike) during a damage roll.
	 */
	async _promptApplyMethodEffect (effect) {
		const dmgDesc = effect.ongoingDamage ? `${effect.ongoingDamage} ongoing damage` : "effect";
		const saveDesc = effect.ongoingSaveType
			? ` (${effect.ongoingSaveType.charAt(0).toUpperCase() + effect.ongoingSaveType.slice(1)} save DC ${effect.saveDc} to end)`
			: "";

		const choices = [
			{name: "Yes", description: `Apply ${effect.name}: ${dmgDesc}${saveDesc}`},
			{name: "No", description: `Skip ${effect.name} this time`},
		];

		const fakeFeature = {name: effect.name};
		const chosen = await this._showCombatActionChoiceModal(fakeFeature, choices, () => {});
		return chosen?.name === "Yes";
	}

	async _promptHandOfHarm (calc) {
		const formula = calc.handOfHarmDamage;
		if (!formula) return false;

		const choices = [
			{name: "Yes", description: `Spend 1 Focus Point to deal ${formula} necrotic damage`},
			{name: "No", description: "Skip Hand of Harm this time"},
		];

		const fakeFeature = {name: "Hand of Harm"};
		const chosen = await this._showCombatActionChoiceModal(fakeFeature, choices, () => {});
		if (!chosen || chosen.name !== "Yes") return false;

		// Deduct focus point
		if (!this._state.useKiPoint(1)) {
			JqueryUtil.doToast({type: "warning", content: "Not enough focus points for Hand of Harm!"});
			return false;
		}

		this._handOfHarmUsedThisTurn = true;

		// Physician's Touch condition note
		if (calc.hasPhysiciansTouch) {
			JqueryUtil.doToast({type: "info", content: "Physician's Touch: target is also poisoned until end of your next turn"});
		}

		this.renderCombatResources();
		this._page._renderResources?.();
		this._page._saveCurrentCharacter?.();
		return true;
	}

	/**
	 * Execute Hand of Healing: roll healing dice and optionally apply to self.
	 * Shows Self/Other choice. Self applies heal; Other shows roll only.
	 * @param {object} calc - Feature calculations from getFeatureCalculations()
	 * @param {*} [opts] - Options: {free?: boolean, showResult?: boolean}
	 */
	async _executeHandOfHealing (calc, opts = {}) {
		const {free = false, showResult = true} = opts;
		const formula = calc.handOfHealingAmount;
		if (!formula) return null;

		// Show Self/Other choice
		const choices = [
			{name: "Self", description: "Heal yourself"},
			{name: "Another Creature", description: "Heal a creature you touch (roll only)"},
		];

		let chosen = null;
		const fakeFeature = {name: "Hand of Healing"};
		chosen = await this._showCombatActionChoiceModal(fakeFeature, choices, () => {});
		if (!chosen) return null;

		// Deduct focus point if not free
		if (!free) {
			if (!this._state.useKiPoint(1)) {
				JqueryUtil.doToast({type: "warning", content: "Not enough focus points for Hand of Healing!"});
				return null;
			}
			this.renderCombatResources();
			this._page._renderResources?.();
		}

		// Roll healing
		const healRoll = this._parseDamage(formula);
		const total = healRoll.total;
		const healGroups = [];
		this._pushDiceGroup(healGroups, healRoll);
		void this._page.pAnimateDamageDice?.(healGroups);

		// Physician's Touch condition note
		let conditionNote = "";
		if (calc.hasPhysiciansTouch && calc.physiciansTouchConditions?.length) {
			conditionNote = `<div style="margin-top:4px;opacity:0.85">✨ Physician's Touch: also end one of <strong>${calc.physiciansTouchConditions.join(", ")}</strong></div>`;
		}

		const isSelf = chosen.name === "Self";
		if (isSelf) {
			this._state.heal(total);
			this._page._renderHp?.();
			this._page._renderCombatStats?.();
		}

		if (showResult) {
			if (isSelf) {
				this._page._showDiceResult?.(
					"Hand of Healing (Self)",
					`+${total} HP`,
					`[${healRoll.rolls.join(", ")}]${healRoll.modifier ? ` + ${healRoll.modifier}` : ""} = ${total} HP restored${conditionNote}`,
				);
			} else {
				this._page._showDiceResult?.(
					"Hand of Healing",
					`${total} HP`,
					`[${healRoll.rolls.join(", ")}]${healRoll.modifier ? ` + ${healRoll.modifier}` : ""} = heal ${total} HP${conditionNote}`,
				);
			}
		}

		this._page._saveCurrentCharacter?.();
		return {total, rolls: healRoll.rolls, modifier: healRoll.modifier, isSelf, conditionNote};
	}

	/**
	 * Execute Hand of Harm: roll necrotic damage dice.
	 * @param {object} calc - Feature calculations from getFeatureCalculations()
	 * @param {object} [opts]
	 * @param {boolean} [opts.free=false] - If true, skip focus point cost (e.g. from Flurry)
	 */
	_executeHandOfHarm (calc, {free = false} = {}) {
		const formula = calc.handOfHarmDamage;
		if (!formula) return;

		// Deduct focus point if not free
		if (!free) {
			if (!this._state.useKiPoint(1)) {
				JqueryUtil.doToast({type: "warning", content: "Not enough focus points for Hand of Harm!"});
				return;
			}
			this.renderCombatResources();
			this._page._renderResources?.();
		}

		// Roll necrotic damage
		const damageRoll = this._parseDamage(formula);
		const total = damageRoll.total;
		const harmGroups = [];
		this._pushDiceGroup(harmGroups, damageRoll);
		void this._page.pAnimateDamageDice?.(harmGroups);

		// Mark used this turn
		this._handOfHarmUsedThisTurn = true;

		// Physician's Touch condition note
		let conditionNote = "";
		if (calc.hasPhysiciansTouch && calc.physiciansTouchConditions?.length) {
			conditionNote = `<div style="margin-top:4px;opacity:0.85">✨ Physician's Touch: also inflict <strong>poisoned</strong> until end of your next turn</div>`;
		}

		this._page._showDiceResult?.(
			"Hand of Harm",
			`${total} necrotic`,
			`[${damageRoll.rolls.join(", ")}]${damageRoll.modifier ? ` + ${damageRoll.modifier}` : ""} = ${total} necrotic damage${conditionNote}`,
		);

		this._page._saveCurrentCharacter?.();
	}

	/**
	 * C6: Show choice modal for Flurry of Healing and Harm.
	 * When using Flurry of Blows at level 11+, one unarmed strike can be
	 * replaced with Hand of Healing or Hand of Harm.
	 */
	async _showFlurryChoiceModal (feature, calc) {
		const martialArtsDie = calc.martialArtsDie || "1d6";
		const wisMod = this._state.getAbilityMod?.("wis") || 0;

		const choices = [
			{
				name: "Hand of Healing",
				description: `Restore ${martialArtsDie}+${wisMod} HP to a creature you touch`,
			},
			{
				name: "Hand of Harm",
				description: `Deal ${martialArtsDie}+${wisMod} necrotic damage (on unarmed hit)`,
			},
		];

		// Use onChoice as a no-op; handle the async work AFTER the modal resolves
		const chosen = await this._showCombatActionChoiceModal(feature, choices, () => {});

		if (chosen) {
			if (chosen.name === "Hand of Healing") {
				// Flurry healing: show Self/Other choice then roll
				await this._executeHandOfHealing(calc, {free: true});
			} else if (chosen.name === "Hand of Harm") {
				// Flurry harm: rolls directly (sync)
				this._executeHandOfHarm(calc, {free: true});
			}

			JqueryUtil.doToast({
				type: "info",
				content: `${feature.name}: Chose ${chosen.name}`,
			});
		}
	}

	/**
	 * C11: Show multi-target workflow modal for Whirlpool Strike.
	 * Lets user choose number of targets, pick an attack, roll each,
	 * and calculates escalating bonus damage per subsequent hit.
	 */
	async _showWhirlpoolStrikeModal (feature) {
		const {eleModalInner: modalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: `${feature.name} — Multi-Target Attack`,
			isMinHeight0: true,
			zIndex: 10003,
			isUncappedHeight: true,
		});

		// Get available melee attacks
		const attacks = (this._state.getAttacks?.() || []).filter(a =>
			a.isMelee || a.type === "melee" || (a.range && !a.range.includes("/")),
		);

		if (!attacks.length) {
			modalInner.append(e_({outer: `<div class="ve-muted p-2">No melee attacks available</div>`}));
			const closeBtn = e_({outer: `<button class="ve-btn ve-btn-default w-100 mt-2">Close</button>`});
			closeBtn.addEventListener("click", () => doClose(false));
			modalInner.append(closeBtn);
			await pGetResolved();
			return;
		}

		// Step 1: Choose number of creatures
		modalInner.append(e_({outer: `<div class="mb-2 ve-small"><strong>How many creatures?</strong> (each in reach)</div>`}));
		const numInput = e_({outer: `<input type="number" class="ve-form-control ve-input-sm mb-3" min="1" max="10" value="2" style="width: 80px;">`});
		modalInner.append(numInput);

		// Step 2: Choose weapon
		modalInner.append(e_({outer: `<div class="mb-2 ve-small"><strong>Choose weapon attack:</strong></div>`}));
		const select = e_({tag: "select", clazz: "ve-form-control ve-input-sm mb-3"});
		for (const atk of attacks) {
			const total = this._state.getAttackBonusBreakdown?.(atk)?.total || 0;
			select.append(e_({outer: `<option value="${atk.id}">${atk.name} (${total >= 0 ? "+" : ""}${total})</option>`}));
		}
		modalInner.append(select);

		// Step 3: Roll button and results
		const resultArea = e_({tag: "div", clazz: "charsheet__whirlpool-results"});
		modalInner.append(resultArea);

		const rollBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-primary mb-2">🎲 Roll Attacks</button>`});
		rollBtn.addEventListener("click", event => {
			const numTargets = Math.max(1, Math.min(10, parseInt(numInput.value) || 2));
			const selectedAtkId = select.value;
			const selectedAtk = attacks.find(a => String(a.id) === String(selectedAtkId)) || attacks[0];
			const bonus = (this._state.getAttackBonusBreakdown?.(selectedAtk)?.total || 0) - this._state._getExhaustionD20Penalty();
			const ability = this._state.getWeaponAbilityResolution(selectedAtk).ability;
			const mode = getAttackMode(this._state, `attack:melee:${ability}`, {attack: selectedAtk, event});
			const critRange = this._state.getCriticalRange?.({attack: selectedAtk}) || 20;

			resultArea.innerHTML = "";
			const rows = [];
			for (let i = 0; i < numTargets; i++) {
				const result = this._page.rollD20({mode, isAttack: true});
				const total = result.roll + bonus;
				const bonusDamage = i > 0 ? `+${i}d6` : "—";
				const critClass = result.roll >= critRange ? "text-success bold" : result.roll === 1 ? "text-danger bold" : "";
				rows.push(`<tr>
					<td>${i + 1}</td>
					<td class="${critClass}">${result.roll}</td>
					<td>${total}</td>
					<td>${bonusDamage}</td>
				</tr>`);
			}
			resultArea.innerHTML = `
				<table class="w-100 ve-small mb-2" style="border-collapse: collapse;">
					<thead><tr>
						<th class="p-1 border-bottom">Target</th>
						<th class="p-1 border-bottom">Roll</th>
						<th class="p-1 border-bottom">Total</th>
						<th class="p-1 border-bottom">Bonus Dmg</th>
					</tr></thead>
					<tbody>${rows.join("")}</tbody>
				</table>
				<div class="ve-muted ve-small">Bonus damage: 2nd target +1d6, 3rd +2d6, etc.</div>
			`;
		});
		modalInner.append(rollBtn);

		const closeBtn = e_({outer: `<button class="ve-btn ve-btn-default w-100 mt-2">Close</button>`});
		closeBtn.addEventListener("click", () => doClose(false));
		modalInner.append(closeBtn);

		await pGetResolved();
	}

	// endregion

	/**
	 * Parse a resource cost (ki/focus/stamina) from a feature's description.
	 * @param {object} feature - Feature object
	 * @param {"ki"|"focus"|"stamina"} resourceType - Resource type to parse
	 * @returns {number} Cost amount, or 0 if not found
	 */
	_parseResourceCost (feature, resourceType) {
		const desc = (feature?.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").toLowerCase();
		const patterns = {
			ki: /(\d+)\s*ki\s*point/i,
			focus: /(\d+)\s*focus\s*point/i,
			stamina: /(\d+)\s*stamina\s*point/i,
		};
		const match = desc.match(patterns[resourceType]);
		return match ? parseInt(match[1]) : 0;
	}

	/**
	 * Return variable point-spend metadata for a feature whose effect scales with
	 * the committed points. The chooser/consumer is generic; calculations own caps.
	 */
	_getVariablePointSpendConfig (feature, calc = {}) {
		switch ((feature?.name || "").trim().toLowerCase()) {
			case "searing arc strike":
				return {
					min: calc.searingArcStrikeCost || 2,
					max: calc.searingArcStrikeMaxCost || 2,
					resourceName: calc.focusPoints ? "Focus" : "Ki",
					describe: amount => `Cast Burning Hands at level ${Math.max(1, amount - 1)} (${amount + 1}d6 fire)`,
				};
			case "searing sunburst":
				return {
					min: 0,
					max: calc.searingSunburstMaxCost ?? 3,
					resourceName: calc.focusPoints ? "Focus" : "Ki",
					describe: amount => `${2 + (amount * 2)}d6 radiant damage`,
				};
			default:
				return null;
		}
	}

	async _pChooseVariablePointSpend (feature, config) {
		const available = this._state.getKiPointsCurrent?.() ?? 0;
		const min = Math.max(0, Number(config.min) || 0);
		const max = Math.min(Math.max(min, Number(config.max) || min), available);
		if (available < min) {
			JqueryUtil.doToast({
				type: "warning",
				content: `Not enough ${config.resourceName.toLowerCase()} points for ${feature.name}!`,
			});
			return null;
		}
		const choices = [];
		for (let amount = min; amount <= max; ++amount) {
			choices.push({
				id: `spend-${amount}`,
				amount,
				name: amount ? `Spend ${amount} ${config.resourceName}` : `Spend no ${config.resourceName}`,
				description: config.describe?.(amount) || "",
			});
		}
		const selected = await this._showCombatActionChoiceModal(feature, choices, () => {});
		return selected?.amount ?? null;
	}

	_executeFeatureAttackVolley (feature, {attack, count = 1} = {}) {
		if (!attack) return [];
		const attackBreakdown = this._state.getAttackBonusBreakdown?.(attack);
		const attackBonus = attackBreakdown?.total || 0;
		const damageBonus = (attackBreakdown?.effectiveAbility ?? this._state.getWeaponAbilityMod(attack))
			+ (this._state.getWeaponDisplayDamageBonus?.(attack) ?? (Number(attack.damageBonus) || 0));
		const critRange = this._state.getCriticalRange?.({attack}) || 20;
		const formula = `${attack.damage}${damageBonus >= 0 ? "+" : ""}${damageBonus}`;
		const results = [];
		for (let ix = 0; ix < count; ++ix) {
			results.push({
				attack: this._rollCombatActionDice(feature, {type: "attack", attackType: "attack:spell", attackBonus, critRange}),
				damage: this._rollCombatActionDice(feature, {type: "damage", formula, label: `${attack.damageType} damage`}),
			});
		}
		return results;
	}

	_executeFeatureSaveDamage (feature, {dc, saveAbility, damage, damageType, label}) {
		const save = this._rollCombatActionDice(feature, {type: "save", dc, saveAbility});
		const damageResult = this._rollCombatActionDice(feature, {
			type: "damage",
			formula: damage,
			label: `${label || feature.name} ${damageType || ""} damage`.trim(),
		});
		return {save, damage: damageResult};
	}

	/**
	 * Show a detail modal for a combat action feature.
	 * Shows full description, action type, resource cost, effects preview,
	 * interactive dice rolls, and a Use button.
	 */
	async _showCombatActionModal (feature) {
		const owner = this._page?._getResourceActionOwner?.();
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: feature.name,
			isMinHeight0: true,
			zIndex: 10002,
			isUncappedHeight: true,
		});

		// Action type
		const entry = this._page?._getActivatableAbilityForFeature?.(feature);
		const actionType = this._getFeatureActionType(feature, entry);
		let actionLabel = "Action";
		let actionIcon = "⚔️";
		if (actionType === "bonus") { actionLabel = "Bonus Action"; actionIcon = "⚡"; } else if (actionType === "reaction") { actionLabel = "Reaction"; actionIcon = "🔄"; } else if (actionType === "free") { actionLabel = "Free"; actionIcon = "✨"; }

		// Feature type badge
		const featureTypeBadge = feature.featureType
			? `<span class="badge badge-${this._getFeatureTypeBadgeClass(feature.featureType)} ml-2">${feature.featureType}</span>`
			: "";

		modalInner.append(e_({outer: `
			<div class="ve-flex-v-center mb-2">
				<span class="mr-1">${actionIcon}</span>
				<span class="badge badge-outline-secondary">${actionLabel}</span>
				${featureTypeBadge}
			</div>
		`}));

		// Resource cost line
		const kiCost = this._parseResourceCost(feature, "ki");
		const focusCost = this._parseResourceCost(feature, "focus");
		const staminaCost = this._parseResourceCost(feature, "stamina");
		const costParts = [];
		if (kiCost) costParts.push(`${kiCost} Ki Point${kiCost > 1 ? "s" : ""}`);
		if (focusCost) costParts.push(`${focusCost} Focus Point${focusCost > 1 ? "s" : ""}`);
		if (staminaCost) costParts.push(`${staminaCost} Stamina`);

		if (costParts.length) {
			const kiCurrent = this._state.getKiPointsCurrent?.() ?? 0;
			const kiMax = this._state.getKiPoints?.() ?? 0;
			modalInner.append(e_({outer: `
				<div class="mb-2 ve-muted ve-small">
					<strong>Cost:</strong> ${costParts.join(", ")}
					${(kiCost || focusCost) && kiMax > 0 ? ` <span class="ml-1">(${kiCurrent}/${kiMax} remaining)</span>` : ""}
				</div>
			`}));
		}

		// Uses line
		if (feature.uses && feature.uses.max > 0) {
			const rechargeIcon = feature.uses.recharge === "short" ? "☀️" : "🌙";
			modalInner.append(e_({outer: `
				<div class="mb-2 ve-muted ve-small">
					<strong>Uses:</strong> ${feature.uses.current}/${feature.uses.max}
					<span title="${feature.uses.recharge} rest">${rechargeIcon}</span>
				</div>
			`}));
		}

		// Description
		if (feature.description) {
			modalInner.append(e_({outer: `<div class="rd__b mb-3">${Renderer.get().render(feature.description)}</div>`}));
		} else if (feature.entries) {
			try {
				modalInner.append(e_({outer: `<div class="rd__b mb-3">${Renderer.get().render({type: "entries", entries: feature.entries})}</div>`}));
			} catch { /* fall through */ }
		}

		// Feature-specific content (strike counts, choice hints, range, etc.)
		const featureContent = this._getFeatureSpecificContent(feature);
		if (featureContent) modalInner.append(featureContent);

		// Effects preview section
		const effects = feature.combatActionEffects;
		if (effects) {
			const effectsSection = this._renderEffectsPreview(effects, feature);
			if (effectsSection) modalInner.append(effectsSection);
		}

		// Roll section (interactive dice)
		if (effects?.rollDice) {
			const rollSection = this._renderModalRollSection(effects.rollDice, feature);
			modalInner.append(rollSection);
		}

		// Use + Close buttons
		const canUse = this._isActionTypeAvailable(actionType)
			&& (this._page?._canUseFeature?.(feature, entry) ?? (!feature.uses || feature.uses.current > 0));

		const btnBar = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			<button class="ve-btn ve-btn-primary mr-2 charsheet__action-modal-use" ${!canUse ? "disabled" : ""}>Use</button>
			<button class="ve-btn ve-btn-default charsheet__action-modal-close">Close</button>
		</div>`;
		modalInner.append(btnBar);
		btnBar.querySelector(".charsheet__action-modal-use")?.addEventListener("click", async () => {
			doClose(false);
			if (owner && !owner.isCurrent()) return this._page._warnResourceChange();
			try {
				await this._useCombatAction(feature);
			} catch (ex) {
				// eslint-disable-next-line no-console
				console.error(`[CharSheet] Error using combat action from modal:`, ex);
			}
		});
		btnBar.querySelector(".charsheet__action-modal-close")?.addEventListener("click", () => doClose(false));
	}

	/**
	 * Render an effects preview section for the combat action modal.
	 * Shows what will happen when the action is used: conditions, temp HP, dice, etc.
	 * @param {object} effects - The combatActionEffects object
	 * @param {object} feature - The source feature
	 * @returns {*} The effects preview element, or null if nothing to show
	 */
	_renderEffectsPreview (effects, feature) {
		const lines = [];

		if (effects.applyCondition) {
			const cond = effects.applyCondition;
			const target = cond.self ? "Self" : "Target";
			const duration = cond.duration ? ` (${cond.duration})` : "";
			lines.push(`<span class="mr-1">🎯</span> <strong>Applies:</strong> ${cond.name}${duration} <span class="ve-muted">[${target}]</span>`);
		}

		if (effects.grantTempHp) {
			const hp = effects.grantTempHp;
			const amount = hp.value != null ? `${hp.value}` : hp.formula || "?";
			lines.push(`<span class="mr-1">💛</span> <strong>Grants:</strong> ${amount} Temporary HP`);
		}

		if (effects.removeCondition) {
			lines.push(`<span class="mr-1">✅</span> <strong>Removes:</strong> ${effects.removeCondition}`);
		}

		if (effects.activateState) {
			lines.push(`<span class="mr-1">⚡</span> <strong>Activates:</strong> ${effects.activateState}`);
		}

		if (effects.rollDice) {
			const dice = effects.rollDice;
			if (dice.type === "damage" && dice.formula) {
				lines.push(`<span class="mr-1">🗡️</span> <strong>Damage:</strong> ${dice.formula}${dice.label ? ` ${dice.label}` : ""}`);
			} else if (dice.type === "healing" && dice.formula) {
				lines.push(`<span class="mr-1">💚</span> <strong>Healing:</strong> ${dice.formula}`);
			}
		}

		if (effects.multiTarget) {
			lines.push(`<span class="mr-1">👥</span> <strong>Multi-target</strong>`);
		}

		if (!lines.length) return null;

		return e_({outer: `
			<div class="charsheet__action-modal-effects cs-combat-feature mb-3 ve-small">
				<div class="cs-combat-feature__title ve-muted mb-1">Effects on Use</div>
				${lines.map(l => `<div class="mb-1">${l}</div>`).join("")}
			</div>
		`});
	}

	/**
	 * Render an interactive dice roll section for the combat action modal.
	 * Shows attack roll, save DC, and damage/healing buttons with advantage indicator.
	 * @param {object} diceConfig - The rollDice portion of combatActionEffects
	 * @param {object} feature - The source feature
	 * @returns {*} The roll section element
	 */
	_renderModalRollSection (diceConfig, feature) {
		this._resolveCombatActionEffects({rollDice: diceConfig}, feature);
		const section = e_({outer: `<div class="charsheet__action-modal-rolls mb-3 p-2" style="background: var(--bg-faint, #f8f9fa); border-radius: 4px;"></div>`});
		section.append(e_({outer: `<div class="bold mb-2">🎲 Dice</div>`}));

		const rollMode = diceConfig.type === "attack"
			? getAttackMode(this._state, diceConfig.attackType || "attack:feature", {
				advantage: diceConfig.mode === "advantage",
				disadvantage: diceConfig.mode === "disadvantage",
			})
			: "normal";

		// Advantage/disadvantage indicator
		if (rollMode !== "normal") {
			const modeIcon = rollMode === "advantage" ? "🟢" : "🔴";
			const modeLabel = rollMode === "advantage" ? "Advantage" : "Disadvantage";
			section.append(e_({outer: `
				<div class="mb-2 ve-small">
					<span class="mr-1">${modeIcon}</span>
					<strong>${modeLabel}</strong> <span class="ve-muted">(from active states)</span>
				</div>
			`}));
		}

		const type = diceConfig.type || "damage";

		if (type === "attack") {
			const bonus = diceConfig.attackBonus || 0;
			const bonusStr = bonus >= 0 ? `+${bonus}` : `${bonus}`;
			const resultArea = e_({tag: "div", clazz: "charsheet__action-modal-roll-result mt-1"});

			const atkBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-primary mr-2">🎯 Roll Attack (d20${bonusStr})</button>`});
			atkBtn.addEventListener("click", event => {
				const result = this._rollCombatActionDice(feature, {...diceConfig, event});
				if (result) {
					const critClass = result.isNat20 ? "bold text-success" : result.isNat1 ? "bold text-danger" : "";
					const critLabel = result.isNat20 ? " — Critical Hit!" : result.isNat1 ? " — Critical Miss!" : "";
					resultArea.innerHTML = `<span class="${critClass}">${result.total}${critLabel}</span>`;
				}
			});

			const row = e_({tag: "div", clazz: "ve-flex-v-center"});
			row.append(atkBtn, resultArea);
			section.append(row);
		}

		if (type === "save") {
			const dc = diceConfig.dc || 10;
			const ability = diceConfig.saveAbility || "con";
			const abilityLabel = ability.charAt(0).toUpperCase() + ability.slice(1).toUpperCase();
			section.append(e_({outer: `
				<div class="charsheet__action-modal-save-prompt p-2 mb-1" style="border: 1px solid var(--color-warning, #f0ad4e); border-radius: 4px; background: var(--bg-warning-faint, #fff8e1);">
					<strong>DC ${dc} ${abilityLabel}</strong> saving throw
				</div>
			`}));
		}

		if ((type === "damage" || type === "healing") && diceConfig.formula) {
			const label = diceConfig.label || (type === "healing" ? "Healing" : "Damage");
			const icon = type === "healing" ? "💚" : "🗡️";
			const resultArea = e_({tag: "div", clazz: "charsheet__action-modal-roll-result mt-1"});

			const dmgBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-default">${icon} Roll ${label} (${diceConfig.formula})</button>`});
			dmgBtn.addEventListener("click", () => {
				const result = this._rollCombatActionDice(feature, diceConfig);
				if (result) {
					resultArea.innerHTML = `<strong>${result.total}</strong> <span class="ve-muted">[${result.rolls.join(", ")}]</span>`;
				}
			});

			const row = e_({tag: "div", clazz: "ve-flex-v-center mt-2"});
			row.append(dmgBtn, resultArea);
			section.append(row);
		}

		// Combined save + damage/healing (common pattern: "DC X save, then Nd6 damage")
		if (type === "save" && diceConfig.formula) {
			const label = diceConfig.label || "Damage";
			const resultArea = e_({tag: "div", clazz: "charsheet__action-modal-roll-result mt-1"});

			const dmgBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-default mt-1">🗡️ Roll ${label} (${diceConfig.formula})</button>`});
			dmgBtn.addEventListener("click", () => {
				const dmgConfig = {...diceConfig, type: "damage"};
				const result = this._rollCombatActionDice(feature, dmgConfig);
				if (result) {
					resultArea.innerHTML = `<strong>${result.total}</strong> <span class="ve-muted">[${result.rolls.join(", ")}]</span>`;
				}
			});

			const row = e_({tag: "div", clazz: "ve-flex-v-center mt-1"});
			row.append(dmgBtn, resultArea);
			section.append(row);
		}

		return section;
	}

	/**
	 * Get combat-classified features from FEATURE_CLASSIFICATION_OVERRIDES.
	 * Returns features whose classification is "combat" or "reaction".
	 * Used by both the combat tab and overview tab.
	 */
	getCombatClassifiedFeatures () {
		const features = this._state.getFeatures();
		const overrides = CharacterSheetState.FEATURE_CLASSIFICATION_OVERRIDES || {};
		return features.filter(f => {
			if (this._state.isFeatureActiveForCurrentForm?.(f) === false) return false;
			const nameLower = f.name?.toLowerCase() || "";
			// Fighter action features have their own dedicated panel (renderCombatFighter);
			// keep them out of the generic Overview Actions list so there is a single
			// interactive surface with the correct heal / stamina / Action-Surge logic.
			if (CharacterSheetCombat.FIGHTER_OWNED_COMBAT_FEATURES.includes(nameLower)) return false;
			const cls = overrides[nameLower];
			return cls === "combat" || cls === "reaction";
		});
	}

	/**
	 * Generate feature-specific contextual UI for the combat action modal.
	 * Returns element with additional guidance, strike counts, choice hints, etc.
	 * Uses getFeatureCalculations() to pull data-driven values.
	 * @param {object} feature - The combat action feature
	 * @returns {HTMLElement|null} Feature-specific content element, or null
	 */
	_getFeatureSpecificContent (feature) {
		const nameLower = feature.name?.toLowerCase() || "";
		const calc = this._state.getFeatureCalculations?.() || {};
		const lines = [];

		// --- C1: Flurry of Blows ---
		if (nameLower === "flurry of blows") {
			const strikes = calc.heightenedFlurryAttacks || 2;
			lines.push(`<span class="mr-1">👊</span> Make <strong>${strikes} unarmed strike${strikes > 1 ? "s" : ""}</strong> as a bonus action`);
			if (calc.hasHeightenedFocus && strikes === 3) {
				lines.push(`<span class="mr-1">✨</span> <span class="ve-muted">Heightened Focus: 3rd strike added</span>`);
			}
			if (calc.hasFlurryOfHealingAndHarm) {
				lines.push(`<span class="mr-1">🔄</span> You may replace one strike with <strong>Hand of Healing</strong> or <strong>Hand of Harm</strong>`);
			}
		}

		// --- C2: Patient Defense ---
		if (nameLower === "patient defense") {
			lines.push(`<span class="mr-1">🧘</span> Take the <strong>Dodge</strong> action as a <strong>bonus action</strong>`);
			if (calc.hasHeightenedFocus) {
				lines.push(`<span class="mr-1">✨</span> <span class="ve-muted">Heightened Focus: also take the <strong>Disengage</strong> action</span>`);
			}
		}

		// --- C3: Step of the Wind ---
		if (nameLower === "step of the wind") {
			lines.push(`<span class="mr-1">💨</span> <strong>Dash</strong> or <strong>Disengage</strong> as a bonus action`);
			lines.push(`<span class="mr-1">🦘</span> Jump distance <strong>doubled</strong> for this turn`);
			if (calc.hasHeightenedFocus) {
				const dist = calc.heightenedStepOfTheWindDistance || 20;
				lines.push(`<span class="mr-1">✨</span> <span class="ve-muted">Heightened Focus: Move one creature within 5 ft up to ${dist} ft</span>`);
			}
		}

		// --- TGTT Belly Dancer (Rogue) ---
		const isDancing = !!this._state.isDancing?.();
		if (nameLower === "dance of the country") {
			lines.push(`<span class="mr-1">🛡️</span> <strong>+${calc.danceAcBonus ?? 1} AC</strong> while Dancing (CHA mod, minimum +1)`);
			lines.push(`<span class="mr-1">🤸</span> <strong>Advantage</strong> on Dexterity (Acrobatics) while Dancing`);
			lines.push(`<span class="mr-1">🗡️</span> <strong>Sneak Attack</strong> in melee range <strong>without needing advantage</strong> while Dancing`);
			lines.push(`<span class="mr-1">😮‍💨</span> When the Dance ends: <strong>DC ${calc.danceEndSaveDc ?? 10} CON save</strong> or gain 1 level of exhaustion`);
			if (!isDancing) lines.push(`<span class="mr-1">💃</span> <span class="ve-muted">Not currently Dancing — activate it to apply these benefits.</span>`);
		}

		if (nameLower === "fluid step") {
			lines.push(`<span class="mr-1">💨</span> While Dancing you have the <strong>Disengage</strong> benefit`);
			lines.push(`<span class="mr-1">🚫</span> Other creatures <strong>can't gain the Disengage benefit</strong> from you while you Dance`);
			if (!isDancing) lines.push(`<span class="mr-1">💃</span> <span class="ve-muted">Requires an active Dance of the Country.</span>`);
		}

		if (nameLower === "tantalizing shivers") {
			const perfMod = this._state.getSkillModifier?.("performance") ?? 0;
			lines.push(`<span class="mr-1">💫</span> <strong>Bonus action while Dancing</strong>: Charisma (Performance) <strong>${perfMod >= 0 ? "+" : ""}${perfMod}</strong> contested by the target's Wisdom (Insight)`);
			lines.push(`<span class="mr-1">😵</span> On a win the creature is <strong>charmed &amp; incapacitated with speed 0</strong> for 1 round, and you have <strong>advantage</strong> on attacks against it`);
			if (!isDancing) lines.push(`<span class="mr-1">💃</span> <span class="ve-muted">Requires an active Dance of the Country.</span>`);
		}

		if (nameLower === "percussive strike") {
			lines.push(`<span class="mr-1">🥁</span> When your Dance begins, hostile creatures that can see you make a <strong>DC ${calc.percussiveStrikeDc ?? "—"} Wisdom save</strong>`);
			lines.push(`<span class="mr-1">🎯</span> On a failure you have <strong>advantage</strong> on attack rolls against it while the Dance lasts`);
			if (!isDancing) lines.push(`<span class="mr-1">💃</span> <span class="ve-muted">Requires an active Dance of the Country.</span>`);
		}

		if (nameLower === "bonus proficiency" && calc.hasConcealedWeapons) {
			lines.push(`<span class="mr-1">🎭</span> <strong>Expertise</strong> in Performance`);
			lines.push(`<span class="mr-1">🗡️</span> Weapons you hold count as <strong>Concealed</strong>: advantage on Dexterity (Sleight of Hand) checks to keep them hidden`);
		}

		// --- C7: Instant Step ---
		if (nameLower === "instant step") {
			const range = calc.instantStepRange || 60;
			const cost = calc.instantStepCost || 4;
			lines.push(`<span class="mr-1">⚡</span> Teleport up to <strong>${range} ft</strong> to an unoccupied space you can see`);
			lines.push(`<span class="mr-1">👻</span> <strong>Invisible</strong> until the start of your next turn`);
			lines.push(`<span class="mr-1">💎</span> Cost: <strong>${cost} stamina</strong>`);
		}

		// --- C8: Religious Training ---
		if (nameLower === "religious training") {
			lines.push(`<span class="mr-1">🙏</span> Spend stamina to gain temporary <strong>divine favor</strong>`);
			lines.push(`<span class="mr-1">💎</span> Variable cost: choose stamina amount on use`);
		}

		// --- C10: Wind Strike ---
		if (nameLower === "wind strike") {
			lines.push(`<span class="mr-1">🏹</span> Ranged weapon attack, <strong>20/60 ft</strong>`);
			lines.push(`<span class="mr-1">🟢</span> Roll with <strong>advantage</strong>`);
			lines.push(`<span class="mr-1">🎯</span> If both dice hit: add <strong>extra weapon damage die</strong>`);
		}

		// --- C11: Whirlpool Strike ---
		if (nameLower === "whirlpool strike") {
			lines.push(`<span class="mr-1">🌊</span> Attack <strong>multiple creatures</strong> in reach`);
			lines.push(`<span class="mr-1">🗡️</span> Choose a melee weapon attack to use`);
			lines.push(`<span class="mr-1">📈</span> Each subsequent hit: <strong>+1d6 bonus damage</strong>`);
		}

		// --- C4: Wall Walk (combat action aspect) ---
		if (nameLower === "wall walk") {
			lines.push(`<span class="mr-1">🕷️</span> Cast <strong>Spider Climb</strong> on self as a bonus action`);
			lines.push(`<span class="mr-1">💎</span> Cost: <strong>1 stamina</strong>`);
			lines.push(`<span class="mr-1">🔮</span> Duration: concentration, up to <strong>10 minutes</strong>`);
		}

		// --- Hand of Healing ---
		if (nameLower === "hand of healing") {
			const formula = calc.handOfHealingAmount || "?";
			lines.push(`<span class="mr-1">💚</span> Heal <strong>${formula}</strong> HP to a creature you touch`);
			lines.push(`<span class="mr-1">🎯</span> Choose <strong>Self</strong> (apply) or <strong>Other</strong> (roll only)`);
			if (calc.hasPhysiciansTouch) {
				lines.push(`<span class="mr-1">✨</span> <span class="ve-muted">Physician's Touch: also end one condition (${calc.physiciansTouchConditions?.join(", ")})</span>`);
			}
		}

		// --- Hand of Harm ---
		if (nameLower === "hand of harm") {
			const formula = calc.handOfHarmDamage || "?";
			lines.push(`<span class="mr-1">💀</span> Deal <strong>${formula}</strong> necrotic damage on unarmed strike hit`);
			lines.push(`<span class="mr-1">⚡</span> Once per turn`);
			if (calc.hasPhysiciansTouch) {
				lines.push(`<span class="mr-1">✨</span> <span class="ve-muted">Physician's Touch: also inflict <strong>poisoned</strong> until end of your next turn</span>`);
			}
		}

		if (nameLower === "radiant sun bolt") {
			lines.push(`<span class="mr-1">☀️</span> Make <strong>${calc.radiantSunBoltBonusActionAttacks || 2} Radiant Sun Bolt attacks</strong> as a bonus action`);
			lines.push(`<span class="mr-1">💎</span> Cost: <strong>${calc.radiantSunBoltBonusActionCost || 1} Ki</strong>`);
		}

		if (nameLower === "searing arc strike") {
			lines.push(`<span class="mr-1">🔥</span> Cast <strong>Burning Hands</strong> after the Attack action`);
			lines.push(`<span class="mr-1">📈</span> Spend <strong>${calc.searingArcStrikeCost || 2}–${calc.searingArcStrikeMaxCost || 2} Ki</strong> for spell levels 1–${calc.searingArcStrikeMaxSpellLevel || 1}`);
			lines.push(`<span class="mr-1">🎯</span> <strong>DC ${calc.searingArcStrikeDc}</strong> DEX save`);
		}

		if (nameLower === "searing sunburst") {
			lines.push(`<span class="mr-1">🌞</span> <strong>${calc.searingSunburstRadius || 20}-ft radius</strong> burst at a point within ${calc.searingSunburstRange || 150} ft`);
			lines.push(`<span class="mr-1">📈</span> Spend <strong>0–${calc.searingSunburstMaxCost ?? 3} Ki</strong> for 2d6–8d6 radiant damage`);
			lines.push(`<span class="mr-1">🎯</span> <strong>DC ${calc.searingSunburstDc}</strong> CON save`);
		}

		if (!lines.length) return null;

		return e_({outer: `
			<div class="charsheet__action-modal-specific cs-combat-feature mb-3 ve-small">
				${lines.map(l => `<div class="mb-1">${l}</div>`).join("")}
			</div>
		`});
	}

	_useActiveStateTrigger (stateTypeId, {skipActionCost = false} = {}) {
		const trigger = this._state.getActiveStateTrigger?.(stateTypeId);
		if (!trigger) return false;
		if (!skipActionCost && !this._isActionTypeAvailable(trigger.actionType)) {
			const actionName = trigger.actionType === "reaction" ? "Reaction" : trigger.actionType === "bonus" ? "Bonus Action" : "Action";
			JqueryUtil.doToast({type: "warning", content: `${actionName} already used this round.`});
			return false;
		}

		const effect = trigger.effect;
		if (effect.type === "communicationModes" || effect.type === "damageReduction") {
			return this._pUseChoiceActiveStateTrigger(trigger, {skipActionCost});
		}
		if (effect.type === "retaliationDamage") {
			const damage = effect.resolvedValue || 0;
			this._page._showDiceResult?.(
				`${trigger.stateName} — ${trigger.label}`,
				damage,
				`${damage} ${effect.damageType || ""} damage to the melee attacker`.trim(),
			);
		}
		if (effect.type === "summonBurst") {
			const roll = this._parseDamage(effect.resolvedDamage || "2d4");
			this._page._showDiceResult?.(
				`${trigger.stateName} — ${trigger.label}`,
				roll.total,
				`${effect.resolvedDamage} force damage; DEX save DC ${effect.resolvedDc} negates (chosen creatures within ${effect.range} ft)`,
			);
		}
		// Generic "one creature in my Emanation makes a save or takes damage (and
		// is pushed)" burst. Any state type can opt in by exposing an effect of
		// this shape; nothing here is Circle-of-the-Sea specific.
		if (effect.type === "saveDamageBurst") {
			const roll = this._parseDamage(effect.resolvedDamage || "1d6");
			const saveName = (effect.saveAbility || "con").toUpperCase();
			const detail = [
				`${effect.resolvedDamage} ${effect.damageType || ""} damage`.replace(/\s+/g, " ").trim(),
				`${saveName} save DC ${effect.resolvedDc} negates`,
				`one creature you can see in the ${effect.range}-ft Emanation`,
			];
			if (effect.pushDistance) {
				detail.push(`on a failure, ${effect.maxPushSize ? `${effect.maxPushSize} or smaller ` : ""}targets are pushed up to ${effect.pushDistance} ft away from you`);
			}
			this._page._showDiceResult?.(
				`${trigger.stateName} — ${trigger.label}`,
				roll.total,
				detail.join("; "),
			);
		}
		if (!skipActionCost) this._consumeActionType(trigger.actionType);
		this.renderCombatStates();
		return true;
	}

	async _pUseChoiceActiveStateTrigger (trigger, {skipActionCost = false} = {}) {
		const effect = trigger.effect;
		if (effect.type === "communicationModes") {
			const selected = await this._showCombatActionChoiceModal(
				{name: trigger.label},
				(effect.choices || []).map(choice => ({
					...choice,
					description: `${choice.description} Range: ${choice.range} feet.`,
				})),
				() => {},
			);
			if (!selected) return false;
			this._page._showDiceResult?.(
				`${trigger.stateName} — ${selected.name}`,
				`${selected.range} ft`,
				selected.description,
			);
		}
		if (effect.type === "damageReduction") {
			const selected = await this._showCombatActionChoiceModal(
				{name: trigger.label},
				(effect.damageTypes || []).map(type => ({
					id: type,
					name: `${type.charAt(0).toUpperCase()}${type.slice(1)} damage`,
					damageType: type,
				})),
				() => {},
			);
			if (!selected) return false;
			const roll = this._parseDamage(effect.resolvedDamage || "1d10");
			const reduction = Math.max(1, roll.total + (effect.resolvedValue || 0));
			this._page._showDiceResult?.(
				`${trigger.stateName} — ${trigger.label}`,
				reduction,
				`${effect.resolvedDamage} + WIS ${selected.damageType} damage reduction`,
			);
		}

		if (!skipActionCost) this._consumeActionType(trigger.actionType);
		this.renderCombatStates();
		return true;
	}

	/**
	 * Clean description text for tooltip display
	 */
	_cleanDescriptionForTooltip (description) {
		if (!description) return "";
		// Remove HTML tags and extra whitespace
		return description
			.replace(/<[^>]+>/g, "")
			.replace(/\s+/g, " ")
			.trim()
			.substring(0, 300) + (description.length > 300 ? "..." : "");
	}

	/**
	 * Collapse or expand a derived/utility combat card into a thin single-line
	 * affordance based on whether it has content. Empty Defenses / Conditions /
	 * Active-Combat-Effects cards otherwise stack as chunky "No active X" voids;
	 * when empty the section keeps its header (and any inline add button) while
	 * the body is hidden and a muted hint sits at the trailing edge. Paired with
	 * the .charsheet__section--combat-empty CSS in charactersheet.css.
	 * @param {HTMLElement|null} bodyEl The section's inner body container.
	 * @param {boolean} isEmpty Whether the card has no content to show.
	 * @param {string} [hintText] Trailing hint shown when collapsed (e.g. "None").
	 */
	_setCombatSectionEmpty (bodyEl, isEmpty, hintText = "None") {
		const section = bodyEl?.closest?.(".charsheet__section");
		if (!section) return;

		section.classList.toggle("charsheet__section--combat-empty", !!isEmpty);

		const title = section.querySelector(".charsheet__section-title");
		if (!title) return;

		let hint = title.querySelector(".charsheet__combat-empty-hint");
		if (isEmpty) {
			if (!hint) {
				hint = document.createElement("span");
				hint.className = "charsheet__combat-empty-hint";
				title.append(hint);
			}
			hint.textContent = hintText;
		} else if (hint) {
			hint.remove();
		}
	}

	/**
	 * Render active conditions in combat tab
	 */
	renderCombatConditions () {
		const container = document.getElementById("charsheet-combat-conditions");
		if (!container) return;

		// Now returns {name, source} objects
		const conditions = this._state.getConditions?.() || [];

		if (!conditions.length) {
			container.innerHTML = `<div class="ve-muted ve-text-center py-2">No active conditions</div>`;
			this._setCombatSectionEmpty(container, true);
			return;
		}

		this._setCombatSectionEmpty(container, false);

		container.innerHTML = "";

		for (const condObj of conditions) {
			const conditionName = condObj.name;
			const conditionSource = condObj.source;
			const conditionDef = CharacterSheetState.getConditionEffects(conditionName);

			const icon = conditionDef?.icon || "⚠️";
			const description = conditionDef?.description || conditionName;
			const sourceAbbr = Parser.sourceJsonToAbv(conditionSource);

			// Build tooltip with effects
			let tooltip = `${conditionName} (${sourceAbbr}): ${description}`;
			if (conditionDef?.effects?.length) {
				const effectList = conditionDef.effects.map(e => {
					if (e.type === "advantage") return `• Advantage on ${this._formatEffectTarget(e.target)}`;
					if (e.type === "disadvantage") return `• Disadvantage on ${this._formatEffectTarget(e.target)}`;
					if (e.type === "autoFail") return `• Auto-fail ${this._formatEffectTarget(e.target)}`;
					if (e.type === "setSpeed") return `• Speed set to ${e.value}`;
					if (e.type === "resistance") return `• Resistance to ${e.target}`;
					if (e.type === "bonus") return `• ${e.value >= 0 ? "+" : ""}${e.value} to ${this._formatEffectTarget(e.target)}`;
					if (e.type === "note") return `• ${e.value}`;
					return null;
				}).filter(Boolean);
				if (effectList) {
					tooltip += `\n${effectList.join("\n")}`;
				}
			}

			// Create hoverable condition link
			let conditionLink = conditionName;
			try {
				const hash = UrlUtil.encodeForHash([conditionName, conditionSource].join(HASH_LIST_SEP));
				const hoverAttrs = Renderer.hover.getHoverElementAttributes({page: UrlUtil.PG_CONDITIONS_DISEASES, source: conditionSource, hash: hash});
				conditionLink = `<a href="${UrlUtil.PG_CONDITIONS_DISEASES}#${hash}" ${hoverAttrs}>${conditionName}</a>`;
			} catch (e) {
				// Fall back to plain name if hover fails
				conditionLink = conditionName;
			}

			const condition = e_({outer: `
				<div class="charsheet__combat-condition badge badge-warning mr-1 mb-1" 
					title="${tooltip}" data-condition-name="${conditionName}" data-condition-source="${conditionSource}">
					${icon} <span class="charsheet__condition-name-link">${conditionLink}</span>
					<span class="charsheet__condition-source-badge">${sourceAbbr}</span>
					<span class="charsheet__condition-remove ml-1" title="Remove condition">&times;</span>
				</div>
			`});

			condition.querySelector(".charsheet__condition-remove")?.addEventListener("click", (/** @type {*} */ e) => {
				e.stopPropagation();
				// Now passes {name, source} object
				this._state.removeCondition?.({name: conditionName, source: conditionSource});
				this.renderCombatConditions();
				this.renderCombatEffects();
				this.renderCombatDefenses();
				this._page._renderConditions?.();
				this._page._saveCurrentCharacter?.();
				this._page._renderCharacter?.();
			});

			container.append(condition);
		}
	}

	/**
	 * Render defenses (resistances, immunities, vulnerabilities, condition immunities)
	 */
	async _showDefenseEditorModal () {
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Edit Defenses",
			isMinHeight0: true,
			isWidth100: true,
		});
		const content = e_({outer: `<div class="charsheet__defense-editor"></div>`});
		const groups = [
			{kind: "resistances", label: "Damage Resistances"},
			{kind: "immunities", label: "Damage Immunities"},
			{kind: "vulnerabilities", label: "Damage Vulnerabilities"},
		];

		const renderBody = () => {
			const manual = this._state.getManualDefenses?.() || {};
			const breakdown = this._state.getDefenseBreakdown?.() || {};
			const damageTypes = [...(this._state.constructor?.DAMAGE_TYPES || [])].sort();
			content.innerHTML = `
				<p class="ve-small ve-muted">Manual defenses can be changed here. Automatic defenses from features, items, upgrades, and active states are shown separately and remain owned by their source.</p>
				<div class="charsheet__defense-editor-columns">
					<div>
						<h5>Manual defenses</h5>
						${groups.map(group => {
		const entries = manual[group.kind] || [];
		return `
								<section class="charsheet__defense-editor-group">
									<label class="ve-bold" for="charsheet-defense-${group.kind}">${group.label}</label>
									<div class="charsheet__defense-editor-list">
										${entries.length
		? entries.map(type => `
												<span class="charsheet__defense-editor-entry">
													${this._formatDamageType(type)}
													<button type="button" class="ve-btn ve-btn-xxs ve-btn-danger" data-defense-action="remove" data-defense-kind="${group.kind}" data-defense-type="${type}" aria-label="Remove manual ${type} ${group.label.toLowerCase()}">&times;</button>
												</span>
											`).join("")
		: `<span class="ve-muted ve-small">None</span>`}
									</div>
									<div class="ve-flex-v-center mt-1">
										<select id="charsheet-defense-${group.kind}" class="form-control input-xs mr-1" data-defense-select="${group.kind}" aria-label="Add ${group.label.toLowerCase()}">
											${damageTypes.map(type => `<option value="${type}">${this._formatDamageType(type)}</option>`).join("")}
										</select>
										<button type="button" class="ve-btn ve-btn-xs ve-btn-primary" data-defense-action="add" data-defense-kind="${group.kind}">Add</button>
									</div>
								</section>
							`;
	}).join("")}
					</div>
					<div>
						<h5>Automatic defenses</h5>
						${groups.map(group => {
		const entries = (breakdown[group.kind] || []).filter(entry => entry.ownership === "automatic");
		return `
								<section class="charsheet__defense-editor-group">
									<div class="ve-bold">${group.label}</div>
									<div class="charsheet__defense-editor-list">
										${entries.length
		? entries.map(entry => `
												<span class="charsheet__defense-editor-entry charsheet__defense-editor-entry--automatic" title="${CharacterSheetClassUtils.escapeHtml(entry.source)}">
													${this._formatDamageType(entry.type)}
													<span class="ve-muted">— ${CharacterSheetClassUtils.escapeHtml(entry.source)}</span>
												</span>
											`).join("")
		: `<span class="ve-muted ve-small">None</span>`}
									</div>
								</section>
							`;
	}).join("")}
					</div>
				</div>
			`;
		};

		const refresh = () => {
			this.renderCombatDefenses();
			this._page._renderDefenses?.();
			this._page._renderOverviewDefenses?.();
			this._page._renderDamageIntakes?.();
			if (this._page.saveCharacter) this._page.saveCharacter();
			else this._page._saveCurrentCharacter?.();
			renderBody();
		};

		content.addEventListener("click", (event) => {
			const button = event.target.closest?.("[data-defense-action]");
			if (!button) return;
			const {defenseAction: action, defenseKind: kind, defenseType: type} = button.dataset;
			if (action === "remove") {
				if (this._state.removeManualDefense?.(kind, type)) refresh();
				return;
			}
			if (action === "add") {
				const select = content.querySelector(`[data-defense-select="${kind}"]`);
				if (select?.value && this._state.addManualDefense?.(kind, select.value)) refresh();
			}
		});

		renderBody();
		modalInner.append(content);
		const footer = ee`<div class="ve-flex-v-center ve-flex-h-right mt-2"><button type="button" class="ve-btn ve-btn-primary">Done</button></div>`;
		modalInner.append(footer);
		footer.querySelector("button")?.addEventListener("click", () => doClose(false));
	}

	renderCombatDefenses () {
		// Get base defenses from character state
		const effectiveDefenses = this._state.getEffectiveDefenses?.() || {};
		const resistances = effectiveDefenses.resistances || this._state.getResistances?.() || [];
		const conditionalResistances = effectiveDefenses.conditionalResistances || [];
		const immunities = effectiveDefenses.immunities || this._state.getImmunities?.() || [];
		const vulnerabilities = effectiveDefenses.vulnerabilities || this._state.getVulnerabilities?.() || [];
		const conditionImmunities = effectiveDefenses.conditionImmunities || this._state.getConditionImmunities?.() || [];
		const spellImmunities = effectiveDefenses.spellImmunities || this._state.getItemDefenses?.()?.spellImmunities || [];
		const breakdown = effectiveDefenses.breakdown || this._state.getDefenseBreakdown?.() || {};
		const allResistances = [...new Set(resistances)];
		const allImmunities = [...new Set(immunities)];
		const allVulnerabilities = [...new Set(vulnerabilities)];
		const allConditionImmunities = [...new Set(conditionImmunities)];
		const getSourceTitle = (kind, type, fallback) => {
			const sources = [...new Set((breakdown[kind] || []).filter(entry => entry.type === type).map(entry => entry.source))];
			return sources.length ? sources.join(", ") : fallback;
		};

		// Render resistances
		const resistancesEl = document.getElementById("charsheet-resistances");
		if (resistancesEl) {
			if (allResistances.length || conditionalResistances.length) {
				const unconditionalHtml = allResistances.map(r => {
					const title = CharacterSheetClassUtils.escapeHtml(getSourceTitle("resistances", r, "Resistance"));
					return `<span class="badge badge-success mr-1" title="${title}">${this._formatDamageType(r)}</span>`;
				}).join("");
				const conditionalHtml = conditionalResistances.map(r => {
					const condition = CharacterSheetClassUtils.escapeHtml(r.conditional);
					return `<span class="badge badge-warning mr-1" title="Conditional resistance: ${condition}">${this._formatDamageType(r.type)} (${condition})</span>`;
				}).join("");
				resistancesEl.innerHTML = unconditionalHtml + conditionalHtml;
			} else {
				resistancesEl.innerHTML = `<span class="ve-muted">—</span>`;
			}
		}

		// Render immunities (damage)
		const immunitiesEl = document.getElementById("charsheet-immunities");
		if (immunitiesEl) {
			if (allImmunities.length) {
				immunitiesEl.innerHTML = allImmunities.map(i => {
					const title = CharacterSheetClassUtils.escapeHtml(getSourceTitle("immunities", i, "Immunity"));
					return `<span class="badge badge-primary mr-1" title="${title}">${this._formatDamageType(i)}</span>`;
				}).join("");
			} else {
				immunitiesEl.innerHTML = `<span class="ve-muted">—</span>`;
			}
		}

		// Render vulnerabilities
		const vulnerabilitiesEl = document.getElementById("charsheet-vulnerabilities");
		if (vulnerabilitiesEl) {
			if (allVulnerabilities.length) {
				vulnerabilitiesEl.innerHTML = allVulnerabilities.map(v =>
					`<span class="badge badge-danger mr-1" title="${CharacterSheetClassUtils.escapeHtml(getSourceTitle("vulnerabilities", v, "Vulnerability"))}">${this._formatDamageType(v)}</span>`,
				).join("");
			} else {
				vulnerabilitiesEl.innerHTML = `<span class="ve-muted">—</span>`;
			}
		}

		// Add condition immunities section if not exists
		let condImmunities = document.getElementById("charsheet-condition-immunities");
		if (!condImmunities && allConditionImmunities.length) {
			// Add condition immunities row dynamically
			const defenses = document.getElementById("charsheet-combat-defenses");
			if (defenses) {
				defenses.insertAdjacentHTML("beforeend", `
					<div class="charsheet__defense-row">
						<span class="charsheet__defense-label">Condition Immunities:</span>
						<span class="charsheet__defense-value" id="charsheet-condition-immunities">—</span>
					</div>
				`);
				condImmunities = document.getElementById("charsheet-condition-immunities");
			}
		}

		if (condImmunities) {
			if (allConditionImmunities.length) {
				// Get condition sources for hover support
				const conditionsList = this._page?.getConditionsListUnique?.() || this._page?.getConditionsList?.() || [];
				const conditionSourceMap = new Map();
				conditionsList.forEach(c => {
					if (!conditionSourceMap.has(c.name.toLowerCase())) {
						conditionSourceMap.set(c.name.toLowerCase(), c.source);
					}
				});

				condImmunities.innerHTML = allConditionImmunities.map(c => {
					const conditionSource = conditionSourceMap.get(c.toLowerCase()) || Parser.SRC_XPHB;
					const displayName = c.charAt(0).toUpperCase() + c.slice(1);

					// Create hoverable link
					let conditionContent = displayName;
					try {
						const hash = UrlUtil.encodeForHash([c, conditionSource].join(HASH_LIST_SEP));
						const hoverAttrs = Renderer.hover.getHoverElementAttributes({
							page: UrlUtil.PG_CONDITIONS_DISEASES,
							source: conditionSource,
							hash: hash,
						});
						conditionContent = `<a href="${UrlUtil.PG_CONDITIONS_DISEASES}#${hash}" ${hoverAttrs} class="charsheet__condition-immune-link">${displayName}</a>`;
					} catch {
						// Fall back to plain name if hover fails
						conditionContent = displayName;
					}

					return `<span class="badge badge-info mr-1" title="Condition immunity">${conditionContent}</span>`;
				}).join("");
			} else {
				condImmunities.innerHTML = `<span class="ve-muted">—</span>`;
			}
		}

		// Spell-by-name immunities (item choices like Threefold Spellward)
		let spellImmunitiesEl = document.getElementById("charsheet-spell-immunities");
		if (!spellImmunitiesEl && spellImmunities.length) {
			const defenses = document.getElementById("charsheet-combat-defenses");
			if (defenses) {
				defenses.insertAdjacentHTML("beforeend", `
					<div class="charsheet__defense-row">
						<span class="charsheet__defense-label">Spell Immunities:</span>
						<span class="charsheet__defense-value" id="charsheet-spell-immunities">—</span>
					</div>
				`);
				spellImmunitiesEl = document.getElementById("charsheet-spell-immunities");
			}
		}
		if (spellImmunitiesEl) {
			if (spellImmunities.length) {
				spellImmunitiesEl.innerHTML = spellImmunities.map(s => {
					const name = s.name || "Spell";
					const src = s.itemSource ? ` (${s.itemSource})` : "";
					return `<span class="badge badge-primary mr-1" title="Immune to this spell${src}">${name}</span>`;
				}).join("");
			} else {
				spellImmunitiesEl.innerHTML = `<span class="ve-muted">—</span>`;
			}
		}

		// Collapse the whole Defenses card to a thin affordance when the
		// character has no resistances/immunities/vulnerabilities at all.
		const defensesBody = document.getElementById("charsheet-combat-defenses");
		const hasAnyDefenses = allResistances.length || allImmunities.length
			|| allVulnerabilities.length || allConditionImmunities.length
			|| spellImmunities.length;
		this._setCombatSectionEmpty(defensesBody, !hasAnyDefenses);
	}

	/**
	 * Format damage type for display
	 */
	_formatDamageType (type) {
		if (!type) return "Unknown";
		// Strip "damage:" prefix if present, then capitalize first letter
		const clean = type.replace(/^damage:/i, "").trim();
		if (/^spell$/i.test(clean)) return "Spell damage";
		// Handle compound types like "bludgeoning, piercing, and slashing"
		return clean.split(/,\s*/).map(t => t.trim().charAt(0).toUpperCase() + t.trim().slice(1)).join(", ");
	}

	/**
	 * Human label for combat-effect targets (including item-granted passive defenses).
	 * @param {string} target
	 * @returns {string}
	 */
	_formatCombatEffectTarget (target) {
		if (!target) return "Unknown";
		const map = {
			"attacksAgainst": "Attacks Against You",
			"spellAttacksAgainst": "Spell Attacks Against You",
			"rangedAttacksAgainst": "Ranged Attacks Against You",
			"meleeAttacksAgainst": "Melee Attacks Against You",
			"allyAttacksAndSaves": "Allies' Attacks & Saves (aura)",
			"allyAttacks": "Allies' Attacks (aura)",
			"allySaves": "Allies' Saves (aura)",
		};
		if (map[target]) return map[target];
		return this._formatEffectTarget?.(target) || String(target).replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase());
	}

	/**
	 * Item suppression whose timing or external movement restriction the player must declare.
	 */
	_renderItemCombatEffectControls (container) {
		const statuses = this._state.getItemCombatEffectStatuses?.().filter(effect => effect.suppressionLabel) || [];
		if (!statuses.length) return;
		const escape = CharacterSheetModal._escapeHtml;
		const group = e_({outer: `<div class="charsheet__effect-group mb-2">
			<div class="ve-small ve-muted mb-1">Incoming attacks: tell the attacker which effects apply. The sheet does not change another creature's dice.</div>
		</div>`});
		const refresh = itemId => {
			this.renderCombatEffects();
			[...container.querySelectorAll("[data-item-combat-status]")]
				.find(row => row.dataset.itemCombatStatus === itemId)?.querySelector("input")?.focus();
			this._page.saveCharacter();
		};
		for (const effect of statuses) {
			const row = e_({outer: `<div class="mb-2" data-item-combat-status="${escape(effect.itemId)}">
				<div><strong>${escape(effect.source)}</strong>: ${effect.active ? "Active" : `Suppressed - ${escape(effect.reasons.join("; "))}`}</div>
				<label class="ve-flex-v-center ve-small">
					<input type="checkbox" class="mr-1" data-item-combat-suppress ${effect.manuallySuppressed ? "checked" : ""}>
					${escape(effect.suppressionLabel)}
				</label>
				${effect.damageSuppressed ? `<button type="button" class="ve-btn ve-btn-default ve-btn-xs" data-item-combat-turn-start>My turn starts: restore displacement</button>` : ""}
			</div>`});
			row.querySelector("[data-item-combat-suppress]").addEventListener("change", event => {
				if (!this._state.setItemCombatEffectSuppressed(effect.itemId, effect.effectType, event.target.checked)) {
					JqueryUtil.doToast({type: "danger", content: "This item effect is no longer available."});
				}
				refresh(effect.itemId);
			});
			row.querySelector("[data-item-combat-turn-start]")?.addEventListener("click", () => {
				this._state.resetItemCombatEffectsAtTurnStart();
				refresh(effect.itemId);
			});
			group.append(row);
		}
		container.append(group);
	}

	/**
	 * Render active combat effects from states, conditions, and features
	 */
	renderCombatEffects () {
		const container = document.getElementById("charsheet-combat-effects");
		if (!container) return;

		// Get all active state effects
		const stateEffects = this._state.getActiveStateEffects?.() || [];

		// Get conditions
		const conditions = this._state.getConditions?.() || [];

		// Process advantage/disadvantage effects
		const advantageTypes = new Map(); // rollType -> [sources]
		const disadvantageTypes = new Map();
		const bonusEffects = []; // {target, value, source}
		const otherEffects = []; // misc effects like speed changes

		// Separate effects: "attacksAgainst" means attacks AGAINST you (enemies' rolls)
		// Regular advantage/disadvantage applies to YOUR rolls
		const enemyAdvantageAgainst = new Map(); // Enemies have advantage attacking you
		const enemyDisadvantageAgainst = new Map(); // Enemies have disadvantage attacking you

		// Item-granted passive combat effects (e.g. combat:disadvantage:spellAttacksAgainst)
		const itemCombatEffects = this._state.getItemDefenses?.()?.combatEffects || [];
		for (const d of itemCombatEffects) {
			const source = d.source || d.name || "Item";
			const target = d.target;
			if (!target) continue;
			if (d.type === "note") {
				otherEffects.push({
					icon: "📝",
					text: d.name || target,
					source,
					type: "itemNote",
					detail: target,
				});
				continue;
			}
			if (d.type === "disadvantage" && String(target).includes("Against")) {
				if (!enemyDisadvantageAgainst.has(target)) enemyDisadvantageAgainst.set(target, []);
				enemyDisadvantageAgainst.get(target).push(source);
			} else if (d.type === "advantage" && String(target).includes("Against")) {
				if (!enemyAdvantageAgainst.has(target)) enemyAdvantageAgainst.set(target, []);
				enemyAdvantageAgainst.get(target).push(source);
			} else if (d.type === "disadvantage") {
				if (!disadvantageTypes.has(target)) disadvantageTypes.set(target, []);
				disadvantageTypes.get(target).push(source);
			} else if (d.type === "advantage") {
				if (!advantageTypes.has(target)) advantageTypes.set(target, []);
				advantageTypes.get(target).push(source);
			}
		}

		for (const effect of stateEffects) {
			const source = effect.stateName || "Active State";

			switch (effect.type) {
				case "advantage":
					// Check if this is "attacks against" (enemy's advantage) vs your own advantage
					if (effect.target?.includes("Against")) {
						if (!enemyAdvantageAgainst.has(effect.target)) enemyAdvantageAgainst.set(effect.target, []);
						enemyAdvantageAgainst.get(effect.target).push(source);
					} else {
						if (!advantageTypes.has(effect.target)) advantageTypes.set(effect.target, []);
						advantageTypes.get(effect.target).push(source);
					}
					break;
				case "disadvantage":
					// Check if this is "attacks against" (enemy's disadvantage) vs your own disadvantage
					if (effect.target?.includes("Against")) {
						if (!enemyDisadvantageAgainst.has(effect.target)) enemyDisadvantageAgainst.set(effect.target, []);
						enemyDisadvantageAgainst.get(effect.target).push(source);
					} else {
						if (!disadvantageTypes.has(effect.target)) disadvantageTypes.set(effect.target, []);
						disadvantageTypes.get(effect.target).push(source);
					}
					break;
				case "bonus":
					if (effect.value) {
						bonusEffects.push({
							target: effect.target,
							value: effect.value,
							source: source,
						});
					}
					break;
				case "speed":
					if (effect.value !== undefined) {
						otherEffects.push({
							icon: "🏃",
							text: `Speed ${effect.value >= 0 ? "+" : ""}${effect.value} ft`,
							source: source,
							type: "speed",
						});
					}
					break;
				case "ac":
					if (effect.value) {
						bonusEffects.push({
							target: "AC",
							value: effect.value,
							source: source,
						});
					}
					break;
				case "attackRoll":
					if (effect.value) {
						bonusEffects.push({
							target: "Attack Rolls",
							value: effect.value,
							source: source,
						});
					}
					break;
				case "damageRoll":
					if (effect.value) {
						bonusEffects.push({
							target: "Damage",
							value: effect.value,
							source: source,
						});
					}
					break;
				case "autoFail":
					otherEffects.push({
						icon: "❌",
						text: `Auto-fail ${this._formatEffectTarget(effect.target)}`,
						source: source,
						type: "negative",
					});
					break;
				case "incapacitated":
					otherEffects.push({
						icon: "💫",
						text: "Incapacitated (can't take actions/reactions)",
						source: source,
						type: "negative",
					});
					break;
				case "speedZero":
					otherEffects.push({
						icon: "🚫",
						text: "Speed is 0",
						source: source,
						type: "negative",
					});
					break;
			}
		}

		// Build HTML
		container.innerHTML = "";
		this._renderItemCombatEffectControls(container);

		// Advantage section
		if (advantageTypes.size > 0) {
			const advSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			advSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-success mb-1">⬆️ Advantage On:</div>`);
			for (const [target, sources] of advantageTypes) {
				advSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-success mr-1 mb-1" title="From: ${sources.join(", ")}">
						${this._formatEffectTarget(target)}
					</div>
				`);
			}
			container.append(advSection);
		}

		// Disadvantage section
		if (disadvantageTypes.size > 0) {
			const disadvSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			disadvSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-danger mb-1">⬇️ Disadvantage On:</div>`);
			for (const [target, sources] of disadvantageTypes) {
				disadvSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-danger mr-1 mb-1" title="From: ${sources.join(", ")}">
						${this._formatEffectTarget(target)}
					</div>
				`);
			}
			container.append(disadvSection);
		}

		// Bonus section
		if (bonusEffects.length > 0) {
			const bonusSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			bonusSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-primary mb-1">📊 Bonuses:</div>`);
			for (const bonus of bonusEffects) {
				const sign = bonus.value >= 0 ? "+" : "";
				bonusSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-primary mr-1 mb-1" title="From: ${bonus.source}">
						${bonus.target} ${sign}${bonus.value}
					</div>
				`);
			}
			container.append(bonusSection);
		}

		// Other effects (negative effects, speed changes, etc.)
		if (otherEffects.length > 0) {
			const otherSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			otherSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-warning mb-1">⚠️ Other Effects:</div>`);
			for (const effect of otherEffects) {
				const badgeClass = effect.type === "negative"
					? "badge-danger"
					: (effect.type === "speed" ? "badge-info" : (effect.type === "itemNote" ? "badge-success" : "badge-secondary"));
				const title = (effect.detail || `From: ${effect.source || ""}`).replace(/"/g, "&quot;");
				otherSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge ${badgeClass} mr-1 mb-1" title="${title}">
						${effect.icon} ${effect.text}${effect.source && effect.type === "itemNote" ? ` (${effect.source})` : ""}
					</div>
				`);
			}
			container.append(otherSection);
		}

		// Enemy advantage against you (defensive: they have advantage)
		if (enemyAdvantageAgainst.size > 0) {
			const enemyAdvSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			enemyAdvSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-danger mb-1">⚠️ Enemies Have Advantage On:</div>`);
			for (const [target, sources] of enemyAdvantageAgainst) {
				enemyAdvSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-danger mr-1 mb-1" title="From: ${sources.join(", ")}">
						${this._formatCombatEffectTarget(target)}
					</div>
				`);
			}
			container.append(enemyAdvSection);
		}

		// Enemy disadvantage against you (defensive: they have disadvantage)
		if (enemyDisadvantageAgainst.size > 0) {
			const enemyDisadvSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			enemyDisadvSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-success mb-1">🛡️ Enemies Have Disadvantage On:</div>`);
			for (const [target, sources] of enemyDisadvantageAgainst) {
				enemyDisadvSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-success mr-1 mb-1" title="From: ${sources.join(", ")}">
						${this._formatCombatEffectTarget(target)}
					</div>
				`);
			}
			container.append(enemyDisadvSection);
		}

		// Critical hit ranges are attack-scoped. Group equal thresholds without implying
		// that one improved weapon changes every other attack.
		const attackCriticalRanges = new Map();
		for (const attack of this._cachedAttacks || []) {
			const threshold = this._state.getCriticalRange?.({attack}) || 20;
			if (threshold >= 20) continue;
			if (!attackCriticalRanges.has(threshold)) attackCriticalRanges.set(threshold, []);
			attackCriticalRanges.get(threshold).push(attack.name || "Attack");
		}
		const broadCriticalRange = this._state.getCriticalRange?.({kind: "spell", includeItemThreshold: false}) || 20;
		if (attackCriticalRanges.size || broadCriticalRange < 20) {
			const critSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			critSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-warning mb-1">⚔️ Critical Hit Range:</div>`);
			if (broadCriticalRange < 20) {
				critSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-warning mr-1 mb-1" title="Broad active effect">
						All attacks: ${broadCriticalRange}-20
					</div>
				`);
			}
			for (const [threshold, names] of [...attackCriticalRanges.entries()].sort((a, b) => a[0] - b[0])) {
				critSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-warning mr-1 mb-1" title="${names.join(", ")}">
						${names.join(", ")}: ${threshold}-20
					</div>
				`);
			}
			container.append(critSection);
		}

		// Temp HP display with source
		const tempHp = this._state.getTempHp?.() || 0;
		const tempHpSource = this._state.getTempHpOwner?.()?.name || this._state._data?.tempHpSource;
		if (tempHp > 0 && tempHpSource) {
			const tempHpSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			tempHpSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-info mb-1">💙 Temporary HP:</div>`);
			tempHpSection.insertAdjacentHTML("beforeend", `
				<div class="charsheet__effect-item badge badge-info mr-1 mb-1" title="From: ${tempHpSource}">
					${tempHp} THP (${tempHpSource})
				</div>
			`);
			container.append(tempHpSection);
		}

		// Conditional modifiers section (show available conditional bonuses)
		const conditionalAttack = this._state.getConditionalModifiersByType?.("attack") || [];
		const conditionalDamage = this._state.getConditionalModifiersByType?.("damage") || [];
		const allConditionals = [...conditionalAttack, ...conditionalDamage];
		if (allConditionals.length > 0) {
			const conditionalSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			conditionalSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-secondary mb-1">📝 Conditional Bonuses:</div>`);
			for (const mod of allConditionals) {
				const condText = this._state.formatConditionalText?.(mod) || mod.conditional;
				const sign = mod.value >= 0 ? "+" : "";
				const typeLabel = mod.type === "attack" ? "atk" : "dmg";
				conditionalSection.insertAdjacentHTML("beforeend", `
					<div class="charsheet__effect-item badge badge-secondary mr-1 mb-1" title="From: ${mod.name}">
						${sign}${mod.value} ${typeLabel} (${condText})
					</div>
				`);
			}
			container.append(conditionalSection);
		}

		// Item-granted defenses display (resistances, immunities, etc. from magic items)
		const itemDefenses = this._state.getItemDefenses?.() || {};
		const hasItemDefenses = (itemDefenses.resist?.length > 0) || (itemDefenses.immune?.length > 0) || (itemDefenses.vulnerable?.length > 0) || (itemDefenses.conditionImmune?.length > 0) || (itemDefenses.spellImmunities?.length > 0) || (itemDefenses.combatEffects?.length > 0) || (itemDefenses.regeneration?.length > 0);
		if (hasItemDefenses) {
			const defSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			defSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold text-info mb-1">🛡️ Magic Item Defenses:</div>`);

			if (itemDefenses.resist?.length) {
				for (const d of itemDefenses.resist) {
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-info mr-1 mb-1" title="From: ${d.source}">
							Resist ${this._formatDamageType(d.type)} (${d.source})
						</div>
					`);
				}
			}
			if (itemDefenses.immune?.length) {
				for (const d of itemDefenses.immune) {
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-success mr-1 mb-1" title="From: ${d.source}">
							Immune ${this._formatDamageType(d.type)} (${d.source})
						</div>
					`);
				}
			}
			if (itemDefenses.vulnerable?.length) {
				for (const d of itemDefenses.vulnerable) {
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-danger mr-1 mb-1" title="From: ${d.source}">
							Vulnerable ${this._formatDamageType(d.type)} (${d.source})
						</div>
					`);
				}
			}
			if (itemDefenses.conditionImmune?.length) {
				for (const d of itemDefenses.conditionImmune) {
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-warning mr-1 mb-1" title="From: ${d.source}">
							Immune to ${d.type.toTitleCase()} (${d.source})
						</div>
					`);
				}
			}
			if (itemDefenses.spellImmunities?.length) {
				for (const d of itemDefenses.spellImmunities) {
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-primary mr-1 mb-1" title="From: ${d.itemSource || "item"}">
							Immune to ${d.name}${d.itemSource ? ` (${d.itemSource})` : ""}
						</div>
					`);
				}
			}
			if (itemDefenses.combatEffects?.length) {
				for (const d of itemDefenses.combatEffects) {
					if (d.type === "note") {
						const title = (d.name || d.source || "Item").replace(/"/g, "&quot;");
						const body = (d.target || d.name || "").replace(/"/g, "&quot;");
						defSection.insertAdjacentHTML("beforeend", `
							<div class="charsheet__effect-item badge badge-success mr-1 mb-1" title="${body}">
								📝 ${title}${d.source && d.name !== d.source ? ` (${d.source})` : ""}
							</div>
						`);
						continue;
					}
					const verb = d.type === "disadvantage" ? "Disadv." : (d.type === "advantage" ? "Adv." : d.type);
					const targetLabel = this._formatCombatEffectTarget(d.target);
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-success mr-1 mb-1" title="From: ${d.source}">
							${verb} ${targetLabel}${d.source ? ` (${d.source})` : ""}
						</div>
					`);
				}
			}
			if (itemDefenses.regeneration?.length) {
				for (const d of itemDefenses.regeneration) {
					const cond = d.condition ? ` — ${d.condition}` : "";
					defSection.insertAdjacentHTML("beforeend", `
						<div class="charsheet__effect-item badge badge-success mr-1 mb-1" title="Start of turn${cond}">
							Regen ${d.value} HP/turn (${d.name || d.source})
						</div>
					`);
				}
			}

			container.append(defSection);
		}

		// Active combat method effects (Wounding Strike, etc.)
		const methodEffects = this._state.getActiveCombatMethodEffects?.() || [];
		if (methodEffects.length > 0) {
			const methodSection = e_({outer: `<div class="charsheet__effect-group mb-2"></div>`});
			methodSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold mb-1" style="color: #c44;">🩸 Active Method Effects:</div>`);

			for (const effect of methodEffects) {
				const card = e_({outer: `
					<div class="charsheet__method-effect-card p-2 mb-1" style="border: 1px solid #c44; border-radius: 6px; background: rgba(204,68,68,0.08);">
						<div class="ve-flex ve-flex-v-center ve-flex-h-space-between mb-1">
							<span style="font-weight: bold;">⚔️ ${effect.name} → ${effect.weaponName || "weapon"}</span>
							<button class="ve-btn ve-btn-xs ve-btn-danger charsheet__method-effect-end" data-effect-id="${effect.id}" title="End this effect">✕</button>
						</div>
						<div class="ve-small ve-muted mb-1">
							${effect.ongoingDamage ? `${effect.ongoingDamage} ongoing damage` : ""}${effect.ongoingSaveType ? ` · ${effect.ongoingSaveType.charAt(0).toUpperCase() + effect.ongoingSaveType.slice(1)} save DC ${effect.saveDc} to end` : ""}${effect.alternativeEndCheck ? ` · or ${effect.alternativeEndCheck.charAt(0).toUpperCase() + effect.alternativeEndCheck.slice(1)} check DC ${effect.saveDc}` : ""}
						</div>
						<div class="ve-flex gap-1">
							${effect.ongoingDamage ? `<button class="ve-btn ve-btn-xs ve-btn-danger charsheet__method-effect-roll-damage" data-dice="${effect.ongoingDamage}" data-name="${effect.name}">🎲 Roll ${effect.ongoingDamage}</button>` : ""}
						</div>
					</div>
				`});

				// End effect button handler
				card.querySelector(".charsheet__method-effect-end")?.addEventListener("click", () => {
					this._state.deactivateCombatMethodEffect(effect.id);
					this.renderCombatEffects();
					this._page._saveCurrentCharacter?.();
					JqueryUtil.doToast({content: `${effect.name} ended.`});
				});

				// Roll ongoing damage button
				card.querySelector(".charsheet__method-effect-roll-damage")?.addEventListener("click", () => {
					const roll = this._parseDamage(effect.ongoingDamage);
					const rollBreakdown = roll.rolls.join(" + ") + (roll.modifier ? ` ${roll.modifier >= 0 ? "+" : ""}${roll.modifier}` : "");
					const ongoingGroups = [];
					this._pushDiceGroup(ongoingGroups, roll);
					void this._page.pAnimateDamageDice?.(ongoingGroups);
					this._page.showDiceResult({
						title: `${effect.name} — Ongoing Damage (${effect.weaponName || "weapon"})`,
						total: roll.total,
						subtitle: `${effect.ongoingDamage} → [${rollBreakdown}] = ${roll.total}`,
					});
				});

				methodSection.append(card);
			}
			container.append(methodSection);
		}

		// A suppressed item still has controls even when it grants no active bonus.
		const isEmpty = !container.children.length;
		if (isEmpty) {
			container.innerHTML = `<div class="ve-muted ve-text-center py-2">No active effects</div>`;
		}
		this._setCombatSectionEmpty(container, isEmpty);
	}

	/**
	 * Format effect target for display
	 */
	_formatEffectTarget (target) {
		if (!target) return "Unknown";

		const targetLabels = {
			"attack": "Attack Rolls",
			"attackRoll": "Attack Rolls",
			"attacks": "Attack Rolls",
			"attack:melee": "Melee Attacks",
			"attack:ranged": "Ranged Attacks",
			"save": "Saving Throws",
			"saves": "Saving Throws",
			"savingThrow": "Saving Throws",
			"check": "Ability Checks",
			"checks": "Ability Checks",
			"abilityCheck": "Ability Checks",
			"check:str": "STR Checks",
			"check:dex": "DEX Checks",
			"check:con": "CON Checks",
			"check:int": "INT Checks",
			"check:wis": "WIS Checks",
			"check:cha": "CHA Checks",
			"strCheck": "STR Checks",
			"dexCheck": "DEX Checks",
			"conCheck": "CON Checks",
			"intCheck": "INT Checks",
			"wisCheck": "WIS Checks",
			"chaCheck": "CHA Checks",
			"save:str": "STR Saves",
			"save:dex": "DEX Saves",
			"save:con": "CON Saves",
			"save:int": "INT Saves",
			"save:wis": "WIS Saves",
			"save:cha": "CHA Saves",
			"strSave": "STR Saves",
			"dexSave": "DEX Saves",
			"conSave": "CON Saves",
			"intSave": "INT Saves",
			"wisSave": "WIS Saves",
			"chaSave": "CHA Saves",
			"initiative": "Initiative",
			"concentration": "Concentration",
			"deathSave": "Death Saves",
			// "Attacks against" targets
			"attacksAgainst": "Attacks Against You",
			"meleeAttacksAgainst": "Melee Attacks Against You",
			"rangedAttacksAgainst": "Ranged Attacks Against You",
			// Check-specific targets
			"check:sight": "Checks Requiring Sight",
			"check:hearing": "Checks Requiring Hearing",
		};

		return targetLabels[target] || target.charAt(0).toUpperCase() + target.slice(1);
	}

	/**
	 * Render combat resources (quick access in combat tab)
	 * Shows limited-use features relevant to combat (rage, ki, spell slots, etc.)
	 */
	renderCombatResources () {
		const container = document.getElementById("charsheet-combat-resources");
		if (!container) return;

		container.innerHTML = "";
		const features = this._state.getFeatures?.() || [];

		// (R23 #6) Use the SAME canonical generic-pool set as the Overview "Resources" panel
		// so the two lists are always identical. Previously this filtered with a name
		// all-list (+ `r.recharge` catch-all) that both dropped legitimate pools the Overview
		// showed (e.g. "Invoke Hell") and admitted ones the Overview hid — the mismatch
		// players reported. getGenericPoolResources() already excludes activatable abilities
		// (Abilities area) and interdiction-managed / redundant-rider pools (their own panel).
		const combatResources = this._state.getGenericPoolResources?.() || [];

		// Names already shown as real pools — used to defensively dedupe synthetic
		// rows so a Fighter feature never renders twice if it ever becomes a real
		// `_data.resources` entry.
		const shownNames = new Set(combatResources.map(r => (r.name || "").toLowerCase()));

		for (const resource of combatResources) {
			const resourceNameHtml = this._getCombatResourceNameHtml(resource, features);
			const triggerMeta = resource.triggeredDiePool
				? `${resource.triggeredDiePool.die} • Triggered • ${resource.actionLabel || "No action"}${resource.triggeredDiePool.oncePerTurn ? " • 1/turn" : ""}`
				: "";
			// Build pips - filled = available, empty = used. Each pip carries its
			// index so a single delegated listener (see _bindResourcePipClicks) can
			// route clicks for ANY pip, not just the first.
			const pipsHtml = Array.from({length: resource.max}, (_, i) => {
				const isFilled = i < resource.current;
				const title = resource.contextualOnly
					? `Manual correction: set to ${isFilled ? i : i + 1}`
					: (isFilled ? `Set to ${i} (spend)` : `Set to ${i + 1} (restore)`);
				return `<span class="charsheet__resource-pip ${isFilled ? "" : "used"}" data-pip-index="${i}" title="${title}"></span>`;
			}).join("");
			const resourceEl = e_({outer: `
				<div class="charsheet__combat-resource-item mb-2" data-resource-id="${resource.id}" data-charsheet-status-resource="primary" data-status-current="${resource.current}" data-status-max="${resource.max}">
					<div class="charsheet__combat-resource-name ve-small font-weight-bold">${resourceNameHtml}</div>
					<div class="charsheet__combat-resource-pips">${pipsHtml}</div>
					<div class="ve-small ve-muted">${resource.current}/${resource.max}${resource.recharge ? ` (${resource.recharge})` : ""}</div>
					${triggerMeta ? `<div class="ve-small ve-muted">${triggerMeta} • Use on trigger</div>` : ""}
				</div>
			`});

			this._bindResourcePipClicks(resourceEl.querySelector(".charsheet__combat-resource-pips"), resource.id);

			container.append(resourceEl);
		}

		// (S3 #9/#10/#17) Synthetic Fighter resources tracked outside `_data.resources`
		// (Second Wind, Arcane Shot, Indomitable). Rendered as pips just like the real
		// pools, but pip clicks route to the kind-specific setters via
		// `_onSyntheticResourcePipClick` (the generic `setResourceCurrent` path can't
		// resolve their ids).
		const syntheticResources = this._state.getSyntheticCombatResources?.() || [];
		for (const resource of syntheticResources) {
			if (shownNames.has((resource.name || "").toLowerCase())) continue;
			const resourceNameHtml = this._getCombatResourceNameHtml(resource, features);
			const rechargeLabel = resource.recharge === "long" ? "Long Rest" : "Short/Long Rest";
			const pipsHtml = Array.from({length: resource.max}, (_, i) => {
				const isFilled = i < resource.current;
				const title = isFilled ? `Set to ${i} (spend)` : `Set to ${i + 1} (restore)`;
				return `<span class="charsheet__resource-pip ${isFilled ? "" : "used"}" data-pip-index="${i}" title="${title}"></span>`;
			}).join("");
			const resourceEl = e_({outer: `
				<div class="charsheet__combat-resource-item charsheet__combat-resource-item--synthetic mb-2" data-resource-kind="${resource.kind}" data-charsheet-status-resource="signature" data-status-current="${resource.current}" data-status-max="${resource.max}">
					<div class="charsheet__combat-resource-name ve-small font-weight-bold">${resourceNameHtml}</div>
					<div class="charsheet__combat-resource-pips">${pipsHtml}</div>
					<div class="ve-small ve-muted">${resource.current}/${resource.max} (${rechargeLabel})</div>
				</div>
			`});

			this._bindSyntheticResourcePipClicks(resourceEl.querySelector(".charsheet__combat-resource-pips"), resource.kind);

			container.append(resourceEl);
		}

		// Render Sneak Attack toggle if character is a Rogue
		this._renderSneakAttackToggle(container);

		// Render weapon damage rider toggles (Colossus Slayer, Focused Quarry, …)
		this._renderWeaponDamageRiders(container);

		// Render Arcane Shot controls (Arcane Archer Fighter) — folded in here so
		// every limited-use combat surface lives under Combat Resources.
		this._renderArcaneShotToggle(container);

		// Only show the empty-state placeholder when nothing at all rendered
		// (no resource pips and no supplemental toggle sections).
		if (!container.children.length) {
			container.innerHTML = `<div class="ve-muted ve-text-center py-2">No combat resources</div>`;
		}
	}

	_getCombatResourceNameHtml (resource, features = this._state.getFeatures?.() || []) {
		const safeName = CharacterSheetClassUtils.escapeHtml(resource?.name || "");
		const feature = (resource?.featureId ? features.find(it => it.id === resource.featureId) : null)
			|| features.find(it => (it.name || "") === (resource?.name || ""));
		if (!feature || typeof this._page?._getFeatureHoverLink !== "function") return safeName;
		try {
			return this._page._getFeatureHoverLink(feature) || safeName;
		} catch (e) {
			return safeName;
		}
	}

	/**
	 * Compute the new `current` value for a resource after clicking the pip at
	 * `pipIndex`. Health-bar semantics: clicking a filled pip spends down to (and
	 * including) it; clicking an empty pip restores up to (and including) it.
	 * Pure + clamped — returns the resource's existing current for out-of-range or
	 * non-integer indices so callers can no-op safely.
	 * @param {{current: number, max: number}} resource
	 * @param {number} pipIndex
	 * @returns {number}
	 */
	_computeResourcePipClickCurrent (resource, pipIndex) {
		const max = Math.max(0, Number(resource?.max) || 0);
		const current = Math.max(0, Math.min(Number(resource?.current) || 0, max));
		const i = Number(pipIndex);
		if (!Number.isInteger(i) || i < 0 || i >= max) return current;
		// Filled pip (i < current): spend down to it. Empty pip: restore up to it.
		const next = i < current ? i : i + 1;
		return Math.max(0, Math.min(next, max));
	}

	/**
	 * Handle a pip click for a resource: resolve the resource, compute the new
	 * current via _computeResourcePipClickCurrent, persist it, and refresh the
	 * combat-resources panel plus the main resource displays.
	 * @param {string} resourceId
	 * @param {number} pipIndex
	 */
	_onResourcePipClick (resourceId, pipIndex) {
		const resource = this._page._getPaymentPool
			? this._page._getPaymentPool(resourceId, {correction: true})
			: this._state.getResources().find(r => r.id === resourceId);
		if (!resource) return;
		const next = this._computeResourcePipClickCurrent(resource, pipIndex);
		if (next === resource.current) return;
		this._state.setResourceCurrent(resourceId, next);
		return this._savePipCorrection(resource, next);
	}

	/**
	 * Bind pip clicks for a SYNTHETIC combat resource (Second Wind / Arcane Shot /
	 * Indomitable). Mirrors {@link _bindResourcePipClicks} but routes by `kind`
	 * instead of resource id.
	 * @param {*} pipsEl
	 * @param {string} kind
	 */
	_bindSyntheticResourcePipClicks (pipsEl, kind) {
		if (!pipsEl) return;
		pipsEl.addEventListener("click", (/** @type {*} */ e) => {
			const pip = e.target?.closest?.(".charsheet__resource-pip");
			if (!pip || (pipsEl.contains && !pipsEl.contains(pip))) return;
			this._onSyntheticResourcePipClick(kind, Number(pip.dataset?.pipIndex));
		});
	}

	/**
	 * Handle a pip click for a synthetic resource: resolve the current descriptor,
	 * compute the new remaining via the shared health-bar math, persist it through
	 * the kind-specific state setter, then refresh every dependent surface (combat
	 * resources, the Fighter panel whose badges share the same uses, and the Overview
	 * resource lists) so nothing goes stale.
	 * @param {string} kind
	 * @param {number} pipIndex
	 */
	_onSyntheticResourcePipClick (kind, pipIndex) {
		const resource = (this._state.getSyntheticCombatResources?.() || []).find(r => r.kind === kind);
		if (!resource) return;
		const next = this._computeResourcePipClickCurrent(resource, pipIndex);
		if (next === resource.current) return;
		if (!this._state.setSyntheticCombatResourceRemaining?.(kind, next)) return;
		return this._savePipCorrection(resource, next);
	}

	_savePipCorrection (resource, next) {
		if (this._page._pFinishResourceAction) {
			return this._page._pFinishResourceAction(this._page._getResourceActionOwner(), `${resource.name} ${resource.current} → ${next}`);
		}
		this._page.saveCharacter?.();
		this._page._refreshResourceDisplays?.();
	}

	/**
	 * Wire pip clicks for a resource using event delegation: a SINGLE listener on
	 * the pips container handles every pip (the prior per-first-pip wiring left all
	 * but the first pip dead). Reads the clicked pip's data-pip-index and routes to
	 * _onResourcePipClick.
	 * @param {*} pipsEl The `.charsheet__combat-resource-pips` container element.
	 * @param {string} resourceId
	 */
	_bindResourcePipClicks (pipsEl, resourceId) {
		if (!pipsEl) return;
		pipsEl.addEventListener("click", (/** @type {*} */ e) => {
			const pip = e.target?.closest?.(".charsheet__resource-pip");
			if (!pip || (pipsEl.contains && !pipsEl.contains(pip))) return;
			this._onResourcePipClick(resourceId, Number(pip.dataset?.pipIndex));
		});
	}

	/**
	 * Render Sneak Attack toggle and Cunning Strike options in combat resources
	 */
	_renderSneakAttackToggle (container) {
		if (!container) container = document.getElementById("charsheet-combat-resources");
		if (!container) return;

		// Remove existing sneak attack UI
		container.querySelector(".charsheet__sneak-attack-section")?.remove();

		const calcs = this._state.getFeatureCalculations?.();
		if (!calcs?.sneakAttack) return;

		const sa = calcs.sneakAttack;
		const isSpentThisRound = !this._isSneakAttackAvailableThisTurn();
		if (isSpentThisRound && this._sneakAttackEnabled) this._sneakAttackEnabled = false;

		// Calculate total CS dice cost for display
		const totalCSDiceCost = this._selectedCunningStrikes.reduce((sum, cs) => sum + cs.cost, 0);
		const baseSneakDice = parseInt(sa.dice) || Math.ceil((this._state.getClassLevel?.("Rogue") || 1) / 2);
		const effectiveSneakDice = Math.max(0, baseSneakDice - totalCSDiceCost);
		const avgDisplay = Math.floor(effectiveSneakDice * 3.5);

		const titleId = "cs-combat-sneak-title";

		// SectionShell — a labelled region so assistive tech can jump to it,
		// with the StateToggle in its primary-action slot.
		// StateToggle vocabulary — default ON / OFF / USED (colour + icon + text).
		const toggleState = isSpentThisRound ? "used" : this._sneakAttackEnabled ? "on" : "off";
		const toggleAria = {on: "armed", off: "off", used: "already used this round"}[toggleState];
		const toggleTitle = isSpentThisRound
			? "Sneak Attack already used this round"
			: this._sneakAttackEnabled
				? "Sneak Attack armed — click to turn off for the next damage roll"
				: "Click to arm Sneak Attack for the next damage roll";

		const section = csCombatSection({
			domClass: "charsheet__sneak-attack-section",
			titleId,
			icon: "sneak",
			title: "Sneak Attack",
			actionsHtml: csCombatStateToggle({
				state: toggleState,
				labelPrefix: "Sneak Attack",
				ariaState: toggleAria,
				title: toggleTitle,
				disabled: isSpentThisRound,
				domClass: "charsheet__sneak-attack-toggle",
			}),
		});

		// ===== StatusStrip: at-a-glance dice pool + average =====
		section.insertAdjacentHTML("beforeend", csCombatStatusStrip([
			{label: "Dice", value: `${effectiveSneakDice}d6`, valueWas: totalCSDiceCost > 0 ? `${baseSneakDice}d6` : ""},
			{label: "Avg", value: avgDisplay},
		], {ariaLabel: "Sneak Attack dice"}));

		section.querySelector(".charsheet__sneak-attack-toggle")?.addEventListener("click", () => {
			if (!this._isSneakAttackAvailableThisTurn()) {
				JqueryUtil.doToast({type: "warning", content: "Sneak Attack has already been used this round."});
				return;
			}
			this._sneakAttackEnabled = !this._sneakAttackEnabled;
			// Clear CS selections when disabling SA
			if (!this._sneakAttackEnabled) this._selectedCunningStrikes = [];
			this._announceCombat(this._sneakAttackEnabled ? "Sneak Attack armed" : "Sneak Attack off");
			this._renderSneakAttackToggle();
		});

		// ===== Condition indicators: real-time SA eligibility =====
		const ctx = this._lastAttackContext;
		const hasAdv = ctx?.hasAdvantage && !ctx?.hasDisadvantage;
		const hasDisadv = ctx?.hasDisadvantage && !ctx?.hasAdvantage;
		const allyAdj = this._sneakAttackHasAdjacentAlly;

		const conditions = e_({outer: `<div class="cs-combat-conditions"></div>`});

		// A state may licence Sneak Attack without the usual trigger (e.g. the Belly
		// Dancer's Dance of the Country, in melee). Surface it as a met condition so
		// the player can see WHY Sneak Attack is live without advantage.
		const stateLicence = !!this._state.canSneakAttackWithoutAdvantage?.({isMelee: true});
		const stateLicenceSource = stateLicence
			? (this._state.getActiveStateEffects?.() || []).find(e => e?.type === "sneakAttackWithoutAdvantage")?.stateName || "Active state"
			: null;

		if (hasAdv) {
			conditions.insertAdjacentHTML("beforeend", csCombatConditionPill({variant: "met", icon: "check", label: "Advantage", title: "Last attack had advantage"}));
		} else if (hasDisadv) {
			conditions.insertAdjacentHTML("beforeend", csCombatConditionPill({variant: "blocked", icon: "ban", label: "Disadvantage", title: "Last attack had disadvantage — Sneak Attack blocked"}));
		} else {
			conditions.insertAdjacentHTML("beforeend", csCombatConditionPill({variant: "none", icon: "none", label: "No advantage", title: "No advantage from the last attack"}));
		}

		if (stateLicence) {
			conditions.insertAdjacentHTML("beforeend", csCombatConditionPill({
				variant: "met",
				icon: "check",
				label: `${stateLicenceSource}: no advantage needed`,
				title: `${stateLicenceSource} lets you Sneak Attack a creature in melee range without advantage`,
			}));
		}

		// Ally-adjacent state toggle (clickable condition pill)
		const allyPill = e_({outer: csCombatConditionPill({
			variant: allyAdj ? "met" : "none",
			isToggle: true,
			pressed: allyAdj,
			icon: allyAdj ? "check" : "ally",
			label: "Ally within 5 ft",
			title: "Toggle: an ally is within 5 ft of the target",
		})});
		allyPill.addEventListener("click", () => {
			this._sneakAttackHasAdjacentAlly = !this._sneakAttackHasAdjacentAlly;
			this._announceCombat(this._sneakAttackHasAdjacentAlly ? "Ally within 5 feet: on" : "Ally within 5 feet: off");
			this._renderSneakAttackToggle();
		});
		conditions.append(allyPill);

		section.append(conditions);

		// ===== Notice: armed but trigger not met =====
		if (this._sneakAttackEnabled && !isSpentThisRound) {
			const triggerMet = hasAdv || allyAdj || stateLicence;
			if (!triggerMet && !hasDisadv) {
				section.insertAdjacentHTML("beforeend", `<div class="cs-combat-notice cs-combat-notice--warning">${csCombatIcon("warning")}<span>No advantage and no adjacent ally — Sneak Attack won't apply.</span></div>`);
			} else if (hasDisadv) {
				section.insertAdjacentHTML("beforeend", `<div class="cs-combat-notice cs-combat-notice--danger">${csCombatIcon("ban")}<span>Disadvantage blocks Sneak Attack.</span></div>`);
			}
		}

		// ===== Cunning Strike: FeatureBlock with spend options =====
		if (calcs.hasCunningStrike) {
			const csOptions = this._getCunningStrikeOptions(calcs);
			const saveDC = 8 + this._state.getProficiencyBonus() + this._state.getAbilityMod("dex");

			const cs = e_({outer: `<div class="cs-combat-feature"></div>`});
			cs.insertAdjacentHTML("beforeend", `
				<div class="cs-combat-feature__title">
					${csCombatIcon("dc")}<span>Cunning Strike</span>
					<span class="cs-combat-feature__meta">Save DC ${saveDC}</span>
				</div>
			`);

			const optList = e_({outer: `<div class="cs-combat-feature__options" role="group" aria-label="Cunning Strike options"></div>`});
			csOptions.forEach(opt => {
				const isSelected = this._selectedCunningStrikes.some(s => s.name === opt.name);
				const canAfford = opt.cost <= effectiveSneakDice + (isSelected ? opt.cost : 0);
				const disabled = !canAfford && !isSelected;
				const btn = e_({outer: `<button type="button" class="cs-combat-btn ${isSelected ? "cs-combat-btn--selected" : ""}" aria-pressed="${isSelected ? "true" : "false"}" title="${opt.desc} (costs ${opt.cost}d6)" ${disabled ? "disabled" : ""}><span>${opt.name}</span> <span class="cs-combat-btn__cost">${opt.cost}d6</span></button>`});

				btn.addEventListener("click", () => {
					if (isSelected) {
						this._selectedCunningStrikes = this._selectedCunningStrikes.filter(s => s.name !== opt.name);
					} else {
						if (opt.cost > effectiveSneakDice) {
							JqueryUtil.doToast({type: "warning", content: `Not enough Sneak Attack dice (need ${opt.cost}d6, have ${effectiveSneakDice}d6)`});
							return;
						}
						this._selectedCunningStrikes.push(opt);
					}
					this._announceCombat(isSelected ? `${opt.name} deselected` : `${opt.name} selected`);
					this._renderSneakAttackToggle();
				});
				optList.append(btn);
			});
			cs.append(optList);

			// Show selected CS effects summary
			if (this._selectedCunningStrikes.length) {
				const summary = this._selectedCunningStrikes.map(s => `${s.name} (${s.cost}d6)`).join(", ");
				cs.insertAdjacentHTML("beforeend", `<div class="cs-combat-feature__summary">Selected: ${summary} — ${totalCSDiceCost}d6 deducted from Sneak Attack.</div>`);
			}

			section.append(cs);
		}

		container.append(section);

		// Keep the Action Economy overview (B9) in step with active-state
		// toggles: activating a form can grant/remove a bonus-action attack, and
		// state toggles refresh here rather than through a full combat render.
		this.renderCombatActionEconomy?.();
	}

	/**
	 * Announce a combat state/roll change on a shared, persistent, visually
	 * hidden `aria-live="polite"` region (the RollResult primitive, minimal
	 * form). The region lives outside the re-rendered combat sections so
	 * screen readers reliably pick up the change; sighted users read the same
	 * state from the visible colour + icon + text on the control itself.
	 * @param {string} message
	 */
	_announceCombat (message) {
		if (!message || typeof document === "undefined" || !document.createElement) return;
		let region = document.getElementById("cs-combat-live-region");
		if (!region) {
			const host = document.body || document.documentElement;
			if (!host) return;
			region = document.createElement("div");
			region.id = "cs-combat-live-region";
			region.className = "cs-combat-sr-live";
			region.setAttribute("role", "status");
			region.setAttribute("aria-live", "polite");
			region.setAttribute("aria-atomic", "true");
			host.appendChild(region);
		}
		// Clear then set so an identical consecutive message still re-announces.
		region.textContent = "";
		const set = () => { region.textContent = message; };
		if (typeof requestAnimationFrame === "function") requestAnimationFrame(set);
		else set();
	}

	/**
	 * Render Weapon Damage Rider toggles (Colossus Slayer, Focused Quarry, …).
	 * Generic, data-driven from getFeatureCalculations().weaponDamageRiders. Each rider
	 * is a manual once-per-turn toggle whose dice are added to the next weapon damage
	 * roll. Riders are gated upstream by the active Hunter's Prey option / Primal Focus
	 * mode, so this method simply renders whatever riders are currently available.
	 */
	_renderWeaponDamageRiders (container) {
		if (!container) container = document.getElementById("charsheet-combat-resources");
		if (!container) return;

		// Remove existing rider UI before re-rendering
		container.querySelector(".charsheet__weapon-riders-section")?.remove();

		const calcs = this._state.getFeatureCalculations?.();
		const riders = calcs?.weaponDamageRiders || [];

		// Prune enabled flags for riders no longer available (e.g. after a Primal
		// Focus / Hunter's Prey change) so they can't reappear pre-enabled.
		const riderIds = new Set(riders.map(r => r.id));
		for (const id of Object.keys(this._weaponRiderEnabled)) {
			if (!riderIds.has(id)) delete this._weaponRiderEnabled[id];
		}

		if (!riders.length) return;

		// SectionShell — same disclosure chrome as the Sneak Attack fold-in, so the
		// three Combat Resources subclass surfaces read as one system. Each rider is
		// its own StateToggle row (no single section-level primary action).
		const section = csCombatSection({
			domClass: "charsheet__weapon-riders-section",
			titleId: "cs-combat-riders-title",
			icon: "weapon",
			title: "Weapon Damage Riders",
		});

		const list = e_({outer: `<div class="cs-combat-toggle-rows"></div>`});

		for (const rider of riders) {
			const oncePerTurn = rider.perTurn !== false;
			const isSpent = oncePerTurn && !this._isRiderAvailableThisTurn(rider);
			if (isSpent && this._weaponRiderEnabled[rider.id]) this._weaponRiderEnabled[rider.id] = false;
			// StateToggle vocabulary — default ON / OFF / USED (colour + icon + text).
			const toggleState = isSpent ? "used" : this._weaponRiderEnabled[rider.id] ? "on" : "off";
			const cadence = rider.turnReceipt ? "turn" : "round";
			const ariaState = isSpent ? `already used this ${cadence}` : this._weaponRiderEnabled[rider.id] ? "armed" : "off";
			const title = isSpent
				? `${rider.name} already used this ${cadence}`
				: this._weaponRiderEnabled[rider.id]
					? `Click to disable ${rider.name} for next damage roll`
					: `Click to enable ${rider.name} for next damage roll`;

			// Optional per-rider damage-type chooser (e.g. Terrorizing Force — changeable on
			// a long rest). Rendered only when the rider exposes `damageTypeChoices`.
			let typeSelectHtml = "";
			if (Array.isArray(rider.damageTypeChoices) && rider.damageTypeChoices.length) {
				const cur = (rider.damageType || "").toLowerCase();
				const opts = rider.damageTypeChoices
					.map(t => `<option value="${t}"${t === cur ? " selected" : ""}>${t}</option>`)
					.join("");
				typeSelectHtml = `<select class="form-control input-sm charsheet__weapon-rider-dmgtype" data-rider-id="${rider.id}" title="Damage type (changeable on a long rest)">${opts}</select>`;
			}

			const toggleHtml = csCombatStateToggle({
				state: toggleState,
				labelPrefix: rider.name,
				ariaState,
				title,
				disabled: isSpent,
				domClass: "charsheet__weapon-rider-toggle",
				attrs: {"data-rider-id": rider.id},
			});

			const row = e_({outer: `
				<div class="cs-combat-toggle-row">
					${toggleHtml}
					<span class="cs-combat-toggle-row__label"><strong>${rider.name}</strong> ${rider.dice}${rider.note ? ` <span class="ve-muted">(${rider.note})</span>` : ""}</span>
					${typeSelectHtml}
				</div>
			`});

			row.querySelector(".charsheet__weapon-rider-toggle")?.addEventListener("click", () => {
				if (rider.perTurn !== false && !this._isRiderAvailableThisTurn(rider)) {
					JqueryUtil.doToast({type: "warning", content: `${rider.name} has already been used this ${cadence}.`});
					return;
				}
				this._weaponRiderEnabled[rider.id] = !this._weaponRiderEnabled[rider.id];
				this._announceCombat(this._weaponRiderEnabled[rider.id] ? `${rider.name} armed` : `${rider.name} off`);
				this._renderWeaponDamageRiders();
			});
			row.querySelector(".charsheet__weapon-rider-dmgtype")?.addEventListener("change", (e) => {
				const val = /** @type {HTMLSelectElement} */ (e.target).value || "";
				this._state.setWeaponRiderDamageType?.(rider.id, val);
				this._page.renderCharacter?.();
				this._page.saveCharacter?.();
			});
			list.append(row);

			if (rider.condition) {
				list.insertAdjacentHTML("beforeend", `<div class="cs-combat-toggle-row__note ve-small ve-muted">${rider.condition}</div>`);
			}
		}

		section.append(list);
		container.append(section);
	}

	/**
	 * Render Arcane Shot controls inside the Combat Resources panel (Arcane Archer
	 * Fighter). Folded in alongside the Sneak Attack / weapon-rider toggles so all
	 * limited-use combat surfaces live in one place. Shot names are hover links
	 * (full effect text lives on hover, not inline). Gated on hasArcaneShot();
	 * appends nothing when the subclass isn't present.
	 * @param {*} container The combat-resources container (defaults to the DOM node).
	 */
	_renderArcaneShotToggle (container) {
		if (!container) container = document.getElementById("charsheet-combat-resources");
		if (!container) return;

		// Remove existing Arcane Shot UI before re-rendering
		container.querySelector(".charsheet__arcane-shot-section")?.remove();

		if (!this._state.hasArcaneShot?.()) return;

		const calcs = this._state.getFeatureCalculations?.() || {};
		const max = this._state.getArcaneShotMax?.() ?? 0;
		const remaining = this._state.getArcaneShotRemaining?.() ?? 0;
		const dc = calcs.arcaneShotSaveDc;
		const ability = (calcs.arcaneShotAbility || "int").toUpperCase();
		const knownShots = this._state.getKnownArcaneShots?.() || [];
		const hasEverReady = !!calcs.hasEverReadyShot;
		const hasMagicArrow = !!calcs.hasMagicArrow;
		const hasCurvingShot = !!calcs.hasCurvingShot;

		// SectionShell + StatusStrip — same disclosure chrome as the Sneak Attack and
		// Weapon Damage Riders fold-ins. The at-a-glance DC + uses live in the strip;
		// the passives and known-shot list read as feature rows below it.
		const section = csCombatSection({
			domClass: "charsheet__arcane-shot-section",
			titleId: "cs-combat-arcaneshot-title",
			icon: "target",
			title: "Arcane Shot",
		});

		const stripItems = [];
		if (dc != null) stripItems.push({label: `Save DC (${ability})`, value: dc});
		stripItems.push({label: "Uses", value: `${remaining}/${max}`});
		section.insertAdjacentHTML("beforeend", csCombatStatusStrip(stripItems, {ariaLabel: "Arcane Shot"}));
		section.insertAdjacentHTML("beforeend", `<div class="cs-combat-toggle-row__note ve-small ve-muted">${csCombatIcon("info")} Track uses with the pips above.</div>`);

		if (hasEverReady) {
			section.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted">${csCombatIcon("spark")} <span class="bold">Ever-Ready Shot:</span> when you roll initiative with no uses left, regain one.${remaining === 0 ? ` <button class="cs-combat-btn cs-combat-btn--heal charsheet__combat-as-everready ml-1">${csCombatIcon("refresh")}<span>Regain (initiative)</span></button>` : ""}</div>`);
		}

		if (hasMagicArrow) {
			section.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted">${csCombatIcon("spark")} <span class="bold">Magic Arrow:</span> ranged weapon attacks count as magical.</div>`);
		}
		if (hasCurvingShot) {
			section.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted">${csCombatIcon("refresh")} <span class="bold">Curving Shot:</span> on a miss with a magic arrow, use a bonus action to reroll against a target in range.</div>`);
		}

		if (!knownShots.length) {
			section.insertAdjacentHTML("beforeend", `<div class="ve-muted ve-small">No Arcane Shot options known yet. Choose them when you gain or level up the Arcane Archer subclass.</div>`);
		} else {
			section.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted">${csCombatIcon("info")} Roll a ranged attack with a bow to choose and apply an Arcane Shot. Hover a name for its effect.</div>`);
			const shotsHtml = knownShots.map(shot => {
				let nameHtml = shot.name;
				if (this._page?.getHoverLink && shot.source) {
					try { nameHtml = this._page.getHoverLink(UrlUtil.PG_OPT_FEATURES, shot.name, shot.source); } catch (e) { nameHtml = shot.name; }
				}
				const srcAbbr = shot.source ? Parser.sourceJsonToAbv(shot.source) : "";
				return `<span class="charsheet__arcane-shot-pill ve-small"><span class="bold">${nameHtml}</span>${srcAbbr ? ` <span class="ve-muted">(${srcAbbr})</span>` : ""}</span>`;
			}).join("");
			section.insertAdjacentHTML("beforeend", `<div class="charsheet__arcane-shot-known ve-flex ve-flex-wrap">${shotsHtml}</div>`);
		}

		const refresh = () => {
			this._page.saveCharacter?.();
			this.renderCombatResources();
		};

		section.querySelector(".charsheet__combat-as-everready")?.addEventListener("click", () => {
			if (this._state.regainOneArcaneShot?.()) {
				refresh();
				JqueryUtil.doToast({type: "success", content: "Ever-Ready Shot: regained one use"});
			}
		});

		container.append(section);
	}

	/**
	 * Get available Cunning Strike options based on Rogue level
	 */
	_getCunningStrikeOptions (calcs) {
		const options = [];
		// Base options (level 5)
		options.push({name: "Poison", cost: 1, save: "con", desc: "Target must succeed CON save or be poisoned"});
		options.push({name: "Trip", cost: 1, save: "dex", desc: "Target must succeed DEX save or fall prone"});
		options.push({name: "Withdraw", cost: 1, save: null, desc: "Disengage as part of this attack"});

		// Improved options (level 11)
		if (calcs.hasImprovedCunningStrike) {
			options.push({name: "Daze", cost: 2, save: "con", desc: "Target must succeed CON save or be dazed"});
		}

		// Devious Strikes (level 14)
		if (calcs.hasDeviousStrikes) {
			options.push({name: "Knock Out", cost: 6, save: "con", desc: "Target must succeed CON save or fall unconscious"});
			options.push({name: "Obscure", cost: 3, save: "dex", desc: "Target must succeed DEX save or be blinded"});
		}

		return options;
	}

	/**
	 * Reset cunning strike selections (on SA use, round advance, combat end)
	 */
	_resetCunningStrikeSelections () {
		this._selectedCunningStrikes = [];
	}

	/**
	 * Render active states in combat tab - includes both active states and available activatable features
	 */
	renderCombatStates () {
		const container = document.getElementById("charsheet-combat-states");
		if (!container) return;

		// Refresh state reference in case called independently (not via render())
		this._state = this._page.getState();

		// Update combat tracker controls
		this._updateCombatTrackerUI();
		this._renderTurnOrderSummary();

		container.innerHTML = "";

		const allStates = this._state?.getActiveStates?.() || [];
		// Filter for only currently active, non-condition states
		const activeStates = allStates.filter(s => s.active && !s.isCondition);
		const activeItemPowers = this._state.getActiveSpeedItemPowers();

		// Also check for concentration
		const concentration = this._state.getConcentration?.();

		// Get activatable features (same as Overview tab)
		const activatableFeatures = this._state.getActivatableFeatures?.() || [];
		// Filter out limited-use custom abilities - they're shown in Resources section
		const availableFeatures = activatableFeatures.filter(af => {
			if (af.isActive) return false;
			// (R21/R22) Classified limited-use ABILITIES (Healing Hands, Guided Strike,
			// Baleful Interdict, Forked Tongue, Charm Enemy, …) surface ONLY in the
			// features/abilities area with a canonical Use button — NEVER as activatable
			// "states". This MUST mirror the Overview _renderActiveStates() filter; the
			// Combat-tab States list previously omitted it, leaking abilities here (#4).
			if (CharacterSheetState.isActivatableAbilityEntry(af)) return false;
			// (R21 #14) Interdict boons are invoked from the abilities area / interdict
			// panel (expend a seal to turn on a durational buff) — not as un-flipped toggles.
			if (CharacterSheetState.isInterdictBoonEntry(af)) return false;
			// (R22 #4) Interdiction-managed (Baleful Interdict / Charm Enemy) and passive
			// "<X> Improvement" riders never belong in the activatable-states list either.
			if (CharacterSheetState.isHiddenFromGenericAbilitySurfaces(af.feature, this._state.getFeatures?.() || [])) return false;
			// Druid Wild Shape / Wild Companion / Zodiac Form are handled by the
			// dedicated Druid Resources modal — drop them from the generic list
			// (only once that module is available, so a failure never strands them).
			if (this._page?._druidResourcesEnabled && CharacterSheetState.isDruidResourceActivatable(af)) return false;
			// Exclude limited-use custom abilities (shown in Resources)
			if (af.feature?.isCustomAbility) {
				const customAbility = this._state.getCustomAbility?.(af.feature.id);
				if (customAbility?.mode === "limited") return false;
			}
			return true;
		});

		// === Section 1: Currently Active States ===
		const hasActiveStates = activeStates.length > 0 || concentration || activeItemPowers.length;

		if (hasActiveStates) {
			const activeSection = e_({outer: `<div class="charsheet__combat-active-section mb-2">
				<div class="ve-small ve-bold text-success mb-1">● Currently Active</div>
			</div>`});

			// Render concentration first if active
			if (concentration) {
				const conc = e_({outer: `
					<div class="charsheet__combat-state-item badge badge-info mr-1 mb-1">
						🔮 ${this._state.getConcentrationLabel?.() || concentration.spellName || "Concentrating"}
						<span class="charsheet__state-remove ml-1" title="Break Concentration">&times;</span>
					</div>
				`});
				conc.querySelector(".charsheet__state-remove")?.addEventListener("click", (/** @type {*} */ e) => {
					e.stopPropagation();
					this._state.breakConcentration?.();
					this.renderCombatStates();
					this._page._renderActiveStates?.();
					this._page._saveCurrentCharacter?.();
					this._page._renderCharacter?.();
				});
				activeSection.append(conc);
			}

			for (const state of activeStates) {
				const stateType = CharacterSheetState.ACTIVE_STATE_TYPES?.[state.stateTypeId];
				const tooltipParts = [];
				// Zodiac Form: prefer the CHOSEN constellation's summary over the
				// generic "Zodiac Form" description so the tooltip reflects the
				// active form.
				const zodiacDef = state.stateTypeId === "zodiacForm" && state.zodiacForm?.formId
					? CharacterSheetState.getZodiacFormDef?.(state.zodiacForm.formId)
					: null;
				if (zodiacDef?.summary) tooltipParts.push(zodiacDef.summary);
				else if (stateType?.description) tooltipParts.push(stateType.description);
				if (stateType?.effects?.length) {
					const effectsStr = stateType.effects.map(e => e.type && e.target ? `${e.type} → ${e.target}` : e.type || "").filter(Boolean).join("; ");
					if (effectsStr) tooltipParts.push(`Effects: ${effectsStr}`);
				}
				// Surface human-readable info/note effect lines (e.g. Zodiac Form
				// triggered abilities that carry a precomputed value to display).
				if (Array.isArray(state.customEffects)) {
					const infoLines = state.customEffects
						.filter(e => e && (e.type === "info" || e.type === "note") && (e.label || e.text || e.value))
						.map(e => e.label || e.text || e.value);
					if (infoLines.length) tooltipParts.push(...infoLines);
				}
				const tooltip = tooltipParts.join("\n");

				// Check if this is a spell effect
				const isSpellEffect = state.isSpellEffect || state.sourceFeatureId?.startsWith("spell_");

				// Try to create hoverable name from source feature or spell
				let stateNameHtml = state.name || stateType?.name || state.stateTypeId;
				if (isSpellEffect) {
					// Create spell hover link with charsheet modifications (metamagic, rarity)
					try {
						const source = state.spellSource || Parser.SRC_XPHB;
						const spellData = this._page._spells?._allSpells?.find(s => s.name === state.name && s.source === source);
						const characterSpell = this._state.getSpells?.().find(s => s.name === state.name && s.source === source);
						stateNameHtml = this._page.getSpellHoverLink(state.name, source, spellData || null, characterSpell || null);
					} catch (e) {
						// Fall back to plain name
						stateNameHtml = state.name;
					}
				} else if (state.stateTypeId === "zodiacForm" && state.zodiacForm?.formId) {
					// Zodiac Form keeps the chosen constellation in state.name
					// (e.g. "Zodiac Form: Octopus"); resolve the hover to that
					// specific form's own entry rather than the generic feature.
					const formEntity = CharacterSheetClassUtils.getZodiacFormHoverEntity(state);
					if (formEntity) {
						stateNameHtml = CharacterSheetClassUtils.buildInlineEntriesHoverLink(state.name, formEntity.name, formEntity.entries) || stateNameHtml;
					}
				} else if (state.sourceFeatureId) {
					const feature = this._state.getFeatures?.().find(f => f.id === state.sourceFeatureId);
					if (feature) {
						stateNameHtml = this._page._getFeatureHoverLink?.(feature) || stateNameHtml;
					}
				}

				// Check if this state can be manually ended
				const isEndable = this._isStateEndable(state, stateType);
				const stateTrigger = this._state.getActiveStateTrigger?.(state.stateTypeId);
				const triggerAvailable = stateTrigger
					? this._isActionTypeAvailable(stateTrigger.actionType)
					: false;
				const triggerHtml = stateTrigger
					? `<button class="ve-btn ve-btn-xs ve-btn-warning charsheet__state-trigger ml-1" title="${stateTrigger.label}${stateTrigger.actionType ? ` (${this._getActionTypeShortLabel(stateTrigger.actionType)})` : ""}" ${triggerAvailable ? "" : "disabled"}>${stateTrigger.label}</button>`
					: "";

				// Round-remaining indicator
				let roundsLabel = "";
				if (this._state.isInCombat?.() && state.roundsRemaining != null) {
					if (state.roundsRemaining <= 1) {
						roundsLabel = ` <span class="ve-small text-warning" title="${state.roundsRemaining} round(s) left">(${state.roundsRemaining}r!)</span>`;
					} else {
						roundsLabel = ` <span class="ve-small ve-muted" title="${state.roundsRemaining} rounds left">(${state.roundsRemaining}r)</span>`;
					}
				}
				const isTemporalVision = state.stateTypeId === "eyesOfFuturePast" && state.temporalView;
				const temporalLabel = isTemporalVision
					? ` <span class="ve-small">${state.temporalView.direction ? state.temporalView.direction.toTitleCase() : "Direction required"} · ${Math.max(1, Number(state.temporalView.offsetHours) || 1)}h</span>`
					: "";
				const temporalControls = isTemporalVision && state.temporalView.decisionPending
					? `<button class="ve-btn ve-btn-xs ve-btn-default charsheet__temporal-hold ml-1">Hold</button>
						<button class="ve-btn ve-btn-xs ve-btn-info charsheet__temporal-advance ml-1">Advance</button>`
					: "";
				const targetNames = (state.targets || []).map(target => target.name).filter(Boolean);
				const targetsLabel = targetNames.length
					? ` <span class="charsheet__combat-state-targets" title="${`Affected targets: ${targetNames.join(", ")}`.qq()}">🎯 ${targetNames.map(name => name.qq()).join(", ")}</span>`
					: "";
				const actionLabel = state.stateTypeId === "manifestChains"
					? "with Rage"
					: stateType?.activationAction ? this._getActionTypeShortLabel(stateType.activationAction) : null;

				const stateEl = e_({outer: `
					<div class="charsheet__combat-state-item badge ${this._getStateBadgeClass(state.stateTypeId)} mr-1 mb-1" data-state-id="${state.id}" title="${tooltip}">
						${state.icon || stateType?.icon || "⚡"} <span class="charsheet__state-name-link">${stateNameHtml}</span>${temporalLabel}${roundsLabel}${targetsLabel}
						${actionLabel ? `<span class="ve-small" style="opacity: 0.7"> (${actionLabel})</span>` : ""}
						${triggerHtml}
						${temporalControls}
						${isEndable ? `<span class="charsheet__state-remove ml-1" title="End">&times;</span>` : ""}
					</div>
				`});

				stateEl.querySelector(".charsheet__state-trigger")?.addEventListener("click", (/** @type {*} */ e) => {
					e.stopPropagation();
					this._useActiveStateTrigger(state.stateTypeId);
				});
				stateEl.querySelector(".charsheet__temporal-hold")?.addEventListener("click", (/** @type {*} */ e) => {
					e.stopPropagation();
					if (!this._state.resolveTemporalViewRoundChoice("hold")) return;
					this.renderCombatStates();
					this._page._renderActiveStates?.();
					this._page._saveCurrentCharacter?.();
				});
				stateEl.querySelector(".charsheet__temporal-advance")?.addEventListener("click", (/** @type {*} */ e) => {
					e.stopPropagation();
					if (!this._state.resolveTemporalViewRoundChoice("advance")) return;
					this.renderCombatStates();
					this._page._renderActiveStates?.();
					this._page._saveCurrentCharacter?.();
				});

				if (isEndable) {
					stateEl.querySelector(".charsheet__state-remove")?.addEventListener("click", async (/** @type {*} */ e) => {
						e.stopPropagation();
						if (state.stateTypeId === "sunShield" && !this._tryConsumeStateToggleAction(stateType)) return;
						// (R47-a) Divine Favor narrative-boon toggles end via the OWNED path so
						// exactly this boon's state is removed (not deactivateState("custom"),
						// which would target every custom state by shared stateTypeId).
						if (state._dfNarrativeBoon && this._state.toggleDivineFavorBoonState) {
							this._state.toggleDivineFavorBoonState(state.sourceFeatureId);
							this.renderCombatStates();
							this.renderCombatDefenses();
							this.renderCombatEffects();
							this._page._renderActiveStates?.();
							this._page._saveCurrentCharacter?.();
							this._page._renderCharacter?.();
							return;
						}
						// Check if this is a custom ability state
						const customAbility = state.sourceFeatureId && this._state.getCustomAbilities?.()?.find(a => a.id === state.sourceFeatureId);
						if (customAbility) {
							this._state.toggleCustomAbility(customAbility.id);
							// Sync custom abilities panel
							this._page._customAbilitiesPanel?.render?.();
						} else if (state.stateTypeId === "custom") {
							if (!state.active || this._state.getActiveState(state.id) !== state) return;
							this._state.toggleActiveState(state.id);
						} else {
							this._state.deactivateState(state.stateTypeId, {reason: "manual"});
							// Bridge combat stance deactivation to the stance-specific system
							if (state.stateTypeId === "combatStance") {
								this._state.deactivateStance();
							}
						}
						await this._page._pDrainPendingStateEndSaves?.();
						this.renderCombatStates();
						this.renderCombatDefenses();
						this.renderCombatEffects();
						this._page._renderActiveStates?.();
						this._page._saveCurrentCharacter?.();
						this._page._renderCharacter?.();
					});
				}

				activeSection.append(stateEl);
			}

			for (const power of activeItemPowers) {
				const row = e_({tag: "div", clazz: "charsheet__combat-state-item charsheet__active-item-power badge badge-success mr-1 mb-1"});
				row.dataset.itemId = power.itemId;
				row.dataset.powerId = power.id;
				row.append(
					e_({tag: "span", clazz: "charsheet__active-item-power-name", txt: power.itemName}),
					e_({tag: "span", clazz: "charsheet__active-item-power-label", txt: `${power.name || "Speed"} active`}),
				);
				const manage = e_({tag: "button", clazz: "ve-btn ve-btn-xs ve-btn-default charsheet__active-item-power-manage", txt: "Manage power"});
				manage.type = "button";
				manage.setAttribute("aria-label", `Manage ${power.name || "Speed"} power on ${power.itemName}`);
				manage.addEventListener("click", () => this._page._openActiveItemPower(power, "combat"));
				row.append(manage);
				activeSection.append(row);
			}

			container.append(activeSection);
		}

		// === Section 2: Available to Activate ===
		if (availableFeatures.length > 0) {
			const availableSection = e_({outer: `<div class="charsheet__combat-available-section">
				<div class="ve-small ve-muted mb-1">Available to Activate</div>
			</div>`});

			availableFeatures.forEach(({feature, activationInfo, resource, stateTypeId, customAbilityId}) => {
				const stateType = activationInfo.stateType || CharacterSheetState.ACTIVE_STATE_TYPES[stateTypeId];
				// For custom abilities, get the actual ability's icon; otherwise use state type icon
				let icon = stateType?.icon || "⚡";
				const customAbility = feature.isCustomAbility ? this._state.getCustomAbility?.(feature.id) : null;
				if (feature.isCustomAbility) {
					icon = customAbility?.icon || this._getCustomAbilityIcon(feature.category);
				}
				const resourceCost = resource?.cost || activationInfo.staminaCost || stateType?.resourceCost || 1;
				const hasResourceAvailable = this._page._canUseFeature?.(feature, {activationInfo, resource}, resourceCost) ?? (!resource || resource.current >= resourceCost);

				const buttonText = this._getActivationButtonText({activationInfo, customAbility});

				// Get activation action type
				const activationAction = activationInfo.activationAction || stateType?.activationAction;
				const actionLabel = this._getActionLabel(activationAction);

				// Create hoverable feature name link
				const featureNameHtml = this._page._getFeatureHoverLink?.(feature) || feature.name;

				// Build resource info string
				let resourceInfo = "";
				let resourceTooltip = "";
				if (resource) {
					const shortName = this._getShortResourceName(resource.name);
					resourceInfo = `${resource.current}/${resource.max} ${shortName}`;
					resourceTooltip = `Uses ${resourceCost} ${resource.name} (${resource.current}/${resource.max} remaining)`;
				} else if (activationInfo.staminaCost) {
					resourceInfo = `${resourceCost} Stamina`;
					resourceTooltip = `Costs ${resourceCost} Stamina`;
				}

				const row = e_({outer: `
					<div class="charsheet__activatable-row ve-flex-v-center py-1 px-2 mb-1 rounded" 
						style="background: var(--cs-bg-surface, var(--rgb-bg-alt, #1e293b)); font-size: 0.85em;">
						<span class="mr-1">${icon}</span>
						<span class="flex-grow-1 text-truncate charsheet__state-name-link">${featureNameHtml}</span>
						<div class="ve-flex-v-center ml-auto">
							${actionLabel ? `<span class="ve-small ve-muted mr-1">${actionLabel}</span>` : ""}
							${resourceInfo ? `<span class="ve-small ve-muted mr-1" title="${resourceTooltip}">${resourceInfo}</span>` : ""}
							<button class="ve-btn ve-btn-xs ve-btn-success charsheet__activate-btn" 
								${!hasResourceAvailable ? `disabled title="Not enough ${resource?.name || "uses"} remaining"` : ""}>
								${buttonText}
							</button>
						</div>
					</div>
				`});

				row.querySelector(".charsheet__activate-btn")?.addEventListener("click", () => {
					this._activateCombatFeature(feature, stateTypeId, stateType, resource, resourceCost, activationInfo);
				});

				availableSection.append(row);
			});

			container.append(availableSection);
		}

		// Show message if nothing to display
		if (!hasActiveStates && availableFeatures.length === 0) {
			container.innerHTML = `<div class="ve-muted ve-text-center py-2">No activatable features</div>`;
		}

		// Set up quick activation buttons
		this._initQuickStateButtons();

		// Set up combat tracker buttons (idempotent)
		this._initCombatTracker();
	}

	async _activateCombatFeature (feature, stateTypeId, stateType, resource, resourceCost, activationInfo = null) {
		// (R47-a) Divine Favor narrative boons are activatable, duration-tracked TOGGLES routed
		// through the OWNED toggleDivineFavorBoonState() so the created active state carries the
		// boon's parsed duration/round countdown — the generic _activateFeatureState pipeline
		// does not forward a parsed duration for toggle states.
		if (feature?._dfNarrativeBoon && this._state.toggleDivineFavorBoonState) {
			this._state.toggleDivineFavorBoonState(feature.id);
			this._page._saveCurrentCharacter?.();
			this.renderCombatStates();
			this._page._renderActiveStates?.();
			// (R42/B4) Activation consumes the boon's 1/day use — refresh the Resources tracker
			// (Overview + Features tab) so the spent use is reflected everywhere immediately.
			this._page._renderResources?.();
			this._page._features?._renderResources?.();
			this._page._renderCharacter?.();
			return;
		}
		const activationResult = await this._page._activateFeatureState?.(feature, stateTypeId, stateType, resource, resourceCost, activationInfo);
		this.renderCombatStates();
		this._page._renderActiveStates?.();
		if (feature.isCustomAbility) {
			this._page._customAbilitiesPanel?.render?.();
		}
		return activationResult;
	}

	_tryConsumeStateToggleAction (stateType, activationInfo = null) {
		const actionType = activationInfo?.activationAction || stateType?.activationAction;
		if (!this._isActionTypeAvailable(actionType)) {
			const actionName = actionType === "bonus" ? "Bonus Action" : actionType === "reaction" ? "Reaction" : "Action";
			JqueryUtil.doToast({type: "warning", content: `${actionName} already used this round.`});
			return false;
		}
		this._consumeActionType(actionType);
		return true;
	}

	_getActivationButtonText ({activationInfo = null, customAbility = null} = {}) {
		const interactionMode = activationInfo?.interactionMode || (activationInfo?.isToggle ? "toggle" : "limited");
		const isLimitedUse = customAbility?.mode === "limited"
			|| interactionMode === "limited"
			|| interactionMode === "trigger"
			|| interactionMode === "instant";

		return isLimitedUse ? "Use" : "Activate";
	}

	/**
	 * Get action label for activation type
	 */
	_getActionLabel (actionType) {
		switch (actionType) {
			case "bonus": return "⚡ Bonus";
			case "action": return "⚔️ Action";
			case "reaction": return "🔄 Reaction";
			case "free": return "✨ Free";
			case "special": return "🔶 Special";
			case "varies": return "🔷 Varies";
			default: return "";
		}
	}

	_getActionTypeShortLabel (actionType) {
		switch (actionType) {
			case "bonus": return "Bonus";
			case "action": return "Action";
			case "reaction": return "Reaction";
			case "free": return "Free";
			case "special": return "Special";
			case "varies": return "Varies";
			default: return "";
		}
	}

	/**
	 * Get icon for custom ability category
	 */
	_getCustomAbilityIcon (category) {
		const icons = {
			"buff": "⬆️",
			"defensive": "🛡️",
			"offensive": "⚔️",
			"utility": "🔧",
			"homebrew": "🧪",
			"houserule": "📜",
			"boon": "✨",
			"curse": "💀",
			"temporary": "⏳",
			"item": "💎",
			"other": "⚡",
		};
		return icons[category] || "⚡";
	}

	/**
	 * Get a shortened version of a resource name for compact display
	 */
	_getShortResourceName (name) {
		if (!name) return "";
		// Common shortenings
		const shortenings = {
			"Bardic Inspiration": "Insp",
			"Channel Divinity": "CD",
			"Wild Shape": "WS",
			"Ki Points": "Ki",
			"Sorcery Points": "SP",
			"Superiority Dice": "SD",
			"Lay on Hands": "LoH",
			"Rage": "Rage",
			"Bladesong": "BS",
		};

		// Check for exact or partial match
		for (const [full, short] of Object.entries(shortenings)) {
			if (name.toLowerCase().includes(full.toLowerCase())) return short;
		}

		// Default: take first word or abbreviate
		const words = name.split(/\s+/);
		if (words.length === 1) return name.length > 8 ? `${name.slice(0, 6)}…` : name;
		// Take initials for multi-word names
		return words.map(w => w[0]).join("").toUpperCase();
	}

	_getStateBadgeClass (typeId) {
		const classes = {
			"rage": "badge-danger",
			"concentration": "badge-info",
			"wildshape": "badge-success",
			"dodge": "badge-primary",
			"defensivestance": "badge-warning",
			"combatStance": "badge-warning",
			"prone": "badge-secondary",
		};
		return classes[typeId] || "badge-secondary";
	}

	/**
	 * Check if a state can be manually ended
	 * Some passive features (like Tough, Unarmored Defense) shouldn't be endable
	 */
	_isStateEndable (state, stateType) {
		// If stateType explicitly says not endable
		if (stateType?.isPassive || stateType?.notEndable) return false;

		// If it has a resource cost, it's definitely endable (activated abilities)
		if (stateType?.resourceCost || stateType?.resourceName) return true;

		// Check source feature to see if it's a passive ability
		if (state.sourceFeatureId) {
			const feature = this._state.getFeatures?.().find(f => f.id === state.sourceFeatureId);
			if (feature) {
				const name = feature.name?.toLowerCase() || "";

				// Passive abilities that shouldn't be endable (truly passive, always-on effects)
				const passivePatterns = [
					/^unarmored defense$/i,
					/^tough$/i,
					/^durable$/i,
					/^observant$/i,
					/^alert$/i,
				];

				if (passivePatterns.some(p => p.test(name))) return false;
			}
		}

		return true;
	}

	_initQuickStateButtons () {
		// Only show Rage button if rage resource exists in parsed data
		const hasRageResource = this._state.getResources?.()?.some(r => r.name.toLowerCase().includes("rage"));
		document.getElementById("charsheet-combat-rage").style.display = hasRageResource ? "" : "none";

		// Show Concentration button if character has spellcasting
		// getSpellSlots returns an object keyed by level, not an array
		const spellSlots = this._state.getSpellSlots?.() || {};
		const hasSpellSlots = Object.values(spellSlots).some(slot => slot?.max > 0);
		const hasSpellcasting = hasSpellSlots || this._state.getSpells?.()?.length > 0;
		document.getElementById("charsheet-combat-concentrate").style.display = hasSpellcasting ? "" : "none";

		// Add hover attributes to Dodge button for action hover tooltip
		try {
			const dodgeHash = UrlUtil.encodeForHash(["Dodge", Parser.SRC_XPHB].join(HASH_LIST_SEP));
			const hoverAttrs = Renderer.hover.getHoverElementAttributes({
				page: UrlUtil.PG_ACTIONS,
				source: Parser.SRC_XPHB,
				hash: dodgeHash,
			});
			// Parse the attributes string and apply them to the button
			const dodgeBtn = document.getElementById("charsheet-combat-dodge");
			const tempEl = document.createElement("div");
			tempEl.innerHTML = `<span ${hoverAttrs}></span>`;
			const span = /** @type {*} */ (tempEl.firstChild);
			for (const attr of span.attributes) {
				dodgeBtn.setAttribute(attr.name, attr.value);
			}
		} catch (e) {
			// eslint-disable-next-line no-console
			console.warn("[Combat] Error adding Dodge hover attrs:", e);
		}

		// Rage button
		document.getElementById("charsheet-combat-rage").onclick = async () => {
			if (!this._state.isStateTypeActive?.("rage") && this._page._isChainedFuryRageChoiceAvailable?.()) {
				await this._page._pActivateChainedFuryRage();
				return;
			}
			if (this._state.isStateTypeActive?.("rage")) {
				this._state.deactivateState("rage");
			} else {
				// Check if character has rage resource
				const rageResource = this._state.getResources?.()?.find(r => r.name.toLowerCase().includes("rage"));
				if (rageResource && rageResource.current <= 0) {
					JqueryUtil.doToast({type: "warning", content: "No rage uses remaining!"});
					return;
				}
				this._state.activateState("rage");
				// Spend rage use
				if (rageResource) {
					this._state.setResourceCurrent(rageResource.id, rageResource.current - 1);
					this.renderCombatResources();
				}
			}
			this.renderCombatStates();
			this.renderCombatDefenses(); // Rage gives resistances
			this.renderCombatEffects(); // Rage gives advantage on STR checks/saves
			this.renderCombatVitality?.(); // World Tree: Vitality Surge temp HP + Life-Giving Force reminder
			this._page._renderActiveStates?.();
			this._page._saveCurrentCharacter?.();
			this._page._renderCharacter?.(); // Re-render to apply/remove effects
			this._updateQuickButtonStates();
		};

		// Dodge button
		document.getElementById("charsheet-combat-dodge").onclick = () => {
			if (this._state.isStateTypeActive?.("dodge")) {
				this._state.deactivateState("dodge");
			} else {
				this._state.activateState("dodge");
			}
			this.renderCombatStates();
			this.renderCombatEffects(); // Dodge gives advantage on DEX saves
			this._page._renderActiveStates?.();
			this._page._saveCurrentCharacter?.();
			this._page._renderCharacter?.(); // Re-render to apply/remove effects
			this._updateQuickButtonStates();
		};

		// Flanking button (optional rule). Deliberately a transient combat-tab toggle
		// (`_flankingEnabled`), NOT routed through the active-state system — this keeps
		// it separate from the TGTT Fighter Battle Tactic NAMED "Flanking". It is the
		// ONLY source of the situational +2 melee to-hit (via `_getCombatLocalAttackBonus`,
		// applied at roll time in `_rollAttack`). Not serialized, like the sneak-attack toggle.
		document.getElementById("charsheet-combat-flanking").onclick = () => {
			this._flankingEnabled = !this._flankingEnabled;
			this._updateQuickButtonStates();
		};

		// Apply Buff button — opens the same picker modal that the Overview tab
		// uses, so non-casters can track buffs cast on them by party members
		// (Aid, Bless, Haste, …) directly from the Combat tab without having to
		// hop back to Overview mid-fight.
		const applyBuffBtn = document.getElementById("charsheet-combat-apply-buff");
		if (applyBuffBtn) {
			applyBuffBtn.onclick = () => {
				if (typeof this._page._showApplyBuffModal === "function") this._page._showApplyBuffModal();
			};
		}

		// Concentration button (show modal to enter spell name)
		document.getElementById("charsheet-combat-concentrate").onclick = async () => {
			if (this._state.isConcentrating?.()) {
				const confirmed = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
					title: "Break Concentration?",
					textYes: "Yes, break",
					textNo: "Cancel",
					htmlDescription: `Currently concentrating on: <strong>${this._state.getConcentrationLabel?.() || "Unknown"}</strong>`,
				}));
				if (confirmed) {
					this._state.breakConcentration();
					this.renderCombatStates();
					this._page._renderActiveStates?.();
					this._page._saveCurrentCharacter?.();
					this._page._renderCharacter?.(); // Re-render to remove effects
				}
			} else {
				// Get character's known spells with concentration
				const allSpells = this._state.getSpells() || [];
				const concentrationSpells = allSpells.filter(spell => {
					// Check the stored concentration boolean property
					// (duration array format won't work for stored spells as duration is stored as string)
					return spell.concentration === true;
				});

				let spellName;
				if (concentrationSpells.length > 0) {
					// Build choice values - spell names plus a custom option
					const values = concentrationSpells.map(s => s.name);
					values.push("__OTHER__");

					const result = await InputUiUtil.pGetUserEnum({
						title: "Select Concentration Spell",
						values: values,
						fnDisplay: (val) => {
							if (val === "__OTHER__") return "-- Enter other spell --";
							const spell = concentrationSpells.find(s => s.name === val);
							return spell ? `${spell.name} (Level ${spell.level || 0})` : val;
						},
						isResolveItem: true,
						isAllowNull: true,
					});

					if (result === "__OTHER__") {
						spellName = await InputUiUtil.pGetUserString({title: "Enter spell name"});
					} else {
						spellName = result;
					}
				} else {
					// No concentration spells found, fallback to text input
					spellName = await InputUiUtil.pGetUserString({title: "Concentrating on which spell?"});
				}

				if (spellName) {
					this._state.setConcentration(spellName);
					this.renderCombatStates();
					this._page._renderActiveStates?.();
					this._page._saveCurrentCharacter?.();
					this._page._renderCharacter?.(); // Re-render to apply effects
				}
			}
			this._updateQuickButtonStates();
		};

		// Concentration Save button - roll CON save to maintain concentration
		document.getElementById("charsheet-combat-conc-save").onclick = async () => {
			if (!this._state.isConcentrating?.()) {
				JqueryUtil.doToast({type: "warning", content: "You are not currently concentrating on a spell."});
				return;
			}

			const context = this._page._getConcentrationContext?.();
			// Ask for damage amount to calculate DC
			const damageStr = await InputUiUtil.pGetUserString({
				title: "Concentration Save",
				default: "0",
				htmlDescription: `
					<p>Enter the damage you took to calculate the DC.</p>
					<p class="ve-muted ve-small">DC = max(10, damage ÷ 2)</p>
				`,
			});

			if (damageStr === null || (context && !context.isCurrent())) return;

			const damage = parseInt(damageStr) || 0;
			const concentrationCheck = typeof this._page.pGetConcentrationCheck === "function"
				? await this._page.pGetConcentrationCheck(damage)
				: this._state.makeConcentrationCheck(damage);
			if (concentrationCheck === null || (context && !context.isCurrent())) return;
			const dc = concentrationCheck.dc;
			const totalBonus = concentrationCheck.bonus;
			let rolled = this._page.rollD20({stateAdvantage: concentrationCheck.advantage, stateDisadvantage: concentrationCheck.disadvantage});
			const exhaustion = this._state._getExhaustionD20Penalty();
			const stateDice = this._page._rollStateDiceBonuses("save:con");
			const modifierDice = this._page._rollModifierDiceBonuses(concentrationCheck);
			const extra = -exhaustion + (stateDice?.total || 0) + (modifierDice?.total || 0);
			let success = rolled.roll + totalBonus + extra + (rolled.thelemar_critBonus || 0) >= dc;
			let rerollMessage = "";

			if (!success && this._state.canUseFocusedConcentrationReroll?.()) {
				this._state.useFocusedConcentrationReroll?.();
				rolled = replaceLowerD20(rolled, this._page.rollDice(1, 20), this._state.getSettings().thelemar_criticalRolls);
				success = rolled.roll + totalBonus + extra + rolled.thelemar_critBonus >= dc;
				rerollMessage = " Focused Spell rerolled the concentration die.";
			}

			const total = rolled.roll + totalBonus + extra + (rolled.thelemar_critBonus || 0);
			const diceText = [stateDice?.breakdownStr, modifierDice?.breakdownStr].filter(Boolean).join(" ");
			const breakdown = `${this._page.formatD20Breakdown(rolled, totalBonus, exhaustion ? ` - ${exhaustion} (exhaustion)` : "")}${diceText ? ` ${diceText}` : ""} = ${total} vs DC ${dc}`;
			const sourceText = concentrationCheck.sources.map(source => CharacterSheetClassUtils.escapeHtml(source)).join(", ");
			const resultEmoji = success ? "✅" : "❌";
			const resultText = success ? `SUCCESS - Concentration maintained!${rerollMessage}` : `FAILED - Concentration broken!${rerollMessage}`;
			if (!success) {
				if (context) this._page._endCheckedConcentration(context);
				else {
					this._state.breakConcentration?.();
					this.renderCombatStates();
					this._page._renderActiveStates?.();
					this._page._saveCurrentCharacter?.();
					this._updateQuickButtonStates();
				}
			} else if (rerollMessage) this._page._saveCurrentCharacter?.();
			const after = this._page._getConcentrationContext?.();
			await this._page.pAnimateD20(rolled);
			if (after && !after.isCurrent()) return;
			this._page.showDiceResult({
				title: "Concentration Save",
				total,
				subtitle: CharacterSheetClassUtils.escapeHtml(breakdown),
				resultClass: success ? "" : "charsheet__dice-result-total--fumble",
				resultNote: `${resultText}${sourceText ? ` Sources: ${sourceText}.` : ""}`,
			});

			JqueryUtil.doToast({
				type: success ? "success" : "danger",
				content: `${resultEmoji} ${CharacterSheetClassUtils.escapeHtml(breakdown)}. ${resultText}${sourceText ? ` Sources: ${sourceText}.` : ""}`,
			});
		};

		this._updateQuickButtonStates();
	}

	_updateQuickButtonStates () {
		// Update button active states - toggle both active class and button color
		const rageActive = this._state.isStateTypeActive?.("rage") || false;
		const rageBtn = document.getElementById("charsheet-combat-rage");
		rageBtn.classList.toggle("active", rageActive);
		rageBtn.classList.toggle("ve-btn-warning", rageActive); rageBtn.classList.toggle("ve-btn-danger", !rageActive);
		rageBtn.textContent = rageActive ? "End Rage" : "Rage";

		const dodgeActive = this._state.isStateTypeActive?.("dodge") || false;
		const dodgeBtn = document.getElementById("charsheet-combat-dodge");
		dodgeBtn.classList.toggle("active", dodgeActive);
		dodgeBtn.classList.toggle("ve-btn-warning", dodgeActive); dodgeBtn.classList.toggle("ve-btn-primary", !dodgeActive);
		dodgeBtn.textContent = dodgeActive ? "End Dodge" : "Dodge";

		// Flanking (transient optional-rule toggle, not an active state)
		const flankingActive = !!this._flankingEnabled;
		const flankingBtn = document.getElementById("charsheet-combat-flanking");
		if (flankingBtn) {
			flankingBtn.classList.toggle("active", flankingActive);
			flankingBtn.classList.toggle("ve-btn-warning", flankingActive); flankingBtn.classList.toggle("ve-btn-default", !flankingActive);
			flankingBtn.textContent = flankingActive ? "Flanking: ON" : "Flanking";
		}

		const concentrating = this._state.isConcentrating?.() || false;
		const concBtn = document.getElementById("charsheet-combat-concentrate");
		concBtn.classList.toggle("active", concentrating);
		concBtn.classList.toggle("ve-btn-info", concentrating); concBtn.classList.toggle("ve-btn-warning", !concentrating);
		if (concentrating) {
			const label = this._state.getConcentrationLabel?.() || this._state.getConcentration?.()?.spellName;
			concBtn.textContent = label ? `🔮 ${label}` : "Concentrating";
		} else {
			concBtn.textContent = "Concentrate";
		}

		// Show/hide concentration save button based on whether concentrating
		const concSaveBtn = document.getElementById("charsheet-combat-conc-save");
		concSaveBtn.style.display = (concentrating) ? "" : "none";
	}

	/**
	 * Update combat tracker UI (Start/End button, round display, Next Round button)
	 */
	_updateCombatTrackerUI () {
		const inCombat = this._state?.isInCombat?.() || false;
		const round = this._state?.getCombatRound?.() || 0;

		const startBtn = document.getElementById("charsheet-combat-start");
		const roundDisplay = document.getElementById("charsheet-combat-round-display");
		const roundNum = document.getElementById("charsheet-combat-round-num");
		const nextBtn = document.getElementById("charsheet-combat-next-round");

		if (inCombat) {
			startBtn.textContent = "🏁 End Combat"; startBtn.classList.remove("ve-btn-success"); startBtn.classList.add("ve-btn-danger");
			roundDisplay.style.display = "";
			roundNum.textContent = round;
			nextBtn.style.display = "";
		} else {
			startBtn.textContent = "⚔️ Start Combat"; startBtn.classList.remove("ve-btn-danger"); startBtn.classList.add("ve-btn-success");
			roundDisplay.style.display = "none";
			nextBtn.style.display = "none";
		}
	}

	_renderTurnOrderSummary () {
		const container = document.getElementById("charsheet-combat-turn-order");
		if (!container) return;
		const roster = this._state?.getCombatTurnOrder?.() || [];
		container.innerHTML = "";
		if (!roster.length) {
			container.append(e_({outer: `<div class="ve-muted ve-small">No turn order yet. Add combatants before using initiative-changing features.</div>`}));
			return;
		}

		const list = e_({outer: `<ol class="charsheet__turn-order-list"></ol>`});
		for (const participant of roster) {
			const row = e_({outer: `<li class="charsheet__turn-order-item${participant.hasActed ? " charsheet__turn-order-item--acted" : ""}">
				<span class="charsheet__turn-order-initiative">${participant.initiative}</span>
				<span class="charsheet__turn-order-name"></span>
				<button type="button" class="ve-btn ve-btn-xs ${participant.hasActed ? "ve-btn-default" : "ve-btn-primary"}" data-role="acted">${participant.hasActed ? "Acted" : "Mark acted"}</button>
			</li>`});
			row.querySelector(".charsheet__turn-order-name").textContent = participant.name;
			row.querySelector(`[data-role="acted"]`).addEventListener("click", () => {
				this._state.markCombatTurnOrderParticipantActed(participant.id, !participant.hasActed);
				this._renderTurnOrderSummary();
				this._page._saveCurrentCharacter?.();
			});
			list.append(row);
		}
		container.append(list);
	}

	async pShowTurnOrderModal () {
		const trigger = typeof document !== "undefined" ? document.activeElement : null;
		const {eleModalInner: modalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: "Manage Turn Order",
			isMinHeight0: true,
		});
		const body = e_({outer: `<div>
			<p class="ve-muted mb-3">Track only the names, initiative values, and whether each creature has acted this round.</p>
			<div class="charsheet__turn-order-add mb-3">
				<label><span class="ve-bold">Creature</span><input class="form-control input-xs mt-1" data-role="name" placeholder="Creature name"></label>
				<label><span class="ve-bold">Initiative</span><input class="form-control input-xs mt-1" data-role="initiative" type="number" step="1" value="10"></label>
				<button type="button" class="ve-btn ve-btn-primary" data-role="add">Add</button>
			</div>
			<div data-role="list"></div>
			<div class="charsheet__modal-actions mt-3">
				<button type="button" class="ve-btn ve-btn-primary" data-role="done">Done</button>
			</div>
		</div>`});
		const list = body.querySelector(`[data-role="list"]`);
		const inputName = body.querySelector(`[data-role="name"]`);
		const inputInitiative = body.querySelector(`[data-role="initiative"]`);
		const renderList = () => {
			list.innerHTML = "";
			const roster = this._state.getCombatTurnOrder();
			if (!roster.length) {
				list.append(e_({outer: `<div class="ve-muted ve-text-center py-3">No combatants added.</div>`}));
				return;
			}
			for (const participant of roster) {
				const row = e_({outer: `<div class="charsheet__turn-order-editor-row">
					<input class="form-control input-xs" data-role="name" aria-label="Creature name">
					<input class="form-control input-xs" data-role="initiative" type="number" step="1" aria-label="Initiative">
					<label class="ve-flex-v-center"><input type="checkbox" data-role="acted"> <span class="ml-1">Acted</span></label>
					<button type="button" class="ve-btn ve-btn-xs ve-btn-danger" data-role="remove" aria-label="Remove combatant">Remove</button>
				</div>`});
				const name = row.querySelector(`[data-role="name"]`);
				const initiative = row.querySelector(`[data-role="initiative"]`);
				const acted = row.querySelector(`[data-role="acted"]`);
				name.value = participant.name;
				initiative.value = participant.initiative;
				acted.checked = participant.hasActed;
				const saveRow = () => {
					this._state.upsertCombatTurnOrderParticipant({
						id: participant.id,
						name: name.value,
						initiative: initiative.value,
						hasActed: acted.checked,
					});
					renderList();
					this._renderTurnOrderSummary();
					this._page._saveCurrentCharacter?.();
				};
				name.addEventListener("change", saveRow);
				initiative.addEventListener("change", saveRow);
				acted.addEventListener("change", saveRow);
				row.querySelector(`[data-role="remove"]`).addEventListener("click", () => {
					this._state.removeCombatTurnOrderParticipant(participant.id);
					renderList();
					this._renderTurnOrderSummary();
					this._page._saveCurrentCharacter?.();
				});
				list.append(row);
			}
		};
		body.querySelector(`[data-role="add"]`).addEventListener("click", () => {
			const id = this._state.upsertCombatTurnOrderParticipant({
				name: inputName.value,
				initiative: inputInitiative.value,
			});
			if (!id) {
				JqueryUtil.doToast({type: "warning", content: "Enter a creature name and numeric initiative."});
				return;
			}
			inputName.value = "";
			renderList();
			this._renderTurnOrderSummary();
			this._page._saveCurrentCharacter?.();
			inputName.focus();
		});
		body.querySelector(`[data-role="done"]`).addEventListener("click", () => doClose(true));
		modalInner.append(body);
		renderList();
		csFocusModalOnOpen(modalInner);
		await pGetResolved();
		csRestoreModalFocus(trigger);
		this._renderTurnOrderSummary();
	}

	/**
	 * Surface a toast for any turn-start effects applied by the most recent
	 * `startCombat()`/`advanceRound()` call (Heroic Warrior's Heroic Inspiration
	 * grant, Champion Survivor's Heroic Rally heal, etc. — see
	 * `CharacterSheetState#getTurnStartEffects`/`applyTurnStartEffects`). Generic:
	 * any future turn-start effect source is surfaced automatically.
	 */
	_toastTurnStartEffects () {
		const effects = this._state.getLastTurnStartEffects?.() || [];
		for (const effect of effects) {
			if (effect.type === "grantInspiration") {
				JqueryUtil.doToast({type: "success", content: `${effect.source}: gained Heroic Inspiration!`});
			} else if (effect.type === "heal" && effect.amount) {
				const note = effect.note ? ` (${effect.note})` : "";
				JqueryUtil.doToast({type: "success", content: `${effect.source}: healed ${effect.amount} HP.${note}`});
			}
		}
	}

	/**
	 * Initialise combat tracker button handlers (called once on first render)
	 */
	_initCombatTracker () {
		if (this._combatTrackerInitialised) return;
		this._combatTrackerInitialised = true;
		document.getElementById("charsheet-combat-turn-order-manage").onclick = () => this.pShowTurnOrderModal();

		document.getElementById("charsheet-combat-start").onclick = () => {
			if (this._state.isInCombat?.()) {
				this._state.endCombat();
				this._lastSneakAttackRoundUsed = null;
				this._sneakAttackEnabled = false;
				this._sneakAttackHasAdjacentAlly = false;
				this._lastAttackContext = null;
				this._pendingActiveStateDamageRiders = null;
				this._handOfHarmUsedThisTurn = false;
				this._flankingEnabled = false;
				this._resetTurnActionUsage();
				this._resetCunningStrikeSelections();
				JqueryUtil.doToast({type: "info", content: "Combat ended."});
			} else {
				this._state.startCombat();
				this._resolveHybridBloodlustAtTurnStart();
				this._lastSneakAttackRoundUsed = null;
				this._sneakAttackEnabled = false;
				this._sneakAttackHasAdjacentAlly = false;
				this._lastAttackContext = null;
				this._handOfHarmUsedThisTurn = false;
				this._flankingEnabled = false;
				this._resetTurnActionUsage();
				this._resetCunningStrikeSelections();
				JqueryUtil.doToast({type: "success", content: "Combat started — Round 1!"});
				this._toastTurnStartEffects();
			}
			this.renderCombatStates();
			this.renderCombatActions();
			this.renderCombatEffects();
			this._renderSneakAttackToggle?.();
			this._page._saveCurrentCharacter?.();
		};

		document.getElementById("charsheet-combat-next-round").onclick = () => {
			const expired = this._state.advanceRound?.() || [];
			this._resolveHybridBloodlustAtTurnStart();
			const round = this._state.getCombatRound?.() || 0;
			this._resetTurnActionUsage();
			this._sneakAttackHasAdjacentAlly = false;
			this._lastAttackContext = null;
			this._resetCunningStrikeSelections();

			if (expired) {
				JqueryUtil.doToast({type: "warning", content: `Round ${round} — expired: ${expired.join(", ")}`});
			} else {
				JqueryUtil.doToast({type: "info", content: `Round ${round}`});
			}
			this._toastTurnStartEffects();

			this.renderCombatStates();
			this.renderCombatActions();
			this._renderSneakAttackToggle?.();
			this.renderCombatDefenses();
			this.renderCombatEffects();
			this.renderCombatVitality?.(); // World Tree: refresh Life-Giving Force round-start reminder/roller
			this._page._renderActiveStates?.();
			this._page._saveCurrentCharacter?.();
			this._page._renderCharacter?.();
			this._updateQuickButtonStates();
		};
	}

	/**
	 * Render Combat Methods section (Thelemar homebrew)
	 */
	renderCombatMethods () {
		// Get combat method features from character
		const features = this._state.getFeatures();
		const combatMethods = features.filter(f => CharacterSheetClassUtils.isCombatMethod(f));

		// Main page section
		const section = document.getElementById("charsheet-combat-methods-section");
		const container = document.getElementById("charsheet-combat-methods");
		const dcDisplay = document.getElementById("charsheet-method-dc");
		const staminaDisplay = document.getElementById("charsheet-stamina-pool");

		// Combat Tab section
		const tabSection = document.getElementById("charsheet-combat-methods-tab-section");
		const tabContainer = document.getElementById("charsheet-combat-methods-tab");
		const tabDcDisplay = document.getElementById("charsheet-method-dc-tab");

		// Methods count mini-stats (current known / max learnable)
		const methodsCountDisplay = document.getElementById("charsheet-methods-count");
		const tabMethodsCountDisplay = document.getElementById("charsheet-methods-count-tab");
		const maxMethods = this._getCharacterMaxMethods();
		const fmtMethodsCount = (current) => `${current} / ${maxMethods > 0 ? maxMethods : "∞"}`;

		if (!section || !container) return;

		// Hide sections if no combat methods
		if (combatMethods.length === 0) {
			// The main read-only summary stays hidden until something is learned.
			section.style.display = "none";

			// But if the character has combat-method ACCESS (a class with a CTM
			// progression), keep the combat-tab section visible so the "Manage"
			// button is reachable to learn the first method.
			if (tabSection) {
				if (this._hasCombatMethodAccess()) {
					tabSection.style.display = "";

					const calcs = this._state.getFeatureCalculations();
					const profBonus = this._state.getProficiencyBonus();
					const methodDC = calcs.combatMethodDc ??
						(8 + profBonus + Math.max(this._state.getAbilityMod("str"), this._state.getAbilityMod("dex")));
					if (tabDcDisplay) tabDcDisplay.textContent = methodDC;

					if (methodsCountDisplay) methodsCountDisplay.textContent = fmtMethodsCount(0);
					if (tabMethodsCountDisplay) tabMethodsCountDisplay.textContent = fmtMethodsCount(0);

					this._state.ensureStaminaInitialized?.();
					const staminaMax = this._state.getStaminaMax?.() ?? 0;
					if (staminaDisplay) staminaDisplay.textContent = staminaMax;
					this._updateStaminaDisplay();

					if (tabContainer) {
						tabContainer.innerHTML = `<div class="ve-muted ve-text-center py-2">No combat methods known yet. Click <strong>Manage</strong> to learn your first one.</div>`;
					}
				} else {
					tabSection.style.display = "none";
				}
			}
			return;
		}

		section.style.display = "";
		if (tabSection) tabSection.style.display = "";
		container.innerHTML = "";
		if (tabContainer) tabContainer.innerHTML = "";

		// Use state-calculated Method DC (handles Monk +1 base, WIS mod, Hexblade/Bladesinger override)
		const calcs = this._state.getFeatureCalculations();
		const profBonus = this._state.getProficiencyBonus();
		const methodDC = calcs.combatMethodDc ??
			(8 + profBonus + Math.max(this._state.getAbilityMod("str"), this._state.getAbilityMod("dex")));
		if (dcDisplay) dcDisplay.textContent = methodDC;
		if (tabDcDisplay) tabDcDisplay.textContent = methodDC;

		// Methods count (known / max)
		const methodsCountText = fmtMethodsCount(combatMethods.length);
		if (methodsCountDisplay) methodsCountDisplay.textContent = methodsCountText;
		if (tabMethodsCountDisplay) tabMethodsCountDisplay.textContent = methodsCountText;

		// Ensure stamina is initialized, then read from state (single source of truth)
		this._state.ensureStaminaInitialized();
		const staminaMax = this._state.getStaminaMax();
		if (staminaDisplay) staminaDisplay.textContent = staminaMax;
		if (this._state.getStaminaCurrent() === null || this._state.getStaminaCurrent() === undefined) {
			this._state.setStaminaCurrent(staminaMax);
		}

		// Update stamina display
		this._updateStaminaDisplay();

		// Group methods by tradition
		const methodsByTradition = new Map();
		for (const method of combatMethods) {
			const tradCode = this._getMethodTradition(method);
			if (!methodsByTradition.has(tradCode)) {
				methodsByTradition.set(tradCode, []);
			}
			methodsByTradition.get(tradCode).push(method);
		}

		// Render methods grouped by tradition to both containers
		this._renderMethodsToContainer(container, methodsByTradition, {showUseButton: false});
		this._renderMethodsToContainer(tabContainer, methodsByTradition, {showUseButton: true});
	}

	/**
	 * Render the Primal Focus control block on the Combat tab (TGTT Ranger).
	 * Surfaces the active focus mode, a Predator/Prey switch (consuming a Focus Switch),
	 * the stateful in-play actions (Hunter's Dodge uses, Focused Quarry toggle), and the
	 * full mode-ability catalog as focus-gated reminder rows. The granted combat methods
	 * themselves remain in (and are usable from) the Combat Methods section above.
	 */
	renderCombatRanger () {
		const section = document.getElementById("charsheet-combat-ranger-section");
		const container = document.getElementById("charsheet-combat-ranger");
		if (!section || !container) return;

		if (!this._state.hasPrimalFocus?.()) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		section.style.display = "";
		container.innerHTML = "";

		const calcs = this._state.getFeatureCalculations?.() || {};
		const mode = this._state.getPrimalFocusMode?.() || "predator";
		const isPredator = mode === "predator";
		const switchesRemaining = this._state.getFocusSwitchesRemaining?.() ?? 0;
		const isUnlimited = switchesRemaining === "Unlimited" || calcs.focusSwitchesMax === "Unlimited";
		const switchesMax = calcs.focusSwitchesMaxNum ?? calcs.focusSwitchesMax ?? 1;
		const switchesText = isUnlimited ? "∞" : `${switchesRemaining}/${switchesMax}`;

		const block = e_({tag: "div", clazz: "charsheet__combat-ranger"});

		let html = `
			<div class="ve-flex-v-center gap-2 mb-2 ve-flex-wrap">
				<span class="badge ${isPredator ? "badge-danger" : "badge-info"}" style="font-size: 1em; padding: 5px 10px;">${csCombatIcon(isPredator ? "target" : "shield")} ${isPredator ? "Predator" : "Prey"}</span>
				<span class="badge badge-secondary" title="Focus Switches remaining (per long rest)">${csCombatIcon("refresh")} ${switchesText}</span>
				${isUnlimited ? "" : `<button class="cs-combat-btn charsheet__combat-pf-switches-edit" title="Manually set remaining Focus Switches" aria-label="Set remaining Focus Switches">${csCombatIcon("edit")}</button>`}
			</div>
			<div class="ve-flex gap-2 mb-2">
				<button class="cs-combat-btn ${isPredator ? "cs-combat-btn--selected" : ""} charsheet__combat-pf-btn" data-mode="predator" ${isPredator ? "disabled" : ""}>${csCombatIcon("target")}<span>Predator</span></button>
				<button class="cs-combat-btn ${!isPredator ? "cs-combat-btn--selected" : ""} charsheet__combat-pf-btn" data-mode="prey" ${!isPredator ? "disabled" : ""}>${csCombatIcon("shield")}<span>Prey</span></button>
			</div>`;

		// Stateful in-play actions for the active mode
		if (isPredator) {
			const quarrySet = !!this._state.getFocusedQuarry?.();
			html += `
				<div class="ve-flex-v-center gap-2 mb-2">
					<span class="badge ${quarrySet ? "badge-danger" : "badge-secondary"}" title="Focused Quarry (Predator focus)">${csCombatIcon("target")} Focused Quarry: ${quarrySet ? "Set" : "None"}</span>
					<button class="cs-combat-btn ${quarrySet ? "" : "cs-combat-btn--primary"} charsheet__combat-quarry-toggle">${csCombatIcon(quarrySet ? "cross" : "target")}<span>${quarrySet ? "Clear" : "Designate"}</span></button>
				</div>`;
		} else {
			const dodgeRemaining = this._state.getHuntersDodgeRemaining?.() ?? 0;
			const dodgeMax = calcs.huntersDodgeUses ?? 0;
			if (dodgeMax > 0) {
				// Dedicated use-button row. The name is hoverable (renders the
				// reminder note via the renderer's inline-hover), matching the
				// Combat-method rows; falls back to plain text if unavailable.
				const dodgeName = CharacterSheetClassUtils.buildInlineEntriesHoverLink?.("Hunter's Dodge", "Hunter's Dodge", [CharacterSheetClassUtils.getHuntersDodgeNote?.()]) || "Hunter's Dodge";
				const dodgeNote = CharacterSheetClassUtils.getHuntersDodgeNote?.() || "";
				// Standard ranger-ability grid (name / badge column / note) so the row
				// matches its sibling focus-mode reminder rows, while the badge column
				// keeps the interactive uses badge + Use button + edit manual-edit (Combat).
				html += `
				<div class="charsheet__ranger-ability-row">
					<span class="charsheet__ranger-ability-name">${csCombatIcon("shield")} ${dodgeName}</span>
					<span class="charsheet__ranger-ability-badge">
						<span class="badge ${dodgeRemaining > 0 ? "badge-info" : "badge-danger"}">${dodgeRemaining}/${dodgeMax}</span>
						<button class="cs-combat-btn cs-combat-btn--primary charsheet__combat-dodge-use" ${dodgeRemaining > 0 ? "" : "disabled"}>${csCombatIcon("shield")}<span>Use</span></button>
						<button class="cs-combat-btn charsheet__combat-dodge-edit" title="Manually set remaining Hunter's Dodge uses" aria-label="Set remaining Hunter's Dodge uses">${csCombatIcon("edit")}</button>
					</span>
					<span class="charsheet__ranger-ability-note">${dodgeNote}</span>
				</div>`;
			}
		}

		// Full mode-ability catalog as focus-gated reminder rows (no fabricated numbers).
		// Methods (granted combat methods) and applied-elsewhere passives are filtered
		// out generically — methods are usable from the Combat Methods section above and
		// applied-elsewhere effects are already baked into other panels.
		const abilities = (CharacterSheetClassUtils.getPrimalFocusModeAbilities?.(mode, {
			upgrade1: !!calcs.primalFocusUpgrade1,
			upgrade2: !!calcs.primalFocusUpgrade2,
			upgrade3: !!calcs.primalFocusUpgrade3,
		}) || []).filter(ab => CharacterSheetClassUtils.isPrimalFocusAbilityRowEligible?.(ab));
		if (abilities.length) {
			html += `<div class="charsheet__combat-ranger-abilities mt-1">`;
			abilities.forEach(ab => {
				let badge;
				if (ab.kind === "usable") {
					const at = ab.actionType;
					const actKind = at === "bonus" ? "bonus" : at === "reaction" ? "reaction" : "action";
					badge = csCombatActionChip(actKind);
				} else {
					badge = `<span class="cs-combat-chip" title="Passive / situational">${csCombatIcon("spark")}<span>Passive</span></span>`;
				}
				// Hoverable name (renders the note as an inline-hover entry, like the
				// Combat-method rows above); falls back to plain text.
				const nameHtml = CharacterSheetClassUtils.buildInlineEntriesHoverLink?.(ab.name, ab.name, [ab.note]) || ab.name;
				html += `
					<div class="charsheet__ranger-ability-row">
						<span class="charsheet__ranger-ability-name">${nameHtml}</span>
						<span class="charsheet__ranger-ability-badge">${badge}</span>
						<span class="charsheet__ranger-ability-note">${ab.note}</span>
					</div>`;
			});
			html += `</div>`;
		}

		block.innerHTML = html;
		container.appendChild(block);

		// Attach listeners to the freshly-created elements (avoids handler pileup across renders)
		block.querySelectorAll(".charsheet__combat-pf-btn").forEach(btn => {
			btn.addEventListener("click", () => {
				const targetMode = btn.dataset.mode;
				if (targetMode === (this._state.getPrimalFocusMode?.() || "predator")) return;
				const success = this._state.switchPrimalFocus?.();
				if (success) {
					this._page.saveCharacter();
					this._page.renderCharacter();
					JqueryUtil.doToast({type: "success", content: `Switched to ${targetMode.toTitleCase()} Focus`});
				} else {
					JqueryUtil.doToast({type: "warning", content: "No focus switches remaining! Rest to regain switches."});
				}
			});
		});
		block.querySelector(".charsheet__combat-dodge-use")?.addEventListener("click", () => {
			const success = this._state.useHuntersDodge?.();
			if (success) {
				this._page.saveCharacter();
				this._page.renderCharacter();
				JqueryUtil.doToast({type: "success", content: "Used Hunter's Dodge"});
			} else {
				JqueryUtil.doToast({type: "warning", content: "No Hunter's Dodge uses remaining! Rest to regain uses."});
			}
		});
		block.querySelector(".charsheet__combat-pf-switches-edit")?.addEventListener("click", async () => {
			const max = calcs.focusSwitchesMaxNum ?? calcs.focusSwitchesMax ?? 1;
			const cur = this._state.getFocusSwitchesRemaining?.();
			const next = await InputUiUtil.pGetUserNumber({
				inputMode: "numeric",
				title: "Set remaining Focus Switches",
				min: 0,
				max,
				int: true,
				default: typeof cur === "number" ? cur : max,
			});
			if (next == null || typeof next === "symbol") return;
			if (this._state.setFocusSwitchesRemaining?.(next)) {
				this._page.saveCharacter();
				this._page.renderCharacter();
			}
		});
		block.querySelector(".charsheet__combat-dodge-edit")?.addEventListener("click", async () => {
			const max = calcs.huntersDodgeUses ?? 0;
			const cur = this._state.getHuntersDodgeRemaining?.() ?? 0;
			const next = await InputUiUtil.pGetUserNumber({
				inputMode: "numeric",
				title: "Set remaining Hunter's Dodge uses",
				min: 0,
				max,
				int: true,
				default: cur,
			});
			if (next == null || typeof next === "symbol") return;
			if (this._state.setHuntersDodgeRemaining?.(next)) {
				this._page.saveCharacter();
				this._page.renderCharacter();
			}
		});
		block.querySelector(".charsheet__combat-quarry-toggle")?.addEventListener("click", () => {
			const quarrySet = !!this._state.getFocusedQuarry?.();
			this._state.setFocusedQuarry?.(quarrySet ? null : "manual");
			this._page.saveCharacter();
			this._page.renderCharacter();
			JqueryUtil.doToast({type: "success", content: quarrySet ? "Cleared Focused Quarry" : "Designated Focused Quarry"});
		});
	}

	/**
	 * Druid Resources combat-tab panel (Wild Shape / Wild Companion / Zodiac Form).
	 *
	 * Self-contained (own `#charsheet-combat-druid-section` + inner container) so it does
	 * not collide with the generic Resources panel or any other combat-tab panel. The
	 * panel is a thin VIEW: its data model comes from the dedicated Druid Resources
	 * module (`page._druidResources.getCombatSummary()`, single source of truth) and every
	 * action delegates to that module's public methods — so picker/spend logic is never
	 * duplicated and the modal + combat tab stay in sync. Gated on the module being
	 * available AND applicable (parallels `renderCombatRanger`'s `hasPrimalFocus` gate);
	 * if the module failed to load, the panel hides and the generic Active-States list
	 * still surfaces the rows (no stranding).
	 */
	/**
	 * Ioun Stones — the fast in-play route.
	 *
	 * Deliberately NOT a copy of the modal. In combat the only questions are "how many stones
	 * am I actually getting benefit from" and "can I take them down in one action", so the
	 * panel answers those two and defers everything else to the manager. Reads
	 * `page._ioun.getCombatSummary()` — the same single source of truth the modal uses — and
	 * delegates every action to that module, so the two can never disagree.
	 *
	 * The section carries `.cs-adaptive-panel`, so its narrow layout is driven by its container
	 * width rather than by which tab rendered it.
	 */
	renderCombatIoun () {
		const section = document.getElementById("charsheet-combat-ioun-section");
		const container = document.getElementById("charsheet-combat-ioun");
		if (!section || !container) return;

		const ioun = this._page?._ioun;
		const summary = (this._page?._iounEnabled && ioun?.getCombatSummary)
			? ioun.getCombatSummary()
			: null;

		if (!summary || !summary.applicable) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		section.style.display = "";

		// "Set" appears only when the character actually has a host item, so the 99% who do not
		// never see a permanent zero for a mechanic they cannot use.
		const stripHtml = csCombatStatusStrip([
			{label: "In orbit", value: summary.orbitingCount},
			...(summary.setCount ? [{label: "Set", value: summary.setCount}] : []),
			{label: "Bonded", value: summary.bondedCount},
			{label: "Can act", value: summary.actionableCount},
		], {ariaLabel: "Ioun Stones"});

		// Only the batch action is offered here. Tossing a stone up is a Magic action PER
		// stone, so it belongs in the manager where the player can see what they are paying.
		const stowHtml = summary.orbitingCount
			? `<button type="button" class="cs-combat-btn charsheet__ioun-stow-all" title="Seize and stow every orbiting stone — one Utilize action, any number of stones">${csCombatIcon("reset")}<span>Stow all</span></button>`
			: "";

		const warnHtml = !summary.functioningCount
			? `<div class="cs-ioun-notice cs-ioun-notice--warn">${csCombatIcon("warning")}<span>Nothing in orbit or set — your bonded stones confer nothing.</span></div>`
			: (summary.isConspicuous
				? `<div class="cs-ioun-notice cs-ioun-notice--warn">${csCombatIcon("warning")}<span>Large collection: you normally can't hide in darkness.</span></div>`
				: "");

		container.innerHTML = `
			<div class="cs-ioun-combat">
				${stripHtml}
				${warnHtml}
				<div class="cs-ioun-combat__actions cs-combat-feature__options">
					${stowHtml}
					<button type="button" class="cs-combat-btn cs-combat-btn--primary charsheet__ioun-manage" title="Open the Ioun Stone manager">Manage…</button>
				</div>
			</div>`;

		container.querySelector(".charsheet__ioun-stow-all")?.addEventListener("click", () => ioun.stowAll());
		container.querySelector(".charsheet__ioun-manage")?.addEventListener("click", () => ioun.openModal());
	}

	renderCombatDruidResources () {
		const section = document.getElementById("charsheet-combat-druid-section");
		const container = document.getElementById("charsheet-combat-druid");
		if (!section || !container) return;

		const druid = this._page?._druidResources;
		const summary = (this._page?._druidResourcesEnabled && druid?.getCombatSummary)
			? druid.getCombatSummary()
			: null;

		if (!summary || !summary.applicable) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		section.style.display = "";
		container.innerHTML = "";

		const block = e_({tag: "div", clazz: "charsheet__combat-druid"});
		let html = "";

		// --- Wild Shape ---
		const ws = summary.wildShape;
		const beastNameHtml = ws.inForm ? CharacterSheetClassUtils.buildCreatureHoverNameHtml(ws.beast, "ve-bold charsheet__combat-druid-beast") : "";
		const beastStatsHtml = ws.inForm ? CharacterSheetClassUtils.buildCreatureStatLineHtml(ws.beast) : "";
		if (ws.has) {
			html += `
				<div class="charsheet__combat-druid-block cs-combat-feature">
					<div class="cs-combat-feature__title">
						${csCombatIcon("beast")}<span class="charsheet__combat-druid-label">Wild Shape</span>
						${csCombatPoolCaption(ws.current, ws.max)}
					</div>
					${ws.rechargeLabel ? `<div class="ve-small ve-muted charsheet__combat-druid-note mt-1">${ws.rechargeLabel}</div>` : ""}
					${ws.inForm ? `<div class="ve-small charsheet__combat-druid-active mt-1">Currently: ${beastNameHtml}</div>${beastStatsHtml ? `<div class="ve-small ve-muted charsheet__combat-druid-beaststats">${beastStatsHtml}</div>` : ""}` : ""}
					${ws.usesKnownForms ? `<div class="ve-small ve-muted charsheet__combat-druid-knownforms mt-1">Known Forms: ${ws.knownForms.length}/${ws.knownFormsMax}</div>` : ""}
					<div class="charsheet__combat-druid-actions cs-combat-feature__options">
						${ws.inForm
		? `<button class="cs-combat-btn cs-combat-btn--danger charsheet__combat-druid-end" title="Revert to your normal form (no use refunded)">${csCombatIcon("reset")}<span>End Wild Shape</span></button>`
		: `<button class="cs-combat-btn cs-combat-btn--primary charsheet__combat-druid-transform" ${ws.canTransform ? "title=\"Pick a beast to assume; spends 1 use after you choose\"" : "disabled title=\"No Wild Shape uses remaining\""}>${csCombatIcon("beast")}<span>Transform…</span></button>`}
						${ws.usesKnownForms ? `<button class="cs-combat-btn charsheet__combat-druid-addform" ${ws.canAddForm ? "title=\"Learn a new Beast form\"" : "disabled title=\"You already know the maximum number of forms\""}>Add Form…</button>` : ""}
						<button class="cs-combat-btn charsheet__combat-druid-minus" ${ws.current > 0 ? "title=\"Spend 1 Wild Shape use\"" : "disabled title=\"No uses to spend\""} aria-label="Spend one Wild Shape use">−</button>
						<button class="cs-combat-btn charsheet__combat-druid-plus" ${ws.current < ws.max ? "title=\"Restore 1 Wild Shape use\"" : "disabled title=\"Already at maximum\""} aria-label="Restore one Wild Shape use">+</button>
					</div>
				</div>`;
		}

		// --- Wild Companion ---
		const wc = summary.wildCompanion;
		if (wc.has) {
			html += `
				<div class="charsheet__combat-druid-block cs-combat-feature">
					<div class="cs-combat-feature__title">
						${csCombatIcon("familiar")}<span class="charsheet__combat-druid-label">Wild Companion</span>
					</div>
					<div class="ve-small ve-muted charsheet__combat-druid-note mt-1">Spends 1 Wild Shape use to summon a Fey familiar${wc.duration ? ` (${wc.duration})` : ""}.</div>
					<div class="charsheet__combat-druid-actions cs-combat-feature__options">
						<button class="cs-combat-btn cs-combat-btn--primary charsheet__combat-druid-summon" ${wc.canSummon ? "title=\"Open the familiar picker; spends 1 Wild Shape use\"" : "disabled title=\"No Wild Shape uses remaining\""}>${csCombatIcon("familiar")}<span>Summon Familiar</span></button>
					</div>
				</div>`;
		}

		// --- Zodiac Form ---
		const zo = summary.zodiac;
		if (zo.has) {
			html += `
				<div class="charsheet__combat-druid-block cs-combat-feature">
					<div class="cs-combat-feature__title">
						${csCombatIcon("spark")}<span class="charsheet__combat-druid-label">Zodiac Form</span>
					</div>
					${zo.activeFormName
		? `<div class="ve-small charsheet__combat-druid-active mt-1">Active: <span class="ve-bold charsheet__combat-druid-zodiac-name"></span></div>`
		: `<div class="ve-small ve-muted charsheet__combat-druid-note mt-1">No constellation assumed.</div>`}
					<div class="charsheet__combat-druid-actions cs-combat-feature__options">
						<button class="cs-combat-btn cs-combat-btn--primary charsheet__combat-druid-zodiac-choose" ${zo.canChoose ? "title=\"Open the constellation picker; spends 1 Wild Shape use\"" : "disabled title=\"No Wild Shape uses remaining\""}>${csCombatIcon("spark")}<span>Choose Zodiac Form…</span></button>
						${zo.activeFormName ? `<button class="cs-combat-btn charsheet__combat-druid-zodiac-dismiss" title="Dismiss the active Zodiac Form (no use refunded)">Dismiss</button>` : ""}
					</div>
				</div>`;
		}

		block.innerHTML = html;
		// Form/creature NAMES are HTML-escaped inside the class-utils helpers (beast
		// name) or set via textContent (zodiac) — never raw-interpolated — to avoid
		// injection from imported/user-supplied companion or form names.
		if (zo.activeFormName) { const el = block.querySelector(".charsheet__combat-druid-zodiac-name"); if (el) el.textContent = zo.activeFormName; }
		container.appendChild(block);

		// Listeners attach to the freshly-created elements each render (no pileup).
		block.querySelector(".charsheet__combat-druid-transform")?.addEventListener("click", () => druid.pTransform());
		block.querySelector(".charsheet__combat-druid-addform")?.addEventListener("click", () => druid.pAddKnownForm());
		block.querySelector(".charsheet__combat-druid-end")?.addEventListener("click", () => druid.endWildShape());
		block.querySelector(".charsheet__combat-druid-minus")?.addEventListener("click", () => {
			if (!druid.spendUse()) JqueryUtil.doToast({type: "warning", content: "No Wild Shape uses to spend."});
		});
		block.querySelector(".charsheet__combat-druid-plus")?.addEventListener("click", () => {
			druid.restoreUse();
		});
		block.querySelector(".charsheet__combat-druid-summon")?.addEventListener("click", () => druid.pSummonWildCompanion());
		block.querySelector(".charsheet__combat-druid-zodiac-choose")?.addEventListener("click", () => druid.openZodiacPicker());
		block.querySelector(".charsheet__combat-druid-zodiac-dismiss")?.addEventListener("click", () => druid.dismissZodiac());
	}

	/**
	 * Back-compat shim. The Arcane Archer "Arcane Shot" panel was folded into the
	 * Combat Resources panel (see _renderArcaneShotToggle), so this now just routes
	 * to renderCombatResources(). Kept as a no-op-style shim so any lingering caller
	 * (e.g. during multi-session integration) stays safe instead of crashing.
	 */
	renderCombatArcaneArcher () {
		this.renderCombatResources();
	}

	// =========================================================================
	// Flanking (#12) — an optional +2-to-hit melee toggle that feeds the SAME
	// combat `_rollAttack` total via `_getCombatLocalAttackBonus`. Surfaced as a
	// quick-states button (see `_initQuickStateButtons` / `_updateQuickButtonStates`)
	// backed by the transient `_flankingEnabled` field. This is the ONLY path that
	// grants the situational +2 — kept deliberately separate from the TGTT Fighter
	// Battle Tactic NAMED "Flanking", which is reminder/reaction only.
	// =========================================================================

	/**
	 * Combat-tab-local pre-roll attack contributors (currently just Flanking).
	 * Returns the summed bonus plus labelled parts for the result breakdown.
	 * Generic so future positional modifiers can be added in one place.
	 * @param {{isMelee: boolean, attack: *}} ctx
	 * @returns {{bonus: number, parts: Array<{label: string, value: number}>}}
	 */
	_getCombatLocalAttackBonus (ctx) {
		const parts = [];
		// Flanking (RAW optional rule): +2 to hit, melee attacks only.
		if (this._flankingEnabled && this._isStrictMelee(ctx?.attack)) {
			parts.push({label: "Flanking", value: 2});
		}
		// Conditional Battle-Tactic attack bonuses (TGTT), each an opt-in combat-local
		// toggle. Scope-correct: a ranged tactic (High Ground) only applies to a strictly
		// ranged attack; a melee tactic (Sweeping Blows / Hammer and Anvil) only to a
		// strictly melee attack. Locked tactics (unmet Fighter-level prereq) never apply.
		const tacticMods = this._state.getConditionalAttackModifiers?.() || [];
		for (const tm of tacticMods) {
			if (!this._battleTacticToggles[tm.source]) continue;
			if (tm.attackType === "ranged" && !this._isStrictRanged(ctx?.attack)) continue;
			if (tm.attackType === "melee" && !this._isStrictMelee(ctx?.attack)) continue;
			parts.push({label: tm.source, value: tm.value});
		}
		const bonus = parts.reduce((sum, p) => sum + p.value, 0);
		return {bonus, parts};
	}

	/**
	 * Classify an attack as melee or ranged for roll math, scoped modifier
	 * retrieval, and display. Single source of truth so the roll, the static
	 * attack badge, scoped named modifiers (Archery), battle-tactic scoping
	 * (High Ground), and the Flurry path all agree. Mirrors the long-standing
	 * `_rollAttack` heuristic: an explicit `isRanged` wins, otherwise explicit
	 * melee signals or a non-thrown range string read as melee.
	 * @param {*} attack
	 * @returns {{isMelee: boolean, isRanged: boolean}}
	 */
	_getAttackRollKind (attack) {
		const classification = this._state.getAttackClassification?.(attack);
		if (classification) return {isMelee: classification.isMelee, isRanged: classification.isRanged};
		const isMelee = attack?.isRanged === true
			? false
			: !!(attack?.isMelee || attack?.type === "melee" || attack?.range === "melee"
				|| (attack?.range && !String(attack.range).includes("/")));
		return {isMelee, isRanged: !isMelee};
	}

	/**
	 * Strict melee test for positional modifiers (Flanking). Only EXPLICIT melee
	 * signals qualify — never the loose "range has no slash" heuristic — so ranged
	 * attacks with a numeric range (e.g. "60 ft.") can never receive flanking.
	 * @param {*} attack
	 * @returns {boolean}
	 */
	_isStrictMelee (attack) {
		if (!attack || attack.isSpell) return false;
		if (attack.isRanged === true) return false;
		if (attack.isMelee === true) return true;
		if (attack.type === "melee") return true;
		const range = typeof attack.range === "string" ? attack.range.toLowerCase() : "";
		if (range === "melee" || range.includes("reach") || range.includes("touch")) return true;
		return false;
	}

	/**
	 * Strict ranged test for positional modifiers (High Ground). Only EXPLICIT
	 * ranged signals qualify — an `isRanged` flag, a non-melee `type`, or a
	 * thrown/ranged "x/y ft." range string — so an ambiguous or melee attack can
	 * never receive a ranged-only battle-tactic bonus.
	 * @param {*} attack
	 * @returns {boolean}
	 */
	_isStrictRanged (attack) {
		if (!attack || attack.isSpell) return false;
		if (attack.isRanged === true) return true;
		if (attack.isMelee === true || attack.type === "melee") return false;
		if (attack.type === "ranged") return true;
		const range = typeof attack.range === "string" ? attack.range.toLowerCase() : "";
		if (range === "melee" || range.includes("reach") || range.includes("touch")) return false;
		// A thrown/ranged weapon carries a "20/60 ft." style range, or a plain numeric
		// range that the roll heuristic reads as ranged.
		if (/\d/.test(range)) return true;
		return false;
	}

	/**
	 * Fighter combat-tab panel: Second Wind / Action Surge usage controls (action-typed,
	 * NOT toggle states), Tactical Mind + Stamina Enthusiast reminders, and Battle Tactics
	 * (TGTT) with their conditional attack / crit / reaction summaries. Self-contained (own
	 * section + container) so it does not collide with other combat-tab panels. Gated on
	 * the character actually being a Fighter (or having learned Battle Tactics).
	 */
	renderCombatFighter () {
		const section = document.getElementById("charsheet-combat-fighter-section");
		const container = document.getElementById("charsheet-combat-fighter");
		if (!section || !container) return;

		if (!this._state.hasFighterFeatures?.()) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		section.style.display = "";
		container.innerHTML = "";

		const calcs = this._state.getFeatureCalculations?.() || {};
		const fighterLevel = this._state.getClassLevel?.("Fighter") ?? 0;
		const block = e_({tag: "div", clazz: "charsheet__combat-fighter"});
		let html = "";

		// ===== Second Wind =====
		const hasSecondWind = this._state.hasFeature?.("Second Wind");
		if (hasSecondWind) {
			const swMax = this._state.getSecondWindUsesMax?.() ?? 0;
			const swRemaining = this._state.getSecondWindUsesRemaining?.() ?? 0;
			const healing = calcs.secondWindHealing || `1d10+${fighterLevel}`;
			const hasStaminaEnthusiast = !!calcs.hasStaminaEnthusiast;
			const staminaGain = calcs.staminaEnthusiastStaminaGain ?? 0;
			html += `
				<div class="charsheet__combat-fighter-feature cs-combat-feature mb-3">
					<div class="cs-combat-feature__title">
						${csCombatIcon("heal")}<span>Second Wind</span>
						${csCombatActionChip("bonus")}
						${csCombatPoolCaption(swRemaining, swMax, {recharge: "short/long rest"})}
					</div>
					<div class="ve-small ve-muted mt-1">Regain <span class="bold">${healing}</span> hit points. <span class="ve-muted">(Uses are pip-tracked under Combat Resources.)</span></div>
					<div class="cs-combat-feature__options" role="group" aria-label="Second Wind actions">
						<button class="cs-combat-btn cs-combat-btn--heal charsheet__combat-fighter-sw-heal" ${swRemaining > 0 ? "" : "disabled"} title="Spend a use and regain ${healing} HP">${csCombatIcon("heal")}<span>Use (heal ${healing})</span></button>
						${hasStaminaEnthusiast ? `<button class="cs-combat-btn cs-combat-btn--spend charsheet__combat-fighter-sw-stamina" ${swRemaining > 0 ? "" : "disabled"} title="Stamina Enthusiast: regain ${staminaGain} stamina instead of hit points">${csCombatIcon("stance")}<span>Use (regain ${staminaGain} stamina)</span></button>` : ""}
						<button class="cs-combat-btn charsheet__combat-fighter-sw-reset" ${swRemaining < swMax ? "" : "disabled"} title="Restore all Second Wind uses">${csCombatIcon("reset")}<span>Reset</span></button>
					</div>`;
			if (calcs.hasTacticalMind) {
				html += `<div class="cs-combat-feature__summary">${csCombatIcon("spark")} <span class="bold">Tactical Mind:</span> when you fail an ability check, you can expend a use of Second Wind to add <span class="bold">1d10</span> to the check (the use isn't spent if it still fails).</div>`;
			}
			if (calcs.hasTacticalShift) {
				html += `<div class="cs-combat-feature__summary">${csCombatIcon("spark")} <span class="bold">Tactical Shift:</span> when you activate Second Wind, you can move up to half your speed without provoking opportunity attacks.</div>`;
			}
			if (hasStaminaEnthusiast) {
				html += `<div class="cs-combat-feature__summary">${csCombatIcon("spark")} <span class="bold">Stamina Enthusiast:</span> +2 stamina maximum, and Second Wind can regain ${staminaGain} stamina (proficiency bonus) instead of hit points.</div>`;
			}
			html += `</div>`;
		}

		// ===== Action Surge =====
		const hasActionSurge = this._state.hasFeature?.("Action Surge");
		if (hasActionSurge && fighterLevel >= 2) {
			const asMax = this._state.getActionSurgeUsesMax?.() ?? 0;
			const asRemaining = this._state.getActionSurgeUsesRemaining?.() ?? 0;
			html += `
				<div class="charsheet__combat-fighter-feature cs-combat-feature mb-3">
					<div class="cs-combat-feature__title">
						${csCombatIcon("surge")}<span>Action Surge</span>
						${csCombatActionChip("free", {labelOverride: "Special · no action"})}
						${csCombatPoolCaption(asRemaining, asMax, {recharge: "short/long rest"})}
					</div>
					<div class="ve-small ve-muted mt-1">On your turn, take one additional action.</div>
					<div class="cs-combat-feature__options" role="group" aria-label="Action Surge actions">
						<button class="cs-combat-btn cs-combat-btn--spend charsheet__combat-fighter-as-use" ${asRemaining > 0 ? "" : "disabled"} title="Spend one Action Surge use">${csCombatIcon("surge")}<span>Use</span></button>
						<button class="cs-combat-btn charsheet__combat-fighter-as-reset" ${asRemaining < asMax ? "" : "disabled"} title="Restore all Action Surge uses">${csCombatIcon("reset")}<span>Reset</span></button>
					</div>
				</div>`;
		}

		// ===== Shadow Knight (TGS4) =====
		if (calcs.hasShadowKnight) {
			const shadowcasting = this._state.getShadowcastingResource?.();
			const shadowSneak = this._state.getShadowSneakResource?.();
			const coated = this._state.getUmbralCoatedWeapon?.();
			const dimTargetOn = !!this._shadowKnightDarkTarget;
			const shadowState = (id) => !!this._state.isStateTypeActive?.(id);
			const selfInDarkness = shadowState("shadowKnightDimLight");
			html += `
				<div class="charsheet__combat-shadow-knight cs-combat-feature mb-3">
					<div class="cs-combat-feature__title">
						${csCombatIcon("spark")}<span>Shadow Knight</span>
						${csCombatPoolCaption(shadowcasting?.current || 0, shadowcasting?.max || 0, {recharge: "short/long rest"})}
					</div>
					<div class="ve-small ve-muted mt-1">Shadowcasting save DC <span class="bold">${calcs.shadowcastingSaveDc}</span>. Shadow weapons use the better of Strength or Dexterity and deal psychic damage.</div>
					<div class="cs-combat-feature__options mt-2" role="group" aria-label="Shadow Knight controls">
						<button class="cs-combat-btn charsheet__combat-shadow-light" title="Toggle when the target is in dim light or darkness">${csCombatIcon(dimTargetOn ? "check" : "spark")}<span>Dark target: ${dimTargetOn ? "ON (advantage)" : "OFF"}</span></button>
						<button class="cs-combat-btn charsheet__combat-shadow-coat" title="Coat a held physical weapon for 1 hour">${csCombatIcon("stance")}<span>${coated ? `Coated: ${coated.weaponName || "weapon"}` : "Umbral Coating"}</span></button>
						${calcs.hasUmbralWarrior ? `<button class="cs-combat-btn charsheet__combat-shadow-self-light" title="Toggle Shadow Knight defenses while you are in dim light or darkness">${csCombatIcon(selfInDarkness ? "check" : "shield")}<span>Self in darkness: ${selfInDarkness ? "ON" : "OFF"}</span></button>` : ""}
					</div>
					<div class="cs-combat-feature__summary"><span class="bold">Shadowbite:</span> offered after every shadow-weapon attack; failed DC ${calcs.shadowcastingSaveDc} CON save takes <span class="bold">1d8 psychic</span> and has disadvantage on its next attack. The save has disadvantage when your attack had advantage.</div>`;
			if (calcs.hasImprovedShadowcasting) {
				html += `
					<div class="cs-combat-feature__options mt-2" role="group" aria-label="Improved Shadowcasting options">
						<button class="cs-combat-btn charsheet__combat-shadow-option" data-option="Cloak of Shadow" ${(shadowcasting?.current || 0) ? "" : "disabled"}>${csCombatActionChip("action")}<span>Cloak of Shadow</span></button>
						<button class="cs-combat-btn charsheet__combat-shadow-option" data-option="Darkness" ${(shadowcasting?.current || 0) ? "" : "disabled"}>${csCombatActionChip("action")}<span>Darkness</span></button>
						<button class="cs-combat-btn charsheet__combat-shadow-option" data-option="Eyes of the Dark" ${(shadowcasting?.current || 0) ? "" : "disabled"}>${csCombatActionChip("bonus")}<span>Eyes of the Dark</span></button>
					</div>
					<div class="cs-combat-feature__summary"><span class="bold">Improved Shadowcasting:</span> Cloak of Shadow or Darkness arms one shadow-weapon attack as a bonus action.</div>
					${shadowState("shadowCloak") ? `<div class="cs-combat-notice cs-combat-notice--success mt-1">Cloak of Shadow active: up to four chosen creatures have advantage on Stealth checks.</div>` : ""}
					${shadowState("shadowKnightDarkness") ? `<div class="cs-combat-notice cs-combat-notice--success mt-1">Darkness active: concentrating on a 15-foot-radius sphere for up to 10 minutes.</div>` : ""}
					${shadowState("eyesOfTheDark") ? `<div class="cs-combat-notice cs-combat-notice--success mt-1">Eyes of the Dark active: up to four chosen creatures gain 60-foot Dark Gaze for 1 hour.</div>` : ""}
					${shadowState("improvedShadowcastingAttack") ? `<div class="cs-combat-notice cs-combat-notice--success mt-1">Bonus-action shadow-weapon attack available.</div>` : ""}`;
			}
			if (calcs.hasShadowSneak) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Shadow Sneak (${shadowSneak?.current || 0}/${shadowSneak?.max || 1}):</span> offered after a shadow-weapon attack; teleport within 5 feet of the target and become Invisible until your next turn, attack, or spell.</div>`;
			}
			if (calcs.hasUmbralWarrior) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Umbral Warrior:</span> armor never imposes Stealth disadvantage; dim light/darkness grants conditional advantage on Dexterity saves.</div>`;
			}
			if (calcs.hasCoverOfDarkness) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Cover of Darkness:</span> conditional half cover in dim light/darkness (+2 AC and +2 Dexterity saves).</div>`;
			}
			html += `</div>`;
		}

		// ===== Meteor Knight (TGS3) =====
		if (calcs.hasMeteorKnight) {
			const satellites = this._state.getSatelliteResource?.();
			const orbiting = satellites?.current || 0;
			const satMax = satellites?.max || 0;
			const dmgBonus = calcs.satelliteDamageBonus || 0;
			const dmgBonusStr = dmgBonus >= 0 ? `+ ${dmgBonus}` : `- ${Math.abs(dmgBonus)}`;
			html += `
				<div class="charsheet__combat-meteor-knight cs-combat-feature mb-3">
					<div class="cs-combat-feature__title">
						${csCombatIcon("spark")}<span>Meteor Knight</span>
						${csCombatPoolCaption(orbiting, satMax, {recharge: "long rest / Recall"})}
					</div>
					<div class="ve-small ve-muted mt-1">Satellite attack <span class="bold">${calcs.satelliteAttackBonus >= 0 ? "+" : ""}${calcs.satelliteAttackBonus}</span> to hit, <span class="bold">${calcs.satelliteDamage} ${dmgBonusStr}</span> bludgeoning or piercing, range <span class="bold">${calcs.satelliteRange} ft</span>. Intelligence is your attack ability; being within 5 feet of a hostile creature never imposes disadvantage.</div>
					<div class="cs-combat-feature__options mt-2" role="group" aria-label="Meteor Knight satellite controls">
						<button class="cs-combat-btn cs-combat-btn--spend charsheet__combat-meteor-fire" ${orbiting > 0 ? "" : "disabled"} title="Launch one orbiting satellite (bonus action ranged spell attack)">${csCombatActionChip("bonus")}<span>Launch satellite</span></button>
						<button class="cs-combat-btn charsheet__combat-meteor-bind" ${orbiting < satMax ? "" : "disabled"} title="Bind one more missile to yourself (action; you must be touching it)">${csCombatActionChip("action")}<span>Bind</span></button>
						<button class="cs-combat-btn charsheet__combat-meteor-recall" ${orbiting < satMax ? "" : "disabled"} title="Recall every satellite within ${calcs.satelliteRecallRange} feet back into orbit">${csCombatActionChip("action")}<span>Recall all</span></button>
					</div>`;
			if (calcs.hasCourseCorrect) {
				html += `<div class="cs-combat-feature__summary">${csCombatActionChip("reaction")} <span class="bold">Course Correct:</span> when a launched missile passes within ${calcs.courseCorrectRange} ft, contest Intelligence <span class="bold">${calcs.courseCorrectCheckBonus >= 0 ? "+" : ""}${calcs.courseCorrectCheckBonus}</span> (Intelligence + proficiency) against the attack roll to redirect it or claim it as a satellite.</div>`;
			}
			if (calcs.hasImprovedSatelliteMastery) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Improved Satellite Mastery:</span> once per turn a missed satellite flies straight back to orbit, and every satellite returns automatically when you use Action Surge.</div>`;
			}
			if (calcs.hasIncreaseGravity) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Increase Gravity:</span> conditional advantage on checks and saves to resist being pushed, pulled or knocked prone, and +${calcs.increaseGravityShoveBonus} (Intelligence) on shove checks.</div>`;
			}
			if (calcs.hasSatelliteBarrage) {
				const barrage = this._state.getSatelliteBarrageMaxAttacks?.() || 0;
				html += `<div class="cs-combat-feature__summary">${csCombatActionChip("action")} <span class="bold">Satellite Barrage:</span> once on your turn, make up to <span class="bold">${barrage}</span> ranged spell attacks — one per orbiting satellite.</div>`;
			}
			html += `</div>`;
		}

		// ===== Steel Hawk (TGS2) =====
		if (calcs.hasSteelHawk) {
			const launch = this._state.getLaunchResource?.();
			const launchLeft = launch?.current || 0;
			const launchMax = launch?.max || 0;
			const momentumArmed = this._state.hasLaunchMomentum?.();
			const canImproved = this._state.canUseImprovedLaunch?.();
			html += `
				<div class="charsheet__combat-steel-hawk cs-combat-feature mb-3">
					<div class="cs-combat-feature__title">
						${csCombatIcon("spark")}<span>Steel Hawk</span>
						${csCombatPoolCaption(launchLeft, launchMax, {recharge: "short or long rest"})}
					</div>
					<div class="ve-small ve-muted mt-1">Leap up to <span class="bold">${calcs.launchDistance} ft</span> combined horizontally and vertically without provoking opportunity attacks, and subtract up to <span class="bold">${calcs.launchFallReduction} ft</span> from a fall taken immediately afterwards. A melee weapon attack made immediately after (or during) the leap has <span class="bold">advantage</span> and deals an extra <span class="bold">${calcs.launchBonusDamage}</span> damage of the weapon's type${calcs.launchCriticalRange ? `, scoring a critical hit on a <span class="bold">${calcs.launchCriticalRange}-20</span>` : ""}.</div>
					<div class="cs-combat-feature__options mt-2" role="group" aria-label="Steel Hawk Launch controls">
						<button class="cs-combat-btn cs-combat-btn--spend charsheet__combat-steelhawk-launch" ${launchLeft > 0 ? "" : "disabled"} title="Spend one use of Launch and arm the momentum rider on your next melee weapon attack">${csCombatActionChip("bonus")}<span>Launch (${calcs.launchDistance} ft)</span></button>
						${calcs.hasImprovedLaunch ? `<button class="cs-combat-btn cs-combat-btn--spend charsheet__combat-steelhawk-launch-improved" ${launchLeft > 0 && canImproved ? "" : "disabled"} title="Push beyond your limits: leap up to ${calcs.improvedLaunchDistance} ft and take no falling damage until you land again. Costs a use of Launch, this feature's once-per-rest use, and one level of exhaustion.">${csCombatActionChip("bonus")}<span>Improved Launch (${calcs.improvedLaunchDistance} ft)</span></button>` : ""}
						${calcs.hasEagleEye ? `<button class="cs-combat-btn charsheet__combat-steelhawk-eagle-eye${this._state.isEagleEyeSightActive?.() ? " cs-combat-btn--active" : ""}" aria-pressed="${!!this._state.isEagleEyeSightActive?.()}" title="Double your proficiency bonus on sight-based Wisdom (Perception) checks">${csCombatActionChip("free")}<span>Eagle Eye sight</span></button>` : ""}
					</div>
					${momentumArmed ? `<div class="cs-combat-notice cs-combat-notice--success mt-1">Launch momentum armed: your next melee weapon attack has advantage and deals an extra ${calcs.launchBonusDamage}${calcs.launchCriticalRange ? `, critting on ${calcs.launchCriticalRange}-20` : ""}.</div>` : ""}`;
			if (calcs.hasNimbleLancer) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Nimble Lancer:</span> lances are versatile for you while unmounted (<span class="bold">${calcs.nimbleLancerOneHandedDamage}</span> one-handed / <span class="bold">${calcs.nimbleLancerTwoHandedDamage}</span> two-handed), a Launch-fuelled lance hit always counts as two-handed, and hitting a creature within 5 ft with a lance lets you move up to ${calcs.nimbleLancerDisengageDistance} ft away from it without provoking an opportunity attack.</div>`;
			}
			if (calcs.hasSteelGrace) {
				html += `<div class="cs-combat-feature__summary">${csCombatActionChip("reaction")} <span class="bold">Steel Grace:</span> spend a use of Launch on any Dexterity saving throw to take no damage on a success and half on a failure. Armor never imposes disadvantage on your Stealth checks.</div>`;
			}
			if (calcs.hasEagleEye) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Eagle Eye:</span> a flying creature hit by your Launch attack must make a DC <span class="bold">${calcs.steelHawkSaveDc}</span> Strength saving throw or have its speed reduced to 0 until the start of its next turn.</div>`;
			}
			if (calcs.hasPredatoryInstinct) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Predatory Instinct:</span> advantage on initiative rolls; rolling initiative with no uses of Launch left regains one automatically.</div>`;
			}
			if (calcs.hasImprovedLaunch) {
				html += `<div class="cs-combat-feature__summary"><span class="bold">Improved Launch:</span> a creature hit by your Launch melee attack must succeed on a DC <span class="bold">${calcs.steelHawkSaveDc}</span> Strength saving throw or be knocked prone.</div>`;
			}
			html += `</div>`;
		}

		// ===== Battle Tactics (TGTT) =====
		const battleTactics = this._state.getBattleTactics?.() || [];
		if (battleTactics.length) {
			html += `<div class="charsheet__combat-fighter-tactics mt-1">
				<div class="ve-flex-v-center gap-2 mb-1"><span class="bold">Battle Tactics</span><span class="ve-muted ve-small">(${battleTactics.length})</span></div>`;
			battleTactics.forEach(tactic => {
				let nameHtml = tactic.name;
				if (this._page?.getHoverLink && tactic.source) {
					try {
						nameHtml = this._page.getHoverLink(UrlUtil.PG_OPT_FEATURES, tactic.name, tactic.source);
					} catch (e) {
						nameHtml = tactic.name;
					}
				}

				const locked = !!tactic.fighterLevel && !this._state.meetsBattleTacticPrerequisite?.(tactic.fighterLevel);

				const badges = [];
				let toggleBtnHtml = "";
				if (tactic.attackBonus) {
					const typeLabel = tactic.attackType ? `${tactic.attackType} ` : "";
					badges.push(`<span class="badge badge-success" title="Conditional ${typeLabel}attack bonus${tactic.condition ? `: ${tactic.condition}` : ""}">+${tactic.attackBonus} ${typeLabel}atk</span>`);
					// Opt-in combat-local toggle for the situational +N to-hit. Only the
					// player knows the positional condition is met, so it's off by default
					// and applies ONLY to the tactic's attack type (ranged/melee). Locked
					// tactics (unmet prereq) get no toggle.
					if (!locked) {
						const on = !!this._battleTacticToggles[tactic.name];
						const scopeWord = tactic.attackType ? `${tactic.attackType} ` : "";
						toggleBtnHtml = csCombatStateToggle({
							state: on ? "on" : "off",
							labelPrefix: `${tactic.name} to-hit bonus`,
							ariaState: on ? `+${tactic.attackBonus} active` : "off",
							title: `Toggle the +${tactic.attackBonus} ${scopeWord}to-hit bonus for ${tactic.condition || "this tactic"} — applies to ${tactic.attackType || "all"} attacks only`,
							domClass: "charsheet__combat-fighter-tactic-toggle ml-1",
							vocab: {
								on: {label: `+${tactic.attackBonus} ON`, icon: "check"},
								off: {label: `+${tactic.attackBonus} OFF`},
							},
							attrs: {"data-tactic": tactic.name},
						});
					}
				}
				// Crit-range / advantage riders come WITH the (level-gated) reaction, so only
				// advertise them as active once the Fighter-level prerequisite is met.
				if (tactic.critRange && !locked) {
					badges.push(`<span class="badge badge-danger" title="Expanded critical range">crit ${tactic.critRange}-20</span>`);
				}
				if (tactic.advantage && !locked) {
					badges.push(`<span class="badge badge-info" title="Grants advantage">Adv</span>`);
				}

				let reactionHtml = "";
				if (tactic.reaction) {
					const lockBadge = locked
						? `<span class="cs-combat-chip cs-combat-chip--locked ml-1" title="Requires Fighter level ${tactic.fighterLevel}">${csCombatIcon("lock")}<span>Lvl ${tactic.fighterLevel}</span></span>`
						: `${csCombatActionChip("reaction", {cls: "ml-1"})}`;
					reactionHtml = `<div class="ve-small ${locked ? "ve-muted" : ""} mt-1">${lockBadge} <span class="bold">${tactic.reaction.name}:</span> ${tactic.reaction.trigger} — ${tactic.reaction.effect}</div>`;
					// Last Ditch Evasion is the one Battle Tactic with an in-play side effect
					// (it applies the Slowed condition), so it gets a real "use" button. When
					// hit by an attack you take NO damage and become Slowed — this button is the
					// reaction trigger (LDE is NOT a Dex-save-for-half effect).
					if (!locked && this._state.getFeatureCalculations?.().hasLastDitchEvasion && /^last ditch evasion$/i.test(tactic.name)) {
						reactionHtml += `<div class="cs-combat-feature__options mt-1"><button class="cs-combat-btn cs-combat-btn--primary charsheet__combat-lde-use" title="When you're hit by an attack: take no damage and become Slowed until the end of your next turn">${csCombatIcon("reaction")}<span>Use Last Ditch Evasion (avoid all damage + Slowed)</span></button></div>`;
					}
				}

				html += `
					<div class="charsheet__combat-fighter-tactic cs-combat-feature mb-2">
						<div class="cs-combat-feature__title ve-flex-wrap">
							${csCombatIcon("stance")}<span>${nameHtml}</span>
							${badges.join(" ")}
							${toggleBtnHtml}
						</div>
						${tactic.condition && !tactic.reaction ? `<div class="cs-combat-feature__summary">Condition: ${tactic.condition}</div>` : ""}
						${reactionHtml}
					</div>`;
			});
			html += `</div>`;
		}

		block.innerHTML = html;
		container.appendChild(block);

		const refresh = () => {
			this._page.saveCharacter();
			this._page.renderCharacter();
		};

		const secondWind = mode => this._page._pRunResourceAction("fighter:secondWind", owner => {
			const before = this._state.getSecondWindUsesRemaining();
			const hp = this._state.getCurrentHp();
			const stamina = this._state.getStaminaCurrent();
			let detail = "";
			if (mode === "reset") this._state.restoreSecondWind();
			else if (!this._state.useSecondWind(mode)) return this._page._warnResourceChange();
			else if (mode === "hp") {
				const roll = this._page.rollDice(1, 10);
				this._state.heal(roll + fighterLevel);
				detail = ` · HP ${hp} → ${this._state.getCurrentHp()} (1d10 [${roll}] + ${fighterLevel})`;
			} else detail = ` · Stamina ${stamina} → ${this._state.getStaminaCurrent()}`;
			const note = `Second Wind ${before} → ${this._state.getSecondWindUsesRemaining()}${detail}`;
			return this._page._pFinishResourceAction(owner, note, () => {
				this._page._refreshResourceDisplays();
				if (mode !== "hp") return;
				this._page._renderHp();
				this._page._renderDeathSaves();
				this.renderDeathSaves();
			});
		});
		const actionSurge = reset => this._page._pRunResourceAction("fighter:actionSurge", owner => {
			const before = this._state.getActionSurgeUsesRemaining();
			if (reset) this._state.restoreActionSurge();
			else if (!this._state.useActionSurge()) return this._page._warnResourceChange();
			return this._page._pFinishResourceAction(owner, `Action Surge ${before} → ${this._state.getActionSurgeUsesRemaining()}`);
		});
		block.querySelector(".charsheet__combat-fighter-sw-heal")?.addEventListener("click", () => secondWind("hp"));
		block.querySelector(".charsheet__combat-fighter-sw-stamina")?.addEventListener("click", () => secondWind("stamina"));
		block.querySelector(".charsheet__combat-fighter-sw-reset")?.addEventListener("click", () => secondWind("reset"));
		block.querySelector(".charsheet__combat-fighter-as-use")?.addEventListener("click", () => actionSurge(false));
		block.querySelector(".charsheet__combat-fighter-as-reset")?.addEventListener("click", () => actionSurge(true));
		block.querySelector(".charsheet__combat-shadow-light")?.addEventListener("click", () => {
			this._shadowKnightDarkTarget = !this._shadowKnightDarkTarget;
			this.renderCombatFighter();
			this.renderAttacks();
		});
		block.querySelector(".charsheet__combat-meteor-fire")?.addEventListener("click", () => {
			const profile = this._state.fireSatellite?.();
			if (!profile) {
				JqueryUtil.doToast({type: "warning", content: "No satellites in orbit! Bind or recall one first."});
				return;
			}
			refresh();
			const bonus = profile.damageBonus >= 0 ? `+${profile.damageBonus}` : `${profile.damageBonus}`;
			JqueryUtil.doToast({type: "success", content: `Satellite launched: ranged spell attack ${profile.attackBonus >= 0 ? "+" : ""}${profile.attackBonus}, ${profile.damage}${bonus} damage (${profile.remaining} left in orbit)`});
		});
		block.querySelector(".charsheet__combat-meteor-bind")?.addEventListener("click", () => {
			if (!this._state.bindSatellite?.()) {
				JqueryUtil.doToast({type: "warning", content: "You already have the maximum number of satellites bound."});
				return;
			}
			refresh();
		});
		block.querySelector(".charsheet__combat-meteor-recall")?.addEventListener("click", () => {
			const returned = this._state.recallSatellites?.() || 0;
			refresh();
			JqueryUtil.doToast({type: "success", content: `Recalled ${returned} satellite${returned === 1 ? "" : "s"} into orbit.`});
		});
		const doLaunch = (improved) => {
			const profile = this._state.useLaunch?.({improved});
			if (!profile) {
				JqueryUtil.doToast({
					type: "warning",
					content: improved
						? "Improved Launch is unavailable — you need a use of Launch, its once-per-rest use, and fewer than two levels of exhaustion."
						: "No uses of Launch remaining (and you can't Launch while your speed is 0).",
				});
				return;
			}
			refresh();
			const crit = profile.criticalRange < 20 ? `, crits on ${profile.criticalRange}-20` : "";
			const fall = profile.ignoresFallDamage
				? " You take no falling damage until you land again, and gain a level of exhaustion."
				: ` Subtract up to ${profile.fallReduction} ft from a fall taken immediately afterwards.`;
			JqueryUtil.doToast({
				type: "success",
				content: `Launched ${profile.distance} ft. Next melee weapon attack has advantage and deals an extra ${profile.bonusDamage}${crit}.${fall} (${profile.remaining} use${profile.remaining === 1 ? "" : "s"} left)`,
			});
		};
		block.querySelector(".charsheet__combat-steelhawk-launch")?.addEventListener("click", () => doLaunch(false));
		block.querySelector(".charsheet__combat-steelhawk-launch-improved")?.addEventListener("click", () => doLaunch(true));
		block.querySelector(".charsheet__combat-steelhawk-eagle-eye")?.addEventListener("click", () => {
			this._state.setEagleEyeSightActive?.(!this._state.isEagleEyeSightActive?.());
			refresh();
			this._page.renderCharacter?.();
		});

		block.querySelector(".charsheet__combat-shadow-self-light")?.addEventListener("click", () => {
			const next = !this._state.isStateTypeActive?.("shadowKnightDimLight");
			this._state.setShadowKnightDimLightActive?.(next);
			refresh();
		});
		block.querySelector(".charsheet__combat-shadow-coat")?.addEventListener("click", async () => {
			const weapons = (this.getAvailableWeaponAttacks?.() || []).filter(attack => attack.sourceItem && !attack.isSpell && !attack.isShadowWeapon);
			if (!weapons.length) {
				JqueryUtil.doToast({type: "warning", content: "Equip a physical weapon before using Umbral Coating."});
				return;
			}
			let weapon = weapons[0];
			if (weapons.length > 1) {
				const weaponId = await InputUiUtil.pGetUserEnum({
					title: "Umbral Coating",
					htmlDescription: "Choose a physical weapon to coat in shadowstuff for 1 hour.",
					values: weapons.map(attack => attack.id),
					fnDisplay: id => weapons.find(attack => attack.id === id)?.name || id,
					isResolveItem: true,
				});
				if (weaponId == null) return;
				weapon = weapons.find(attack => attack.id === weaponId);
			}
			if (this._state.coatShadowWeapon?.({weaponId: weapon.id, weaponName: weapon.name})) refresh();
		});
		block.querySelectorAll(".charsheet__combat-shadow-option").forEach((/** @type {*} */ btn) => {
			btn.addEventListener("click", () => {
				const result = this._state.useShadowcastingOption?.(btn.dataset.option);
				if (!result) {
					JqueryUtil.doToast({type: "warning", content: "No Shadowcasting uses remaining."});
					return;
				}
				JqueryUtil.doToast({
					type: "success",
					content: `${result.option} used.${result.grantsBonusActionAttack ? " Improved Shadowcasting grants one bonus-action shadow-weapon attack." : ""}`,
				});
				refresh();
			});
		});
		// Conditional battle-tactic to-hit toggles (e.g. High Ground +2 ranged). These are
		// combat-local and transient (not saved): flip the in-memory flag and re-render the
		// Fighter panel + attacks so the badge state and the next roll agree.
		block.querySelectorAll(".charsheet__combat-fighter-tactic-toggle").forEach((/** @type {*} */ btn) => {
			btn.addEventListener("click", () => {
				const name = btn.getAttribute("data-tactic");
				if (!name) return;
				this._battleTacticToggles[name] = !this._battleTacticToggles[name];
				this.renderCombatFighter();
				this.renderAttacks();
			});
		});

		block.querySelector(".charsheet__combat-lde-use")?.addEventListener("click", () => {
			const res = this._state.applyLastDitchEvasion?.({});
			if (!res || !res.applied) return;
			const slowedStr = res.slowedApplied
				? " You become Slowed until the end of your next turn."
				: " (Already Slowed.)";
			JqueryUtil.doToast({type: "success", content: `Last Ditch Evasion: you take no damage.${slowedStr}`});
			refresh();
		});
	}

	/**
	 * (R40 #8) Render the World Tree Barbarian "Vitality of the Tree" combat panel.
	 *
	 * Two sub-features:
	 *  - Vitality Surge — when you activate Rage you gain Temp HP = your Barbarian level.
	 *    This is applied automatically in state.js `activateState("rage")`; here we only
	 *    surface an informational summary so the player understands where the temp HP came from.
	 *  - Life-Giving Force — at the START of each of your turns while Rage is active you may grant
	 *    ONE creature within 10 ft Temp HP equal to the sum of X d6, where X is your Rage Damage
	 *    bonus. Those temp HP vanish when your Rage ends. Ally HP isn't tracked on this
	 *    single-character sheet, so the "Roll" button rolls + sums the dice and reports the total
	 *    to hand to the ally. The reminder is only shown while Rage is active (its trigger).
	 *
	 * Visible only for a character that actually has Vitality of the Tree (World Tree, L3+).
	 */
	renderCombatVitality () {
		const section = document.getElementById("charsheet-combat-vitality-section");
		const container = document.getElementById("charsheet-combat-vitality");
		if (!section || !container) return;

		const calcs = this._state.getFeatureCalculations?.() || {};
		if (!calcs.hasVitalityOfTheTree) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}

		section.style.display = "";
		container.innerHTML = "";

		const barbLevel = this._state.getClassLevel?.("Barbarian") ?? (calcs.vitalityTempHp || 0);
		const surge = calcs.vitalityTempHp || barbLevel;
		const rageDamage = calcs.rageDamage || 2;
		const rageActive = !!this._state.isStateTypeActive?.("rage");

		const block = e_({tag: "div", clazz: "charsheet__combat-vitality"});
		let html = "";

		// ===== Vitality Surge (self temp HP on Rage activation) =====
		html += `
			<div class="charsheet__combat-vitality-feature cs-combat-feature mb-3">
				<div class="cs-combat-feature__title">
					${csCombatIcon("heal")}<span>Vitality Surge</span>
					${csCombatConditionPill({variant: rageActive ? "met" : "none", icon: rageActive ? "check" : "none", label: `Temp HP +${surge}`, title: rageActive ? `Granted this Rage — Temp HP = Barbarian level (${surge})` : `Applied automatically when you activate your Rage — Temp HP = Barbarian level (${surge})`})}
				</div>
				<div class="ve-small ve-muted mt-1">When you activate your Rage you gain <span class="bold">${surge}</span> Temporary Hit Points${rageActive ? " (granted this Rage)." : "."}</div>
			</div>`;

		// ===== Life-Giving Force (grant an ally temp HP at start of your turns while raging) =====
		html += `
			<div class="charsheet__combat-vitality-feature cs-combat-feature">
				<div class="cs-combat-feature__title">
					${csCombatIcon("heal")}<span>Life-Giving Force</span>
					<span class="cs-combat-chip" title="Roll this many d6 and sum them">${csCombatIcon("dice")}<span>${rageDamage}d6</span></span>
				</div>
				<div class="ve-small ve-muted mt-1">At the <span class="bold">start of each of your turns</span> while raging, you can give one creature within 10 ft Temp HP equal to <span class="bold">${rageDamage}d6</span> (summed). These temp HP vanish when your Rage ends.</div>`;

		if (rageActive) {
			html += `
				<div class="cs-combat-notice cs-combat-notice--success mt-2 mb-1">
					${csCombatIcon("spark")}<span title="Life-Giving Force triggers at the start of each of your turns while raging"><span class="bold">Round-start reminder:</span> grant an ally within 10 ft <span class="bold">${rageDamage}d6</span> Temp HP.</span>
				</div>
				<div class="cs-combat-feature__options mt-1">
					<button class="cs-combat-btn cs-combat-btn--heal charsheet__combat-vitality-roll" title="Roll ${rageDamage}d6 and total the Temp HP to grant an ally">${csCombatIcon("dice")}<span>Roll Life-Giving Force (${rageDamage}d6)</span></button>
				</div>`;
		} else {
			html += `<div class="ve-small ve-muted mt-1"><em>Activate Rage to use Life-Giving Force each round.</em></div>`;
		}
		html += `</div>`;

		block.innerHTML = html;
		container.appendChild(block);

		block.querySelector(".charsheet__combat-vitality-roll")?.addEventListener("click", () => {
			const {total, rolls} = this._rollLifeGivingForce(rageDamage);
			JqueryUtil.doToast({
				type: "success",
				content: `Life-Giving Force: grant an ally within 10 ft <strong>${total}</strong> Temp HP (${rageDamage}d6 [${rolls.join(", ")}]). These vanish when your Rage ends.`,
			});
		});
	}

	/**
	 * (R40 #8) Roll Life-Giving Force: sum `rageDamage` d6 (X = the Rage Damage bonus).
	 * Returned so the caller can surface the total for the player to hand to an ally.
	 * Kept as a small pure helper so the Xd6 math is unit-testable without a live DOM.
	 * @param {number} rageDamage Number of d6 to roll (the character's Rage Damage bonus).
	 * @returns {{total: number, rolls: number[]}}
	 */
	_rollLifeGivingForce (rageDamage) {
		const count = Math.max(0, rageDamage | 0);
		const rolls = [];
		let total = 0;
		for (let i = 0; i < count; i++) {
			const r = this._page.rollDice?.(1, 6) ?? 0;
			rolls.push(r);
			total += r;
		}
		return {total, rolls};
	}

	_renderMethodsToContainer (container, methodsByTradition, {showUseButton = false} = {}) {
		for (const [tradCode, methods] of methodsByTradition) {
			const tradName = this._getTraditionName(tradCode);
			const tradGroup = e_({outer: `
				<div class="charsheet__methods-group mb-2">
					<div class="charsheet__methods-tradition-header ve-small ve-muted mb-1 ve-flex ve-flex-v-center">
						<span class="bold">${tradName}</span>
					</div>
				</div>
			`});

			methods.sort((a, b) => {
				const degreeA = this._getMethodDegree(a);
				const degreeB = this._getMethodDegree(b);
				return degreeA - degreeB || a.name.localeCompare(b.name);
			}).forEach(method => {
				const degree = this._getMethodDegree(method);
				const staminaCost = this._getMethodStaminaCost(method);
				const methodId = `${method.name}-${method.source || ""}`.replace(/\s+/g, "-").toLowerCase();

				// Parse enhanced effects from state
				const parsed = this._state._parseCombatMethodEffects?.(method) || {};

				// Create hoverable link for method name (like spells/weapons)
				let methodNameHtml = method.name;
				if (this._page?.getHoverLink && method.source) {
					try {
						methodNameHtml = this._page.getHoverLink(
							UrlUtil.PG_COMBAT_METHODS,
							method.name,
							method.source,
						);
					} catch (e) {
						methodNameHtml = method.name;
					}
				}

				// Build extra badges for method properties
				const extraBadges = [];
				if (parsed.isMultiTarget) {
					const targetLabel = parsed.maxTargets === "proficiency" ? "Multi (Prof)" : "Multi-target";
					extraBadges.push(`<span class="badge badge-info ml-1" title="Multi-target attack">${targetLabel}</span>`);
				}
				if (parsed.range) {
					extraBadges.push(`<span class="badge badge-warning ml-1" title="Ranged: ${parsed.range.normal}/${parsed.range.long} ft">${parsed.range.normal}/${parsed.range.long} ft</span>`);
				}
				if (parsed.grantsAdvantage) {
					extraBadges.push(`<span class="badge badge-success ml-1" title="Grants advantage on attack rolls">Adv</span>`);
				}
				if (parsed.actionType) {
					let actKind = "action";
					if (parsed.actionType === "Bonus Action") actKind = "bonus";
					else if (parsed.actionType === "Reaction") actKind = "reaction";
					extraBadges.push(csCombatActionChip(actKind, {labelOverride: parsed.actionType, cls: "ml-1"}));
				}
				const randomOutcomesHtml = parsed.randomOutcomes
					? `<details class="ve-small mt-1" style="width:100%">
						<summary class="clickable">🎲 ${parsed.randomOutcomes.die} outcomes</summary>
						<ol class="mb-0 pl-4">${parsed.randomOutcomes.options.map(option => `<li>${Renderer.get().render({entries: option.entries})}</li>`).join("")}</ol>
					</details>`
					: "";

				const isWeaponModifier = parsed.methodCategory === "weaponModifier";
				const rememberedWeapon = isWeaponModifier ? this._state.getCombatMethodWeapon(method.name) : null;
				const weaponLabel = rememberedWeapon ? `<span class="ve-muted ve-small ml-1" title="Remembered weapon: ${rememberedWeapon.weaponName}">${csCombatIcon("weapon")} ${rememberedWeapon.weaponName}</span>` : "";

				// Focus gating: some granted methods are only usable in a matching Primal Focus mode
				// (e.g. Singular Focus → Predator, Groundshatter → Prey).
				const requiresFocus = method.requiresFocus || null;
				let focusMismatch = false;
				if (requiresFocus) {
					const currentFocus = this._state.getPrimalFocusMode?.();
					focusMismatch = currentFocus !== requiresFocus;
					const focusLabel = requiresFocus.charAt(0).toUpperCase() + requiresFocus.slice(1);
					extraBadges.push(`<span class="badge ${focusMismatch ? "badge-danger" : "badge-success"} ml-1" title="Usable only while in ${focusLabel} focus">${focusLabel} only</span>`);
				}

				// Stances are on/off TOGGLES, not one-shot uses: render an Enter ⇄ End button
				// reflecting whether THIS stance is the active one. Ending a stance never costs
				// stamina and must never be focus-blocked, so the active-state button is always
				// enabled. A single `combatStance` slot enforces mutual exclusion, so entering
				// another stance auto-replaces the active one (button reverts on re-render).
				const isStanceMethod = !!parsed.isStance;
				const stanceActive = isStanceMethod && !!this._state.isStanceActive?.(method.name);
				let actionBtnHtml;
				if (isStanceMethod && stanceActive) {
					actionBtnHtml = `<button class="cs-combat-btn cs-combat-btn--danger charsheet__method-use" data-method-id="${methodId}" data-cost="${staminaCost}" data-method-stance="1" data-stance-active="1" title="End ${method.name} (bonus action, no stamina cost)">${csCombatIcon("stance")}<span>End Stance</span></button>`;
				} else if (isStanceMethod) {
					actionBtnHtml = `<button class="cs-combat-btn cs-combat-btn--primary charsheet__method-use" data-method-id="${methodId}" data-cost="${staminaCost}" data-method-stance="1" ${focusMismatch ? `disabled title="Switch to ${requiresFocus} focus to use this method"` : `title="Enter ${method.name} (costs ${staminaCost} stamina)"`}>${csCombatIcon("stance")}<span>Enter Stance</span></button>`;
				} else {
					actionBtnHtml = `<button class="cs-combat-btn cs-combat-btn--primary charsheet__method-use" data-method-id="${methodId}" data-cost="${staminaCost}" ${focusMismatch ? `disabled title="Switch to ${requiresFocus} focus to use this method"` : `title="Use this method (costs ${staminaCost} stamina)"`}>${csCombatIcon("surge")}<span>Use</span></button>`;
				}

				const methodEl = e_({outer: `
					<div class="charsheet__method-item cs-combat-feature mb-1 ve-flex ve-flex-v-center ve-flex-h-space-between">
						<div class="ve-flex ve-flex-v-center ve-flex-wrap">
							<span class="charsheet__method-name" style="font-weight: bold;">${methodNameHtml}</span>
							<span class="ve-muted ve-small ml-2">(${degree}${this._getOrdinalSuffix(degree)})</span>
							${parsed.staminaCostMeta?.isVariable || staminaCost > 0 ? `<span class="badge badge-secondary ml-2" title="Stamina cost">${parsed.staminaCostDisplay || staminaCost} SP</span>` : ""}
							${stanceActive ? `<span class="badge badge-success ml-1" title="Stance is active">Active</span>` : ""}
							${extraBadges.join("")}
							${weaponLabel}
							${randomOutcomesHtml}
						</div>
						${showUseButton ? `<div class="ve-flex ve-flex-v-center ml-2">
							${actionBtnHtml}
							${isWeaponModifier ? `<button class="cs-combat-btn charsheet__method-choose-weapon ml-1" data-method-id="${methodId}" title="Choose which weapon to use" aria-label="Choose weapon for ${method.name}">${csCombatIcon("weapon")}</button>` : ""}
						</div>` : ""}
					</div>
				`});

				// Store method data for later use
				methodEl._methodData = method;

				tradGroup.append(methodEl);
			});

			container.append(tradGroup);
		}
		if (showUseButton) this._updateMethodAffordability(container);
	}

	_updateMethodAffordability (root) {
		const stamina = this._state.getStaminaCurrent?.() ?? 0;
		const alternate = this._state.canUseFocusForStamina?.() ? this._state.getKiPointsCurrent() : 0;
		for (const button of root.querySelectorAll(".charsheet__method-use")) {
			const method = button.closest(".charsheet__method-item")?._methodData;
			if (!method || button.dataset.stanceActive || this._state.isCombatMethodFocusBlocked?.(method)) continue;
			// Variable prices expose their minimum. Never combine two partial pools.
			const cost = Number(button.dataset.cost);
			button.disabled = cost > Math.max(stamina, alternate);
			button.title = button.disabled ? `Requires ${cost} Stamina${alternate ? " or Ki/Focus" : ""}` : `${method.name} (${cost} Stamina)`;
		}
	}

	_getMethodStaminaCost (method) {
		return CharacterSheetClassUtils.getMethodStaminaCost(method);
	}

	async _useMethod (methodId) {
		const btn = /** @type {*} */ (document.querySelector(`.charsheet__method-use[data-method-id="${methodId}"]`));
		const clickedMethod = /** @type {*} */ (btn?.closest(".charsheet__method-item"))?._methodData;
		const result = await this._pUseCombatMethod(clickedMethod, {button: btn, surface: "combat"});
		if (!result.ok) {
			const warnings = {
				"method-not-found": "Could not resolve method data. Please try again.",
				"focus-blocked": result.message,
				"cancelled": null,
				"invalid-cost": "Choose a valid Stamina cost for this method.",
				"insufficient-stamina": `Not enough stamina! You have ${this._state.getStaminaCurrent()}, but this method costs ${result.cost}.`,
				"roll-failed": `Could not resolve ${clickedMethod?.name || "this method"}'s random outcome. No Stamina was spent.`,
				"dispatch-failed": `Could not activate ${clickedMethod?.name || "this method"}. No Stamina was spent.`,
			};
			if (warnings[result.reason]) JqueryUtil.doToast({type: "warning", content: warnings[result.reason]});
			return result;
		}

		if (!result.handledByPage) {
			this._page?._refreshResourceDisplays?.();
			if (result.outcome && result.message) JqueryUtil.doToast({type: "success", content: result.message});
		}
		if (btn) {
			btn.classList.add("ve-btn-success");
			setTimeout(() => btn.classList.remove("ve-btn-success"), 200);
		}
		return result;
	}

	/**
	 * Resolve, gate, pay for, and dispatch a combat method without depending on DOM state.
	 * @param {*} method
	 * @param {{button?:*, surface?:string, requestedCost?:number}} [opts]
	 * @returns {Promise<*>}
	 */
	async _pUseCombatMethod (method, opts = {}) {
		const perform = owner => this._pUseCombatMethodOnce(owner, method, opts);
		if (!this._page?._pRunResourceAction) return perform(null);
		return this._page._pRunResourceAction(`method:${method?.id || `${method?.name}|${method?.source}`}`, perform, {ok: false, reason: "pending"});
	}

	async _pUseCombatMethodOnce (owner, method, {button = null, surface = "combat", requestedCost = null}) {
		const resolve = () => {
			if (!method?.name) return null;
			if (!owner) return this._state._findCombatMethodFeature?.(method.name) || method;
			const matches = this._state.getFeatures().filter(it => CharacterSheetClassUtils.isCombatMethod(it)
				&& (method.id ? it.id === method.id : it.name === method.name && it.source === method.source));
			return matches.length === 1 ? matches[0] : null;
		};
		const resolvedMethod = resolve();
		if (!resolvedMethod) return {ok: false, reason: "method-not-found"};

		if (this._state.isStanceActive?.(resolvedMethod.name)) {
			this._exitStance(resolvedMethod);
			return {ok: true, cost: 0, resource: "stamina", message: `Ended ${resolvedMethod.name}.`, surface};
		}

		if (this._state.isCombatMethodFocusBlocked?.(resolvedMethod)) {
			const focusLabel = resolvedMethod.requiresFocus.charAt(0).toUpperCase() + resolvedMethod.requiresFocus.slice(1);
			return {ok: false, reason: "focus-blocked", message: `${resolvedMethod.name} can only be used while in ${focusLabel} focus.`};
		}

		const costMeta = CharacterSheetClassUtils.getMethodStaminaCostMeta(resolvedMethod);
		const staminaBefore = this._state.getStaminaCurrent?.() ?? 0;
		const kiBefore = this._state.getKiPointsCurrent?.() ?? 0;
		let cost = costMeta.cost;
		if (costMeta.isVariable) {
			let selected = requestedCost;
			if (selected == null) {
				selected = await InputUiUtil.pGetUserNumber({
					inputMode: "numeric",
					title: `${resolvedMethod.name} — Stamina to spend`,
					min: costMeta.min,
					max: costMeta.max,
					int: true,
					default: costMeta.min,
				});
			}
			if (selected == null || typeof selected === "symbol") return {ok: false, reason: "cancelled", cost: null};
			const live = owner?.isCurrent() ? resolve() : null;
			if (owner && (!live
				|| this._state !== this._page.getState()
				|| this._state.getStaminaCurrent() !== staminaBefore
				|| this._state.getKiPointsCurrent() !== kiBefore
				|| live.id !== resolvedMethod.id || live.source !== resolvedMethod.source || live.name !== resolvedMethod.name
				|| this._state.isCombatMethodFocusBlocked(live)
				|| JSON.stringify(CharacterSheetClassUtils.getMethodStaminaCostMeta(live)) !== JSON.stringify(costMeta))) {
				this._page._warnResourceChange();
				return {ok: false, reason: "changed"};
			}
			cost = Number(selected);
			if (!Number.isInteger(cost) || cost < costMeta.min || cost > costMeta.max) return {ok: false, reason: "invalid-cost", cost};
		}
		cost = Number.isFinite(cost) ? cost : 0;

		let resource = "stamina";
		if (staminaBefore < cost) {
			if (!this._state.canUseFocusForStamina?.() || kiBefore < cost) {
				return {ok: false, reason: "insufficient-stamina", cost};
			}
			resource = "ki/focus";
		}

		const parsedEffects = this._state._parseCombatMethodEffects?.(resolvedMethod) || {};
		const stateBeforeDispatch = this._state._data ? MiscUtil.copyFast(this._state._data) : null;
		let outcome = null;
		let methodDc = null;
		let message = null;
		if (parsedEffects.randomOutcomes) {
			const roll = Number(this._page?.rollDice?.(1, parsedEffects.randomOutcomes.sides));
			outcome = parsedEffects.randomOutcomes.options.find(it => it.roll === roll) || null;
			if (!outcome) return {ok: false, reason: "roll-failed", cost};
			methodDc = this._state.getFeatureCalculations?.().combatMethodDc ?? null;
			const dcText = Number.isFinite(methodDc) ? `DC ${methodDc} Wisdom save` : "Wisdom save against your method DC";
			message = `${resolvedMethod.name}: if the attack hits and the target fails the ${dcText}, ${outcome.label.toLowerCase()} — ${outcome.effectText}`;
		}

		let paid = false;
		if (cost > 0) {
			if (resource === "stamina") {
				this._state.setStaminaCurrent(staminaBefore - cost);
				paid = true;
			} else {
				paid = !!this._state.useFocusForStamina?.(cost);
			}
			if (!paid) return {ok: false, reason: "insufficient-stamina", cost};
		}

		try {
			if (!parsedEffects.randomOutcomes) {
				const isActivated = this._activateMethodEffect(
					button,
					`${resolvedMethod.name}-${resolvedMethod.source || ""}`,
					resolvedMethod,
					cost,
					resource,
					{deferPersistence: true},
				);
				if (isActivated === false) throw new Error("Method effect was not activated");
			}
		} catch (error) {
			if (stateBeforeDispatch && this._state._data) {
				this._state._data = stateBeforeDispatch;
			} else if (paid) {
				if (resource === "stamina") this._state.setStaminaCurrent(staminaBefore);
				else this._state.setKiPointsCurrent?.(kiBefore);
			}
			// eslint-disable-next-line no-console
			console.error(`[CharSheet Combat] Failed to activate ${resolvedMethod.name}:`, error);
			return {ok: false, reason: "dispatch-failed", cost};
		}

		if (!message) message = `Used ${resolvedMethod.name}! (${cost ? `−${cost} ${resource}` : "no Stamina cost"})`;
		if (owner) {
			const before = resource === "stamina" ? staminaBefore : kiBefore;
			const after = resource === "stamina" ? this._state.getStaminaCurrent() : this._state.getKiPointsCurrent();
			const costNote = cost ? `${resource === "stamina" ? "Stamina" : "Ki/Focus"} ${before} → ${after}` : "No Stamina cost";
			await this._page._pFinishResourceAction(owner, `${outcome ? message : resolvedMethod.name} · ${costNote}`);
		} else if (this._page?._saveCurrentCharacter) await this._page._saveCurrentCharacter();
		else await this._page?.saveCharacter?.();

		return {ok: true, cost, resource, outcome, methodDc, message, surface, handledByPage: !!owner};
	}

	/**
	 * Compatibility seam used by focused method-effect tests and legacy callers.
	 */
	_activateMethodAfterPayment (btn, methodId, cost, resourceName) {
		const method = btn?.closest?.(".charsheet__method-item")?._methodData;
		return this._activateMethodEffect(btn, methodId, method, cost, resourceName);
	}

	/**
	 * Apply the method's effect after payment has been deducted
	 */
	_activateMethodEffect (btn, methodId, method, cost, resourceName, {deferPersistence = false} = {}) {
		if (method) {
			// Check if this is a stance (typically has duration) vs instant effect
			const isStance = this._isMethodStance(method);

			if (isStance) {
				// Parse effects from description
				const description = method.entries ? JSON.stringify(method.entries) : "";
				const parsedEffects = CharacterSheetState.parseEffectsFromDescription?.(description) || [];

				// Activate as a combat stance state
				this._state.activateState("combatStance", {
					name: method.name,
					icon: "⚔️",
					sourceFeatureId: method.id || methodId,
					description: description,
					customEffects: parsedEffects.length > 0 ? parsedEffects : null,
				});

				// Bridge to the stance-specific system so mechanical effects
				// (passive/skill/save/speed bonuses) actually apply. Without this
				// the badge shows active but _data.activeStance stays null and
				// _getActiveStanceEffects() returns null. Mirrors the Features-tab
				// path in charactersheet.js::_activateFeatureState.
				const stanceActivated = this._state.activateStance(method.name);
				if (!stanceActivated) {
					// Stance couldn't be resolved/activated — don't leave a stale badge
					// or claim success.
					this._state.deactivateState("combatStance");
					this.renderCombatStates();
					this.renderCombatEffects();
					this._page._renderActiveStates?.();
					if (!deferPersistence) {
						this._page._saveCurrentCharacter?.();
						this._page._renderCharacter?.();
						JqueryUtil.doToast({type: "warning", content: `Could not activate ${method.name}.`});
					}
					return false;
				}

				this.renderCombatStates();
				this.renderCombatEffects();
				this._page._renderActiveStates?.();
				if (!deferPersistence) this._page._saveCurrentCharacter?.();
				this._page._renderCharacter?.();
				// Re-render the methods list so this stance's button flips to "End Stance"
				// and any previously-active stance's button reverts to "Enter Stance"
				// (single combatStance slot → mutual exclusion).
				this.renderCombatMethods();

				JqueryUtil.doToast({type: "success", content: `Activated ${method.name}! (−${cost} ${resourceName})`});
			} else {
				// Non-stance method — handle by category
				// Use pre-parsed fields from getCombatMethods() if available, otherwise re-parse
				const parsedEffects = method.methodCategory
					? method
					: (this._state._parseCombatMethodEffects?.(method) || {});
				const category = parsedEffects.methodCategory || "instant";

				if (category === "weaponModifier") {
					this._activateWeaponModifierMethod(method, parsedEffects, cost, resourceName);
				} else if (category === "selfHeal") {
					this._activateSelfHealMethod(method, parsedEffects, cost, resourceName, {deferPersistence});
				} else if (category === "rangedExtraDie") {
					this._activateRangedExtraDieMethod(method, cost, resourceName);
				} else {
					// acBuff, reaction, instant — toast for now
					JqueryUtil.doToast({type: "success", content: `Used ${method.name}! (−${cost} ${resourceName})`});
				}
			}
		} else {
			// Fallback: find method name for feedback
			const methodName = methodId.split("-").slice(0, -1).join(" ").replace(/\b\w/g, c => c.toUpperCase());
			JqueryUtil.doToast({type: "success", content: `Used ${methodName}! (−${cost} ${resourceName})`});
		}

		// Flash the button to indicate use
		if (btn) {
			btn.classList.add("ve-btn-success");
			setTimeout(() => btn.classList.remove("ve-btn-success"), 200);
		}
		return true;
	}

	/**
	 * Self-heal combat method (e.g. Catch Your Breath). Rolls the method's healing dice and
	 * applies `dice + proficiency + ability modifier` (clamped to its minimum) via the state.
	 */
	_activateSelfHealMethod (method, parsedEffects, cost, resourceName, {deferPersistence = false} = {}) {
		const heal = parsedEffects.selfHeal;
		if (!heal) {
			JqueryUtil.doToast({type: "success", content: `Used ${method.name}! (−${cost} ${resourceName})`});
			return;
		}

		const dieRoll = this._parseDamage(heal.dice).total;
		const result = this._state.applyCombatMethodSelfHeal(method.name, {dieRoll});

		// Refresh HP UI everywhere it is shown.
		this._page._renderHp?.();
		this.renderCombatResources?.();
		this._page._renderCharacter?.();
		if (!deferPersistence) this._page._saveCurrentCharacter?.();

		if (result) {
			JqueryUtil.doToast({type: "success", content: `${method.name}: regained ${result.amount} HP (${result.formulaText}; rolled ${dieRoll}). (−${cost} ${resourceName})`});
		} else {
			JqueryUtil.doToast({type: "success", content: `Used ${method.name}! (−${cost} ${resourceName})`});
		}
	}

	/**
	 * Ranged extra-die combat method (Doubleshot). Arms a one-shot pending rider that the
	 * NEXT qualifying ranged weapon attack consumes via `_consumePendingWeaponDamageDie`.
	 */
	_activateRangedExtraDieMethod (method, cost, resourceName) {
		this._pendingDoubleshot = {name: method.name};
		JqueryUtil.doToast({type: "success", content: `${method.name} armed: your next ranged weapon attack deals an extra weapon damage die. (−${cost} ${resourceName})`});
	}

	/**
	 * Pure resolver for a pending Doubleshot rider. Does NOT mutate state, so it is safe to
	 * call from rendering/decision code and from tests.
	 * @param {object} attack - The attack about to roll damage.
	 * @returns {string|null} A single weapon die string (e.g. "1d8") to add to this ranged
	 *   weapon attack, or null when no Doubleshot is pending / the attack doesn't qualify.
	 */
	getDoubleshotRiderForAttack (attack) {
		if (!this._pendingDoubleshot) return null;
		if (!attack || attack.isSpell) return null;
		// A ranged weapon attack = a weapon attack that is not melee. Stored weapon attacks
		// carry `isMelee` (ranged ones set it false) rather than an explicit `isRanged`, so
		// reuse the canonical melee predicate; thrown weapons (range "X/Y") count as ranged,
		// matching Doubleshot's "palm two blades or nock two arrows" text.
		if (this._isMeleeWeaponAttack(attack)) return null;
		// Reduce the weapon's damage dice to a SINGLE die of the same size: "2d6+3" → "1d6".
		const m = (attack.damage || "").match(/\d+d(\d+)/);
		if (!m) return null;
		return `1d${m[1]}`;
	}

	/**
	 * Consume a pending Doubleshot rider for this attack. Single seam consumed by the
	 * damage pipeline (S5 hook): returns the extra weapon die string ONCE (clearing the
	 * pending flag) for a qualifying ranged weapon attack, else null.
	 * @param {object} attack
	 * @returns {string|null}
	 */
	_consumePendingWeaponDamageDie (attack) {
		const die = this.getDoubleshotRiderForAttack(attack);
		if (!die) return null;
		this._pendingDoubleshot = null;
		return die;
	}

	/**
	 * Choose (or re-choose) a weapon for a weapon-modifier method without spending stamina.
	 */
	async _chooseWeaponForMethod (methodId) {
		const methodEl = /** @type {*} */ (document.querySelector(`.charsheet__method-choose-weapon[data-method-id="${methodId}"]`)?.closest(".charsheet__method-item"));
		const method = methodEl?._methodData;
		if (!method) return;

		const attacks = this._cachedAttacks?.length ? this._cachedAttacks : (this._state.getAttacks?.() || []);
		const weaponAttacks = attacks.filter(a => !a.isSpell && !a.isUnarmedStrike);

		if (weaponAttacks.length === 0) {
			JqueryUtil.doToast({type: "warning", content: `No weapon attacks available!`});
			return;
		}

		const choices = weaponAttacks.map(atk => ({
			name: `${atk.name} (${atk.damage} ${atk.damageType || ""})`,
			attack: atk,
		}));

		const chosen = await this._showCombatActionChoiceModal(
			{name: `🗡️ ${method.name} — Choose Weapon`},
			choices,
		);

		if (!chosen) return;

		this._state.setCombatMethodWeapon(method.name, chosen.attack.id, chosen.attack.name);
		this._page._saveCurrentCharacter?.();
		this.renderCombatMethods();
		JqueryUtil.doToast({type: "info", content: `${method.name} will now target ${chosen.attack.name}`});
	}

	/**
	 * Handle a weapon-modifier combat method (e.g. Wounding Strike).
	 * Shows weapon picker, then activates ongoing effect card.
	 */
	_activateWeaponModifierMethod (method, parsedEffects, cost, resourceName) {
		// Use cachedAttacks (includes auto-generated from equipped weapons), fall back to state attacks
		const attacks = this._cachedAttacks?.length ? this._cachedAttacks : (this._state.getAttacks?.() || []);
		// Filter to real weapons only — exclude unarmed strikes and spell attacks
		const weaponAttacks = attacks.filter(a => !a.isSpell && !a.isUnarmedStrike);

		if (weaponAttacks.length === 0) {
			JqueryUtil.doToast({type: "warning", content: `No weapon attacks available for ${method.name}!`});
			return;
		}

		// Check for a remembered weapon choice
		const remembered = this._state.getCombatMethodWeapon(method.name);
		if (remembered) {
			const rememberedAttack = weaponAttacks.find(a => a.id === remembered.weaponId);
			if (rememberedAttack) {
				this._applyWeaponModifierEffect(method, parsedEffects, rememberedAttack, cost, resourceName);
				return;
			}
		}

		// No remembered weapon (or it's no longer available) — show picker
		this._showWeaponPicker(method, parsedEffects, weaponAttacks, cost, resourceName);
	}

	/**
	 * Show a weapon picker modal for weapon-modifier combat methods.
	 */
	async _showWeaponPicker (method, parsedEffects, weaponAttacks, cost, resourceName) {
		const choices = weaponAttacks.map(atk => ({
			name: `${atk.name} (${atk.damage} ${atk.damageType || ""})`,
			attack: atk,
		}));

		const chosen = await this._showCombatActionChoiceModal(
			{name: `⚔️ ${method.name} — Choose Weapon`},
			choices,
		);

		if (!chosen) return;

		// Remember this weapon choice
		this._state.setCombatMethodWeapon(method.name, chosen.attack.id, chosen.attack.name);

		this._applyWeaponModifierEffect(method, parsedEffects, chosen.attack, cost, resourceName);

		// Re-render methods to show remembered weapon label
		this.renderCombatMethods();
	}

	/**
	 * Apply a weapon modifier effect to a chosen weapon attack.
	 */
	_applyWeaponModifierEffect (method, parsedEffects, attack, cost, resourceName) {
		const calcs = this._state.getFeatureCalculations?.() || {};
		const saveDc = calcs.combatMethodDc || 10;

		this._state.activateCombatMethodEffect({
			name: method.name,
			weaponId: attack.id,
			weaponName: attack.name,
			ongoingDamage: parsedEffects.ongoingDamage || null,
			ongoingSaveType: parsedEffects.ongoingSaveType || parsedEffects.saveType || null,
			saveDc,
			alternativeEndCheck: parsedEffects.alternativeEndCheck || null,
			description: method.entries ? JSON.stringify(method.entries) : "",
		});

		this.renderCombatEffects();
		this._page._saveCurrentCharacter?.();

		const dmgText = parsedEffects.ongoingDamage ? ` (${parsedEffects.ongoingDamage} ongoing damage)` : "";
		JqueryUtil.doToast({type: "success", content: `${method.name} applied to ${attack.name}${dmgText}! (−${cost} ${resourceName})`});
	}

	/**
	 * Check if a combat method is a stance (has duration) vs instant effect
	 */
	_isMethodStance (method) {
		// Quick check: if "Stance" is in the name
		if (method.name?.toLowerCase().includes("stance")) return true;

		if (!method.entries) return false;
		const entriesStr = JSON.stringify(method.entries).toLowerCase();

		// Check for duration indicators
		const stanceIndicators = [
			"until the start of your next turn",
			"until the end of your next turn",
			"for 1 minute",
			"for the duration",
			"while this stance",
			"while in this stance",
			"this stance lasts",
			"you enter",
			"you maintain",
			"concentration",
		];

		return stanceIndicators.some(indicator => entriesStr.includes(indicator));
	}

	/**
	 * Exit the currently active combat stance. Reverses the full activation done in
	 * `_activateMethodEffect` (both the `combatStance` active-state badge AND the
	 * `_data.activeStance` mechanical bridge) and mirrors the same refresh path so every
	 * dependent surface (states, effects, methods buttons, sheet) updates. No stamina is
	 * spent or refunded — ending a stance is a free bonus action.
	 */
	_exitStance (method) {
		this._state.deactivateStance?.();
		this._state.deactivateState?.("combatStance");

		this.renderCombatStates();
		this.renderCombatEffects();
		this._page._renderActiveStates?.();
		this._page._saveCurrentCharacter?.();
		this._page._renderCharacter?.();
		this.renderCombatMethods();

		JqueryUtil.doToast({type: "info", content: `Ended ${method.name}.`});
	}

	_modifyStamina (delta) {
		if (this._page?._pAdjustStamina) return this._page._pAdjustStamina(delta);
		const current = this._state.getStaminaCurrent() || 0;
		const max = this._state.getStaminaMax() || 0;
		const newValue = Math.max(0, Math.min(max, current + delta));
		if (newValue === current) return;
		this._state.setStaminaCurrent(newValue);
		this._page?._saveCurrentCharacter?.();
		this._page?._refreshResourceDisplays?.();
	}

	_updateStaminaDisplay () {
		const current = this._state.getStaminaCurrent() || 0;
		const max = this._state.getStaminaMax() || 0;
		this._updateMethodAffordability(document);

		const elCurrent = document.getElementById("charsheet-stamina-current");
		if (elCurrent) elCurrent.textContent = current;
		const elMax = document.getElementById("charsheet-stamina-max");
		if (elMax) elMax.textContent = max;

		// Color-code based on remaining stamina
		const display = document.getElementById("charsheet-stamina-display-tab");
		if (display) {
			display.classList.remove("text-success", "text-warning", "text-danger");
			if (current === 0) {
				display.classList.add("text-danger");
			} else if (current <= max / 2) {
				display.classList.add("text-warning");
			} else {
				display.classList.add("text-success");
			}
		}

		// Update resource pips in the resources section
		// Filled = available, empty = used
		const resourcePips = document.querySelectorAll("[data-resource-id=\"stamina\"] .charsheet__resource-pip--stamina");
		if (resourcePips.length) {
			resourcePips.forEach((pip, i) => {
				pip.classList.toggle("used", i >= current); // Empty (used) if index >= current available
			});
		}
	}

	/**
	 * Show the Combat Methods picker modal
	 * Allows adding/removing combat methods from selected traditions
	 */
	async _showMethodPicker () {
		const allOptFeatures = this._page.getOptionalFeatures() || [];
		const combatMethodEntities = this._page.getCombatMethodEntities?.() || [];

		// Get all combat method features (both legacy optionalfeatures and new combatMethod entities)
		const allMethods = CharacterSheetClassUtils.dedupeCombatMethodCatalog(
			[...allOptFeatures, ...combatMethodEntities].filter(opt =>
				CharacterSheetClassUtils.isCombatMethod(opt),
			),
		);

		if (allMethods.length === 0) {
			JqueryUtil.doToast({type: "warning", content: "No combat methods available. Load the Thelemar homebrew source."});
			return;
		}

		// Get character's selected traditions
		let selectedTraditions = this._getCharacterTraditions();

		// Get currently known methods
		const knownMethods = this._state.getFeatures().filter(f => CharacterSheetClassUtils.isCombatMethod(f));
		const knownMethodNames = new Set(knownMethods.map(m => `${m.name}|${m.source || ""}`));

		// Get max degree and max methods based on character level
		const maxDegree = this._getCharacterMaxDegree();
		const maxMethods = this._getCharacterMaxMethods();

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "Combat Methods",
			isMinHeight0: true,
			isWidth100: true,
			isMaxWidth640p: true,
			zIndex: 1500, // Higher z-index to ensure hover popups work
			cbClose: () => document.body.classList.remove("has-method-picker"),
		});

		// Add class for styling and make sure hovers appear above
		modalInner.classList.add("charsheet__method-picker");
		document.body.classList.add("has-method-picker");
		modalInner.closest(".ve-ui-modal__inner").style.zIndex = "1500";

		// Create content container
		const content = e_({outer: `<div class="ve-flex-col h-100"></div>`}); modalInner.append(content);

		// === HEADER: Stats summary ===
		const header = e_({outer: `
			<div class="charsheet__method-picker-header">
				<div class="charsheet__method-picker-header-left">
					<span class="charsheet__method-picker-header-icon">⚔️</span>
					<div>
						<div class="charsheet__method-picker-header-title">Combat Methods</div>
						<div class="charsheet__method-picker-header-stat" style="display: flex; align-items: center; gap: 0.6rem; margin-top: 0.15rem;">
							<span>Max Degree: <span class="charsheet__method-picker-header-stat-value">${maxDegree > 0 ? maxDegree + this._getOrdinalSuffix(maxDegree) : "—"}</span></span>
							<span style="opacity: 0.4;">•</span>
							<span>Traditions: <span class="charsheet__method-picker-header-stat-value" id="method-picker-trad-count">${selectedTraditions.length}</span></span>
						</div>
					</div>
				</div>
				<div class="charsheet__method-picker-header-right">
					<div class="charsheet__method-picker-header-known-row">
						<span class="charsheet__method-picker-header-stat">Known:</span>
						<span class="charsheet__method-picker-header-known" id="method-picker-known-count">${knownMethodNames.size}</span>
						<span class="charsheet__method-picker-header-stat">/ ${maxMethods > 0 ? maxMethods : "∞"}</span>
					</div>
				</div>
			</div>
		`}); content.append(header);

		// === TRADITIONS SECTION ===
		const tradSection = e_({outer: `
			<div class="charsheet__method-picker-trads-section">
				<div class="charsheet__method-picker-trads-header">
					<span class="charsheet__method-picker-trads-title">Your Traditions</span>
					<button class="ve-btn ve-btn-xs ve-btn-default" id="method-picker-toggle-trads" title="Edit traditions">
						<span class="glyphicon glyphicon-pencil"></span> Edit
					</button>
				</div>
				<div id="method-picker-trads-display" class="charsheet__method-picker-trads-display"></div>
				<div id="method-picker-trads-edit" style="display: none;"></div>
			</div>
		`}); content.append(tradSection);

		// Render tradition display (compact pills)
		const tradsDisplay = tradSection.querySelector("#method-picker-trads-display");
		const tradsEdit = tradSection.querySelector("#method-picker-trads-edit");
		const toggleBtn = tradSection.querySelector("#method-picker-toggle-trads");
		let editMode = false;

		const tradIcons = this._getTraditionIcons();

		const renderTradsDisplay = () => {
			tradsDisplay.innerHTML = "";
			if (selectedTraditions.length === 0) {
				tradsDisplay.insertAdjacentHTML("beforeend", `<span class="charsheet__method-picker-header-stat" style="font-style: italic;">No traditions selected. Click Edit to choose.</span>`);
			} else {
				for (const code of selectedTraditions) {
					tradsDisplay.insertAdjacentHTML("beforeend", `
						<span class="charsheet__method-picker-trad-pill">
							<span class="charsheet__method-picker-trad-icon">${tradIcons[code] || "⚔️"}</span>
							${this._getTraditionName(code)}
						</span>
					`);
				}
			}
		};
		renderTradsDisplay();

		// Toggle edit mode
		toggleBtn.addEventListener("click", () => {
			editMode = !editMode;
			tradsDisplay.style.display = (!editMode) ? "" : "none";
			tradsEdit.style.display = (editMode) ? "" : "none";
			toggleBtn.innerHTML = editMode
				? "<span class=\"glyphicon glyphicon-ok\"></span> Done"
				: "<span class=\"glyphicon glyphicon-pencil\"></span> Edit";
			if (!editMode) {
				renderTradsDisplay();
				document.getElementById("method-picker-trad-count").textContent = selectedTraditions.length;
				this._renderMethodList(methodList, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
			}
		});

		// Render tradition editor
		this._renderTraditionSelection(tradsEdit, selectedTraditions, () => {
			selectedTraditions = this._getSelectedTraditionsFromUI(tradsEdit);
		});

		// === FILTERS SECTION ===
		let filterTrad = "all";
		let filterDegree = "all";
		let filterStatus = "all";
		let searchQuery = "";

		const filterSection = e_({outer: `
			<div class="charsheet__method-picker-filters">
				<div class="charsheet__method-picker-search">
					<input type="text" class="ve-form-control ve-input-sm" id="method-picker-search" placeholder="🔍 Search methods...">
				</div>
				<select class="ve-form-control ve-input-sm charsheet__method-picker-filter-select" id="method-picker-trad-filter" style="min-width: 130px;">
					<option value="all">All Traditions</option>
				</select>
				<select class="ve-form-control ve-input-sm charsheet__method-picker-filter-select" id="method-picker-degree" style="min-width: 100px;">
					<option value="all">All Degrees</option>
					${[1, 2, 3, 4, 5].filter(d => d <= maxDegree).map(d =>
		`<option value="${d}">${d}${this._getOrdinalSuffix(d)} Degree</option>`,
	).join("")}
				</select>
				<select class="ve-form-control ve-input-sm charsheet__method-picker-filter-select" id="method-picker-filter" style="min-width: 90px;">
					<option value="all">All</option>
					<option value="known">Known</option>
					<option value="available">Available</option>
				</select>
			</div>
		`}); content.append(filterSection);

		// Populate tradition filter dropdown
		const tradFilter = filterSection.querySelector("#method-picker-trad-filter");
		const updateTradFilterOptions = () => {
			tradFilter.querySelectorAll("option:not(:first-child)").forEach(o => o.remove());
			for (const code of selectedTraditions) {
				tradFilter.insertAdjacentHTML("beforeend", `<option value="${code}">${tradIcons[code] || "⚔️"} ${this._getTraditionName(code)}</option>`);
			}
		};
		updateTradFilterOptions();

		// === METHOD LIST ===
		const methodList = e_({outer: `
			<div class="charsheet__method-picker-list"></div>
		`}); content.append(methodList);

		// Initial render
		this._renderMethodList(methodList, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);

		// Filter event listeners
		filterSection.querySelector("#method-picker-search")?.addEventListener("input", MiscUtil.debounce((e) => {
			searchQuery = e.target.value.toLowerCase();
			this._renderMethodList(methodList, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
		}, 150));

		filterSection.querySelector("#method-picker-trad-filter")?.addEventListener("change", (/** @type {*} */ e) => {
			filterTrad = e.target.value;
			this._renderMethodList(methodList, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
		});

		filterSection.querySelector("#method-picker-degree")?.addEventListener("change", (/** @type {*} */ e) => {
			filterDegree = e.target.value;
			this._renderMethodList(methodList, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
		});

		filterSection.querySelector("#method-picker-filter")?.addEventListener("change", (/** @type {*} */ e) => {
			filterStatus = e.target.value;
			this._renderMethodList(methodList, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
		});

		// === FOOTER ===
		const footer = e_({outer: `
			<div class="charsheet__method-picker-footer">
				<span class="charsheet__method-picker-footer-hint">💡 Hover method names for details</span>
				<button class="charsheet__method-picker-footer-btn">Done</button>
			</div>
		`}); content.append(footer);

		footer.querySelector("button")?.addEventListener("click", async () => {
			this._saveSelectedTraditions(selectedTraditions);
			await this._page.saveCharacter();
			this._page.renderCharacter();
			doClose(true);
		});
	}

	/**
	 * Get tradition icons mapping
	 */
	_getTraditionIcons () {
		return {
			"AM": "🏔️",
			"AK": "✨",
			"BU": "🐺",
			"BZ": "💨",
			"CJ": "🎭",
			"EB": "🌑",
			"GH": "💖",
			"MG": "🪞",
			"MS": "🌫️",
			"RC": "🌊",
			"RE": "🗡️",
			"SK": "🩸",
			"SS": "🐎",
			"TI": "⚔️",
			"TC": "🦷",
			"UW": "☯️",
			"UH": "🦅",
		};
	}

	/**
	 * Calculate max methods character can know
	 */
	_getCharacterMaxMethods () {
		// Look for a class with Combat Methods progression
		const classes = this._state.getClasses();
		let maxMethods = 0;

		for (const cls of classes) {
			const classData = this._page.getClasses?.().find(c => c.name === cls.name && c.source === cls.source);
			if (!classData?.optionalfeatureProgression) continue;

			const cmProg = classData.optionalfeatureProgression.find(prog =>
				prog.featureType?.some(ft => ft.startsWith("CTM:")) || prog.name?.toLowerCase().includes("combat method"),
			);
			if (!cmProg?.progression) continue;

			// Get methods at current level
			const level = cls.level || 1;
			const levelKey = String(level);
			if (cmProg.progression[levelKey]) {
				maxMethods += cmProg.progression[levelKey];
			} else {
				// Find the highest level <= current level
				const levels = Object.keys(cmProg.progression).map(Number).filter(l => l <= level).sort((a, b) => b - a);
				if (levels.length > 0) {
					maxMethods += cmProg.progression[String(levels[0])];
				}
			}

			// Add bonus methods granted by the (effective) subclass. The subclass
			// reference may be stale `null` on un-migrated saves, so resolve it via
			// the central resolver (embedded subclass features) rather than reading
			// cls.subclass directly — otherwise the cap is short by the +1 (or more)
			// the subclass grants (e.g. Arcane Archer → +1 method).
			const effectiveSubclass = this._state.getEffectiveSubclassForClass?.(cls) ?? cls.subclass;
			maxMethods += CharacterSheetClassUtils.getSubclassBonusMethodCount(effectiveSubclass, cls.source);
		}

		return maxMethods;
	}

	/**
	 * Does the character have access to combat methods at all? True when any
	 * class has an optionalfeatureProgression that grants combat methods (a
	 * `CTM:` featureType or a "combat method" progression name). Used so the
	 * combat-tab Combat Methods section — and its "Manage" button — stays
	 * reachable even before the first method is learned.
	 * @returns {boolean}
	 */
	_hasCombatMethodAccess () {
		const classes = this._state.getClasses?.() || [];
		for (const cls of classes) {
			const classData = this._page.getClasses?.().find(c => c.name === cls.name && c.source === cls.source);
			if (!classData?.optionalfeatureProgression) continue;
			const hasCtm = classData.optionalfeatureProgression.some(prog =>
				prog.featureType?.some(ft => ft.startsWith("CTM:")) || prog.name?.toLowerCase().includes("combat method"),
			);
			if (hasCtm) return true;
		}
		return false;
	}

	/**
	 * Build the grouped tradition-selection model for the current character.
	 * Gathers the per-class available pool (restricted subclass choice pools take
	 * precedence over the base class list when they replace it) and the locked
	 * traditions granted by each (effective) subclass, then delegates the grouping
	 * to the pure {@link CharacterSheetClassUtils.buildTraditionSelectionModel}.
	 * @param {string[]} selectedTraditions - Flat array of selected codes.
	 * @returns {*} The grouped selection model.
	 */
	_getTraditionSelectionModel (selectedTraditions) {
		const state = this._state;
		const classes = state.getClasses?.() || [];
		const allOptFeatures = this._page?.getOptionalFeatures?.() || [];
		const classFeatures = this._page?.getClassFeatures?.() || [];
		const pageClasses = this._page?.getClasses?.() || [];

		const availableSet = new Set();
		const grantedSet = new Set();
		let sawRestriction = false;
		const allCount = CharacterSheetClassUtils.getAllTraditions().length;

		for (const cls of classes) {
			const classData = pageClasses.find(c => c.name === cls.name && c.source === cls.source);
			const effectiveSubclass = state.getEffectiveSubclassForClass?.(cls) ?? cls.subclass;

			// Locked (fixed, non-choice) traditions the subclass always grants.
			const grants = CharacterSheetClassUtils.getSubclassGrantedTraditions(effectiveSubclass, cls.source) || [];
			for (const g of grants) if (g.code && !g.choice) grantedSet.add(g.code);

			// Restricted subclass choice pool (e.g. Arcane Archer → BZ/RE/UW/UH).
			const pool = CharacterSheetClassUtils.getSubclassTraditionChoicePool(effectiveSubclass, cls.source);
			if (pool && pool.kind === "restricted" && Array.isArray(pool.codes)) {
				pool.codes.forEach(c => availableSet.add(c));
				sawRestriction = true;
			}
			// NOTE: the subclass choice pool is ADDITIVE in the post-hoc combat-tab
			// tradition editor. Even a `replacesBase` Fighter subclass (Arcane Archer /
			// Champion / Banneret / Battle Master) keeps the base Fighter free tradition
			// choice available here, so methods learned in another tradition before
			// subclassing (e.g. the dikaios Arcane Archer's Adamant Mountain / Sanguine
			// Knot picks) can still be kept and more traditions can still be added. The
			// `replacesBase` flag only suppresses the DUPLICATE base picker at the moment
			// the subclass is first chosen in QuickBuild/LevelUp — it must NOT narrow this
			// management UI. So we always fall through and add the base available list.

			// Base class available traditions.
			const cmProg = classData?.optionalfeatureProgression?.find(p =>
				p.featureType?.some(ft => ft.startsWith("CTM:")) || p.name?.toLowerCase().includes("combat method"),
			);
			const classAllowedTypes = cmProg?.featureType || [];
			const avail = CharacterSheetClassUtils.getAvailableTraditionsForClass(allOptFeatures, classAllowedTypes, classData?.name, classFeatures) || [];
			if (avail.length && avail.length < allCount) sawRestriction = true;
			avail.forEach(t => availableSet.add(t.code));
		}

		const availableCodes = sawRestriction ? Array.from(availableSet) : [];
		return CharacterSheetClassUtils.buildTraditionSelectionModel(selectedTraditions, {
			grantedCodes: Array.from(grantedSet),
			availableCodes,
		});
	}

	/**
	 * Render tradition selection: grouped (locked granted / available / other),
	 * with a live name filter. The underlying selection stays a flat code array
	 * (`selectedTraditions`) — locked traditions are kept checked + disabled so
	 * `_getSelectedTraditionsFromUI` still includes them, and filtered-out chips
	 * remain in the DOM (hidden) so a hidden selection is never dropped.
	 */
	_renderTraditionSelection (container, selectedTraditions, onChange) {
		container.innerHTML = "";
		Object.assign(container.style, {"display": "flex", "flex-direction": "column", "gap": "0.4rem", "padding": "0.5rem", "background": "var(--rgb-bg-alt)", "border-radius": "4px"});

		const model = this._getTraditionSelectionModel(selectedTraditions);
		// Ensure locked/granted traditions are reflected in the live selection array.
		for (const code of model.grantedCodes) {
			if (!selectedTraditions.includes(code)) selectedTraditions.push(code);
		}

		const tradIcons = this._getTraditionIcons();

		// --- Filter input ---
		const filterWrap = e_({outer: `<div class="charsheet__method-picker-trad-filter mb-1"></div>`});
		const filterInput = e_({outer: `<input type="text" class="ve-form-control ve-input-sm" placeholder="🔍 Filter traditions...">`});
		filterWrap.append(filterInput);
		container.append(filterWrap);

		const allChips = [];

		const makeChip = (trad) => {
			const isSelected = trad.locked || selectedTraditions.includes(trad.code);
			const lockIcon = trad.locked ? ` <span title="Granted by your subclass" style="opacity:0.7;">🔒</span>` : "";
			const chip = e_({outer: `
				<label class="ve-flex ve-flex-v-center" style="
					cursor: ${trad.locked ? "default" : "pointer"};
					padding: 0.25rem 0.5rem;
					border: 1px solid ${isSelected ? "var(--rgb-link)" : "var(--rgb-border-grey)"};
					border-radius: 4px;
					background: ${isSelected ? "rgba(51,122,183,0.15)" : "transparent"};
					opacity: ${trad.locked ? "0.85" : "1"};
					font-size: 0.85rem;
					transition: all 0.15s;
				" data-trad="${trad.code}">
					<input type="checkbox" class="mr-1" style="margin: 0;" ${isSelected ? "checked" : ""} ${trad.locked ? "disabled" : ""}>
					<span>${tradIcons[trad.code] || "⚔️"}</span>
					<span class="ml-1">${trad.name}</span>${lockIcon}
				</label>
			`});

			if (!trad.locked) {
				chip.querySelector("input")?.addEventListener("change", function () {
					const code = chip.dataset.trad;
					const checked = this.checked;
					if (checked && !selectedTraditions.includes(code)) {
						selectedTraditions.push(code);
					} else if (!checked) {
						const idx = selectedTraditions.indexOf(code);
						if (idx >= 0) selectedTraditions.splice(idx, 1);
					}
					Object.assign(chip.style, {
						"border-color": checked ? "var(--rgb-link)" : "var(--rgb-border-grey)",
						"background": checked ? "rgba(51,122,183,0.15)" : "transparent",
					});
					onChange();
				});
			}

			allChips.push({chip, name: trad.name.toLowerCase()});
			return chip;
		};

		for (const group of model.groups) {
			const section = e_({outer: `<div class="charsheet__method-picker-trad-group"></div>`});
			section.append(e_({outer: `<div class="ve-small ve-muted mb-1" style="font-weight:600;">${group.label}</div>`}));
			const chipRow = e_({outer: `<div style="display:flex; flex-wrap:wrap; gap:0.4rem;"></div>`});
			for (const trad of group.traditions) chipRow.append(makeChip(trad));
			section.append(chipRow);
			container.append(section);
		}

		// --- Live filter ---
		filterInput.addEventListener("input", function () {
			const q = (this.value || "").trim().toLowerCase();
			for (const {chip, name} of allChips) {
				chip.style.display = (!q || name.includes(q)) ? "" : "none";
			}
		});
	}

	/**
	 * Get selected traditions from the UI checkboxes
	 */
	_getSelectedTraditionsFromUI (container) {
		const selected = [];
		container.querySelectorAll("input:checked").forEach((el) => {
			selected.push(el.closest("label")?.dataset.trad);
		});
		return selected;
	}

	/**
	 * Render the method list with filtering and hoverable names
	 */
	_renderMethodList (container, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad = "all", filterDegree = "all", filterStatus = "all", searchQuery = "") {
		container.innerHTML = "";

		// Filter methods
		let filteredMethods = allMethods.filter(method => {
			const tradCode = this._getMethodTraditionFromOptFeature(method);
			const key = `${method.name}|${method.source || ""}`;
			const isKnown = knownMethodNames.has(key);

			// Known methods should always appear (so they can be removed),
			// even if their tradition is no longer selected
			if (!isKnown && !selectedTraditions.includes(tradCode)) return false;

			// Tradition filter (if specific tradition selected in dropdown)
			if (filterTrad !== "all" && tradCode !== filterTrad) return false;

			// Must be within max degree (but known methods are exempt)
			const degree = this._getMethodDegreeFromOptFeature(method);
			if (!isKnown && degree > maxDegree) return false;

			// Search filter
			if (searchQuery && !method.name.toLowerCase().includes(searchQuery.toLowerCase())) return false;

			// Degree filter
			if (filterDegree !== "all" && degree !== parseInt(filterDegree)) return false;

			// Status filter
			if (filterStatus === "known" && !isKnown) return false;
			if (filterStatus === "available" && isKnown) return false;

			return true;
		});

		if (selectedTraditions.length === 0) {
			container.insertAdjacentHTML("beforeend", `
				<div class="charsheet__method-picker-empty">
					<div class="charsheet__method-picker-empty-icon">📜</div>
					<p class="charsheet__method-picker-empty-text">Select at least one tradition to see available methods.</p>
				</div>
			`);
			return;
		}

		if (filteredMethods.length === 0) {
			container.insertAdjacentHTML("beforeend", `
				<div class="charsheet__method-picker-empty">
					<div class="charsheet__method-picker-empty-icon">🔍</div>
					<p class="charsheet__method-picker-empty-text">No methods match the current filters.</p>
				</div>
			`);
			return;
		}

		// Group by tradition and degree
		const methodsByTrad = new Map();
		for (const method of filteredMethods) {
			const tradCode = this._getMethodTraditionFromOptFeature(method);
			if (!methodsByTrad.has(tradCode)) {
				methodsByTrad.set(tradCode, []);
			}
			methodsByTrad.get(tradCode).push(method);
		}

		// Tradition icons mapping
		const tradIcons = {
			"AM": "🏔️",
			"AK": "✨",
			"BU": "🐺",
			"BZ": "💨",
			"CJ": "🎭",
			"EB": "🌑",
			"GH": "💖",
			"MG": "🪞",
			"MS": "🌫️",
			"RC": "🌊",
			"RE": "🗡️",
			"SK": "🩸",
			"SS": "🐎",
			"TI": "⚔️",
			"TC": "🦷",
			"UW": "☯️",
			"UH": "🦅",
		};

		// Get all tradition codes that have methods to show (selected + those with known methods)
		const traditionsToRender = new Set(selectedTraditions);
		for (const [tradCode] of methodsByTrad) {
			traditionsToRender.add(tradCode);
		}

		// Render grouped methods - selected traditions first, then others
		const sortedTraditions = [...traditionsToRender].sort((a, b) => {
			const aSelected = selectedTraditions.includes(a);
			const bSelected = selectedTraditions.includes(b);
			if (aSelected !== bSelected) return aSelected ? -1 : 1;
			return this._getTraditionName(a).localeCompare(this._getTraditionName(b));
		});

		for (const tradCode of sortedTraditions) {
			const methods = methodsByTrad.get(tradCode) || [];
			if (methods.length === 0) continue;

			const isSelectedTradition = selectedTraditions.includes(tradCode);
			const tradGroup = e_({outer: `
				<div class="charsheet__method-picker-trad-group ${!isSelectedTradition ? "charsheet__method-picker-trad-group--unselected" : ""}">
					<div class="charsheet__method-picker-trad-group-header">
						<span class="charsheet__method-picker-trad-group-icon">${tradIcons[tradCode] || "⚔️"}</span>
						<span class="charsheet__method-picker-trad-group-name">${this._getTraditionName(tradCode)}${!isSelectedTradition ? " (not selected)" : ""}</span>
						<span class="charsheet__method-picker-trad-group-count">${methods.length}</span>
					</div>
				</div>
			`});

			// Sort by degree then name
			methods.sort((a, b) => {
				const degA = this._getMethodDegreeFromOptFeature(a);
				const degB = this._getMethodDegreeFromOptFeature(b);
				return degA - degB || a.name.localeCompare(b.name);
			});

			for (const method of methods) {
				const key = `${method.name}|${method.source || ""}`;
				const isKnown = knownMethodNames.has(key);
				const degree = this._getMethodDegreeFromOptFeature(method);
				const cost = this._getMethodStaminaCostFromOptFeature(method);
				const activation = this._getMethodActivationTime(method);
				const isStance = this._isMethodStance(method);

				// Create hoverable method name link
				let methodNameHtml = `<span class="bold">${method.name}</span>`;
				try {
					if (this._page?.getHoverLink && method.source) {
						methodNameHtml = this._page.getHoverLink(UrlUtil.PG_COMBAT_METHODS, method.name, method.source);
					}
				} catch (e) {
					// Fall back to plain text
				}

				// Activation badge class
				const activationBadgeClass = {
					"A": "charsheet__method-badge--action",
					"BA": "charsheet__method-badge--bonus",
					"R": "charsheet__method-badge--reaction",
				};
				const actClass = activation ? activationBadgeClass[activation] : null;
				const activationLabels = {"A": "Action", "BA": "Bonus", "R": "React"};

				const methodEl = e_({outer: `
					<div class="charsheet__method-picker-item ${isKnown ? "charsheet__method-picker-item--known" : ""}">
						<div class="charsheet__method-picker-item-content">
							${isKnown ? "<span class=\"glyphicon glyphicon-ok charsheet__method-picker-item-known-icon\"></span>" : ""}
							<span class="charsheet__method-picker-item-name">${methodNameHtml}</span>
							<span class="charsheet__method-badge charsheet__method-badge--degree">${degree}${this._getOrdinalSuffix(degree)}</span>
							${actClass ? `<span class="charsheet__method-badge ${actClass}">${activationLabels[activation]}</span>` : ""}
							${cost > 0 ? `<span class="charsheet__method-badge charsheet__method-badge--ep">${cost} EP</span>` : ""}
							${isStance ? `<span class="charsheet__method-badge charsheet__method-badge--stance">Stance</span>` : ""}
						</div>
						<div class="charsheet__method-picker-item-actions">
							${isKnown
		? `<button class="charsheet__method-picker-btn charsheet__method-picker-btn--remove charsheet__method-remove" data-method-key="${key}">
									<span class="glyphicon glyphicon-minus"></span>
								</button>`
		: `<button class="charsheet__method-picker-btn charsheet__method-picker-btn--add charsheet__method-add" data-method-key="${key}">
									<span class="glyphicon glyphicon-plus"></span>
								</button>`
}
						</div>
					</div>
				`});

				// Store method data
				methodEl._methodData = method;

				// Event handlers
				methodEl.querySelector(".charsheet__method-add")?.addEventListener("click", (/** @type {*} */ e) => {
					e.stopPropagation();
					this._addCombatMethod(method);
					knownMethodNames.add(key);
					this._renderMethodList(container, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
					// Update known count badge
					document.getElementById("method-picker-known-count").textContent = knownMethodNames.size;
				});

				methodEl.querySelector(".charsheet__method-remove")?.addEventListener("click", (/** @type {*} */ e) => {
					e.stopPropagation();
					this._removeCombatMethod(method);
					knownMethodNames.delete(key);
					this._renderMethodList(container, allMethods, selectedTraditions, maxDegree, knownMethodNames, filterTrad, filterDegree, filterStatus, searchQuery);
					// Update known count badge
					document.getElementById("method-picker-known-count").textContent = knownMethodNames.size;
				});

				tradGroup.append(methodEl);
			}

			container.append(tradGroup);
		}
	}

	/**
	 * Get character's selected combat traditions
	 */
	_getCharacterTraditions () {
		const traditions = new Set();

		// Subclass-granted FIXED traditions always apply (e.g. Arcane Archer,
		// Warder) — surface them even before any method is learned so the picker
		// isn't blocked by an empty tradition list.
		const classes = this._state.getClasses?.() || [];
		for (const cls of classes) {
			const granted = CharacterSheetClassUtils.getSubclassGrantedTraditions(cls.subclass, cls.source) || [];
			for (const t of granted) {
				if (t.code && !t.choice) traditions.add(t.code);
			}
		}

		// Canonical persisted traditions.
		const stateTraditions = this._state.getCombatTraditions?.() || [];
		for (const code of stateTraditions) traditions.add(code);

		// Explicit (persisted) or granted traditions win — don't also infer from
		// known methods (preserves prior "explicit wins" behaviour).
		if (traditions.size) return Array.from(traditions);

		// Otherwise infer from known combat methods.
		const knownMethods = this._state.getFeatures().filter(f => CharacterSheetClassUtils.isCombatMethod(f));
		for (const method of knownMethods) {
			const tradCode = CharacterSheetClassUtils.getMethodTraditionCode(method);
			if (tradCode) traditions.add(tradCode);
		}

		return Array.from(traditions);
	}

	/**
	 * Save selected traditions to character settings
	 */
	_saveSelectedTraditions (traditions) {
		this._state.setCombatTraditions?.(traditions);
	}

	/**
	 * Get max method degree based on character class level
	 */
	_getCharacterMaxDegree () {
		// Look for a class with Combat Methods progression
		const classes = this._state.getClasses();
		let maxDegree = 0;

		for (const cls of classes) {
			const classData = this._page.getClasses?.().find(c => c.name === cls.name && c.source === cls.source);
			if (!classData?.optionalfeatureProgression) continue;

			const cmProg = classData.optionalfeatureProgression.find(prog =>
				prog.featureType?.some(ft => ft.startsWith("CTM:")) || prog.name?.toLowerCase().includes("combat method"),
			);
			if (!cmProg) continue;

			// Get max degree at current level
			// Degrees are typically: 1st at 1-4, 2nd at 5-8, 3rd at 9-12, 4th at 13-16, 5th at 17+
			const level = cls.level || 1;
			let degree = 1;
			if (level >= 17) degree = 5;
			else if (level >= 13) degree = 4;
			else if (level >= 9) degree = 3;
			else if (level >= 5) degree = 2;

			maxDegree = Math.max(maxDegree, degree);
		}

		return maxDegree || 1; // Default to at least 1st degree
	}

	/**
	 * Add a combat method to the character
	 */
	_addCombatMethod (method) {
		const featureData = {
			name: method.name,
			source: method.source,
			featureType: "Optional Feature",
			optionalFeatureTypes: method.featureType,
			description: method.entries ? Renderer.get().render({entries: method.entries}) : "",
			entries: method.entries,
		};
		// Persist the structured combat-method markers from the catalog entity so the
		// learned method stays ATTRIBUTED (tradition/degree/stamina/action) through a
		// save -> reload. Without these the generic CTM optionalFeatureTypes carry no
		// tradition letter, so getMethodTraditionCode returns null and the method is
		// un-attributed forever. The `method` arg IS the catalog combatMethod entity, so
		// it carries these fields; copy each only when present (never write undefined).
		featureData._entityType = "combatMethod";
		if (method.tradition !== undefined) featureData.tradition = method.tradition;
		if (method.degree !== undefined) featureData.degree = method.degree;
		if (method.staminaCost !== undefined) featureData.staminaCost = method.staminaCost;
		if (method.actionType !== undefined) featureData.actionType = method.actionType;
		this._state.addFeature(featureData);
		// Persist immediately so the change survives regardless of how the picker
		// modal is closed (X / click-outside / ESC don't trigger the Done save).
		this._page?.saveCharacter?.();
		JqueryUtil.doToast({type: "success", content: `Learned ${method.name}!`});
	}

	/**
	 * Remove a combat method from the character
	 */
	_removeCombatMethod (method) {
		this._state.removeFeature(method.name, method.source);
		// Also strip the method from the level-history optional-feature snapshots so the
		// load-time replay (_reapplyHistoryOptionalFeatures) does not resurrect it on the
		// next refresh. Without this, removing a method that was LEARNED at a level (its
		// snapshot lives in levelHistory) survives in-memory but reappears after reload.
		this._state.removeOptionalFeatureFromHistory?.(method.name, method.source);
		// Persist immediately so the removal survives regardless of how the picker
		// modal is closed (X / click-outside / ESC don't trigger the Done save).
		this._page?.saveCharacter?.();
		JqueryUtil.doToast({type: "info", content: `Removed ${method.name}.`});
	}

	/**
	 * Get method tradition code from optional feature
	 */
	_getMethodTraditionFromOptFeature (method) {
		return CharacterSheetClassUtils.getMethodTraditionCode(method) || "Unknown";
	}

	_getMethodDegreeFromOptFeature (method) {
		return CharacterSheetClassUtils.getMethodDegree(method);
	}

	_getMethodStaminaCostFromOptFeature (method) {
		return CharacterSheetClassUtils.getMethodStaminaCost(method);
	}

	_getMethodActivationTime (method) {
		const actionType = CharacterSheetClassUtils.getMethodActionType(method);
		if (!actionType) return null;
		const lower = actionType.toLowerCase();
		if (lower.includes("free")) return null;
		if (lower.includes("reaction")) return "R";
		if (lower.includes("bonus")) return "BA";
		if (lower.includes("action")) return "A";
		return null;
	}

	_getMethodDegree (feature) {
		return CharacterSheetClassUtils.getMethodDegree(feature);
	}

	_getMethodTradition (feature) {
		return CharacterSheetClassUtils.getMethodTraditionCode(feature) || "Unknown";
	}

	_getTraditionName (tradCode) {
		return CharacterSheetClassUtils.getTraditionName(tradCode);
	}

	_getOrdinalSuffix (n) {
		const s = ["th", "st", "nd", "rd"];
		const v = n % 100;
		return s[(v - 20) % 10] || s[v] || s[0];
	}
	// #endregion

	// #region Metamagic Dashboard

	renderCombatMetamagic () {
		CharacterSheetCombat.renderMetamagicDashboard(this._state, this._page, "#charsheet-combat-metamagic", "#charsheet-combat-metamagic-section", "#charsheet-combat-metamagic-sp", {isSorceryPointEditable: true});
	}

	static _getMetamagicDashboardTargets () {
		// All three hosts are editable: the dashboard's Tune/Detune actions spend
		// sorcery points wherever they render, so the SP badge must be editable
		// everywhere too. (Overview previously omitted this on the refresh path,
		// so the badge silently changed behaviour after any re-render.)
		return [
			{containerSel: "#charsheet-overview-metamagic", sectionSel: "#charsheet-overview-metamagic-section", spBadgeSel: "#charsheet-overview-metamagic-sp", opts: {isSorceryPointEditable: true}},
			{containerSel: "#charsheet-combat-metamagic", sectionSel: "#charsheet-combat-metamagic-section", spBadgeSel: "#charsheet-combat-metamagic-sp", opts: {isSorceryPointEditable: true}},
			{containerSel: "#charsheet-spells-metamagic", sectionSel: "#charsheet-spells-metamagic-section", spBadgeSel: "#charsheet-spells-metamagic-sp", opts: {isSorceryPointEditable: true}},
		];
	}

	static _refreshMetamagicDashboards (state, page) {
		for (const target of CharacterSheetCombat._getMetamagicDashboardTargets()) {
			CharacterSheetCombat.renderMetamagicDashboard(state, page, target.containerSel, target.sectionSel, target.spBadgeSel, target.opts);
		}
	}

	static _refreshMetamagicRelatedUi (state, page) {
		CharacterSheetCombat._refreshMetamagicDashboards(state, page);
		if (typeof page._renderResources === "function") page._renderResources();
		if (page._spells && typeof page._spells._renderSpellList === "function") page._spells._renderSpellList();
		if (page._combat && typeof page._combat.renderCombatSpells === "function") page._combat.renderCombatSpells();
	}

	static _getMetamagicHoverLink (page, meta) {
		if (!meta?.name || typeof page?.getHoverLink !== "function") return meta?.name || "";

		try {
			const optFeature = CharacterSheetCombat._getMetamagicOptionalFeature(page, meta);
			return page.getHoverLink(globalThis.UrlUtil?.PG_OPT_FEATURES || "optionalfeatures.html", optFeature.name, optFeature.source, null, meta.name);
		} catch (e) {
			return meta.name;
		}
	}

	static _getMetamagicOptionalFeature (page, meta) {
		const fallbackSource = meta.source || "TGTT";
		const typeSuffix = meta.type === "passive" ? "Passive" : meta.type === "active" ? "Active" : null;
		const tgttName = typeSuffix ? `${meta.name} (${typeSuffix})` : meta.name;
		const allOptFeatures = page?.getOptionalFeatures?.() || page?._optionalFeaturesData || [];

		const exactTgtt = allOptFeatures.find(it => it.name === tgttName && (it.source || "").toUpperCase() === "TGTT");
		if (exactTgtt) return {name: exactTgtt.name, source: exactTgtt.source};

		const exactSource = allOptFeatures.find(it => it.name === tgttName && (!fallbackSource || (it.source || "").toUpperCase() === fallbackSource.toUpperCase()));
		if (exactSource) return {name: exactSource.name, source: exactSource.source};

		if (typeSuffix) return {name: tgttName, source: "TGTT"};

		const source = typeof page?.resolveOptionalFeatureSource === "function"
			? page.resolveOptionalFeatureSource(meta.name, [meta.source, "TGTT", globalThis.Parser?.SRC_XPHB, globalThis.Parser?.SRC_PHB])
			: fallbackSource;
		return {name: meta.name, source};
	}

	static renderMetamagicDashboard (state, page, containerSel, sectionSel, spBadgeSel, opts = {}) {
		const container = document.querySelector(containerSel);
		const section = document.querySelector(sectionSel);
		const spBadge = document.querySelector(spBadgeSel);
		if (!container || !section) return;

		const calc = state.getFeatureCalculations();
		if (!calc.hasMetamagic) {
			section.style.display = "none";
			return;
		}

		const knownKeys = new Set(state.getKnownMetamagicKeys?.() || []);
		if (!knownKeys.size) {
			section.style.display = "none";
			return;
		}

		section.style.display = "";
		container.innerHTML = "";
		// The Container-Adaptive Rule: this one code path renders on Overview
		// (~265px), Combat (~510px) and Spells, so the row layout must key off the
		// container's width rather than the host tab. See css `@container cs-panel`.
		container.classList?.add("cs-adaptive-panel");

		const sp = state.getSorceryPoints();

		// Update SP badge
		if (spBadge) {
			spBadge.textContent = `${sp.current}/${sp.max}`;
		}

		const passiveMetamagics = (state.getPassiveMetamagics?.() || [])
			.filter(meta => knownKeys.has(meta.key));
		const activeMetamagics = (state.getActiveMetamagics?.() || [])
			.filter(meta => knownKeys.has(meta.key));

		// Returns the compact cost caption plus a plain-language gloss (tooltip)
		// so first-time sorcerers can decode "SP" / "½ level SP" without leaving
		// the sheet. "SP" = Sorcery Points.
		const renderCost = (cost) => {
			if (cost === "level") return {text: "spell level SP", title: "Costs Sorcery Points equal to the spell's level"};
			if (cost === "halfLevel") return {text: "½ level SP", title: "Costs half your sorcerer level (rounded down) in Sorcery Points"};
			return {text: `${cost} SP`, title: `Costs ${cost} Sorcery Point${cost === 1 ? "" : "s"}`};
		};

		// SP summary row
		const spRow = e_({outer: `
			<div class="charsheet__mm-sp-summary">
				<div class="charsheet__mm-sp-current">
					<span class="charsheet__mm-sp-label">Sorcery Points Available</span>
					${opts.isSorceryPointEditable ? `<button class="cs-combat-btn charsheet__mm-sp-adjust-btn" data-sp-delta="-1" title="Decrease sorcery points" aria-label="Decrease sorcery points" ${sp.current <= 0 ? "disabled" : ""}>−</button>` : ""}
					<span class="charsheet__mm-sp-value">${sp.current}</span>
					<span class="charsheet__mm-sp-max">/ ${sp.max}</span>
					${opts.isSorceryPointEditable ? `<button class="cs-combat-btn charsheet__mm-sp-adjust-btn" data-sp-delta="1" title="Increase sorcery points" aria-label="Increase sorcery points" ${sp.current >= sp.max ? "disabled" : ""}>+</button>` : ""}
				</div>
			</div>
		`});
		container.append(spRow);

		// First-run gloss: the Tune/Detune system is TGTT-specific, so teach it once
		// in plain language rather than assuming the vocabulary. Passive-only.
		if (passiveMetamagics.length) {
			container.append(e_({outer: `<p class="charsheet__mm-intro">Tune a passive metamagic to keep it active for the shown Sorcery Point cost; Detune it to free those points.</p>`}));
		}

		container.querySelectorAll(".charsheet__mm-sp-adjust-btn").forEach((btn) => {
			btn.addEventListener("click", () => {
				const currentSp = state.getSorceryPoints();
				const delta = Number(btn.dataset.spDelta) || 0;
				const nextCurrent = Math.max(0, Math.min(currentSp.max, currentSp.current + delta));
				if (nextCurrent === currentSp.current) return;

				state.setSorceryPoints({current: nextCurrent, max: currentSp.max});
				page.saveCharacter?.();
				CharacterSheetCombat._refreshMetamagicRelatedUi(state, page);
			});
		});

		// Tuned passives section
		const tunedPassives = passiveMetamagics.filter(m => m.tuned);
		const untunedPassives = passiveMetamagics.filter(m => !m.tuned);

		if (tunedPassives.length) {
			const tunedHeader = e_({outer: `<div class="charsheet__mm-group-label">Tuned Passives</div>`});
			container.append(tunedHeader);

			for (const meta of tunedPassives) {
				const cost = renderCost(meta.cost);
				const nameHtml = CharacterSheetCombat._getMetamagicHoverLink(page, {...meta, type: meta.type || "passive"});
				const row = e_({outer: `
					<div class="charsheet__mm-row charsheet__mm-row--tuned">
						<span class="charsheet__mm-indicator charsheet__mm-indicator--active">●</span>
						<div class="charsheet__mm-info">
							<span class="charsheet__mm-name">${nameHtml}</span>
							<span class="charsheet__mm-cost" title="${cost.title}">${cost.text}</span>
						</div>
						<span class="charsheet__mm-desc">${meta.description}</span>
						<button class="cs-combat-btn cs-combat-btn--danger charsheet__mm-tune-btn" data-metamagic-key="${meta.key}" aria-label="Detune ${meta.name}" title="Stop maintaining this passive metamagic and free its Sorcery Points">${csCombatIcon("reset")}<span>Detune</span></button>
					</div>
				`});
				container.append(row);
			}
		}

		// Available passives section
		if (untunedPassives.length) {
			const untunedHeader = e_({outer: `<div class="charsheet__mm-group-label">Available Passives</div>`});
			container.append(untunedHeader);

			for (const meta of untunedPassives) {
				const cost = renderCost(meta.cost);
				const canAfford = typeof meta.cost === "number" && sp.max >= meta.cost && sp.current >= meta.cost;
				const nameHtml = CharacterSheetCombat._getMetamagicHoverLink(page, {...meta, type: meta.type || "passive"});
				const row = e_({outer: `
					<div class="charsheet__mm-row charsheet__mm-row--available">
						<span class="charsheet__mm-indicator">○</span>
						<div class="charsheet__mm-info">
							<span class="charsheet__mm-name">${nameHtml}</span>
							<span class="charsheet__mm-cost" title="${cost.title}">${cost.text}</span>
						</div>
						<span class="charsheet__mm-desc">${meta.description}</span>
						<button class="cs-combat-btn cs-combat-btn--spend charsheet__mm-tune-btn" data-metamagic-key="${meta.key}" aria-label="Tune ${meta.name}" ${!canAfford ? `disabled title="Not enough Sorcery Points to tune this metamagic"` : `title="Spend Sorcery Points to keep this passive metamagic active"`}>${csCombatIcon("check")}<span>Tune</span></button>
					</div>
				`});
				container.append(row);
			}
		}

		// Active metamagics section (info-only)
		if (activeMetamagics.length) {
			const activeHeader = e_({outer: `<div class="charsheet__mm-group-label">Active <span class="charsheet__mm-group-note">(at cast time)</span></div>`});
			container.append(activeHeader);

			for (const meta of activeMetamagics) {
				const cost = renderCost(meta.cost);
				const nameHtml = CharacterSheetCombat._getMetamagicHoverLink(page, {...meta, type: meta.type || "active"});
				const row = e_({outer: `
					<div class="charsheet__mm-row charsheet__mm-row--active-info">
						<span class="charsheet__mm-indicator charsheet__mm-indicator--cast">◆</span>
						<div class="charsheet__mm-info">
							<span class="charsheet__mm-name">${nameHtml}</span>
							<span class="charsheet__mm-cost" title="${cost.title}">${cost.text}</span>
						</div>
						<span class="charsheet__mm-desc">${meta.description}</span>
					</div>
				`});
				container.append(row);
			}
		}

		// Bind tune/detune buttons
		container.querySelectorAll(".charsheet__mm-tune-btn").forEach((btn) => {
			btn.addEventListener("click", () => {
				const key = btn.dataset.metamagicKey;
				if (state.isMetamagicTuned?.(key)) {
					state.detuneMetamagic(key);
				} else {
					if (!state.tuneMetamagic(key)) {
						JqueryUtil.doToast({type: "warning", content: "Not enough sorcery points to tune this metamagic."});
						return;
					}
				}
				page.saveCharacter?.();
				CharacterSheetCombat._refreshMetamagicRelatedUi(state, page);
			});
		});
	}

	// #endregion
}

globalThis.CharacterSheetCombat = CharacterSheetCombat;

// The shell primitives are exported so surfaces that live OUTSIDE this file (the Ioun Stone
// manager is the first) compose the same a11y-bearing markup instead of re-authoring it. Per
// the Phase-B note above, hand-rolling these contracts per surface is the single riskiest
// duplication in the sheet — one missing `aria-pressed` and a whole surface goes silent.
export {
	CharacterSheetCombat,
	csCombatIcon,
	csCombatSection,
	csCombatStateToggle,
	csCombatStatusStrip,
	csCombatPoolCaption,
};
