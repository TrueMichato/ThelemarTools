# ADR 0022: member-consented provider-label disclosure

Status: Accepted product/privacy boundary; source independently reviewed and locally integrated (merged onto the r13 line locally, 2026-11-27); delivered in `hub-staging-2026-11-30-r18`, deployed 2026-12-04, which applied migration 0015; real-provider/device acceptance pending
- **Date:** 2026-10-15
- **Owner:** Campaign Hub maintainers

## Context

Campaign DMs need an optional way to recognize members by the authentication providers they have linked.
Provider identity is account-scoped and contains login/security data that is not campaign roster data. The
disclosure must not turn campaign membership or the roster into a view of account identity.

## Decision

- Consent is stored per campaign membership and defaults to `false`. A member may change only their own
  membership's setting. The setting does not link, unlink, reauthenticate, enroll, or otherwise change an
  authentication provider or account.
- A current active DM or co-DM may receive a member's fixed provider labels only while that member's current
  membership has opted in. Labels are derived at read time from current linked identities and the server's
  fixed provider registry. The member list never returns a consent flag, linked-provider count, or empty-label
  marker for another member. Opt-out, no linkage, and no labels therefore have the same roster representation.
- The member's own current setting is available only through their own campaign context. A fresh read is the
  authority after every mutation or retry; a stored exact-command receipt acknowledges the historical command
  only and does not restore or project historical consent.
- Provider labels are the entire disclosure. Handles, display names, email, provider subjects/identifiers,
  internal identity ids, tokens, credentials, provider status, login/security history, consent history, peer
  labels, and character-private fields are excluded.
- Authorization uses current active membership and current viewer role at projection time. Demotion or any
  loss of active membership immediately removes access, irrespective of consent. Archived/deleting campaigns
  do not disclose labels. Membership status transitions clear consent and rotate an opaque
  `provider_labels_consent_context` token. A consent command must include the context from the member's current
  campaign context, and the store must compare it with the locked active membership before applying a
  never-committed command. Membership IDs are stable across the existing remove/rejoin upsert, so the token
  prevents delayed intent from an older membership lifetime from opting in the new lifetime. The migration
  trigger performs this reset/rotation even when a supported predecessor performs the status transition.
- The server must read current membership/campaign/role, consent, and linked identity state under a fresh
  authorization boundary. Identity rows and labels never enter campaign audit, domain events, outbox, replay,
  or presence. A consent change creates one minimal administrative audit entry with the generic action and
  existing actor/campaign/membership references only; it records no consent value, provider list, or identity
  identifier. That audit is not exposed as user-visible history.
- Consent and identity-linkage changes do not add campaign domain events or outbox rows. A generic,
  unsequenced, non-replayable roster invalidation may be sent only to current campaign DMs/co-DMs; it carries
  no actor, member, provider, consent, count, or identity data. A client conceals cached labels before
  refetching, and fences late responses against role, membership, campaign, and request-generation changes.
- Additive roster fields and the generic control frame remain safe for legacy clients: unknown WebSocket
  message types are ignored by the existing generic event emitter when no consumer is registered, and the
  public roster DTO remains unchanged for non-DM viewers. The new consumer must not treat an invalidation as
  authority; it always refetches.

## API contract

The self-scoped mutation is `PUT /api/campaigns/:campaignId/provider-label-consent` with the closed
body `{ "enabled": boolean, "consentContext": "uuid" }`. It uses the normal authenticated session, exact
Origin, CSRF, current protocol, schema, and actor/body-bound idempotency requirements. The acknowledgement
contains no consent or identity data. The campaign context exposes the caller's current boolean preference and
current opaque consent context on their own membership only.
`GET /api/campaigns/:campaignId/members` adds `providerLabels` only to rows a current DM/co-DM is authorized
to see and only when labels are currently consented and linked; otherwise that property is omitted.

The membership preference and context are additive and remain hidden from exact predecessor application
readers. Existing membership inserts use explicit columns, public roster/context projections use explicit
fields, and the status-transition trigger resets consent and rotates context. Compatibility is proposed, not
established for deployment; the exact predecessor and runtime roles must be verified before any migration
application. The volatile per-row UUID default may rewrite and lock `hub.memberships`; populated-table duration
and a maintenance window must be assessed separately.

## Consequences

This decision grants no authority for revealing provider account identifiers, adding provider integrations,
changing production identity configuration, or changing character sharing. It does not approve migration
application, release, publication, or default-on behavior. Implementation, independent review, release policy,
operator approval, and physical acceptance remain separate gates.
