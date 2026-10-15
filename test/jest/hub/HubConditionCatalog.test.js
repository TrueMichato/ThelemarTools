import fs from "node:fs";

import {getCampaignConditionCatalog} from "../../../js/hub/hub-condition-catalog.js";

const siteData = JSON.parse(fs.readFileSync(new URL("../../../data/conditionsdiseases.json", import.meta.url), "utf8"));

describe("Campaign Hub condition catalog", () => {
	it("uses canonical site and campaign-homebrew conditions with stable name/source identities", () => {
		const catalog = getCampaignConditionCatalog({
			siteData: {
				condition: [
					{name: "Blinded", source: "PHB"},
					{name: "Blinded", source: "XPHB"},
				],
			},
			campaignBrewContent: [
				{body: {condition: [{name: "Dazed", source: "TGTT"}]}},
				{condition: [{name: "Blinded", source: "XPHB"}]},
			],
		});

		expect(catalog).toEqual([
			{name: "Blinded", source: "PHB"},
			{name: "Blinded", source: "XPHB"},
			{name: "Dazed", source: "TGTT"},
		]);
	});

	it("drops malformed records instead of inventing fallback condition identities", () => {
		expect(getCampaignConditionCatalog({
			siteData: {condition: [{name: "Blinded"}, {source: "PHB"}, null]},
			campaignBrewContent: [{body: {condition: [{name: "", source: "TGTT"}]}}],
		})).toEqual([]);
	});

	it("keeps removable legacy and retired conditions beside the active catalog", () => {
		expect(getCampaignConditionCatalog({
			siteData: {condition: [{name: "Blinded", source: "XPHB"}]},
			additionalConditions: [
				"Poisoned",
				{name: "Dazed", source: "RETIRED"},
				{name: "Blinded", source: "XPHB"},
			],
		})).toEqual([
			{name: "Blinded", source: "XPHB"},
			{name: "Dazed", source: "RETIRED"},
			{name: "Poisoned", source: "XPHB"},
		]);
	});

	it("admits real site disease rows and real-shaped brew disease snapshots without implying status support", () => {
		const catalog = getCampaignConditionCatalog({
			siteData,
			campaignBrewContent: [
				{body: {disease: [{name: "Dream Rot", source: "TGTT"}]}},
				{disease: [{name: "Brew Fever", source: "HB"}], status: [{name: "Bloodied", source: "XPHB"}]},
			],
		});

		expect(catalog).toContainEqual({name: "Arcane Blight", source: "IDRotF"});
		expect(catalog).toContainEqual({name: "Dream Rot", source: "TGTT"});
		expect(catalog).toContainEqual({name: "Brew Fever", source: "HB"});
		expect(catalog).not.toContainEqual({name: "Bloodied", source: "XPHB"});
	});

	it("admits every real site condition and disease row while excluding status-only identities", () => {
		const catalog = getCampaignConditionCatalog({siteData});
		const expectedEntries = [...siteData.condition, ...siteData.disease];
		const statusOnlyUids = new Set(
			siteData.status
				.map(({name, source}) => `${name.trim().toLowerCase()}|${source.trim().toLowerCase()}`)
				.filter(uid => !expectedEntries.some(entry => (
					`${entry.name.trim().toLowerCase()}|${entry.source.trim().toLowerCase()}` === uid
				))),
		);

		for (const {name, source} of expectedEntries) expect(catalog).toContainEqual({name, source});
		expect(catalog.some(({name, source}) => statusOnlyUids.has(`${name.toLowerCase()}|${source.toLowerCase()}`))).toBe(false);
	});

	it("dedupes condition and disease records by the existing name/source identity", () => {
		expect(getCampaignConditionCatalog({
			siteData: {
				condition: [{name: "marked", source: "tgtt"}],
				disease: [{name: "Marked", source: "TGTT"}],
			},
		})).toEqual([{name: "Marked", source: "TGTT"}]);
	});
});
