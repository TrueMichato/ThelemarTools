import {createHash} from "node:crypto";
import {readFileSync, readdirSync} from "node:fs";

const UTILS = new URL("../../node_modules/5etools-utils/", import.meta.url);
const SCENES_REF = "https://raw.githubusercontent.com/TheGiddyLimit/plutonium-scenes/main/test/schema/shared.json";
const SCENES_REVISION = "52c8c8538b721044a7445ac8eee7414800cea7fc";

export const BREW_TARGET = Object.freeze({
	id: "5etools-utils@0.16.43/schema/brew/homebrew.json",
	packageVersion: "0.16.43",
	schemaVersion: "1.14.1",
	brewSha256: "d0f59d17ce4bb0a4199d9a0dcde3410575663b9df5623429c86fdb76252d6fc4",
	scenesRef: SCENES_REF,
	scenesUrl: SCENES_REF.replace("/main/", `/${SCENES_REVISION}/`),
	scenesSha256: "67dc3712f36630c92abbd294503654543d06b4b4029312eb4e4c5f4834c4762a",
});

function readBrew () {
	const version = JSON.parse(readFileSync(new URL("package.json", UTILS), "utf8")).version;
	if (version !== BREW_TARGET.packageVersion) return {problem: `Installed 5etools-utils version: ${version}.`};

	// Bind every schema, including sibling and transitive references, before parsing any of them.
	const dir = new URL("schema/brew/", UTILS);
	const names = readdirSync(dir, {recursive: true}).map(name => name.replaceAll("\\", "/")).filter(name => name.endsWith(".json")).sort();
	const hash = createHash("sha256");
	const files = names.map(name => {
		const bytes = readFileSync(new URL(name, dir));
		hash.update(name).update("\0").update(bytes).update("\0");
		return [name, bytes];
	});
	const digest = hash.digest("hex");
	if (digest !== BREW_TARGET.brewSha256) return {problem: `Unexpected brew schema set (SHA-256 ${digest}).`};
	return {files};
}

function readScenes (scenesPath) {
	if (!scenesPath) return {problem: "No local plutonium-scenes schema supplied."};
	let bytes;
	try {
		bytes = readFileSync(scenesPath);
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
		return {problem: `Missing plutonium-scenes schema: ${scenesPath}.`};
	}
	const digest = createHash("sha256").update(bytes).digest("hex");
	if (digest !== BREW_TARGET.scenesSha256) return {problem: `Unexpected plutonium-scenes SHA-256 ${digest}.`};
	return {schema: JSON.parse(bytes)};
}

export async function loadBrewProfile (scenesPath) {
	try {
		const {files, problem} = readBrew();
		if (problem) return {problem};
		const {UtilAjv} = await import(new URL("lib/UtilAjv.js", UTILS).href);
		const ajv = UtilAjv.getValidator();
		ajv.opts.allErrors = true;
		for (const [name, bytes] of files) ajv.addSchema(JSON.parse(bytes), name);

		const scenes = readScenes(scenesPath);
		// Without the pin, fail closed at the two scene references. This run can only
		// produce diagnostics, never a schema verdict (even for a scene-free book).
		ajv.addSchema(scenes.schema ?? {"$defs": {wallArray: false, lightArray: false}}, SCENES_REF);
		const validate = ajv.getSchema("homebrew.json");
		return {
			problem: scenes.problem,
			properties: validate.schema.properties,
			check (book) {
				const valid = validate(book);
				return {
					status: scenes.problem ? "unverified" : valid ? "valid" : "invalid",
					errors: validate.errors ?? [],
				};
			},
		};
	} catch (error) {
		if (!["ENOENT", "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error.code) && !error.missingRef) throw error;
		return {problem: error.message};
	}
}
