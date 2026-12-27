import {disclosure, element} from "./itempack-editor.js";

const GROUPS = {
	"unverified-profile": "Local schemas not verified",
	"unverified-composition": "Composition not verified",
	"invalid-composition": "Invalid composition",
	"unresolved-reference": "Unresolved references",
	"brew-schema": "Brew schema diagnostics",
	"unverified-dependency": "Dependencies not loaded",
	"unverified-copy": "Copies not verified",
	"matched-reference": "Same-book matches",
	"composition-shape": "Composition shape checks",
};
const count = n => n.toLocaleString("en-US");

function checkBook (book) {
	if (!book || typeof book !== "object" || Array.isArray(book)) throw new TypeError("Choose one whole JSON book object.");
	if (["sync", "async", "syncStyle"].some(key => Object.hasOwn(book, key))) throw new TypeError("A site backup is not a book. Choose a homebrew JSON file.");
	if (book.format === "thelemar.item-pack" || book.format === "thelemar.item-companion") throw new TypeError("Choose the original book, not a master or companion.");
	const collections = Object.values(book).filter(Array.isArray);
	if (!collections.length) throw new TypeError("No book collections found. Choose a JSON book with at least one list of records.");
	if (collections.length > 100 || collections.reduce((sum, rows) => sum + rows.length, 0) > 5000) {
		throw new RangeError("Inspection supports up to 100 collections and 5,000 records. No partial report was made.");
	}
	// The reporter inventories a pointer for every nested field, even in rejected collections.
	let fields = 0;
	function visit (value, depth) {
		if (!value || typeof value !== "object") return;
		const children = Object.values(value);
		fields += children.length;
		if (depth > 50 || fields > 125000) throw new RangeError("This book exceeds 50 nested levels or 125,000 fields. No partial report was made.");
		for (const child of children) visit(child, depth + 1);
	}
	visit(book, 0);
}

function pagedGroup (title, rows, render) {
	const size = 15;
	const list = element("div");
	const group = disclosure(`${title} (${count(rows.length)})`, list);
	let start = 0;
	const previous = element("button", "Previous");
	const next = element("button", "Next");
	const range = element("span");
	range.setAttribute("aria-live", "polite");
	if (rows.length > size) {
		const actions = element("div", previous, range, next);
		actions.className = "actions";
		list.before(actions);
		for (const button of [previous, next]) button.type = "button";
		previous.onclick = () => show(start - size, previous);
		next.onclick = () => show(start + size, next);
	}
	function show (offset, trigger) {
		start = offset;
		const page = rows.slice(start, start + size);
		list.replaceChildren(...page.map(render));
		range.textContent = `${count(start + 1)}–${count(start + page.length)} of ${count(rows.length)}`;
		previous.disabled = !start;
		next.disabled = start + size >= rows.length;
		if (trigger?.disabled) (trigger === next ? previous : next).focus();
	}
	group.ontoggle = () => {
		if (group.open) show(start);
		else list.replaceChildren();
	};
	return group;
}

function findingRow (finding, entities) {
	const {path, entity, disposition, reason, remedy, target, reference, matchedPath, sourceId} = finding;
	const identity = entities[entity]?.identity;
	const label = element("span", element("strong", disposition), " ", element("code", path || "Whole book"));
	if (typeof identity?.name === "string") label.append(` · ${identity.name}`);
	const row = disclosure(label);
	row.dataset.result = disposition;
	if (identity) row.append(element("p", "Record: ", element("code", entity), " ", JSON.stringify(identity)));
	if (sourceId != null) row.append(element("p", `Source ID: ${JSON.stringify(sourceId)}`));
	if (reference) row.append(element("p", `Reference: ${JSON.stringify(reference)}`));
	if (matchedPath) row.append(element("p", "Matches: ", element("code", matchedPath)));
	row.append(element("p", "Target: ", element("code", target)), element("p", reason), element("p", element("b", "Next step: "), remedy));
	return row;
}

function sourceWarning (sources) {
	if (!Array.isArray(sources)) return;
	const seen = new Map();
	for (const [index, source] of sources.entries()) {
		if (typeof source?.json !== "string" || !source.json.trim()) continue;
		const key = source.json.trim().toLowerCase();
		const path = `/_meta/sources/${index}/json`;
		if (seen.has(key)) {
			const warning = element("p", `Separate source check: repeated ID ${JSON.stringify(source.json)} at ${seen.get(key)} and ${path}. Give each source a unique ID and review its references. This does not change the schema verdict.`);
			warning.dataset.result = "invalid";
			return warning;
		}
		seen.set(key, path);
	}
}

