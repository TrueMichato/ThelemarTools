# Campaign Hub permission matrix

> **Status:** Current private-V1 authorization
> **Last verified:** 2026-09-04
> **Owner:** Campaign Hub maintainers

The server checks active membership, role, tenant, object ownership, status, and write preconditions. Client UI
visibility is not authorization.

| Operation | Campaign owner/DM | Co-DM | Player | Spectator |
|---|---:|---:|---:|---:|
| Read campaign metadata/members/context | Yes | Yes | Yes | Yes |
| First Hub account creation | Valid campaign invite only | Valid campaign invite only | Valid campaign invite only | Valid campaign invite only |
| Create campaign | Active `campaign:create` only | Active `campaign:create` only | Active `campaign:create` only | Active `campaign:create` only |
| Archive campaign | Owner only | No | No | No |
| Transfer campaign ownership | Owner only | No | No | No |
| Create invite | Yes | Yes | No | No |
| List/revoke invites | Yes | Yes | No | No |
| Change member role | Owner only | No | No | No |
| Remove member | Any non-owner | Player/spectator only | No | No |
| Leave campaign | Owner must transfer/archive first | Yes | Yes | Yes |
| Publish/activate legacy rules or brew | Yes | Yes | No | No |
| Browse/publish/rollback catalog policy when capability-enabled | Yes | Yes | Read bounded active summary only | Read bounded active summary only |
| List own sign-in methods when `account.identity_linking.v1` is enabled | Own account only | Own account only | Own account only | Own account only |
| Link/unlink an own sign-in method | Active account + exact Origin/CSRF/protocol + fresh reauthentication; unlink uses a different identity and preserves retention | Same | Same | Same |
| Read full campaign character | Any campaign character | Any campaign character | Own only | Own only if one already exists |
| Read peer character profile | Yes, beside truth as `peerPreview` | Yes, beside truth as `peerPreview` | Yes | Yes |
| Read own sharing policy | Own character only | Own character only | Own character only | Own character only |
| Read another member's sharing policy | No | No | No | No |
| Target a character whose identity is hidden | Yes | Yes | Owner only | No |
| Change sharing policy | Own character only | Own character only | Own character only | Own character only |
| Create campaign character | Own character | Own character | Own character | No |
| Edit character under lease | Own character only | Own character only | Own character only | No while spectator |
| Clone/move character into campaign | Own character only | Own character only | Own character only | No |
| Archive character | Own character only | Own character only | Own character only | Own character only |
| Read/create private DM workspace | Own workspace | Own workspace | No | No |
| Read another DM's workspace | No | No | No | No |
| Log roll | Yes | Yes | Yes | No |
| Apply generic versioned character operation | Yes, immediate | Yes, immediate | No | No |
| Create source-derived peer proposal | Yes, proposed unless using direct authority | Yes, proposed unless using direct authority | Yes, proposed including self-target | No |
| Accept peer proposal | Target owner only | Target owner only | Target owner only; same account may later accept self-target | No |
| Reject peer proposal | Yes | Yes | Target owner only | No |
| Cancel peer proposal | Yes | Yes | Own proposal only | No |
| Create protocol-6 multi-target proposal | No; use player-owned source authority | No; use player-owned source authority | Own active source and 1-8 active player-owned targets | No |
| Approve multi-target invitation | No for another owner; own player leg only | No for another owner; own player leg only | Pinned target owner for that invitation only | No |
| Reject/revoke multi-target invitation | Yes | Yes | Pinned target owner only | No |
| Finalize exact multi-target subset | No for another source | No for another source | Original source owner only, after collection is terminal or once any leg is approved (closes collection early) | No |
| Cancel live multi-target collection | Yes | Yes | Original source owner only | No |
| Read multi-target detail/inbox/outgoing | Bounded management projection | Bounded management projection | Own source collection or own target invitations only | No |
| Grant XP or award one item batch to eligible campaign characters or the authoritative party stash | Yes | Yes | No | No |
| Read party inventory | Yes | Yes | Yes | Yes |
| Move from party inventory | Yes | Yes | Request for own character only | No |
| Transfer from character | Own character | Own character | Own character | No |
| Resolve transfer to character | Override or target owner | Override or target owner | Target owner | No |
| Resolve transfer to party inventory | Yes | Yes | No | No |
| Approve player party-inventory request | Yes | Yes | No; may cancel own request | No |
| Read `all_members` event | Yes | Yes | Yes | Yes |
| Read `dm_only` event | Yes | Yes | No | No |
| Read `actor_and_dm` event | Yes | Yes | If actor | No |
| Read `explicit_accounts` event | Yes | Yes | If listed | If listed |

