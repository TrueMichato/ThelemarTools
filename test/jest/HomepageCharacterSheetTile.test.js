import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

const CHARACTER_SHEET_LINKS = [...HTML.matchAll(/<a\b[^>]*\bhome__btn-page\b[^>]*href="charactersheet\.html"[^>]*>[\s\S]*?<\/a>/g)]
	.map(match => ({html: match[0], index: match.index}));

const getClassNames = anchor => anchor.match(/\bclass="([^"]*)"/)?.[1].split(/\s+/) || [];

const getInnerMarkup = anchor => anchor
	.replace(/^<a\b[^>]*>/, "")
	.replace(/<\/a>$/, "")
	.trim();

const getVisibleLabel = anchor => anchor
	.match(/<h4\b[^>]*>([\s\S]*?)<\/h4>/)?.[1]
	.replace(/<br\s*\/?>/g, " ")
	.replace(/<[^>]+>/g, "")
	.replace(/\s+/g, " ")
	.trim();

describe("standalone homepage", () => {
	it("offers all four tasks as direct links before the directory", () => {
		const tasks = HTML.match(/<nav class="home__tasks"[^>]*>([\s\S]*?)<\/nav>/);
		expect(tasks).not.toBeNull();
		expect(tasks.index).toBeLessThan(HTML.indexOf("home__split--players"));
		const links = [...tasks[1].matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
		expect(links.map(([, href, label]) => [href, label.replace(/<[^>]+>/g, "").trim()])).toEqual([
			["charactersheet.html", "Create or resume a character"],
			["partytracker.html", "Run my party"],
			["journeytracker.html", "Continue journey"],
			["search.html", "Search rules"],
		]);
	});

	it("keeps local links valid under the project subdirectory", () => {
		const root = new URL("https://truemichato.github.io/ThelemarTools/");
		for (const [, href] of HTML.matchAll(/<a\b[^>]*href="([^"]+)"/g)) {
			const url = new URL(href, root);
			if (url.origin !== root.origin) continue;
			expect(url.pathname).toMatch(/^\/ThelemarTools\/.+/);
			expect(fs.statSync(path.join(ROOT, url.pathname.slice(root.pathname.length))).isFile()).toBe(true);
		}
	});
});

describe("homepage Character Sheet tile", () => {
	it("keeps one desktop copy and one narrow/mobile copy", () => {
		expect(CHARACTER_SHEET_LINKS).toHaveLength(2);

		const classLists = CHARACTER_SHEET_LINKS.map(({html}) => getClassNames(html));
		expect(classLists.filter(classes => classes.includes("home__narrow-hidden"))).toHaveLength(1);
		expect(classLists.filter(classes => classes.includes("home__narrow-visible"))).toHaveLength(1);

		classLists.forEach((classes) => {
			expect(classes).toEqual(expect.arrayContaining([
				"home__btn-page",
				"ve-btn",
				"ve-btn-default",
				"home__btn-player",
			]));
		});
	});

	it("keeps both copies in the Players grid and in the intended responsive order", () => {
		const playersStart = HTML.indexOf("<div class=\"home__split home__split--players");
		const playersEnd = HTML.indexOf("<div class=\"ve-my-4 home__mobile-hidden", playersStart);
		const optionalFeatures = HTML.indexOf("href=\"optionalfeatures.html\"", playersStart);
		const mobileMarker = HTML.indexOf("<!-- mobile only -->", playersStart);
		const mobileBackgrounds = HTML.indexOf("href=\"backgrounds.html\"", mobileMarker);

		expect(playersStart).toBeGreaterThanOrEqual(0);
		expect(playersEnd).toBeGreaterThan(playersStart);

		const desktopLink = CHARACTER_SHEET_LINKS.find(({html}) => getClassNames(html).includes("home__narrow-hidden"));
		const mobileLink = CHARACTER_SHEET_LINKS.find(({html}) => getClassNames(html).includes("home__narrow-visible"));

		expect(desktopLink.index).toBeGreaterThan(optionalFeatures);
		expect(desktopLink.index).toBeLessThan(mobileMarker);
		expect(mobileLink.index).toBeGreaterThan(mobileMarker);
		expect(mobileLink.index).toBeLessThan(mobileBackgrounds);
		expect(CHARACTER_SHEET_LINKS.every(({index}) => index > playersStart && index < playersEnd)).toBe(true);
	});

	it("keeps the two responsive copies visually and accessibly identical", () => {
		expect(getInnerMarkup(CHARACTER_SHEET_LINKS[0].html)).toBe(getInnerMarkup(CHARACTER_SHEET_LINKS[1].html));

		CHARACTER_SHEET_LINKS.forEach(({html: anchor}) => {
			expect(getVisibleLabel(anchor)).toBe("Character Sheet");
			expect(anchor).toMatch(/class="[^"]*\bhome__icn-character-sheet\b[^"]*"\s+aria-hidden="true"/);
			expect(anchor).toMatch(/class="[^"]*\bhome__lbl-page\b[^"]*"/);
		});
	});
});
