import fs from "node:fs";

const HUB_E2E_DIR = new URL("../../../test/e2e/hub/", import.meta.url);

const getValueImportsFromPlaywright = source => [...source.matchAll(/import\s+(?!type\b)\{([^}]*)\}\s+from\s+["']@playwright\/test["']/g)]
	.flatMap(([, names]) => names.split(",").map(name => name.trim()).filter(name => name && !name.startsWith("type ")))
	.map(name => name.split(/\s+as\s+/)[0]);

describe("Hub Playwright spec contract", () => {
	const specs = fs.readdirSync(HUB_E2E_DIR).filter(name => name.endsWith(".spec.ts")).sort();

	it("finds the Hub specs", () => {
		expect(specs.length).toBeGreaterThan(0);
	});

	it.each(specs)("%s takes test/expect from ./fixtures so the console-error gate runs", spec => {
		const source = fs.readFileSync(new URL(spec, HUB_E2E_DIR), "utf8");
		expect(getValueImportsFromPlaywright(source)).toEqual([]);
		expect(source).not.toMatch(/import\s+\*\s+as\s+\w+\s+from\s+["']@playwright\/test["']/);
		expect(source).not.toMatch(/require\(\s*["']@playwright\/test["']\s*\)/);
		expect(source).toMatch(/import\s+\{[^}]*\btest\b[^}]*\}\s+from\s+["']\.\/fixtures["']/);
	});
});
