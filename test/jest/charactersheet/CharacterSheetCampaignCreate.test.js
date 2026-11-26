import "./setup.js";
import {jest} from "@jest/globals";

let CharacterSheetPage;
let previousWindow;
let previousToast;
let previousUserBoolean;

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";

beforeAll(async () => {
	previousWindow = globalThis.window;
	globalThis.window = {addEventListener: () => {}, location: {search: ""}};
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
});

beforeEach(() => {
	previousToast = globalThis.JqueryUtil.doToast;
	previousUserBoolean = globalThis.InputUiUtil?.pGetUserBoolean;
	globalThis.JqueryUtil.doToast = jest.fn();
	globalThis.window.location.href = `https://tools.example/charactersheet.html?hubCampaign=${CAMPAIGN_ID}&hubAction=create#sheet`;
	globalThis.window.history = {state: {retained: true}, replaceState: jest.fn()};
});

afterEach(() => {
	globalThis.JqueryUtil.doToast = previousToast;
	if (globalThis.InputUiUtil) globalThis.InputUiUtil.pGetUserBoolean = previousUserBoolean;
});
afterAll(() => { globalThis.window = previousWindow; });

function getContext ({role = "player"} = {}) {
	return {
		campaignId: CAMPAIGN_ID,
		membership: {role},
		rulesVersion: {id: "rules-1", contentPolicy: null},
		brewBundle: {contentHash: "brew-hash-1"},
		contentCatalog: {sources: ["PHB"], species: [], sourceEditions: {}},
	};
}

function makeCampaignPage ({role = "player"} = {}) {
	const page = new CharacterSheetPage({characterRepository: {}});
	page._isHubCharacter = true;
	page._hubCampaignId = CAMPAIGN_ID;
	page._hubContext = getContext({role});
	page._hubCampaignName = "Saltmarsh";
	page._onNewCharacter = jest.fn(async () => {});
	return page;
}

