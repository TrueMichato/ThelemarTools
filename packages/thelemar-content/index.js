import {randomUUID} from "node:crypto";
import {readFileSync, statSync} from "node:fs";
import {basename} from "node:path";
import {fileURLToPath} from "node:url";
import {hash, loadBrewProfile} from "./brew-profile.js";
import {ITEM_COMPOSITION_SCHEMA_PATH} from "./composition.js";
import {loadParentIndexes, PARENT_KINDS} from "./inspection-input.js";
import {compatibilityReporter} from "./reporter.js";

export {BREW_TARGET} from "./target.js";

async function loadComposition () {
	try {
		const {default: Ajv2020} = await import("ajv/dist/2020.js");
		const schema = JSON.parse(readFileSync(new URL(`../../${ITEM_COMPOSITION_SCHEMA_PATH}`, import.meta.url), "utf8"));
		return {validate: new Ajv2020({allErrors: true}).compile(schema)};
	} catch (error) {
		if (!["ENOENT", "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error.code)) throw error;
		return {problem: error.message};
	}
}

function referenceFiles (paths = [], kind) {
	return paths.map(path => {
		const name = basename(path instanceof URL ? fileURLToPath(path) : path);
		const stat = statSync(path);
		if (!stat.isFile()) throw new TypeError(`Expected a local ${kind} reference file: ${name}.`);
		return {name, size: stat.size, arrayBuffer: () => readFileSync(path)};
	});
}

export async function createCompatibilityReporter (options = {}) {
	const references = {};
	for (const kind of PARENT_KINDS) references[`${kind}ReferenceFiles`] = referenceFiles(options[`${kind}ReferencePaths`], kind);
	const indexes = await loadParentIndexes(references);
	return compatibilityReporter(await loadBrewProfile(options.scenesPath), await loadComposition(), indexes);
}

export async function createItemConverter ({scenesPath} = {}) {
	const {itemConverter} = await import("./items.js");
	const {canonical} = await import("./item-format.js");
	return itemConverter({
		profile: await loadBrewProfile(scenesPath),
		composition: await loadComposition(),
		newId: randomUUID,
		withDigests: (values, done) => done(values.map(value => hash([canonical(value)]))),
	});
}
