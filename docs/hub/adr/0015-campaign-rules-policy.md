# ADR 0015: Versioned Campaign Hub rules policy

Status: Accepted; source/species/edition policy and carry/encumbrance-tier settings enforcement implemented; other non-content settings remain advisory

## Context

The Hub already has two distinct version concepts:

- `hub.rules_versions` stores immutable campaign rules with a campaign-local `version`, a
  `schema_version`, and a JSON rules document. A campaign points at one active version.
- `HubCampaignContext.pActivate()` loads the active rules version and brew bundle before a campaign page
  loads its character or DM data. `HubBrewContext` installs the brew as a temporary, cache-keyed overlay so
  campaign content never replaces personal brew.

ADR 0013 owns the site-wide campaign-context activation and teardown lifecycle. This ADR specializes that
lifecycle for policy pinning, evaluation, compliance reports, and policy-derived candidate caches; it does not
create an independent context lifecycle.

Historical rules documents use schema version 1. The Hub reads those versions through the compatibility
adapter. New publications use schema version 2, whose three content rules embed content-policy version 1.
`server/src/campaign-content.js` still normalizes the seven established settings (`enableTgtt`,
`exhaustionRules`, carry weight, encumbrance tiers, jumping, linguistics, and critical rolls), and the Character Sheet projects
those settings through `CharacterSheetState.setCampaignSettingsOverlay()`. The overlay is effective at runtime,
cannot be changed by the character while active, and is removed by `toJson()`.

The settings projection is not a full non-content rules engine. Source/species/edition policy is enforced by
the separate shared content evaluator and authoritative store adapters. The shared evaluator additionally
enforces the carry-weight/encumbrance-tier settings subset and its policy-fenced carry writes; the remaining
TGTT/exhaustion/jumping/linguistics/critical-rolls projections remain advisory:

- `CharacterSheetBuilder`, `CharacterSheetLevelUp`, and `CharacterSheetQuickBuild` already use
  `CharacterSheetPage.filterByAllowedSources()` at many candidate-picking surfaces, but a UI filter is not an
  authorization boundary.
- `CharacterSheetState` owns TGTT and edition-sensitive calculations. Those calculations must not be copied
  into a second Hub rules implementation.
- Character documents can predate a campaign policy, arrive through import/copy/move, or remain open while a
  DM activates a different rules version.
- Some out-of-source entities are intrinsic grants rather than player choices. For example, the spell picker
  restores spells explicitly granted by a selected subclass after source filtering.
- Existing characters are full documents. Automatically deleting their race/species, class, feature, spell,
  or item data would corrupt the character and violate the local-first model.

The words "rule", "setting", "note", and "enforced" therefore have the stable contract below. The three content
rules have completed their implementation gates via the shared content evaluator.
`hub-campaign-rule-evaluator.js` implements its closed, data-only settings subset and additionally promotes
`tgtt.carry-weight` and `tgtt.encumbrance-tiers` to **Enforced** on their proven surfaces. The remaining
TGTT/exhaustion/jumping/linguistics/critical-rolls settings remain truthfully **Advisory**.

## Decision

Campaign policy is an immutable policy instance pinned to a versioned, structured rule catalog. A rule
definition and a campaign's parameter values are separate:

- The **catalog** says what a rule means, which parameters it accepts, where it can run, whether those
  surfaces are implemented, and which data/protocol versions are compatible.
- A **policy instance** selects catalog rules and supplies parameters. It is stored in `rules_versions.rules`.
- An **informational note** explains a table convention but never participates in filtering, compliance, or
  blocking.
- A **compliance report** is the only evaluator output consumed by UI or server policy gates.

The catalog, policy envelope, and report are closed schemas: unknown fields fail validation at authoritative
write boundaries. Human-facing explanations may improve in a later catalog version, but an existing
`id` plus `schemaVersion` pair never changes meaning.

### Rule catalog contract

Every catalog entry has exactly these normative fields:

| Field | Contract |
|---|---|
| `id` | Stable, globally unique, lowercase dotted identifier. Never reused for different semantics. |
| `schemaVersion` | Positive integer version of this rule's parameters and evaluation semantics. |
| `title` | Short user-facing name. |
| `explanation` | User-facing meaning, scope, and consequence of the rule. |
| `parameters` | Closed JSON Schema for the parameter object. Defaults are explicit in the schema/catalog. |
| `supportedSurfaces` | Enumerated surfaces on which the rule can be evaluated or enforced. |
| `implementationStatus` | Per-surface status plus a derived aggregate status. |
| `compatibility` | Supported policy, character, content, client protocol, dependencies, and conflicts. |

The surface vocabulary is:

| Surface | Meaning |
|---|---|
| `characterOpen` | Report a loaded/imported/moved character without changing it. |
| `builder` | Filter and validate creation choices. |
| `levelUp` | Filter and validate choices added by one level. |
| `quickBuild` | Filter and validate all choices added by a batch build. |
| `respec` | Validate replacement choices while preserving untouched history. |
| `contentFilter` | Project eligible candidates into pickers and lists; never authoritative by itself. |
| `characterWrite` | Authoritatively validate a new character or a policy-sensitive document delta. |
| `hubAdmin` | Validate policy creation/activation and preview campaign impact. |

Each `implementationStatus` surface value is one of:

- `planned`: no compatible implementation exists;
- `advisory`: evaluation/reporting exists, but the surface must not block;
- `implemented`: the surface has passed the acceptance gates for that rule schema;
- `retired`: accepted only for reading historical versions and rollback.

