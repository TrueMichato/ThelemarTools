#!/usr/bin/env bash
# Campaign Hub never-deployed recovery driver (Oracle host operator script).
#
# The isolated restore drill runs restore-drill-baseline.mjs and finalize-restore-drill.mjs from an operations
# image built from the reviewed "pin commit" that carries this tooling, never from a release. This script is
# the reviewed producer of that driver's provenance pair, checked by
# `release-helper.py recovery-driver-provenance`:
#
#   ./recovery-driver.sh build    clean checkout -> build server/ops.Dockerfile -> prove never deployed ->
#                                 isolated qualification -> evidence + manifest (0600, O_EXCL) -> verified binding
#   ./recovery-driver.sh verify   re-check the pair, checkout, image labels and never-deployed state; print
#                                 "<image-id><TAB><source-sha>" (used by restore-drill.sh and record-restore-drill.sh)
#
# "Reviewed" means: this producer is checked-in, reviewed code in the same commit as the files it qualifies,
# every qualification check is mechanical (no operator judgement, no hand-written JSON), and each result is
# recorded in the evidence file whose sha256 the manifest binds. The pair lives under
# $STATE_ROOT/recovery-driver/<source-sha>/, never inside the checkout, which must stay clean. Nothing here
# requires the pin commit to be on the release branch or in a release, and nothing deploys the image.
#
# Never prints secrets: the driver needs none to build or qualify (every qualification run is --network none).
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
readonly ROOT
STATE_ROOT="${STATE_ROOT:-$HOME/.local/state/thelemar-hub}"
HUB_ROOT="${HUB_ROOT:-/home/ubuntu/ThelemarTools}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-thelemartools-hub}"
DRIVER_ROOT="$STATE_ROOT/recovery-driver"
HELPER="$SCRIPT_DIR/release-helper.py"
readonly EXPECTED_IMAGE_SOURCE="https://github.com/TrueMichato/ThelemarTools"
# Files the drill executes inside the driver; each must be byte-identical to the reviewed checkout.
readonly QUALIFIED_FILES=(
	server/scripts/restore-drill-baseline.mjs
	server/scripts/finalize-restore-drill.mjs
	server/scripts/restore-encrypted.mjs
	server/scripts/operations-evidence.mjs
	server/scripts/pg-env.mjs
	server/src/recovery-evidence.js
	server/src/restore-drill-targets.js
	server/src/restore-drill-targets.json
)

