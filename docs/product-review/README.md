# ThelemarTools: what I would keep, replace, and stop building

**Decision review · 19 December 2026 · Trackers reviewed 22 December · Game day, independence and schema strategy updated 23 December**

**Implementation follow-up:** [Standalone and Campaign Hub responsibilities, roadmap and first handoff](standalone-and-hub.md).

[Sheet at planning update · 14cd7450](https://github.com/TrueMichato/ThelemarTools/tree/14cd7450b4ad4bed87016186c2c8d3815cbdfd6a) · [Tracker review · 5c7ed828](https://github.com/TrueMichato/ThelemarTools/tree/5c7ed828cbcc62d9c92b645699ea5b590d8ee9a2) · [Original Sheet baseline · e7e5584f](https://github.com/TrueMichato/ThelemarTools/tree/e7e5584fbf57df5c764023c4631b7dd9799c01fc) · [Campaign Hub · 594103b1](https://github.com/TrueMichato/ThelemarTools/tree/594103b1a2a6440e17a0a32167e3949d797a3d7c)

**Keep the product. Replace the parts that let two screens tell different stories about the same game.** Do not fund a rewrite of the whole site, a general-purpose virtual tabletop, or another large batch of automated abilities yet. Give the next development cycle one outcome: a DM and two players can bring their characters, play a short encounter, lose a connection and come back without asking the developer which numbers are real.

I would make `character-sheet-wip` the baseline for local play and `multiplayer-hub` the authority for online behavior. Neither is a safe wholesale replacement for the other. Freeze the deployed Hub candidate long enough to get a real decision on it. In parallel, start converging the two versions behind one set of acceptance examples. Keep the option to ship the local site independently, without an account or a running server.

**23 December decision: start now.** Game day gates expansion of the private Hub, not work on ThelemarTools. Keep the r19 exercise independent of the public site. Establish an independent product identity now, rehearse updates from 5etools in isolation, and defer any permanent GitHub detachment until the history and release consequences are understood. Sections 7A and 9A separate those decisions.

**Schema decision:** Own a versioned ThelemarTools content format, and treat 5etools as a supported import and export format. Do not maintain two hand-edited copies of each book. Start with the existing item-composition extension and a real conversion report before redesigning classes or spells. Section 5A explains which parts can round-trip and where a standard 5etools file alone cannot preserve the original.

**What changed on 22 December:** I would now put the standalone DM tools at the front of the product, alongside the character sheet. A DM can get value from a whole party without persuading every player to create an account or migrate their character. Party Tracker is the best local entry point; Journey Tracker is a reason for exploration-heavy groups to return. Keep both. The first repairs should prevent lost party edits and stop later roster changes from rewriting a completed journey. Section 3A covers the end-to-end experience, including what “synced” does and does not mean.

## 1. One fighter, three views: the AC discrepancy is fixed on Sheet

**Retest, 22 December:** I rebuilt Rowan with the same seed, downloaded `Rowan.json` from the Character Sheet and imported the file through the new Party Tracker. **AC 12 on the sheet, 12 in Party Tracker, 12 in the published roster.** HP was 54. After I entered seven damage in Party Tracker, the open Journey Tracker changed to 47/54 without a reload. This replaces the original AC defect as a current finding. It does not establish parity for every character or the older Hub branch's local importer.

The [new import path](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-cs-derive.js#L1-L74) loads a detached copy of the character and asks the sheet for its own totals. It clears conditions and exhaustion on that copy because the tracker handles those separately. The [mapper](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/dmscreen/partytracker/dmscreen-partytracker-import.js#L66-L99) preserves additional sheet contributions separately from DM adjustments. This is exactly the direction I recommended. The remaining problem is how players know when a result is only an estimate.

### Original observation, 19 December

I built Rowan, a level-five Human Champion, through the project's seeded builder. No armor, Dexterity 15, no temporary defense. The sheet displayed **AC 12**. I downloaded the JSON through the export dialog. The Party Tracker validator accepted the file. Its importer produced **AC 10**. Both agreed on **54 HP**. On an equivalent build the Hub's standalone server calculation gave **AC 12**.

![The desktop sheet for Rowan, showing AC 12, Dexterity 15, 54 HP and class resources.](rowan.png)

This was a small defect with a large implication. The player and DM could both use the software correctly and disagree on whether a monster hits. A DM who learns this lesson once may start checking *every* derived number manually. That destroys the time savings on which the product depends.

The [local importer](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/dmscreen/partytracker/dmscreen-partytracker-import.js#L124-L135) adds a stored base and a few bonuses. The [sheet calculation](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-state.js#L18033-L18103) handles Dexterity, armor type, alternative formulas, shields and other conditions. The [Hub implementation](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/server/src/character-derived-stats.js#L1-L40) already explains why an earlier hand-maintained copy of the rules kept drifting. The Hub branch's **local** importer still has the abbreviated formula at line 222; the server calculation is a separate path.

**Next step: share the definition of a view.** Keep the new import path. Define a small shared function that takes a validated character, rules context and requested view, and returns the numbers plus their basis. Use it for both local import and Hub projections. Do not trust a client-supplied total for a server decision.

One legitimate difference is **baseline** versus **right now**. The Hub removes some temporary states for baseline statistics. A DM should see, for example, “12 normally · 17 until next turn” only if authorized and both values are actually known. Otherwise label which one is shown. Test no armor, capped medium armor, heavy armor, a shield, a temporary effect, a manual override and an unavailable source. Never require differently scoped views to match blindly.

This is the design principle I would carry through the entire project: **every important number needs an owner, an explanation and a time or version at which it is true.**

## 2. Decide what business the site is in

There are four distinct jobs sharing a navigation bar. Their users tolerate different kinds of complexity.

| Product | What a person came to do | What earns a return visit | What I would resist |
|---|---|---|---|
| Reference library | Resolve one question and return to the game | Fast search, edition clarity, deep links, flexible filters | Forcing a login, character selection or a dashboard before lookup |
| Personal character tool | Build something unusual, then run it repeatedly | Accurate, explainable rules, quick turns, recoverable saves | Requiring a campaign, or automating uncertain prose as fact |
| DM's local table | Run a mixed party, find a fair DC and carry a journey across sessions | One roster, quick checks, transparent consequences and safe corrections | Requiring each player to adopt the software, or a full VTT setup before a DM can benefit |
| Shared table | Keep several people in agreement without stopping play | Clear ownership, permissions, receipts, recovery and low setup effort | Recreating a full VTT or turning the DM into IT support |

The [project brief](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/PRODUCT.md) rightly prioritizes speed and familiarity. The [private Hub decision](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/adr/0010-oracle-always-free-hosting.md#L7-L11) is much more specific: one DM and two to six known players, invite-only, with a preference for zero recurring cost. **For that audience, building something the group loves is a sufficient definition of success.** It does not require a big market, a growth model or enterprise infrastructure.

If the ambition is wider adoption, my first audience would be **DM-led, recurring 5e groups with substantial house rules, mixed editions or original classes, playing in person or with a separate map tool**. The DM makes the adoption decision, the least enthusiastic player can veto it, and a returning group is the unit of success. A group must transfer several characters, learn controls, agree on privacy, and trust a new source of truth. A feature that saves the DM ten minutes but costs each of five players three minutes may be a net loss.

I would position it as: **“Bring your table's version of 5e. See where the numbers come from. Play together without giving up your own sheet.”** That is a proposed promise, not a claim the current product fully meets.

### The competitive bar is higher than “supports homebrew”

These are published offerings, not head-to-head usability measurements. Prices are as displayed when reviewed, in USD; terms and taxes vary.

| Alternative | Why a group might reasonably choose it | Consequence for ThelemarTools |
|---|---|---|
| [D&D Beyond](https://www.dndbeyond.com/en/subscribe) | Official ecosystem, guided builder, six free character slots, campaigns, homebrew and Maps. Master advertises purchased-content sharing from $4.58/month. | Neither “free” nor “campaigns” is a compelling switch by itself. Show a real house rule working across build, play and DM view. |
| [Roll20 Characters](https://help.roll20.net/hc/en-us/articles/360037258594-Roll20-Characters) | Unlimited free character creation and play outside a VTT, rolls, compendium and game transfer, with subscription-dependent features. | Standalone character management isn't unique. Make the distinction between a copy and a connected character more predictable than the alternatives. |
| [Foundry VTT](https://foundryvtt.com/) · [license](https://foundryvtt.com/purchase/) | $50 perpetual software license, self-hosting, player browser access, extensible platform. | Don't chase maps, lighting, module breadth or a competing plugin API. Win when the group wants less setup; support useful exports alongside Foundry. |
| [Shard Tabletop](https://www.shardtabletop.com/) | Explicitly targets in-person and online 5e, offers free SRD play, integrated campaigns, encounters and no-code class and content authoring. | The closest strategic comparison. Test the same odd subclass, campaign rule change and interrupted turn in both products. If Shard is easier, narrow the promise further. |
| [Dicecloud](https://github.com/ThaumRystra/DiceCloud) | Centers its pitch on real-time, auditable 5e calculations. | An explanation panel is valuable, not unique. The opportunity is consistent explanations across personal builds, party projections and shared decisions. |
| [Improved Initiative](https://improvedinitiative.app/) | Narrow combat promise: fast initiative, HP changes and statblocks. | Don't sell Party Tracker as yet another initiative tool. Demonstrate how quickly a DM can switch from combat to spotting a trap, a social scene and travel with the same people. |
| [Morelord Journeys for Foundry](https://foundryvtt.com/packages/morelord-journeys) | Persistent expeditions with roles, supplies, travel days and camp inside a VTT. | Overland automation exists elsewhere. ThelemarTools can offer a browser-only, DM-operated alternative with physical dice, visible Risk and no map server dependency. |
| Existing 5etools, paper, a group chat and a spreadsheet | Almost no switching cost, easy improvisation, no synchronized outage. | The hardest competitor. A player should be able to participate with paper. The DM must be able to resolve a manual exception without fighting the software. |

The advantage, if earned, is **how these capabilities work together**. Start smaller than a campaign: a DM enters four names, checks whether a ravine is a credible obstacle, runs a dangerous day of travel and resumes the consequences next week. Players can keep paper sheets. Later, a DM publishes a rule, a player sees what it changes before committing, the DM gets the permitted view, and both can trace the next roll. The differentiator is not the number of tabs, imported books or implemented subclasses.

**The strongest argument against my recommendation:** if the Hub only saves one group the occasional chat message, even a well-integrated server may be a poor use of its maintainer's time. A versioned campaign pack, a QR link to a session, an accurate one-way party snapshot and a printable summary may capture most of the value. The case for keeping the full Hub is stronger when remote effects, inventory, campaign-wide content updates and recovery are used repeatedly. I would measure which of those activities would actually be missed before expanding them. I would not discard an already functioning server to run this experiment.

### What would convince me there is product-market fit

I found evidence of serious private use and useful reported problems, not a representative acquisition funnel, retention cohort or willingness-to-pay study. Commit volume, upstream issue coverage and automated test count are not user demand. Treat these as experiments, in order:

1. **The home table.** Run the existing private acceptance exercise and separately observe a normal session. Count interventions by the maintainer, times someone asks which copy is current, and times players abandon the tool for paper. Note what paper did better.
2. **Independent tables, only after the private gate permits it.** Recruit five groups with no developer at the table: two heavily customized, two mostly standard, one with mixed phone/paper participation. Give each a short invitation and no training call. Compare prep time, first playable turn, corrections and the next naturally scheduled session with their current setup.
3. **A predeclared decision rule.** As a discovery threshold, look for at least four of five DMs setting up unaided and three of five groups voluntarily using it for their next two scheduled games. Follow up on every dropout. Five groups can falsify a bad idea, not establish market size. If players retain the personal sheet but DMs stop using Hub, invest in portability and DM summaries instead of more synchronization.

Use opt-in, coarse task events or facilitator observation. Do not collect character text, private notes, dice histories, exact homebrew, invite contents or player identities for product analytics. Record scheduled opportunities, not just weekly active users: a monthly group can be highly retained.

## 3. What it feels like to use

### The same new player gets two different products

![First visit at 390 pixels. Left: character-sheet-wip opens a level-zero draft. Right: multiplayer-hub in local mode shows Create Character and Import Character below its context controls.](first-visit.png)

**Left: Sheet. Right: Hub, signed out.** Both contain the mobile welcome UI. On the Sheet branch, startup creates a pristine draft with an ID. The first-run check effectively asks “is there an ID?” rather than “has this person started a character?” The green check, one-option selector and level zero suggest that something already exists. Selecting the only selected option isn't a reliable way to start a wizard. Hub has much better primary actions, but spends the top of the phone explaining storage before there is anything to store.

Use explicit states: **no roster → untouched draft → editing → saved → saving failed**. A saved level-zero character is valid; don't infer emptiness from name or level. Show **Create character**, **Import file**, and a secondary **Start with a blank sheet**. If a roster exists, show **Resume Rowan** and a small source label. “Not saved yet” is more useful than a success check on an untouched draft. Never discard edits or silently convert a local draft to a campaign character.

Evidence: [startup](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet.js#L280-L291), [draft creation](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet.js#L1939-L1953), [ID predicate](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet.js#L25720), [first-run check](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-mobile.js#L1370-L1402). A control run with only the three local packs still had a pristine draft, `hasCurrentCharacter() === true`, and the first-run section hidden.

### The table has less attention to spare than the builder

![Phone captures, left to right: the play header overflowing on the right, a new DM board without panels, and the signed-out Hub with small context text.](session-controls.png)

**Left: player.** At a 390 CSS-pixel viewport, opening **More → Alt View** by touch produced a 458-pixel-wide document. The damage button occupied x=401–426 and the temporary HP button x=428–458. A player can see HP but not the controls beside it. A temporary in-browser change giving vitals their own full-width row and letting the class subtitle wrap brought the document back to 390 and the damage button's right edge to x=140. This is a layout correction, not an argument for a new framework. Check long names, multiclass characters, enlarged text, both themes and real Safari before shipping. Never conceal the symptom with `overflow: hidden`.

**Center: DM Screen, not the new tracker pages.** On both original branches a fresh phone board showed no add-panel targets. With a 347-pixel board the initializer rounds down after dividing by 360, producing zero columns. The Sheet branch showed four add controls at 768 and six at 1440. Those desktop pluses are click-handled spans outside the normal tab order. The sidebar plus is a different action. The [current initializer](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/dmscreen.js#L61-L69) still uses that calculation. Clamp initial and recovered empty dimensions to at least one, preserve nonempty saved layouts, and use named buttons. Offer **Run combat**, **Track the party**, **Plan travel**, or **Blank**. The middle two should now link directly to the standalone tools, not recreate their old editors on the board.

**Right: Hub.** In light mode, the 14px active navigation link computed to `#337ab7` on `#005e66`, approximately **1.65:1**, versus [4.5:1 for normal text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). The explanatory paragraph rendered at 10px despite being set to `1rem`. This is what happens when two design systems disagree about the root font. Reconcile computed sizes and states, not just color variables in a design file. Give frequent touch controls approximately 44px targets; measure spacing before declaring smaller ones formal [WCAG failures](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

### Preserve density, change the order of decisions

On desktop Rowan's HP, AC, initiative and class resources form a useful scan pattern. The guided builder, keyboard accelerators, favorites, separate play view, persistent phone controls and customizable DM board are all worth keeping. A generic “clean” dashboard with one metric per giant card would be a regression.

The problem is *priority*. The full sheet promotes Quick Build and advancement every time. The play view still gives premium space to Level Up, Full Sheet and sometimes an empty Favorites area before the user's first attack. On the phone, a substantial portion of the first view can be a portrait placeholder or character metadata. Make **Play** and **Manage** explicit destinations, remember the last choice per device and character, and put immediate actions first in Play. Keep the powerful multipane view for people who have learned it.

| Moment | Primary surface | Secondary, still discoverable |
|---|---|---|
| Arrive | Continue last character/table, search rules, create/import | Full reference directory, data and appearance settings |
| Take a turn | HP, concentration/conditions, attacks, relevant spells, remaining actions, recent change | Advancement, full spell catalog, layout, crafting administration |
| Set up a campaign | Invite, add or choose a character, explain who can see what, show readiness | Provider details, policy versions, advanced per-field sharing |
| Run a session | Party, initiative, unresolved effects, connection state | Campaign administration, invitations and catalog publishing |
| Recover | What changed, what is safe, what needs a choice | Technical details, export, support information |

On the homepage, keep the role-based directory and fast search. Add one compact task row above it. Right now the [Sheet homepage](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/index.html#L69-L128) displays “5etools” while the browser title is ThelemarTools. The [README](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/README.md) sends readers to upstream. The Hub's navigation includes Character Sheet and Campaign Hub but its home tile grid lacks the Sheet branch's character shortcut. Explain the fork, give the fork its own getting-started and support path, preserve attribution, and link the actual products consistently. Separate edition and table rules in search results. A compact “2014 · allowed here” is more informative than another unexplained source abbreviation.

**Visually, I would keep the character sheet recognizable.** Keep the display serif for identities and a plain face for rules and numbers. Use aligned, fixed-width digits for changing values. Today the portrait frame, colored stat blocks, resource gradients, emoji, icon font, star controls and bright advancement button all compete to explain importance. Reserve the strongest accent for the player's likely next action; reserve warning and danger treatments for consequences. A routine “Use” shouldn't look more dangerous than losing unsaved work. Pick a single icon family for actions, pair unfamiliar icons with words, and use a brief written outcome after every consequential click. These are more valuable than a new palette.

**For the expert DM, preserve the distinction between copies and live tools.** The [Encounter Workspace handoff](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/docs/dmscreen/09-encounter-workspace-handoff.md) deliberately sends an initiative snapshot, without ongoing HP sync or shared-turn grouping. That is a good isolation choice for a reusable encounter. Put “Copy 6 combatants into Initiative · later edits stay separate” on the action, show what won't transfer, and link to the receiving tracker. A snapshot can be correct when made and misleading five minutes later.

### Recovery is part of the interface

**An export preview can be wrong even when the file is correct.** With Rowan, the raw-data textarea did not parse as JSON; an encoded quotation mark inside a rendered dice attribute had become a literal quotation mark. The downloaded file parsed and passed validation. [Create the textarea first and assign its value](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-export.js#L123-L126) from the same serialized string used for copying. Compare parsed content after accounting for file metadata. This is not evidence of a corrupt download.

**Missing optional books should not take over the screen.** Both pinned homebrew indexes list 52 imports, 49 remote. With external requests deliberately unavailable, [per-source alerts](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/utils-brew/utils-brew-base.js#L345-L381) stacked over the controls and told phone users to consult a developer console. This is a failure-mode observation, not an outage claim. The loader also has a deployment-mode guard. Aggregate failures into one message: “Some books couldn't load. Rowan can still open. Retry · See affected choices.” If a missing book is essential, mark those calculations unavailable and protect stored choices. Don't silently recalculate a weaker character.

**Local index recovery (24 December follow-up).** On self-hosted copies, **Details** lists the files that couldn't load. **Retry** fetches only those files and updates the same notice. It never reloads the page or writes to saved characters or installed books. Already-open pages may still use their original catalogs. Save your edits before refreshing, and check any choices or totals that depend on missing books.

`BrewUtil2.getLocalBrewLoadStatus()` and `PrereleaseUtil.getLocalBrewLoadStatus()` return `null` for an unchecked or skipped index, otherwise `{loaded, failed, isRetrying, processing}`. The file lists cover that index only. Loaded entries include declared source IDs and `isRecovered`; failed filenames don't establish source IDs. `pRetryLocalBrew()` returns the updated snapshot. `processing` tracks the combined brew merge (`pending`, `merged` or `failed`), not the open page's catalog. A download doesn't verify a rule or refresh a sheet's calculations.

**Local Sheet recovery.** The [class and subclass guard](../charactersheet/04-state-management.md#character-drafts-roster-persistence-and-deletion) checks the winning save against the Sheet's actual definitions before automatic repairs. If required rules are missing, download the original JSON, restore the books and reopen the character. This is not a check of every content dependency.

## 3A. The new DM experience: Party Tracker and Journey Tracker

**The standalone pages are a better product decision than expanding the old panels.** Party Tracker answers a question across several people at once. Journey Tracker walks a group through a sequence of decisions over time. A table is right for the first, a guided board is right for the second, and neither needs to fit inside an arbitrary rectangle on a DM Screen. Keep the DM Screen as a place to glance at the party and run other tools.

### Party Tracker: the best demonstration to give a new DM

![Four level-five characters, Rowan after seven damage, Finn poisoned, Lark critical, and the odds of passing a DC 15 Athletics group check.](party-command.png)

The strongest part is the connection between **individual ability and a party decision**. In this example Rowan has a 55% chance at DC 15 Athletics, Mira and Lark 30% each, and poisoned Finn 9%. The chance of at least two succeeding is about **36%**. A DM can see why a crossing that looks reasonable to the strongest character may be hard for the group. No one has to open four sheets, and the players can still roll their own dice.

Keep the five lenses. Combat, Exploration, Social and Travel preserve familiar faces and core information while changing the supporting columns. Skills is the deep comparison view. That is a better answer to information density than showing every stat all the time or hiding everything behind individual character cards. The critical-HP wording, fast damage entry, Undo and condition explanations work particularly well together. The next iteration should help the DM make a ruling, not imply the player with the highest percentage must always act. Let the fiction decide who attempts the check.

**Two small but misleading labels:** “2 of 4 pass” reads like a result or an exact count. Say **“At least 2 of 4 needed · 36% chance.”** The exact [group calculation](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-engine.js#L609-L635) correctly gave a 0.4455% chance of all four passing, but the [formatter](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-view-checkbar.js#L42) displayed 0%. Use “<1%” and “>99%” near the extremes; reserve 0% and 100% for certainty. Likewise [“Initiative order”](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-glance.js#L75-L77) ranks bonuses, not rolled turns. Call it **Initiative bonuses** and leave turn order to the encounter.

### Journey Tracker: the strongest evidence for a distinctive product

![Dawn presents the route, projected supplies, planned rest stops, weather, the linked party and the risk ranges.](journey-dawn.png)

The design does something useful before any dice are rolled: it explains tradeoffs. A DM sees what pace changes, what the party will consume, how much travel a rest costs and how likely an encounter is. At Risk 0, the default chart still shows a 17% chance of an Intense result. That makes the modifier understandable. Keep the distinction between a weather suggestion and an automatic rule, and between **the occurrence of a night event** and **whether the guard spots it**.

![In a separate four-hero scenario, the morning board shows Navigate, Scout, Map and Forage alongside the current risk and next action.](journey-jobs.png)

The board is most effective when the DM can alternate between table and screen. **Next** names the next task, the roll view explains the DC, and a called-out total works alongside automatic rolls. I assigned four jobs, rolled them, entered a 12 on the Risk die and got an Intense 11 after a −1 modifier. All four job totals were still present after reload. In a separate engine-driven four-person day under Extreme Heat, starting from 12 each of rations, water and torches, Day 2 reopened at 8, 4 and 10. The unresolved encounter on the second watch survived in the timeline. Preserving a loose end without blocking the DM is excellent design.

The tradeoff is **how much play the procedure earns**. A three-segment day with four active characters can create twelve individual job checks before stealth, Risk, camp and watches. Great for a survival campaign; excessive for a routine trip to town. Promote the existing **copy jobs, not rolls** and **roll remaining** controls as a short path. For uneventful travel, trial a single compact review of changes since the last segment, with a stop for unusual weather, shortages, dangerous results or a player decision. Don't secretly collapse three independent Risk rolls into one, or treat compressing the UI as permission to change the rules.

### Where the tools disagree or lose work

These are different failures with different remedies. The first two deserve attention before more feature work.

**1. Two Party tabs can undo each other's changes without warning.** I opened the same two characters in two Party Tracker tabs and kept Journey Tracker open. I changed different people, using the HP editors, and let each change publish before making the next.

| Action | Party tab A, Rowan / Mira | Party tab B, Rowan / Mira | Journey Tracker |
|---|---|---|---|
| Start | 54 / 31 | 54 / 31 | 54 / 31 |
| A: Rowan takes 7 damage | 47 / 31 | 54 / 31 | 47 / 31 |
| B: Mira takes 5 damage | 47 / 31 | 54 / 26 | 54 / 26 |

A newly opened Party tab loaded **54 / 26**, not **47 / 26**. This is a persisted lost update, not just stale rendering. “One writer” means one page *type* here; each open tab has its own [in-memory store and whole-party save loop](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-store.js#L528-L588). The second tab didn't know about Rowan's damage.

**Immediate containment:** give one tab editing control; keep additional tabs live and read-only with a clear takeover action. **Durable fix:** check a stored revision in the same transaction as the write, reject stale edits or safely reapply a specific command to current data, and publish only the accepted version. Merely queuing stale whole-party writes still loses edits. Distinguish **saved here** from **shared with other tabs**: [roster publication can return null](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-roster.js#L214-L225) and its caller currently ignores that result. For Journey, separate roster refresh from saving the whole journey: [setPlayers](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/journeytracker/journeytracker-engine.js#L379-L387) presently triggers a save. I did not reproduce lost journey progress in the analogous two-Journey-tab trial.

**2. A hero joining at midday can change what the morning was worth.** Two heroes at Slow pace each rolled 12 against DC 10 on party stealth. Both passed, earning −2 Risk. A typed 11 became 9, Moderate. I closed Morning and added a third hero through Party Tracker. The open Journey page's Risk changed from **−2 to 0**, including after reload. Morning's stored roll was still 9 with the original −2. In a separate engine replay, changing the area DC to 15 with the original two heroes changed the completed contribution from −2 to **+2**. The historical die was not rerolled; the running total was recomputed from different inputs.

The [completion path](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/journeytracker/journeytracker-engine.js#L730-L746) freezes pace and weather. The [Risk breakdown and stealth check](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/journeytracker/journeytracker-engine.js#L625-L697) still consult today's roster size and current DC. Freeze the participants, effective DC, outcome and resulting Risk entries when a segment closes. Keep live data for future decisions. Make **Reopen** the explicit way to correct history, with a preview of downstream consequences. Old saves without enough context should retain known totals and indicate uncertainty, not invent the missing participants.

**3. A synced condition isn't necessarily an applied condition.** I gave four synthetic heroes the same +5 Survival, selected 2024 exhaustion and compared a DC 10 check with travel auto-rolls at normal pace in clear weather.

| Character state | Party Tracker's Survival check | Journey Tracker's automatic roll |
|---|---|---|
| Healthy | +5, normal, 80% | +5, one die |
| Exhaustion 2 | +1, 60%; shows the −4 penalty | Navigate used +5, one die |
| Poisoned | +5 with disadvantage, 64% | Scout using Survival used +5, one die |

This is a difference in what the tools automate, not necessarily a disagreement about the house rules. [Party checks](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-engine.js#L586-L600) account for status at roll time. The [Journey adapter](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/journeytracker/journeytracker-party.js#L73-L101) gets a skill number and display status, while [Journey auto-rolls](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/journeytracker/journeytracker-engine.js#L493-L538) use their own pace and weather rules. “Party synced” invites a stronger interpretation. Share a small roll-context function that returns bonus, advantage/disadvantage, eligibility and reasons. Combine competing sources once, and never apply a penalty twice to a total the player already supplied. Until then, state which adjustments the DM must make.

**4. An import can be approximate or overwrite a live situation.** In a controlled failure I blocked only the sheet-state module in the second of two otherwise equivalent cleric imports. The UI reported the same successful addition both times. Climb speed went from 30 to 0, Arcana from +5 to 0, and Athletics from +3 to −1. The console warned; the [import UI](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/partytracker/partytracker-view-import.js#L49-L99) did not. Keep the fallback, but mark the row **Estimated · Retry calculation** and avoid silently replacing better data.

In a separate same-ID re-import, Kira was at 23 HP and Poisoned. Re-importing an older file put her back at 30 HP without Poisoned. **Undo restored both**, a good safeguard. This is intentional snapshot replacement, unlike the two-tab loss. When values conflict, offer **Update build, keep current combat** versus **Replace from file**, with the changed HP and conditions shown before commitment. Preserve stable roster IDs and DM notes.

### The phone needs a different arrangement, not a second product

![At 390 by 844 with help closed: Party's chance column overlaps HP; Journey's Dawn controls occupy most of the first screen.](trackers-phone.png)

**Party:** with four members and a DC entered, the 356px table region contained an 864px row. The pinned chance cell painted over HP; the check bar covered part of the lens tabs. Only two complete characters fit above the summary. This is worse than needing to scroll: a DM can misread the number they're about to change. Keep name, HP and condition count visible; show the check underneath each name, collapse the check controls to “Athletics · DC 15 · Group” and put the summary below the roster. Preserve the wide table on laptops.

**Journey:** the page fit horizontally, but Dawn was 3,698px tall in a 390×844 viewport. The first Next button started at y=814 and Rations at y=2,431. Collapse the future itinerary into **Morning · 1 of 3**, lead with today's exceptions, and keep the current hero and available jobs together. On small screens, let the skill selector and remove button wrap instead of squeezing the selected skill away. Keep the day rail on larger screens. The two equally prominent **Start the day** buttons on desktop do the same job; a single persistent next action is enough.

**Both:** the first-visit tips can obscure the very import or setup choices they explain. Replace the automatic long guides with one inline instruction, then offer full help on demand. Keep keyboard shortcuts on desktop. After assigning a job, Journey automatically selects the next idle hero; tapping that hero again deselects them. Keep “Now assigning Mira” visible above the jobs and make the selected state unmistakable. This small detail matters when the DM looks away to answer a player.

### What to reuse across the site

The technical win is that each page has a clear job. [Party Tracker](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/docs/partytracker/05-roster-and-store.md#L5-L25) has a calculation module separate from its views, a store for edits, and a small published roster. Journey has an engine with replaceable dice and storage, a separate adapter and a readable Risk breakdown. It was possible to replay a day and change one variable without recreating the whole interface. **That is stronger evidence for this architecture than its folder structure.** Use it as the first model for extracting the sheet. A new UI framework is less urgent than it looked in the original review.

| Connection today | What the DM should be told |
|---|---|
| Character Sheet file → Party Tracker | **Imported copy.** Re-import to update; editing party HP does not update the player's sheet. |
| Party Tracker → DM Screen panel and Journey | **Live in this browser.** The panel is read-only. Journey reads the roster, not every rule or the player's inventory. |
| Party Tracker → Encounter Workspace | **Copy or refresh.** The roster is available live, but [refreshing existing combatants](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/encounterworkspace/encounterworkspace-party.js#L262-L286) updates HP and AC, not initiative and encounter conditions. |
| Old DM Screen → standalone tools | **Migration.** Keep the read-only original and the conversion report. Existing Journey panels are signposts, not a second place to edit. |

The current [party adapter](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/docs/journeytracker/03-party-integration.md#L40-L62) gives every saved journey the same current party. When the roster disappears, the manual party takes over; a fresh manual party has four placeholder heroes. This is convenient for one group, risky for a DM running two campaigns. Let a journey remember a party identity and ask before substituting a different party mid-day. Keep a manual option for paper players. Before adding inventory sync, tell the DM whether supplies are estimates, a separate expedition stock or items that will actually be consumed.

**Design evidence, not user research.** Two independent passes covered visual usability and automated signals, plus the interaction probes described above. Subjective scores use 0–4 per heuristic. These are separate targets, not improvements measured against the old board's score.

| Usability heuristic | Party | Journey | Main reason |
|---|---:|---:|---|
| Status visibility | 3 | 3 | Strong summaries, unclear limits to sync |
| Match to play | 4 | 4 | Scene-specific stats and a recognizable travel day |
| Control and freedom | 3 | 4 | Undo, manual outcomes and permissive progression |
| Consistency | 3 | 3 | Familiar actions; different meanings of shared data |
| Error prevention | 2 | 2 | Stale edits and mutable past results |
| Recognition | 2 | 2 | Hidden import paths and assignment selection |
| Efficiency | 3 | 3 | Lenses, hotkeys, Next and batch rolls |
| Visual priority | 2 | 2 | Phone controls crowd out the actual work |
| Recovery | 2 | 3 | Undo works; estimates and history need stronger warnings |
| Help | 2 | 2 | Useful material, intrusive first visit |
| **Total** | **26/40** | **28/40** | Better on a DM laptop than on a phone |

## 4. What the code actually says

### The branches are two evolving implementations of the same product

The common ancestor is `c9155417`, 23 August 2026. At the **22 December** tips there are 901 commits unique to Sheet and 916 unique to Hub, including merges. Of 1,550 and 760 paths changed respectively since that base, 94 changed on both sides, including 19 character-sheet JavaScript files. A scratch `git merge-tree` preview reported **44 conflicting paths, up from 30 on 19 December**. These are textual conflicts, not 44 product defects. The important new issue is that Hub still extends old DM panels that the Sheet branch replaced or removed.

| At the pinned tips | Sheet | Hub |
|---|---:|---:|
| Character-sheet JS files | 55 | 48 |
| `charactersheet-state.js` lines | 100,268 | 71,391 |
| Methods declared on `CharacterSheetState` | 2,965 | 2,070 |
| Lines in `getFeatureCalculations()` alone | 9,003 | 8,622 |
| Main sheet controller lines | 27,501 | 24,827 |
| Character-sheet Jest `.test.js` files | 722 | 549 |
| Hub Jest `.test.js` files | — | 176 |

These are source and test inventory measures, not complexity scores, code coverage or passing results. The stronger evidence is the direction of the dependencies:

- **A read can change the character.** Sheet's [`getFeatureCalculations()`](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-state.js#L28653-L28672) calls reconciliation; [armor reconciliation](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-state.js#L83475-L83506) can change a binding and generated rows. [`toJson()`](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-state.js#L6076-L6088) also reconciles before cloning. These repairs can be necessary. Hiding them in reads makes caching, comparing revisions and explaining an unexpected write hard. This is a design risk, not proof it caused any particular Hub incident.
- **A number can be correct and the screen stale.** The recent [resource refresh fix](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet.js#L10083-L10096) has to know about Overview, Features, active states, several combat fragments, custom abilities and Play. Calling the full combat renderer clears an armed spell rider. Replacing every fragment with a full rerender would fix one problem and create another. Separate transient interaction state from saved resources, then update only subscribed views.
- **The same local store has different coordination conventions.** [Sheet](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet.js#L1694-L1713) and [Hub local mode](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/js/hub/hub-character-repository.js#L22-L78) use `charsheet-characters`, but name their browser locks differently. If both writers ever coexist on one origin, they won't serialize each other. This is not a claim of observed loss across distinct sites. Preserve Sheet's newer draft, stale-tab deletion, rescue and failed-save behavior in one adapter. Retire legacy writers deliberately, including old tabs during upgrades.
- **Good reuse has a high packaging cost.** The server derives statistics with the actual sheet rather than a second formula book. But it loads browser globals, temporarily silences the global console for private-data safety and relies on a [hand-maintained Docker copy list](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/server/Dockerfile#L94-L105). Sheet's state file imports progression, companion, item, artificer and other helpers not in that list. A clean source merge can still produce an image that fails to load. Build one headless package with explicit dependencies and injected, redacted diagnostics. Exercise the built artifact in CI.
- **The cost of a feature extends beyond the feature.** Hub's PostgreSQL store is 12,635 lines, its in-memory counterpart 7,876, `hub-page.js` 5,884 and its HTTP character repository 3,818. Both stores implement multi-target creation and finalization. Share pure decisions, not fake database semantics. Keep transaction, lock and retry behavior tested against real PostgreSQL; don't treat a passing in-memory suite as equivalent.

### Performance: simplify what the page needs before changing frameworks

I measured the following in fresh Edge contexts against local static snapshots. These are **decoded same-origin resource bodies**, excluding the main document and external downloads, not compressed network bytes, RAM, production load times or field percentiles. External requests and service workers were blocked. Sampled after load/overlay removal; background work can continue.

| Page | Approx. decoded MB | What matters |
|---|---:|---|
| Sheet branch home | 13.97 | A directory visit triggered substantial game data loading. Find out which is required for search versus incidental initialization. |
| Sheet branch spells | 14.57 | Virtualized lists reduce DOM work but not the catalog downloaded. |
| Sheet branch fresh character | 31.97 | 14.90 MB JS and 15.56 MB JSON before choosing a class. |
| Hub branch local character | 29.50 | Same broad data-loading pattern despite the different branch. |
| Hub signed-out shell | 0.89 | Its deliberately small boot graph is a useful counterexample, not a fair like-for-like sheet benchmark. |

The most actionable observation is the **2,913,228-byte crafting catalog**. The [sheet](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet.js#L346-L377) does defer its crafting picker, but startup calls `DataUtil.itemMaterial.loadJSON()`, which [points to the same file](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/utils.js#L7946-L7949). It finished downloading before the loading overlay left on both branches. Generate a small materials/resonances projection from the same source and load recipes and harvesting on demand. Preserve source-qualified deduplication and matching data versions. Don't just move the picker a second time.

Then split **resume existing character** from **browse everything to build one**. Generate a compact index, resolve the character's actual dependencies and required campaign policy first, defer unrelated classes, pickers, exports and DM tools. Keep a clear incomplete-data state. Let users explicitly pin a rules pack for local use. A worker is useful only after a trace shows parsing/indexing is delaying input; it cannot fix unnecessary downloads. Reuse the [list compatibility option](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/docs/list-virtualization.md#L1-L23) for assistive technology and browser Find.

Measure cold and warm **time until a real roll or HP change works**, not just when a skeleton appears. Use a modest Android phone and an iPhone, with normal and interrupted connectivity, local and campaign, small and complex characters. Proposed first budgets: no full recipe catalog on a non-crafting open, no unrelated Builder bundle on resume, and warm resume to usable controls under two seconds at the 75th percentile on agreed devices. Revisit the time budget after field baselines.

## 5. If I had a blank repository

I would build the same *capabilities* in a different order: a portable character that survives a reload; one explainable roll; a DM view of that character; one confirmed shared change; then more content. An unusually complex class is a great design test after that loop works, not the first thing I would implement.

### Architecture I would choose

| Boundary | Responsibility | What must never happen there |
|---|---|---|
| Content compiler | Turn authorized sources into versioned catalogs, searchable indexes, identifiers, references and reviewed mechanical effects | Treat new wording as permission to silently alter existing saves |
| Rules library | Given a snapshot, choices, rules version and explicit inputs, calculate values, permitted actions, explanations and proposed changes | Read the DOM, use a global current character, save data or call a language model |
| Application layer | Orchestrate create, equip, rest, respec, cast, transfer; collect choices, validate, commit and publish the result | Let a view invent a second payment or apply an effect before confirmation |
| Local storage | IndexedDB, durable drafts, recovery, migrations, import/export, tab coordination | Assume browser storage is a backup or transparently sync an independent copy |
| Campaign service | Membership, visibility, idempotency, revisions, transactions, immutable rules, event delivery and recovery | Trust a client-derived outcome or expose everyone else's raw documents |
| Views | Search, Manage, Play, DM workspace, campaign brief | Decide game rules, store duplicate balances or confuse a selected campaign with the document being edited |

For **new code** I would use strict TypeScript, shared ESM packages and runtime schemas for network messages and saved files. A type checker helps programmers agree on shapes; it cannot validate a four-year-old JSON export. Use the existing schema tooling where suitable. Keep the original import format behind a versioned adapter and preserve unknown manual additions. Give removals and migrations explicit previews and a tested recovery path.

For a greenfield UI I would pick a small number of task-oriented routes with a consistent component system, probably React with TypeScript and Vite given ecosystem and staffing, not because React makes calculations correct. Vue or Svelte are reasonable for a small long-lived team already fluent in them. The important decision is that the view observes state and sends intentions. **In this repository I would keep the working vanilla reference pages and use a new component boundary only where it removes measured coordination pain.** One DOM subtree has one owner. Trial it on resource controls or campaign requests, including focus restoration and failure states, before paying for two UI stacks.

Keep static delivery for reference content, IndexedDB for personal records, and one Node/Fastify application with PostgreSQL for shared campaigns. A modular monolith means one deployment with separate internal responsibilities. It is easier to operate and lets one database transaction settle a group action. Keep WebSockets for live notification and catch-up, not as the only record of truth. No microservices, Kubernetes, full event sourcing, native mobile rewrite or collaborative text algorithm is justified by the present workload.

### How the rules should work

Separate **facts** (what was chosen, equipped, spent or overridden), **derived values** (AC, skill totals, remaining capacity), and **temporary UI state** (open drawer, selected target, armed attack). A command changes facts. A selector reads them. A migration upgrades old facts once. A preview works on a candidate, not a live character. Cache only after reads have no side effects, and include the active rules and catalog version in the cache key.

The [Respec transaction](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/docs/charactersheet/22-respec.md#L3-L22), [progression decision manifest](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/js/charactersheet/charactersheet-progression.js#L1-L25), Hub's focused `js/rules` modules, and [crafting's single inventory](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/docs/charactersheet/16-crafting.md#L113-L128) are existing examples to extend. A material spent on a craft is gone from the spell picker because both consult the same inventory. HP, conditions, feature uses and spell slots deserve the same simplicity.

Do not turn every unusual subclass into a giant rules language. Support a small reviewed vocabulary for common grants, modifiers, conditions, costs and triggers. Use ordinary, isolated code for exceptional mechanics. Preserve original text, source and edition. Show **Automatic**, **Ask at use**, or **Manual** at the point of action. A DM ruling should record its reason and duration; it need not masquerade as a new universal rule. This preserves the project's best quality: willingness to handle unusual tables without pretending a machine can adjudicate every situation.

## 5A. Own the schemas without losing 5etools compatibility

**A schema checks what a file can say. A converter decides how to express it elsewhere. A rules engine decides what happens in play.** For example, a schema can require a sword's material to name a source; it cannot by itself prove that the material exists, decide how it affects damage, or teach another application to apply that effect. Those are separate responsibilities. This is why I would keep JSON Schema as the technology but allow ThelemarTools to use a very different data model where it earns its keep.

### Compatibility is already a live problem

The project consumes the schemas through the published `5etools-utils` dependency. It does not need a checkout of a second repository to validate ordinary content. There is also no single version of “the 5etools schema” shared by the three code lines:

| Source inspected | Locked `5etools-utils` | Version declared inside `brew/homebrew.json` |
|---|---|---|
| [Hub · 594103b1](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/package-lock.json#L6109-L6113) | 0.16.15 | 1.14.0 |
| [Sheet · 14cd7450](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/package-lock.json#L6306-L6310) | 0.16.43 | 1.14.1 |
| [Upstream site v2.42.0 · 01b77a4f](https://github.com/5etools-mirror-3/5etools-src/blob/01b77a4f/package-lock.json#L5997-L6001) | 0.17.44 | 1.15.1 |

I compared the same [Traveler's Guide to Thelemar source](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/homebrew/TravelersGuidetoThelemar.json) against the three packaged homebrew definitions. All three close the root to unrecognized fields and omit these five collections:

| Thelemar collection | Records | What to do on a standard export |
|---|---:|---|
| `combatMethod` | 321 | Preserve mechanics natively. Offer a readable reference when the target supports one, not a claim that a stamina cost or stance is automated. |
| `itemMaterial` | 72 | Keep reusable material rules native. Describe the selected material on an exported item if appropriate. |
| `itemUpgrade` | 58 | Map an effect only when the target expresses the same effect. Distinguish a finished item's stats from an upgrade recipe. |
| `draconicResonance` | 18 | Retain links to their definitions. Report any effects not expressible by the target. |
| `divineFavor` | 4 | Keep the native grant and progression rules; offer readable text where possible. |
| **Total** | **473** | **A count of records whose collection is unsupported, not 473 broken records or 473 guaranteed losses.** |

With the Sheet's actual 0.16.43 validator, each of those keys independently caused a valid control brew to fail. Removing the five arrays from a copy of the real book still left `_meta.itemUpgradeTypes` unsupported. The short source code `TGTT` also failed that profile's source rule in isolation, and an item's `variantComponent` was rejected. **Deleting unknown top-level keys is not a converter.** Nor does failing the upstream publishing schema prove the existing fork cannot load its own content. These are different claims.

There is already useful groundwork:

- [Combat methods](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/test/util-combatmethods-schema.js#L14-L27) have a local schema reusing upstream definitions for sources, prerequisites and entries. [Creature transformations](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/test/util-creature-transformation-schema.js#L11-L39) add identity and behavior checks beyond the JSON structure. Keep both patterns.
- [Item composition](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/test/util-item-composition-schema.js#L32-L72) is validated locally, then removed from a **copy** for upstream validation. That is a useful starting point for export, not an existing reversible converter.
- The [ordinary JSON check](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/test/test-json.js#L132-L161) enumerates `data`, not every complete homebrew book. The [combat method check](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/test/util-combatmethods-schema.js#L93-L106) validates the corresponding slice of TGTT. The [NPC export checks](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/test/util-npc-export-schema.js#L18-L43) use site schemas. Those are valuable checks, but none by itself certifies an entire file as portable homebrew. Make the distinction explicit in CI.

### Which architecture I would choose

| Option | Advantage | Cost | Verdict |
|---|---|---|---|
| Fork all upstream schemas and patch them | Most existing files and tooling carry over initially. | Every upstream release creates another comparison. A permissive fork can approve files the original rejects. | Only for a narrow, temporary compatibility patch with a named removal condition. |
| Redesign every entity immediately | Maximum freedom and consistent terminology. | Rebuilds import, rendering, indexing, references, editors and exports together. A conversion bug affects the entire library. | Not justified. |
| **Own the native format and convert at the edges** | New mechanics can evolve independently. Existing 5etools data can stay in its original form until it needs editing. | Requires explicit mappings, sample files and a release policy. | **Recommended. Start small and expand by entity type.** |

**Where it lives:** start with a self-contained package in this repository, for example `packages/thelemar-content`. Put the native schemas, migrations, import/export mappings, examples and compatibility tests together. Give it a version and a public interface from day one. Keep browser UI, database access and global page state out of it. Publish the same package for authoring tools when a second consumer needs it. Move development to a separate repository only if consumers genuinely need independent maintainers or releases. A package, a Git repository and a published release are three different decisions.

**What it owns:** start with a versioned pack manifest, stable entity identifiers, references, dependencies, provenance and Thelemar-specific mechanics. Reuse the established format for rich text, tables, tags and ordinary entities where it works. For extensions, validate a standard base and a separately named native section. For genuinely new things such as combat methods, use native definitions directly. Do not add arbitrary fields to stock objects and hope `allOf` will allow them: [closed JSON Schemas do not work that way](https://json-schema.org/understanding-json-schema/reference/object#extending-closed-schemas). Keep draft 2020-12 and Ajv; derive editor types from the schemas when practical rather than maintaining two handwritten definitions.

**One editable source per entity.** Upstream books remain upstream inputs. Thelemar additions to them are separately authored, versioned changes tied to a specific base identity. Thelemar originals can be entirely native. Treat today's mixed TGTT file as a supported legacy input; don't require authors to migrate it before the new system has proven itself. Build the existing renderer's familiar records and the rules engine's mechanical facts from those sources. Do not hand-edit the generated output. If an upstream revision changes a field an overlay depends on, stop and show the old base, new base and local change rather than silently applying it.

Keep these contracts separate: **content definitions** describe a type of sword; **character saves** record who owns a particular one and how worn it is; **party and journey records** describe the current table and past events; **Hub messages** express authorized actions. A new material should not require a character-save migration or a network protocol change unless the saved data or transmitted behavior actually changes.

### How easy conversion should feel

For the author: **Open file → review any exceptions → edit once → choose the destination.** Detect native, supported legacy Thelemar and standard 5etools files from explicit metadata and structure. Ask only when ambiguous. A legacy TGTT book should never be misclassified as broken standard brew and “cleaned” by deleting its distinctive features.

| User action | Output | Promise |
|---|---|---|
| **Save Thelemar pack** | One native file with its format version, dependencies, native mechanics and preserved source information | The editable master. Full fidelity for supported native content. |
| **Export for 5etools** | A normal homebrew JSON file for a named target, with a separate conversion report | No proprietary keys in the standard file. Export exact equivalents automatically; preview readable substitutes and omissions. Block unresolved required links and unapproved loss. |
| **Export for editing in both tools** | The same standard JSON plus a companion file containing only the information needed to restore native details and their mapping | Rejoin matching data on return. If someone changed the base in another editor, compare it before reattaching. Never match by list position or name alone. |

**A concrete example.** I used a synthetic item called Road Token. It passed the stock site and homebrew validators. Adding an Iron material reference with the role `focus` failed stock validation, while the native composition validator accepted it and rejected an invalid role. Separating the material made the portable item valid again. Manually reattaching the saved material after JSON serialization restored an equal object. That is a small proof of the approach, not a finished importer. A useful export preview would read: **“Road Token will display in 5etools. Its Iron focus rules will not run there. Keep the Thelemar pack to edit those rules.”** This demonstrated structure, not whether that material is a legal choice for that item in play.

For a full book, make every entity and field accountable: **exact**, **equivalent after conversion**, **text only**, **preserved outside the standard file**, or **blocked**. Report the entity, field path, reason and available remedy. Reuse the [NPC export report pattern](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/docs/charactersheet/18-npc-export.md#L13-L36). If an upgrade's bonus is baked into a portable item's stats, record that fact so reimport cannot add the native effect a second time. If only the standard file survives, never claim to have recovered information it cannot contain.

### Four design rules that prevent expensive mistakes

1. **Identity is not display text.** TGTT has 353 class-feature records but only 244 distinct lowercased `name|source` pairs. Fighter's [Specialties at level 1](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/homebrew/TravelersGuidetoThelemar.json#L20196) and [level 5](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/homebrew/TravelersGuidetoThelemar.json#L20436) are different decisions. Keep stable native IDs, and map them to the full external identity for each kind, including class, subclass, level and source where relevant. If a target needs a different source code, use an explicit alias table and update references, tags and dependencies together; do not rename `TGTT` in existing saves.
2. **Keep the recipe and the result.** Preserve the original `_copy`, `_mod`, `_versions`, structured `entries`, inline tags and source context, not just rendered text or expanded values. Generate a resolved view for play. On unchanged export retain the original structure; on edited export distinguish an intentional flattened copy from a preserved inheritance relationship. Keep unrecognized source data intact but inactive. Reject ambiguous edits rather than silently reverting them.
3. **Version the right things.** Keep file-format version, book revision, rules behavior, converter version and target 5etools release distinct. Pin the full set of referenced schemas, not just the npm package. The installed brew validator follows a remote `plutonium-scenes` reference on a moving `main` branch. Cache a reviewed, versioned copy for offline checks where permitted; missing dependencies mean **unverified**, not **passed**. Test current and candidate targets side by side before changing defaults.
4. **Prove the promise at each level.** A file can be structurally valid but have broken references, render incorrectly or lack automation. Check the schema, resolve identities and dependencies, open the exported file in the intended unmodified 5etools release, then compare the supported behavior. Run both directions: standard → native → standard, and native → portable plus companion → native. Include edits in the other tool, reordered arrays, duplicate names, missing companions, edition differences, old versions and an intentionally unsupported effect. Compare meaningful fields and outcomes, not JSON whitespace. A strict export must fail when a required effect has no representation.

### First delivery and Hub boundary

**Start with a read-only compatibility report and a small item converter.** Inventory a complete TGTT book, including nested fields, without rewriting it. Use one ordinary item, one composed item, an inherited example, a deliberately invalid reference and a combat method that cannot be represented exactly. Prove the standard file loads independently and native data returns without double application. Only then expand to a full collection, spells and finally class progression. Keep the source unchanged and the existing importer available until the new path demonstrates parity.

Do this before game day if useful; do not change the deployed Hub contract to accommodate the pilot. The [current Hub admission rules](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/server/src/campaign-content.js#L71-L126) are a separate check. For scale, the Sheet's compact TGTT JSON alone measured **1,093,620 UTF-8 bytes**, already above Hub's **1,048,576-byte** V1 bundle limit, before wrapping. [TGTT is already in Hub's site index](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/homebrew/index.json#L58); this is not evidence that the installed site pack fails. Prefer references to an available, verified pack revision plus approved campaign changes over uploading duplicate books. Revalidate on the server and do not activate arbitrary mechanics just because they passed a schema.

## 6. Multiplayer: strong core, too much for the player to infer

### Where the new trackers should meet Hub

**Keep the standalone interfaces; port the Hub behavior, not its old panel layout.** The [Hub panel](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/js/dmscreen/partytracker/dmscreen-partytracker.js#L32-L71) receives campaign characters, connection status, campaign rules and inventory. It [excludes live Hub characters from board saves](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/js/dmscreen/partytracker/dmscreen-partytracker.js#L691-L720). The [new panel](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/dmscreen/partytracker/dmscreen-partytracker.js#L12-L47) is a reader of a local roster. Taking either side of this merge wholesale discards useful behavior.

Give the new views a party source with three clearly labeled possibilities: **manual**, **local Party Tracker**, or **campaign**. Supply the same display fields where available, plus permissions, freshness and scope. Keep campaign projections in their authorized context; do not copy them into the unscoped, persistent `partyRoster.v1` key. Clear them on account, role or campaign changes. A campaign edit must use the Hub's existing permitted action and show its outcome, not optimistically overwrite the local copy as if it were the server.

First ship a read-only campaign roster and compare it to the existing Hub DM view. Then enable one operation, such as damage, with reconnect and duplicate-delivery checks. Keep travel planning DM-owned initially. Promote a journey consequence to a proposed campaign action only when it needs to change someone else's character or inventory. A player being asked to accept a ration expenditure is a very different interaction from a DM estimating tomorrow's water.

### Why I would keep the transaction design

The [Hub's canonical documents and outbox](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/adr/0002-documents-events-and-leases.md) are good engineering. The database stores the accepted state and the notification together. A lost response can be retried as the same command instead of paying twice. A revision detects edits based on an old document. A lease identifies the editing device; a newer lease fences an old device out. A projection is the subset a viewer is permitted to see. Keep all of these. They solve different problems.

What I would change is how much of this machinery players must understand. The [active campaign](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/active-campaign-context.md#L9-L18) is a preference for navigation, not proof that the current sheet is shared. The [sheet label](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/js/charactersheet/charactersheet-campaign.js#L344) and switcher currently expose both concepts. Combine the explanation, not the underlying states:

| Situation | Show the player | Action |
|---|---|---|
| Local character with a campaign selected | “Rowan · On this device only. Not shared with Thursday.” | Open campaign copy, or add a copy if none exists |
| New campaign copy | “Thursday now has a separate Rowan. Future edits here won't update the original.” | Open Thursday's Rowan |
| Device takeover | “Editing on your laptop. This phone is viewing.” | Take over editing, with consequences |
| Lost acknowledgement | “Checking whether the heal went through. Don't spend another slot.” | Check result / retry the same action |
| Overlapping edits | “Your HP edit conflicts with a newer change. Your draft is safe.” | Compare values and preserve/export draft before resolution |

**Do not silently merge namesakes.** Carry an explicit origin relationship where permitted, not an assumption based on name. Tell the player what a copied character will reveal before confirmation. The campaign's [role-specific continuation and attention sections](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/campaign.html#L66-L100) are the right direction. Keep administration off the turn screen.

### A healing spell is also a distributed transaction

One caster asks three players. Two agree, one is away. The correct design cannot silently take the third player's consent, charge three slots, or let a disconnect duplicate the first two heals. It also cannot leave everyone waiting with no explanation.

Hub already [lets the caster apply an approved subset](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/js/charactersheet/charactersheet-peer-targeting.js#L1554-L1621). The [game-day record](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/game-day-backlog.md#L367-L381) says earlier behavior looked like a spell was cast but healed nobody. Do not reimplement the fix. Test whether new players understand the distinction between **asked**, **approved** and **applied**. Keep one persistent card on the sheet: “2 approved · 1 waiting · no slot spent. Apply to 2 now; this closes the remaining request.” After commit, show the cost once and the approved outcome to each authorized viewer. Do not leak a target's hidden HP or whether they were already full.

The same record says a historical import replay went from **48 rejections out of 63** to **one** after catalog and admission fixes. The remaining case was reported as a valid rejection. This is strong evidence for investing in pack identity and compatibility. It is not a 98% customer success rate. The sample mixed real and synthetic builds, and physical acceptance remains separate.

### The operations question

The pinned [roadmap](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/roadmap.md#L224-L242) records r19 deployed, host operations proven, and **private expansion still NO-GO**. The repository records later fixes and partial retests; it does not establish that the old divergence still reproduces. Keep the one-DM/two-player gate. The [roughly four-hour exercise](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/runbooks/private-game-day.md#L147-L163) is appropriate release qualification, not a substitute for watching a normal group use the product unprompted.

For a private group on a zero-recurring-cost target, keep the current host if it meets recovery requirements. Track maintainer minutes per release, restore rehearsal, failed rehearsal and support incident. The project already has drills and fallback qualification; simplify the *operator's sequence*, not the safeguards. Generate a single release summary from evidence: build, schema, enabled capabilities, fallback compatibility, backup age and last physical acceptance. A free server is expensive if only one person can recover it on game night.

Reconsider managed PostgreSQL and hosting when a second operator cannot restore confidently, recovery objectives cannot be met, or maintenance costs more than a paid alternative. A managed database does not remove application-level recovery or privacy obligations. Public access would additionally need support capacity, load and abuse planning, retention/deletion commitments, incident ownership, and a distribution-rights review. Don't pay that cost to validate one private table.

## 7. What requires rebuilding, and how to get there

| Decision | Scope | Why |
|---|---|---|
| **Fix now** | Prevent a second Party tab from silently editing stale data; mark estimated imports; untangle HP and odds on phones; improve Journey assignment, first run, sheet vitals, DM board, export preview and errors | Protect a running session before extending it. Most presentation repairs need no migration. |
| **Repair across boundaries** | Versioned local writes; fixed outcomes for resolved segments; one explanation of roll modifiers; explicit local/campaign roster sources; resource refresh; catalog loading | One narrow shared contract at a time. Preserve saves, existing entry points and manual adjudication. |
| **Rebuild internally, in slices** | Read-only rules/derived stats core, explicit change and migration layer, typed headless distribution, a shared Play/Manage presentation model | The current division of responsibility is the problem. Moving methods into smaller files alone won't make reads safe or totals consistent. |
| **Keep and evolve** | Both standalone trackers, shared roster reader, scene lenses, Journey's Next and Risk breakdown, reference search, generators, local rescue protections, campaign transactions and permissions | Working examples to reuse, not just code that would be expensive to replace. |
| **New product only if justified** | Offline simultaneous shared editing, a public content marketplace, a full spatial VTT, support for unrelated RPG systems | Each changes the product's core assumptions. None is required to make this 5e table dependable. |

Offline shared editing is the important exception. Two disconnected devices can each spend the last slot. A document merge cannot decide which cast counts. That product needs explicit reservation or adjudication rules, conflict UX, durable command identity and a new recovery model. Until users demand it, support local play and clearly labeled offline drafts or snapshots; never fabricate campaign success.

**When I would reverse the no-rewrite decision:** if the intended product changed to a multi-system platform with independently authored rules, or if two representative extractions repeatedly required most of the existing page to run, I would build a separate small runtime against the same fixtures. Give it a fair but difficult comparison: one legacy multiclass with homebrew and overrides, a campaign conflict, and a phone round trip. A demo that builds a level-one fighter from scratch doesn't count. Require the new runtime to cost less to change, preserve old characters and remove the old code it replaces before scaling it up. A restart buys freedom from old dependencies; it also creates two systems to maintain while every exception is rediscovered.

### A convergence sequence that avoids a big-bang launch

1. **Capture behavior before unifying code.** Pin both releases. Use a small consent-safe corpus of old saves and seeded builds across 2014, 2024 and Thelemar, including manual overrides, companions and a multiclass. Compare load, visible totals, actions, export and reload. Separate intentional differences from regressions; two implementations agreeing is not independent proof of the rules.
2. **Land the smallest visible repairs.** Correct the phone and keyboard blockers. Retain the [real-export coverage](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/test/e2e/specs/partytracker-core.spec.ts#L156-L185); extend it to visibly estimated imports and in-progress re-imports. Add two-tab and mid-journey cases to the [live roster scenarios](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/test/e2e/specs/partytracker-journey.spec.ts#L35-L112).
3. **Establish one local storage contract.** Adopt the Hub repository seam but keep Sheet's more recent draft, rescue, deletion and stale-tab semantics. Test two tabs, interrupted saves, old clients, import collisions and a failed cleanup after a successful write. Back up originals before migration. Never run two independent writers as a comparison technique.
4. **Extract one vertical rule slice.** The detached AC import gives this work a head start. Tackle Survival and Stealth roll context across Sheet, Party and Journey next. Compute old and new answers on isolated copies, compare, and ship one reader at a time. Then tackle resource spending and rest, followed by progression. Keep the old public method as a forwarding facade until consumers have moved. Use explicit reconciliation on load/equip/change, not inside getters.
5. **Bring Hub integration forward behind a switch.** Keep its API, deployment and data compatibility intact. Adopt shared rule helpers and current package dependencies deliberately. Reconcile DM board extraction, profile selection, catalog and copy, then live controls. Check the actual packaged server, production-like database, old client/new server combinations and service-worker upgrades. Require local-only builds to function with the API absent.
6. **Retire the second product line after parity, not before.** One maintained source with two supported deployment profiles, local and connected. The private release can lag behind a tag. Short-lived feature branches are fine. Unbounded independent versions of the sheet are not.

Do not attach all of this to the pending r19 go/no-go. Run that exercise against a known release; record which findings apply to which build. A future unified candidate needs its own evidence.

## 7A. What actually waits for Hub game day

**Freeze the candidate, not the project.** Game day asks whether one DM and two players can use a specific connected release safely and unaided. It cannot establish whether a newer standalone Journey Tracker, an upstream update or a different repository arrangement works. The [Hub roadmap](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/roadmap.md#L224-L263) explicitly separates further engineering from the private launch decision. This distinction matters even if scheduling the table takes weeks.

| Work | Decision | Boundary |
|---|---|---|
| Local Party save safety, completed Journey history, import warnings, mobile fixes and performance | **Start now.** Prioritize the lost-update and Risk cases. | Work against the current Sheet tip. A merge into `character-sheet-wip` publishes to GitHub Pages; treat it as a public release, not an isolated experiment. |
| ThelemarTools identity, homepage, onboarding, own support route, attribution and upstream review process | **Start now.** | Keep current URLs, storage keys, file formats and r19's host unchanged. Keep unready Hub functionality out of the public promise. |
| Native content schema and converter pilot | **Start now, using copies.** | Report current compatibility, prove one round trip and leave existing saves, authored books and the deployed Hub format untouched. |
| Shared rules, roster interfaces, migration fixtures and conflict rehearsals | **Develop now, separately.** | Use disposable builds and synthetic or authorized fixtures. Land only independently safe changes; new connected behavior stays off until its own acceptance requirements are met. |
| Physical r19 exercise | **Run as soon as people and preflight are ready.** | Pin the annotated release, configuration, enabled capabilities and participating devices. Use the Hub deployment's own local mode for the isolation check, not the independently published Pages build. Do not deploy or change the host mid-session. |
| Expanding the private pilot or enabling new connected behavior for players | **Wait for explicit acceptance.** | Completing the session is not itself a GO. Record the decision and the scope it covers. Public onboarding is a separate decision. |
| Leaving GitHub's fork network, moving hosting or changing the deployment repository | **Prepare now; schedule separately.** | Not a formal V1-G2 prerequisite or reward. Avoid a cutover near the exercise or while an incident needs the current rollback path. A successful game day does not validate a repository migration. |

If r19 fails, pause expansion and repair the failing path, not unrelated local work. If it passes, preserve the known-good tag and qualify the next integrated build against the affected scenarios. If a serious issue requires replacing r19 before the test, deliberately update the candidate and repeat the relevant preflight. Do not mix evidence from two builds. The [game-day runbook](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/docs/hub/runbooks/private-game-day.md#L92-L119) is explicit about decision ownership and host stability.

**One practical dependency:** if a change touches character identity, save format, rules or campaign context, capture the current behavior first. The runner can keep observing the old release while developers work on the next one. Let player feedback shape expensive and reversible design choices, especially consent, copy wording and which DM controls deserve priority. There is no benefit in waiting for a live game to rediscover an already reproducible lost edit.

## 8. What AI changes, and what it does not

AI lowers the cost of generating another implementation. It does not lower the cost of deciding what happens when two plausible implementations disagree. With this many mechanics and two branches, **reviewable change is scarcer than generated code**.

| Use it for | Require before accepting |
|---|---|
| Trace a mechanic across Builder, Quick Build, respec, Play, DM and Hub | Pinned source locations, one runnable scenario, clear distinction between present and planned behavior |
| Extract a calculation, generate adapters or codemods | Small named scope, unchanged public contract, old/new comparison, human decision on exceptions |
| Generate test characters, failure cases and visual comparisons | Independently specified expected outcomes; deliberately break one real path and see the relevant test fail |
| Convert prose into candidate structured effects | Citation to an authorized source, edition, uncertainty, reviewer approval and a manual fallback |
| Help a user understand a number | Render deterministic contributors first. Optional natural-language explanation may paraphrase those facts, not invent them or change state. |

Run independent agents on nonoverlapping questions or fixtures. Assign one integrator to shared state and protocol changes. Avoid simultaneous edits to the same giant controller, and do not let the same generated interpretation supply both rule and expected answer. Measure elapsed time **including** review, retries, integration and the next-session defects. [METR's follow-up](https://metr.org/blog/2026-02-24-uplift-update/) explains why even controlled estimates of coding speedups are sensitive to selection and measurement. A blanket multiplier is not a plan.

This repository has a concrete AI failure mode: the [state guide](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/docs/charactersheet/04-state-management.md#L14-L18) says roughly 16,315 lines, while the pinned source has 100,268. The [test guide](https://github.com/TrueMichato/ThelemarTools/blob/e7e5584f/docs/charactersheet/09-testing-strategy.md#L5-L9) still says 29 files. Generate volatile inventories and import graphs, mark historical plans, and hand-author only decisions, examples and invariants. Refresh the product brief's obsolete register/positioning structure and regenerate its stale design sidecar from the approved design document rather than treating either as runtime truth.

For an **in-product** assistant, the strongest first feature is probably non-AI: “Why is my AC 12?” with an exact breakdown and source links. Later, an opt-in DM assistant could draft a rule or session summary from permitted inputs, with a preview and cost limit. Do not stream private sheets, GM notes or third-party books into a hosted model by default. No model calls on the critical turn path; no model owns dice, permission decisions, inventory, HP or spending. Local inference trades external disclosure for device memory, latency and distribution cost. It is not automatically better on a player's phone.

## 9. Distribution, ownership and sustainability

Separate the license for the code from permissions for rules text, artwork, fonts, adventures, external homebrew and generated extracts. The repository README's MIT statement is not a rights inventory for every input. [Wizards' SRD](https://www.dndbeyond.com/srd) and [Creator FAQ](https://www.dndbeyond.com/creator-faq) distinguish the Creative Commons material from other uses. This is a product constraint to review, not a conclusion about the legality of the existing site.

For a distributable edition, start with a manifest of permitted content, attribution, source version, allowed uses and provenance, including search indexes, cached assets and generated outputs. Separate original Thelemar material, compatible SRD content, user-supplied packs and licensed partner packs. Confirm rights before publishing or charging. Private use is not itself a blanket license. If the clean edition loses most of its appeal, that is a strategic finding to discover **before** building a public service.

Three viable outcomes are different businesses: a personal project optimized for the home group; an open local toolkit with portable authorized packs; or a supported hosted service. Only the third needs recurring customer revenue. If pursued, test willingness to pay for managed campaign continuity and support, not access to unverified content or the ability to retrieve one's own character. Compare actual hosting, backup, support and maintainer costs per retained table. Avoid pricing or a sales forecast until those exist.

## 9A. Independent ThelemarTools, with a maintained route back to 5etools

**Separate the name users see, the GitHub relationship, the source history and the website address.** They are four different choices. A distinctive product can remain a fork. A standalone repository can still fetch and merge the original project. A new domain can strand local saves even if the repository never changes. I would change those things separately, not hold a single relaunch.

### Start where the user first meets the product

On 23 December GitHub identified [TrueMichato/ThelemarTools](https://github.com/TrueMichato/ThelemarTools) as a public fork of [5etools-mirror-3/5etools-src](https://github.com/5etools-mirror-3/5etools-src). The repository description was **“A mirror.”** The website field was empty, Issues were disabled, and GitHub's default `main` showed an [upstream README](https://github.com/TrueMichato/ThelemarTools/blob/0c2a1c8b/README.md). A contributor looking for a ThelemarTools support channel would follow [instructions for 5etools](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/CONTRIBUTING.md), including an upstream policy against significant homebrew. That is a stronger signal of dependence than the small “forked from” line.

Meanwhile [the public site](https://truemichato.github.io/ThelemarTools/) publishes from the root of `character-sheet-wip`, not `main`. The latest Pages build reported `14cd7450`. The [install manifest](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/manifest.webmanifest#L1-L7) and browser title already say ThelemarTools, but the [homepage generator](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/node/generate-pages/generate-pages-page-generator-config.js#L167) still says 5etools. The [homepage template](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/node/generate-pages/template/page/template-page-index.hbs#L143-L170) advertises upstream support and downloads. Fix the inputs, not only the generated HTML.

I would lead with **“ThelemarTools — build a character, run a party and keep a journey going between sessions.”** Make **Resume a character**, **Run my party**, **Continue a journey** and **Search rules** immediately visible. Explain which actions are local. Use the DM tools to establish a recognizable workflow rather than simply replacing a logo. Keep **“Built on 5etools · independently maintained”** and a credits page with upstream links, the [MIT notice](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/LICENSE.md#L1-L15) and relevant third-party notices. Keep upstream identifiers, URLs and compatibility keys where they have functional meaning.

Give the GitHub landing page its own description, link to the real site, short getting-started guide, status of the private Hub, release notes and an actual supported feedback route. Update `main` as well as the product branch until the default-branch decision is made. Do not point users at a disabled issue tracker. Eventually use one protected product trunk and distinguish standalone and connected releases explicitly. Do not merge a private-server tree into a branch that publishes its repository root without a deliberate static-file allowlist.

### Keep upstream as an input, not the release manager

GitHub's fork network supplies UI conveniences. Git uses repository addresses and shared commit history. **This checkout already has `origin` for ThelemarTools and `upstream` for the 5etools mirror.** A new clone will need the upstream remote configured again. Keeping history intact lets Git identify the common ancestor after detachment; starting with an orphan commit or periodically copying a ZIP throws that advantage away. See [Git fetch](https://git-scm.com/docs/git-fetch) and [GitHub's remote setup guide](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/configuring-a-remote-repository-for-a-fork).

I checked the upstream head directly, not just the cached local `upstream/main`. It was [v2.42.0, `01b77a4f`](https://github.com/5etools-mirror-3/5etools-src/commit/01b77a4f43acd1de2822250d1046f1a4d83334ec). These are separate dry merge previews against the 23 December tips. “Shared release” means the most recent common Git ancestor, not an assertion that no later fixes were ported manually.

| Pair | Shared release or base | Conflicting paths |
|---|---|---:|
| Fork `main` ↔ upstream | v2.35.0 | 0 |
| Public Sheet `14cd7450` ↔ upstream | v2.35.0 | 52, including 34 JavaScript paths |
| Hub `594103b1` ↔ upstream | v2.32.0 | 34 |
| Public Sheet ↔ Hub | `c9155417` | 44 |

**A clean update to `main` would not update the product.** The public branch has 15 upstream commits to consider since its shared base, spanning 785 changed paths. Overlap includes lists, reference pages, Bestiary and DM Screen. These counts cannot be added to estimate work; integrations overlap and automatic merges can still be wrong. GitHub detachment will neither create nor solve these conflicts.

My update policy would be:

1. **Track the upstream site and schemas separately.** Record last accepted site commit, locked `5etools-utils` version, external schema references, converter version, exceptions and corresponding ThelemarTools release. A site merge and a schema upgrade should be independently reviewable. Start with a monthly review plus urgent fixes as needed. A scheduled comparison can report changes without writing to the site.
2. **Rehearse once against the product.** Fetch the mirror's `main` without importing its tags by default. Try the pinned commit on an isolated integration branch based on the current Sheet, not on the published branch or r19. Keep the Hub and upstream rehearsals separate. Pick one integration to land first, then rerun the other against that result. I would not reconcile the same upstream release independently in two long-lived product branches.
3. **Review by ownership.** Preserve compatible upstream improvements to reference rendering, parsers and tooling. Review schema and content changes together with their consumers and permissions. Treat character management, trackers, Thelemar rules, Hub, branding and deployment as downstream-owned. Keep the shared navigation and renderer modifications small. Regenerate derived pages, indexes and CSS from reviewed inputs rather than accepting a foreign build wholesale.
4. **Keep the ancestry honest.** Prefer a reviewed merge that retains upstream parentage when adopting the release. If only selected fixes are safe, record their source commits and leave the full-release baseline unchanged. Never mark the entire update accepted just because a few fixes were copied. Keep upstream version numbers separate from your release numbers: inherited [release](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/.github/workflows/main.yml#L1-L14) and [Pages](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/.github/workflows/pages.yml#L1-L10) workflows listen to `v**` tag pushes. Do not mirror-push upstream tags into the product.
5. **Qualify what changed.** Check old saves, edition-sensitive references, filter/search links, the Rowan import, two-tab edits, a completed journey, personal versus campaign content, and a signed-out build without the server. Require a human to review licensing, game rules and release changes. AI can classify the diff and generate examples, but should not pick a side of every conflict or publish an update autonomously.

If two release cycles show most of the work repeatedly lands in the same list, renderer or navigation files, introduce a small adapter or extension point there. Only consider packaging the reference layer as a separately versioned dependency after measuring that cost. Extracting the entire upstream site now would add a third major migration to two already-divergent branches.

### How I would detach, if independence on GitHub is still important

| Option | Benefit | Cost and recommendation |
|---|---|---|
| Keep the fork, own the product | History, PR discussions, links and current operations stay intact. | GitHub continues showing parentage. **Best immediate choice.** |
| Ask GitHub Support about preserving history | May allow a standalone repo while retaining issue/PR history. | Request written confirmation for this public fork and its exact metadata. Do not assume eligibility or preservation. **Preferred route to investigate.** |
| Separate repository with full Git ancestry; retain the old fork as a historical reference | Rehearse delivery before moving users and keep old discussions accessible. | GitHub discussions and settings do not travel with Git. Two repos and addresses require a planned transition. **Fallback if support cannot preserve history.** |
| Self-service **Leave fork network** | Removes the GitHub relationship while preserving commit metadata. | GitHub warns that PRs, comments and other metadata are not retained; the action is permanent. **Not my recommendation here.** |

GitHub reports a public repository of approximately 272 MiB with no direct child forks, so it appears to meet the published self-service criteria. **Eligibility is not a reason to use it.** Even with no open issues, the project has substantial closed PR history referenced throughout its documentation. A [Git backup](https://docs.github.com/en/repositories/archiving-a-github-repository/backing-up-a-repository) alone will not restore that discussion. Read [GitHub's detachment warning](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/detaching-a-fork) before any decision. Do not delete and recreate the existing repository as a shortcut.

**Before a cutover:** inventory Git branches, annotated release and rollback tags, PR history and links, releases and assets, Pages, Actions, permissions, environments and integrations. Verify a recoverable copy and a rehearsal from a fresh clone. The [Hub release script](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/deploy/hub/release.sh#L8-L10) expects a particular repository and branch, [verifies remote annotated tags](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/deploy/hub/release.sh#L385-L396) and [checks the origin](https://github.com/TrueMichato/ThelemarTools/blob/594103b1/deploy/hub/release.sh#L1812-L1813). Preserve those checks, qualify any new identity and prove the old fallback still works. A preserved URL does not by itself prove every GitHub integration survived.

**Keep the current web address during the first rebrand.** Changing a repository path on the same host can break links, asset paths and service-worker scope. Changing host, scheme or port changes the browser [origin](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy); the new site cannot simply read the old site's IndexedDB or local storage. Before a new domain, exercise the existing [Save/Load State controls](https://github.com/TrueMichato/ThelemarTools/blob/14cd7450/js/navigation.js#L888-L913) with characters, party, manual heroes, journeys, boards, homebrew and settings. Verify recovered values and IDs, not just that a file downloads. Keep the old origin available for export during the migration and never assume a redirect moves saves.

## 10. How I would spend the next development cycle

**First: protect play in progress.** Two tabs editing Rowan and Mira must preserve 47/26 HP or explicitly prevent the second edit. A closed morning's Risk must survive a new arrival, an area edit and a reload. A DM must know when a value is estimated or a status requires manual adjustment. On a phone, HP and the odds must be separately readable and tappable. Keep the newly correct AC import as a regression case.

**Then make the DM tools discoverable.** Add **Run my party** and **Continue journey** to the DM entry points. Link Travel directly to Journey with the roster count, not a second copy of the data. Keep the links in the [Dungeon Master menu](https://github.com/TrueMichato/ThelemarTools/blob/5c7ed828/js/navigation.js#L103-L104). A DM reaching the travel table should not have to know there is another page called Journey Tracker. On the sheet, let a new user create/import without interpreting an already-selected dropdown.

**In parallel, not after those changes:** run the private exercise on the pinned release and one uncoached session. Ask participants to bring a character, change HP, apply a heal with a silent recipient, transfer an item, disconnect and return. Record what they expected before revealing what happened. Any duplicated cost, lost item, visibility violation, unexplained disagreement or required database intervention stops expansion. A successful script alone does not establish that the product is pleasant.

**Test the product bet separately.** Give a DM four characters and ask them to choose a river-crossing DC, respond to damage, organize a journey, add a late player and carry an unresolved encounter into tomorrow. Compare with their normal notes. Record interruptions, corrections, time spent looking away from the table, and whether a travel choice actually changed a player decision. If the group skips Journey on the return trip, find out whether the problem is procedure length, missing consequences or simply that travel is not their game. A DM who keeps Party Tracker but declines Journey or Hub is still a successful user.

**Start the engineering work now:** prepare one shared rules slice and the reduced startup catalog, together with a branch compatibility matrix. Start the identity work and one isolated upstream rehearsal. Include the Section 5A compatibility report and item pilot before committing to a book-wide rewrite. Keep repository detachment, domain changes, upstream adoption and Hub convergence as separate decisions. If the group values the local tool but avoids synchronization, keep Hub optional and small. If shared play is the reason they return, make excellent recovery and DM workflow the next investment.

**Stop doing for now:** increasing feature count as a proxy for usefulness, redesigning every surface at once, building a general automation language, and treating a future two-branch merge as housekeeping. The strongest version of ThelemarTools is the one players trust enough to stop checking against a second sheet.

---

## Evidence and limits

**23 December schema pass:** compared the three lockfile-pinned npm archives after checking their integrity values. The five-collection comparison inspected the declared homebrew root in each archive against the same Sheet source. The runnable validation and in-memory example used only the installed Sheet dependency `0.16.43`, including the brew loader's external schema reference. This was not an end-to-end import into three stock sites or a compatibility certification. No native converter, new schema repo or data migration was created.

**23 December planning pass:** checked the GitHub repository and Pages settings, current remote heads, upstream Git ancestry, release scripts and roadmap. Merge previews used disposable Git object storage; they did not merge, build or deploy anything. Sheet advanced to `14cd7450` after the tracker review with Journey changes; the prior screenshots and behavioral findings remain dated to `5c7ed828`, not a fresh walkthrough. The Hub branch remained `594103b1`. The game-day verdict here is the repository's recorded status, not independent verification of a private exercise. No repository, hosting or account settings were changed.

**22 December tracker pass:** remote Sheet `5c7ed828`, Hub unchanged at `594103b1`. The local checkout was 64 commits behind, so this review used a separate static extraction. I used fresh Edge profiles, local or empty homebrew lists and blocked external requests. The Rowan file, real import and HP changes used the UI. Other party members were synthetic. Separate scenarios exercised the check bar, job board, automatic rolls and cross-tab changes. I set up the controlled stealth and overnight cases through the running page's engine, then checked the displayed state and/or persisted data on reload. The poisoned/exhausted comparison is separate from the original Rowan build. I did not test a deployed multiplayer connection, a physical phone or every rule and theme.

The tracker design assessment used independent usability and detector passes at desktop and phone widths; the automated browser scan itself covered the default desktop states. Static scans were clean; the browser detector reported 13 Party and 10 Journey signals. The common small subtitle at `partytracker.html:72` and `journeytracker.html:72` measured about 3.5:1. Font, spacing and hidden theme-preview flags are leads, not confirmed defects. The populated phone captures show problems absent from the static scan. Relevant controls: `partytracker-shell.js:268`, `partytracker-view-checkbar.js:226–239`, `journeytracker-ui-dawn.js:99–143`, `journeytracker-ui-board.js:572–581`, `journeytracker-ui-core.js:604–624`. No live overlay remains.

**19 December baseline:** remote heads were checked against Git, not inferred from the local checkout. The checked-out Sheet was seven commits behind its remote and the cached Hub ref was stale. Static assets were extracted from the identified commits. Comparing r19's recorded `fcad68d8` to the Hub tip showed no differences under `js`, `server`, `deploy` or `css`. I did not access a live campaign, production database, private facilitator notes, or user telemetry. Remote fonts/content were unavailable by design in the isolated browser probes. Hub signed-out API responses were synthetic; the real server calculation was called directly, not exercised over an authenticated connection. The mobile views are Edge emulation, not physical device results. No application files were changed.

**Design assessment method:** independent visual review and detector/browser pass, supplemented by the targeted interactions above. The following is a subjective diagnostic of the Sheet branch's home, new character and DM setup experience, not an accessibility certification, market score or a comparable rating of authenticated Hub.

| Usability heuristic | /4 | Reason |
|---|---:|---|
| Status visibility | 3 | HP and resources clear; blank draft status ambiguous |
| Match to the game | 3 | Familiar stats and role grouping; “Special” hides common DM tasks |
| Control and freedom | 3 | Multiple views and portable saves, but hidden entry paths |
| Consistency | 2 | View names, controls and empty states differ |
| Error prevention | 2 | Good transaction patterns, weak handoff guarantees |
| Recognition | 2 | Too many actions depend on remembering where they live |
| Expert efficiency | 3 | Shortcuts, search, customization, favorites |
| Visual priority | 2 | Setup and play actions compete |
| Recovery | 1 | URL alerts obscure actions, errors expect technical knowledge |
| Help | 2 | Helpful wizard, little direction on the empty board |
| **Total** | **23/40** | Stronger after learning than at first contact |

**Original priorities, with current disposition:** P0 for initial phone/keyboard DM Screen setup (no longer required to access the standalone tools); P1 for wrong imported AC **resolved in the new Sheet import path for Rowan**, off-screen HP actions, first-run character entry and obstructive source failures; P2 for naming and visual consistency. These are review priorities, not replacements for the Hub's own launch classifications.

**Additional source pointers:** `js/dmscreen.js:62–69,1425–1499` and `js/dmscreen/dmscreen-panel.js:1156` on Sheet; `js/dmscreen.js:106–113,2196` on Hub. `css/charactersheet-playmode.css:156–224,1699–1710` and `js/charactersheet/charactersheet-mobile.js:1740–1746` for vitals and hidden controls. `charactersheet.html:79–85,135–142` for selector, icon names and the view toggle; `hub.html:34–55` and `scss/hub.scss:77,155` for the signed-out shell. Prefer named buttons, visible keyboard focus and an announced result over icon titles alone.

The automated static pass flagged four items on `charactersheet.html` (font at 27, portraits at 415 and 1690, placeholder punctuation); none on the home or DM markup. Hidden portrait slots, deliberate font choice and placeholder dashes are not the priorities. Rendered checks flagged 61, 17 and 7 signals respectively, including potential contrast and text-size problems. These are overlapping leads, not 85 confirmed bugs. The concrete interaction and computed-style evidence above carries more weight. The detector ran in disposable tabs; no live overlay remains.
