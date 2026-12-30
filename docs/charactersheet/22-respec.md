# Respec Workspace

The Respec tab is a transaction-based progression editor. It reconstructs the
opportunities a character should have received at each level, including choices
which were skipped or never recorded. Safe changes and partial repairs can be
applied while unchanged pre-existing problems remain explicitly visible.
New, worsened, or edited-still-invalid choices must be repaired first.

## Architecture

The workspace separates discovery, mutation, comparison and presentation:

| Layer | File | Responsibility |
|---|---|---|
| Progression contract | `charactersheet-progression.js` | Builds the level-by-level decision manifest, assigns stable semantic keys, normalizes legacy history, validates selections, and projects decisions back to compatibility `choices`. |
| Transaction engine | `charactersheet-respec-engine.js` | Owns the candidate manifest, validates and reviews the draft, commits through Page, and retains one guarded Undo snapshot. |
| Change review | `charactersheet-progression-review.js` | Compares mechanical results on detached states and presents the details and any loss confirmation. |
| Workspace UI | `charactersheet-respec.js` | Renders the timeline and attention states, opens decision editors, performs candidate-only mechanics, and exposes Cancel, Review, Apply, and Undo. |

The live `CharacterSheetState` is never used as the editing surface. Opening
Respec copies the raw data into a detached State. All controls target that
candidate until Apply succeeds. An untouched candidate refreshes if the live
character changes before editing begins; a dirty candidate is never replaced
silently. A refresh also waits for an in-progress edit. Switching characters
hides another character's draft, even when both have the same name. Switch
back to review the choices, or confirm **Cancel Draft** to discard them.
Changing or reloading the live character invalidates Apply: review the draft
and start again from the current character rather than overwriting newer edits.

Discovery reads the filtered spell catalog once per manifest, not once per
character level. Each decision still owns a detached list of its legal
options. The next build reads the current sources again. The Replicate Magic
Item catalog is built only when a plan opportunity or its diagnostics need it.
When a clean draft is rebuilt, the first validation uses the issue snapshots
captured in that same operation. A subsequent render or Apply compares the
full choices again, including changes made in place.

### Starting ability scores and species

The Character Base card exposes **Edit Starting Ability Scores** with Standard
Array, exactly 27-point Point Buy, and Manual Entry (whole numbers from 3 to 18).
These are starting base scores, not final totals. The preview separates recorded
later gains, other base adjustments, and the origin bonus channel. Missing
creation history is labelled incomplete but does not disable editing.

`getStartingAbilityDistribution()` reads recorded creation evidence when
available. `stageStartingAbilityDistribution({method, scores})` changes only
that baseline and preserves actual later acquisition deltas, including a zero
gain at an ASI cap, independent bonus channels, and unknown adjustments.
The stable `base:ability-scores` configuration survives species replacement.
Receipt coordinates are rebased without recomputing or unlocking capped gains.
Unchanged incomplete children of a still-legal acquired feat remain visible
when only its unselected alternatives change eligibility; genuinely new
prerequisite or choice failures still block Apply.

**Change Species** uses a second isolated origin draft, like Change Background.
It exposes new ability, language, proficiency and spell decisions, including
background ability obligations which become applicable when the new species
has no racial ASI. A weighted distribution preserves each pick's amount and
requires distinct abilities. Multiple authored distributions are alternatives:
select one branch, never all of them. Switching branches reverses only its
owned receipts. Fixed alternatives without evidence of the selected branch
produce an actionable replacement error rather than subtracting every branch.

Grouped legacy species-language selections are normalized only for their exact
descriptor group and evidenced scalar languages. Their corrected receipts and
normalization marker survive rediscovery and save/reload, even if the choices
are invalid against today's catalog. Species fallback ownership is excluded
only where the exact decision selection and receipt prove that language grant.
Independent background/class/manual overlap and unreceipted legacy languages
remain preserved. Cancel discards the inner draft; Change Species stages it
in Respec; only the outer Apply changes the live character.

For species `anyStandard` slots, discovery uses the same **Standard** group
as the sheet's language picker. With Thelemar priority, Lexalian qualifies;
Old Common does not. A recorded PHB standard language stays legal in its
original slot, not as a new option in unrelated slots. Explicit lists,
fixed languages and the number of picks are unchanged.

For a single unnamed, innate-only `additionalSpells` block with an ability
choice, Builder offers **Innate Spellcasting Ability** on the species step.
The choice is separate from ability score increases. It applies when the
spell unlocks (for example, Wind Caller at level 3) and is recorded as a
configuration, not a score bonus. A missing choice is not inferred from the
class or from the first option, even when an older ledger automatically
listed Intelligence. Respec uses the printing actually granted for a spell
without a specified source. It leaves independent copies alone and refuses
an ambiguous match.

### Structured acquisition choices

Class choice discovery also uses the existing structured acquisition parser,
so unnamed sibling references such as Blessed Strikes are editable without
mistaking at-use menus such as Cunning Strike for permanent acquisitions.
A legacy durable choice can supply the editor when compatibility
`choices.featureChoices` is absent. Replacement materializes that history and
keeps exactly one acquired option, clearing only the exact owner's pending
choice while preserving unrelated domain grants.

`getChosenBlessedStrikesOption({classSource})` returns the canonical chosen
option name or `null`. Scoped calls require an active, unique Cleric owner;
a cross-source definition must be declared by that class. Contradictory picks,
domain-only evidence, and foreign modern picks on a classic chassis are
unresolved. The unscoped no-class fallback exists only for uniquely recorded
legacy compatibility evidence, not for modern effect or trigger eligibility.
Missing acquisition-owner metadata and legacy definition-source aliases require
a single Cleric class; scoped calls never lend these ambiguous rows to multiple
Cleric sources. Exact owner metadata remains source-scoped, including a TGTT
owner using its declared XPHB definition.

### Partial repairs and Apply

`getValidation().isValid` still answers whether the character has any unresolved
errors. `canApply` separately answers whether this transaction introduces or
touches an unresolved error. The result retains all `errors`, dividing them into
`blockingErrors` and `carriedForwardIssues`; existing errors are not converted to
warnings or removed.

Baseline matching uses source-qualified semantic identity, selection, required
count, option/descriptor contract, provenance, receipt evidence, and the full
parent lineage. A resolved feat ancestor fingerprints its uniquely selected
legal option, not unselected alternatives whose eligibility can change during
score or species edits. The unresolved decision's own contract remains strict.
Generated IDs and chronological levels do not identify an
issue. Reordering a timeline can preserve the same class-level opportunity;
changing its owner, parent, contract, invalid selection, or required children
cannot. Explicitly editing an unresolved choice makes it a blocker even if its
final value happens to equal the original invalid value. Failed transactions
restore this touched-choice tracking along with the candidate and ledger.

An exact match with the original serialized decision and lineage needs no
sorting. If their JSON differs, compare normalized object keys and sort the
detached top-level options. Option order is immaterial; duplicates and
the order of arrays inside each option still count. The draft status and
base card share one validation result for a single synchronous render. Later
renders, Review and Apply recheck the draft, including changes made in place.

