# ThelemarTools: standalone and Campaign Hub

**Working agreement · 25 December 2026** · [Product review](README.md)

We are building one product that works **without a server** and can also join a campaign. The standalone machine owns what a player or DM can do locally. The Hub machine owns multiplayer and hosting, including eventually serving the rest of the site. Hosting the Sheet does **not** turn a local character into a campaign character.

These are responsibilities, not a report of what is running on another machine. The next handoff is a comparison of behavior, not a merge of the two branches. **For the Hub owner:** start with [Rowan and the requested reply](#first-handoff-to-the-hub-machine). No hosting change is needed for that comparison.

## Who owns what

| Area | Standalone machine (`character-sheet-wip` line) | Hub machine (`multiplayer-hub` line) |
|---|---|---|
| Player experience | Full Sheet, local Play experiments, Builder, character library, local drafts, import, export and recovery | Selecting a campaign, explaining which copy is open, sharing consent, editing-device takeover and conflict recovery |
| DM experience | Party, Journey, Encounter and DM Screen interfaces; manual heroes, local snapshots and historical outcomes | Authorized campaign roster, roles, visibility, live actions and their confirmed outcomes |
| Rules | Document expected results, extract calculations that can run without a browser, explain each number in the UI | Check those examples against the packaged server. Recalculate with the campaign's rules and permitted data; never trust a client total |
| Content | Native Thelemar definitions, authoring, 5etools import and compatibility reports | Which pack revisions a campaign permits, validates, distributes and activates |
| Delivery | Prepare the standalone release and a portable set of site files, required paths and offline behavior | Host multiplayer first. Own service deployment, database backups and recovery, then trial serving those same site files |

**One writer per record.** The [local Sheet](../charactersheet/04-state-management.md) owns its browser saves. A Sheet export imported into Party is a copy. [Party](../partytracker/05-roster-and-store.md) publishes a local roster for [Journey](../journeytracker/03-party-integration.md) and other readers. An [initiative handoff](../dmscreen/09-encounter-workspace-handoff.md) is a snapshot. The server owns campaign changes. Never write campaign data into `partyRoster.v1`, merge namesakes, or silently upload a local save.

## Standalone plan

**C — Release A and B together.** A protects local saves, completed journeys and recovery; B adds last-used reopening, the character library and faster startup. Reconcile both with the latest public changes on a separate branch. Preserve the newer Sheet and Encounter behavior. Before switching versions, finish saving drafts, export important characters and journeys separately, use **Settings → Save State to File**, keep the original browser profile and close old editors. After the update, verify the records and make a fresh site backup. Old backups can omit records and old tabs can overwrite newer ones. Do not roll old code back onto upgraded saves.

Keep the current address for now. Separate the files the website needs from tests, examples and development tools, without building a second hosting platform. A change to the live Pages source is a release, not a preview.

| Work | First deliverable and decision |
|---|---|
| **D — Play experiments** | Compare local, interactive alternatives against the full Sheet. Keep what makes a real turn easier, including the option of improving the full Sheet instead of adding a separate mode. |
| **E — Explainable rules** | Compare AC, Survival and Stealth using the same characters, sources and effects. Show the base value, current adjustments and reasons. Build on existing Sheet breakdowns and Party/Journey roll handling. |
| **F — Sheet internals** | Use the first shared calculation to separate reading a value from changing a save. Then address spending, rest and progression one operation at a time. Measure time to a working roll or HP edit and the cost of first use. |
| **G — Native content** | Extend the [item pilot](../../packages/thelemar-content/README.md) to a real item collection and its dependencies before spells or progression. Keep original books intact. |
| **H — DM workflow** | Have a DM run a crossing, take damage, add a late arrival and find yesterday's unresolved encounter without coaching. Use observed mistakes and interruptions to choose the next change. |

Only C and this handoff go into the first release. D, E and G run in parallel as local experiments, not new defaults or production rules. F follows evidence from D and E; H needs a DM trial. **I — integration** starts with the examples below, not a branch replacement. **J — maintenance** keeps attribution, upstream updates and content permissions under review. Changing domains, leaving the fork and opening multiplayer to more people are separate decisions.

### Play is an experiment, not an Alt View repair project

The full Sheet works well but puts too many choices in front of a player mid-turn. Treat the current Alt View as a prototype, not a requirement. Compare a lighter version of the full Sheet, a guided turn that can be interrupted and an action finder usable by touch or keyboard. Use the same disposable character in each. No prototype reads or writes real saves.

On **phone and laptop equally**, take 7 damage while concentrating, resolve the DC 10 save, then attack or cast. Try canceling a cast, spending a slot, correcting a mistake and finding a less common action. Compare taps, scrolling, wrong turns and whether the player can explain what changed after looking away. The owner chooses what to keep after trying it; a screenshot alone cannot pick a winner. A production version must use the same character and actions as the full Sheet.

### 5etools is an input, not a limit

Keep one editable source per entity. Import supported 5etools content with its identity, source, references and original structure. Thelemar mechanics do not need an upstream equivalent to exist. For example, an item can have a native material effect even if another tool can only display its description. On export, distinguish working mechanics from text, companion-only data and blocked conversions. Never silently drop an effect or apply it twice on reimport. A content conversion is not a character migration or permission to run a rule on the server.

## First handoff to the Hub machine

1. **Compare before changing shared code.** Standalone sends an exact revision, synthetic input, edition and pack versions, expected result and reproduction steps. Hub replies with its source and deployed revisions separately, the permitted view it used, observed result and any intentional difference. Start with Rowan below. No real saves, campaign notes or credentials.
2. **Agree on the boundary.** For a change to IDs, save shape, calculation inputs, pack identity or roster fields, name one implementation owner and the affected readers before editing. Record what an older reader does. If the builds disagree, isolate the first difference on copies; do not compare by letting both write the same browser data.
3. **Connect read-only first.** Hub supplies a campaign roster scoped to the account, role and campaign. Standalone provides the existing DM views and clear source labels. Clear the campaign view on context changes. Confirm manual and local play still work with the API absent.
4. **Then try one write.** Hub applies one permitted damage action and returns the accepted result. Retry after a lost response must not deal damage twice. A rejected request leaves the previous total intact. Only then consider more shared actions. Travel planning stays DM-owned; spending a player's supplies requires a separate authorized action.
5. **Rehearse hosting separately.** Standalone provides entry URLs, assets, required books and backup examples. Hub reports the proposed site address, base path, cache behavior and recovery procedure. A new origin cannot read old browser saves. Restore copies in a disposable profile and compare IDs, HP, notes and journey history after reload before moving the address.

**First comparison:** Rowan starts at AC 12 and 54 HP. Import the file into local Party and record 7 damage. Party and its live Journey reader show 47 HP; the original Sheet still shows 54. That difference is correct. In a campaign, a permitted 7-damage action against a separate 54 HP campaign copy should yield 47 once, even after reconnect. A viewer without HP permission must not see that total. These are expected outcomes, not a claim of Hub acceptance.

**Requested reply from the Hub owner:** identify the source revision and, separately, the deployed revision if known. Name the edition, pack, role and view tested; report Rowan's observed values before and after the action and retry, which fields stayed hidden, and any intentional difference or blocker. Mark anything not run as untested. Identify the next owner. Use disposable data; a new production deployment is not part of this exercise.

For each exchange, share a reachable revision and synthetic reproduction steps. A local commit is not visible on the other machine until shared. Do not merge into the live branch just to exchange notes.
