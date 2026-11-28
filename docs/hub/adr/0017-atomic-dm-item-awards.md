# ADR 0017: Atomic DM item-award batches

Status: Accepted and implemented for the V2-T4 DM award slice (2026-09-03)

## Context

Campaign Hub already has canonical character inventories, authoritative party inventory, escrowed transfers,
idempotency receipts, per-campaign event sequencing, audit snapshots, projection invalidation, and Character
Sheet reconciliation. The old DM grant form called a single-character route with a browser-supplied item object.
Repeating that call for multiple recipients would permit partial awards, repeated stash debits, duplicate events,
and misleading carry previews.

The award UI also needs four sources with different trust boundaries:

- the browser-lazy 5etools catalog;
- recent authorized award events;
- the active campaign brew bundle;
- an authoritative party-inventory stack.

The BFF must not accept rich arbitrary JSON merely because the browser labels it as catalog content. It may,
however, resolve a bounded identity against a generated repository-owned item catalog or the active validated
campaign brew bundle before writing authoritative inventory. Carry data is projection-scoped, can be stale or
intentionally unavailable, and cannot be reconstructed from hidden peer state.

## Decision

### One command and one outcome

`POST /api/campaigns/:campaignId/item-awards` is one DM/co-DM command. Its request contains:

- one source: `catalog`, `recent`, `campaign_item`, or `party_inventory`;
- one destination: either one to 50 ordered, unique, active campaign character UUIDs or the authoritative
  campaign party inventory;
- one safe integer quantity from 1 through 100,000, applied to every target;
- an optional note of at most 500 characters.

The ordered target list is part of the command identity; the party-inventory destination has one stable
destination kind and no character target list. Success returns character targets in that same order, or an empty
target result plus the party-inventory revision. Any invalid,
ineligible, missing, oversized, unsafe, or insufficient input aborts the complete batch before a canonical write,
audit row, event, outbox row, or receipt is committed.

The `Idempotency-Key` and normalized command fingerprint identify the whole batch. An exact retry returns the
stored response, including award, entry, revision, and event identities. Reusing the key for another normalized
command fails. PostgreSQL serializes the receipt first, then locks target characters in sorted UUID order and the
campaign party inventory through the existing lock classes. The memory store stages every target and optional
stash mutation before publishing them and relies on single-threaded command execution plus the same receipt
contract.

Retry disclosure is authority-first in both stores. PostgreSQL still takes the receipt advisory/row lock first
for serialization, but neither store discloses a stored outcome or `IDEMPOTENCY_KEY_REUSED` until the caller's
current DM/co-DM membership passes. A demoted actor therefore receives `FORBIDDEN` and a removed actor
`CAMPAIGN_NOT_FOUND` for both exact and changed-body retries. Like inventory transfers, multi-target operations,
and XP awards, an exact retry of a committed award keeps its historical outcome after the campaign is archived
(any non-`deleting` status in PostgreSQL), because archived history remains readable to the DM and contains the
same award evidence. A changed body on that key still fails `IDEMPOTENCY_KEY_REUSED`. A new key on an archived
campaign fails `CAMPAIGN_NOT_FOUND` for every role and writes no inventory, receipt, audit, event, or outbox row.

The browser retains a failed attempt's key against that same normalized command body, including ordered target
IDs. Incidental form controls and whitespace that normalize away cannot rotate the key, while any source,
ordered-target, quantity, or note change must mint a new key before another request is sent. A success response
is a confirmed commit even when it arrives after the projection authorization generation advanced, for example
because the award's own `character.projection.invalidated` event arrived over realtime first. The browser
releases that command's draft and key at once, defers the success UI to the current generation, and keeps the
composer pending but not in retry mode until the success UI applies. It never adopts stale projection data, and a
later award can never replay the settled command's key or body.