For example, repairing one of three missing choices may leave two unchanged
errors. Apply remains available, Review lists those errors separately from
blockers, and Apply asks for explicit confirmation listing what will remain.
The unresolved decision records, provenance, legacy pending queues, and repair
controls survive save and reopening Respec. A same-background dialog can repair
one existing family without demanding unrelated unchanged repairs; replacing
the background still requires all newly introduced background children.

A completely unassigned free-origin +2/+1 pair (no recorded picks, applied
origin bonuses, or owned child receipts) is also an unresolved choice, not
corrupt acquisition evidence. Its diagnostic is tied to the source-qualified
distribution owner. It may remain through an unrelated repair only while the
whole free-origin choice graph and both species/background parents are unchanged
and untouched. It stays visible alongside the missing ability children after
Apply and reload. New or touched origin choices, changed parents, and partial,
contradictory, or unproven bonus evidence still block Apply.

Incomplete class/descriptor discovery, unavailable required catalogs,
unsupported saved decisions, and unsafe ledger replacement remain hard
failures, even if present before editing. An uncertain targeted legacy ASI
replacement is not grandfathered; unrelated changes do not require inventing
its missing acquisition evidence.

Apply never publishes an unconfirmed save. One-step Undo starts from the raw
live snapshot, not a migrated reload that could lose an unrelated resource. Failed graph and
background draft edits also restore their exact raw candidate data, including
invalid duplicate evidence, rather than silently normalizing it during rejection.

### Callback ASI receipts

For `asi`/`asiOrFeat` graph callbacks, a supplied version-1 receipt is retained
only after validating its exact source decision owner, allowed effect shape,
finite actual base-score deltas (including zero at a cap), and materialized
feature identities. Other callback families retain the existing receipt builder.
The receipt's `before` is the base score **after outgoing teardown, before the
replacement grant**, not the net pre-transaction score.

An exact outgoing delta receipt can establish that boundary. When a callback
owns a supported teardown which the engine cannot derive, it calls the
engine-provided `captureReceiptBaseline()` immediately after teardown and before
applying the grant. This observes the candidate directly; returning an
unverified intermediate `before` number is insufficient. Mismatched evidence
rolls back only the targeted transaction. The ASI application/eligibility helpers
remain the owning class-improvement subsystem.

An ordinary ASI with a retained `asiAndFeat` sibling also calls
`captureReceiptResult()` once, immediately after the ordinary grant and before
reapplying its paired feat. The ordinary receipt is checked against that observed
end, not the whole callback's final scores. Only the pre-existing, resolved,
source-qualified sibling at the same class acquisition may explain subsequent
ability changes. Its canonical feat choice and exact owned applied-effect deltas
must match the cap calculation and the complete remaining score vector; a
retained wrapper may be recomputed without changing its UUID. Missing, dishonest,
foreign-owner or untracked evidence rolls back the transaction. This preserves
the ordinary-ASI-before-paired-feat order without combining their receipts.
The paired ability choice is resolved from the exact original source-owned
record and must remain the same canonical option, cap and allocation. Equivalent
legacy scalar and allocation-map representations are accepted; a different
otherwise legal ability is not. Only own delta-map properties count as receipt
evidence, so inherited values which disappear on JSON save cannot justify a gain.
Original ownership may also come from exact source-qualified materialized feat
IDs. An older unkeyed wrapper is supported only when its unique exact feat UID
is declared by that same qualified class acquisition and no other resolved
decision claims it. Ambiguous, foreign or contradictory evidence is rejected
without requiring older valid saves to invent a source key.

Feature-companion setup follows the same isolation rule. Subclass replacement
runs `reconcileFeatureCompanionGrants({reason: "respecCandidate"})` against the
candidate only. A legal exact-owner setup and companion retain their stable
identity; a compatible EFA/TCE Battle Smith change uses
`rebindFeatureOwnedCompanion()`; losing the exact grant marks the candidate
companion inactive with lifecycle status `vanished` and leaves its setup
record inactive rather than deleting either. Atomic Apply reruns the same
idempotent reconciliation on the newly loaded live candidate before save.
Cancel therefore cannot deactivate, rebind, or otherwise mutate the live
companion.

## Progression Manifest and Ledger

`levelHistory` remains the chronological source of class assignment, but each
entry now carries a versioned `decisions` ledger in addition to the compatibility
`choices` object.

Each decision records:

- its character level and class level;
- the decision family and source feature;
- the required selection count;
- the current selection;
- one of `resolved`, `deferred`, `missing`, `invalid`, or `ambiguous`;
- a semantic key which excludes character level.
- graph provenance (`parentSemanticKey`, `rootSemanticKey`, acquisition key,
  selected grant identity, depth, and source path);
- a compact receipt for source ownership and reversible scalar/configuration
  effects.

Excluding character level from the semantic key is intentional. If the order of
two class levels changes, a choice follows the class-level opportunity which
created it instead of remaining attached to the old character-level row.

The manifest is rebuilt from the loaded class, subclass, optional-feature, feat,
spell, and skill catalogs. A required opportunity appears even when the old
history has no corresponding property. This is how skipped skills, tools,
languages, expertise, spell picks, subclasses, ASIs, feats, and other deferred
choices become repairable.

Most legal option catalogs exist only on the in-memory manifest. They are
re-derived when Respec opens and are not serialized into `levelHistory`,
preventing full spell, feat, and feature entities from inflating character
saves. Compatibility choices which are seeded directly from acquired feature
prose may retain a compact string option list until a generic descriptor owns
their discovery; they never persist full catalog entities.

### Nested decisions

**Change Background** edits a second isolated draft inside Respec. It exposes
the origin graph's required skills, tools, languages, ability distribution,
origin feat and selected feat/feature children through the existing inline
decision editor. Fixed grants are shown without unnecessary controls. PHB
racial ASIs suppress background ability controls; XPHB weighted distributions
and mixed-origin free +2/+1 retain their existing ownership rules.

Fixed ability replacement reads and writes only the origin bonus channel;
named/custom and direct bonuses are never folded back into it. Fixed authored
alternatives require an explicit distribution choice on acquisition. Its owned
fixed receipt is reversed once, preserving later independent adjustments.
An explicit distribution key selects that exact canonical branch before any
weight matching; two mixed fixed/variable alternatives can share weights while
granting different bonuses and child pools. Only keyless legacy selections with
one unambiguous weight match may use the fallback. An unknown key or ambiguous
fallback stays invalid and requires explicit repair instead of a default branch.
Applicable legacy alternatives without evidence of the selected branch produce
an actionable targeted replacement error rather than subtracting or applying
every branch. No such proof is required for background ability alternatives
which were inapplicable because the PHB race owns its own ability bonuses.
Changing a parent clears its old branch and requires the new children.
Cancel discards the whole background dialog, including staged child choices.
Change Background transfers the completed graph to the Respec candidate, not
the live character. Apply, save rollback and Undo remain engine transactions.