The aggregate status is the least-capable required surface. A rule may be displayed as **Enforced** only when
all of its required enforcement surfaces are `implemented`, the server supports the rule, and the active
policy selects `mode: "enforced"`. A partially implemented rule is labeled **Advisory** or **Unavailable**,
never Enforced. The source, species, edition, carry-weight, and encumbrance-tier entries are enforced; the
remaining catalog entries are advisory projections.

Catalog entries with `kind: "note"` are prohibited. Notes use the separate policy `notes` collection below,
have no `mode`, and can never produce a violation. This keeps descriptive table guidance distinct from rules.

### Policy envelope

The target structured policy is rules schema version 2:

```json
{
  "schemaVersion": 2,
  "catalogVersion": 1,
  "rules": [
    {
      "id": "content.sources.allowed",
      "ruleSchemaVersion": 1,
      "mode": "enforced",
      "parameters": {
        "sources": ["PHB", "XPHB", "TGTT"]
      }
    }
  ],
  "notes": [
    {
      "id": "campaign.rest-variant",
      "title": "Rest pacing",
      "explanation": "The DM normally calls for long rests only in safe locations."
    }
  ]
}
```

`rules_versions.schema_version` and the envelope's `schemaVersion` must agree. `version` remains the
campaign-local immutable revision number assigned by the Hub store. `catalogVersion` pins the definitions used
to create, preview, activate, and evaluate the policy. The server retains every catalog version needed by an
active or rollback-eligible rules version.

A selected rule records `ruleSchemaVersion`; it does not silently float to the newest definition. Changing
parameters, upgrading a rule schema, changing modes, or editing notes creates a new `rules_versions` row.

### Initial catalog

The catalog defines these stable IDs:

| Rule ID | Parameters | Required surfaces | Compatibility intent |
|---|---|---|---|
| `content.sources.allowed` | `sources`: unique source abbreviations; empty means all available | builder, levelUp, quickBuild, respec, contentFilter, characterWrite, hubAdmin | Entity/source resolver and active brew manifest must understand every source. |
| `content.species.allowed` | `species`: unique case-insensitive `name\|source` UIDs; empty means all available | builder, respec, contentFilter, characterWrite, hubAdmin | Applies to race/species and subrace identities through one canonical resolver. |
| `content.editions.allowed` | `editions`: non-empty subset of `["2014", "2024"]` | builder, levelUp, quickBuild, respec, contentFilter, characterWrite, hubAdmin | Uses canonical entity edition metadata; unknown edition is not guessed at the UI boundary. |
| `tgtt.enabled` | `enabled`: boolean | characterOpen, builder, levelUp, quickBuild, respec, contentFilter, characterWrite, hubAdmin | Projects to `settings.enableTgtt`; content permission remains a separate source rule. |
| `rules.exhaustion.system` | `system`: one of `2014`, `2024`, `thelemar` | characterOpen, characterWrite, hubAdmin | Projects to `settings.exhaustionRules`; `thelemar` declares a dependency on `tgtt.enabled`. |
| `tgtt.carry-weight` | `enabled`: boolean | characterOpen, characterWrite, hubAdmin | Projects to `settings.thelemar_carryWeight`. |
| `tgtt.encumbrance-tiers` | `enabled`: boolean | characterOpen, characterWrite, hubAdmin | Projects to `settings.thelemar_encumbranceTiers`; declares a dependency on `tgtt.carry-weight`. A house extension, since TGTT defines no encumbrance tiers. |
| `tgtt.jumping` | `enabled`: boolean | characterOpen, characterWrite, hubAdmin | Projects to `settings.thelemar_jumping`. |
| `tgtt.linguistics-bonus` | `enabled`: boolean | characterOpen, characterWrite, hubAdmin | Projects to `settings.thelemar_linguisticsBonus`. |
| `tgtt.critical-rolls` | `enabled`: boolean | characterOpen, characterWrite, hubAdmin | Projects to `settings.thelemar_criticalRolls`. |

An omitted source/species rule or an empty source/species list means no additional restriction among content
available to the campaign. The edition rule is always a non-empty `["2014"]`, `["2024"]`, or
`["2014", "2024"]`, displayed as 2014-only, 2024-only, or mixed. Unknown IDs and unresolvable edition/identity
metadata fail publication or a newly governed choice rather than being guessed.

Source IDs are case-insensitive after canonicalization. `PHB14`/`PHB2014`, `DMG14`/`DMG2014`, and
`MM14`/`MM2014` canonicalize to `PHB`, `DMG`, and `MM`; their 2024 counterparts canonicalize to `XPHB`,
`XDMG`, and `XMM`. TGTT edition aliases canonicalize to `TGTT-2014` or `TGTT-2024`. Every brew the site serves
to every visitor through `homebrew/index.json` `toImport`, plus generated character-facing crafting data, is part
of the versioned site catalog. That includes the repository-bundled local files and the remote
`raw.githubusercontent.com` URL entries that `BrewUtil` auto-loads (amended 2026-11, see game-day finding
GD-FIND-015): `npm run gen:hub-content-catalog` fetches the URL entries through a gitignored `.cache/site-brew`
cache, commits a reduced identity manifest (`server/data/campaign-content-site-brews.json`), and fails rather
than silently omitting an index entry. Any other homebrew source is available only when it is in the active immutable
campaign brew bundle, and it is permitted only when its canonical source is also allowed. Personal brew that
is neither bundled site content nor in that campaign bundle never widens campaign policy.

Species identity is the canonical case-insensitive `name|source` UID. Merged subraces use the parent source;
named subraces/variants remain distinct, and unnamed runtime bases normalize to the generated `(Base)` identity
(for example, `Human (Base)|PHB`).

### Composition and precedence

Rules compose in this order:

