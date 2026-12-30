export const ITEM_COMPOSITION_KEYS = Object.freeze(["material", "appliedUpgrades", "socketedGemstones"]);
export const ITEM_COMPOSITION_SCHEMA_PATH = "schema/site/item-composition.json";

const ITEM_COLLECTION_KEYS = ["item", "baseitem"];

export function getItemComposition (item) {
	return Object.fromEntries(
		ITEM_COMPOSITION_KEYS
			.filter(prop => Object.hasOwn(item, prop))
			.map(prop => [prop, item[prop]]),
	);
}

export function hasItemComposition (item) {
	return ITEM_COMPOSITION_KEYS.some(prop => Object.hasOwn(item, prop));
}

export function getDataWithoutItemComposition (data) {
	const isModified = ITEM_COLLECTION_KEYS
		.some(prop => (data[prop] || []).some(item => hasItemComposition(item)));
	if (!isModified) return {data, isModified};

	const out = structuredClone(data);
	for (const prop of ITEM_COLLECTION_KEYS) {
		for (const item of out[prop] || []) {
			for (const compositionProp of ITEM_COMPOSITION_KEYS) delete item[compositionProp];
		}
	}
	return {data: out, isModified};
}

export function getItemCompositionErrors ({data, filePath, validate}) {
	const errors = [];
	for (const prop of ITEM_COLLECTION_KEYS) {
		for (const item of data[prop] || []) {
			const composition = getItemComposition(item);
			if (!Object.keys(composition).length || validate(composition)) continue;

			const identity = `${item.name || "(Unnamed)"}|${item.source || "(No source)"}`;
			const details = validate.errors
				.map(error => `${error.instancePath || "/"} ${error.message}`)
				.join("; ");
			errors.push(`${filePath} :: ${prop} "${identity}": ${details}`);
		}
	}
	return errors;
}