describe("campaign character create entry", () => {
	it("opens the builder under ready campaign authority and consumes only the one-shot action", async () => {
		const page = makeCampaignPage();
		await page._pHandleHubActionUrl(new URLSearchParams(`hubCampaign=${CAMPAIGN_ID}&hubAction=create`));
		expect(page._onNewCharacter).toHaveBeenCalledTimes(1);
		expect(window.history.replaceState).toHaveBeenCalledWith(
			{retained: true},
			"",
			`/charactersheet.html?hubCampaign=${CAMPAIGN_ID}#sheet`,
		);
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "warning"}));
	});

	it("starts the builder from its first step so the campaign notice is shown, without saving the blank page character", async () => {
		const page = makeCampaignPage();
		page._builder = {_goToStep: jest.fn()};
		page._onNewCharacter = jest.fn(async () => {
			page._currentCharacterId = "new-1";
			page._isCurrentCharacterNew = true;
		});
		await page._pHandleHubActionUrl(new URLSearchParams(`hubCampaign=${CAMPAIGN_ID}&hubAction=create`));
		expect(page._onNewCharacter).toHaveBeenCalledWith({isSkipSaveOfBlankNew: true});
		expect(page._builder._goToStep).toHaveBeenCalledWith(0);
		expect(page.isCampaignCreateBuildPending()).toBe(true);
	});

	it("does not send the never-saved blank character to the campaign when the builder is reopened for a new one", async () => {
		const page = makeCampaignPage();
		delete page._onNewCharacter;
		page._currentCharacterId = "blank-1";
		page._isCurrentCharacterNew = true;
		page._saveCurrentCharacter = jest.fn(async () => true);
		page._createNewCharacter = jest.fn(() => { page._currentCharacterId = "new-2"; });
		page._selCharacter = {value: "x"};
		page._showTab = jest.fn();
		page.switchToTab = jest.fn();
		await page._onNewCharacter({isSkipSaveOfBlankNew: true});
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		expect(page._createNewCharacter).toHaveBeenCalledTimes(1);

		page._isCurrentCharacterNew = false;
		await page._onNewCharacter({isSkipSaveOfBlankNew: true});
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
	});

	it.each([
		["refreshing", page => { page._isHubContextRefreshing = true; }],
		["unavailable", page => { page._isHubContextUnavailable = true; }],
		["revalidating", page => { page._isHubContextRevalidationRequired = true; }],
		["missing", page => { page._hubContext = null; }],
	])("fails closed while campaign authority is %s", async (_label, fnBreak) => {
		const page = makeCampaignPage();
		fnBreak(page);
		await page._pHandleHubActionUrl(new URLSearchParams(`hubCampaign=${CAMPAIGN_ID}&hubAction=create`));
		expect(page._onNewCharacter).not.toHaveBeenCalled();
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({
			type: "warning",
			content: expect.stringContaining("builder stays closed"),
		}));
	});

	it("does not offer creation to a campaign role the server would refuse", async () => {
		const page = makeCampaignPage({role: "spectator"});
		await page._pHandleHubActionUrl(new URLSearchParams(`hubCampaign=${CAMPAIGN_ID}&hubAction=create`));
		expect(page._onNewCharacter).not.toHaveBeenCalled();
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.stringContaining("role")}));
	});

	it.each([
		["local sheet", page => { page._isHubCharacter = false; page._hubCampaignId = null; }, "hubAction=create"],
		["detached cloud", page => { page._hubCampaignId = null; }, "hubCharacter=1&hubAction=create"],
		["unknown action", () => {}, `hubCampaign=${CAMPAIGN_ID}&hubAction=award`],
	])("refuses the %s route without opening a builder", async (_label, fnSetup, search) => {
		const page = makeCampaignPage();
		fnSetup(page);
		await page._pHandleHubActionUrl(new URLSearchParams(search));
		expect(page._onNewCharacter).not.toHaveBeenCalled();
		expect(window.history.replaceState).toHaveBeenCalled();
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "warning"}));
	});

	it("leaves ordinary routes untouched", async () => {
		const page = makeCampaignPage();
		await page._pHandleHubActionUrl(new URLSearchParams(`hubCampaign=${CAMPAIGN_ID}`));
		expect(window.history.replaceState).not.toHaveBeenCalled();
		expect(page._onNewCharacter).not.toHaveBeenCalled();
	});
});

describe("campaign content authority fails closed", () => {
	it("offers no content while a campaign page has no installed context", () => {
		const page = makeCampaignPage();
		page._hubContext = null;
		expect(page.isCampaignContentAuthorityUnavailable()).toBe(true);
		expect(page.filterByAllowedSources([{name: "Fighter", source: "PHB"}])).toEqual([]);
		expect(page.isCampaignContentEntityAllowed({name: "Fighter", source: "PHB"})).toBe(false);
		expect(page.isCampaignContentMutationAllowed({after: {name: "Fighter", source: "PHB"}})).toBe(false);
	});

	it("keeps local and installed-campaign filtering unchanged", () => {
		const local = new CharacterSheetPage({characterRepository: {}});
		local._isHubCharacter = false;
		local._hubCampaignId = null;
		expect(local.isCampaignContentAuthorityUnavailable()).toBe(false);
		expect(local.filterByAllowedSources([{name: "Fighter", source: "PHB"}])).toHaveLength(1);
		const page = makeCampaignPage();
		expect(page.isCampaignContentAuthorityUnavailable()).toBe(false);
		expect(page.isCampaignContentEntityAllowed({name: "Fighter", source: "PHB"})).toBe(true);
	});
});

