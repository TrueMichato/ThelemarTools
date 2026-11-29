---
name: campaign-hub-e2e
description: >-
  Author, run, and debug the Campaign Hub multi-user Playwright suite under
  test/e2e/hub/. Use for Hub journeys involving multiple signed-in users or
  devices, synthetic auth, invites, membership, realtime/reconnect behavior,
  projection privacy, leases, conflict resolution, party stash, transfers,
  peer spell targeting, or failing Hub E2E stack runs. This is separate from
  the TGTT character-build suite; use e2e-character-tests for tgtt-*.spec.ts
  and campaign-hub-development for Hub product code.
---

# Campaign Hub E2E

This suite exists because single-user testing did not catch the product. A physical game day with one DM and two
players, run against a fully green unit suite, returned NO-GO with twenty findings — identity, divergence
between entry paths, sharing legibility, inventory transfers, capability rollout, and multi-device convergence.
Almost none of that is reachable without two real sessions against a real stack, which is exactly what this
suite provides.

Treat it as the last line of defence rather than a formality, and treat its failures as real until proven
otherwise.

## Start here

| Work | Reference |
|---|---|
| Running the suite, the real-stack runner, the test BFF, environment and synthetic auth | [Harness and running](./references/harness-and-running.md) |
| What `HubCampaignPage`, `HubCharacterSheetPartyInventoryPage` and `HubSheetChurnProbe` already do | [Page objects](./references/page-objects.md) |
| Writing a new journey: contexts, participants, what to assert, what not to | [Authoring patterns](./references/authoring-patterns.md) |

`docs/hub/testing.md` owns the layer table — which concern belongs to Jest and which to this suite. Check it
before adding an E2E test, because most behaviour is cheaper to prove one layer down.

## This is not the character-build suite

`test/e2e/specs/tgtt-*.spec.ts` and `test/e2e/hub/*.spec.ts` share a repository and almost nothing else. They
have separate Playwright configs, separate runners, and separate page objects. If you find yourself reaching for
`characterSpecFactory`, `featuresMatrix`, `build*Checks`, or the character suite's required checks, you are in
the wrong suite.

Shared page objects under `test/e2e/pages/` are the one genuine overlap: `HubCampaignPage`,
`HubCharacterSheetPartyInventoryPage` and `HubSheetChurnProbe` belong here, while `BuilderWizardPage`, `LevelUpPage`, and
`CharacterSheetPage` are primarily the character suite's. Changing one of the shared ones means checking both
consumers.

## Reuse the page object before writing anything

`HubCampaignPage` is nearly five thousand lines and exposes well over two hundred public methods covering
sign-in, campaigns, invites, membership and provider-label consent, characters, sharing policy, projections,
realtime, peer and multi-target operations, production healing, conditions, roll history, transfers, stash, the
inventory workspace, awards, conflicts, lifecycle, campaign content, and campaign context. Almost every flow you need already exists.

Search it first. Open-coding a flow that has a method both duplicates hard-won waiting logic and silently
diverges from it later. When something genuinely is missing, add a method to the page object rather than
inlining selectors in a spec, so the next journey inherits it.

## How to build a journey

1. **Decide the participants.** One `browser.newContext()` per human. Contexts are how the suite gets genuinely
   separate sessions, cookies, and storage; two pages in one context are the same user and prove much less.
2. **Sign each participant in** with `signInSynthetic({providerSubject, displayName, secret})`, reading the
   secret from `HUB_TEST_AUTH_SECRET` and failing loudly if it is absent.
3. **Build the world through the API helpers**, not the UI, unless the UI path is what you are testing. Creating
   a campaign, invite, membership, and characters through the `*ViaApi` methods keeps the test about its subject.
4. **Drive the behaviour under test through the UI** for at least one participant, because that is the part unit
   tests cannot reach.
5. **Assert on the other participant.** A Hub journey that only checks the actor is a single-user test wearing a
   costume. Prove what the peer, the DM, or the second device actually sees.
6. **Close contexts under a bounded race,** so a context that refuses to close cannot hang the run.

## Assertions that earn their cost

This suite is slow, so spend its budget on what only it can prove:

- **Cross-user visibility.** What a peer, a DM, and a non-member each see of the same character — including that
  private fields are absent rather than merely hidden.
- **Convergence.** Two devices editing the same record, one offline, then reconnecting: every observer ends on
  the same value, and the DM's view agrees with the campaign's.
- **Repetition.** Perform transfers, awards, or saves several times in one session. Flows that succeed once and
  then fail until a refresh are a recurring real-world defect that a single-shot assertion cannot see.
- **Authority transitions.** Role changes, membership removal, session revocation, campaign archive, and access
  loss while a page is open, including that stale in-flight responses cannot publish afterwards.
- **Recovery.** Reconnect, replay, and conflict resolution ending with page, repository, and durable state in
  agreement.

Existence checks and happy paths are cheaper one layer down. Put them in Jest.

## When it fails

Assume the product is broken before you assume the test is. Two habits matter here, both learned the hard way:

- **A failure that reproduces on retry is not flake.** Several specs failing together while waiting on basic
  page structure is a shared boot or render regression, not timing.
- **Suspect the fixture when behaviour is missing rather than wrong.** The test BFF composes the semantic
  operation registry, and passing `templates` instead of `additionalTemplates` silently replaces the production
  set — which once removed Cure Wounds and was chased for a long time as a targeting bug.

Never raise a timeout, relax an assertion, or add a retry to turn a red run green. That converts a caught defect
into an uncaught one, which is the opposite of this suite's purpose. If a test really is wrong, fix it and say
why in the change.

## Verification

```bash
npm run test:hub:e2e:stack                                      # full real-stack suite
npm run test:hub:e2e:stack -- test/e2e/hub/<spec>.spec.ts       # one spec on a fresh stack
npx playwright test --config playwright.hub.config.ts <spec>    # only against a stack you keep up yourself
```

The stack run builds images, starts real PostgreSQL on random loopback ports, and runs a PostgreSQL parity
preflight of Hub authority Jest suites before Playwright, so it takes minutes and can fail before any browser
starts — that preflight failure is a real authority regression. Prove as much as you can with
`npm run test:hub` first, then run the focused journey, then the suite. Report the exact HEAD and the exact
command with your result.
