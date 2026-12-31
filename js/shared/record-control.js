// Record locks live for an editing session. The shared gate excludes a whole-site restore,
// but never an editor of another character or journey. Neither lock contains game data.
const RESTORE_GATE = "thelemar.recordEditors"; // VeCt.STORAGE_RECORD_EDITORS (classic script)
const REQUEST_MS = 30000;
const DISCOVERY_MS = 1000;
const UNAVAILABLE = "Editing needs Web Locks and browser storage. Use HTTPS in a supported browser, enable storage, then retry.";
const RESTORING = "A site restore is in progress. Retry after it finishes.";
const UNFINISHED = "Finish or cancel pending edits and resolve any save errors in the editing tab first.";
const NO_REPLY = "No handoff was completed. Check the editing tab, or close it after saving and try again.";

export function getRecordLockName (kind, id) {
	if (!["sheet", "journey"].includes(kind) || typeof id !== "string" || !id) throw new TypeError("A record type and ID are required.");
	return `thelemar.edit.${kind}:${id}`;
}

async function canSave () {
	return !globalThis.StorageUtil.isSyncFake() && !await globalThis.StorageUtil.pIsAsyncFake();
}

// Resolve the caller on acquisition, keeping the Web Locks callback alive until release.
function hold (locks, name, options, onQueued) {
	return new Promise((resolve, reject) => {
		locks.request(name, options, lock => {
			if (!lock) { resolve(null); return; }
			return new Promise(release => resolve(release));
		}).catch(reject);
		onQueued?.();
	});
}

/** Short operations on inactive targets, e.g. deleting other characters from the library. */
export async function pWithRecordLocks ({kind, ids, win = window, canPersist = canSave}, fn) {
	const locks = win.navigator.locks;
	if (!locks?.request || !await canPersist()) throw new Error(UNAVAILABLE);
	const names = [...new Set(ids.map(id => getRecordLockName(kind, id)))].sort();
	const releases = [];
	try {
		const gate = await hold(locks, RESTORE_GATE, {mode: "shared", ifAvailable: true});
		if (!gate) throw new Error(RESTORING);
		releases.push(gate);
		for (const name of names) {
			const release = await hold(locks, name, {mode: "exclusive", ifAvailable: true});
			if (!release) throw new Error("This record is being edited in another tab. Finish editing there before retrying.");
			releases.push(release);
		}
		return await fn();
	} finally {
		for (const release of releases.reverse()) release();
	}
}

