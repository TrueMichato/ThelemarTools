import fs from "fs";
import path from "path";

import {Uf} from "5etools-utils";
import {UtilAjv} from "5etools-utils/lib/UtilAjv.js";

const COMBAT_METHOD_SCHEMA_PATH = "schema/site/combatmethods.json";
const COMBAT_METHOD_DATA_PATH = "data/combatmethods.json";
const COMBAT_METHOD_BREW_PATH = "homebrew/TravelersGuidetoThelemar.json";
const UTILS_SCHEMA_DIR = "node_modules/5etools-utils/schema/site";

let _VALIDATE = null;

function getCombatMethodValidator () {
	if (_VALIDATE) return _VALIDATE;

	const ajv = UtilAjv.getValidator();
	for (const filePath of Uf.listJsonFiles(UTILS_SCHEMA_DIR)) {
		const relativeFilePath = path.relative(UTILS_SCHEMA_DIR, filePath).replace(/\\/g, "/");
		if (relativeFilePath === "combatmethods.json") continue;
		ajv.addSchema(JSON.parse(fs.readFileSync(filePath, "utf8")), relativeFilePath);
	}

	const schema = JSON.parse(fs.readFileSync(COMBAT_METHOD_SCHEMA_PATH, "utf8"));
	_VALIDATE = ajv.compile(schema);
	return _VALIDATE;
}

function getCombatMethodSchemaErrors ({data, filePath, validate = getCombatMethodValidator()}) {
	if (validate(data)) return [];

	return (validate.errors || [])
		.map(error => `${filePath}${error.instancePath || "/"} ${error.message}`);
}

function getCombatMethodIdentityErrors ({data, filePath}) {
	const seen = new Set();
	const errors = [];

	for (const method of data.combatMethod || []) {
		const uid = `${method.name || ""}|${method.source || ""}`.toLowerCase();
		if (!seen.has(uid)) {
			seen.add(uid);
			continue;
		}
		errors.push(`${filePath} contains duplicate combat method UID "${method.name}|${method.source}".`);
	}

	return errors;
}

const RENDER_JS_PATH = "js/render.js";

// Code-named groups (BM/BMD/BSG/MB) must use their full names; the character sheet and the
// tradition colours (`Parser.CM_TRADITION_TO_CSS_CLASS`) key on these.
const KNOWN_COMBAT_TRADITIONS = new Set([
	"Ace Starfighter", "Adamant Mountain", "Arcane Knight", "Basic Methods", "Beast Unity",
	"Biting Zephyr", "Blazing Starglaive", "Comedic Jabs", "Dueling Methods", "Eldritch Blackguard",
	"Gallant Heart", "Mindful Body", "Mirror's Glint", "Mist and Shade", "Rapid Current",
	"Razor's Edge", "Sanguine Knot", "Spirited Steed", "Tempered Iron", "Tooth and Claw",
	"Unending Wheel", "Unerring Hawk",
]);

let _KNOWN_TAGS = null;

function getKnownRendererTags () {
	if (_KNOWN_TAGS) return _KNOWN_TAGS;
	const src = fs.readFileSync(RENDER_JS_PATH, "utf8");
	_KNOWN_TAGS = new Set([...src.matchAll(/^\s*tagName = "(\w+)";/gm)].map(m => m[1]));
	return _KNOWN_TAGS;
}

function getCombatMethodSemanticErrors ({data, filePath, knownTags = getKnownRendererTags()}) {
	const errors = [];

	for (const method of data.combatMethod || []) {
		const label = `${filePath} "${method.name}"`;
		const entriesJson = JSON.stringify(method.entries || []);

		if (!KNOWN_COMBAT_TRADITIONS.has(method.tradition)) errors.push(`${label} has unknown tradition "${method.tradition}".`);
		if (!method.actionType) errors.push(`${label} is missing "actionType".`);
		if (!method.isStance && (/\bStance\b/.test(method.name) || /\b(?:take|enter) (?:this|a)\b[^.]{0,20}\bstance\b/i.test(entriesJson))) {
			errors.push(`${label} reads as a stance but lacks "isStance": true.`);
		}
		for (const [, tag] of entriesJson.matchAll(/\{@(\w+)/g)) {
			if (!knownTags.has(tag)) errors.push(`${label} uses unknown tag "{@${tag}".`);
		}
	}

	return errors;
}

function getCombatMethodCorpusErrors () {
	const validate = getCombatMethodValidator();
	const dataSite = JSON.parse(fs.readFileSync(COMBAT_METHOD_DATA_PATH, "utf8"));
	const dataBrewRaw = JSON.parse(fs.readFileSync(COMBAT_METHOD_BREW_PATH, "utf8"));
	const dataBrew = {combatMethod: dataBrewRaw.combatMethod || []};

	return [
		...getCombatMethodSchemaErrors({data: dataSite, filePath: COMBAT_METHOD_DATA_PATH, validate}),
		...getCombatMethodIdentityErrors({data: dataSite, filePath: COMBAT_METHOD_DATA_PATH}),
		...getCombatMethodSchemaErrors({data: dataBrew, filePath: `${COMBAT_METHOD_BREW_PATH}#combatMethod`, validate}),
		...getCombatMethodIdentityErrors({data: dataBrew, filePath: `${COMBAT_METHOD_BREW_PATH}#combatMethod`}),
		...getCombatMethodSemanticErrors({data: dataBrew, filePath: `${COMBAT_METHOD_BREW_PATH}#combatMethod`}),
	];
}

export {
	COMBAT_METHOD_DATA_PATH,
	COMBAT_METHOD_SCHEMA_PATH,
	getCombatMethodCorpusErrors,
	getCombatMethodIdentityErrors,
	getCombatMethodSchemaErrors,
	getCombatMethodSemanticErrors,
	getCombatMethodValidator,
	KNOWN_COMBAT_TRADITIONS,
};
