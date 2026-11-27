# Harness and running

The Hub suite runs against a real stack: a real Fastify BFF, a real PostgreSQL database, and real HTTPS. Nothing
is mocked at the boundary, which is the point — and also why it is slow and why its failures deserve trust.

## The three moving parts

| Piece | File | Role |
|---|---|---|
| Playwright config | `playwright.hub.config.ts` | Separate from `playwright.config.ts`. `testDir: ./test/e2e/hub`, `workers: 1`, `fullyParallel: false`, 90 s default timeout, one `hub-chromium` project, `baseURL` from `HUB_E2E_ORIGIN`, falling back to `https://localhost:8443` only when nothing sets it, `ignoreHTTPSErrors: true`, trace on first retry, screenshots and video on failure. In CI it retries once. |
| Stack runner | `server/scripts/run-hub-e2e.mjs` (`npm run test:hub:e2e:stack`) | Brings up `compose.hub.yml` + `compose.hub.test.yml` under a per-run project name (`hub-e2e-<runId>`) on randomly chosen free loopback edge and PostgreSQL ports, generates every secret freshly, builds the production and test BFF images, waits for health, runs backup and production-image smokes and a PostgreSQL parity preflight, runs Playwright, then tears the stack down. |
| Test BFF | `test/e2e/hub/test-server.mjs` | The production `createHubApp` with a deterministic auth surface and one extra semantic template bolted on. |

Because `workers: 1` and `fullyParallel: false`, specs run one at a time. Do not try to parallelise them:
they share one database and one BFF, and the isolation you need comes from distinct accounts and campaigns per
test, not from workers.

## The test BFF is production plus a seam

`test-server.mjs` imports the real `createHubApp`, the real `PostgresHubStore`, and the real security helpers. It
refuses to start unless `NODE_ENV=test` **and** `HUB_TEST_AUTH_ENABLED=true`, so the synthetic auth path cannot
exist in a production image. `HubCiContract.test.js` guards that isolation; if you change this file, expect that
contract test to have an opinion.

Two details matter when writing specs:

**Semantic templates are added, never replaced.** The registry is built with
`createSemanticOperationRegistry({additionalTemplates: [...]})`, which extends `PRODUCTION_TEMPLATES`. The fixture
adds one synthetic ability, *Steadying Word*, so tests can exercise a cost-free heal without depending on a
production spell. Passing `templates` instead would *replace* the production set and silently remove real spells
such as Cure Wounds. This has happened, and the resulting failure looked exactly like a targeting bug.

**Multi-target operation is enabled per campaign through a test route.** Production gates it with the exact-UUID
`HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS` allowlist; the test BFF instead keeps an in-memory set that
`POST /auth/__test/multi-target-campaign` (same `x-hub-test-auth` header) adds a campaign to, with the production
`maxTargets: 8` contract. Use the existing page-object helper (`enableReviewedMultiTargetFixture`) rather than
calling the route from a spec, and enroll only the campaign the journey needs.

**OAuth providers are deterministic.** The fixture registers `github`, `discord`, and `google` with fixed
subjects (`101`, `202`, `google-e2e-303`) and honest capability differences — GitHub uses PKCE, Discord uses
neither PKCE nor nonce, Google uses PKCE and an OIDC nonce. The runner allowlists exactly those subjects through
`HUB_ALLOWED_OAUTH_SUBJECTS`. Use them when the provider *registry* is what you are testing.

## Synthetic sign-in

For everything else, sign in directly rather than driving an OAuth dance:

```ts
await page.hub.signInSynthetic({
  providerSubject: "transfer-recovery-dm",   // any stable string; make it unique per participant
  displayName: "Dungeon Master",
  secret: process.env.HUB_TEST_AUTH_SECRET!, // fail loudly if missing
});
```

This posts to `/auth/__test/session` with an `x-hub-test-auth` header. The subject you pass becomes the account
identity, so give each participant in a spec a distinct, descriptive subject — reusing one across tests makes
failures confusing and can leak state between journeys through the shared database.

## Environment

The stack runner generates cookie, CSRF, metrics, backup, and database secrets per run, so you normally never
set them. The ones you interact with from a spec are:

| Variable | Use |
|---|---|
| `HUB_TEST_AUTH_SECRET` | Required by `signInSynthetic`. Read it in the spec and throw if absent rather than signing in as nobody. |
| `HUB_E2E_ORIGIN` | The runner sets it (and `HUB_APP_ORIGIN`) to the random edge port it picked. Set it yourself only when you point Playwright at a stack you started by hand. |
| `HUB_TEST_BASE_IMAGE` | Reuses a prebuilt BFF image instead of building one, which is how CI tests the exact release artifact. |
| `HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS` | The runner sets `*` for the test stack so peer source costs are enabled for every campaign; the production-image smoke container gets it empty. |

## Running it

```bash
# Everything: build images, start PostgreSQL and the BFF, run all specs, tear down.
npm run test:hub:e2e:stack

# Focused: arguments after `--` go straight to Playwright; the full stack and preflight still run.
npm run test:hub:e2e:stack -- test/e2e/hub/transfer-refresh-recovery.spec.ts

# Only against a stack you started and keep up yourself (the runner tears its own stack down),
# with HUB_E2E_ORIGIN and HUB_TEST_AUTH_SECRET exported to match it.
npx playwright test --config playwright.hub.config.ts test/e2e/hub/transfer-refresh-recovery.spec.ts
npx playwright test --config playwright.hub.config.ts --headed <spec>
```

The runner's phases are, in order: environment, production-image, test-image, compose-start, stack-readiness,
backup-smoke, production-smoke, **postgresql-parity**, playwright, and — only if Playwright passed —
bff-restart and database-restart recovery checks, then cleanup. The postgresql-parity phase runs ten Hub
PostgreSQL Jest suites in band (source costs, Healing Word, multi-target, semantic operations, inventory,
multi-provider identity, provider disclosure, entitlements, rules policy, roll history) before any browser test;
if it fails, Playwright never starts. A timeout message names the active phase and spec.

Always pass `--config playwright.hub.config.ts`. Without it Playwright uses the character-suite config, whose
`testDir` does not include these specs, and you get a confusing empty run rather than an error.

Artifacts land in `test-results/hub-playwright-output`, with a JSON report in CI and an HTML report locally.
Traces are captured on the first retry, so a CI failure usually has a trace worth opening before you start
guessing.

## Reading a failure

The stack is real, so a failure can come from the product, the fixture, or the stack itself. Distinguish them
before changing anything:

- **Several specs failing together on basic page structure** — a shared boot or render regression in the
  product, not flake. Look at what the branch changed in Hub page boot.
- **One spec failing at a specific interaction, reproducibly** — most likely a genuine product defect. Open the
  trace.
- **Behaviour absent rather than wrong** — suspect the fixture, starting with the semantic registry composition
  above.
- **The run never gets to the specs** — either a stack problem (image build, PostgreSQL readiness, Docker
  itself) or a genuine failure in the postgresql-parity preflight, which is a real authority regression rather
  than an infrastructure fault. The runner's output names which phase failed; read it rather than re-running
  blindly.

Retrying a red run in the hope of a different result wastes minutes per attempt and teaches you nothing.