log () { printf '[recovery-driver] %s\n' "$*" >&2; }
ok () { printf '  ok   %s\n' "$*" >&2; }
die () { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
need () { command -v "$1" >/dev/null 2>&1 || die "required command '$1' is not installed"; }
sha256_of () { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }
label_of () { docker image inspect --format "{{index .Config.Labels \"$2\"}}" "$1" 2>/dev/null; }

# Clean reviewed checkout of the script's own commit; sets SHA, TREE, SHA12.
source_identity () {
	need git
	SHA="$(git -C "$ROOT" rev-parse --verify HEAD)" || die "$ROOT is not a git checkout"
	TREE="$(git -C "$ROOT" rev-parse --verify 'HEAD^{tree}')"
	[ -z "$(git -C "$ROOT" status --porcelain --untracked-files=all)" ] \
		|| die "checkout $ROOT is not clean; use a clean checkout of the reviewed pin commit"
	if [ -d "$HUB_ROOT" ] && [ "$ROOT" = "$(cd "$HUB_ROOT" && pwd -P)" ]; then
		die "$ROOT is the production checkout; use a separate clean checkout of the pin commit"
	fi
	local path
	for path in server/ops.Dockerfile package-lock.json server/src/restore-drill-targets.json "${QUALIFIED_FILES[@]}"; do
		git -C "$ROOT" cat-file -e "HEAD:$path" 2>/dev/null || die "HEAD $SHA has no reviewed $path"
	done
	SHA12="${SHA:0:12}"
}

# The driver must never be (or have been) a release image or a production container image.
require_never_deployed () {
	local image="$1" state files=0 containers=0 id
	for state in "$STATE_ROOT/releases/"*/state.tsv; do
		[ -f "$state" ] || continue
		files=$((files + 1))
		if awk -F '\t' -v id="$image" '$2 == id {found = 1} END {exit !found}' "$state"; then
			die "image $image is recorded in release state $state; a recovery driver must never be deployed"
		fi
	done
	while read -r id; do
		[ -n "$id" ] || continue
		containers=$((containers + 1))
		[ "$(docker inspect --format '{{.Image}}' "$id")" != "$image" ] \
			|| die "image $image backs production container $id; a recovery driver must never be deployed"
	done < <(docker ps -aq --filter "label=com.docker.compose.project=$COMPOSE_PROJECT")
	NEVER_DEPLOYED_STATE_FILES="$files"; NEVER_DEPLOYED_CONTAINERS="$containers"
	ok "never deployed: absent from $files release state file(s) and $containers $COMPOSE_PROJECT container(s)"
}

require_image_labels () {
	local image="$1"
	[ "$(label_of "$image" org.opencontainers.image.revision)" = "$SHA" ] \
		|| die "driver image revision label does not match $SHA"
	[ "$(label_of "$image" org.opencontainers.image.source)" = "$EXPECTED_IMAGE_SOURCE" ] \
		|| die "driver image source label is not $EXPECTED_IMAGE_SOURCE"
}

qualify_run () { docker run --rm --network none --read-only --pull never "$@"; }

phase_build () {
	need docker; need python3; need openssl
	source_identity
	local final="$DRIVER_ROOT/$SHA"
	[ ! -e "$final" ] || die "a recovery driver for $SHA already exists at $final; run '$0 verify'"
	mkdir -p "$DRIVER_ROOT"; chmod 700 "$DRIVER_ROOT"
	WORK="$(mktemp -d "$DRIVER_ROOT/.build-$SHA12-XXXXXX")"
	trap 'rm -rf "$WORK"' EXIT
	log "building the recovery driver from $SHA (tree $TREE)"

	local tag="hub-recovery-driver:$SHA12"
	DOCKER_BUILDKIT=1 docker build --pull=false -q -f "$ROOT/server/ops.Dockerfile" \
		--build-arg "VCS_REF=$SHA" --build-arg "VERSION=recovery-driver-$SHA12" \
		-t "$tag" "$ROOT" >"$WORK/build.log" 2>&1 || { tail -n 20 "$WORK/build.log" >&2; die "driver image build failed"; }
	local image; image="$(docker image inspect --format '{{.Id}}' "$tag")" || die "built image $tag is missing"
	[[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]] || die "built image ID is malformed"
	ok "built $tag = $image"
	require_never_deployed "$image"
	require_image_labels "$image"
	ok "labels: revision $SHA, source $EXPECTED_IMAGE_SOURCE"

	# Isolated qualification: no network, read-only root filesystem, the image's own user unless a mounted
	# 0600 file requires the caller's uid (exactly how the drill runs the finalizer).
	local hashes expected got path
	hashes="$(qualify_run --entrypoint sha256sum "$image" "${QUALIFIED_FILES[@]}")" \
		|| die "could not hash the qualified files inside the driver"
	: >"$WORK/files.tsv"
	for path in "${QUALIFIED_FILES[@]}"; do
		expected="$(sha256_of "$ROOT/$path")"
		got="$(awk -v p="$path" '$2 == p {print $1}' <<<"$hashes")"
		[ "$got" = "$expected" ] || die "$path inside the driver does not match the reviewed checkout"
		printf '%s\t%s\n' "$path" "$expected" >>"$WORK/files.tsv"
	done
	ok "${#QUALIFIED_FILES[@]} drill files inside the image match the checkout byte for byte"

	local pg_version psql_version
	pg_version="$(qualify_run --entrypoint postgres "$image" --version)" || die "postgres --version failed in the driver"
	psql_version="$(qualify_run --entrypoint psql "$image" --version)" || die "psql --version failed in the driver"
	[[ "$pg_version" =~ ^postgres\ \(PostgreSQL\)\ 17\.[0-9]+ ]] || die "driver PostgreSQL server is not major 17"
	[[ "$psql_version" =~ ^psql\ \(PostgreSQL\)\ 17\.[0-9]+ ]] || die "driver psql is not major 17"
	ok "PostgreSQL tools are major 17"

	local canary rc=0; canary="qualification-canary-$(openssl rand -hex 8)"
	printf '{"schemaVersion":1,"drillId":"%s","operator":"%s"}\n' "$canary" "$canary" >"$WORK/canary.json"
	chmod 600 "$WORK/canary.json"
	qualify_run --user "$(id -u):$(id -g)" \
		--mount "type=bind,src=$WORK/canary.json,dst=/evidence.json,readonly" \
		"$image" node server/scripts/finalize-restore-drill.mjs /evidence.json --private-only \
		>"$WORK/canary.out" 2>&1 || rc=$?
	[ "$rc" != 0 ] || die "the driver finalizer accepted invalid evidence"
	! grep -q "$canary" "$WORK/canary.out" || die "the driver finalizer echoed its evidence input"
	grep -q 'Error: ' "$WORK/canary.out" || die "the driver finalizer failed without a validation error"
	ok "finalizer rejects invalid evidence (exit $rc) without echoing it"

	local target; target="${RESTORE_DRILL_TARGET:-$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["defaultTarget"])' \
		"$ROOT/server/src/restore-drill-targets.json")}"
	rc=0
	qualify_run "$image" node server/scripts/restore-drill-baseline.mjs before --target "$target" \
		>"$WORK/baseline.out" 2>&1 || rc=$?
	if [ "$rc" = 0 ] || ! grep -q 'Error: DATABASE_URL is required.' "$WORK/baseline.out"; then
		die "the driver baseline did not resolve $target and then refuse to run without DATABASE_URL"
	fi
	ok "baseline resolves $target from the in-image registry and refuses without DATABASE_URL"

	python3 - "$WORK" "$SHA" "$TREE" "$image" "$tag" "$ROOT" "$target" "$pg_version" "$psql_version" \
		"$NEVER_DEPLOYED_STATE_FILES" "$NEVER_DEPLOYED_CONTAINERS" "$(id -un)" <<'PY'
import datetime, hashlib, json, os, sys
work, sha, tree, image, tag, root, target, pg, psql, state_files, containers, user = sys.argv[1:]
digest = lambda path: hashlib.sha256(open(path, "rb").read()).hexdigest()
build = {"dockerfileSha256": digest(os.path.join(root, "server/ops.Dockerfile")),
	"packageLockSha256": digest(os.path.join(root, "package-lock.json"))}
files = dict(line.rstrip("\n").split("\t") for line in open(os.path.join(work, "files.tsv")))
def create(name, value):
	data = (json.dumps(value, indent=2) + "\n").encode()
	fd = os.open(os.path.join(work, name), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
	with os.fdopen(fd, "wb") as handle:
		handle.write(data)
	return data
evidence = create("evidence.json", {
	"schemaVersion": 1, "type": "reviewed-isolated-driver", "status": "passed",
	"sourceSha": sha, "sourceTreeSha": tree, "imageId": image, "build": build,
	"checks": {
		"cleanCheckout": True,
		"revisionLabel": True,
		"sourceLabel": True,
		"neverDeployed": {"releaseStateFilesChecked": int(state_files), "composeContainersChecked": int(containers)},
		"isolation": {"network": "none", "readOnlyRootFilesystem": True},
		"qualifiedFileSha256": files,
		"postgresVersion": pg.strip(), "psqlVersion": psql.strip(),
		"finalizerRejectsInvalidEvidence": True,
		"baselineRefusesWithoutDatabaseUrl": True, "baselineTarget": target,
	},
	"qualifiedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
	"qualifiedBy": f"deploy/hub/recovery-driver.sh@{sha} as {user}",
})
create("manifest.json", {
	"schemaVersion": 1, "type": "never-deployed-recovery-driver", "deploymentStatus": "never-deployed",
	"source": {"sha": sha, "treeSha": tree}, "build": build, "image": {"id": image, "tag": tag},
	"qualification": {"status": "passed", "type": "reviewed-isolated-driver",
		"evidenceSha256": hashlib.sha256(evidence).hexdigest()},
})
PY
	rm -f "$WORK/canary.json" "$WORK/canary.out" "$WORK/baseline.out" "$WORK/files.tsv"
	python3 "$HELPER" recovery-driver-provenance --manifest "$WORK/manifest.json" --evidence "$WORK/evidence.json" \
		--git-root "$ROOT" >"$WORK/binding.tsv" || die "release-helper.py rejected the new provenance pair"
	chmod 600 "$WORK/binding.tsv"
	mv "$WORK" "$final"
	trap - EXIT
	ok "provenance pair accepted by release-helper.py recovery-driver-provenance"
	log "driver $image for $SHA recorded in $final (manifest.json, evidence.json, binding.tsv; all 0600)"
}

phase_verify () {
	need docker; need python3
	source_identity
	local dir="$DRIVER_ROOT/$SHA" binding
	[ -f "$dir/binding.tsv" ] || die "no recovery driver for $SHA; run '$0 build' first (approved)"
	binding="$(python3 "$HELPER" recovery-driver-provenance --manifest "$dir/manifest.json" \
		--evidence "$dir/evidence.json" --git-root "$ROOT")" || die "recovery-driver provenance no longer verifies"
	[ "$binding" = "$(cat "$dir/binding.tsv")" ] || die "recovery-driver provenance differs from its recorded binding"
	local image; image="$(awk -F '\t' '$1 == "image_id" {print $2}' "$dir/binding.tsv")"
	[ "$(docker image inspect --format '{{.Id}}' "$image" 2>/dev/null)" = "$image" ] \
		|| die "recovery driver image $image is not present on this host"
	require_image_labels "$image"
	require_never_deployed "$image"
	printf '%s\t%s\n' "$image" "$SHA"
}

case "${1:-}" in
	build) phase_build ;;
	verify) phase_verify ;;
	*) sed -n '2,20p' "$0" >&2; exit 2 ;;
esac
