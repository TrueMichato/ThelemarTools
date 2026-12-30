import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {REPO_ROOT} from "./server.mjs";
import {digest} from "./results.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => fs.readFileSync(path.join(REPO_ROOT, file));

/** Only public responses in a verified, local manifest. Never fetch missing books. */
export function siteFixtures (manifestPath, {interrupt = false} = {}) {
	const files = new Map();
	const redirects = {};
	const manifest = manifestPath ? JSON.parse(fs.readFileSync(manifestPath)) : null;
	const sources = [];
	const index = manifest ? read("homebrew/index.json") : Buffer.from("{\"toImport\":[]}");
	files.set("/homebrew/index.json", index);
	if (manifest) {
		const imports = JSON.parse(index).toImport;
		assert.equal(hash(index), manifest.index, "Local import list differs from public manifest");
		assert.equal(imports.length, manifest.records.length);
		for (const [i, row] of [...manifest.records, ...manifest.indexes].entries()) {
			const bytes = row.name
				? fs.readFileSync(path.join(path.dirname(manifestPath), "r5-indexed", row.name))
				: read(`homebrew/${imports[i]}`);
			assert.equal(hash(bytes), row.hash, `Incorrect fixture ${row.name ?? imports[i]}`);
			if (i < imports.length) {
				assert.deepEqual(JSON.parse(bytes)._meta.sources.map(source => source.json), row.sources);
				sources.push(row.sources);
			}
			if (!row.name) continue;
			const url = new URL(row.url ?? imports[i]);
			const endpoint = `/perf-public/${i}.json`;
			redirects[decodeURIComponent(url.origin + url.pathname)] = endpoint;
			files.set(endpoint, bytes);
		}
	}
	const search = ["search/index.json", "search/index-partnered.json"].map(file => hash(read(file)));
	return {
		redirects,
		sources,
		digest: digest({manifest, search}),
		search,
		serve (req, res) {
			const {pathname} = new URL(req.url, "http://localhost");
			if (!files.has(pathname)) return res.emit("next");
			res.setHeader("Content-Type", "application/json");
			if (interrupt && pathname === "/perf-public/0.json") {
				res.statusCode = 503;
				res.setHeader("Cache-Control", "no-store");
				return res.end("{}");
			}
			res.setHeader("Cache-Control", "public, max-age=600");
			res.end(files.get(pathname));
		},
	};
}

// Rewrite at the transport boundary, not in the import list or DataUtil. Unlike
// page.route this preserves Chromium's HTTP cache and the loader's source IDs.
export function installMirror (redirects) {
	function local (url) {
		if (typeof url !== "string" || !url.startsWith("https://")) return url;
		const parsed = new URL(url);
		const endpoint = redirects[decodeURIComponent(parsed.origin + parsed.pathname)];
		return endpoint ? endpoint + parsed.search : url;
	}
	const open = XMLHttpRequest.prototype.open;
	XMLHttpRequest.prototype.open = function (method, url, ...args) {
		return open.call(this, method, local(url), ...args);
	};
	const request = window.fetch;
	window.fetch = (url, ...args) => request(local(url), ...args);
}

export function checkCatalog (status, sources) {
	assert.equal(status?.processing, "merged", "Incomplete catalog: merge did not succeed");
	assert.deepEqual(status.failed, [], "Incomplete catalog: downloads failed");
	assert.deepEqual(status.loaded.map(row => row.sources), sources, "Incomplete catalog: wrong source IDs or order");
}
