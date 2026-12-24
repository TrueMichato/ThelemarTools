/** Homebrew and prerelease load independently, but share one in-flow notice. */
export class BrewLocalLoadNotice {
	static _active = null;

	static show (brewUtil) {
		if (!globalThis.document?.body) return null;
		if (!this._active?._wrp.isConnected) this._active = new this();
		this._active._brewUtils.add(brewUtil);
		this._active.render();
		return this._active;
	}

	_brewUtils = new Set();
	_hasRetried = false;

	constructor () {
		this._status = veT`<div class="ve-grow" role="status" aria-atomic="true"></div>`;
		this._retry = veT`<button type="button" class="ve-btn ve-btn-default">Retry</button>`
			.vee.onClick(() => Promise.all([...this._brewUtils].map(it => it.pRetryLocalBrew())));
		this._list = veT`<ul class="ve-mb-0 ve-pl-4 ve-overflow-auto" style="max-height: 25vh; overflow-wrap: anywhere;" tabindex="0" aria-label="Unavailable books"></ul>`;
		this._details = veT`<div id="brew-local-details" class="ve-mt-2" hidden>
			Check your connection or ask the site owner to check these files:
			${this._list}
		</div>`;
		this._toggle = veT`<button type="button" class="ve-btn ve-btn-default" aria-expanded="false" aria-controls="brew-local-details">Details</button>`
			.vee.onClick(() => {
				this._details.hidden = !this._details.hidden;
				this._toggle.setAttribute("aria-expanded", `${!this._details.hidden}`);
			});
		const dismiss = veT`<button type="button" class="ve-btn ve-btn-default">Dismiss</button>`
			.vee.onClick(() => this._wrp.remove());
		this._wrp = veT`<section class="container ve-no-shrink no-print ve-mt-2" aria-label="Book loading">
			<div class="alert alert-warning ve-p-2 ve-mb-0">
				<div class="ve-flex-v-center ve-flex-wrap" style="gap: 6px;">
					${this._status}
					${this._retry}
					${this._toggle}
					${dismiss}
				</div>
				${this._details}
			</div>
		</section>`;
		const nav = document.getElementById("navigation");
		if (nav) nav.after(this._wrp);
		else document.body.prepend(this._wrp);
	}

	render () {
		if (!this._wrp.isConnected) return;
		const reports = [...this._brewUtils].map(it => it.getLocalBrewLoadStatus());
		const failed = reports.flatMap(it => it.failed);
		const recovered = reports.flatMap(it => it.loaded).filter(it => it.isRecovered).length;
		const isRetrying = reports.some(it => it.isRetrying);
		const isMergeFailed = reports.some(it => it.processing === "failed");
		this._hasRetried ||= isRetrying;
		this._retry.disabled = isRetrying;
		this._retry.vee.toggle(!!failed.length);
		this._toggle.vee.toggle(!!failed.length);
		if (!failed.length) {
			this._details.hidden = true;
			this._toggle.setAttribute("aria-expanded", "false");
		}
		this._list.replaceChildren(...failed.map(({url}) => veE({tag: "li", txt: UrlUtil.getFilename(url.split(/[?#]/)[0]) || "Unnamed file"})));

		const books = n => `${n} book${n === 1 ? "" : "s"}`;
		this._status.textContent = isRetrying
			? "Retrying unavailable books..."
			: [
				recovered ? `${books(recovered)} downloaded.` : null,
				failed.length ? `${books(failed.length)} ${this._hasRetried ? "still " : ""}unavailable.` : null,
				isMergeFailed ? "Couldn't combine the loaded books." : null,
				failed.length || isMergeFailed ? "Choices and totals may be incomplete." : null,
				recovered ? "Save your edits before refreshing, then check your choices." : null,
			].filter(Boolean).join(" ");
	}
}
