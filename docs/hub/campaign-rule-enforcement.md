# Campaign rule enforcement

> **Status:** Current merged PR #241/#242 enforcement boundary
> **Last verified:** 2026-11-27 (rule-by-surface detail: [Campaign rule-by-surface authority matrix](campaign-rule-surface-matrix.md))

Campaign policy has two shared interpretation boundaries:

- `js/hub/hub-campaign-rule-evaluator.js` handles non-content settings and carry/encumbrance decisions. It accepts
  closed, cloneable data and returns a typed decision containing the policy identity, effective settings, applied
  rules, and stable errors.
- `js/hub/hub-content-policy.js` and `server/src/campaign-content-policy.js` handle source/species/edition identity,
  candidate filtering, admission, and authoritative delta enforcement against the generated site catalog plus the
  active campaign-brew catalog.
  - The site catalog covers every brew `homebrew/index.json` `toImport` serves to all visitors, including the
    remote URL entries. `npm run gen:hub-content-catalog` fetches those through a gitignored `.cache/site-brew`
    cache (`--refresh` re-fetches, `--offline` uses only the cache), prints which entries were fetched or cached,
    and fails instead of dropping one. The committed `server/data/campaign-content-site-brews.json` manifest keeps
    the catalog freshness test offline. Personal brew outside the index and the campaign bundle stays unknown.
  - Player-authored items and backgrounds (`_isCustom: true` with exactly `source: "Custom"`) are admitted
    without catalog checks; no other kind, and no custom-flagged entity claiming another source, is exempt.
  - A blocking rejection carries the compliance report in `details.report`. `getCampaignContentViolationMessage`
    turns it into a bounded user message that names the blocking content and the fix; the Character Sheet and the
    Hub campaign page both use it.

These evaluators perform no fetch, DOM, storage, or character mutation. Their callers own context loading,
presentation, transaction locking, and canonical writes.

Schema-v2 evaluation requires a protocol accepted by `isCampaignRuleProtocolVersion` (4, 5 or 6) and
`campaign.rules_policy.v1`; schema-v1 remains readable through the
legacy adapter. Unknown schemas, catalogs, rules, rule versions, surfaces, capabilities, protocols, contradictions,
and stale policy pins block without applying a partial overlay. Contradictions are checked only for schema v2; a
schema-v1 version can still combine Thelemar exhaustion with TGTT off (matrix D0-F1). No active rules version means
explicit local mode, which returns personal settings unchanged.

