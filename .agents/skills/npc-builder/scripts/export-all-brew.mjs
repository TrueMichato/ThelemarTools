#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Convert every character-sheet JSON in npc-exports/ into one 5etools brew
 * package (all-npcs-CSHEET.json style) via the live CharacterSheetNpcExporter.
 *
 * Usage:
 *   node export-all-brew.mjs [--repo <root>] [--out <dir>] [--file <name.json>]
 */
import {chromium} from "playwright";
import fs from "fs";
import path from "path";

const arg = (name) => {
	const eq = process.argv.find(a => a.startsWith(`--${name}=`));
	if (eq) return eq.split("=").slice(1).join("=");
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? (process.argv[i + 1] || "") : "";
};

const REPO = path.resolve(arg("repo") || process.env.NPC_REPO || process.cwd());
const OUT_DIR = path.resolve(arg("out") || process.env.NPC_OUT || path.join(REPO, "npc-exports"));
const OUT_FILE = arg("file") || "all-npcs-TGTTN.json";
const PORT = Number(process.env.SPAWN_PORT || 8090);
const BASE = `http://localhost:${PORT}`;

const SOURCE = {
	json: "TGTTN",
	abbreviation: "TGTT:N",
	full: "Traveler's Guide to Thelemar NPCs",
	authors: ["Thelemar"],
	convertedBy: ["Character Sheet"],
	version: "1.0.0",
};

const SKIP = new Set(["all-npcs-csheet.json", "all-npcs-tgttn.json"]);

async function isServerUp () {
	try { return (await fetch(`${BASE}/charactersheet.html`, {method: "HEAD"})).ok; } catch { return false; }
}

