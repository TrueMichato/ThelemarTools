import {readFileSync} from "node:fs";
import {parseArgs} from "node:util";
import {createCompatibilityReporter} from "./index.js";
import {PARENT_KINDS, readJsonFile} from "./inspection-input.js";

const {positionals, values} = parseArgs({
	allowPositionals: true,
	options: {
		scenes: {type: "string"},
		...Object.fromEntries(PARENT_KINDS.map(kind => [`${kind}-reference`, {type: "string", multiple: true}])),
	},
});
if (positionals.length !== 1) throw new Error(`Usage: node packages/thelemar-content/cli.js BOOK.json [--scenes shared.json] ${PARENT_KINDS.map(kind => `[--${kind}-reference FILE.json]…`).join(" ")}`);
const book = await readJsonFile({arrayBuffer: () => readFileSync(positionals[0])});
const inspect = await createCompatibilityReporter({
	scenesPath: values.scenes,
	...Object.fromEntries(PARENT_KINDS.map(kind => [`${kind}ReferencePaths`, values[`${kind}-reference`]])),
});
const report = inspect(book);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (report.schemaStatus === "unverified") process.exitCode = 2;
else if (report.schemaStatus === "invalid" || report.findings.some(it => it.disposition === "blocked")) process.exitCode = 1;
else if (report.findings.some(it => it.code.startsWith("unverified-"))) process.exitCode = 2;
