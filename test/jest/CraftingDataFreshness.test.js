import fs from "fs";
import {execFileSync} from "child_process";

describe("Crafting data freshness", () => {
	const fullPath = "data/crafting.json";
	const materialsPath = "data/generated/gendata-item-materials.json";

	it("ships only the full catalog's item materials and resonances at sheet startup", () => {
		const {itemMaterial, draconicResonance} = JSON.parse(fs.readFileSync(fullPath, "utf8"));
		expect(itemMaterial.length).toBeGreaterThan(0);
		expect(draconicResonance.length).toBeGreaterThan(0);
		expect(JSON.parse(fs.readFileSync(materialsPath, "utf8"))).toEqual({itemMaterial, draconicResonance});
	});

	it("matches both outputs of one offline generator run", () => {
		const committed = new Map([fullPath, materialsPath].map(file => [file, fs.readFileSync(file, "utf8")]));
		try {
			execFileSync(process.execPath, ["node/generate-crafting-data.js", "--offline"], {stdio: "pipe"});
			for (const [file, previous] of committed) {
				const regenerated = fs.readFileSync(file, "utf8");
				if (regenerated === previous) continue;

				const counts = text => Object.entries(JSON.parse(text))
					.filter(([, value]) => Array.isArray(value))
					.map(([key, value]) => `${key} ${value.length}`).join(", ");
				throw new Error(
					`${file} is stale — run \`npm run gen:crafting\` and commit both outputs together.\n`
					+ `  committed: ${counts(previous)}\n`
					+ `  fresh:     ${counts(regenerated)}`,
				);
			}
		} finally {
			// An interrupted run may have written only the first file.
			for (const [file, previous] of committed) fs.writeFileSync(file, previous, "utf8");
		}
	}, 120_000);
});
