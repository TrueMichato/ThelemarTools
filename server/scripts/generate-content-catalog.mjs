import crypto from "node:crypto";
import {existsSync} from "node:fs";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";

import {
	getSiteBrewCatalogDocument,
	getSiteBrewIndexEntries,
	pBuildCampaignContentSiteCatalog,
} from "../src/campaign-content-policy.js";

// Usage: node server/scripts/generate-content-catalog.mjs [--refresh] [--offline]
//   --refresh  re-download every site-index brew URL even when a cached copy exists
//   --offline  never touch the network; fail if any site-index brew URL is not cached
const args = new Set(process.argv.slice(2));
const isRefresh = args.has("--refresh");
const isOffline = args.has("--offline");
if (isRefresh && isOffline) throw new Error(`--refresh and --offline cannot be combined.`);

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const cacheDir = `${repoRoot}.cache/site-brew`;
const dataDir = fileURLToPath(new URL("../data/", import.meta.url));
const catalogPath = `${dataDir}campaign-content-site-catalog.json`;
const manifestPath = `${dataDir}campaign-content-site-brews.json`;
const FETCH_CONCURRENCY = 6;
const log = line => process.stdout.write(`${line}\n`);
const logError = line => process.stderr.write(`${line}\n`);

const getSha256 = text => crypto.createHash("sha256").update(text).digest("hex");
const getSiteBrewCachePath = url => `${cacheDir}/${getSha256(url).slice(0, 16)}.json`;

async function pLoadSiteBrew (url) {
	const cachePath = getSiteBrewCachePath(url);
	if (!isRefresh && existsSync(cachePath)) return {origin: "cached", text: await readFile(cachePath, "utf8")};
	if (isOffline) throw new Error(`not cached at ${cachePath} and running with --offline`);
	const response = await fetch(url);
	if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
	const text = await response.text();
	// Parse before caching so an HTML error page or truncated body never poisons the cache.
	JSON.parse(text);
	await mkdir(cacheDir, {recursive: true});
	await writeFile(cachePath, text, "utf8");
	return {origin: "fetched", text};
}

const index = JSON.parse(await readFile(`${repoRoot}homebrew/index.json`, "utf8"));
const entries = getSiteBrewIndexEntries(index);
const urls = entries.filter(entry => entry.kind === "url").map(entry => entry.url);
const results = new Array(urls.length);
const failures = [];
let nextIx = 0;
await Promise.all(Array.from({length: Math.min(FETCH_CONCURRENCY, urls.length)}, async () => {
	while (nextIx < urls.length) {
		const ix = nextIx++;
		const url = urls[ix];
		try {
			const {origin, text} = await pLoadSiteBrew(url);
			results[ix] = {origin, url, sha256: getSha256(text), document: getSiteBrewCatalogDocument(JSON.parse(text))};
		} catch (error) {
			failures.push(`${url}: ${error.message}`);
		}
	}
}));

log(`Site brew index: ${entries.length} toImport entries (${entries.length - urls.length} local, ${urls.length} URL).`);
for (const result of results.filter(Boolean)) log(`  ${result.origin.padEnd(7)} ${result.url}`);
if (failures.length) {
	logError(`\nFailed to load ${failures.length} site-index brew URL(s); nothing was written:`);
	for (const failure of failures) logError(`  ${failure}`);
	process.exit(1);
}
const cachedCount = results.filter(result => result.origin === "cached").length;
if (cachedCount) {
	log(`\nCaveat: ${cachedCount} URL brew(s) came from ${cacheDir}; run with --refresh to pick up upstream changes.`);
}

const manifest = {
	version: 1,
	brews: results.map(({url, sha256, document}) => ({url, sha256, document})),
};
const catalog = await pBuildCampaignContentSiteCatalog({siteBrewManifest: manifest});

await mkdir(dataDir, {recursive: true});
await writeFile(manifestPath, `${JSON.stringify(manifest, null, "\t")}\n`, "utf8");
await writeFile(catalogPath, `${JSON.stringify(catalog, null, "\t")}\n`, "utf8");
log(`Wrote ${catalog.sources.length} sources and ${catalog.species.length} species to ${catalogPath}.`);

await import("./generate-item-award-catalog.mjs");
