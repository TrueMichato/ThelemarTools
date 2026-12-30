import {disclosure, element} from "./itempack-editor.js";

const GROUPS = {
	"unverified-profile": "Local schemas not verified",
	"unverified-composition": "Composition not verified",
	"invalid-composition": "Invalid composition",
	"unresolved-reference": "Unresolved references",
	"incomplete-spell-parent": "Incomplete spell identities",
	"self-spell-parent": "Self-referencing spells",
	"ambiguous-spell-parent": "Ambiguous spell parents",
	"missing-spell-parent": "Missing spell parents",
	"unverified-spell-source": "Spell sources not supplied",
	"matched-spell-parent": "Matched spell parents",
	"incomplete-subclass-parent": "Incomplete subclass identities",
	"self-subclass-parent": "Self-referencing subclasses",
	"ambiguous-subclass-parent": "Ambiguous subclass parents",
	"near-subclass-parent": "Subclass fields differ",
	"missing-subclass-parent": "Missing subclass parents",
	"unverified-subclass-source": "Subclass sources not supplied",
	"matched-subclass-parent": "Matched subclass parents",
	"brew-schema": "Brew schema diagnostics",
	"unverified-dependency": "Dependencies not loaded",
	"unverified-copy": "Copies not verified",
	"matched-reference": "Same-book matches",
	"composition-shape": "Composition shape checks",
};
const count = n => n.toLocaleString("en-US");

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
	const name = identity?.name ?? reference?.name;
	if (typeof name === "string") label.append(` · ${name}`);
	const row = disclosure(label);
	row.dataset.result = disposition;
	if (identity) row.append(element("p", "Record: ", element("code", entity), " ", JSON.stringify(identity)));
	if (sourceId != null) row.append(element("p", `Source ID: ${JSON.stringify(sourceId)}`));
	if (reference) row.append(element("p", `Reference: ${JSON.stringify(reference)}`));
	if (matchedPath) {
		const file = finding.matchedFile ? `File ${finding.matchedFileNumber}: ${finding.matchedFile} ` : "";
		row.append(element("p", "Matches: ", file, element("code", matchedPath)));
	}
	if (finding.examples) {
		const near = finding.code === "near-subclass-parent";
		const total = finding.candidateCount;
		const shown = total > finding.examples.length ? "First two of " : "";
		row.append(element("p", `${shown}${count(total)} ${near ? `close candidate${total === 1 ? "" : "s"} (not matched)` : "matches"}:`));
		for (const {file, fileNumber, path, identity: found, differingFields} of finding.examples) {
			row.append(element("p", `File ${fileNumber}: ${file} `, element("code", path)));
			if (!near) continue;
			for (const field of differingFields) {
				const difference = element("p", element("b", field),
					element("span", "Requested: ", element("code", reference[field])),
					element("span", "Found: ", element("code", found[field])));
				difference.className = "field-difference";
				row.append(difference);
			}
		}
	}
	row.append(element("p", "Target: ", element("code", target)), element("p", reason), element("p", element("b", "Next step: "), remedy));
	return row;
}

function identityText (value) {
	if (!value) return "";
	return Object.values(value).filter(it => typeof it === "string" || typeof it === "number").join("|").toLowerCase();
}

