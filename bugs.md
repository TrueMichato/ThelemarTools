# bugs
In general all bugs refer to TGTT classes unless otherwise specified.

## Open Bugs

### Round 72 - Creature transformations - Species deferred

Planning starts from published `d14b7b8764293899609f8b7cd41a744eb99e1686`,
not the main checkout's local-only critique-report ancestry. The user approved
S1 and S2 implementation after the reproductions below. Their completed fixes
and combined gates are recorded under Closed Bugs. The user approved staged
implementation of the expanded Template plan, one verified milestone at a time.
**S3 Templates are complete in M13c; Species remains deferred.** The entries below
preserve each milestone's historical acceptance-time rollout status. Current
Template completion is recorded under Closed Bugs.

| Track | Reported bugs | Scope and historical milestone acceptance |
|---|---|---|
| S3 | 3: Templates do not apply expected changes or entries. | Approved final scope: complete statblocks for all 14 current non-Species recipes/options/forms, guided choices, and automatic estimated CR with override; no live combat adjudication engine. [M1 (#395)](https://github.com/TrueMichato/ThelemarTools/pull/395) stages Dracolich compilation and frozen replay. [M2a (#396)](https://github.com/TrueMichato/ThelemarTools/pull/396) adds HP/Hit Dice/CON, proficiency/expertise, saves/skills/passive reconciliation through a Zombie-only numeric representative. [M2b (#397)](https://github.com/TrueMichato/ThelemarTools/pull/397) adds explicit AC/entry bindings and an innate-spell foundation; its actual Zombie producer updates weapon numbers and existing innate DCs. [M3 (#398)](https://github.com/TrueMichato/ThelemarTools/pull/398) adds finite CR estimates/overrides and coherent XP/PB through required reviewed numerical inputs and the same opt-in Zombie producer. [M4a (#399)](https://github.com/TrueMichato/ThelemarTools/pull/399) stages the finite frozen-form kernel and atomic positional replacement in both consumers, without a source-defined form producer or editor controls. [M4b (#400)](https://github.com/TrueMichato/ThelemarTools/pull/400) adds DOM-free typed target answers, reviewed residual proposals and three-round/CR composition for the existing narrow producers. [M4c C1 (#401)](https://github.com/TrueMichato/ThelemarTools/pull/401) adds internal guided creation/CR controls, exact deltas and reviewed Encounter save consequences. [M4c C2 (#402)](https://github.com/TrueMichato/ThelemarTools/pull/402) adds frozen saved-owner controls and completes bounded combined C1/C2 Chromium acceptance, including real persistence and native closed-select keyboard use. These milestones do not enable default behavior, complete a family, or close this bug. Family and rollout units remain separately bounded work. Preserve source identity, legacy replay, consent, conflicts, atomic saves and candidate isolation. The six original SCRE images are recovered and inspected; source attribution caveats remain. |
| Deferred | 4: Species conversion adds irrelevant metadata such as age and alignment as traits. | Reproduced pure Age/Alignment pollution, but mixed Warforged Age also contains immunity. The user explicitly deferred Species while expanding Template automation. Keep current Species output, IDs and historical replay unchanged; do not mark this bug fixed. |

M2a preserves non-CON HP residuals and explicit proficiency bindings rather than
guessing from bonus magnitude or CR. Explicit PB overrides synchronize numeric
`profBonus` and displayed `pbNote` as one tracked conflict group; ambiguous or
disagreeing source notes block application. Concrete replay stays frozen.
Focused verification passed 135 tests, including actual HP/expertise mutation
controls and setter-to-renderer red/green cases. Normal commit hooks passed
26 suites/316 tests; the exact published-leaf full gate passed 806 suites/21,745
tests with the unchanged one skipped suite/13 skipped tests and real NPC corpus
guard. No browser/E2E run was performed for this internal foundation.

M2b requires explicit armor policies and exact source-qualified entry bindings;
unsupported or ambiguous inputs block the target rather than guessing numbers.
Changed AC/PB and new innate grants have foundation/setter coverage, not new
catalog-producer or family-completion evidence. Frozen replay/removal and the
coherent numeric conflict group remain intact; changed raw answers invalidate
stale previews. Focused verification passed 176 tests, including a real Zombie
compiler-boundary mutation control. Normal commit hooks passed 27 suites/350
tests; the exact published-leaf full gate passed 807 suites/21,779 tests with
the unchanged one skipped suite/13 skipped tests and real NPC corpus guard.
No browser/E2E run was performed; defaults and Species remain unchanged.

M3 freezes a labeled DMG 2014 estimate, reviewed defense/three-round routine
assumptions, any explicit CR override, canonical XP and PB provenance. It does
not infer completeness from arbitrary feature prose. Derived PB checks the
finite 2-9 domain; ambiguous fixed points, overlapping HP rows and unsupported
inputs require explicit resolution, not capped success. The narrow workflow
bridge distinguishes applied generated PB from retained or later explicit
writes. CR/XP remains in the coherent numeric conflict group; replay never
re-estimates from the live catalog/table. Focused verification passed 234 tests
in 12 suites, including the actual transformed-HP producer mutation control.
Normal commit hooks passed 28 suites/382 tests; the exact published-leaf full
gate passed 808 suites/21,811 tests with the unchanged one skipped suite/13
skipped tests and real NPC corpus guard. No browser/E2E run was performed.

M4a freezes 2-8 independent same-root concrete profiles against the raw pre-owner
history, with an exact active projection and immutable permitted set. Switching
retains the owner's ID/index and unchanged suffix; it never removes then appends
or recompiles from live sources. A review regression exposed disappearing
downstream retained conflicts; the new replacement-only fence blocks them without
changing ordinary legacy replay/removal. Actual Registry and Encounter adapter,
state and Store paths cover switching, removal/reload, no-op zero-save, failed
save/retry, HP/temp HP and group consequences. Final affected verification passed
91 tests in five suites, including 15 kernel cases; normal commit hooks passed
28 suites/374 tests. The exact published-leaf full gate passed 809 suites/21,826
tests with the unchanged one skipped suite/13 skipped tests and real NPC corpus
guard. These are kernel fixtures, not completed family forms. No guided UI,
styles, browser/E2E, default enablement or Species changes are included.

M4b separates observed target facts from unaccepted suggestions and explicit
source-qualified answers. The app proposes residual bonuses after deliberate
ability/PB selection and requires adoption; stale or cross-target proposals
block. Three-round totals and PB coefficients use post-ability projected tokens,
not original damage, with explicit schedule, coverage and completeness review.
Inspection-only projection never grants actual consent or conflict decisions.
Raw answers, generation, table, candidate, history and winner changes invalidate
approval even when totals agree. Both consumers save/reload/remove only frozen
concrete leaves and receipts. Initial focused verification passed 178 tests in
six suites; final affected verification passed 64 tests in two suites, including
29 input controls and the residual follow-up. The actual damage-source mutation
failed the independent 12-versus-11 producer oracle before restoration. Normal
commit hooks passed 30 suites/426 tests; the exact published-leaf full gate
passed 810 suites/21,855 tests with the unchanged one skipped suite/13 skipped
tests and real NPC corpus guard. This is not a family/form producer, guided UI
or default rollout; no browser/E2E or Species changes are included.

M4c C1 adds native guided creation controls over these foundations, with exact
source-qualified numeric/entry/header deltas, explicit residual adoption,
reviewed three-round schedules, estimated CR and an independent override.
Fresh raw answers, table/catalog reloads, histories, winners and compiled consent
are fenced through the real workflow. Actual individual Encounter and eligible
mixed-bulk callbacks preserve one atomic Store write. Newly discovered or changed
HP/group consequences pause with zero writes, persistent named review and fresh
confirmation; changed membership invalidates approval even when the displayed
consequences agree. Failed writes await explicit retry; post-save refresh errors
say saved/reload. The pre-fix real Store regression saved once before review;
the corrected affected selection passed three suites/54 tests. The native
zero-round mutation also failed the independent DPR12 oracle before restoration.
Normal commit hooks passed ten suites/74 tests; the exact published-leaf full gate
passed 811 suites/21,865 tests with the unchanged one skipped suite/13 skipped
tests and real NPC corpus guard. At C1 publication, combined browser acceptance
was held; the C2 result below covers the corrected combined internal seam, not
the original C1 leaf in isolation. Default and Species behavior are unchanged.

M4c C2 opens saved owners before catalog loading and switches only their frozen
permitted forms, replacing the same owner ID/index without changing history
length, root or suffix. Resulting-history preflight, fresh consequence review,
failed Store writes and explicit retry preserve the actual Registry/Encounter
State, HP/temp HP/undo and group/turn behavior. Ordinary removal and flattened
Homebrew export remain unchanged. The production CR-table loader removes only
its exact DataUtil annotation from copied rows; cached rows and strict rejection
of other invalid data remain intact. Native focus reveals saved controls and
Cancel's history action through nested scrollers.

Actual forwarding, real annotated-table readiness and native reveal regressions
failed before their corrections. Normal commit hooks passed the exact 17 related
suites/254 tests; the exact published-leaf full gate passed 811 suites/21,875
tests with the unchanged one skipped suite/13 skipped tests and real NPC corpus
guard. The combined internal Chromium confirmation passed all four cases with
one worker and zero retries. Both real consumers completed saved-owner A/B/A,
no-op, failure/retry/reload/removal and suffix-conflict checks. Five actual
loader/compiler/estimator entries were positively calibrated in four document
epochs: all 20 direct controls detected a call, then all 20 independent protected
end counts were zero; missing V8 function records are not the zero-call proof.

At 320px and 390px, plain and actual saved selects independently passed genuine
Mac closed-select typeahead with trusted native changes, focus, closed popup,
unchanged saved state and zero dropped records. Authored contrast, 44px targets,
overflow, disclosure and Cancel focus checks completed. Native Cocoa menu input,
other-platform keyboard routes, physical devices, a full accessibility audit and
semantic TypeScript validation are not claimed. Reported `maxTouchPoints:0`
despite configured touch remains unresolved. Fixtures are kernel-only; all 14
family completion and default rollout remain open, with Species deferred.

M5 [#403](https://github.com/TrueMichato/ThelemarTools/pull/403) stages all 30
Half-Dragon MM ancestry/size breaths, including exact shared recharge, metallic
alternatives and their complete special clauses. Target-specific compilation
adds only the sourced senses, language, resistance and breath while retaining
the chassis; optional source CR guidance is not an eligibility floor. The strict
joint table rejects incomplete or misidentified tuples. Both existing consumers
save/reload/remove frozen concrete operations after live sources disappear;
legacy/default breathless operations remain unchanged.

The actual compiler 7d6-to-1d6 mutation failed the independent MM source oracle.
Focused verification passed seven suites/151 tests; parent verification repeated
all 37 new cases and five malformed-profile isolation controls. Normal commit
hooks passed the exact 32 related suites/483 tests. The exact published-leaf
full gate passed 812 suites/21,912 tests with the unchanged one skipped suite/13
skipped tests and real NPC corpus. No browser/E2E run was performed for M5.
This producer remains internal/staged: current CR is retained, and estimated
CR/override plus guided-editor composition still await final rollout. M5 does
not close the Templates bug or enable default behavior. Later family and rollout
units remain open;
Species stays deferred.

M6 [#404](https://github.com/TrueMichato/ThelemarTools/pull/404) stages the complete
internal Dracolich MM, Skeleton DMG, Zombie DMG and Skeletal Wyrmling Ar8 source
profiles. Exact ability/HP changes reuse the existing math and explicit
AC/attack/DC bindings. Physiology, defenses, speech, Fortitude, Spirit Gem and
breath removal execute as concrete effects; dependent changes share one conflict
winner. Lair replacement requires independent complete source context and
preserves regional/mythic effects, including nested FTD metadata. Actual XMM/FTD
donors remain eligible and cannot retain genuine breaths. Both consumers replay
frozen operations after live catalog, answers and context disappear.

Four deliberate production faults and four actual pre-fix regression cases
failed ordinary mechanical assertions before restoration/correction. Focused
verification passed 12 suites/308 tests with zero skips; parent verification
repeated all 22 M6 cases, the original counterexamples and four malformed-profile
isolation controls. Normal commit hooks passed the exact eight JS inputs and
33 related suites/505 tests. The exact published-leaf full gate passed 813
suites/21,934 tests with the unchanged one skipped suite/13 skipped tests and real
NPC corpus. No browser/E2E run was performed for M6.

M6 remains internal/staged, retains current CR/XP and reports the limitation.
Estimated CR/override composition and shared-editor inputs remain rollout
prerequisites. Default/version-1 and historical M1-M5 operations remain unchanged.
This does not close the Templates bug: M10-M13 remain open, with Species deferred.

M7 [#405](https://github.com/TrueMichato/ThelemarTools/pull/405) stages Spore
Servant MM and independent MM/BEG Shadow Dragon source compilers. Spore executes
retained/lost characteristics, speed floors, source-qualified melee/equipment
policies, supported Multiattack cleanup and the unarmed fallback. Explicit
bindings reconcile retained attacks after mental-score changes. Each Shadow
profile executes doubled Stealth proficiency, light-dependent defenses,
elemental bite conversion and necrotic breath with all lethal-humanoid rules.
Lair choices preserve complete regional/mythic context; unrelated statistics,
equipment and legendary actions remain intact. Both consumers save/reload/remove
frozen concrete operations without consulting live sources.

Four deliberate production faults failed ordinary mechanical assertions before
restoration. Parent review additionally reproduced rejected Spore damage being
reintroduced and both Shadow sources leaving a non-necrotic breath alternative.
Nine ordinary regressions failed before correction and passed afterward.
Unsupported compound damage and inseparable mixed riders now block precisely,
not partially apply. Initial verification passed 17 suites/395 tests; corrected
focused verification passed eight suites/192 tests, with zero skips. Parent
independently repeated all 37 M7 cases, the original probes and 12 malformed-
profile sibling-isolation controls. The entire prior catalog/schema is preserved
except the exact staged descriptors/allowlists/definitions; representative
accepted-base concrete snapshots and old-operation replays remain unchanged.

Normal commit hooks passed the exact seven JS inputs and all 34 related
suites/542 tests. The exact published-leaf full gate passed 814 suites/21,971
tests with the unchanged one skipped suite/13 skipped tests and real NPC corpus.
No browser/E2E run was performed for M7. This remains internal/staged, retains
current CR/XP and does not enable default behavior. Estimated CR/override,
guided-editor composition, remaining families and final rollout remain open;
Species stays deferred.

M8 [#406](https://github.com/TrueMichato/ThelemarTools/pull/406) stages the
Vampire MM recipe's distinct vampire/spawn NPC adaptations. Both implement the
approved minimum STR/DEX/CON 18, retaining higher scores, and lawful evil. The
spawn policy is an expressly approved sidebar adaptation, not the example
spawn's 16/neutral-evil statistics or a universal source-published NPC template.
Existing numerical reconciliation and exact source-qualified bindings preserve
the target chassis rather than importing donor AC/HD/PB/mental scores/CR.

Full vampire grants sourced traits/actions, including explicit non-stacking
Legendary Resistance decisions, and freezes true/bat/mist profiles. Bat executes
movement, speech and exact carried-equipment decisions; mist executes movement,
no-actions restrictions and conditional immunity to all nonmagical damage except
sunlight. Spawn grants only its own defenses, regeneration, attacks and creator
rules without new full-only features/forms. Registry/Encounter replay, switching,
removal, owner replacement and failed-save behavior remain frozen and atomic.
Conditional combat, death and creator clauses are usable rules, not a live engine.

Parent review reproduced five malformed pre-operation successes across two
closure gaps. Ordinary regressions failed 13 assertions before correction and
passed afterward; required removals and actual active/inactive physical/mist
projections now reject those contradictions before conflict winners. The
unchanged independent probe confirms five rejections, four unchanged normal
outputs and the retained negative control. Final focused verification passed
10 suites/282 tests; parent independently repeated M8 plus historical Forms,
50 tests with no skips. All 13 other recipe structures and the historical form
leaf are unchanged; accepted-base behavioral comparisons remain explicitly
sampled, not exhaustive option/history/Species coverage.

Normal commit hooks passed the exact eight JS inputs and all 35 related
suites/577 tests. The exact published-leaf full gate passed 815 suites/22,006
tests with the unchanged one skipped suite/13 skipped tests and all 24 real NPC
inputs reachable. No browser/E2E run was performed. M8 remains internal/staged,
retains CR/XP with explicit review and does not enable default behavior.
Estimated CR/override composition, guided-editor integration, remaining families
and final rollout remain prerequisites; Species stays deferred.

M9 [#407](https://github.com/TrueMichato/ThelemarTools/pull/407) stages all five
existing MM Lycanthropy kinds and Arcadia 27's Wereshark. Frozen humanoid,
hybrid and animal profiles start in humanoid form. Source minima retain higher
scores; attacks/DCs use the target's actual ability modifiers and proficiency.
Movement, conditional nonmagical-unsilvered immunity, natural attacks and complete
usable curse/control rules execute without replacing the unrelated target chassis.

The MM PC-sidebar-to-NPC adaptation is explicitly labeled and requires per-target
consent, embrace/resist and exact speech/equipment/armor decisions. Only embracing
changes MM alignment. Equipment never transforms or disappears implicitly. All MM
target senses remain unchanged; donor rat/tiger darkvision is not a sidebar grant.
Arcadia separately grants blindsight 60. Boar/rat equipment-free routines apply in
humanoid and hybrid, never animal; equipment-dependent humanoid routines and
example-only Wereshark features are excluded.

Every active and inactive profile is checked against the authoritative pre-owner
target before conflict winners. Registry/Encounter JSON replay, switching and
removal preserve source identity, renamed prefixes and target isolation without
loading current sources. The other twelve catalog records, legacy operations and
Species identities/options remain unchanged.

Parent review reproduced six source-probe failures. Seven of nineteen new
correction checks failed before production edits; all nineteen passed afterward,
as did the unchanged parent probe's 31 checks. Final selected verification passed
14 suites/425 tests, including 77 M9 cases; parent independently repeated four
suites/160 tests. Separate actual public-base code comparisons passed their stated
selected catalog, legacy-operation and Species cases, not exhaustive coverage.
Normal commit hooks passed all 36 related suites/654 tests and exactly nine JS
inputs. The published-leaf full gate passed 816 suites/22,083 tests, with the
unchanged one skipped suite/13 skipped tests and all 24 real NPC inputs reachable.

No browser/E2E or default rollout is claimed. M9 remains internal/staged and retains
CR/XP with explicit review; usable combat/control text is not a live rules engine.
Estimated CR/override composition, guided-editor integration, M10-M13 and final
rollout remain open. Species stays deferred.

M10 [#408](https://github.com/TrueMichato/ThelemarTools/pull/408) stages Fey Beast
source automation. Beast-to-fey conversion and any nonempty selection of the ten
existing features compile into concrete effects and usable rules; the source's
typical feature count is not a mandatory cap. Barkskin sets AC 16 rather than a
floor. Entangle and Spike Growth are separate once-daily Wisdom spells retaining
somatic components. Conditional benefits, Plant Stride, Rooted saving throws,
Tree Stride movement/tree/exit requirements, Nature Sense and Teleport retain
their complete source qualifications, not a live world-adjudication engine.

Language handling preserves existing capabilities and grants understanding-only
Sylvan, never ungranted speech. Parent review reproduced five ordinary failures
covering actual MM Giant Owl/Elk/Eagle language lists and explicit-negative Sylvan
fixtures. Five new regressions failed against unchanged pre-correction production
and passed after the bounded fixes; the unchanged parent probe then passed all
16 checks. Unresolved speech still requires its explicit target-qualified answer.

Frozen concrete effects and checked language/proficiency answers replay and
remove through actual Registry and Encounter Store/Adapter JSON paths without
loading today's catalog or source. Projection closure runs before coherent
conflict winners. The other thirteen catalog records, legacy operations and
Species identities/options remain unchanged. Actual exported public-base code,
with 539 raw Git blobs verified, matches selected current legacy outputs for
fourteen first-required catalog defaults, three actual PHB Species defaults and
eleven Fey v1 combinations; this is not exhaustive option/target/history coverage.

Selected verification passed six suites/216 tests, including 32 M10 cases;
parent independently repeated four suites/116 tests. Normal commit hooks passed
all 37 related suites/686 tests with exactly eight JS inputs. The published-leaf
full gate passed 817 suites/22,115 tests, with the unchanged one skipped suite/
13 skipped tests, all 24 required real NPC fixtures and existing crafting inputs.
Complete passed-suite identities matched the preceding public set plus M10;
ESLint/stylelint passed without a weakened-input fallback.

No browser/E2E, disk-backed Encounter or full data-validation gate is claimed.
M10 remains internal/staged, retains CR/XP with explicit review and leaves source/
page/edition attribution provisional. Estimated CR/override composition,
guided-editor integration, M11-M13 and final default rollout remain open.
Species stays deferred; the Templates bug is not closed.

M11 [#409](https://github.com/TrueMichato/ThelemarTools/pull/409) stages Fallen Angel
and Devilsworn source automation. Eligible angels gain lawful-evil alignment,
the target's actual flight reduction and PB/Charisma-based social skills. Bound
Angelic Weapons and existing Healing Touch convert using the target's actual
dice, uses and DC inputs, not the example creature's statistics. Devilsworn
typing, conditional defenses, silver bypass and sight changes preserve unrelated
metadata and stronger capabilities. Usable charm/control rules are retained,
not a live adjudication engine.

The source image corrects the original assignment reminder: retain innate
at-will spells and existing Dispel Evil and Good at their original uses.
Limited-use Detect Evil and Good is not an exception; ordinary casting is
unchanged. Parent review reproduced four ordinary failures before correction:
spell-only attacks misclassified by negated weapon prose, impossible zero-token
defensive-trait bindings, destructive compound-sense conversion and unfiltered
prose-only innate casting. Four new regressions failed against unchanged
production before the bounded fixes. Compound truesight and recognized
prose-only innate casting now precisely block for supported restructuring;
these cases are not claimed as successful automation or parser expansion.

Frozen concrete effects and reviewed answers retain closure/tamper checks,
coherent conflicts, atomic saves, replay/removal without today's catalog, and
byte/operation ceilings. Other families, defaults and Species remain unchanged.
Actual old-public-code compatibility checks verified 540 raw blobs and 45
executions per version across selected catalog defaults, PHB Species and Fey/
Fallen legacy combinations; this is not exhaustive option/history coverage.

Corrected source verification passed twelve suites/345 tests, including 27 M11
cases; the unchanged parent probe passed seven checks and parent focused Jest
passed 95 tests. One ordinary native commit passed all 38 expected related
suites/713 tests with exactly nine JS inputs. One published-leaf native push
passed isolated ESLint/stylelint and all 818 expected passing suites/22,142 tests,
with the unchanged one skipped suite/13 skipped tests, all 24 required NPC
fixtures and existing crafting inputs. No weakened-input fallback was accepted.
Observer-only failures were preserved and independently reconciled; successful
native commit/push actions were not retried.

No browser/E2E, disk-backed Encounter or full data-validation gate is claimed.
M11 remains internal/staged, retains CR/XP with explicit review and provisional
SCRE source/page/edition attribution. M12 Undead, final CR/override/editor
integration and M13 default rollout remain open. Species stays deferred;
the Templates bug is not closed.

### Round 72 - Undead source automation accepted locally

M12 commit `fc3714780` adds the final staged source profile, `Undead|SCRE`,
covering its six categories and existing additional choices with concrete rules,
guided source decisions, complete frozen replay and coherent conflict handling.
The four original screenshots remain the rule oracle; the worked hydra and
tyrannosaurus are not donors, and source/page/edition attribution remains provisional.

Parent review reproduced two gaps despite the original green suite: zero flight
suppressed sourced Ghostly flight, and an untagged weapon silently retained
physical damage after successful spectral conversion. Both now have ordinary
red-before-fix regressions. Zero flight derives the sourced speed; unsupported
attack shapes block explicitly rather than guessing or silently succeeding.
The unchanged parent production-boundary probe now passes six checks, focused
shared verification passes five suites/140 tests, and the ordinary native
commit gate passes 39 related suites/755 tests with zero snapshots.

This source commit is on the public-only local integration chain, not yet
published to `character-sheet-wip`. All 14 source descriptors now exist, but
shared all-family guided inputs, estimated CR/PB composition and override,
editor controls, browser verification and explicit default rollout remain M13.
CR/XP is still retained with review in M12. No final browser, full-repository
or release proof is claimed; Species stays deferred and Templates remains open.

### Round 72 - Shared Template source inputs and estimates accepted locally

M13a commit `cb1c1d387` composes all 14 staged source profiles through one
DOM-free guided-input boundary. Estimates use the actual post-source creature
and each permitted frozen form, preserve source-fixed donor numbers, reconcile
declared proficiency ownership and pair the labeled DMG 2014 estimate with an
explained CR override and canonical XP. Replay validates the original source
profile and recomputes the bounded estimate tail without today's catalog.

Parent review caught an incomplete-estimate bug despite the original green
suite: removing the Devilsworn Greatsword rider could lower ready DPR from 43
to 21 while coverage still claimed the whole hit was included. Represented
supported damage now requires positive scheduled use or exact bounded fixed
accounting; zero-use rows and consistently re-signed misleading receipts reject.
Explained exclusions, alternatives and historical routine payloads remain valid.
The unchanged parent probe now rejects the omission; focused verification passes
four suites/129 tests and the normal native commit gate passes 40 suites/804 tests.

This is local shared-layer acceptance, not finished Template automation.
M13b still needs complete user-facing controls in both editors, and M13c still
needs explicit default rollout, all-family UI coverage and final release gates.
No browser, clean-lock reproducibility or full-repository release proof is claimed.
The public branch remains unchanged; Species stays deferred and Templates open.

### Round 72 - Shared opt-in Template editor accepted locally

M13b commit `b9fed30da` connects the accepted source/estimate seam to native
controls shared by Bestiary and Encounter Workspace. Explicit version 2 now
supports all 14 profiles, source-qualified finite decisions and every permitted
post-source form, rather than the old Zombie/Dracolich whitelist. Observed facts
and locked source formulas remain distinct from declared ownership and reviewed
CR judgments. Default version 1 and Species remain unchanged.

Controls cover armor/numbers, source-specific options, conditional movement,
capabilities, defense reviews, entry/token accounting, complete three-round
routines, exact fixed adjudications and independent CR overrides. Source changes
invalidate dependent judgments and consent without replacing the input being
edited. Existing stale-history, atomic save/retry and saved-form fences remain.
Native verification includes all 14 source panels and meaningful rider accounting;
parent verification passes two suites/71 tests and both actual browser consumers.
The normal source commit gate passes 11 suites/151 tests. Parent browser proof
hash-matches 27 served assets per flow, observes both real consumers and reports
no provenance/page errors; inspected desktop/mobile layouts fit.

This is bounded opt-in editor acceptance, not finished default-enabled coverage.
M13c still owns public rollout, comprehensive all-family two-surface verification,
new source-form browser histories, Homebrew dialog coverage and final release gates.
No final merge/publication, full-repository or clean-lock release proof is claimed.

The orchestrator alone owns this tracker and shared character-sheet references.
S1 does not own import CSS; S2 does not own NPC export, damage calculations or
global modal styling; S3 does not own character-sheet code or a Species fix. Shared E2E driver
changes require coordination. Browser runs use separate fresh ports and local
artifacts; the combined full-repository gates are scheduled by the orchestrator.

### Round 70 - Unconfirmed original symptoms

- **War Caster saved-character case (bug 5):** No affected export/acquisition
  path was supplied. Fresh PHB/XPHB feat acquisition, real text-feature production
  and reload already supplied concentration advantage. The reproduced loss of
  conditional concentration choices/context is fixed below, but is not proof of
  the original saved-character cause. The user explicitly approved publication
  with this case unconfirmed; no speculative migration or feat-name special case
  was added.
- **Simulacrum absent-preview case (bug 1):** Actual PHB/XPHB Cast, preview,
  confirmed companion creation, isolated use, repair, persistence and replacement
  pass. The original missing-preview symptom did not reproduce. Preview happens
  before material constraints, so missing ruby must not be cited as its cause.
  Preserve this distinction if the original symptom recurs.

## Closed Bugs

### Round 75 - Alvar (Nahalud Illrigger 15) defenses, sword, items, and class audit

- **Species vulnerability (S1, `4c72e1c12`):** structured race `vulnerable`
  (Nahalud radiant) now reaches the shared defense breakdown, so the badge shows in
  Combat/Overview and intake doubles radiant damage.
- **Sword math and grip (S2, `eed097efd`):** Overview/Play quick rolls now share
  Combat's damage expression (Superior upgrade step was missing). 2H is disabled
  with a reason while a shield is equipped instead of appearing selected. A
  corroborated legacy `Custom` True Name variant is recognised (5d6 seals, second
  seal on confirmed natural 18–20). Lies matches the chosen base weapon type and
  requires melee.
- **Non-weapon magic items (S3, `800dd5087`):** Mind Shielding honours explicit
  no-attunement, Moorchlyne Blue Cube +1 Int/Wis/Cha saves (madness opt-in), #518
  timed +2 Cha (cap 22), Cape Dimension Door recharges at dawn, Prismatic Pendant
  player-triggered reaction resistance, Hjartarydi's Belt Charmed/Frightened
  opt-in advantage, Radiant Resistance potion only on consumption.
- **Illrigger/Hellspeaker (S4, `7a7e62457`):** TGTT Invoke Hell regains one use on
  short rest; Moloch's free boons are no longer offered as counted picks and
  existing duplicates are flagged; Forked Tongue reports and offers missing
  languages; duplicate Hellish Avenger 1d8 row removed; Soul's Doom tracked on
  seals; Superior Interdict burns ignore resistance. No Illrigger E2E spec exists.

### Round 74 - Sheet parity, encounter rules, and creature editing

- **Spell rarity (S1, `d2377bef1`):** exact trimmed, case-insensitive
  name/source matches in the loaded raw catalog now override stale saved rarity
  metadata without mutating inputs or borrowing another source's same-name spell.
  Native headers use the shared metadata helper. This closes confirmed stale-cache
  and label-corruption defects; the original reported spell/save was not supplied.
- **Lore and conditions (S2, `ba9515dc9`):** Lore uses canonical/effective
  modifiers and the authoritative passive-score getter, without writing exhaustion
  into the editable bonus. Optional Priority handlers, native footer/list-only
  scrolling, visible-selection reconciliation, Apply-time validation, refusal
  feedback and close cleanup make Apply reachable and reliable.
- **Minion HP/damage (S3, `df36c4073`):** numeric special HP and native/converted
  recognition are preserved. Adjusted attacks/failed saves defeat on positive
  damage; passed saves/other causes use HPmax. Saves, source-trait rulings,
  conditions and concentration commit atomically. Unknown HP has explicit recovery.
- **Stack turns (S4, `f11e826fe`):** Individual, Shared and stable Subgroups
  schedule through one canonical group model, with per-turn batch rolls and Jump.
  Six bands of five remain six turns; per-member HP/resources/conditions stay
  separate. Ambiguous mid-combat sharing cannot silently hide rolled turns.
- **Lair/legendary groups (S5, `f449e9d22`):** source-qualified group selection,
  preload/retry, explicit removal and native lair/regional rendering persist
  independently of legendary-action entries/resources. The initiative-20 reminder
  is a separate explicit action, not automatic lair execution.
- **Entry library (S6, `b8627ce14`):** Actions, Bonus Actions, Reactions and Traits
  can be copied from the indexed site/current processed brew/prerelease catalog.
  Detached provenance, source search, paging, duplicate/cancel handling and JSON
  validation preserve originals. Combined ordinary/group drafts save and undo
  together; failed writes retain both without duplicate operations.
- **Weapon overkill (S7, `e4896cd84`):** an explicit Dock workflow resolves ordered
  extras using actual HPmax, sequential live defenses, confirmed defended carry
  and bounded mixed allocations. Receipts expose adjusted/applied/carry amounts,
  unreached targets and excess. One atomic Apply/Undo preserves rolls on retry.
- **Minion group attacks (S8, `74b10a8b4`):** Group opens a retained-roll dialog
  for 1-5 compatible canonical participants or confirmed simultaneous melee
  opportunities. Accuracy, collective modifiers, static per-type damage and
  no-critical rules feed the unchanged HP core. Tracked hits are atomic; misses
  and external targets create guarded, nonundoable receipt-only logs.

All eight reviewed tips are integrated with no-ff merges. Integration reconciles
source-trait delays with outgoing member turns, defeat/recharge display,
caster-timed effects and queued Next guards; Jump/Prev do not consume lifecycles.
The combined gate at `51bff34130c73cbc2c6d774b1ced6d48ee6c1d17` passes full
ESLint/Stylelint and **887 Jest suites / 22,393 tests**, with the existing two
skipped suites / 208 skipped tests. **26 Chromium cases** cover the combined
sheet/conditions, turns, library/lair, overkill and group-attack workflows.
Real-call-site negative controls were restored before these natural runs.
Private NPC-save corpora are absent and are not counted as covered.

Geometry, action/reaction expenditure, contextual source rulings, external HP,
source riders/retaliation, optional minion variants and automatic lair execution
remain manual/out of scope. Printed source errata was not independently checked.
This closes the confirmed core and standard attack workflows, not every optional
Flee, Mortals! rule or named-creature script. Unrelated Round 72/70 bugs remain open.

### Round 73 - Resource synchronization and magical weapon channeling

- **Resource synchronization** (`b0229bb25`): Overview, Features and Combat
  already shared canonical balances, but resource controls refreshed incomplete
  sets of panels and some omitted persistence. A Page-owned targeted refresh
  now synchronizes resource counts and dependent action availability after the
  existing save boundary. Stamina, custom limited-use counters and actual
  combat-method payment are covered. Plain Combat generic pips already updated
  Overview numbers; their fixes cover persistence and activation availability.
  Resource corrections preserve armed blade-cantrip riders and post-attack
  offers rather than calling a full Combat render.
- **Magical melee weapon channeling** (`d709915d7`): Channel eligibility rejected
  every slash-separated range, including the optional throwing range on a
  melee-mode Dwarven Thrower. Both Combat and Spells now use channel-specific
  eligibility backed by canonical attack classification, preserving magic
  bonuses, one-shot Booming Blade/Green-Flame Blade riders, legacy manual
  attacks and Doubleshot behavior. Real PHB/DMG and XPHB/XDMG catalog regressions
  reproduce the mundane Warhammer versus magical Thrower differential.
  Ordinary +1 Longswords already worked; the original reported item was not
  supplied, so this closes the confirmed optional-thrown-range defect rather
  than claiming every magical weapon previously failed.

Both branches merge without conflicts. The combined resource/channel regression
selection passes four suites/83 tests; each branch also passed the full Character
Sheet selection. Private NPC-save corpora are absent, so their existing skips
are not counted as coverage. Unrelated open bugs above remain unchanged.

The user separately approved a minimal integration-gate correction:
`6e5982bfd` makes the crafting generator emit committed statblock-reference key
ordering. The baseline freshness failure was byte ordering only; generated
`data/crafting.json` is unchanged byte-for-byte, with no crafting value changes.

### Round 72 - Complete default Template automation

M13c source commit `9f022961c` enables the shared version-2 workflow by default
in Bestiary and Encounter Workspace, including individual and bulk entrypoints.
All 14 source-qualified Template profiles now compile their complete source
rules and statblock changes through guided finite choices, post-source numerical
ownership, a labeled DMG 2014 CR estimate, an explained override and canonical XP.
Required DM declarations and consent remain explicit; this is not a live combat
adjudication engine. Explicit version 1 and historical saved operations remain
supported. Species behavior and its deferred metadata issue are unchanged.

The final ordinary Chromium matrix passes 34 cases, including all 14 families
on both real consumers with independent effects/CR/XP, actual Homebrew dialogs
and flattening, reload, removal/restoration and Encounter isolation/persistence.
Newly UI-created Vampire, werewolf and Wereshark histories complete every form,
then exercise A-B-A and A-C-A, stable owner/index and nonempty suffix, and
same-active zero-write/call no-ops without catalog/donor/table access. Failed
Store saves require explicit retry; stale consent/history and mixed bulk remain
covered. Parent independently repeats all 34 cases and audits 37 served assets
per case, settled loaded responses and actual consumer snapshots. Parent unit
verification passes three suites/99 tests; normal source hooks pass 11/151.

Real default-wiring and fire-grant mutations fail both consumers before
restoration. Independent review also exposed an asynchronous Registry
rehydration failure. The driver now waits for the completed new toolsLoaded
document and exact fixture, then replays synchronously through that document's
actual Registry. The failed parent run and readiness-only attempt remain
preserved; the exact low-level protocol rejection is not claimed diagnosed.
The new readiness control also fails when its real initialization gate is removed.

Bestiary Registry reload is explicit JSON rehydration, not automatic persistence;
Encounter uses its real Store. Homebrew stubs only destination storage, not
dialogs or flattening. Two existing 2024 Elf Species assertions about raw spell
JSON reproduce byte-identically against the accepted baseline and remain outside
this Template fix. Existing installed dependencies are not clean-lock proof;
native Cocoa popup/menu, screenreader and physical-device acceptance are not
claimed. Exact-commit full repository gating is separate from these focused
source/browser counts and uses the existing NPC/crafting inputs without provisioning.

### Round 72 - Combat damage labels and mobile import

| PR | Scope |
|---|---|
| [#394](https://github.com/TrueMichato/ThelemarTools/pull/394) | S1: Combat damage badge/roller expression parity |
| [#393](https://github.com/TrueMichato/ThelemarTools/pull/393) | S2: reachable mobile import confirmation |

- **#1:** The Combat badge printed the State descriptor while the roller
  separately resolved upgraded dice. Both now share Combat's live expression
  reader: actual Superior Gambler coins display and roll 1d6 instead of showing
  1d4. Overrides, hands/shield, Monk and material/upgrade composition are covered;
  State's builder and NPC export's separate upgrade step remain unchanged.
  Reverting the real badge call site fails both primary Jest and browser tests.
  This fixes the main Combat badge, not Overview/Play Mode or an unestablished
  affected-save cause; no speculative migration was added.
- **#2:** Import actions were inside the file/JSON scroller, clipped in short
  landscape and hidden again after textarea focus. The existing modal footer now
  holds Cancel/Import outside that scroller, with import-only styles and unchanged
  canonical persistence. Real large-file uploads, pre-click viewport/ancestor
  clipping and centre hit-tests, focused textarea, persistent reload, retries,
  cancellation/errors and unchanged Export pass. Native iOS keyboard, browser
  chrome and file-picker behavior remain unverified.

Combined integration verification: full ESLint/configured SCSS lint; 805 Jest
suites and 21,680 tests passed, with the unchanged one skipped suite/13 skipped
tests and actual NPC corpus guard; both browser specs passed together, 13/13,
on a fresh served-byte-verified port. Normal child commit hooks ran separately.
Template automation and Species remain open above.

### Round 71 - NPC export, companion dashboard, and spell materials - INTEGRATED

| PR | Scope |
|---|---|
| [#392](https://github.com/TrueMichato/ThelemarTools/pull/392) | S1: conservative Playable NPC export and truthful reduction reports |
| [#390](https://github.com/TrueMichato/ThelemarTools/pull/390) | S2: shared companion fast-play dashboards |
| [#391](https://github.com/TrueMichato/ThelemarTools/pull/391) | S3: wallet-backed material payments and readable supply labels |

**S1 - Playable NPC exports.** The new NPC-only default starts from complete
rules, not legacy Compact's filters or budgets. Explicit Complete/Compact
preferences and manual scopes remain honored. Represented mechanics fold into
current output; pure build-only acquisitions without proof move verbatim to
individually identified report warnings, never inferred ability gains or State
repairs. Mixed and unresolved live-use benefits remain visible.

The supplied save changes from 62 feature entries/five ASI traits to 54/zero.
One acquisition has existing selected-feat corroboration; four retain precise
unresolved warnings with feature/class/source/level identity. Current Bardic
Inspiration is one 6/SR pool granting d12, without changing ordinary d20 checks
or deleting unique conversion, timing or recovery rules. The supplied 7/SR
was not reproduced; canonical six was not changed to fit it. Covered Persuasion
expertise folds, while Engineering remains readable with a missing-stat warning;
its State application remains outside this presentation fix. All 24 leveled
known spells remain available, as they already were. The known-caster header
and class construction/prepared-count prose are corrected without changing
prepared, spellbook, ritual or Pact semantics. Companion-profile output and its
legacy quantity policy remain unchanged.

**S2 - Companion fast play.** Ordinary, grouped, feature-managed and
Simulacrum surfaces put HP, availability, direct rolls and supported actions
before reference material. Sheet and Play Mode share native roll controls and
grouped individual/bulk HP controls. Feature operations and diagnostics remain
actionable on their source-qualified roster/manager surfaces; setup provenance
uses a native disclosure.

The duplicate manager puts casting before long rules, with desktop utility
columns and narrow-screen jumps to the same sections. Read-only rolls preserve
the actual casting nodes, selections, focus and actor revision. Mutations
restore still-valid choices, search, disclosures, scroll and keyed focus;
invalidated choices are explicit, not silently replaced. ActorSnapshot v1,
creation/payment/repair policy and the shared NPC Export tools-menu handler
remain unchanged. Real mounted-DOM checks cover balanced single-root grouped
markup, individual/bulk healing and damage, ordinary initial/repeated-HP
readiness counts, mounts and EFA commands. Scoped modal height/scroller
corrections make the first enabled spell Cast visible at 1440x844 and 390x844
in both themes, preserving 44px controls and the original visibility assertion.

**S3 - Materials and wallet.** AND requirements distinguish physical items,
genuine currency and complete OR routes. The wallet pays literal currency
with integer-copper arithmetic and automatic denomination exchange; reusable
currency is a read-only total-value check. Named gems and qualified coins
still require those actual supplies. Physical noun/bundle labels retain honest
aggregate/per-item/manual price scope and full qualification prose.

Existing source-qualified coin stacks and whole sets remain explicit
whole-payment alternatives, never newly minted products, refunds or double
credit. Optional currency requires opt-in. Selected sources and actor identity
are revalidated after prompts rather than silently switching payment routes.
Detached companions do not borrow owner funds. Canonical item removal and
wallet deduction run on a genuinely detached State candidate; failure
publishes nothing. Successful raw changes preserve the live actor and surviving
record wrappers; the unchanged Simulacrum journal compensates later save failure.
Fresh default-Cancel DM permission remains material-only.

**Semantic integration and gates.** All tracks start from published `72bd3fb1d`;
all final child tips are retained through no-ff merges with zero textual
conflicts. The unpublished local critique-report commit is not an ancestor of
the public integration, and its files remain local. Shared component,
architecture, subsystem and troubleshooting references are synchronized.

The first full combined run exposed unnecessary wallet/payment API calls for
no-debit casts. The narrow integration reconciliation gates wallet reads on
actual currency requirements and payment on actual debits, while retaining
actor/supply validation. Real Fire Bolt, Fireball, Identify and reusable-currency
controls failed before the fix and pass afterward; legacy casting assertions
and mocks were not weakened. The material branch includes the identical
production/test correction before publication.

Final full repository Jest passed **805 suites / 21,668 tests** in 95.554
seconds. Exact file/name/status comparison confirms only the existing
**one attachmentCorpus suite / 13 skipped cases**; no primary expected-failure
or new skip was added. The final real-save NPC corpus reached **954 passing
cases**, none skipped. Full ESLint and configured SCSS Stylelint passed;
pre-existing authored CSS debt and unrelated TypeScript diagnostics are not
claimed fixed.

One final combined Chromium batch passed **9/9** workflows on a fresh port:
both Simulacrum editions, four responsive manager layouts, casting-node/focus/
actor isolation, mounted ordinary/grouped/mount/feature controls, material
permission and supplies, wallet reuse/exchange/insufficiency/Play Mode, and
Shield display/expiry. Its actual loaded audit reached 1,386 spells including
77 TGTT, 268 physical supplies and three currency spells, with zero missing
typed leaves or generic Material Set labels. Its 49 manual qualifications and
target-dependent quantities remain explicit limits, not automatically proven
coverage of every possible brew.

Child evidence is not conflated with final gates: S2's four final browser
passes plus a separately authorized test-selector correction/one mounted rerun
are distinct from the parent's uninterrupted nine-test pass. S2's initial
commit silently lacked an ignored local hook shim and was validated
post-commit; S3's initial focused commit bypassed its hook without parent
authorization. Both gaps were reported, helpers restored, commits preserved,
and subsequent normal hooks used. No publication bypass is authorized.
The first batch push was correctly rejected on S3's old no-debit code;
its corrected branch then passed the normal full pre-push gate. Git-emitted
ref order, not CLI argument order, determines that hook's tested SHA.

### Round 70 — Casting, combat, companions, and site resilience — INTEGRATED

| PR | Scope |
|---|---|
| [#387](https://github.com/TrueMichato/ThelemarTools/pull/387) | S1: Simulacrum workflows, required materials, DM override and Shield display |
| [#386](https://github.com/TrueMichato/ThelemarTools/pull/386) | S2: active-form eligibility and concentration context |
| [#388](https://github.com/TrueMichato/ThelemarTools/pull/388) | S3: direct isolated companion rolls |
| [#389](https://github.com/TrueMichato/ThelemarTools/pull/389) | S4: readable update reports and invalid-template isolation |

**S1 — Required supplies, override and visible casting (bugs 1, 2, 3, 6).**
The Components picker projects required supplies from the final merged spell
pool into real inventory rows, retaining matching metadata across reload and
correct consumption/reuse. The integrated browser audit reached 1,386 spells,
254 structured requirement rows, 28 explicit priced/consumed prose rows and
270 supply items, with no uncovered detected requirements. This includes TGTT
Identify's priced prose and Simulacrum's powdered ruby. Complex/variable,
delayed or optional qualifications remain explicitly manual/DM-confirmed;
this is not a complete natural-language parser.

Missing supplies offer fresh per-cast DM permission with default Cancel, not
fabricated inventory, a stored bypass or a waiver of unrelated restrictions.
Successful casts refresh the existing public sheet display. Play Mode's legacy
slot-only path now delegates to canonical Spells while preserving ordinary/Pact
selection, ritual/no-slot intent and Cancel. Shield's visible AC and expiry
work in both modes. Source-waived feature casts retain actor-binding guards.
Simulacrum's existing creation transaction and actorSnapshot v1 authority are
preserved; verified workflows do not establish the historical preview cause.

**S2 — Form eligibility and concentration (bugs 4, 5).** Live subclass-qualified
Zodiac eligibility gates Beaver's reaction/classification and stale use before
payment, including switching, dismissal, expiry and reload. Unrelated reactions
and independent same-named features remain available. Concentration retains
default-off conditional choices, raw advantage/disadvantage and named
source-qualified dice across normal damage, Play Mode, standalone quick saves
and canonical spell constraints. War Caster and TGTT Poisoned cancel correctly.
Optional modifier-type union preserves legacy single-query behavior and avoids
id-less item duplication, wrong disadvantage rerolls and numeric cache leakage.

**S3 — Direct isolated companion rolls (bug 7).** Cards, statblocks and the
active Simulacrum manager share Initiative, six saves, skills/abilities, modes,
supported attacks and local damage controls. Exact/scaled/current companion
statistics never borrow current owner modifiers. Compound criticals double all
dice, not flat bonuses. Guarded duplicate-only Action commit/rollback preserves
owner resources; read-only rolls preserve manager spell/slot/target selections.
Feature-managed attacks retain their existing command transactions. Optional
resources/rerolls/riders and ambiguous or historically defaulted statistics
remain explicitly manual/unavailable rather than invented.

**S4 — Update reports and template isolation (bugs 8, 9).** Persistent update
reports wrap and scroll within the viewport, retain reachable independent close
controls, and log complete immutable snapshots. Reload replay is labelled as
the same event, not another update or fresh validation; association limits are
explicit. Eager runtime template construction now warns and rejects individual
invalid candidates as whole entries while preserving valid Bestiary/Encounter
preview/apply/persistence. Legacy copy/meta resolution and unrelated strict
loader/conversion/saved-operation errors are unchanged.

**Semantic integration and gates.** All four children share actual code base
`d109a12a9`; the parent's tracking commit is retained separately. All tips were
merged with `--no-ff` and zero textual conflicts. Real Spells → Page → State
tests retain equal dice from distinct sources and make picker Cancel abort
without fallback, rolls, history or expenditure. Explicit optional `rollType`
crosses public/private results to shared history, keeping all six companion
roll kinds correct for names such as "Attack Cat" and "Death Save Owl"; legacy
callers still derive type from titles. Companion documentation is synchronized.

Full repository Jest passed **802 suites / 21,600 tests**, with exactly the
baseline **one attachmentCorpus suite / 13 cases skipped** and zero failures
(97.952 seconds). The real-save NPC corpus reached **954 passing cases**, none
skipped. Full ESLint and configured SCSS Stylelint passed; unchanged authored
CSS debt is not claimed clean. Combined Chromium passed **5/5** real workflows,
including both Simulacrum editions, materials, default/explicit cancellation,
Play Mode permission/slot selection, Shield display/expiry and responsive
day/night dialogs. Child native companion/concentration/template/report checks
remain separately documented evidence, not an unexecuted combined-browser claim.

Production mutations failed the actual behavior assertions and were restored
before the final positive gates. Parent controls specifically turned total 14
into 8, rolled after Cancel, and misclassified keyword-bearing companion names.
The stopped, disproportionately slow serialized attempt is not a completed gate;
the final run uses the baseline's standard parallel command. No primary skips
or expected-failure tests were added. Local validation inputs/private fixtures
were not committed. Original symptom uncertainties remain explicitly Open above.

### Round 69 — Respec, heritage initiative, and Cleric effects — INTEGRATED

**S1 — Respec origins and choices (bugs 1, 2, 4).**

- **Starting distribution:** A six-score editor now separates starting scores
  from later increases and unknown adjustments. Standard Array, exact 27-point
  buy and manual 3-18 validation use the existing creation rules. Replay
  preserves actual capped ASI/feat deltas, including zero, rather than
  subtracting authored allocations. Recorded creation evidence is used where
  available; incomplete history stays labelled instead of inventing scores.
- **Species replacement:** Isolated origin drafts share the existing choice
  mechanics. Grouped language receipts no longer crash reversal; exact
  ownership preserves independent or unproven overlapping grants. Weighted
  picks retain distinct per-slot amounts, alternatives select one branch, and
  newly applicable background obligations are validated. Inner Cancel, outer
  Cancel, atomic Apply and Undo preserve their respective snapshots.
- **Blessed Strikes:** Catalog-backed structured choices can be reselected and
  survive reload with one acquisition-owned decision. TGTT acquisition ownership
  remains distinct from its XPHB definition source. Scoped readers reject
  inactive, foreign, contradictory or ambiguous owners; singleton declared
  aliases and separate unscoped legacy compatibility remain narrow.

**S2 — Initiative attribution (bug 3).** Exact-owner teardown no longer falls
back to deleting independent same-name modifiers. Ambiguous unowned initiative
rows remain with a warning. Initiative reads explicit adjustments plus live
named values, so changing Wisdom does not leave a stale value that an unrelated
toggle later exposes. The public preservation control captures the generated
modifier UUID, proves it reachable, fails without S2 and passes with production
S2. Dauntless Heritage itself grants fear-save advantage, not initiative.

**S3 — Cleric benefits and temporary HP (bugs 5, 6, 7).**

- **Mixed-edition Potent:** The selected modern Blessed Strikes option governs
  the Cleric benefit instead of borrowing a classic domain's competing grant.
  Legitimate classic domains keep their own mechanics. Exact acquisition keys
  admit the real TGTT Respec producer while preserving manual, foreign and
  wrong-key rows. Class tab and expanded Class modal project one canonical
  Potent feature with both sources' provenance; raw acquisitions are retained.
- **Temporary-HP gains:** Existing higher-only helpers were already correct.
  Exceptional gain callers and feedback now use the canonical grant contract:
  lower/equal gains preserve both pool and owner, and higher gains replace
  rather than stack. Raw pool editing remains replacement, not a grant.
- **Improved Potent:** An eligible, committed Cleric cantrip with confirmed
  positive damage to a creature offers twice effective Wisdom modifier as
  temporary HP at level 14. Delivery uses one runtime receipt per casting
  event, revalidates after awaits and cannot be duplicated or persisted as a
  stale offer. The shared nonblocking side-offer shell supports self and real
  companions; a named external recipient is explicitly a manual handoff, not
  remote sheet mutation. Range is 60 feet, with 61 rejected rather than clamped.
  Lower/equal grants, Cancel, coexistence with attack offers and mobile
  scrolling/touch targets are covered.

**Integration and gates.** All child tips and dependencies are preserved with
`--no-ff`, including the final exact-threshold Time Cleric follow-up. Configured
ESLint and Stylelint passed. Full repository Jest passed **773 suites / 19,976
tests**, with **2 existing suites / 208 cases skipped**, no failures and unchanged
pending-test signatures. The optional real supplied-save test was reached.
Exact Time checkpoints include levels 8 and 14; a real once-Wisdom production
plant failed at 14, and both restored MEGA/matrix tests passed.

The final complete Chromium TGTT sweep collected **53 specs / 433 cases** and
finished **428 passed / 4 failed / 1 existing CS-BUG-002 skip**, with no retries
or flaky passes (17,405.638 seconds). Time Cleric and EFA Armorer each passed all
eight cases, including their MEGA and matrix tests. The four remaining failures
are two stale Primal Champion source-label expectations (**CS-BUG-178**) and two
Gambler score-popover navigation interruptions (**CS-BUG-179**). All four
reproduced on exact original base `8f9f2717d` with matching assertion/interception
signatures (471.490 seconds). **The user explicitly approved publication with
these baseline failures disclosed.** They remain unfixed; no probes were
skipped or weakened to manufacture a green browser gate.

**Retained limits.** The original save did not reproduce a duplicate Potent
display/bonus or the reported historical -5; the historical action is still
unattributed. Actual activatable Child/Dauntless reach was zero. Its private
native independent-modifier reach was also zero, so preservation relies on the
public real-UUID control, not that import. The hypothesized Druid/class-order
leak was not reproduced; the class-local verdict is defensive scoping.
Overview receives one canonical Potent row but its incumbent passive/five-row
filter shows zero direct Potent rows. Public spawn proof refreshed the clean
Respec controller after spawn provenance finalized; the conflict guard was not
weakened. A carried missing-subclass-history issue was preserved through explicit
partial Apply. Reload regenerates eight class-modifier IDs and save metadata,
so no whole-byte reload claim is made. Four original class resources, inventory,
spell slots and all seven original cantrip UIDs remain; a new Species resource
explains the fifth resource row. Keyboard Cancel is certified, not focused-input
Escape. TS is executed by Playwright, not certified by the JS-only lint config.
The UI detector retained incumbent findings, not a whole-site clean pass.
Tablet implementation and the unrelated main checkout remain untouched.
Private fixtures and gate artifacts are not committed; backup tag, branches,
child sessions and local evidence remain available.

### Round 68 — Character lifecycle and single-owned initiative — INTEGRATED

**Character lifecycle.** Displaying Create New is not the writer. Automatic
save-before-leaving admitted untouched reset drafts, and the dropdown's
no-argument refresh read the current State rather than the saved roster.
Pristine drafts now stay unsaved; edited, unnamed, partial and explicitly saved
defaults-only characters remain valid. Normal and bulk deletion share
exact-target roster transactions, preserve survivors and confirmation-time
selection changes, and prevent stale saves or rescue mirrors from restoring a
deleted ID. Failed save/import/duplicate/spawn preservation remains retryable
without false success feedback. Narrow Export and pre-spawn callers use the same
lifecycle contract.

**Temporal Awareness.** Real PHB/EGW Chronurgy acquisition generated a stored
INT initiative modifier in addition to its live bonus: DEX +2 and INT +3 became
+8 instead of +5. Source-qualified producer suppression and proven-copy cleanup
leave one live bonus, including zero and negative INT. The same verified
Rakish Audacity registry conflict is fixed; Dread Ambusher is unchanged.
Initiative-only explicit adjustments survive reconciliation, unrelated/manual
rows remain, and ability editing repaints the initiative card. Breakdown and
actual rolls agree across save/reload and exhaustion rules.

**Tablet plan only.** A persistent session artifact covers the whole site,
Character Sheet first. The user-directed refinement prioritizes seamless play:
direct primary actions, compact inline frequent choices, rare-action overflow,
and dialogs only for genuine decisions or existing safeguards. The plan measures
taps and interruptions as well as reachability; it does not implement tablet UI
or certify physical-device behavior.

**Integration and gates.** Both child commits are preserved with `--no-ff`.
The one-line ability-modal repaint and Page lifecycle changes merged cleanly;
their shared-file regions do not overlap. Full ESLint and configured Stylelint
passed. Full Jest passed **770 suites / 19,851 tests**, with **2 existing corpus
suites / 208 cases skipped**, no failures and no primary expected-failure probes
(361.915 seconds). Counts agree between the completed stdout and Jest JSON.
The integrated Chromium regression passed **1/1**, using real Builder/Level Up,
exact initiative/card/source checks, actual rolls and two persisted reloads.
Native lifecycle evidence additionally covers New/select/reload, normal and
typed-confirmation bulk deletion, survivor HP/temp HP/notes, deleted URLs,
confirmation-time switching, Web Locks save/delete ordering, and save failure/retry.
Import dialog and delayed-load cases are Jest coverage, not native certification.

**Approved maintenance.** Baseline CraftingDataFreshness failed after restoring
its gitignored source cache. With user approval, a separate generation-only
commit reordered `name` and `source` in 36 statblock objects; deep comparison
confirmed every parsed value unchanged. The full freshness gate then passed.

**Retained limits.** No actual affected initiative export was supplied. The
historical full-name parser triple-copy case is a labelled reconstruction, not
attributed to that save. Ambiguous historical modifiers/remainders are retained
with actionable warnings rather than guessed away. The existing skipped/minimum-
only TGTT Chronurgy probe is not fix evidence; the browser regression is real
PHB/EGW, not exhaustive TGTT, tablet, Safari or deployed-site coverage. Compact
deletion evidence remains until explicit site-storage clearing; Web Locks provide
cross-tab serialization, while the fallback is in-process only. The unrelated
main checkout is not modified.

### Round 67 — Clear score history and source-qualified caps — INTEGRATED

**Integration.** The single score-owner branch and its plain-language follow-up
are integrated without rewriting either child commit. Shared source resolution
and metadata recording cover the actual export and real Builder, Quick Build
and Level Up boundaries; unrelated movement, initiative and exhaustion are
unchanged.

- **Source labels and duplicate rows:** Internal `ability[0]` paths and species
  UIDs no longer appear as display names. Exact feat ownership places Ashbound's
  Wisdom increase at Barbarian 4 and the Boon's Strength increase at 19, without
  duplicate nested placeholders. Legitimate paired TGTT ASI and feat gains stay
  separate, and actual ASIs use the full Ability Score Improvement label.
- **Truthful history:** Fresh creation/origin writes record observed values in
  their actual channels, including fixed species grants. The existing export's
  missing origin transitions are not invented or rewritten: Dexterity remains
  saved score 13 plus bonus 1, and Charisma 8 plus bonus 2. Unknown source amounts
  appear outside arithmetic rows; proven zero stays numeric. Shared disclosures
  distinguish a verified Starting score from Score before recorded increases
  and Saved bonus (history incomplete).
- **Feature caps:** Primal Champion uses its verified source: PHB maximum 24,
  XPHB maximum 25, and TGTT's inherited XPHB maximum 25. The supplied character
  now has Strength 25 and Constitution 21; Dexterity 14, Wisdom 11, Charisma 10
  and Intelligence 12 are preserved. Genuinely unresolved sources keep existing
  numbers visibly provisional, without blocking rolls or selecting an edition.
  Existing item/static/global-cap/active-state/Wild Shape ordering is preserved.

**Validation.** ESLint and configured Stylelint passed. The complete 770-suite
manifest is covered: **768 suites / 19,794 tests passed**, with the same
2 exporter suites / 208 corpus-dependent cases skipped and no failures.
The original isolated gate hit its 600-second limit after 287 successful suites;
only the remaining 483 files were continued, completing in 289 seconds.
Completed suites were not rerun, and the original timeout remains recorded as
exit 124 rather than relabelled green. Test counts are reconciled from captured
successful reports and the continuation's completed Jest JSON.

**Retained limits.** No browser, layout, shared-preview or deployed-site
certification was performed. The genuine export verifies Ashbound's identity,
applied amount and placement; its external authored entity remains unavailable,
so no complete Ashbound wizard replay is claimed. Fresh feat mechanics instead
use a separately labelled real Resilient control. Missing historical amounts
remain explicitly unknown.

### Round 66 — Clear source disclosures and walking-derived speeds — INTEGRATED

**Integration.** Both child slices and the coordinator's
integration repairs are banked on the bug-fix branch. The latest bounded full
Jest gate passed **767 suites / 19,768 tests**, with the same 2 suites / 208 tests
skipped (13 attachment-corpus and 195 real-save cases). Configured JavaScript
lint, dedicated-driver strict typing and spec collection passed.
The user authorized push and merge with the native-coverage limitation below
disclosed; this authorization does not turn the incomplete browser result green.

**S1 — Score disclosures and initiative attribution.** Owns ability-score
disclosure controls in Manager and Play Mode, their CSS, score provenance
readers, the inventory ability-override source projection, and initiative
itemization. Historical score receipts and unrelated effect producers remain
unchanged.

- **Whole-block ability hover (bug 1):** One disclosure covers the ability
  block, without overlapping native tooltips. The score button retains
  touch/keyboard pinning, separate from the existing roll controls. Concise,
  best-supported source labels omit unproven amounts and name the actual
  bonus-granting items without inventing acquisition history. Native dismissal
  no longer reopens the popover when the browser restores score-button focus.
- **Alert attribution (bug 2):** The existing initiative modifier is named
  Alert, retaining edition-specific amounts, live proficiency scaling,
  genuine custom remainders, and the canonical/effective calculation contract.
  Features-tab acquisition and removal now repaint the initiative value and
  breakdown immediately, without a reload.

**S2 — Walking-derived movement (bug 3).** Owns movement calculation,
formatted speed and speed breakdowns, plus speed-specific grant helpers.
Second-Story Work and other walking-equality grants now share one itemized
calculation, applying general bonuses and matching stance contributions once.
Destination-specific additions precede wildcard multipliers and shared
finishing; higher independent speeds remain distinct. Numeric getters,
formatted speeds and breakdown sums agree, including an explicitly stored
walking Speed of zero.

**Retained native-coverage limitation.** Native Alert add/remove, compact and Play Mode
pin/dismissal/no-unintended-roll controls, and hero keyboard/touch/mobile-night
disclosure were observed passing. The final bounded Chromium report remains
**1 passed / 2 failed**: both extended intentional-roll sequences stopped at a
legitimate Tactical Mind dialog. The dedicated driver now chooses its visible
"Keep the roll" action, but that revision has not been browser-executed. Final
four-roll compact/Play Mode confirmation remains unexecuted; no
additional browser retry or full character-build traversal was performed.

**Preserved pre-existing limitation.** Classic 2014 exhaustion tiers 2 and 5
still return 35 rather than 17 and 0 in the historical and final speed-reader
probes. Those genuine reds are retained as session evidence, not counted as
passing regressions or claimed fixed by this movement slice.

### Round 65 — ASI acquisition, ability-score sources, and Respec repair

**Integration.** The three existing child branches were merged `--no-ff`,
including the bounded regression-driver corrections. ESLint, configured
Stylelint and site JSON validation passed; the final memory-bounded full Jest
run passed **762 suites / 19,709 tests** (2 suites / 208 tests skipped).
The seven corrected export identities, two original Gambler MEGAs and nine
original feature-probe titles passed without weakening their assertions.
The final background and desktop/mobile partial-repair workflows passed
**4/4**, and the three observed Arcane Archer timeouts passed in an isolated
single-worker follow-up.

The final 433-case browser run was interrupted by a machine crash before its
report was written and is **not** claimed as completed certification. Its
artifacts and earlier failures are preserved; follow-ups were bounded and
focused, not another full run. Existing whole-test and per-feature coverage
opt-outs remain. Browser coverage is Chromium, not deployed-site or Safari
certification.

- **Missing ASI steps (bug 1):** Legitimate same-class, same-level improvement
  references could be rejected because their authored source differed from
  the owning TGTT class. Shared discovery now restores the Level Up and Quick
  Build opportunities without admitting unrelated feature identities.
- **Repeatable ASI feat (bug 2):** Restored acquisition opportunities and
  source-keyed ownership keep repeated scalar/split selections independent.
  Ordinary ASIs record actual capped deltas, including zero; Respec reverses
  those observed deltas and separately validates any paired feat.
- **Ability-score explanations (bug 3):** Hover, focus and touch disclosures
  reconcile the score and attribute evidenced ASI/feat acquisitions separately,
  without adding those gains twice. Missing legacy amounts remain explicitly
  unknown. The disclosure does not roll; the accessible modifier control does.
- **Complete background replacement (bug 4):** Respec stages the complete
  origin-choice graph, including skills, tools, languages, ability distributions,
  feats and required nested spells. Apply, cancellation, Undo and reload retain
  exact ownership and independently acquired grants.
- **Partial repairs (bug 5):** Apply permits valid edits while unchanged
  pre-existing issues remain visible in review and saved data. New, worsened or
  touched unsafe evidence still blocks it. Unproven legacy ordinary-ASI reversal
  gets targeted recovery guidance rather than a blanket legacy-feat restriction.

Regression fixtures now request the PHB Fighter's authored single Fighting
Style instead of invoking a five-pick fallback which opened reference tabs.
Persistence probes observe the exact canonical save and completed controller
initialization; mobile navigation observes actual resize readiness. These are
test-driver corrections, not production fallbacks or increased test budgets.

### Round 64 — Split ASI choices, complete feature summaries, and mobile roll results

**Integration.** Three isolated branches were merged `--no-ff`. The two
function-disjoint edits to `charactersheet-features.js` union-merged cleanly,
and shared feat-picker/display, progression/Respec, and mobile result checks
ran against the combined tree. Final repository ESLint, configured Stylelint
and JSON validation passed; the memory-bounded full Jest run passed
**755 suites / 19,486 tests** (2 suites / 208 tests skipped). The combined
Chromium run passed **6 tests**: two real ASI acquisition cases, three mobile
result cases, and one generated Champion L5 smoke. This is not a full MEGA
suite or real-device Safari validation.

- **2024 ASI allocation:** A shared resolver and picker now offer either +2
  to one ability or +1 to two distinct abilities, never both at once. Legacy
  scalar choices remain valid; split allocation maps, exact capped receipts,
  repeated acquisition, replay, reload and Respec use the existing ownership
  contract. The browser build drivers recognize the new picker. Abandoned
  ordinary ASI choices no longer survive in feat-only level history.
- **Complete feature summaries (CS-BUG-113):** The class list, Overview
  summary/fallback/counts and All Class Features use one display classifier
  and display-only equivalent-row projection. Optional/subclass rows remain
  reachable with source/owner-safe descriptions, without reclassifying
  unrelated species, background, feat or manual rows. Overview stays condensed;
  the expanded class modal is complete.
- **Mobile roll-result visibility:** The actual result card clears the
  measured fixed tabs and mobile status mirror, including text-size growth
  and safe-area padding, and uses the toast layer. Long breakdowns scroll while
  totals, dismissal and post-roll actions stay reachable. Resize, short
  landscape, Play Mode and modal ownership are handled, with observers and
  timers cleaned up when the result ends. Desktop retains its 20px placement.

### Round 63 — Multiclass, spells, tool checks, progression, and TGTT copy

**Integration.** Five isolated fix branches and a test-fixture repair branch were
merged `--no-ff`. Cross-branch checks covered the multiclass proficiency/tool
boundary and the Monk improvement/feat ownership paths. An integration-only
tooltip correction makes the initial Overview copy agree with the new Hit Die
choice. The unchanged baseline's three failing Jest suites (18 tests) were
repaired in test fixtures/assertions without production changes. Final ESLint,
configured Stylelint, and JSON validation passed; the memory-bounded full Jest
run passed **752 suites / 19,438 tests** (2 suites / 208 tests skipped). The
Round 62 item-editor follow-up was still marked open at that handoff; its stale
status is reconciled below.

- **Multiclass proficiencies (bug 1):** Equivalent armor/weapon labels could be
  granted or rendered twice, and legacy saves already contained duplicate
  entries. Semantic comparisons now prevent duplicate grants, while a read-only
  projection displays unique proficiencies without rewriting saved arrays or
  losing distinct named tools.
- **Ranger/Druid Hit Dice (bug 2):** Overview spent the largest available die
  automatically. It now lets the player choose an available die type, safely
  cancels or rejects a stale choice, and retains Shift-click maximum healing;
  Short Rest's separate die choice is unchanged.
- **Shadow Blade (bug 3):** The spell's damage had been registered as an
  all-attacks buff instead of a weapon. Casting now summons a source-scoped
  weapon with the spell's damage, upcasting, properties, range, and dim-light
  advantage, with concentration and throw/drop cleanup.
- **Tool-roll skill choice (bug 4):** The picker had hidden untrained skills.
  It now offers all relevant skills, keeps suggested skills first, and derives
  one proficiency bonus from the stronger live tool/skill training. The
  2024 paired-check advantage still requires both proficiencies; saved checks
  update with later training changes.
- **Monk improvements (bug 5):** TGTT Monk's improvement references point to
  XPHB Monk features, which the source filter had rejected. Verified
  same-class, same-level references now resolve for Level Up, Quick Build,
  progression, and Respec without relaxing unrelated feature identities.
- **Repeatable 2024 ASI (bug 6):** Duplicate-name feat rejection and
  first-match ownership discarded later picks. Each repeated ASI now has its
  own decision, ID, choice, and effect receipt across leveling, replay, reload,
  and Respec; the Features picker also permits repeatable feats. The +1/+1
  alternative was still unavailable in Round 63 and is completed in Round 64.
- **Unhindered Flurry (bug 7):** Its wording now states that the level-8
  ability costs no Focus Points, and its XPHB Flurry of Blows reference uses the
  correct level-2 feature UID.
- **Andrui's Baneful Backfire (bug 8):** Its duration uses the established
  spell representation rendered as **Until triggered**, without adding an
  unspoken expiry or repeat-trigger rule.

### Round 62 — Item editor follow-up status reconciliation

- **Custom/Modify Item editor:** The old "implementation pending" entry was
  stale. The merged inventory controller and
  [magic-item coverage documentation](docs/charactersheet/19-magic-item-coverage.md)
  already contain the shared Create/Modify/catalog-clone editor, typed damage
  controls and persistence rollback (including `ad30350a1`, `4c2b3c34f` and
  `00d38795a`). Round 64 corrects this tracking status, not the editor code;
  bespoke reference-only item effects remain manual.

### Round 62 — Character Sheet regressions and Marathoner

**Integration.** Four isolated fixes were merged into the orchestration branch with
an additional fail-first correction for forced-march save bonuses. Full ESLint,
Stylelint, JSON and Combat Method schema checks passed; the memory-bounded Jest
run passed **718 suites / 18,902 tests** (2 suites / 208 tests skipped), and
the separately run crafting-freshness test passed. The complete Chained Fury
Chromium build, including the revised on-hit offer and Marathoner feature
matrix, passed **8/8 tests**. The untracked `npc-exports/` corpus was absent,
so its optional real-save cases were not part of this gate. `npm run test:data`
still reports missing references in unchanged `data/crafting.json` and
`data/bestiary/monstergroups.json`.

- **Spectral Chains roll UX (bugs 1–2):** Attack follow-ups use the formatted roll breakdown, never an object. Optional on-hit and critical choices now sit in one durable side offer that opens a roll-aware modal only when selected; cancellation does not consume resources, and simultaneous choices cannot open overlapping modals. Real-state Jest and the Chained Fury browser on-hit path cover the flow.
- **Barbarian specialty regressions (bugs 3 and 6):** Unyielding Might grants proficiency bonus to Might, not Athletics; Lead the Pack grants it to both Athletics and Acrobatics with clearer group-check wording. Feature-owned legacy modifiers are repaired through actual Builder, Level Up, Quick Build, load, skill-row and roll paths without taking over manual modifiers.
- **Boots of Speed (bug 4):** DMG/XDMG catalog powers double speed only while activated, repaint Overview on activation/deactivation, repair legacy saved power cards, and end activation on unequip/unattune. Custom speed multipliers without an explicit power remain passive.
- **Marathoner (bug 5):** Agile Sprinter was replaced with Endurance proficiency and a dedicated prompted-DC forced-march save. A failed save may consume one selected Hit Die for a no-heal reroll; only a final failure adds exhaustion. Source-qualified legacy picks migrate, and unconditional save bonuses count once while opted-in situational bonuses carry to the reroll.

### Round 61 — Respec, Bard capstone, combat methods, specialties, and derived combat statistics

**Integration.** Seven isolated fixes were merged `--no-ff` from the certified
Respec base `9602a6f2` in dependency order. Cross-branch validation exposed a
stale critical-range variable that crashed fresh-character Combat rendering;
independent review then found that class-granted spells selected later through
Respec could lose their new ownership. Both integration-only defects now have
causal regressions, including standard and nested spell/cantrip choices. Final
gate: ESLint, JSON, Combat Method schema, Stylelint, and diff checks are clean;
**569 Character Sheet suites / 16,469 tests pass** (2 suites / 208 tests
skipped); the 17-suite overlap matrix passes **587 tests**; and the complete
Bard and Chained Fury Chromium specs pass **16/16 tests**.

- **R61-S1 — Respec skill mechanics (Bug 1):** Respec skill and expertise decisions now mutate the isolated candidate mechanically, preserve source-aware ownership and receipts, and survive Apply/reload, Cancel, conflict detection, and one-step Undo without touching live state early.
- **R61-S2 — Words of Creation (Bug 2):** XPHB and TGTT Bard 20 now receive Power Word Heal and Power Word Kill as source-qualified always-prepared spells across fresh builds, load repair, recalculation, multiclass level gates, and Respec. Class grants use reversible overlays, including when standard or nested Respec spell choices acquire the same spell later.
- **R61-S3 — Combat methods (Bugs 3–4):** Spell Shattering Strike now contains and resolves all four authored d4 outcomes. Combat Method cost parsing and activation share one transaction across Combat and Play Mode, honor fixed, free, and ranged costs, spend exactly once, and roll back failed or cancelled uses without stale persistence.
- **R61-S4 — Chained Fury flow (Bug 5):** Spectral Chains attacks and riders remain available by default while target bookkeeping is an explicit opt-in. The compact Combat/Play Mode tracker records only creature name and explicit save outcome, applies the finalized Combat Method DC, respects the authored two/four-chain capacity, and clears stale targets on every relevant lifecycle transition.
- **R61-S5 — Specialty mechanics and roll copy (Bugs 6–7):** Agile Sprinter, Lead the Pack, and Unyielding Might now apply their intended permanent mechanics, and conditional roll prompts use natural source-aware wording without broadening exact skill selectors.
- **R61-S6 — Weapon attack projection (Bugs 8.1–8.3):** one state-owned projection now supplies attack bonuses, damage, critical thresholds, and range to Overview, Combat, Play Mode, PDF, and NPC export. Source-weapon material/upgrade/magic bonuses apply once, external Ioun effects stay correctly scoped, Lies and Bladesong choose rather than stack, and regenerated Spectral Chains preserve their full `+22`, `Crit 17+`, `40 ft.` composition.
- **R61-S7 — Shield/AC projection (Bug 8.4):** inventory-backed shield AC now uses the canonical synchronized slot snapshot and signed material/upgrade normalization, so Dragon Scales correctly produce the reported 26→29→26 equip/unequip sequence without altering weapon projection.

### Round 60 — Rogue Specialty d10 rolls and tool checks

- **Rogue Specialty d10s appeared in feature text but never affected rolls:** parsed `bonusDie` data was dropped while feature modifiers were registered, and the ability/skill/save roll handlers never consumed named-modifier dice. Feature ingestion now preserves the die and tool identity; roll aggregation carries source-aware die contributions so distinct d10 grants stack while one modifier reached through multiple query paths rolls only once. Ability checks, skill checks, saving throws, and tool checks now roll the dice before total-floor effects and show the die plus source in the result breakdown.
- **Skeleton Key and Poison Expert parsed into unreachable modifier targets:** the generic tool parser now canonicalizes complete tool/kit names, so Skeleton Key targets `tool:thievestools`; Poison Expert emits both `tool:poisonerskit` and a default-off conditional `save:all` d10 against poison. Conditional-picker rows and result notes now show dice as well as flat bonuses and advantage/disadvantage.
- **Tool checks had no operable sheet surface:** the Proficiencies section now offers **Roll Tool Check** for proficient tools and tools granted a feature modifier. The flow prefers the XPHB tool's structured ability, permits an override, prioritizes relevant skill suggestions inferred from XGE headings, and still allows any proficient skill. Under the 2024 rule, tool proficiency adds PB (Tool Expertise doubles it) and pairing a proficient skill grants advantage.
- **Repeated tool+skill checks had to be rebuilt manually:** paired checks persist as custom skills with semantic tool/skill metadata. Their proficiency, Tool Expertise, advantage, ability, and `tool:*` feature dice are derived live, so later proficiency or feature changes cannot leave stale copied bonuses.
- **Existing characters and Play Mode now receive the same fix:** load migration repairs dice-less or malformed parser rows from older saves without requiring the Specialty to be removed and re-added. Play Mode treats linked tool skills as effectively proficient and disables the misleading proficiency toggle. Flat `tool:*` bonuses now appear consistently in the saved skill's displayed modifier, breakdown, passive score, and roll.

### Round 59 — Character Sheet spell, combat, item, Respec, and homepage fixes

**Integration.** Five isolated branches were merged `--no-ff` from base `db7383e2` with function-level shared-surface ownership. The only shared test file (`CharacterSheetTGTTGamblerEffects`) auto-merged cleanly and both branches' regressions remained green. Independent integration review found two cross-surface gaps—Play Mode generated-attack notes and Respec feat spell-pickers still reading live state—which were returned to their original owners, fixed in follow-up commits, and re-reviewed with no remaining significant findings. Final gate: ESLint clean, Stylelint clean, **602 suites / 16,733 tests pass** (2 suites / 208 tests skipped), plus the Chromium virtualized spell-picker regression. The base branch's 14 unrelated ESLint failures were cleared in a separate mechanical gate commit; targeted Bestiary/NPC-exporter tests remained green.

- **Bug 1 — Add Spell stopped at 100 results:** the modal's explicit `slice(0, 100)` was replaced with the measured shared virtual-list engine. Every filtered spell remains logically reachable while overscan, measured spacers, lazy row construction, bounded cache, focus retention, compact-height handling, and teardown keep the mounted DOM small and responsive.
- **Bug 2 — Jester's Mask omitted +3 spell attack/save DC for Charisma casters:** `Jester's Mask|BMT` data and item aggregation were already correct; Sorcerer and Warlock class cards manually rebuilt their spell statistics and bypassed canonical bonuses. Those branches now use the canonical Charisma spell attack/DC accessors, with exact equip/unequip and Bard guard coverage.
- **Bug 3 — Gambler could not add Dimension Door:** Dimension Door already passed the Gambler-to-Warlock class filter, but was both beyond the first 100 results and hidden by a picker max-level calculation that ignored the subclass's authoritative slot table. Full-result virtualization and slot-row-derived learnable level now expose and add the spell without broadening class-list semantics.
- **Bug 4 — Cunning Action was disconnected from Dash, Disengage, and Hide:** Action Economy now models Cunning Action as a semantic parent with accessible, visually subordinate Bonus Action alternatives sourced from the edition-correct standard actions. The ordinary Action versions remain available, and characters without Cunning Action are unchanged.
- **Bug 5 — Combat Methods appeared as Optional Features:** Action Economy now recognizes structural combat-method markers and labels them `Combat Method`, while preserving higher-priority limited-use and stamina metadata.
- **Bug 6 — attack notes only worked on manual/unarmed attacks:** Combat and Play Mode now share an attack-note storage contract. Manual notes stay on persisted attacks; generated `auto_<itemId>` notes live on the backing item's `attackOverrides.note`, remain synchronized across both surfaces, preserve sibling overrides, survive save/load, and reject transient attacks without durable storage.
- **Bug 7 — edits to Gambler's Cards/Dice/Coins disappeared:** generated tools now carry stable per-template identities independent of editable names. Reconciliation, spellcasting-focus recognition, Coins riders, attack linkage, cleanup, and legacy backfill use that identity, so all three tools preserve edits and wrapper IDs through recalculation and serialization without duplicates.
- **Bug 8 — the homepage lacked a Character Sheet link:** desktop and narrow Players grids now include matching Character Sheet tiles with an original smiling parchment illustration, accessible visible naming, decorative `aria-hidden` markup, keyboard focus, responsive 5+4/3x3 layouts, and day/night-compatible styling.
- **Bug 9 — Respec Epic Boons lost their +1 ability and disappeared:** feat-choice rendering is now fully candidate-bound, including page/spell-picker state; degraded manifests no longer destructively replace valid decision ledgers. The selected boon, ability choice, exact applied-effects receipt, compatibility choice, and progression ownership persist atomically through Apply, repeated refresh, reload, reopen, rollback, and conflict paths without double application.

### Round 58 — Encounter/Names table hashes and Items magic-row rendering

- **Encounter Generator crashed with `No encoder found for page encountergen.html`:** `UrlUtil` now registers a stable encoder for encounter tables using name, source, level range, caption, and—where present—the caption prefix/suffix that distinguish Planar and Sigil tables. A corpus-wide guard proves all 93 shipped encounter tables have unique hashes, so same-name groups remain individually selectable and deep-linkable.
- **Names had the same latent missing-encoder crash:** name-table hashes now include name, source, and option, with all 61 shipped tables covered by the uniqueness guard.
- **Official magic items appeared absent and their information looked blank:** the data was loaded, but five magic-row cells passed the unsupported `text` option to the vanilla element helper instead of `txt`. The row now renders name, type, weight, value, and attunement correctly; browser coverage verifies official non-TGTT items and the full row-to-detail path.
- **Investigated but intentionally not changed:** the deployed `sw-injector.js` 404 comes from branch-based Pages publishing omitting generated service-worker assets, and the `Permissions-Policy: attribution-reporting` warning is external to these functional regressions. Deployment repair was explicitly left out of this round.

### Round 57 — NPC export validity and Add Item filter positioning

- **NPC export emitted invalid companion-item types:** the exporter now canonicalizes sheet labels through legal incumbent codes, the loaded base-item catalog, armor metadata, and safe label mappings. Ambiguous unresolved types are omitted with an actionable warning instead of exporting invalid values. The reported 24-monster/15-item corpus, including Duralin, Talna, and Onger, is covered by a permanent attachment-driven regression harness.
- **Add Item filter dropdowns opened away from their controls:** picker modal scrollers no longer establish a fixed-position containing block, filter-menu transitions no longer include positioning properties, and the mobile modal rests without an identity transform. Browser coverage verifies Item filters across desktop, scrolled, mobile, edge, theme, keyboard, and lifecycle cases, plus shared Spell and Feat picker guards.

### Renderer — uncaught `Item type "armor" not found` crash on unregistered types (`dc157141`)

Companion to the Round-43 `getProperty` fix. `Renderer.item.getType` still had the old anti-pattern: it showed a danger toast and `setTimeout(() => { throw })` on any unregistered item type, surfacing as an uncaught error that broke rendering (e.g. hovering links on `managebrew.html`). Triggered only when external prerelease/homebrew referencing a non-canonical type such as `armor` (and properties `ADV_DIS/DBL/ENT/MON/TRIP`) is loaded — hence "only on other computers". `ADV_*` were already harmless warnings after Round 43; the remaining crash was the `getType` throw. Fixed: `getType` degrades to a once-only `console.warn` (via `_ERRORS_LOGGED_MISSING_TYPE`) and returns `undefined`; `enhanceItem` already tolerates the `undefined` through optional chaining, so unknown-typed items contribute no type entries instead of crashing. Test suite `EnhanceItemUnknownProperty.test.js` extended with a parallel unknown-**type** suite. Not a data bug — the unknown refs come from the user's third-party brews, so the correct fix is renderer-hardening, not registering those types.

### Round 56 — Character-save HP/spell-slot reset fix; portrait focal-point & zoom control; streamlined damage/heal intake + ability-score damage — INTEGRATED

**Integration.** 3 parallel worktree sessions merged `--no-ff` into throwaway branch `r56-integration` off base `885e4b7a` (backup tag `backup/pre-bugfix-integration-r56`). **Zero conflicts.** All three edit the same three files — `js/charactersheet/charactersheet.js`, `js/charactersheet/charactersheet-state.js`, `css/charactersheet.css` — but only in mutually distant regions (save/unload/persistence vs HP-block/abilities vs portrait/appearance), so git's `ort` strategy auto-merged every hunk; ownership was pre-assigned per region and each session reported exact line ranges before merge. `css/charactersheet.css` is hand-authored (edited in-session, no regen); **no SCSS or generated CSS touched this round** (no DM Screen work). Full gate green on the merged tree: ESLint clean, stylelint clean (SCSS-only lint, none changed), **567 suites / 16,281 tests pass** (`CraftingDataFreshness` passes with `.cache/crafting` populated). Net +1,842/−51 across 9 files.

Round 56 responds to four user reports: a suspected save bug resetting spell slots/HP, no way to frame an uploaded portrait, and two vitals-UX requests (streamlined typed damage/heal, ability-score damage). Items 1+2 shipped as one design-led "damage & vitals" session (used the `impeccable` shape flow); item 3 and item 4 shipped as focused single-concern sessions. Sessions never touched `bugs.md` or generated artifacts; each added its own Jest suite and ran its own full gate + rubber-duck review + browser verification.

- **Issue 4 (S-save, `ee2ecbd5`) — spell slots & HP appear to reset on refresh / character switch.** Character sheet. Intermittent, timing-dependent. Root cause was **not** in `toJson`/`loadFromJson` (the pure state round-trip is clean) but a **dual-storage-backend mismatch plus an un-awaited async write**: normal autosave persists via `StorageUtil.pSet` → localforage/**IndexedDB** (async), and the hot mutation paths (combat slot-spend/damage, spells) call `saveCharacter()` **without `await`**; meanwhile the emergency `beforeunload`/`pagehide` handlers bypassed `StorageUtil` and wrote a raw `window.localStorage` key (`charsheet-characters`) that the loader **never reads** — so the emergency save was inert and a fast refresh/switch before the async IndexedDB write settled silently lost the last slot-spend/damage. Fix (Fix 1, durable sync mirror): `_saveCurrentCharacter` stamps `_savedAt` and **synchronously** mirrors only the active character to a per-character key `charsheet-active-mirror__<id>` (via `StorageUtil.syncSet`) **before its first `await`**, then writes canonical IndexedDB (unchanged) and clears the mirror on success; `beforeunload`/`pagehide` write that same per-character mirror instead of the dead blob; `_pLoadCharacter` reconciles canonical vs mirror by `_savedAt` (mirror wins only strictly-newer; canonical wins on tie/missing), write-through + clears stale mirror. All sync writes are `try/catch` for quota-safe graceful degradation (portraits are ≤2 MB data-URLs) and the canonical store is never mutated on failure. Owns `js/charactersheet/charactersheet.js` (unload handlers, `_saveCurrentCharacter`, `_pLoadCharacter` + `_getActiveMirrorKey`/`_write`/`_read`/`_clearActiveCharacterMirror`/`_reconcilePersistedCharacter` helpers) and new `test/jest/charactersheet/CharacterSheetPersistenceBackend.test.js` (6 tests: state-roundtrip guard, mirror-beats-stale-canonical, in-flight async-write recovery, canonical-wins-on-tie, quota-exceeded degradation, write-through + stale-mirror cleanup).
- **Issue 3 (S-portrait, `7c29ca4e`) — no control over which part of an uploaded portrait is visible.** Character sheet. Portraits rendered with `object-fit: cover` and no `object-position`, so tall/wide images were center-cropped with no recourse. Fix: two new persisted `appearance` fields — `portraitObjectPosition` (default `"center center"`) and `portraitZoom` (default `1`) — with inline defaults so legacy saves load unchanged (serialized automatically by existing `toJson`/`loadFromJson`, no serial changes). A compact **inline** (no-modal, progressive-disclosure) editor appears as a hover-revealed "Adjust" affordance **only when an image is present**: a drag focal-point frame (pointer delta → clamped `X% Y%` object-position), a zoom slider (1–3 → `transform: scale`), Reset-to-center, and Done; the container's normal change-portrait click is preserved. Framing is applied as inline styles (`object-position` + `transform` scale + `transform-origin`) at **all three render spots** — overview 64 px, notes 100 px, and play-mode status portrait. `_sanitizePortraitPosition` (token whitelist + %-clamp) and `_sanitizePortraitZoom` (finite, 1–3, 2 dp) run in both the setter and render paths (defense-in-depth, rejecting `url()`/`expression`/quotes/semicolons). Editor DOM is built in JS (no `charactersheet.html` edits → zero HTML overlap). Owns `charactersheet.js` (portrait region: `_renderPortrait` rewrite + `_renderPortraitFocalControl`/`_openPortraitFocalEditor` + sanitizers), `charactersheet-state.js` (appearance object, +2 fields), `charactersheet-playmode.js` (identity portrait + pure sanitizer helpers), `css/charactersheet.css` (one scoped block after the notes-portrait rules), + `CharacterSheetPortraitFocal.test.js` (8 tests). Browser-verified: drag/zoom/reset, all three spots reflect framing, day+night, 390 px, data-URL + external-URL, and a legacy save with neither field falling back to center/×1.
- **Issue set 1+2 (S-damage-vitals, `cd81b14a`) — streamlined typed damage/heal + ability-score damage.** Character sheet, both built on **existing engines** (no engine rewrites). **F1 — inline damage/heal intake** on the HP block (`_renderHp`, shown in both Overview and Combat, not a modal): an amount input + session-remembered 13-type damage picker (+ `— Untyped`) + Damage/Heal buttons (replacing the bare buttons; temp-HP input untouched), a **live mitigated preview** computed via `applyDamageDefenses()` *without applying* (`14 → 7 · Resisted`, `0 · Immune`, `28 · Vulnerable`), Apply routed through the shared `_pApplyDamage` pipeline → existing `takeDamage({damageType})`/`heal()` (Death-Ward / zero-HP / concentration paths preserved) + a brief HP-bar flash (`−7 fire · resistance`), and a read-only defenses chip strip from `getEffectiveDefenses()`; buttons disable at 0. **F2 — ability-score damage** modeled as **stackable `custom` active states** carrying `{type:'abilityDamage', target, value}` (so it rides the existing active-state serialization and survives reload): `getAbilityScore()` gains a final `Math.max(0, computed − summedDrain)` step (**floor 0, not 3**) via a recursion-free `_getAbilityDamageFromStatesRaw`, with the Wild-Shape override still taking precedence; because `getAbilityMod` derives from it, AC/saves/skills/carry auto-cascade. API `applyAbilityDamage`/`removeAbilityDamage`/`clearAllAbilityDamage` (+ getters); a progressive-disclosure affordance by the ability grid with a `🩸 −N` drain badge (`STR 16 → 13`); STR/CON reaching 0 shows a strong **non-lethal** warning (never auto-kills); clear-per-chip and a long-rest "Restore ability damage (−N total)" row shown only when drains exist. Owns `charactersheet-state.js` (`getAbilityScore` + drain helper + ability-damage API), `charactersheet.js` (HP-intake wiring in `_renderHp`, drain badge/affordance in the abilities block, `_onDamage`/`_pApplyDamage`), `charactersheet.html` (HP-intake markup), `charactersheet-rest.js` (long-rest restore row), `css/charactersheet.css` (one scoped block appended at EOF), + `CharacterSheetDamageVitals.test.js` (18 tests: typed-preview, ability cascade/floor-0/no-auto-kill, apply/remove/clear-all + stacking, serialization round-trip, rest-restore). `charactersheet-combat.js` was **not** touched (F1 render lives with the canonical HP renderer), shrinking the overlap surface. Browser-verified day+night @390 px with computed WCAG AA (drain text 5.66/7.06, borders 4.83/4.64).
- **Hotfix (`aa77e117`) — Round 56 integration broke the sheet layout and Builder.** The S-damage-vitals HP-intake markup (`cd81b14a`) opened `<div class="charsheet__dmg-intake">` in `charactersheet.html` but never closed it. HTML tag-balancing is silent, so the browser auto-nested: the missing `</div>` shifted every following section closer one level too shallow, leaving the HP section and all downstream sections mis-nested. Symptoms: the sheet opened scrolled to the bottom, the **Builder tab rendered empty**, and some machines threw a downstream "armor not recognized by renderer" error. Fix: inserted the single missing `</div>` (7-tab indent) after the `.charsheet__dmg-defenses` line, restoring div open/close balance (470/470; base was 465/465, broken HEAD 470/469). Browser-verified: Overview + Builder render correctly, sheet opens at top, **zero console errors**; full Jest **568 suites / 17,235 pass**. Owns `charactersheet.html` only (+1 line).
- **Hotfix (`d367e258`) — the portrait focal-point control from Issue 3 was invisible/unusable.** User report: "portrait framing is not done well at all." Root cause: `_renderPortraitFocalControl` appended the "Adjust" trigger *and* the inline pop-over editor as **children of the portrait container**, which is `overflow: hidden` with a circular `border-radius: 50%` (64 px overview) / rounded `border-radius: 8px` (100 px notes) — so both the trigger and the editor were clipped away and could never be seen or clicked, leaving the whole framing feature dead on arrival. Fix: (1) wrap both portrait containers in a new **non-clipped** `.charsheet__portrait-frame` wrapper (`charactersheet.html`, +1 wrapper each, div balance 472/472) so the trigger can live *outside* the clip — a hover-revealed pill labelled "Frame" pinned at `-4px`; (2) replace the clipped inline pop-over with a proper **modal WYSIWYG crop editor** (`_openPortraitFrameModal` via `UiUtil.getShowModal`): a square crop stage with an inscribed **circular mask** (circle = overview crop, square = notes crop), drag-to-pan (inverted drag-the-image semantics → clamped `X% Y%`), a 1–3× zoom slider, Reset-to-center, and Done (commit persists via `setAppearance` + save + re-render); (3) drop the dead `_openPortraitFocalEditor` pop-over and its CSS. Sanitizers and the two persisted `appearance` fields are unchanged, so `CharacterSheetPortraitFocal` (8 tests) still passes as-is. Browser-verified (Fighter 5 + a tall test portrait): Frame pill visible un-clipped, modal opens, drag pans (`50% 50%` → `50% 12.5%`), zoom scales (2.00×), Done persists, and overview + notes + play-mode all reflect the saved framing across day+night with **zero console errors**. Owns `charactersheet.html`, `js/charactersheet/charactersheet.js` (portrait region only), `css/charactersheet.css` (portrait framing block). Full Jest **568 suites / 17,235 pass**.

### Round 55 — Action Economy spell action-type clarity; NPC Manager text-enlargement tiers + combat-vitals tracking — INTEGRATED

**Integration.** 2 parallel single-owner sessions merged `--no-ff` into throwaway branch `r55-integration` off base `6499f752` (backup tag `backup/pre-bugfix-integration-r55`). **Zero conflicts** — file ownership fully disjoint (charactersheet combat / DM Screen NPC tracker), verified by an empty two-way overlap check before merging. Only shared generated surface was `css/dmscreen.css` (from S2's `dmscreen-npc-tracker.scss`), regenerated once at integration (`sass --style=compressed`, single-line compressed output — new `.dm-npc__vitals/deathsaves/recharge/concentration` + `--dm-npc-scale` classes verified present); S1's `css/charactersheet.css` is hand-authored (edited in-session, no regen). Full gate green on the merged tree: ESLint clean, stylelint clean, **530 suites / 15,251 tests pass** (`CraftingDataFreshness` passes with `.cache/crafting` populated).

Round 55 responds to two user requests: improve how spellcasting reads in the Action Economy, and deepen the NPC Manager with larger text and more live tracking. Both are design-led (each session used the `impeccable` skill) and scoped by a clarifying question before spawn. Sessions never touched `bugs.md` or generated artifacts; each added/extended only its own Jest suites and ran its own full gate + rubber-duck review + browser verification.

- **Issue set 1 (S1, `e1213e6e`) — Action Economy spell action-type clarity.** Character sheet. A full caster flooded the Action column of the Action Economy panel with many action-cost spell rows, burying the rare Bonus/Reaction spells that actually matter for turn planning (the user: "help you understand which spells are which type of actions, but not bog down the list"). This is **presentation-only** — the Combat Spells section + spell modal remain the real casting surface (no cast/slot/upcast added). Fix: in the **Action column only**, action-cost spells collapse into one compact native `<details>` disclosure `✦ Spells · N ›` (collapsed by default, height-neutral, keyboard-accessible), expandable on demand; a small threshold keeps very short spell lists inline so martials/half-casters aren't forced to click. **Bonus and Reaction spells stay as individual inline rows** (few and forgettable). Hover-to-preview, cantrip vs leveled subtitles, the disclosure's open/closed state across re-renders, and every non-spell row (attacks/features/items/custom/standard actions) + the flat compact 3-column layout are preserved. Owns `js/charactersheet/charactersheet-combat.js` (`renderCombatActionEconomy()` — extracted a shared `buildRow()` closure + spell/non-spell partition), `css/charactersheet.css` (`.cs-combat-action-economy*` block — new `__spells/__spell-summary/__spell-count/__spell-chevron/__spell-children` + reduced-motion guard), the action-economy Jest suite (+5 render tests), and one additive `_clazz` field on the char-sheet test mock (`test/jest/charactersheet/setup.js`). Browser-verified on a wizard/9: 11 action spells collapse to one row, Reaction spells remain individual, day/night/390px clean, 0 console errors.
- **Issue set 2 (S2, `759cb451`) — NPC Manager text tiers + combat-vitals tracking.** DM Screen. **(A) Text enlargement:** the size control was a 2-button Normal/Large group whose "large" tier hard-coded per-element font sizes and *shrank* secondary/muted text (an accessibility regression), and descendants used root-anchored `rem` so a scale couldn't cascade. Fix: a single `--dm-npc-scale` on `.dm-npc__layout` with `font-size: calc(1rem * var(--dm-npc-scale))`, all 28 descendant sizes converted `rem`→`em` so they inherit the scale, the shrink block removed, and the control expanded to 4 aria-pressed tiers A/A+/A++/A+++ (Normal 1.0 / Large 1.125 / X-Large 1.28 / XX-Large 1.45). **(B) Combat vitals:** a consolidated **Vitals** detail section (above Spell Slots) adds death-save pip clusters + Stable/Dead badge, Legendary Resistance & Legendary Action steppers (Use/+1/Reset), Recharge chips + Roll-recharges, a Reaction toggle pill, and an at-a-glance Concentration chip; the roster row gains a compact death-save cluster + Reaction pill. Trackers auto-detect from the statblock (new `-resource.js` helpers mirroring charge detection: LR from `Legendary Resistance (N/Day)`, LA = `Number(legendaryActions) || 3` when `legendary[]` present, recharges from `{@recharge N}` tags, bare → 6) with a manual add/edit/remove fallback, and the section degrades cleanly for non-legendary NPCs. Serializer **v5**: new compressed per-NPC key `vi = {ds:{s,f}, lr:{c,m}, la:{c,m}, rc:[{id,n,mn,r}], co}` (`lr`/`la`/`rc` omitted when absent); legacy v1–v4 saves with no `vi` back-derive all vitals from the monster snapshot (as `ss`/`ch` do); `reactionUsed` is runtime-only (never serialized — a per-turn flag whose stale restore would be wrong); the text-size enum widened with legacy `normal`/`large` still loading. Owns `js/dmscreen/npctracker/{resource,serial,detail,roster,dmscreen-npctracker}.js`, `scss/includes/dmscreen-npc-tracker.scss` (scale tiers + rem→em + vitals day/night styling + narrow stacking), `docs/dmscreen/10-npc-manager.md`, the NPC Jest suite (+164 lines). `css/dmscreen.css` regenerated centrally. Browser-verified on a legendary undead dragon (auto-detected LR 3/3, LA 3/3, Breath Weapon recharge 5–6): all trackers exercised, all 4 tiers legible day + night, no overflow down to 254px @ XX-Large.

### Round 54 — Action Economy compact-design rollback + combat-resource hovers; NPC Manager visual overhaul + modern-condition source preference — INTEGRATED

**Integration (no push at this step).** 2 parallel single-owner sessions merged `--no-ff` into throwaway branch `r54-integration` off base `d05d439d` (backup tag `backup/pre-bugfix-integration-r54`). **Zero conflicts** — file ownership fully disjoint (charactersheet combat / NPC tracker), verified by an empty overlap check before merging. Only shared generated surface was `css/dmscreen.css` (S2 npc-tracker.scss), regenerated once at integration (`sass --style=compressed`); S1's `css/charactersheet.css` is hand-authored (edited in-session, no regen). Full gate green on the merged tree: ESLint clean, stylelint clean, **530 suites / 15,233 tests pass** (`CraftingDataFreshness` passes with `.cache/crafting` populated).

Round 54 responds to user feedback on the Round 53 deliverables: the R53 action-economy redesign felt bloated/obtrusive, and the NPC Manager looked poor in dark mode / too plain in day mode, defaulted conditions to 2014, and lacked combat-resource hovers. Sessions never touched `bugs.md` or generated artifacts; each added/extended only its own Jest suites and ran its own full gate + rubber-duck review + browser verification.

- **Issue set 1 (S1, `ae0cfff2`) — Action Economy compact rollback + Combat Resource hovers.** Character sheet. **(1) Bloated overview:** R53's redesign wrapped every action/bonus/reaction bucket in bounded scrolling + `__content`/`__section`/`__body` layers with sticky "Your options"/"Rules actions" labels, making the panel tall and heavy (reconstructed R53 panel = 1578px vs compact = 1029px in the same layout). Restored the pre-R53 (`9929d8b1`) flat three-column render contract + compact `.cs-combat-action-economy*` CSS (small header/count, one flat list, compact bordered rows, inline subtitle, no labeled sections/sticky labels/internal scrolling), keeping only height-neutral optional/TGTT subtitle tinting. **Presentation-only** — all R53 mechanics preserved (`getCombatActionEconomy`, `_getStandardActionEconomyEntities`, edition/TGTT detection, `_mergeBrewData` action merge, `_getActionEconomyNameHtml`, TGTT Help/Hide/Strangle/Disruptive Strike, TWF, DMG Disarm/Overrun/Tumble, synthesized XPHB Unarmed Strike hover, combined Utilize + Item Utilization hover). **(2) Combat Resources not hoverable:** `renderCombatResources()` interpolated `resource.name` as plain text; added combat-local `_getCombatResourceNameHtml` that snapshots `getFeatures()` once, resolves `featureId` then exact feature name, delegates to the existing `_getFeatureHoverLink` (canonical hover for real features, local generated hover from `entries` for custom/homebrew), and falls back to escaped plain text for synthetic/unbacked pools — pip/spend behavior unchanged. Browser-verified on Illrigger 5 (Octavius Katro): feature-backed resources (Forked Tongue/Devastator/Invoke Hell) hover, unresolved (Endure Elements) stays plain, 0 console errors. Owns `js/charactersheet/charactersheet-combat.js` (render regions), `css/charactersheet.css` (`.cs-combat-action-economy*`), + focused Jest.
- **Issue set 2 (S2, `73a12d68`) — NPC Manager visual overhaul + modern-condition source preference.** DM Screen. **(1) Poor visuals:** the tracker used many unrelated hard-coded day/night values; night overrides flattened surfaces to one background/border and left muted text/chips weak, while day had little roster/detail/resource/Encounter-Control separation. Introduced scoped NPC surface tokens in `scss/includes/dmscreen-npc-tracker.scss` (tactical-slate structural chrome, warm-parchment day surfaces, dedicated high-contrast night tokens, stronger full-border selected states, condition-color chip tinting, clearer At-a-Glance/resource/Encounter-Control depth), cohesive with the rest of the DM Screen; preserved 300px + Large-text behavior with no structural DOM changes. **(2) Conditions defaulted to 2014:** `_getDedupedByName` kept the first sourced entry, so PHB beat XPHB/TGTT in site-data order. New condition-only `_getDedupedConditions` + `getNpcTrackerConditionSourceRank` rank sources `TGTT/TGTT-* > XPHB > other sourced > PHB > null`, so the modern/homebrew version wins and flows into picker labels/colors + hover source/hash; skills dedupe intentionally left unchanged (UID-sensitive monster-bonus resolution not analogous). Custom/orphan conditions still round-trip without a loaded catalog. Browser-verified: Frightened chip hover resolves to `conditionsdiseases.html#frightened_tgtt` showing TGTT p38 modern text. Owns `js/dmscreen/npctracker/dmscreen-npctracker-data.js`, `scss/includes/dmscreen-npc-tracker.scss`, `docs/dmscreen/10-npc-manager.md`, NPC Jest. `css/dmscreen.css` regenerated centrally at integration.

### Round 53 — Action Economy overhaul (homebrew edition, unified Grapple/Shove, missing actions, redesign), NPC Manager depth (resources + condition effects + polish), NPC relationships design — INTEGRATED

**Integration (no push at this step).** 3 parallel single-owner sessions merged `--no-ff` into throwaway branch `r53-integration` off base `9929d8b1` (backup tag `backup/pre-bugfix-integration-r53`). **Zero conflicts** — file ownership fully disjoint (charactersheet action-economy region / NPC tracker / a new design doc), verified by an empty three-way overlap check before merging. Only shared generated surface was `css/dmscreen.css` (S2 npc-tracker.scss), regenerated once at integration (`sass --style=compressed`); S1's `css/charactersheet.css` is hand-authored (edited in-session, no regen) and S3 is docs-only. Full gate green on the merged tree: ESLint clean, stylelint clean, **530 suites / 15,228 tests pass** (`CraftingDataFreshness` passes with `.cache/crafting` populated). The three slices are genuinely independent — no semantic reconciliation needed.

Round 53 follow-ups building on Round 52's S3 (action economy) and S1 (NPC manager). Sessions never touched `bugs.md` or generated artifacts (orchestrator-regenerated at integration); each added/extended only its own Jest suites and ran its own full gate + rubber-duck review + browser verification.

- **Issue set 1 (S1, `09e350f6`) — Action Economy overhaul.** Character sheet. Five root causes fixed without mutating shared edition helpers (protects epic-boon/level-19 callers): **(a) modern homebrew misclassified as 2014** — `_is2024ActionEconomy` delegated to exact-match shared helpers, so TGTT sub-sources (e.g. Illrigger `TGTT-IllR`, `edition:None`) and external brew classes fell to 2014; added combat-local `_getActionEconomyStartingClass` / `_is2024ActionEconomyClass` / `_isTgttActionEconomy` resolving explicit `classic`/`2014`/`SourceUtil.isClassicSource` → classic and explicit `one`/`2024`/TGTT-family (plus unknown external homebrew + classless) → modern, chronological-first class authoritative. **(b) 2024 Grapple/Shove semantics missing** — added a synthesized 2024 `Unarmed Strike` rules action (subtitle `Damage · Grapple · Shove`, hover → real `Unarmed Strike|XPHB` variantrule); standalone Grapple/Shove stay 2014-only. **(c) TGTT Item Utilization absent** — `_mergeBrewData` attaches loaded `Item Utilization|TGTT` variantrule as supplemental content on XPHB Utilize; combat builds one inline hover with standard Utilize + a titled Item Utilization section (canonical hover fallback preserved). **(d) missing/wrong-source actions** — `_mergeBrewData` now merges `brewData.action` into `_actionsData` (previously site-only, so the 4 TGTT actions never reached the sheet); resolver generalized to ordered sources (modern prefers TGTT→XPHB→PHB, so TGTT Help/Hide replace XPHB); modern TGTT chars also get Strangle (bonus) + Disruptive Strike (reaction); Two-Weapon Fighting added both editions; DMG Disarm/Overrun/Tumble added all editions (labeled `DMG optional`). **(e) cramped overview** — each cost lane redesigned with count header, `Your options` vs `Rules actions` sections, wrapping rows, TGTT/DMG labels, bounded desktop scroll w/ sticky labels, uncapped narrow layout, day/night parity. Browser-verified on a real Illrigger 5 (Octavius Katro). Owns `js/charactersheet/charactersheet-combat.js` (action-economy region), `js/charactersheet/charactersheet.js` (`_mergeBrewData` only), `css/charactersheet.css` (`.cs-combat-action-economy*`), + focused/new Jest.
- **Issue set 2 (S2, `99aeef9f`) — NPC Manager live-play depth + polish.** DM Screen. **Text size/liveliness:** persisted Normal/Large `A`/`A+` control (`data-text-size`) + impeccable-guided hierarchy/spacing/color/shadow polish w/ 300px + night rules. **Special Equipment:** case-insensitive normalization moves `trait[].name ~= /special equipment/i` first (also supports direct `monster.specialEquipment`). **Proficiency bonus:** prominent At-a-Glance PB row (`monster.pbNote` else signed `Parser.crToPb(cr)`). **Condition hovers:** catalog entries preserve sourced site/homebrew entities; chips bind standard `Renderer.hover` specified-link handlers (unknown customs stay safely non-hoverable). **Condition→roll effects:** data-driven adv/disadv-cancellation / auto-fail / unavailable-attack mapping w/ reason labels (Poisoned/Frightened/Blinded/Restrained/Prone/Invisible/Paralyzed/Stunned/Unconscious/Petrified/Incapacitated; unknown brew infers nothing). **Spell slots:** derives maxima from `spellcasting[].spells[level].slots`; Cast/+1/Reset UI. **Charges:** auto-detects `N charges` in Special Equipment + manual add/edit/remove; Use/+1/Reset. Serializer bumped to v4 (`s.ts`, per-NPC `ss`, per-NPC `ch`), legacy saves derive slots/charges from monster snapshots, backward-safe. Browser-verified (Moonlit Arcanist: Special Equipment first, PB +3, slots, Moon Wand charges, Poisoned → disadvantage on Arcana + wand attack; reload-persisted). Owns `js/dmscreen/npctracker/*` (new `dmscreen-npctracker-resource.js`), `scss/includes/dmscreen-npc-tracker.scss`, `docs/dmscreen/10-npc-manager.md`, NPC Jest.
- **Issue set 3 (S3, `155775de`) — NPC relationships design doc (no code).** DM Screen planning. Design-only per user decision (implement in a later round). New `docs/dmscreen/11-npc-relationships-design.md` (522 lines) proposes top-level directional relationship records separate from live-play state: one NPC subject + party/PC/NPC targets (V1), five-step disposition scale, freeform tags, current summary, append-only timestamped history; references NPC roster IDs + Party Tracker character IDs w/ persisted last-known labels and non-destructive relink; V1 = selected-NPC section + manager-wide ledger (matrix V2, graph stretch); consumes `partyTrackerUpdate`, mutations in `NpcTrackerRoot`, compressed serialization w/ backward-safe defaults. Lists open decisions (disposition vocabulary, NPC-only subjects, synthetic vs named party targets, timestamp semantics, tag taxonomy, multi-Party-Tracker identity). Owns only the new doc.

### Round 52 — NPC Manager homebrew + UX redesign, Item Maker impeccable polish, edition-aware action economy — INTEGRATED

**Integration (no push at this step).** 3 parallel single-owner sessions merged `--no-ff` into throwaway branch `r52-integration` off base `09106527` (backup tag `backup/pre-bugfix-integration-r52`). **Zero conflicts** — file ownership was fully disjoint (NPC tracker / makebrew+item-builder / `charactersheet-combat.js` action-economy region), verified by an empty overlap check before merging. Only shared surface was generated CSS: `css/dmscreen.css` (S1 npc-tracker.scss + S2 item-builder.scss) and `css/makebrew.css` (S2 makebrew.scss), regenerated once at integration (`sass --style=compressed`); `test/e2e/utils/tgttFeaturePools.ts` regenerated but produced **no diff** (no session touched TGTT JSON). Full gate green on the merged tree: ESLint clean, stylelint clean, **529 suites / 15,206 tests pass** (`CraftingDataFreshness` passes with `.cache/crafting` populated). No semantic reconciliation needed — the three slices are genuinely independent.

Three follow-up items (character sheet + DM Screen) building on Round 51's S1/S2/S6, decomposed into 3 region-disjoint single-owner sessions. Sessions never touched `bugs.md` or generated artifacts (orchestrator-regenerated at integration); each added/extended only its own Jest suites and ran its own full gate + rubber-duck review.

- **Issue 1 (S1, `e984b163`) — NPC Manager: homebrew support + live-play UX redesign.** DM Screen. Root cause: every condition mutation/picker/serializer path treated `Parser.CONDITIONS` as exhaustive (and `_getConditions()` ran on BOTH serialize + deserialize, deleting any brew condition even when the brew was merely unavailable during load), while skills enumerated only `Parser.SKILL_TO_ATB_ABV` and the roll path used `Parser.skillToAbilityAbv`, so `Name|SOURCE` monster keys + installed-brew skill entities were invisible with no governing-ability fallback. New `dmscreen-npctracker-data.js` memoizes site + installed-brew catalogs for conditions/statuses and skills (via `DataLoader.pCacheAndGetAllSite/Brew(PG_CONDITIONS_DISEASES)` + the `skill` page loader), with immediate parser fallbacks, case-insensitive dedupe, UID-aware skill descriptors and monster-key merging; the root renders immediately then refreshes asynchronously (deferring rerender while a panel input is focused, guarding a detached root). Custom conditions are normalized/deduped but never parser-whitelisted (orphans stay visible/removable and round-trip without a loaded catalog); skills resolve exact-UID bonus → bare-name bonus → loaded governing-ability → flat `+0` lore. Roster redesigned for at-table control (HP + conditions always visible; alias/group/delete behind an Edit disclosure); detail command header; clearer Encounter Control flow; night + narrow parity. Browser-verified with a live brew (Bleeding/Corruption/… conditions; TGTT Cooking/Culture/Endurance/… + `Ancient Engines|HB` skills). Owns `js/dmscreen/npctracker/*` + `scss/includes/dmscreen-npc-tracker.scss` + `docs/dmscreen/10-npc-manager.md` + NPC Jest suites.
- **Issue 2 (S2, `963789ca`) — Item Maker impeccable visual/UX polish.** Preserved all R51 mechanics + the Base→Composition→Details→Review&Save flow; applied an impeccable-driven polish pass to both surfaces: Makebrew Item Builder (guided four-step rail, stage intros, stronger preset/composition/review hierarchy, semantic ready/warning/error banners, provenance "Saved under" labels, labeled resolved preview, prominent save, keyboard focus, responsive 2×2/single-column rails, night parity) + the DM Screen embedded/focused item builder (compact summary panel, sticky stage rail/cards, loading/error/empty states, container-responsive, night parity), including scoped `.mkbru_cw__*` overrides for the Crafting Material/Recipe/Item Material workbench modes. Save/validation metadata now preserves persistence-failure severity. Owns `js/makebrew/makebrew-item.js`, `scss/makebrew.scss`, `js/dmscreen/itembuilder/dmscreen-itembuilder.js`, `scss/includes/dmscreen-item-builder.scss`, item-builder Jest. Did NOT touch `charactersheet-upgrades.js`.
- **Issue 3 (S3, `2e6aac9b`) — Action Economy standard actions now edition-aware.** Root cause: `ACTION_ECONOMY_STANDARD_ACTION_NAMES` was a fixed 2014-name list resolved XPHB-by-exact-name else PHB, so 2024-renamed actions silently fell back to 2014 (e.g. `Use an Object` never resolved its XPHB name `Utilize`) and 2024-only actions were missing. Now derives the character's edition from `getChronologicalFirstClass()` → the full stored class's `edition`/source (`edition==="one"` wins, else `_sourceIs2024()`/`is2024Source()`; legacy saves fall back to `isStartingClass` then first stored class; classless defaults to 2024/TGTT), and selects a curated per-edition set — **2014:** Attack, Dash, Disengage, Dodge, Grapple, Help, Hide, Ready, Search, Shove, Use an Object, Opportunity Attack; **2024/TGTT:** Attack, Dash, Disengage, Dodge, Help, Hide, Influence, Ready, Search, Study, Utilize, Opportunity Attack — resolved strictly within the selected edition (no cross-edition fallback, deduped). Verified against real PHB and XPHB/TGTT builds; non-standard attack/spell/feature economy entries unaffected. `js/charactersheet/charactersheet-combat.js` (action-economy region) + focused Jest only.

### Round 51 — NPC Manager UX, Item Maker non-TGTT sources, feat calcs (Draconic/Speedy/Metamagic Adept), Paladin/generic feature-option pools, skills & checks, combat action economy + Shoulder Check — INTEGRATED

**Integration (no push at this step).** 6 parallel single-owner sessions merged `--no-ff` foundations-first S5→S3→S4→S6→S1→S2 into throwaway branch `r51-integration` off base `251b4fb7` (backup tag `backup/pre-bugfix-integration-r51`). **Zero conflicts** on every merge — the 3-way `charactersheet-state.js` overlap (S3 AC/speed/sorcery + S4 `getAdvantageState` + S5 `addFeature`) and the 2-way `charactersheet.js` overlap (S4 skill render + S6 constructor/`_pLoadData`) both auto-unioned cleanly by `ort` (disjoint regions). `css/dmscreen.css` (S1) + `css/makebrew.css` (S2) + `test/e2e/utils/tgttFeaturePools.ts` regenerated once (the pools `.ts` changed only its source-SHA header — S6 edited only Shoulder Check prose, S5 no TGTT JSON). One integration lint fixup (S4 test doublequote — S4 only ran targeted ESLint). Full gate green on the merged tree: ESLint clean, stylelint clean, **528 suites / 15,188 tests pass** (sole non-pass = environmental `CraftingDataFreshness.test.js` needing the gitignored `.cache/crafting/*.json`, confirmed passing once the cache is populated). TGTT JSON re-parsed OK. **Semantic reconciliation (S3↔S5):** a new orchestrator regression (`CharacterSheetR51IntegrationReconcile.test.js`) proves a single `addFeat` of Metamagic Adept simultaneously grants +2 sorcery points (S3) AND lands both metamagic optional-feature picks through S5's rewritten `addFeature` (7 total SP on a base-5 sorcerer), with `useSorceryPoint`/`removeFeat` unwinding both and never refunding spent points.

Eleven reported items (character sheet + DM Screen, TGTT-flavoured unless noted), decomposed into 6 region-disjoint single-owner sessions. Sessions never touched `bugs.md`, generated CSS, or generated `tgttFeaturePools.ts` (orchestrator-regenerated at integration); each added only its own Jest suites.

- **Bug 1 (S1, `361bedb2`) — NPC Manager UX overhaul.** DM Screen. Roleplay detail now surfaces ALL standard skills (listed proficiencies emphasised; every unlisted skill routed through `getNpcTrackerRollBonus` governing-ability fallback) instead of only `monster.skill`; the full statblock renders through the canonical `Renderer.monster.getCompactRenderedString` inside one `.ve-stats` table (fixes invalid double-wrapped nesting + night-mode white-out); one-click removable condition chips + quick-add selects routed through `getNpcTrackerConditionsAfterUpdate` (serializer stays v3); Encounter Control reshaped to lead with roll setup → results/handoff, HP/conditions demoted to a secondary disclosure. Owns `js/dmscreen/npctracker/*` + `scss/includes/dmscreen-npc-tracker.scss` + `docs/dmscreen/10-npc-manager.md`. Initiative-Tracker handoff + HP-undo preserved.
- **Bug 2 (S2, `f1c177ec`) — Item Maker overhaul + non-TGTT source support.** Replaced the duplicated, name-hardcoded mechanics resolution (builder local switch + `charactersheet-upgrades.js` TCAH/TGTT-only) with ONE source-qualified `name|source` descriptor/aggregation layer shared by preview + sheet runtime; structured non-TGTT upgrades/gems/materials now contribute bonuses/effects/resources/powers/spells and survive reference-only save→reload→sheet application exactly once (prose-only TCAH/TGTT behaviour stays built-in; wrong-source names never inherit built-ins). Unified Makebrew + DM panel 25 to Base→Composition→Details→Review&Save; crafting-material presets merge site + Brew + the read-only Arcadia 8 adapter. Owns `js/itembuilder/*`, `js/makebrew/makebrew-item*.js` + `makebrew-crafting-*`, `js/dmscreen/itembuilder/dmscreen-itembuilder.js`, `charactersheet-upgrades.js` (sheet-side resolver only — did NOT touch `charactersheet-state.js`/`-inventory.js`), item/makebrew SCSS. Reference-based canonical JSON + `projectForPreview()` exact-once preserved.
- **Bug 3 (S3, `538008e2`) — Draconic Resilience AC now applies as unarmored defense.** Root cause: the registered formula used `conditional:"while unarmored"`, which `_getBestAcFormula()` blanket-skips, and was hardcoded PHB `13+DEX`. Fixed with a source-aware structured `requireUnarmored` flag (NOT by un-skipping arbitrary conditional formulas): PHB `13+DEX`, XPHB/TGTT `10+DEX+CHA`; `getAc()`/`getAcBreakdown()` agree, body armor suppresses it, Barbarian/Monk unarmored-defense + multiclass still pick the higher AC. `charactersheet-state.js` only.
- **Bug 4 (S3, `538008e2`) — Speedy feat `+10` walk speed.** Registered a `speed:walk +10` FeatureEffectRegistry entry reusing the existing reversible feat-speed modifier lifecycle; stacks with Mobile; consistent across numeric/formatted/breakdown readers.
- **Bug 5 (S3, `538008e2`) — Metamagic Adept `+2` sorcery points.** Added generic `resourceMaxBonus` feat effect + tracked-delta reconciliation on add/remove/load/read. Sorcerers gain +2 on top of their class pool; non-Sorcerers get a standalone 2-point pool; the feat ID is NEVER attached to a Sorcerer's shared class pool (so `removeFeat` can't delete it); spend/removal/reload preserve the spent-point deficit with no double-apply.
- **Bug 6 (S5, `1101dd94`) — Paladin / generic recurring feature-option pools (CS-BUG-017).** Root cause: 5 entry paths independently resolved/materialized option descriptors, mixed definition-level with acquisition-level, recorded lossy multiclass history, didn't replay feature choices on reload, and Respec matched the wrong same-named instance. Converged all paths onto ONE canonical `CharacterSheetClassUtils` contract (`findFeatureOptions` + new `resolveFeatureOptionData` + `materializeFeatureOption`) with a definitionLevel/acquisitionLevel split, replay-safe history (multiclass now records `replayData.featureChoices`), reload replay, and exact class/acquisition-level Respec targeting. **ADD-FEATURE CHANGE (flagged, reconciled):** `addFeature` identity normalized (case/whitespace, symmetric class+level) — feat ownership kept separate from class-bound features (verified by the S3↔S5 reconciliation test above). Owns class-utils/levelup/quickbuild/builder/respec + `addFeature` in state. No TGTT JSON edit needed. Paladin Specialties verified at 3/5/7/9/11/14/19; Channel Divinity 2 uses L3 / 3 uses L11.
- **Bug 7 (S4, `8587e900`) — passive-scores modal ignored per-skill ability override.** The override modal only re-rendered the skills table, not `_renderAbilitiesDetailed()`, and the full-skills passive column used `10+mod` instead of `getPassiveScore()`. Now re-renders the passive cards on override change and routes passives through `getPassiveScore()`.
- **Bug 8 (S4, `8587e900`) — skills hoverable to their definition.** The 3 skill-render sites emitted plain text; added `_getSkillHoverLink()` via `getHoverLink("skill", …)` (signature unchanged, shared read-only with S6); skill-name anchor clicks are excluded from the roll handlers.
- **Bug 9 (S4, `8587e900`) — armor stealth disadvantage now applied.** `hasArmorStealthDisadvantage()` was detected but `getAdvantageState()` never consumed it; it now injects disadvantage + an `Armor` source for `skill:stealth` before the removal pass (deduped before removal).
- **Bug 10 (S6, `0205d6b6`) — Shoulder Check contest corrected.** The TGTT method inverted the contest (reactor rolled Athletics vs the target's method DC); the single method entry now makes the target creature roll a Strength save against your method DC, shoving on failure. `homebrew/TravelersGuidetoThelemar.json` (Shoulder Check region only).
- **Bug 11 (S6, `0205d6b6`) — Combat action economy: standard actions + hoverable entries.** `getCombatActionEconomy()` had no action catalog and `renderCombatActionEconomy()` emitted plain text. The page now loads `DataUtil.action.loadJSON()` once, appends 12 core universal actions (XPHB preferred when the exact name exists; PHB fallback for Grapple/Shove/Use an Object), derives Action/Bonus/Reaction buckets from `time`, and renders canonical/local hovers for standard actions, attacks, spells, features, custom abilities, and item powers. `charactersheet-combat.js` render region + a single localized action-data cache/load in `charactersheet.js`.

### Item Builder — "Crafting Workbench v2" (Impeccable critique + shape) — INTEGRATED

**Follow-up from an `/impeccable critique` (scored 22/40) of the Item Builder + DM panel 25.** Session `truemichato-item-builder`. **Hardening slice (P1 crash + UX foundation):** fixed a confirmed runtime crash (`normalized.upgrades is not iterable` in `ItemBuilderCore.validate`) by defensively normalizing all draft collections and covering malformed/restored state with regressions; replaced the six equal Item tabs with a staged Base→Composition→Details→Review&Save flow keeping the live item card visible; added one reusable searchable catalog picker (category/source/effect summary/compatibility reason/projected before-after deltas); persistent validation summary with identical semantics across Makebrew and the DM panel; semantic labels/tab roles, focus restoration, stronger status contrast; true one-column Makebrew mobile layout and a deliberate DM narrow compact state. **New capability — Makebrew multi-entity crafting workbench:** a separate pure `crafting-workbench-core` plus registered `BuilderBase` modes each owning exactly one `_prop` — `item`, `itemMaterial`, `craftingMaterial`, `craftingRecipe` — with canonical previews (`Renderer.item.getCompactRenderedString` for items, `RenderCrafting.getRenderedCrafting` for the three crafting props), Brew persistence via `BrewUtil2` (case-insensitive `name|source`, dedupe of generated + installed catalogs), and character-sheet Brew-catalog ingestion so the sheet discovers Brew crafting materials + nested variant components. **DM panel 25 stays a quick item forge** (preset + material + upgrade + gem via the new picker + projected-delta strip; focused full-width edit at very narrow widths; safe progressive Advanced form with explicit Cancel/discard + JSON expert sub-tab) and gains a one-shot local-draft **"Continue in Makebrew"** handoff. **Key contract:** saved/Brew item JSON is reference-based (`material`/`appliedUpgrades`/`socketedGemstones`) so the sheet applies mechanics exactly once; `projectForPreview()` materializes numeric/effect/power changes for cards + Markdown (avoids the previously confirmed double-application bug while preserving round-trip provenance). Deferred/boundaries: no `craftingRule` authoring; never hand-edit `data/crafting.json` or `data/items-variant-components-ar8.json` (reference/preset input only); no crafting-entity modes in the DM panel; no generated CSS committed by the child session (orchestrator regenerates `makebrew.css` + `dmscreen.css` at integration).

### NPC Manager Phase 3 — "Encounter Control" (Impeccable critique + shape) — INTEGRATED

**Follow-up from an `/impeccable critique` (scored 22/40) of the NPC Manager.** Session `truemichato-npc-manager-phase-2`. **Gate 0 defect repairs (P0/P1/P2):** fixed a P0 regression from Phase 2 where all `.dm-npc__batch*` SCSS was nested inside `.dm-npc__statblock` (batch results rendered as an unstyled flat stack) — de-nested to siblings; blank/non-numeric HP input no longer coerces `Number("")`→0; expanded full statblock now wraps in `.ve-stats` so night mode applies; roster stops hiding max/temp HP; accessible names + honest list semantics. **New capability:** a persistent scope console — scoped HP edits (`-30`/`+12`/`=15`/dice/half, temp-HP-first depletion, capped session-only undo), persistent per-NPC conditions (**serializer v3** with full v1→v2→v3 migration + chips in roster/detail), and a one-way **Send to Initiative Tracker** handoff. The handoff adds a minimal public atomic append API `InitiativeTracker.pDoAppendNpcTrackerEntries({entries})` (canonical row builder + serializer + temp-HP render/depletion; respects tracker lock; blocks when the initiative batch is incomplete; imported-monster snapshot preserved). SCSS-only styling; system-neutral. Deferred: drag ordering, encounter import/export, auto condition expiry, two-way HP/condition sync, auto-creating a tracker.

**Integration (no push).** 4 feature commits (`2e86b544` Gate 0 → `2caf02cc` HP → `068c0e9b` conditions → `3384bb39` handoff) sat directly on base `7c3d614d` → clean fast-forward; `css/dmscreen.css` regenerated once (`ba4f8626`). Full gate green: **513 suites / 15,033 tests pass** (new `DmScreenInitiativeTrackerNpcAppend` suite + expanded `DmScreenNpcTracker`; Initiative Tracker unaffected), ESLint + stylelint + `git diff --check` clean. Browser-verified exact initiative/alias/HP/conditions transfer, temp-HP display + depletion, lock rejection, wide/narrow (incl. 111px tile), day/night, persistence. Landed @ `ba4f8626`; backup tag `backup/pre-npc-phase3` → `7c3d614d`.

### NPC Manager Phase 2 — DM-Screen groups + batch rolls — INTEGRATED

**Feature follow-up to Round 50 Bug 5 (NPC Manager Phase 1).** Session `truemichato-npc-manager-phase-2`. Adds persistent named groups (per-NPC `groupId` registry, serializer **v2** with compressed keys + safe v1→Unsorted migration + dangling-group repair) and group/all-roster **batch d20 rolls** (initiative/ability/save/skill) through a dedicated right-hand batch workspace with sortable results, routed through the normal `Renderer.dice.pRoll2` roll path so every NPC logs one entry. New modules `dmscreen-npctracker-roll.js` (shared roll/bonus resolution — `getInitiativeBonusNumber`, `Parser.SKILL_TO_ATB_ABV`, `monster.save`/`monster.skill` overrides) + `dmscreen-npctracker-batch.js`; grouped collapsible roster UX; SCSS-only styling (no new panel type, no global state, system-neutral, no TGTT). Phase 3 deferred: batch HP/conditions, drag ordering, encounter export, initiative-tracker transfer.

**Integration (no push).** Feature `81e614b6` sat directly on the current base `ebedbe78` (0 concurrent advances) → clean fast-forward; `css/dmscreen.css` regenerated once with pinned sass 1.97.3 (`fc9adcd4`). Full gate green: **512 suites / 15,021 tests pass** (sole skip = environmental `CraftingDataFreshness` unless `.cache/crafting` symlinked — confirmed passing), ESLint + stylelint + `git diff --check` clean. Browser-verified: 3 duplicate NPC instances, create/rename/delete groups, independent assign/move, collapse persistence across reload, delete→Unsorted, Roll All initiative sorted desc with stable ties, group Dexterity save, per-NPC result rows + normal roll-log entries, narrow/wide layouts, night mode. Landed on `character-sheet-wip` @ `fc9adcd4`; backup tag `backup/pre-npc-phase2` → `ebedbe78`.

### Round 50 — usable items in Combat + spell-focus false-block, TGTT Identify link, Item Builder, NPC Manager — INTEGRATED

**Integration (no push).** Merged S1→S3→S4 `--no-ff` into throwaway branch `r50-integration` (tip `ddbe7e3c`) off base `f82262db` (backup tag `r50-base-backup`). Only the three pre-allocated DM-shell registration surfaces conflicted — `dmscreen-consts.js`, `dmscreen-panels.js`, `scss/dmscreen.scss` — and were resolved as keep-both unions (panel **25** Item Builder + panel **26** NPC Tracker, distinct symbol names); `dmscreen.js` auto-merged; S1 was file-disjoint from both features. `css/dmscreen.css` + `css/makebrew.css` were regenerated once with pinned sass 1.97.3. Full gate green on the merged tree: ESLint clean, stylelint clean, **511 suites / 14,981 tests pass** (the sole non-pass is the environmental `CraftingDataFreshness.test.js`, which needs the gitignored `.cache/crafting/*.json` absent from a fresh worktree — confirmed passing once the cache is symlinked in). Browser-verified on `dmscreen.html`: both panels register in the **Special** tab and instantiate their UIs (Item Builder loads the material + gem catalogs and shows the source/preset/upgrades/composition workbench; NPC Tracker shows its cast-desk roster) with no new console errors beyond the pre-existing `sw-injector.js` 404.

Five reported items (character sheet + DM Screen, all TGTT-flavoured unless noted). Root-caused via parallel explore agents and pressure-tested with a rubber-duck grouping pass. **Key structural finding:** the "regular usable items don't appear in Combat" bug (Bug 1) and the "spellcasting focus falsely blocks casting" bug (Bug 2) share ONE nucleus — `CharacterSheetInventory._addItem()` coarsens an item's raw `type` via `_getItemType()` (e.g. `SCF`/`SCF|XPHB` → `"gear"`) and does not preserve `scfType`, so a UI-added Orb stores `type:"gear"` with no `scfType`/`focus` and `getSpellcastingFocusStatus()` can't see it; the same lost raw-type metadata is what prevents type-`G` thrown/utility consumables from being classified. They are therefore **one session**, not two parallel owners of `charactersheet-inventory.js`. Decomposed into **1 combined character-sheet session (S1) + 2 large DM-Screen/homebrew feature sessions (S3, S4) + 1 orchestrator-direct data fix (Bug 3, landed at setup)**.

- **Bug 3 (orchestrator-direct, landed at round setup) — TGTT Identify spell now links to the identification rules.** `homebrew/TravelersGuidetoThelemar.json` Identify spell (source TGTT) said "+10 bonus to the {@skill Arcana} check for identifying its magical effects" but never linked to the TGTT `{@variantrule Identifying Magic Items & Effects|TGTT}` rule (which defines the rarity-based identification DCs). Added the inline reference. Data-only one-liner.
- **Bug 1 + Bug 2 (S1) — Inventory item-metadata preservation → usable items in Combat + spell-focus detection.** ONE session owning `charactersheet-inventory.js` (`_addItem` must preserve authoritative raw type + `scfType` + focus intent, with old-save rehydration from the catalog by name|source; `_isConsumable`/`_getItemType`; a usable-gear classification with explicit `consume`/`deploy-recoverable`/`reference-only` policies + use handlers), `charactersheet-combat.js` (surface usable gear in the Combat tab, de-duped against derived item-powers by itemId+activation fingerprint), `charactersheet-state.js` `getSpellcastingFocusStatus()` (+ item-power/usable enumeration as needed), and `charactersheet-spells.js` `_getMaterialComponentBlock`/`_checkCastingConstraints` (+ "carried/possessed" wording). Reproduce-first through the real catalog → addItem → save → render/cast path (not raw fixtures). Mandatory Bug 2 regression matrix: PHB Orb + XPHB `SCF|XPHB` via the real inventory-add pipeline, legacy serialized row via load/rehydration, component pouch, no-focus negative, no-cost material with focus passes, gold-cost materials unaffected, `enforceMaterial:false` + ignore-restrictions setting unaffected.
- **Bug 4 (S3, FEATURE, `/impeccable shape`) — Item Builder page + DM-Screen widget.** No item builder exists in makebrew. New `js/makebrew/makebrew-item.js` (a `BuilderBase` subclass bound to the `item` prop, reachable from `makebrew.html` + `makebrew.js`) + a new DM-Screen panel (`js/dmscreen/itembuilder/`, panel type **25**) sharing a pure core. Presets (catalog copy+rename), Material, weapon/armor upgrades, Gem Empowerment, and all custom-item fields; output is **canonical homebrew `item` entities** (NOT the inventory-row shape of `_buildCustomItem`, which is only a compatibility reference). REUSE READ-ONLY (import, do not edit): `charactersheet-materials` resolve/project, `CharacterSheetUpgrades.getEligibleUpgrades`, `GEMSTONE_EFFECT_REGISTRY` (a predeclared pure extraction of `charactersheet-upgrades.js:11-132` is the only permitted charactersheet edit — `charactersheet-inventory.js`/`-state.js` are S1 territory and off-limits). Phase 1 = item authoring + export + basic DM panel; Phase 2 = crafting-entity authoring (`itemMaterial`/`craftingMaterial`/`craftingRecipe` each need their own builder mode; `variantComponent` authored nested), written into homebrew JSON — NEVER the generated `data/crafting.json`.
- **Bug 5 (S4, FEATURE, `/impeccable shape`) — NPC Manager DM-Screen widget.** `isNpc` already exists in the bestiary schema (~750 creatures) — **no schema change**; `charactersheet-npc-exporter.js` must emit `isNpc:true` (isolated). New DM panel `js/dmscreen/npctracker/` (panel type **26**) modeled on Party Tracker: left roster (choose NPCs via `SearchWidget.pGetUserCreatureSearch`, filter `isNpc`), RP-focused detail (stats/saves/skills/immunities/senses/traits/spells via `Renderer.monster.*` part fns), clickable rolling via `{@dice}`/`{@savingThrow}`/`{@hit}` tags, expand-to-full-statblock via `render-bestiary.js` `getRenderedCreature`. Phase 1 MVP = roster + RP view + rolling + expand + persistence; Phase 2 = groups + batch rolling. Persistence is the panel's own versioned saved state (snapshot vs name|source|hash decided in-plan).

**Shared-surface watch (integration):** S3 and S4 both register a DM panel → additive edits to `dmscreen-consts.js` (new `PANEL_TYP_*` const — S3=25, S4=26), `dmscreen-panels.js` (new `PanelContentManager_*` subclass + `_register()`), `dmscreen.js` (import + `doPopulate_*` + an `AddMenuSpecialTab` row ~3060-3125), and `scss/dmscreen.scss` (one `@import`); the generated `css/dmscreen.css` is regenerated ONCE by the orchestrator at integration. Distinct pre-allocated IDs + symbol names keep this a trivial union merge. S1 is file-disjoint from both features. Merge order: S1 → S3 → S4.
- **Orchestrator-direct page-init hotfix (`ee459b8e`, landed at round setup).** `charactersheet.js:377` had a lost newline that merged `this._draconicResonancesData = [];` into the preceding comment, so the field stayed `undefined` and `?spawn` page init threw `_draconicResonancesData is not iterable`. Split the comment and assignment so the array initializes. Pre-commit hooks (ESLint + 33 related tests) passed.

### Round 49 — Oiled String prereq, weapon damage-bonus display parity, Gemstone Empowerment overhaul, openable equipment packs — INTEGRATED

Four reported items (all TGTT character sheet unless noted). Decomposed into 3 parallel region-disjoint sessions + 1 orchestrator-direct data fix. The three sessions merged S1→S2→S3 `--no-ff` with **zero conflicts** into integration branch `r49-integration` (tip `66c0dea0`) off base `92410e6d`; `ort` auto-merged the shared `charactersheet-combat.js` / `charactersheet-inventory.js` / `charactersheet-state.js` in disjoint regions. That integration was then merged into `character-sheet-wip` on top of the concurrent (unrelated) item-materials WIP commit `91da21b1` as merge commit `dbebd9c4` — **zero code conflicts** (all of combat/inventory/rest/state/charactersheet.js + `css/charactersheet.css` auto-merged), only two documentation files conflicted (`04-state-management.md`, `13-tgtt-thelemar-homebrew.md`) and were resolved as unions preserving both the item-materials and Round-49 additions. Backup tags `backup/character-sheet-wip-r49-20260811-191635` → `92410e6d` and `backup/character-sheet-wip-pre-r49-land-20260811-231310` → `91da21b1`. Full gate green on the merged tree: ESLint clean, `git diff --check` clean, **469 suites / 14,241 tests pass** (1 skipped = the pre-existing fixture-absent `CharacterSheetNpcExporter.realsaves.test.js`, an excluded workstream). No push.

- **B1 (orchestrator-direct, `92410e6d`) — "Oiled String" weapon upgrade wrongly melee-only.** `data/itemupgrades.json` "Wounding: Oiled String" (source TCAH) is the RANGED (oiled bowstring) variant but carried `prerequisite:[{"item":["melee weapons only"]}]`; corrected to `["bows and crossbows only"]`. Keen (its melee sibling) stays melee. Data-only one-liner.
- **B2 (S1, `b89acbdc`) — Weapon damage bonuses now update the Combat/Overview/Play-Mode attack-row damage string.** `attack.damageBonus` (cached at attack-creation: item + custom intrinsic only) was read verbatim by the three display sites while `_rollDamage` recomputed all live sources. Added `CharacterSheetState.getWeaponDisplayDamageBonus(attack)` (backed by `getWeaponDisplayDamageBreakdown`) as the single contract: `attack.damageBonus` stays authoritative for the intrinsic/custom base (never re-reading the source weapon's bonuses → no double-count), and only deterministic, unconditional, currently-active flat live bonuses (feature `damage` mods, item-weapon-scoped, active-state/Rage, Hybrid flat) are added; conditional/manual/once-per-turn/crit/dice/ammo/spell-only riders are excluded. Both `_rollDamage`'s flat total and all three displays now route through it.
- **B3 (S3, `98a5a981`) — Gemstone Empowerment (TGTT) overhaul.** All 39 `GS:*` empowerments in `homebrew/TravelersGuidetoThelemar.json` now carry canonical descriptors/summaries and exact-host lifecycle gating via a `GEMSTONE_EFFECT_REGISTRY` + gem-effect aggregation channel (`getGemstoneEffects`). Honest taxonomy: **Wired** (full mechanics — Journey speed, Volant flight, timed senses, jump, turn-start temp HP, native toggle powers, fixed/PB resource pools with rest policy, typed combat riders via the rider pipeline), **Assist** (real resource/action/trigger but world-outcome DM-adjudicated), **Note** (un-modelable without encounter-world state). Chalice uses gem-scoped spell-storage APIs (`storeGemstoneSpell`/`castGemstoneStoredSpell`/…) with a dedicated modal, isolated from the host Ring-of-Spell-Storing methods. Gem runtime persists on a stable `gemInstanceId` surviving socket/unsocket without contaminating host charges/storage; idempotent migration repairs legacy `upgradeType:"G"` and never refills spent pools. Deferred sub-effects reported transparently (Elemental Shield incoming-damage intervention, Tempest secondary arcs, Superconductor variable-charge spend).
- **B4 (S2, `8b2ac7bc`) — Openable equipment packs.** Catalog packs with a non-empty `packContents[]` gain an inventory "Open pack" action. Inventory resolves the whole batch against its loaded catalog first (plain UID → 1 item, `{item, quantity}` → count, `{special}` → custom item); opening is all-or-nothing (an unresolved/malformed entry aborts with a naming error, no mutation). `CharacterSheetState.openEquipmentPack()` adds the resolved batch and consumes exactly one pack under a rollback-backed transaction. Every child carries `_fromPack: "Name|SOURCE"`, folded into `addItem()` stack identity so same-pack children merge but never into ordinary stacks or a different pack's; `_isCustom` specials stay non-merging. Rows show a `From <Pack>` hint.

### Round 48 — exhaustion on attack/spell-attack rolls, feat ability choices (Resilient / Epic Boon), custom + unavailable-homebrew item hover, Wizard Spell Mastery + Signature Spells — INTEGRATED

Four verified, region-disjoint sessions merged into `character-sheet-wip` at `581ef105` (fast-forwarded from base `fae8c939`; all four merged `--no-ff` with **zero conflicts** — the `ort` strategy auto-merged the shared `charactersheet-state.js` / `charactersheet-class-utils.js` / `charactersheet-levelup.js` / `charactersheet-quickbuild.js` / `charactersheet-features.js` / `charactersheet-combat.js` / `charactersheet.js`, every session's edits landing in disjoint regions — including the anticipated S-B×S-C `charactersheet-levelup.js` interleave). Backup tag `backup/character-sheet-wip-r48-20260807-090511` → `fae8c939`. Full gate green on the merged tree: eslint clean, **459 suites / 13,874 tests pass** (the sole non-passing suite is the pre-existing `CharacterSheetNpcExporter.realsaves.test.js`, which errors only because its untracked real-save fixtures are absent — an excluded workstream, unrelated to this round). No push. Merge order S-A → S-B → S-D → S-C (smallest→largest so the levelup interleave surfaced last).

- **Exhaustion now penalises attack & spell-attack rolls (S-A, `c6570b7b`).** The single exhaustion-penalty rule (`CharacterSheetState._getExhaustionD20Penalty()`: 2024 = 2×level, Thelemar = 1×level, 2014 = 0) was applied to skill/ability/save d20s but **not** to weapon or spell **attack** rolls. The live path is Combat's roll handlers (the page-level handlers now only serve overview/play-mode), so the penalty was wired into `charactersheet-combat.js` weapon rolls and `charactersheet-spells.js` spell-attack rolls; the page helper `_getExhaustionPenalty` delegates to the one state rule. The penalty is applied **only** to attack d20s — spell **save DCs** are untouched (Thelemar's separate `-1/level` DC rule via `_getExhaustionDcPenalty`, gated by `exhaustionRules==="thelemar"`, is unchanged, and the new 2024 `-2/level` d20 rule never enters any DC path). Two in-scope Combat cleanups, both gated solely by `settings.thelemar_criticalRolls` (flag off ⇒ zero change to non-TGTT totals): weapon rolls pass `isAttack:true` (suppresses the non-attack Nat 1/20 ±5 breakdown leak) and Combat initiative now adds the Thelemar `thelemar_critBonus` already shown in its breakdown.
- **Feat ability choices — Resilient never applied, Epic Boon capped at 20 (S-B, `b061bcb4`).** `buildFeatChoicesSpec` correctly surfaced Resilient's six-ability picker, but `isFeatChoiceSpecComplete` only counted **object-valued** ability choices while every live picker stores a single ability as a **string** (`"con"`), so the chosen feat could stay "incomplete/rejected" in progression paths (Level Up + Quick Build also lacked a common final sub-choice gate). Fixed string/array/object completion handling and added final-choice validation; PHB and XPHB now expose all six abilities, and the chosen ability drives both the +1 **and** the matching save proficiency. Epic Boons: `ability[].max` was dropped from the shared and Quick Build/Features choice specs (UIs defaulted to 20) and Level Up rendered a second, divergable Epic Boon selector — propagated `max`, routed Quick Build/Features through the canonical ability spec, and removed the duplicate selector/legacy apply path with completion required before finishing.
- **Custom & unavailable-homebrew item hover hardening (S-D, `0d3f2674` + `e1bb7573`).** Custom / source-less / homebrew-labelled / crafting-material / crafted-stub / cooked / empowered-gem items now build rich inline-entry (`data-vet-entry`) hovers from their own stored data and **never** get a catalog `data-vet-page` mouseover — closing the `Renderer.hover.getHoverElementAttributes` → `_pHandleLinkMouseOver_doVerifyToRender` throw at `render.js:16578` that fired when no catalog item existed. The reopen fixed the remaining case: a stored homebrew item whose source is **not currently loaded** (e.g. `Cataclysm|Raza` on a fresh page) — catalog hover now requires a loaded source (`SourceUtil.isSiteSource` / `BrewUtil2.hasSourceJson` / `PrereleaseUtil.hasSourceJson`), else it uses the inline stored-data hover, and a new `pCallHoverHandlerSafely` wrapper on the central hover-normalization hook swallows any rejected renderer lookup as a universal safety net. Real catalog/loaded-homebrew items keep standard item statblock hovers; inline save data is HTML-escaped and unsafe links/media are neutralized. Routed across Inventory, Combat quiver/consumables, Overview favourites + auto-attacks, Respec, and item-power invoke rows.
- **Wizard Spell Mastery + Signature Spells (S-C, `15f06e41` → `3dcd6321`).** Implemented the two Wizard capstones with canonical state/migrations + validation: PHB/XPHB eligibility, preparation, and swap semantics; required Level Up **and** Quick Build choices (including newly-staged spellbook spells); no-slot ("free") casts modelled as cast-vehicles in the unified `_castSpell` option path that reference existing spellbook rows (not copies), preserving normal upcasts and a Signature-cancellation refund; short/long-rest recharge with the XPHB Long Rest replacement; and Spells/Features display + re-open controls. The multiclass trigger is **class-level, not character-level** (Wizard 18 / Fighter 2 → Spell Mastery only; Wizard 20 → both). Integration caught a real regression via the full suite: `countPreparedSpells` had been globally changed to `prepared && !alwaysPrepared`, breaking the existing contract that subclass `alwaysPrepared` spells (e.g. Chronurgy "Slow") count as "currently prepared" (`CharacterSheetCantripPreparedCounts.test.js`); narrowed to `(prepared || alwaysPrepared) && !isSignatureSpell && !(isSpellMastery && alwaysPrepared)` so PHB Mastery (normally prepared) keeps counting while only the two new capstone overlays are excluded.

### Round 47 — magic-item effect coverage (7-phase operational pass), Ioun-stone attunement parity — INTEGRATED

Two follow-up work items from the magic-item hover round, merged into `character-sheet-wip` at `a826ae62` (coverage **fast-forwarded** from base `bed56248`; Ioun merged `--no-ff` with **zero conflicts** — the `ort` strategy auto-merged the shared `charactersheet-state.js` / `charactersheet-inventory.js` / `charactersheet-playmode.js`, every edit landing in disjoint regions). Backup tag `backup/pre-bugfix-integration-r47` → `bed56248`. Full gate green on the merged tree: eslint clean, stylelint no-op (no CSS/SCSS touched), **456 suites / 13,784 tests pass**. No push.

- **Magic-item effect coverage — 7-phase operational pass (`0c209554`; commits `c161a77a` → `0c209554`).** Replaced the old field-presence coverage metric (which counted inert prose as "functional") with an honest operational audit; centralized the canonical item schema-effect profile in `CharacterSheetState`; added persisted exact-level spell selection for Enspelled items / scrolls (incl. unequipped-scroll use); normalized item resource shapes; consumed structured item fields; added conservative typed prose families (critical thresholds, per-level max-HP, carry/jump); and a centralized exact item/source registry with reusable typed templates plus custom-item active/reference power editing. Final honest audit: **5,540 functional / 6,419 surfaced / 0 unsupported of 11,959 (46.3%)**, +372 over the corrected 5,168 operational baseline. (The headline is *lower* than the pre-audit ~51% because that figure was inflated by inert prose; this is the defensible number, and it excludes Phase 3's per-instance spell-scroll capability that a static template count cannot reflect.)
- **Ioun-stone attunement parity (`0ad17ccb`; branch tip `d637f63c`).** Gated solely by the existing `settings.enableTgtt` master flag (no new setting or settings UI). ON additively extends the centralized 7-day accelerated slot-free bond policy to every source-agnostic official/adventure Ioun Stone, for both manager eligibility and attunement counting; OFF preserves RAW official attunement while intrinsic Moorchlyne bonds remain active (no non-TGTT regression). Bond eligibility, in-progress pause/resume, and slot accounting share one state policy; inventory and all Play-Mode attunement routes cannot bypass bonding / caps / requirements; the existing TGTT toggle refreshes inventory + combat live. Docs renamed `19-ioun-stones.md` → `20-ioun-stones.md`, resolving the pre-existing double-`19` collision with `19-magic-item-coverage.md`.

Related uncommitted follow-up (validated, awaiting the owner's commit decision): the non-spell item-power **hover** fix (`charactersheet-class-utils.js` + `CharacterSheetItemPowers.test.js`) — routes non-spell ability rows to a rich inline-entries hover with a native-`title` fallback; its 92 tests pass alongside the coverage suite on the merged tree.

### Round 46 — Booming Blade weapon-cantrip flow, versatile weapon hands, missing feature resources, init hardening, TGTT 2014 spells — COMPLETE

Three parallel file/region-disjoint sessions + orchestrator integration. Merge order S1 → S2 → S3, all `--no-ff` with **zero conflicts** (the `ort` strategy auto-merged the shared `charactersheet-state.js` and `charactersheet.js` — every session's edits landed in disjoint regions). Full gate green on the merged tree: eslint + stylelint clean, **437 suites / 12,726 tests pass**. The reported “sheet won’t initialize” (`_initEventListeners` → `Cannot read properties of null (reading 'addEventListener')` at the `charsheet-ipt-hp-max-reduction` bind) was root-caused as a **stale service-worker cache** serving pre-R45 HTML (which lacks the R45 Max-HP-Reduction control) against current JS — the code at HEAD boots cleanly; the user remedy is a hard-reload / SW unregister, and S3's hardening prevents any single missing element from bricking init going forward.

- **Ask 1 — Booming Blade / weapon-channel cantrips cast from the Spells tab (S1, `0fb087d6`).** `CharacterSheetSpells._castSpell()` treated blade/weapon-channel cantrips as standalone cantrip damage and never entered Combat's `_rollAttack` → `_armChannelSpellRider` pipeline, so casting Booming Blade from the **Spells tab** did nothing. New `CharacterSheetCombat.pChannelSpellFromCast()` filters valid **equipped melee weapon** attacks (excluding spell/ranged/thrown/unarmed/natural), **prompts when more than one** is eligible, rolls the selected weapon first, then arms the **existing** `_pendingSpellRider` (the next `_rollDamage` remains the sole consumer — no parallel path). Cancel / no eligible weapon consumes nothing; unaffordable metamagic is rejected **before** an attack is rolled; movement/splash damage stays the existing explicit secondary action.
- **Ask 2 — versatile weapons have no hand-count control (S1, `0fb087d6`).** Inventory normalization dropped `dmg2`, no persisted hand state existed, and damage consumers read `dmg1` directly. Added a backing-item `handsUsed`, a `setItemHandsUsed()` mutator that persists through the real inventory item (not the flattened `getItems()` copies), and a **single canonical** `CharacterSheetState.getWeaponDamageDie()` resolver consumed by **every** mechanical read site (Combat `_rollDamage`/`renderAttacks`, Overview, Play Mode, state weapon conversion). Combat layers Martial Arts / Superior-upgrade dice via one effective-die helper and live-resolves on damage rolls, feeding the result through `attack.damage` so the rolled die always matches the display. Old saves **default to 1H** (zero behavior change); `handsUsed >= 2` selects `dmg2`; values >2 persist. Accessible delegated 1H/2H segmented control (44px mobile targets), surfaced only for versatile weapons. Verified via a 2H→`toJson()`→reload roundtrip test.
- **Ask 3 — limited-use feature resources missing from Overview/Combat, incl. existing saves (S2, `2d633e70` + `11b8b99c`).** “Favored by the Gods” (Divine Soul Sorcerer, 1/short), “Chronal Shift” (Chronurgy Wizard, 2/long), and “Magical Cunning” (Warlock, 1/long) all have `description: null` (their rules live in `entries[]`), so `addFeature()` passing `feature.description` to `FeatureUsesParser.parseUses` never parsed them. Fix parses `feature.description || CharacterSheetState._featureTextFromEntries(feature)` **local** to the parse call (never mutates `description`, which would flip activation classification). Because `loadFromJson` restores features verbatim and never re-runs `addFeature`, **existing saves** were also repaired: `_remintFeatureUsesFromText` was made entries-aware and a new idempotent `_migrateFeatureUsesFromEntries()` (hooked in `loadFromJson` after `_migrateRepairSubclass`/`_migrateFeatures`) mints missing resources over all stored features — with strict **no-clobber** (skips any feature that already has `uses`, so a partially-spent Chronal Shift loads **1/2, not 2/2**) and idempotency (repeated load and load→`toJson()`→reload never duplicate). Browser-verified in both Overview and Combat Resources with spend-sync and correct short/long-rest recovery.
- **Ask 4 — 5e (2014) TGTT spell variants (S3, `575ad40c`).** Added `5e Aura of Purity` (`_copy` of `Aura of Purity|PHB`) and `5e Sending` (`_copy` of `Sending|PHB`) as `source:"TGTT"` spells in `homebrew/TravelersGuidetoThelemar.json` (name + source + `_copy` only, mirroring the Goodberry precedent), making the **2014/classic** versions the ones explicitly used in TGTT (owner-confirmed base, not XPHB). Browser-verified: Aura = level 4 Abjuration, 30-ft radius, 10-minute concentration; Sending = level 3 Evocation, 1-round.
- **Init robustness hardening (S3, `b7b8e9c3` + `116f2681`).** `_initEventListeners` had ~39 **unguarded** `getElementById(...).addEventListener(...)` calls, so a single missing element (e.g. from a stale cached DOM) bricked the entire sheet. Replaced with a null-safe `bind(elementOrId, event, handler)` helper for all direct targets (including `_selCharacter` and loop-generated IDs); AC/speed/initiative/inspiration guard `_bindActivate`; the HP-reduction clear uses null-safe deferred focus. One XP-Set listener is kept explicit behind an existence guard to preserve a pre-existing test's source-pin (fixup `116f2681`, added rather than amending history). New `CharacterSheetInitResilience.test.js` proves init continues past a removed element and never passes `null` to `_bindActivate`.


### Round 45 — skill-from-skill derived modifiers, ability-score flicker, companion persistence + initiative, reduce-max-HP, Cavern Skulker text — COMPLETE

Three parallel file/region-disjoint sessions + one orchestrator-direct data fix. The shared file `charactersheet-state.js` was carved into disjoint regions with `loadFromJson` owned exclusively by S1. All three branches merged `--no-ff` with **zero conflicts** (the `ort` strategy auto-merged the three shared files — `charactersheet-state.js`, `charactersheet.js`, `css/charactersheet.css` — since every session's edits landed in disjoint regions). Full gate green on the merged tree: eslint + stylelint clean, **430 suites / 12,621 tests pass**.

- **Feature 1 — skill-from-skill derived modifiers (S1, `72e7ee4c`).** Custom modifiers / custom abilities / items can now grant a skill bonus **derived from another skill's** score/modifier (a specialised use of an existing skill — e.g. an item that makes one skill "track" another). Modelled as a normal `type:"skill:<target>"` modifier carrying structured `derivedSkill:{source, mode, delta?}` metadata, resolved **dynamically** in the skill-mod sum (never cached; not a bespoke `skill-derived:*` type that `getModifiersForType` couldn't find). Mode-B **replacement/tracking** semantics (owner-chosen): `mode:"modifier"` (default) makes the target's total mirror the source skill's fully-computed check modifier; `mode:"score"` yields `10 + that modifier`; the target's own ability/proficiency/global/item/state contributions are **not** re-added, so global bonuses never double-count. Self-reference is rejected, multi-hop chains/cycles are made finite with a visited-set guard, source proficiency/expertise/global changes ripple live, and the breakdown attributes `Derived from <source> (<mode>)` while preserving `breakdown.total === getSkillMod`. Metadata round-trips through all four creation surfaces (manual modifier modal, custom-skill editor, custom-ability toggle, item equip/unequip).
- **Bug 2 — ability-score flicker (S1, `9b83a115`).** Lunaria (Ranger 6 Hunter / Druid 4 Zodiac, Centaur) showed Wis 21, but opening Features and returning to Overview dropped it to 19; a refresh restored 21. A **repository-wide direct-writer audit** corrected the initial hypothesis: the missing +2 was **not** Resilient/Forest-Sage (the save's Resilient choice is `con`; Forest Sage is only an `abilitySwap`) — it was the **Pan Apostle Divine Favor** chosen boon (Wis 21 = base 17 + Centaur +1 + IP ASI named-modifier +1 + Divine Favor +2). `applyDivineFavorEffects` was the sole live noncanonical writer to `customModifiers.abilityScores` / `abilityScoreMaxIncrease`, writing straight to the derived cache with no backing named modifier; `_recalculateCustomModifiers` then rebuilt that cache from `namedModifiers` on render and clobbered the +2 (until reload restored the persisted stale cache). Fixed by canonicalizing Divine Favor as tagged `_divineFavor` `ability:<abl>` + `abilityMax:<abl>` named modifiers with **one** reconciliation recalc — no residual-cache migration (legacy `_applied` ledger is reset only). Lowering / clearing / changing the boon now removes both the score and the cap contribution. The audit confirmed Divine Favor was the only such writer, so the whole bug class is closed.
- **Bug 4 — companions/familiars not saved (S2, `77619259`).** Companions vanished on save/reload. A mandatory **live three-boundary reproduction** (in-memory after the UI action / the serialised blob / state after reload) confirmed the "missing `loadFromJson` backfill" theory was a red herring — state, serialization, and load were already correct. The real defects: (a) **direct Play-Mode mutations** (add / dismiss / inline-HP / heal / damage / companion-note) skipped `page.saveCharacter()`, so they lived only in memory; and (b) the Play-Mode built-in companion toolbar targeted a **nonexistent `this._page._companions` facade** and silently fell back to the unsaved custom modal. Fixed by wiring `_addBuiltinCompanion` to the real persisting page handlers (single-save, no duplicate) and persisting every direct Play-Mode mutation; `loadFromJson` was not touched. Verified end-to-end: a Play-Mode custom pet and a delegated built-in familiar both appear in the StorageUtil blob and survive a full reload.
- **Bug 5 — no companion initiative (S2, `77619259`).** Added a dex-based `getCompanionInitiative(id)` (= `getCompanionAbilityMod(id,"dex")`, not the player's initiative) and one shared `_rollCompanionInitiative` handler, surfaced as an initiative button on each companion card in both Overview and Play-Mode (live Owl showed `+1` from Dex 12). Mobile Overview uses a clean 2-column roll grid (desktop 4).
- **Feature 6 — reduce Max HP (S3, `a3ab9fe7`).** Added a dedicated persisted `hp.maxHpReduction` (default 0) with a sanitized getter/setter, subtracted **last** in `_calculateMaxHp` (after spell-buff max-HP increases), a 1-HP floor on the effective max, a downward-only clamp of current HP, and a Bloodied refresh. Removing the reduction restores the maximum **without** healing current. `getHpBreakdown()` exposes it as an explicit negative `{configured, value}` component whose applied value caps at `unreduced-1` while the configured value persists (so the components still sum to the effective max). Added an accessible, adjustable, clearable Overview HP control (`charsheet-ipt-hp-max-reduction` et al.) with active styling, status text, and a modal reduction row. No `loadFromJson` hook was needed — the existing nested-`hp` default merge in `charactersheet-state.js` (`{...default.hp, ...loaded.hp}`) backfills `maxHpReduction: 0` on old saves.
- **Bug 3 — Cavern Skulker text (orchestrator-direct, `110d946b`).** The TGTT specialty granting blindsight-while-unable-to-see read "While in complete darkness and not deafened"; corrected to "While blinded and not deafened" in `homebrew/TravelersGuidetoThelemar.json`. Pure data, no JS keys off it.

### Round 44 — skill→ability correctness + permanent per-skill ability pin, weapon-mastery proficiency filter — COMPLETE

### Round 44 — skill→ability correctness + permanent per-skill ability pin, weapon-mastery proficiency filter — COMPLETE

Two parallel sessions, one branch each, fully file-disjoint (empty changed-file intersection → conflict-free `--no-ff` integration; S2 stayed READ-ONLY toward `charactersheet-state.js`). Full gate green on the merged tree: eslint + stylelint clean, **429 suites / 12,594 tests pass**.

- **Bug B — Culture (and DM-screen Linguistics) skill ability was INT, should be WIS (S1, `52e6374e`).** Two in-code maps contradicted the authoritative TGTT homebrew (`homebrew/TravelersGuidetoThelemar.json`: Culture/Linguistics `ability:"wis"`). Symptom: Culture *displayed* WIS (from loaded skill data) but *rolled* INT — a display/calc mismatch. Fixed the base skill map in `charactersheet-state.js` `getSkillAbility` (`culture` → `wis`; linguistics was already correct there) and both entries in `dmscreen-partytracker-serial.js` `SKILL_TO_ABILITY` (`culture` + `linguistics` → `wis`), which corrects the Party Tracker calc and DC-calculator labels for free.
- **Feature C — permanent per-skill ability pin with a dedicated UI (S1, `52e6374e`).** Previously only a transient per-*roll* ability menu (`_showSkillAbilityMenu`) and feature-granted auto-MAX swaps (`abilitySwap:<skill>`, e.g. Forest Sage) existed. Added a persistent `_data.skillAbilityOverrides` model routed through ONE effective-ability resolver `_resolveSkillAbility(skill, {overrideAbility})` → `{ability, baseAbility, source}` with precedence **explicit per-roll override > manual pin > feature auto-MAX > base map**. `getSkillAbility`/`getSkillMod`/`getSkillBreakdown` all consume the resolver (their duplicated swap blocks deleted); a separate `_getBaseSkillAbility` raw lookup prevents recursion and preserves the "swapped from X" breakdown label. Backward-compatible migration (defaults `{}`, normalises corrupt/array saves); setters reject lore skills + invalid abilities; `removeCustomSkill` clears the pin. Two latent bugs fixed alongside: `getSkillModWithAbility` now routes state bonuses through its `ability` argument (not the default), and `_rollSkillCheck` derives `checkType` from the effective ability (override wins) so conditional modifiers / advantage / state dice route correctly. Dedicated "Skill Abilities" modal (impeccable-designed, from the skills footer + play-mode): per-skill effective ability + source badge (Default / Feature swap / Pinned) + a 6-ability segmented control with per-ability mod tooltip + Default reset. Pins are reflected everywhere the ability is shown — main rows (📌), the ability-hero and skills-by-ability groupings (grouped by *effective* ability so a pinned/auto-MAX skill sits under the ability its number derives from), and play-mode rows. The per-roll right-click menu stays a non-persistent override that ignores the pin. DM-screen import leaves pins char-sheet-only (unknown field silently ignored).
- **Bug A — weapon-mastery pool ignored weapon proficiency (S2, `0704c694`).** Surfaced by the spawner (`rogue/thief/4/halfling`): the Rogue was offered — and picked — **Lance** and **Trident**. Both the Quick Build step (`charactersheet-quickbuild.js` `_renderWeaponMasteryStep`) *and* the Builder picker (`charactersheet-builder.js` `_renderWeaponMasterySelection` — the path the spawn repro actually hits, since a L1–4 Rogue's Quick Build mastery gain is 0) built their pool from *every* base item with a `mastery` property, with no proficiency intersection. Per the 2024 rules the choice is limited to weapons "with which you have proficiency". Fixed by filtering the pool before the simple/martial split with a union predicate `_isWeaponProficient(item) || _matchesWeaponProfTokens(item, tokens)` — where `_matchesWeaponProfTokens` strips `{@item name|src}` tags and `{full}` objects and matches category/named tokens, so `{@item}`-wrapped named profs (e.g. a 2014-style Longsword) resolve locally without ever editing state. For a leg whose proficiencies aren't yet applied to `_state` at render time (a pending Quick Build multiclass, or the Builder class-preview which renders before the Class step is advanced), pending tokens are derived from `classData.multiclassing.proficienciesGained.weapons` / `cls.startingProficiencies.weapons` **without mutating state**. Non-proficient pre-seeded masteries are pruned in place so badge counts stay consistent; a `canFilter` guard keeps older/mock states unfiltered rather than throwing. Verified end-to-end: the spawn repro now yields `Shortbow|XPHB` / `Staff|XPHB` (both simple → Rogue-proficient), no Lance/Trident anywhere. The pre-existing state-side gap (`_isWeaponProficient` does not normalise `{@item}`-wrapped named profs, which also affects attack-roll proficiency) is logged for a future round; the char-sheet-side union fully covers the mastery pools.

### Round 43 — homebrew/render robustness, DM Screen party+journey, proficiency dropdown, bestiary view buttons — COMPLETE

Four parallel sessions, one branch each, fully disjoint ownership (zero shared files → conflict-free `--no-ff` integration). Full gate green on the merged tree: eslint + stylelint clean, **427 suites / 12,555 tests pass**.

- **Bug 1 — Homebrew "Update All" aborted on one dead URL + poisoned the rate limiter (S1, `7ece103f`).** `_pPullAllBrews_` used `pMap` (Promise.all), so one 404 (renamed upstream `feat/DnD Beyond; Expanded Racial Feats.json`) rejected the whole batch and no brews updated; compounded by `js/utils.js` calling `limiter.addFailure()` on every HTTP ≥400, poisoning `REQUEST_LIMITER_GITHUB_RAW` → the "Request was limited" cascade on CDN fallbacks. Fixed: per-brew failure tolerance (update the rest, collect `failedBrews`, report four outcome states with HTML-escaped names); a new `DataUtil._isRequestLimitedStatus` that gates `addFailure` on 429 only (and stops poisoning on JSON-parse errors); and an `isSilent` option on `loadRawJSON`/`_loadJson` that suppresses the deferred `setTimeout(throw)` while preserving the first error via `.cause`. Public `pPullAllBrews` stays array-returning by default (`isReturnMeta` opt-in) → no API break.
- **Bug 4 — uncaught `Item property "ADV_*" not found` (S1, `7ece103f`).** `Renderer.item.getProperty` toasted + deferred-threw on any unregistered property, and `_enhanceItem` called it without `isIgnoreMissing`, so external homebrew referencing `ADV_DIS/DBL/ENT/MON/TRIP` crashed the renderer. Fixed: `getProperty` degrades to a once-only `console.warn` (reusing `_ERRORS_LOGGED_MISSING_PROPERTY`) and returns `undefined`; it never synthesizes `ADV_*`, and `_enhanceItem` already skips entry-less properties.
- **Bug 2 — DM Screen party/journey UX polish (S2, `93bd60bc`).** Impeccable critique → targeted polish (keep emoji, improve a11y): emoji stat chips gain a descriptive `aria-label` + `aria-hidden` glyph; the settings popover gains Esc-to-close, focus management + restore, listener cleanup on close, and a semantic z-index (dropping the banned `zIndex:9999`); a contrast/spacing pass + `prefers-reduced-motion` guards; `css/dmscreen.css` recompiled.
- **Bug 3 — Journey Tracker RM desync (S2, `93bd60bc`).** RM was a mutable accumulator with per-slot imperative apply/undo. Three concrete defects: **J1** group-check RM double-counted (the group delta was applied once per participant) and went stale (early rollers kept individual-check RM after a later roll flipped the group outcome); **J2** stealth Group RM stayed baked into RM after leaving slow pace, with no UI to clear it; **J3** New Day rebuilt `camp` omitting `siteDescription`/`encounterResolved`. Fixed with a single idempotent `_reconcileRm()` as the sole RM authority — every source recomputed and net-diffed against persistent per-container baselines (`activityGroupRm` maps, per-slot `_rmAlwaysApplied`, per-segment `stealthGroupRm`), wired to every dependency-change site; the group delta is applied once (unique-player dedupe for scout); stealth is gated to 0 off-slow (rolls preserved); and a canonical `_makeEmptyCamp()` factory. Migration is non-destructive (rebaseline from saved rolls, never rewrites the DM's saved RM; a legacy double-count self-heals on the next New Day). Reset / Intense Encounter now also clear all derived bookkeeping.
- **Bug 5 — Edit Proficiencies dropdown (S3, `8557b7e5`).** The main-sheet modal built an autocomplete but revealed it via `dropdownEl.style.display = ""`, which fell back to the stylesheet default `.charsheet__autocomplete-dropdown { display:none }` (the `.open` class was never set); play-mode was free text that wrote raw strings straight to `_state._data.*`, bypassing `addArmorProficiencyCanonical` (so typed armor never cleared the non-proficiency penalty). Fixed with one shared `CharacterSheetProfPicker` (new `js/charactersheet/charactersheet-prof-editor.js`): a pure node-testable core + DOM layer, a real `cs-prof-picker__dropdown--open` visibility class, keyboard navigation, and commits routed through the canonical state adders. Armor is a closed set (Light/Medium/Heavy/Shields, rejects invalid); weapons/tools/languages stay open for homebrew. Retired the dead `.charsheet__autocomplete-*` CSS trap.
- **Bug 6 — Bestiary statblock control-bar + broken view toggles (S4, `3b30e8c8`).** "Two Columns" was a no-op on the main pane: `RenderBestiary._getRenderedCreature` emitted body rows as bare `<tr>`s, but the CSS only splits `.ve-stats--two-col > tbody.mon__body-cols-wrap` (hover popouts worked because `getCompactRenderedString` emits that wrapper). Fixed by wrapping the trait/action/legendary/lair/regional sections in `<tbody class="mon__body-cols-wrap">` (classic + 2024). Wide View collapsed via a Chromium unbounded-fixed-table sentinel + a Bootstrap `.container` width cap → fixed with flex-wrap + a definite flex-basis + a container widen; both toggles now surface muted/tooltip states when gated (viewport/fluff) instead of silently doing nothing. Control-bar clipping fixed with `flex-wrap:wrap`; a botched SCSS paste in the print region cleaned up.

### Round 42 — Lunaria (Ranger 6 Hunter / Druid 4 Circle of the Zodiac, TGTT): spell metadata, skills, resources, proficiency editing, item charges, action economy, roll-log + list pages — COMPLETE

Seven parallel sessions, one branch each, integrated foundations-first (S1 + S3 → S2, S4, S5, S7 → S6). Full gate green on the merged tree: eslint + stylelint clean, **420 suites / 12,460 tests pass**.

- **B1 Spell metadata sweep (S1, `ef01dfae`).** Spell-add fallback routes pushed lean stubs bypassing the canonical builders, and `addSpell`/`addCantrip` dedup was case-sensitive, so `guidance|xphb` never coalesced with `Guidance|XPHB` (triplicate Guidance/Guiding Bolt; Mend Plants / Vortex Warp / Magic Mouth missing `school`). Fixed with a centralized `_enrichSpellInput` + case-insensitive **edition-exact** dedup at the three choke points, a conservative same-grant PHB/XPHB reconciliation (keeps the copy matching the granting subclass edition), and a `_migrateSpells` sweep (`_sweepEnrichStoredSpells`) that heals existing saves. `fulfillSpellChoice` now stamps `sourceFeature` + casting ability and honors `prepared`. Strict-source guard prevents mis-stamping across editions.
- **B2 Forest Sage skill ability (S2, `9d4f91d3`).** Old saves carried the feat text but zero `abilitySwap` modifiers (they predate the parser), so nothing offered Wis and Arcana stayed Int. Per product decision the behavior is **player-favorable auto-MAX** (skill uses whichever of Int/Wis is higher), not an explicit persisted choice. Added an idempotent `_migrateAbilityChoiceSwaps()` load migration that re-parses each feat/feature description and mints any missing `abilitySwap` mod (`value:0`, `sourceFeatureId`), running after the orphan-strip; also widened `_migrateOrphanedFeatureModifiers` to whitelist `_data.feats` ids so feat-sourced mods survive load. MAX logic + `getSkillMod` untouched.
- **B5 Exhaustion on lore skills (S2, `9d4f91d3`).** Lore/custom skill rows rendered the intrinsic `getSkillMod()` (exhaustion-free) while the roll + breakdown already subtract exhaustion. Display-only fix: lore mod now uses `getSkillBreakdown().total`; `getSkillMod` left intrinsic (no double-apply).
- **B3 Custom limited-use abilities in Resources (S3, `b511a5ca`).** Overview `_renderResources` only rendered generic pools + Stamina; custom `mode:"limited"` abilities were dropped. Ported the features.js precedent — surfaces them (skipping passive + already-shown pool-linked), folds them into the count badge/empty-state, and wires rows to `useCustomAbility`/`restoreCustomAbilityUse` (not the generic setter, which no-ops on custom abilities).
- **B4 Attunement to Nature — Pan divine-favor boon (S3, `b511a5ca`).** Pass C registered the boon as a toggle but stripped its `uses`, so no daily pool appeared. Now mints one canonical tagged `res_dfboon_<id>` resource (1/day, recharge long); the single `toggleDivineFavorBoonState` choke point consumes the use on activation (refused when exhausted, no refund on expiry) across combat + Overview + the Ended→Reactivate path (closing a free-reactivate exploit); long rest restores via `recoverResources("long")`. Homebrew Pan boon entry got `uses:1`/`recharge:"long"`.
- **B6 Proficiency editing picker (S4, `e71b56c1`).** Root cause deeper than "no dropdown": `hasArmorProficiency()` did an exact-token match while the modal stored friendly labels ("Light Armor"), so modal-added armor never matched and state accumulated duplicates. Normalized BOTH sides via `_normalizeArmorProfToken` (friendly labels, title-case, singular "shield", legacy saves all canonicalize) — transparently repairs polluted saves with no migration and also fixes the play-mode editor. Picker writes canonical tokens and removes all variants on chip removal.
- **B7 Stale armor penalty after edit (S4, `e71b56c1`).** The penalty logic was correct but `cbClose` only re-rendered the proficiency list. Now also re-renders skills, attacks, and `combat.renderAttacks()` so the non-proficiency banner + STR/DEX disadvantage recompute live.
- **B8 Item charge recharge (S5, `2bfafce3`).** Three divergent recharge paths existed, none roll-accessible/logged/in the long-rest menu. Consolidated into one canonical `rechargeItemCharges(itemId, {rolledAmount, commit})` (snapshot → roll once or reuse → clamp → commit-only mutates; state never touches roll history). New inventory Recharge button (preview-roll → confirm → commit reuses the roll → `addRoll`; cancel is a no-op) and a long-rest recharge section inside the existing undo snapshot. Verified no double-recharge (live long-rest routes through `_restoreResources` only; `onLongRest`/`_rechargeItems` are dead code).
- **B9 Action Economy Sorting (S6, `e5871e04`).** New read-only Combat-tab "Action Economy" panel groups everything usable this turn under Action / Bonus Action / Reaction via a pure `getCombatActionEconomy()` (mutates no shared classifier): attacks + equipped weapons + temp/state attacks; spells bucketed by `castingTime` (relies on S1 enrichment); features via a positive-signal `_isActionEconomyFeature` (reads S3's `detectActivatableFeature` read-only); custom abilities by activation. Additive; merged last after S1 + S3.
- **B10 Roll-log unread badge (S7, `33800183`).** The badge rendered total history length, which only shrank on clear. Added an `_unreadCount` that increments only while the log is closed and resets to 0 on open/clear, so the badge reflects unread-since-last-open and clears when the log is viewed.
- **B11 Combat Methods / Item Upgrades blank pages (S7, `33800183`).** `combatmethods.html` and `itemupgrades.html` loaded `js/list2.js` as `type="text/javascript"` although it uses ES `import` ("Cannot use import statement outside a module" → "List is not defined"). Changed both to `type="module"` (matching every other list page).

### Round 41 — Vitality, Might skill & Bard features — COMPLETE

Five bugs across four parallel sessions, integrated on `character-sheet-wip`. Full gate green:
370 suites / 11723 tests; eslint + stylelint clean. ~62 new tests added across 5 new suites (one
pre-existing suite retargeted). Only the TGTT homebrew file and character-sheet JS were touched; no
other data JSON, `package.json`, or lockfile changed. `charactersheet-state.js` was co-edited by all
four sessions in four far-apart, disjoint regions and merged union-clean with zero conflicts.

* **Bug 1 — "Vitality of the Tree" (XPHB World Tree Barbarian).** Reported as doing nothing live.
  Reproduced **live in a real browser** (driving `window.charSheet` / the live `CharacterSheetState`,
  not synthetic state) across every realistic path — real level-up modal, save/reload, and legacy
  `subclass:null` saves healed by `_migrateRepairSubclass`: **all work**. Round 40's code is correct;
  the report was stale. Added defense-in-depth: barbarian subclass detection (`charactersheet-state.js`
  ~14585) now falls back to `cls.subclass?.shortName` when `.name` is absent, plus a new **realistic**
  regression suite `CharacterSheetWorldTreeVitalityIntegration.test.js` that drives the real
  data→load→migrate→detect→rage chain (catches data/switch-case/repair/surge drift that synthetic tests
  miss). To verify: build a World Tree barbarian to L3, enter Rage → gain temp HP (= Barbarian level)
  and see the Combat-tab "🎲 Roll Life-Giving Force" section.
* **Bug 2 — Unyielding Might → Might skill (not Athletics).** The TGTT specialty granted its
  +proficiency bonus to **Athletics** because the passive-feature parser only knew the 18 standard
  skills. Retexted the feature to `{@skill Might|TGTT}` (`homebrew/TravelersGuidetoThelemar.json`
  ~19190) and extended the `FeatureModifierParser` structured skill-bonus block
  (`charactersheet-state.js` ~1375) to recognize the TGTT custom **`might`** skill, emitting a
  `skill:might` modifier that flows through `customModifiers.skills.might` → `getSkillMod("might")`.
  Athletics is left untouched; no carry-size multiplier (no ×4 stacking with Powerful Build). Suite
  `CharacterSheetTgttBarbarianSpecialty.test.js` retargeted Athletics→Might.
* **Bug 3 — Bardic Inspiration as a tracked resource.** The generic pipeline already created a
  use-tracked resource (`FeatureUsesParser` → `max = max(1, chaMod)`, long-rest recharge; `L5` Font of
  Inspiration flips it to short-rest via `updateClassResources`), but it was **excluded from the
  Resources panel**: `detectActivatableFeature()` had no `activationPattern` for it, so it fell through
  to the generic `featureUses` fallback and was filtered out as an activatable ability. Registered
  Bardic Inspiration in the `activationPatterns` roster (`charactersheet-state.js` ~39805,
  anchored `/^bardic inspiration$/i`) so it classifies exactly like Channel Divinity and surfaces as a
  tracked resource with use/restore pips, without regressing the important-features summary or PDF combat
  section. New suite `CharacterSheetBardicInspirationResource.test.js`.
* **Bug 4 — Moon Bard "Primal Lore" (FRHoF) implemented.** The L3 feature was inert. Now grants all
  three effects: **Druidic language** via a single `register("Primal Lore", [{type:"language",
  language:"Druidic"}])` (`charactersheet-state.js` ~2416, auto-applied by `applyClassFeatureEffects`);
  a **choice of one of six skills**; and **one Druid-list cantrip** (non-counting, replaceable each Bard
  level). The generic parser didn't recognize Primal Lore's phrasing, so the skill + cantrip choices are
  seeded into the existing pending-feature-choice pipeline from the LevelUp and QuickBuild apply paths
  (new helpers in `charactersheet-class-utils.js`); the cantrip uses `sourceFeature:"Primal Lore"` so it
  doesn't count against cantrips known. New suite `CharacterSheetMoonBardPrimalLore.test.js`.
* **Bug 5 — "any-proficient" skill picker dropped custom skills.** `_renderFeatureSkillSubChoice` was
  duplicated in `charactersheet-levelup.js` (~3666) and `charactersheet-builder.js` (~6326), both
  hardcoding the 18 standard skills and filtering that fixed list — so custom/TGTT Lore/`Might` skills
  could never appear. Extracted a shared helper in `charactersheet-class-utils.js`
  (`getProficientSkillDisplayNames` / `resolveFeatureSkillChoiceOptions`) that derives options from
  `getSkillProficiencies()` (all proficient keys incl. custom) plus `getCustomSkills()` display names;
  both picker copies now call it. Display-name↔canonical-key round-trip is unchanged, so a picked custom
  skill correctly applies to that same skill. New suite `CharacterSheetFeatureSkillPicker.test.js`.

### Round 40 (barbarian & minotaur bug group) — COMPLETE

Nine bugs fixed across four parallel sessions, integrated on `character-sheet-wip`. Full gate green:
366 suites / 11667 tests; eslint + stylelint clean. ~91 new tests added across 8 new suites (plus one
pre-existing suite updated). No data JSON beyond the TGTT homebrew file was touched; `package.json`/
lockfile untouched.

* **Bug 1 — TGTT Minotaur languages.** Minotaur now grants **Common + Minotaur + one language of
  choice**. The fixed Common+Minotaur grant already resolved correctly (`resolveLanguageProficiencyName`
  strips the `|TGTT` UID); the real gap was the missing free choice, added via `anyStandard:1` on the
  race's `languageProficiencies`. Secondary fix in `charactersheet-respec.js` (2 lines): respec summary
  display and `_clearLanguagesFromData` were title-casing the raw UID (`"Minotaur|Tgtt"`) so a race-swap
  never matched the stored `"Minotaur"` and leaked the exotic language — both routed through
  `resolveLanguageProficiencyName`. New suite `CharacterSheetTgttMinotaur.test.js`.
* **Bug 2 — TGTT Minotaur Powerful Build.** Added via `_copy._mod` `appendArr` on **both** `entries`
  (the Powerful Build feature) and `traitTags`, preserving the inherited `"Natural Weapon"` tag →
  `["Natural Weapon","Powerful Build"]`. Carry capacity now doubles.
* **Bug 3 — Multiclass skill-choice empty modal / crash.** `_showMulticlassChoices` called
  `currentSkills.includes(...)` where `getSkillProficiencies()` returns an **object**, throwing
  `TypeError` and aborting the render → empty modal. Fixed call-site only via new helper
  `_getMulticlassSkillOptions` that normalizes both sides (`toLowerCase().replace(/\s+/g,"")`) into a
  Set and clamps the pick count to available options (all-known shows a muted message, never blocks
  Confirm). Hardened against homebrew grants (non-string/duplicate/fractional guards). New suite
  `CharacterSheetMulticlassSkillChoice.test.js`.
* **Bug 4 — Weapon-mastery hover.** Masteries were plain spans with only a static `title`. Added
  `_getMasteryHoverAttrs` (real `itemMastery` faux-page hover via `Renderer.hover`, title fallback),
  `_formatMasteryLink` (handles `"Name|Source"` strings and `{uid}` objects), wired into
  `_renderAttackItem` and `charactersheet.js` `_renderWeaponMasteries`; help-cursor/dotted-underline CSS.
  New suite `CharacterSheetWeaponMasteryHover.test.js`.
* **Bug 5 — Path of Drowning Springs classification.** Leaked into Active-States because
  `analyzeToggleability` matched the "while swimming … you can" phrasing before the bonus-action clause.
  Fixed with a `FEATURE_CLASSIFICATION_OVERRIDES` entry → renders in Combat-tab Abilities as ⚡ Bonus
  Action, absent from Active-States. No TGTT JSON edited.
* **Bug 6 — Branches of the Tree classification.** Same heuristic mis-fire; override →
  🔄 Reaction, not a toggle. Code-side only.
* **Bug 7 — Reckless Attack button.** Added a per-row **Reckless Attack** button (shown on weapon rows
  when Barbarian ≥ 2) that activates the existing Reckless state and rolls the normal path (advantage
  still cancels with disadvantage). Root-caused and fixed a real **advantage leak**: `_rollAttack` and
  `_rollSpellAttack` had a redundant `|| hasAdvantageFromStates("attack")` fallback that bled reckless's
  `attack:melee:str` advantage onto ranged and spell rolls — removed. Added `_resolveAttackAbilityKey`
  (finesse→str/dex, spellcasting→best caster stat) so reckless correctly applies to a STR-used finesse
  weapon. New suite `CharacterSheetRecklessAttack.test.js`; `CharacterSheetSpellAttackRoll.test.js`
  updated to model hierarchical matching faithfully.
* **Bug 8 — Vitality of the Tree.** (a) Calc fix: `vitalityTempHp` was proficiency bonus, now
  **barbarian level**, gated ≥ 3. (b) Vitality Surge: subclass-gated `_applyVitalitySurgeOnRage()`
  centralized in `activateState`, fires on all rage entry points, only on inactive→active, non-stacking
  (take-higher), no leak to non-World-Tree barbarians. (c) Life-Giving Force: new Combat-tab
  `renderCombatVitality()` section — round-start reminder while raging + "Roll (Xd6)" button
  (X = rage damage) that sums and toasts temp HP for an ally. New suites
  `CharacterSheetWorldTreeVitality.test.js`, `CharacterSheetWorldTreeVitalityUI.test.js`,
  `CharacterSheetBarbarianClassification.test.js`.
* **Bug 9 — Might barbarian specialty.** Added L1 classFeature **"Unyielding Might"** (+proficiency
  bonus to Strength (Athletics) feats of might: lift/drag/push/throw/grapple/shove), registered in the
  L1 Specialties wrapper (reused by higher-level wrappers, so selectable at all levels). Deliberately
  **not** a carry size-increase, to avoid ×4 carry stacking with a Minotaur's Powerful Build. New suite
  `CharacterSheetTgttBarbarianSpecialty.test.js`.

Known follow-ups (out of scope this round): Bug 5's rage-use expenditure is classification-only (wiring
would require the shared `_useCombatAction`); the `anyStandard` racial-language picker still offers
already-granted languages (pre-existing shared behavior for all such races).

### Round 39 (feature: spellcasting material-component enforcement) — COMPLETE

User request: enforce material components at cast time. Three rules, all gated by the existing
`ignoreSpellcastingRestrictions` escape-hatch setting (when on, nothing is blocked or consumed).
Full gate: 349 suites / 11526 tests green; eslint clean; package.json/lockfile untouched. New test:
`CharacterSheetSpellComponents.test.js` (25 tests). Live-verified in the browser (helpers + gate +
consume run clean against a freshly-built Wizard; console clean).

* **Rule 1 — gold-cost components.** A spell whose material component carries a gold cost
  (`components.m.cost`, in copper) is hard-blocked unless the character possesses the **named**
  component. Matching is by NAME **and** value: an item must name-match a component keyword
  (stem-tolerant both ways, so the spell text "diamonds" matches a "Diamond" item and vice-versa)
  AND — when it carries an explicit market value — be worth at least the required cost. So a
  "Diamond" worth 200 gp does **not** satisfy a 300 gp requirement, and a merely-valuable item that
  isn't named (a 400 gp ruby brooch for a diamond) is never a substitute. A value-less item (0/unset,
  common for player/homebrew items with no price) is trusted by its name rather than false-blocked. If the component is *consumed* (`components.m.consume === true`), the
  item is removed from inventory on a committed cast (quantity decremented when stacked, fully removed
  at the last unit). A *single, unambiguous* named component is consumed directly; the player is only
  prompted when they own **several** qualifying named items, or the consume is `"optional"`.
* **Rule 2 — no-cost components.** A spell whose material component has no gold cost (a plain
  string, e.g. `"a pinch of soot"`) is hard-blocked unless the character has a spellcasting focus
  (any `type:"SCF"` / `scfType` item), a component pouch (matched by name), **or** a feature that
  substitutes one: **Spellsword Technique** (a melee weapon counts), **War Caster** (a shield
  counts), **Star Map** (the map itself), **Gambler's Spellcasting** (cards / dice / coins).
  Possession — not strict equip-state — is sufficient, to avoid false-blocking real casters.
* **Rule 3 — variant components supersede.** If the character owns a variant spell component that
  matches the spell (`getMatchingVariantComponents`), the standard requirement is waived entirely
  (no focus/gold check) and the gold component is NOT double-consumed (the variant's own consume
  path handles it).

  IMPLEMENTATION. State helpers (charactersheet-state.js): `getSpellMaterialComponentInfo`
  (string → no-cost/focus; object → `{text, cost, consume, requiresFocus}`),
  `getGoldComponentCandidates` (stem-tolerant hybrid name|value match, ranked name+value > name >
  value, cheapest-first), `getSpellcastingFocusStatus` (SCF/pouch + the four substitution features).
  Spells module (charactersheet-spells.js): the gate folds into `_checkCastingConstraints` behind a
  new `opts.enforceMaterial` flag (so it inherits the escape-hatch early-return) via
  `_getMaterialComponentBlock`; `enforceMaterial:true` is passed from all four slot/cantrip/ritual
  cast paths in `_castSpell` + `_castSpellAsRitual` — and deliberately NOT from `_castInnateSpell`
  (innate / item casting ignores material components by the rules). Consume runs via
  `_pConsumeMaterialComponent` at each path's committed point (after the non-cancelled checkpoint, so
  a cancelled normal-slot cast that refunds the slot never destroys the component).

  R39 FOLLOW-UP — require the named component; never consume a random valuable. The first cut
  matched gold-cost components as a HYBRID (name keyword **or** market value ≥ cost) and, on the
  default click-to-cast (`decision.skipComponentPrompt: true`), silently auto-consumed the
  best-ranked candidate. A player who owned a random 400 gp valuable but no "diamond" could both
  *cast* Revivify (value-only gate pass) and have that unrelated valuable *destroyed* — "chaotic and
  confusing... it just consumes random items." Fix, in two coordinated parts:
  (1) `getGoldComponentCandidates` (state) now matches by NAME (plus a value floor for priced items — a "Diamond" worth 200 gp fails a 300 gp cost) — a merely-valuable item is not
  "the component". So the GATE blocks any gold-cost cast where you don't own the named item, even if
  you own something worth more. Value is kept only as a cheapest-first tiebreaker among named
  matches; the method returns `[]` when the component text names nothing extractable.
  (2) `_pConsumeMaterialComponent` (spells) consumes a *single* named component directly, and only
  prompts (`_pPromptConsumeComponentChoice`: single → `pGetUserBoolean`, multi → `pGetUserEnum`) when
  you own **several** valid named items or the consume is `"optional"`. `skipComponentPrompt` no
  longer authorizes silent destruction. A value-only item is therefore never a candidate — never
  blocks-through, never prompted, never destroyed. Regression suite grew to 35 tests in
  `CharacterSheetSpellComponents.test.js`; RED-proven by restoring the old hybrid match (5 tests flip) and by dropping the value floor (2 tests flip).

  R39 FOLLOW-UP 2 — detail the arcane focus in the casting readout. When a spell is cast using a
  spellcasting focus (rather than a consumed gold-cost component or a variant), the cast-result toast
  now names it: a `🔮 Focus:` line alongside the existing `🧪 Component:` variant line. New helper
  `_getSpellFocusNote(spell, spellData, {variantUsed})` (spells) returns the label only for a no-cost
  (`requiresFocus`) material spell where a focus is possessed and no variant was used — e.g.
  "Orb (arcane focus)", "Component Pouch" (source suppressed when the name already contains it), or a
  feature-only substitution with no item ("Star Map"). `getSpellcastingFocusStatus` (state) was
  enriched to return `{ok, source, itemName}` — `source` now derives a friendly kind from `scfType`
  ("arcane focus"/"druidic focus"/"holy symbol") and shortens the substitution labels
  ("Spellsword Technique", "War Caster"). Wired into the `_handleSpellEffects` toast right after the
  variant-component line; deliberately absent from `_castInnateSpell` (its own toast, no material
  rules). Suite grew to 42 tests (7 new `_getSpellFocusNote` cases + `itemName` assertions on the
  focus-status tests). Full gate: 349 suites / 11543 tests green; eslint clean; pkg untouched.

### Round 38 (2 follow-ups: spell-hover render crash, stale exhaustion display) — COMPLETE

Two user-reported bugs after R37. Full gate: 348 suites / 11501 tests green; eslint clean. New
test: `CharacterSheetRound38Fixes.test.js` (8 tests). Also corrected the R37 reading-speed formula
(`÷2`, not `×2`).

* **#1** Opening/refreshing/adding spells spammed the console with
  `getSpellHoverLink error: Error: Number was out of range! Range was 1-9 (inclusive)` (the filter
  still worked — the hover try/catch kept the UI alive). ROOT CAUSE (data): the TGTT homebrew
  cantrip **Transposition** expressed its CHARACTER-LEVEL damage scaling with
  `{@scaledamage}`/`{@scaledice}` tags whose progression ranges ran up to 20
  (`1-4,5-10,11-16,17-20`, `5,11,17`, `5-10`, `11-16`, `17-20`). Those tags are ONLY valid for
  spell-SLOT upcasting — `Renderer.parseScaleDice` passes the progression to
  `MiscUtil.parseNumberRange(progression, 1, 9)`, which throws on any value > 9. Because
  Transposition is in every wizard's available-spell list, it threw on every list render. Fix
  (DATA, the canonical 5etools cantrip pattern, à la Fire Bolt): switched to a `scalingLevelDice`
  block (`{1:1d6,5:2d6,11:3d6,17:4d6}`, label "force damage") plus plain `{@damage}` tags in the
  entries text. A scan confirmed Transposition was the ONLY offender across all spell data +
  homebrew; the new test guards that no TGTT spell carries an out-of-range scale progression.
  FOLLOW-UP (systemic): the data fix can't reach a user whose *cached* brew (their own IndexedDB
  storage or a remote brew repo) still carries the old Transposition. Added a load-time sweep,
  `_sanitizeSpellScaleTags(this._spellsData)` (called after both `_mergeBrewData` calls in
  `_pLoadData`), that deep-walks every loaded spell and downgrades any out-of-range
  `{@scaledice}`/`{@scaledamage}` tag to the tag's `displayText` (if present) or a plain
  `{@damage <baseRoll>}` — in-range slot scaling untouched. So even a stale cached brew renders
  cleanly. Live-verified in the browser (repaired output renders through the real `Renderer`
  without throwing); 4 added regression tests ("systemic" describe block).
* **#2** Adding/removing exhaustion (and changing the exhaustion rule set) didn't refresh all the
  effects it drives — speed, spell/feature save DCs, and the d20-penalty breakdowns stayed stale
  until a full page refresh. ROOT CAUSE: the handlers only re-rendered the exhaustion widget +
  combat stats and tried to refresh spells via `this._spellsModule` — a property that is ALWAYS
  null (the real handle is `this._spells`), so the spell DC never updated at all (latent dead
  code). Fix: a single `_rerenderExhaustionDependents()` helper now refreshes every
  exhaustion-dependent display (exhaustion widget, combat stats/speed/senses, saves, skills,
  abilities, abilities-detailed, attacks, and the spells/features/combat sub-modules), called from
  `_addExhaustion`, `_removeExhaustion`, and the settings rule-change handler. Rest-driven
  exhaustion clears already triggered a full `renderCharacter()`, so they were unaffected.

### Round 37 (10 follow-ups: ammo recognition, spell-filter systemic fix, Bladesinger, reading speed, Inspiring Leader, combat consumables) — COMPLETE

Ten user-reported bugs. Fixed directly (not delegated — recent delegated rounds produced false
greens), each with a RED-proven Jest regression, and the high-stakes UI fixes verified end-to-end
in the live sheet (TGTT fixture `D_kaios_Petri_2_v2.json`) with a clean console. Full gate: 347
suites / 11493 tests green; eslint clean. New tests: `CharacterSheetRound37Fixes.test.js` (#1),
`CharacterSheetSpellPickerClassFilter.test.js` (#7), `CharacterSheetRound37BcEf.test.js`
(#5/#6/#8/#10).

* **#1** Blowgun Needles weren't recognised as ammo for a Blowgun (they carry `needleBlowgun:true`,
  not `needle`), so the weapon got no ammo selector; and a ranged ammunition weapon with no special
  ammo (Hand Crossbow, Blowgun) should STILL show the selector with "Regular" as the sole option.
  Fix: `state._matchesAmmoType`/`_isAmmunitionItem` recognise `needleBlowgun`; combat
  `_isAmmoSelectorEligible` keys off the weapon's `ammoType` (not quiver contents) so any ranged
  ammo weapon always gets a "Regular"-or-more selector.
* **#2** Custom items in the quiver threw a hover render error (`Failed to load renderable content
  for: page="items.html" source="Custom" hash="..._custom"`). Fix: quiver/ammo name rendering no
  longer builds a hover link for `source === "Custom"` items.
* **#3** DATA: TGTT Tabaxi gained `felis|TGTT` as their second language (besides Common); four TGTT
  spells (incl. Transposition) got `classes.fromClassList` so the spell picker can resolve them.
* **#4** CSS: Lore-skill titles were cut off mid-word; the up/down steppers were shrunk so the label
  fits.
* **#5** Bladesong double-surfaced — it is a persistent active-state TOGGLE but also satisfied the
  Abilities-list action-economy heuristic. Fix: `renderCombatActions` now drops any feature whose
  `detectActivatableFeature(...).isToggle` is true, so Bladesong shows ONLY in the Active-States
  panel. (Explicitly classified ability/combat/reaction overrides return `isToggle:false` via the
  override branch that runs BEFORE the toggle loop, so they're unaffected.)
* **#6** Song of Defense was detected as a reaction and did nothing. It is an on-demand ability
  (while Bladesong is active, expend a Wizard spell slot as a reaction to reduce damage by 5× the
  slot's level). Fix: `"song of defense" → "ability"` classification override; `_pUseSongOfDefense`
  handler (gated on Bladesong active; lists each available slot level as a button; on click expends
  the slot and applies the reduction as restored HP).
* **#7** SYSTEMIC spell-filter failure (recurring): the spell picker pre-restricted its candidate
  POOL by the character's own class/subclass before the user's filters ever ran, so spells from
  other classes (Healing Word with "all classes" ticked) and subclass-only spells (Transposition)
  could never appear regardless of the filter UI. Fix: the picker now loads the FULL spell pool and
  defers class/subclass matching to a single `spellMatchesPickerClassFilter` helper driven by the
  filter state. Documented in the troubleshooting reference (§F9).
* **#8** Inspiring Leader feat had no way to activate it. Fix: `addFeat` synthesizes a per-short/
  long-rest use for Inspiring Leader; the Features-tab feat card shows a "Use" button + uses count;
  `_pUseInspiringLeader` spends one use (written through both the feat record and the linked
  Resources pool) and offers an "Apply to Self" temp-HP affordance. Temp HP = level + CHA mod (PHB)
  / level + higher of WIS/CHA (XPHB), floored at level (`getInspiringLeaderTempHp`).
* **#9** NEW combat-tab Consumables quick-use panel (potions/scrolls/etc.) mirroring the quiver
  summary: `renderCombatConsumables` lists every consumable the character carries (detected via the
  inventory module's own `_isConsumable`) with a one-click "Use" routed through the existing
  `_useConsumable` pipeline (roll/cast, decrement, persist). Hidden when no consumables are carried.
* **#10** TGTT "Reading Books" reading speed wasn't shown anywhere. Fix: `getReadingSpeed()` =
  `(1 + INT mod × 2) × 30` pages/hour (floored at 1); rendered in the Overview senses section. The
  display gate uses the granular `thelemar_linguisticsBonus` setting (present in real TGTT saves;
  Reading Books is a linguistics rule) with a fallback to the master `enableTgtt` flag.



Three follow-ups against the same Fighter 9 TGTT Arcane Archer save. Unlike prior rounds these
were root-caused with LIVE browser reproduction (the bugs live in the runtime load/render paths
the unit suites had not exercised — which is exactly why three earlier "fixed" rounds of the
combat-method persistence bug were false greens) and verified end-to-end in the live sheet.
Regression: `CharacterSheetRound36IntegratedRepro.test.js` (13 tests) loads the real save,
removes a level-learned method through the real picker path, runs the full
`loadFromJson → _reapplyHistoryOptionalFeatures` replay, and asserts it stays gone (RED without
the fix — Iron Will resurrects), plus the ammo re-render wiring for #2/#3.

* **#1** Combat-method changes still didn't survive a refresh: a method **removed** via the picker
  reappeared after reload. Root cause (the real vector the Jest suites missed): combat methods are
  persisted in TWO places — `_data.features` AND a per-level snapshot in
  `levelHistory[].choices.optionalFeatures` (+ `.replayData.optionalFeatures`) recorded at the
  level the method was learned. On load, `_reapplyHistoryOptionalFeatures` re-adds every history
  optional feature, so a method removed only from `_data.features` (what the picker did) was
  RESURRECTED on the next load. This is why ADDS persisted but REMOVALS of level-learned methods
  (e.g. Iron Will at Fighter 4) didn't. Fix: new `state.removeOptionalFeatureFromHistory(name,
  source)` strips the method from every history snapshot (both arrays, matched by name + lenient
  source); `_removeCombatMethod` calls it after `removeFeature` so the removal is authoritative
  across reloads. Adds are unaffected (additive/idempotent replay).
* **#2** After using an arrow, the per-weapon ammo selector's count didn't update (and a depleted
  last arrow stayed selectable) until a full refresh. Root cause: the `_rollDamage` consume block
  re-rendered the quiver + Inventory tab + persisted, but NOT the combat attack rows, so the
  `<select>` kept stale counts. Fix: the consume block now also calls `renderAttacks()`, which
  rebuilds the attack rows (and reverts a depleted ammo to "Regular").
* **#3** Ammo added to inventory was auto-placed into the equipped quiver but only appeared in the
  ammo selector after a refresh. Root cause: the inventory add path (`_addItem` / `_addCustomItem`)
  re-rendered the inventory + saved, but never re-rendered the combat tab. Fix: new
  `_refreshCombatAmmoViews()` (re-renders combat attack rows + quiver) is called from both add
  paths, so new ammo surfaces in the selector immediately.

Boundaries: state.js `removeOptionalFeatureFromHistory` (new) + combat.js `_removeCombatMethod` /
`_rollDamage` consume block + inventory.js add paths. Three existing quiver/R34 suites re-pointed
to stub `renderAttacks` (the new consume-path render call) in their DOM-less combat harness — no
assertions weakened. Full gate: 344 suites / 11465 tests green; eslint clean.

### Round 35 (combat-method attribution + additive tradition picker + active-ammo selector vs save `D_kaios_Petri_2_v2.json`) — COMPLETE

Three follow-ups against the same Fighter 9 TGTT Arcane Archer save, fixed by two coordinated
sessions and integrated in order S-METHODS-PICKER → S-AMMO-SELECTOR (disjoint boundaries:
combat.js picker region + class-utils + state `_repairCombatMethodMarkers` vs combat.js
attack/damage/ammo region + state ammo region + html/css). Each fix LOADS the real save through
`loadFromJson` and asserts real mechanics + idempotency; an orchestrator integrated repro
(`CharacterSheetRound35IntegratedRepro.test.js`, 11 tests) proves all three coexist under a
single load and survive a serialize→load round-trip.

* **#1** (S-METHODS-PICKER) Combat-method attribution did not persist — after changing methods
  and reloading, "some methods are not attributed". Root cause (two coupled): `_addCombatMethod`
  persisted only `name/source/optionalFeatureTypes/description/entries`, **dropping**
  `tradition/degree/staminaCost/actionType/_entityType`; and `_repairCombatMethodMarkers`
  early-`continue`d on any feature already recognized by `isCombatMethod`, so a recognized-but-
  tradition-less CTM method (Lean Into It, Blindshot, Missile Volley, Countershot in the save)
  was skipped and never backfilled. Fix: `_addCombatMethod` now persists the structured markers
  (guarded, from the catalog method); `_repairCombatMethodMarkers` no longer blanket-skips — for
  any name|source catalog match it backfills ONLY the missing fields (never overwriting, incl.
  stored 0), repairing broken saves on load. Idempotent; BT/AS skip + catalog-gate preserved.
* **#2** (S-METHODS-PICKER) The combat-tab tradition picker wouldn't let you choose more
  traditions, and the filter row looked unpolished. Root cause: Fighter subclass tradition pools
  were treated as EXCLUSIVE (`replacesBase`), so an Arcane Archer was locked to BZ/RE/UW/UH and
  couldn't keep/add the AM/SK methods chosen before subclassing. Per the user decision the pools
  are now ADDITIVE: `_getTraditionSelectionModel` always includes the base "all traditions" list
  alongside the subclass's locked grants + pool. (`replacesBase` /
  `shouldSuppressBaseTraditionPicker` untouched — they only suppress the duplicate base picker at
  subclass-selection time in QuickBuild/LevelUp.) Filter row styling polished in
  `css/charactersheet.css`.
* **#3** (S-AMMO-SELECTOR) Special/magic ammunition added no bonuses (the R33 "Special Arrow"
  button only TOASTED a bonus on the damage roll — never folded into the roll, and attack bonuses
  could never apply). Per the user decision, replaced with a per-weapon **active ammunition
  selector**: "Regular" (default) + each equipped-quiver ammo (with remaining count). The selected
  ammo's bonus rides BOTH the attack roll (`bonusWeapon`/`bonusWeaponAttack`, itemized in the
  to-hit breakdown, no consume) AND the damage roll (`bonusWeapon` flat + `bonusWeaponDamage`
  flat/dice + entries-text extra dice as a typed, crit-doubled rider), and is consumed EXACTLY
  ONCE on the damage roll, reverting to Regular on depletion. Selection persists via
  `_data.selectedAmmo` (`getSelectedAmmoId`/`setSelectedAmmoId`, backward-compatible). Quiver panel
  kept as the rich info reference. `bonusWeapon` effect text corrected to "+X to attack and
  damage". This also fixes the user's design question — arrows that bonus both attack and damage
  (`bonusWeapon`) are handled correctly in one place.

### Round 34 (quiver/ammo subsystem sync + Combat Methods persistence vs save `D_kaios_Petri_2_v2.json`) — COMPLETE

Four follow-ups against the same Fighter 9 TGTT Arcane Archer save, fixed by two coordinated
sessions and integrated in order S-METHODS-PERSIST → S-QUIVER-SYNC (disjoint boundaries:
combat.js picker methods vs combat.js/state.js quiver region). Each fix LOADS the real save
through `loadFromJson` and asserts real mechanics + idempotency; an orchestrator integrated
repro (`CharacterSheetRound34IntegratedRepro.test.js`, 11 tests) proves both coexist under a
single load and survive a serialize→load round-trip.

* **#4** (S-METHODS-PERSIST) Combat Methods management did not persist — changing which
  methods you know in the picker, then closing via X / click-outside / ESC, discarded every
  change. Root cause was UI-only: the picker's per-method add/remove click handlers call
  `_addCombatMethod` / `_removeCombatMethod` (→ `addFeature` / `removeFeature`) but only the
  footer "Done" button saved; `cbClose` just removes a body class. Fix:
  `_addCombatMethod` and `_removeCombatMethod` now call `this._page?.saveCharacter?.()`
  themselves, so every add/remove durably persists regardless of how the modal closes
  (`addFeature`'s duplicate guard keeps it idempotent). Note: methods carrying
  `className`+`level` (e.g. Iron Will) are replayed from level history on load by design, so
  "forgetting" those is governed by level-history replay, not this handler.
* **#1** (S-QUIVER-SYNC) Adding/using arrows didn't sync the quiver/inventory. Fixes:
  (1a) `state.addItem` now calls `autoPlaceAmmunitionInQuiver()` when the added item is
  recognised ammo and a quiver is equipped (idempotent, narrow — skips ammo already in another
  container, never pulls non-ammo); (1b) the inline `_rollAttack` consume and
  `_pApplySpecialArrow` now call `this._page?.saveCharacter?.()` + `this._page?._inventory?.render?.()`
  after consuming a round, so the stack decrement persists and the Inventory tab re-renders
  (not re-gated on `ammunitionTracking`).
* **#2** (S-QUIVER-SYNC) Arrow info wasn't fully shown in the quiver. `_buildQuiverFullHtml`
  now renders each arrow's complete info — effective count, +X attack/damage (data fields OR
  parsed extra dice), and the FULL description (every entry via `Renderer` with a plain-text
  fallback), not just the first sentence.
* **#3** (S-QUIVER-SYNC) Magic-arrow effects were "wasted" because `_extractAmmoBonusDamage`
  read only `bonusWeaponDamage` and 0 of 40 site ammo items carry that field. Fix: it now
  also parses extra-damage dice from `entries` TEXT (`extra/additional NdM <type> damage`,
  incl. `{@damage}`/`{@dice}` forms) and `_getAmmoEffectText` surfaces the full effect — while
  both return null/empty for mundane ammo (never invent dice). A coverage test over ALL site
  ammunition (`data/items.json` + `data/items-base.json`) asserts every non-mundane ammo
  surfaces an effect/damage (no wasted) and every mundane one surfaces nothing (no fake):
  22 non-mundane / 18 mundane of 40.



Two UX follow-ups reported against the same Fighter 9 TGTT Arcane Archer save, fixed by two
coordinated sessions and integrated in order S-METHODCOUNT → S-QUIVER-UX. Each fix LOADS the
real save through `loadFromJson` and asserts real mechanics + idempotency; an orchestrator
integrated repro (`CharacterSheetRound33IntegratedRepro.test.js`, 12 tests) proves both
coexist under a single load and survive a serialize→load round-trip.

* **#2** (S-METHODCOUNT) The Combat tab's Combat Methods section showed only Method DC +
  Stamina — no known/max count. Fix: a `.charsheet__mini-stat` "Methods: N / M" block added
  to BOTH methods stat rows (`#charsheet-methods-count` and `#charsheet-methods-count-tab`),
  populated in `renderCombatMethods` (both the access-but-no-methods early-return branch →
  `0 / max` and the normal branch → `combatMethods.length / max`). `max` via
  `_getCharacterMaxMethods` counts the Arcane Archer subclass +1 on top of the class CTM
  progression. Displayed honestly (the fixture shows `14 / 10`, over-quota, NOT clamped;
  `∞` when max is 0, matching the picker header). The over-quota `14 / 10` reflects a data
  state in the save, not a display bug — flagged for a future look.
* **#1** (S-QUIVER-UX) Quiver location/attack-integration reworked. The R32 post-attack
  `quiver` popup hook + `_pPickQuiverAmmo` + the `_rollAttack` to-hit deferral were REMOVED
  (plain loose-inventory consume restored). Replaced with an on-demand `🏹 Special Arrow`
  button per ranged-weapon attack row (`_isSpecialArrowEligible` / `_renderSpecialArrowButton`
  / `_pPickSpecialArrowDamage` / `_pApplySpecialArrow`) — gated on a ranged weapon with
  `ammoType` and quiver ammo > 0 (absent for melee/spell or an empty quiver); choosing an
  arrow rolls the weapon's normal damage via `_rollDamage`, surfaces the arrow effect /
  explicit bonus dice only, and consumes exactly one round. The standalone
  `#charsheet-combat-quiver-section` was removed; a compact summary
  (`#charsheet-combat-quiver-summary`) + a `🏹 Quiver` header button opening a full-quiver
  modal (`_showQuiverModal`) now live at the top of "Weapons & Attacks". The Inventory-tab
  quiver section is unchanged. Several Quiver / S5AttackPipeline tests that pinned the removed
  surfaces were re-pointed to the redesign (each flip commented), not weakened.

### Round 32 (quiver overhaul + Combat Methods modal crash + Indomitable double counter vs newer save `D_kaios_Petri_2_v2.json`) — COMPLETE

Three bugs reported against the user's CURRENT save (Fighter 9 TGTT Arcane Archer,
`ammunitionTracking=false`), fixed by three coordinated sessions and integrated in order
S-METHODS → S-INDOM → S-QUIVER. Each fix is verified by LOADING the real save through
`loadFromJson` and asserting real mechanics + idempotency; an orchestrator integrated
repro (`CharacterSheetRound32IntegratedRepro.test.js`) proves all three coexist under a
single load.

* **#2** (S-METHODS) Combat Methods Management modal rendered blank with
  `ReferenceError: isLocked is not defined`. Root cause: a stray duplicate
  `opacity: ${isLocked ? …}` line in `_renderTraditionSelection`'s `makeChip`
  (`charactersheet-combat.js`) referencing an undefined variable — the throw aborted the
  whole chip render. Fix: removed the one stray line (correct `trad.locked` line kept).
* **#3** (S-INDOM) Indomitable showed a `2/2` counter at Fighter L9 (should be 1). State
  was already correct (`getIndomitableMax()===1`, synthetic pool max 1); the stray `2`
  came from a baked `uses:{max:2}` on the Indomitable FEATURE object, surfaced as a
  duplicate counter. Fix: (a) `_migrateStalePassiveData` part (c) deletes `feature.uses`
  for Indomitable / Arcane Shot on load (NEVER Second Wind, whose synthetic pool READS
  `feature.uses`); (b) `_createCombatActionElement` suppresses the per-feature counter for
  any synthetic-tracked feature (defense-in-depth).
* **#1** (S-QUIVER) Quiver severely bugged: appeared in the Overview tab, mis-recognised
  armor as ammo, missed gear-typed arrows, miscounted bundles, and never offered ammo on a
  ranged attack. Root causes + fixes: `_isAmmunitionItem` matched `"ARMOR".startsWith("A")`
  → now splits `item.type` on `|` and exact-matches `A`/`AF`; gear-name regex broadened to
  arrows/bolts/bullets/darts/needles/slings so "Healing Arrow" is recognised;
  `autoPlaceAmmunitionInQuiver` PURGES non-ammo/dangling ids from `containedItems` before
  backfill (runs on load via `_migrateQuiverBackfill`, idempotent); new
  `getEffectiveAmmoCount` parses trailing `(N)` so "Sleep Dart (5)" counts as 5; the
  post-attack quiver picker no longer requires `ammunitionTracking`; the quiver section was
  moved out of Overview into the Combat tab and added to the Inventory tab.

Integration: all three sessions branched from `7ebcc91c`, cherry-picked in order with a
full gate after each (no duplicate methods; `isLocked` fully removed; quiver section under
Combat + Inventory, absent from Overview). Final gate: 332 charactersheet suites green;
eslint clean on all changed source files.

### Round 31 (false-green root-cause re-fix vs repro save `D_kaios_Petri_2.json`) — COMPLETE

Prior rounds reported these "fixed" with green tests, but the user still saw all of
them: the fixes touched helper/calc functions instead of the REAL runtime path, and
none MIGRATED the stale data already baked into saved characters. This round every fix
was verified by LOADING the repro character (Fighter 9 TGTT, Arcane Archer, whose
`classes[0].subclass` is `null` while the Arcane-Archer subclass features are embedded
in `features[]`) and asserting real mechanics. 12 bugs across 6 sessions (S1–S6),
layered on top of the Round 30 work and integrated taking R31 in every conflict.

**Unifying root cause** for #5/#6/#15 (and a contributor to #3): `classes[].subclass`
is `null` on the save while the subclass features are embedded, so every detector that
keys on `cls.subclass` silently no-ops. Fixed by reconstructing the subclass from
embedded features via a load migration (`_migrateRepairSubclass`, run FIRST) + a central
resolver (`getSubclassFromFeatures` / `getEffectiveSubclassForClass`) + creation-path audit.

* **#1** (S3) Quickbuild now evaluates optional-feature prerequisites against the build's
  TARGET class level via `_resolveBuildClassLevelForGain` (not the aggregated max-gain
  level) — general across features/classes. A level-9 Fighter can pick level-9 Battle Tactics.
* **#3** (S3) Additive grant sites (quickbuild/level-up) route through a new
  `mergeCombatTraditions` (union + normalize to code strings) so a subclass-granted
  tradition choice never clobbers already-picked traditions. Builder keeps replace
  semantics (full-edit checkbox set).
* **#4** (S1) Combat Traditions selection reworked to a grouped, locked-granted, filterable
  model (`buildTraditionSelectionModel(selectedCodes, {grantedCodes, availableCodes})`).
* **#5/#6** (S1) Subclass-granted bonus combat-method count restored in the cap
  (`_getCharacterMaxMethods` adds the per-class subclass bonus via the effective subclass).
* **#7/#8** (S2) `_migrateStalePassiveData` strips the stale baked High Ground / Flanking
  `attack +2` named modifiers (conservatively — only BT/AS-sourced passive types), so they
  no longer apply to any attack. Feat-sourced Archery / Crossbow Expert survive.
* **#9** (S2) Same migration strips the stale Grasping Arrow `speed:walk −10`; walk speed
  is back to 30 (the slow is a target-only effect applied on use).
* **#11** (S4) Quiver completion: darts recognized as ammunition; a quiver accepts ANY
  ammo type (arrows + darts together); load-time `_migrateQuiverBackfill` populates an
  equipped quiver; idempotent (no duplicate placements).
* **#13** (S2) Migration removes the duplicate generic Second Wind / Arcane Shot /
  Indomitable resource rows that shadowed the correct synthetic resources; Indomitable max
  is 1 (pre-13) and its reroll adds the Fighter level (`getIndomitableRerollBonus` → 9,
  TGTT treated as 2024).
* **#14** (S5 + S6) Two-part fix. S6 `_repairCombatMethodMarkers` (catalog-gated,
  idempotent) re-attaches the combat-method markers to manually-learned methods stored as
  bare optional features (Doubleshot, Shrug It Off, …) so `getCombatMethods()` surfaces
  them at all. S5 fixes the `_rollDamage` Doubleshot gate to use the canonical
  `_getAttackRollKind(attack).isRanged` classifier (auto/modal ranged weapon attacks set
  only `isMelee:false` and never carry `isRanged`), so the armed extra die actually folds
  into the next ranged damage roll and clears (one-shot, crit-aware).
* **#15** (S1) Arcane Shot management area re-appears (gated on the now-repaired subclass);
  `hasArcaneShot()` true, pool size = proficiency bonus (4 at L9).

**Integration:** layered on Round 30 in worktree `r31-integration` (base `d32f2bf1`);
6 `--no-ff` merges S1→S5→S2→S6→S3→S4, taking R31 in every conflict. Resolved the
double-application traps R30/R31 created by rewriting the same functions: re-inserted
R30's `_hasCombatMethodAccess`, deleted the duplicate `buildTraditionSelectionModel`,
hand-resolved the misaligned quickbuild tradition-merge conflict. Final loadFromJson
migration order: `_migrateRepairSubclass` (FIRST) → `_migrateStalePassiveData` →
`syncDerivedResourceMaxes` → `applyClassFeatureEffects` (contains `_repairCombatMethodMarkers`
before `reconcileGrantedCombatMethods`) → `_migrateQuiverBackfill` (LAST). Two superseded
R30 test suites reconciled to the new behavior. **Definitive anti-false-green proof:**
`CharacterSheetRound31IntegratedRepro.test.js` loads the real repro and asserts ALL 12
bugs' mechanics simultaneously + idempotency, including the cross-session Doubleshot
surfacing→consume chain (asserts it does NOT surface before the catalog repair). Full gate
green: charactersheet jest **329 suites / 11326 tests**, eslint clean, no stylelint/data deltas.

### Round 29 (Fighter / Arcane Archer / TGTT combat-methods + items deep-fix) — COMPLETE

**21 bugs**, fixed across 6 parallel sessions and integrated foundations-first
(S2 → S4 → S5 → S3 → S6 → S1) on `character-sheet-wip`. Only one merge conflict
(S3 Last-Ditch-Evasion button handler ↔ S5 battle-tactic toggle handler, both
inserted in the Fighter button-wiring method) — resolved by additive union. Full
gate green after integration: 323 jest suites / 11202 tests, eslint + stylelint clean.

**S1 — Init & Builder (#1, #2)**
* #1 Loading tip flashed for ~½s because the tip only rendered after `loading-tips.json`
  finished fetching (racing the heavy data load). FIX: show a tip instantly from a small
  built-in fallback set, then swap in a fetched tip once available — the loading screen now
  always carries a readable tip.
* #2 Custom background + "musical instrument" tool proficiency offered no way to pick WHICH
  instrument inside the custom-background screen. FIX: added an instrument sub-picker in the
  custom-background flow so the specific instrument is chosen at creation time.

**S2 — Creation pickers (#3, #4, #5, #6)**
* #3 Fighter Battle Tactics picker offered exactly 2 in quickbuild and none after the first
  in level-up. ROOT (data, not picker code): the TGTT "Battle Tactics"
  `optionalfeatureProgression` was authored INCREMENTALLY `{2:2,7:1,10:1,15:1}`, but both
  readers treat object progressions as CUMULATIVE totals. FIX: re-authored cumulative
  `{2:2,7:3,10:4,15:5}` in `homebrew/TravelersGuidetoThelemar.json` (the only data edit this
  round). Per-tactic level prereqs were already enforced; they only appeared broken because no
  gains surfaced.
* #4 Weapon Masteries picker was enforced and didn't pre-mark existing picks. FIX (both flows):
  choosing is now OPTIONAL (removed the blocking "must choose N" validation; section always
  complete) and existing masteries pre-seed as checked. Quickbuild empty-array now CLEARS,
  null PRESERVES, and the final loadout is recorded to level-history even when emptied.
* #5 Arcane Archer "Arcane Archer Lore" granted BOTH cantrips regardless of choice. ROOT: the
  official Arcane Archer subclass carries TWO `additionalSpells` `known` cantrip blocks
  (prestidigitation + druidcraft) auto-granted by the subclass-spell population, while the Lore
  feature separately queues the either/or choice. FIX (subclass-scoped, order-independent): a
  new helper claims BOTH option names for this subclass and suppresses/removes the auto-grants
  in `getSubclassAlwaysPreparedSpells`/`populateSubclassSpells`/`addFeature`; only the player's
  chosen cantrip remains.
* #6 Arcane Shot options weren't choosable in quickbuild. ROOT: `_analyzeLevels` ran once
  upfront BEFORE the subclass step, so the subclass `optionalfeatureProgression` never merged
  and the Class Options step was never created. FIX: resolve the freshly-selected subclass to
  full inside `_analyzeLevels`, then rebuild the wizard after the subclass step (prune stale
  optfeature selections + navigate by canonical step ID). Later-level Arcane Shot gains
  (L7/10/15/18) come for free — that progression is cumulative `{3:2,7:3,10:4,15:5,18:6}` and
  the reader is cumulative, yielding exactly 1 new pick at each later level.

**S3 — Fighter resources & roll-handler hooks (#7, #8, #9, #10, #17)**
* #7 Last Ditch Evasion: tooltip/roll claimed half damage but applied 0, with no in-play
  control. Per the actual TGTT rule (verified in the homebrew) the tactic AVOIDS ALL DAMAGE (0)
  and leaves the Fighter Slowed — it is a player-invoked reaction, not a passive Dex-save. FIX:
  removed the incorrect auto Dex-save hook, corrected the "half/½ damage" label to "avoid all
  damage, become Slowed", and added a post-roll "use & apply Slowed" button. (`_getBattleTacticEffects`,
  S5-owned, already read "avoid all damage, become Slowed" and was left untouched.)
* #8 Tactical Mind: after a FAILED ability check, a popup now offers to add 1d10 by expending a
  Second Wind use, with a banner that the use is REFUNDED if the check still fails. Implemented
  as a post-roll hook on `_rollAbilityCheck`.
* #9 Second Wind is now a real combat resource (pip-tracked alongside other combat resources),
  not only its bespoke Fighter-section UI.
* #10 Arcane Shots are now a real combat resource, with the `useArcaneShot`/`getArcaneShotRemaining`
  API kept stable so the in-attack picker keeps working.
* #17 Indomitable: a save roll now shows a small button to spend Indomitable and modify the save
  (post-roll hook on `_rollSavingThrow`).

**S4 — Combat methods & active-state toggles (#18, #19, #20-arming, #21)**
* #18 "Catch your Breath" combat method was a no-op — now implemented.
* #19 Stances in the combat-method modal used one-shot "use" buttons — now on/off TOGGLES
  (active states), reusing the existing `combatStance` classifier (no new classifier keys).
* #20 Doubleshot now arms a one-shot, ranged-weapon-sized, crit-aware pending damage die via the
  new `_consumePendingWeaponDamageDie(attack)` helper (S5 wired the consumer in `_rollDamage`).
* #21 Iron Will now lets you roll with advantage under its conditions, via a gated
  conditional-advantage modifier (sourceType `combatMethod`).
  All method effects use GENERIC mechanisms the roll pipelines already consume (pending damage
  rider, conditional-advantage modifier, active-state toggle) — no roll-handler bodies edited.

**S5 — Attack/damage pipeline, battle-tactic effects & quiver (#11, #12, #13, #16; consumers for #14, #20)**
* #11 High Ground is now an on/off active state (was always-on) and applies ONLY to ranged
  attacks (was also affecting melee).
* #12 Archery fighting style now applies to ranged attacks only and is itemized in the combat-tab
  breakdown. ROOT: attack-bonus retrieval did an exact `type:"attack"` match and ignored
  `modType:"attack:ranged"` — now ranged/melee scoped and shown broken-down.
* #13 Rapier of Life Stealing nat-20 rider (extra necrotic + temp HP heal) now fires via a new
  on-nat-20 weapon-rider registry hook in the post-attack pipeline (edition-aware).
* #16 Quiver (NEW): arrows/darts/etc auto-place into an equipped quiver; a dedicated quiver area
  appears in the combat tab; a ranged attack opens a NON-blocking popup to pick ammo and show its
  effect. A single ordered post-attack hook registry (arcaneShot → quiver → crit-rider →
  baleful) runs each picker exactly once, sequentially, so offers never stack.
* #14 consumer: maps S6's `getEffectiveItemBonuses().bonusDamageDice/Type` to a PER-ATTACK
  `attack.weaponDamageRiders` rider (NOT the global feature-rider loop, which would leak to all
  weapons), rolled crit-aware in its own damage type. Explicit-wins dedup so the die is counted once.
* #20 consumer: ranged-weapon-gated, crit-aware `_consumePendingWeaponDamageDie?.(attack)` call in
  `_rollDamage`, folded into the weapon-typed total and itemized "Doubleshot 2nd arrow".

**S6 — Item upgrades (#14, #15)**
* #14 Weapon upgrades didn't add their bonuses. ROOT: flat +atk/+dmg already flowed, but
  `getEffectiveItemBonuses` silently DROPPED the non-flat fields (`bonusDamageDice`/`bonusDamageType`
  for Saw-toothed +1d4, and `tags` for Silvered/Magical/Runic). FIX: surface them additively (no
  existing key changed); S5 consumes the dice rider.
* #15 Armor upgrades added nothing. ROOT: every `setArmor`/`setShield` callsite omitted
  `appliedUpgrades`, so all armor-upgrade consumers saw an empty snapshot. FIX: live-resolve the
  equipped armor/shield (inventory-first, AC-snapshot fallback) and pass upgrades through at all
  callsites — Muffled (stealth), Reinforced (crit −3), and notes now work. Conditional ROLL
  advantages (Breathable `save:con`, Burnished `check:cha`, Climbing Harness + Locking Joints
  `skill:athletics`) are registered as gated, default-off conditional modifiers (sourceType
  `itemUpgrade`) surfaced through the existing per-roll opt-in path. `getAc()` left untouched
  (zero +AC upgrades in the data).

### Round 28 (TGTT Warlock specialty — Whiff of the Beyond conditional Perception bonus) — COMPLETE

**1 bug:** The "Whiff of the Beyond" specialty's *"bonus to Wisdom (Perception) checks equal to your
proficiency bonus … to track these creature types"* was being parsed as an ALWAYS-ON flat Perception
bonus instead of a conditional (per-roll opt-in) one. The restriction "to track these creature types"
lives in a clause the old positional condition-extractor couldn't reach.

* **ROOT (two redundant emitters in `FeatureModifierParser.parseModifiers`, charactersheet-state.js):**
  Emitter A (SKILL CHECKS block) attached a condition via `_extractCondition`, but its ±100-char window
  from the match index does NOT reach the trailing "to track these creature types" clause → it emitted a
  null/wrong condition. Emitter B (BONUS TO SPECIFIC SKILL CHECKS block) attached **no `conditional` at
  all** → always unconditional. So the bonus leaked as a flat skill bonus across description variants.
* **FIX:** New static `FeatureModifierParser._extractCreatureRestriction(text)` scans the FULL text for
  high-confidence creature-type / tracking restrictions ("these/those/such creature types"; "to
  track/detect/sense/… <creature-type>") and returns a human-readable condition (or `null` — so generic
  proficiency-bonus skills are NOT wrongly gated). Emitter A now prefers it for `skill:` types; emitter B
  switched `.test()` → `.exec()` and attaches `conditional` via it (falling back to `_extractCondition`).
  Dedupe keeps the first (emitter A) with the correct creature-type label. Result: a single
  `enabled:false` conditional Perception modifier; `getSkillBonus("perception")` stays 0 until opted in.
* **Legacy saves:** New `_migrateConditionalSkillModifiers()` (mirrors `_migrateConditionalSpeedModifiers`)
  re-gates any pre-fix save that persisted the bonus `enabled:true` — re-parses the source feature on
  load, disables + backfills `conditional` when the current definition is creature/tracking restricted.
  Idempotent; does not touch genuinely unconditional skill bonuses.
* Tests: +6 in `CharacterSheetParsers.test.js` (parser + `_extractCreatureRestriction`), +5 new suite
  `CharacterSheetConditionalSkillMigration.test.js` (fresh-build gating, pre-fix re-gate, idempotency,
  over-reach guard). Gate: eslint 0 / stylelint 0 / jest charactersheet **300 suites · 10,973 tests**.

### Round 27 (Illrigger `vaa` = Hochling Illrigger 15 Hellspeaker + Druid/Ranger `Lunaria` = Centaur Ranger 6 / Druid 4 Circle of the Zodiac) — COMPLETE

**4 repeat bugs (all reported as still-broken after R26 "fixes" — the false-green pattern again).** Each was
reproduced through the **REAL UI** (real fixture import + real button clicks + `getBoundingClientRect`
visibility checks, NOT harness state manipulation) to find the TRUE root cause before touching code. Full gate
green: eslint 0 / stylelint 0 / jest charactersheet **299 suites · 10,962 tests** (baseline 299 · 10,954; +8
tests).

* #1 — **Ability breakdown still flat (no per-source breakdown).** ROOT: R26 only itemized the read-only hero
  card tooltip; the play-mode **"Edit Ability Scores" modal** still rendered a flat `Base N | +N bonus | +N
  item` line. FIX: `_showEditAbilityScoresModal` (`charactersheet.js`) now consumes the already-tested
  `getAbilityBonusBreakdown(abl)` to render itemized per-source lines (`Base 17 | +1 Racial | +2 Pan's
  Apostle…`) plus an itemized tooltip. Live-verified: vaa "Base 17 | +1 Racial"; Lunaria multi-source
  itemization. Data contract pinned by the existing `getAbilityBonusBreakdown` suite.
* #2 — **Veil of Lies still leaves the Invisible condition stuck.** ROOT: every FRESH grant works (each carries
  a `_managedConditions` backref that all End paths clear); the recurring failure is a **LEGACY save** (created
  before R26's managed-condition tracking) whose `veilOfLies` state has NO `_managedConditions` field at all.
  `_removeStateAddedConditions` only removed tracked conditions → nothing to remove → Invisible stuck. FIX:
  added a legacy fallback gated on `Array.isArray(_managedConditions)` — when the field is entirely ABSENT
  (undefined), fall back to removing the stateType's declared `addsConditions` via `removeCondition` (which
  normalizes "Invisible" → the TGTT variant); an empty array still means "tracked, nothing of its own" so the
  no-over-removal guarantee holds. Live-verified: legacy state clears Invisible; empty-array preserves an
  independent Invisible; fresh grants unaffected.
* #3 — **Intransigent still has no badge anywhere in the sheet.** ROOT: R26's badge rendered inside
  `.charsheet__feature-body`, which is `display:none` (feature cards are collapsed by default), so it was
  invisible until expansion. FIX: added a **feature HEADER badge** (`charactersheet-features.js`, the
  visible-on-collapsed pattern used by `huntersPreyBadge`/`derivedEffectBadge`): gold "🛡️ Charmed-immune
  (extendable)" when self-only, emerald "🛡️ Charmed-immune: You + N ally/allies" when extended.
  Live-verified visible (152×40) on the collapsed card, flips gold→emerald with the ally count.
* #4 — **Staff of Healing auto-heals the wielder with no "apply to self" choice** (healing SPELLS offer one).
  ROOT: `_pCastHealingStaff` (`charactersheet-inventory.js`) called `this._state.heal(total)` directly. FIX:
  mirror the healing-spell flow — roll the amount, spend the charge, and surface a **non-blocking toast with an
  "✨ Apply N HP to Self" button** (`.btn-staff-heal-self`) that heals once on click, so the value can instead
  go to an ally. Live-verified: cast spends 1 charge, HP stays put, button → "✓ Applied to Self" heals once.

### Round 26 (Illrigger `vaa` = Hochling Illrigger 15 Hellspeaker + Druid/Ranger `Lunaria` = Centaur Ranger 6 / Druid 4 Circle of the Zodiac) — COMPLETE

**10 bugs (#7/#8/#9/#10 repeats).** Orchestrator did first-hand live diagnosis on the merged build, then
decomposed into **8 single-owner autopilot sessions**, integrated foundation-first with **ZERO merge
conflicts**, and **independently re-verified every bug by driving the EXACT UI control the user touches** on
the integrated tree (the false-green cure). Full gate green: eslint 0 / stylelint 0 / jest charactersheet
**299 suites · 10,954 tests** (baseline 292 · 10,881; +7 suites, +73 tests).

* #1 — **Bracers of Archery** now grant +2 to ranged-weapon **damage**, detected by **base item** (not name):
  any longbow/shortbow-derived weapon qualifies (S-items). ROOT: items use an `effects[]` system with no
  Bracers implementation; added `getItemWeaponScopedDamageContributions` + `_attackMatchesWeaponBaseItems`
  (reads `attack.sourceItem.baseItem`) folded into `_rollDamage`. Live-verified on merged build via the real
  `.charsheet__attack-damage` control: Oathbow (longbow base) / Frost Shortbow (shortbow base) / custom bow →
  +2; Light Crossbow / Dagger → no bonus; unattuned Bracers → bonus disappears.
* #2 — **Known-Forms add picker** gained source / CR / size / type **filter controls** on top of the R25 rich
  picker (S-knownforms). Static `buildKnownFormFilterOptions` + `matchesKnownFormFilters` predicate. Live: the
  filter row renders in the modal and narrows the list (107→87→52→23); predicate verified on the merged build
  (CR range numeric, source, size, creature-type, name-needle, and combined filters all correct).
* #3 — **Staff of Healing** implemented: charges + healing-spell menu (Cure Wounds 1/level up to 4th, Lesser
  Restoration, Mass Cure Wounds), with a green **Cast** button on the equipped+charged staff (S-items).
  Live-verified end-to-end on merged build: Cure Wounds @ L4 → spent 4 charges (10→6), healed 32 HP (1→33),
  HP capped at max.
* #4 — **Magician** (Circle of the Zodiac) skill-hover breakdown shows the **real feature name** instead of a
  generic "Feature Bonus" line (S-skillability). New `_getDynamicSkillFeatureComponents`. Live-verified on
  Lunaria merged build: breakdown line reads **"Magician (Primal Order): +5"** (= live Wis mod) in the
  Arcana/Nature hover and the DOM title.
* #5 — **Ability hero card** now itemizes its `+N bonus` **per source** in a tooltip (Base / each contribution
  / Total), mirroring the skill breakdown (S-skillability). New `getAbilityBonusBreakdown` +
  `_getAbilityNamedModifierComponents`. Live-verified: tooltip reads "Base / Racial +1 / … / Total".
* #6 — **Editing an existing item** now offers the **Upgrades & Empowerment** section (previously gated
  `!isEdit`), applying additions/removals **idempotently** without double-applying existing upgrades/gems
  (S-itemedit). New `_applyEditUpgrades`. Live-verified on merged build via item-info → Modify on a real
  weapon: "🔧 Upgrades & Empowerment (Optional)" renders with its upgrade checkboxes; session proved
  add/remove/gem-socket idempotence.
* #7 — **Ending Veil of Lies** now removes the granted invisibility on EVERY deactivation path (REPEAT).
  ROOT (the exact failing control the prior rounds missed): the **Play-Mode "Active States" card toggle**
  routes through `toggleActiveState`, and **combat round expiry** through `advanceRound` — both set
  `active=false` WITHOUT running `_removeStateAddedConditions`, leaving `{Invisible, TGTT}` stuck (the
  canonical Active-States "End" path already cleaned up) (S-boon). Both paths now run the cleanup.
  Live-verified on merged build: grant → Invisible/TGTT; Play-Mode toggle-off (by instance id) → cleared;
  `advanceRound` expiry → cleared; toggle back on re-grants.
* #8 — **Guided Strike** is now a **non-blocking post-roll** offer (REPEAT). ROOT: old `_pUseGuidedStrike`
  showed a blocking which-attack picker then rolled a FRESH attack +10, discarding the player's actual roll.
  Redesign hooks `_rollAttack`'s result toast and offers "Apply Guided Strike (+10)" on the **just-rolled**
  attack; declining is free (no consume) (S-guided). Live-verified on merged build via the real
  `.charsheet__attack-roll` control: attack d20=7 → 14; offer appears; Apply → SAME toast 14→24, resource
  1→0; "Not now" → no consume.
* #9 — **Red Cant** floor now applies to the displayed total even on a **natural 1 with Thelemar critical
  rolls ON** (REGRESSION). ROOT: `_rollAbilityCheck`/`_rollSkillCheck` kept `thelemar_critBonus = -5` and the
  fumble class/note AFTER Red Cant floored the die to 10, so the −5 still subtracted and "Natural 1!" still
  rendered — to the user, "Red Cant stopped triggering". Fix: clear `thelemar_critBonus` when Red Cant applies
  (S-redcant). Live-verified on merged build: nat-1 Deception, thelemar ON, expend seal → total **25** (10
  floor + 15), no −5, no fumble; matrix (normal/adv/disadv, raw CHA + all four CHA skills) correct.
* #10 — **Intransigent** now presents a **prominent interactive extend-to-allies affordance** instead of prose
  (3rd repeat). Two-state status badge + an explicit "➕ Extend immunity to allies" section with a ± stepper
  (S-intransigent). Live-verified on merged build: 0 allies → gold "Only you are immune to charmed"; set to 2
  → emerald "You + 2 chosen allies within 10 ft are immune to charmed"; stepper/count API in sync.

### Round 25 (Illrigger `vaa` + Druid/Ranger `Lunaria` = Centaur Ranger 6 / Druid 4 Circle of the Zodiac) — COMPLETE

**7 repeats from R24.** Orchestrator did FIRST-HAND live diagnosis on the **merged** build and found the
R24 "live-verified" fixes were false greens *again* — and pinpointed WHY: the R24 sessions verified the
path that works (`_pUseFeatureAbility` / Features-tab `.charsheet__feature-use`) but **the user clicks the
Abilities-tab card**, whose Use button calls a *different* handler (`_useCombatAction`) that never routes to
the specialized ability pipeline. Mandate this round — honored: **every fix re-verified by driving the EXACT
control the user clicks (the rendered Abilities/Combat-tab card, the real picker, the real popup) on the
merged build, never a sibling path.** Decomposed into 8 single-owner sessions, integrated foundation-first
with ZERO merge conflicts; full gate green (eslint 0 / stylelint 0 / jest charactersheet **292 suites ·
10,881 tests**).

* #1 — Purge Toxins consumes stamina from the real Combat-tab Use button. ROOT: `_useCombatAction`
  (charactersheet-combat.js) was Monk-centric and never dispatched classified abilities to the shared
  `_pUseFeatureAbility` pipeline (S1). Live-verified on merged build: stamina 10→8.
* #2/#5 — Guided Strike works from the real Use button: prompts which weapon attack, fires the roll, and
  consumes the shared **Divine Manifestation** pool (shared with War God's Blessing) (S1). Live: Divine
  Manifestation 1→0 + roll fired. Also fixes the phantom +1 to WIS/CHA rolls (no stray modifier).
* #3 — Forked Tongue works from the real Use button → opens `_pOpenForkedTongueSwap` swap modal (S1).
  Live-verified: Use → swap modal.
* #4 — Red Cant uses a polished dark-themed modal (natural-die → treated-as-floor boxes, seal-cost row,
  total-with-delta, Keep/Expend buttons) replacing the plain boolean prompt (S7). Live-verified: Persuasion
  natural 7 → modal "Natural 7 → Treated as 10, Seal 6 → 5, total 27 → 30 (+3)"; STR roll → no modal.
* #6 — Intransigent clearly signifies the extend-charmed-immunity-to-allies option: bright readable title,
  accent live-summary pill (gold at 0 allies advertising the CTA, emerald once chosen), reworded effect (S8).
  Live-verified: count 3 → "You + 3 chosen creatures within 10 ft are immune to charmed".
* #7 — Illrigger conditions resolve to Thelemar variants. General resolver: when TGTT is loaded and a `_tgtt`
  variant exists, both the `@condition` hover and the applied condition state resolve to the tgtt variant;
  variants invented only where a `_tgtt` CONDITION_EFFECTS key exists (charmed/exhaustion correctly stay
  generic) (S2). Live-verified: Veil of Lies self-applies `{Invisible, TGTT}` (not 2024); display tags
  invisible/poisoned/prone → `_tgtt`.
* #8 — Hellspeaker's Invoke Hell options (Honey-Sweet Blades, Turncoat) consume the shared Invoke Hell pool
  and are labelled as Invoke Hell option cards (S1). Live-verified: Invoke Hell 3→2 + badge.
* #9 — Deft Explorer / language-picker checkboxes render at a uniform 14×14 (the pill `<input>` was an
  unconstrained flex child compressed by long labels; fixed size + `flex:0 0 auto`) (S6). Live: 147/147
  pill checkboxes measured exactly 14×14.
* #10 — Languages in race/background/class pickers (pills + modal cards) are hoverable → languages.html
  tooltip, with a dotted-underline affordance; hover-only (no onclick) so selection clicks aren't hijacked
  (S6). Live-verified: hover produces a `ve-hwin` tooltip; 147/147 pills + 142/143 cards carry the hover data.
* #11 — Custom-ability uses-per-day and custom-item charges can be set to "Ability Modifier" mode (any of
  the six, floored at 1), computed live so they follow score/level changes and clamp current; fixed-number
  resources untouched (migration-safe) (S5). Live: CHA-mode ability → 3 uses = live CHA mod, follows score.
* #12 — Lunaria carry capacity is **320** (×2), not 640. ROOT: Circle of the Zodiac form features registered
  permanent enabled `namedModifiers` ("From Aurochs" carry, "From Octopus" swim) that persisted while NOT
  transformed; now gated to the active form, with a migration that strips stale form modifiers on load (S3).
  Live-verified: carry 320; stale Aurochs/Octopus form mods gone.
* #13 — Magician (Circle of the Zodiac) Arcana/Nature bonus = live Wisdom modifier (min +1) on top of an
  **Intelligence** check. S3 made the Magician bonus a live `skillBonus`/`abilityMod:"wis"`/`minValue:1`; the
  orchestrator then caught a residual: Lunaria's save carried 4 **orphaned** "Forest Sage" `abilitySwap`
  namedModifiers (sourceFeatureId of a respecced-away feature) that flipped the check INT→WIS, double-counting
  WIS (Arcana 10/Nature 14). Fixed generally: `_migrateOrphanedFeatureModifiers()` drops namedModifiers whose
  `sourceFeatureId` matches no current feature **and** that carry no `sourceType` (preserving managed
  `customAbility`/`classFeature`/`feat` modifiers like Pan's Apostle) (S3 follow-up). Live-verified on merged
  build: Arcana 4, Nature 8, breakdown ability = INT + Feature Bonus (+5 = live wisMod); WIS +2 ⇒ Arcana 5 /
  Nature 9; legit modifiers preserved; carry still 320.
* #14 — Gem Empowerment / item upgrades can be applied WITHOUT meeting requirements: per-gem "Already
  empowered" force button (confirm, no roll/skill/destruction) and a "Bypass cost & prerequisites" override
  in the upgrade picker (applies at costPaid 0) (S4). Live-verified via real clicks.
* #15 — Custom-item creation offers applying any item upgrade + gem empowerment (type-filtered upgrade
  checkboxes + gemstone select) wired through the create form (S4). Live-verified: created item carries the
  upgrade (costPaid 0) + socketed gem.
* #16 — Add-Form (Known Forms) picker rebuilt with spell-picker-style UX: per-row statblock hover anchor,
  CR/type/size/AC/HP/speed/abilities/traits info line, visible source tag, search box, dup/cap-aware Learn
  (S3). Live: rich picker (107 cards) wired on merged build.

### Round 24 (Illrigger/Hochling — real character `vaa` = Hochling Illrigger 15 Hellspeaker) — COMPLETE

### Round 24 (Illrigger/Hochling — real character `vaa` = Hochling Illrigger 15 Hellspeaker) — COMPLETE

**8 of these were REPEATS of Round 23** that recurred because R23 fixes were **false greens**: they
verified state/logic flags (`isToggle:false`, `activatable:true`, "function exists") instead of the
**rendered, interactive UI the user actually touches**. Cured by re-diagnosing every repeat in the
live DOM (both brews loaded, real `vaa.json`), decomposing into 7 single-owner sessions, and — the
non-negotiable standard this round — **independently re-verifying every fix by driving the real
rendered UI** (the `.charsheet__combat-action-item` Abilities list, real hover windows, the real
boon Invoke/End toggle + senses display, the live Red Cant prompt, the rendered Features-tab card),
never state flags or function existence. Integrated foundation-first; full gate green (eslint 0 /
stylelint 0 / jest charactersheet **289 suites · 10,797 tests**).

* #1 — Purge Toxins now surfaces in the Abilities list as an ability. ROOT: `renderCombatActions`
  only honored `FEATURE_CLASSIFICATION_OVERRIDES === "combat"|"reaction"` and a hardcoded
  `combatKeywords` list — it ignored `"ability"`-classified features and `_getActivatableAbilityForFeature`.
  Fix: additive inclusion branch keyed on the genuine ability classification (S1). Live: present.
* #2 — Healing Hands + War God's Blessing surface and hover robustly (all 10 surfaced abilities now
  carry a working inline-entries hover anchor, not the old fragile keyword path) (S1). Live-verified.
* #3 — Guided Strike is an ability: surfaces in the list (S1), and using it prompts **which weapon
  attack** (one-shot +10, consumed only on a real roll); right-clicking a weapon attack offers it
  (S2). Live: both the Use button and the right-click context path drive the real roll.
* #4 — Forked Tongue surfaces as an ability (same surfacing fix) (S1). Live: present + hovers.
* #9 — Red Cant now hooks the d20 roll pipeline: a CHA roll whose die is < 10 raises a real
  prompt ("Expend a seal to treat it as a 10?") that floors the roll and spends a seal (S3).
  Live-verified: natural 7 → prompt → "Expend a seal → 10" → seals 3→2.
* #10 — Slippery Ploy now actually places a seal (was a no-placement seal-spend); the combat-tab
  modal prompts for the attacker and routes through the real `placeSeal` path with `opts.target`
  plumbed through (S3). Live-verified: placement created on the chosen target.
* #11 — Intransigent clearly signifies the extend-to-allies option: titled "Extend charmed immunity
  to chosen allies" panel, labelled stepper, live effect summary, header badge (S6). Orchestrator
  follow-up: re-themed the panel from a hardcoded light box to the dark `--cs-*` tokens so it reads
  as an elevated dark surface consistent with the sheet. Live-verified.
* #12 — Hellsight: ending it removes the truesight **in the rendered senses display**. The state
  toggle already worked (0→60→0); the fix refreshes the senses display in the boon-toggle handler
  (S3). Live-verified by clicking the real Invoke → End control: display gains then loses Truesight.
* #13 — Illrigger conditions resolve to Thelemar variants. ROOT: `CONDITION_EFFECTS` lacked `_tgtt`
  variants for `invisible` and `prone` (the others already existed; exhaustion correctly stays with
  the dedicated level-penalty system). Added `invisible_tgtt` + `prone_tgtt` mirrored from the brew
  (S5). Live-verified: Veil of Lies self-applies the TGTT Invisible (extra "Hidden to sight" note),
  Telekinetic Seal's prone resolves to TGTT.
* #14 — Infernal Conduit / Interdiction / Combat Masteries panels rebuilt on the dark `--cs-*`
  tokens: readable status strips, uppercase section headers, carded rows, dark-themed form controls,
  restyled seal place/move modals (S7). Live-verified by screenshots on the dark sheet.
* #15 — Guided Strike and War God's Blessing share one **Divine Manifestation** pool (max 1, short
  rest), mirroring the Invoke Hell shared-pool pattern; legacy per-option pools are migrated/folded
  (S2). Live-verified: one shared pool, decrements once across either ability.
* #16 — Hellspeaker's Invoke Hell options (Honey-Sweet Blades, Turncoat) now surface as features
  and actions and draw from one shared Invoke Hell pool. ROOT: `getLevelFeatures` expanded
  `refSubclassFeature` only one level deep and dropped child options of a name-colliding wrapper —
  fixed with multi-level, cycle-guarded recursion (S4). Uses are source-aware: TGTT-IllR = 2 base
  **+1 at level 11 = 3 at L15** (user-confirmed data-correct; the "two" in the data is the option
  count, not the use cap). Live-verified: options usable, pool max 3.

### Round 23 (Illrigger/Hochling — real character `vaa` = Hochling Illrigger 15 Hellspeaker) — COMPLETE

Repeat bugs from Rounds 20–22 that recurred because prior fixes were **false greens** (synthetic
Jest passed; the LIVE rendered DOM on the real character failed). Cured this round by (a) loading
BOTH `TravelersGuidetoThelemar.json` + `IllriggerRevised` (the TGTT `_meta.dependencies` second
brew the e2e harness never loaded) and (b) verifying every fix in the live DOM against the real
`vaa.json` — not just Jest. Fixed across three clusters (S-A foundation, S-B modifiers/conditions,
S-C interdiction), integrated foundation-first; full gate green (eslint 0 / stylelint 0 / jest
charactersheet 287 suites · 10,758 tests) and all 17 live-verified on vaa.

* #1 — QuickBuild now offers the weapon-mastery picker for Illrigger. `_getWeaponMasteryCountAtLevel`
  delegates to `CharacterSheetClassUtils.getWeaponMasteryCountAtLevel` (classFeature fallback).
  LIVE (TGTT-IllR class): 0 → 2.
* #2 — Phantom +1 to WIS/CHA gone. `_recalculateCustomModifiers` no longer adds the value:1 presence
  sentinel of advantage/disadvantage-encoded modtypes as a flat bonus. LIVE: WIS check −1, CHA check 5.
* #3 — Purge Toxins classified as an ability (FEATURE_CLASSIFICATION_OVERRIDES), not a toggle.
  LIVE: `isToggle:false`, absent from ACTIVE_STATE_TYPES.
* #4 — All classified abilities hoverable. `_getFeatureHoverLink` falls back to `feature.entries`.
  LIVE: Healing Hands / War God's Blessing / Guided Strike render inline-entries hovers; none "Failed to load".
* #5 — Guided Strike is an ability; Use prompts which weapon attack (one-shot +10), consumes only on a
  real roll; right-click weapon-attack offers it. (`_pUseGuidedStrike*` present + live-verified.)
* #6 — Overview and Combat resources match via shared `getGenericPoolResources()`; stale "<X> Improvement"
  rider rows migrated away. LIVE: both surfaces == ["Invoke Hell"].
* #7 — Forked Tongue is an ability with entries (backfilled via #13); hovers.
* #8 — Let's Make a Deal surfaces as an ability (granted by #13).
* #9 — Moloch's Interdiction free boons (Red Cant, Slippery Ploy) carry `source`, hover, and a seal-spend
  Use ("Expend a seal", gated on seals>0). LIVE: both present with activation + canApply.
* #10 — Terrorizing Force: long-rest damage-type re-choice added (rest dialog); roll prints the rider's own
  damage type. #12 — Hellish Avenger likewise. `_rollDamage` splits differently-typed riders into typed extras.
* #11 — Intransigent: charmed-immunity mechanics (conscious-gated, S-B) + a numeric ally-count chooser in the
  feature card (S-A) that extends the immunity to chosen creatures. LIVE: input → summary updates, value persists.
* #13 — Top-level Hellspeaker subclassFeatures (Moloch's Interdiction L7, Intransigent L11, Let's Make a
  Deal L11, Quid Pro Quo L15) now granted + entries-backfilled on load; reconcile persists. Generic across
  classes (TGTT `_copy` subclass whose subclassSource ≠ character subclass source). LIVE: 52 → 56 features.
* #14 — Quid Pro Quo is an ability surfaced with "Save DC 18 (= Interdict DC)". LIVE: quidProQuoDc == interdictDc == 18.
* #15 — Hellsight truesight removable: the boon is a `sense` state effect (truesight 60) added/removed by
  toggle; stale baked base sense migrated away. LIVE: 0 → 60 → 0.
* #16 — Illrigger self-applied conditions resolve to Thelemar `_tgtt` variants via `_resolveConditionEffects`
  (gated on TGTT class/subclass source). LIVE: frightened/poisoned resolve `_tgtt` effects.
* #17 — Interdiction / Infernal Conduit / Combat Masteries panels restyled on `--cs-*` design tokens
  (readable on the dark sheet; carded rows, section headers, accent strips).

### Round 22 (Illrigger/Hochling real-character regressions — language pickers, ability surfacing, Hellspeaker/Moloch, Terrorizing Force) — COMPLETE

All 11 reported bugs fixed on the **real Hochling Illrigger L10 (Hellspeaker)** character and **verified in the live rendered DOM** (Playwright against a local server loading the actual character), not headless state-probes only — the recurring cause of prior-round false-greens. Single commit `c945b8c6`. Gate GREEN: **282 suites / 10,706 charactersheet jest + eslint clean**; `node --check` clean.

* **(#1) Custom class-feature / Forked Tongue / custom-background language pickers must match the race/background picker — FIXED.** `_renderClassFeatureLanguageSelection` and `_renderForkedTongueLanguageSelection` used plain dropdowns; the Custom-Background creator used fixed `lang1/lang2/extra` selects. All now reuse the race-style `_renderLanguageCheckboxGroup` pill picker (search + source filter + live counter + max-cap; Mictlanian excluded for Forked Tongue). The Custom-Background creator was reworked to tool **chips** (add-dropdown + removable chips) plus a pill language picker that **share one "choose 2 total" budget** (adding a tool lowers the language max; the tool-add disables at the cap; removing frees it). Browser-verified end-to-end.
* **(#2) Quick-build didn't level-gate interdict boons — FIXED.** `_renderStandardOptFeature` now evaluates `checkPrerequisites` with build-level context (mirrors level-up); higher-level boons greyed with a "Level N Illrigger" badge. Verified L13/L18 disabled, L7 enabled at build L10.
* **(#3) Forked Tongue / Moloch's Blessing still showed "+1" instead of advantage — FIXED.** Roll math was already correct (R21); the **modifiers window** read a non-existent `mod.advantage` field. `renderModifiersList` now parses advantage/disadvantage from the `modType` string and shows "Advantage". Browser-verified on the real char.
* **(#4) Active-states panel still listed abilities; Healing Hands Use did nothing — FIXED.** One generic `isHiddenFromGenericAbilitySurfaces` filter applied across **all** surfaces (resources panel, combat actions, combat resources, combat states, overview active states, features-tab Use). Healing Hands Use rolls 4d4, logs, decrements, and offers apply-to-self. Baleful Interdict / Forked Tongue Improvement appear nowhere as a resource/ability/state. Verified live.
* **(#5) Charm Enemy shown in the Interdiction panel but not usable there — FIXED.** Panel Use button prompts a target, decrements the use, shows the DC-17 save toast. Verified live.
* **(#6) Veil of Lies had no Use button in the Interdiction panel — FIXED.** Durational boons now show Invoke/End in the panel (spend a seal → Invisible on → button flips to End → End removes it), routed through `_pUseFeatureAbility`. Verified live.
* **(#7) Hellish Avenger specialty not implemented — FIXED.** Now pushes a once-per-turn `weaponDamageRiders` entry (1d8 fire, 2d8 @ L11), rendered as a toggle and rolled (crit-doubled) into the next weapon damage roll.
* **(#8) Moloch's Interdiction didn't add the free boons — FIXED (reconciled with the R21 budget contract).** `getMolochInterdictionBoons()` resolves the level-gated free boons (Red Cant @7, Slippery Ploy @13, Incontrovertible @18) as `_molochGranted` `ItdBoon`-likes; effects apply **once** via `_applyMolochInterdictionBoons`. They are kept **out** of `getInterdictBoons()` (so the known-boon budget + R21 Hellspeaker tests hold and effects aren't double-applied); `renderCombatInterdiction` unions them into the displayed list (deduped) with a "Moloch's Interdiction" badge + effect summary. Browser-verified: Red Cant renders with "Roll floor 10" while the budget list stays `[Soul Eater, Veil of Lies]`.
* **(#9) Terrorizing Force not implemented — FIXED.** Illrigger L11: an **every-hit** weapon damage rider (`perTurn:false`) of a **chosen** type (cold/fire/necrotic/poison), 1d8 → 2d8 at L17, re-choosable on a long rest via a per-rider `<select>`. Browser-verified the selector updates the rider live and it stays enabled on every hit.
* **(#10) Intransigent charmed-immunity needed to signal it can extend to allies — FIXED.** Feature summary now states "You + chosen creatures within 10 ft are immune to charmed."
* **(#11) Superior Interdict did nothing when used — FIXED.** Panel footer shows the resistance-ignore note + a working "Regain a seal (bonus action)" button (1/long rest, only when seals = 0). Verified 0→1, repeat blocked, resets on long rest.

### Round 21 (Illrigger/Hochling regressions on a REAL character — abilities surfacing, masteries, boons, Hellspeaker, interdict) — COMPLETE

Five parallel sessions, merged **foundation-first** into `character-sheet-wip` (S-CLASS → S-INTERDICT → S-MASTERY → S-HELL → S-BOONS). **Critical lesson:** most of these were Round-20 *false-greens* — fixes that passed synthetic Jest but failed against the actual attached Hochling Illrigger L10 (Hellspeaker) character. The calc layer was already correct (`interdictDc=17` incl. prof, `soulEaterTempHp=10`, masteries persisted, `infernalConduitDice=5d10`); the real gaps were **surfacing / routing / application at the render boundary**, which synthetic tests never exercised. Every fix this round was validated against the real character via a committed fixture (`test/jest/charactersheet/fixtures/r21-hochling-illrigger-l10.json`) and a final **cross-cluster** check on the fully-integrated tree. Final gate GREEN: **281 suites / 10,677 jest tests + eslint clean** on all 7 changed JS files; `node --check` clean.

* **(#1) Healing Hands appeared as BOTH an ability and an active state; the ability did nothing but consume the resource and its hover showed the race — FIXED** _(S-CLASS, `df5c069b`)._ New `isActivatableAbilityEntry(af)` predicate; limited-use abilities are dropped from the active-states "Available to Activate" panel and surface only in the abilities area with a working Use button routed to the canonical activation pipeline (`_pUseFeatureAbility` → `_activateFeatureState`). `_getFeatureHoverLink` now inline-hovers the ability's own entries, not the race.
* **(#2) Guided Strike shown as an active state with awful UX — FIXED** _(S-CLASS, `df5c069b`)._ Now a features-area ability with a working Use (routes to F's `_pUseGuidedStrike`); removed from the active-states panel.
* **(#3) Baleful Interdict and Forked Tongue shown as active states — FIXED** _(S-CLASS, `df5c069b`)._ Both classify as limited abilities and surface only in the abilities area.
* **(#4) Interdiction save DC didn't reflect proficiency immediately — FIXED** _(S-INTERDICT, `c38bc73e`)._ Not a formula bug (DC is live `8 + prof + CHA = 17`); the Edit-Ability-Scores modal `cbClose` never re-rendered the Features summary or combat interdict panel. Added display-only `_features.render()` + `renderCombatInterdiction()`/`renderCombatConduit()` refreshes.
* **(#5) Lies combat-mastery options ignored equipped weapons — FIXED** _(S-MASTERY, `17eb4a68`)._ The Lies weapon picker built options from `getAttacks()` only (just "Unarmed Strike" for the real char); now merges all equipped melee weapons (deduped).
* **(#6 + #9) Weapon masteries only appeared after edit+save then vanished; the separate combat-mastery area was empty — FIXED** _(S-MASTERY, `17eb4a68`)._ Root cause: `charactersheet.html` declared `id="charsheet-combat-masteries"` **twice**, so `getElementById` collided — `renderCombatMasteries()` overwrote the weapon-mastery badges and its own section never populated. Renamed the section container to `charsheet-combat-masteries-panel`.
* **(#7) Charm Enemy applied the charmed condition to YOU — FIXED** _(S-INTERDICT, `c38bc73e`)._ `_applyCombatActionEffects` ignored the parsed `self:false`, charming the caster. Now gates `addCondition` on `cond.self !== false`; Charm Enemy surfaces in the Combat→Interdiction area as a tracked DC-17 target effect with use tracking.
* **(#8) Interdict boons still not wired (raised and ignored multiple times) — FIXED** _(S-BOONS, `feb91e71`)._ Per-boon calc fields were computed but never surfaced/applied. Added `INTERDICT_BOON_ACTIVATIONS` (e.g. Soul Eater → temp HP = illrigger level) with an Apply button + descriptive effect labels in the features tab and Combat→Interdiction panel. Durational boons (Veil of Lies etc.) apply via the retained named-toggle machinery, invoked from the new abilities-area path.
* **(#10) Boons offered as feat options in level-up/quick-build — FIXED** _(S-BOONS, `feb91e71`)._ Unified L19 epic-boon gating via shared `CharacterSheetClassUtils.isEpicBoonLevel(source, classLevel)` used by both quickbuild + level-up; both feat pickers filter `ItdBoon` via `isInterdictBoonEntry`. (Real symptom was quickbuild's source-blind L19 Epic-Boon slot.)
* **(#11) Extra Attack / number of attacks not shown anywhere — FIXED** _(S-MASTERY, `17eb4a68`)._ New generic `calculations.attackCount` (max of class extra-attack progressions / multiclass) surfaced as a "⚔️ N attacks per Attack action" banner atop the Weapons & Attacks section.
* **(#12) Moloch's Interdiction not implemented — FIXED** _(S-HELL, `3568ce00`)._ New `MOLOCH_INTERDICTION_BOONS` + `_applyMolochInterdictionBoons` auto-grant level-gated free boons (Red Cant @7, Slippery Ploy @13, Incontrovertible @18) applying their effects WITHOUT consuming the interdict-boon budget; surfaced on the feature card.
* **(#13) Infernal Conduit rolled a d20 — FIXED** _(S-HELL, `3568ce00`)._ Same `showDiceResult`-default class as R20 seal burn: the conduit spend handler now passes an explicit `subtitle: res.dice` and animates the real NdN dice (5d10), not the hardcoded "1d20".
* **(#14) Some interdict boons appeared as active states — FIXED** _(S-CLASS, `df5c069b`)._ `ItdBoon` features are filtered out of the "Available to Activate" panel via `isInterdictBoonEntry`; they surface as invokable abilities whose Use **spends a seal** and turns on the underlying named-toggle buff (so curated +2 AC / invisible / truesight effects are preserved). A running boon still shows under "Currently Active".
* **(#15) Moloch's Blessing & Improved Forked Tongue gave +1 to skills instead of advantage — FIXED** _(S-HELL, `3568ce00`)._ Advantage modifiers encode the effect in the `modType` string (`check:cha:advantage`) and carry `value:1` as a presence sentinel that `aggregateModifiers` leaked as +1. New `_advFromType` provenance flag zeroes the value only when advantage came from the modType string, so custom abilities with a real numeric `value` are untouched; conditional gating preserved.
* **(#16) Improved Forked Tongue appeared as an active state — FIXED** _(S-CLASS, `df5c069b`)._ Classifies as a limited ability (same predicate as #1–#3).
* **(#17) Blood Price not implemented — FIXED** _(S-HELL, `3568ce00`)._ New `hasBloodPrice()`/`applyBloodPrice(dieType)` (spends a Hit Die without healing, reuses the existing hitDice pool) surfaced as a post-save prompt at the end of `_rollSavingThrow` (re-displays the save with the added value).

**Integration note (Round 21 batch):** S-CLASS established the abilities-area vs active-states-panel boundary (`isActivatableAbilityEntry` / `isInterdictBoonEntry`) the other sessions respect. The only merge conflict was an adjacent-insertion in `charactersheet-state.js` (S-HELL's `MOLOCH_INTERDICTION_BOONS`/`_applyMolochInterdictionBoons` next to S-BOONS' `hasInterdictBoonActivation`/`applyInterdictBoonActivation`) — resolved keep-both. A duplicate real-character fixture (S-CLASS + S-HELL committed the same JSON under different names) was deduped to one. Cross-cluster verification on the integrated tree: abilities area = [Healing Hands, Guided Strike, Baleful Interdict, Forked Tongue, Charm Enemy, War God's Blessing, Veil of Lies, Forked Tongue Improvement]; active-states panel = [Purge Toxins] only; attackCount=2, interdictDc=17, Infernal Conduit=5d10, Moloch boons=[Red Cant], Soul Eater activation wired.

### Round 20 (Illrigger/Hochling follow-ups — feature classification, level-up pickers, seals, languages, DCs) — COMPLETE

Six parallel sessions, merged **foundation-first** into `character-sheet-wip` (F → S1 → S2 → S3 → S5 → S4) with **zero merge conflicts**. Most of these were regressions/incompleteness from Round 18/19 work that didn't hold up end-to-end. Final gate GREEN: **276 suites / 10,601 jest tests + eslint clean** on all 9 changed files; `node --check` clean.

* **(#1) Healing Hands (Hochling) does nothing — FIXED** _(F, `cad9df93`)._ New `_pUseHealingHands` rolls PB×d4 (pure `calculateHealingHandsHealing()`) and offers an apply-to-self toast that adds the rolled HP; consumes 1/long-rest. No longer a dead resource.
* **(#2) Background language picker should match the race picker — FIXED** _(S1, `dc534834`)._ `_renderBackgroundLanguages` rewritten to call the shared `_renderLanguageCheckboxGroup` (identical UI/behaviour to the race picker); removed the dead `_updateLanguageDropdownOptions`; saved data shape preserved.
* **(#3) Forked Tongue does nothing from the sheet; Infernal is not a TGTT language — FIXED** _(S1 `dc534834` + F `cad9df93`)._ The L1 grant + all swap guards changed **Infernal → Mictlanian**. S1 added `openForkedTongueLanguageSwapModal()` (TGTT-only candidates, once-per-long-rest). F classifies Forked Tongue as a clickable **ability** and routes the Use click to `_pOpenForkedTongueSwap`, which opens the swap UI via the shared `_buildForkedTongueLanguageSwapSection`.
* **(#4) Divine Manifestation wrongly shown as an active state — FIXED** _(F, `cad9df93`)._ `FEATURE_CLASSIFICATION_OVERRIDES` maps "divine manifestation" → passive and `_isResourceSystemFeature` suppresses the wrapper as a resource; only its chosen child surfaces.
* **(#5) Active-state vs ability vs resource classification wrong — FIXED** _(F, `cad9df93`)._ New "ability" override branch in `detectActivatableFeature` + a generic `consumes` rule (non-Stamina option → ability linked to a named pool) + a generic `_raceManifestation` child rule + tolerance for entries-only features (`_featureTextFromEntries`). On a Hochling Illrigger: Healing Hands / Guided Strike / Baleful Interdict / Forked Tongue now classify as hoverable abilities, Divine Manifestation as passive.
* **(#6) Guided Strike does nothing when activated — FIXED** _(F, `cad9df93`)._ `_pUseGuidedStrike` applies +10 (`buildGuidedStrikeApplication`) to the most-recent attack/spell-attack in roll history, consumes 1/short-rest, and toasts a no-op hint if no attack has been rolled yet.
* **(#7) Hochling Divine Manifestations need more options — FIXED** _(S2, `cc78a3f4`)._ All 16 Cleric domains + Aasimar implemented in `getRaceManifestationFeatures`; each chosen option synthesises a child feature (`_raceManifestation`, `uses`, real Cleric CD entries when the subclass-feature catalog is loaded) that F's generic classification picks up for free. Save-requiring options carry `_manifestationRequiresSave`/`_manifestationSaveAbility`/`_manifestationSaveDc` (8 + prof + chosen Divine Spark ability). Two-tier domains (L1 + L6 CD): trickery, war, knowledge, madness, darkness.
* **(#8) Forked Tongue long-rest swap limited to TGTT languages — FIXED** _(S1, `dc534834`)._ New `_getForkedTongueReplacementCandidates()` sources TGTT-only languages (`page._languagesData` filtered `source === "TGTT"`, with a hardcoded 19-language fallback, excluding known); `_buildForkedTongueLanguageSwapSection` uses it (generic `STANDARD_LANGUAGES` removed).
* **(#9) Interdict boons greyed out at level-up — FIXED** _(S3, `4945d79e`)._ Root cause: eligibility was built against the **pre-increment** level (class level not committed until `_applyLevelUp`), so L2 boon prereqs failed while leveling 1→2. Threaded a post-increment `levelContext` into `_renderStandardOptionalFeaturesLevelUp` so prereqs evaluate at the level being gained.
* **(#10) Seal place/move UX (bare name prompt; no existing-creature options) — FIXED** _(S4, `c1f272a6`)._ Replaced the bare `pGetUserString` with explained `UiUtil.pGetShowModal` flows (`_pPlaceSealFromPanel`/`_pMoveSealFromPanel`) that offer existing interdicted creatures as one-click destinations plus a new-name field (move excludes the source placement).
* **(#11) Burning a seal rolled a d20 — FIXED** _(S4, `c1f272a6`)._ Root cause: the burn damage total was always correct, but `showDiceResult` defaults its breakdown line to a hardcoded "1d20 (X)" when no `subtitle` is passed. The burn handler now passes an explicit subtitle (seal dice + type) and animates via `pAnimateDamageDice`.
* **(#12) Illrigger L2 doesn't grant weapon mastery at level-up — FIXED** _(S3, `4945d79e`)._ New `_renderWeaponMasteryLevelUp` (the builder/quickbuild already rendered it; level-up had nothing), with `weaponMasteryGain` detection, accordion/summary wiring, finish validation and persistence via `setWeaponMasteries`. New helpers in `charactersheet-class-utils.js`.
* **(#13) Hochling cantrips have no spell save DC — FIXED** _(S2, `cc78a3f4`)._ Racial cantrips now render their save DC and attack bonus from the chosen casting ability (`_renderInnateSpellItem`, honouring the per-spell `spellcastingAbility` override).
* **(#14) Interdict DC missing from the overview DCs — FIXED** _(S4, `c1f272a6`)._ `_renderCalculatedStats` now renders an Interdict DC row (gated on `calculations.interdictDc`).
* **(#15) Illrigger specialties not all implemented (e.g. Dark Resilience) — FIXED** _(S5, `8e368dba`)._ Root cause: the live level-up wizard's `_applyLevelUp` mutated the class level directly and never called `applyClassFeatureEffects()`, so registry-passive specialty effects only surfaced after a reload. Added the apply call at the `_applyLevelUp` tail + `getFeatureEffectSummary` badges so calc-only specialties show their derived effect.
* **(#16) Illrigger interdict boons not surfaced (e.g. Soul Eater) — FIXED** _(S5, `8e368dba`)._ Per-boon calc fields were computed but read by nothing in render. Added `INTERDICT_BOON_SUMMARIES`/`ILLRIGGER_SPECIALTY_SUMMARIES` static maps + `getFeatureEffectSummary` and a derived-effect badge/"Effect" body row in `_renderFeature`.
* **(#17) Invoke Hell wrongly a resource/active state — FIXED** _(F, `cad9df93`)._ "invoke hell" classified passive; the chosen options carry the uses via a single shared short-rest pool (`ensureInvokeHellPool`, sized to `invokeHellUses`); option features auto-classify as abilities drawing on that pool (`state.useResourceCharge("Invoke Hell", 1)`).
* **(#18) Moloch's Blessing skill choice triggered at the wrong level — FIXED** _(S3, `4945d79e`)._ `_processFeatSpellChoices()` now runs at the `_applyLevelUp` tail (single-class + multiclass) so the choice appears in the level-up/quickbuild menu when the feature is gained, not a level later.
* **(#19) Charm Enemy had its own DC — FIXED** _(S4, `c1f272a6`)._ Removed the duplicate Charm Enemy DC row; it uses the Interdict DC like the rest of the class.

**Integration note (Round 20 batch):** Foundation session F established the generic classification/activation framework (ability vs passive vs resource, the `consumes`-pool rule, and the `_raceManifestation` child rule) that the other five sessions plug into for free. Anticipated seams resolved cleanly: the `_applyLevelUp` tail (S3 `_processFeatSpellChoices()` + S5 `applyClassFeatureEffects()`) auto-merged keep-both with a coherent order (record level → apply class-feature effects → recalc HP → process feat/spell choices); `charactersheet-levelup.js` (S1 comments-only, S3 pickers, S5 tail), `charactersheet-features.js` (S4 DC rows, S5 effect badges), and `charactersheet-class-utils.js` (S2 manifestations, S3 weapon-mastery helpers) all auto-merged as disjoint regions. Forked Tongue's in-sheet click (F) reuses S1's now-TGTT-only swap builder, so the language fix applies through the wired path.

### Round 18 (Illrigger homebrew deep-dive + Bag-of-Holding display) — COMPLETE

Context discovered during scoping: the TGTT Illrigger class is a `_copy` of the external `IllriggerRevised` brew (MCDM "The Illrigger Revised", listed in `homebrew/index.json` `toImport`). At runtime the `_copy`/`_mod` resolves (via `DataUtil.class.pMergeCopy`) and exposes `optionalfeatureProgression` (`ItdBoon` × 34, `IllMastery` × 6), the appended Weapon Mastery + Specialties (× 17) class features, and the 5 Diabolic-Contract subclasses' features. **The data is present** — the gaps are character-sheet *logic*: the existing Illrigger calcs are hardcoded by class name in `charactersheet-state.js` (passive numbers only — DC, seals, dice), so the option-pool **effects**, the **picker wiring** for those featureTypes, the **seal/Interdict resource UI**, dynamic languages, race choices, subclass rendering, and Infernal Conduit are unimplemented. Full mechanical wiring requested → split across two rounds.

**This batch (4 parallel sessions + orchestrator-fixed #1):**

* **(#1) Bag-of-Holding carry row shows when no bag equipped — FIXED** (orchestrator, `409cf996`). Root cause: `.charsheet__carry-bar-mini { display: flex }` outranks the user-agent `[hidden]` rule on specificity, so the overview mini Bag-of-Holding row (`#charsheet-carry-bag-row`) stayed visible even when the render logic set `hidden = true` (`hasExtradimensional` false). Re-asserted `display: none` at matching specificity via `.charsheet__carry-bar-mini[hidden]`. (Inventory `.charsheet__carrying-bag` only sets `margin-top`, so its `hidden` already worked.)
* **(#2) Illrigger Weapon Masteries not implemented — FIXED** _(S1 Foundation, merged `031ffcea`)._ Illrigger L2 calc block now sets `hasWeaponMastery`/`weaponMasteryCount = 2`, so the existing 2024 weapon-mastery engine + picker surface for Illrigger.
* **(#3) Forked Tongue (dynamic languages + Linguistics) — FIXED** _(S3, merged `5915b33c` model+rest, `96d3c465` conditional-modifier surfacing, picker merge `r18-forked-tongue`)._ L1 auto-grants Infernal + a swappable spoken-language pool (2, → 3 at L9), long-rest one-for-one swap (mirrors Hunter's-Prey/Primal-Focus), languages mirror into `_data.languages` so Linguistics auto-counts. L9 Insight advantage surfaces as a gated per-roll conditional. **Builder L1 + level-up L9 language pickers now implemented** (shared `getForkedTongueSwappableGrant` helper does name+level-crossing detection since the base feature lives in the external `IllriggerRevised` brew), so a freshly-built Illrigger picks its swappable languages at creation and gains +1 at L9.
* **(#4) Baleful Interdict not implemented (seal management/burning UI, weapon-attack "place seal" popup, shows 1 use but min is 3) — FIXED** _(S2, merged `a2b4d4b4`)._ Adds the seal resource (min 3) + DC view + combat-tab interdiction management UI + rest recharge.
* **(#5) Interdict Boons not choosable at level-up to L2 — FIXED** _(S1, merged `031ffcea`)._ The generic `getOptionalFeatureGains()` already resolves the merged `ItdBoon` `optionalfeatureProgression`; verified the builder/levelup/quickbuild picker now surfaces it (no code change needed beyond S1's tests).
* **(#6) Combat Masteries (Bravado etc.) don't work / don't affect the sheet — FIXED** _(selection: S1 R18 `031ffcea`; effects: R19-S1 merged `cf0f7f6f`)._ `IllMastery` × 6 selectable via the generic option pool, and per-mastery effects now wired: **Bravado** unarmored AC = 10+DEX+CHA (shield-allowed) via the Unarmored-Defense AC path + `getAcBreakdown`; **Lies** chosen melee weapon type uses CHA for atk/dmg, composed into `getWeaponAbilityMod` via MAX with Bladesong (never additive double); **Inexorable** +1/hostile within 5 ft (cap +5) as a live enabled `save:all` named modifier; **Unfettered** surfaces Interdict 30→60 ft & Conduit touch→30 ft ranges; **Brutal/Lissome** are narrative (calc flag + info note). Detection via `has<Name>Mastery` calc flags. New `CharacterSheetIllriggerMasteries.test.js`.
* **(#7) Interdict Boons don't affect the sheet — FIXED** _(framework/DC/management: S2 R18 `a2b4d4b4`; per-boon effects: R19-S2 merged `742eea37`)._ Choosing + management + DC view in place, and all 34 `ItdBoon` options now have per-boon mechanical derivation (`INTERDICT_BOON_FIELDS`, keyed by normalized name): 27 passive calc flags/numbers (damage, save DC, range, bonus, temp-HP, seal cost), 4 live toggles via `ACTIVE_STATE_TYPES` (Hellish Frenzy, Shadow Shroud, Veil of Lies, Hellsight), 1 seal-burn integration (Axiomatic Seals' +CHA seal damage via `burnSeals`), 1 registry reroll (Hell's Assassin, gated conditional), 2 narrative/enemy-side flags. New `CharacterSheetInterdictBoonEffects.test.js` (47 tests).
* **(#8) Hochlings: cantrip choice, Healing Hands, Divine Manifestation broken — FIXED** _(S4, merged `e6780243`)._ **Healing Hands** already curated to 1/long-rest (source-agnostic `_getCuratedFeatureUses`); regression tests added. **Divine Spark** is now data-driven (race-level `additionalSpells`: choose a Cleric cantrip + WIS/INT/CHA) and the chosen casting ability is honored end-to-end (`buildCantripStateObject` → `_applySelectedRacialSpells` → `addCantrip` persists `spellcastingAbility` → `getSpellcastingAbilityForSpell` honors it before any class/global fallback) so the cantrip casts off the chosen ability. **Divine Manifestation** is a new single-select race picker with exactly two working options — War Domain (Guided Strike CD use at L1+ and War God's Blessing at L6+) or Aasimar Celestial Revelation transformation (L3+, surfaces as an activatable state); selection persists (`raceManifestationChoice`), re-applies level-aware/idempotently via `applyRaceManifestation` hooked into `updateRacialFeatures`. New `CharacterSheetHochling.test.js` (21 tests).
* **(#9) Hellspeaker features (Moloch's Blessing, Charm Enemy, higher-level) not implemented — FIXED** _(R19-S4, merged `51690fa2`)._ The Moloch subclass is wired end-to-end: calc `case "Hellspeaker"` derives `charmEnemyDc`/`charmEnemyUses` (= max(1, CHA mod), L3) and `quidProQuoDc` (L15); **Moloch's Blessing** grants a gated conditional `check:cha:advantage` and +1 swappable language (`getForkedTongueMaxSwappable`); **Intransigent** grants `conditionImmunity: charmed`; limited-use abilities (Charm Enemy / Let's Make a Deal / Quid Pro Quo) use source-checked curated long-rest pools; two gated stat rows (Charm Enemy DC, Quid Pro Quo DC) render in `_renderCalculatedStats`. New `CharacterSheetHellspeaker.test.js` (22 tests).
* **(#10) Not all Illrigger specialties implemented — FIXED** _(selection: S1 R18 `031ffcea`; effects: R19-S3 merged `560d3124`)._ The L3–19 "Specialties" picker pool resolves via the generic option-pool logic, and per-specialty effects are now registered: Dark Resilience (fire resist), Purge Toxins (poison resist + adv vs poisoned), Infernal Constitution (carry capacity ×2), Faceless Mask/Soul Reader/Baleful Presence/Forked Tongue Mastery (conditional skill advantage via a new `skillAdvantage` effect type), plus calc-level handling for Infernal Supremacy (Interdict DC +1), Hellish Avenger (1d8→2d8 @ L11) and Infernal Awareness (blindsight 10→30 ft when taken twice @ L11+). Activatable/narrative specialties classified as no-passive-effect (negative tests guard against spurious modifiers). New `CharacterSheetIllriggerSpecialties.test.js` (17 tests).
* **(#11) Infernal Conduit not implemented — FIXED** _(R19-S1, merged `cf0f7f6f`)._ L6 (+ L11 improvement) now has a full spend/interaction mechanic: a state pool store with lazy seed + `spendInfernalConduitDice(count, effect, {saveResult, roll})` applying SELF HP (Invigorate self-necrotic incl. 0-HP unconscious+stabilized; Devour self-heal; L11-fail exhaustion flag) and returning target numbers for the DM, plus a combat-tab panel and long-rest-only restore. New `CharacterSheetInfernalConduit.test.js`.

**Integration note (Round 18 batch):** S1 → S2 → S3 (model+rest, then builder/levelup picker) → S4 (Hochling) merged into `character-sheet-wip` (foundation-first); gate GREEN (266 suites / 10356 jest tests + eslint clean). A latent bug surfaced during S3 integration — conditional advantage/disadvantage class-feature modifiers (Danger Sense, Bardic, impersonation, grappling, Forked Tongue L9) were stored `enabled:false` and never reached the per-roll opt-in picker — fixed generically in `96d3c465`.

**Integration note (Round 19 effects follow-up):** the 5 deferred items (#6 mastery effects, #7 boon effects ×34, #9 Hellspeaker, #10 specialty effects ×17, #11 Infernal Conduit) were completed by 4 parallel sessions and merged foundation-first **S1 (masteries+conduit `cf0f7f6f`) → S2 (boons `742eea37`) → S3 (specialties `560d3124`) → S4 (Hellspeaker `51690fa2`)**. Three sessions appended to the shared `FeatureEffectRegistry.init()` and the `getFeatureCalculations()`/`_applyFeatureEffect` seams via dedicated disjoint methods, so the only merge conflicts were the trivial adjacent `_register*()` call lines and `#region` insertions in `charactersheet-state.js` (resolved keep-both); S4 used a calc-gated `_aggregateCalculationBasedEffects` pattern to avoid name-collision and auto-merged clean. Final gate GREEN: **271 suites / 10472 jest tests + eslint clean**; net +2032/−8 across 11 files. Round 18 + its follow-up are now fully complete.

### Round 17 (follow-ups to Round 16 — modifier-cap/UX polish, BOH separate bar, casting quick-cast + Feywild) — FIXED

Three parallel sessions, merged foundations-first **SB → SA → SC** into the integration tip; **zero merge conflicts** (the anticipated SA/SB co-edits of `charactersheet-inventory.js` and `css/charactersheet.css` auto-merged — disjoint regions: custom-item modal vs `_updateEncumbrance`, effects/custom-item CSS vs carry-bar CSS). Full repo gate green (eslint + stylelint + `npm run test:unit` → 271 suites / 10283 tests; charactersheet suite 262 / 10245).

* **(#1) Custom-item / custom-ability modifier caps + UX — FIXED** (SA, `15c358d7`). Root cause: the data path never clamped (`_buildCustomItem` → `_parseBonus` preserves any number); the "+1/+2/+3 only / no negatives" limits were purely HTML `min`/`max` attrs + `<select>` option lists. Relaxed/removed the artificial caps on Bonus Attack/Damage, all 6 Bonus Saves, all 6 Ability +/- bonuses, Spell Attack/Save-DC/Concentration/All-Saves/All-Checks, Spell uses (kept `min=1`); converted the `+0/+1/+2/+3` `<select>`s to free-form number inputs (negatives allowed). Kept hard-domain guards: Ability Score **set** stays 1-30 (now enforced at the data layer in `_buildCustomItem`, not just the input attr), crit threshold 1-20, quantity/uses ≥1. Widened the ability-modal size/reach steppers (±5→±10, ±10→±20). UX: new `_decorateSignedBonusInputs` adds a live signed preview (`+25`/`-3`) to legacy bonus inputs; renamed "📈 Bonuses" → "📈 Quick Bonuses" with a muted `--legacy` style + caption pointing to the now-"Recommended"-badged "⚙️ Modifiers & Effects" editor (light touch — both field sets kept, save shape unchanged). New `CharacterSheetCustomItemModifierCaps.test.js` (14).
* **(#2) Bag of Holding — separate carry bar — FIXED** (SB, `5a736fc9`). Root cause/UX gap: the bag folded a flat `externalCapacity` into one blended bar with a violet segment, so it wasn't obvious it was the bag. New `getFillableWeight()` (stowable weight — excludes items already in a weightless container, the containers themselves, and equipped/worn gear so a bag can't mask heavy worn armour). `getCarryingCapacityBreakdown()` now exposes an implicit fill-bag-first split: `bagLoad = min(fillableWeight, bagCapacity)`, `bodyLoad = grossWeight − bagLoad`, `hasExtradimensional`; `pushDragLift` stays `bodyCapacity*2` (Strength-only); `getEncumbranceLevel()` judged on `bodyLoad` (no-bag characters unchanged). Display: TWO distinct bars in both the overview mini-bar and the inventory "Carrying Capacity" panel — physical carry (encumbrance-coloured) + a separate violet 🎒 "Bag of Holding" bar rendered only when a bag is equipped; tooltip describes the split. Removed the old `#charsheet-*-external` blended-segment ids/CSS. Rewrote/extended `CharacterSheetCarryCapacity.test.js` (51).
* **(#3) Casting UX — quick left-click + Feywild under Metamagic — FIXED** (SC, `837a8cf7`, `charactersheet-spells.js`-only). (a) Root cause: left-click Cast called `_castSpell` with no `decision`, so multi-slot spells fell through to the blocking `InputUiUtil.pGetUserEnum` "Choose Slot Level" modal. Left-click (and legacy combat/overview/favourite quick-cast, and the context-menu "⚡ Cast") now pass the auto decision `{autoSlot:true,…}` and auto-pick the base-level slot (cantrips at 0; "No spell slots available!" toast if none); the chained slot→metamagic+upcast modal is reachable **only** from the explicit "Cast with Metamagic" path. (b) Root cause: Feywild Shard had two standalone surfaces (a spell-row button + a context entry) firing the surge independent of metamagic. Removed both; Feywild is now strictly a metamagic sub-option — an opt-in checkbox inside the metamagic picker (only when a shard is attuned and `slotLevel>0`) plus per-metamagic "🌀 {name} + ✨ Feywild Shard" context variants — threading `feywildShard` through `_resolveMetamagicChoice → _castSpell` so `_rollPhbWildMagicSurge()` fires only when a metamagic is applied AND the toggle is on. Surge table/mechanic/toast unchanged. New `CharacterSheetCastingQuickUx.test.js` (13) + updated `CharacterSheetSpellcastingFlow`/`CharacterSheetBladeCantrips`.

### Round 16 (favourites reorder, custom-item/modifier UX, carry, casting/booming-blade) — FIXED

Four parallel sessions, merged foundations-first **S2 → S3 → S1 → S4** into integration tip; full repo gate green (eslint + stylelint + `npm run test:unit` → 269 suites / 10247 tests). The known S2/S4 overlap on `charactersheet-combat.js _rollInitiative` auto-merged cleanly (different functions) and was semantically verified — S2's initiative advantage consumption and S4's channeled-spell machinery coexist.

* **(#1) Manual reorder of favourites — FIXED** (S1, `f3ef0ab1`). Root cause: Overview Favourites tiles rendered from `_data.favorites[]` (array order = display order, already persisted) but had no reorder affordance. Added desktop HTML5 drag via a dedicated drag-handle (gated so action/remove buttons stay clickable), keyboard reorder (focus handle → ↑/↓), and a pure `reorderFavorites(orderedIds)` state helper; new order round-trips through `toJson`/`loadFromJson`. Orphan favourites are pushed to the end. New `CharacterSheetFavouritesReorderDom.test.js` (4) + extended `CharacterSheetFavourites.test.js` (~12).
* **(#2) Modifiers & Effects editor UX — FIXED** (S2, `b80ea663`). Shared `mountEffectsEditor` (used by both item & ability modals): "+ Add Effect" now uses a new `createDefaultEffect()` → value `0` (was `1`); per-row signed preview (`+N` / `-N` / `= N`) via `formatEffectBonus()`, updated live; the "Min" field (`setMinimum`, a Reliable-Talent roll floor) gained a visible "Min roll" label + help text + column legend; advantage control default to Normal locked by a regression test; new `effectHasBehavior()` stops a no-op `+0` default from persisting.
* **(#3) Custom ring can't be equipped — FIXED** (S2, `b80ea663`). Root cause: `canEquip` predicate omitted `type === "ring"` and ignored the new `effects[]` array. Extracted a pure static `CharacterSheetInventory.canEquipItem(item)`; added ring + wand/rod/staff + `effects.some(effectHasBehavior)`. New `CharacterSheetCustomRingEquip.test.js` (8).
* **(#4) Custom item initiative-advantage didn't apply — FIXED** (S2, `b80ea663`). Numeric bonus path already worked; root cause: `_rollInitiative` called the d20 roll with no advantage, dropping pipeline adv/dis (also affected Feral Instinct). Added `getInitiativeRollMode()` (delegates to `getAdvantageState("initiative")`); both `_rollInitiative` handlers now forward `stateAdvantage`/`stateDisadvantage`. New `CharacterSheetInitiativeAdvantage.test.js` (9, incl. a roll-handler spy).
* **(#5) Bag of Holding wrongly affected drag/push/lift — FIXED** (S3, `44d8641a`). Root cause: `getCarryingCapacityBreakdown()` folded extradimensional `externalCapacity` (+500) into `pushDragLift = bodyCapacity*2 + external`, double-counting a benefit already modeled by weightless contents. Now `pushDragLift = bodyCapacity*2` only (Strength-only); breakdown exposes `bodyCapacity` separately; `getEncumbranceLevel()` judged vs body capacity so extradimensional storage can't mask real overload; carry tooltip + both carry bars now itemize body vs a distinct "Extradimensional storage" segment; carry displays read from state helpers instead of recomputing locally. Rewrote/extended `CharacterSheetCarryCapacity.test.js` (39).
* **(#6) Booming/Green-Flame Blade reimplementation — FIXED** (S4, `13e6d294`). Built generic blade-cantrip detection (on-hit-labelled `scalingLevelDice` + secondary + "make a melee attack" entry), fixing the prior bug where Green-Flame rolled literal `{{spellcasting_mod}}` and Booming never rolled its on-hit dice. A per-weapon "✨ Booming/Green-Flame Blade" button is the primary path: rolls the weapon attack then arms a **transient** on-hit rider `{attackId, spellName, dice, damageType}` on the combat instance (never persisted); the next matching weapon damage roll adds it as a separate crit-doubled component and clears it; a fresh attack roll, weapon removal/unequip, or any full combat `render()` discards a stale rider. New additive section `#charsheet-combat-channeled-spell-section` shows the armed rider with an "if the attack hits" indicator + clear button. Casting the cantrip alone rolls only the secondary/movement damage. New `CharacterSheetChannelSpellRider.test.js` + `CharacterSheetBladeCantrips.test.js`.
* **(#7) Casting-menu UX overhaul — FIXED** (S4, `13e6d294`). Replaced the chained blocking modals (slot/upcast → metamagic → variant → target) with a generic cast-options abstraction: `_resolveCastDecision(spell)` produces concrete one-click cast choices surfaced via a right-click (desktop) / long-press (mobile) context menu, while left-click stays the auto/quick path (auto-resolves when unambiguous). `_castSpell` re-validates availability/cost at the real cast level before spending (no stale/double-cast). Apply-to-self is now a non-blocking, bright post-cast toast that applies an already-rolled payload once; rapid back-to-back casts replace rather than stack the toast (`_replacePriorApplyToSelfToast`); self-only spells auto-apply unchanged. (Favourite-spell cast tiles route into this new `_castSpell` path automatically.)

### Round 15 (dice dropdown polish, more themes, Thelemar Dice, preset fixes) — FIXED (commit `7ee091c7`, merged via `33f4836f`)

Single cohesive dice-customization surface (the 🎲 header dropdown), one owner (session R15). No core files touched (`js/render-dice.js` untouched).

* **(#1) Dropdown clips at bottom + doesn't follow on scroll — FIXED.** Root cause: `.charsheet__dice-dropdown` was `position:fixed` with no `max-height`/`overflow-y`, positioned once at open (`positionDropdown()` top = `btnRect.bottom + 8`), so the now-tall dropdown overflowed the viewport and stayed at a stale coord on scroll. Fix: CSS `max-height:calc(100vh - 24px)` + `overflow-y:auto`; rewrote `positionDropdown()` to clamp horizontally and flip-above / clamp-top when no room below (show-then-measure); bound `scroll`(capture)+`resize` listeners while open, unbound on close. Verified live: `max-height:476px`, `overflow-y:auto`; at a short viewport the dropdown opens upward with the full presets+Save reachable, and tracks the button on scroll.
* **(#2) Special-Effects rows ordered weirdly — FIXED.** Root cause: the special-effect swatches were split across THREE ragged `.charsheet__dice-theme-options` flex rows (6/4/4). Fix: merged into ONE `flex-wrap` container (19 swatches), keeping the solid-colour "Theme" row separate. Verified live: 2 option rows total (solid + special), 25 swatches, uniform grid; `data-theme` attrs + `updateThemeSelection()` query intact.
* **(#3) Add "Thelemar Dice" + more themes — DONE.** Added `thelemar` (background `#005E66`, foreground `#d9b257`, `material:"metal"`, outline `#00343a`, marble texture) plus four companions `bone`, `obsidian`, `jade`, `copper`. Each wired in all four places: `CharacterSheetDice3d.THEMES`, `_showLegacyDice` `themeColors` (2D fallback), an HTML swatch button (`data-theme`), and a `.charsheet__dice-theme-btn--<name>` CSS class. Verified live: all 5 build valid colorsets; Thelemar exact-match (`#005e66`/`#d9b257`/metal).
* **(#4) Preset prepend + "stuck custom dice" selection bug — FIXED.** (a) `_saveDicePreset` now prepends (newest-first; upsert of an existing name moves it to the top). (b) Root cause of the stuck-dice bug: the theme-swatch click handler set `diceTheme` but never cleared `diceCustomColor`, so `_buildDiceAppearance` kept applying the custom override and clicking another theme had no visible effect. Fix: swatch click now `setSetting("diceCustomColor", false)` + unchecks the box + refreshes controls, so the picked theme renders; `_applyDicePreset` left intact (a preset carrying custom colours still applies them). Verified live: custom red die → click green swatch → `diceCustomColor:false`, theme `green`, checkbox unchecked, appearance falls back to theme; presets save `Gamma,Beta,Alpha` (newest-first), re-save `alpha` → `alpha,Gamma,Beta`.

Tests: extended `CharacterSheetDicePresets.test.js` (prepend ordering + upsert-moves-to-top + source-pin) and `CharacterSheetDice3d.test.js` (5 new themes incl. Thelemar spec); new `CharacterSheetDiceDropdownR15.test.js` (dropdown CSS + positionDropdown clamp/flip + scroll/resize pins, single special-effects container, swatch CSS, legacy themeColors, swatch-clears-custom behaviour + source-pin, preset-keeps-custom guard). Full `jest charactersheet` gate: 254 suites / 10114 tests green; ESLint clean.

### Round 14 (dice polish — follow-ups to Round 13) — FIXED (commit `0f0aee6d`, merged via `d28424c5`)

Single cohesive surface (dice animation + customization), one owner (session R14). Note: this round also edited the **core, site-wide** `js/render-dice.js` (additive hook on `Renderer.dice`).

* **(#1) Sneak Attack wrong faces — FIXED.** Root cause: `CharacterSheetDice3d.buildNotation` emitted per-group `@` (`1d8@8+2d6@3,5`), but the vendored dice-box `parseNotation` splits the whole string on the FIRST `@`, so it parsed dice only from `1d8` (dropping `+2d6`) and read forced values from the garbage middle. Single-group damage parsed fine — only multi-component (weapon + sneak) broke. Fix: emit the library's canonical form — all dice terms first, ONE trailing `@`, values in dice order (`1d8+2d6@8,3,5`). Verified live: `buildNotation` returns exactly that, one `@`, both terms, values sum to the total.
* **(#2) Custom dice dark — FIXED.** Two causes: (a) `DiceColors.makeColorSet` caches BY NAME and our colorset name was constant per theme, so a changed custom colour silently reused the stale colorset; (b) library textures composite with `multiply` (darkens) + metal/glass materials dull further, so a custom colour on a default texture/material rendered muddy. Fix: fold an FNV-1a hash of bg/fg/outline/texture/material into the colorset name (distinct looks → distinct cache entries); when custom colours are on but texture/material are default, fall back to neutral `none`/`plastic`; soften outline darkening 0.45→0.25; raise `light_intensity` 0.7→0.9. Verified live: distinct names for red vs green custom colours.
* **(#3) Named dice presets — DONE.** New `dicePresets` settings array (backward-compatible default `[]`); page methods `_getDicePresets`/`_saveDicePreset`/`_applyDicePreset`/`_deleteDicePreset`/`_renderDicePresets` capture theme+material+texture+customColor+colours+soundVolume. UI in 🎲 dropdown + CSS. Round-trips through `toJson`/`loadFromJson`.
* **(#4) More dice effects — DONE.** 4 new themes (`dragon`, `astral`, `tiger`, `toxic`) + new texture options + swatch buttons/CSS + legacy CSS-fallback colours.
* **(#5) Bottom rollbox now rolls 3D dice — FIXED.** "The dice roller at the bottom" was the core 5etools rollbox (`js/render-dice.js` / `Renderer.dice`), which bypassed the sheet's 3D engine. Fix is an additive, generic hook: the Dice AST records the actual kept per-die faces into `meta.dice`, a static hook registry (`addRollRenderedHook`/`removeRollRenderedHook`/`_notifyRollRendered`) fans out after render, and the sheet registers one hook (`_initRollboxDiceHook`) mapping `meta.dice` → `{sides, values}` groups → `pAnimateDiceSpec` + Roll Log mirror. No double-animation (the sheet's own rolls use `RollerUtil.randomise`, not `Renderer.dice`). Verified live: registering a hook fires with real per-die metadata (`faces:6, vals:[4,2,6]`), unsubscribe clean; `3d6` from the rollbox animates three d6 on the rolled values.

Verified at integration: full unit suite **262 suites / 10138 tests pass** (charactersheet 253/10100; dice 123), ESLint clean (incl. `js/render-dice.js`), in-browser smoke test on the merged tree confirmed all five contracts live (canonical single-`@` notation, distinct colorset names per colour, 4 new themes, core-roller hook API + sheet hook firing end-to-end, preset methods) with zero console errors.

### Round 13 (dice-animation follow-ups to Round 12 session D) — FIXED (commit `b46b3076`, merged via `150c6fca`)

Single cohesive surface (dice-animation routing), one owner (session R13-D2). Root cause for #1/#4: the public `showDiceResult(opts)` object form auto-fired its own single-die animation (defaulting to d20), and `CharacterSheetDice3d.pRollMany` force-settles any in-flight roll so that phantom d20 *superseded* the real animation a caller had just started. Architectural fix: `showDiceResult` object form is now a **pure result toast** (delegates only to the non-animating `_showDiceResult`); every roll handler animates the correct dice exactly once.

* **(#1) Phantom trailing d20 — FIXED.** Removed the auto-animation branch from `showDiceResult` (now a pure toast). Verified live: `toastAnimated:0` across normal/adv/dis d20 and all damage rolls.
* **(#2) Advantage/disadvantage adds a die — FIXED.** New `pAnimateD20(rollResult)` builds `[{sides:20, values:[roll1, roll2]}]` for adv/dis (else `[roll]`), wired to every d20 handler (weapon/spell attack, ability/save/skill, initiative, death save, concentration, combat-action). Verified live: adv shows two d20s (e.g. `[18,17]`).
* **(#3) Dice-roller produces a visual — FIXED.** The surface was the combat-action / custom-ability **Attack** button (`_rollCombatActionDice` attack branch), which never animated. Now routes through `pAnimateD20`.
* **(#4) Damage-modifying effects show their dice — FIXED via #1.** Real dice groups in `_rollDamage` (Sneak Attack, riders, extra-damage, etc.) now survive instead of being replaced by the phantom d20. Verified live: Rogue L3 + Rapier + Sneak → animGroups `[{sides:8,values:[8]},{sides:6,values:[3,5]}]`. Also fixed Arcane Shot damage and the level-up HP roll to animate their real dice.
* **(#5) More dice options & player customization — DONE.** New persisted settings (no schema break): `diceMaterial`, `diceTexture`, `diceCustomColor`, `diceColor`, `diceColorText`, `diceSoundVolume`, threaded via `_buildDiceAppearance` → `_buildColorset`/`pRollMany`. New 🎲-dropdown UI section (material/texture selects, custom-colour toggle + face/number pickers, volume slider, reset) in `charactersheet.html` + CSS. Degrades gracefully when 3D is unavailable.
* **(#6) Roll-sound first-roll jank — FIXED.** `warmAudio()` lazily creates the shared `AudioContext` and pre-generates ONE cached noise buffer off the critical path (on dropdown-open + first user gesture); `playRollSound` reuses the cached buffer per clack and honours volume, fully best-effort (never blocks/throws). Verified live: audio warmed + `_noiseBuffer` cached on dropdown open.

Verified at integration: full charactersheet suite **251 suites / 10062 tests pass**, ESLint clean, in-browser smoke test on the merged tree (zero console errors; `showDiceResult` confirmed pure toast, `pAnimateD20` confirmed two-value on adv/dis, `warmAudio`/`_noiseBuffer` cache present, appearance settings wired).

### Round 12 (manual-testing follow-ups + two Round-11 fixes that had not taken effect at runtime)

Decomposed into 5 parallel sessions (single owner per shared surface), each fixed on its own branch with Jest tests, then integrated into `character-sheet-wip` by the orchestrator with **zero merge conflicts** (the overlapping files — `charactersheet.js`, `charactersheet-combat.js`, `css/charactersheet.css` — auto-merged cleanly because each session stayed in disjoint functions/selectors). Merge order **D → I → S → V → O**. Full unit gate green (**260 suites / 10083 tests**); eslint + stylelint clean. One pre-existing CSS source-pin test (`CharacterSheetResourceSpeedOverflowCss`) was updated during integration because V's #12 fix replaced the speed box's wrapping flexbox with an auto-fit grid. In-browser smoke test on the merged build confirmed all four cross-cutting fixes shipped live (abilities section gone, speed display `grid`, dice-sound checkbox present, active-states kept) with **zero console errors** — the runtime verification that was missing when #3b/#6/#12 "did not ship" in Round 11.

* **(#3) Dice-animation overhaul (D — `truemichato/r12-d-dice-rolls`):** The 3D dice always rendered a single d20 — `pRoll()` animated exactly one die and every animated path hard-coded `_showAnimatedDice(20, …)`, while damage/cantrip/concentration rolls didn't animate at all. The dice3d engine gained `normalizeGroups`/`buildNotation`/`pRollMany` for true multi-die notation (e.g. `3d4@2,3,1+1d20@15`) plus a synthesized Web-Audio roll "clack" (no assets vendored). New central dispatch `pAnimateDiceSpec({groups})` (gated on `animatedDice`, a default-on `diceSound` toggle, reduced-motion, with 3D→legacy fallback) now routes **all** paths: combat weapon/action damage (per-die groups), Flurry, Hand of Harm/Healing, ongoing damage, spell-cast attack d20, spell + cantrip damage, and playmode concentration + reroll. Added a "Roll sound" checkbox to the 🎲 modal. (d100 stays on the legacy single-die path by design.)
* **(#3b — Round-11 S3 re-fix) Spell-attack quick-roll (D — same branch):** The Combat-tab badge already worked (verified in-browser); the real gap was the prominent **Spells-tab** per-class spell-attack value (`.charsheet__spell-attack`) was never made clickable, so users clicked the obvious number and nothing happened. New `_applySpellsTabAttackAffordance` + `_rollSpellsTabAttack` (rolls d20 + that class's specific bonus, animated), wired in `_buildSpellClassCard`; also resolves the multiclass "varies" case the combat badge bails on. Both surfaces now animate.
* **(#4) Magic Missile damage (D — same branch):** `_rollSpellDamage` extracted the single `{@damage 1d4+1}` and rolled it once (total 5 = one dart), ignoring "three darts" + "+1 dart per slot level" (MM upcast is prose, not `@scaledamage`). New `_getProjectileSpellInfo` detects dart/missile/projectile spells (count word + per-level scaling) and `_rollDamageDiceDetailed` multiplies both the dice and the flat per-dart modifier → 3×(1d4+1) at L1, +1 dart/level. Generic; Fireball/Scorching Ray unaffected. New `CharacterSheetDiceSpec.test.js`, `CharacterSheetMagicMissile.test.js`, `CharacterSheetSpellsTabAttackRoll.test.js` + updated `CharacterSheetDice3d.test.js`.
* **(#2) Item edit drops type/category (I — `truemichato/r12-i-item-edit-category`):** The edit path destroys-and-rebuilds the item from the custom-item form via `_buildCustomItem`, which never set the boolean `weapon` flag — and the inventory categorizer (`_getItemCategory`) plus Combat attack-detection (`filter(i => i.weapon)`) key off it, so an edited weapon fell into "Other" and its attack disappeared. (Any form-unmodeled/hidden field was also silently dropped on save.) Fix (all in `charactersheet-inventory.js`): `_buildCustomItem` now sets `weapon` + derives `damage` and emits hidden fields bare; new `_mergeEditedItem(old, new)` overlays the rebuild onto the original, skipping `undefined` keys so catalog + hidden-section fields survive while explicit clears still apply; `_seedOptionsFromItem` reads plural `properties` and `_prefillCustomItemForm` ticks mastery/property checkboxes.
* **(#8 continuation) Custom-item effect parity preserved through edit (I — same branch):** `_mergeEditedItem` preserves `effects[]`/attunement/equipped/charges/curse/`attachedSpells` across the edit→save round-trip. New `CharacterSheetItemEditCategory.test.js` (13 tests). (Known limitation, flagged: the editor still doesn't *list* existing attached spells, but edits are now non-destructive to them.)
* **(#1) Tortle Shell Defense follow-up (S — `truemichato/r12-s-shell-defense-followup`):** Part a (residual passive modifier) was a **persistence** leak, not a fresh-build bug — characters saved before Round-11 S5 persisted the description's "+4 bonus to AC" as an enabled named modifier in `_data.namedModifiers`, and `loadFromJson` restored it verbatim (S5 only stopped fresh registration). New idempotent `_migrateShellDefenseModifiers()` (called in `loadFromJson` after the conditional-speed migration) strips any persisted Shell Defense-sourced modifier, mirroring the Aasimar fly-speed `_migrateConditionalSpeedModifiers`; an inactive Tortle is now byte-identical to a no-trait character. Part b: `ACTIVE_STATE_TYPES.shellDefense` now declares `addsConditions:["Prone"]` so activating applies the real **Prone** condition (its own CONDITION_EFFECTS supply the attack adv/disadv — no double-count), via generic `_applyStateAddedConditions`/`_removeStateAddedConditions` that track only conditions the state added (round-trips via `toJson`; a pre-existing knocked-prone is left intact). `CharacterSheetShellDefense.test.js` 11 → 16.
* **(#6 — Round-11 S6 re-fix) Hunter's Prey note colour (V — `truemichato/r12-v-visual-css-redo`):** The notes are `<p class="ve-muted …">`, and `.ve-muted { color:#777!important }` lives in `main.css`'s `@layer vetools`; a layered `!important` outranks any unlayered declaration (even an unlayered `!important`), so S6's unlayered `.charsheet__ranger-hunters-prey p` rule could never win. Fix: dropped `ve-muted` from the two note `<p>` in `charactersheet.js` `_renderRangerAbilities` (now `ve-small mb-0`), so the existing rule supplies `var(--rgb-text-dim)`, matching the sibling `.charsheet__ranger-ability-note`.
* **(#12 — Round-11 S6 re-fix) Speed value misalignment (V — same branch):** The misalignment was in the **Overview** `#charsheet-disp-speed`, not the Alt View (whose vitals never wrap). It was a wrapping `inline-flex; justify-content:center` — a centered *wrapping* flexbox centers each wrapped line independently, so a trailing short row (e.g. lone "🧗 120") drifted right; S6's fixed emoji/value columns were inert because per-line centering was never changed. Fix: `display:grid; grid-template-columns: repeat(auto-fit, minmax(3.2em, max-content)); justify-content:center` + `.charsheet__speed-seg{justify-self:start}` and hide the now-stray separators. Columns line up across rows and never overflow (tested 1–5 speeds and a text-size bump).
* **(#13) Remove empty Overview Abilities section (O — `truemichato/r12-o-remove-overview-abilities`):** The Overview `.charsheet__section--abilities` ("✨ Abilities") only ever held custom abilities (also managed in the Features tab), so it was always empty. Removed the static markup (`charactersheet.html`), the `_renderOverviewAbilities`/`_useOverviewAbility`/`_showAbilityDetailModal` cluster + all six call-sites (`charactersheet.js`), the one combat-tab call (`charactersheet-combat.js`) and five customabilities calls, and the orphaned abilities-section CSS. Custom abilities remain fully accessible in the Features tab; `_applySectionOrder` already skips a stale persisted entry gracefully. New `CharacterSheetOverviewAbilitiesRemoved.test.js`.

### Round 11 (surfaced during manual testing of the merged round-10 fixes)

Decomposed into 6 parallel sessions (single owner per shared surface), each fixed on its own branch with Jest tests, then integrated into `character-sheet-wip` by the orchestrator with **zero merge conflicts** (overlapping files — `charactersheet.js`, `charactersheet-state.js`, `css/charactersheet.css` — auto-merged cleanly because each session stayed in disjoint functions/selectors). Full unit gate green (**255 suites / 10022 tests**); eslint + stylelint clean. Merge order S2 → S5 → S1 → S3/S4/S6.

* **(#1) Opt-in setting to ignore spellcasting restrictions (S1 — `truemichato/s1-spellcasting-metamagic-feywild`):** Enforcement was unconditional. Added a generic `ignoreSpellcastingRestrictions` setting (default OFF, via existing `getSettings`/`setSetting` — no state schema change) with a checkbox in the 🎮 Game Rules section of the Settings modal. When ON, `_checkCastingConstraints` early-returns `{block:null, checks:[]}` as its first statement, bypassing the incapacitated / verbal-banned / somatic-banned / wild-shape gates in one place. Does NOT skip slot/sorcery-point/charge spending or concentration bookkeeping (those live in `_castSpell`, untouched).
* **(#2) Split "Cast" vs "Cast with Metamagic" (S1 — same branch):** The single cast path always offered metamagic. `_castSpell(spellId, {withMetamagic, feywildShard})` now gates the prompt on `withMetamagic !== false`, so legacy callers (combat/overview/favourites) still prompt — no regression. Metamagic-capable spell rows render a plain "Cast" (`{withMetamagic:false}`) + "Cast w/ Metamagic" only when `getCastableActiveMetamagics().length > 0`. Fixed two coupled refund bugs surfaced by review: the normal-branch cancel refund called `setSorceryPoints(num, num)` (a bare number set BOTH current+max, collapsing max) — now passes `{current, max}`; and the pact-slot refund re-read the already-decremented live object — now reads fresh +1.
* **(#3a) Clickable metamagic picker (S1 — same branch):** Replaced the `InputUiUtil.pGetUserEnum` dropdown with a `UiUtil.pGetShowModal` of directly-clickable rows (hover-link name + SP cost + inline description), a "Cast without metamagic" row, Cancel, and unavailable options listed with reasons. Returns the same `{cancelled, metamagic}` shape; removed dead `_getActiveMetamagicPickerReference`.
* **(#9) Feywild Shard item (S1 — same branch):** Item was unimplemented. New `CharacterSheetSpells.PHB_WILD_MAGIC_SURGE_TABLE` (50 contiguous d100 rows, transcribed from the **2014 PHB** Wild Magic origin — explicitly NOT `_VARIANT_WILD_MAGIC_TABLE`) + `_rollPhbWildMagicSurge()`. While a "Feywild Shard" is in `getAttunedItems()`, non-cantrip rows show "Cast w/ Feywild Shard" → casts normally and appends `🌀 Wild Magic Surge! Rolled N: <effect>` to the toast + roll history (leveled-cast-only, cantrip-excluded, faithful to the PHB trigger). New `CharacterSheetSpellcastingFlow.test.js` (27 tests).
* **(#8) Custom-item effect parity with custom abilities (S2 — `truemichato/s2-items-carry-capacity`):** Items now carry an `effects[]` array using the SAME catalog/schema/pipeline as custom abilities — shared `_applyCatalogEffect`/`_isActiveStateEffectType` (state) and `getModifierGroups`/`getEffectTypeOptionsHtml({forItems})`/`mountEffectsEditor` statics (customabilities). Idempotent item-effect lifecycle (`_registerItemEffects`/`_unregisterItemEffects`/`_reapplyItemEffects`) hooked into equip/unequip/`setItemEquipped`/`setItemAttuned`/add/remove/`replaceItem`/`loadFromJson`, gated `equipped && (!requiresAttunement || attuned)`. New `CharacterSheetItemEffects.test.js` (23 tests).
* **(#10) Bag of Holding carry capacity (S2 — same branch):** No item channel fed carry capacity. New pure `getExternalCarryCapacity()` sums equipped containers' `containerCapacity.weightless` weight × qty; `getCarryingCapacityBreakdown` adds it POST-multiplier (`(base+flat)×carry×size + external`), equipped-gated and data-driven (no `items.json` edit). Tooltip shows "+ N lb. (containers)".
* **(#11) Powerful Build double-counted carry capacity (S2 — same branch):** A "Powerful Build" feature WITH a carry-capacity description spawned TWO `carryCapacity` sizeIncrease named-mods — one from `register("Powerful Build")`, one from `FeatureModifierParser` text-parse — each doing `carryMultiplier *= 2` → ×4. Fixed by deduping sizeIncrease in `_recalculateCustomModifiers` via a Set keyed by lowercased name‖note. `register("Powerful Build")` retained (no Goliath regression). Validated: Goliath STR 10 = ×2 → 300 lb; TGTT Tortle STR 10 = ×2 → 300 lb (not ×4); Bag of Holding + Powerful Build = (150×2)+500 = 800 lb. New/extended `CharacterSheetCarryCapacity.test.js` (33 tests).
* **(#3b) Clickable spell attack (S3 — `truemichato/spell-attack-quick-roll`):** The Combat-tab `#charsheet-combat-spell-attack` badge was static. New additive `_rollSpellAttack(event)` mirrors `_rollAttack` (d20 + spell-attack bonus via the shared dice animation + toast; advantage/disadvantage from active states `attack:spell`/`attack` + Shift/Ctrl; crit/fumble via `getCriticalRange()`; `isAttack:true` so the Thelemar Nat1/Nat20 rule doesn't leak). `_getSpellAttackRollInfo()` resolves rollability like the badge (flat for single/agreeing-multiclass; info-toast for "Varies"/Gambler dice-formula — no silent guessing). `_applySpellAttackRollAffordance()` toggles cursor/role/tabindex/title; click + keyboard wired once. `_rollAttack` read-only. New `CharacterSheetSpellAttackRoll.test.js` (25 tests).
* **(#5) Skill hover breakdown over the effective modifier (S4 — `truemichato/skills-hover-and-xp-set`):** Rows set the full breakdown on the row/cell `title`, but `_formatModWithEffective` wrapped the effective `(+N)` value in a `<span>` with its OWN generic `title="Effective bonus (with active mods)"`, which overrides an ancestor's title on hover. The 3 callers (`_renderAbilityScores`/`_renderSavingThrows`/`_renderSkills`) now pass `{titleEffective: <full breakdown>}` so the effective span carries the same text; helper unchanged. New `CharacterSheetEffectiveModHover.test.js` (7 tests).
* **(#4) Set XP to a total (S4 — same branch):** `state.setXp` existed but was unwired. Added a "Set" button beside "Add" in `charactersheet.html` and a new `_onXpSet()` → `state.setXp` (empty input guarded so it never accidentally clears; explicit 0 allowed). "Add" (button + Enter) preserved; re-renders via `_renderXpTracking` + `_renderLevelUpBanner`. New `CharacterSheetXpSet.test.js` (10 tests).
* **(#7) Tortle Shell Defense (S5 — `truemichato/s5-tortle-shell-defense`):** Two root causes. (a) `register("Shell Defense")` used a dead `{type:"toggle", effect:"acBonus"}` shape with no `case "toggle"` in `_applyFeatureEffect` (no-op) and no `ACTIVE_STATE_TYPES` entry, so it could only surface via the generic toggle fallback whose parser can't extract "speed 0"/"DEX-save disadvantage". (b) Separately, `addFeature` → `_processFeatureModifiers` text-parsed "+4 bonus to AC" into an ENABLED passive named modifier — the actual always-on +4 AC. Fixed: emptied the register block; added a first-class `shellDefense` `ACTIVE_STATE_TYPES` entry (+4 AC, advantage on STR/CON saves, speed 0, disadvantage on DEX saves, prone effects, no-reactions note — effects only while active) with an explicit `detectActivatableFeature` branch (verbatim effect set, like Zodiac Form); name-gated skip in `_processFeatureModifiers` so no passive AC modifier is registered (mirrors Adept Speed/Unarmored Movement). Activation affordance comes free from the generic "Available to Activate" render. New `CharacterSheetShellDefense.test.js` (11 tests, incl. a no-trait baseline that guards the always-on regression).
* **(#6) Ranger Hunter's Prey note color (S6 — `truemichato/s6-visual-css-fixes`):** The `.charsheet__ranger-hunters-prey` block's `<p class="ve-muted …">` children inherited `.ve-muted` grey (`#777`) instead of matching the sibling `.charsheet__ranger-ability-note` (`var(--rgb-text-dim)`). Added `.charsheet__ranger-hunters-prey p { color: var(--rgb-text-dim); }` (specificity 0,1,1 beats `.ve-muted`; the only `[data-textsize] .ve-muted` rule sets font-size only). CSS-only.
* **(#12) Speed values still misaligned (S6 — same branch):** `.charsheet__speed-seg` used `align-items: baseline`; runner/swimmer/climber emoji glyphs have different baselines, shifting each row's number vertically (and defeating the Round-10 fixed-emoji-width/left-aligned-value attempt). Changed `align-items: baseline → center`; the existing fixed `width:1.4em` emoji column + `min-width:1.75em; text-align:left` value column handle the x-axis. Em-based so it holds under `[data-textsize]`. CSS-only, no markup change.

### Round 10 (surfaced during manual testing of the merged round-9 fixes)

Decomposed into 5 parallel sessions, each fixed on its own branch with Jest tests, then integrated into `character-sheet-wip` by the orchestrator with **zero merge conflicts** (shared files auto-merged cleanly because each session stayed within its owned region/selector). Integrated full charactersheet gate green (**240 suites / 9869 tests**); eslint clean.

* **(#1) Combat-method stances applied no mechanical benefit (S1 — `truemichato/tgtt-combat-method-stances`):** Two root causes. (a) The stance finders (`_getActiveStanceEffects`/`activateStance`/`useCombatMethod`/`isMethodStance`) located the stance via the legacy-only `optionalFeatureTypes "CTM:"` predicate and missed pure new `combatMethod` entities (which carry `_entityType:"combatMethod"` and may have no `optionalFeatureTypes`) — fixed with one generic `_findCombatMethodFeature(name)` helper backed by `CharacterSheetClassUtils.isCombatMethod()` (matches both shapes), used by all four call sites. (b) The combat-tab activation bridge `_activateMethodEffect` created the UI active-state badge but never called `state.activateStance()`, so `_data.activeStance` stayed null and effects short-circuited — fixed by calling `activateStance(method.name)` (with badge rollback + warning toast on failure). Effects stay read-time transient. New `CharacterSheetStanceEffects.test.js` (11 tests).
* **(#2) Feat-granted cantrips/spells appeared only after a refresh (S2 — `truemichato/fix-feat-spell-reactive-render`):** `_addFeat` re-rendered the Spells tab only inside the `hasPendingSpellChoices()` branch, so feats with FIXED grants (e.g. Plantmender) never triggered `_spells.render()`. Fixed by calling `this._page._spells?.render()` right after `saveCharacter()`, before the pending-choices branch (covers both paths; optional-chaining guards the degraded/no-spells lifecycle). New `CharacterSheetFeatSpellRender.test.js` (4 tests).
* **(#4) Transient all-10 ability scores (S3 — `truemichato/fix-ability-score-integrity`):** `_renderAbilities()` painted literal 10/+0 placeholders filled by a separate `_renderAbilityScores()` pass, and callers (`_updateAllCalculations`, the cap-toggle handler) ran only `_renderAbilities()`; `_recalculateCustomModifiers()` also cleared the ability maps to `{}` before repopulating. Fixed: `_renderAbilities()` now paints the real `getAbilityScore`/`getAbilityMod`; the cap-toggle routes through `_updateAllCalculations`, which also calls `_renderAbilityScores`; and `_recalculateCustomModifiers` builds the four ability maps into temps and swaps them atomically after the loop (no half-cleared mid-flight reads).
* **(#5) A "max 20" ability increase could LOWER a score already above 20 (S3 — same branch):** Every apply path clamped with `Math.min(cap, current+amount)`, dropping a 22→20 when "+1, max 20" was applied. Fixed with a shared helper `CharacterSheetClassUtils.capAbilityIncrease(current, amount, cap=20)` = `Math.max(current, Math.min(cap, current+amount))` (never lowers; no-op at/above cap), routed through every positive apply/display path (LevelUp, QuickBuild, Respec, `applyFeatBonuses`, `_addFeat` clamp lines L643/L654) and baked into canonical `applyASI`/`increaseAbility`. New `CharacterSheetAbilityCapIntegrity.test.js` (20 tests). *(S2 and S3 both edited `_addFeat` in non-overlapping line regions — union-merged cleanly.)*
* **(#3) Multi-speed values didn't align (S4 — `truemichato/speed-and-dodge-polish`):** `.charsheet__speed-seg-value` had no CSS rule and the emoji span had no fixed width, so differing emoji glyph widths pushed each value to a different x. Fixed by giving `.charsheet__speed-seg-emoji` a fixed inline-block column (1.4em, centered) and adding `.charsheet__speed-seg-value` (min-width 1.75em, left-aligned, tabular-nums). Em-based so it holds under `[data-textsize]`; `stripSpeedUnit` untouched (no "ft").
* **(#6) Hunter's Dodge row looked detached (S4 — same branch):** It used a bespoke `.charsheet__ranger-ability-row--action` flex/badge markup unlike its sibling rows. Recast both render sites (overview + combat) into the standard `.charsheet__ranger-ability-row` grid (name + badge + note) while keeping the uses badge, Use button, and the combat-tab ✏️ edit; preserved handlers (`charsheet__overview-dodge-use`, `charsheet__combat-dodge-use`, `charsheet__combat-dodge-edit`); retired the now-unused `--action` rules. `CharacterSheetUiTweaksRound8.test.js` updated for the new markup (23 tests).
* **(#7) Buggy/ugly hand-rolled 3D dice replaced with a real library (S5 — `truemichato/3d-dice-roller-replacement`):** Adopted **@3d-dice/dice-box-threejs v0.0.12 (MIT)** — the only maintained 3D physics roller with a deterministic result API (`"1d20@17"` lands on exactly our pre-computed `finalValue`). Fully self-hosted/offline: the UMD bundle (bundles three.js r143 + cannon-es) + 38 `.webp` textures vendored under `lib/` and precached by `node/build-sw.mjs`; no runtime CDN fetch. The `async _showAnimatedDice(diceType, finalValue, isAdvantage, isDisadvantage)` boundary contract is preserved (roll call sites + `_showDiceResult` untouched); body = `prefers-reduced-motion` short-circuit → 3D via a `CharacterSheetDice3d` singleton helper → on ANY failure (no WebGL, missing lib, init/asset error, context loss, d100) falls back to the legacy CSS animation kept verbatim as `_showLegacyDice`. Hard timeout + single-flight settle guards mean the roll Promise always resolves and the toast always follows. New `charactersheet-dice3d.js` + `CharacterSheetDice3d.test.js` (29 tests). Also fixed a latent `_initDicePicker` theme-button bug.

### Round 9 (follow-ups — round-8 fixes that hadn't reached the surfaces the user reads)

Fixed directly by the orchestrator on a single branch (`truemichato/round9-followup-fixes`) and merged into `character-sheet-wip` via PR #64. New `CharacterSheetRound9Followups.test.js` (20 tests); full charactersheet gate green (236 suites / 9801 tests), full-repo pre-push gate green (245 suites / 9839 tests); eslint clean.

* **(#1) Overview speed still showed the "ft." unit:** The round-8 `_fmtSpeed` fix lived in play-mode only; the overview speed line still rendered the unit because the pure parser (`parseSpeedString` / `buildSpeedDisplayParts`) keeps "ft." by contract (`state.getSpeed()` and the exhaustion regex both depend on it). Added `CharacterSheetClassUtils.stripSpeedUnit()` and applied it at the **display layer** in `_renderSpeedDisplay` (both emoji and word modes). It strips a standalone `ft`/`ft.`/`feet` token per segment while preserving values, multi-speed segments, and trailing annotations ("(-5)", "(halved)"); the canonical parser stays unchanged so its tests + the exhaustion regex remain green.
* **(#2) Spell source badge showed the generic pool label:** Badges still read "Spells Known" / "Prepared Spells" / "Spells Prepared" instead of the owning class. `_getSpellSourceLabel` now skips a generic `PLAYER_CHOSEN_SPELL_FEATURES` label and falls through to feat → class → subclass → item → "Manual" (existing feat-before-class precedence and specific-feature labels preserved).
* **(#3) Hunter's Dodge spacing + un-editable Primal Focus resources:** Refined the `.charsheet__ranger-ability-row--action` CSS (tighter gaps, compact font, badge/button child rules) and added ✏️ manual-edit affordances for both Primal Focus resources (Focus Switches + Hunter's Dodge) in the combat tab, backed by new state setters `setFocusSwitchesRemaining` / `setHuntersDodgeRemaining` (clamp to `[0, max]`, no-op on Unlimited switches / zero-max uses, stored as `*Used = max − remaining`).
* **(#4) Magician bonus cantrip missing from level-up / QuickBuild:** The builder already added the +1 Druid cantrip from the Magician (Primal Order) option, but QuickBuild and the multiclass-add level-up picker did not. QuickBuild's prepared-spell picker now adds it via `_getMagicianBonusCantrips()` (flattens selected `featureOptions`, reuses `getMagicianBonusCantripCount`); the multiclass-add level-up picker recomputes the cantrip budget reactively when Magician/Warden is toggled.

### Round 8 (surfaced during manual testing of the merged round-7 fixes)

Integrated from 6 parallel sessions into `character-sheet-wip` via the orchestrator. Full unit gate green (**244 suites / 9819 tests**); eslint clean; stylelint clean; **zero merge conflicts**. PRs #58–#63.

* **(#1) "Start from Base Item" moved to top (S1):** New `charsheet__custom-item-top-actions` slot inserted right after the modal info banner (create mode only); `btnFromBase` moved there and removed from the footer; click handler/behavior unchanged.
* **(#2) Discoverable inventory-item edit (S1):** The edit plumbing already existed (`_modifyItemById` opens the custom-item modal prefilled and converts catalog→custom in place preserving wrapper metadata). Added a ✏️ `.charsheet__item-edit` button to each inventory row (between note & info) wired to `_modifyItemById`. Bonus correctness fix: the edit path now preserves remaining charges clamped to the new max instead of silently refilling a depleted item.
* **(#4) Ranger is a KNOWN caster in both editions (S2):** Bard/Ranger/Sorcerer/Warlock are "known" casters in 2014 AND 2024 — the 2024 rules only renamed "spells known" to "prepared spells" while keeping the swap-one-on-level-up mechanic, so 2024 data carries `preparedSpellsProgression` for every caster. Introduced one shared resolver `CharacterSheetClassUtils.getClassSpellcastingModel({name, source, classData})` → `"known"|"prepared"|"none"` that classifies the canonical known set by NAME *before* the `preparedSpellsProgression` check, and routed BOTH `_getClassSpellcastingInfo` (state) and the QuickBuild known/prepared detection through it so the two paths agree. Multiclass aggregation still emits "mixed"; genuine prepared-caster counts unaffected.
* **(#5) Spell badge shows SOURCE, prepare gated by model (S2):** Replaced the prepared/known badge with a SOURCE badge (fallback chain feature → feat → class → subclass → item → "Manual"). The Prepare toggle is now gated by the owning class's spellcasting model (reusing the #4 resolver, subclass-aware) instead of badge text: only prepared casters get the toggle; cantrips/always-prepared never do; unknown owners fall back to legacy prepared flags. State fields `prepared`/`alwaysPrepared` remain authoritative for slot/spend logic.
* **(#7) Plantmender feat cantrips verified granted (S2):** The reported root cause (a `choices.spells?.length`-on-object check) was a **red herring** — that block lives in `applyFeatBonuses`, a redundant feat-CHOICE-array path that is deduped by an `alreadyKnown` guard and never runs for always-known cantrips. The LIVE path `state.addFeat()` → `_processFeatureSpells` already grants the feat's `additionalSpells.known._` `#c` cantrips, and every UI flow calls `addFeat` first. Added a strong regression test (using the exact Plantmender JSON) asserting both cantrips (shillelagh, mend plants) are granted, attributed to the feat, with barkskin/spike growth as 1/day innate and no duplicates. *(If the cantrips still don't appear in-app, the cause is the HumblewoodTales brew data not being loaded — outside code scope.)*
* **(#9) Druid 2024 "known forms" Wild Shape (S3):** Reworked Wild Shape from a fresh free-bestiary pick every transform to the official 2024 model — a persistent per-character roster of learned Beasts (`_data.wildShapeKnownForms`, normalized templates with `hp.max` only; `loadFromJson` defaults to `[]` so old saves never crash). The player ADDs forms via the existing beast picker (now with a `select`-mode `onSelectCreature` branch) and TRANSFORMs by picking from the roster. Level-gated limits via `getFeatureCalculations` (4/6/8 forms; CR ¼/½/1; Fly@L8; Swim unrestricted). Edition gate `usesKnownFormsWildShape` covers `XPHB` and TGTT sub-sources so TGTT druids (Lunaria) get known forms while genuine 2014 PHB keep the legacy free-pick. Legality enforced in state (beast-only, CR cap, Fly gating, roster cap, dup name+source); transform is atomic (validate→fresh companion→spend 1 use). Hover previews reuse `buildCreatureHoverNameHtml`/`buildCreatureStatLineHtml`/`buildInlineEntriesHoverLink`. Zodiac month-forms and Wild Companion untouched.
* **(#10) Orphaned "Survivor" racial modal / Finish no-op (S4):** `_applyQuickBuild` processed pending spell/feature choices but never the racial `skillProficiencies.choose` (Centaur "Survivor"), so the choice modal was spawned and orphaned and Finish silently stalled. Fixed three ways: (a) state suppresses the prose racial skill choice when a structured racial `skillProficiencies.choose` exactly covers the same options (gated on racial `featureType`, options still claimed) via new `_getRacialStructuredSkillChoiceSets()`; (b) a single-owner `_isProcessingFeatureChoices` lock around `processPendingFeatureChoices` kills the Features-render-vs-wizard race; (c) the feature-choice modal z-index is lifted to 10001 above the quickbuild overlay so Finish never hides behind it.
* **(#11) Builder name-first step (S4):** Added a true step-0 "Name" to the index-switched builder (constructor `_currentStep=0`, prev guards, validate/apply/render case 0, `_renderNameStep`, HTML `data-step="0"`). Validation reads the LIVE input (catches fast-Next/autofill) and requires a non-empty name; persists via `state.setName` so mid-build saves are identifiable; the final Details step still renames.
* **(#12) DEX/CON base inflation (S4):** **Confirmed root cause** — ASI/feat ability bonuses were written to the BASE score non-idempotently (`setAbilityBase(abl, getAbilityBase(abl)+delta)`), but the feat/feature *records* that would expose a re-application are dedupe-guarded (`addFeat`/`addFeature` return early on duplicate). So a second apply pass (double-finish / re-analyze / builder→quickbuild handoff) added the feat/feature exactly once (looked correct) while the base DOUBLED (Lunaria: single dex+2 ASI → base 19; single Resilient(con) → base 20). NOT save/load replay. Fix: gate each non-idempotent base write on a FRESH dedupe result — ASI writes run only when the "Ability Score Improvement" tracking feature is newly added (`addFeature` now returns boolean; dedupe key = name+source+className+level so multi-level ASIs stay distinct), feat bonuses run only when `addFeat` returns true. Applied in BOTH QuickBuild `_applyAsiOrFeat` AND the LevelUp ASI/feat path. Added an `_isApplying` re-entrancy guard + Finish-button disable. Known limitation (documented + tested): a same-name/source feat taken at two levels records once (bonus applies once) — conservative direction, no silent inflation.
* **(#6) Speed display drops the unit suffix (S5):** Added a single-source `_fmtSpeed(val)` helper and routed all 8 speed-value display sites through it (walk/alt vital chips, action-economy movement, companion card + statblock, speed breakdown toast). Also fixed a latent "30 ft.ft" bug where two sites appended "ft" to the already-formatted no-arg `getSpeed()` string (now typed numeric `getSpeed("walk")`).
* **(#8) Ability-modal bonus breakdown (S5):** Added a read-only `getAbilityBonusBreakdown(ability)` to state returning `{ability, base, total, bonus, contributions:[{source, label, amount}]}` with the invariant `sum(contributions) === total - base`, mirroring `getAbilityScore` stage-by-stage (racial, custom modifier, feat/feature, item additive, Primal Champion, item/custom static override, cap clamp, wild-shape replacement). The edit modal now renders clean per-source tokens ("Racial +2 · Item +1 → 16") that flex-wrap with `[data-textsize]`; the subtitle clarifies that the base already INCLUDES ASIs (they are baked into base, not a bonus channel).
* **(#3) Hunter's Dodge row spacing (S6):** Added a self-contained `.charsheet__ranger-ability-row--action` modifier (left-accent, padding, margin, compact font/line-height) applied to both dodge use-button render sites; the base `.charsheet__ranger-ability-row` is untouched.
* **(#13) Modifiers button — outline only (S6):** Removed the number badge; `_renderModifierIndicators` now only strips any legacy badge node and toggles the existing `charsheet__btn--has-modifiers` green-outline class. Removed the now-unused `.charsheet__modifier-badge` CSS.
* **(#14) Abilities tab hidden behind a setting (S6):** New `showAbilitiesTab` setting (default FALSE) with state getter/setter; `_updateAbilitiesTabVisibility()` gates the nav link and falls back to Overview when hiding the active tab (called from `_initTabs` + `_updateTabVisibility`); a Display-section toggle was added to the settings modal. The tab pane and render code are left intact so re-enabling is cheap.

#### Integration notes (orchestrator)

* All 6 branches merged `--no-ff` foundations-first (S4 → S2 → S5 → S3 → S1 → S6) with **zero conflicts** — the per-surface ownership map held. The shared files absorbed all sessions additively: `charactersheet-state.js` (S4 base-writes/`addFeature` bool + S2 `_getClassSpellcastingInfo` routing + S5 read-only `getAbilityBonusBreakdown` @ getter cluster + S3 `wildShapeKnownForms` + S6 `showAbilitiesTab`), `charactersheet-quickbuild.js` (S4 `_applyQuickBuildInner` rename/lock + S2 spell-application routed through `getClassSpellcastingModel` — non-overlapping hunks), `charactersheet-combat.js` (S6 dodge row ≤L6490 / S3 `renderCombatDruidResources` ≥L6494 — strict split), `charactersheet.js` (S3 `_pShowBeastPicker` vs S6 modifiers/tabs/settings — far apart).
* The explore-phase "applyFeatToCharacter `.length`" root cause for #7 was **disproved during integration**: the symbol doesn't exist (it is `applyFeatBonuses`), its spell block is a redundant feat-choice-array path deduped by `alreadyKnown`, and the live `addFeat → _processFeatureSpells` path already grants the cantrips (verified by S2's strong regression test). No production change was needed for #7; the genuine user-facing risk, if any, is HumblewoodTales brew-data loading, not code.
* Semantic correctness verified by the full unit gate (244 suites / 9819 tests) on the integrated tree, not just the per-session subsets — this exercised the S4/S2 quickbuild rename adjacency and the four-session `charactersheet-state.js` pileup together.
* S6's `test/e2e/pages/CharacterSheetPage.ts` guard (`ensureAbilitiesTabVisible()` so existing E2E specs that open the now-hidden Abilities tab stay green) was preserved through the merge.

### Round 7 (surfaced during manual testing of the merged round-6 fixes)

Integrated from 4 parallel sessions into `character-sheet-wip`. Full suite green (226 suites / 9635 tests); eslint clean; zero merge conflicts.

* **(#1) Magic-item mechanical effects now apply (S1):** The aggregation pipeline read ONLY structured fields, and `_addItem`'s picker path whitelisted fields and dropped `entries`/`senses`, so prose-only items (Goggles of Night) and even some structured senses never reached the sheet. Fixed: `_addItem` now retains `entries`+`senses` (missing entries re-hydrate from the catalog for old saves); a local `_parseItemEffectProse()` parses senses (incl. Goggles "increase range by N" → a new ADDITIVE `itemSenseBonuses` channel: 0 base→60, 60 base→120), resist/immune/vulnerable/conditionImmune, speed, ability set/bonus, and save bonus, merged into `_getItemSenses`/`_getItemSenseBonuses`/`_getItemDefenses`/`_getItemSpeedModifications`/`_getItemAbilityOverrides`/`_getItemProseSaveBonus` with STRUCTURED>PROSE precedence, equip+attunement gating, and PER-SENTENCE passive-vs-activated gating (an activated sentence no longer suppresses passive effects on the same item). `state.getSenses()`/`getSense()` consume the additive channel; first-paint staleness fixed via a public `inventory.syncItemDerivedState()` called at the top of `_renderCharacter`. Audited against real items: Goggles, Cloak of Protection (+1 AC & saves), Headband/Belt (ability set), Boots (speed), resistances, condition immunity; activated items (Boots of Speed) correctly do NOT auto-apply.
* **(#2) Unified custom-item create / modify / base-clone flow (S1):** `editItemById` was view-only and the custom modal had no base-clone or edit mode. Added select-mode to `_pShowItemPickerModal`; `_showAddCustomItem({prefillItem,editItemId})` with a category-filtered "Start from Base Item" picker + prefill; a "✏️ Modify Item" button in the item-info modal (`_modifyItemById`) opens the same editor pre-seeded and replaces the item in place via new `state.replaceItem(itemId,newItemProps)` which PRESERVES id/quantity/equipped/starred/note (drops attunement when not required, marks `_isCustom`, no stack-merge). Custom items carry structured fields + entries so they flow through the #1 pipeline. No new persisted field → no migration; old saves recover entries via catalog re-hydration.
* **(#5) Wild Shape current-form stats + hover (S2):** The current form is a `WILD_SHAPE` companion that already carried a full statblock, but the panel rendered only the bare name. Added `_buildBeastModel()` + `getCombatSummary().wildShape.beast` and class-utils `buildCreatureHoverNameHtml`/`buildCreatureStatLineHtml` (canonical bestiary hover via Renderer.hover + UrlUtil, always HTML-escaped with inline/plain fallbacks). The combat panel and Druid modal now show a hoverable name + AC/HP/speed/senses/abilities; survives save/load.
* **(#6) Summon Familiar long-rest cleanup (S2):** Spend-on-summon already worked (added-diff guard mirrors Transform). The real gap was cleanup: added `_removeWildShapeCompanionsOnLongRest()` to the Finish-Long-Rest handler — removes `WILD_SHAPE` forms + dismisses Wild-Companion `FAMILIAR`s (origin `/^wild companion\b/i`), leaves Find Familiar / Pact familiars + other companion types untouched, and deactivates any lingering wildShape state.
* **(#8) Combat-tab druid buttons (S2):** Both buttons opened the full management modal. Added a focused `openZodiacPicker()` (zodiac-only `_modalMode` branch in `_renderModalBody`), wired the "Choose Zodiac Form…" button to it, and REMOVED the redundant "Manage Druid Resources" button from the combat tab (full panel still reachable from header/Features).
* **(#9) Active-state effects cleaned up on cancel (S2):** TRUE root cause differed from the mapping — the canonical aggregators already filtered `state.active`; the leak was `getAdvantageState()` re-implementing its own loop over `getActiveStates()` (which returns ALL instances incl. deactivated history) reading `[...builtInEffects, ...customEffects]` with NO `state.active` guard. A cancelled Aurochs / ended Rage kept reporting STR advantage → +5 into passive Might → inflated Thelemar carry (Lunaria 240→840→340). Fixed with a one-line `if (!state.active) return;` guard (generic; covers advantage+disadvantage, built-in+custom, every state). Non-druid regression tests (Rage/Dodge/Defensive-Stance) added. **This is the likely real mechanism behind the carry numbers in the #3 report, distinct from the carry formula itself.**
* **(#3) Thelemar carry capacity — residual tooltip fix (S3):** The 400-base/800-push symptom was NOT reproducible on current code — the old formula `Math.max(50, 50+25·mightMod)` was already replaced upstream by `passiveMight × 10` (commit `c0a39b1`, ancestor of the round base); a clean TGTT Tortle STR 8 verifies at 90/180, and the full STR/size/Powerful-Build matrix is correct. The actual remaining defect was the carry TOOLTIP, which equated the pre-multiplier base with the post-multiplier total. Fixed via a single-source `getCarryingCapacityBreakdown()` + rebuilt `_buildCarryTooltip()` itemizing base, flat bonus, build/size multipliers, and the true total; `getCarryingCapacity()` returns `breakdown.total` (no numeric/behavior change). (The remaining live carry weirdness users saw is closed by S2's #9 fix above.)
* **(#4) Ranger Hunter's Dodge duplicated (S3):** Combat and Overview built the ability-row list with only `isPrimalFocusReminderAbility` (no name filter), so Hunter's Dodge leaked into a hoverable `charsheet__ranger-ability-row` IN ADDITION to its dedicated "🛡️ Hunter's Dodge N/M" use-button row (whose name was plain text). Added a shared `CharacterSheetClassUtils.isPrimalFocusAbilityRowEligible` (= reminder && !`PRIMAL_FOCUS_DEDICATED_ROW_ABILITIES`.includes(name)) + canonical `getHuntersDodgeNote()`, used by all three surfaces; the use-button NAME is now hoverable via `buildInlineEntriesHoverLink`. Appears exactly once everywhere.
* **(#7) Header/tabs compaction (S4):** Trimmed stacked top spacing — `.charsheet__main-header` margin-bottom 1.5rem→0.5rem, `.charsheet__header-row` vertical padding reduced, `.charsheet__main-tabs`/`#charsheet-tabs` margin-bottom →`cs-space-md` and tab-link vertical padding reduced, and removed the now-dead Bootstrap `mb-3` from the tabs `<ul>`. Responsive, print, and `[data-textsize]` scaling preserved.
* **(#10) Arcane Shot section row layout (S4):** Added `.charsheet__combat-resources-list > .charsheet__arcane-shot-section` to the existing `grid-column: 1 / -1` span selector list so it lays out full-width like its `sneak-attack` / `weapon-riders` siblings (one-line CSS; no JS touched).

#### Integration notes (orchestrator)

* All 4 branches merged `--no-ff` foundations-first (S4 → S1 → S2 → S3) with **zero conflicts** — the per-surface ownership map held. Shared `charactersheet-state.js`, `charactersheet-combat.js`, `charactersheet-class-utils.js` and `charactersheet.js` auto-merged.
* Semantic reconciliation verified: `getSenses()`/`getSense()` (S1 additive item-sense channel) compose correctly with `getSenseBonusFromStates()` (S2-owned, read-only call); the S2 `getAdvantageState()` `state.active` guard is intact; S3's `getCarryingCapacityBreakdown()` and S2's #9 fix coexist (formula display + advantage-leak fix are independent); the three appended class-utils helpers (S2's `buildCreatureHoverNameHtml`/`buildCreatureStatLineHtml` + S3's `isPrimalFocusAbilityRowEligible`/`getHuntersDodgeNote`/`PRIMAL_FOCUS_DEDICATED_ROW_ABILITIES`) all survive; `buildInlineEntriesHoverLink` unchanged.
* Out-of-scope finding flagged for a future pass: the Play-Mode settings drawer (`charactersheet-playmode.js`) uses keys `tgttCarry`/`tgttJumping`/`tgttLinguistics`/`tgttCriticalRolls`/`enableTgtt` that nothing reads, while the calc + main settings drawer use `thelemar_carryWeight` (default `true`) / `thelemar_jumping` / `thelemar_linguisticsBonus` / `thelemar_criticalRolls` — those Play-Mode toggles are inert (a separate latent wiring bug, not a Round-7 fix).

#### Round 7 follow-up — custom-item create correctness (PR #57, `e362db8f`)

Three latent pre-existing bugs in the plain **Create Custom Item** flow (not in the original Round-7 list; surfaced while auditing the unified custom-item flow). Fixed directly with tests; full suite green (227 suites / 9651 tests), eslint clean, merged into `character-sheet-wip`.

* **Custom-item value gp/copper mismatch:** the create collector stored `value` as raw gp while the app-wide `_formatValue()` treats item value as COPPER (matching catalog items), so a 15 gp custom item displayed as "1 sp 5 cp". Fixed: the collector now stores `gp × 100` (copper) and `_prefillCustomItemForm` divides `copper / 100` back to gp for the field; `parseFloat` preserves fractional gp (50 cp no longer truncates to 0). Legacy custom items keep their raw-gp value — no migration (copper-vs-gp is indistinguishable without a unit stamp and the value is almost always 0).
* **Custom shield mis-flagged as body armor:** the shield branch set `options.armor = true` (never `shield`), and `_buildCustomItem` had no `shield` field, so `_syncArmorState` detected the shield as BODY ARMOR and computed the wrong AC. Fixed: the shield branch and `_seedOptionsFromItem` now set an explicit `shield` flag, and `_buildCustomItem` emits both `armor` and `shield` explicitly so the state `_addItem`/`replaceItem` enrich (which only derives when `=== undefined`) never re-classifies them.
* **Custom armor classification + string AC bonus:** the `#custom-item-armor-type` select was never read (custom armor always defaulted to light, no DEX cap), and `bonusAc` was stored as a `"+N"` STRING, so `baseAC + "+1"` produced the string `"10+1"`. Fixed: the armor branch persists `armorType` + `dexterityMax` (medium → 2, heavy → 0, light → null); the whole numeric bonus family is normalized to numbers via `_parseBonus` at both collection and build time (catalog parity), which also fixes the negative-bonus `"+-1" → 0` corruption in the spell/save/check fields. `bonusWeaponCritDamage` (a dice string like `1d6`) is deliberately left unparsed. New `CharacterSheetCustomItemCreate.test.js` (14 tests) covers value round-trip + fractional gp, shield-not-armor detection + AC, armorType DEX cap (light/medium/heavy), numeric AC bonus (no "10+1"), negative-bonus preservation, crit-dice preservation, and save/load round-trip.

### Round 6 (surfaced during manual testing of the merged round-5 fixes)

Integrated from 7 parallel sessions into `character-sheet-wip`. Full suite green (227 suites / 9576 tests); eslint + stylelint clean.

* **(#9) Combat Resources pip clicks (S1):** With 2+ resources, only the first pip of each got a click listener (`renderCombatResources()` used `querySelector(".charsheet__resource-pip")` — first match only), so the rightmost pip did nothing and use/restore semantics were wrong. Fixed with event delegation on the pip container (`_bindResourcePipClicks` → `e.target.closest(...)`) + a pure index-aware semantics helper (`_computeResourcePipClickCurrent`: filled pip i→current=i, empty pip i→current=i+1, clamped). Every pip is now usable and restorable.
* **(#6/#7) Arcane Shot folded into Combat Resources + hovers (S1):** The standalone Arcane Shot combat-tab section now folds into the resources modal via `_renderArcaneShotToggle()` (modeled on `_renderSneakAttackToggle`), rendering known shots as `getHoverLink(PG_OPT_FEATURES)` hovers with the inline effect text dropped. The post-attack `_pPickArcaneShot` picker uses hover-link names + a dedicated Apply button (no full descriptions). `renderCombatArcaneArcher()` kept as a 1-line shim; its call removed from `render()`.
* **(#8) Weapon Masteries folded into Weapons & Attacks (S1):** Masteries nested into the Weapons & Attacks section as lighter inline pills (shrunk badges), no longer a standalone block; ids preserved; no attack-math change.
* **(#1) Flanking → active-state button (S2):** The optional Flanking +2-melee control is now a button on the `.charsheet__quick-states` row (like Dodge) toggling the transient `_flankingEnabled`; the standalone section + `renderCombatFlanking()` were removed. `_getCombatLocalAttackBonus()`/`_isStrictMelee()` remain the sole +2 path.
* **(#10) Fighter Battle Tactic "Flanking" false badge (S2):** Stripped the misleading always-on `+2 melee atk` badge (removed `attackBonus`/`attackType`/`condition` from the Flanking tactic effects + the `hasFlanking`/`flankingBonus` calc block); the Flanking Opportunity reaction still renders. INVARIANT enforced + tested: a Fighter with the tactic gets +2 ONLY when the quick-states Flanking button is active, never from the tactic alone.
* **(#2) Respec subclass change grants all features (S3):** `_applySubclassChange()` filtered the flat feature catalog directly (missing 7-part `refSubclassFeature` strings → level=NaN → zero features) and skipped the choice pipeline. Re-routed through `CharacterSheetClassUtils.getLevelFeatures()` + `addFeature()` (mirrors Level-Up) so ref levels resolve and prose choices queue; old-feature removal is class-scoped (multiclass-safe); pending choices process after the modal closes; passive effects re-aggregate.
* **(#4) Training in War and Song proficiency (S3):** The `hasTrainingInWarAndSong` flag was set but never consumed and `FeatureChoiceParser` had no list-choice extraction. Added generic single-pick "one of the following … of your choice: A, B, C, or D" skill-list parsing, plus an FRHoF-gated Martial Melee (no Two-Handed/Heavy) weapon-proficiency grant through the class-feature-effect lifecycle (resolved by a new `_weaponMatchesProficiencyDescriptor`; Ammunition property excludes ranged weapons). 2014 TCE Bladesinging + TGTT unaffected.
* **(#13) Wild Shape Transform regression (S4):** Root cause: the shared `_pShowBeastPicker` passed `{type, origin}` as the 2nd *positional* arg to `addCompanionFromBestiary(creature, type, origin, options)`, so `companion.type` became an object, never matched `"wild_shape"`, the before/after diff saw no new companion → Wild Shape use never spent (and Beast Master/Mount were silently mis-typed). Fixed in 3 layers: corrected the positional call site; defensive `_normalizeCompanionType()` in `addCompanion` (collapses objects/non-strings/empty → custom, preserves freeform labels); `_migrateCompanions()` repairs old saves on load. Transform now creates a WILD_SHAPE companion and spends exactly one use; Summon creates a FAMILIAR.
* **(#12) Bee zodiac bonus-action attack (S4):** Bee `getEffects()` returned only `{type:"info"}`. It now also emits a generic mechanical `{type:"attack", isRanged, isSpell, abilityMod:"wis", damage, damageType:"radiant", range:"60 ft.", actionType:"bonus"}` surfaced via a new `getActiveStateAttacks()` resolver merged into the Combat-tab attack list (dice-only `beeDamageDice` avoids Wis double-count; scales 1d8/2d8/3d8 at L3/10/14; survives save-load; disappears on deactivate).
* **(#14) Familiar summoned indicator (S4):** New pure `CharacterSheetClassUtils.getCompanionBadgeMeta()` drives a type-specific chip in `_renderCompanionsOverviewIndicator`; familiars get a distinct teal chip (border + uppercase label + reduced-motion-gated pulse) so a summoned familiar is unmistakable. Companion type/origin contract hardened and shared with #13.
* **(#11) Ranger reminder/section cleanup (S5):** New generic whitelist predicate `isPrimalFocusReminderAbility` (`kind ∈ {usable,passive}` && !`appliedElsewhere`) filters every reminder surface (Overview, Combat, and the Features card — a third leaking consumer) so methods (Singular Focus, Groundshatter) and already-applied effects (Pursuit, tagged `appliedElsewhere`) no longer show as "remember to use" reminders. Hunter's Dodge (and all ability names) now hoverable via `buildInlineEntriesHoverLink`. Enduring Traveler split into three bulleted notes.
* **(#5) Aasimar Celestial Revelation gating (S6):** `_addFeatureEntries()` dumped every race entry with no level gate, so a level-1 Aasimar got the level-3 Celestial Revelation immediately (the variant dimension was already correct — DataUtil flattens `_versions`/subraces). Added a generic anchored level-gate parser + bidirectional reconciler (`getFeatureUnlockLevel`/`updateRacialFeatures`); the builder gates by total level and Level-Up/Quick-Build re-apply newly-unlocked racial entries (no under-grant). Anchoring to the first text entry avoids false-gating L1 features whose prose mentions higher levels (Dragonborn Breath Weapon, Simic Animal Enhancement); correctly gates Goliath Large Form.
* **(#3) Bladesong INT for weapon attacks/damage (S7):** Weapon attack/damage ability mods were resolved without consulting active states. New single-source `getWeaponAbilityMod(attack)`/`getBladesongWeaponBonus(attack)` → MAX(weapon's normally-resolved mod, INT) when Bladesong is active, composing with finesse and gating out spell attacks. Applied at every attack surface, including the second main-sheet attack path in `charactersheet.js` and unarmed strikes; inactive behavior unchanged.

#### Integration notes (orchestrator)

* combat.js `render()` call-list: removed both `renderCombatArcaneArcher()` (S1, folded into resources) and `renderCombatFlanking()` (S2, folded into quick-states) — the one merge conflict, resolved as the union of two removals.
* combat.js attack functions (`_rollAttack`/`_rollDamage`/`_renderAttackItem`/`renderAttacks`) were touched by S7 (Bladesong mod), S4 (Bee active-state attack) and S1 (masteries display); auto-merged and verified coherent — `getWeaponAbilityMod` is the single ability-mod resolver at all sites and `getActiveStateAttacks` (Bee) is wired alongside.
* Known latent follow-up (out of round-6 scope, flagged by S6): `charactersheet-respec.js` species-change can still over-grant a level-gated race entry — a candidate for adopting S6's `getFeatureUnlockLevel`/`updateRacialFeatures` helpers in a future pass. (The other half of this note, `charactersheet.js` `_addRandomFeatureEntries`, is resolved: the random-character generator was a parallel build path and has been replaced by the spawner, which drives the real Builder/Quick Build engines.)


### Round 5 (surfaced during manual testing of the merged round-4 fixes)

* **(#10 generic) Limited-use / combat abilities misclassified as toggle "active states" (S1 — foundation):** Combat methods (Perceptive Stance, Shoulder Check, Legion Stance, Exploit Footing, Thread the Needle), arcane-shot options (Grasping Arrow), and the generic "Arcane Shot" name surfaced as toggle states. Established a generic taxonomy: `isCombatMethod()` and arcane shots/options never surface as generic toggles, and single/limited-use innate abilities surface as tracked resources (`interactionMode: "limited"`) via a new limited-use fallback, not toggles. New predicates `isArcaneShotActivatable` / `isLimitedUseResourceAbility` + hardened `detectActivatableFeature` toggle-gate.

* **(#5) Hover resolution failures (S2):** Many hovers threw `Failed to load renderable content for:` — TGTT subclasses (banneret, bladesinger, chronurgy, bladesinging, blood/graviturgy/enchantment/necromancy), TGTT optionalfeatures ("stamina enthusiast"), KaW combat methods ("iron will"). Root cause was DATA resolution (brew entities absent from the hover DataLoader cache), not hash construction. Fixed by `_registerLoadedHoverEntities()` (registers loaded brew entities post-copy-inheritance), source canonicalization (KaW→TGTT alias), and registering subclasses under their SUBCLASS source so hovers query the right source. Genuinely-unresolvable entries get a graceful inline-hover fallback (no thrown error / console spam).

* **(#11) Battle Tactics surfaced + (#10 Fighter) Fighter action economy (S3):** New dedicated Combat-tab Fighter section lists each Battle Tactic with optional-feature hovers, conditional attack/crit/advantage badges, and level-gated reaction rows. Second Wind / Action Surge reclassified as usable "combat" actions (no longer toggle states) with level-scaled uses and short/long-rest restoration; Tactical Mind classified passive (reminder row); Stamina Enthusiast implemented (+2 stamina max + alternate Second Wind stamina-regain mode at +PB).

* **(#6/#7/#8) Arcane Archer deep completion + (#12) Flanking (S4):** Arcane Archer "Lore" now grants both the prose "Arcana or Nature" skill choice and the cantrip choice via a generic `FeatureChoiceParser` → `pendingFeatureChoices` → option-button modal (identity-based suppression prevents double-granting). Arcane Shot reworked to a post-roll, Sneak-Attack-style per-option picker (auto-rolls damage/effects) via a new generic `_runPostAttackHooks` extension point on `_rollAttack`. Magic Arrow + Curving Shot surfaced as info notes. Flanking added as a strict-melee +2-to-hit toggle feeding the same `_rollAttack` bonus pipeline (`_getCombatLocalAttackBonus`), never leaking onto ranged.

* **(#16/#17/#18) Wizard features + subclasses (S5):** Root-caused #18 (Bladesinger/Bladesinging and 31 other subclasses granted ZERO features): `getLevelFeatures` parsed the subclass-feature level from `parts[last]`, but modern 7-part refs carry a display source (e.g. "FRHoF") → `parseInt`→NaN→0 features. New shared `getSubclassFeatureRefLevel(parts[5])` with NaN-guarded fallback routes all level-parse sites. Memorize Spell (#16) surfaced as a guided Short-Rest 1-for-1 swap. Wizard Specialties (#17) verified surfaced + granted at all 5 tiers (+ regression tests).

* **(#4) Druid resources rework (S7):** New discoverable Combat-tab Druid panel (Wild Shape uses + recharge + in-form beast; Transform/End; −/+; Wild Companion Summon; Zodiac active form + Choose/Dismiss; Manage → full modal). Every control has an explicit label + tooltip describing effect + use cost; modal clarity improved (helper text, clearer +/− tooltips). Active-States entry button relabelled "🐾 Manage Druid Resources…". Async picker re-entrancy guards prevent double-grants.

* **(#3/#9/#14/#15) Display overflow + species (S8):** Speed display + Resources panel overflow fixed (speed-scoped smaller font tier + `min-width:0`/`box-sizing`; resource/lore names break on word boundaries; rows wrap; bounded scroll). Aasimar speed gating healed via idempotent `_migrateConditionalSpeedModifiers()` (re-gates stale transformation-conditional fly mods on load). Healing Hands tracked as a curated single use (`{max:1, recharge:"long"}`) and classified as a limited-use resource (integration-reconciled with S1's taxonomy). Lore skill names wrap instead of truncating to "…". TGTT Tabaxi language UID "tabaxi|tgtt" resolves to a clean hoverable name via `resolveLanguageProficiencyName` at every grant site.

* **(#1/#2) Ranger follow-ups (S9):** Deft Explorer and Tireless no longer appear in the Ranger passive/situational reminders (round-4 over-inclusion regression — their effects already apply to the sheet). Ranger focus abilities now reach Overview ↔ Combat-tab parity.

* **(#13) Combat-tab layout pass (orchestrator integration-time):** Reconciled the four new Combat-tab sections (Fighter + Flanking LEFT, Druid RIGHT, plus existing Ranger/Arcane Archer) added by S3/S4/S7. Moved the always-visible Flanking toggle to sit directly beneath Weapons & Attacks (a to-hit modifier belongs with the attacks it modifies) instead of dominating the top of the column; sections remain user-reorderable via the layout system.



### Round 4 (manual-testing follow-ups)

* **Druid Resources module fails to load (regression from round-3 PR #29) — BLOCKER:** Opening the sheet threw `SyntaxError: Identifier 'e_' has already been declared` + `ReferenceError: CharacterSheetDruidResources is not defined`, leaving no Druid Resources modal (Wild Shape / Wild Companion / Zodiac Form fell back to the generic active-states list). Root cause: `charactersheet-druid-resources.js` was wired into `charactersheet.html` as a **classic** deferred `<script>` (copying `charactersheet-respec.js`). Classic scripts share one global lexical scope, and `respec.js` already declares a top-level `const {e_, ee} = globalThis`; druid-resources' own top-level `const {e_} = globalThis` was a second classic declaration → SyntaxError → the file never parsed → the global assignment at its end never ran → init's try/catch swallowed the ReferenceError and set `_druidResourcesEnabled = false`. jsdom imports the file as an ES module (own scope), which is exactly why the round-3 jest tests passed and could not catch this browser-only collision. Fix: converted the file to a real ES module (`export {CharacterSheetDruidResources}`), added `import {CharacterSheetDruidResources}` to `charactersheet.js`, and removed the classic `<script>` tag — its `const e_` is now module-scoped, so the collision is gone and init succeeds. Added a **structural guard test** (asserts charactersheet.js imports the module and the HTML does NOT load it as a classic script) since jsdom can't see the scope collision. (Noted latent twin: `respec.js` is the last classic `const e_` script — no current collision; migrating it to a module is optional future cleanup.) Tests: `CharacterSheetDruidResourcesModuleLoad.test.js` (4).

* **Druidic language not granted:** A Druid with the Druidic feature did not get "Druidic" in its languages (the grant is stated only in feature prose, which the feature pipeline doesn't parse for languages). Registered `"Druidic" → {type:"language", language:"Druidic"}` in `FeatureEffectRegistry._registerClassFeatures()` (same pattern as "Tongue of the Sun and Moon"), edition-neutral via name normalization; removal/respec/save-load all behave. Tests: `CharacterSheetDruidicLanguage.test.js` (7).

* **Primal Focus combat-tab display + placement (Ranger):** The Combat-tab Primal Focus panel had action-type badges ("Bonus Action"/"Passive"/"Method") overlapping the name and description columns, and sat at the bottom of the tab. Reworked the ranger ability rows to a 2-row grid (`name | badge` then full-width description) with `min-width:0`/overflow-wrap so nothing collides at any `[data-textsize]`, and moved `#charsheet-combat-ranger-section` into the Combat tab's right column. Tests: covered in `CharacterSheetRangerPassiveReminders.test.js`.

* **Overview ↔ Combat-tab parity (Ranger):** The Combat tab showed much richer info than the Overview. Added a new Overview Defenses section (`_renderOverviewDefenses()` + `#charsheet-overview-defenses-section`) driven by the canonical `getEffectiveDefenses()`, bringing the Overview's defensive info in line with the Combat tab without sharing DOM ids. A `_applySectionOrder` tweak appends new/unknown sections deterministically. Tests: `CharacterSheetLayoutApplySectionOrder.test.js` (2).

* **Ranger features not marked anywhere (e.g. Enduring Traveler):** Several passive/situational Ranger features (Enduring Traveler called out) weren't surfaced to the player. Added `CharacterSheetClassUtils.getRangerPassiveReminders(calcs)` and extended `_renderOverviewRanger()` to render passive/situational reminders (incl. Enduring Traveler) with source + level attribution. Tests: `CharacterSheetRangerPassiveReminders.test.js` (10).

* **Fighter subclass tradition choice double-spawns in QuickBuild:** For a Fighter whose subclass grants a tradition CHOICE (Champion/Battle Master/Arcane Archer/Purple Dragon Knight), the combat-methods step rendered BOTH the base "Combat Methods" picker (all 17) AND the subclass-choice picker — same picks twice. LevelUp had the identical double-offer; Builder is unaffected (builds at L1, subclass is L3). Fixed with a single resolver (troubleshooting I5 spirit): added `replacesBase: true` to the 4 Fighter pools in `SUBCLASS_TRADITION_CHOICE_POOLS` and a new `CharacterSheetClassUtils.shouldSuppressBaseTraditionPicker()` that QuickBuild and LevelUp both call to suppress the base picker when the subclass choice replaces it. Monk additive pools (Open Hand/Debilitation/Kensei) get no flag → base picker stays. Tests: `CharacterSheetSubclassTraditionSuppression.test.js` (15).

* **QuickBuild Fighter immediately after Builder crashes (`Fighter_2`):** `_resetSelections()` rebuilt `_selections` but omitted the `classFeatProgression` map the constructor seeds; since both entry points call `_resetSelections`, the field was always undefined, and `_buildHistoryEntry` indexed `undefined['Fighter_2']` before its `|| []` fallback (Fighter→L2 doesn't hit the lazy initializer). Fix: seed `classFeatProgression: {}` in `_resetSelections` (one line, matches the constructor). Tests: `CharacterSheetQuickBuildResetSelections.test.js` (4).

* **Arcane Archer arcane-shot system (TGTT Fighter subclass):** The subclass had no implementation of (a) arcane-shot OPTION choices, (b) usage tracking, or (c) a Combat-tab area. Root cause for (a): `getOptionalFeatureGains` (class-utils) and QuickBuild's `_getOptionalFeatureGains` only read CLASS-level `optionalfeatureProgression`, so subclass progressions never surfaced — both are now subclass-aware (merge the active subclass progression with an overlap-guard skipping `CTM:*` and any featureType shared with the class level). Arcane Shots now surface at L3=2/7=3/10=4/15=5/18=6 ("learn N", no replace — official AA has none). (b) a clamped Arcane Shot resource recharges on short OR long rest, with Ever-Ready Shot (L15) regain-on-initiative; DC uses the spell-save (TGTT CON / official INT). (c) a self-contained `renderCombatArcaneArcher()` Combat-tab section (LEFT column, to stay clear of the Ranger right-column panel). Bonus: the subclass-aware gains also fix previously-broken pickers for Battle Master (MV:B), Rune Knight (RN), Four Elements (ED), and Swords Bard (FS:B); Champion (FS:F) intentionally unchanged. Tests: `CharacterSheetArcaneArcherShots.test.js` (23).

* **Speed breakdown modal overflows:** With many speed components (walk+fly+swim+climb+burrow) the breakdown spilled past the modal because the scrollable-scroller rule only applied to `.ve-w-100` modals (which the speed modal isn't). Presentation/CSS-only fix: marked content with `charsheet__speed-modal-content`, scoped a bounded scrollable rule to it (mirrors the proven `.ve-w-100` pattern), moved Close into a pinned footer, and replaced an inline `font-size` hack with a `--secondary` class. `getSpeedBreakdown`'s data shape and the emoji-speed setting were not touched. Tests: `CharacterSheetSpeedModalLayout.test.js` (6).

* **Aasimar innate flight speed:** Aasimar showed a flying speed even out of their transformation mode, because "Celestial Revelation → Heavenly Wings" ("Until the transformation ends, you have a Fly Speed equal to your Speed") parsed into an always-enabled equal-to-walk fly modifier. Fixed in the speed computation (display-agnostic): `_extractCondition` now recognizes transformation/temporary-mode phrasing, and the `equalToWalk` branch of `_processFeatureModifiers` respects `mod.conditional` (starts disabled, carries the conditional text) like the normal-modifier branch. Base Aasimar now has no fly speed; activating the mode grants fly = walk; deactivating removes it. Feeds both the Overview line and the speed modal. Tests: `CharacterSheetAasimarFlight.test.js` (8).

### Round 3 (manual-testing follow-ups)

* **Speed modifiers shown as "Custom Modifier" (Ranger):** In the speed breakdown, the Rover/Roving and Pursuit bonuses were lumped under a single anonymous "Custom Modifier" line. Fixed with the same pattern as the round-2 skill-breakdown fix: `getSpeedBreakdown` now itemizes one component per named speed modifier (by `mod.name`) via a new `_getSpeedNamedModifierComponents` (mirroring `_getSkillNamedModifierComponents`), emitting a residual generic "Custom Modifier" row ONLY when the aggregate ≠ the itemized sum, preserving the invariant `breakdown.total === getSpeedByType()`. Pursuit already emitted with a name (no source-emission bug). Bonus: fixed a pre-existing `equalToWalk` non-walk breakdown invariant violation (now a named "= walking speed" floor component). Lunaria walk now reads Base 40 / Roving +10 / Pursuit (Predator Focus) +10 = 60 with named rows. Tests: `CharacterSheetSpeedBreakdownItemized.test.js` (10).

* **Ranger prey/predator mode actions + undisplayed features:** The Prey/Predator mode abilities (from the `getPrimalFocusModeAbilities` catalog) were not surfaced as usable/known to the player. Now fully surfaced on the Combat tab: usable rows get action-type badges + tracked uses (Hunter's Dodge), Focused Quarry gets a toggle, and passive/at-will rows render as focus-gated reminder rows (no fabricated numbers). Granted combat methods are made attributable and usable (see next entry). Tests: `CharacterSheetCombatRangerFocus.test.js` (20).

* **Combat methods unattributed in Features tab (Ranger):** The focus-granted combat methods worked mechanically but rendered as plain text with no hover, info, or tradition attribution. Added `partitionClassFeaturesForDisplay` (buckets auto-granted combat methods into their own group), `_renderFeature` now shows the tradition + "Focus: predator/prey" badge, `_getFeatureDescription` renders entries when no stored description exists, and `_getFeatureHoverLink` routes definite combat-method shapes (keyed on `_entityType === "combatMethod"` / CTM codes — not `_autoGranted` alone) to the combat-methods hover page via `UrlUtil.URL_TO_HASH_BUILDER` (troubleshooting J8). Lunaria shows Singular Focus [Unerring Hawk] + Groundshatter [Arcane Knight] with tradition.

* **Focus mode missing from Combat tab (Ranger):** Primal Focus mode (Predator/Prey) was not shown on the Combat tab and couldn't be switched there. Added a new `renderCombatRanger()` + Combat-tab section: current-focus badge, a Predator/Prey switch (consumes a Focus Switch, then saves + re-renders), Hunter's Dodge / Focused Quarry controls, and the full focus-gated mode-ability list. Listeners attach to freshly-created elements per render (no document-level pileup).

* **Druid resource modal (Wild Shape / Wild Companion / Zodiac Form):** These three Druid abilities used the generic Active-states modal, a poor fit. Added a purpose-built **Druid Resources** modal (new standalone `charactersheet-druid-resources.js` module) that tracks Wild Shape uses (spend/restore with floor/ceiling + `feature.uses` sync), models Wild Companion as consuming exactly one Wild Shape use (blocked at 0), and handles Zodiac Form selection + activation atomically via `activateZodiacFormUsingWildShape` (spend/activate/hover-entity/Wild-Shape↔Zodiac exclusivity/0-use abort). The generic active-states system is **untouched** — the three rows are filtered only at the two UI consumers, gated on `_druidResourcesEnabled`, so non-Druid active states are unaffected. State additions are all new methods; old saves load clean. Replaced the orphaned `_onWildShape`/`_onWildCompanion` handlers (removed at integration). Tests: `CharacterSheetDruidResourceModal.test.js` (27).

* **Forced spell pick on multiclass:** The multiclass level-up modal (`_pShowMulticlassChoices`) blocked Confirm on under-filled spell/cantrip pools — the only outlier (regular LevelUp, Builder, and QuickBuild were already non-gating). Removed the two length-gated `return` blocks and marked the spell/cantrip entries "(optional)". Skipping is safe: `_applyMulticlass` only adds spells present in the passed arrays (empty → no phantom spells), per-class `spellsMax`/`cantripsMax` derive from class progression so a skip leaves `count < max` = room, and deferred picks fill later via the round-2 per-class Spells-tab chip. The round-2 `choices.multiclassProficiencies` history record is preserved. Tests: `CharacterSheetMulticlassSpellSkip.test.js` (14).

* **Senses not displayed anywhere:** Sight/darkvision/blindsight/truesight/etc. were not shown on the sheet despite features/items granting them. Reworked the existing (hidden) `#charsheet-senses-section` to render generically from the canonical `state.getSenses()` via a new `buildSensesDisplay` helper (iterates whatever sense types/ranges are returned, incl. round-2 Ranger senses like Apex Sentinel blindsight), with a muted "Normal vision" fallback when none. All DOM-built (no innerHTML). Passive Perception intentionally stays with the passive scores. Tests in `CharacterSheetOverviewSensesSpeed.test.js`.

* **Optional emoji speed labels (default ON):** Long speed strings (walk/fly/climb/swim/burrow) now use compact emoji labels by default. New `speedEmojiLabels` setting (default ON via `!== false`, wired into a new "Display" settings section + persistence round-trip): ON → 🚶/🦅/🧗/🏊/⛏️ icons; OFF → the exact legacy word string. Accessible: aria-hidden emoji, per-segment + container aria-label/title in words, canonical `data-speed-text` on `#charsheet-disp-speed`. Bonus: fixed a pre-existing display-only 2024-exhaustion double-subtraction in the speed render (`getSpeed()` already applies −5/level; the old render subtracted again on walk — now it only annotates `(-N)`; no modifier/breakdown touched). Tests: `CharacterSheetOverviewSensesSpeed.test.js` (24). (E2E `CharacterSheetPage.getSpeed()` updated to read `data-speed-text` since emoji is default-ON.)

* **No way to raise / set an ability score's maximum:** Custom abilities had no "increase/set ability max" option and there was no general channel, despite class capstones using it (Barbarian Primal Champion → STR/CON max 24; Epic Boons → max 30). Added a generic `{type:"abilityMax", ability, mode:"increase"|"set", value}` effect and `getAbilityScoreMax(ability)` returning the effective cap (base 20, raised by active ability-max effects, hard ceiling 30; stacking = `min(max(20, …, highestSet) + Σincreases, 30)`, "set" raise-only). `getAbilityScore` clamps to it (clamp gated behind the existing `enforceAbilityScoreCap` setting, default off, so old saves behave exactly as today — a 1-line flip to always-on later; `getAbilityScoreMax` always returns the number regardless). Exposed through **both** custom abilities (a new "Ability Maximums" group) **and** the feature/effect pipeline (`_applyFeatureEffect` `case "abilityMax"`) so capstones/feats/items use the same channel; Primal Champion wired as proof. Backward-compatible defaults; teardown reverts the cap. Tests: `CharacterSheetAbilityScoreMax.test.js` (33).

### Round 2 (manual-testing follow-ups)


* **Roving — no climb/swim speed (Ranger):** Roving's "Climb Speed and a Swim Speed equal to your Speed" never surfaced because the per-type speed parser dropped the second clause of the conjoined phrasing and the grant mutated base speed (so a base-0 type stayed 0). Fixed with a dedicated equal-to-walk clause scanner (`_applyEqualToWalkClauses`) that parses the conjoined climb+swim phrasing, and by making `equalToWalk` a **pure derived named modifier** (removed the base-speed mutation in `_processFeatureModifiers`) so `getSpeed()`/`getSpeedByType()` surface climb+swim even at base 0, teardown reverts cleanly, and innate speeds are preserved. Overview now shows both. Covered by `CharacterSheetRovingSpeed.test.js` (10 tests).

* **Specialty hover style (Ranger):** The round-1 specialty hover used an inline `ve-help-subtle`/`data-vet-entry` span (Build-Shelter style); the preferred style is the Beast-Friend class-feature link hover. Added a source-aware, level-agnostic fallback in `findLoadedFeatureEntity` **gated on `isFeatureOption`** (normal features keep strict level matching), with `_getFeatureHoverLink` building the hash from the resolved entity's canonical level via `UrlUtil.URL_TO_HASH_BUILDER` (never inlined — troubleshooting J8). One generic path for all specialties. Covered by `CharacterSheetSpecialtyHoverLink.test.js` (8 tests, incl. hash-build correctness, source-gating, multiclass non-resolution).

* **Primal Focus modes/abilities + L6 granted methods (Ranger):** The level-1 feature's mode abilities and the level-6 upgrade's granted combat methods were neither implemented nor offered. Added a declarative `getPrimalFocusModeAbilities(mode, {upgrade1/2/3})` catalog (usable/passive/method, gated by unlocked L6/10/14 flags), surfaced in the Primal Focus panel (usable rows with action-type badges, a Designate/Clear-Quarry control for Focused Quarry, passives/methods as reminder rows; only current-mode + unlocked show; re-renders on switch). The L6 upgrade now grants combat methods: `resolveGrantedCombatMethods` stamps `_autoGranted`/`_grantedByFeatureUid`/`requiresFocus`, and a new `reconcileGrantedCombatMethods()` re-hydrates missing grants on old saves (Lunaria's Singular Focus/Groundshatter), tears down only auto-granted methods on granter-removal/mode-change while preserving co-owned manual grants, and is hooked at the end of `applyClassFeatureEffects` + page `_reconcileClassFeatures` (covers load/levelup/leveldown/respec/mode-switch). Use-time enforcement via `isCombatMethodFocusBlocked()` drives both the disabled button and a guard in `combat.js _useMethod`. Passive reminders (Hunter's Insight, Relentless Momentum, Charging Strike, Deflection, Unimpeded, Blood Scent, …) surfaced as legible rows. Covered by `CharacterSheetPrimalFocus.test.js` (16 tests).

* **Other Ranger features undisplayed/miscounted (Ranger):** Several TGTT Ranger features were not surfaced or had wrong use counts (the generic uses-parser mis-read Healing Salves' "1 + WIS" doses and Expert Foraging's "PB" yield as the feature's uses, and found nothing for Ephemeral Insight). Added `_getCuratedFeatureUses` (TGTT-source-gated) encoding once/long-rest CREATION tracking for Healing Salves, Expert Foraging, Poisons and Antidotes, See the Unseen, Master Tracker, and Ephemeral Insight — applied in **both** `addFeature` and `recalculateResourceMaximums` so a later WIS/level recalc can't re-inflate. Situational/passive features (Ear to the Ground, Uncanny Tracker, Infallible Bearing, Herbal Bitters) display as reminders with no misleading counter. Covered by `CharacterSheetRangerFeaturesAudit.test.js` (7 tests).

* **Zodiac Druid month forms incomplete (Druid):** Several Circle-of-the-Zodiac month forms didn't fully apply (e.g. Octopus didn't increase reach). Audited all 12 forms; the rest were already correct. Octopus's +5 ft reach now flows through the **shared** reach path (declarative `{type:"reach", value:5}` active-state effect aggregated by `getReachContributions()` → Overview reach chip + every melee attack), not a parallel mechanism. Aurochs "one size larger for carry" wired via a new carry-only `{type:"carrySizeBonus"}` (does not change combat `getSize()`). A guarded `_migrateZodiacForms()` re-derives `customEffects` on load (heals old saves missing reach) without speed compounding. Covered by `CharacterSheetZodiacForm.test.js` (48 tests).

* **Zodiac form Active-state hover (Druid):** A chosen month form's Active state showed the correct icon but its hover pointed to the general feature. Added canonical `entries[]` to all 12 form defs plus a pure `getZodiacFormHoverEntity(state)` that renders an inline entries hover (`Renderer.hover.getInlineHover`) for the specific chosen form; both Overview and Combat render paths now hover the correct form. (Self-contained — does not touch `findLoadedFeatureEntity`, so no collision with the Ranger specialty-hover fix.)

* **Reach not live / not used in combat:** Abilities that modify reach didn't update the Overview immediately and Combat attacks ignored character reach. Added the shared reach contract: `getReachContributions()` aggregates every reach source (accepts `{type:"reach",value}`, `{type:"bonus",target:"reach"}`, and any `{target:"reach"}`), `getReachBonus()`/`getMeleeReach()` derive from it, the Overview reach chip updates reactively, and Combat melee attacks honor the character's effective reach (`getAttackReach`). This is the foundation the Octopus-form reach consumes. Covered by `CharacterSheetReach.test.js`.

* **Respec — cannot remove a class's first level when multiclassed:** The level-1 history entry conflated all build choices (class, race, background, ASI), and removal was blocked at level ≤ 1, so neither class's first level could be peeled on a multiclass character. Split the data model: a new `_data.characterBase` holds ONLY origin user-choices (race/background) independent of any class level, and `_data._firstClassStartGrants` records the chronological-first class's starting proficiencies — so the L1 history entry becomes a pure class-level record removable for either class. A backward-compatible load migration (`_migrateBaseChoices`, renamed from `_migrateRaceBackgroundToHistory`) synthesizes the base node from legacy L1 choices once (guarded by `characterBase.v`) and strips them from L1. Removing the total-level-1 slot promotes the new chronological-first class's starting proficiencies (`applyFirstClassStartingProficiencies`, never stripping a save independently granted by a feat/feature). New Respec UI adds a non-removable Base card (species/subrace/background + origin choices, each editable) and shows removable first levels per class branch. `charactersheet-levelup.js _applyMulticlass` now records a removable history entry so the second class's first level is also removable. Covered by `CharacterSheetRespecBaseNode.test.js` (9 tests) plus updated history/remove-level/race-background suites.

* **Invocation feat-granting (Warlock):** "Lesson of the First Ones" (and any optional feature carrying a feat grant) did not offer the feat choice. Fixed so the optfeature's `featProgression` is honored, not just class-level feat progression (troubleshooting L8) — the QuickBuild/optfeature flow now surfaces the feat picker when an invocation grants a feat. Covered by `CharacterSheetQuickBuildOptFeatureFeatGrant.test.js`.

* **Combat Resource modal scroll / overview overflow & spacing (UI):** (a) With many combat resources the modal required scrolling and bottom resources (Sneak Attack, Focused Quarry) became inaccessible — fixed the modal layout so all resources stay reachable. (b) At certain font sizes Overview elements overflowed (Inspiration box, the "PASSIVE" skills label, class statistics in the active-features modal). (c) The "missing spaces" between adjacent stat items ("Method DC: 15Stamina Pool: 8", "Save DC: 15Attack: +7Ability: Wisdom", "10/5ft.LONG", "400lb.PUSH/DRAG/LIFT") was **not** string concatenation — the markup used Bootstrap spacing utility classes (`mr-3`/`ml-1`/`mb-2`/`py-2`) that are undefined no-ops in this fork's CSS. Fixed the four reported components with em-based margins/gaps (CSS-only) so they separate at all text sizes while keeping the "10/5" ratio tight. Covered by `CharacterSheetOverviewSpacing.test.js`. (FYIs: the Combat Methods header text doesn't scale with `[data-textsize]` — pre-existing cosmetic; ~30–50 other latent dead-utility spots left un-shimmed to avoid regression surface.)

* **Favourite spells — single DC/attack/ability (multiclass):** Favourited spells in the Overview showed one save DC, attack bonus, and ability even for a multiclass spellcaster. Now each favourited spell resolves its DC/attack/ability from its own class via the per-spell casting-ability seam, so a Ranger/Druid (or INT/WIS multiclass) shows the correct numbers per spell. Covered by `CharacterSheetMulticlassSpellcasting.test.js`.

* **Hit dice wrong & not editable (multiclass overview + short rest):** Overview hit dice were wrong for multiclass characters and out of sync with the Short Rest pool, and couldn't be adjusted from Overview. Made `_data.hitDice = {d8:{current,max}, d10:{current,max}, …}` the single source for both the Overview tab and the Short Rest modal. `_recalculateHitDice()` is now spent-preserving and idempotent (max derived from class levels per die type; current = clamp(max − spent)); added `adjustHitDieCurrent(type, delta)` and `getLargestSpendableHitDieType()`. Fixed a multiclass-add off-by-one (`ClassUtils.updateHitDice()` now delegates to `recalculateHitDice()` instead of a blind +1, so Druid 3 no longer reads d8 4→4 incorrectly) and a Use-Hit-Die double-heal. A backward-compatible load migration reconciles drifted/off-by-one and legacy saves (Lunaria d8 4→3, spent preserved). Overview shows one accessible −/+ row per die-type pool. Covered by `CharacterSheetHitDice.test.js` (18 tests).


* **Hunter's Prey (option not surfaced; bonus damage never reached attack rolls):** Although `huntersPrey` state existed (see prior entry), the chosen option was not displayed anywhere prominent and its mechanical effect never reached a damage roll — Colossus Slayer's `1d8` (and the Predator-only Focused Quarry die) were computed in `getFeatureCalculations` but no combat code consumed them, and the option could only be inspected on the Features tab. Fixed architecture-first by adding a generic, data-driven **weapon-damage-rider** pipeline: `getFeatureCalculations().weaponDamageRiders` exposes one entry per *currently-active, option-gated* rider — Colossus Slayer (`1d8`, emitted **only** when `getHuntersPreyOption()==="colossus"`) and Focused Quarry (scaling `1d4→1d6→1d8→1d10` by Ranger level, emitted **only** in Predator focus). `charactersheet-combat.js` renders one Sneak-Attack-style toggle per rider (READY/OFF/USED), folds the enabled dice into the damage total (crit-doubling aware via `_parseDamage`), and enforces **per-rider** once-per-turn bookkeeping keyed by `rider.id` + combat round (Sneak Attack keeps its own independent flag). Riders are **manually** enabled (never auto-applied) because "target below its hit-point maximum" / "is your Quarry" are not knowable from attack data. A new **overview Ranger panel** (`charsheet-overview-ranger-section` + `_renderOverviewRanger()`) prominently shows the active Hunter's Prey option and its effect text alongside Primal Focus; the option itself remains swapped via the rest modals (display-only in the overview to preserve the rest-swap gate). Stale rider toggles are pruned whenever the available rider set changes (e.g. after a Primal Focus / Hunter's Prey switch). Verified against the real Lunaria fixture: with Colossus Slayer active, both the Colossus Slayer `1d8` and Predator Focused Quarry `1d6` riders surface and gate correctly; switching to Horde Breaker / Giant Killer removes the Colossus Slayer rider. Covered by `CharacterSheetRangerTGTTFeatures.test.js`.

* **Primal Focus (modes/upgrades inert; no Predator/Prey toggle; not selectable at long rest):** Primal Focus behaved as a generic activatable resource that did nothing — its two modes (Predator/Prey) and their per-tier upgrades had no mechanical effect, "using" it did not toggle modes, and the mode could not be chosen at long rest. Root causes: (1) mode-specific class-feature effects (Pursuit's +10 speed in Predator, Terrain Defense's AC/DEX-save bonus in Prey) were emitted with a `"while …"` conditional string, which the persisted-effect pipeline's brittle heuristic stored as permanently **disabled**, so they never applied even in the matching mode; (2) `switchPrimalFocus()` / `setPrimalFocusMode()` did not re-run `applyClassFeatureEffects()`, so derived speed/AC/saves were never recomputed on a mode change; (3) existing saves (e.g. Lunaria) still carried a stale `uses:{current:4,max:4,recharge:long}` on the feature plus junk text-parsed speed modifiers. Fixed architecture-first by completing the **existing persisted effect pipeline's lifecycle** (no parallel `getSpeed`/`getSenses` consumer — that would double-count): mode-gated effects are now emitted **without** a `"while"` conditional and only for the **active** mode, and `_applyFeatureEffect` enables them based on the current mode; `switchPrimalFocus()`/`setPrimalFocusMode()`/long-rest selection trigger a full clear-and-re-apply (`_recomputePrimalFocusEffects()`), which is idempotent and non-double-counting. A guarded `_migratePrimalFocus()` strips the stale `uses`/orphan resource and the junk speed modifiers from existing saves. The long-rest modal gained a **free** Predator/Prey selector (`_buildPrimalFocusModeSection`, no switch consumed), and the overview Ranger panel shows the active mode with Predator/Prey switch buttons (which consume a Focus Switch, matching the in-play toggle mechanic) plus Hunter's Dodge uses in Prey. Verified on the real Lunaria (Ranger 6) fixture: walking speed is **60 in Predator** (base 40 + Roving +10 + Pursuit +10) and **50 in Prey** (Pursuit reverts cleanly, Roving preserved — no double-count); the stale `uses` is removed on load. **Migration note:** existing characters have their stale Primal Focus `uses`/resource and duplicate text-parsed speed modifiers cleaned automatically on first load. Covered by `CharacterSheetRangerTGTTFeatures.test.js`.

* **Many Ranger / Hunter features unimplemented (no sheet effect):** A broad set of TGTT Ranger and Hunter subclass features had no mechanical effect or display — most visibly *Tireless* (level 5) and several mid/high-level features. Audited the full TGTT Ranger feature list (levels 1–20) against the homebrew data and wired the quantifiable ones through the existing calc + persisted-effect pipelines, leaving narrative specialties as accurate display-only text (no fabricated numbers). Highlights: **Tireless** now grants a temp-HP resource with uses = **Wisdom modifier (min 1)** for TGTT (was incorrectly proficiency bonus) and `1d8 + WIS` temp HP, surfaces as a combat action, and reduces exhaustion by 1 on a **short rest** (rest modal); two latent `FeatureUsesParser` bugs were fixed generically in the process — the "equal **to** your … modifier/proficiency bonus" phrasing required the word "to" (TGTT Tireless reads "Uses equal your Wisdom modifier"), and recharge detection grabbed **any** "short rest" mention (Tireless's unrelated exhaustion clause), now tightened to prefer the rest type tied to a *uses-regain* clause. An idempotent `_migrateTirelessUses()` backfills uses + a synced mirrored resource on older saves. **Enduring Traveler** (L4), **Ephemeral Insight** (L8), **Unrivaled Pioneer** (L9: INT & WIS save proficiency + Nature/Survival reliable-10 floors, with expertise left as a surfaced user-pick rather than auto-granted), **Infallible Bearing** (L13), **Penetrating Senses** (L14: see-invisible / illusion / shapechanger flags — explicitly **not** truesight), **Apex Sentinel** (L17: self 60 ft blindsight via the senses pipeline), **Battle Instincts** (L18: surprise immunity / unbreakable concentration / retaliation reaction flags), and **Apex Focus** (L20: doubled-speed / no-weapon-disadvantage / per-turn temp-HP flags + a +2 AC toggle while not in heavy armor) are now calculated and displayed. The classic/XPHB-only **Feral Senses** (L18) and **Foe Slayer** (L20) are now correctly gated `!isTGTT` so TGTT Rangers (which replace them with Apex Sentinel/Battle Instincts/Apex Focus) no longer receive them. Combat-action "Use" now syncs a feature's mirrored resource via `setFeatureUses` so Tireless can't double-track. Covered by `CharacterSheetRangerTGTTFeatures.test.js`.

* **Respec multiclass (linear tree → per-class branches):** Respec modeled level progression as a single chronological list of *total* levels `1..N`, and the Remove (−) button was offered **only** on the global-last total level. For a multiclass character you could therefore only ever peel back the most-recently-added class — there was no way to remove the last level of the *other* class (e.g. drop Lunaria's most recent Druid level while keeping Ranger 6 intact, or vice-versa). Fixed generically (architecture-first) by branching the model and UI **per class**. State layer (`charactersheet-state.js`): the old `removeLastLevel()` teardown was extracted into a private `_removeLevelEntry(targetEntry)` that reverses *one* history entry's recorded choices, removes that class's top-level features (matched by `className` **and** `classSource` + class level), tears down the subclass when the class drops below its subclass level, decrements/removes the class, removes the history entry, **re-indexes** every later history entry's total `level` down by 1 (so clean non-legacy characters stay contiguous and the HP/hit-dice/slot recalc paths keep working), then recalculates HP/hit dice/spell slots/effects/unarmed/XP and caps current HP. `removeLastLevel()` now delegates to `_removeLevelEntry(globalLastEntry)` (re-index is a no-op there → zero regression to single-class respec). New `removeClassLastLevel(name, source)` + `getRemoveClassLastLevelPreview(name, source)` target an arbitrary class's **max-total-level** history entry (`_getClassTopLevelEntry`) and drive the confirm modal. A per-target safety guard (`_canRemoveClassLevel`, replacing the blanket `isLegacyCharacter()` gate) allows removal only when the class's recorded entries provably end at its current top class level — allow if EITHER (a) the class's recorded-entry count `=== classEntry.level`, OR (b) every total level above the class's max entry is recorded — else block "incomplete top-level history". This lets a legacy/partial character like Lunaria (Ranger passes via (a) `6===6`; Druid passes via (b) nothing recorded above total 9) peel back each class's recorded top levels, while still refusing provably-unsafe removals (e.g. a Fighter 5 with only totals 1–3 recorded). UI layer (`charactersheet-respec.js`): single-class characters keep the **unchanged** linear timeline; multiclass (`getClasses().length > 1`) renders one **branch** per class — header (class name, "Levels 1–K", subclass) + that class's level cards, mapping class level → history entry by assigning the class's entries to its **top** class levels (best-effort "no history recorded" cards for legacy gaps). The Remove (−) button is shown on each branch's **last** class level, gated by `getRemoveClassLastLevelPreview(...)`, and the confirm modal (`_showRemoveLevelModal`, generalized to take a preview + a remove callback) routes to `removeClassLastLevel(...)` → `renderCharacter()` + `saveCharacter()` + `render()`. The container's single timeline `::before` line is suppressed via a `--branched` modifier class (avoids a `:has()` dependency); per-branch lines come from `.charsheet__level-branch-entries::before`. **Migration note:** total-level re-indexing on interior removal mutates only the in-memory/saved `levelHistory[].level` ordering — **no schema change**; `feat.classFeatProgression.level` is a **class** level and is deliberately *not* re-indexed (it tracks class-level provenance, not total level — conflating the two corrupts feat provenance). **Known limitations:** the subclass-selection level used by teardown is a hardcoded helper (`_getSubclassSelectionLevel`: 3 for 2024/TGTT/most classes, 1 for Cleric/Sorcerer/Warlock/Wizard) inherited unchanged from the original `removeLastLevel` — it could disagree with data-driven level-up for a class that grants its subclass at level 2; the per-class suffix-mapping display is exact for complete or missing-prefix histories but best-effort for middle-hole histories; total-level-gated choices (e.g. a Thelemar L4 ASI+Feat) survive interior re-index applied (the character stays internally consistent); and `removeFeat` does not reverse every `applyFeatBonuses` side-effect (fixed save/skill proficiencies, immunities) — all pre-existing. Verified end-to-end in `charactersheet.html` with Lunaria (removing Druid 3 left Ranger 6 Hunter untouched; total 9→8). Covered by `CharacterSheetRemoveClassLevel.test.js` (17 tests) with no regression to the existing `CharacterSheetRemoveLevel` suite (37 tests).

* **Respec — removing a subclass-bearing level:** A subclass is granted at an *interior* class level (e.g. Druid 3 Circle of the Zodiac while you're Ranger 6 / Druid 3), so under the old global-last-only model the subclass-granting level was simply **unreachable** — there was no state-level guard *blocking* subclass removal (the existing `removeLastLevel` already tore a subclass down correctly when the subclass level happened to be the global-last), the level just could never be the global-last for the non-trailing class. The per-class branch model (above) makes each class's last level removable, which transitively makes the subclass-granting level reachable; this entry tracks the **clean teardown + restore** that removal now performs. `_removeLevelEntry` tears the subclass down when the class drops below its subclass-selection level (condition evaluated **pre-decrement**: `subclass && (classLevel <= 1 || (classLevel - 1) < subclassSelectionLevel)`), removing the subclass's features (filtered by subclass name **and** source to avoid same-name PHB/XPHB/TGTT collisions) and clearing both `classEntry.subclass` and `classEntry.subclassChoice` (the prior code cleared a non-existent `_data.subclassChoices` map — the choice actually lives on the class entry — so the choice leaked; now fixed). **Restore-on-re-add is automatic:** because removal nulls `classEntry.subclass`, the level-up path's `needsSubclass = levelGrantsSubclass(level) && !classEntry.subclass` re-prompts for the subclass when that level is re-added — no special restore code. The removal **preview** (`getRemoveClassLastLevelPreview`) surfaces `willRemoveSubclass` + `subclassName` + the features being torn down so the confirm modal warns the player. Teardown was also **extended** beyond the original `removeLastLevel` set to reverse every reversible recorded field on the entry — added `classFeatProgressionFeats` (each granted feat, e.g. Fighting Style), `spellSwap` (remove the `added` spell, restore the `removed` one), and the `subclassChoice` clear — alongside the already-handled feat/ASI/optional-features/feature-choices/expertise/languages/scholar/spellbook-spells/combat-traditions/weapon-masteries; level-up's `spellSwap` recording was upgraded to persist fuller `removed` metadata (level/school/ritual/concentration/prepared) so restore is faithful (best-effort `level: 1` fallback for pre-existing saves that lack it — affects spell *display/categorization* only, since slot math is class-derived). Skills/proficiencies remain a documented pre-existing limitation (recorded only at level 1, which is unremovable). Verified end-to-end with Lunaria: removing Druid 3 reported `willRemoveSubclass: true`, tore down "Circle of the Zodiac" + Star Map, left Druid at level 2 with `subclass: null` (re-level to 3 re-prompts), and never touched Ranger. Covered by `CharacterSheetRemoveClassLevel.test.js` (subclass-teardown, restore-on-re-add, and subclass short-name collision tests).

* **Forest Sage (one spell instead of two; Arcana/Nature don't use Wisdom):** Forest Sage (Humblewood Tales partnered content, not in committed data) is a half-feat that (a) grants a choice of **two** druid/wizard spells and (b) lets you use **your choice of Intelligence or Wisdom** for Animal Handling, Arcana, Nature, and Survival checks. Two independent root causes. **(a) Spell count:** `SpellGrantParser._addSpellRef` ignored the `count` on a choose-block, always emitting a single `requiresChoice` pending entry — the Features-tab "Prepping for next level" flow (pending-pipeline only) therefore prompted once. Fixed generically: `_addSpellRef` now emits `count` (default 1, clamp ≥1) pending choices per string choose-block, benefiting every flow that uses the pending pipeline. A latent **double-grant** also existed because the progression flows (Level-Up / Quick-Build / Builder) run an inline spell picker (`buildFeatChoicesSpec` + `applyFeatBonuses`, which already honors count) **and** call `addFeat → _processFeatureSpells` (pending pipeline). Fixed with a new `addFeat` opt `skipAdditionalSpellChoices`, passed by the three progression flows **gated** on `CharacterSheetClassUtils.hasCollectedInlineSpellChoices(feat)` (true iff the feat's `choices`/`_featChoices` carry a non-empty `spells`/`cantrips` array) so respec/fallback paths that never ran the picker still get pending choices (no zero-grant). The skip is **surgical** — `_processFeatureSpells` suppresses only `requiresChoice` entries whose `choiceFilter` is a **string** (exactly what the inline picker collects); object-shaped choose blocks (e.g. Initiate of High Sorcery's `innate._.daily` `{choose:{from:[…]}}`) are NOT collected inline and keep flowing through the pending pipeline, and fixed (non-choose) `additionalSpells` are always granted. **(b) Skill base-ability override:** the Int/Wis swap was prose-only, and `_processFeatureModifiers` returns early when `!feature.description` — but the progression flows pass raw feats with `entries` and no rendered `description`, so no text-parsed effects ran there at all. Fixed generically: `addFeat` now derives a `description` from `feat.entries` (`Renderer.get().render({type:"entries", entries})`, guarded) and stores it on the feat, so `_processFeatureModifiers` (and other text parsers) run in every flow; uses-parsing stays gated to the *originally-supplied* description so deriving one never fabricates spurious "once per long rest" resources for official feats. A new pattern in `FeatureModifierParser.parseModifiers` recognizes "use [your] choice of {A} or {B} [modifier(s)] (to make|for) {skill list} checks", validates both abilities against `Parser.ABIL_ABVS`, unwraps `{@skill …}` tags, matches each skill against the canonical `Parser.SKILL_TO_ATB_ABV` whitelist (multi-word safe), and emits `abilitySwap:<skill>` named modifiers (one per offered ability, skipping no-op swaps). `getSkillMod`/`getSkillBreakdown` already take `MAX(default-ability mod, every swap newAbility mod)` for the skill (player-favorable, reused from the "Sixth Sense" precedent), so Arcana/Nature now use Wisdom when it's higher and Animal Handling/Survival use Intelligence when it's higher; the breakdown labels the ability line "WIS modifier (swapped from INT)". `_processFeatureModifiers` was made **idempotent** (skips a re-add when an enabled modifier with the same `sourceFeatureId` + signature exists) so deriving descriptions for official feats can't duplicate modifiers. Covered by `CharacterSheetForestSage.test.js` (22 tests); the shared test `setup.js` Parser mock gained the real `SKILL_TO_ATB_ABV` map.

* **Skill Bonus Breakdown — Magician shows as generic "Custom Modifier":** In the Nature/Arcana skill breakdown, the +3 from the *Magician* Primal Order feature (stored as a named modifier of type `skill:arcana` / `skill:nature`, name "Magician (Primal Order)") was lumped into a single anonymous "Custom Modifier" line — losing the source name. (The previously-closed "Primal Order — Magician (missing extra cantrip)" entry explicitly noted this breakdown gap stayed open; this closes it.) Root cause: `getSkillBreakdown` emitted one `{type:"custom", name:"Custom Modifier", value: getSkillCustomMod(skill)}` component, and `getSkillCustomMod` aggregates **all** `skill:<skill>` + `skill:all` named modifiers, discarding their individual names. Fixed generically so named feature bonuses always show their source: added `_getNamedModifierEffectiveValue(mod)` (the **same** perLevel / proficiency-bonus / flat-value math `_recalculateCustomModifiers` uses — `_recalculateCustomModifiers` was refactored to call it so the two can't drift) and `_getSkillNamedModifierComponents(normalizedSkill)`, which returns one `{name, value}` row per enabled named modifier of type `skill:<skill>` / `skill:all`. Both `getSkillBreakdown` branches (normal **and** lore-skill) now itemize one component per named modifier (named after `mod.name`, e.g. "Magician (Primal Order)") plus a residual generic "Custom Modifier" row **only** when `getSkillCustomMod(skill) − Σ(itemized) ≠ 0`, which preserves the hard invariant `getSkillBreakdown(skill).total === getSkillMod(skill)`. `abilityMod`-based skill modifiers contribute value 0 here (they already surface as the "Feature Bonus" line) so they're never double-counted. Covered by the breakdown-attribution cases in `CharacterSheetForestSage.test.js`; the existing `CharacterSheetStatBreakdowns` total-equals-`getSkillMod` invariant and `CharacterSheetDruidMulticlassMagician` remain green.
* **Spells tab — confusing/wrong spell & cantrip counts (multiclass):** The Spells-tab tracking header summed every caster class into a single known/prepared bucket and showed a lone aggregate count (for the test character Lunaria — Ranger 6 Hunter half-caster / Druid 3 Circle of the Zodiac full caster — this read a baffling "1/12": `preparedMax = ranger 6 + druid 6` and `currentPrepared` only counted spells whose `prepared` flag was true). It also surfaced "Known" vs "Prepared" mechanic labels and 2014/2024 edition badges that confused players. Fixed architecture-first with a new per-class data model in `charactersheet-state.js`: `getSpellcastingClassBreakdown()` returns one rich card per caster class — `{className, classSource, subclassName, displayName, ability, abilityLabel, saveDc, attackBonus, mechanic, is2024, isRolledPrepared, preparedDice, spellsCount, spellsMax, spellsGranted, cantripsCount, cantripsMax, cantripsGranted, matchKeys}` — attributing each spell/cantrip to a class by case-insensitive `sourceClass`/`sourceSubclass` match against the card's `matchKeys` (incl. the `"gambler"` alias), partitioned into player-chosen (`isPlayerChosenSpell`) vs feature-granted. Counts are player-chosen `current/max`; subclass/feature-granted spells (e.g. Zodiac's always-prepared Guiding Bolt, the Magician bonus cantrip) are surfaced separately as `+N granted` and excluded from the cap. Wizard spellbook classes (`mechanic === "spellbook"`) show a capless count to avoid a false over-limit. Spells whose `sourceClass` matches no card fall into an **"Other / Unattributed"** bucket (`getUnattributedSpellCounts()`) so legacy/mis-stamped data is never silently dropped. The Spells tab (`charactersheet-spells.js` `_renderSpellTrackingUI` → `_buildSpellClassCard`/`_buildSpellCountChip`/`_appendGamblerRollControl`) now renders one card per class headed by the class name (or the subclass name for subclass-derived casters — Gambler / Eldritch Knight / Arcane Trickster / Architect of Ruin), each with Ability • Save DC • Spell Attack and clickable Spells/Cantrips chips; the static single-ability header and the four fixed tracking boxes in `charactersheet.html` were replaced by a JS-rendered `#charsheet-spellcasting-stats` container (the primary card keeps the legacy `#charsheet-spell-ability/-dc/-attack` ids for back-compat, and every card carries the `.charsheet__spell-ability/-dc/-attack` classes the E2E spec accepts). Clicking a chip opens a **class-scoped** Add-Spell modal: `targetClass` is threaded `_showSpellPicker(targetClass)` → `_pShowSpellPickerModal({targetClass})` → `_addSpell({targetClass})` → `CharacterSheetClassUtils.pickAddedSpellAttribution({…, targetClass})`, which stamps the correct `sourceClass`/`sourceFeature` authoritatively (Gambler→`Gambler`, Wizard→`Wizard Spellbook`, else known/prepared) — and the global multiclass Add button now feeds the same `targetClass` path, killing the old first-class-wins heuristic. The Add-Spell modal status bar and the known/prepared/edition labels were dropped in favour of the per-class breakdown chips. The Gambler "roll for prepared" control moved onto its card, and `_togglePrepared`'s rolled-cap enforcement was re-keyed on the spell's own Gambler attribution (with a single-class back-compat fallback) so it works for multiclass Gamblers where the aggregate `getSpellcastingInfo()` drops `isRolledPrepared`. Verified end-to-end in `charactersheet.html` with Lunaria: two cards — Ranger (Wisdom, DC 15, +7, Spells 8/6) and Druid (Wisdom, DC 15, +7, Spells 4/6 +1 granted, Cantrips 2/3 +1 granted) — no orphan bucket, no known/prepared/edition labels. The legacy `getSpellcastingInfo` / `_getClassSpellcastingInfo` output shape and `getSpellSaveDc` / `getSpellAttackBonus` values were left byte-identical so all existing suites stay green. Covered by `CharacterSheetMulticlassSpellcasting.test.js` (18 tests) plus new attribution cases in `CharacterSheetCantripPreparedCounts.test.js`; full charactersheet suite (8748 tests) green.

* **Multiclass spell save DC & spell attack collapsed to one number:** The Spells/Combat/Overview headers picked the *first* spellcasting class's ability and showed a single Spell Save DC and Spell Attack, which is wrong whenever classes use different spellcasting abilities (e.g. a Wizard/Cleric: INT vs WIS). Fixed by computing both per class and routing casts per spell. `charactersheet-state.js` gained `getSpellcastingAbilityForClass(cls)` (EK/AT→int, Gambler/Architect→cha, else `cls.spellcastingAbility`, else static name map) and `getSpellcastingAbilityForSpell(spell)` (resolves a spell's casting ability from its `sourceClass`/`sourceSubclass`, fallback global); `getSpellSaveDc()` / `getSpellAttackBonus()` were refactored to delegate to new `getSpellSaveDcForAbility(ability)` / `getSpellAttackBonusForAbility(ability)` (exact existing numbers — item + custom + exhaustion handling — preserved). Each per-class card displays its own ability/DC/attack; the Combat tab header (`charactersheet-combat.js` `renderCombatSpells`) and the Overview quick-spells header (`charactersheet.js` `_renderQuickSpells`) now show the shared value when all classes agree, otherwise **"Varies"** with a per-class tooltip (Gambler contributes its dice formula). Cast-time routing is spell-aware everywhere a casting modifier is used: `_castSpell` (attack + DC), `_applySpellEffectsToSelf`, and `_rollSpellHealing` resolve the ability via `getSpellcastingAbilityForSpell(spell)`, and the static `calculateSpellHealing(spell, slotLevel, caster, abilityOverride)` gained an optional `abilityOverride` so a multiclass heal uses the casting class's modifier rather than the global one. Gambler stays a per-spell mode keyed on `spell.sourceClass/sourceSubclass === "Gambler"` (fixing a latent bug where a Wizard spell on a Wizard/Gambler character would roll Gambler dice). Verified with Lunaria (both classes WIS → DC 15 / +7 on both cards, with the combat/overview headers collapsing to the shared value and listing `Ranger: 15 • Druid: 15` / `Ranger: +7 • Druid: +7` in the tooltip) and unit-tested with a Wizard/Cleric pair that yields **different** DC/attack per class. Covered by `CharacterSheetMulticlassSpellcasting.test.js` (per-ability DC/attack, per-spell routing) and a `calculateSpellHealing` `abilityOverride` case in `CharacterSheetSpellEffects.test.js`.
* **Metamagic hover showed the sorcery-point cost twice (Sorcerer):** Hovering a Metamagic option rendered the cost on two lines — a leading "Cost: 1 Sorcery Points" (usually *wrong*) followed by the correct inline cost. Root cause was **data duplication, not a render bug**: every one of the 21 TGTT metamagic optional features (`featureType: ["MM"]`) in `homebrew/TravelersGuidetoThelemar.json` carried BOTH a `consumes: {name: "Sorcery Points", amount: 1}` block — which the optional-feature renderer (`render.js` `Renderer.optionalfeature.getCostHtml`) prints as a leading "Cost: N Sorcery Points" line with `amount` hardcoded to 1, so it was incorrect for every variable-cost metamagic (Heightened = 3, Quickened = 2, Twinned = spell level, …) — AND a hand-authored inline first entry `{@italic Cost: <n> sorcery point …}` with the correct, variable cost. The character sheet derives the dashboard cost from `CharacterSheetState.TGTT_METAMAGIC[key].cost` (correct), and the only code that reads `consumes` keys on `name === "Stamina"`, so the `consumes` block was functionally dead for metamagics and could not express "spell level"/"half your level" costs anyway. Fixed at the data root-cause (DRY, uniform): removed the redundant `consumes` block from all 21 MM optional features, leaving the single correct inline cost. Non-metamagic `consumes` blocks (5 Bardic Inspiration consumers, combat-method Stamina, etc.) were deliberately left intact. Covered by `CharacterSheetMetamagicCost.test.js` (5 tests asserting no MM `consumes`, inline cost present on every MM feature, and non-MM `consumes` preserved).

* **Divine Soul affinity spell was locked (should be swappable for another Cleric spell) (Sorcerer):** A Divine Soul Sorcerer gains one always-prepared spell determined by their alignment affinity (Good → cure wounds, Evil → inflict wounds, Law → bless, Chaos → bane, Neutrality → protection from evil and good). The rules let the player change *that one* spell for another Cleric spell, but the sheet rendered it like every other subclass-granted spell — with a disabled "Locked" button. Fixed with a real, restricted swap picker plus a generic "effective grant" seam (architecture-first, single source of truth): added `CharacterSheetClassUtils.getEffectiveDivineSoulSpell(subclass, subclassChoice, override)` (returns the per-class `divineSoulSpellOverride` if set, else the alignment-derived default), and routed `getDivineSoulKnownSpell`, `ensureDivineSoulKnownSpell`, and `getSubclassAlwaysPreparedSpells` through it so no call site re-derives the grant. The affinity entry is now tagged `isDivineSoulAffinity` in `_buildSubclassSpellEntry` (and `addSpell` was fixed to persist the flag, which it previously dropped when rebuilding the entry); `populateSubclassSpells` stamps the tag onto pre-existing/legacy entries so old saves gain the Swap affordance on load with no explicit migration. New `state.swapDivineSoulAffinitySpell(className, newSpell)` records the override and does a **targeted** removal of only the current affinity grant via `_removeDivineSoulAffinityEntry` (matches the `isDivineSoulAffinity` tag by name — enrichment can rewrite a PHB ref to XPHB — or an exact `name|source` under the `"<sub> Spells"`/`"<sub> Affinity"` feature for that class; never a broad `removeSubclassSpells`, which could nuke a colliding player-owned spell), then repopulates. The override is cleared (and the stale spell removed) when the affinity changes (`setSubclassChoice`), when switching to a non-Divine-Soul subclass (`setSubclass`), and on subclass removal during level-down (`removeClassLevel`). The Spells tab (`charactersheet-spells.js _renderSpellItem`) now shows an enabled **Swap** button plus a reminder line for affinity entries; the delegated handler opens `_pSwapDivineSoulAffinity`, which restricts candidates to the subclass's granted/expanded list (`getAdditionalSpellListClasses` → `["Cleric"]`) at the affinity spell's level (1) via `spellIsForClass`, then applies the swap, re-renders, and saves. Covered by `CharacterSheetDivineSoulSwap.test.js` (11 tests: population/tagging, default + override resolution, targeted removal, source-rewrite robustness, collision safety, affinity-change cleanup, subclass-switch cleanup, and toJson/load persistence).

* **Spell Scribing Adept omitted Cleric spells for a Divine Soul Sorcerer (Sorcerer):** The scribable-spell list for the Spell Scribing Adept feat was built by matching `spell.classes.fromClassList` against the scribing class name only (Bard/Sorcerer/Warlock), so it ignored expanded/granted lists — a Divine Soul Sorcerer (whose *Divine Magic* feature grants the entire Cleric spell list) never saw any Cleric spells to scribe. Fixed generically by reading from the same granted/expanded-list seam used elsewhere: extracted a static, testable helper `CharacterSheetSpells.getScribableSpells({allSpells, className, classSource, subclass, subclassChoice, maxLevel, existingIds})` that delegates the availability decision to `CharacterSheetClassUtils.spellIsAvailableForClass`, which aggregates the base class list + subclass list + expanded class lists (`getAdditionalSpellListClasses`). `_pShowScribingSpellPicker` now resolves the scribing class's stored entry and its full subclass (`resolveFullSubclass`, so lazy `additionalSpells` are present) and calls the helper. Because the seam is generic, any class whose subclass expands its list (not just Divine Soul) now scribes the right pool. Covered by `CharacterSheetScribingExpanded.test.js` (5 tests: Cleric spells scribable for a Divine Soul Sorcerer, *not* scribable for a plain Sorcerer, level/cantrip bounds, already-scribed exclusion, and sort order).
* **Zodiac Star Map (generic 3-use resource instead of Wis-mod Guiding Bolt casts):** In the TGTT *Circle of the Zodiac* (and the official *Circle of the Stars*) subclass, Star Map surfaced as a generic resource with a flat 3 short-rest uses, with no link to the *Guiding Bolt* casting flow. Per RAW the feature grants **`max(1, Wisdom modifier)`** slot-free casts of Guiding Bolt that recharge on a **Long Rest** (the 2014/TCE version instead uses **proficiency bonus**). Three distinct defects: (1) `FeatureUsesParser.parseUses` picked the *first* rest phrase in the text, and Star Map's replacement-ceremony sentence ("performed during a Short Rest or Long Rest") precedes the actual use-recovery clause, so recharge was mis-read as `"short"`; (2) `getFeatureCalculations().guidingBoltFreeUses` was hard-coded to proficiency bonus for *both* editions; (3) there was no way to spend the resource from the cast UI. Fixed generically (architecture-first, DRY): (a) `parseUses` now prefers the canonical *"regain (all) expended uses … on a (short/long) rest"* recovery clause for recharge — benefiting every feature using standard 5e recovery wording — falling back to the old heuristic; (b) `guidingBoltFreeUses` is now `Math.max(1, wisMod)` for XPHB/TGTT and edition-aware (`profBonus`) for TCE; (c) `getFeatureCalculations()` emits a structured, data-driven `noSlotCasts` descriptor `[{spell, sources, resourceName, castLevel}]`, consumed by a new generic `getNoSlotCastResourcesForSpell(spell)` state helper; (d) `_castSpell` (charactersheet-spells.js) now unifies *no-slot resource* options with pact/leveled slot options into a single `castOptions` picker, so casting Guiding Bolt offers "Star Map — cast at level 1, no slot (n/m)". The resource is decremented **after** the metamagic/constraint/variant-component steps (refunded if the cast is cancelled), and — critically — a variant component's `noSlot` effect waives the spell *slot* but never the chosen Star Map charge (no free cast). `recalculateResourceMaximums()` keeps Star Map's max in sync with Wisdom (now also re-run + re-rendered after an ability-score edit), but intentionally does **not** sync recharge (re-parsing base text would regress features overridden elsewhere, e.g. Bardic Inspiration's Font-of-Inspiration short-rest flip — guarded by a regression test). **Migration:** `_migrateStarMap()` (run from `loadFromJson`) narrowly fixes existing saves — converts a legacy `recharge "short" → "long"` and clamps `max` to `max(1, wisMod)` using `current = min(current, newMax)` (never resets current up to max), updating both the `_data.resources` entry and the linked `feature.uses` so all panels agree; idempotent and guarded to only act when a Zodiac/Stars Star Map feature is present. Covered by `CharacterSheetZodiacStarMap.test.js` (15 tests) and `CharacterSheetZodiacStarMapCast.test.js` (4 `_castSpell` integration tests).

* **Zodiac Form: Month (activatable ability that did nothing):** The TGTT *Circle of the Zodiac* "Zodiac Form: Month" feature surfaced as a generic activatable ability with no effect. Root cause: `detectActivatableFeature` mis-classified it as **Wild Shape** — its description references "your Wild Shape feature", tripping the `/wild shape/i` pattern — so it produced a beast-less Wild Shape activation that did nothing, and there was no form-selection step nor any effect application. Fixed generically by building on the existing active-state / `customEffects` system rather than a one-off: (a) a new static `ZODIAC_FORM_DEFS` table enumerates all **12 monthly constellation forms** (Beaver, Aurochs, Horse, Octopus, Peacock, Roc, Bee, Hound, Cat, Griffon, Bulette, Phoenix), each `{id, name, icon, tier, summary, getEffects(state)}` returning effects in the existing vocabulary consumed by `getActiveStateEffects()`; (b) a new `zodiacForm` entry in `ACTIVE_STATE_TYPES` (`isGeneric`, Wild Shape resource/cost, bonus-action, 10-minute duration, `exclusiveWith: ["wildShape"]` both ways); (c) a `detectActivatableFeature` zodiac branch placed **before** the Wild Shape pattern so it wins, carrying `stateType` + `needsFormChoice` (real Wild Shape detection is unaffected, regression-tested); (d) an async, choose-before-deduct activation flow — `_activateFeatureState` first `await`s a `_pChooseZodiacForm` modal, and only on a non-cancelled choice spends a Wild Shape use and snapshots `def.getEffects(state)` via a centralized `activateZodiacForm(formId)` state method (which deactivates any prior form **before** snapshotting, so re-selecting/switching forms never compounds a speed/AC snapshot). Five forms apply *passive* derived-stat effects that flow through the existing consumers — **Bulette** (AC + burrow), **Aurochs** (advantage + proficiency on STR checks/saves), **Horse** (walk ×2), **Octopus** (swim = walk), **Cat** (roll-floor 8 on Perception/Stealth/Acrobatics via a new active-state `rollFloor` merge into the skill-roll resolution path that auto-clears on deactivation). The seven triggered/situational forms (Beaver, Peacock, Roc, Bee, Hound, Griffon, Phoenix) render `{type:"info", label}` effect lines surfacing their **exact computed values** (reduction, save DC, damage, heal, range) from `getFeatureCalculations()`, so every form visibly "does something". The active-state badge shows the chosen form ("🌟 Zodiac Form: Bulette") and `getActiveZodiacForm()` reports it; effects are snapshotted at activation (intentional — they don't recompute mid-form) and round-trip through save/load with no migration needed (defaults null). The framework is tier-generic so Star Week (L10) / Full Zodiac (L14) forms wire in by adding `ZODIAC_FORM_DEFS` entries. Covered by `CharacterSheetZodiacForm.test.js` (20 tests, incl. snapshot-compounding regression for Horse→Horse / Horse→Bulette). Note: **no migration** — a character whose Druid was recorded as XPHB (no TGTT Zodiac features) must re-level the multiclass leg to receive the Zodiac subclass features (see the related Druid-multiclass closed bug).
* **Combat Methods (group header showed "CTM 1, CTM 2, CTM 3, CTM 4, CTM 5"):** On the Features tab, combat-method optional features were grouped under a placeholder header reading the raw degree codes instead of the tradition name. Root cause: stored (legacy) combat-method features carry **degree-only** optional-feature type codes `["CTM:1", … , "CTM:5"]` with the actual tradition in a *separate* `tradition` field (e.g. `"Razor's Edge"`). The grouping loop in `charactersheet-features.js` (`_renderClassFeatures`) keyed the group correctly via `getMethodTraditionCode`, but took the group **name** from `_getOptionalFeatureGroupName(f.optionalFeatureTypes)`, which only extracts a tradition from a *type code* (`CTM:1RE`-style); with degree-only codes it stripped the digit → empty → fell through to the final fallback `featureTypes.map(ft => ft.replace(/:/g," ")).join(", ")` → "CTM 1, CTM 2, …", which became the header the user saw. Fixed generically (architecture-first, benefits every combat-method-granting class/flow): the grouping loop now derives both the key and the human name from the tradition via the existing `CharacterSheetClassUtils.isCombatMethod` / `getMethodTraditionCode` / `getMethodTraditionName` helpers (`getMethodTraditionName` already reads the `tradition` field for the new-entity shape and falls back to the code for the legacy shape), rendering `Combat Methods: <Tradition>` and keying `CTM:<code|name|unknown>` so the two traditions never collide. Hardened `_getOptionalFeatureGroupName` as defense-in-depth: any degree-only `CTM:` type now returns a safe `"Combat Methods"` instead of leaking raw `CTM N` codes. **No migration needed** — display-only; existing characters (e.g. Lunaria) render correctly on load. Covered by `CharacterSheetCombatMethodGroupName.test.js` (8 tests).

* **Specialty hover ("Failed to load renderable content for: page=classfeatures.html"):** Hovering certain TGTT Ranger specialties (Poisons and Antidotes, Build Shelter, Read the Room) threw in `render.js` because the tooltip pointed at a `classfeatures.html` hash that doesn't resolve (`poisons and antidotes_ranger_tgtt_2_tgtt`, etc.). Root cause: these specialties are stored as `classFeature`-typed features flagged `isFeatureOption: true` / `parentFeature: "Specialties"` — **inline picks nested under a parent feature** that do NOT exist as standalone `classFeature` entities in the loadable `classfeatures.html` data pool. The feature-hover builder nonetheless built the canonical `classFeature` hash and `Renderer.hover` 404'd because nothing with that hash exists. The link was also being built in **three** duplicated places (`charactersheet.js::_getFeatureHoverLink`, and `charactersheet-features.js`'s `_renderFeature` + the summary's `getFeatureHtml`). Fixed generically (architecture-first, DRY): feature-options are stored **with their own `entries`**, so they don't need the remote pool at all. Added two static helpers to `CharacterSheetClassUtils` — `findLoadedFeatureEntity(feature, {classFeatures, subclassFeatures})` (numeric-level, case-insensitive match — incl. subclass short-name — to decide whether a canonical hash will actually resolve) and `buildLocalFeatureHoverLink(feature)` (builds a `ve-help-subtle` inline hover from the feature's own entries via `Renderer.hover.getInlineHover({type:"entries", …})` — no hash, no network/data-pool dependency, always resolves). The central `_getFeatureHoverLink` now routes any class feature that's absent from the loaded pool (and carries `entries`) through the local inline hover; real, loadable class/subclass features are unaffected and keep the canonical hash hover. The two Features-tab builders were de-duplicated to **delegate** to the single page builder, so every flow stays consistent. (Also added `"Subrace"` to the Species/Race branch for parity.) **No migration needed** — hover/display-only. Covered by `CharacterSheetFeatureOptionHover.test.js` (12 tests); the full charactersheet suite (160 suites / 8741 tests) stays green.

* **Resilient (no save proficiency granted):** Taking Resilient raised the chosen ability by 1 but never granted proficiency in that ability's saving throw. Root cause: Resilient is a half-feat whose data carries `savingThrowProficiencies: [{choose: {from: […]}}]` alongside its `ability` choose-block — the save is *implicitly tied to the chosen ability* (one pick) — but **no** character-sheet code read `feat.savingThrowProficiencies`: the central `applyFeatBonuses` handled ability/skill/language/expertise/spells only, and the Features-tab inline apply (which doesn't route through `applyFeatBonuses`) likewise skipped it. A stale registry entry `register("Resilient", [{type: "saveProficiency", save: "chosen"}])` existed but its handler deliberately no-ops `"chosen"`, so nothing was applied. Fixed generically (architecture-first, DRY — benefits every save-granting feat): added `CharacterSheetClassUtils.resolveFeatSaveProficiencies(feat, choices)`, which resolves a `choose` block to the chosen ability (respecting any `from` allowlist) and also handles pre-resolved `"con"` / `{con: true}` forms, de-duped and validated against `Parser.ABIL_ABVS`. Wired it into `applyFeatBonuses` (covers **Level-Up / Quick-Build / Builder / Respec**) and the Features-tab inline apply, each calling `state.addSaveProficiency()` (which dedupes). No new picker — the save is derived from the existing ability choice, so the combined half-feat now grants both the +1 and the matching save in every flow. The harmless registry no-op was left as-is. Covered by `CharacterSheetResilientSaveProficiency.test.js` (14 tests).

* **Plantmender / uncategorized feats (missing +1 ASI):** Plantmender (Humblewood partnered content, not in the committed data) declares neither a `category` nor an `ability` grant, so no ASI picker appeared and nothing was applied — the feat-sheet picker and applier both keyed strictly on `feat.ability`. Fixed generically in code (no data edits, per design): added three pure helpers to `CharacterSheetClassUtils` — `featHasAbilityGrant()` (does the feat already grant a fixed/choose ASI?), `featDefaultsToGeneralAsi()` (uncategorized **and** ASI-less **and** not a superseded reprint → treat as General), and `getEffectiveFeatAbility()` (synthesizes a `[{choose:{from:Parser.ABIL_ABVS, amount:1, count:1}}]` grant for such feats, otherwise passes `feat.ability` through unchanged). Re-using the exact half-feat spec shape means every downstream picker/applier/validator handles synthesized grants with **zero** special-casing. Wired `getEffectiveFeatAbility()` into all spec-builders and the central applier: `buildFeatChoicesSpec` + `applyFeatBonuses` (ClassUtils — covers Level-Up, **Builder** via the shared `_renderOptFeatureFeatProgressionPicker`, Respec preview, and Quick-Build/Builder apply), Quick-Build's local `getFeatChoices`, and the Features tab's `_getFeatChoices` (its inline apply already defaulted the amount to 1). Guarded by `!feat.reprintedAs` (**Option B**) so superseded legacy 2014 feats (Alert/Lucky/Tough, which are category-less and ASI-less but carry a `reprintedAs` pointer) are **not** retroactively buffed; the predicate also never double-grants on feats that already have an ASI (Forest Sage is unaffected). Now taking Plantmender in Level-Up / Quick-Build / Builder / Features surfaces a "+1 to one ability of your choice" picker and applies it (capped at 20). Covered by `CharacterSheetUncategorizedFeatAsi.test.js` (23 tests); two pre-existing `isFeatChoiceSpecComplete` gate tests were updated to use categorized (Origin) feats so they keep isolating the skill/no-choice gates rather than the new General-ASI behavior.

* **Druid multiclassing (Specialties never offered):** Multiclassing into Druid silently recorded an empty choice set and never surfaced the *Specialties* picker. Root cause: Specialties live **only** on the TGTT Druid class (source `TGTT`); the XPHB Druid has no such feature. The multiclass class picker (`showMulticlass`) built its list from the raw, un-deduped, un-source-filtered `getClasses()`, so two "Druid" rows (XPHB + TGTT) appeared, distinguished only by tiny muted source text — and the feature-less XPHB Druid was the one that got chosen. Fixed generically (architecture-first, benefits every duplicated-name class): added `CharacterSheetClassUtils.dedupeClassesBySourcePreference()`, which collapses same-named class variants to a single preferred entry (preference order: a source the character already uses → TGTT when TGTT is enabled → XPHB → PHB → other, with a stable name-order and `localeCompare` tie-break). `showMulticlass` now runs the catalog through `filterByAllowedSources` then this deduper, so a single "Druid" row resolves to the variant whose features actually exist; the existing `_renderFeatureOptionsSelection` path then renders Specialties (and Primal Order) correctly. Note: **no migration** — a character whose Druid was already recorded as XPHB (e.g. Lunaria) must re-level the multiclass leg to pick up the TGTT Druid and its Specialties.

* **Primal Order — Magician (missing extra cantrip):** Choosing *Magician* correctly applied the Nature/Arcana bonus but never offered the extra Druid cantrip it grants. Root cause: `magicianCantripsBonus` was computed in state but never consumed anywhere. Fixed at the architecture-first integration point — the **central spellcasting cantrip budget**: `_getClassSpellcastingInfo()` now adds `+1` to a Druid's `cantripsKnown` when `hasFeature("Magician")` (both the data-driven and fallback progression branches), and `getMagicianBonusCantripCount()` was added to ClassUtils. Because the spells tab gates cantrip selection by `getSpellcastingInfo().cantripsKnown`, the extra pick now surfaces across **every** flow — builder, multiclass, respec, and already-loaded characters — the moment Magician is selected. The builder's build-time spell-picker (`_getKnownCasterInfoForBuilder`) was additionally wired to include the bonus for creation-time consistency. Covered by `CharacterSheetDruidMulticlassMagician.test.js` (16 tests). Note: the related "Skill Bonus Breakdown shows *Magician* as a generic Custom Modifier" item stays open under UI/General.

* **Hunter's Prey (consumable "Use" instead of a toggle):** The Ranger Hunter's *Hunter's Prey* surfaced as a consumable resource (max 1, short rest) because the generic uses-parser matched the "Short Rest or Long Rest … once per turn" wording and auto-created a resource. Fixed: Hunter's Prey is now a **toggle** between *Colossus Slayer* / *Horde Breaker* (plus *Giant Killer* in the 2014 ruleset), modeled on Primal Focus. Added `huntersPrey` state with `hasHuntersPrey()` / edition-aware `getHuntersPreyOptions()` / `get`/`setHuntersPreyOption()`; `getFeatureCalculations` is now option-aware (`colossusSlayerDamage` only when Colossus Slayer is active, else `hasHordeBreaker` / `hasGiantKiller`). `addFeature` no longer auto-creates a resource/uses for Hunter's Prey (treated as a resource-system/meta feature), and a `loadFromJson` migration (`_migrateHuntersPrey`) strips the legacy orphan resource + feature `uses` so existing characters (e.g. Lunaria) are cleaned automatically. The Features tab shows a **read-only** active-option display ("Swap on a short or long rest"), and both the **short and long rest modals** include a passive swap selector (per the 2024 rest-swap rule). Covered by `CharacterSheetHuntersPrey.test.js` (18 tests).

* **Fighting Style (no picker for class-level `featProgression`):** TGTT/2024 classes grant Fighting Style as a *feat* via a class-level `featProgression` entry (`category: ["FS", "FS:R"]`), but no character-sheet code read `featProgression` — only `optionalfeatureProgression` (which uses `featureType`) was wired — so the Fighting Style picker never appeared. Fixed generically (architecture-first, so every class with a `featProgression` benefits): added `CharacterSheetClassUtils.getClassFeatProgressionGains()` (sums grants over the leveled range, excludes Epic Boon category `EB` which the dedicated ASI/Epic-Boon flow already handles), then wired a category-filtered feat picker — with sub-choice support (e.g. Druidic Warrior's cantrips, Superior Technique's maneuver) — into all four flows: **Level-Up**, **Quick Build**, **Builder** (XPHB Fighter's L1 Fighting Style now surfaces too), and **Respec** (full re-pick via the real feat system). Chosen feats are persisted with a `classFeatProgression` provenance tag for cleanup/respec, and recorded in level history. Note: **no migration** — existing characters (e.g. Lunaria) must re-level the granting level (Ranger L2) to receive the Fighting Style pick.

* **Primal Focus Upgrade (spurious "Activate"/Stamina button):** The feature's description hand-wrote *Singular Focus* and *Groundshatter* as plain text with "X Stamina Points", so the activatable detector mistook it for a combat method and surfaced a misleading Activate button. Root cause: those are real combat-method entities that were accidentally duplicated as prose and never granted. Fixed: added a generic, reusable `grantsCombatMethods` field on features; `Primal Focus Upgrade` (L6) now grants the real `{@combatmethod Singular Focus|TGTT}` (Predator) and `{@combatmethod Groundshatter|TGTT}` (Prey) methods. `CharacterSheetClassUtils.resolveGrantedCombatMethods()` resolves grant UIDs against the combat-method catalog (wired into state via `setCombatMethodCatalog()`), `addFeature()` adds the granted methods, the combat panel focus-gates each method's Use button to its matching Primal Focus mode, and the parent feature is marked passive so no spurious Activate appears. Note: no migration — existing characters must re-level/re-add the feature to receive the methods.

* **Primal Focus (uses badge):** Was appearing as a Bonus Action with proficiency-bonus uses based on *total* character level (showed 4 when multiclassing). Fixed: Primal Focus no longer auto-generates a generic uses badge; instead the feature now shows two dedicated badges — **Focus Switches** (always, Ranger-level based, e.g. 2 at Ranger 6) and **Hunter's Dodge** (Prey mode only, Ranger-level proficiency bonus). Hunter's Dodge uses now scale off Ranger class level, not total level.

## Unverified bugs

[] Some subclasses have features that aren't fully implemented in calculations (e.g. Alchemist's Experimental Elixir count, Alchemical Savant bonus, Restorative Reagents uses). These should be added to `getFeatureCalculations()` and tested.

[] Some tests use weak patterns that don't verify the actual calculations (e.g. checking for presence of text instead of verifying calculated values). These should be converted to stronger patterns that directly check the calculated values in `calculations`.

### Pre-existing combat-tradition findings (surfaced during round-4 QuickBuild work — triage candidates)

[] **Incremental path can still net 4 Fighter traditions.** If a base combat tradition is chosen at L1 (before the subclass exists) and the tradition-granting subclass is added at L3, the character can end up with base + subclass traditions. (The reported fresh-build co-render double-spawn IS fixed in round 4; this incremental sequence is a separate, narrower path.)

[] **No hard tradition-count validation** in either the base or the subclass combat-tradition pickers. Selection is only indirectly enforced because combat methods require chosen traditions; a hard max/min guard would be more robust.

[] **`_combatTraditions` dead lazy-init in QuickBuild.** `_resetSelections` seeds `_combatTraditions` to `[]` (truthy), so the `if (!this._selections._combatTraditions)` seed in `_renderCombatMethodsOptFeature` never runs → for EXISTING characters a QuickBuild apply can drop previously-chosen base traditions. Separate from the round-4 fixes (which don't touch this path).

[] **Subclass bonus-method application slices by `gain.newCount`** rather than the bonus-adjusted total, so subclass-granted bonus methods may be miscounted.
