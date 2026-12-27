import {readFileSync} from "node:fs";
import {expect, test} from "@playwright/test";
import {STANDALONE_ASSET_QUERY} from "../../../node/standalone-assets.js";
import {CharacterImportPage} from "../pages/CharacterImportPage";
import {ItemPackPage} from "../pages/ItemPackPage";

interface Ref {name: string; source: string}
interface Item extends Ref {
	entries?: unknown[];
	_copy?: Ref & {_mod: object};
	material?: Ref & {role: string; resonance?: Ref};
}
interface Book {
	_meta: {sources: {json: string; abbreviation: string; full: string; version: string}[]};
	item: Item[];
	itemMaterial?: Ref[];
}
interface Master {
	formatVersion: number;
	item: {id: string; base: Item; native?: {material?: Item["material"]; appliedUpgrades?: Ref[]; socketedGemstones?: Ref[]}}[];
	native: {itemMaterial: {id: string; value: Ref}[]; draconicResonance: {id: string; value: Ref}[]; itemUpgrade: {id: string; value: Ref}[]};
	dependencies: {from: string; to: string; kind: string; role?: string}[];
}
const example = (): Book => JSON.parse(readFileSync("packages/thelemar-content/examples/road-token.json", "utf8"));
const beacon = (): Book & {itemUpgrade: (Ref & {upgradeType: string[]; prerequisite?: unknown; bonusWeaponAttack?: number})[]} => JSON.parse(readFileSync("packages/thelemar-content/examples/beacon-blade.json", "utf8"));
const scenes = process.env.THELEMAR_SCENES_SCHEMA;

function checkRequests (requests: string[], url: string) {
	const {origin} = new URL(url);
	const allowed = new Set([
		"itempack.html", "favicon.svg", "css/itempack.css", "fonts/Cinzel-Variable.woff2",
		"js/itempack.js", "js/itembuilder/itembuilder-identity.js", "js/itembuilder/itembuilder-composition-rules.js",
		"js/itembuilder/itembuilder-upgrade-rules.js", "js/itempack/itempack-composition.js",
		"js/itempack/itempack-editor.js", "js/itempack/itempack-preview.js", "js/itempack/itempack-engine.js",
	].map(path => `GET ${origin}/${path}${/\.(js|css)$/.test(path) ? STANDALONE_ASSET_QUERY : ""}`));
	expect(requests.filter(request => !allowed.has(request))).toEqual([]);
}

test("an unavailable converter leaves the local file untouched and offers no download", async ({page}) => {
	const editor = new ItemPackPage(page);
	await page.route(/\/js\/itempack\/itempack-engine\.js(?:\?.*)?$/, route => route.abort());
	await editor.goto();
	await editor.checkWidth();
	const before = await editor.seedStorage();
	await editor.drop(example());
	await expect(editor.error).toContainText("local item converter could not load");
	await expect(editor.button("Download master")).toHaveCount(0);
	expect(await editor.storage()).toEqual(before);
});

test("phone: drop is local and inert; renaming updates incoming copies without rewriting their recipes", async ({page, browserName}) => {
	const editor = new ItemPackPage(page);
	await page.setViewportSize({width: 320, height: 700});
	const requests: string[] = [];
	page.on("request", request => requests.push(`${request.method()} ${request.url()}`));
	await editor.goto();
	await editor.checkWidth();
	expect(requests.some(url => url.includes("itempack-engine"))).toBe(false);
	const before = await editor.seedStorage();
	const book = example();
	const inert = "<img src='https://invalid.example/tag' onerror='alert(1)'>";
	Object.assign(book.item[0], {_versions: [{name: "Raw"}], unknown: {url: "https://invalid.example/file", text: inert}});
	await editor.drop(book);
	await expect(editor.result).toContainText("unverified");
	await expect(editor.result).toContainText("/item/0/_versions");
	await expect(editor.incoming).toContainText("Used by Bright Token|DemoSample");
	await expect(editor.button("Download portable")).toHaveCount(0);
	await editor.checkWidth();
	await editor.record.focus();
	// On macOS, WebKit's plain Tab skips buttons; Option+Tab traverses all controls.
	await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
	await expect(editor.button("Add item")).toBeFocused();
	await editor.name.fill("Old Brass");
	await editor.name.press("Enter");
	await editor.idle();
	await expect(editor.error).toBeEmpty();
	const saved = await editor.download<Master>();
	expect(saved.item[0].base).toEqual({...book.item[0], name: "Old Brass"});
	expect(saved.item[2].base._copy).toEqual({...book.item[2]._copy, name: "Old Brass"});
	await editor.confirmMaster.click();
	await editor.open(saved);
	expect(await editor.download()).toEqual(saved);
	await editor.checkInert();
	expect(await editor.storage()).toEqual(before);
	expect(requests.some(url => url.includes("itempack-engine"))).toBe(true);
	checkRequests(requests, page.url());
});

