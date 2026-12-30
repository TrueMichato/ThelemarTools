import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/hist.js";
import "../../js/render.js";
import "../../js/utils-dataloader.js";
import {DataLoaderDereferencerFacade} from "../../js/utils-dataloader/utils-dataloader-dereferencing.js";
import {DataLoaderInternalUtil} from "../../js/utils-dataloader/utils-dataloader-internal-util.js";
import {jest} from "@jest/globals";

describe("DataLoader dereference diagnostics", () => {
	let timeoutSpy;
	let toastSpy;
	let warnSpy;

	beforeEach(() => {
		BrewDiagnostics.setStrictModeForTests(false);
		BrewDiagnostics.setConsoleVerbose(true);
		BrewDiagnostics.clear();
		DataLoaderInternalUtil._NOTIFIED_FAILED_DEREFERENCES = new Set();
		timeoutSpy = jest.spyOn(globalThis, "setTimeout").mockImplementation(() => 0);
		toastSpy = jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
		warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
	});

	afterEach(() => {
		BrewDiagnostics.setStrictModeForTests(false);
		BrewDiagnostics.setConsoleVerbose(false);
		timeoutSpy.mockRestore();
		toastSpy.mockRestore();
		warnSpy.mockRestore();
	});

	const getOrphanFeat = () => ({
		name: "Orphan Feat",
		source: "HB",
		_copy: {
			name: "Missing Parent",
			source: "HB-PARENT",
		},
		__diagnostic: {
			origin: "brew",
			documentId: "doc-copy",
			filename: "orphan.json",
			url: "https://example.com/orphan.json",
			prop: "feat",
		},
	});

	it("records a missing _copy parent with owner and provenance", async () => {
		const orphan = getOrphanFeat();

		await expect(DataUtil.feat.pMergeCopy([orphan], orphan, {isErrorOnMissing: false})).resolves.toBeUndefined();

		expect(BrewDiagnostics.getRecords()).toEqual([
			expect.objectContaining({
				code: BrewDiagnostics.CODES.COPY_MISSING_PARENT,
				severity: "warning",
				origin: "brew",
				documentId: "doc-copy",
				owner: {prop: "feat", name: "Orphan Feat", source: "HB"},
				fieldPath: "_copy",
				target: expect.objectContaining({
					kind: UrlUtil.PG_FEATS,
					uid: "Missing Parent|HB-PARENT",
					source: "HB-PARENT",
				}),
			}),
		]);
	});

	it("records missing classFeature and subclassFeature references with exact owner fields", async () => {
		const owner = {
			name: "Broken Feature",
			source: "HB",
			className: "Fighter",
			classSource: "PHB",
			level: 3,
			entries: [
				{type: "refClassFeature", classFeature: "Missing Class Feature|Fighter|PHB|1"},
				{
					type: "entries",
					entries: [
						{type: "refSubclassFeature", subclassFeature: "Missing Subclass Feature|Fighter|PHB|Champion|PHB|3"},
					],
				},
			],
			__diagnostic: {
				origin: "brew",
				documentId: "doc-ref",
				filename: "features.json",
				prop: "classFeature",
			},
		};

		await DataLoaderDereferencerFacade.pGetDereferenced([owner], "classFeature");

		expect(BrewDiagnostics.getRecords()).toEqual([
			expect.objectContaining({
				code: BrewDiagnostics.CODES.REFERENCE_MISSING,
				owner: {prop: "classFeature", name: "Broken Feature", source: "HB"},
				fieldPath: "entries[0].classFeature",
				target: expect.objectContaining({
					kind: "classFeature",
					uid: "Missing Class Feature|Fighter|PHB|1",
				}),
			}),
			expect.objectContaining({
				code: BrewDiagnostics.CODES.REFERENCE_MISSING,
				owner: {prop: "classFeature", name: "Broken Feature", source: "HB"},
				fieldPath: "entries[1].entries[0].subclassFeature",
				target: expect.objectContaining({
					kind: "subclassFeature",
					uid: "Missing Subclass Feature|Fighter|PHB|Champion|PHB|3",
				}),
			}),
		]);
		expect(toastSpy).toHaveBeenCalledTimes(1);
		expect(timeoutSpy).toHaveBeenCalledTimes(1);
	});

	it("records a failed string reference without adding legacy toast or deferred-throw behavior", async () => {
		const owner = {
			name: "Broken String Feature",
			source: "HB",
			className: "Fighter",
			classSource: "PHB",
			level: 3,
			entries: [
				"{#classFeature Missing String Feature|Fighter|PHB|1}",
			],
			__diagnostic: {
				origin: "brew",
				documentId: "doc-string-ref",
				filename: "string-features.json",
				prop: "classFeature",
			},
		};

		await DataLoaderDereferencerFacade.pGetDereferenced([owner], "classFeature");

		expect(BrewDiagnostics.getRecords()).toEqual([
			expect.objectContaining({
				code: BrewDiagnostics.CODES.REFERENCE_MISSING,
				owner: {prop: "classFeature", name: "Broken String Feature", source: "HB"},
				fieldPath: "entries[0]",
				target: expect.objectContaining({
					kind: "classFeature",
					uid: "Missing String Feature|Fighter|PHB|1",
				}),
			}),
		]);
		expect(toastSpy).not.toHaveBeenCalled();
		expect(timeoutSpy).not.toHaveBeenCalled();
		expect(DataLoaderInternalUtil._NOTIFIED_FAILED_DEREFERENCES).toEqual(new Set());
	});

	it("preserves the strict missing-parent merge exception after recording", async () => {
		const orphan = getOrphanFeat();

		await expect(DataUtil.feat.pMergeCopy([orphan], orphan, {isErrorOnMissing: true, isIgnoreMissing: true}))
			.rejects.toThrow(`Could not find "feats.html" entity "Missing Parent" ("HB-PARENT")`);
		expect(BrewDiagnostics.getRecords()).toHaveLength(1);
		expect(BrewDiagnostics.getRecords()[0].severity).toBe("error");
	});

	it("dedupes repeated failures for the same owner, field, and target", async () => {
		const orphan = getOrphanFeat();

		await DataUtil.feat.pMergeCopy([orphan], orphan, {isErrorOnMissing: false});
		await DataUtil.feat.pMergeCopy([orphan], orphan, {isErrorOnMissing: false});

		expect(BrewDiagnostics.getRecords()).toHaveLength(1);
		expect(warnSpy).toHaveBeenCalledTimes(1);
	});

	it("keeps explicitly ignored missing _copy parents silent", async () => {
		const orphan = getOrphanFeat();

		await expect(DataUtil.feat.pMergeCopy(
			[orphan],
			orphan,
			{isErrorOnMissing: false, isIgnoreMissing: true},
		)).resolves.toBeUndefined();

		expect(BrewDiagnostics.getRecords()).toEqual([]);
		expect(warnSpy).not.toHaveBeenCalled();
	});

	// Regression: a prop declared in BOTH `_meta.dependencies` and `_meta.internalCopies` runs the
	// dependency pass (which only sees dependency-source entries) before the internal pass. An entity
	// copying a same-file parent legitimately misses the dependency pass and resolves on the internal
	// pass -- it must not surface a bogus "missing parent" diagnostic. This is the mechanism behind the
	// brew-heavy site reporting hundreds of `copy.missingParent` records for copies that resolve fine.
	it("does not falsely report an internal _copy as missing during the dependency pass", async () => {
		const parent = {name: "Base Internal Feat", source: "HB", entries: ["base entry"]};
		const child = {name: "Child Internal Feat", source: "HB", _copy: {name: "Base Internal Feat", source: "HB"}};
		const data = {
			_meta: {
				dependencies: {feat: ["HB-DEP"]},
				internalCopies: ["feat"],
			},
			feat: [parent, child],
		};

		const loadSpy = jest.spyOn(DataUtil, "pLoadByMeta").mockResolvedValue({feat: []});

		const out = await DataUtil.pDoMetaMerge(CryptUtil.uid(), data, {isSkipMetaMergeCache: true});

		loadSpy.mockRestore();

		expect(BrewDiagnostics.getRecords()).toEqual([]);
		const merged = out.feat.find(it => it.name === "Child Internal Feat");
		expect(merged._copy).toBeUndefined();
		expect(merged.entries).toEqual(["base entry"]);
	});

	it("indexes a dependency list only once for internal misses without hiding a later parent", async () => {
		const parent = {name: "Internal", source: "PASS", entries: ["internal"]};
		const external = {name: "External", source: "DEP", entries: ["first"]};
		const load = jest.spyOn(DataUtil, "pLoadByMeta")
			.mockResolvedValueOnce({feat: [external, {...external, entries: ["duplicate"]}]})
			.mockResolvedValueOnce({feat: [{name: "Next", source: "DEP", entries: ["next"]}]});
		const hash = jest.spyOn(UrlUtil.URL_TO_HASH_BUILDER, UrlUtil.PG_FEATS);
		const child = (name, target) => ({name, source: "PASS", _copy: {name: target.name, source: target.source}});
		try {
			const out = await DataUtil.pDoMetaMerge(CryptUtil.uid(), {
				_meta: {dependencies: {feat: ["DEP"]}, internalCopies: ["feat"]},
				feat: [parent, child("A", parent), child("B", parent), child("C", external)],
			}, {isSkipMetaMergeCache: true});
			expect(out.feat.map(it => it.entries[0])).toEqual(["internal", "internal", "internal", "first"]);
			expect(hash.mock.calls.filter(([entry]) => entry === external)).toHaveLength(1);
			const next = await DataUtil.pDoMetaMerge(CryptUtil.uid(), {
				_meta: {dependencies: {feat: ["DEP"]}},
				feat: [child("D", {name: "Next", source: "DEP"})],
			}, {isSkipMetaMergeCache: true});
			expect(next.feat[0].entries).toEqual(["next"]);
			expect(BrewDiagnostics.getRecords()).toEqual([]);
		} finally {
			hash.mockRestore();
			load.mockRestore();
		}
	});

	it.each([
		["class", {}],
		["subclass", {className: "Fighter", shortName: "Parallel"}],
		["subclassFeature", {className: "Fighter", subclassShortName: "Parallel", subclassSource: "DEP", level: 3}],
	])("keeps the edition in the identity of a %s parent", async (prop, extra) => {
		const versions = ["PHB", "XPHB"].map(classSource => ({
			...extra,
			name: "Parallel",
			source: prop === "class" ? classSource : "DEP",
			classSource,
			entries: [classSource],
		}));
		const load = jest.spyOn(DataUtil, "pLoadByMeta").mockResolvedValue({[prop]: versions});
		try {
			const out = await DataUtil.pDoMetaMerge(CryptUtil.uid(), {
				_meta: {dependencies: {[prop]: ["DEP"]}},
				[prop]: versions.map(({entries, ...target}) => ({...target, name: "Child", shortName: "Child", _copy: target})),
			}, {isSkipMetaMergeCache: true});
			expect(out[prop].map(it => it.entries)).toEqual([["PHB"], ["XPHB"]]);
		} finally { load.mockRestore(); }
	});

	// Regression: `pDoMetaMerge` is often called without an options object (e.g. `_loadJson` ->
	// prerelease/brew dependency loads). The dependency pass must not dereference `options` directly,
	// or every such load throws "Cannot read properties of undefined (reading 'isIgnoreMissing')".
	it("tolerates pDoMetaMerge being called without an options object", async () => {
		const parent = {name: "Solo Parent Feat", source: "HB-DEP", entries: ["dep entry"]};
		const child = {name: "Solo Child Feat", source: "HB", _copy: {name: "Solo Parent Feat", source: "HB-DEP"}};
		const data = {
			_meta: {dependencies: {feat: ["HB-DEP"]}},
			feat: [child],
		};

		const loadSpy = jest.spyOn(DataUtil, "pLoadByMeta").mockResolvedValue({feat: [parent]});

		const out = await DataUtil.pDoMetaMerge(CryptUtil.uid(), data);

		loadSpy.mockRestore();

		const merged = out.feat.find(it => it.name === "Solo Child Feat");
		expect(merged._copy).toBeUndefined();
		expect(merged.entries).toEqual(["dep entry"]);
	});
});
