import {element} from "./itempack-editor.js";

function disclosure (title, ...content) {
	return element("details", element("summary", title), ...content);
}

function outcome ({disposition, path, reason, remedy}) {
	const result = disposition === "preserved-outside" ? "companion-only" : disposition;
	const node = element("div",
		element("strong", result), " ", element("code", path || "/"),
		element("p", reason), element("p", remedy),
	);
	node.className = "outcome";
	node.dataset.result = result;
	return node;
}

function showFields (report, records) {
	const groups = new Map();
	for (const field of report.fields) {
		if (!groups.has(field.entity)) groups.set(field.entity, []);
		groups.get(field.entity).push(field);
	}
	const details = disclosure(`Field outcomes (${report.fields.length})`,
		element("p", report.formatVersion !== 1 ? "Paths refer to the native master." : "Paths refer to the source book, before omissions."),
	);
	for (const [path, fields] of groups) {
		const name = records.get(fields[0].id)?.label ?? path;
		const group = disclosure(`${name} · ${fields.length} paths`);
		group.addEventListener("toggle", () => {
			if (!group.open || group.childElementCount > 1) return;
			for (const field of fields) group.append(outcome(field));
		});
		details.append(group);
	}
	return details;
}

function showLinks (report, records) {
	const details = disclosure(`References (${report.dependencies.length})`);
	for (const {from, to, kind, role, path, reference} of report.dependencies) {
		const target = records.get(to)?.label ?? `Unresolved: ${JSON.stringify(reference)}`;
		details.append(element("p", `${records.get(from)?.label ?? "Book"} → ${role ?? kind}: ${target}`,
			element("br"), element("code", path), element("br"), element("code", `${from ?? "Book"} → ${to ?? "?"}`)));
	}
	return details;
}

function showOmissions (findings, records, onApprove) {
	const form = element("div", element("h3", "Keep only in the companion"));
	const choices = findings.map(finding => {
		const input = element("input");
		input.type = "checkbox";
		const label = element("label", input, `Omit ${records.get(finding.id).label} at ${finding.path}`);
		label.className = "omit";
		form.append(label, element("p", finding.reason));
		return input;
	});
	const approve = element("button", "Approve omissions and recheck");
	approve.type = "button";
	approve.disabled = true;
	form.onchange = () => approve.disabled = !choices.every(input => input.checked);
	approve.onclick = () => onApprove(findings.filter((_, i) => choices[i].checked).map(it => it.approval));
	form.append(approve);
	return form;
}

export function showPreview ({container, records, result, onApprove, onDownload}) {
	const {report, portable, companion} = result;
	const ready = report.formatVersion === 1 && !report.blocked && report.schemaStatus === "valid" && portable && companion;
	const status = element("dl");
	for (const [label, value] of [
		["Native structure", report.structureStatus],
		["Dependencies", report.dependencyStatus],
		["5etools schema", report.schemaStatus],
		["Target display", report.displayStatus],
		["Gameplay", report.gameplayStatus],
	]) {
		const state = element("dd", value);
		state.dataset.result = value;
		status.append(element("dt", label), state);
	}
	container.replaceChildren(status, element("h3", ready ? "Portable pair ready" : report.formatVersion !== 1 ? "Preview only" : "Export blocked"));
	for (const issue of report.gameplayFindings) container.append(outcome(issue));
	const omissions = report.findings.filter(it => it.code === "approval-required");
	const canApprove = omissions.length && report.formatVersion === 1 && report.schemaStatus === "valid" && omissions.length === report.findings.length;
	if (canApprove) container.append(showOmissions(omissions, records, onApprove));
	for (const issue of report.findings) {
		if (!canApprove || issue.code !== "approval-required") container.append(outcome(issue));
	}
	if (ready) {
		const actions = element("div");
		actions.className = "actions";
		for (const [name, file] of [["portable", portable], ["companion", companion]]) {
			const button = element("button", `Download ${name}`);
			button.type = "button";
			button.onclick = () => onDownload(name, file);
			actions.append(button);
		}
		container.append(element("p", "Keep both files together. Only the portable JSON goes to 5etools. Omitted materials have no effect there."),
			actions, disclosure("Portable JSON", element("pre", JSON.stringify(portable, null, 2))));
	}
	container.append(showLinks(report, records), showFields(report, records),
		disclosure("What these checks mean", ...report.caveats.map(text => element("p", text)), element("p", `Converter ${report.converterVersion}`)));
}
