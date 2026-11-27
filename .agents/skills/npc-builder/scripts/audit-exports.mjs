#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Static audit of npc-exports/*.json
 *
 * Always inspects every character-sheet export. When a matching .report.json
 * exists, also flags spawn warnings, report-vs-export level mismatches, and
 * Horizon Walker flag gaps. Re-run whenever new reports appear — NPCs without
 * reports still get structural checks.
 *
 * Does NOT flag over-attunement (Ioun-free 3-cap is a campaign choice).
 *
 * Usage:
 *   node audit-exports.mjs [--out <dir>] [--only Name1,Name2]
 */
import fs from "fs";
import path from "path";

const arg = (name) => {
	const eq = process.argv.find(a => a.startsWith(`--${name}=`));
	if (eq) return eq.split("=").slice(1).join("=");
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? (process.argv[i + 1] || "") : "";
};

const OUT_DIR = path.resolve(arg("out") || process.env.NPC_OUT || path.join(process.cwd(), "npc-exports"));
const onlyArg = arg("only");
const ONLY = onlyArg ? new Set(onlyArg.split(",").map(s => s.trim().toLowerCase())) : null;

const SKIP = new Set(["all-npcs-csheet.json", "all-npcs-tgttn.json"]);
const TOME_RE = /^(manual of |tome of )/i;
const STARTER_ARMOR = new Set(["leather armor", "padded armor", "hide armor"]);
const STARTER_SRC = new Set(["phb", "xphb"]);

function itemOf (row) {
	return row?.item && typeof row.item === "object" ? row.item : row;
}

function issuesFor (file, j, report) {
	const name = j.name || file;
	const out = [];
	const classes = j.classes || [];
	const lvl = classes.reduce((s, c) => s + (Number(c.level) || 0), 0);
	const hp = j.hp && typeof j.hp === "object" ? j.hp.max : j.hp;
	if (hp == null || Number.isNaN(Number(hp)) || Number(hp) <= 0) {
		out.push({sev: "error", code: "HP", msg: `bad HP max=${hp}`});
	}
	if (lvl < 1) out.push({sev: "error", code: "LEVEL", msg: `no class levels`});
	if (lvl === 1 && classes[0]) {
		out.push({sev: "error", code: "LEVEL1", msg: `export is ${classes[0].name} 1 — spawn likely aborted`});
	}
	const abil = j.abilities || {};
	for (const [k, v] of Object.entries(abil)) {
		if (v == null || Number.isNaN(Number(v))) out.push({sev: "error", code: "ABIL", msg: `${k}=${v}`});
	}

	for (const row of j.inventory || []) {
		const it = itemOf(row);
		const n = it?.name || "";
		if (TOME_RE.test(n) && (row.equipped || row.attuned)) {
			out.push({sev: "error", code: "TOME", msg: `${n} is equipped/attuned — bake the +2 and remove the book`});
		}
		const src = String(it?.source || "").toLowerCase();
		if (!row.equipped && STARTER_SRC.has(src) && STARTER_ARMOR.has(n.toLowerCase())) {
			out.push({sev: "warn", code: "STARTER", msg: `unequipped starter armor ${n}|${it.source}`});
		}
	}

	if (report) {
		const summary = report.summary || {};
		const rep = report.report || report;
		const slvl = summary.level;
		if (slvl != null && slvl !== lvl) {
			out.push({sev: "error", code: "REPORT_LVL", msg: `report level ${slvl} vs export ${lvl}`});
		}
		const warns = rep.warnings;
		if (Array.isArray(warns) && warns.length) {
			out.push({sev: "warn", code: "SPAWN_WARN", msg: `${warns.length} spawn warning(s)`});
		}
		const flags = summary.flags || {};
		const isHw = classes.some(c => {
			const sc = c.subclass;
			const sn = typeof sc === "string" ? sc : (sc?.name || sc?.shortName || "");
			return /horizon walker/i.test(sn);
		});
		if (isHw && flags.hasPlanarWarrior === false) {
			out.push({sev: "error", code: "HW", msg: `Horizon Walker missing planarWarrior (flags ${JSON.stringify(flags)})`});
		}
	}

	return {name, file, lvl, hp, hasReport: !!report, issues: out};
}

function main () {
	if (!fs.existsSync(OUT_DIR)) {
		console.error(`✗ no export dir: ${OUT_DIR}`);
		process.exit(2);
	}
	const files = fs.readdirSync(OUT_DIR).filter(f => f.endsWith(".json") && !f.endsWith(".report.json") && !f.endsWith(".picklog.json"));
	const results = [];
	let missingReports = 0;
	for (const f of files) {
		if (SKIP.has(f.toLowerCase())) continue;
		if (ONLY && !ONLY.has(f.replace(/\.json$/i, "").toLowerCase())) continue;
		const raw = fs.readFileSync(path.join(OUT_DIR, f), "utf8");
		let j;
		try { j = JSON.parse(raw); } catch (e) {
			results.push({name: f, file: f, issues: [{sev: "error", code: "PARSE", msg: String(e)}]});
			continue;
		}
		if (!j.classes && !j.abilities) continue; // brew/monster
		const rp = path.join(OUT_DIR, f.replace(/\.json$/i, ".report.json"));
		let report = null;
		if (fs.existsSync(rp)) {
			try { report = JSON.parse(fs.readFileSync(rp, "utf8")); } catch (e) {
				results.push({name: j.name || f, file: f, issues: [{sev: "error", code: "REPORT_PARSE", msg: String(e)}]});
				continue;
			}
		} else {
			missingReports++;
		}
		results.push(issuesFor(f, j, report));
	}

	let errors = 0;
	let warns = 0;
	for (const r of results) {
		const bad = r.issues.filter(i => i.sev === "error");
		const w = r.issues.filter(i => i.sev === "warn");
		errors += bad.length;
		warns += w.length;
		const tag = r.hasReport ? "report" : "no-report";
		if (!r.issues.length) {
			console.log(`✓ ${r.name}  L${r.lvl} HP=${r.hp}  (${tag})`);
			continue;
		}
		console.log(`${bad.length ? "✗" : "!"} ${r.name}  L${r.lvl} HP=${r.hp}  (${tag})`);
		for (const i of r.issues) console.log(`    ${i.sev === "error" ? "ERR" : "WARN"} ${i.code}: ${i.msg}`);
	}
	console.log(`\n${results.length} NPCs  ${errors} error(s)  ${warns} warning(s)  ${missingReports} missing report(s)`);
	if (missingReports) {
		console.log("Re-run this script when more *.report.json files land — those NPCs will get spawn-warning / flag checks automatically.");
	}
	process.exit(errors ? 1 : 0);
}

main();