test("a prevented master download retains both guards until confirmation, and a new edit resets it", async ({page}) => {
	const editor = new ItemPackPage(page);
	const prompts: string[] = [];
	page.on("dialog", async dialog => {
		prompts.push(dialog.type());
		await dialog.dismiss();
	});
	await editor.goto();
	await editor.open(example());
	await editor.name.fill("Keep this edit");
	await editor.apply();
	await editor.preventMasterDownload();
	await expect(editor.revision).toContainText("not confirmed");
	await editor.open(example());
	await expect(editor.status).toContainText("cancelled");
	await editor.site.click();
	await expect(editor.name).toHaveValue("Keep this edit");
	expect(prompts).toEqual(["confirm", "beforeunload"]);

	const saved = await editor.download<Master>();
	expect(saved.item[0].base.name).toBe("Keep this edit");
	await editor.confirmMaster.click();
	await editor.open(saved);
	await editor.open(saved);
	await expect(editor.revision).toHaveText("No unsaved changes");
	expect(prompts).toHaveLength(2);

	await editor.name.fill("Next revision");
	await editor.apply();
	await expect(editor.confirmMaster).toBeHidden();
	await editor.open(saved);
	await expect(editor.name).toHaveValue("Next revision");
	expect(prompts).toEqual(["confirm", "beforeunload", "confirm"]);
});

test("bad input, cancelled replacement and an invalid draft cannot replace the applied master", async ({page}) => {
	const editor = new ItemPackPage(page);
	await editor.goto();
	await editor.open(example());
	const original = await editor.download<Master>();
	await editor.entries.fill("[");
	await editor.apply();
	await expect(editor.error).toContainText("JSON array");
	await expect(editor.button("Download master")).toBeDisabled();
	await expect(editor.entries).toHaveValue("[");
	await editor.entries.fill("[9007199254740993]");
	await editor.apply();
	await expect(editor.error).toContainText("Cannot preserve the number");
	editor.confirm(false);
	await editor.open(example());
	await expect(editor.status).toContainText("cancelled");
	await expect(editor.entries).toHaveValue("[9007199254740993]");
	editor.confirm(false);
	await editor.site.click();
	await expect(editor.entries).toHaveValue("[9007199254740993]");
	await editor.discard();
	await editor.open({...example(), spell: []});
	await expect(editor.error).toContainText("spell");
	await editor.open({...original, formatVersion: 99});
	await expect(editor.error).toContainText("formatVersion");
	await editor.name.fill("road token");
	await editor.apply();
	await expect(editor.error).toContainText(/ambiguous/i);
	await editor.discard();
	expect(await editor.download()).toEqual(original);
	await editor.schemas();
	await expect(editor.result).toContainText("unverified");
	await expect(editor.button("Download portable")).toHaveCount(0);
});

