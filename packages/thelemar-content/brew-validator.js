import {UtilAjv} from "5etools-utils/lib/UtilAjv.js";
import {BREW_TARGET} from "./target.js";

export async function brewValidator ({files, scenes, hash}) {
	// Bind the relative paths and every original byte before decoding or compiling any schema.
	const parts = [];
	for (const [name, bytes] of files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
		if (name.includes("\0") || bytes.includes(0)) return {problem: "Unexpected NUL in brew schema input."};
		parts.push(name, "\0", bytes, "\0");
	}
	const digest = await hash(parts);
	if (digest !== BREW_TARGET.brewSha256) return {problem: `Unexpected brew schema set (SHA-256 ${digest}).`};

	let problem = scenes.problem;
	if (!problem) {
		const sceneDigest = await hash([scenes.bytes]);
		if (sceneDigest !== BREW_TARGET.scenesSha256) problem = `Unexpected plutonium-scenes SHA-256 ${sceneDigest}.`;
	}
	const decoder = new TextDecoder("utf-8", {fatal: true});
	const ajv = UtilAjv.getValidator();
	ajv.opts.allErrors = true;
	for (const [name, bytes] of files) ajv.addSchema(JSON.parse(decoder.decode(bytes)), name);
	// Unverified scene definitions reject all values for diagnostics only. No remote resolver.
	ajv.addSchema(problem ? {"$defs": {wallArray: false, lightArray: false}} : JSON.parse(decoder.decode(scenes.bytes)), BREW_TARGET.scenesRef);
	const validate = ajv.getSchema("homebrew.json");
	return {
		problem,
		properties: validate.schema.properties,
		check (book) {
			const valid = validate(book);
			return {status: problem ? "unverified" : valid ? "valid" : "invalid", errors: validate.errors ?? []};
		},
	};
}
