---
applyTo: "js/hub/**/*.js,server/src/**/*.js,server/scripts/**/*.mjs,server/migrations/**/*.sql,campaign.html,hub.html,scss/hub.scss,scss/includes/*hub*.scss,docs/hub/**/*.md,test/jest/hub/**/*.js,test/e2e/hub/**/*.ts,test/e2e/pages/Hub*.ts,playwright.hub.config.ts,deploy/hub/**,compose.hub*.yml"
description: "Instructions for Campaign Hub work — the Fastify BFF, dual stores, realtime protocol, browser Hub pages, Hub Jest and multi-user Playwright suites, and Hub deployment assets. Routes to the campaign-hub-development, campaign-hub-e2e, and campaign-hub-operations skills and enforces the authority, parity, and privacy invariants."
---

# Campaign Hub Instructions

## When this applies

Any change to the Campaign Hub: the Fastify BFF under `server/src/`, the browser Hub modules under `js/hub/`,
`campaign.html` and `hub.html`, Hub styling, Hub documentation and ADRs under `docs/hub/`, the Hub Jest suite,
the multi-user Playwright suite under `test/e2e/hub/`, and Hub deployment assets.

## Use the dedicated skills

Load the skill that matches the work before editing:

- **`campaign-hub-development`** — product code: routes, stores, protocol, capabilities, privacy projections,
  campaign context/rules/content, semantic operations, inventory and awards, identity and lifecycle, and the
  Character Sheet / DM Screen integration.
- **`campaign-hub-e2e`** — anything under `test/e2e/hub/`, the Hub page objects, the real-stack runner, or
  `playwright.hub.config.ts`. This suite is unrelated to the TGTT character-build suite; do not apply
  `e2e.instructions.md` or `characterSpecFactory` patterns to it.
- **`campaign-hub-operations`** — releases, migrations executed against a real host, backups, restores, timers,
  monitoring, staging and game-day operator work on the Oracle instance.

Read `.agents/skills/campaign-hub-development/references/pitfalls-and-failure-modes.md` before starting. It
records where previous Hub work actually lost time, which is not where most people look first.

## Non-negotiable rules

- **The browser is untrusted.** Authorization and validation live in the BFF and the stores. Browser code may
  explain and anticipate, never decide.
- **PostgreSQL is production authority; `MemoryHubStore` is a deterministic test double.** A change to one store
  almost always belongs in both, including for rejected writes and error shapes. A deliberate divergence must be
  documented and tested.
- **Signed-out and explicit local mode stay first-class.** They must keep working with no Hub storage, and
  campaign brew or rules must never persist into personal brew, local character JSON, or private DM Board state.
- **Realtime is notification, not authority.** Invalidations are metadata-only; consumers refetch through the
  authorization-scoped projector, fence by sequence and generation, and replace rather than merge.
- **Fail closed.** Missing protocol, capability, role, or policy state blocks the action; it never degrades into
  a permissive default or a dead control.
- **Never rewrite reviewed history.** Remediate with descendant commits. Do not rebase, amend, squash, or
  force-push a branch that has been reviewed or handed off, and report the old and new head.
- **Migrations are immutable.** Add the next checksummed migration and propose the matching
  `deploy/hub/migration-policy.json` entry; never edit an applied one.

## Concurrency is the hard part

Most Hub defects have been interleavings rather than logic errors, and they survive green CI. When touching the
offline queue, durable recovery, conflict resolution, leases, or temporary-to-canonical identity migration —
concentrated in `js/hub/hub-http-character-repository.js` and its Character Sheet seam — write the scenario down
before the fix: which two commands, which one fails, in what order they arrive, and the expected end state for
every track (accepted, latest-submitted, live, durable recovery, visible page). Then encode that scenario as a
regression.

## Two flows, one product

A character or DM Screen can be reached through the campaign or through the ordinary site. Real users found the
divergence between those paths confusing and it remains the standing product complaint. When you add or change a
Hub-aware surface, state what the non-Hub path does and make any difference deliberate.

## Testing

Start with the smallest relevant gate and escalate:

```bash
npm run test:hub                    # Hub Jest suite
npm run test:hub:mutations          # 8 scripts: context, rules, content, brew, entitlement, identity, semantic, multi-target
npm run test:unit -- <paths> --runInBand --no-coverage --forceExit
npm run test:hub:e2e:stack          # real-stack multi-user journeys (slow)
```

This repository is ESM — plain `npx jest` does not work. Run PostgreSQL suites for store, schema, or transaction
changes, and the affected Character Sheet / DM Screen suites when their seams move, because CI's
`affected-regressions` job covers them and a Hub-only diff can fail it.

Report the exact HEAD and the exact commands you ran. Keep merged, deployed, and capability-enabled status
separate, and never present historical totals as evidence for a new change.

## Documentation

Update the closest current contract in the same change: `api-reference.md` for routes and errors,
`event-catalog.md` for events and replay, `architecture.md` or `domain-model.md` for authority, `security.md` for
privacy boundaries, `roadmap.md` and `implementation-status.md` for capability status, `traceability.md` for
requirement mapping, and the relevant runbook for operational behaviour. `HubDocumentationContract.test.js`
requires indexed docs, contiguous ADR numbers each with a `Status:` line, and valid relative links — so ADR
numbers must be reserved before authoring, not chosen independently.
