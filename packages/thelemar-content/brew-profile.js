import {createHash} from "node:crypto";
import {readFileSync, readdirSync} from "node:fs";
import {BREW_TARGET} from "./target.js";

const UTILS = new URL("../../node_modules/5etools-utils/", import.meta.url);

export {BREW_TARGET};

export function hash (parts) {
	const sha = createHash("sha256");
	for (const part of parts) sha.update(part);
	return sha.digest("hex");
}

function readBrew () {
	const version = JSON.parse(readFileSync(new URL("package.json", UTILS), "utf8")).version;
	if (version !== BREW_TARGET.packageVersion) return {problem: `Installed 5etools-utils version: ${version}.`};

	const dir = new URL("schema/brew/", UTILS);
	const names = readdirSync(dir, {recursive: true}).map(name => name.replaceAll("\\", "/")).filter(name => name.endsWith(".json"));
	return {files: names.map(name => [name, readFileSync(new URL(name, dir))])};
}

function readScenes (scenesPath) {
	if (!scenesPath) return {problem: "No local plutonium-scenes schema supplied."};
	try {
		return {bytes: readFileSync(scenesPath)};
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
		return {problem: `Missing plutonium-scenes schema: ${scenesPath}.`};
	}
}

export async function loadBrewProfile (scenesPath) {
	try {
		const {files, problem} = readBrew();
		if (problem) return {problem};
		const {brewValidator} = await import("./brew-validator.js");
		return await brewValidator({files, scenes: readScenes(scenesPath), hash});
	} catch (error) {
		if (!["ENOENT", "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error.code) && !error.missingRef) throw error;
		return {problem: error.message};
	}
}