1. Server safety, tenancy, schema, lease, revision, and authorization invariants always win.
2. The active immutable campaign policy is the maximum permission boundary for campaign-owned choices.
3. Content source, species, and edition restrictions intersect. Passing one never bypasses another.
4. `tgtt.enabled: false` disables TGTT mechanics and TGTT-only choice behavior even if `TGTT` is an allowed
   source. Allowing the source makes content available; it does not enable mechanics.
5. TGTT subrules are inert while `tgtt.enabled` is false. Contradictory enforced combinations, such as
   Thelemar exhaustion with TGTT disabled, fail schema-v2 publication through catalog `compatibility`.
   (Corrected 2026-11-27: this said "activation". Schema-v1 versions and rollback activation are not
   compatibility-checked; see the D0 note below.)
6. A character's personal `allowedSources` and priority-source settings may hide additional candidates, but
   can never widen campaign policy. Display preferences remain character-owned when no campaign rule maps to
   them.

Campaign brew availability does not imply policy permission. Campaign sources participate in
`content.sources.allowed` by their canonical source abbreviation. Conversely, a permitted source does not
make absent content available. Brew bundle shape/security validation and authoritative content-catalog validation
run before a bundle is stored. Activation repeats both checks inside the store transaction so a historical bundle
which has become incompatible cannot change the active pointer or produce an audit, event, outbox row, or receipt.
Merged campaign catalogs use case-insensitive source indexes and a bounded content-hash cache, so repeated context
reads and writes do not synchronously re-walk the active immutable bundle.

Intrinsic dependencies and automatic grants retain provenance in reports, but client-supplied provenance is
never an authorization bypass. The complete newly introduced delta must comply. Candidate projections may keep
an intrinsic grant visible while editing, but the authoritative character write still rejects a disallowed or
unclassifiable introduced identity.

TGTT calculations remain in `CharacterSheetState` and its existing feature/effect helpers. The policy layer
only selects effective settings, candidate eligibility, and compliance. It must not implement carry capacity,
jump distance, exhaustion penalties, Linguistics bonuses, critical-roll behavior, or class feature effects a
second time.

### Grandfathering and enforcement

Policy evaluates both the complete character and the current operation:

| Operation | Required behavior |
|---|---|
| Open/play an existing character | Evaluate the full document, show visible flags, and keep play controls available. |
| Activate a stricter policy | Recompute reports; never rewrite character documents. |
| Import, copy, attach, or cross-campaign move | Treat the whole document as a new destination admission and reject disallowed or unknown content. |
| Existing character already attached to this campaign | Keep it playable, report current violations, and evaluate only identities added beyond the prior document. |
| Create a new build | Every policy-governed initial choice must comply before authoritative creation. |
| Level up | Only choices introduced or replaced by the level-up must comply; pre-existing violations remain grandfathered. |
| Quick Build | Every choice introduced by the batch must comply; pre-existing violations remain grandfathered. |
| Respec | Every replacement choice must comply; untouched noncompliant history remains grandfathered. |
| Routine play mutation | HP, resources, notes, conditions, and quantity/equipment/container changes to an already-admitted item identity remain writable despite grandfathered violations, subject to normal invariants. |

Existing noncompliant characters remain playable and are visibly flagged. "Playable" includes ordinary rolls,
rests, resource use, damage/healing, notes, and other state changes that do not introduce a governed choice.
The flag must identify the relevant rule and entity; a generic red badge is insufficient.

New builds, level-ups, Quick Builds, respec replacements, and any other newly selected governed content must
comply. Candidate lists should hide or disable invalid options with an explanation, but the final commit is
validated again. A stale, bypassed, or incomplete browser filter cannot create a valid write.

An import command whose `(owner, campaign, clientImportId)` already names an active character is an exact replay:
after authorization and import-key locking it returns that existing character without evaluating the discarded
incoming document against a newer policy. Reactivating an archived import is a new admission and must satisfy the
current content policy and version fence.

Content is never auto-removed. No policy activation or evaluation may delete or replace a species/race, class,
subclass, feat, feature, spell, item, language, or stored choice. Remediation is an explicit user action. The
system may offer rebuild/respec guidance, but it does not mutate until the player confirms a supported flow.

### Inventory and item-identity boundary

Policy sensitivity follows item identity, not the name of the route or the shape of the storage mutation.
An item identity is the canonical content identity used by the item catalog (normally `name|source`, together
with edition when the resolved entity declares one) plus provenance needed to distinguish a campaign-brew
entity/version. Quantity, currency value, equipment/attunement state, and container position do not create a
new content identity.

An **already-admitted character content identity** is one present in that character's prior authoritative
document. The evaluator compares canonical `kind + uid` multiplicity; mutable provenance fields cannot create a
grandfather exception.

The boundaries are:

- Changing quantity, equipped/attuned state, or container placement for an already-admitted identity may remain
  a routine mutation, subject to inventory, lease, revision, ownership, and recalculation invariants.
- The custom-item editor blocks a newly unknown campaign identity before local state changes. Editing an existing
  item preserves its source identity; an unchanged grandfathered identity remains editable, while renaming an
  off-policy custom identity remains a new blocked choice. Custom backgrounds follow the same pre-mutation gate,
  and prose-only equipment-pack entries inherit the pack source rather than inventing a personal source.
- Player-authored content is not catalog content (amended 2026-11, GD-FIND-015). An item or background that
  the Character Sheet's custom builders mark `_isCustom: true` with exactly `source: "Custom"` is admitted
  without source, edition, or catalog checks, because no site or brew catalog can describe it. The exemption is
  deliberately narrow: classes, subclasses, feats, features, spells, species, and any custom-flagged entity
  claiming a real or brew source remain fully governed, and unflagged `Custom` content is still unknown.