Background proficiency descriptors expand `any`, `anyStandard`,
`anyArtisansTool`, `anyMusicalInstrument` and `anyTool` to canonical catalogs
with the authored count. Exact recorded selections remain origin evidence;
missing legacy selections are repairable, not inferred from the complete
proficiency list. Fixed background grants use the source-qualified origin
owner; independent overlap and unrelated ability/item/custom bonuses survive
replacement. Selected and fixed origin feats retain nested child decisions.
Origin feat ability choices use the canonical exclusive option, count and cap,
including a recorded zero at the cap. Retargeting synchronizes the owning feat's
choices and actual applied-effect map; removing the background reverses only
that exact wrapper's remaining owned deltas, never an independent repeatable
instance with the same feat UID. Reversal requires each target delta to be an
own, finite numeric value, including an authoritative own zero at a cap;
inherited, missing or non-numeric proof is rejected with exact candidate rollback.

Origin feat spell children fulfill the existing pending-choice slots, preserving
the authored sibling `count`, daily/rest uses, recharge and spellcasting ability.
Choosing a caster is configuration, never a base ability-score increase. For
example, Sage's canonical Magic Initiate; Wizard requires two cantrips and one
level-1 spell, not one cantrip. Choices synchronize the owning feat's canonical
records, and reselection removes only the outgoing child grant.
Innate choices forward an optional stable `grantId` through `fulfillSpellChoice`;
their receipt identifies that exact copy, so an independently owned spell with
the same name/source retains its UUID, caster and remaining uses. Ordinary
fulfillment without a grant ID keeps the existing coalescing behavior. No new
spell ledger or blanket pending-queue cleanup is introduced.

Feature, feat, optional-feature, species, and background descriptors are
discovered recursively. A selected parent grant becomes the parent node for
its child decisions, so paths such as `Divine Order → Thaumaturge → cantrip`
and `Lessons of the First Ones → feat → feat choice` remain linked rather than
becoming unrelated level rows. The graph uses stable acquisition and semantic
identities, a bounded recursion depth, and visited tuples to detect cycles.
Only the selected branch is expanded; legal catalogs are still transient.

Origin decisions live in `characterBase.decisions` and use `base:` semantic
keys. They are not stored in the level-1 class row, which means changing or
removing the first class level cannot orphan species/background choices.
Legacy level-1 origin copies remain readable and are migrated to the base node
without losing user selections.

Origin ASI ownership follows the selected species/race's ability data, not
the class edition: a race with its own ASI (including PHB races paired with
XPHB classes/backgrounds) owns its racial picks, while an ASI-less species
may receive bonuses from its background. Source-qualified Builder racial
choices such as `selectedAbilityChoices["Half-Elf|PHB"]` retain *both*
`choose_0_0` and `choose_0_1`; Respec keeps them as one two-pick origin
decision with reversible bonus receipts. Present owner-qualified choices,
including incomplete ones, take precedence over an older saved decision;
an incomplete pair blocks Apply rather than inheriting a stale second pick.
Changing species choices through the full picker replaces the prior racial
selection and receipt instead of restoring the old decision. The Base card
shows the fixed and chosen racial bonuses. When Tasha's reassignment is
explicitly recorded, the chosen distribution replaces the race defaults;
Respec does not infer Tasha choices from total scores on older saves.

When the race does not provide an ASI, background ability alternatives are
represented as a required distribution parent with weighted ability children.
For example, the 2024 `+2/+1` and `+1/+1/+1` alternatives are one mode
opportunity, not two independent ability choices. Selecting a mode creates
only its required children; changing the mode removes the previous children
and reverses only their receipt-owned bonus deltas. Legacy saves without
`backgroundUserChoices.selectedAbilityBonuses` remain explicitly incomplete
instead of inferring ownership from aggregate ability bonuses, and the Base
card links to the existing background editor to complete the missing history.
An ASI-granting PHB race ignores the XPHB background's weighted picker.
For an ASI-less XPHB species paired with a background without an ASI, Builder's
free +2/+1 is a separate, species-keyed origin distribution, **not** an ASI
granted by that background. Its two weighted children read the exact recorded
`backgroundUserChoices.selectedAbilityBonuses` picks and own reversible bonus
receipts. Respec's Change Background editor can reselect the pair on the same
background; changing to another no-ASI background carries the pair over
automatically. Changing to an ASI-granting background instead removes only
the free pair and requires a legal choice from the new background. Other
ability-score contributors remain untouched by these free-pair changes.
Canonical Builder saves with complete picks and applied bonuses but no
bonus-owned receipts acquire them on the isolated Respec draft. Partial or
contradictory recorded picks/bonuses block Apply with a restore-from-backup
diagnostic rather than filling in a missing ability from total scores.

Fixed species/background feats are also origin child decisions, even though
the player does not choose them. Their semantic key is derived from the origin
entity and feat UID, and the materialized feat plus its modifiers/resources
are recorded in the decision receipt. Legacy saves adopt an existing exact
feat in place rather than adding a duplicate; the feat is marked with its
origin owner and remains at character level 0. If a later level opportunity
also records the same non-repeatable feat, both opportunities remain visible:
the fixed origin grant stays resolved, while the later selection is invalid
until the player chooses another legal feat. The later editor excludes feats
already granted by another documented owner, and replacement removes only
artifacts owned by that level decision, preserving the origin feat and its
exact modifiers/resources. This ownership does not infer a level for unrelated
orphan feats.

Mechanically present feats with no explicit origin, class-feature, or level
owner are preserved as **unplaced feat** records on the Character Base card.
Their stable semantic key is derived from the feat UID, while the record keeps
the existing feat ID, recorded subchoices, unknown subchoice fields, and an
exact materialized receipt. They have no acquisition level and are not matched
to an open ASI/feat opportunity by name. An unplaced feat with exactly one
ability-choice family exposes that choice as a stable child of the Character
Base record. Legacy recorded evidence adopts the feat's exact canonical
ability delta without changing the candidate score; replacement reverses only
that delta and preserves the parent-owned feat, modifiers, resources, ID, and
null-level provenance. Missing evidence remains a required incomplete choice
rather than being inferred.

The ability/proficiency/expertise shape used by Skill Expert is also supported
as three stable children of one unplaced feat record. Candidate adoption uses
the recorded feat choices to claim only the feat-owned +1, gained proficiency,
and expertise. The expertise catalog is recalculated from the candidate's
proficiencies after every staged skill change; a now-illegal expertise choice
remains visible as invalid and blocks Apply until repaired. Existing
independent proficiency or expertise sources are marked preserved, so replacing
the feat's selection cannot remove them. Other multi-family feat shapes and
their dependency rules remain separate transactions.

Manifest discovery must be complete before it replaces the saved ledger. If
class data is temporarily unavailable, Respec may report the discovery error,
but it preserves the existing decisions and `manifestComplete` state rather
than treating an empty degraded manifest as authoritative.

Every decision family must be registered in
`CharacterSheetProgression.DECISION_ADAPTERS`. The adapter declares its
discovery source, editor, validation contract, mechanics handler, and
compatibility projection. Manifest construction rejects an unregistered type,
so adding a new progression choice cannot silently create a read-only Respec
row.