function showReport (container, file, book, {schemaStatus, target, entities, summary, findings, caveats}) {
	const title = element("h2", `Book report: ${file.name}`);
	title.tabIndex = -1;
	const verdict = element("strong", schemaStatus);
	verdict.dataset.result = schemaStatus;
	const collections = Object.entries(summary.collections);
	const blocked = Object.values(entities).filter(row => row.identity && row.disposition === "blocked").length;
	const totals = element("dl");
	for (const [key, total] of collections) {
		const unsupported = Object.hasOwn(summary.unsupportedCollections ?? {}, key);
		totals.append(element("dt", element("code", key), unsupported ? " (outside schema)" : ""), element("dd", count(total)));
	}
	const breakdown = disclosure(`Collections (${collections.length})`, totals);
	const outside = summary.recordsInUnsupportedCollections;
	breakdown.append(element("p", outside == null ? "The local brew schema was unavailable. Collection support is unknown." : `${count(outside)} records in collections outside the brew schema. These are not losses.`));
	const warning = sourceWarning(book._meta?.sources);
	const profile = findings.find(row => row.code === "unverified-profile");
	container.replaceChildren(title,
		element("p", "Whole-book schema: ", verdict, ". This is not an export or gameplay check."),
		...(profile ? [element("p", profile.reason)] : []),
		...(warning ? [warning] : []),
		element("p", `${count(summary.records)} ${summary.records === 1 ? "record" : "records"}: ${count(blocked)} blocked, ${count(summary.records - blocked)} unknown. Unknown does not mean accepted.`),
		breakdown,
		element("h3", `Findings (${count(findings.length)})`),
		element("p", findings.length ? "One record can have several findings. Expand a path for the reason and next step." : "No findings. This does not verify display, links in text or rules."),
	);
	for (const code of new Set([...Object.keys(GROUPS), ...Object.keys(summary.findingsByCode)])) {
		const rows = findings.filter(row => row.code === code);
		if (rows.length) container.append(pagedGroup(GROUPS[code] ?? code, rows, row => findingRow(row, entities)));
	}
	container.append(disclosure("Scope and expected schemas",
		...caveats.map(text => element("p", text)),
		element("p", `${target.id} · schema ${target.schemaVersion}`),
		element("p", `Brew SHA-256: ${target.brewSha256}`),
		element("p", `Scenes SHA-256: ${target.scenesSha256}`),
	));
}

export function initBookInspection (loadEngine) {
	const byId = id => document.getElementById(id);
	const panel = byId("inspection");
	const toggle = byId("inspect");
	const run = byId("run-inspection");
	const bookFile = byId("book-file");
	const brew = byId("book-brew");
	const scenes = byId("book-scenes");
	const report = byId("book-report");
	const status = byId("book-status");
	const error = byId("book-error");
	let revision = 0;

	function invalidate (message) {
		revision++;
		report.replaceChildren();
		error.textContent = "";
		status.textContent = message;
		run.disabled = !bookFile.files.length;
	}
	toggle.onclick = () => {
		panel.hidden = !panel.hidden;
		toggle.setAttribute("aria-expanded", String(!panel.hidden));
		if (!panel.hidden) bookFile.focus();
	};
	for (const input of [bookFile, brew, scenes]) {
		input.onchange = () => invalidate(bookFile.files.length ? "Run inspection to check the selected files." : "Choose a book to inspect.");
		input.addEventListener("cancel", () => invalidate("Selection cancelled. Check the files before running inspection."));
	}
	byId("clear-inspection").onclick = () => {
		bookFile.value = brew.value = scenes.value = "";
		invalidate("Inspection cleared.");
		bookFile.focus();
	};
	run.onclick = async () => {
		const [file] = bookFile.files;
		invalidate("Checking the book on this device…");
		const request = revision;
		run.disabled = true;
		try {
			if (file.size > 5 * 1024 * 1024) throw new RangeError("The book exceeds 5 MiB. Choose a smaller file. No partial report was made.");
			const engine = await loadEngine();
			if (request !== revision) return;
			if (!engine.createBrowserCompatibilityReporter) throw new Error("The cached engine cannot inspect books. Reload the workspace before retrying.");
			const book = await engine.readJsonFile(file);
			if (request !== revision) return;
			checkBook(book);
			const inspect = await engine.createBrowserCompatibilityReporter({brewFiles: brew.files, scenesFile: scenes.files[0]});
			if (request !== revision) return;
			showReport(report, file, book, inspect(book));
			status.textContent = "Read-only inspection complete.";
			if (!panel.hidden && (document.activeElement === document.body || document.activeElement === run)) report.firstElementChild.focus();
		} catch (cause) {
			if (request !== revision) return;
			report.replaceChildren();
			status.textContent = "";
			error.textContent = cause instanceof SyntaxError ? "Invalid JSON. Check the book file and try again." : `Inspection failed. ${cause.message}`;
		} finally {
			if (request === revision) run.disabled = false;
		}
	};
}