describe("campaign character create save", () => {
	function makeSavingPage ({pUpsert}) {
		const calls = [];
		const page = makeCampaignPage();
		page._characterRepository = {
			isRescueMirrorEnabled: false,
			isSaveBlocked: () => false,
			getCharacterAccess: () => "owner",
			pUpsert: jest.fn(async input => {
				calls.push(["campaign", structuredClone(input.character), input.isCreate]);
				return pUpsert(input);
			}),
			pResolveUnprovableRecovery: jest.fn(),
		};
		page._localBackupRepository = {
			pUpsert: jest.fn(async ({character}) => {
				calls.push(["backup", structuredClone(character)]);
				return character;
			}),
		};
		page._updateSaveIndicator = jest.fn();
		page._pRefreshPersistedCharacterUi = jest.fn(async () => {});
		page._attachHubRealtime = jest.fn();
		page._detachHubRealtime = jest.fn();
		page._currentCharacterId = "client-temp-id";
		page._isCurrentCharacterNew = true;
		page._state.setName("Rowan");
		page._state.setSetting("exhaustionRules", "thelemar");
		page._state.setCampaignSettingsOverlay({exhaustionRules: "2024"});
		page._state.setCarryAuthorityContext({rulesVersionId: "rules-1", brewBundleHash: "brew-hash-1"});
		return {page, calls};
	}

	it("writes an un-overlaid, labelled local backup before the one campaign create, then lands on the campaign character", async () => {
		const {page, calls} = makeSavingPage({
			pUpsert: async ({character}) => ({...character, id: "server-id"}),
		});

		await expect(page._saveCurrentCharacter()).resolves.toBe(true);

		expect(calls.map(([kind]) => kind)).toEqual(["backup", "campaign"]);
		const [, backup] = calls[0];
		const [, submitted, isCreate] = calls[1];
		expect(isCreate).toBe(true);
		expect(backup.id).not.toBe("client-temp-id");
		expect(backup.id).not.toBe("server-id");
		expect(backup.name).toBe("Rowan");
		expect(backup.settings.exhaustionRules).toBe("thelemar");
		expect(backup.localBackup).toEqual(expect.objectContaining({kind: "campaignCreate", campaignId: CAMPAIGN_ID, campaignName: "Saltmarsh"}));
		expect(backup.carry).toBeUndefined();
		expect(JSON.stringify(backup)).not.toMatch(/rules-1|brew-hash-1/);
		expect(submitted.localBackup).toBeUndefined();
		expect(submitted.carry?.basis).toEqual(expect.objectContaining({rulesVersionId: "rules-1", brewBundleHash: "brew-hash-1"}));
		expect(page._isCurrentCharacterNew).toBe(false);
		expect(page._currentCharacterId).toBe("server-id");
		const url = String(window.history.replaceState.mock.calls.at(-1)[2]);
		expect(url).toContain("id=server-id");
		expect(url).toContain(`hubCampaign=${CAMPAIGN_ID}`);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({
			type: "success",
			content: expect.stringContaining("Backup of Rowan (Saltmarsh)"),
		}));
		expect(JqueryUtil.doToast.mock.calls.at(-1)[0].content).toContain("not synced");
		expect(page.consumeCampaignCreateNotice()).toBe(true);
		expect(page.consumeCampaignCreateNotice()).toBe(false);

		// Later saves of the campaign character never touch the backup.
		await page._saveCurrentCharacter();
		expect(page._localBackupRepository.pUpsert).toHaveBeenCalledTimes(1);
	});

	it("refreshes the campaign connection as the saved campaign character, whichever id the server keeps", async () => {
		for (const pUpsert of [async ({character}) => ({...character, id: "server-id"}), async ({character}) => character]) {
			const {page} = makeSavingPage({pUpsert});
			const seenAsNew = [];
			page._pRefreshPersistedCharacterUi = jest.fn(async () => {
				seenAsNew.push(page._isCurrentCharacterNew);
				await page._campaign.pRefreshCurrentCharacter();
			});
			page._campaign = {
				resetCharacterScope: jest.fn(),
				pRefreshCurrentCharacter: jest.fn(async () => { seenAsNew.push(page._isCurrentCharacterNew); }),
			};

			await page._saveCurrentCharacter();
			await new Promise(resolve => setTimeout(resolve, 0));

			expect(page._campaign.pRefreshCurrentCharacter).toHaveBeenCalledTimes(1);
			expect(seenAsNew.length).toBeGreaterThan(0);
			expect(seenAsNew.every(isNew => isNew === false)).toBe(true);
		}
	});

	it("sets the campaign character URL even when the server keeps the client id", async () => {
		const {page} = makeSavingPage({pUpsert: async ({character}) => character});
		await page._saveCurrentCharacter();
		const url = String(window.history.replaceState.mock.calls.at(-1)[2]);
		expect(url).toContain("id=client-temp-id");
		expect(url).toContain(`hubCampaign=${CAMPAIGN_ID}`);
	});

	it("keeps the backup and names the blocking content when the campaign rejects the create", async () => {
		const rejection = Object.assign(new Error("blocked"), {
			code: "CONTENT_POLICY_VIOLATION",
			details: {
				report: {
					total: 1,
					isTruncated: false,
					findings: [{
						code: "CONTENT_SOURCE_UNKNOWN",
						entity: {kind: "class", uid: "Homebrew Knight|MyPersonalBrew", name: "Homebrew Knight", source: "MyPersonalBrew"},
					}],
				},
			},
		});
		const {page, calls} = makeSavingPage({
			pUpsert: async () => {
				throw Object.assign(new Error("blocked recovery"), {
					code: "CHARACTER_RECOVERY_EXACT_REQUEST_UNAVAILABLE",
					recovery: {intent: "create", commands: [{failureCode: "CONTENT_POLICY_VIOLATION", intent: "create"}]},
					cause: rejection,
				});
			},
		});
		const prompts = [];
		globalThis.InputUiUtil = globalThis.InputUiUtil || {};
		globalThis.InputUiUtil.pGetUserBoolean = jest.fn(async options => {
			prompts.push(options);
			return false;
		});
		const log = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			await expect(page._saveCurrentCharacter()).resolves.not.toBe(true);
		} finally {
			log.mockRestore();
		}

		expect(calls[0][0]).toBe("backup");
		expect(prompts).toHaveLength(1);
		expect(prompts[0].htmlDescription).toContain("Homebrew Knight (MyPersonalBrew)");
		expect(prompts[0].htmlDescription).toContain("Backup of Rowan (Saltmarsh)");
		expect(prompts[0].htmlDescription).toContain("local characters");
		expect(page.consumeCampaignCreateNotice()).toBe(false);
	});

	it("reuses one backup id when the same new character is retried", async () => {
		let attempt = 0;
		const {page, calls} = makeSavingPage({
			pUpsert: async ({character}) => {
				if (attempt++ === 0) throw Object.assign(new Error("offline"), {code: "NETWORK_ERROR"});
				return {...character, id: "server-id"};
			},
		});
		const log = jest.spyOn(console, "error").mockImplementation(() => {});
		try {
			await expect(page._saveCurrentCharacter()).resolves.toBe(false);
		} finally {
			log.mockRestore();
		}
		await expect(page._saveCurrentCharacter()).resolves.toBe(true);
		const backupIds = calls.filter(([kind]) => kind === "backup").map(([, it]) => it.id);
		expect(backupIds).toHaveLength(2);
		expect(new Set(backupIds).size).toBe(1);
	});

	it("still creates the campaign character, and says so, when the browser cannot store the backup", async () => {
		const {page} = makeSavingPage({pUpsert: async ({character}) => ({...character, id: "server-id"})});
		page._localBackupRepository.pUpsert = jest.fn(async () => { throw new Error("quota"); });
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await expect(page._saveCurrentCharacter()).resolves.toBe(true);
		} finally {
			warn.mockRestore();
		}
		expect(page._characterRepository.pUpsert).toHaveBeenCalledTimes(1);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({
			type: "warning",
			content: expect.stringContaining("backup could not be saved"),
		}));
	});

	it("writes no backup for a local character or an existing campaign character", async () => {
		const {page} = makeSavingPage({pUpsert: async ({character}) => character});
		page._isCurrentCharacterNew = false;
		await page._saveCurrentCharacter();
		page._isCurrentCharacterNew = true;
		page._isHubCharacter = false;
		page._hubCampaignId = null;
		await page._saveCurrentCharacter();
		expect(page._localBackupRepository.pUpsert).not.toHaveBeenCalled();
	});
});

