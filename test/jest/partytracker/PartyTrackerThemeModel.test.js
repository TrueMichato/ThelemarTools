import * as sass from "sass";
import {PAGE_THEMES} from "../../../js/shared/page-themes.js";
import {PT_THEMES, PT_THEME_DEFAULT, PT_THEME_STORAGE_KEY, themeModel, themeRoot} from "../../../js/partytracker/partytracker-theme-model.js";

const mkStorage = (init = {}) => {
	const map = new Map(Object.entries(init));
	return {
		map,
		getItem: k => (map.has(k) ? map.get(k) : null),
		setItem: (k, v) => map.set(k, `${v}`),
		removeItem: k => map.delete(k),
	};
};

describe("Party Tracker theme binding", () => {
	test("stores under its own key and themes #pt-root through data-pt-theme", () => {
		expect(PT_THEME_STORAGE_KEY).toBe("partyTracker.theme");
		expect(themeModel.storageKey).toBe(PT_THEME_STORAGE_KEY);
		expect(themeModel.attribute).toBe("data-pt-theme");
		expect(PT_THEME_DEFAULT).toBe("default");
	});

	test("keeps its choice apart from the Journey Tracker's", () => {
		const storage = mkStorage({"jt-theme": "forest"});
		expect(themeModel.setStored("arcane", storage)).toBe(true);
		expect(themeModel.getStored(storage)).toBe("arcane");
		expect(storage.map.get("jt-theme")).toBe("forest");
		expect(themeModel.setStored("default", storage)).toBe(true);
		expect(storage.map.has(PT_THEME_STORAGE_KEY)).toBe(false);
		expect(storage.map.get("jt-theme")).toBe("forest");
	});

	test("applies a theme and clears the attribute for the default or an unknown id", () => {
		const root = {dataset: {}};
		expect(themeModel.apply(root, "forge")).toBe("forge");
		expect(root.dataset).toEqual({ptTheme: "forge"});
		expect(themeModel.apply(root, "neon")).toBe("default");
		expect(root.dataset).toEqual({});
	});

	test("offers every shared theme, in shared order, with picker copy and swatches for both modes", () => {
		expect(PT_THEMES.map(t => t.id)).toEqual(PAGE_THEMES.map(t => t.id));
		const hex = /^#[0-9a-f]{6}$/;
		for (const t of PT_THEMES) {
			expect(t.name).toEqual(expect.any(String));
			expect(t.desc.length).toBeGreaterThan(10);
			for (const mode of ["day", "night"]) {
				expect(t.swatches[mode]).toHaveLength(3);
				t.swatches[mode].forEach(c => expect(c).toMatch(hex));
			}
		}
		expect(PT_THEMES[0].name).toBe("Lamp-lit");
		expect(Object.isFrozen(PT_THEMES[0])).toBe(true);
	});

	test("finds the page root in a document, and tolerates no document", () => {
		const el = {id: "pt-root"};
		expect(themeRoot({getElementById: id => (id === "pt-root" ? el : null)})).toBe(el);
		expect(themeRoot(null)).toBeNull();
	});
});

describe("Party Tracker stylesheet", () => {
	const css = sass.compileString(`@use "partytracker";`, {loadPaths: ["scss"], style: "expanded"}).css;
	const blockFor = (selectorFragment) => {
		const i = css.indexOf(selectorFragment);
		if (i < 0) return null;
		return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
	};

	test("every non-default theme has a night and a day block", () => {
		for (const {id} of PAGE_THEMES.filter(t => t.id !== "default")) {
			const sel = `[data-pt-theme=${id}]`;
			const hits = css.split(sel).length - 1;
			expect({id, hits: hits >= 2}).toEqual({id, hits: true});
			expect(css).toMatch(new RegExp(`:where\\(html:not\\(\\.ve-night-mode\\)\\)\\s+:where\\(#pt-root, #pt-root \\.pt-thm-pv\\)\\[data-pt-theme=${id}\\]`));
		}
	});

	test("each theme sets its own display face and atmosphere", () => {
		for (const {id} of PAGE_THEMES.filter(t => t.id !== "default")) {
			const block = blockFor(`:where(#pt-root, #pt-root .pt-thm-pv)[data-pt-theme=${id}]`);
			expect(block).toMatch(/--a-display:/);
			expect(block).toMatch(/--pt-atmos:/);
		}
		expect(blockFor(`:where(#pt-root, #pt-root .pt-thm-pv)[data-pt-theme=contrast]`)).toMatch(/--pt-atmos:\s*none/);
	});

	test("headings and big numerals follow the theme's display face; no rule hard-codes a font family", () => {
		const outsideFontFace = css.replace(/@font-face\s*\{[^}]*\}/g, "");
		const families = [...outsideFontFace.matchAll(/font-family:\s*([^;]+);/g)].map(m => m[1].trim());
		expect(families.filter(f => !/^(var\(--[\w-]+\)|inherit)$/.test(f))).toEqual([]);
		// Every rule whose selector ends in `sel` (so `.hero__hp small` doesn't count as `.hero__hp`) and sets a family.
		const familiesOf = sel => [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
			.filter(([, selector, body]) => selector.split(",").some(x => x.trim().endsWith(sel)) && /font-family:/.test(body))
			.map(([, , body]) => body.match(/font-family:\s*([^;]+);/)[1].trim());
		for (const sel of [".top h1", ".pt-thm-pv__h", ".dr__head h2", ".hero__hp", ".st--big .st__v", ".gf__big", ".hwin__name"]) {
			expect({sel, families: familiesOf(sel)}).toEqual({sel, families: ["var(--a-display)"]});
		}
		expect(css).not.toMatch(/--a-title:/);
	});

	test("the atmosphere layer is switched off under reduced motion", () => {
		const rm = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
		expect(rm).toMatch(/#pt-root::before\s*\{\s*display:\s*none/);
	});

	test("Settings is a fixed overlay, so opening it never reflows the table", () => {
		expect(blockFor("#pt-root .drawer--overlay")).toMatch(/position:\s*fixed/);
	});
});
