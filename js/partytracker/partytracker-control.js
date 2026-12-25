import {PARTY_TRACKER_LOCK} from "./partytracker-store.js";

// Only wake-up messages travel here. In particular, neither notes nor party snapshots go in localStorage.
const CHANNEL = "partyTracker.control";
const WAIT_MS = 5000;

export function createPartyControl ({store, storage, win = window, onChange, hasPendingInput}) {
	let channel;
	let active = true;
	let phase = "loading";
	let message = "";
	let grant = null;
	let request = null;
	let reading = null;
	let refreshAgain = false;
	let hasRead = false;
	let leaving = null;
	let starting = null;
	let sequence = 0;
	const tab = `${Date.now()}-${Math.random()}`;
	const seen = new Set();

	const getOwnerLock = () => grant?.lock ?? null;
	const getEditToken = () => active && phase === "editor" && grant && store.canEdit ? grant.controller.signal : null;
	const notify = () => onChange({phase, message, hasRead, editable: !!getEditToken(), status: store.getPersistenceStatus()});
	const setPhase = (next, reason = "") => {
		phase = next;
		message = reason;
		notify();
	};

	const post = (data) => {
		const event = {...data, id: `${tab}:${++sequence}`};
		// Use both so a tab without BroadcastChannel can still talk to one with it.
		try { channel?.postMessage(event); } catch { /* use the storage event */ }
		try {
			storage?.setItem(CHANNEL, JSON.stringify(event));
			storage?.removeItem(CHANNEL);
		} catch { /* a full or blocked localStorage need not prevent BroadcastChannel delivery */ }
		return event.id;
	};

	store.addPersistenceListener(({save, revision}) => {
		if (grant && save === "saved" && revision !== grant.revision) {
			grant.revision = revision;
			post({type: "saved", revision});
		}
		notify();
	});

	const load = async () => {
		try {
			const result = await store.pInit();
			hasRead = true;
			return result;
		} catch (error) {
			// pInit retains the last readable characters and reports the reason via persistence status.
			return {status: "error", error};
		}
	};

	// Coalesce notices arriving during a full read, including the first one. Never reload an editor.
	const isFollower = () => active && (phase === "viewer" || phase === "unavailable");
	const refresh = () => {
		if (!active || grant) return;
		refreshAgain = true;
		if (!isFollower() || reading) return;
		reading = (async () => {
			while (refreshAgain && isFollower()) {
				refreshAgain = false;
				await load();
				notify();
			}
		})().finally(() => { reading = null; });
	};

	const release = async (requestId) => {
		const held = grant;
		if (!held) return;
		const refuse = reason => post({type: "refused", requestId, reason});
		const refuseDraft = save => refuse(save === "conflict" || save === "notOwner" ? "conflict" : "unsaved");
		if (requestId && (phase !== "editor" || hasPendingInput())) {
			refuse("unfinished");
			return;
		}
		const status = store.getPersistenceStatus();
		if (requestId && status.dirty && status.save !== "saving") {
			refuseDraft(status.save);
			return;
		}
		if (held.releasing) return held.releasing;
		setPhase("releasing");
		held.controller.abort();
		held.releasing = (async () => {
			const {dirty, save} = await store.pFlush();
			if (dirty) {
				// Keep both the actual grant and the draft. A reload would silently discard the failed edit.
				held.controller = new AbortController();
				held.releasing = null;
				setPhase("editor");
				if (requestId) refuseDraft(save);
				return;
			}
			grant = null;
			held.finish();
			setPhase("viewer");
			refresh();
		})();
		return held.releasing;
	};

	const receive = event => {
		if (!active || !event?.id || seen.has(event.id)) return;
		seen.add(event.id);
		if (seen.size > 32) seen.delete(seen.values().next().value);
		if (event.type === "saved") {
			if (phase === "viewer") message = "";
			refresh();
		}
		if (event.type === "request" && grant && event.expires > Date.now()) void release(event.id);
		if (event.type === "refused" && request && request.id === event.requestId) {
			if (event.reason === "conflict") request.reason = "The saved party changed. In the editing tab, choose Export draft, then reload that tab.";
			else if (event.reason === "unsaved") request.reason = "The editing tab has unsaved changes. Retry saving there first.";
			else request.reason = "The editing tab has unfinished input. Finish or cancel it there, then try again.";
			request.controller.abort();
		}
	};
	win.addEventListener("storage", evt => {
		if (evt.key !== CHANNEL || !evt.newValue) return;
		let event;
		try { event = JSON.parse(evt.newValue); } catch { return; }
		receive(event);
	});
	try {
		channel = new win.BroadcastChannel(CHANNEL);
		channel.onmessage = evt => receive(evt.data);
	} catch { /* storage events still work */ }

	// A queued request gives the requester priority over new tabs. The owner releases voluntarily;
	// only the Web Locks callback, never a message or a timeout, can enable editing.
	const requestLock = (locks, pending, takeOver) => new Promise((resolve, reject) => {
		const options = takeOver ? {signal: pending.controller.signal} : {ifAvailable: true};
		locks.request(PARTY_TRACKER_LOCK, {mode: "exclusive", ...options}, lock => {
			if (!lock) { resolve(null); return; }
			// Resolve the caller now, but keep the browser's callback pending until the save drain completes.
			return new Promise(finish => resolve({lock, finish, controller: new AbortController()}));
		}).catch(reject);
		if (takeOver) {
			pending.timer = win.setTimeout(() => pending.controller.abort(), WAIT_MS);
			pending.id = post({type: "request", expires: Date.now() + WAIT_MS});
		}
	});

	const claim = async takeOver => {
		setPhase(takeOver ? "requesting" : "loading");
		await reading;
		if (!active) return;
		const pending = request = {controller: new AbortController()};
		let held;
		let unavailable = false;
		try {
			const locks = win.navigator.locks;
			if (locks?.request) held = await requestLock(locks, pending, takeOver);
			else unavailable = true;
		} catch {
			unavailable = !pending.controller.signal.aborted;
		} finally {
			win.clearTimeout(pending.timer);
			request = null;
		}
		if (!active) { held?.finish(); return; }
		if (pending.controller.signal.aborted) {
			held?.finish();
			setPhase("viewer", pending.reason || "The editing tab did not respond. Close it or try again.");
			refresh();
			return;
		}
		grant = held;
		refreshAgain = false;
		const result = await load();
		if (!active || held?.releasing) return result;
		if (held && result.status === "error") {
			grant = null;
			held.finish();
		}
		if (unavailable) setPhase("unavailable", "Web Locks are unavailable. Open this page over HTTPS in a supported browser.");
		else setPhase(grant ? "editor" : "viewer");
		if (refreshAgain) refresh();
		return result;
	};
	const start = (takeOver = false) => {
		if (!active || grant || starting) return;
		starting = claim(takeOver).finally(() => { starting = null; });
		return starting;
	};

	win.addEventListener("focus", refresh);
	win.addEventListener("beforeunload", evt => {
		if (!grant || (!store.getPersistenceStatus().dirty && !hasPendingInput())) return;
		evt.preventDefault();
		evt.returnValue = true;
	});
	win.addEventListener("pagehide", () => {
		active = false;
		request?.controller.abort();
		leaving = Promise.all([starting, reading, release()]);
	});
	win.addEventListener("pageshow", async evt => {
		if (!evt.persisted) return;
		await leaving;
		active = true;
		if (grant) notify(); // A failed draft was retained while the page was hidden.
		else await start();
	});

	return {
		getOwnerLock,
		getEditToken,
		getOwnerSignal: () => grant?.controller.signal,
		start,
		takeOver: () => start(true),
		retry: () => grant ? store.pRetry() : start(),
	};
}