test("format 2: source-qualified resonance survives reorder and rename; resolution does not imply legality", async ({page}) => {
	const editor = new ItemPackPage(page);
	await page.setViewportSize({width: 390, height: 844});
	await page.emulateMedia({colorScheme: "dark"});
	const book = example();
	book._meta.sources.push({json: "OtherBook", abbreviation: "OB", full: "Other Book", version: "2.0"});
	await editor.goto();
	await editor.open(book);
	const original = await editor.download<Master>();
	editor.confirm();
	await editor.button("Convert a copy to format 2").click();
	await editor.idle();
	for (const source of ["DemoSample", "OtherBook"]) {
		await editor.button("Add resonance").click();
		await editor.name.fill("Waypost Echo");
		await editor.choice("Source").selectOption(source);
		await editor.field("Domain").fill("Wayfinding");
		await editor.entries.fill('["Repeat the last direction."]');
		await editor.apply();
		await expect(editor.error).toBeEmpty();
	}
	await editor.record.selectOption({label: "Road Token|DemoSample"});
	await editor.choice("Resonance").selectOption({label: "Waypost Echo|DemoSample"});
	await editor.apply();
	await expect(editor.result).toContainText("Dependenciesresolved");
	await expect(editor.result).toContainText("Gameplayillegal");
	await expect(editor.result).toContainText("grants no resonance slot");
	await expect(editor.result).toContainText("Preview only");
	await expect(editor.button("Download portable")).toHaveCount(0);
	await editor.checkWidth();
	const master = await editor.download<Master>();
	expect(master.formatVersion).toBe(2);
	expect(master.item.map(it => it.id)).toEqual(original.item.map(it => it.id));
	const [echo, namesake] = master.native.draconicResonance;
	expect(master.dependencies).toContainEqual({from: original.item[1].id, kind: "draconicResonance", to: echo.id});
	master.native.draconicResonance.reverse();
	master.item.reverse();
	await editor.confirmMaster.click();
	await editor.open(master);
	await editor.record.selectOption(echo.id);
	await expect(editor.incoming).toContainText("Used by Road Token");
	await editor.name.fill("Road Echo");
	await editor.apply();
	const renamed = await editor.download<Master>();
	expect(renamed.native.draconicResonance[0]).toEqual(namesake);
	expect(renamed.item[1].native?.material?.resonance).toEqual({name: "Road Echo", source: "DemoSample"});
	await editor.open({...renamed, dependencies: []});
	await expect(editor.error).toContainText(/missing endpoint/i);
	await editor.open({...renamed, dependencies: [...renamed.dependencies, renamed.dependencies[0]]});
	await expect(editor.error).toContainText(/duplicate/i);
	expect(await editor.download()).toEqual(renamed);
	if (scenes) {
		await editor.schemas(scenes);
		await expect(editor.result).toContainText("5etools schemavalid");
		await expect(editor.button("Download portable")).toHaveCount(0);
	}
	editor.confirm();
	await editor.copyToV3();
	const copy = await editor.download<Master>();
	expect(copy.formatVersion).toBe(3);
	expect(copy.item).toEqual(renamed.item);
	expect(copy.dependencies).toContainEqual({from: original.item[1].id, kind: "draconicResonance", role: "resonance", to: echo.id});
	await editor.record.selectOption(original.item[1].id);
	await expect(editor.fields).toContainText("no active resonance slot");
	await editor.choice("Resonance").selectOption("");
	await editor.apply();
	await expect(editor.choice("Resonance")).toBeDisabled();
	if (scenes) await expect(editor.result).toContainText("5etools schemavalid");
	await expect(editor.result).toContainText("Preview only");
	await expect(editor.button("Download portable")).toHaveCount(0);
	await expect(editor.button("Download companion")).toHaveCount(0);
});