/** One instance per open record. The page owns rendering, durable readback and the consent dialog. */
export function createRecordControl ({kind, id, onChange, pLoad, pConfirm, hasPendingInput, pFlush, canPersist = canSave, win = window}) {
	const name = getRecordLockName(kind, id);
	const tab = `${Date.now()}-${Math.random()}`;
	const seen = new Set();
	let sequence = 0;
	let phase = "loading";
	let message = "";
	let active = true;
	let stopped = false;
	let grant = null;
	let request = null;
	let prompt = null;
	let reading = null;
	let refreshAgain = false;
	let starting = null;
	let leaving = null;
	let flushing = null;
	let channel;

	const setPhase = (next, reason = "") => {
		phase = next;
		message = reason;
		onChange({phase, message});
	};
	const post = (type, data = {}) => {
		const event = {type, ...data, from: tab, nonce: `${tab}:${++sequence}`};
		try { channel?.postMessage(event); } catch { /* storage fallback */ }
		try {
			win.localStorage.setItem(name, JSON.stringify(event));
			win.localStorage.removeItem(name);
		} catch { /* BroadcastChannel and refresh on focus remain available */ }
	};
	const isViewer = () => active && !grant && ["viewer", "unavailable"].includes(phase);
	const release = () => {
		if (!grant) return;
		const held = grant;
		grant = null;
		held.controller.abort();
		held.unlock();
		held.gate();
	};
	const load = async () => {
		const controller = grant?.controller ?? new AbortController();
		const signal = controller.signal;
		const pending = reading = {controller};
		try {
			const ok = await pLoad({isEditor: !!grant, signal});
			if (signal.aborted || !active) return false;
			if (ok === false) throw new Error("Could not load this record. Retry before editing.");
			return true;
		} catch (error) {
			if (signal.aborted || !active) return false;
			release();
			setPhase("error", error.message);
			return false;
		} finally {
			if (reading === pending) reading = null;
		}
	};
	const refresh = async () => {
		if (!active || grant) return;
		refreshAgain = true;
		if (!isViewer() || reading) return;
		while (refreshAgain && isViewer()) {
			refreshAgain = false;
			if (!await load()) return;
			if (isViewer()) setPhase(phase, message);
		}
	};

	const flush = async () => {
		setPhase("releasing");
		try {
			if (await pFlush()) return true;
			setPhase("editor", UNFINISHED);
		} catch (error) {
			setPhase("editor", error.message);
		}
		return false;
	};
	const drain = () => flushing ??= flush().finally(() => { flushing = null; });
	const closePrompt = () => {
		if (!prompt) return;
		const current = prompt;
		prompt = null;
		win.clearTimeout(current.timer);
		current.controller.abort();
	};
	const consider = async event => {
		const {requestId, expires, from} = event;
		const reply = type => post(type, {to: from, requestId});
		if (!grant || !active || expires <= Date.now()) return;
		if (phase !== "editor" || prompt || hasPendingInput()) return reply("busy");
		const current = prompt = {requestId, from, controller: new AbortController(), approved: false};
		current.timer = win.setTimeout(() => {
			if (prompt !== current) return;
			closePrompt();
			if (current.approved && active && grant) setPhase("editor", NO_REPLY);
		}, expires - Date.now());
		try {
			const allowed = await pConfirm({signal: current.controller.signal});
			if (prompt !== current) return;
			if (!allowed) return reply("declined");
			if (hasPendingInput() || !await drain()) return reply("busy");
			if (prompt !== current || expires <= Date.now() || hasPendingInput()) {
				if (active && grant) setPhase("editor");
				return reply("busy");
			}
			// Only the selected tab queues, and only after the editor explicitly agrees.
			// Keep the original lock until that tab has actually submitted its request.
			current.approved = true;
			reply("approved");
		} catch (error) {
			if (prompt === current) {
				setPhase("editor", error.message);
				reply("declined");
			}
		} finally {
			if (prompt === current && !current.approved) closePrompt();
		}
	};
	const cancel = (reason = "Takeover cancelled.") => {
		if (!request) return;
		request.reason = reason;
		request.controller.abort();
		request.identify(null);
		request.answer(null);
		post("cancel", {requestId: request.id});
	};
	const receive = event => {
		if (!event?.nonce || !active || event.from === tab || (event.to && event.to !== tab) || seen.has(event.nonce)) return;
		seen.add(event.nonce);
		if (seen.size > 32) seen.delete(seen.values().next().value);
		if (event.type === "saved") return void refresh();
		if (event.type === "identify" && grant) return post("present", {to: event.from, requestId: event.requestId, owner: grant.id});
		if (event.type === "request" && event.owner === grant?.id && typeof event.requestId === "string" && Number.isFinite(event.expires)) return void consider(event);
		if (prompt && prompt.requestId === event.requestId && prompt.from === event.from) {
			if (event.type === "cancel") {
				const approved = prompt.approved;
				closePrompt();
				if (approved) setPhase("editor");
			} else if (event.type === "queued" && prompt.approved) {
				closePrompt();
				release();
				setPhase("viewer");
				void refresh();
			}
		}
		if (!request || event.requestId !== request.id) return;
		if (event.type === "present") return request.identify(event);
		if (request.owner !== event.from) return;
		if (event.type === "approved") request.answer(event.from);
		if (event.type === "busy") cancel(UNFINISHED);
		if (event.type === "declined") cancel("The other tab kept editing.");
	};
	const onStorage = event => {
		if (event.key !== name || !event.newValue) return;
		let notice;
		try { notice = JSON.parse(event.newValue); } catch { return; }
		receive(notice);
	};
	// A closed WebKit tab can briefly retain its lock. Discover the live holder first;
	// an unanswered *consent request* must never be treated as permission to take over.
	const askOwner = async pending => {
		const timer = win.setTimeout(() => pending.identify(null), DISCOVERY_MS);
		post("identify", {requestId: pending.id});
		const editor = await pending.presence;
		win.clearTimeout(timer);
		if (!editor || pending.controller.signal.aborted) return null;
		pending.owner = editor.from;
		post("request", {to: editor.from, owner: editor.owner, requestId: pending.id, expires: Date.now() + REQUEST_MS});
		return pending.response;
	};
	const claim = async takeover => {
		reading?.controller.abort();
		if (takeover) {
			const pending = request = {id: `${tab}:${++sequence}`, controller: new AbortController()};
			pending.presence = new Promise(resolve => pending.identify = resolve);
			pending.response = new Promise(resolve => pending.answer = resolve);
			pending.timer = win.setTimeout(() => cancel(NO_REPLY), REQUEST_MS);
		}
		setPhase(takeover ? "requesting" : "loading");
		let gate;
		let unlock;
		let reason = "";
		let unavailable = false;
		try {
			const locks = win.navigator.locks;
			if (!locks?.request || !await canPersist()) {
				unavailable = true;
				reason = UNAVAILABLE;
			} else if (active) {
				gate = await hold(locks, RESTORE_GATE, {mode: "shared", ifAvailable: true});
				if (!gate) reason = RESTORING;
				else unlock = await hold(locks, name, {mode: "exclusive", ifAvailable: true});
				if (takeover && active && gate && !unlock && !request.controller.signal.aborted) {
					// A waiting viewer must not keep restore blocked if the editor closes.
					gate();
					gate = null;
					const owner = await askOwner(request);
					if (active && !request.controller.signal.aborted) {
						gate = await hold(locks, RESTORE_GATE, {mode: "shared", ifAvailable: true});
						if (!gate) cancel(RESTORING);
						else if (!owner) {
							unlock = await hold(locks, name, {mode: "exclusive", ifAvailable: true});
							if (!unlock) cancel(NO_REPLY);
						} else if (active && !request.controller.signal.aborted) {
							unlock = await hold(locks, name, {mode: "exclusive", signal: request.controller.signal},
								() => post("queued", {to: owner, requestId: request.id}));
						}
					}
					reason = request.reason;
				}
			}
		} catch (error) {
			if (request?.controller.signal.aborted) reason = request.reason;
			else {
				unavailable = true;
				reason = `${UNAVAILABLE} ${error.message}`;
			}
		} finally {
			if (request) win.clearTimeout(request.timer);
			if (active && unlock && !request?.controller.signal.aborted) grant = {id: `${tab}:${++sequence}`, unlock, gate, controller: new AbortController()};
			else { unlock?.(); gate?.(); }
			request = null;
		}
		if (!active) return false;
		if (takeover) setPhase("loading");
		refreshAgain = false;
		if (!await load()) return false;
		setPhase(grant ? "editor" : unavailable ? "unavailable" : "viewer", reason);
		if (refreshAgain) void refresh();
		return true;
	};
	const start = (takeover = false) => {
		if (!active || grant) return Promise.resolve(false);
		if (!starting) starting = claim(takeover).finally(() => { starting = null; });
		return starting;
	};
	const suspend = async () => {
		active = false;
		cancel();
		if (prompt) post("declined", {to: prompt.from, requestId: prompt.requestId});
		closePrompt();
		if (!grant) reading?.controller.abort();
		await starting;
		if (grant && !await drain()) return false;
		release();
		return true;
	};
	const onHide = () => { leaving ??= suspend(); };
	const onShow = async event => {
		if (!event.persisted) return;
		await leaving;
		leaving = null;
		if (stopped) return;
		active = true;
		if (grant) setPhase("editor", message);
		else await start();
	};
	const stop = async () => {
		if (stopped) return true;
		leaving ??= suspend();
		if (!await leaving) {
			leaving = null;
			active = true;
			setPhase("editor", message);
			return false;
		}
		stopped = true;
		channel?.close();
		win.removeEventListener("storage", onStorage);
		win.removeEventListener("focus", refresh);
		win.removeEventListener("pagehide", onHide);
		win.removeEventListener("pageshow", onShow);
		setPhase("stopped");
		return true;
	};
	try {
		channel = new win.BroadcastChannel(name);
		channel.onmessage = event => receive(event.data);
	} catch { /* storage events still work */ }
	win.addEventListener("storage", onStorage);
	win.addEventListener("focus", refresh);
	win.addEventListener("pagehide", onHide);
	win.addEventListener("pageshow", onShow);
	return {
		start,
		stop,
		refresh,
		takeOver: () => start(true),
		cancel: () => cancel(),
		get phase () { return phase; },
		getEditToken: () => active && phase === "editor" ? grant?.controller.signal ?? null : null,
		getOwnerSignal: () => grant?.controller.signal ?? null,
		notifySaved: () => { if (grant) post("saved"); },
	};
}
