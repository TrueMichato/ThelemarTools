// Shared by the hook runners: strip git's repo-local env vars before handing an environment to a
// child (Jest, eslint, …) that must find its repository from its own cwd.

import {spawnSync} from "node:child_process";

export const FALLBACK_LOCAL_ENV_VARS = [
	"GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
	"GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE",
	"GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE",
	"GIT_COMMON_DIR",
];

/**
 * Our environment, minus git's repo-local variables.
 *
 * git exports GIT_DIR (and friends) to hooks, and from a linked worktree GIT_DIR is absolute.
 * Inherited by a test run, it makes every `git -C <tmp> init/commit/rev-parse` in a test act on
 * *this* repository instead of its fixture — 22 hub tests failed that way, and a leaked
 * `git init --bare` flipped the shared repo's `core.bare` to true.
 *
 * Only hand this to children that locate the repo from their cwd. Anything that must see the
 * commit being built (lint-staged, staged-file discovery — GIT_INDEX_FILE points at a temporary
 * index during `git commit -a` / `git commit <paths>`) must keep the hook's env.
 */
export const getScrubbedGitEnv = (cwd) => {
	const r = spawnSync("git", ["rev-parse", "--local-env-vars"], {cwd, encoding: "utf8"});
	const names = r.status === 0 && r.stdout?.trim()
		? r.stdout.split("\n").map(s => s.trim()).filter(Boolean)
		: FALLBACK_LOCAL_ENV_VARS;
	const env = {...process.env};
	for (const name of names) delete env[name];
	return env;
};