- Introducing a new item identity is a governed delta. This includes direct character document patches, DM
  grants/awards, accepted transfers into characters, import adjuncts, batch commands, and stale or bypassed
  clients. It must satisfy the current source/edition policy.
- A character import, campaign attach/move, or whole-document admission may grandfather its existing item
  identities only through the explicit compatibility/admission flow. Adding another item to that admitted
  document later is not covered by the document's age.
- DM grants/awards and accepted transfers into characters cannot rely on picker or catalog filtering. Their
  server transaction pins/rechecks the active rules version and evaluates every introduced identity before the
  destination, audit, event, outbox, or receipt write commits. Awarding more quantity into an existing
  grandfathered stack is an existing-stack mutation, not a synthetic second identity, in both stores.
- Reserving a transfer out of a character remains an allowed removal. Reject/cancel restores the exact escrow
  to its source without a content-policy pin. A later accepted transfer from a party stash into a character is
  a new destination delta and does not launder a grandfathered identity.
- A stale policy pin returns `RULES_VERSION_STALE` before destination inventory state changes. Batch grants/awards and
  multi-item transfers are all-or-none: one blocked, unknown, stale, or malformed item rejects the entire
  policy-sensitive batch, so no subset of item identities is added.

Compliance reports for grandfathered inventory violations include the canonical item identity, rule, edition,
provenance classification, and `grandfathered` disposition. Reports never expose character names or private
document details through campaign events or member summaries.

### Shared evaluator boundary

The evaluator is a pure, data-only module usable by browser and server. It accepts normalized inputs and
returns a compliance report; it performs no fetches, DOM work, storage writes, toasts, or mutation.

Its adapters provide:

- the pinned catalog and active policy;
- canonical entity facts (`uid`, `source`, `edition`, entity kind, and grant provenance);
- the prior and candidate normalized character choice projections;
- the operation surface and policy version pin;
- the active brew bundle hash/manifest needed for content identity.

The browser uses the evaluator for previews, candidate projection, explanations, and pre-submit checks.
`filterByAllowedSources()` and future edition/species filters are projections of evaluator results, not separate
rule implementations.

The server is authoritative for Hub writes. For a brand-new character it evaluates the complete governed
choice projection. For an existing character it compares the prior accepted document with the candidate and
evaluates newly introduced or replaced choices, including item identities hidden inside document patches.
Grant, award, transfer, and stash adapters project their transactional before/after state through the same item
identity classifier and evaluator. A routine patch with no policy-sensitive delta remains valid even when the
full character report contains grandfathered violations.

If a policy-sensitive delta cannot be classified safely, the server rejects that delta with a stable policy
error and a compliance report. It must not convert an evaluator failure into success. Unknown or unsupported
rules never get an Enforced label: existing play remains available, while new policy-sensitive choices require
a compatible client/server/catalog before they can commit.

Browser and server run the same rule fixtures as golden contract vectors. Equivalent normalized inputs must
produce equivalent `status`, violations, dispositions, and blocking result. The server may append authority
metadata, but it may not use a weaker rule implementation.

### Compliance report

Character reports return this deterministic bounded version-1 shape:

```json
{
  "version": 1,
  "rulesVersionId": "rules-version-uuid",
  "total": 1,
  "findings": [
    {
      "ruleId": "content.sources.allowed",
      "code": "CONTENT_SOURCE_NOT_ALLOWED",
      "disposition": "grandfathered",
      "provenance": "user_choice",
      "entity": {
        "uid": "Example Subclass|HBX",
        "source": "HBX",
        "edition": "2014",
        "kind": "subclass"
      }
    }
  ],
  "isTruncated": false
}
```

Findings are sorted by stable kind and UID, capped at ten on server summaries and six in the Character Sheet
warning. Mutation reports use `blocking`; loaded-character reports use `grandfathered`. The Character Sheet
turns each finding into actionable safe text explaining that the identity may be kept, used, or removed but
cannot be added again. The server exposes counts and rule IDs, not character names or authored document text.
A blocking `CONTENT_POLICY_VIOLATION` rejection returns this report in `details.report` only to the requester
whose submitted document introduced those identities, so naming them reveals nothing the requester did not
send and no hidden campaign state. Browser surfaces turn it into a bounded message (first five identities by
kind, name, and source, then "and N more") with the fix: ask the DM to add the homebrew that provides an unknown
source to the campaign homebrew, ask the DM to allow a disallowed source/edition/species, or remove or replace
the content.

Amended 2026-11 (game-day findings GD-FIND-011 and GD-FIND-015, campaign content option A1): campaign brew
availability now has an explicit "none" state. DM/co-DM `POST /api/campaigns/:campaignId/brew-versions/deactivate`
clears the active pointer under a stale-version fence (`expectedBrewBundleVersionId`, `409 BREW_VERSION_STALE`)
and emits `brew.deactivated`; the immutable version is retained and can be activated again through the existing
activation route. Removal follows the same rules as activating a smaller bundle: new identities are evaluated
against the new catalog, existing characters are grandfathered, and no character is mutated. The rejection fix
text names the campaign page's **Campaign content** panel and differs by role (players ask their DM; DMs add it
there). No schema change was required.

Amended 2026-11 (stale-safe brew activation): `POST .../brew-versions/:versionId/activate` now requires
`expectedActiveBrewBundleVersionId` (`uuid | null`) and returns `409 BREW_VERSION_STALE` with
`details.activeBrewBundleVersionId` when it does not match, so a co-DM's concurrent publish or activation cannot be
silently replaced. Both browser publish paths fence activation on the version the DM composed against; creating a
version stays unconditional. An omitted precondition fails closed (`400`). Create, activate, and remove re-check
current DM/co-DM authority before replaying a stored receipt. Protocol 6, no capability, no migration.

