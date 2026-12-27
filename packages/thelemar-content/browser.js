import Ajv2020 from "ajv/dist/2020.js";
import compositionSchema from "../../schema/site/item-composition.json" with {type: "json"};
import {brewValidator} from "./brew-validator.js";
import {canonical} from "./item-format.js";
import {itemConverter} from "./items.js";
import {compatibilityReporter} from "./reporter.js";

const REMEDY = "Select the locked 5etools-utils 0.16.43 schema/brew folder and matching shared.json locally. No files are fetched.";
const composition = {validate: new Ajv2020({allErrors: true}).compile(compositionSchema)};
const encoder = new TextEncoder();

function jsonNumber (key, value) {
	if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
		throw new TypeError(`Cannot preserve the number in ${key || "this document"} safely.`);
	}
	return value;
}

export async function readJsonFile (file) {
	const text = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer());
	return JSON.parse(text, jsonNumber);
}

export function jsonBlob (value) {
	const text = JSON.stringify(value, jsonNumber, 2);
	if (text === undefined) throw new TypeError("Expected a JSON value.");
	return new Blob([`${text}\n`], {type: "application/json"});
}

async function sha256 (bytes) {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function loadProfile (brewFiles, scenesFile) {
	if (!brewFiles?.length) return {problem: "Local target schemas not supplied."};
	if (!globalThis.crypto?.subtle) return {problem: "Open this workspace over HTTPS or localhost to verify local schemas."};
	try {
		const json = Array.from(brewFiles).filter(file => file.name.endsWith(".json"));
		const files = await Promise.all(json.map(async file => {
			const name = file.webkitRelativePath ? file.webkitRelativePath.replace(/^[^/]*\//, "") : file.name;
			return [name, new Uint8Array(await file.arrayBuffer())];
		}));
		const scenes = scenesFile ? {bytes: new Uint8Array(await scenesFile.arrayBuffer())} : {problem: "No local plutonium-scenes schema supplied."};
		return await brewValidator({files, scenes, hash: async parts => sha256(await new Blob(parts).arrayBuffer())});
	} catch (error) {
		if (!(error instanceof DOMException) && !error.missingRef) throw error;
		return {problem: `Cannot read the local target profile: ${error.message}`};
	}
}

export async function createBrowserCompatibilityReporter ({brewFiles, scenesFile} = {}) {
	const profile = await loadProfile(brewFiles, scenesFile);
	// Only an absent brew validator needs a browser-specific remedy instead of npm ci.
	return compatibilityReporter(profile.check ? profile : {...profile, remedy: REMEDY}, composition);
}

export async function createBrowserItemConverter ({brewFiles, scenesFile} = {}) {
	if (!globalThis.crypto?.subtle || !globalThis.crypto.randomUUID) throw new Error("Open this editor over HTTPS or localhost to use Web Crypto.");
	const engine = itemConverter({
		profile: {...await loadProfile(brewFiles, scenesFile), remedy: REMEDY},
		composition,
		newId: () => crypto.randomUUID(),
		withDigests: async (values, done) => done(await Promise.all(values.map(value => sha256(encoder.encode(canonical(value)))))),
	});
	const {newId, ...operations} = engine;
	return {newId, ...Object.fromEntries(Object.entries(operations).map(([name, fn]) => [name, async (...args) => fn(...args)]))};
}
