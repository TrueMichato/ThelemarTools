import fs from "fs";
import path from "path";

import Ajv2020 from "ajv/dist/2020.js";
import {ITEM_COMPOSITION_SCHEMA_PATH} from "../packages/thelemar-content/composition.js";

export * from "../packages/thelemar-content/composition.js";

function getItemCompositionValidator () {
	const schema = JSON.parse(fs.readFileSync(ITEM_COMPOSITION_SCHEMA_PATH, "utf8"));
	return new Ajv2020({allErrors: true}).compile(schema);
}

function listJsonFiles (dir) {
	return fs.readdirSync(dir, {withFileTypes: true})
		.flatMap(entry => {
			const filePath = path.join(dir, entry.name);
			if (entry.isDirectory()) return listJsonFiles(filePath);
			return entry.isFile() && entry.name.endsWith(".json") ? [filePath] : [];
		});
}

export {
	getItemCompositionValidator,
	listJsonFiles,
};