Amended 2026-11 (rules replay authority): rules mutations follow the same contract. Legacy create and activate,
policy publish, and policy rollback activation re-check current DM/co-DM membership and active campaign status
before replaying a stored receipt (publish again before a resumed receipt), in both stores, so a demoted or removed
former DM, or a caller of an archived campaign, receives the fresh request's bounded error rather than the stored
outcome. A still-authorized exact retry keeps the original outcome. Protocol 6, no capability, no migration.

### Version pinning and migration

Every campaign page pins the complete active tuple:

`campaignId + rulesVersion.id + rulesVersion.version + rulesVersion.schemaVersion + catalogVersion`

Policy-sensitive browser submissions include the pinned `rulesVersion.id`. The server evaluates against the
currently active version inside the authoritative transaction. If the pin is stale, it returns
`RULES_VERSION_STALE` with the current version; the browser refreshes candidate lists and
asks the user to review the affected choice. No destination item, accepted-transfer resolution, event, or
receipt in a policy-sensitive batch is partially committed. Transfer escrow already reserved by an earlier
proposal remains safely rejectable/restorable. Routine play mutations with no governed-choice delta are not
discarded solely because a DM changed policy during the request.
PostgreSQL admissions that also establish carry authority take the campaign write lock at their first policy read;
they never upgrade a shared campaign-row lock after another concurrent admission has acquired the same lock.

Rules schema version 1 remains readable. A one-way adapter maps its seven keys to the stable TGTT catalog IDs for
projection/reporting. The adapter does not mutate historical `rules_versions` rows and does not claim source,
species, or edition enforcement that schema version 1 never represented.

Schema-version-2 policies published before carry-weight and encumbrance-tier enforcement remain readable with
their recorded `advisory` modes. Read-time normalization preserves those modes and never rewrites the immutable
row; the policy editor upgrades only its mutable publication draft and shows the mode change explicitly. New
publication requires the current enforced modes.

Structural changes create a new policy `schemaVersion`. Semantic or parameter changes to one rule create a new
`ruleSchemaVersion`. Catalog copy changes that do not alter semantics create a new `catalogVersion`. An
activation is refused if an enforced rule is unknown, incompatible, contradictory, or not implemented on all
required authoritative surfaces.

### Caching and context-switch teardown

An evaluator cache key includes at least:

`campaignId + rulesVersion.id + policy schemaVersion + catalogVersion + brew contentHash + evaluatorVersion + subject revision/fingerprint + surface`

Candidate caches additionally include normalized choice identity and the personal display-filter revision.
The rules version ID, not just its campaign-local integer, is the policy identity.

Changing campaign, rules version, brew version, character, character revision, evaluator version, or catalog
version invalidates affected entries. `HubCampaignContext` owns the activation lifetime. On deactivation or
switch it must:

1. abort in-flight context loads and policy previews;
2. clear `HubBrewContext` temporary brew;
3. clear the Character Sheet campaign settings projection;
4. clear evaluator, candidate-filter, and compliance-report caches;
5. dismiss or invalidate dialogs built under the old policy pin;
6. remove campaign-scoped subscriptions/listeners before activating the next context.

Late results carry their context generation and are ignored if it no longer matches. No campaign policy,
report, or brew-derived candidate may appear in another campaign or in local mode. Realtime DM refreshes route
through the owning `HubCampaignContext`, clear the temporary overlay before fetching, and require the exact
rules/brew identities announced by the event or resync cursor. Cursor comparisons use the context actually applied
to the Board, not concurrently fetched campaign metadata.

### Rollback

Rollback activates a previously stored immutable `rules_versions` row; it never edits or deletes the newer
row and never rewrites character data. Activation emits the existing audit/event/outbox evidence and invalidates
all policy caches. Open clients receive or discover the new active version, discard stale candidate decisions,
and recompute compliance.

A deployment rollback is permitted only while the deployed server can read every active policy schema and
catalog version. New schemas/catalogs must be deployed in read-compatible mode before activation. Draft choices
created under a rolled-back version are re-evaluated before commit.

## Acceptance gates

No catalog entry may move to aggregate `implemented`, and no UI may call it Enforced, until all applicable
gates pass:

- **AG-01 Catalog:** unique stable IDs; closed parameter schemas; rule/catalog version fixtures; dependency and
  contradiction validation.
- **AG-02 Migration:** schema version 1 adapter fixtures; immutable historical rows; unsupported future schema
  behavior; read-compatible deploy and rollback proof.
- **AG-03 Evaluator parity:** browser/server golden vectors cover compliant, blocking, grandfathered,
  advisory, unknown, intrinsic grant, contradictory, admitted-item, and newly-introduced-item cases across
  direct patch, grant/award, transfer, and party-stash projections.
- **AG-04 Character preservation:** policy activation, context switch, rejected import/attach/copy/move, and
  rollback never auto-remove content or persist campaign projections into character JSON; rejected/cancelled
  transfer escrow restores exactly to its source.
- **AG-05 Existing play:** a noncompliant existing character is visibly flagged and can perform routine play
  mutations, including allowed changes to an admitted item, without weakening authorization, lease, revision,
  inventory, provenance, or schema checks.
- **AG-06 Choice surfaces:** Builder, Level Up, Quick Build, and supported Respec paths filter/explain invalid
  candidates and revalidate the final delta.
- **AG-07 Server authority:** new-character and policy-sensitive write tests prove browser bypass, stale policy
  pins, malformed reports, and unknown enforced rules cannot commit; cross-route parity covers direct character
  patch, DM grant/award, transfer, and stash flows, including all-or-none multi-item batches.