test("format 3: raw copy, local preview, stable endpoints and namesakes after a real download and reopen", async ({page}) => {
	const editor = new ItemPackPage(page);
	const requests: string[] = [];
	page.on("request", request => requests.push(`${request.method()} ${request.url()}`));
	await editor.goto();
	const storage = await editor.seedStorage();
	const book = beacon();
	book.itemUpgrade.push({name: "Unread Rune", source: "BeaconDemo", upgradeType: ["WU"], prerequisite: [{item: ["<img src='https://invalid.example/'>"]}], bonusWeaponAttack: 10});
	await editor.open(book);
	await expect(editor.status).toContainText("File to copy");
	await expect(editor.button("Download master")).toHaveCount(0);
	await editor.copyToV3({input: {...book, spell: []}});
	await expect(editor.error).toContainText("spell");
	await expect(editor.button("Download master")).toHaveCount(0);
	await editor.copyToV3({input: book});
	await expect(editor.error).toBeEmpty();
	await expect(editor.result).toContainText("Preview only");
	await expect(editor.result).toContainText("Dependenciesresolved");
	await expect(editor.button("Download portable")).toHaveCount(0);
	await expect(editor.button("Download companion")).toHaveCount(0);
	const stats = "Damage die1d6 → 1d8Weapon attack bonus0 → +1Weapon damage bonus0 → +2Walking speed bonus+5 ft.";
	await expect(editor.stats).toHaveText(stats);
	const master = await editor.download<Master>();
	const [blade, recipe] = master.item;
	const [sight, edge, gem, namesake] = master.native.itemUpgrade;
	expect(master.formatVersion).toBe(3);
	expect({...blade.base, ...blade.native}).toEqual(book.item[0]);
	expect(recipe.base).toEqual(book.item[1]);
	for (const [role, to] of [["upgrade", sight.id], ["upgrade", edge.id], ["gemstone", gem.id]]) {
		expect(master.dependencies).toContainEqual({role, from: blade.id, kind: "itemUpgrade", to});
	}
	await editor.confirmMaster.click();
	await expect(editor.field("Harbor Lining|BeaconDemo")).toBeDisabled();
	await expect(editor.fields).toContainText("Requires armor or a shield");
	await expect(editor.fields).toContainText("Prerequisites unverified");
	await expect(editor.fields).toContainText("<img");
	await editor.field("Unread Rune|BeaconDemo").check();
	await editor.field("Wishful Edge|BeaconDemo").press("Space");
	await expect(editor.field("Wishful Edge|BeaconDemo")).toBeChecked();
	await expect(editor.stats).toHaveText(stats);
	await editor.discard();
	await editor.quantity.fill("1.5");
	await editor.apply();
	await expect(editor.error).toContainText("positive whole number");
	await expect(editor.quantity).toHaveValue("1.5");
	await expect(editor.button("Download master")).toBeDisabled();
	await editor.discard();
	master.item.reverse();
	master.native.itemUpgrade.reverse();
	master.dependencies.reverse();
	await editor.open(master);
	await editor.record.selectOption(sight.id);
	await expect(editor.incoming).toContainText("Used by Beacon Blade|BeaconDemo (upgrade)");
	await editor.name.fill("Keen Sight");
	await editor.apply();
	const renamed = await editor.download<Master>();
	expect(renamed.native.itemUpgrade.find(row => row.id === namesake.id)).toEqual(namesake);
	expect(renamed.item[0]).toEqual(recipe);
	expect(renamed.item[1].base).toEqual(blade.base);
	expect(renamed.item[1].native?.appliedUpgrades).toEqual([{name: "Keen Sight", source: "BeaconDemo"}, {name: "Fine Edge", source: "BeaconDemo"}]);
	await editor.confirmMaster.click();
	await editor.open(renamed);
	await editor.record.selectOption(blade.id);
	await expect(editor.stats).toHaveText(stats);
	await editor.field("Keen Sight|BeaconDemo").uncheck();
	await expect(editor.field("Clear Sight|OtherDemo")).toBeDisabled();
	await editor.choice("Gemstone").selectOption("");
	await editor.apply();
	await expect(editor.stats).toHaveText("Damage die1d6 → 1d8Weapon damage bonus0 → +2");
	await editor.field("Clear Sight|OtherDemo").check();
	await editor.choice("Gemstone").selectOption(gem.id);
	await editor.apply();
	const replaced = await editor.download<Master>();
	expect(replaced.item[1].native?.appliedUpgrades).toEqual([{name: "Fine Edge", source: "BeaconDemo"}, {name: "Clear Sight", source: "OtherDemo"}]);
	expect(replaced.item[1].base).toEqual(blade.base);
	await expect(editor.stats).toHaveText(stats.replace("+1", "+4"));
	const stale = structuredClone(replaced);
	stale.dependencies.find(link => link.to === namesake.id)!.to = sight.id;
	await editor.open(stale);
	await expect(editor.error).toContainText("stale");
	expect(await editor.download()).toEqual(replaced);
	expect(await editor.storage()).toEqual(storage);
	checkRequests(requests, page.url());
});

