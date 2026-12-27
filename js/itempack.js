import {getRecords, showEditor, showRecords} from "./itempack/itempack-editor.js";
import {initBookInspection} from "./itempack/itempack-inspection.js";
import {showPreview} from "./itempack/itempack-preview.js";

const byId = id => document.getElementById(id);
const workspace = byId("workspace");
const error = byId("error");
const status = byId("status");
const select = byId("record");
let engine;
let converter;
let master;
let records;
let preview;
let selected;
let readDraft;
let pending = false;
let masterState = "clean";

const hasUnsavedWork = () => pending || masterState !== "clean";

function updateCopySource () {
	const [file] = byId("copy-file").files;
	byId("copy-source").textContent = pending ? "Apply or discard the current draft before converting."
		: file ? `Copy from file: ${file.name}.`
			: master && master.formatVersion !== 3 ? "Copy the current master, or choose another file below."
				: "Choose a local file to copy.";
	byId("convert-v3").disabled = pending || (!file && (!master || master.formatVersion === 3));
}

function clearCopyFiles () {
	byId("copy-file").value = byId("definitions").value = "";
	updateCopySource();
}

function guardLeave (event) {
	event.preventDefault();
	event.returnValue = true;
}

function updateGuard () {
	if (hasUnsavedWork()) window.addEventListener("beforeunload", guardLeave);
	else window.removeEventListener("beforeunload", guardLeave);
	byId("download").disabled = pending;
	byId("confirm-master").hidden = pending || masterState !== "requested";
	byId("convert").disabled = pending;
	updateCopySource();
	byId("changes").hidden = !pending;
	byId("pending").hidden = !pending;
	byId("checks").hidden = pending;
	byId("revision").textContent = pending ? "Unapplied draft" : {
		clean: "No unsaved changes",
		dirty: "Master not downloaded",
		requested: "Master download not confirmed. Check your downloads before confirming.",
	}[masterState];
}

function loadEngine () {
	return import("./itempack/itempack-engine.js").catch(cause => {
		throw new Error("The local item converter could not load. Reload the workspace before retrying.", {cause});
	});
}

async function run (message, action) {
	if (workspace.disabled) return;
	workspace.disabled = true;
	error.textContent = "";
	status.textContent = message;
	try {
		engine ??= await loadEngine();
		converter ??= await engine.createBrowserItemConverter();
		status.textContent = await action();
	} catch (cause) {
		status.textContent = "";
		error.textContent = `${cause.message} ${master ? "Your current work is still here." : "Open an item-only file with _meta and item, or a supported native master."}`;
		error.focus();
	} finally {
		workspace.disabled = false;
	}
}

function download (kind, value) {
	const url = URL.createObjectURL(engine.jsonBlob(value));
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = `item-pack-v${master.formatVersion}.${kind}.json`;
	anchor.click();
	setTimeout(() => URL.revokeObjectURL(url), 60000);
	status.textContent = `Download requested: ${anchor.download}. Check your browser’s downloads.`;
}

function renderPreview (result = preview) {
	showPreview({
		container: byId("result"),
		records,
		result,
		onDownload: download,
		onApprove: approvedOmissions => run("Checking omissions…", async () => {
			const checked = await converter.exportItems(master, {approvedOmissions});
			renderPreview(checked);
			byId("preview").focus();
			return checked.report.blocked ? "The export is still blocked." : "Approved for this master and target only.";
		}),
	});
}

function markDraft () {
	if (pending) return;
	pending = true;
	byId("result").replaceChildren();
	status.textContent = "Apply or discard the draft before downloading.";
	error.textContent = "";
	updateGuard();
}

function renderEditor (adding) {
	select.querySelector("option[value='']")?.remove();
	if (adding) {
		const option = new Option("New record (draft)", "");
		option.disabled = true;
		select.prepend(option);
	}
	select.value = adding ? "" : selected;
	byId("raw").hidden = !!adding;
	const {format, formatVersion, packId, rulesVersion, provenance, _meta} = master;
	byId("raw").querySelector("pre").textContent = JSON.stringify({format, formatVersion, packId, rulesVersion, provenance, _meta, record: records.get(selected).row}, null, 2);
	readDraft = showEditor({
		container: byId("fields"),
		incoming: byId("incoming"),
		master,
		records,
		dependencies: preview.report.dependencies,
		selected,
		adding,
		newId: converter.newId,
		readJsonFile: engine.readJsonFile,
	});
	pending = false;
	updateGuard();
	if (adding) {
		markDraft();
		byId("fields").querySelector("input").focus();
	}
}

function replaceDraft () {
	if (!pending) return true;
	if (!window.confirm("Discard the unapplied draft?")) return false;
	renderPreview();
	status.textContent = "Draft discarded.";
	error.textContent = "";
	return true;
}

async function applyMaster (next, {id = next.item[0].id, filename, changed = true} = {}) {
	const result = await converter.exportItems(next, {approvedOmissions: []});
	if (filename != null && hasUnsavedWork() && !window.confirm("Replace this workspace and lose any unsaved changes?")) return false;
	master = next;
	records = getRecords(master);
	preview = result;
	selected = id;
	masterState = changed ? "dirty" : "clean";
	if (filename != null) {
		byId("filename").textContent = filename || "Local file";
		byId("restore").open = false;
		byId("portable").value = byId("companion").value = "";
		clearCopyFiles();
		byId("compose").open = false;
	}
	byId("welcome").hidden = byId("drop-hint").hidden = true;
	byId("work").hidden = byId("download").hidden = byId("review").hidden = false;
	byId("open").classList.remove("primary");
	byId("download").classList.add("primary");
	byId("master-title").textContent = `Format ${master.formatVersion} master`;
	byId("conversion").hidden = master.formatVersion !== 1;
	byId("target").textContent = `${master.target}${master.rulesVersion ? ` · Rules: ${master.rulesVersion}` : ""}`;
	showRecords({
		select,
		add: byId("add"),
		records,
		selected,
		version: master.formatVersion,
		onAdd: kind => { if (replaceDraft()) renderEditor(kind); },
	});
	renderEditor();
	renderPreview();
	byId("master-title").focus();
	return true;
}

