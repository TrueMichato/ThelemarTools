import {jest} from "@jest/globals";
import "./setup.js";
import {CharacterSheetPeerTargeting} from "../../../js/charactersheet/charactersheet-peer-targeting.js";

const CAPABILITY = Object.freeze({
	enabled: true,
	contractVersion: 1,
	protocolVersion: 4,
	operationVersion: 1,
	resourceKinds: ["spell_slot"],
	templateRegistryVersion: "peer-effects-v1",
});

const makeProjectionResponse = () => ({
	projections: [
		{
			kind: "owner_truth",
			character: {id: "source-character", data: {name: "Aster", hp: {current: 2, max: 9}, spellSlots: {1: {current: 1}}}},
		},
		{
			kind: "peer_profile",
			id: "target-character",
			data: {identity: {name: "Bram"}, hp: {current: 1, max: 99}, ac: {value: 25}},
		},
		{
			kind: "peer_profile",
			id: "hidden-character",
			data: {identity: null, hp: {current: 0, max: 1}},
		},
	],
	roster: [
		{characterId: "source-character", targetRef: "opaque-self"},
		{characterId: "target-character", targetRef: "opaque-target"},
	],
});

const makeDeferred = () => {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return {promise, resolve, reject};
};

const pFlush = () => new Promise(resolve => setImmediate(resolve));