test("format 3: convert an older master with missing definitions only on a checked copy", async ({page}) => {
	const editor = new ItemPackPage(page);
	const {itemUpgrade, ...slice} = beacon();
	const input = {_meta: slice._meta, item: slice.item.map(({material, ...item}) => item)};
	await editor.goto();
	await editor.open(input);
	const original = await editor.download<Master>();
	await editor.copyToV3();
	await expect(editor.error).toContainText("appliedUpgrades");
	expect(await editor.download()).toEqual(original);
	const extra = {definitions: {itemUpgrade}};
	editor.confirm(false);
	await editor.copyToV3({extra});
	expect(await editor.download()).toEqual(original);
	editor.confirm();
	await editor.copyToV3({extra});
	const converted = await editor.download<Master>();
	expect(converted.formatVersion).toBe(3);
	expect(converted.item).toEqual(original.item);
	expect(converted.native.itemUpgrade.map(it => it.value)).toEqual(itemUpgrade);
	await expect(editor.stats).toHaveText("Weapon attack bonus0 → +1Weapon damage bonus0 → +2Walking speed bonus+5 ft.");
	const fields = await editor.outcomes("Clear Sight|BeaconDemo");
	await expect(fields).toContainText("blocked /native/itemUpgrade/0/value/bonusWeaponAttack");
	await expect(fields).toContainText("Keep the native master.");
});

test("format 3: create local definitions, assign, clear and reopen at phone width", async ({page}) => {
	const editor = new ItemPackPage(page);
	await page.setViewportSize({width: 320, height: 740});
	await page.emulateMedia({colorScheme: "dark"});
	await editor.goto();
	await editor.enlargeText();
	await editor.copyToV3({input: example()});
	await editor.checkWidth();
	await expect(editor.choice("Resonance")).toBeDisabled();
	await editor.button("Add material").click();
	await editor.name.fill("Sun Alloy");
	await editor.choice("Fits").selectOption("weapon");
	await editor.field("Weapon damage die steps").fill("1");
	await editor.field("Grants a resonance slot").check();
	await editor.apply();
	await editor.button("Add resonance").click();
	await editor.name.fill("Sun Echo");
	await editor.field("Domain").fill("Daylight");
	await editor.entries.fill('["Remember sunrise."]');
	await editor.apply();
	await editor.button("Add gemstone").click();
	await editor.name.fill("Trail");
	await editor.field("Walking speed bonus (ft.)").fill("5");
	await editor.apply();
	for (const [name, label] of [["Aim", "Weapon attack bonus"], ["Keen", "Weapon damage bonus"]]) {
		await editor.button("Add upgrade").click();
		await editor.name.fill(name);
		await editor.field(label).fill("2");
		await editor.apply();
		await expect(editor.error).toBeEmpty();
	}
	await editor.button("Add item").click();
	await editor.name.fill("Sun Blade");
	await editor.choice("Item type").selectOption("M");
	await editor.field("Base damage die (optional)").fill("1d8");
	await editor.choice("Material").selectOption({label: "Sun Alloy|DemoSample"});
	await editor.choice("Material role").selectOption("strikingSurface");
	await editor.quantity.fill("3");
	await editor.choice("Resonance").selectOption({label: "Sun Echo|DemoSample"});
	await editor.field("Aim|DemoSample").check();
	await editor.field("Keen|DemoSample").check();
	await editor.choice("Gemstone").selectOption({label: "Trail|DemoSample"});
	const stats = "Damage die1d8 → 1d10Weapon attack bonus0 → +2Weapon damage bonus0 → +2Walking speed bonus+5 ft.";
	await expect(editor.stats).toHaveText(stats);
	await editor.checkWidth();
	await editor.apply();
	await expect(editor.error).toBeEmpty();
	const master = await editor.download<Master>();
	const sword = master.item[3];
	expect(sword.base).toEqual({name: "Sun Blade", source: "DemoSample", type: "M", dmg1: "1d8"});
	expect(sword.native?.material).toEqual({name: "Sun Alloy", source: "DemoSample", role: "strikingSurface", quantity: 3, resonance: {name: "Sun Echo", source: "DemoSample"}});
	expect(sword.native?.socketedGemstones).toEqual([{name: "Trail", source: "DemoSample"}]);
	await editor.confirmMaster.click();
	await editor.open(master);
	await editor.record.selectOption(sword.id);
	await expect(editor.stats).toHaveText(stats);
	await expect(editor.choice("Material")).toBeDisabled();
	await editor.choice("Resonance").selectOption("");
	await editor.apply();
	await editor.choice("Material").selectOption("");
	await editor.choice("Gemstone").selectOption("");
	await editor.field("Aim|DemoSample").uncheck();
	await editor.field("Keen|DemoSample").uncheck();
	await editor.apply();
	const cleared = await editor.download<Master>();
	expect(cleared.item[3]).toEqual({id: sword.id, base: sword.base});
	expect(cleared.dependencies.filter(link => link.from === sword.id)).toEqual([]);
	expect(cleared.native).toEqual(master.native);
	await editor.checkWidth();
});