function openFile (file) {
	return run("Opening local file…", async () => {
		if (!file) throw new Error("Choose one JSON file. For two related files, use Restore pair.");
		const json = await engine.readJsonFile(file);
		if (json && !Object.hasOwn(json, "format") && (json.itemUpgrade || json.draconicResonance)) {
			const pendingFile = new DataTransfer();
			pendingFile.items.add(file);
			byId("copy-file").files = pendingFile.files;
			byId("definitions").value = "";
			updateCopySource();
			byId("compose").open = true;
			byId("compose").querySelector("summary").focus();
			return "Local definitions found. Review File to copy, then convert explicitly. Whole books cannot be converted.";
		}
		const next = await converter.openItems(json);
		const imported = !json.format;
		if (!await applyMaster(next, {filename: file.name, changed: imported})) return "Open cancelled.";
		return imported ? "Imported with new IDs. Download the master to keep them." : "Reopened the native master with its original IDs.";
	});
}

// Capture even drops outside the file controls. They must never reach a brew installer.
for (const type of ["dragover", "drop"]) {
	document.addEventListener(type, event => {
		event.preventDefault();
		event.stopImmediatePropagation();
		if (type === "drop") openFile(event.dataTransfer.files.length === 1 ? event.dataTransfer.files[0] : null);
	}, true);
}
byId("open").onclick = () => byId("file").click();
byId("file").onchange = event => {
	const [file] = event.target.files;
	event.target.value = "";
	if (file) openFile(file);
};
byId("restore-pair").onclick = () => run("Checking both files…", async () => {
	const [portable] = byId("portable").files;
	const [companion] = byId("companion").files;
	if (!portable || !companion) throw new Error("Choose both the portable file and its companion. One file cannot restore the master.");
	const next = await converter.restoreItems(await engine.readJsonFile(portable), await engine.readJsonFile(companion));
	return await applyMaster(next, {filename: portable.name}) ? "Restored the original master and IDs." : "Restore cancelled.";
});
byId("download").onclick = () => {
	download("master", master);
	// A download request has no completion signal: Save As can still be cancelled.
	if (masterState !== "clean") masterState = "requested";
	updateGuard();
};
byId("confirm-master").onclick = () => {
	if (pending || masterState !== "requested") return;
	masterState = "clean";
	status.textContent = "You confirmed you saved this master.";
	updateGuard();
	byId("download").focus();
};
byId("convert").onclick = () => {
	if (!window.confirm("Work on a format 2 copy instead? Download format 1 first if you need its export route. Your input file will not change.")) return;
	run("Checking local links…", async () => {
		await applyMaster(await converter.convertToV2(master), {id: selected});
		return "Converted a copy. Format 2 supports native downloads and preview only.";
	});
};
byId("copy-file").onchange = updateCopySource;
byId("clear-copy").onclick = clearCopyFiles;
byId("convert-v3").onclick = () => run("Checking local definitions and links…", async () => {
	const [file] = byId("copy-file").files;
	const [definitions] = byId("definitions").files;
	const input = file ? await engine.readJsonFile(file) : master;
	const options = definitions ? await engine.readJsonFile(definitions) : {};
	const next = await converter.convertToV3(input, options);
	if (!file && !window.confirm("Switch to a format 3 copy? Download your current master first if you need its format. Your input file will not change.")) return "Conversion cancelled.";
	if (!await applyMaster(next, file ? {filename: file.name} : {id: selected})) return "Conversion cancelled.";
	clearCopyFiles();
	byId("compose").open = false;
	return "Converted a copy. Download the new master separately. Format 3 cannot export a portable pair.";
});
select.onchange = () => {
	if (!replaceDraft()) {
		select.value = byId("raw").hidden ? "" : selected;
		return;
	}
	selected = select.value;
	renderEditor();
};
byId("editor").oninput = markDraft;
byId("editor").onsubmit = event => {
	event.preventDefault();
	if (!pending) return;
	run("Checking the draft…", async () => {
		const {draft, id} = await readDraft();
		await applyMaster(await converter.editItems(master, draft), {id});
		return "Changes applied. Download the master to keep them.";
	});
};
byId("discard").onclick = () => {
	if (!replaceDraft()) return;
	renderEditor();
	select.focus();
};

async function checkSchemas () {
	const brewFiles = byId("brew").files;
	const [scenesFile] = byId("scenes").files;
	const complete = !!(brewFiles.length && scenesFile);
	byId("result").replaceChildren();
	byId("pins").textContent = "";
	converter = await engine.createBrowserItemConverter();
	try {
		if (complete) converter = await engine.createBrowserItemConverter({brewFiles, scenesFile});
	} finally {
		preview = await converter.exportItems(master, {approvedOmissions: []});
		renderPreview();
	}
	const message = !complete ? "Select both local inputs to verify." : preview.report.schemaStatus === "unverified"
		? "Could not verify these schemas. Check that both match the pinned versions."
		: "Local schema files matched. See the separate brew verdict below.";
	byId("pins").textContent = message;
	return message;
}
for (const id of ["brew", "scenes"]) byId(id).onchange = () => run("Reading local schemas…", checkSchemas);

initBookInspection(loadEngine);
updateCopySource();
workspace.disabled = false;
status.textContent = "";
