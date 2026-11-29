import {EventEmitter} from "node:events";
import {HubRealtime} from "../../../server/src/realtime.js";

class FakeSocket extends EventEmitter {
	readyState = 1;
	sent = [];
	closeCalls = [];
	isSendFailure = false;

	send (message) {
		if (this.isSendFailure) throw new Error("synthetic socket send failure");
		this.sent.push(JSON.parse(message));
	}

	close (code = 1000, reason = "") {
		this.closeCalls.push({code, reason});
		this.readyState = 3;
		this.emit("close", {code, reason});
	}
}

function getStore ({roles, isCampaignActive = true, pBeforeAuthority = async () => {}}) {
	return {
		pWithProviderLabelRosterAuthority: async ({
			accountId,
			targetAccountId,
			fnWithAuthority,
		}) => {
			await pBeforeAuthority();
			return fnWithAuthority({
				isCampaignActive,
				isSessionCurrent: true,
				viewerMembership: roles.has(accountId) ? {role: roles.get(accountId)} : null,
				targetMembership: roles.has(targetAccountId) ? {role: roles.get(targetAccountId)} : null,
			});
		},
	};
}

function addConnection (realtime, {socket, accountId, role, protocolVersion = "6"}) {
	realtime.addConnection({
		socket,
		account: {id: accountId, displayName: accountId},
		session: {id: `${accountId}-session`},
		membership: {id: `${accountId}-membership`, role},
		campaignId: "campaign",
		protocolVersion,
	});
	return [...realtime._connections.values()].find(connection => connection.socket === socket);
}

describe("provider-label roster invalidation", () => {
	it("notifies only current protocol-6 DMs with a payload-free control frame", async () => {
		const roles = new Map([["dm", "dm"], ["player", "player"], ["target", "player"]]);
		const realtime = new HubRealtime({store: getStore({roles})});
		const dm = new FakeSocket();
		const player = new FakeSocket();
		const legacyDm = new FakeSocket();
		addConnection(realtime, {socket: dm, accountId: "dm", role: "dm"});
		addConnection(realtime, {socket: player, accountId: "player", role: "player"});
		addConnection(realtime, {socket: legacyDm, accountId: "legacy-dm", role: "dm", protocolVersion: "5"});
		for (const socket of [dm, player, legacyDm]) socket.sent.length = 0;

		await realtime.pInvalidateProviderLabelRosterForAccount({accountId: "target", campaignId: "campaign"});
		const invalidation = socket => socket.sent.filter(message => message.type === "roster.invalidated");
		expect(invalidation(dm)).toEqual([{type: "roster.invalidated"}]);
		expect(invalidation(player)).toEqual([]);
		expect(invalidation(legacyDm)).toEqual([]);
	});

	it("keeps notifying protocol-6 DMs and also notifies protocol-7 DMs, but never older protocols", async () => {
		const roles = new Map([["dm6", "dm"], ["dm7", "dm"], ["dm5", "dm"], ["target", "player"]]);
		const realtime = new HubRealtime({store: getStore({roles})});
		const sockets = {dm6: new FakeSocket(), dm7: new FakeSocket(), dm5: new FakeSocket()};
		addConnection(realtime, {socket: sockets.dm6, accountId: "dm6", role: "dm", protocolVersion: "6"});
		addConnection(realtime, {socket: sockets.dm7, accountId: "dm7", role: "dm", protocolVersion: "7"});
		addConnection(realtime, {socket: sockets.dm5, accountId: "dm5", role: "dm", protocolVersion: "5"});
		for (const socket of Object.values(sockets)) socket.sent.length = 0;

		await realtime.pInvalidateProviderLabelRosterForAccount({accountId: "target", campaignId: "campaign"});
		const invalidation = socket => socket.sent.filter(message => message.type === "roster.invalidated");
		expect(invalidation(sockets.dm6)).toEqual([{type: "roster.invalidated"}]);
		expect(invalidation(sockets.dm7)).toEqual([{type: "roster.invalidated"}]);
		expect(invalidation(sockets.dm5)).toEqual([]);
	});

	it("does not overwrite a role changed while an authority read is pending", async () => {
		const roles = new Map([["dm", "dm"], ["target", "player"]]);
		let markReadStarted;
		let releaseRead;
		const readStarted = new Promise(resolve => { markReadStarted = resolve; });
		const readGate = new Promise(resolve => { releaseRead = resolve; });
		const realtime = new HubRealtime({
			store: getStore({
				roles,
				pBeforeAuthority: async () => {
					markReadStarted();
					await readGate;
				},
			}),
		});
		const socket = new FakeSocket();
		const connection = addConnection(realtime, {socket, accountId: "dm", role: "dm"});
		socket.sent.length = 0;

		const invalidation = realtime.pInvalidateProviderLabelRosterForAccount({
			accountId: "target",
			campaignId: "campaign",
		});
		await readStarted;
		roles.set("dm", "player");
		connection.role = "player";
		releaseRead();
		await invalidation;

		expect(socket.sent.filter(message => message.type === "roster.invalidated")).toEqual([]);
		expect(connection.role).toBe("player");
	});

	it("logs privacy-safe fanout failure and closes an observer when a send fails", async () => {
		const roles = new Map([["dm", "dm"], ["target", "player"]]);
		const errors = [];
		const socket = new FakeSocket();
		const realtime = new HubRealtime({
			store: getStore({roles}),
			logger: {error: (details, message) => errors.push({details, message})},
		});
		addConnection(realtime, {socket, accountId: "dm", role: "dm"});
		socket.isSendFailure = true;
		socket.sent.length = 0;

		await expect(realtime.pInvalidateProviderLabelRosterForAccount({
			accountId: "target",
			campaignId: "campaign",
		})).resolves.toEqual({failedCount: 1});

		expect(socket.closeCalls).toEqual([{code: 1011, reason: "Roster refresh required"}]);
		expect(realtime.getConnectionCount()).toBe(0);
		expect(errors).toHaveLength(1);
		expect(errors[0].details).toEqual(expect.objectContaining({
			failure: "provider_label_roster_invalidation",
			errorName: "Error",
			errorCode: "UNKNOWN",
		}));
		expect(JSON.stringify(errors)).not.toMatch(/target|campaign|providerSubject|email/i);
	});

	it("closes observers after authority lookup failure and does not notify an inactive campaign", async () => {
		const errors = [];
		const socket = new FakeSocket();
		const realtime = new HubRealtime({
			store: {
				pWithProviderLabelRosterAuthority: async () => {
					throw new Error("synthetic authority lookup failure");
				},
			},
			logger: {error: (details, message) => errors.push({details, message})},
		});
		addConnection(realtime, {socket, accountId: "dm", role: "dm"});
		await realtime.pInvalidateProviderLabelRosterForAccount({accountId: "target", campaignId: "campaign"});
		expect(socket.closeCalls).toEqual([{code: 1011, reason: "Roster refresh required"}]);
		expect(errors).toHaveLength(1);

		const inactiveSocket = new FakeSocket();
		const inactiveRealtime = new HubRealtime({
			store: getStore({roles: new Map([["dm", "dm"], ["target", "player"]]), isCampaignActive: false}),
		});
		addConnection(inactiveRealtime, {socket: inactiveSocket, accountId: "dm", role: "dm"});
		inactiveSocket.sent.length = 0;
		await inactiveRealtime.pInvalidateProviderLabelRosterForAccount({accountId: "target", campaignId: "campaign"});
		expect(inactiveSocket.sent.filter(message => message.type === "roster.invalidated")).toEqual([]);
	});
});