The descriptor census also runs over production class/feature/feat data. A
required choice shape which cannot be classified or whose legal catalog is
missing blocks ledger replacement and is shown as an actionable Respec
diagnostic. A degraded catalog never silently replaces a saved ledger with an
empty one.

The executable adapter closure is checked against the loaded Respec and State
prototypes, including the concrete editor and family-specific apply/reverse
entry points. A module which is not loaded cannot make the closure check pass
vacuously.

### EFA Artificer Replicate Magic Item plans

Exact `Artificer|EFA` Replicate Magic Item plans are normal progression
decisions, not inventory entries. `charactersheet-artificer-plans.js` parses the
authoritative feature tables from `data/class/class-artificer.json`:

- fixed `{@item ...}` rows use the tag's canonical `name|source` identity;
  display aliases do not change identity;
- the starred level-2 common-item, level-10 uncommon-Wondrous-Item, and level-14
  rare-Wondrous-Item rows are repeatable wildcard categories;
- every wildcard pick still binds one exact source-qualified item, and that
  exact item cannot occupy another known-plan slot;
- stable acquisition slots are created at Artificer levels 2/6/10/14/18 for
  cumulative totals 4/5/6/7/8;
- an optional replacement opportunity exists at every Artificer level from
  level 2 onward. It records the target slot, previous plan, next plan, and
  prior replacement semantic key.

The decision types are `artificerPlan` and `artificerPlanReplacement`. Their
compatibility projections are `choices.artificerPlans[]` and
`choices.artificerPlanReplacements[]`. Each persisted receipt uses
`family: "artificer-plan"` and contains the opportunity, exact owner,
`decisionLevel`, acquisition-only `acquisitionLevel`, replacement-only
`replacementLevel`, stable slot, source-qualified plan selection, and
replacement lineage. Its only effect is a `configuration` receipt; Respec
apply/reverse is intentionally inventory-free.

Builder's higher-level handoff, Level Up, Quick Build, and Respec all use
`CharacterSheetArtificerPlanPicker`. The picker keeps edits local until
validation succeeds, supports search and fixed/wildcard filtering, disables
duplicate exact items, shows source/eligibility badges, and presents the old
and new plan together before a replacement commit. Cancel and invalid commit
paths do not change live or candidate state. The current target plan is also
disabled with an accessible explanation: choosing it is not a replacement, so
the player must use **Keep Current Plans** for the non-mutating path.

Legacy plan evidence with no exact source-qualified catalog identity is
preserved as `ambiguous` and remains repairable in Respec. It is never guessed
from a display name. `CharacterSheetState.getEfaArtificerPlanDecisions()`,
`getEfaArtificerPlanProjection()`, and `getEfaArtificerPlans()` expose the
ledger and current stable-slot projection for later consumers. These APIs
include only decisions owned by exact `Artificer|EFA`: at least one complete
top-level or `meta.owner` class pair must be exact, and every supplied class
name/source field across both locations must agree. Subclass and feature source
fields remain independent for mixed-source extensions.

This milestone stops at plan decisions. It does not create, grant, mutate,
remove, or expire replicated inventory items; those item-instance effects are
reserved for the separate M3 transaction layer.

Pending feature/spell queues remain compatibility caches, not a second ledger.
An item which existed when a draft opened but is not yet represented by a
decision is preserved and shown as a warning. A mutation which creates a new
unrepresented pending item is rejected and rolled back immediately. Once a
queue item has a source decision key, removing that decision consumes only the
matching queue item.

### Structured feature-choice replacement

Permanent structured feature options use
`CharacterSheetClassUtils.replaceStructuredFeatureChoice()` as their shared
mutation boundary. The transaction removes the exact prior materialized
feature and its owned effects, applies the replacement, updates
`chosenSubfeatures`, and rewrites both `choices.featureChoices` and its replay
snapshot. Acquisition flows may run it before the level-history row exists;
Respec supplies the existing decision and performs the call inside
`stageGraphMutation()`, which writes the replacement receipt and rolls the
candidate back on failure. A future rules-driven switch flow can use the same
transaction with history persistence and canonical synchronization instead of
maintaining a second model-specific state path.

The selected option keeps its source-qualified definition and reference for
lookup, even when the owning class uses a different source (for example,
`Cleric|TGTT` selecting `Thaumaturge|Cleric|XPHB`). The acquired feature and
chosen-subfeature record belong to the character's class, not the definition's
class source. Replacement removes an old definition-bound instance only when
its saved reference and active class identify a unique owner. When another
feature has the same name, removal keeps that other owner's resources,
modifiers, and name-only grants instead of treating the name as ownership.
The editor offers options from the active progression decision; legacy
fallbacks require a source-qualified parent in the owning class's catalog.

For `Barbarian|TGTT` Specialties at levels 1 and 6, Unyielding Might grants
proficiency bonus to **Might** (not Athletics); Lead the Pack grants that bonus
separately to **Athletics** and **Acrobatics**. These are fixed bonuses of the
selected parent feature, not selectable skill proficiencies or nested skill
decisions. Replacing either Specialty retires only modifiers linked to its
exact feature ID or parent decision key. A same-named bonus without provable
ownership, including a legacy class-feature bonus with a missing owner, is
preserved rather than removed by name. The Review dialog warns which skill
still has that bonus and asks the player to inspect the named modifier after
Apply; the warning alone does not block Apply. Other incomplete required
decisions still block Apply. An independent grant or a grant linked to a
different decision remains in place. Recalculation does not add a second
identical feature bonus when a legacy save contains only an unlinked copy, but
it keeps both bonuses when a distinct feature-owned copy was already present.
Respec retains that distinction from the start of the draft if the player
replaces a Specialty and later selects it again: reselecting cannot turn a
single unlinked bonus into two, and a separate original feature-owned bonus
remains separate. An orphaned bonus stays unattributed, so Review continues
to warn after reselecting the original Specialty; Apply never assigns it an
owner.

