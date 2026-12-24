import {expect, test} from "@playwright/test";
import {PlayVitalsPage} from "../pages/PlayVitalsPage";

for (const scenario of [
	{width: 390, height: 844, mobile: true, night: false, scale: 100, multiclass: false},
	{width: 320, height: 640, mobile: true, night: false, scale: 100, multiclass: true},
	{width: 390, height: 844, mobile: true, night: true, scale: 150, multiclass: true},
	{width: 844, height: 390, mobile: true, night: true, scale: 100, multiclass: true},
	{width: 1440, height: 900, mobile: false, night: false, scale: 100, multiclass: false},
]) {
	const {width, height, mobile, night, scale} = scenario;
	test.describe(`${width}px ${night ? "night" : "day"} ${scale}%`, () => {
		test.use({viewport: {width, height}, isMobile: mobile, hasTouch: mobile});

		test("Alt View keeps damage, healing and temporary HP reachable without panning", async ({page}) => {
			test.setTimeout(120000);
			const sheet = new PlayVitalsPage(page, mobile);
			await sheet.openVitals(scenario);
			const max = await sheet.getMaxHp();
			expect(max).toBeGreaterThan(7);
			await sheet.expectHp(max, max);
			await sheet.expectLayout(width);
			await sheet.changeHp("Take Damage", 7);
			await sheet.expectHp(max - 7, max);
			await sheet.changeHp("Heal", 3);
			await sheet.expectHp(max - 4, max);
			await sheet.changeHp("Set Temp HP", 12);
			await sheet.expectHp(max - 4, max, 12);
			await sheet.expectLayout(width);
			await sheet.returnToFullSheet();
			await sheet.expectSheetHp(max - 4, max, 12);
		});
	});
}
