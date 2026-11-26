/**
 * The realtime client's periodic resync is silent when nothing changed, so a live view whose refresh
 * failed cannot wait for the next cursor to heal it. While (and only while) a refresh has failed, each
 * completed resync queues one more attempt; `fnIsRetryAllowed` keeps it from stacking onto a refresh
 * that is already queued or in flight.
 */
export const bindHubLiveRefreshRetry = ({realtime, fnQueueRefresh, fnIsRetryAllowed = () => true}) => {
	let isFailed = false;
	const unsubscribe = realtime.on("resynced", () => {
		if (isFailed && fnIsRetryAllowed()) fnQueueRefresh();
	});
	return {
		markFailed: () => { isFailed = true; },
		markSucceeded: () => { isFailed = false; },
		isFailed: () => isFailed,
		unbind: () => {
			isFailed = false;
			if (typeof unsubscribe === "function") unsubscribe();
		},
	};
};