function showFindings (container, {findings, entities, summary}) {
	const search = element("input");
	search.type = "search";
	const hint = element("p", "Search by record, requested or found name, source, file, path or diagnostic text.");
	hint.id = "finding-hint";
	search.setAttribute("aria-describedby", hint.id);
	const collection = element("select", new Option("All collections", ""), new Option("Whole book (no record)", "book"));
	for (const name of Object.keys(summary.collections).sort()) {
		collection.append(new Option(name, `/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`));
	}
	const category = element("select", new Option("All categories", ""));
	const codes = new Set([...Object.keys(GROUPS), ...Object.keys(summary.findingsByCode)]);
	for (const code of codes) {
		if (summary.findingsByCode[code]) category.append(new Option(GROUPS[code] ?? code, code));
	}
	const disposition = element("select", new Option("All dispositions", ""), new Option("Blocked", "blocked"), new Option("Unknown", "unknown"));
	const filters = element("div", element("label", "Collection", collection), element("label", "Finding category", category), element("label", "Disposition", disposition));
	filters.className = "pair";
	const reset = element("button", "Reset filters");
	reset.type = "button";
	const result = element("p");
	result.setAttribute("aria-live", "polite");
	const actions = element("div", result, reset);
	actions.className = "actions";
	const groups = element("div");
	container.append(element("label", "Search findings", search), hint, filters, actions, groups);

	const identities = new Map();
	const indexed = findings.map(row => {
		const owner = entities[row.entity];
		const record = owner?.identity ? row.entity : "";
		if (record && !identities.has(record)) identities.set(record, `${identityText(owner.identity)}\n${identityText(owner.copyOf)}`);
		const text = [
			row.path || "Whole book", row.target, row.code, GROUPS[row.code], row.reason, row.remedy,
			row.matchedPath, row.matchedFile, JSON.stringify(row.sourceId), identityText(row.reference),
			...(row.examples ?? []).flatMap(example => [example.file, example.path, identityText(example.identity), ...example.differingFields ?? []]),
		].join("\n").toLowerCase();
		return {row, record, root: row.path.split("/", 2).join("/"), text};
	});
	function update () {
		const query = search.value.trim().toLowerCase();
		const matches = indexed.filter(it => {
			if (collection.value === "book" && it.record) return false;
			if (collection.value.startsWith("/") && it.root !== collection.value) return false;
			if (category.value && it.row.code !== category.value) return false;
			if (disposition.value && it.row.disposition !== disposition.value) return false;
			return !query || it.text.includes(query) || identities.get(it.record)?.includes(query);
		});
		const records = new Set(matches.map(it => it.record).filter(Boolean));
		const whole = matches.filter(it => !it.record).length;
		result.textContent = `${count(matches.length)} of ${count(findings.length)} findings · ${count(records.size)} unique ${records.size === 1 ? "record" : "records"} · ${count(whole)} whole-book ${whole === 1 ? "finding" : "findings"}`;
		if (!matches.length) result.append(". No findings match. Try a different search or reset the filters.");
		groups.replaceChildren();
		for (const code of codes) {
			const rows = matches.filter(it => it.row.code === code);
			if (rows.length) groups.append(pagedGroup(GROUPS[code] ?? code, rows, it => findingRow(it.row, entities)));
		}
		if (groups.childElementCount === 1 && (query || collection.value || category.value || disposition.value)) groups.firstElementChild.open = true;
	}
	search.oninput = update;
	for (const select of [collection, category, disposition]) select.onchange = update;
	reset.onclick = () => {
		search.value = collection.value = category.value = disposition.value = "";
		update();
		search.focus();
	};
	update();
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
	);
	if (summary.spellReferenceFiles) {
		const files = summary.spellReferenceFiles.map(({file, records, sources}, index) => element("p", `File ${index + 1}: ${file} · ${count(records)} spells · ${sources.join(", ") || "No sources"}`));
		container.append(disclosure(`Spell reference files (${files.length})`, ...files),
			element("p", `${count(summary.findingsByCode["matched-spell-parent"] ?? 0)} direct spell parents matched. This checks identity only, not inheritance, modifications or declared dependencies.`));
	}
	if (summary.subclassReferenceFiles) {
		const files = summary.subclassReferenceFiles.map(({file, records, sources}, index) => element("p", `File ${index + 1}: ${file} · ${count(records)} ${records === 1 ? "subclass" : "subclasses"} · ${sources.join(", ") || "No sources"}`));
		const matched = summary.findingsByCode["matched-subclass-parent"] ?? 0;
		const review = findings.filter(it => it.target === "book:subclass" && it.path.endsWith("/_copy") && it.code !== "matched-subclass-parent").length;
		container.append(disclosure(`Subclass reference files (${files.length})`, ...files),
			element("p", `${count(matched)} direct subclass parents matched. ${count(review)} to review. Only one exact match on all five fields counts. This does not verify inheritance or change the schema verdict.`));
	}
	container.append(element("h3", `Findings (${count(findings.length)})`),
		element("p", findings.length ? "One record can have several findings. Expand a path for the reason and next step." : "No findings. This does not verify display, links in text or rules."));
	if (findings.length) showFindings(container, {findings, entities, summary});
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
	const spells = byId("book-spells");
	const subclasses = byId("book-subclasses");
	const selections = [
		{input: spells, clear: byId("clear-spells"), total: byId("spell-selection"), label: "Spell"},
		{input: subclasses, clear: byId("clear-subclasses"), total: byId("subclass-selection"), label: "Subclass"},
	];
	const brew = byId("book-brew");
	const scenes = byId("book-scenes");
	const report = byId("book-report");
	const status = byId("book-status");
	const error = byId("book-error");
	let pending;

	function invalidate (message) {
		pending?.abort();
		for (const {input, clear, total} of selections) {
			const files = Array.from(input.files);
			clear.hidden = !files.length;
			const bytes = files.reduce((sum, file) => sum + file.size, 0);
			total.textContent = files.length ? `${count(files.length)} ${files.length === 1 ? "file" : "files"} · ${count(bytes)} bytes` : "";
		}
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
	for (const input of [bookFile, spells, subclasses, brew, scenes]) {
		input.onchange = () => invalidate(bookFile.files.length ? "Run inspection to check the selected files." : "Choose a book to inspect.");
		input.addEventListener("cancel", () => invalidate("Selection cancelled. Check the files before running inspection."));
	}
	for (const {input, clear, label} of selections) {
		clear.onclick = () => {
			input.value = "";
			invalidate(`${label} references removed. Run inspection to refresh the report.`);
			input.focus();
		};
	}
	byId("clear-inspection").onclick = () => {
		bookFile.value = spells.value = subclasses.value = brew.value = scenes.value = "";
		invalidate("Inspection cleared.");
		bookFile.focus();
	};
	run.onclick = async () => {
		const [file] = bookFile.files;
		invalidate("Checking the book on this device…");
		pending = new AbortController();
		const {signal} = pending;
		run.disabled = true;
		try {
			const engine = await loadEngine();
			if (signal.aborted) return;
			if (!engine.checkInspectionBook) throw new Error("The cached engine cannot inspect books. Reload the workspace before retrying.");
			if (file.size > engine.MAX_BOOK_BYTES) throw new RangeError("The book exceeds 5 MiB. Choose a smaller file. No partial report was made.");
			const book = await engine.readJsonFile(file);
			if (signal.aborted) return;
			engine.checkInspectionBook(book);
			const inspect = await engine.createBrowserCompatibilityReporter({
				brewFiles: brew.files,
				scenesFile: scenes.files[0],
				spellReferenceFiles: spells.files,
				subclassReferenceFiles: subclasses.files,
				signal,
			});
			if (signal.aborted) return;
			const result = inspect(book);
			if (subclasses.files.length && !result.summary.subclassReferenceFiles) throw new Error("The cached engine cannot inspect subclass references. Reload the workspace before retrying.");
			showReport(report, file, book, result);
			status.textContent = "Read-only inspection complete.";
			if (!panel.hidden && (document.activeElement === document.body || document.activeElement === run)) report.firstElementChild.focus();
		} catch (cause) {
			if (signal.aborted) return;
			report.replaceChildren();
			status.textContent = "";
			error.textContent = cause instanceof SyntaxError ? "Invalid JSON. Check the book file and try again." : `Inspection failed. ${cause.message}`;
		} finally {
			if (!signal.aborted) run.disabled = false;
		}
	};
}
