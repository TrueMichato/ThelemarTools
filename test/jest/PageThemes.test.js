import * as sass from "sass";
import {PAGE_THEMES, createPageThemeModel} from "../../js/shared/page-themes.js";

const mkStorage = (init = {}) => {
	const map = new Map(Object.entries(init));
	return {
		map,
		getItem: k => (map.has(k) ? map.get(k) : null),
		setItem: (k, v) => map.set(k, `${v}`),
		removeItem: k => map.delete(k),
	};
};

describe("shared page theme model", () => {
	const ew = createPageThemeModel({storageKey: "ewc-theme", datasetKey: "ewcTheme"});
	const jt = createPageThemeModel({storageKey: "jt-theme", datasetKey: "jtTheme"});

	test("two pages keep separate choices and attributes", () => {
		const storage = mkStorage();
		expect(ew.setStored("forge", storage)).toBe(true);
		expect(jt.setStored("parchment", storage)).toBe(true);
		expect(ew.getStored(storage)).toBe("forge");
		expect(jt.getStored(storage)).toBe("parchment");

		const root = {dataset: {}};
		ew.apply(root, "forge");
		jt.apply(root, "parchment");
		jt.apply(root, "default");
		expect(root.dataset).toEqual({ewcTheme: "forge"});
		expect(jt.attribute).toBe("data-jt-theme");
	});

	test("an invalid id falls back to the default and is never stored", () => {
		const storage = mkStorage({"jt-theme": "neon"});
		expect(jt.getStored(storage)).toBe("default");
		expect(jt.setStored("neon", storage)).toBe(false);
		expect(storage.map.get("jt-theme")).toBe("neon");
		const root = {dataset: {jtTheme: "arcane"}};
		expect(jt.apply(root, "neon")).toBe("default");
		expect("jtTheme" in root.dataset).toBe(false);
	});

	test("choosing the default removes only this page's key", () => {
		const storage = mkStorage({"jt-theme": "forest", "ewc-theme": "arcane"});
		expect(jt.setStored("default", storage)).toBe(true);
		expect(storage.map.has("jt-theme")).toBe(false);
		expect(storage.map.get("ewc-theme")).toBe("arcane");
	});

	test("rejects a missing storage key or a non-camelCase dataset key", () => {
		expect(() => createPageThemeModel({datasetKey: "jtTheme"})).toThrow(/storageKey/);
		expect(() => createPageThemeModel({storageKey: "jt-theme", datasetKey: "data-jt-theme"})).toThrow(/datasetKey/);
	});
});

describe("shared page theme stylesheet", () => {
	const compile = src => sass.compileString(src, {loadPaths: ["scss"], style: "expanded"}).css;

	test("the Sass map has every JS palette, each with the same day and night swatches", () => {
		const css = compile(`
			@use "sass:map";
			@use "includes/page-themes";
			$ref: map.keys(map.get(page-themes.$palettes, "default", "day"));
			@each $id, $modes in page-themes.$palettes {
				.p-#{$id} { --modes: #{map.keys($modes)}; --day: #{map.keys(map.get($modes, "day"))}; --night: #{map.keys(map.get($modes, "night"))}; --ref: #{$ref}; }
			}
		`);
		const blocks = [...css.matchAll(/\.p-([\w-]+) \{\s*--modes: ([^;]+);\s*--day: ([^;]+);\s*--night: ([^;]+);\s*--ref: ([^;]+);/g)];
		expect(blocks.map(m => m[1])).toEqual(PAGE_THEMES.map(it => it.id));
		blocks.forEach(([, , modes, day, night, ref]) => {
			expect(modes).toBe("night, day");
			expect(day).toBe(ref);
			expect(night).toBe(ref);
		});
	});

	test("the mixin maps swatches onto a page's tokens, default first and each theme's night after its day", () => {
		const css = compile(`
			@use "includes/page-themes";
			@include page-themes.themes(".pg", "data-pg-theme", (base: --pg-base, accent: --pg-accent, scheme: true));
		`);
		const selectors = [...css.matchAll(/^([.\w][^{}]*?) \{/gm)].map(m => m[1]);
		expect(selectors).toEqual(PAGE_THEMES.flatMap(({id}) => {
			const sel = id === "default" ? ".pg" : `.pg[data-pg-theme=${id}]`;
			return [sel, `.ve-night-mode ${sel}`];
		}));
		expect(css).toMatch(/\.ve-night-mode \.pg\[data-pg-theme=forest\] \{\s*--pg-base: #0d1610;\s*--pg-accent: #8fd16a;\s*color-scheme: dark;/);
		expect(css).toMatch(/\.pg\[data-pg-theme=forest\] \{\s*--pg-base: #e9efe4;\s*--pg-accent: #2e6b1f;\s*color-scheme: light;/);
	});

	test("an unknown swatch is a compile error", () => {
		expect(() => compile(`@use "includes/page-themes"; @include page-themes.themes(".pg", "data-pg-theme", (glow: --pg-glow));`)).toThrow(/no swatch glow/);
	});
});