async function main () {
	if (!await isServerUp()) {
		console.error(`✗ no server on ${BASE}. Start one (python -m http.server ${PORT}) from the repo root.`);
		process.exit(2);
	}
	const files = fs.readdirSync(OUT_DIR)
		.filter(f => f.endsWith(".json") && !f.endsWith(".report.json") && !f.endsWith(".picklog.json"))
		.filter(f => !SKIP.has(f.toLowerCase()))
		.sort();

	const charFiles = [];
	const prebuiltMonsters = [];
	const prebuiltFluff = [];
	const retarget = (obj) => {
		const out = {...obj, source: SOURCE.json};
		// Same-file _copy references follow the source rewrite; external ones (e.g. MM) stay put.
		if (out._copy && out._copy.source === obj.source) out._copy = {...out._copy, source: SOURCE.json};
		return out;
	};
	for (const f of files) {
		const j = JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), "utf8"));
		if (Array.isArray(j.monster)) {
			for (const m of j.monster) {
				prebuiltMonsters.push(retarget(m));
			}
			for (const fl of j.monsterFluff || []) {
				prebuiltFluff.push(retarget(fl));
			}
			continue;
		}
		if (!j.classes && !j.abilities) continue;
		charFiles.push({file: f, json: j, name: j.name || f});
	}

	const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? {executablePath: process.env.PLAYWRIGHT_CHROME} : {});
	const monsters = [];
	const items = [];
	const itemSeen = new Set();
	const failures = [];
	try {
		const page = await browser.newPage();
		page.on("pageerror", e => console.error(`[page] ${e.message}`));
		console.error("→ loading charactersheet.html …");
		await page.goto(`${BASE}/charactersheet.html`, {waitUntil: "domcontentloaded"});
		await page.waitForFunction(() => !!globalThis.charSheet?.spawn && !!globalThis.CharacterSheetNpcExporter, null, {timeout: 180_000});
		// Preload spell & companion creature indexes once for the whole batch.
		await page.evaluate(async () => {
			const cs = globalThis.charSheet;
			globalThis.__npcExportSpellIndex = await cs._export?._pGetNpcExportSpellIndex?.() || null;
			globalThis.__npcExportCreatureIndex = await cs._export?._pGetNpcCompanionCreatures?.() || [];
		});
		console.error("✓ sheet ready\n");

		for (const {json, name} of charFiles) {
			try {
				const result = await page.evaluate(async ({data, source}) => {
					const cs = globalThis.charSheet;
					const Exporter = globalThis.CharacterSheetNpcExporter;
					cs._state.loadFromJson(data);
					try { cs._reconcileClassFeatures?.(); } catch (e) { /* ignore */ }
					try { cs._state.applyDivineFavorEffects?.(); } catch (e) { /* ignore */ }
					const sourceMeta = Exporter.getDefaultSourceMeta({
						sourceJson: source.json,
						abbreviation: source.abbreviation,
						full: source.full,
						authors: source.authors,
						convertedBy: source.convertedBy,
						version: source.version,
					});
					const bundle = Exporter.buildExportDocument(cs._state, {
						sourceJson: source.json,
						nameSuffix: " (NPC)",
						spellIndex: globalThis.__npcExportSpellIndex,
						creatureIndex: globalThis.__npcExportCreatureIndex,
						sourceMeta,
					});
					return {
						monsters: bundle.document?.monster || [],
						items: bundle.document?.item || [],
						validation: bundle.validation || {errors: [], warnings: [], notes: []},
						ac: cs._state.getArmorClass?.(),
						hp: cs._state.getMaxHp?.(),
					};
				}, {data: json, source: SOURCE});

				const owner = result?.monsters?.[0];
				if (!owner) {
					failures.push(`${name}: empty monster`);
					console.error(`✗ ${name}: empty monster`);
					continue;
				}
				for (const m of result.monsters) {
					m.source = SOURCE.json;
					monsters.push(m);
				}
				for (const it of result.items || []) {
					const key = String(it.name || "").toLowerCase();
					if (itemSeen.has(key)) continue;
					itemSeen.add(key);
					it.source = SOURCE.json;
					items.push(it);
				}
				const extraCompanions = Math.max(0, result.monsters.length - 1);
				const warnCount = (result.validation?.warnings || []).length;
				const errCount = (result.validation?.errors || []).length;
				console.error(`✓ ${name}: CR ${owner.cr} AC=${result.ac} HP=${result.hp} items+${(result.items || []).length}${extraCompanions ? ` companions+${extraCompanions}` : ""}${warnCount ? ` warn=${warnCount}` : ""}${errCount ? ` err=${errCount}` : ""}`);
			} catch (e) {
				failures.push(`${name}: ${e.message || e}`);
				console.error(`✗ ${name}: ${e.message || e}`);
			}
		}
	} finally {
		await browser.close();
	}

	for (const m of prebuiltMonsters) {
		monsters.push(m);
		console.error(`✓ ${m.name}: included as prebuilt brew monster (source ${SOURCE.json})`);
	}

	const today = new Date().toISOString().slice(0, 10);
	const brew = {
		_meta: {
			sources: [{
				json: SOURCE.json,
				abbreviation: SOURCE.abbreviation,
				full: SOURCE.full,
				authors: SOURCE.authors,
				version: SOURCE.version,
				convertedBy: SOURCE.convertedBy,
				dateReleased: today,
			}],
		},
		monster: monsters.sort((a, b) => a.name.localeCompare(b.name)),
	};
	if (prebuiltFluff.length) {
		brew.monsterFluff = prebuiltFluff.sort((a, b) => a.name.localeCompare(b.name));
		console.error(`✓ ${prebuiltFluff.length} prebuilt monsterFluff entr${prebuiltFluff.length === 1 ? "y" : "ies"} included`);
	}
	if (items.length) {
		items.sort((a, b) => a.name.localeCompare(b.name));
		brew.item = items;
	}

	// `{@itemMaterial Name|Source|Display}` is valid in character-sheet descriptions but is not a site tag, and the renderer
	//   throws on it, which silently drops the whole entity (e.g. an item) from its page. Rewrite it to a crafting-page link.
	let cntMaterialTags = 0;
	const brewJson = JSON.stringify(brew, null, "\t").replace(/\{@itemMaterial ([^}]*)\}/g, (_, body) => {
		cntMaterialTags++;
		const [name, source = "TGTT", display] = body.split("|");
		const hash = `${encodeURIComponent(name.trim().toLowerCase())}_${source.trim().toLowerCase()}`;
		return `{@5etools ${(display || name).trim()}|crafting.html|${hash}}`;
	});
	if (cntMaterialTags) console.error(`✓ rewrote ${cntMaterialTags} {@itemMaterial} tag(s) as crafting-page links`);

	const dest = path.join(OUT_DIR, OUT_FILE);
	fs.writeFileSync(dest, brewJson);
	console.error(`\nWrote ${dest}`);
	console.error(`${monsters.length} monsters, ${items.length} companion items, ${failures.length} failure(s)`);
	if (failures.length) {
		failures.forEach(f => console.error(`  ${f}`));
		process.exit(1);
	}
}

main().catch(e => { console.error(e); process.exit(1); });
