# Page objects

Two page objects cover this suite's flows, and a third is an instrumentation probe. Between them they already
implement nearly every Hub flow, so the first move when writing a journey is to find the method rather than write
the interaction. Sizes below were counted on 2026-11-27 and grow with every wave; search the file rather than
trusting the catalogue to be complete.

| Object | File | Size |
|---|---|---|
| `HubCampaignPage` | `test/e2e/pages/HubCampaignPage.ts` | ~4,800 lines, ~230 public methods |
| `HubCharacterSheetPartyInventoryPage` | `test/e2e/pages/HubCharacterSheetPartyInventoryPage.ts` | ~530 lines, ~20 methods |
| `HubSheetChurnProbe` (+ `classifyHubRead`, `HUB_SHEET_CHURN_READ_KINDS`) | `test/e2e/pages/HubSheetChurnProbe.ts` | ~330 lines, request/render instrumentation |

The first two wrap a single Playwright `Page`, so construct one per participant context. The inventory page object
composes the campaign one and exposes it as `.hub`, which is why specs read
`player.hub.signInSynthetic(...)` — you get both surfaces from one construction.

```ts
const dm = new HubCharacterSheetPartyInventoryPage(await dmContext.newPage());
await dm.hub.signInSynthetic({providerSubject: "dm", displayName: "DM", secret});
```

The naming convention is worth knowing before you search: `get*` returns data, `goto*` navigates, `wait*` blocks
until a condition holds, `expect*` asserts, and `*ViaApi` performs a setup action over HTTP instead of through
the UI. Prefer `*ViaApi` for arranging the world and UI methods for the behaviour under test.

## HubCampaignPage by concern

This is a catalogue, not an API contract — read the signature in the file before use, because several methods
take option objects and return values you will want.

**Session and identity**
`signInSynthetic` · `signInSyntheticOAuthProvider` · `getSession` · `revokeOtherSession` · `requestDeletion` ·
`cancelDeletion` · `signOutAndExpectLocalCharacter` · `signOutCapturingSelectionAtRequest` ·
`holdAccountSessionRendering` · `expectAccountActionsInitializing` · `expectAccountActionsReady` ·
`expectAccountInitializationError`

**Provider-label consent (ADR 0022)**
`openPeopleAndInvitations` · `setOwnProviderLabelConsent` · `expectOwnProviderLabelConsent` ·
`expectMemberProviderLabels` · `expectProviderLabelsConcealedAndRefetched` · `holdMemberProjectionResponses` ·
`holdNextMemberProjectionResponse` · `observeProviderLabelDisclosureInsertions` ·
`getMemberProjectionForProtocol` · `getMemberProjectionApplicationGeneration` ·
`waitForMemberProjectionApplicationAfter`

**Campaigns, invites, membership**
`createCampaign` · `gotoCampaign` · `gotoHub` · `createInvite` · `createInviteViaApi` · `redeemInvite` ·
`redeemInviteTokenViaApi` · `getMembers` · `changeMemberRoleViaApi` · `changeMemberRoleFromUi` ·
`expectCampaignRole` · `removeMember` · `archiveCampaign`

**Characters**
`createCharacter` · `createNearLimitCharacter` · `getCharacter` · `openCharacterSheet` ·
`cloneCharacterViaApi` · `moveCharacterViaApi` · `archiveCharacterViaApi` · `deleteCharacterViaApi` ·
`acquireCharacterLease` · `releaseCharacterLease` · `prepareCharacterMove` ·
`attemptPreparedCharacterMoveExpectingLeaseRefusal` · `completePreparedCharacterMove` · `replayCharacterMove` ·
`expectDirectCharacterAdmissionRejected` · `expectStaleCharacterUrlCanonicalized` ·
`openCharacterSheetFromCampaign` · `selectCharacterOnSheet` · `expectSheetMembershipRole` ·
`expectCharacterSheetHp`

**Create in campaign and bring an existing character (GD-FIND-004/015)**
`createCharacterInCampaign` · `expectCampaignCharacterListed` · `getCampaignCreateLocalBackups` ·
`openBringExistingCharacter` · `openLocalCharacterCopyPicker` · `openLocalEntryAction` ·
`expectLocalCharacterCopyPreflightBlocked` · `expectCharacterCreateRejectedByContentPolicy` ·
`expectLocalCharacterCopyRejectedToCampaignContent`

**Local ↔ campaign boundary**
`copyLocalCharacterFromSheet` · `cloneCharacterFromSheet` · `attachDetachedCharacterFromSheet` ·
`expectDetachedCharacterInHub` · `seedLocalCharacterForCampaignImport` ·
`expectLocalCharacterCopyRejectedByContentPolicy` · `expectCurrentRulesVersionUsedForImportAndAward`