Account-level operator permissions are independent of campaign role:

| Operation | `platform:operate` + fresh reauthentication | Other account |
|---|---:|---:|
| List account entitlement summaries | Yes | Hidden 404 |
| Grant/revoke `campaign:create` | Yes | Hidden 404 |
| Grant/revoke `platform:operate` | Yes, except last-operator revoke | Hidden 404 |

Every HTTP read/write and WebSocket subscription also checks:

- authenticated account/session;
- active membership;
- matching `campaign_id`;
- object ownership where required;
- object status (active/archived/revoked);
- revision/lease/fencing preconditions for writes.

WebSocket messages/fanout recheck session and membership. Member removal/leave additionally closes that
account's campaign sockets immediately after the authoritative transaction commits.

## Deployed in r18: provider-label disclosure

Under [ADR 0022](adr/0022-member-provider-disclosure-consent.md), each member may change only their own
per-campaign disclosure preference. Only a current active DM/co-DM may receive fixed linked-provider labels,
and only while that member has opted in. This ships in r18, deployed 2026-12-04 (migration `0015`
applied); consent defaults false. Role demotion or membership loss
immediately removes projection access regardless of stored consent; a status transition clears consent.

## Important distinctions

- DM role does not permit direct document editing of another player's character. DM changes use explicit
  grants/effects/transfers.
- Campaign owner is an account field on the campaign, not a separate role string.
- Co-DM can perform DM content/grant/workspace operations but cannot transfer ownership or archive as owner.
- Rules-policy authorization is enforced on every server route. Hiding the capability-gated manager is not an
  authorization control; player/spectator management reads and writes fail without exposing policy details.
- Item awards can target only active characters whose owners remain active campaign members. A hidden peer
  identity does not prevent DM/co-DM targeting, but preview and events disclose no hidden carry or policy value.
- Spectator is an authenticated read-only campaign role in current mutation paths.
- DM/co-DM item transfers are explicit direct-authority commands. The Character Sheet and Campaign Overview
  submit one proposal command that atomically commits both containers; the UI says the move is immediate rather
  than presenting it as recipient consent.
- A player may request a party-inventory item only for a character they own. The request remains `proposed`,
  does not reserve or remove shared assets, and requires DM/co-DM approval. A stale approval fails with
  `TRANSFER_INSUFFICIENT` and leaves the request pending for decline/cancellation.
- ADR 0021 (capability `party_stash.self_service_withdraw.v1` default off; shipped in r15, deployed in r18, operator switch enabled in production 2026-12-04; per-campaign DM opt-in): when
  a DM/co-DM publishes a rules version that opts in, a player may send an explicit Withdraw for their own
  character pinned to that version. It commits immediately and is recorded for the whole table. DMs/co-DMs,
  spectators, other players' characters, stale pins and disabled policies are rejected; requests without the
  Withdraw intent remain DM-approved requests.
- A player transfer between two characters owned by the same account may resolve immediately because the
  source and destination authority are the same account. The server commits that proposal without an
  intermediate reservation. Peer and DM-owned destinations remain reserved until the target owner or a
  DM/co-DM resolves them.
- DM/co-DM role alone never approves somebody else's peer proposal. The DM instead issues a distinct direct
  operation with its own actor/command identity.
- Multi-target authority is protocol-6 and capability-gated. DM/co-DM observation and reject/cancel authority
  do not grant approval or finalization on another player's behalf; target owners never receive co-target
  identity/count/decision or another target's changed/revision result.
- Action and transfer resolution are both explicitly limited to active DM/co-DM/player memberships before
  their operation-specific owner/role checks.
- Account deletion-pending sessions may read session/deletion state, export, cancel deletion, or logout;
  ordinary campaign routes return `ACCOUNT_DELETION_PENDING`.
- Account deletion request and cancellation require provider-backed reauthentication within five minutes for
  every account, independent of creator-entitlement enforcement.
- Account deletion-pending sessions cannot use operator routes. The last active platform operator cannot request
  deletion. Purging a non-last operator is allowed and nulls retained entitlement-audit actor references.
