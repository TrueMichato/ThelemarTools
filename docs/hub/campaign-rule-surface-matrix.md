# Campaign rule-by-surface authority matrix (D0)

> **Status:** D0 research record for the rule-authority programme (game-day backlog row D0-D5). It describes
> code, not intent, and changes no behavior.
> **Last verified:** 2026-11-27 against base `15027ab1df73cdfe9907d6a69325c36432cd7209`
> **D1 update (2026-11-27):** the [production reachability](#production-reachability) section and the
> [D1 status](#d1-status) table were added. Line numbers in the body still refer to the D0 base. D1 changes
> are described in the status table.
> **D4 update:** exhaustion semantics moved to the shared `js/rules/rules-exhaustion.js`; see the D4 rows of the
> status table and the D4 block of the [exhaustion section](#rulesexhaustionsystem--advisory). D0-F1, F2, F3 and
> F5 are resolved; F9, F10 and F11 stay open.
> **D0-F4 gate update:** every TGTT master and sub-rule gate on the Sheet, the Party Tracker and the Hub explanation
> now goes through the shared helpers in `js/hub/hub-campaign-rules.js`: a missing master counts as on, and a missing
> sub-rule key takes its `TGTT_SUBRULE_MISSING_DEFAULTS` entry. See the [gating table](#tgtt-gating-per-surface) and
> the D0-F4 rows of the status table.

This record lists every entry in `CAMPAIGN_RULES_CATALOG` (`js/hub/hub-campaign-rules.js`). For each one it shows
where the rule is configured, calculated, mutated and rolled, and what the Hub actually enforces. Line numbers are
at the base SHA above. The accepted policy contract is [ADR 0015](adr/0015-campaign-rules-policy.md); the current
boundary summary is [Campaign rule enforcement](campaign-rule-enforcement.md).

## Vocabulary

Authority is recorded as four separate kinds. Having one kind does not imply the others.

| Authority | Meaning |
|---|---|
| **Policy** | The server stores an immutable rules version, and the shared evaluator decides the effective setting. |
| **Calculation** | Some code computes the rule's numbers (carry, jump, penalty, bonus). |
| **Mutation** | The server checks the rule when a write changes state the rule governs. |
| **Roll** | The server rolls the dice, or checks a roll. |

**Enforced** means the server rejects a write that breaks the rule. **Advisory** means the campaign value is
overlaid in the browser for calculations, but no server write checks it. **Unavailable** means that surface has no
code path at all. A DM selecting a rule, or a browser overlay, is never enforcement.

## Summary

Surfaces: **Sheet** = Character Sheet (`js/charactersheet/`), **PT** = DM Screen Party Tracker
(`js/dmscreen/partytracker/`), **JT** = Journey Tracker (`js/dmscreen/dmscreen-journeytracker.js`), **BFF** = Hub
server (`server/src/`).

| Rule | Policy | Calculated on | Mutation checked by BFF | Rolled | Hub status |
|---|---|---|---|---|---|
| `tgtt.enabled` | Yes (schema v2; v1 via adapter) | Sheet, PT (as a gate) | No | Gate only | Advisory |
| `rules.exhaustion.system` | Yes | Sheet, PT, PDF (shared `js/rules/rules-exhaustion.js`, D4); BFF `exhaustion.adjust` clamps with it under the overlaid settings; the projection stores a raw level | No | Client d20 penalty (Sheet roller, PT DC calculator) | Advisory |
| `tgtt.carry-weight` | Yes | Sheet; BFF via `CharacterSheetState` for the carry projection; PT shows the server summary for linked characters | Yes (carry basis fence) | None | Enforced |
| `tgtt.encumbrance-tiers` | Yes | Same as carry | Yes (carry basis fence) | None | Enforced |
| `tgtt.jumping` | Yes | Sheet, PDF, PT (three separate formulas); not on BFF | No | None | Advisory |
| `tgtt.linguistics-bonus` | Yes | Sheet, PT (separate formulas); BFF projection uses the campaign overlay (D3) | No | Client skill roll | Advisory |
| `tgtt.critical-rolls` | Yes | Sheet roller, PT DC calculator (shared `js/rules/rules-critical-rolls.js`) | No | Client RNG only | Advisory |
| `content.sources.allowed` | Yes (v2 only) | Shared content policy | Yes | n/a | Enforced |
| `content.species.allowed` | Yes (v2 only) | Shared content policy | Yes | n/a | Enforced |
| `content.editions.allowed` | Yes (v2 only) | Shared content policy | Yes | n/a | Enforced |

The JT uses none of these rules. It is system-neutral and computes its own skill bonus
(`js/dmscreen/dmscreen-journeytracker-consts.js:746-758`) and its own raw nat-20/nat-1 classification (`:556-568`).

## Production reachability

"Hub status" in the summary table describes what the code **implements**. What a production campaign can reach
depends on server configuration, specifically `HUB_CAMPAIGN_RULES_POLICY_ENABLED`. At the D0/D1 base the Compose
file did not pass it, and the coordinator verified on the live host that it was unset. With the switch off:

- `isCampaignRulesPolicyEnabled` is `false` (`server/src/index.js:91` at the D0 base).
- The server does not advertise `campaign.rules_policy.v1` (`server/src/app.js:764` at the D0 base).
- The schema-v2 policy catalog and publication routes are not registered (`server/src/app.js:2702` at the D0 base).

> **r14 update (2026-11-28):** r14's `compose.hub.yml` passes `HUB_CAMPAIGN_RULES_POLICY_ENABLED` to the BFF with
> a default of `false`, so deploying r14 alone leaves the switch off. Production enablement is a separate, approved
> operator step: the exact line `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true` in the host's `.env.hub`, applied by a
> `release.sh` deploy ([operations](operations.md#campaign-rules-policy-switch)). This record does not claim that
> production has it enabled. Verify the enabled state on the host (`/api/meta` lists `campaign.rules_policy.v1`).
> Once it is on, the "Implemented status" column applies to campaigns that publish a schema-v2 policy, and the
> column below applies only to campaigns still on schema-v1 rules.

The effects while the switch is off:

- Campaign owners can create and activate only **schema-v1 (legacy) rules versions**, through the legacy form or
  API. Browsers apply these as a legacy overlay with no compatibility check.
- **No rule is server-enforced.** The carry/encumbrance fence runs only for schema-v2 rules
  versions (`assertCampaignRuleWriteFence`, `server/src/campaign-rule-authority.js:34`). Content rules exist only
  in schema v2.

| Rule | Implemented status | Reachable with the switch off |
|---|---|---|
| `tgtt.enabled` | Advisory | Advisory (legacy v1 overlay) |
| `rules.exhaustion.system` | Advisory | Advisory (legacy v1 overlay; a `thelemar` value with TGTT off is inert and plays as 2024 since D4, see D0-F1) |
| `tgtt.carry-weight`, `tgtt.encumbrance-tiers` | Enforced (v2 fence) | **Advisory only**: no v2 version can be published, so the fence never runs |
| `tgtt.jumping`, `tgtt.linguistics-bonus`, `tgtt.critical-rolls` | Advisory | Advisory (legacy v1 overlay) |
| `content.*` | Enforced (v2 only) | **Unavailable**: no schema-v1 equivalent |

Per surface: while the switch is off, the Sheet, PT and DM hub controller consume the v1 overlay. The schema-v2 policy
editor, strict compatibility validation at publication, rollback of v2 versions and the BFF carry fence are
implemented and tested, but they are not reachable until the capability is enabled.

## How settings are configured and overlaid

**Catalog.** `DEFAULT_CAMPAIGN_SETTINGS` has seven keys (`js/hub/hub-campaign-rules.js:14-22`): `enableTgtt`,
`exhaustionRules`, `thelemar_carryWeight`, `thelemar_encumbranceTiers`, `thelemar_jumping`,
`thelemar_linguisticsBonus`, `thelemar_criticalRolls`. `ENFORCED_RULE_IDS` holds the three content rules plus carry
and encumbrance (`:43-47`). Surface status per class:

- enforced TGTT rules (`:54-63`): `characterWrite` implemented; builder pickers planned;
- advisory subrules (`:65-74`): `characterWrite` planned (implemented since D0-F9, see below);
- the master switch (`:76-85`): all surfaces implemented except `characterWrite` (implemented since D0-F9);
- content rules (`:87-96`): all implemented.

**Hub campaign page.** The schema-v2 policy editor (`js/hub/hub-rules-policy-manager.js`) publishes through
`POST .../rules-policy` (`server/src/app.js:2737`) inside the capability block (`:2702`). When the capability is
off, the page shows the legacy form instead (`js/hub/hub-page.js:2930-2960`). That form posts all seven keys to
the legacy route and activates them (`:4852-4890`). The legacy routes (`server/src/app.js:2655`, `:2682`) sit
outside the capability block.

**Evaluator.** `evaluateCampaignRules` (`js/hub/hub-campaign-rule-evaluator.js:230`):

- Campaign values replace personal values for every catalog key.
- When the effective `enableTgtt` is `false`, the five `thelemar_*` keys are forced to `false` (`:333-341`).
  `exhaustionRules` is not forced.
- `getCampaignSettingsOverlayFromRulesVersion` (`:375-425`) returns the overlay only for a closed, matching
  decision, or for a schema-v1 version without a decision.

**Character Sheet.**

- `_applyHubContext` (`js/charactersheet/charactersheet.js:1003-1010`) gets the overlay. It throws "Campaign rules
  are incompatible." when a rules version exists but no overlay can be built (`:1005`).
- `CharacterSheetState.setCampaignSettingsOverlay` (`js/charactersheet/charactersheet-state.js:37923`) writes the
  values into `_data.settings` and remembers the personal values.
- `setSetting` refuses overlaid keys (`:37954`). `toJson` restores the personal values (`:5477-5483`).
- Personal settings live in the Sheet settings modal: exhaustion select (`charactersheet.js:21397-21407`), master
  toggle (`:21826`), jumping (`:21876`), linguistics (`:21883`) and crits (`:21904`). Turning the personal master
  toggle off also sets personal exhaustion to `2024` (`:21826-21851`). The campaign evaluator does not.

**Party Tracker.**

- `_getEffectiveSettings` (`js/dmscreen/partytracker/dmscreen-partytracker.js:81-84`) returns
  `{..._localSettings, ...overlay}`, or the `_localSettings` object itself when there is no overlay.
- `setHubCampaignContext` (`:86-90`) pushes the result to each character.
- Only `_localSettings` is serialized (`:609`).
- The settings modal (`:523-560`) disables its controls only when `ruleDecision.status === "compliant"` (`:525`).
  It renders the sub-toggles and the exhaustion select only when `enableTgtt` is truthy (`:537`). Exhaustion
  options are `thelemar`, `2024` and `standard` (`:556-559`).
- Workspace defaults: `enableTgtt` is `false`, the five subrules are `true`, and `exhaustionRules` is `thelemar`
  (`dmscreen-partytracker-serial.js:241-247`).

**DM hub controller.** The controller clears the context only when `ruleDecision.blocking` is true
(`js/dmscreen/dmscreen-hub-controller.js:571`). Otherwise it installs the context on the Board (`:580`).

### TGTT gating per surface

**Since D0-F4 (gate).** One rule, defined once in `js/hub/hub-campaign-rules.js`:

- **Master.** `isTgttMasterEnabled(settings, {isMissingMasterOn: true})`. A missing master (`enableTgtt`
  `undefined` or `null`) counts as **on** on every surface; any other value is read with `!!`.
- **Sub-rules.** `isTgttSubruleEffective(settings, key, {isMissingMasterOn: true})` = master on **and**
  `getTgttSubruleSetting(settings, key)`. A missing sub-rule key takes its entry in the frozen
  `TGTT_SUBRULE_MISSING_DEFAULTS` table:

| Sub-rule | Missing key plays as | Why |
|---|---|---|
| `thelemar_carryWeight` | off | opt-in; what the Sheet has always played |
| `thelemar_encumbranceTiers` | **on** | opt-out house tiers (only an explicit `false` turns them off) |
| `thelemar_jumping` | off | opt-in |
| `thelemar_linguisticsBonus` | off | opt-in (as D3) |
| `thelemar_criticalRolls` | off | opt-in (as D5) |

These are **gate** defaults: what a settings object that *lacks* a key plays as. They are distinct from the
**new-object** defaults, which write every key explicitly and are unchanged: the catalog `DEFAULT_CAMPAIGN_SETTINGS`
(all five sub-rules `true`), new Sheet characters (`true`), and new Party Tracker workspaces (`deserializeSettings`:
`enableTgtt: false`, sub-rules `true`). Persisted Sheet saves are backfilled with `enableTgtt: true` on load, PT
workspaces always deserialize an explicit `enableTgtt`, and campaign overlays carry all seven keys explicitly.

| Surface | Gate |
|---|---|
| Sheet state (`CharacterSheetState.isTgttMasterEnabled()`, `isTgttSubruleEffective(key)`) and everything routed through it: carry rule and tiers, jump (Sheet and PDF), Linguistics, critical rolls, exhaustion, natural-weapon finesse, Ioun bond, invocation filtering, linguistics cache | shared helper |
| Sheet builder, level-up, quick build, features (Divine Favor, feat optional features), class utils, inventory (gemstone empowerment), play mode (combat methods, stamina), controller "all Thelemar" checkbox | `isTgttMasterEnabled(settings, {isMissingMasterOn: true})` on the settings they already read, or the state method |
| Sheet settings modal and play-mode settings drawer | `getSheetRuleSettingsModel()`: master via the helper, sub-toggles via `getTgttSubruleSetting` (configured value); the drawer now also disables campaign-managed toggles |
| PT character: carry rule, encumbrance tiers, jump, Linguistics, combat-method DC, stamina, exhaustion, TGTT entity preference | shared helper |
| PT DC calculator: "Vs Combat DC" option, TGTT skills, critical rolls | shared helper |
| PT root: `enableTgtt` callbacks to characters and the DC calculator, settings-modal model and checkboxes | shared helper |
| Hub explanation (`getRowState`) | `isTgttMasterEnabled(effective, {isMissingMasterOn: true})` |
| Campaign evaluator (`hub-campaign-rule-evaluator.js`) | unchanged; it always emits explicit booleans |

Parity: `test/jest/rules/TgttGateParity.test.js` brute-forces master and each sub-key over missing / `true` /
`false` (729 settings), personally and beneath four campaign overlays, across the helper, the Sheet state and
settings model, and the PT character, DC calculator and settings modal, against an independent table. A source
scan fails if any other file reads `enableTgtt` or a gated `thelemar_*` key directly.

The D0 record of this table (before D0-F4): the Sheet used `enableTgtt !== false && sub`; the PT jump and carry
used truthy `enableTgtt && sub` (missing = off); the PT Linguistics, critical rolls and exhaustion already used the
shared helper with a missing master on.

## Per-rule detail

### `tgtt.enabled` — Advisory

- **Configured:** catalog `:181`. Details text says downstream choice enforcement is not included (`:187`).
- **Calculated:** acts only as a gate (table above). Builder, Level Up, Quick Build, Respec and content-filter
  surfaces are marked implemented (`:76-85`). On these surfaces the campaign value hides TGTT choices in the
  browser.
- **Mutated:** no server check. `characterWrite` is planned (`:83`). A character write may carry any personal
  `enableTgtt`; the overlay is restored to personal values before save. **Since D0-F9:** a campaign write that
  changes the stored `enableTgtt` must name the active rules version (see
  [D0-F9 governed-write fence](#d0-f9-governed-write-fence)); the value itself is the player's personal setting
  and is not compared with the campaign value.
- **Rolled:** none directly.
- **Evidence:** `HubCampaignRuleEvaluator` "makes TGTT subrules inert when the campaign master toggle is off";
  `PartyTrackerCampaignRules` "uses the schema-v2 decision and makes TGTT subrules inert with the master off".

### `rules.exhaustion.system` — Advisory

**Since D4.** `js/rules/rules-exhaustion.js` is the only definition. The Sheet state (so also the Hub projection,
which runs it), the Sheet controller, PDF, play-mode and settings model, the PT character and DC calculator, and
the explanation layer all read it. The settings argument is the already-overlaid settings object.

| | `2014` | `2024` (XPHB) | `thelemar` (TGTT) |
|---|---|---|---|
| Effective when | always | always; also the fallback for `thelemar` with the master off, and for a missing or unknown value | TGTT master on (a missing master counts as on) |
| Death level (`getExhaustionMaxLevel`) | 6 | 6 | 10 |
| d20 Tests (`getExhaustionD20Penalty`) | 0 (tiers not modelled; D0-F11) | 2 × level | level |
| Own save DCs (`getExhaustionDcPenalty`) | 0 | 0 | level |
| Speed (`getExhaustionSpeedPenalty`) | 0 (halving is display-only; D0-F11) | 5 ft × level | 0 |

- Penalties are non-negative magnitudes. The PT getters keep their signed form by negating them.
- `clampExhaustionLevel(level, settings)` returns an integer in `[0, max]`; non-numeric input reads as 0.
  Sheet `setExhaustion`/`addExhaustion` and the PT `setExhaustionLevel` (level input) use it. A stored level is
  never rewritten when the cap drops (Thelemar 8, then TGTT off): it is read as the cap, so the creature counts as
  dead until the level changes.
- Vocabulary: `2014`, `2024`, `thelemar`. Legacy `standard` (old PT workspaces) and `classic` (old PDF default)
  read as `2014` through `normalizeExhaustionRulesSetting`. A missing or unknown value reads as `2024`
  (`DEFAULT_EXHAUSTION_SYSTEM`): Sheet saves without the key have always played 2024. New characters, new PT
  workspaces and the catalog still write `thelemar` explicitly.
- The PT DC calculator subtracts the d20 penalty from skill and save rolls, as the Sheet roller does. Projected
  save and skill modifiers stay unadjusted (the Sheet applies exhaustion at roll time).
- The explanation row for a configured `thelemar` with TGTT off is `inert`, with effective `2024`. The evaluator
  output, `CAMPAIGN_RULE_EVALUATOR_VERSION` and the carry settings digest (which omits `exhaustionRules`) are
  unchanged.
- The BFF `exhaustion.adjust` counter (ADR 0023) clamps with `clampExhaustionLevel` under the character's
  effective settings — its own settings with this overlay written over them (`getCharacterEffectiveSettings`,
  `server/src/carry-basis.js`) — in both stores. A stored level above the cap is read as the cap; a stored level
  that is not a non-negative integer is `409 OPERATION_STATE_INVALID`. Evidence: `HubCounterPackOperations` and
  the Memory/PostgreSQL parity in `HubCounterPackOperationsPostgres`.
- Parity: `test/jest/dmscreen/ExhaustionCrossSurfaceParity.test.js` checks every system value (including legacy,
  missing and unknown) × master (on, off, missing) × level 0-12 across the module, the Sheet (personal and
  overlay), the PT (character and DC calculator), the server projection's overlaid state and the explanation.
  `test/jest/rules/RulesExhaustion.test.js` covers the module.

The rest of this section is the D0 record (pre-D4 line numbers and behaviour).

- **Configured:** catalog `:196-227`, values `2014`/`2024`/`thelemar`. `thelemar` requires `tgtt.enabled = true`
  (`:217-226`), but that check runs only for strict schema-v2 publication (see D0-F1).
- **Calculated on the Sheet (`charactersheet-state.js`):**
  - maximum level is 10 for `thelemar`, else 6 (`:37902`); `isDead` uses it (`:10965-10968`);
  - d20 penalty is 2×level for `2024`, level for `thelemar`, 0 for `2014` (`:38013-38019`); applied at `:12585`,
    `:12713`, `:12795`, `:12948`, `:12993`, `:13080`;
  - DC penalty is level for `thelemar` only (`:37997`); applied at `:15100` and in feature DCs from `:19330`;
  - speed penalty is 5×level for `2024` (`:38029`); 2014 halving and zero speed are display-only
    (`charactersheet.js:7697-7706`).
  - The controller has its own copy of the DC penalty with default `2024` (`charactersheet.js:17886-17888`).
  - The PDF defaults to `classic` and uses max 10 for `thelemar` (`charactersheet-pdf.js:233-234`).
- **Calculated on the PT (`dmscreen-partytracker-character.js`):**
  - d20 penalty is −level for both `thelemar` and `2024` (`:201-207`), but nothing calls it;
  - DC penalty is −level for `thelemar` (`:209-215`), used by the combat-method DC (`:193`);
  - speed penalty is −5×level for `2024` (`:217-223`), used at `:557`;
  - maximum level is 10 or 6 (`:225-228`); the level input is clamped to it (`:426-429`);
  - every exhaustion function defaults to `thelemar`.
- **Calculated on the BFF:** the projection stores a raw level, 0-10 regardless of system, or a free label up to
  40 characters (`server/src/character-projection.js:45`, `:296-297`, `:468-470`). Since the r18 integration the
  projected speed is derived through the Sheet's `getSpeedByType` (`server/src/character-derived-stats.js`), so it
  carries the effective system's exhaustion speed penalty; projected saves and skills stay unadjusted.
- **Mutated:** the Sheet changes the level with `setExhaustion`/`addExhaustion` (`charactersheet-state.js:37907`,
  `:37912`). No server write checks the level or the system. **Since D0-F9:** a campaign write that changes the
  level or the stored `exhaustionRules` must name the active rules version. The level is not range-checked on the
  server (see [D0-F9 governed-write fence](#d0-f9-governed-write-fence) for why).
- **Rolled:** client-side d20 penalties only.
- **Evidence:** `CharacterSheetExhaustion` (55 tests) and `CharacterSheetExhaustionBreakdown` (14) cover Sheet
  math with personal settings. `PartyTrackerCampaignRules` "layers campaign rules for calculations without
  persisting them into the workspace" switches the overlay between `2024` and `2014`. No test compares Sheet and
  PT exhaustion.

### `tgtt.carry-weight` and `tgtt.encumbrance-tiers` — Enforced

- **Configured:** catalog `:229`, `:244`. Encumbrance tiers require carry weight (`:257`).
- **Calculated:**
  - The Sheet uses `CharacterSheetState`.
  - The BFF builds the carry projection by re-applying the campaign overlay and reusing the same state code
    (`server/src/character-projection.js:274-294`; `HubCarryFreshness` "the campaign overlay is re-applied so the
    digest matches the sheet's effective settings").
  - For Hub-linked characters the PT shows the server carry summary (`dmscreen-partytracker.js:313-336`). For
    local rows it uses its own capacity code (`dmscreen-partytracker-character.js:91-157`).
- **Mutated:**
  - `assertCampaignRuleWriteFence` (`server/src/campaign-rule-authority.js:33-45`) rejects a schema-v2 write that
    carries a `carry` block with a stale or missing campaign basis.
  - Memory calls it at `server/src/memory-hub-store.js:2600` and `:2768`; PostgreSQL at
    `server/src/postgres-hub-store.js:3508` and `:3763`.
  - The expected basis comes from `server/src/carry-basis.js:30-61`.
- **Rolled:** none.
- **Evidence:** `HubCampaignRuleAuthority`, `HubRulesPolicyPostgres` "supplies the complete active rules identity to
  carry projections", `HubCarryFreshness`, `HubCarryContractParity`, `PartyTrackerCarrySummaryLine`.
- **Limit:** the fence checks the carry basis identity. It does not re-run carry arithmetic (`HubCarryFreshness`
  "neither store recomputes carry arithmetic").

### `tgtt.jumping` — Advisory

- **Configured:** catalog `:267`. There is no `requires`; the evaluator's master force-off covers the dependency.
- **Calculated:** three separate implementations; none on the server.

| Surface | Thelemar (running) | Standard (running) | Standing | Extras |
|---|---|---|---|---|
| Sheet `charactersheet.js:7714-7770` | long `8 + getSkillMod("athletics")`; high `floor(2 + ath × 0.5)` | long STR score; high `3 + STR mod` | `floor(long / 2)`, `floor(max(0, high) / 2)`, or walk speed with the gemstone trait (`:7749-7753`) | Stalker's Prowess bonuses (`:7737-7741`); then `floor(x × getJumpMultiplierFromStates())` (`:7745-7747`); high shown as `max(0, high)` |
| PDF `charactersheet-pdf.js:1649-1665` | long `floor((8 + ath) × mult)`; high `max(0, floor((2 + ath × 0.5) × mult))` | long `floor(STR × mult)`; high `max(0, floor((3 + STR mod) × mult))` | Not shown | No Stalker's Prowess or gemstone; floors after the multiplier, so it differs from the Sheet when the multiplier is not 1 |
| PT `dmscreen-partytracker-character.js:168-186` | long `8 + ath`; high `floor(2 + ath × 0.5)`, with `ath` = ability mod + proficiency only (`:160-166`) | long STR score; high `3 + STR mod` | `floor((8 + ath) / 2)`, `floor((2 + ath × 0.5) / 2)`; standard `floor(STR / 2)`, `floor((3 + mod) / 2)` | No multiplier, prowess, gemstone or clamp to zero; shown at `:323` and `:591` |

- **Mutated / Rolled:** nothing persisted except the personal `thelemar_jumping` setting, which since D0-F9 needs
  the active rules version to change on a campaign write.
- **Evidence:** no unit test pins any of the three formulas against the others. `CharacterSheetCampaignRules` and
  `CharacterSheetHubTeardown` only flip `thelemar_jumping` as an overlay key.

### `tgtt.linguistics-bonus` — Advisory

- **Configured:** catalog `:282`, details `:288`.
- **Calculated:**
  - The Sheet adds 1 per known language other than Common (`charactersheet-state.js:11841`, `:11905`).
  - The PT adds the same count (`dmscreen-partytracker-character.js:42`, `:66-70`), but peer rows have no
    language list (`dmscreen-partytracker-import.js:84`, `lng: []` at `:106`).
  - D0 finding (fixed in D3): the BFF derived skills loaded the character without an overlay, so the projected
    Linguistics skill followed the character's personal setting. Since D3, `getCharacterProjectionContext()`
    (`server/src/carry-basis.js`) resolves the campaign overlay once per read, from the same rule decision as the
    carry basis, and `getDerivedStats()` installs it with `setCampaignSettingsOverlay()`. Projected skills (and
    every other derived statistic) therefore follow the campaign's active rules version, in both stores
    (`HubProjectionRulesOverlay`). This is a read-time projection only; there is still no write fence.
- **Mutated:** language picks are ordinary character writes and are not rule-checked. **Since D0-F9:** a
  campaign write that changes `languages`, the stored `thelemar_linguisticsBonus` or the rule-created Linguistics
  skill row (`customSkills` with `autoSource: "tgtt-linguistics"`) must name the active rules version.
- **Rolled:** client skill rolls only.

### `tgtt.critical-rolls` — Advisory

- **Configured:** catalog `:297`.
- **Calculated:** one shared transformer, `js/rules/rules-critical-rolls.js` (D5, ADR 0024 tier 1):
  - The Sheet `_rollD20` (with a `rollClass`) adds −5 to a kept natural 1 and +5 to a kept natural 20 for every
    governed (non-attack, non-death-save) d20, using browser randomness. Concentration checks (Sheet modal and Play
    Mode, including the Focused Spell reroll), end-of-state saves, the scroll Arcana check (`_useScroll`), the zero-HP
    intervention save (`applyZeroHpIntervention`) and the gem empowerment check (`_showCraftingRollModal`; the gem's
    own nat-20 / nat-1 outcome is kept), and companion saves, skill checks and initiative (`_showCompanionStatBlock`,
    `_rollCompanionSkillCheck`, `_rollCompanionInitiative`) use the same transformer. Fortune interventions, including Gambler Extra
    Luck, recompute the ±5 from the new natural face.
  - The PT DC calculator (`_calcFaceByFace`) computes the same rule face by face for probability only.
  - Gate: a missing `enableTgtt` counts as on on both surfaces, as for Linguistics; the PT uses the shared
    `isCriticalRollsRuleEffective(settings)`. New PT workspaces still write `enableTgtt: false` explicitly.
  - Attacks (auto-hit / auto-miss only, including `executeSpellCast` and both companion attack rolls), death saves (5e nat-1 / nat-20) and table rolls
    (a d20 used as a table or threshold roll, not a d20 test: staff last-charge destruction, variant Wild Magic surge)
    are excluded classes with no ±5, each tagged at its call site.
- **Mutated:** none. No crit result is persisted on the character; only the personal `thelemar_criticalRolls`
  setting is, and since D0-F9 changing it on a campaign write needs the active rules version.
- **Rolled:** never on the server. Roll History stores the client's formula, total and breakdown
  (`js/hub/hub-roll-history.js:7-31`; `server/src/memory-hub-store.js:3710-3731`, event `roll.logged`) with no rule
  check and no re-roll.

### `content.sources.allowed`, `content.species.allowed`, `content.editions.allowed` — Enforced

These rules exist only in schema v2 (catalog `:129`, `:144`, `:159`). The browser filters candidates with
`js/hub/hub-content-policy.js`. The server rechecks every newly introduced identity in
`server/src/campaign-content-policy.js` inside memory and PostgreSQL writes. Evidence: `HubCampaignContentGating`
"enforces imports, direct writes, version fences, and grandfathered unrelated edits without leaking events",
`HubRulesPolicyApi`, `HubRulesPolicyPostgres` "matches memory enforcement for admissions, writes, grandfathering,
rollback, atomicity, and privacy", and `campaign-content-gating.spec.ts`. See
[Campaign rule enforcement](campaign-rule-enforcement.md) for details.

## Protocol and compatibility paths

| Path | Behavior | Evidence |
|---|---|---|
| Schema v1 (legacy) | The server normalizes types only, with no compatibility check (`server/src/campaign-content.js:134-161`). The browser adapter also skips compatibility (`js/hub/hub-campaign-rules.js:553-575`, `isValidateCompatibility: false` at `:574`). The evaluator runs v1 in `legacy` mode with no compatibility check (`hub-campaign-rule-evaluator.js:306`, `:330`). | `HubCampaignRulesPolicy` "adapts schema-v1 settings without semantic drift"; `HubRulesPolicyApi` "reads an existing schema-v1 false-TGTT/default-Thelemar version with the capability on or off" |
| Legacy create and activate | Available even when the policy capability is on (`app.js:2655`, `:2682`; outside `:2702`). Activation is refused with `RULES_POLICY_REQUIRED` only when the target or the active version is schema v2 (`memory-hub-store.js:3205-3219`, PostgreSQL `:4723`). | `HubRulesPolicyApi` "capability-gates the catalog routes while leaving the legacy API available"; "keeps legacy activation from replacing an active version-fenced policy" |
| Schema v2 | Needs the catalog version, a protocol accepted by `isCampaignRuleProtocolVersion` (4, 5 or 6; `:427-428`), and capability `campaign.rules_policy.v1` (`:287-296`). Strict publication validates compatibility. Rollback may activate a stored version that strict publication would reject. Advisory rules record their mode; they never block. | `HubCampaignRuleEvaluator` "accepts current Hub transport protocol 6"; `HubRulesPolicyApi` "accepts rollback to a compatibility-tolerant legacy policy that strict publication rejects" |
| Server decision | `getPublicCampaignRulesVersion` (`campaign-content.js:178-213`) embeds a `ruleDecision` for `characterOpen` with empty personal settings, protocol 4 and the capability. | `HubCampaignRuleEvaluator` "evaluates the closed policy member of a public schema-v2 envelope" |
| Closed envelope | `isClosedRuleDecision` (`hub-campaign-rule-evaluator.js:145`) rejects a decision that has an extra or missing key, a different evaluator version, an unknown setting key, or an unknown exhaustion value. | "rejects a stale or mismatched public decision"; "rejects an allowed-key decision which omits required contract fields" |

**What an older client does when the server adds a key.** If a server adds a `ruleDecision` key or a setting key,
or bumps the evaluator version, an older browser sees a non-closed decision, and
`getCampaignSettingsOverlayFromRulesVersion` returns `null`. The two surfaces then react differently:

- The **Sheet fails closed**: `_applyHubContext` throws "Campaign rules are incompatible." (`charactersheet.js:1005`).
- The **DM Screen fails open**. The decision's `blocking` field is not `true`, so the controller installs the
  context (`dmscreen-hub-controller.js:571`, `:580`). The Party Tracker then silently uses the DM's local settings
  (D0-F12).

**After D1** the DM Screen also fails closed, and says so:

- The controller clears the context when a `rulesVersion` exists but no overlay can be built
  (`dmscreen-hub-controller.js` `_pRefreshCampaignContext`). It does the same on a rules-version mismatch or a
  refresh failure for the current generation.
- In all three cases it reports `rules: "unavailable"` through the existing Board hub status event and shows a
  "Campaign rules unavailable — refresh or update this page" pill.
- The PT shows a matching notice above the roster and in its settings modal. It names the local workspace
  settings it falls back to.
- Generation fencing, reconnect and teardown are unchanged: the state resets to `null` on detach.
- Closed compatibility is kept. D1 adds no `ruleDecision`, `rulesVersion` or setting key and does not bump
  `CAMPAIGN_RULE_EVALUATOR_VERSION`. Configured-vs-effective explanations are computed in the browser from the
  existing envelope.

## Test coverage for DM Screen surfaces

- `test/jest/dmscreen/PartyTrackerCampaignRules.test.js`: overlay layering for schema v1, and the schema-v2
  master-off case.
- `test/jest/dmscreen/PartyTrackerCarrySummaryLine.test.js`: server carry summary line.
- `test/jest/hub/HubPartyTrackerProjection.test.js`: Hub-linked character mapping.
- `test/jest/hub/DmScreenHubController.test.js`: context install, teardown and refresh.
- `test/jest/dmscreen/DmScreenCampaignPrivacy.test.js`, `DmScreenWorkspacePersistence.test.js`: privacy and
  persistence of Hub data.
- `test/jest/DmScreenJourneyTracker.test.js`: Journey Tracker; no campaign rules.
- `test/e2e/hub/private-v1*.spec.ts`: production-stack DM Screen journeys.

No test covers PT jump, linguistics or exhaustion formulas, or compares them with the Sheet. (D2, D3 and D4 later
added cross-surface parity tests; for exhaustion see `ExhaustionCrossSurfaceParity.test.js`.)

D1 adds:

- `test/jest/hub/HubCampaignRuleExplanation.test.js`: the shared gate helpers; configured vs effective rows for
  schema v1 and v2; the inert, legacy-ungated and unavailable states; an explicit boolean master on every overlay.
- In `PartyTrackerCampaignRules.test.js`: read-only campaign settings for any installed overlay (including v1
  without a decision); `2014` and legacy `standard` exhaustion mapping; the explicit unavailable state. The
  existing non-persistence test still passes.
- In `DmScreenHubController.test.js`: the controller fails closed and reports unavailable rules.

## Findings

| ID | Severity | Finding | Evidence | Slice |
|---|---|---|---|---|
| D0-F1 | High | Thelemar exhaustion survives TGTT off. The evaluator force-off skips `exhaustionRules`, and neither the Sheet nor the PT exhaustion code checks `enableTgtt`. Schema-v1 create (legacy form or API) and the v1 adapter store and apply `thelemar` + TGTT off with no compatibility check. Rollback can also activate it. | `hub-campaign-rule-evaluator.js:333-341`; `charactersheet-state.js:37902-38035`; `dmscreen-partytracker-character.js:201-228`; `campaign-content.js:134-161`; `app.js:2655-2680`; `hub-page.js:4852-4890`; `hub-campaign-rules.js:574`; tests `HubRulesPolicyApi` "reads an existing schema-v1 false-TGTT/default-Thelemar version…", "accepts rollback to a compatibility-tolerant legacy policy…" | D1 (effective value), D4 (exhaustion semantics) — **Resolved (D4)**, see Status after D1 |
| D0-F2 | Medium | The 2024 d20 exhaustion penalty differs: the Sheet uses −2×level and the PT uses −level. The PT function has no callers, so the PT shows no d20 penalty at all. | `charactersheet-state.js:38013-38019`; `dmscreen-partytracker-character.js:201-207` | D4 — **Resolved (D4)**, see Status after D1 |
| D0-F3 | Medium | The PT exhaustion value `standard` is not a catalog value (`2014`). With a campaign value of `2014`, the disabled select matches no option. The select is hidden when TGTT is off, but its penalties still apply. The PT defaults to `thelemar` while its `enableTgtt` defaults to `false`. | `dmscreen-partytracker.js:537`, `:556-559`; `dmscreen-partytracker-serial.js:241-247` | D1, D4 — **Resolved (D4)**, see Status after D1 |
| D0-F4 | Medium | Gate semantics differ. The Sheet uses `enableTgtt !== false`; the PT uses truthy `enableTgtt`. A missing key means on for the Sheet and off for the PT. The Sheet modal reads the carry, jumping, linguistics and crit subrules as `\|\| false` (missing means off), while new characters default them to `true`. | Gating table above; `charactersheet.js:21412-21416`; `charactersheet-state.js:5360-5378` | D1, D0-F4 gate — **Resolved (D0-F4)**, see Status after D1 |
| D0-F5 | Low-Medium | Exhaustion defaults disagree: new Sheet character `thelemar`; `getSettings`/`getExhaustionRules`/`setSetting`/controller `2024`; PDF `classic`; PT `thelemar`. | `charactersheet-state.js:5360`, `:37950`, `:37958`, `:37978`; `charactersheet.js:17888`; `charactersheet-pdf.js:233`; `dmscreen-partytracker-character.js:204` | D1, D4 — **Resolved (D4)**, see Status after D1 |
| D0-F6 | High | Jump math lives in three divergent places (Sheet, PDF, PT). They differ in the Athletics source (full skill mod vs mod + proficiency), Stalker's Prowess, the state multiplier, the floor order, zero clamping, and the gemstone standing jump. The server has no jump computation. | Jumping table above | D2 |
| D0-F7 | Medium | Linguistics is computed twice (Sheet and PT). PT peer rows have no languages. The BFF-projected Linguistics skill ignores the campaign overlay and follows personal settings. | `charactersheet-state.js:11841`, `:11905`; `dmscreen-partytracker-character.js:42`, `:66-70`; `dmscreen-partytracker-import.js:106`; `character-derived-stats.js:74-86` | D3, D1 |
| D0-F8 | Medium | Critical rolls are computed twice (Sheet roller, PT probability). All rolls use browser randomness, and Roll History records client totals without server authority. The JT has its own unrelated nat-20/1 classification. | `charactersheet.js:17934`; `dmscreen-partytracker-dccalc.js:117`, `:313-351`; `hub-roll-history.js:7-31`; `dmscreen-journeytracker-consts.js:556-568` (pre-D5 refs) | D5 — **Resolved**, see Status after D1 |
| D0-F9 | High (truthfulness) | Only carry writes are rule-fenced. `characterWrite` is planned for every advisory rule. Exhaustion level, language and settings writes are never checked against the campaign rule. | `campaign-rule-authority.js:33-45`; `memory-hub-store.js:2600`, `:2768`; `postgres-hub-store.js:3508`, `:3763`; `hub-campaign-rules.js:65-85` | D1, D3, D4 — **Resolved (D0-F9)**, see Status after D1 |
| D0-F10 | Medium | Projected exhaustion is raw: 0-10 for any system, string labels allowed, and no speed effect in the projection. | `character-projection.js:45`, `:296-297`, `:468-470` | D4 |
| D0-F11 | Medium | 2014 exhaustion tiers (disadvantage, halved speed, zero speed) are not modeled. Speed halving is display-only and not in `getSpeed`. | `charactersheet-state.js:38010-38019`; `charactersheet.js:7697-7706` | D4 |
| D0-F12 | Medium | Closed-envelope evolution: an older browser drops the overlay when the server adds a decision key, adds a setting key or bumps the evaluator version. The Sheet blocks; the DM Screen silently uses local settings because the controller clears only on `blocking`. Separately, `contentPolicy` is not in `_RULES_VERSION_KEYS`, so a whole public envelope cannot be passed to `evaluateCampaignRules`. Callers use the embedded decision instead. | `hub-campaign-rule-evaluator.js:21-43`, `:145`, `:375-425`; `charactersheet.js:1005`; `dmscreen-hub-controller.js:571`, `:580` | D1 |
| D0-F13 | Low | The PT modal treats rules as campaign-managed only when `status === "compliant"`. A schema-v1 context without a decision applies the overlay, but the controls stay enabled. Edits change only the merged copy: they are neither saved nor kept after the next context. | `dmscreen-partytracker.js:81-84`, `:525`, `:609` | D1 |
| D0-F14 | Low (docs; fixed in D0) | ADR 0015 said "six" settings (there are seven, including encumbrance tiers). It also said contradictory combinations fail activation (only strict schema-v2 publication rejects them) and implied no duplicate formulas exist (the PT and PDF duplicate them). The enforcement doc said schema v2 requires protocol 4 (4-6 are accepted) and listed "DM projection" as an effective surface without qualification. | `campaign-content.js:22-24`; `hub-campaign-rule-evaluator.js:427-428`; this record | D0 (this change) |
| D0-F15 | Low | No test proves Sheet/PT parity for exhaustion, jumping or linguistics. The only PT overlay test uses schema v1 and checks exhaustion layering, not values. | Test coverage section above | D1-D4 (each slice adds its parity tests) |

## D1 status

D1 builds a configured-vs-effective substrate without changing the wire contract:

- **Shared pure helpers** in `js/hub/hub-campaign-rules.js`: `TGTT_SUBRULE_SETTING_KEYS`,
  `EXHAUSTION_RULE_SYSTEMS`, `isTgttMasterEnabled`, `isTgttSubruleEffective` and
  `normalizeExhaustionRulesSetting`. The evaluator force-off loop and the PT DC calculator crit gate use them.
- **A client-only explanation layer**, `js/hub/hub-campaign-rule-explanation.js`.
  `getCampaignRuleSettingExplanations(rulesVersion)` returns one row per setting with `configured`, `effective`,
  `state` (`applied`, `inert` or `legacyUngated`) and `reason`, or `status: "unavailable"`.
- The server does not import the explanation module, and evaluator output is unchanged.

| Finding | Status after D1 | Notes |
|---|---|---|
| D0-F1 | **Preserved and made explicit** (decision recorded in ADR 0015; superseded by D4) | Legacy schema-v1 rules with TGTT off and `thelemar` exhaustion still apply Thelemar exhaustion in production. The explanation marks the exhaustion row `legacyUngated` with a "republish to choose explicitly" reason. The PT settings modal shows it. Strict schema-v2 publication still rejects the combination. Changing effective exhaustion semantics is left to D4. |
| D0-F3 | **Fixed** | The PT exhaustion select uses catalog values (`thelemar`, `2024`, `2014`, labelled "Standard (2014)"). Saved workspaces with legacy `standard` load as `2014` (`deserializeSettings`). Calculations treat both values identically, so behavior is unchanged. A campaign `2014` now displays correctly. |
| D0-F4 | **Fixed** (campaign case in D1; Sheet adoption completes it); **resolved (D0-F4 gate)**, see the row below | Any installed campaign overlay carries an explicit boolean `enableTgtt`: the v1 adapter and the v2 evaluator both emit all seven keys. So the Sheet and PT see the same master. `isTgttSubruleEffective` is the single gate. The PT uses it with `isMissingMasterOn: false`, keeping the local PT default of TGTT off, except for Linguistics (D3) and critical rolls (D5 reconciliation), whose shared rule gates count a missing master as on as the Sheet does; new PT workspaces still write `enableTgtt: false` explicitly. The Sheet uses it with `isMissingMasterOn: true` through `CharacterSheetState.isTgttSubruleEffective()`. That covers the jump display and the PDF jump line, the Linguistics bonus and reading speed, the critical-roll bonus, and the carry rule. Boolean and missing values behave exactly as before. A non-boolean falsy master (`0`, `""`), which no writer produces, now reads as off, matching the Sheet's other truthy master checks. Encumbrance tiers stay opt-out on the Sheet: a missing key is on, and only an explicit `false` turns them off. The Sheet settings modal reads sub-toggles through `getSheetRuleSettingsModel()` (`charactersheet-settings-model.js`). A missing sub-toggle shows as off because that is what the gates apply. Older saves have no backfill, and opening the modal writes nothing. With a campaign overlay installed, the governed controls are read-only, and a "Campaign rules" block lists each setting's effective value, its configured value when different, and the reason. Overlay values are still never saved to character JSON. Local, non-campaign defaults are unchanged and documented on the helper. The play-mode settings drawer still reads sub-toggles directly and is not campaign-aware. |
| D0-F5 | Open after D1; **resolved (D4)** | See the D4 row below. |
| D0-F7, D0-F9 | Open after D1 | D3 and D4 respectively. D1 adds no server write fence. (D3 later made the BFF-projected Linguistics follow the campaign overlay; see the rule section above.) D0-F9: **resolved (D0-F9)**, see the row below. |
| D0-F12 | **Fixed (DM Screen fails closed and explicit)** | See [Protocol and compatibility paths](#protocol-and-compatibility-paths). No wire keys were added and the evaluator version is unchanged. |
| D0-F13 | **Fixed** | Any installed overlay (schema v1 without a decision included) makes the governed PT controls read-only. The modal lists each campaign setting with its effective value, the configured value when it differs, and the reason. |
| D0-F15 | Partly addressed | PT and explanation tests added. Cross-surface value parity remains for D2-D4. |
| D0-F6 | **Resolved (D2)** | D0-F6 resolved (D2, `dbb09ed12`, `55936b353`): `js/rules/rules-jumping.js` → `computeJumpDistances()` is the single standard/Thelemar jump formula (bonuses → × multiplier → floor; high ≥ 0; standing = half of clamped or override), with `formatJumpBreakdown()` tooltips on Sheet and Party Tracker. Sheet and PDF share `getCharacterSheetJumpInputs()`, so the PDF now matches the Sheet. The Party Tracker passes STR plus displayed Athletics (no multiplier/Prowess/gemstone) and now clamps high jump like the Sheet. Parity is proven by `test/jest/dmscreen/JumpingCrossSurfaceParity.test.js`; the server has no jump computation. The Sheet and PDF gate is `CharacterSheetState.isTgttSubruleEffective("thelemar_jumping")`; the PT gate stayed the truthy `enableTgtt && thelemar_jumping` until the D0-F4 gate row below routed it through the shared helper. |
| D0-F1, D0-F2, D0-F3, D0-F5 | **Resolved (D4)** | `js/rules/rules-exhaustion.js` is the single exhaustion definition (see the [exhaustion section](#rulesexhaustionsystem--advisory)). F1: Thelemar exhaustion is a TGTT rule; with the master off (`isTgttMasterEnabled`, a missing master counts as on) a configured `thelemar` is inert and 2024 applies on the Sheet, the PT and the projection, and the explanation row reports `inert` with effective `2024`. This reverses the D1 "preserved" decision (ADR 0015, D4 addendum); the `legacyUngated` state is removed. The overlay and evaluator output still carry the configured `thelemar`, so no wire, version or digest change. F2: the PT 2024 d20 penalty is −2 × level, matching the Sheet and the XPHB text, and the PT DC calculator now applies it. F3: one vocabulary; `classic` joins `standard` as a legacy spelling of `2014`, and stored values are never rewritten. F5: a missing or unknown value reads as `2024` on every surface; new-object defaults stay `thelemar`. Levels clamp through `clampExhaustionLevel`. Parity: `ExhaustionCrossSurfaceParity.test.js`. Still open: F10 (raw projected level), F11 (2014 tiers). F9 was resolved later (D0-F9 row below). |
| D0-F4 | **Resolved (D0-F4 gate)** | D0-F4 resolved (D0-F4 gate, `0172194e7`, `fdb38b7e3`): one gate everywhere. `js/hub/hub-campaign-rules.js` exports the frozen `TGTT_SUBRULE_MISSING_DEFAULTS` (encumbrance tiers on; carry, jumping, Linguistics and critical rolls off) and `getTgttSubruleSetting()`; `isTgttSubruleEffective()` is master **and** that value. Every Sheet module, the PT character, DC calculator and settings modal, and the Hub explanation call the helpers with `isMissingMasterOn: true`, so a missing master counts as on everywhere (see the [gating table](#tgtt-gating-per-surface)). `CharacterSheetState.isTgttMasterEnabled()` is new, and the tiers special case folds into the table. The settings modal and the play-mode drawer read `getSheetRuleSettingsModel()`; the drawer now disables campaign-managed toggles. Evaluator output, `CAMPAIGN_RULE_EVALUATOR_VERSION`, the carry digest, wire shapes and storage are unchanged. Persisted data plays as before: Sheet saves are backfilled with `enableTgtt: true`, PT workspaces deserialize an explicit `enableTgtt` (new ones `false`), and overlays are explicit. Only raw in-memory settings that lack keys change: on the PT a missing master now turns jump, carry, combat DC, stamina, TGTT skills and entity preference on, and a missing tiers key shows and plays as on. Parity: `test/jest/rules/TgttGateParity.test.js`. Not gated by the master (unchanged, follow-up): the Sheet-only content options `thelemar_asiFeat`, `thelemar_itemUtilization`, `thelemar_spellRarity`. |
| D0-F8 | **Resolved (D5)** | D0-F8 resolved (D5): `js/rules/rules-critical-rolls.js` owns the roll-class taxonomy, `resolveKeptFace()`, `getCritAdjustment()` (an unknown class throws) and `formatCritBreakdown()`, with the canonical order mode → kept face → ±5 (governed classes only) → minimum-roll / fortune → modifiers and exhaustion. The Sheet `_rollD20`, its breakdown helpers, the fortune recompute and the former bypass paths (concentration modal, Combat tab "Conc. Save" button and its Focused Spell reroll, Play Mode concentration and Focused Spell reroll, end-of-state saves, scroll Arcana check, zero-HP intervention save, gem empowerment check, companion saves, skill checks and initiative) all use it, as does the PT `_calcFaceByFace`. Attacks (including both companion attack rolls), death saves and table/threshold rolls are tagged excluded classes. Parity is proven by `test/jest/dmscreen/CriticalRollsCrossSurfaceParity.test.js` (brute force over every die pair, mode, modifier and DC). Roll authority is deferred: ADR 0024 accepts tier 1 only, so crits stay Advisory with browser dice and Roll History is unchanged. The Journey Tracker nat-20/nat-1 classification is a different mechanic and is unaffected. Gates stay at the call sites and agree: a missing TGTT master counts as on on every surface, as for Linguistics (D3). The Sheet uses `isTgttSubruleEffective("thelemar_criticalRolls")` and the PT DC calculator the shared `isCriticalRollsRuleEffective()`; new PT workspaces still write `enableTgtt: false` explicitly, so a vanilla DM is unaffected. |
| D0-F9 | **Resolved (D0-F9)** | Campaign character PATCHes that change a rule-governed field must name the active rules version, in both stores, before any write, event, receipt or revision bump. A stale or missing identity is the existing `POLICY_VERSION_STALE` (409). Identity only: the server does not range-check the exhaustion level. Catalog `characterWrite` is implemented for `tgtt.enabled`, `rules.exhaustion.system`, `tgtt.jumping`, `tgtt.linguistics-bonus` and `tgtt.critical-rolls`; they stay Advisory. See [D0-F9 governed-write fence](#d0-f9-governed-write-fence). |

Overlays stay temporary. Campaign values are never written to PT serialized settings, Board state, personal
settings or character JSON. Only `_localSettings` is serialized, and the controller keeps rules state in memory.

## Slice map

- **D1:** one effective-settings substrate shared by the Sheet, PT and DM Screen. It separates configured values
  from effective values, forces dependents (including Thelemar exhaustion) under TGTT off, keeps the closed
  envelope compatible, and uses the same fail-closed reaction everywhere (F1, F3-F5, F7, F9, F12, F13).
- **D2:** one standard and Thelemar jump calculation with a breakdown, used by the Sheet, PDF and PT (F6).
- **D3:** one linguistics calculation and projection (F7).
- **D4:** exhaustion authority with explicit d20, DC and speed semantics per system (F1-F3, F5, F10, F11) —
  F1-F3 and F5 resolved by `js/rules/rules-exhaustion.js`; F10 and F11 remain open.
- **D0-F9:** the server write fence for rule-governed character fields (F9) — resolved; see below.
- **D5:** the critical-roll contract (F8) — resolved; see ADR 0024.

## D0-F9 governed-write fence

`assertCampaignRuleGovernedWriteFence({rulesVersion, before, after, rulesVersionId, protocolVersion})` in
`server/src/campaign-rule-authority.js` is one pure guard shared by both stores. `getCampaignRuleGovernedChanges`
lists what a write changes, comparing stored and submitted data as JSON.

- **Governed fields:** `exhaustion`; `languages`; `settings.enableTgtt`, `settings.exhaustionRules` and every
  `TGTT_SUBRULE_SETTING_KEYS` setting (`CAMPAIGN_RULE_GOVERNED_SETTING_KEYS`); and the rule-created `customSkills`
  rows (`autoSource` = `LINGUISTICS_AUTO_SOURCE`, `"tgtt-linguistics"`). Nothing crit-related is persisted on the
  character besides the setting.
- **When it applies:** a campaign character PATCH against a schema-v2 rules version that changes at least one
  governed field. Schema-v1 (legacy) versions, no-campaign characters and unchanged values are untouched, so an
  unrelated edit to a character with a grandfathered over-cap level still saves.
- **Identity:** the top-level patch `rulesVersionId` (already sent by the browser and used by the content-policy
  check), or a campaign `carry.basis.rulesVersionId`. It goes through `getAuthoritativeCampaignRuleDecision` with
  `expectedRulesVersionId`, like the carry fence. Stale or missing identity is `POLICY_VERSION_STALE` (409),
  thrown before any document update, event, receipt or revision bump. Idempotent replay is unchanged.
- **Call sites:** `pPatchCharacter` in `memory-hub-store.js` and `postgres-hub-store.js`. PostgreSQL reuses the
  existing `rules_versions` lookup (same SQL text, `FOR UPDATE OF c`), now also run when a governed field changes,
  so those patches take the same campaign lock carry patches already took.
- **No value check.** Every surface clamps through `clampExhaustionLevel`, but the Sheet's `removeExhaustion`
  steps a grandfathered over-cap level down one at a time (8 → 7 under a cap of 6;
  `CharacterSheetCampaignRules` "clamps new exhaustion to the campaign cap but keeps decrementing a grandfathered
  over-cap level"). Stored levels are never re-clamped (D4), and a stale browser overlay rebases its values after
  `POLICY_VERSION_STALE`. A server range check (even "increased above the cap") would turn such a retry into a
  definitive `CHARACTER_INVALID` and could block every later save of that character. Reads clamp instead.
- **Not fenced, by design:**
  - *Create:* a new document has no prior rule state. Creates are covered by the carry fence when they carry a
    carry block and by content-policy admission; the local-to-campaign upload path sends no store-level rules
    identity (`HubLocalCharacterAdapter`).
  - *Clone, attach and move:* they copy governed fields unchanged; the destination projection clamps at read
    time. A move of an exhaustion-10 character into a 2024 campaign is accepted.
  - *Semantic operations:* no current operation writes a governed field. A future `exhaustion.adjust` must clamp
    with `clampExhaustionLevel` itself.
- **Client:** no change. The HTTP repository already sends `rulesVersionId` on every patch and recovers from
  `POLICY_VERSION_STALE` by refreshing identity and rebasing once.
- **Compatibility:** no migration, SQL, wire, protocol or error-code change; evaluator output,
  `CAMPAIGN_RULE_EVALUATOR_VERSION` and the carry digest are unchanged. An older client that changes a governed
  field on a schema-v2 campaign without a rules identity now gets 409 and must refresh.
- **Evidence:** `HubCampaignRuleAuthority` (pure guard and memory scenario), `HubRulesPolicyPostgres`
  (PostgreSQL vs memory parity of the same scenario), `CharacterSheetCampaignRules`, and
  `scripts/test-hub-rules-policy-mutations.mjs` (guard removal in each store, carry-only PostgreSQL lookup, and
  guard weakenings, all killed).