test("a material link must be cleared before a new definition can take its place", async ({page}) => {
	const editor = new ItemPackPage(page);
	await editor.goto();
	await editor.open(example());
	await editor.button("Add material").click();
	await editor.name.fill("Tin");
	await editor.apply();
	const added = await editor.download<Master>();
	await editor.record.selectOption({label: "Road Token|DemoSample"});
	const material = editor.choice("Material");
	await expect(material.getByRole("option", {name: "Tin|DemoSample"})).toHaveCount(0);
	await material.selectOption({label: "None"});
	await editor.apply();
	const cleared = await editor.download<Master>();
	expect(cleared.item[1]).toEqual({id: added.item[1].id, base: added.item[1].base});
	await material.selectOption({label: "Tin|DemoSample"});
	await editor.apply();
	await expect(editor.result).toContainText("Tin is absent from the portable item");
	const next = await editor.download<Master>();
	expect(next.item[1].native?.material).toEqual({name: "Tin", source: "DemoSample"});
	expect(next.native).toEqual(added.native);
});

test("format 1: approved omissions, portable and companion restore; edits or mismatched pairs fail closed", async ({page}) => {
	test.skip(!scenes, "Requires the separately pinned local scenes schema.");
	const editor = new ItemPackPage(page);
	await editor.goto();
	const book = example();
	delete book.item[1].material;
	await editor.open(book);
	await editor.record.selectOption({label: "Road Token|DemoSample"});
	await editor.choice("Material").selectOption({label: "Iron|DemoSample"});
	await editor.choice("Material role").selectOption("focus");
	await editor.apply();
	await editor.schemas(scenes);
	await editor.approve();
	await expect(editor.result).toContainText("Portable pair ready");
	const fields = await editor.outcomes("Road Token|DemoSample");
	await expect(fields).toContainText("companion-only /item/1/material");
	await expect(fields).toContainText("exact /item/1/entries");
	await editor.name.fill("Temporary name");
	await expect(editor.button("Download portable")).toHaveCount(0);
	await editor.discard();
	await expect(editor.approvals.first()).not.toBeChecked();
	await editor.approve();
	const portable = await editor.download<Book>("portable");
	const companion = await editor.download("companion");
	await expect(editor.confirmMaster).toBeHidden();
	editor.confirm(false);
	await editor.open(book);
	await expect(editor.status).toContainText("cancelled");
	const master = await editor.download<Master>();
	await editor.confirmMaster.click();
	expect(portable).toEqual({_meta: book._meta, item: book.item});
	expect(master.item[1].native?.material).toEqual({name: "Iron", source: "DemoSample", role: "focus"});
	await editor.restore(portable);
	await expect(editor.error).toContainText("Choose both");
	const changed = structuredClone(portable);
	changed.item[0].entries = ["Edited"];
	await editor.restore(changed, companion);
	await expect(editor.error).toContainText(/changed base/i);
	expect(await editor.download()).toEqual(master);
	portable.item.reverse();
	await editor.restore(portable, companion);
	await expect(editor.status).toContainText("Restored");
	expect(await editor.download()).toEqual(master);
	await editor.approve();
	await editor.name.fill("Weathered Brass");
	await editor.apply();
	await expect(editor.approvals).toHaveCount(2);
	await expect(editor.approvals.first()).not.toBeChecked();
	await expect(editor.button("Download portable")).toHaveCount(0);
	await editor.approve();
	await editor.changeScenes();
	await expect(editor.result).toContainText("Unexpected plutonium-scenes SHA-256");
	await expect(editor.button("Download portable")).toHaveCount(0);
});

test("Sheet startup has no editor or converter dependency", async ({page}) => {
	const workspaceAssets: string[] = [];
	page.on("request", req => { if (/\/(?:js|css)\/itempack/.test(req.url())) workspaceAssets.push(req.url()); });
	await page.route("**/homebrew/**", route => route.fulfill({json: []}));
	await new CharacterImportPage(page).goto();
	expect(workspaceAssets).toEqual([]);
	await expect(new ItemPackPage(page).navigation).toHaveAttribute("href", /itempack\.html/);
});