**Production configuration.** The schema-v2 policy surface is gated by `HUB_CAMPAIGN_RULES_POLICY_ENABLED`, which
the BFF reads at startup and treats as on only for the exact value `true` (`server/src/index.js:87`). With it off,
the server neither advertises `campaign.rules_policy.v1` (`server/src/app.js:792`) nor registers the schema-v2
policy routes (`:2764`), and only schema-v1 legacy rules versions can be created and activated. Through r13 the
Compose file did not pass the switch, and the coordinator verified on the live host that it was unset. Starting
with r14, `compose.hub.yml` passes it with a default of `false`. Production enablement is a separate, approved
operator step in `.env.hub` ([operations](operations.md#campaign-rules-policy-switch)). Verify the enabled state
on the host; do not infer it from the deployed release.

The "Enforced" rows below describe implemented code. While the switch is off, none of them is reachable:

- The carry fence and the D0-F9 governed-write identity fence run only for schema-v2 versions
  (`server/src/campaign-rule-authority.js`).
- Content rules exist only in schema v2.

With the switch off, every live campaign rule is therefore a browser overlay and no rule is server-enforced. The
[matrix](campaign-rule-surface-matrix.md#production-reachability) has the per-rule breakdown.

**Configured vs effective values (D1).** The wire decision and rules-version envelopes are unchanged, so older
clients keep validating the closed decision. On top of them:

- `getCampaignRuleSettingExplanations` (`js/hub/hub-campaign-rule-explanation.js`) is a pure, client-only
  function. It derives, for each governed setting:
  - the configured value, from the stored policy or the v1 settings;
  - the effective value, from the same overlay the surfaces apply;
  - a state: `applied`, or `inert` for a TGTT subrule with the master off and for a configured Thelemar exhaustion
    system with the master off, whose effective value is `2024` (D4; ADR 0015, D4 addendum).
- `isTgttMasterEnabled`, `isTgttSubruleEffective`, `getTgttSubruleSetting` and `normalizeExhaustionRulesSetting`
  in `hub-campaign-rules.js` are the shared gate and exhaustion-value helpers. Every surface (Sheet, Party
  Tracker, explanation) calls them with `isMissingMasterOn: true`: a missing TGTT master counts as on, and a
  missing sub-rule key takes its entry in the frozen `TGTT_SUBRULE_MISSING_DEFAULTS` (encumbrance tiers on;
  carry, jumping, Linguistics and critical rolls off). Campaign overlays always carry explicit values, so these
  defaults matter only for personal settings (D0-F4; see the
  [gating table](campaign-rule-surface-matrix.md#tgtt-gating-per-surface)).
- The Party Tracker makes every governed control read-only whenever a campaign overlay is installed, and explains
  configured vs effective values.
- When a campaign has a rules version but no usable overlay, the DM Screen now fails closed and explicit ("campaign
  rules unavailable — refresh or update this page"), like the Sheet. It no longer falls back silently to local
  settings.

| Rule | Product status | Effective surfaces |
|---|---|---|
| `tgtt.enabled` | Advisory | Character runtime; Builder, Level Up, Quick Build, Respec, and content pickers (browser only); Party Tracker overlay. A campaign write that changes the stored setting must name the active rules version (D0-F9) |
| `rules.exhaustion.system` | Advisory | Character runtime and Party Tracker overlay, through the shared `js/rules/rules-exhaustion.js` (D4). `thelemar` is effective only while `tgtt.enabled` is on; otherwise 2024 applies and the explanation row is `inert`. The server stores only a raw level. A campaign write that changes the level or the stored setting must name the active rules version (D0-F9); the level is not range-checked on the server |
| `tgtt.carry-weight` | Enforced | Character runtime, server carry projection, carry-authority writes |
| `tgtt.encumbrance-tiers` | Enforced | Character runtime, server carry projection, carry-authority writes |
| `tgtt.jumping` | Advisory | Character runtime and Party Tracker overlay (separate formulas). Not projected by the server. Changing the stored setting needs the active rules version (D0-F9) |
| `tgtt.linguistics-bonus` | Advisory | Character runtime and Party Tracker overlay. The server-projected skill follows the campaign overlay at read time. A campaign write that changes languages, the stored setting or the rule-created Linguistics skill must name the active rules version (D0-F9) |
| `tgtt.critical-rolls` | Advisory | Character roller and Party Tracker DC probabilities. Rolls stay client-side. Changing the stored setting needs the active rules version (D0-F9) |
| `content.sources.allowed` | Enforced | Candidate UI; create/import/clone/attach/move admission; direct character deltas; grants/awards; accepted transfers |
| `content.species.allowed` | Enforced | Species/race candidates; whole-document admission; race/species replacement and removal deltas |
| `content.editions.allowed` | Enforced | All governed candidate pools; whole-document admission; every newly introduced governed identity |
| `peer-targeting.enabled` (catalog 2, optional; unreleased) | Enforced | Hub campaign context capability projection; singular peer source-cost proposal/acceptance and multi-target creation/finalization in both stores; Character Sheet stops offering new targeting and explains the DM switch |

`peer-targeting.enabled` (DEC-TARGET-POLICY, implemented locally, **not deployed**) is the DM/co-DM term of the
peer-targeting capabilities and only ever restricts them. It is stored only when Off: as the policy rule at
catalog 2, or as the optional schema-1 key `peerTargeting: false` from the always-on legacy rules form. Absent means
On. See the [ADR 0015 amendment](adr/0015-campaign-rules-policy.md#amendment-dm-peer-targeting-switch-dec-target-policy--catalog-2).
Catalog 2 is shared with ADR 0021's optional `inventory.stash.self-service-withdrawals` rule (default Off, stored
only when On, offered only while the server supports self-service withdrawals); it is enforced by the Hub transfer
command, not by character surfaces.

Character Sheet and Party Tracker layer the decision over personal settings in memory. Their serializers retain the
personal values only. Teardown drops the decision and restores those values; realtime activation fetches and
generation-fences a replacement context. The server uses the same evaluator for carry projection and rejects a
schema-v2 carry write whose recorded rules-version identity is stale before changing canonical character data.

Among the non-content settings, only carry weight and encumbrance tiers are value-checked on server writes. Since
D0-F9 the server also rejects, with `POLICY_VERSION_STALE` (409), a schema-v2 campaign character PATCH that changes
a rule-governed field (exhaustion level, languages, `enableTgtt`, `exhaustionRules`, a TGTT sub-rule setting, or
the rule-created Linguistics skill) without naming the active rules version. That fence checks identity, not values
(see the [matrix](campaign-rule-surface-matrix.md#d0-f9-governed-write-fence)), so these rules stay Advisory. Their
calculations are browser-side, and the Sheet, Party Tracker and PDF still hold separate copies of the jump, linguistics,
exhaustion and critical-roll math. The [rule-by-surface matrix](campaign-rule-surface-matrix.md) lists each copy
and the known inconsistencies (D0-F1 to D0-F15).

The content-policy projection similarly remains transient: browser filtering explains allowed choices, while the
server rechecks normalized identities inside the authoritative memory/PostgreSQL write boundary. Existing
noncompliant characters are grandfathered with bounded warnings and are never silently rewritten; newly introduced
unknown or disallowed identities fail closed. Campaign brew augments only the active campaign catalog and never
widens policy through unrelated personal brew.

Removing campaign homebrew (`POST .../brew-versions/deactivate`) clears the active brew pointer under the same
campaign lock as activation and emits `brew.deactivated`; context consumers (Hub page, Character Sheet, DM Screen)
refetch and replace their overlay exactly as for `brew.activated`. The merged catalog then contains only site
content, so a later create, import, attach, or delta that introduces the removed sources fails closed with
`CONTENT_POLICY_VIOLATION`. Characters admitted earlier keep their raw identities and are grandfathered, not
rewritten. Semantic operations that pinned the old `brewBundleVersionId`/`brewContentHash` no longer match the
active (null) bundle and are rejected rather than admitted. Re-activating the retained version restores
admission. Rejection messages deep-link to the campaign page's **Campaign content** panel
(`campaign.html?id=<campaign>#campaign-homebrew`): players are told to ask their DM to add the homebrew there,
DMs/co-DMs to add it there themselves.

Transition handling is deliberately fail-closed: memory and PostgreSQL clone/attach/move paths resolve and lock
the destination policy before changing the character. A carry block is retained only when its immutable policy
identity is the destination identity; detached, malformed, or source-policy blocks are removed from the cloned
document, leaving all raw character inputs intact until the destination sheet recalculates.

| Evidence | Scope |
|---|---|
| `HubCampaignRuleEvaluator` | Closed decision fields, setting domains, catalog/schema identities, stable errors, and TGTT composition |
| `HubCampaignRuleExplanation` | Shared TGTT gate helpers, configured vs effective rows, inert and legacy-ungated states, and no wire keys added |
| `PartyTrackerCampaignRules` / `DmScreenHubController` | Read-only governed PT settings for any overlay, exhaustion `2014`/`standard` mapping, and fail-closed unavailable rules on the DM Screen |
| `CharacterSheetHubTeardown` | Activation, rollback, failed replacement, reconnect recovery, stale ordering, and detached teardown |
| `HubCampaignRuleAuthority` | Protocol/pin fences, no-partial memory writes, destination transition invalidation, and the shared create/patch basis matrix |
| `HubRulesPolicyPostgres` | PostgreSQL transaction parity for missing, detached, stale, current, and protocol-mismatched bases, including clone/attach/move under active destination policy |
| `HubCampaignContentGating` | Source aliasing, species variants, editions, candidate filtering, admission, grandfathering, direct deltas, and context teardown |
| `HubRulesPolicyApi` / `HubRulesPolicyPostgres` | Content publication/activation, stale-pin fencing, memory/PostgreSQL admission and delta parity, and privacy-safe rejection |
| `HubCampaignBrewManagement` / `HubCampaignBrewManagementPostgres` | Version listing shape and role scoping, removal role/stale/idempotency fences, audit/event/outbox parity, concurrent removals, and removal/re-activation admission |
| `campaign-content-management.spec.ts` | Production-stack DM publish, read-only player view, removal rejection with the Campaign content deep link, re-activation, and the reviewed browser-homebrew picker |
| `campaign-content-gating.spec.ts` | Production-derived Builder, Level Up, import, direct-write, grandfather, rollback, multi-tab, and local-restoration journey |
| `private-v1-character-campaigns.spec.ts` | Production-derived active-policy attach, clone, and move journey |
| `HubCarryFreshness` / `HubCarryContractParity` | Carry basis and privacy-preserving projection parity |