Fixed-proficiency fallback features ("gain X; if already proficient, choose
Y") expose their pending/resolved transaction as a normal `nestedTool`
decision. The descriptor carries the full feature/class/subclass source UID,
an exact acquisition key, and the subclass decision parent. Respec replacement
updates the transaction, pending queue, fulfillment marker, progression
ownership, and feature grant ledger atomically. It never matches by feature
label, and removing or replacing one owner preserves the same tool proficiency
when another exact owner or preserved source still requires it.

## Legacy Reconstruction

Old saves are normalized on load.

- Exact recorded history becomes a resolved decision.
- A uniquely reconstructable state value may be attached to its opportunity.
- A legacy known caster with materialized class spells but no recorded
  acquisition choices receives one current-repertoire decision for leveled
  spells and one for cantrips. Respec does not fabricate acquisition levels
  from the final spell list. Each cumulative decision owns its exact set so a
  replacement removes only that class decision's old spell.
- Recorded acquisition or replacement history still produces level-specific
  decisions and is validated against the spell level available at that level.
- A pre-manifest character with no tracked class spells or cantrips is treated
  as having left spell tracking unused. Its historical spell-acquisition rows
  remain explicitly deferred instead of blocking an unrelated Respec. The
  deferred marker is persisted so reopening Respec remains stable.
- Uncertain values remain `ambiguous`; Respec does not invent a historical
  choice.
- Values with no recorded progression source are preserved rather than removed.

The compatibility `choices` object is regenerated from decisions so existing
level removal, summary, and replay code continues to operate while modules
migrate to the ledger. Choice families which a manifest version does not
rediscover are retained rather than erased.

Legacy detection is structural: a character is legacy only when chronological
level rows are missing. Missing or ambiguous decisions are Respec validation
states, not evidence that a recorded level never existed.

## Ownership and Overlap

Progression-controlled proficiencies and spells use
`state.progressionOwnership`. Each value can have multiple decision sources, and
unattributed imported/manual values are marked `preserved`.

The ordinary Builder records a level-1 class language selection in
`choices.languages` with its source feature. An XPHB Rogue's Thieves' Cant
grants the fixed Cant and one chosen extra language; the PHB Rogue receives
only the fixed Cant. After save/reload, the XPHB choice resolves to its
source-qualified class decision and changing it replaces only that choice.
Revisiting Builder's Class step preserves languages also granted by the race,
background, or a feat.

Older XPHB Rogue saves can have an extra language in the character's aggregate
list but no recorded class-language choice. Even a leftover Rogue ownership
key without its matching history is treated as unresolved. Respec cannot infer
the missing selection from the aggregate list. Repair identifies the unresolved
language and blocks staging a second choice until the player either
**attributes an existing language to Rogue** or **confirms the unresolved
languages were independently granted** and chooses a new one. If the attributed
choice also has an independent grant,
the player can mark that overlap explicitly so changing Rogue's choice later
keeps the language. Proven race, background, feat, or other progression grants
remain independent automatically. A character with no existing extra
language can simply select the missing choice. All attribution and changes
remain candidate-only until Apply; save/reload, reopening Respec, and Undo
retain or reverse the ownership together with the language choice.

When an editor changes a choice, it detaches only that decision's source. The
mechanical value is removed only when no other progression source or preserved
origin remains. This prevents changing a class skill, tool, language, expertise,
or spell from deleting the same value when a species, background, feature,
another class level, or manual edit still supplies it.

Skill proficiency state and skill-choice ownership use one persisted identity:
lowercase with whitespace removed. Display labels such as `Animal Handling`
remain in decision selections and receipts, while proficiency/expertise
mechanics, ownership lookup, reversal, and reconciliation resolve them as
`animalhandling`. Load merges legacy whitespace aliases in skill-specific
stores, keeps the highest proficiency level, unions owners, and preserves
meaningful custom skill punctuation.

Conditional feature-granted tool choices use the same rule. EFA Artillerist
**Tools of the Trade** records a `nestedTool` decision only when the character
already had Woodcarver's Tools at acquisition time. The pending choice carries
the full `Tools of the Trade|Artificer|EFA|Artillerist|EFA|3|EFA` UID, persists
the original legal artisan-tool options, and claims progression ownership for
the selected replacement. Respec therefore removes only the old decision-owned
tool and preserves an overlapping manual, origin, or class grant.

Materialized feature/resource rows carry their decision provenance where the
feature path can provide it. Descendant teardown runs deepest-first and also
clears chosen-subfeature records, resources, active states, and once-per-turn
resource usage through the normal state removal APIs. Runtime uses are not
treated as progression ownership and are not recreated by a manifest refresh.

Subclass replacement treats an explicit `subclassSource` as authoritative.
Legacy source-less subclass features are removable only when their class,
subclass name, and entity source exactly identify the outgoing subclass.
Weaker legacy provenance blocks the candidate change with a repair diagnostic
instead of leaving a stale feature or guessing ownership; explicit rows owned
by another source remain untouched.

## Historical Class Changes

Every level has a Class decision. Changing it rebuilds the candidate's:

- class totals and chronological primary class;
- first-class and multiclass proficiencies;
- class and subclass features;
- hit dice, hit points, spell slots, and class resources;
- later decision opportunities.

Choices are retained by semantic key when still legal. Choices whose opportunity
disappears are removed from the ledger, and choices which no longer satisfy the
new option set become `invalid`. Entering a new class also checks multiclass
prerequisites against the ability scores which existed at that historical level,
before later recorded ASIs.

Starting equipment and ordinary inventory are not reconstructed by a class
change. Inventory, notes, identity, layout, favorites, custom data, and other
non-progression state remain attached to the candidate.

Generated `class_summon` companions are also runtime state, not progression
decisions. The candidate receives the live state's runtime-only authoritative
template catalog before its snapshot is loaded. Class reconstruction defers
summon reconciliation until the complete class set has been rebuilt, avoiding
false retirement while `_data.classes` is temporarily empty or partial. The
finished candidate then reconciles exact owner source, subclass, level, slot,
HP, and duration normally; a staged EFA↔TCE change therefore retires only the
candidate's EFA cannon.

## Improvements and Feats

ASI and feat opportunities are derived from the loaded class data instead of a
universal level table. PHB classes retain their normal level-19 ASI-or-feat
choice. XPHB and TGTT classes which declare an `Epic Boon` feat progression at
level 19 receive a feat-only opportunity:

- Epic Boons are listed first as the recommended choice;
- another feat remains legal when its prerequisites are satisfied;
- a legacy level-19 ASI is marked invalid and must be repaired;
- the editor can move both directions between ASI and feat when the opportunity
  genuinely permits both.

Fallback discovery from `classFeatures` accepts canonical four-part UIDs and
source-qualified five-part UIDs. It validates the referenced class name and
class source against the containing class before treating the feature as an
improvement, so a wrong-source or malformed reference cannot create an Epic
Boon opportunity. A TGTT 2024 class can also borrow an XPHB class feature
when its exact class name, class source, feature source, and level resolve in
the loaded feature catalog; an unresolvable or wrong-edition UID does not
grant an improvement. TGTT Monk uses these references for levels 4/8/12/16
and its own Epic Boon feat progression at level 19.

Repeatable feats such as `Ability Score Improvement|XPHB` are stored once per
improvement decision with separate feat IDs, choices, and effect receipts.
Respec matches each feat by its source decision key when replacing it, so
swapping the later occurrence leaves the earlier one's ability increase intact.
Class feat-progression swaps also remove only the feat owned by their decision;
the nested ability receipt and the feat's effect receipt are not reversed twice.
The Features-tab free-add picker likewise keeps an owned repeatable feat
selectable; each manual acquisition has its own source-qualified unplaced
decision key and independently reversible effects. Non-repeatable feats remain
unavailable after their first acquisition.

The XPHB ASI feat offers mutually exclusive **+2 to one ability** and **+1
to two distinct abilities** modes in LevelUp, QuickBuild, Builder handoff,
the Features free-add picker, and both Respec feat decision paths. All use
the shared ClassUtils ability picker/resolver; counts, amounts, allowed
abilities, and caps come from the selected authored entry. Switching modes
clears the previous picks. Incomplete or duplicate selections cannot be
applied. Staging a wholly unpicked feat in the decision graph still creates
a required unresolved ability child (and grants no default increase);
Respec Apply remains blocked until that child is resolved. Ordinary ASIs
and scalar half-feat choices retain their existing
controls and mechanics.

Legacy `choices.ability: "str"` saves still select the one-score option.
New split selections persist as
`choices: {ability: {str: 1, dex: 1}, abilityOption: 1}`; the option index
identifies one alternative, not a second stacked grant. A split feat has
one nested ability decision selecting both abilities and an exact receipt
for each actual capped delta. Historical-score previews, replacement,
Apply/Undo, and save/load consume only that acquisition's receipts, so a
later repeat never reverses its sibling's increase.
LevelUp and QuickBuild record ordinary ASI history only when that allocation
was actually applied; switching to a feat does not leave a phantom ASI that
historical previews or Respec could subtract a second time.

Feat prerequisites are evaluated against the candidate for level, ability
scores, spellcasting, race, background, armor/weapon proficiency, prior feats,
feat categories, and named features. Campaign-specific or free-text special
prerequisites are withheld instead of being assumed legal.

Applying a feat records an exact effect receipt: capped ability deltas,
proficiency transitions, added saves/tools/languages/spells, and immunities.
Replacing that feat reverses the receipt before applying the new feat. Old saves
which predate receipts still use the conservative legacy reversal path; fixed
or overlapping grants from those old feats may require manual review when they
are replaced.

Feat sub-choice controls in Respec run against the isolated candidate state.
The selected ability and other sub-choices are stored on the candidate feat,
and its exact effect receipt is committed atomically with the resolved
progression decision.

For a level-owned feat with both a selectable skill proficiency and expertise
(such as Skill Expert), the feat's recorded `choices.skills` and
`choices.expertise` become linked children of that level's feat decision.
This includes a classic ASI-or-feat opportunity when its selected mode is
`feat` (verified with PHB Fighter at level 4); selecting `asi` does not create
feat children. Other feat choice families are not implied by this coverage.
Changing the proficiency updates the expertise options immediately. An
expertise selection that depended on the old proficiency remains visible but
invalid, so Apply stays blocked until the player selects a proficient skill.
The candidate releases only the feat's proven old grant, updates the feat's
choice and effect receipt, and preserves independent grants; Cancel, Apply,
Undo, and reload retain the corresponding skill modifiers. If a legacy save
cannot prove which proficiency or expertise the feat owns, Respec shows a
specific ownership-repair item and blocks Apply rather than assigning that
grant to the feat by guesswork. This does not yet generalize the dependency
rules for other multi-family feat shapes.

For an older save without a decision key on the feat, the first Respec
draft can recover the link when a single level and a single feat match by
name and source. Both choices must also have matching feat-ID ownership,
recorded rank changes (0 to 1 and 1 to 2), and the corresponding current
ranks. A resolved earlier class skill can establish the proficiency needed
for Expertise before the ownership index has been built. Moving Expertise
keeps that original proficiency. Cancel discards the recovered link; Apply
saves it with the edit. Missing or conflicting evidence still blocks the edit.

Changing a parent choice is a staged graph transaction: the candidate snapshot
is captured, descendants are reversed/removed deepest-first, the parent
mechanics are applied, the manifest is rediscovered, and only exact child
identities which remain legal are retained. Any failure restores both the
candidate state and the manifest snapshot.

If saving Apply or Undo fails before commit, the live character retains its
original data object. Retry uses the staged choices rather than running the
editor or its grant callbacks again.

All legacy editors use the same engine-level candidate snapshot boundary. Their
mechanics callback runs inside the staged mutation; no controller mutates the
candidate first and then asks the engine to record the selection. This includes
feat/ASI replacement, class reassignment, spell repair, optional-feature
replacement, and deferred pending-choice edits.

Non-Epic-Boon `featProgression` grants, such as Fighting Styles, are also
manifest decisions. A skipped grant can be created later, and replacements use
the same prerequisite, nested-choice, add-feat, receipt, and rollback
transaction as ordinary feats.

## Historical Optional Features

Optional-feature slots are reconstructed from the progression curve itself, not
from the character's final feature count. Progression values are treated as
cumulative totals, and the manifest emits the delta at each class level. For
example, a Jester progression which rises from two Acts to three creates one
level-specific choice even if the final save contains only the original two.

The editor targets the manifest decision ID and selection, so it can create a
missing Metamagic, Invocation, Jester's Act, maneuver, or similar slot without a
pre-existing sparse-history array entry.

## Apply, Cancel, and Undo

- **Cancel** discards the candidate without touching the live character.
- **Review** lists mechanical effects, staged decisions, and remaining repairs.
- **Apply** validates the reviewed draft and saves a detached candidate. A
  changed draft, actor, load generation, saved row or recovery copy stops the
  operation. A refused write leaves the choices staged for retry. If the save
  succeeded but the sheet could not refresh, reload instead of applying again.
- **Undo** restores the snapshot from immediately before the last successful
  Apply, only while the same character still has the exact post-Apply state.
  Damage, spending, edits, switching or reloading invalidate it. A new draft
  hides Undo; discarding the draft can reveal the previous safe Undo again.
  A failed write does not consume it. There is no persisted Undo history.
  The HP display and returning to Respec refresh the toolbar immediately:
  an unsafe **Undo Apply** is disabled and its reason appears beside any
  remaining issues. A stale staged draft stays available for Review or
  Cancel, not Apply. These checks don't rebuild the timeline or rebase edits.

If the sheet cannot verify the saved copy, or detects conflicting edits,
export any unsaved live changes and reload before continuing. Autosave and
unload recovery are paused for that actor so they cannot overwrite the other
copy. A pending zero-HP decision must be resolved before committing.

Re-selecting an unchanged skill is a clean no-op only when its canonical
proficiency/expertise, decision ownership, resolved status, and receipt are all
already complete. The guard runs before descendant reversal, so it neither
dirties the draft nor consumes Undo. Missing mechanics, ownership, or receipts
fall through the normal transaction and are repaired.

Because generated-summon ownership and revision state is part of the serialized
candidate, Apply commits its reconciled runtime result atomically and Undo
restores the pre-Apply summon. Candidate retirement never mutates the live
character before Apply.

Apply is disabled for new or worsened errors, unresolved edits, structural
blockers and an unavailable preview. Unchanged legacy issues may be carried
forward as described under [Partial repairs and Apply](#partial-repairs-and-apply).
Rows are indented by graph depth and expose resolved, deferred, missing,
invalid, and ambiguous status. Review lists discovery/catalog diagnostics as
well as decision errors; unsupported required shapes and missing non-class
catalogs are blocking rather than silently dropped.

### What changes

Expand **What changes** below the toolbar to see the consequences of the
staged edits. For example, if a Fighter trades Athletics for Perception but
their background also grants Athletics, the review shows the retained source
and skill bonus. When the final grant goes away, Apply lists the loss. If
there are also unresolved legacy choices, the same dialog lists them. **Keep
Reviewing** leaves the edits staged. Gains alone need no confirmation.

The review compares effective skill ranks and modifiers, scores and recorded
increases, HP, spell slots, known and prepared spells, features, feats,
companions, tools, languages, dependent choices, use counts and once-per-turn
records. A recorded +0 is not an unknown increase. A linked feature and its
resource are one counter. Balances describe stored uses, not a guarantee that
an action or spell is legal right now. Warnings and decision history still
matter for effects without a measurable projection.

The draft and the candidate prepared for saving are separate. The engine
reuses the prepared candidate while the draft is unchanged. Reading **Review**
does not rerun grant callbacks, spend resources, roll dice or write the sheet.

## Spell Decisions

Permanent spell acquisition is progression-owned:

- Wizard cantrips and spellbook additions;
- known-caster spell and cantrip gains;
- permanent prepared-spell progression used by supported 2024/homebrew classes;
- Spell Mastery and Signature Spells;
- optional known-spell replacements.

Wizard daily preparation and other freely replaceable runtime loadouts are not
progression decisions. Legal spell options are filtered by class/subclass list
and by the maximum spell level available at the acquisition level.

Modern saves and legacy saves with genuine acquisition evidence retain
level-specific decisions. A legacy known caster whose save contains only the
final repertoire instead gets a stable cumulative editor at the current class
level. The editor validates the complete set, applies source-owned set
differences, and round-trips through Apply, reload, Cancel, and one-step Undo.
Later spell swaps change that repertoire but do not prove additional
acquisition levels; repeated recorded gains are needed to replace a saved
cumulative decision with level-specific ones.
The ordinary Builder records level-1 spell choices when its Spells step is
applied, after the earlier Class step has established the history row. TGTT and
XPHB Bards have a fixed known repertoire even though their class data uses
`preparedSpellsProgression`: their selected spells and cantrips are saved as
source-qualified `knownSpells` and `knownCantrips`, with Bard-owned live spell
metadata. The history's `builderSpellPicks` records the exact original
selections, including explicit empty arrays. If the player intentionally
leaves either group underfilled, Respec keeps that group's choices deferred
without blocking an unrelated Apply; completing one group does not erase the
other group's deferral. Only matching, legal level-1 picks with matching live
ownership qualify. Invalid or contradictory picks and older partial saves
without this Builder evidence remain blocking rather than being silently
converted or filled in. PHB Bard and genuine prepared/spellbook classes do not
use this deferral exception. Reapplying the Builder's Spells step reconciles
previously selected level-1 Bard spells/cantrips against the new picks while
preserving recorded later acquisitions and independent owners; orphaned live
Builder spells cannot make empty history look like an intentional omission.
Spells added later through the sheet's Add Spell action carry a persisted
`addedFromSpellsTab` marker on the live spell/cantrip, not in level-1 history.
Those independent additions do not turn an otherwise valid partial Builder
choice into an orphan or a level-1 acquisition. Unmarked extra Bard-owned
spells remain invalid: older saves are not silently reclassified as manual.
Selecting **Defer** on a choice that is already deferred keeps any valid
partial picks and does not dirty or block the Respec draft.
For an XPHB or TGTT Bard from Bard level 10 onward, ordinary Level Up records
its new spells as known-spell acquisitions. Its leveled-spell picker,
replacements, recorded level-specific Respec gains, and legacy cumulative
repertoires admit leveled spells from the Cleric, Druid, and Wizard lists
granted by Magical Secrets. The manifest and editor both
preserve the class-level eligibility and exact `name|source` spell identity; a
same-name spell from an ineligible source remains invalid. Level-9 gains and
cantrips keep their ordinary list rules. PHB Bard's different Magical Secrets
rule (two spells from any class at levels 10, 14, and 18) is not implemented
by this 2024 list expansion.

Older XPHB/TGTT Bard saves produced by Level Up may instead record the pick in
`choices.preparedSpells` (or `preparedCantrips`) with a Bard-owned spell labeled
`sourceFeature: "Prepared Spells"`. Respec recognizes a matching level-owned
pick as a known-spell decision without changing the saved history on open,
Cancel, or an unrelated Apply. Editing that specific pick converts its history
and retained spell metadata to known-spell ownership; Undo on the active
Respec instance restores the original pick. Other prepared casters retain
their prepared-spell model. Quick Build's separate spell picker remains
level-specific: it presents one acquisition level at a time, with the spells
and cantrips gained there and that level's spell-level limit. TGTT/XPHB Bard
level-10 (and later) acquisitions include Cleric/Druid/Wizard leveled spells
without adding off-list cantrips; earlier acquisitions retain their ordinary
list. Selections remain optional, but each picked spell is recorded under its
own class-level history row rather than assigned from a pooled array. Saved
level-owned choices reopen resolved in Respec when the exact source-qualified
spell remains legal. Other known casters use the same level-aware selector;
prepared-caster spell selection is unchanged.
If an older save has a cumulative cantrip repertoire but recorded known-spell
acquisitions, Respec retains the cumulative cantrip evidence without
reclassifying those level-owned spells as one final repertoire.

If real level-specific choices are missing, Review groups unresolved spell
decisions into one repair item. The spell-repair flow prevents assigning the
same exact `name|source` permanent spell to two levels of the same class and
acquisition model. The manifest also marks an already-saved collision invalid,
names the earlier level in Review, and blocks Apply; Repair keeps the conflicting
selection visible with its owning level but cannot stage it until it is replaced.
Same-name spells from different books, independent class owners, and genuinely
swapped-out spells remain distinct. When a one-slot saved decision contains
multiple selections, Repair displays both as checked boxes rather than hiding
one behind a radio group; after reducing it to one choice, the editor switches
back to radios. Partially completed work stays in the candidate when the player
chooses **Finish later**. A historical spell which is no longer legal remains
visible and selected until the player removes it; the repair cannot finish
while such a selection remains, and replacing it preserves every still-legal
spell in the repertoire. Pre-manifest characters
which never used class spell tracking retain empty spell rows as deferred; they
are not forced to invent twenty levels of historical spell picks before
applying an unrelated change.

## Tests

Focused Jest contracts live in:

- `CharacterSheetProgressionManifest.test.js`
- `CharacterSheetRespecBardSpells.test.js`
- `CharacterSheetRespecEngine.test.js`
- `CharacterSheetRespecSkillMechanics.test.js`
- `CharacterSheetRespecWorkspace.test.js`
- the existing `CharacterSheetRespec*.test.js` regression suites

`test/e2e/specs/respec-workspace.spec.ts` exercises a skipped first-level choice
through the rendered UI and verifies candidate isolation, Cancel, Apply, Undo,
and the narrow-screen toolbar.

The shared descriptor census has a production-data regression and a
real-path negative-control test: temporarily disabling the descriptor function
must make the census fail, and the test restores the production function before
continuing. Focused graph tests cover recursive discovery, origin persistence,
legacy reconstruction, ownership overlap, and staged rollback.

## Nested graph contract

Every permanent child acquisition is a compact decision node linked to its
parent and root by semantic key. The node records scope, depth, acquisition
and source provenance, selected-grant identity, occurrence, pick slot, and a
source-keyed receipt. Legal catalogs are recomputed transiently; they are never
stored in the ledger. Origin nodes are stored under `characterBase.decisions`,
while class and subclass nodes remain in their level-history entry.

Conditional fixed proficiency grants capture their duplicate facts before any
fixed grant is applied. EFA Alchemist `Tools of the Trade` records whether
`Alchemist's Supplies|XPHB` and `Herbalism Kit|XPHB` were already owned, gives
both fixed tools under the feature's source receipt, and creates exactly zero,
one, or two replacement Artisan's Tool opportunities from that acquisition-time
snapshot. Replacement selections are canonical tool-name arrays even for one
pick; two-pick decisions require distinct legal values. Fixed and replacement
sources reverse independently, preserving any pre-existing proficiency.
Removing and replaying the subclass recomputes the duplicate snapshot from the
candidate state rather than reusing stale counts.

The descriptor census covers structured options, unions, recurring pools,
object and string spell filters, `featProgression`, and reviewed prose
fallbacks. Runtime-only data is classified separately from supported
progression data; unsupported required persisted payloads remain visible and
block Apply rather than becoming inert rows.

Changing a parent is one candidate graph transaction. Descendants are reversed
deepest-first, the parent and its mechanics are applied inside the candidate
snapshot, and legal compatible children retain their exact semantic identity.
Feature, modifier, spell, resource, and configuration effects carry the source
decision receipt. Ownership claims preserve overlapping race/background/manual
grants and remove only orphaned progression-owned values. Source-identical
resources retain spent uses (clamped to the new maximum); same-named resources
from different sources do not share uses. Triggered pools such as Cruel restore
their stable-key `turnReceipts` entry across a same-owner rebuild and prune that
exact owner/source receipt when removed.

When an older level-history subclass choice stores only `name` and `source`,
Respec resolves its missing `shortName` from the matching current class or an
exact class/subclass catalog entry before both the cascade preview and removal.
It removes features by class and subclass provenance, not by feature display
name. Conflicting aliases or missing source block the swap rather than leaving
an old feature behind or removing another owner's grant. A feature choice with
unique tracked provenance relinquishes only its own skill proficiency; an
untracked legacy skill or overlapping manual/other-owner proficiency remains
untouched. Newly required feature choices must be completed before Apply.
Feature activation can also queue a prose-derived skill prompt without a
decision key. A **new** prompt is consumed only when its exact feature belongs
to the candidate level catalog and exactly one manifest skill child matches
its source-qualified owner, level, count, options, and any supplied decision
lineage. Unknown older prompts remain preserved; unmatched new prompts roll
back the stage instead of silently disappearing. Rollback restores the
previous draft and dirty/Undo state. Repeated replacements move only the
outgoing owner's grant. If staging mechanics replace a level's decisions
array, Respec writes the selection to the current row; if that decision was
removed altogether, the transaction rolls back rather than reporting a
completed choice. An explicit untagged list of named skills ("proficiency
with one of the following skills of your choice") is also represented by a
single skill decision; a fixed proficiency alongside unrelated equipment
options is not. A fresh level-3 Monk can replace Shackled with Five Animals,
choose Animal Versatility's skill, and Apply/Undo/reload without repairing an
unrelated decision. The outgoing Performance proficiency is retired while an
independent Acrobatics proficiency survives.

The nested editor is rendered inline in the level editor rather than opening a
second modal. Rows expose graph depth and resolved/deferred/missing/invalid/
ambiguous status. After a parent or nested choice is staged, the still-open
level editor rebuilds its rows from the candidate manifest: removed branches
disappear, new required children become selectable without reopening, and
statuses reflect the staged selection. Failed stages keep the picker and draft
open with an error instead of claiming success. Review lists actionable
discovery diagnostics. The candidate remains isolated until Apply; Cancel,
failed-save rollback, reload, and one-step Undo operate on the same serialized
snapshot.

The current `npm run test:data` and `npm run test:tags` failures are unrelated
repository data baselines in `data/crafting.json` and
`data/bestiary/monstergroups.json`: the validators report unresolved links in
those files, including COMCRAF, HHHVI, TGTT, and Arcadia references. The
commands are still run as required gates; these pre-existing links are
documented here rather than silenced or changed as part of the Character Sheet
Respec scope.

## Iteration 3 implementation and verification

The nested ledger is now the canonical representation for supported permanent
child acquisitions. Builder, Level Up, Quick Build, deferred feature choices,
and spell-picking persistence call the same `syncCanonicalDecisions()` path,
which writes the shared decision schema and compatibility projections rather
than creating flow-specific choice records. Origin decisions remain in
`characterBase.decisions`; level decisions remain in their class-history rows.

Legacy reconstruction is ordered and conservative: exact decisions, feat
choice/effect evidence, chosen subfeatures, materialized provenance, replay
snapshots, spell provenance, and compatibility values are considered before
unique inference. Fulfilled markers prove only that a required obligation
existed, so they leave a missing repair item instead of inventing a selection.
Ambiguous or illegal evidence remains visible as `ambiguous` or `invalid`.
Pre-existing wholly-untracked class spell progressions retain the legacy
`legacyUntracked` deferred policy.

Each staged graph edit snapshots candidate JSON and the manifest, removes
descendants deepest-first, reverses source-keyed receipts/ownership, applies
the replacement, rediscovers children, retains only exact legal identities,
and persists one refreshed manifest. Receipt reversal covers set ownership,
features, modifiers, resources, spells, scalar ability changes, and reversible
configuration. Resource cleanup also prunes exact stable-key `turnReceipts`;
same-source resources preserve current uses and current-turn receipt state while
unrelated same-name resources do not inherit either.

The census now rejects reachable required `choose`/`options` nodes which do not
produce a legal descriptor or an explicit reviewed runtime/non-Respec
classification. Adapter closure is checked with the executable Respec and State
prototypes loaded, and the production census includes a negative-control
mutation which must fail before restoring the real descriptor path.

The focused browser suite targets Divine Order → Thaumaturge by identity,
checks the cantrip mechanic in the isolated candidate, and covers the existing
Cancel/Apply/reload and 390×844 action contract. The focused and full Character
Sheet Jest suites, JavaScript/CSS/JSON gates, and production census pass.
The fresh-port TGTT `RUN_MEGA=1` matrix is still in progress for this
iteration; its final result must be recorded before any closure claim.

`npm run test:data` and `npm run test:tags` remain red for the pre-existing
generated-link baseline in `data/crafting.json` and
`data/bestiary/monstergroups.json` (including COMCRAF, HHHVI, TGTT, and
Arcadia references). No source-data or schema suppression was added; fixing
those unrelated links is outside this Respec change and is recorded as an
explicit repository baseline rather than hidden.