Party-stash destinations are an explicitly advertised protocol-6 capability: the server publishes
`item_award.party_stash.v1` together with `itemAwardTargets.version === 1` and the supported target kinds from
`/api/meta` and `/api/session`. A client must not show or stage that destination without both declarations.
Legacy character-target request bodies remain valid. A restored uncertain stash draft remains locked with its
exact body and key when a later server lacks the capability; a compatibility rejection does not prove that the
earlier attempt did not execute.

### Item trust and normalization

Catalog, recent, and campaign-item requests accept only this bounded summary:

`name`, `source`, optional `page`, `rarity`, `weight`, `value`, `typeCode`, and `edition`.

Unknown keys, invalid types/ranges, control text, HTML-like content, handler-like text, and executable URL schemes
are rejected. `name` and `source` are required and normalized. The summary is a command identity and
privacy-safe projection, not the authoritative inventory object.

Before a catalog-like award is staged, the server resolves that identity from a trusted source:

- `catalog` resolves only from the generated repository-owned site item catalog;
- `campaign_item` resolves only from the campaign's active validated brew bundle; direct metadata and simple
  `name`/`source` `_copy` inheritance are supported, while runtime transformation/template execution is rejected.
  Parent-only generic/item publication fields are not inherited unless the child authors its own value;
- `recent` resolves from either trusted source because the originating event intentionally retains only a safe
  summary. New events retain the resolver's exact `catalog` or `campaign_item` authority, so selecting them from
  Recent sends that exact source kind. Legacy `recent` rows remain compatible only when the identity exists in
  exactly one authority. Stash-derived events are not offered as Recent choices because their exact authority is
  the live party stack UUID, not reconstructible `name|source` metadata.

An unknown or source-kind-mismatched identity fails with `ITEM_AWARD_SOURCE_NOT_FOUND`; invalid trusted
inheritance, a campaign item that collides with a site `name|source`, or an ambiguous legacy Recent identity
fails with `ITEM_AWARD_SOURCE_INVALID`. Client-supplied display fields never override trusted metadata. The
full resolved item is stored in each destination inventory, while the response source, event, and audit
evidence remain bounded summaries.

A party-inventory request supplies only its stack entry UUID. The server reads and locks that stack, validates
the total debit (`quantity * target count`), removes it once through the transfer inventory primitives, and
splits transferable metadata into each destination. Browser-supplied stash item content is never trusted.

Destination stack comparison preserves complete item and wrapper semantics, but canonicalizes deterministic
Character Sheet aliases before comparing. A load/save-added `typeCode`, `properties`, armor/shield/weapon flag,
attunement or ability alias, full `chargesCurrent`, or empty upgrade/gemstone list therefore cannot split an
otherwise identical trusted stack. Non-empty composition, spent charges, custom metadata, effects, materials,
provenance, and ownership-local wrapper differences remain distinct.

Legacy summary repair keeps the enhanced item catalog for mechanics, but first captures an immutable minimal
projection (`name`, `source`, `entries`, `additionalSources`, and `hasRefs`) from repository-owned site and
variant-component content before any enhanced site, prerelease, or brew item loader starts. Site authority is
first-wins for a duplicate `name|source`, and broad repair fields are copied from a separate enhanced
site-plus-variant catalog rather than the combined mutable display catalog. Mutable
prerelease/personal/campaign brew is not an authoritative
repair source for an old summary without exact historical bundle provenance; the sheet may derive `type` from
the already-persisted safe `typeCode` for categorization/equip inference without persisting a guessed canonical
`type`, and it does not copy current mutable entries/effects or renderer caches.
Source-authored site reference fields remain canonical, while renderer-created empty entries, injected sources,
and renderer/filter caches remain excluded. The separate legacy local-save effect hydrator is disabled for Hub
characters entirely: complete server inventory, including legitimately typeless items, remains authoritative
across bundle changes and export/reload.

### Canonical mutation, audit, and events

The transaction:

1. validates the actor, membership, targets, source summary, normalized quantity/note, and receipt;
2. resolves catalog-like identities from trusted server-side content and rechecks source/edition campaign
   content admission against the current policy, including party-inventory destinations;
3. stages all character destination inventory merges, or one party-inventory stack merge, and removes stale
   character `data.carry` authority;
4. stages the one optional stash debit;
5. validates every resulting character against cloud size/safety limits;
6. writes one `item.award_batch` audit snapshot;
7. emits one `item.granted` fact followed by one `character.projection.invalidated` event for each character
   target in request order; a party-inventory destination emits no character grant facts;
8. emits one final `party_inventory.invalidated` event when the stash changed;
9. emits an actor-only `item.award_committed` recovery fact for a stash destination, carrying only command
   correlation, award id, resolved source kind, bounded item summary, destination kind, quantity, and note;
10. stores the response receipt and commits.

`item.granted` is visible only to the actor/DM policy and that character's owner. Its payload carries the shared
`awardId`, deterministic target index/count, source kind, bounded note, and a safe projection of the granted
entry. It deliberately omits entries/effects, provenance, custom metadata, and wrapper notes even though those
fields remain in authoritative inventory. The batch audit is administrative evidence; there is no additional
broad event exposing the recipient list.

`party_inventory.invalidated` remains metadata-only for all members. The actor-only `item.award_committed`
fact is visible only to its actor while that actor currently holds DM/co-DM. Peer DMs/co-DMs do not see it, and a
demoted actor loses it. Both stores apply this fence by event type on live, forward-replay, and history paths, and
the raw scanned sequence marker still advances past hidden rows. It is the bounded recovery authority after the
replay window; absence is unknown rather than proof that a
command did not commit. Current DM/co-DM authorization remains required before exact receipt replay or
recovery evidence is returned.

### Preview and live reconciliation

Carry preview is advisory. It uses only the caller's authorization-scoped projection and published item weight:

- `known`: exact current authorized summary and exact added weight;
- `lower_bound`: the authorized current summary is explicitly indeterminate;
- `unavailable`: carry context or item weight is unavailable;
- `policy_blocked`: reserved for an authoritative policy denial.

The browser never infers a hidden value and never presents unavailable context as an exact post-award load.
Mutation success does not recompute carry; it invalidates stale carry authority.

An open owner Character Sheet treats `item.granted` as an authoritative inventory edge and schedules the existing
HTTP repository reconciliation. Stable event/revision handling prevents duplicate application and preserves
disjoint unsaved local edits. Reconciliation compares inventory after removing only deterministic aliases that
`CharacterSheetState` derives from the same canonical item (for example matching `typeCode`, attunement/property
aliases, armor/weapon flags, full-charge state, and empty upgrade/gemstone arrays). Those aliases cannot turn a
repeat award or transfer into a false whole-array conflict, including queued, failed-save recovery, and final
post-save adoption tracks; quantity, spent charges, composition, upgrades, gemstones, custom metadata,
provenance, effects, materials, and wrapper state remain identity-significant. Comparison patches are applied
to the unmodified canonical document, so the adopted inventory still comes from canonical server truth.
Reconnect and next-load canonical fetches cover offline recipients. Signed-out, local, detached, and non-owner
sheets do not attach this integration.

## Consequences

- Multi-recipient, party-stash-destination, and stash-backed awards are all-or-nothing and retry-safe.
- Memory and PostgreSQL expose the same normalized request, response ordering, audit, and event ordering.
- The browser still sends only a strict summary; the BFF resolves it through generated/active trusted content
  and persists the full authoritative item.
- Preview can be incomplete without becoming a privacy leak or mutation blocker.
- Existing single-character item grants remain compatible and use the same strict input plus authoritative
  resolution path.
- Campaign source/edition enforcement remains an ADR 0015 policy slice and is rechecked against the complete
  authoritative item before the award commits.
