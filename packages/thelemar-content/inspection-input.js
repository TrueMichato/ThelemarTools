export const MAX_BOOK_BYTES = 5 * 1024 * 1024;

export function assertBook (book) {
	if (!book || typeof book !== "object" || Array.isArray(book)) throw new TypeError("Expected a whole JSON book object.");
	if (["sync", "async", "syncStyle"].some(key => Object.hasOwn(book, key))) throw new TypeError("A site backup is not a book. Choose a homebrew JSON file.");
	if (book.format === "thelemar.item-pack" || book.format === "thelemar.item-companion") throw new TypeError("Choose the original book, not a master or companion.");
}

export function checkInspectionBook (book, totals = {collections: 0, records: 0, fields: 0}) {
	assertBook(book);
	const collections = Object.values(book).filter(Array.isArray);
	if (!collections.length) throw new TypeError("No book collections found. Choose a JSON book with at least one list of records.");
	totals.collections += collections.length;
	totals.records += collections.reduce((sum, rows) => sum + rows.length, 0);
	if (totals.collections > 100 || totals.records > 5000) {
		throw new RangeError("Inspection supports up to 100 collections and 5,000 records. No partial report was made.");
	}
	function visit (value, depth) {
		if (!value || typeof value !== "object") return;
		const children = Object.values(value);
		totals.fields += children.length;
		if (depth > 50 || totals.fields > 125000) throw new RangeError("Inspection exceeds 50 nested levels or 125,000 fields. No partial report was made.");
		for (const child of children) visit(child, depth + 1);
	}
	visit(book, 0);
}

export function jsonNumber (key, value) {
	if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
		throw new TypeError(`Cannot preserve the number in ${key || "this document"} safely.`);
	}
	return value;
}

export async function readJsonFile (file) {
	const text = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer());
	return JSON.parse(text, jsonNumber);
}

export async function loadSpellReferences (files, signal) {
	if (!files.length) return [];
	if (files.length > 16 || files.reduce((sum, file) => sum + file.size, 0) > MAX_BOOK_BYTES) {
		throw new RangeError("Choose up to 16 spell reference files totalling at most 5 MiB. No partial report was made.");
	}
	const totals = {collections: 0, records: 0, fields: 0};
	const references = [];
	for (const file of files) {
		signal?.throwIfAborted();
		try {
			const book = await readJsonFile(file);
			assertBook(book);
			if (!Array.isArray(book.spell)) throw new TypeError("Expected a spell array at /spell.");
			checkInspectionBook(book, totals);
			references.push({file: file.name, book});
		} catch (cause) {
			const problem = cause instanceof SyntaxError ? "Invalid JSON." : cause.message;
			throw new Error(`Spell reference ${file.name}: ${problem}`, {cause});
		}
	}
	signal?.throwIfAborted();
	return references;
}