describe("Character Sheet peer targeting", () => {
	let root;
	let api;
	let listeners;
	let fnPickTarget;
	let onAuthoritativeApproval;
	let controller;
	let capability;
	let characterId;
	let isOwner;
	let rulesVersionId;
	let refreshCampaignContext;

	beforeEach(() => {
		root = globalThis.e_({tag: "div"});
		listeners = new Map();
		globalThis.window = {
			addEventListener: jest.fn((type, listener) => listeners.set(`window:${type}`, listener)),
			removeEventListener: jest.fn(),
		};
		globalThis.document = {
			visibilityState: "visible",
			addEventListener: jest.fn((type, listener) => listeners.set(`document:${type}`, listener)),
			removeEventListener: jest.fn(),
		};
		api = {
			pListCampaignCharacterProjections: jest.fn(async () => makeProjectionResponse()),
			pCreatePeerAction: jest.fn(async () => ({
				operation: {operationId: "operation-1", status: "proposed", expiresAt: "2026-01-02T00:00:00.000Z"},
			})),
			pListCharacterOutgoingActions: jest.fn(async () => []),
			pResolveStructuredAction: jest.fn(),
		};
		capability = {...CAPABILITY, resourceKinds: [...CAPABILITY.resourceKinds]};
		characterId = "source-character";
		isOwner = true;
		rulesVersionId = "rules-version-1";
		refreshCampaignContext = jest.fn(async () => true);
		fnPickTarget = jest.fn(async ({targets}) => ({kind: "target", targetRef: targets.find(target => !target.isSelf).targetRef}));
		onAuthoritativeApproval = jest.fn(async () => true);
		controller = new CharacterSheetPeerTargeting({
			campaignId: "campaign-1",
			api,
			root,
			fnGetCharacterId: () => characterId,
			fnIsOwner: () => isOwner,
			fnGetRulesVersionId: () => rulesVersionId,
			fnGetCapability: () => capability,
			fnRefreshCampaignContext: refreshCampaignContext,
			fnCreateId: () => "command-1",
			fnPickTarget,
			fnOnAuthoritativeApplied: onAuthoritativeApproval,
		});
		expect(controller.init()).toBe(true);
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
	});

	it("proposes heal-only XPHB Lay on Hands through the singular controller without supplying a resource ID", async () => {
		capability.resourceKinds.push("feature_use");
		const feature = {name: "Lay on Hands", source: "XPHB", className: "Paladin", classSource: "XPHB", level: 1};
		expect(await controller.pMaybeProposeHealingFeature({feature, amount: 4})).toEqual({handled: true, proposed: true});
		expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({
			sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
			effectTemplateId: "ability.lay-on-hands.heal",
			choice: {amount: 4},
			targetRef: "opaque-target",
		}));
		expect(api.pCreatePeerAction.mock.calls[0][0]).not.toHaveProperty("resourceId");
		expect(fnPickTarget.mock.calls[0][0].tableRules).toContain("Poison, disease and condition removal are not supported");
	});

	it("retains exact Lay on Hands amount/target/command for a lost-create retry", async () => {
		capability.resourceKinds.push("feature_use");
		api.pCreatePeerAction.mockRejectedValueOnce(Object.assign(new Error("lost"), {code: "NETWORK_UNAVAILABLE"}));
		const feature = {name: "Lay on Hands", source: "XPHB", className: "Paladin", classSource: "XPHB", level: 1};
		expect(await controller.pMaybeProposeHealingFeature({feature, amount: 4})).toEqual({handled: true, proposed: false});
		const draft = [...controller._drafts.values()][0];
		expect(await controller._pSubmitDraft(draft)).toBe(true);
		expect(api.pCreatePeerAction.mock.calls[1][0]).toBe(api.pCreatePeerAction.mock.calls[0][0]);
	});

	it("keeps Lay on Hands explicit-local and manual-self choices, and fences local fallback during authority recovery", async () => {
		capability.resourceKinds.push("feature_use");
		const feature = {name: "Lay on Hands", source: "XPHB", className: "Paladin", classSource: "XPHB", level: 1};
		fnPickTarget.mockResolvedValueOnce({kind: "local"});
		expect(await controller.pMaybeProposeHealingFeature({feature, amount: 4})).toEqual({handled: false, local: true});
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();
		fnPickTarget.mockResolvedValueOnce({kind: "target", targetRef: "opaque-self"});
		expect(await controller.pMaybeProposeHealingFeature({feature, amount: 4})).toEqual({handled: true, proposed: true});
		expect(api.pCreatePeerAction.mock.calls[0][0].targetRef).toBe("opaque-self");
		expect(controller._outgoing.get("operation-1").status).toBe("proposed");
		controller.suspend();
		capability = null;
		expect(await controller.pMaybeProposeHealingFeature({feature, amount: 4})).toEqual({handled: true, proposed: false});
		expect(api.pCreatePeerAction).toHaveBeenCalledTimes(1);
	});

	it.each([
		["PHB", "phb-2014-v1"],
		["XPHB", "xphb-2024-v1"],
	])("fails closed for %s Cure Wounds without the exact cost-bearing capability tuple", async (source, version) => {
		capability.protocolVersion = 3;
		controller.deactivate();

		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(false);
		expect(controller.isSupportedSpellCast({
			spell: {name: "Cure Wounds", source, level: 1},
			selectedSlot: {level: 1},
		})).toBe(false);
		expect(await controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source, level: 1},
			selectedSlot: {level: 1},
		})).toEqual({handled: false});
		expect(fnPickTarget).not.toHaveBeenCalled();
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();

		capability.protocolVersion = 4;
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		expect(controller.isSupportedSpellCast({
			spell: {name: "Cure Wounds", source, level: 1},
			selectedSlot: {level: 1},
		})).toBe(true);
		await pFlush();
		await controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source, level: 1},
			selectedSlot: {level: 1},
		});
		expect(fnPickTarget).toHaveBeenCalledTimes(1);
		expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({
			sourceEntity: {
				type: "spell",
				uid: `cure wounds|${source.toLowerCase()}`,
				version,
			},
		}));
	});

	it("creates a source-derived Cure Wounds proposal without exposing target state", async () => {
		await pFlush();
		const result = await controller.pMaybeProposeSpell({
			spell: {id: "spell-1", name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 3, current: 1},
		});

		expect(result).toEqual({handled: true, proposed: true});
		expect(fnPickTarget).toHaveBeenCalledTimes(1);
		const [{targets}] = fnPickTarget.mock.calls[0];
		expect(targets).toEqual([
			{characterId: "source-character", name: "Aster", targetRef: "opaque-self", isSelf: true},
			{characterId: "target-character", name: "Bram", targetRef: "opaque-target", isSelf: false},
		]);
		expect(JSON.stringify(targets)).not.toContain("\"hp\"");
		expect(JSON.stringify(targets)).not.toContain("\"ac\"");
		expect(JSON.stringify(targets)).not.toContain("hidden-character");
		expect(api.pCreatePeerAction).toHaveBeenCalledWith({
			campaignId: "campaign-1",
			contractVersion: 1,
			sourceCharacterId: "source-character",
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 3},
			targetRef: "opaque-target",
			rulesVersionId: "rules-version-1",
			idempotencyKey: "command-1",
		});
		expect([...controller._outgoing.values()][0]).toMatchObject({
			actionId: "operation-1",
			status: "proposed",
			sourceCostState: "pending",
			canCancel: true,
		});
	});

	it.each(["PHB", "XPHB"])("routes %s Healing Word through singular consent and preserves exact reconnect retry", async source => {
		await pFlush();
		api.pCreatePeerAction.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));
		const spell = {name: "Healing Word", source, level: 1};
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot: {level: 3}})).toEqual({handled: true, proposed: false});
		const [draft] = [...controller._drafts.values()];
		expect(draft.request).toMatchObject({
			sourceEntity: {type: "spell", uid: `healing word|${source.toLowerCase()}`, version: source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1"},
			effectTemplateId: "spell.healing-word.heal",
			choice: {castLevel: 3},
			targetRef: "opaque-target",
		});
		expect(draft.request).not.toHaveProperty("targetRefs");
		expect(await controller._pSubmitDraft(draft)).toBe(true);
		expect(api.pCreatePeerAction.mock.calls[0][0]).toBe(api.pCreatePeerAction.mock.calls[1][0]);
		expect(JSON.stringify(fnPickTarget.mock.calls[0][0].targets)).not.toContain("hp");
	});

	it.each(["PHB", "XPHB"])("explains an unprepared %s cleric Healing Word before picking or sending a campaign target", async source => {
		await pFlush();
		controller._fnGetSpellcastingClasses = () => [{name: "Cleric", source, level: 3}];
		const spell = {name: "Healing Word", source, level: 1, prepared: false, sourceClass: "Cleric"};
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot: {level: 1}})).toEqual({handled: true, proposed: false});
		expect(fnPickTarget).not.toHaveBeenCalled();
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();
		expect(controller._loadError).toMatch(/^Healing Word is not prepared.*No spell slot has been spent\.$/);
		expect(await controller.pMaybeProposeSpell({spell: {...spell, prepared: true}, selectedSlot: {level: 1}})).toEqual({handled: true, proposed: true});
	});

	it.each(["PHB", "XPHB"])("keeps %s Healing Word self manual, local opt-out and modified casts local", async source => {
		await pFlush();
		const spell = {name: "Healing Word", source, level: 1};
		const options = {spell, selectedSlot: {level: 1}};
		for (const unsupported of [
			{...options, hasMetamagic: true},
			{...options, hasVariantComponent: true},
			{...options, selectedSlot: {level: 1, isPact: true}},
			{...options, selectedSlot: {level: 1, isWizardCapstone: true}},
			{...options, selectedSlot: {level: 1, isNoSlotResource: true}},
		]) expect(await controller.pMaybeProposeSpell(unsupported)).toEqual({handled: false});
		fnPickTarget.mockResolvedValueOnce({kind: "local"});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: false});
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();
		fnPickTarget.mockResolvedValueOnce({kind: "target", targetRef: "opaque-self"});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: true});
		expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({targetRef: "opaque-self"}));
		expect(api.pResolveStructuredAction).not.toHaveBeenCalled();
	});

	it.each([
		["PHB", /does NOT end blindness, deafness or diseases/],
		["XPHB", /does NOT end the Blinded, Deafened or Poisoned conditions/],
	])("proposes %s Heal as a singular HP-only request whose unapplied condition endings are labelled", async (source, unapplied) => {
		await pFlush();
		const fnPickCondition = jest.fn();
		controller._fnPickCondition = fnPickCondition;
		const options = {spell: {name: "Heal", source, level: 6}, selectedSlot: {level: 7}};
		expect(controller.isSupportedSpellCast(options)).toBe(true);
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: true});
		expect(fnPickCondition).not.toHaveBeenCalled();
		expect(fnPickTarget.mock.calls[0][0].tableRules).toMatch(unapplied);
		expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({
			sourceEntity: {type: "spell", uid: `heal|${source.toLowerCase()}`, version: source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1"},
			effectTemplateId: "spell.heal.heal",
			choice: {castLevel: 7},
			targetRef: "opaque-target",
		}));
		for (const unsupported of [
			{...options, selectedSlot: {level: 5}},
			{...options, selectedSlot: {level: 7, isPact: true}},
			{...options, selectedSlot: {level: 9, isWizardCapstone: true}},
			{...options, selectedSlot: {level: 7, isNoSlotResource: true}},
			{...options, hasMetamagic: true},
			{...options, hasVariantComponent: true},
		]) expect(await controller.pMaybeProposeSpell(unsupported)).toEqual({handled: false});
		expect(api.pCreatePeerAction).toHaveBeenCalledTimes(1);
	});

	it.each([
		["Lesser Restoration", "PHB", 2, ["Blinded", "Deafened", "Paralyzed", "Poisoned"], ["End one disease"], "Poisoned", "spell.lesser-restoration.end-poisoned"],
		["Lesser Restoration", "XPHB", 2, ["Blinded", "Deafened", "Paralyzed", "Poisoned"], [], "Paralyzed", "spell.lesser-restoration.end-paralyzed"],
		["Greater Restoration", "PHB", 5, ["Charmed", "Petrified"], expect.arrayContaining([expect.stringMatching(/exhaustion/i), expect.stringMatching(/curse/i)]), "Petrified", "spell.greater-restoration.end-petrified"],
		["Greater Restoration", "XPHB", 5, ["Charmed", "Petrified"], expect.arrayContaining([expect.stringMatching(/hit point maximum/i)]), "Charmed", "spell.greater-restoration.end-charmed"],
	])("asks which condition %s %s ends, sends only that condition's template, and lists unsupported options as text", async (name, source, level, conditionOptions, unsupportedOptions, condition, effectTemplateId) => {
		await pFlush();
		const fnPickCondition = jest.fn(async () => ({kind: "condition", condition}));
		controller._fnPickCondition = fnPickCondition;
		const spell = {name, source, level};
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot: {level: level + 1}})).toEqual({handled: true, proposed: true});
		expect(fnPickCondition).toHaveBeenCalledTimes(1);
		expect(fnPickCondition.mock.calls[0][0].descriptor).toMatchObject({requiresCondition: true, conditionOptions, unsupportedOptions});
		expect(fnPickCondition.mock.calls[0][0].descriptor).not.toHaveProperty("condition");
		expect(fnPickTarget.mock.calls[0][0].tableRules).toMatch(/removes the chosen condition as stored on the target's sheet/);
		expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({
			sourceEntity: {type: "spell", uid: `${name}|${source}`.toLowerCase(), version: source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1"},
			effectTemplateId,
			choice: {castLevel: level + 1},
			targetRef: "opaque-target",
		}));
		expect(api.pCreatePeerAction.mock.calls[0][0].choice).not.toHaveProperty("condition");
		expect([...controller._drafts.keys()].every(key => key.endsWith(`|${condition}`))).toBe(true);
	});

	it("never resubmits a lost Restoration draft for a different condition on the same target", async () => {
		await pFlush();
		api.pCreatePeerAction.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));
		controller._fnPickCondition = jest.fn()
			.mockResolvedValueOnce({kind: "condition", condition: "Poisoned"})
			.mockResolvedValueOnce({kind: "condition", condition: "Blinded"});
		const options = {spell: {name: "Lesser Restoration", source: "XPHB", level: 2}, selectedSlot: {level: 2}};
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: false});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: true});
		expect(api.pCreatePeerAction.mock.calls.map(([request]) => request.effectTemplateId)).toEqual([
			"spell.lesser-restoration.end-poisoned",
			"spell.lesser-restoration.end-blinded",
		]);
	});

	it("keeps a Restoration local or unsent for the condition picker's local, cancel and unsupported answers", async () => {
		await pFlush();
		const spell = {name: "Lesser Restoration", source: "PHB", level: 2};
		const options = {spell, selectedSlot: {level: 2}};
		controller._fnPickCondition = jest.fn()
			.mockResolvedValueOnce({kind: "local"})
			.mockResolvedValueOnce({kind: "cancel"})
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({kind: "condition", condition: "Disease"})
			.mockResolvedValueOnce({kind: "condition", condition: "Charmed"});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: false});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: false});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: false});
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: false});
		expect(controller._loadError).toMatch(/cannot end that option through the campaign/);
		expect(await controller.pMaybeProposeSpell(options)).toEqual({handled: true, proposed: false});
		expect(fnPickTarget).not.toHaveBeenCalled();
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();
		expect(await controller.pMaybeProposeSpell({...options, hasMetamagic: true})).toEqual({handled: false});
		expect(controller._fnPickCondition).toHaveBeenCalledTimes(5);
	});

	it("settles an awaited target picker when character-scope teardown wins modal creation", async () => {
		const pGetShowOriginal = globalThis.CharacterSheetModal.pGetShow;
		let modalOptions;
		let resolveModal;
		globalThis.CharacterSheetModal.pGetShow = jest.fn(options => {
			modalOptions = options;
			return new Promise(resolve => { resolveModal = resolve; });
		});

		try {
			const pending = controller._pPickTarget({
				spell: {name: "Cure Wounds"},
				slotLevel: 1,
				targets: [{name: "Bram", targetRef: "opaque-target", isSelf: false}],
			});
			await Promise.resolve();
			modalOptions.cbCharacterScopeTeardown();

			await expect(pending).resolves.toEqual({kind: "cancel"});

			resolveModal({
				eleModalInner: globalThis.e_({tag: "div"}),
				doClose: jest.fn(),
			});
			await pFlush();
		} finally {
			globalThis.CharacterSheetModal.pGetShow = pGetShowOriginal;
		}
	});

	it("routes self-target through the same approval proposal", async () => {
		await pFlush();
		fnPickTarget.mockImplementationOnce(async ({targets}) => ({
			kind: "target",
			targetRef: targets.find(target => target.isSelf).targetRef,
		}));
		await controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source: "XPHB", level: 1},
			selectedSlot: {level: 1},
		});

		expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({
			sourceEntity: {type: "spell", uid: "cure wounds|xphb", version: "xphb-2024-v1"},
			targetRef: "opaque-self",
		}));
	});

	it("leaves local and modified spell casts on the existing path", async () => {
		await pFlush();
		const spell = {name: "Cure Wounds", source: "PHB", level: 1};
		const selectedSlot = {level: 1};
		expect(await controller.pMaybeProposeSpell({spell: {...spell, name: "Healing Spirit"}, selectedSlot})).toEqual({handled: false});
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot, hasMetamagic: true})).toEqual({handled: false});
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot, hasVariantComponent: true})).toEqual({handled: false});
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot: {...selectedSlot, isPact: true}})).toEqual({handled: false});

		fnPickTarget.mockResolvedValueOnce({kind: "local"});
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot})).toEqual({handled: false});
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();
	});

	it("retries a proposal with the same command id after a retryable failure", async () => {
		await pFlush();
		api.pCreatePeerAction
			.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}))
			.mockResolvedValueOnce({operation: {operationId: "operation-1", status: "proposed"}});
		const spell = {name: "Cure Wounds", source: "PHB", level: 1};
		const selectedSlot = {level: 1};
		expect(await controller.pMaybeProposeSpell({spell, selectedSlot})).toEqual({handled: true, proposed: false});
		const [draft] = [...controller._drafts.values()];
		expect(draft.error).toContain("offline");

		expect(await controller._pSubmitDraft(draft)).toBe(true);
		expect(api.pCreatePeerAction.mock.calls.map(([request]) => request.idempotencyKey)).toEqual(["command-1", "command-1"]);
	});

	it("replays the exact frozen lost-response proposal after reconnect and a rules change", async () => {
		await pFlush();
		const commandIds = ["command-1", "command-2"];
		controller._fnCreateId = jest.fn(() => commandIds.shift());
		const proposal = makeDeferred();
		api.pCreatePeerAction
			.mockImplementationOnce(() => proposal.promise)
			.mockResolvedValueOnce({operation: {operationId: "operation-1", status: "proposed"}});
		const request = {
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		};

		const first = controller.pMaybeProposeSpell(request);
		await pFlush();
		controller.onConnectionState({state: "reconnecting", attempt: 1});

		expect(controller._isSuspended).toBe(true);
		expect([...controller._drafts.values()]).toEqual([
			expect.objectContaining({commandId: "command-1", isSubmitting: true}),
		]);
		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		expect(fnPickTarget).toHaveBeenCalledTimes(1);
		expect(api.pCreatePeerAction).toHaveBeenCalledTimes(1);

		proposal.reject(Object.assign(new Error("response lost"), {code: "NETWORK_UNAVAILABLE"}));
		await expect(first).resolves.toEqual({handled: true, proposed: false});
		expect([...controller._drafts.values()]).toEqual([
			expect.objectContaining({commandId: "command-1", isSubmitting: false, errorCode: "NETWORK_UNAVAILABLE"}),
		]);

		const firstRequest = api.pCreatePeerAction.mock.calls[0][0];
		rulesVersionId = "rules-version-2";
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: true});
		const secondRequest = api.pCreatePeerAction.mock.calls[1][0];
		expect(secondRequest).toBe(firstRequest);
		expect(secondRequest).toEqual(expect.objectContaining({
			idempotencyKey: "command-1",
			rulesVersionId: "rules-version-1",
			sourceCharacterId: "source-character",
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			choice: {castLevel: 1},
			targetRef: "opaque-target",
		}));
		expect(Object.isFrozen(secondRequest)).toBe(true);
		expect(Object.isFrozen(secondRequest.sourceEntity)).toBe(true);
		expect(Object.isFrozen(secondRequest.choice)).toBe(true);
		expect(controller._fnCreateId).toHaveBeenCalledTimes(1);
		expect(refreshCampaignContext).not.toHaveBeenCalled();
	});

	it("refreshes outgoing actions and page-owned context before rotating a definitively stale proposal", async () => {
		await pFlush();
		const commandIds = ["command-1", "command-2"];
		controller._fnCreateId = jest.fn(() => commandIds.shift());
		refreshCampaignContext.mockImplementationOnce(async () => {
			controller.suspend();
			rulesVersionId = "rules-version-2";
			controller.activate({characterId: "source-character", membershipRole: "player"});
			return true;
		});
		api.pCreatePeerAction
			.mockRejectedValueOnce(Object.assign(new Error("response lost"), {code: "NETWORK_UNAVAILABLE"}))
			.mockRejectedValueOnce(Object.assign(new Error("rules changed"), {code: "POLICY_VERSION_STALE"}))
			.mockResolvedValueOnce({operation: {operationId: "operation-2", status: "proposed"}});
		const request = {
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		};

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		const frozenRequest = api.pCreatePeerAction.mock.calls[0][0];
		controller.onConnectionState({state: "reconnecting", attempt: 1});
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		await pFlush();

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		expect(api.pCreatePeerAction.mock.calls[1][0]).toBe(frozenRequest);
		expect(api.pListCharacterOutgoingActions).toHaveBeenCalled();
		expect(refreshCampaignContext).toHaveBeenCalledTimes(1);
		expect(controller._drafts.size).toBe(0);

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: true});
		expect(api.pCreatePeerAction.mock.calls[2][0]).toEqual(expect.objectContaining({
			idempotencyKey: "command-2",
			rulesVersionId: "rules-version-2",
		}));
		expect(api.pCreatePeerAction.mock.calls[2][0]).not.toBe(frozenRequest);
	});

	it.each([
		"CAPABILITY_UNAVAILABLE",
		"SOURCE_OR_TARGET_UNAVAILABLE",
	])("rotates a definitively rejected %s proposal only after both authority refreshes", async errorCode => {
		await pFlush();
		const commandIds = ["command-1", "command-2"];
		controller._fnCreateId = jest.fn(() => commandIds.shift());
		refreshCampaignContext.mockImplementationOnce(async () => {
			rulesVersionId = "rules-version-2";
			return true;
		});
		api.pCreatePeerAction
			.mockRejectedValueOnce(Object.assign(new Error("response lost"), {code: "NETWORK_UNAVAILABLE"}))
			.mockRejectedValueOnce(Object.assign(new Error("definitive rejection"), {code: errorCode}))
			.mockResolvedValueOnce({operation: {operationId: "operation-2", status: "proposed"}});
		const request = {
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		};

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		const frozenRequest = api.pCreatePeerAction.mock.calls[0][0];
		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		expect(api.pCreatePeerAction.mock.calls[1][0]).toBe(frozenRequest);
		expect(refreshCampaignContext).toHaveBeenCalledTimes(1);
		expect(controller._drafts.size).toBe(0);

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: true});
		expect(api.pCreatePeerAction.mock.calls[2][0]).toEqual(expect.objectContaining({
			idempotencyKey: "command-2",
			rulesVersionId: "rules-version-2",
		}));
	});

	it("never rotates an idempotency collision as a safely rejected proposal", async () => {
		await pFlush();
		api.pCreatePeerAction.mockRejectedValue(Object.assign(new Error("collision"), {code: "IDEMPOTENCY_KEY_REUSED"}));
		const request = {
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		};

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		const frozenRequest = api.pCreatePeerAction.mock.calls[0][0];
		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});

		expect(api.pCreatePeerAction.mock.calls).toHaveLength(2);
		expect(api.pCreatePeerAction.mock.calls[1][0]).toBe(frozenRequest);
		expect(refreshCampaignContext).not.toHaveBeenCalled();
		const [draft] = [...controller._drafts.values()];
		expect(draft).toMatchObject({commandId: "command-1", errorCode: "IDEMPOTENCY_KEY_REUSED"});
		expect(draft.isAwaitingAuthoritativeReconciliation).toBeUndefined();
	});

	it.each(["outgoing", "context"])("keeps a definitive proposal fail-closed while %s authority recovery fails", async failure => {
		await pFlush();
		const commandIds = ["command-1", "command-2"];
		controller._fnCreateId = jest.fn(() => commandIds.shift());
		if (failure === "context") refreshCampaignContext.mockResolvedValueOnce(false);
		api.pCreatePeerAction
			.mockRejectedValueOnce(Object.assign(new Error("response lost"), {code: "NETWORK_UNAVAILABLE"}))
			.mockRejectedValueOnce(Object.assign(new Error("rules changed"), {code: "POLICY_VERSION_STALE"}));
		const request = {
			spell: {name: "Cure Wounds", source: "XPHB", level: 1},
			selectedSlot: {level: 1},
		};

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		if (failure === "outgoing") {
			api.pListCharacterOutgoingActions.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));
		}

		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		expect([...controller._drafts.values()]).toEqual([
			expect.objectContaining({
				commandId: "command-1",
				isAwaitingAuthoritativeReconciliation: true,
				isSubmitting: false,
			}),
		]);
		const pickCount = fnPickTarget.mock.calls.length;
		expect(await controller.pMaybeProposeSpell(request)).toEqual({handled: true, proposed: false});
		expect(fnPickTarget).toHaveBeenCalledTimes(pickCount);
		expect(api.pCreatePeerAction).toHaveBeenCalledTimes(2);
		expect(refreshCampaignContext).toHaveBeenCalledTimes(failure === "context" ? 1 : 0);

		api.pListCharacterOutgoingActions.mockResolvedValueOnce([]);
		refreshCampaignContext.mockImplementationOnce(async () => {
			rulesVersionId = "rules-version-2";
			return true;
		});
		expect(await controller.pRefresh()).toBe(true);
		expect(controller._drafts.size).toBe(0);
		expect(refreshCampaignContext).toHaveBeenCalledTimes(failure === "context" ? 2 : 1);
	});

	it.each(["spectator", "co_dm"])("discards a suspended proposal when membership changes to %s", async membershipRole => {
		await pFlush();
		const proposal = makeDeferred();
		api.pCreatePeerAction.mockImplementationOnce(() => proposal.promise);
		const pending = controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		});
		await pFlush();

		controller.onConnectionState({state: "reconnecting", attempt: 1});
		expect(controller._drafts.size).toBe(1);
		expect(controller.activate({characterId: "source-character", membershipRole})).toBe(false);
		expect(controller._drafts.size).toBe(0);
		expect(controller._characterId).toBeNull();

		proposal.reject(Object.assign(new Error("role changed"), {code: "FORBIDDEN"}));
		await expect(pending).resolves.toEqual({handled: true, proposed: false});
	});

	it("discards a suspended proposal on a true close", async () => {
		await pFlush();
		const proposal = makeDeferred();
		api.pCreatePeerAction.mockImplementationOnce(() => proposal.promise);
		const pending = controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		});
		await pFlush();

		controller.onConnectionState({state: "reconnecting", attempt: 1});
		expect(controller._drafts.size).toBe(1);
		controller.onConnectionState({state: "closed"});
		expect(controller._drafts.size).toBe(0);
		expect(controller._characterId).toBeNull();

		proposal.reject(Object.assign(new Error("closed"), {code: "NETWORK_UNAVAILABLE"}));
		await expect(pending).resolves.toEqual({handled: true, proposed: false});
		expect(controller._drafts.size).toBe(0);
	});

	it("discards a suspended proposal when refreshed context removes the capability", async () => {
		await pFlush();
		const proposal = makeDeferred();
		api.pCreatePeerAction.mockImplementationOnce(() => proposal.promise);
		const pending = controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source: "XPHB", level: 1},
			selectedSlot: {level: 1},
		});
		await pFlush();

		controller.onConnectionState({state: "reconnecting", attempt: 1});
		expect(controller._drafts.size).toBe(1);
		capability.enabled = false;
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(false);
		expect(controller._drafts.size).toBe(0);
		expect(controller._characterId).toBeNull();

		proposal.reject(Object.assign(new Error("capability removed"), {code: "CAPABILITY_UNAVAILABLE"}));
		await expect(pending).resolves.toEqual({handled: true, proposed: false});
		expect(controller._drafts.size).toBe(0);
	});

	it("keeps duplicate submit gestures single-flight", async () => {
		await pFlush();
		const proposal = makeDeferred();
		api.pCreatePeerAction.mockImplementationOnce(() => proposal.promise);
		const request = {
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		};
		const first = controller.pMaybeProposeSpell(request);
		await pFlush();
		const second = controller.pMaybeProposeSpell(request);
		await expect(second).resolves.toEqual({handled: true, proposed: false});
		expect(api.pCreatePeerAction).toHaveBeenCalledTimes(1);

		proposal.resolve({operation: {operationId: "operation-1", status: "proposed"}});
		await expect(first).resolves.toEqual({handled: true, proposed: true});
	});

	it("discards a proposal response after the open source character changes", async () => {
		await pFlush();
		const proposal = makeDeferred();
		api.pCreatePeerAction.mockImplementationOnce(() => proposal.promise);
		const pending = controller.pMaybeProposeSpell({
			spell: {name: "Cure Wounds", source: "PHB", level: 1},
			selectedSlot: {level: 1},
		});
		await pFlush();

		characterId = "other-source-character";
		controller.activate({characterId, membershipRole: "player"});
		proposal.resolve({operation: {operationId: "stale-operation", status: "proposed"}});

		await expect(pending).resolves.toEqual({handled: true, proposed: false});
		expect(controller._outgoing.has("stale-operation")).toBe(false);
		expect(controller._drafts.size).toBe(0);
	});

	it("cancels without consuming source cost and reuses its command receipt on retry", async () => {
		await pFlush();
		controller._outgoing.set("operation-1", controller._normalizeOutgoing({
			actionId: "operation-1",
			status: "proposed",
			presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
			sourceCostState: "pending",
			canCancel: true,
		}));
		api.pResolveStructuredAction
			.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}))
			.mockResolvedValueOnce({operation: {status: "cancelled"}});

		expect(await controller.pCancel({actionId: "operation-1"})).toBe(false);
		expect(await controller.pCancel({actionId: "operation-1"})).toBe(true);
		expect(api.pResolveStructuredAction.mock.calls.map(([request]) => request.idempotencyKey)).toEqual(["command-1", "command-1"]);
		expect(controller._outgoing.get("operation-1")).toMatchObject({
			status: "cancelled",
			sourceCostState: "not_consumed",
			canCancel: false,
		});
	});

	it("adopts a source leg when cancellation loses the race to acceptance", async () => {
		await pFlush();
		controller._outgoing.set("operation-1", controller._normalizeOutgoing({
			actionId: "operation-1",
			sourceCharacterId: "source-character",
			status: "proposed",
			presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
			sourceCostState: "pending",
			canCancel: true,
		}));
		const sourceCost = {
			version: 1,
			components: [{kind: "spell_slot", pool: "standard", level: 1, amount: 1}],
		};
		api.pResolveStructuredAction.mockResolvedValue({
			operation: {
				operationId: "operation-1",
				status: "applied",
				sourceResult: {
					appliedEventId: "source-event",
					resultingSourceCharacterRevision: 2,
					sourceCost,
				},
			},
			watermarks: [{characterId: "source-character", sequence: 21}],
		});

		expect(await controller.pCancel({actionId: "operation-1"})).toBe(true);
		expect(onAuthoritativeApproval).toHaveBeenCalledWith({
			actionId: "operation-1",
			characterId: "source-character",
			eventId: "source-event",
			leg: "source",
			sequence: 21,
			sourceCost,
			resultingCharacterRevision: 2,
		});
		expect(controller._outgoing.get("operation-1")).toMatchObject({
			status: "applied",
			sourceCostState: "consumed",
			canCancel: false,
		});
	});

	it("adopts the combined operation when self-target cancellation loses to acceptance", async () => {
		await pFlush();
		controller._outgoing.set("operation-self", controller._normalizeOutgoing({
			actionId: "operation-self",
			sourceCharacterId: "source-character",
			status: "proposed",
			presentation: {effectLabel: "Cure Wounds", targetName: "Aster", outcomeLabel: "Healing"},
			sourceCostState: "pending",
			canCancel: true,
		}));
		const sourceCost = {
			version: 1,
			components: [{kind: "spell_slot", pool: "standard", level: 1, amount: 1}],
		};
		const operation = {
			operationId: "operation-self",
			kind: "hp.heal",
			version: 1,
			targetCharacterId: "source-character",
			arguments: {amount: 8},
		};
		api.pResolveStructuredAction.mockResolvedValue({
			operation: {
				operationId: "operation-self",
				status: "applied",
				operation,
				sourceResult: {
					appliedEventId: "combined-event",
					resultingSourceCharacterRevision: 2,
					leg: "combined",
					sourceCost,
				},
			},
			watermarks: [{characterId: "source-character", sequence: 21}],
		});

		expect(await controller.pCancel({actionId: "operation-self"})).toBe(true);
		expect(onAuthoritativeApproval).toHaveBeenCalledWith({
			actionId: "operation-self",
			characterId: "source-character",
			eventId: "combined-event",
			leg: "combined",
			sequence: 21,
			sourceCost,
			operation,
			resultingCharacterRevision: 2,
		});
	});

	it("refetches instead of applying an outgoing list read stale to realtime state", async () => {
		await pFlush();
		const stale = makeDeferred();
		api.pListCharacterOutgoingActions
			.mockImplementationOnce(() => stale.promise)
			.mockResolvedValueOnce([{
				actionId: "operation-new",
				sourceCharacterId: "source-character",
				status: "proposed",
				presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
				sourceCostState: "pending",
				capabilities: {canCancel: true},
			}]);
		const pending = controller.pRefresh();
		controller._outgoing.set("operation-new", controller._normalizeOutgoing({
			actionId: "operation-new",
			sourceCharacterId: "source-character",
			status: "proposed",
			presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
			sourceCostState: "pending",
			canCancel: true,
		}));
		controller.onRealtimeOperation({operationId: "operation-new", status: "proposed"});
		stale.resolve([]);

		await expect(pending).resolves.toBe(false);
		await pFlush();
		expect([...controller._outgoing.keys()]).toEqual(["operation-new"]);
		expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(3);
	});

	it("replaces stale outgoing reads and refreshes terminal realtime states", async () => {
		const stale = makeDeferred();
		api.pListCharacterOutgoingActions
			.mockImplementationOnce(() => stale.promise)
			.mockResolvedValueOnce([{
				actionId: "operation-new",
				status: "proposed",
				presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
				sourceCostState: "pending",
				capabilities: {canCancel: true},
			}]);
		controller.activate({characterId: "source-character", membershipRole: "player"});
		controller.activate({characterId: "source-character", membershipRole: "player"});
		await pFlush();
		stale.resolve([{
			actionId: "operation-stale",
			status: "proposed",
			presentation: {effectLabel: "Stale", targetName: "Hidden", outcomeLabel: "Hidden"},
		}]);
		await pFlush();
		expect([...controller._outgoing.keys()]).toEqual(["operation-new"]);

		const readsBeforeTerminal = api.pListCharacterOutgoingActions.mock.calls.length;
		controller.onRealtimeOperation({operationId: "operation-new", status: "rejected"});
		expect(controller._outgoing.get("operation-new")).toMatchObject({
			status: "rejected",
			sourceCostState: "not_consumed",
			canCancel: false,
		});
		expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(readsBeforeTerminal + 1);
	});

	it("clears targeting state on membership loss and requires authoritative player reactivation", async () => {
		await pFlush();
		controller.onConnectionState({state: "access_lost"});
		expect(controller._characterId).toBeNull();
		expect(controller._outgoing.size).toBe(0);
		expect(root.hidden).toBe(true);

		listeners.get("window:focus")();
		await pFlush();
		const beforeReconnect = api.pListCharacterOutgoingActions.mock.calls.length;
		controller.onConnectionState({state: "live"});
		await pFlush();
		expect(controller._characterId).toBeNull();
		expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(beforeReconnect);

		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		await pFlush();
		expect(controller._characterId).toBe("source-character");
		expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(beforeReconnect + 1);
	});

	it("cannot reactivate after authority changes to DM read-only", async () => {
		await pFlush();
		const readsBeforeAuthorityChange = api.pListCharacterOutgoingActions.mock.calls.length;
		isOwner = false;
		controller.deactivate();

		expect(controller.activate({characterId: "source-character"})).toBe(false);
		controller.onConnectionState({state: "live"});
		await pFlush();

		expect(controller._characterId).toBeNull();
		expect(root.hidden).toBe(true);
		expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(readsBeforeAuthorityChange);
	});
	describe("refresh churn", () => {
		const outgoing = (actionId = "operation-1", status = "proposed") => ({
			actionId,
			sourceCharacterId: "source-character",
			status,
			presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
			sourceCostState: "pending",
			capabilities: {canCancel: true},
		});

		it("does not refetch on focus or tab restoration while live, and never rebuilds identical requests", async () => {
			api.pListCharacterOutgoingActions.mockImplementation(async () => [outgoing()]);
			controller.onConnectionState({state: "live"});
			await pFlush();
			const reads = api.pListCharacterOutgoingActions.mock.calls.length;
			const buildCard = jest.spyOn(controller, "_getActionCard");

			for (let i = 0; i < 5; i++) {
				listeners.get("window:focus")();
				listeners.get("document:visibilitychange")();
				await pFlush();
			}
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(reads);

			for (let i = 0; i < 3; i++) await controller.pRefresh();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(reads + 3);
			expect(buildCard).not.toHaveBeenCalled();

			api.pListCharacterOutgoingActions.mockImplementation(async () => [outgoing("operation-1", "applied")]);
			await controller.pRefresh();
			expect(buildCard).toHaveBeenCalledTimes(1);
		});

		it("returns focus to the same control when a genuine change rebuilds the list", async () => {
			api.pListCharacterOutgoingActions.mockImplementation(async () => [outgoing()]);
			await controller.pRefresh();
			const cancelKeys = root._children.flatMap(card => card._children || []).map(it => it.dataset?.hubPeerFocusKey);
			expect(cancelKeys).toContain("cancel:operation-1");

			const replacementCancel = {focus: jest.fn()};
			globalThis.CSS = {escape: value => value};
			root.querySelector = jest.fn(selector => selector.includes("cancel:operation-1") ? replacementCancel : null);
			document.activeElement = {dataset: {hubPeerFocusKey: "cancel:operation-1"}};
			api.pListCharacterOutgoingActions.mockImplementation(async () => [{
				...outgoing(),
				presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing (awaiting Bram)"},
			}]);
			await controller.pRefresh();
			expect(replacementCancel.focus).toHaveBeenCalledWith({preventScroll: true});
		});

		it("still refetches on focus before realtime is live and after a failed load", async () => {
			await pFlush();
			const reads = api.pListCharacterOutgoingActions.mock.calls.length;
			listeners.get("window:focus")();
			await pFlush();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(reads + 1);

			api.pListCharacterOutgoingActions.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));
			controller.onConnectionState({state: "live"});
			await pFlush();
			listeners.get("document:visibilitychange")();
			await pFlush();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(reads + 3);
		});
	});

	describe("resync tick retries", () => {
		it("retries a failed outgoing-actions load on resync ticks only until it loads", async () => {
			await pFlush();
			controller.onConnectionState({state: "live"});
			await pFlush();
			for (let i = 0; i < 3; i++) controller.onResyncTick?.();
			await pFlush();
			const settled = api.pListCharacterOutgoingActions.mock.calls.length;
			api.pListCharacterOutgoingActions.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));
			await controller.pRefresh();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(settled + 1);

			controller.onResyncTick();
			await pFlush();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(settled + 2);
			for (let i = 0; i < 3; i++) controller.onResyncTick();
			await pFlush();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(settled + 2);
		});

		it("keeps reconciling a definitive proposal on resync ticks until authority recovery succeeds", async () => {
			await pFlush();
			controller.onConnectionState({state: "live"});
			await pFlush();
			const commandIds = ["command-1", "command-2"];
			controller._fnCreateId = jest.fn(() => commandIds.shift());
			api.pCreatePeerAction
				.mockRejectedValueOnce(Object.assign(new Error("response lost"), {code: "NETWORK_UNAVAILABLE"}))
				.mockRejectedValueOnce(Object.assign(new Error("rules changed"), {code: "POLICY_VERSION_STALE"}));
			const request = {spell: {name: "Cure Wounds", source: "XPHB", level: 1}, selectedSlot: {level: 1}};
			await controller.pMaybeProposeSpell(request);
			api.pListCharacterOutgoingActions.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));
			await controller.pMaybeProposeSpell(request);
			expect(controller._hasDraftAwaitingAuthoritativeReconciliation()).toBe(true);

			controller.onResyncTick?.();
			await pFlush();
			await pFlush();
			expect(controller._drafts.size).toBe(0);
			const reads = api.pListCharacterOutgoingActions.mock.calls.length;
			for (let i = 0; i < 3; i++) controller.onResyncTick();
			await pFlush();
			expect(api.pListCharacterOutgoingActions).toHaveBeenCalledTimes(reads);
		});
	});

	describe("peer projection concealment", () => {
		const CURE_WOUNDS = {spell: {id: "spell-1", name: "Cure Wounds", source: "PHB", level: 1}, selectedSlot: {level: 1, current: 1}};

		it("discards a target choice made in a picker opened before a peer's projection changed", async () => {
			await pFlush();
			const picker = makeDeferred();
			fnPickTarget.mockImplementationOnce(() => picker.promise);
			const pending = controller.pMaybeProposeSpell(CURE_WOUNDS);
			await pFlush();
			expect(fnPickTarget).toHaveBeenCalledTimes(1);

			expect(controller.concealProjections()).toBe(true);
			picker.resolve({kind: "target", targetRef: "opaque-target"});
			expect(await pending).toEqual({handled: true, proposed: false});
			expect(api.pCreatePeerAction).not.toHaveBeenCalled();
			// Concealment is not a reconnect: targeting stays available for the next cast.
			expect(controller.isSupportedSpellCast(CURE_WOUNDS)).toBe(true);
		});

		it("closes the open default picker and reloads targets read before the change", async () => {
			await pFlush();
			const cancel = jest.fn();
			controller._cancelTargetPicker = cancel;
			const staleLoad = makeDeferred();
			api.pListCampaignCharacterProjections.mockImplementationOnce(() => staleLoad.promise);
			const pending = controller.pMaybeProposeSpell(CURE_WOUNDS);
			await pFlush();

			controller.concealProjections();
			expect(cancel).toHaveBeenCalledTimes(1);
			const stale = makeProjectionResponse();
			stale.projections[1].data.identity.name = "Hidden Bram";
			staleLoad.resolve(stale);
			expect(await pending).toEqual({handled: true, proposed: true});
			expect(api.pListCampaignCharacterProjections).toHaveBeenCalledTimes(2);
			expect(fnPickTarget.mock.calls[0][0].targets.map(target => target.name)).toEqual(["Aster", "Bram"]);
		});

		it("conceals draft target names without suspending an in-flight submit", async () => {
			await pFlush();
			const create = makeDeferred();
			api.pCreatePeerAction.mockImplementationOnce(() => create.promise);
			const pending = controller.pMaybeProposeSpell(CURE_WOUNDS);
			await pFlush();
			const draft = [...controller._drafts.values()][0];
			expect(draft.target.name).toBe("Bram");

			controller.concealProjections();
			expect(draft.target.name).toBe("Campaign character");
			create.resolve({operation: {operationId: "operation-1", status: "proposed", expiresAt: "2026-01-02T00:00:00.000Z"}});
			expect(await pending).toEqual({handled: true, proposed: true});
			expect(controller._outgoing.get("operation-1").status).toBe("proposed");
		});
	});

	describe("foreign campaign invalidation revalidation", () => {
		const CURE_WOUNDS = {spell: {id: "spell-1", name: "Cure Wounds", source: "PHB", level: 1}, selectedSlot: {level: 1, current: 1}};

		const pOpenPicker = async () => {
			await pFlush();
			const cancel = jest.fn();
			const picker = makeDeferred();
			fnPickTarget.mockImplementationOnce(() => {
				controller._cancelTargetPicker = cancel;
				return picker.promise;
			});
			const pending = controller.pMaybeProposeSpell(CURE_WOUNDS);
			await pFlush();
			expect(fnPickTarget).toHaveBeenCalledTimes(1);
			return {cancel, picker, pending};
		};

		it("keeps the open picker and the player's choice when a peer's write leaves the visible targets unchanged", async () => {
			const {cancel, picker, pending} = await pOpenPicker();
			const reads = api.pListCampaignCharacterProjections.mock.calls.length;

			expect(controller.revalidateProjections()).toBe(true);
			await pFlush();
			expect(api.pListCampaignCharacterProjections).toHaveBeenCalledTimes(reads + 1);
			expect(cancel).not.toHaveBeenCalled();

			picker.resolve({kind: "target", targetRef: "opaque-target"});
			expect(await pending).toEqual({handled: true, proposed: true});
			expect(api.pCreatePeerAction).toHaveBeenCalledWith(expect.objectContaining({targetRef: "opaque-target"}));
		});

		it("keeps the open picker when the authorized re-read only adds a newly visible target", async () => {
			const {cancel, picker, pending} = await pOpenPicker();
			const widened = makeProjectionResponse();
			widened.projections[2].data.identity = {name: "Cass"};
			widened.roster.push({characterId: "hidden-character", targetRef: "opaque-cass"});
			api.pListCampaignCharacterProjections.mockResolvedValueOnce(widened);

			controller.revalidateProjections();
			await pFlush();
			expect(cancel).not.toHaveBeenCalled();
			picker.resolve({kind: "target", targetRef: "opaque-target"});
			expect(await pending).toEqual({handled: true, proposed: true});
		});

		it("closes the open picker when the authorized re-read no longer shows the same targets", async () => {
			const {cancel, picker, pending} = await pOpenPicker();
			const revoked = makeProjectionResponse();
			revoked.projections[1].data.identity = null;
			api.pListCampaignCharacterProjections.mockResolvedValueOnce(revoked);

			controller.revalidateProjections();
			await pFlush();
			expect(cancel).toHaveBeenCalledTimes(1);
			picker.resolve({kind: "target", targetRef: "opaque-target"});
			expect(await pending).toEqual({handled: true, proposed: false});
			expect(api.pCreatePeerAction).not.toHaveBeenCalled();
		});

		it("fails closed when the authorized re-read fails", async () => {
			const {cancel, picker, pending} = await pOpenPicker();
			api.pListCampaignCharacterProjections.mockRejectedValueOnce(Object.assign(new Error("offline"), {code: "NETWORK_UNAVAILABLE"}));

			controller.revalidateProjections();
			await pFlush();
			expect(cancel).toHaveBeenCalledTimes(1);
			picker.resolve({kind: "target", targetRef: "opaque-target"});
			expect(await pending).toEqual({handled: true, proposed: false});
		});

		it("holds a choice made during the re-read until the re-read proves the target still visible", async () => {
			const {picker, pending} = await pOpenPicker();
			const verification = makeDeferred();
			api.pListCampaignCharacterProjections.mockImplementationOnce(() => verification.promise);

			controller.revalidateProjections();
			picker.resolve({kind: "target", targetRef: "opaque-target"});
			await pFlush();
			expect(api.pCreatePeerAction).not.toHaveBeenCalled();
			const revoked = makeProjectionResponse();
			revoked.projections[1].data.identity = null;
			verification.resolve(revoked);
			expect(await pending).toEqual({handled: true, proposed: false});
			expect(api.pCreatePeerAction).not.toHaveBeenCalled();
		});

		it("re-reads after an invalidation that arrives during an earlier re-read", async () => {
			const {cancel, picker, pending} = await pOpenPicker();
			const first = makeDeferred();
			api.pListCampaignCharacterProjections.mockImplementationOnce(() => first.promise);
			const revoked = makeProjectionResponse();
			revoked.projections[1].data.identity = null;
			api.pListCampaignCharacterProjections.mockResolvedValueOnce(revoked);

			controller.revalidateProjections();
			controller.revalidateProjections();
			first.resolve(makeProjectionResponse());
			await pFlush();
			expect(cancel).toHaveBeenCalledTimes(1);
			picker.resolve({kind: "target", targetRef: "opaque-target"});
			expect(await pending).toEqual({handled: true, proposed: false});
		});

		it("conceals a draft target name only when the re-read no longer shows it", async () => {
			await pFlush();
			const create = makeDeferred();
			api.pCreatePeerAction.mockImplementationOnce(() => create.promise);
			const pending = controller.pMaybeProposeSpell(CURE_WOUNDS);
			await pFlush();
			const draft = [...controller._drafts.values()][0];

			controller.revalidateProjections();
			await pFlush();
			expect(draft.target.name).toBe("Bram");

			const revoked = makeProjectionResponse();
			revoked.projections[1].data.identity = null;
			api.pListCampaignCharacterProjections.mockResolvedValueOnce(revoked);
			controller.revalidateProjections();
			await pFlush();
			expect(draft.target.name).toBe("Campaign character");
			create.resolve({operation: {operationId: "operation-1", status: "proposed", expiresAt: "2026-01-02T00:00:00.000Z"}});
			expect(await pending).toEqual({handled: true, proposed: true});
		});

		it("discards a target read started before the invalidation without reading when nothing is shown", async () => {
			await pFlush();
			const reads = api.pListCampaignCharacterProjections.mock.calls.length;
			controller.revalidateProjections();
			await pFlush();
			expect(api.pListCampaignCharacterProjections).toHaveBeenCalledTimes(reads);

			const staleLoad = makeDeferred();
			api.pListCampaignCharacterProjections.mockImplementationOnce(() => staleLoad.promise);
			const pending = controller.pMaybeProposeSpell(CURE_WOUNDS);
			await pFlush();
			controller.revalidateProjections();
			const stale = makeProjectionResponse();
			stale.projections[1].data.identity.name = "Hidden Bram";
			staleLoad.resolve(stale);
			expect(await pending).toEqual({handled: true, proposed: true});
			expect(fnPickTarget.mock.calls[0][0].targets.map(target => target.name)).toEqual(["Aster", "Bram"]);
		});
	});
});