- **AG-08 TGTT composition:** campaign precedence, personal fallback, master/subrule dependencies, transient
  projection, and existing `CharacterSheetState` calculations are covered without duplicate formulas.
- **AG-09 Lifecycle/cache:** rapid campaign/rules/brew/character switches prove abort, generation fencing,
  listener teardown, and no cross-context cache leakage.
- **AG-10 Product evidence:** accessible labels distinguish Enforced, Advisory, Unavailable, grandfathered
  violations, and informational notes; telemetry/audit evidence identifies rule and version without character
  secrets.

The PR implementing a rule must name the gates it satisfies and link browser, server, migration, and surface
tests. Documentation or a UI filter alone is never implementation evidence.

## Rule-by-surface matrix (D0, 2026-11-27)

The [campaign rule-by-surface authority matrix](../campaign-rule-surface-matrix.md) records, with citations,
where each catalog rule is configured, calculated, mutated and rolled. It found these facts:

- Only the three content rules plus carry weight and encumbrance tiers are checked on server writes.
  `tgtt.enabled`, `rules.exhaustion.system`, `tgtt.jumping`, `tgtt.linguistics-bonus` and `tgtt.critical-rolls`
  remain advisory. Their `characterWrite` surface is planned; their math runs only in the browser; and no roll is
  server-authoritative. (The D0-F9 addendum below later added an identity fence for their writes.)
- The policy layer adds no formulas, as intended. However, the Party Tracker and the Character Sheet PDF each
  still have their own copies of the jump, linguistics, exhaustion and critical-roll math, and these do not always
  agree with `CharacterSheetState`. AG-08 is therefore not yet met for those surfaces.
- Thelemar exhaustion is not made inert when `tgtt.enabled` is false. Schema-v1 and rollback paths can activate
  that combination (point 5 above was corrected for this).
- This ADR previously said "six" settings. There are seven, including encumbrance tiers; the text above is
  corrected.

Slices D1-D5 in the [game-day backlog](../game-day-backlog.md) address the findings. Until a slice ships with
server and parity evidence, its rule stays advisory.

## D1 note: configured vs effective values (2026-11-27)

This note records decisions only. The accepted contract above is unchanged.

- **Legacy ungated exhaustion is preserved** (reversed by the D4 addendum below). A schema-v1 (legacy) rules version may store `enableTgtt: false`
  with `exhaustionRules: "thelemar"`. Rollback may also activate one. Such a version keeps Thelemar exhaustion
  effective.
  - Forcing a different exhaustion system for existing legacy policies would silently change live play. Schema-v1
    overlays are the only campaign rules reachable in production while `HUB_CAMPAIGN_RULES_POLICY_ENABLED` is unset.
  - Instead, the browser explanation layer labels the value `legacyUngated` and tells the DM to republish the
    rules to choose explicitly.
  - Strict schema-v2 publication still rejects the combination.
  - Exhaustion semantics are D4's scope.
- **Closed compatibility is kept.** D1 adds no `ruleDecision`, `rulesVersion` or setting key and keeps
  `CAMPAIGN_RULE_EVALUATOR_VERSION` at `"1"`. Configured-vs-effective explanations are a client-only pure function
  of the existing envelope (`js/hub/hub-campaign-rule-explanation.js`). The server does not import it.
- **One fail-closed reaction.** When a rules version exists but no overlay can be built, the DM Screen now clears
  the campaign context and reports "campaign rules unavailable", as the Character Sheet already did. It no longer
  falls back silently to local settings.
- **Any installed overlay governs.** Any installed overlay makes the governed Party Tracker settings read-only. This
  includes a schema-v1 version without a decision.

