import {expect, test} from "@playwright/test";
import {CharacterExportPage} from "../pages/CharacterExportPage";

test.use({permissions: ["clipboard-read", "clipboard-write"]});

for (const [label, backstory] of [
	["encoded dice", '<span data-packed-dice="{&quot;type&quot;:&quot;dice&quot;,&quot;toRoll&quot;:&quot;1d8&quot;}">1d8</span>'],
	["markup-like notes", "Keep &amp; &#34; </textarea><em>literal text</em>\nnext line"],
]) {
	test(`JSON export preserves ${label} in preview, clipboard and file`, async ({page}) => {
		const name = "Rowan Vale";
		const {preview, clipboard, downloaded, filename} = await new CharacterExportPage(page).readJsonExport(name, backstory);
		expect(filename).toBe("Rowan_Vale.json");
		const {fileType, siteVersion, ...character} = JSON.parse(downloaded);
		expect(fileType).toBe("character");
		expect(siteVersion).toEqual(expect.any(String));
		expect(character).toMatchObject({name, notes: {backstory}});
		expect(JSON.parse(clipboard)).toEqual(character);
		expect(JSON.parse(preview)).toEqual(character);
		expect(preview).toBe(clipboard);
	});
}
