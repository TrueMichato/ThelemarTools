# Authoring patterns

A Hub journey is expensive — minutes of real stack per run — so it has to earn its place. This file is about
choosing what to write, and then writing it so it stays trustworthy.

## Decide whether it belongs here at all

`docs/hub/testing.md` has a layer table mapping concerns to suites. Consult it first. The honest test is:

> Could this fail while a single user, on a single device, with a single session, still sees everything work?

If the answer is no, it belongs in Jest, where it runs in seconds. If the answer is yes — because a second
person, a second device, a real socket, a real transaction, or a real authorization boundary is involved — it
belongs here.

Things that genuinely belong here: cross-user visibility, projection privacy, realtime delivery and replay,
reconnect and conflict resolution, leases under contention, transfers and stash between two accounts, peer
targeting, role and membership changes while a page is open, campaign context across ordinary pages, and boot
or accessibility budgets for the Hub pages.

Things that do not: field validation, error shapes, store parity, pure reconciliation transforms, and anything
you can express as a function of inputs. Those already have Jest homes.

## The skeleton

```ts
import {expect, test, type BrowserContext} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

async function pCloseContext (context: BrowserContext): Promise<void> {
  await Promise.race([
    context.close().catch(() => undefined),
    new Promise<void>(resolve => setTimeout(resolve, 5_000)),
  ]);
}

test("a peer never receives private fields after the owner narrows sharing", async ({browser}) => {
  test.setTimeout(120_000);
  const secret = process.env.HUB_TEST_AUTH_SECRET;
  if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");

  const contextOptions = {
    baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
    ignoreHTTPSErrors: true,
  };
  const ownerContext = await browser.newContext(contextOptions);
  const peerContext = await browser.newContext(contextOptions);
  try {
    const owner = new HubCampaignPage(await ownerContext.newPage());
    const peer = new HubCampaignPage(await peerContext.newPage());

    await owner.signInSynthetic({providerSubject: "sharing-owner", displayName: "Owner", secret});
    await peer.signInSynthetic({providerSubject: "sharing-peer", displayName: "Peer", secret});

    // Arrange over the API; the UI is for the behaviour under test.
    const campaignId = await owner.createCampaign("Sharing E2E");
    const invite = await owner.createInviteViaApi(campaignId);
    await peer.redeemInviteTokenViaApi(invite);
    const character = await owner.createCharacter({campaignId, name: "Rowan"});

    // Act through the UI as the owner, on the owner's open sheet.
    await owner.openCharacterSheet({campaignId, characterId: character.id, name: "Rowan"});
    await owner.changeSharingPresetAndSave({preset: "minimal", expectPreviewText: "Name and class"});

    // Assert on the *other* participant: what is shown, and what must not be.
    await peer.expectSharedProfile({
      campaignId,
      characterName: "Rowan",
      expectedText: ["Rowan"],
      forbiddenText: ["Hit Points", "Rations"],
    });
  } finally {
    await pCloseContext(ownerContext);
    await pCloseContext(peerContext);
  }
});
```

Four things in that skeleton are deliberate and worth keeping:

- **One context per human.** Separate contexts are what make the participants genuinely separate sessions. Two
  pages in one context share cookies and storage, so they model one person with two tabs — occasionally what you
  want, usually not.
- **The secret check throws.** Silently signing in as nobody produces a failure far from its cause.
- **`try`/`finally` with a bounded close.** Contexts occasionally refuse to close; a race with a timeout stops
  that from hanging the whole serial run.
- **An explicit longer timeout.** The config default is 90 s; multi-participant journeys with real realtime
  routinely need more. Raise the *journey* budget deliberately, which is different from raising an assertion
  timeout to paper over a slow bug.

## Give participants distinct, descriptive identities

`providerSubject` becomes the account identity, and the suite shares one database across specs. Use a stable
string that names the participant and the journey — `"transfer-recovery-dm"`, not `"user1"`. Reused or generic
subjects make cross-test interference look like a product bug.

The same applies to campaigns and characters: name them after the test. When a run fails, those names are what
you have to orient yourself in the database and the trace.

## Assert on the observer, not the actor

The most common weak Hub test drives an action as user A and then asserts as user A. That proves the UI updated
optimistically and almost nothing about the Hub. Make the assertion from the other side — the peer, the DM, the
second device, or a non-member who should see nothing.

For privacy, prefer proving **absence**: that a field is not in the projection, or that an endpoint was never
called, rather than that a value is not displayed. Something hidden by CSS has still been sent.
`expectLocalCharacterHasNoHubInventory` is the model — it watches network traffic and asserts no Hub inventory
request happened at all.

## Repeat the action

Several real defects only appeared on the second or third attempt: transfers that worked twice and then failed
until a refresh, and queued saves that only diverged when one failed behind another. A single successful
iteration is not evidence that the flow is stable.

Where a flow is repeatable, repeat it in the test. Where a failure is what you are proving, cause the failure
explicitly — take away authorization, drop the response, go offline — rather than hoping for a race.

## Wait on conditions, not on time

Use the page object's `waitFor*` methods, or Playwright's auto-waiting expectations. Never `waitForTimeout` to
"let realtime settle": it is slow when it works and flaky when it does not, and it hides the ordering bug you
were trying to catch. If you need a new condition, add a `waitFor*` method to the page object so the next
journey gets it too.

## Keep the stack honest

Do not weaken production behaviour to make a journey pass. Authentication, authorization, CSRF and Origin
checks, protocol and capability gates, and privacy projections are the things this suite exists to exercise. If
a test needs a capability enabled, enable it the way the runner does — through configuration — rather than by
editing the product path.

The fixture's one sanctioned extension is an *additional* semantic template. Extend; never replace.

## Before you call it done

- The journey fails when you break the product. Try it: a test that passes against a deliberately broken build
  is not testing anything.
- Every participant's context is closed in a `finally`.
- No `waitForTimeout`, no relaxed assertion, no added retry introduced to get it green.
- New interaction logic lives in the page object, not inline in the spec.
- You ran the focused spec and then the full suite, and you report the exact command and HEAD.