**Sharing and projections**
`getProjectionPolicy` · `setProjectionPolicy` · `setProjectionPolicyRaw` · `changeSharingPresetAndSave` ·
`replaceSharedFieldAndSave` · `expectSharingControls` · `expectSavedSharingPreview` · `expectSharedProfile` ·
`getCharacterProjection` · `expectSharingInitiallyCollapsed` · `openSharingField` ·
`expectSharingDraftSurvivesDisclosures` · `waitForSharingReady`

**Realtime and peer targeting**
`waitForCharacterRealtimeLive` · `waitForPeerTargetingReady` · `expectPeerTargetingUnavailable` ·
`castSpellAtPeerTarget` · `resolveIncomingPeerSpell` · `expectOutgoingPeerSpellStatus` ·
`cancelOutgoingPeerSpell` · `createPeerEffect` · `expectLiveCharacterUpdateAndRoll` ·
`expectLiveAwardArrival` · `expectLiveXpAwardArrival` · `expectActivitySurvivesRefresh` ·
`expectProtocolUpgradeRecovery` · `castSpellDuringTargetingRevalidation` · `routeCampaignRealtime` ·
`expectCampaignRealtimeLive` · `expectCampaignRealtimeReconnectingOnline` · `expectBrowserOnline`

**Multi-target and production healing (ADR 0020)**
`enableReviewedMultiTargetFixture` · `prepareReviewedMultiTargetSpellFixture` ·
`refreshProductionMultiTargetCapability` · `castReviewedMultiTargetFixture` · `castProductionMassHealingWord` ·
`saveOrdinaryLayOnHandsAcquisition` · `useProductionLayOnHands` · `expectHealingTableBoundary` ·
`getMultiTargetRefs` · `getMultiTargetDetail` · `getMultiTargetInbox` · `resolveMultiTargetInvitation` ·
`finalizeMultiTargetSubset` · `refreshMultiTargetRequests`

**DM authority**
`grantXp` · `grantXpViaApi` · `awardCatalogItems` · `awardStashItems` · `applyDamage` · `spendSpellSlot` ·
`expectInsufficientSpellSlotSpend` · `expectCampaignCharacterHp` · `expectCampaignDmScreenDenied` ·
`expectCampaignPartyTrackerProjection` · `expectCampaignPartyTrackerHp` · `applyCondition` · `removeCondition`
(conditions, including source-qualified disease markers)

**Inventory, stash, transfers**
`reserveItemAndCurrencyToParty` · `submitAuthoritativeItemTransfer` · `acceptFirstPendingTransfer` ·
`expectTransferItemAvailable` · `getPartyInventory` · `expectInsufficientTransferFeedback` ·
`reserveRepeatedItemTransfersAfterRefreshRetry` · `expectTransferRefreshRecoveryAcrossAuthorizationFence` ·
`resolveFirstPendingTransferAfterCommittedRefreshFailure` · `resolveFirstPendingTransferAfterLostResponse` ·
`reserveGoldConcurrently` · `moveCharacterItemToPartyViaApi` · `approveStashRequestAndExpectCompetingRequestCleared`

**Inventory workspace (Wave B1/B2)**
`openInventoryWorkspaceSheet` · `expectInventoryWorkspace` · `moveInventoryWorkspaceItem` ·
`expectInventoryWorkspaceDraftSurvives` · `approveInventoryWorkspaceRequest` ·
`watchInventoryWorkspaceCharacterReads` · `expectInventoryWorkspaceAccessLoss` ·
`expectInventoryWorkspaceInitialReadRetry`

**Roll history**
`openRollHistory` · `rollInitiativeForHistory` · `rollInitiativeWithUnconfirmedHistory` ·
`rollInitiativeOfflineForHistory` · `reconnectRollHistory` · `retryRollHistoryByKeyboard` ·
`expectRetainedRollCount` · `expectPersonalRollHistoryDenied` · `watchRollHistoryTraffic` ·
`expectRollHistoryResponsive` · `captureRollHistoryReview` · `switchCharacterAndExpectRollVisibility` ·
`rollInitiativeAndExpectVisibility`

**Conflicts, offline, recovery**
`editCharacterHpAndRollInitiative` · `editCharacterHpWhileOffline` · `editCharacterHpAndResolveDeviceConflict` ·
`reconnectAndResolveCharacterConflict` · `startDeferredCharacterConflictSave` ·
`releaseDeferredCharacterConflictSave` · `startDeferredDmWorkspaceConflictSave` ·
`releaseDeferredDmWorkspaceConflictSave` · `suspendForBfcache` · `resumeFromBfcache`