The [matrix D1 status](../campaign-rule-surface-matrix.md#d1-status) lists finding-by-finding outcomes.

## r14 note: production switch (2026-11-28)

This note records a deployment change only. The accepted contract above, including the D1 note, is unchanged.

- Through r13, `compose.hub.yml` did not pass `HUB_CAMPAIGN_RULES_POLICY_ENABLED` to the BFF. The D1 note's
  "while `HUB_CAMPAIGN_RULES_POLICY_ENABLED` is unset" described that production configuration.
- Starting with r14, `compose.hub.yml` passes it with a default of `false`, so a deploy alone leaves it off.
  Enabling it in production is a separate, approved operator step in the host's `.env.hub`, described in
  [operations](../operations.md#campaign-rules-policy-switch). This ADR does not record that production has it
  enabled. Verify the enabled state on the host.
- `deploy/hub/release.sh` refuses an ambient value in the invoking shell. When it starts the qualified recovery
  fallback it pins the switch off for fallback B, which was qualified with the switch off, and derives it for a
  protocol-7 fallback from the states that fallback was qualified with (see
  [qualified fallback switches](../runbooks/deploy-promote.md#qualified-fallback-switches)).

## D4 addendum: Thelemar exhaustion follows the TGTT master (2026-11-29)

This addendum reverses one D1 decision. The accepted policy contract, the closed envelope and the authority
model are unchanged.

- **Reversed: "Legacy ungated exhaustion is preserved."** Thelemar exhaustion is a TGTT rule. Whenever the effective
  `enableTgtt` is off (campaign overlay or personal settings), a configured `thelemar` is inert and `2024` exhaustion
  applies. A missing master counts as on, as for Linguistics (D3) and critical rolls (D5).
  - The gate lives at the point of use, in the shared pure module `js/rules/rules-exhaustion.js`
    (`getEffectiveExhaustionSystem`). The Character Sheet (and so the server projection, which runs it), the
    Party Tracker and the explanation layer use it.
  - The evaluator output, the overlay and the stored rules versions still carry the configured `thelemar`.
    `CAMPAIGN_RULE_EVALUATOR_VERSION`, the wire keys, the protocol and the carry settings digest are unchanged, and
    no data is migrated. Re-enabling TGTT restores Thelemar exhaustion.
  - The explanation row reports `inert` with effective `2024` and says why. The `legacyUngated` state is removed.
  - Why reverse: the D1 trade-off kept live play stable but left a campaign with TGTT off applying TGTT math, which
    is the D0-F1 truthfulness gap. The Sheet already moved personal exhaustion to `2024` when a player turned the
    master off, so the campaign path now matches what players already saw.
- **Release note:** a schema-v1 campaign stored as `enableTgtt: false` + `exhaustionRules: "thelemar"` (or an
  activated rollback to one) now plays 2024 exhaustion: −2 × level to d20 Tests, −5 ft × level Speed, death at 6,
  no DC penalty. A character above level 6 counts as dead until the level is lowered; stored levels are not
  rewritten.
- Exhaustion stays **Advisory**: no server write checks the level or the system (D0-F9), the projection keeps a raw
  level (D0-F10), and 2014 tiers are not modelled (D0-F11). See the
  [matrix D1 status](../campaign-rule-surface-matrix.md#d1-status). (D0-F9 was later resolved by the addendum
  below; the level is still not range-checked.)

## D0-F9 addendum: the server fences rule-governed character writes (2026-11-29)

This addendum changes the authority model for advisory rules. Before it, only carry writes were checked against the
campaign rules version. The policy envelope, the catalog shape, the evaluator and its output, the protocol and the
storage are unchanged.

- **Decision.** A campaign character PATCH against a schema-v2 rules version that changes a rule-governed field must
  name the active rules version: the top-level patch `rulesVersionId`, or a campaign `carry.basis.rulesVersionId`.
  Governed fields are `exhaustion`, `languages`, `settings.enableTgtt`, `settings.exhaustionRules`, every TGTT
  sub-rule setting, and the rule-created Linguistics `customSkills` rows. A stale or missing identity fails with the
  existing `POLICY_VERSION_STALE` (409) before any write, event, receipt or revision bump. One pure guard,
  `assertCampaignRuleGovernedWriteFence`, serves both stores; PostgreSQL reuses its existing rules-version lookup.
- **Grandfathering.** Only changed values are fenced. Schema-v1 versions, non-campaign characters and unchanged
  fields (including a stored level above the current cap) are unaffected.
- **Identity, not values.** The server does not range-check the exhaustion level. Stored levels are never
  re-clamped (D4), the Sheet lowers a grandfathered over-cap level one step at a time, and a stale browser rebases
  its values after `POLICY_VERSION_STALE`. A range check would turn that retry into a definitive rejection and could
  block every later save. Every surface clamps through `clampExhaustionLevel` instead.
- **Scope.** Creates are covered by the carry fence and content-policy admission; clone, attach and move copy
  governed fields unchanged; no semantic operation writes one. A future semantic exhaustion operation must clamp
  with `clampExhaustionLevel`.
- **Catalog.** `characterWrite` is `implemented` for `tgtt.enabled`, `rules.exhaustion.system`, `tgtt.jumping`,
  `tgtt.linguistics-bonus` and `tgtt.critical-rolls`. Their product status stays **Advisory**: the fence makes
  writes current with the policy; it does not validate them against it. The evaluator consults surface status only
  for enforced selections, so its output is unchanged.
- **Release note:** an older client that changes a governed field on a schema-v2 campaign without a rules identity
  now gets 409 and must refresh. Current clients already send the identity and recover by refresh and rebase.

Details and evidence: [matrix, D0-F9 governed-write fence](../campaign-rule-surface-matrix.md#d0-f9-governed-write-fence).

## Consequences

- Campaign rules become explainable, version-pinned data rather than a growing bag of booleans.
- Existing characters and local mode remain safe from destructive policy changes.
- Browser filtering improves UX, while the server remains authoritative for online policy-sensitive writes.
- The same evaluator can serve Builder, Level Up, Quick Build, Respec, Hub previews, and server deltas.
- Rule rollout is slower because enforcement requires parity and surface-completeness evidence.
- The Hub must retain compatible catalogs/adapters for active and rollback-eligible policy versions.

## Rejected alternatives

- **Treat the existing settings object as enforcement:** it has no stable rule metadata, surface status,
  compatibility, or authoritative delta semantics.
- **Use content filters as authority:** filters can be stale, bypassed, or incomplete and cannot protect API
  writes.
- **Reject every save from a noncompliant character:** this would make grandfathered characters unplayable and
  block unrelated HP/resource changes.
- **Automatically remove forbidden content:** destructive, hard to reverse, and incompatible with full
  character documents.
- **Copy TGTT calculations into the evaluator/server:** creates divergent rules math and breaks
  `CharacterSheetState` as the calculation source of truth.
- **Float policies to the newest catalog/rule schema:** changes campaign behavior without a new immutable rules
  version and makes rollback non-deterministic.

## Amendment: DM peer-targeting switch (DEC-TARGET-POLICY) — catalog 2

> **Status:** Implemented locally on branch `truemichato-hub-targeting-policy`; unreleased, **not merged, not
> deployed, not enabled**. Protocol stays 6, the schema/migration ledger stays at 0014, and no HTTP route was added.

**Decision.** The catalog gains one optional rule, `peer-targeting.enabled` (`enabled`: boolean, default `true`,
category `play`, lifecycle `implemented_enforced`). It is the DM/co-DM term of every peer-targeting capability:

```
family capability = DM switch AND operator gate AND rules readiness AND protocol support AND target eligibility
```

The switch only restricts. It never enables a family that the operator gates (`HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS`,
`HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS`) has not enabled, and it does not change target eligibility or projection privacy.

**Two authoring surfaces, one meaning.** The rules-policy manager is gated by `HUB_CAMPAIGN_RULES_POLICY_ENABLED`,
so the switch is also an optional key, `peerTargeting`, of the always-on schema-1 settings object published through
`POST /api/campaigns/:campaignId/rules-versions`. Both surfaces normalize to the same effective value:

- A schema-1 `peerTargeting: false` adapts to a policy selection `peer-targeting.enabled = false` (enforced).
- A schema-2 Off policy projects back to schema-1 settings with `peerTargeting: false`.
- `true` is the default and is never stored. An absent key or rule means **On**, so untouched campaigns keep the
  current eligibility (the decision owner's legacy-preserve default).

**Optional rules and minimum-catalog stamping.** This amends the "closed catalog" rule above. A rule may be marked
optional; an optional rule at its default value is dropped during normalization. A stored policy records the lowest
catalog version that defines every rule it carries. So only a policy that actually stores
`peer-targeting.enabled = false` is stamped `catalogVersion: 2`, and every other policy stays byte-identical
catalog 1. Readers accept catalogs `[1, 2]`. A catalog-1 policy that names a catalog-2 rule is rejected as an
unknown rule, so a policy cannot claim a catalog older than its rules.

**Unified catalog 2 (r15 integration).** ADR 0021 independently introduced a catalog 2 for its
`inventory.stash.self-service-withdrawals` rule. The two are one catalog: catalog 2 = catalog 1 +
`peer-targeting.enabled` (default `true`) + `inventory.stash.self-service-withdrawals` (default `false`). Both are
optional rules under the same mechanism (per-rule minimum catalog plus default-drop), so a policy is stamped
`catalogVersion: 2` iff it stores peer targeting Off and/or the stash opt-in On. Readers treat an absent stash rule
as approval required and an absent peer-targeting rule as On. `GET .../rules-policy` always serves catalog 2 with
peer targeting; the stash rule (and its `inventory` category) is offered, and accepted by `POST`, only while
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` is set.

**Off semantics: lazy invalidation through existing states.**

- New singular source-cost proposals and new multi-target operations fail with `CAPABILITY_UNAVAILABLE` (409) and
  record no command, receipt, event or audit row.
- At acceptance (singular) or finalization (multi), pending work moves to the existing terminal `failed` state with
  the private code `POLICY_VERSION_STALE`:
  - Participants see the bounded `unavailable` code, and the source cost stays `not_consumed`.
  - No character revision, resource, slot, or Lay on Hands pool changes.
  - No `character.operation.applied` event is emitted.
  - The activation of the Off version already stales the rules pin of every earlier proposal; the explicit switch
    check is defense in depth.
- No status, reason value, or CHECK constraint was added, and activation does not actively sweep pending rows. This
  leaves the expiry/finalize machinery unchanged.
- Inbox, outgoing, detail and recovery reads and cancel remain available while Off.
- Exact command retries return the original historical acknowledgement.
- Re-enabling never revives work that already failed. New proposals then work again.
- Multi-target owner responses (approve/reject) are not gated; they cannot spend anything, and finalization
  re-checks the switch.

**Compatibility.**

- Older browsers evaluate schema-1 rules without a catalog check, so a schema-1 Off version still installs the
  campaign context for them. Server-projected capabilities are already `enabled: false`, so old clients fail closed
  for targeting.
- A schema-2 catalog-2 policy makes an old browser evaluator return `RULES_CATALOG_UNSUPPORTED`. That blocks only
  the rules overlay, and it is reachable only while the policy-manager routes are enabled.
- Fallback release `hub-fallback-2026-10-30` (schema 0014) does **not** tolerate the new values:
  - Its `js/hub/hub-campaign-rules.js:363-365` (`assertOnlyKeys`) and `server/src/campaign-content.js:145-146` reject
    the unknown `peerTargeting` key with `RULES_INVALID`.
  - Its catalog check rejects `catalogVersion: 2`.
  - Its read paths re-normalize stored rules through `getPublicCampaignRulesVersion`.
  - Result: after a rollback, an **active** Off version breaks that campaign's context, and a **historical** Off
    version breaks the rules-version listings that include it.
- Mitigation: before rolling back to that fallback, have the DM turn targeting back On (which publishes a clean
  seven-key version), or roll forward instead. See the
  [peer source-cost runbook](../runbooks/peer-source-cost-rollout.md#dm-campaign-targeting-switch).
- Residual risk: historical Off rows remain, because rollback never edits rules rows.
- Per the Rollback section, this release must be deployed and be the rollback floor before DMs use the switch.

**Verification.**

- `HubPeerTargetingPolicy.test.js` covers the store and route outcomes in Memory and PostgreSQL.
- The real-stack `test/e2e/hub/peer-targeting-policy.spec.ts` uses independent DM, caster and target users, and
  covers both the manager and the legacy schema-1 surface. It asserts:
  - catalog-1 On and catalog-2 Off identities;
  - open-Sheet withdrawal and restoration without a reload;
  - 409 `CAPABILITY_UNAVAILABLE` with no spend;
  - pending-request failure as `unavailable`/`not_consumed`;
  - no revival after re-enabling.
- See [testing](../testing.md).

**Residual risks.**

- A DM can reactivate an older On version by id. That is an intentional DM action and needs a fresh proposal.
- Finalization while Off is attempted and then fails terminally, rather than being hidden by the client.
- Multi-target views show a terminal failed finalization without a public reason code.
