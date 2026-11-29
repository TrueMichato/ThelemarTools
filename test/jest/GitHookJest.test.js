import {jest} from "@jest/globals";
import fs from "node:fs";

const spawnSync = jest.fn();
jest.unstable_mockModule("node:child_process", () => ({spawnSync}));
jest.unstable_mockModule("../../scripts/hooks/lib-staged-files.mjs", () => ({
	REPO_ROOT: process.cwd(),
	getStagedFiles: () => ["js/hub/hub-capabilities.js"],
	filterExisting: files => files,
	classifyFiles: files => ({js: files, tgttFilterTouched: false}),
}));

describe("Git hook Jest invocation", () => {
	let exit;
	let log;
	let readFileSync;

	beforeEach(() => {
		jest.resetModules();
		spawnSync.mockReset().mockImplementation((command, args) => ({
			status: command === "git" && args.includes("add") ? 1 : 0,
			stderr: "",
		}));
		exit = jest.spyOn(process, "exit").mockImplementation(() => {});
		log = jest.spyOn(console, "log").mockImplementation(() => {});
		const originalRead = fs.readFileSync;
		readFileSync = jest.spyOn(fs, "readFileSync").mockImplementation((file, ...args) =>
			file === 0 ? "" : originalRead(file, ...args));
	});

	afterEach(() => {
		readFileSync.mockRestore();
		log.mockRestore();
		exit.mockRestore();
	});

	it("keeps related tests and their failures while exiting after open-handle suites", async () => {
		spawnSync.mockReturnValue({status: 1});
		await import("../../scripts/hooks/run-related-jest.mjs");
		const jestRuns = spawnSync.mock.calls.filter(([command]) => command === process.execPath);
		expect(jestRuns).toHaveLength(1);
		const [, args] = jestRuns[0];
		expect(args).toEqual(expect.arrayContaining([
			"--forceExit", "--no-coverage", "--bail", "--findRelatedTests",
		]));
		expect(exit).toHaveBeenCalledWith(1);
	});

	it("keeps the full pre-push suite while exiting after open-handle suites", async () => {
		await import("../../scripts/hooks/run-prepush.mjs");
		const jestInvocation = spawnSync.mock.calls.find(([command, args]) =>
			command === "npm" && args.includes("test:unit"));
		expect(jestInvocation).toBeDefined();
		expect(jestInvocation[1]).toEqual(["run", "test:unit", "--", "--no-coverage", "--forceExit"]);
	});

	it.each([
		["git's own list", {status: 0, stdout: "GIT_DIR\nGIT_INDEX_FILE\n"}],
		["the fallback list when git cannot answer", {status: 1, stdout: ""}],
	])("keeps the hook's GIT_DIR out of the pre-push gates using %s", async (_, localEnvVars) => {
		const saved = {GIT_DIR: process.env.GIT_DIR, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE};
		process.env.GIT_DIR = "/outer/.git/worktrees/pusher";
		process.env.GIT_INDEX_FILE = "/outer/.git/worktrees/pusher/index";
		spawnSync.mockImplementation((command, args) => {
			if (command === "git" && args[0] === "rev-parse") return localEnvVars;
			return {status: command === "git" && args.includes("add") ? 1 : 0, stderr: ""};
		});
		try {
			await import("../../scripts/hooks/run-prepush.mjs");
		} finally {
			for (const [k, v] of Object.entries(saved)) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
		}
		const gates = spawnSync.mock.calls.filter(([command]) => command === "npm");
		expect(gates.length).toBeGreaterThan(0);
		for (const [, , options] of gates) {
			expect(options.env).not.toHaveProperty("GIT_DIR");
			expect(options.env).not.toHaveProperty("GIT_INDEX_FILE");
			expect(options.env.PATH).toBe(process.env.PATH);
		}
	});

	it.each([
		["git's own list", {status: 0, stdout: "GIT_DIR\nGIT_INDEX_FILE\n"}],
		["the fallback list when git cannot answer", {status: 1, stdout: ""}],
	])("keeps the hook's GIT_DIR out of the pre-commit related Jest run using %s", async (_, localEnvVars) => {
		const saved = {GIT_DIR: process.env.GIT_DIR, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE};
		process.env.GIT_DIR = "/outer/.git/worktrees/committer";
		process.env.GIT_INDEX_FILE = "/outer/.git/worktrees/committer/index.lock";
		spawnSync.mockImplementation((command, args) => {
			if (command === "git" && args[0] === "rev-parse") return localEnvVars;
			return {status: 0, stderr: ""};
		});
		try {
			await import("../../scripts/hooks/run-related-jest.mjs");
		} finally {
			for (const [k, v] of Object.entries(saved)) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
		}
		const jestRuns = spawnSync.mock.calls.filter(([command]) => command === process.execPath);
		expect(jestRuns).toHaveLength(1);
		const [, , options] = jestRuns[0];
		expect(options.cwd).toBe(process.cwd());
		expect(options.env).not.toHaveProperty("GIT_DIR");
		expect(options.env).not.toHaveProperty("GIT_INDEX_FILE");
		expect(options.env.NODE_OPTIONS).toContain("--experimental-vm-modules");
		expect(options.env.PATH).toBe(process.env.PATH);
		expect(exit).toHaveBeenCalledWith(0);
	});
});