**Access loss and concealment**
`expectSessionRevokedWhileOpen` · `expectMembershipRevokedWhileOpen` · `expectPrivateCharacterConcealed` ·
`expectPrivateCharacterOpen` · `expectPrivateDmWorkspaceConcealed` · `revalidatePrivateSurfaceCampaignAccess`

**Campaign context across the ordinary site**
`getCampaignContext` · `getActiveContextState` · `getActiveCampaignRecord` · `waitForActiveCampaign` ·
`waitForSelectedCampaign` · `waitForClearedSelection` · `selectCampaignContext` · `selectLocalCampaignContext` ·
`clearActiveCampaignStorage` · `expectCampaignSwitcher` · `expectCampaignSwitcherResponsive` ·
`gotoOrdinaryPageWithCampaignContext` · `openBareCharacterSheetDefault` · `openLocalCharacterSheet` ·
`openBareDmScreenDefault` · `openLocalDmScreen` · `getSheetCampaignId` · `getCampaignSettingsOverlay`

**Rules and content policy**
`publishCampaignRuleViaApi` · `publishDefaultCampaignRulesViaApi` · `publishContentPolicyViaApi` ·
`activateRulesPolicyVersionViaApi` · `expectRulesPolicySelectionJourney` · `expectLiveCampaignPolicySummary` ·
`expectReadOnlyCampaignPolicySummary`

**Campaign content and homebrew (GD-FIND-011)**
`openCampaignContent` · `expectCampaignContentBrew` · `expectCampaignContentReadOnly` · `uploadCampaignBrewFile` ·
`activateCampaignBrewVersion` · `removeCampaignHomebrew` · `seedBrowserHomebrew` · `getBrowserHomebrew` ·
`publishBrowserHomebrew`

**Page quality and budgets**
`expectLightweightSignedOutBoot` · `expectLightweightCampaignBoot` · `expectAccessibleResponsiveHub` ·
`expectAccessibleResponsiveCampaign` · `expectRoleAdaptiveCampaignOverview` · `expectCampaignPrimaryAction` ·
`expectOfflineReconnectPosture` · `expectOrdinaryReadLatency` · `expectReleaseAssets`

**Introspection**
`getEvents` · `getCampaignSnapshot` · `waitForOutboxDrain` · `logRolls`

## HubCharacterSheetPartyInventoryPage

Focused on the Character Sheet's party-inventory surface, and the place to look for stash interactions from a
player's point of view:

`openOwnedCharacter` · `openOwnedCharacterWithRetry` · `openInventoryTab` · `shareCharacterItem` ·
`takeStashItem` · `requestStashItem` · `expectStashQuantity` · `expectStashEmpty` ·
`expectCharacterQuantity` · `expectPrivacySafe` · `expectLocalCharacterHasNoHubInventory` ·
`expectReconnectRefresh` · `focusInventorySearch` · `expectInventorySearchStillFocused` ·
`expectAccessibleResponsiveNightMode` · `expectShareOpensVisibleComposer` · `expectIncomingTransfer` ·
`resolveIncomingTransfer` · `requestStashItemDuringProjectionRevalidation` · `expectRefreshAfterAuthorityReturn`

Anything else — campaigns, invites, transfers, projections — is reached through `.hub`.

`expectLocalCharacterHasNoHubInventory` is a good example of the assertion style this suite rewards: it watches
network requests and proves the local sheet never calls party-inventory, transfer, or snapshot endpoints at all.
Proving an absence of behaviour is often stronger than proving a rendered result.

## HubSheetChurnProbe

An instrumentation probe for refresh-churn journeys (`sheet-refresh-churn.spec.ts`), not a flow wrapper.
Construct it on a participant's `Page` before navigation: it counts authorization-scoped reads by kind
(`classifyHubRead` maps a path to one of `HUB_SHEET_CHURN_READ_KINDS`), character PATCHes and resync frames,
and records Sheet render sources. Use `mark` / `countsSince` / `pathsSince` / `waitForQuiet` /
`waitForResyncTicks` to prove that idle resync ticks cause no redundant reads, writes or re-renders, and
`beginInteraction` / `beginPeerTargetSelection` / `captureInteractionState` to prove that a refresh does not
disturb an in-progress edit or picker. It asserts absence of work, which is the point.

## Extending them

When a flow genuinely does not exist, add a method rather than inlining selectors in the spec. Keep waiting
logic inside the page object so every future journey inherits it, name it with the existing `get`/`goto`/`wait`/
`expect`/`ViaApi` convention, and prefer a narrow method over a general one with many flags.

If you change a method that specs already use, run the whole Hub suite rather than only your new journey — these
objects are shared, and `waitFor*` timing changes in particular tend to surface somewhere else.
