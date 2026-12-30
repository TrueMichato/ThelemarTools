import {readFileSync} from "node:fs";
import {parseArgs} from "node:util";
import {createCompatibilityReporter} from "./index.js";
import {readJsonFile} from "./inspection-input.js";

const {positionals, values} = parseArgs({
	allowPositionals: true,
	options: {
		scenes: {type: "string"},
		"spell-reference": {type: "string", multiple: true},
		"subclass-reference": {type: "string", multiple: true},
	},
});
if (positionals.length !== 1) throw new Error("Usage: node packages/thelemar-content/cli.js BOOK.json [--scenes shared.json] [--spell-reference SPELLS.json]… [--subclass-reference CLASSES.json]…");
const book = await readJsonFile({arrayBuffer: () => readFileSync(positionals[0])});
const inspect = await createCompatibilityReporter({
	scenesPath: values.scenes,
	spellReferencePaths: values["spell-reference"],
	subclassReferencePaths: values["subclass-reference"],
});
const report = inspect(book);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (report.schemaStatus === "unverified") process.exitCode = 2;
else if (report.schemaStatus === "invalid" || report.findings.some(it => it.disposition === "blocked")) process.exitCode = 1;
else if (report.findings.some(it => it.code.startsWith("unverified-"))) process.exitCode = 2;