describe("local campaign-create backup on the local sheet", () => {
	const backup = {
		id: "local-backup-1",
		name: "Mira",
		classes: [{name: "Fighter", level: 1}],
		localBackup: {kind: "campaignCreate", campaignId: CAMPAIGN_ID, campaignName: "Saltmarsh", createdAt: "2026-01-01T00:00:00.000Z"},
	};

	it("labels the backup in the local character list so it is not mistaken for the campaign character", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		expect(page._getCharacterDropdownLabel(backup)).toBe("Backup of Mira (Saltmarsh) — Fighter 1");
		expect(page._getCharacterDropdownLabel({...backup, localBackup: undefined})).toBe("Mira — Fighter 1");
	});

	it("tells the player an open backup is a one-time snapshot that is not synced", async () => {
		const {CharacterSheetCampaign} = await import("../../../js/charactersheet/charactersheet-campaign.js");
		const control = Object.assign(Object.create(CharacterSheetCampaign.prototype), {
			_page: {_isHubCharacter: false, _currentCharacterId: backup.id, _state: {toJson: () => structuredClone(backup)}},
		});
		expect(control._getLocalBackupNotice()).toBe(
			"This is a one-time local backup of the character created in Saltmarsh. It is not synced: changes here never reach the campaign character.",
		);
		control._page._state.toJson = () => ({...backup, localBackup: undefined});
		expect(control._getLocalBackupNotice()).toBeNull();
		control._page = {...control._page, _isHubCharacter: true, _state: {toJson: () => structuredClone(backup)}};
		expect(control._getLocalBackupNotice()).toBeNull();
	});
});

