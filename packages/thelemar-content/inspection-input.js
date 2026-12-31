export const MAX_BOOK_BYTES = 5 * 1024 * 1024;
export const PARENT_KINDS = ["spell", "subclass", "race", "item", "class"];
export const SUBCLASS_FIELDS = ["name", "shortName", "source", "className", "classSource"];
const NAME_SOURCE_FIELDS = ["name", "source"];
const BOOK_LIMITS = {collections: 100, fields: 125000};
const SUBCLASS_LIMITS = {collections: 200, fields: 160000};

export function assertBook (book) {
	if (!book || typeof book !== "object" || Array.isArray(book)) throw new TypeError("Expected a whole JSON book object.");
	if (["sync", "async", "syncStyle"].some(key => Object.hasOwn(book, key))) throw new TypeError("A site backup is not a book. Choose a homebrew JSON file.");
	if (book.format === "thelemar.item-pack" || book.format === "thelemar.item-companion") throw new TypeError("Choose the original book, not a master or companion.");
}

function checkSize ({collections, records, fields}, limits) {
	if (collections > limits.collections || records > 5000) {
		throw new RangeError(`Inspection supports up to ${limits.collections} collections and 5,000 records. No partial report was made.`);
	}
	if (fields > limits.fields) throw new RangeError(`Inspection exceeds 50 nested levels or ${limits.fields.toLocaleString("en-US")} fields. No partial report was made.`);
}

function measureBook (book) {
	assertBook(book);
	const collections = Object.values(book).filter(Array.isArray);
	if (!collections.length) throw new TypeError("No book collections found. Choose a JSON book with at least one list of records.");
	const size = {collections: collections.length, records: collections.reduce((sum, rows) => sum + rows.length, 0), fields: 0};
	checkSize(size, BOOK_LIMITS);
	function visit (value, depth) {
		if (!value || typeof value !== "object") return;
		const children = Object.values(value);
		size.fields += children.length;
		if (depth > 50 || size.fields > BOOK_LIMITS.fields) throw new RangeError("Inspection exceeds 50 nested levels or 125,000 fields. No partial report was made.");
		for (const child of children) visit(child, depth + 1);
	}
	visit(book, 0);
	return size;
}

export function checkInspectionBook (book, totals, limits = BOOK_LIMITS) {
	const size = measureBook(book);
	if (!totals) return;
	for (const key of Object.keys(size)) totals[key] += size[key];
	checkSize(totals, limits);
}

export function jsonNumber (key, value) {
	if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
		throw new TypeError(`Cannot preserve the number in ${key || "this document"} safely.`);
	}
	return value;
}

export async function readJsonFile (file) {
	const bytes = await file.arrayBuffer();
	if (file.size != null && bytes.byteLength !== file.size) throw new Error("File size changed. Choose the file again.");
	const text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
	return JSON.parse(text, jsonNumber);
}

export function normalized (value) {
	return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function parentKey (record, kind) {
	const parts = (kind === "subclass" ? SUBCLASS_FIELDS : NAME_SOURCE_FIELDS).map(key => normalized(record?.[key]));
	return parts.every(Boolean) ? JSON.stringify(parts) : null;
}

function preflight (files, kind, maxFiles, mib) {
	if (files.some(file => typeof file?.name !== "string" || !Number.isSafeInteger(file.size) || file.size < 0 || typeof file.arrayBuffer !== "function")) {
		throw new TypeError(`Expected a local ${kind} reference file.`);
	}
	if (files.length > maxFiles || files.reduce((sum, file) => sum + file.size, 0) > mib * 1024 * 1024) {
		throw new RangeError(`Choose up to ${maxFiles} ${kind} reference files totalling at most ${mib} MiB. No partial report was made.`);
	}
	const large = files.find(file => file.size > MAX_BOOK_BYTES);
	if (large) throw new RangeError(`The ${kind} reference ${large.name} exceeds 5 MiB. No partial report was made.`);
}

async function readReference (file, kind, totals, signal) {
	const book = await readJsonFile(file);
	signal?.throwIfAborted();
	assertBook(book);
	const rows = book[kind];
	// A class without subclasses (e.g. Sidekick) can omit the collection entirely.
	const classOnly = kind === "subclass" && !Object.hasOwn(book, kind) && Array.isArray(book.class) && book.class.length
		&& book.class.every(row => normalized(row?.name) && normalized(row?.source)) && Array.isArray(book.classFeature);
	if (!Array.isArray(rows) && !classOnly) throw new TypeError(`Expected a ${kind} array at /${kind}.`);
	checkInspectionBook(book, totals, kind === "subclass" ? SUBCLASS_LIMITS : BOOK_LIMITS);
	const declared = !classOnly && Array.isArray(book._meta?.sources) ? book._meta.sources : [];
	return {rows: rows ?? [], sources: new Set(declared.map(it => normalized(it?.json)).filter(Boolean))};
}

async function loadIndex (files, kind, signal) {
	const isSubclass = kind === "subclass";
	const label = kind === "race" ? "Species" : kind[0].toUpperCase() + kind.slice(1);
	const totals = {collections: 0, records: 0, fields: 0};
	const index = {files: [], sources: new Set(), byIdentity: new Map(), bySource: new Map()};
	for (const [i, file] of files.entries()) {
		signal?.throwIfAborted();
		const description = `${label} reference ${file.name}`;
		let reference;
		try {
			reference = await readReference(file, kind, totals, signal);
		} catch (cause) {
			signal?.throwIfAborted();
			const problem = cause instanceof SyntaxError ? "Invalid JSON." : cause.message;
			throw new Error(`${description}: ${problem}`, {cause});
		}
		const {rows, sources} = reference;
		rows.forEach((record, j) => {
			const key = parentKey(record, kind);
			const path = `/${kind}/${j}`;
			if (!key) throw new TypeError(`${description} at ${path}: ${isSubclass ? SUBCLASS_FIELDS.join(", ") : "both name and source"} are required.`);
			const source = normalized(record.source);
			sources.add(source);
			const location = {file: file.name, fileNumber: i + 1, path};
			if (!index.byIdentity.has(key)) index.byIdentity.set(key, []);
			index.byIdentity.get(key).push(location);
			if (!isSubclass) return;
			const identity = Object.fromEntries(SUBCLASS_FIELDS.map(field => [field, record[field]]));
			if (!index.bySource.has(source)) index.bySource.set(source, []);
			index.bySource.get(source).push({location, identity, name: normalized(record.name), shortName: normalized(record.shortName)});
		});
		for (const source of sources) index.sources.add(source);
		index.files.push({file: file.name, records: rows.length, sources: [...sources]});
	}
	return index;
}

export async function loadParentIndexes (references, signal) {
	const selections = PARENT_KINDS.map(kind => {
		const files = references[`${kind}ReferenceFiles`];
		return [kind, files === undefined ? [] : Array.from(files)];
	});
	// Check every selection's file and byte budget before reading the first reference.
	for (const [kind, files] of selections) {
		if (kind === "subclass") preflight(files, kind, 24, 8);
		else preflight(files, kind, 16, 5);
	}
	const indexes = {};
	for (const [kind, files] of selections) {
		if (files.length) indexes[kind] = await loadIndex(files, kind, signal);
	}
	return indexes;
}