describe("Character Sheet peer targeting under the DM campaign switch", () => {
	const OFF_RULES_VERSION = {id: "rules-off", policySummary: {rules: [{id: "peer-targeting.enabled", title: "Peer targeting", value: "Off", supportLabel: "Enforced"}]}};
	const PENDING = {
		actionId: "operation-1",
		status: "proposed",
		presentation: {effectLabel: "Cure Wounds", targetName: "Bram", outcomeLabel: "Healing"},
		sourceCostState: "pending",
		canCancel: true,
	};
	let root;
	let api;
	let capability;
	let multiCapability;
	let rulesVersion;
	let controller;

	const getText = element => [element.textContent || "", ...(element._children || []).map(child => typeof child === "string" ? child : getText(child))].join(" ");

	beforeEach(() => {
		root = globalThis.e_({tag: "div"});
		// The shared mock keeps children across `innerHTML = ""`; this panel rebuilds on every render.
		Object.defineProperty(root, "innerHTML", {get () { return this._html; }, set (value) { this._html = value; this._children = []; }});
		globalThis.window = {addEventListener: jest.fn(), removeEventListener: jest.fn()};
		globalThis.document = {visibilityState: "visible", addEventListener: jest.fn(), removeEventListener: jest.fn()};
		api = {
			pListCampaignCharacterProjections: jest.fn(async () => makeProjectionResponse()),
			pCreatePeerAction: jest.fn(),
			pListCharacterOutgoingActions: jest.fn(async () => [PENDING]),
			pListMultiTargetOutgoing: jest.fn(async () => ({operations: [], nextCursor: null})),
			pResolveStructuredAction: jest.fn(async () => ({operation: {status: "cancelled"}})),
		};
		// The server already projects both families as disabled while the DM switch is Off.
		capability = {...CAPABILITY, enabled: false, resourceKinds: ["spell_slot", "feature_use"]};
		multiCapability = {enabled: false};
		rulesVersion = OFF_RULES_VERSION;
		controller = new CharacterSheetPeerTargeting({
			campaignId: "campaign-1",
			api,
			root,
			fnGetCharacterId: () => "source-character",
			fnIsOwner: () => true,
			fnGetRulesVersionId: () => rulesVersion.id,
			fnGetRulesVersion: () => rulesVersion,
			fnGetCapability: () => capability,
			fnGetMultiTargetCapability: () => multiCapability,
			fnCreateId: () => "command-1",
			fnPickTarget: jest.fn(),
		});
		expect(controller.init()).toBe(true);
	});

	it("offers no new targeting, explains the DM switch, and keeps pending requests readable and cancellable", async () => {
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		await pFlush();

		expect(root.hidden).toBe(false);
		expect(getText(root)).toContain("The DM has turned off peer targeting for this campaign.");
		expect(getText(root)).toContain("spend none of your resources");
		expect(api.pListMultiTargetOutgoing).toHaveBeenCalled();
		expect(controller._outgoing.get("operation-1")).toMatchObject({status: "proposed", sourceCostState: "pending"});

		const cast = {spell: {name: "Cure Wounds", source: "PHB", level: 1}, selectedSlot: {level: 1}};
		expect(controller.isSupportedSpellCast(cast)).toBe(false);
		expect(await controller.pMaybeProposeSpell(cast)).toEqual({handled: false});
		const feature = {name: "Lay on Hands", source: "XPHB", className: "Paladin", classSource: "XPHB", level: 1};
		expect(controller.isSupportedHealingFeature({feature})).toBe(false);
		expect(await controller.pMaybeProposeHealingFeature({feature, amount: 4})).toEqual({handled: false});
		expect(api.pCreatePeerAction).not.toHaveBeenCalled();

		expect(await controller.pCancel({actionId: "operation-1"})).toBe(true);
		expect(controller._outgoing.get("operation-1")).toMatchObject({status: "cancelled", sourceCostState: "not_consumed"});
	});

	it("still stays inactive when only an operator gate disables targeting", () => {
		rulesVersion = {id: "rules-on", policySummary: {rules: []}};
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(false);
		expect(getText(root)).not.toContain("The DM has turned off peer targeting");
	});

	it("drops the explanation once a re-enabled context installs an enabled capability", async () => {
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		await pFlush();
		rulesVersion = {id: "rules-on", policySummary: {rules: []}};
		capability = {...capability, enabled: true};
		expect(controller.activate({characterId: "source-character", membershipRole: "player"})).toBe(true);
		await pFlush();

		expect(getText(root)).not.toContain("The DM has turned off peer targeting");
		expect(controller.isSupportedSpellCast({spell: {name: "Cure Wounds", source: "PHB", level: 1}, selectedSlot: {level: 1}})).toBe(true);
	});
});