describe("campaign connection while the create builder opens", () => {
	it("finishes loading instead of staying on \"Checking…\" when the new character replaces the page's first load", async () => {
		const {CharacterSheetCampaign} = await import("../../../js/charactersheet/charactersheet-campaign.js");
		let resolveSession;
		const page = {_isHubCharacter: true, _currentCharacterId: null, _isCurrentCharacterNew: false, isCurrentCharacterReadOnly: () => false};
		const control = Object.assign(Object.create(CharacterSheetCampaign.prototype), {
			_page: page,
			_api: {
				pGetSession: jest.fn()
					.mockImplementationOnce(() => new Promise(resolve => { resolveSession = resolve; }))
					.mockImplementation(async () => ({signedIn: true, account: {id: "account-1"}})),
				pListCampaigns: jest.fn(async () => [{id: CAMPAIGN_ID, name: "Saltmarsh", status: "active", role: "player"}]),
				pGetCharacter: jest.fn(async () => { throw Object.assign(new Error("missing"), {code: "CHARACTER_NOT_FOUND"}); }),
			},
			_isInitialized: true,
			_refreshGeneration: 0,
			_campaignReturnTarget: null,
			render: jest.fn(),
		});
		const firstLoad = control._pRefresh();
		page._currentCharacterId = "new-1";
		page._isCurrentCharacterNew = true;
		control.resetCharacterScope();
		resolveSession({signedIn: true, account: {id: "account-1"}});
		await firstLoad;
		await new Promise(resolve => setTimeout(resolve, 0));
		await new Promise(resolve => setTimeout(resolve, 0));

		expect(control._isLoading).toBe(false);
		expect(control._feedback).toBeNull();
		// A never-saved character has no server record to look up.
		expect(control._api.pGetCharacter).not.toHaveBeenCalled();
		expect(control._campaigns).toHaveLength(1);
	});
});
