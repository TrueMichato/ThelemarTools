#!/usr/bin/env bash
# Campaign Hub isolated restore drill (Oracle host operator script).
#
# Implements docs/hub/runbooks/backup-restore.md, rollback.md and oracle-operations.md section 5 for one
# reviewed target in server/src/restore-drill-targets.json (default: the registry's defaultTarget,
# hub-staging-2026-11-30-r18). It never writes production data: the `restore_drill` freshness row is
# recorded only by the separately approved record-restore-drill.sh (finalize-restore-drill.mjs
# --record-operational; backup-restore.md).
#
# Run as `ubuntu` on the Oracle host, one phase at a time, from a clean checkout of the reviewed pin commit
# carrying this script (it need not be a release):
#
#   ./restore-drill.sh target             read-only: print the reviewed target pins; STOP if any pin is unreviewed
#   (separately approved, once per pin commit) ./recovery-driver.sh build   never-deployed recovery driver
#   DRILL_OPERATOR=<name> ./restore-drill.sh preflight
#                                         read-only: target pins, verified recovery driver, release state, images,
#                                         network, disk/memory, newest archive; starts T0
#   ./restore-drill.sh import             isolated network + PG 17.6 + validation restore (no evidence URL)
#   ./restore-drill.sh validate           ledger, constraints, counts, operator/0009+ invariants, released
#                                         migrate + grant images, auth-rollback preflight, exact target
#                                         BFF/static ready as hub_runtime with test auth off
#   ./restore-drill.sh baseline-before    pre-fixture snapshot (restore-drill-baseline.mjs in the recovery driver,
#                                         as hub_backup on the drill network); STOPs on a fixture collision
#   ./restore-drill.sh harness            test BFF from server/test.Dockerfile on the exact target BFF; prints
#                                         the Mac ssh -L + Playwright commands
#   (Mac) run the three Playwright specs through the tunnel
#   ./restore-drill.sh playwright-passed  record that the Mac Playwright run passed (or: playwright-failed)
#   ./restore-drill.sh rollback           preserved previous-release BFF/static authenticated reads, then back to
#                                         the exact target; STOPs if the previous images are not exactly known
#   ./restore-drill.sh baseline-after     post-fixture snapshot on the exact target (recovery driver)
#   ./restore-drill.sh mw-expose          OPTIONAL, 0009-archive targets only (refused otherwise): expose the
#                                         0009 copy on 127.0.0.1 for the 0010-0014 migration-window measurement
#   (Mac) run the migration-window measure tool through the tunnel
#   ./restore-drill.sh mw-close passed    OPTIONAL, 0009-archive targets only: remove the exposure (or: failed)
#   ./restore-drill.sh fwd-migrate --r18-tag <annotated hub-* tag>
#                                         OPTIONAL DRILL-REPIN forward-copy leg, credited protocol-6 0014 drill
#                                         only, after baseline-after: stop every protocol-6 drill container, mark
#                                         the copy schema-forwarded, apply 0015+0016 with a migrate image rebuilt
#                                         from a git archive of the tag (a source-identical rebuild, NOT the image
#                                         release.sh will deploy) and check the 0015/0016 invariants
#   ./restore-drill.sh fwd-prove          OPTIONAL: prove the forwarded copy with qualified fallback C's exact
#                                         protocol-7 BFF/static; writes private fwd-copy-evidence.json (reported
#                                         separately; never changes the credited drill result)
#   ./restore-drill.sh print-target-entry --release-tag <hub-* tag>
#                                         read-only, after a protocol-7 release: print the registry entry (with its
#                                         qualified-fallback rollback leg) for a reviewed pin commit
#   ./restore-drill.sh cleanup            remove only this drill's labelled resources/credentials; write private
#                                         RTO evidence (not finalizer evidence; writes no production row)
#   ./restore-drill.sh finalize           assemble the finalizer input (assemble-restore-drill-evidence.py) and run
#                                         finalize-restore-drill.mjs --private-only in the recovery driver
#                                         (--network none); within 4 h of T0; writes no production row
#   ./restore-drill.sh safe-failure <phase> <code>
#                                         record a safe failure (validated against recovery-evidence.js codes)
#   (separately approved) ./record-restore-drill.sh <drill-id>   the only production restore_drill row write
#   ./restore-drill.sh monitor            read-only: restore-drill age metric + monitor service
#   ./restore-drill.sh status             show the current drill and phase results
#
# Rules: never prints secrets; never touches production containers, networks, volumes, timers, or the
# instance; never writes to the production database (`record` refuses; see record-restore-drill.sh). Every
# drill resource carries the label thelemar.hub.drill=<drill-id> and a name containing the drill id. A failed phase leaves resources in
# place for inspection; finish with `cleanup` (the evidence then says "failed"). Do not restart the RTO
# clock after a failure: keep the same drill id (preflight reuses an unfinished drill).
#
# Target pins (source SHA, protocol, migration, ledger hash, BFF/static and previous-release image IDs) come
# only from the reviewed registry or, for previous-release images the registry leaves unpinned, from the
# preserved-image record release.sh wrote for the target. An environment value may restate a pin but never
# replace or invent one. A protocol-7 / 0015+ target rolls back to the qualified fallback (rollbackFallback: C's
# reviewed BFF/static pins, equal to release.sh's qualified-fallback.json), never to a protocol-6 previous release
# and never to state.tsv previous_image_* records. Select another reviewed target with RESTORE_DRILL_TARGET=<release-tag>. Host
# paths/names below can be overridden through the environment (local rehearsal); `preflight` freezes them.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

cfg_defaults () {
	HUB_ROOT="${HUB_ROOT:-/home/ubuntu/ThelemarTools}"
	HUB_ENV_FILE="${HUB_ENV_FILE:-$HUB_ROOT/.env.hub}"
	BACKUP_DIR="${BACKUP_DIR:-$HUB_ROOT/.hub-backups}"
	STATE_ROOT="${STATE_ROOT:-$HOME/.local/state/thelemar-hub}"
	RESTORE_DRILL_TARGET="${RESTORE_DRILL_TARGET:-}"
	RESTORE_DRILL_TARGETS_FILE="${RESTORE_DRILL_TARGETS_FILE:-$SCRIPT_DIR/../../server/src/restore-drill-targets.json}"
	# The validator source carries the source-derived ledger constants (read, never executed, by this script).
	RESTORE_DRILL_TARGETS_JS="${RESTORE_DRILL_TARGETS_JS:-$SCRIPT_DIR/../../server/src/restore-drill-targets.js}"
	# release.sh's qualified-fallback (C) manifest: the protocol-7 rollback leg of 0015+ copies.
	FALLBACK_MANIFEST="${FALLBACK_MANIFEST:-$STATE_ROOT/recovery/qualified-fallback.json}"
	# Target identity is resolved from the registry at `preflight`; a non-empty value here must equal it.
	RELEASE_ID="${RELEASE_ID:-}"
	RELEASE_STATE="${RELEASE_STATE:-}"
	EVIDENCE_DIR="${EVIDENCE_DIR:-$STATE_ROOT/recovery-evidence}"
	COMPOSE_PROJECT="${COMPOSE_PROJECT:-thelemartools-hub}"
	DRILL_SOURCE_SHA="${DRILL_SOURCE_SHA:-}"
	EXPECTED_BFF_ID="${EXPECTED_BFF_ID:-}"
	EXPECTED_STATIC_ID="${EXPECTED_STATIC_ID:-}"
	PRIOR_BFF_ID="${PRIOR_BFF_ID:-}"
	PRIOR_STATIC_ID="${PRIOR_STATIC_ID:-}"
	PRIOR_SHA="${PRIOR_SHA:-}"
	EXPECTED_MIGRATION="${EXPECTED_MIGRATION:-}"
	PROTOCOL_VERSION="${PROTOCOL_VERSION:-}"
	DRILL_EDGE_PORT="${DRILL_EDGE_PORT:-8443}"
	DRILL_ORIGIN_PORT="${DRILL_ORIGIN_PORT:-$DRILL_EDGE_PORT}"
	MW_DB_PORT="${MW_DB_PORT:-55439}"
	MW_MAC_PORT="${MW_MAC_PORT:-$MW_DB_PORT}"
	EDGE_IMAGE="${EDGE_IMAGE:-caddy:2.8.4-alpine}"
	PG_IMAGE="${PG_IMAGE:-}"
	PG_VERSION_PREFIX="${PG_VERSION_PREFIX:-17.6}"
	EXPECTED_ARCHIVE_OWNER="${EXPECTED_ARCHIVE_OWNER:-$(id -u)}"
	MAX_RPO_SECONDS="${MAX_RPO_SECONDS:-86400}"
	MAX_RTO_SECONDS="${MAX_RTO_SECONDS:-14400}"
	DRILL_SSH_TARGET="${DRILL_SSH_TARGET:-ubuntu@<oracle-host>}"
	DRILL_ALLOW_TIMER_WINDOW="${DRILL_ALLOW_TIMER_WINDOW:-0}"
	MONITOR_METRICS_URL="${MONITOR_METRICS_URL:-}"
	MONITOR_CMD="${MONITOR_CMD-sudo systemctl start thelemar-hub-monitor.service && journalctl -u thelemar-hub-monitor.service -n 15 --no-pager -o cat}"
	ROLLBACK_AUTH_PROVIDERS="${ROLLBACK_AUTH_PROVIDERS:-}"
	# OAuth subjects (sensitive): only for a pre-r9 rollback target that enforces the legacy allowlist. Frozen at
	# preflight into a private env file, never into vars, logs or evidence (see freeze_rollback_auth_override).
	ROLLBACK_AUTH_ALLOWED_SUBJECTS="${ROLLBACK_AUTH_ALLOWED_SUBJECTS:-}"
}
cfg_defaults
DRILL_ROOT="${DRILL_ROOT:-$STATE_ROOT/restore-drill}"
LABEL_KEY=thelemar.hub.drill

# ---------------------------------------------------------------------------------------------- helpers
log () { printf '[drill %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
ok () { printf '  ok   %s\n' "$*"; }
warn () { printf '  WARN %s\n' "$*" >&2; }
die () { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
need () { command -v "$1" >/dev/null 2>&1 || die "required command '$1' is not installed"; }
now_epoch () { date -u +%s; }
iso_now () { date -u +%Y-%m-%dT%H:%M:%SZ; }
file_mode () { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }
file_uid () { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1"; }
file_size () { stat -c '%s' "$1" 2>/dev/null || stat -f '%z' "$1"; }
file_mtime () { stat -c '%Y' "$1" 2>/dev/null || stat -f '%m' "$1"; }
sha256_of () { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }
rand_hex () { openssl rand -hex "$1"; }
uuid () { python3 -c 'import uuid; print(uuid.uuid4())'; }
# UTC ISO-8601 with milliseconds (the finalizer's timestamp form): now, or the given epoch seconds.
iso_ms () { python3 -c 'import datetime, sys, time
t = float(sys.argv[1]) if sys.argv[1] else time.time()
print(datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"))' "${1:-}"; }

# Read one key from a dotenv file without printing it. Exit 3 when absent.
env_get () {
	python3 - "$1" "$2" <<'PY'
import re, sys
path, key = sys.argv[1], sys.argv[2]
value = None
with open(path, encoding="utf-8") as handle:
	for raw in handle:
		line = raw.strip()
		if not line or line.startswith("#"):
			continue
		if line.startswith("export "):
			line = line[7:].lstrip()
		if "=" not in line:
			continue
		name, rest = line.split("=", 1)
		if name.strip() != key:
			continue
		rest = rest.strip()
		if len(rest) >= 2 and rest[0] == rest[-1] and rest[0] in "\"'":
			rest = rest[1:-1]
		else:
			rest = re.sub(r"\s+#.*$", "", rest)
		value = rest
if value is None:
	sys.exit(3)
sys.stdout.write(value)
PY
}
prod_env () { env_get "$HUB_ENV_FILE" "$1" 2>/dev/null || printf '%s' "${2:-}"; }

# HUB_CAMPAIGN_RULES_POLICY_ENABLED exactly as production runs the BFF of the release at commit $1: a
# compose.hub.yml that passes it through (r14 source and later: r14b, r15 and r15.2, so also release.sh's
# rollback from r15.2 to r15) gives the BFF the .env.hub value (default false; only exactly "true" enables), and
# one that does not (r13 and older, so also a rollback to them) leaves it off even though those BFFs read it.
# Prints true|false; fails when that release's compose.hub.yml is unreadable.
rules_policy_for () {
	local compose
	compose="$(git -C "$HUB_ROOT" show "$1:compose.hub.yml" 2>/dev/null)" || return 1
	if grep -Eq '^[[:space:]]+HUB_CAMPAIGN_RULES_POLICY_ENABLED:' <<<"$compose" \
		&& [ "$(prod_env HUB_CAMPAIGN_RULES_POLICY_ENABLED false)" = "true" ]; then
		printf true
	else
		printf false
	fi
}

# HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED (ADR 0021) the same way: a compose.hub.yml that passes it through
# (r16 source and later) gives the BFF the .env.hub value (default false; only exactly "true" enables), and one
# that does not (r15.2 and older, so also a rollback to them) leaves it off even though r15 and r15.2 BFFs read it.
# Prints true|false; fails when that release's compose.hub.yml is unreadable.
stash_withdraw_for () {
	local compose
	compose="$(git -C "$HUB_ROOT" show "$1:compose.hub.yml" 2>/dev/null)" || return 1
	if grep -Eq '^[[:space:]]+HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED:' <<<"$compose" \
		&& [ "$(prod_env HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED false)" = "true" ]; then
		printf true
	else
		printf false
	fi
}

# HUB_DM_TYPED_ACTIONS_ENABLED (character.dm_typed_actions.v1) the same way, except that r18's compose.hub.yml
# carries the key hard-pinned to "false": only a compose.hub.yml that interpolates it from .env.hub (r19 source and
# later) gives the BFF the .env.hub value (default false; only exactly "true" enables). r18, older releases and
# every qualified fallback run it off. Prints true|false; fails when that release's compose.hub.yml is unreadable.
dm_typed_actions_for () {
	local compose
	compose="$(git -C "$HUB_ROOT" show "$1:compose.hub.yml" 2>/dev/null)" || return 1
	if grep -Eq '^[[:space:]]+HUB_DM_TYPED_ACTIONS_ENABLED:[[:space:]]*["'"'"']?\$\{HUB_DM_TYPED_ACTIONS_ENABLED' <<<"$compose" \
		&& [ "$(prod_env HUB_DM_TYPED_ACTIONS_ENABLED false)" = "true" ]; then
		printf true
	else
		printf false
	fi
}

json_get () { python3 -c 'import json,sys
d=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."):
	d = d[int(k)] if isinstance(d, list) else d.get(k) if isinstance(d, dict) else None
	if d is None: break
print("" if d is None else (json.dumps(d) if isinstance(d,(dict,list)) else d))' "$1" "$2"; }

state_tsv () { awk -F '\t' -v k="$1" '$1 == k {print $2}' "$RELEASE_STATE"; }
image_id () { docker image inspect --format '{{.Id}}' "$1" 2>/dev/null; }
image_rev () { docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1" 2>/dev/null; }

# ------------------------------------------------------------------------------- reviewed drill target
# Reads one target from the reviewed registry (server/src/restore-drill-targets.json; the Node validator in
# restore-drill-targets.js is authoritative, this re-checks the fields the script uses). Prints one
# '|'-separated record; an unpinned (null) value prints as an empty field. Exit 3: unusable registry; 4: unknown.
read_target_record () {
	python3 - "$RESTORE_DRILL_TARGETS_FILE" "$RESTORE_DRILL_TARGET" <<'PY'
import hashlib, json, re, sys
path, wanted = sys.argv[1], sys.argv[2]
try:
	raw = open(path, "rb").read()
	reg = json.loads(raw)
except (OSError, ValueError) as error:
	print(f"cannot read the restore drill target registry {path}: {error}", file=sys.stderr)
	sys.exit(3)
sha = re.compile(r"^[0-9a-f]{40}$")
image = re.compile(r"^sha256:[0-9a-f]{64}$")
def bad(message):
	print(f"restore drill target registry {path} is invalid: {message}", file=sys.stderr)
	sys.exit(3)
if not isinstance(reg, dict) or reg.get("schemaVersion") != 1 or not isinstance(reg.get("targets"), list):
	bad("expected schemaVersion 1 with a targets list")
tag = wanted or reg.get("defaultTarget")
if not isinstance(tag, str) or not tag:
	bad("no defaultTarget")
matches = [t for t in reg["targets"] if isinstance(t, dict) and t.get("releaseTag") == tag]
if len(matches) != 1:
	print(f'Unknown restore drill target "{tag}"; it must be a reviewed entry in server/src/restore-drill-targets.json.', file=sys.stderr)
	sys.exit(4)
t = matches[0]
prev, fallback = t.get("previousRelease"), t.get("rollbackFallback")
needs_fallback = (isinstance(t.get("protocolVersion"), int) and t["protocolVersion"] >= 7) \
	or (re.fullmatch(r"\d{4}", str(t.get("requiredMigrationVersion"))) is not None and int(t["requiredMigrationVersion"]) >= 15)
if prev is not None and fallback is not None:
	bad(f"{tag} has both previousRelease and rollbackFallback")
if needs_fallback and fallback is None:
	bad(f"{tag} is a protocol-7 / 0015+ target: it must roll back to the qualified fallback (rollbackFallback), not previousRelease")
if fallback is not None:
	if not isinstance(fallback, dict) or fallback.get("kind") != "qualified-fallback" or fallback.get("protocolVersion") != 7:
		bad(f"{tag} rollbackFallback must be a protocol-7 qualified fallback")
	if not needs_fallback:
		bad(f"{tag} is a protocol-6 / pre-0015 target: it rolls back to previousRelease, not rollbackFallback")
	prev, kind = fallback, "qualified-fallback"
else:
	kind = "previous-release"
if not isinstance(prev, dict):
	bad(f"{tag} has no previousRelease")
def pin(obj, key, pattern):
	value = obj.get(key)
	if value is None:
		return ""
	if not isinstance(value, str) or not pattern.fullmatch(value):
		bad(f"{tag} {key} is malformed")
	return value
if not isinstance(t.get("protocolVersion"), int) or not re.fullmatch(r"\d{4}", str(t.get("requiredMigrationVersion"))):
	bad(f"{tag} protocolVersion/requiredMigrationVersion is malformed")
fields = [
	tag, str(t.get("label") or tag), pin(t, "releaseSourceSha", sha), str(t["protocolVersion"]),
	t["requiredMigrationVersion"], pin(t, "migrationLedgerSha256", re.compile(r"^[0-9a-f]{64}$")),
	pin(t, "bffImageId", image), pin(t, "staticImageId", image),
	str(prev.get("releaseTag") or ""), str(prev.get("label") or prev.get("releaseTag") or ""),
	pin(prev, "releaseSourceSha", sha), pin(prev, "bffImageId", image), pin(prev, "staticImageId", image),
	hashlib.sha256(raw).hexdigest(), kind,
]
if not fields[2] or not fields[10]:
	bad(f"{tag} has no reviewed release/previous-release source SHA")
if any("|" in f for f in fields):
	bad(f"{tag} contains '|'")
print("|".join(fields))
PY
}

# Sets T_* from the registry and stops on an unknown target or unusable registry (never on a null pin).
resolve_target () {
	[ -f "$RESTORE_DRILL_TARGETS_FILE" ] \
		|| die "restore drill target registry $RESTORE_DRILL_TARGETS_FILE is missing; run this script from a clean reviewed checkout"
	local record
	record="$(read_target_record)" || die "no usable reviewed restore drill target (see the message above)"
	IFS='|' read -r T_TAG T_LABEL T_SHA T_PROTOCOL T_MIGRATION T_LEDGER T_BFF T_STATIC \
		T_PRIOR_TAG T_PRIOR_LABEL T_PRIOR_SHA T_PRIOR_BFF T_PRIOR_STATIC T_REGISTRY_SHA256 T_ROLLBACK_KIND <<<"$record"
}

# A missing reviewed pin is a hard stop: these values are host-only and must land in a reviewed commit.
require_target_pins () {
	[ -n "$T_BFF" ] || die "Restore drill target $T_TAG has no reviewed BFF image ID pin; capture it read-only (see backup-restore.md) and land a reviewed commit."
	[ -n "$T_STATIC" ] || die "Restore drill target $T_TAG has no reviewed static image ID pin; capture it read-only (see backup-restore.md) and land a reviewed commit."
	[ -n "$T_LEDGER" ] || die "Restore drill target $T_TAG has no reviewed migration ledger hash; recompute it from the released migration files and land a reviewed commit."
	if [ "$T_ROLLBACK_KIND" = qualified-fallback ]; then
		# The fallback leg has no release.sh preserved-image substitute: its pins are reviewed or the drill stops.
		[ -n "$T_PRIOR_BFF" ] || die "Restore drill target $T_TAG has no reviewed fallback BFF image ID pin; copy it from qualified-fallback.json ($0 print-target-entry) and land a reviewed commit."
		[ -n "$T_PRIOR_STATIC" ] || die "Restore drill target $T_TAG has no reviewed fallback static image ID pin; copy it from qualified-fallback.json ($0 print-target-entry) and land a reviewed commit."
	fi
}

# An environment value may restate a reviewed pin; any difference stops the drill instead of replacing it.
check_override () {
	local name="$1" pinned="$2" given="$3"
	[ -z "$given" ] || [ "$given" = "$pinned" ] \
		|| die "$name='$given' differs from the reviewed $T_TAG value '$pinned'; remove the override"
}

# The release.sh evidence directory for the target: exactly one succeeded, non-dry-run release of the tag.
find_release_dir () {
	local d matches=()
	for d in "$STATE_ROOT/releases/"*"-$T_TAG-"*; do
		[ -f "$d/state.tsv" ] || continue
		[ "$(awk -F '\t' '$1 == "status" {print $2}' "$d/state.tsv")" = "succeeded" ] || continue
		[ "$(awk -F '\t' '$1 == "dry_run" {print $2}' "$d/state.tsv")" = "false" ] || continue
		matches+=("$d")
	done
	[ "${#matches[@]}" = 1 ] \
		|| die "expected exactly one succeeded release.sh state for $T_TAG under $STATE_ROOT/releases (found ${#matches[@]}); set RELEASE_ID explicitly"
	basename "${matches[0]}"
}

phase_target () {
	need python3
	resolve_target
	log "restore drill target $T_TAG ($T_LABEL) from $RESTORE_DRILL_TARGETS_FILE (sha256 $T_REGISTRY_SHA256)"
	ok "source $T_SHA, protocol $T_PROTOCOL, migrations 0001..$T_MIGRATION"
	ok "migration ledger sha256 ${T_LEDGER:-<unpinned>}"
	ok "BFF image ${T_BFF:-<unpinned>}; static image ${T_STATIC:-<unpinned>}"
	if [ "$T_ROLLBACK_KIND" = qualified-fallback ]; then
		ok "rollback fallback $T_PRIOR_TAG ($T_PRIOR_SHA, protocol 7, qualified fallback): BFF ${T_PRIOR_BFF:-<unpinned>}, static ${T_PRIOR_STATIC:-<unpinned>}"
	else
		ok "previous release $T_PRIOR_TAG ($T_PRIOR_SHA): BFF ${T_PRIOR_BFF:-<from release.sh preserved-image record>}, static ${T_PRIOR_STATIC:-<from release.sh preserved-image record>}"
	fi
	require_target_pins
	ok "every pin the drill and finalizer require is reviewed"
}

# The migration-window measurement migrates a 0009 copy through 0010-0014; any other archive has nothing to measure.
require_mw_archive () {
	local migration tag
	if [ -n "$(current_id)" ]; then
		load_drill; migration="$EXPECTED_MIGRATION"; tag="${RESTORE_DRILL_TARGET:-the current drill}"
	else
		resolve_target; migration="$T_MIGRATION"; tag="$T_TAG"
	fi
	[ "$migration" = "0009" ] \
		|| die "$1 is only for a 0009 archive (the 0010-0014 migration-window measurement); $tag restores a $migration archive. Skip it and continue with '$0 cleanup'."
}

# -------------------------------------------------------------------------------------- drill state
current_id () { [ -f "$DRILL_ROOT/current" ] && cat "$DRILL_ROOT/current" || true; }
load_drill () {
	DRILL_ID="$(current_id)"
	[ -n "$DRILL_ID" ] || die "no active drill; run '$0 preflight' first"
	DIR="$DRILL_ROOT/$DRILL_ID"
	[ -f "$DIR/vars" ] || die "drill state $DIR/vars is missing"
	# shellcheck disable=SC1091
	. "$DIR/vars"
	# Drills started before the target registry recorded no labels; they are cosmetic only.
	RELEASE_LABEL="${RELEASE_LABEL:-release}"; PRIOR_LABEL="${PRIOR_LABEL:-previous release}"
	names
}
names () {
	NET="hub-restore-$DRILL_ID"
	EDGE_NET="hub-restore-$DRILL_ID-edge"
	MW_NET="hub-restore-$DRILL_ID-mw"
	PG_VOL="hub-restore-pg-$DRILL_ID"
	ARCHIVE_VOL="hub-restore-archive-$DRILL_ID"
	DB_CT="hub-restore-db-$DRILL_ID"
	RUNNER_CT="hub-restore-runner-$DRILL_ID"
	BFF_CT="hub-restore-bff-$DRILL_ID"
	STATIC_CT="hub-restore-static-$DRILL_ID"
	EDGE_CT="hub-restore-edge-$DRILL_ID"
	TEST_IMAGE="hub-restore-testbff:$DRILL_ID"
	FWD_IMAGE="hub-restore-fwdmigrate:$DRILL_ID"
	DRILL_ENV="$DRILL_ROOT/$DRILL_ID.env"
	SECRETS="${DIR:-}/secrets.env"
	LABEL="$LABEL_KEY=$DRILL_ID"
	ORIGIN="https://localhost:$DRILL_ORIGIN_PORT"
}
save_var () { printf '%s=%q\n' "$1" "$2" >>"$DIR/vars"; }
mark () { printf '%s=%s %s\n' "$1" "$2" "$(now_epoch)" >>"$DIR/phases"; log "phase $1 -> $2"; }
phase_status () { [ -f "$DIR/phases" ] && awk -v p="$1" '$1 ~ "^"p"=" {split($1, a, "="); s = a[2]} END {print s}' "$DIR/phases" || true; }
require_phase () {
	local got; got="$(phase_status "$1")"
	[ "$got" = "$2" ] || die "phase '$1' must be '$2' first (currently '${got:-not run}')"
}
secret () { env_get "$SECRETS" "$1"; }
write_env () { local f="$1"; shift; : >"$f"; chmod 600 "$f"; printf '%s\n' "$@" >>"$f"; }
wipe () { for f in "$@"; do [ -e "$f" ] || continue; if command -v shred >/dev/null 2>&1; then shred -u "$f"; else rm -f "$f"; fi; done; }

# The auth rollback preflight never reads production's HUB_ALLOWED_OAUTH_SUBJECTS: no reviewed rollback target
# since r9 enforces it. An operator rolling back to a pre-r9 target supplies its allowlist explicitly; the value is
# kept in a private, cleanup-wiped env file and only whether it was set is recorded.
freeze_rollback_auth_override () {
	if [ -z "${ROLLBACK_AUTH_ALLOWED_SUBJECTS:-}" ]; then
		save_var ROLLBACK_AUTH_ALLOWLIST_OVERRIDE false
		ok "rollback auth preflight: no OAuth subject allowlist (no ROLLBACK_AUTH_ALLOWED_SUBJECTS override)"
		return 0
	fi
	case "$ROLLBACK_AUTH_ALLOWED_SUBJECTS" in *$'\n'*|*$'\r'*) die "ROLLBACK_AUTH_ALLOWED_SUBJECTS must be a single line" ;; esac
	write_env "$DIR/rollback-auth.env" "HUB_ALLOWED_OAUTH_SUBJECTS=$ROLLBACK_AUTH_ALLOWED_SUBJECTS"
	save_var ROLLBACK_AUTH_ALLOWLIST_OVERRIDE true
	ok "rollback auth preflight: ROLLBACK_AUTH_ALLOWED_SUBJECTS override set (value not printed; private 0600 file)"
}

psql_db () { docker exec -i "${PSQL_CT:-$DB_CT}" psql -X -v ON_ERROR_STOP=1 -U hub_owner -d hub -tA "$@"; }

# Safe-failure vocabulary: exactly RESTORE_FAILURE_PHASES / SAFE_RESTORE_FAILURE_CODES in
# server/src/recovery-evidence.js (a test keeps them identical).
readonly SAFE_FAILURE_PHASES="archive restore baseline test-harness workflows exact-release-return cleanup finalization"
readonly SAFE_FAILURE_CODES="ARCHIVE_SELECTION_FAILED ARCHIVE_HASH_MISMATCH DECRYPTION_FAILED RESTORE_FAILED MIGRATION_LEDGER_MISMATCH CONSTRAINT_VALIDATION_FAILED FIXTURE_COLLISION TEST_HARNESS_START_FAILED WORKFLOW_FAILED EXACT_RELEASE_RETURN_FAILED CLEANUP_FAILED FINALIZATION_FAILED OTHER_SAFE_FAILURE"
record_safe_failure () { # record_safe_failure PHASE CODE  -> one {phase, code, at} line in $DIR/safe-failures
	case " $SAFE_FAILURE_PHASES " in *" $1 "*) ;; *) die "unknown safe-failure phase '$1' (one of: $SAFE_FAILURE_PHASES)" ;; esac
	case " $SAFE_FAILURE_CODES " in *" $2 "*) ;; *) die "unknown safe-failure code '$2' (one of: $SAFE_FAILURE_CODES)" ;; esac
	printf '{"at":"%s","code":"%s","phase":"%s"}\n' "$(iso_ms)" "$2" "$1" >>"$DIR/safe-failures"
	warn "safe failure recorded: $1 $2"
}

# The never-deployed recovery driver of this checkout, read only from its verified binding (recovery-driver.sh).
verify_driver () {
	local binding
	binding="$(STATE_ROOT="$STATE_ROOT" HUB_ROOT="$HUB_ROOT" COMPOSE_PROJECT="$COMPOSE_PROJECT" \
		"$SCRIPT_DIR/recovery-driver.sh" verify)" \
		|| die "no verified never-deployed recovery driver for this checkout; build it (approved) with $SCRIPT_DIR/recovery-driver.sh build"
	VERIFIED_DRIVER_IMAGE="${binding%%$'\t'*}"; VERIFIED_DRIVER_SHA="${binding#*$'\t'}"
	[[ "$VERIFIED_DRIVER_IMAGE" =~ ^sha256:[0-9a-f]{64}$ ]] && [[ "$VERIFIED_DRIVER_SHA" =~ ^[0-9a-f]{40}$ ]] \
		|| die "recovery-driver binding is malformed"
}
require_driver () { # the drill's driver (saved at preflight) must still verify, unchanged
	verify_driver
	[ "$VERIFIED_DRIVER_IMAGE" = "$RECOVERY_DRIVER_IMAGE" ] && [ "$VERIFIED_DRIVER_SHA" = "$RECOVERY_DRIVER_SHA" ] \
		|| die "the verified recovery driver changed since preflight (saved $RECOVERY_DRIVER_SHA); do not mix drivers within one drill"
}

wait_pg () {
	local ct="$1" i
	for i in $(seq 1 90); do
		if docker exec "$ct" pg_isready -q -h 127.0.0.1 -U hub_owner -d hub 2>/dev/null; then return 0; fi
		[ "$(docker inspect --format '{{.State.Running}}' "$ct" 2>/dev/null)" = "true" ] || break
		sleep 2
	done
	docker logs --tail 30 "$ct" >&2 || true
	die "PostgreSQL in $ct did not become ready"
}

# Empty PostgreSQL target on the internal drill network, with D's init-roles (drill passwords).
start_pg () {
	local ct="$1" vol="$2" envf="$DIR/pg.env"
	docker volume create --label "$LABEL" "$vol" >/dev/null
	write_env "$envf" \
		"POSTGRES_USER=hub_owner" "POSTGRES_DB=hub" \
		"POSTGRES_PASSWORD=$(secret OWNER_PW)" \
		"HUB_RUNTIME_DB_PASSWORD=$(secret RUNTIME_PW)" \
		"HUB_BACKUP_DB_PASSWORD=$(secret BACKUP_PW)" \
		"HUB_OPERATIONS_DB_PASSWORD=$(secret OPERATIONS_PW)"
	docker create --name "$ct" --label "$LABEL" --network "$NET" \
		--cpus 1 --memory 768m --pull never \
		--env-file "$envf" \
		--mount "type=volume,src=$vol,dst=/var/lib/postgresql/data" \
		"$PG_IMAGE" >/dev/null
	wipe "$envf"
	# The entrypoint runs init scripts as postgres; the extracted copy is 0600 under umask 077.
	chmod 0644 "$DIR/src/deploy/hub/init-roles.sh"
	docker cp "$DIR/src/deploy/hub/init-roles.sh" "$ct:/docker-entrypoint-initdb.d/10-init-roles.sh" >/dev/null
	docker start "$ct" >/dev/null
	wait_pg "$ct"
}

# Stage the encrypted archive into a drill-only volume owned by the ops image's postgres user.
stage_archive () {
	docker volume create --label "$LABEL" "$ARCHIVE_VOL" >/dev/null
	local inside
	inside="$(docker run --rm -i --label "$LABEL" --user 0 --network none --cpus 0.5 --memory 512m --pull never \
		--mount "type=volume,src=$ARCHIVE_VOL,dst=/secure" --entrypoint sh "$OPS_IMAGE" -ec \
		"cat > '/secure/$ARCHIVE_NAME'; chown postgres:postgres '/secure/$ARCHIVE_NAME'; chmod 0400 '/secure/$ARCHIVE_NAME'; sha256sum '/secure/$ARCHIVE_NAME' | cut -d' ' -f1" \
		<"$ARCHIVE_PATH")"
	[ "$inside" = "$ARCHIVE_SHA" ] || die "staged archive hash mismatch ($inside)"
	ok "staged encrypted copy in $ARCHIVE_VOL (sha256 verified, 0400 postgres)"
}
verify_staged () {
	local inside
	inside="$(docker run --rm --label "$LABEL" --network none --cpus 0.5 --memory 512m --pull never \
		--mount "type=volume,src=$ARCHIVE_VOL,dst=/secure,readonly" --entrypoint sh "$OPS_IMAGE" -ec \
		"sha256sum '/secure/$ARCHIVE_NAME' | cut -d' ' -f1")"
	[ "$inside" = "$ARCHIVE_SHA" ] || die "staged archive hash changed ($inside)"
}
verify_source_immutable () {
	[ "$(sha256_of "$ARCHIVE_PATH")" = "$ARCHIVE_SHA" ] || die "source archive SHA-256 changed"
	[ "$(file_mtime "$ARCHIVE_PATH")" = "$ARCHIVE_MTIME" ] || die "source archive mtime changed"
	[ "$(file_mode "$ARCHIVE_PATH")" = "600" ] || die "source archive mode changed"
	ok "source archive unchanged (sha256, mtime, mode 0600)"
}

# ------------------------------------------------------------------------------ isolated application
edge_curl () { curl -sS -k --max-time 30 --resolve "localhost:$DRILL_EDGE_PORT:127.0.0.1" "$@"; }
edge_url () { printf 'https://localhost:%s%s' "$DRILL_EDGE_PORT" "$1"; }

start_edge () {
	docker network inspect "$EDGE_NET" >/dev/null 2>&1 \
		|| docker network create --label "$LABEL" "$EDGE_NET" >/dev/null
	docker rm -f "$EDGE_CT" >/dev/null 2>&1 || true
	docker create --name "$EDGE_CT" --label "$LABEL" --network "$EDGE_NET" \
		-p "127.0.0.1:$DRILL_EDGE_PORT:8443" --cpus 0.25 --memory 128m --pull never \
		--tmpfs /data --tmpfs /config "$EDGE_IMAGE" >/dev/null
	chmod 0644 "$DIR/src/deploy/hub/Caddyfile"
	docker cp "$DIR/src/deploy/hub/Caddyfile" "$EDGE_CT:/etc/caddy/Caddyfile" >/dev/null
	docker network connect "$NET" "$EDGE_CT"
	docker start "$EDGE_CT" >/dev/null
	local binding
	binding="$(docker port "$EDGE_CT" 8443/tcp)"
	[ "$binding" = "127.0.0.1:$DRILL_EDGE_PORT" ] || die "edge publish is '$binding', expected loopback only"
	EDGE_IP="$(docker inspect --format "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" "$EDGE_CT")"
	[ -n "$EDGE_IP" ] || die "could not read edge IP on $NET"
	ok "edge $EDGE_CT published on 127.0.0.1:$DRILL_EDGE_PORT only (proxy IP $EDGE_IP)"
}

# Production-shaped BFF environment: drill-only secrets/DB, production auth/admission configuration, and the
# rules-policy, self-service stash withdraw and DM typed-actions switches preflight recorded for this leg's release
# (rules_policy_for, stash_withdraw_for, dm_typed_actions_for; false on a qualified fallback).
write_bff_env () {
	local f="$1" admission="$2" rules_policy="$3" stash_withdraw="$4" dm_typed_actions="$5"
	case "$rules_policy" in
		true|false) ;;
		*) die "no recorded HUB_CAMPAIGN_RULES_POLICY_ENABLED decision for this BFF ('$rules_policy'); start a new drill from preflight" ;;
	esac
	case "$stash_withdraw" in
		true|false) ;;
		*) die "no recorded HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED decision for this BFF ('$stash_withdraw'); start a new drill from preflight" ;;
	esac
	case "$dm_typed_actions" in
		true|false) ;;
		*) die "no recorded HUB_DM_TYPED_ACTIONS_ENABLED decision for this BFF ('$dm_typed_actions'); start a new drill from preflight" ;;
	esac
	write_env "$f" \
		"HUB_APP_ORIGIN=$ORIGIN" "HUB_HOST=0.0.0.0" "HUB_PORT=5052" \
		"HUB_COOKIE_SECRET=$(secret COOKIE_SECRET)" "HUB_CSRF_SECRET=$(secret CSRF_SECRET)" \
		"HUB_INVITE_TOKEN_SECRET=$(secret INVITE_SECRET)" "HUB_METRICS_TOKEN=$(secret METRICS_TOKEN)" \
		"HUB_LOG_LEVEL=info" \
		"HUB_AUTH_PROVIDERS=$(prod_env HUB_AUTH_PROVIDERS github)" \
		"HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS=$(prod_env HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS)" \
		"HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS=$(prod_env HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS github)" \
		"HUB_INVITE_ACCOUNT_ADMISSION_ENABLED=$admission" \
		"HUB_ACCOUNT_ENTITLEMENTS_ENABLED=$(prod_env HUB_ACCOUNT_ENTITLEMENTS_ENABLED false)" \
		"HUB_ACCOUNT_IDENTITY_LINKING_ENABLED=$(prod_env HUB_ACCOUNT_IDENTITY_LINKING_ENABLED false)" \
		"HUB_OPERATOR_ACCOUNT_IDS=$(prod_env HUB_OPERATOR_ACCOUNT_IDS)" \
		"HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS=$(prod_env HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS)" \
		"HUB_CAMPAIGN_RULES_POLICY_ENABLED=$rules_policy" \
		"HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=$stash_withdraw" \
		"HUB_DM_TYPED_ACTIONS_ENABLED=$dm_typed_actions" \
		"DATABASE_URL=postgresql://hub_runtime:$(secret RUNTIME_PW)@$DB_CT:5432/hub" \
		"HUB_DATABASE_SSL=false" "HUB_TRUST_PROXY=$EDGE_IP" \
		"GITHUB_CLIENT_ID=$(prod_env GITHUB_CLIENT_ID)" "GITHUB_CLIENT_SECRET=$(prod_env GITHUB_CLIENT_SECRET)" \
		"DISCORD_CLIENT_ID=$(prod_env DISCORD_CLIENT_ID)" "DISCORD_CLIENT_SECRET=$(prod_env DISCORD_CLIENT_SECRET)" \
		"GOOGLE_CLIENT_ID=$(prod_env GOOGLE_CLIENT_ID)" "GOOGLE_CLIENT_SECRET=$(prod_env GOOGLE_CLIENT_SECRET)" \
		"HUB_ALLOWED_OAUTH_SUBJECTS=$(prod_env HUB_ALLOWED_OAUTH_SUBJECTS)"
}

start_bff () {
	local image="$1" envf="$2"
	docker rm -f "$BFF_CT" >/dev/null 2>&1 || true
	docker run -d --name "$BFF_CT" --label "$LABEL" --network "$NET" --network-alias bff \
		--read-only --tmpfs /tmp --cpus 1 --memory 768m --pull never \
		--env-file "$envf" "$image" >/dev/null
}
start_static () {
	docker rm -f "$STATIC_CT" >/dev/null 2>&1 || true
	docker run -d --name "$STATIC_CT" --label "$LABEL" --network "$NET" --network-alias static \
		--cpus 0.25 --memory 128m --pull never "$1" >/dev/null
}
wait_ready () {
	local i code
	for i in $(seq 1 60); do
		code="$(edge_curl -o /dev/null -w '%{http_code}' "$(edge_url /api/ready)" 2>/dev/null || true)"
		[ "$code" = "200" ] && { ok "$1 ready through the loopback edge"; return 0; }
		if [ "$(docker inspect --format '{{.State.Running}}' "$BFF_CT" 2>/dev/null)" != "true" ]; then break; fi
		sleep 2
	done
	docker logs --tail 40 "$BFF_CT" >"$DIR/logs/bff-not-ready-$(now_epoch).log" 2>&1 || true
	die "$1 did not become ready (logs: $DIR/logs/)"
}
assert_test_auth_off () {
	local code
	code="$(edge_curl -o /dev/null -w '%{http_code}' -X POST -H "Origin: $ORIGIN" \
		-H 'content-type: application/json' --data '{"providerSubject":"x","displayName":"x"}' \
		"$(edge_url /auth/__test/session)")"
	[ "$code" = "404" ] || die "test-auth route returned $code on a production image (expected 404)"
	ok "test authentication is off (POST /auth/__test/session -> 404)"
}
# /api/meta advertises campaign.rules_policy.v1 exactly when the running BFF has the switch on (operations.md).
assert_rules_policy () {
	local leg="$1" want="$2" out="$DIR/tmp/meta.json" code got
	code="$(edge_curl -o "$out" -w '%{http_code}' "$(edge_url /api/meta)")"
	[ "$code" = "200" ] || die "$leg /api/meta returned $code"
	got="$(python3 -c 'import json, sys
caps = json.load(open(sys.argv[1])).get("capabilities") or []
print("true" if "campaign.rules_policy.v1" in caps else "false")' "$out")" || die "$leg /api/meta is not JSON"
	rm -f "$out"
	[ "$got" = "$want" ] \
		|| die "$leg advertises campaign.rules_policy.v1=$got, but production runs it with HUB_CAMPAIGN_RULES_POLICY_ENABLED=$want"
	ok "$leg /api/meta: campaign.rules_policy.v1 $( [ "$want" = true ] && printf advertised || printf 'not advertised') (switch $want, as in production)"
}
# /api/meta advertises party_stash.self_service_withdraw.v1 exactly when the running BFF has both the stash switch
# and the rules-policy switch on (ADR 0021; operations.md). Releases without the feature never advertise it.
assert_stash_withdraw () {
	local leg="$1" want_stash="$2" want_rules="$3" out="$DIR/tmp/meta.json" code got want=false
	[ "$want_stash" = true ] && [ "$want_rules" = true ] && want=true
	code="$(edge_curl -o "$out" -w '%{http_code}' "$(edge_url /api/meta)")"
	[ "$code" = "200" ] || die "$leg /api/meta returned $code"
	got="$(python3 -c 'import json, sys
caps = json.load(open(sys.argv[1])).get("capabilities") or []
print("true" if "party_stash.self_service_withdraw.v1" in caps else "false")' "$out")" || die "$leg /api/meta is not JSON"
	rm -f "$out"
	[ "$got" = "$want" ] \
		|| die "$leg advertises party_stash.self_service_withdraw.v1=$got, but production runs it with HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=$want_stash and HUB_CAMPAIGN_RULES_POLICY_ENABLED=$want_rules"
	ok "$leg /api/meta: party_stash.self_service_withdraw.v1 $( [ "$want" = true ] && printf advertised || printf 'not advertised') (stash switch $want_stash, rules switch $want_rules, as in production)"
}
# /api/meta advertises character.dm_typed_actions.v1 exactly when the running BFF has HUB_DM_TYPED_ACTIONS_ENABLED
# on (server/src/app.js); releases without the feature never advertise it.
assert_dm_typed_actions () {
	local leg="$1" want="$2" out="$DIR/tmp/meta.json" code got
	code="$(edge_curl -o "$out" -w '%{http_code}' "$(edge_url /api/meta)")"
	[ "$code" = "200" ] || die "$leg /api/meta returned $code"
	got="$(python3 -c 'import json, sys
caps = json.load(open(sys.argv[1])).get("capabilities") or []
print("true" if "character.dm_typed_actions.v1" in caps else "false")' "$out")" || die "$leg /api/meta is not JSON"
	rm -f "$out"
	[ "$got" = "$want" ] \
		|| die "$leg advertises character.dm_typed_actions.v1=$got, but production runs it with HUB_DM_TYPED_ACTIONS_ENABLED=$want"
	ok "$leg /api/meta: character.dm_typed_actions.v1 $( [ "$want" = true ] && printf advertised || printf 'not advertised') (switch $want, as in production)"
}
assert_static () {
	local code
	code="$(edge_curl -o /dev/null -w '%{http_code}' "$(edge_url /)")"
	[ "$code" = "200" ] || die "static site returned $code"
	ok "static site served (GET / -> 200)"
}

# --------------------------------------------------------------------------- authenticated API probes
# api METHOD PATH JAR OUT [JSON-BODY] -> prints the HTTP status. Secrets travel only in 0600 header files.
api () {
	local method="$1" path="$2" jar="$3" out="$4" body="${5:-}"
	local args=(-o "$out" -w '%{http_code}' -X "$method" -H "Origin: $ORIGIN" -H "x-hub-protocol-version: $PROTOCOL_VERSION"
		-b "$jar" -c "$jar")
	if [ "$method" != "GET" ]; then
		args+=(-H @"$jar.csrf" -H "idempotency-key: $(uuid)" -H 'content-type: application/json' --data "${body:-"{}"}")
	fi
	edge_curl "${args[@]}" "$(edge_url "$path")"
}
expect () { # expect LABEL GOT WANTED...
	local label="$1" got="$2"; shift 2
	local w; for w in "$@"; do [ "$got" = "$w" ] && { ok "$label -> $got"; return 0; }; done
	die "$label returned HTTP $got (expected $*)"
}
mint_session () { # mint_session JAR SUBJECT NAME  (test BFF only)
	local jar="$1" out="$DIR/tmp/mint.json" code
	: >"$jar"
	code="$(edge_curl -o "$out" -w '%{http_code}' -c "$jar" -X POST -H "Origin: $ORIGIN" \
		-H @"$DIR/test-auth.header" -H 'content-type: application/json' \
		--data "{\"providerSubject\":\"$2\",\"displayName\":\"$3\"}" "$(edge_url /auth/__test/session)")"
	case "$code" in 2??) ;; *) die "test session mint returned HTTP $code" ;; esac
	printf 'x-csrf-token: %s\n' "$(json_get "$out" csrfToken)" >"$jar.csrf"
	wipe "$out"
}
# Authenticated reads used before, during and after the rollback rehearsal.
probe_reads () {
	local tag="$1" out="$DIR/tmp/read.json" code
	code="$(api GET /api/session "$DIR/jar-a" "$out")"; expect "[$tag] owner session" "$code" 200
	[ "$(json_get "$out" signedIn)" != "False" ] && [ -n "$(json_get "$out" account.id)" ] \
		|| die "[$tag] owner session is not signed in"
	code="$(api GET /api/campaigns "$DIR/jar-a" "$out")"; expect "[$tag] campaign list" "$code" 200
	grep -q "$PROBE_CAMPAIGN" "$out" || die "[$tag] probe campaign missing from list"
	code="$(api GET "/api/campaigns/$PROBE_CAMPAIGN" "$DIR/jar-a" "$out")"; expect "[$tag] campaign read" "$code" 200
	code="$(api GET "/api/characters/$PROBE_CHARACTER" "$DIR/jar-a" "$out")"; expect "[$tag] character read" "$code" 200
	code="$(api GET "/api/campaigns/$PROBE_CAMPAIGN/party-inventory" "$DIR/jar-a" "$out")"
	expect "[$tag] party inventory read" "$code" 200
	code="$(api GET "/api/campaigns/$PROBE_CAMPAIGN" "$DIR/jar-b" "$out")"
	expect "[$tag] other user denied campaign" "$code" 403 404
	code="$(api GET "/api/characters/$PROBE_CHARACTER" "$DIR/jar-b" "$out")"
	expect "[$tag] other user denied character" "$code" 403 404
	wipe "$out"
}

# ------------------------------------------------ r18 / qualified-fallback helpers
# Once fwd-migrate has written $DIR/schema-forwarded the drill copy is at 0016: no protocol-6 image (released
# migrate/grant/BFF/static, test BFF, previous release) may start against it or act on it again.
refuse_if_schema_forwarded () {
	[ ! -e "${DIR:-}/schema-forwarded" ] \
		|| die "this drill copy is schema-forwarded to 0016: $1 would start a protocol-6 image (or act on the protocol-6 copy); only cleanup remains"
}

# A 0015+ copy (a protocol-7 target, or a schema-forwarded protocol-6 copy) rolls back only to the protocol-7
# qualified fallback, never to a protocol-6 previous release.
require_protocol7_for_forwarded_schema () {
	local forwarded=no
	if [[ "${EXPECTED_MIGRATION:-}" =~ ^[0-9]{4}$ ]] && [ "$((10#$EXPECTED_MIGRATION))" -ge 15 ]; then forwarded=yes; fi
	[ ! -e "${DIR:-}/schema-forwarded" ] || forwarded=yes
	if [ "$forwarded" = yes ] \
		&& { [ "${PRIOR_KIND:-}" != qualified-fallback ] || [ "${PRIOR_PROTOCOL_VERSION:-}" != 7 ]; }; then
		die "$1: this copy is at migration 0015 or later and its rollback leg is '${PRIOR_KIND:-unknown}' (protocol ${PRIOR_PROTOCOL_VERSION:-?}); a protocol-6 binary is never started against it. Only the protocol-7 qualified fallback is a rollback leg here."
	fi
	return 0
}

# The source-derived 0001-0016 ledger hash, read (never executed) from the validator source.
ledger_0016_constant () {
	python3 - "$RESTORE_DRILL_TARGETS_JS" 2>/dev/null <<'PY'
import re, sys
match = re.search(r'export const SOURCE_0016_MIGRATION_LEDGER_SHA256 = "([0-9a-f]{64})";', open(sys.argv[1], encoding="utf-8").read())
if not match:
	sys.exit(1)
sys.stdout.write(match.group(1))
PY
}

# resolve_r18_tag TAG FALLBACK_SHA: TAG must be an existing annotated hub-* tag whose commit descends from the
# qualified fallback's source commit. Sets FWD_TAG, FWD_TAG_OBJECT and FWD_PEELED_SHA. No SHA is assumed.
resolve_r18_tag () {
	local tag="$1" c="$2" obj peeled
	case "$tag" in hub-*) ;; *) die "--r18-tag '$tag' must be an annotated hub-* tag" ;; esac
	obj="$(git -C "$HUB_ROOT" rev-parse -q --verify "refs/tags/$tag" 2>/dev/null)" \
		|| die "r18 tag $tag does not exist in $HUB_ROOT (fetch the pushed tag ref first; see backup-restore.md DRILL-REPIN)"
	[ "$(git -C "$HUB_ROOT" cat-file -t "$obj" 2>/dev/null)" = tag ] || die "r18 tag $tag is not an annotated tag"
	peeled="$(git -C "$HUB_ROOT" rev-parse -q --verify "$obj^{commit}" 2>/dev/null)" \
		|| die "r18 tag $tag does not peel to a commit"
	git -C "$HUB_ROOT" cat-file -e "$c^{commit}" 2>/dev/null \
		|| die "qualified fallback source $c is not a commit in $HUB_ROOT"
	git -C "$HUB_ROOT" merge-base --is-ancestor "$c" "$peeled" 2>/dev/null \
		|| die "qualified fallback source $c is not an ancestor of r18 tag $tag ($peeled)"
	FWD_TAG="$tag"; FWD_TAG_OBJECT="$obj"; FWD_PEELED_SHA="$peeled"
}

# check_r18_migration_set SHA: the commit's server/migrations is exactly 0001-0016 and its ledger (the
# restore-drill-baseline.mjs formula over filenames and file SHA-256s) equals SOURCE_0016_MIGRATION_LEDGER_SHA256.
check_r18_migration_set () {
	local sha="$1" want got
	want="$(ledger_0016_constant)" || die "cannot read SOURCE_0016_MIGRATION_LEDGER_SHA256 from $RESTORE_DRILL_TARGETS_JS"
	got="$(python3 - "$HUB_ROOT" "$sha" <<'PY'
import hashlib, json, re, subprocess, sys
root, sha = sys.argv[1], sys.argv[2]
def git(*args):
	return subprocess.run(["git", "-C", root, *args], check=True, capture_output=True).stdout
rows = []
for name in sorted(n for n in git("ls-tree", "--name-only", f"{sha}:server/migrations").decode().split("\n") if n):
	match = re.fullmatch(r"(\d{4})_[a-z0-9][a-z0-9_-]*\.sql", name)
	if match:
		data = git("cat-file", "blob", f"{sha}:server/migrations/{name}")
		rows.append({"version": match.group(1), "filename": name, "checksum": hashlib.sha256(data).hexdigest()})
print(",".join(row["version"] for row in rows) + "|" + hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest())
PY
)" || die "cannot read server/migrations at $sha in $HUB_ROOT"
	[ "${got%%|*}" = "$(seq -f '%04g' 1 16 | paste -sd, -)" ] \
		|| die "r18 commit $sha server/migrations is not exactly 0001-0016 (found ${got%%|*})"
	[ "${got#*|}" = "$want" ] \
		|| die "r18 commit $sha migration ledger ${got#*|} does not equal SOURCE_0016_MIGRATION_LEDGER_SHA256 ($want)"
}

# read_fallback_manifest MIN_MIGRATION: release.sh's private qualified-fallback manifest for fallback C, which
# must be protocol 7, schema-compatible through MIN_MIGRATION, carry exact image IDs, and match its tag in
# HUB_ROOT. Sets FB_SHA FB_TAG FB_TAG_OBJECT FB_TREE FB_BFF FB_STATIC FB_OPS FB_SCHEMA FB_RULES_QUALIFIED
# FB_STASH_QUALIFIED (whether a switch-on state was qualified).
read_fallback_manifest () {
	local min="$1" record obj
	[ -f "$FALLBACK_MANIFEST" ] \
		|| die "qualified-fallback manifest $FALLBACK_MANIFEST is missing (deploy-promote.md r18 step 5 installs it)"
	[ "$(file_mode "$FALLBACK_MANIFEST")" = "600" ] \
		|| die "qualified-fallback manifest $FALLBACK_MANIFEST must be private (mode 0600, is $(file_mode "$FALLBACK_MANIFEST"))"
	record="$(python3 - "$FALLBACK_MANIFEST" "$min" <<'PY'
import json, re, sys
path, minimum = sys.argv[1], sys.argv[2]
def bad(message):
	print(f"qualified-fallback manifest {path}: {message}", file=sys.stderr)
	sys.exit(3)
try:
	manifest = json.load(open(path, encoding="utf-8"))
except (OSError, ValueError) as error:
	bad(f"unreadable ({error})")
if not isinstance(manifest, dict) or manifest.get("schemaVersion") != 1:
	bad("schemaVersion must be 1")
source = manifest.get("source") if isinstance(manifest.get("source"), dict) else {}
if isinstance(source.get("protocolVersion"), bool) or str(source.get("protocolVersion")) != "7":
	bad(f"source.protocolVersion is {source.get('protocolVersion')!r}; the fallback must be protocol 7")
schema = manifest.get("schemaCompatibleThrough")
if not isinstance(schema, str) or not re.fullmatch(r"\d{4}", schema) or int(schema) < int(minimum):
	bad(f"schemaCompatibleThrough {schema!r} is not qualified through {minimum}")
images = manifest.get("images") if isinstance(manifest.get("images"), dict) else {}
for key in ("bff", "static", "operations"):
	if not isinstance(images.get(key), str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", images[key]):
		bad(f"{key} image ID is not an exact sha256 image ID")
for key in ("sha", "treeSha", "tagObjectSha"):
	if not isinstance(source.get(key), str) or not re.fullmatch(r"[0-9a-f]{40}", source[key]):
		bad(f"source.{key} is not a 40-hex SHA")
if not isinstance(source.get("tagName"), str) or not re.fullmatch(r"hub-[A-Za-z0-9._-]+", source["tagName"]):
	bad("source.tagName is not a hub-* tag")
contract = manifest.get("contract") if isinstance(manifest.get("contract"), dict) else {}
history = contract.get("rulesPolicyHistory") if isinstance(contract.get("rulesPolicyHistory"), dict) else {}
states = history.get("switchStatesQualified") if isinstance(history.get("switchStatesQualified"), dict) else {}
def qualified(key):
	values = states.get(key)
	return "true" if isinstance(values, list) and any(value is True for value in values) else "false"
print("|".join([source["sha"], source["tagName"], source["tagObjectSha"], source["treeSha"], images["bff"], images["static"],
	images["operations"], schema, qualified("rulesPolicy"), qualified("stashSelfServiceWithdraw")]))
PY
)" || die "qualified-fallback manifest $FALLBACK_MANIFEST is not usable (see the message above)"
	IFS='|' read -r FB_SHA FB_TAG FB_TAG_OBJECT FB_TREE FB_BFF FB_STATIC FB_OPS FB_SCHEMA FB_RULES_QUALIFIED FB_STASH_QUALIFIED <<<"$record"
	obj="$(git -C "$HUB_ROOT" rev-parse -q --verify "refs/tags/$FB_TAG" 2>/dev/null)" \
		|| die "qualified fallback tag $FB_TAG does not exist in $HUB_ROOT"
	[ "$obj" = "$FB_TAG_OBJECT" ] \
		|| die "qualified fallback tag $FB_TAG is tag object $obj, but the manifest records tag object $FB_TAG_OBJECT"
	[ "$(git -C "$HUB_ROOT" rev-parse -q --verify "$obj^{commit}" 2>/dev/null)" = "$FB_SHA" ] \
		|| die "qualified fallback tag $FB_TAG does not peel to the manifest source sha $FB_SHA"
	[ "$(git -C "$HUB_ROOT" rev-parse -q --verify "$FB_SHA^{tree}" 2>/dev/null)" = "$FB_TREE" ] \
		|| die "qualified fallback source $FB_SHA does not have the manifest tree $FB_TREE"
}

# Fallback C's switches exactly as release.sh's qualified-fallback recovery runs them
# (apply_qualified_fallback_switches): what C's own compose.hub.yml passes through from .env.hub, and on only when
# C was qualified with that switch on. The stash switch needs the rules-policy switch. DM typed actions are
# always off on a fallback, whatever .env.hub says (callers pass false to write_bff_env).
fallback_switches () {
	local rp sw
	rp="$(rules_policy_for "$FB_SHA")" \
		|| die "qualified fallback ${FB_TAG:-} ($FB_SHA) compose.hub.yml is unreadable in $HUB_ROOT; cannot derive its switches"
	sw="$(stash_withdraw_for "$FB_SHA")" \
		|| die "qualified fallback ${FB_TAG:-} ($FB_SHA) compose.hub.yml is unreadable in $HUB_ROOT; cannot derive its switches"
	FB_RULES_POLICY=false; FB_STASH_WITHDRAW=false
	if [ "$rp" = true ] && [ "${FB_RULES_QUALIFIED:-false}" = true ]; then FB_RULES_POLICY=true; fi
	if [ "$sw" = true ] && [ "${FB_STASH_QUALIFIED:-false}" = true ] && [ "$FB_RULES_POLICY" = true ]; then
		FB_STASH_WITHDRAW=true
	fi
	return 0
}

# Preflight rollback leg of a protocol-7 / 0015+ target: the registry's reviewed rollbackFallback pins must equal
# release.sh's qualified-fallback manifest; nothing is read from release.sh's preserved-image records.
preflight_fallback_rollback () {
	read_fallback_manifest "$T_MIGRATION"
	local pair name pinned manifest
	for pair in "releaseTag|$T_PRIOR_TAG|$FB_TAG" "releaseSourceSha|$T_PRIOR_SHA|$FB_SHA" \
		"bffImageId|$T_PRIOR_BFF|$FB_BFF" "staticImageId|$T_PRIOR_STATIC|$FB_STATIC"; do
		IFS='|' read -r name pinned manifest <<<"$pair"
		[ "$pinned" = "$manifest" ] \
			|| die "$T_TAG rollbackFallback $name '$pinned' differs from the qualified-fallback manifest ($manifest); land a reviewed pin commit or stop"
	done
	[ -z "${PRIOR_BFF_ID:-}" ] || [ "$PRIOR_BFF_ID" = "$FB_BFF" ] \
		|| die "PRIOR_BFF_ID='$PRIOR_BFF_ID' differs from the reviewed $T_TAG fallback pin; remove the override"
	[ -z "${PRIOR_STATIC_ID:-}" ] || [ "$PRIOR_STATIC_ID" = "$FB_STATIC" ] \
		|| die "PRIOR_STATIC_ID='$PRIOR_STATIC_ID' differs from the reviewed $T_TAG fallback pin; remove the override"
	fallback_switches
	PRIOR_BFF_ID="$FB_BFF"; PRIOR_STATIC_ID="$FB_STATIC"; PRIOR_SHA="$FB_SHA"
	PRIOR_PIN_SOURCE=qualified-fallback; PRIOR_KIND=qualified-fallback; PRIOR_PROTOCOL_VERSION=7
	PRIOR_RULES_POLICY="$FB_RULES_POLICY"; PRIOR_STASH_WITHDRAW="$FB_STASH_WITHDRAW"; PRIOR_DM_TYPED_ACTIONS=false
	if [ "$(image_id "$FB_BFF" || true)" = "$FB_BFF" ] && [ "$(image_id "$FB_STATIC" || true)" = "$FB_STATIC" ] \
		&& [ "$(image_rev "$FB_BFF" || true)" = "$FB_SHA" ]; then
		PRIOR_PRESENT=yes
		ok "qualified fallback $FB_TAG ($FB_SHA, protocol 7) images present: BFF $FB_BFF, static $FB_STATIC (rules policy $FB_RULES_POLICY, stash withdraw $FB_STASH_WITHDRAW, DM typed actions false)"
	else
		PRIOR_PRESENT=no
		warn "qualified fallback $FB_TAG images are not all present with revision $FB_SHA; the rollback leg will be blocked"
	fi
}

# Builds the r18 migrate image from a clean git archive of the peeled tag commit (never the working tree), with
# the tag's own server/Dockerfile and release.sh/compose.hub.yml's build args. A source-identical rebuild: release.sh
# builds its own images on the host later, so image ID equality with what it deploys is not asserted.
fwd_build_migrate_image () {
	mkdir -p "$DIR/logs"
	git -C "$HUB_ROOT" archive --format=tar "$FWD_PEELED_SHA" \
		| docker build --pull=false -f server/Dockerfile \
			--build-arg VERSION="$FWD_TAG" --build-arg VCS_REF="$FWD_PEELED_SHA" \
			--build-arg NPM_REGISTRY="$(prod_env HUB_NPM_REGISTRY https://registry.npmjs.org/)" \
			--label "$LABEL" -t "$FWD_IMAGE" - >"$DIR/logs/fwd-build.log" 2>&1 \
		|| die "building the r18 migrate image from $FWD_TAG failed (see $DIR/logs/fwd-build.log)"
	FWD_MIGRATE_IMAGE_ID="$(image_id "$FWD_IMAGE")" || die "built r18 migrate image $FWD_IMAGE is missing"
	FWD_MIGRATE_IMAGE_REVISION="$(image_rev "$FWD_IMAGE" || true)"
	[ "$FWD_MIGRATE_IMAGE_REVISION" = "$FWD_PEELED_SHA" ] \
		|| die "r18 migrate image revision label '$FWD_MIGRATE_IMAGE_REVISION' is not the peeled tag commit $FWD_PEELED_SHA"
	ok "r18 migrate image $FWD_MIGRATE_IMAGE_ID: source-identical rebuild of $FWD_TAG ($FWD_PEELED_SHA); it is NOT the image release.sh will deploy (image ID equality is not asserted)"
}

# fwd_check_versions FILE KEY CSV: migrate.mjs JSON output lists exactly these versions under KEY.
fwd_check_versions () {
	local got
	got="$(python3 -c 'import json, sys
items = json.load(open(sys.argv[1])).get(sys.argv[2])
if not isinstance(items, list):
	sys.exit(2)
print(",".join(str(item.get("version") if isinstance(item, dict) else item) for item in items))' "$1" "$2")" \
		|| die "migrate output $1 has no $2 list"
	[ "$got" = "$3" ] || die "migrate $2 lists '$got', expected exactly $3"
}

# The database itself counts semantic operations whose version is not 1; only an exact "0" passes. Empty,
# non-numeric or failed output refuses, so a mixed history can never be reported as all version 1.
fwd_assert_semantic_ops_all_v1 () {
	local n
	n="$(psql_db -c "SELECT count(*) FROM hub.semantic_operations WHERE version IS DISTINCT FROM 1")" \
		|| die "cannot count non-version-1 semantic operations"
	[ "$n" = 0 ] || die "semantic-operation history is not all version 1 (database reported '$n' non-version-1 rows; expected exactly 0)"
}

# Only the drill database may still run once the forward copy starts (no protocol-6 BFF, static, edge or job).
assert_no_protocol6_running () {
	local running name
	running="$(docker ps --filter "label=$LABEL" --format '{{.Names}}')" || die "cannot list this drill's containers"
	for name in $running; do
		[ "$name" = "$DB_CT" ] || die "drill container $name is still running; no protocol-6 container may run during the forward copy"
	done
	ok "only $DB_CT is running (no protocol-6 BFF, static, edge or job container)"
}

# The ledger hash of the drill copy, with the restore-drill-baseline.mjs formula.
db_ledger_sha () {
	psql_db -c "SELECT version, filename, checksum FROM hub.schema_migrations ORDER BY version" | python3 -c 'import hashlib, json, sys
rows = []
for line in sys.stdin.read().splitlines():
	if line:
		version, filename, checksum = line.split("|")
		rows.append({"version": version, "filename": filename, "checksum": checksum})
print(hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest())'
}

# write_fwd_evidence RESULT REASON: the forward-copy leg's own private evidence (written once, mode 0600). It never
# changes the credited drill's result or evidence, and never claims the migrate image is the deployed one.
write_fwd_evidence () {
	FWD_RESULT="$1" FWD_REASON="${2:-}" FWD_FILE="$DIR/fwd-copy-evidence.json" DRILL_ID="${DRILL_ID:-}" \
		RESTORE_DRILL_TARGET="${RESTORE_DRILL_TARGET:-}" DRILL_SOURCE_SHA="${DRILL_SOURCE_SHA:-}" \
		FWD_TAG="${FWD_TAG:-}" FWD_TAG_OBJECT="${FWD_TAG_OBJECT:-}" FWD_PEELED_SHA="${FWD_PEELED_SHA:-}" \
		FWD_MIGRATE_IMAGE_ID="${FWD_MIGRATE_IMAGE_ID:-}" FWD_MIGRATE_IMAGE_REVISION="${FWD_MIGRATE_IMAGE_REVISION:-}" \
		FB_TAG="${FB_TAG:-}" FB_TAG_OBJECT="${FB_TAG_OBJECT:-}" FB_SHA="${FB_SHA:-}" FB_SCHEMA="${FB_SCHEMA:-}" \
		FB_BFF="${FB_BFF:-}" FB_STATIC="${FB_STATIC:-}" FB_OPS="${FB_OPS:-}" FB_RULES_POLICY="${FB_RULES_POLICY:-}" \
		FB_STASH_WITHDRAW="${FB_STASH_WITHDRAW:-}" FWD_LEDGER_BEFORE="${FWD_LEDGER_BEFORE:-}" \
		FWD_LEDGER_AFTER="${FWD_LEDGER_AFTER:-}" FWD_LEDGER_0016="${FWD_LEDGER_0016:-}" \
		FWD_SCHEMA_FORWARDED_AT="${FWD_SCHEMA_FORWARDED_AT:-}" FWD_CHECKS="${FWD_CHECKS:-}" FWD_PROBES="${FWD_PROBES:-}" \
		python3 - <<'PY' || die "could not write $DIR/fwd-copy-evidence.json (it is written once; an existing file is never replaced)"
import json, os, sys
env = lambda key: os.environ.get(key) or None
statement = ("source-identical rebuild of the r18 tag from a git archive; it is not the image release.sh will deploy "
	"(release.sh builds its own images on the host; image ID equality is not asserted)")
evidence = {
	"type": "hub-restore-drill-forward-copy",
	"result": os.environ["FWD_RESULT"],
	"reason": env("FWD_REASON"),
	"drillId": env("DRILL_ID"),
	"creditedTarget": env("RESTORE_DRILL_TARGET"),
	"creditedSourceSha": env("DRILL_SOURCE_SHA"),
	"creditedDrillResultChanged": False,
	"migrateImageProvenance": "source-identical-rebuild",
	"migrateImage": {
		"id": env("FWD_MIGRATE_IMAGE_ID"),
		"revision": env("FWD_MIGRATE_IMAGE_REVISION"),
		"provenance": "source-identical-rebuild",
		"deployedImageIdentityAsserted": False,
		"statement": statement,
	},
	"r18": {"tagName": env("FWD_TAG"), "tagObjectSha": env("FWD_TAG_OBJECT"), "peeledSha": env("FWD_PEELED_SHA")},
	"fallback": {
		"tagName": env("FB_TAG"), "tagObjectSha": env("FB_TAG_OBJECT"), "sourceSha": env("FB_SHA"), "protocolVersion": 7,
		"schemaCompatibleThrough": env("FB_SCHEMA"), "bffImageId": env("FB_BFF"), "staticImageId": env("FB_STATIC"), "recoveryOperationsImageId": env("FB_OPS"),
		"rulesPolicy": os.environ.get("FB_RULES_POLICY") == "true", "stashWithdraw": os.environ.get("FB_STASH_WITHDRAW") == "true",
	},
	"ledger": {"before": env("FWD_LEDGER_BEFORE"), "after": env("FWD_LEDGER_AFTER"), "expectedAfter": env("FWD_LEDGER_0016")},
	"schemaForwardedAt": env("FWD_SCHEMA_FORWARDED_AT"),
	"protocol6StartedAfterMarker": False,
	"checks": json.loads(os.environ.get("FWD_CHECKS") or "{}"),
	"probes": json.loads(os.environ.get("FWD_PROBES") or "{}"),
}
try:
	fd = os.open(os.environ["FWD_FILE"], os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
except FileExistsError:
	print(f"{os.environ['FWD_FILE']} already exists", file=sys.stderr)
	sys.exit(1)
with os.fdopen(fd, "w", encoding="utf-8") as handle:
	json.dump(evidence, handle, indent=2)
	handle.write("\n")
PY
	chmod 600 "$DIR/fwd-copy-evidence.json"
}

# =========================================================================================== phases
phase_preflight () {
	need docker; need git; need openssl; need python3; need curl; need awk
	# Reviewed target pins (registry) first: an unknown target or unreviewed pin stops before any host read.
	resolve_target
	require_target_pins
	check_override DRILL_SOURCE_SHA "$T_SHA" "$DRILL_SOURCE_SHA"
	check_override EXPECTED_BFF_ID "$T_BFF" "$EXPECTED_BFF_ID"
	check_override EXPECTED_STATIC_ID "$T_STATIC" "$EXPECTED_STATIC_ID"
	check_override EXPECTED_MIGRATION "$T_MIGRATION" "$EXPECTED_MIGRATION"
	check_override PROTOCOL_VERSION "$T_PROTOCOL" "$PROTOCOL_VERSION"
	check_override PRIOR_SHA "$T_PRIOR_SHA" "$PRIOR_SHA"
	DRILL_SOURCE_SHA="$T_SHA"; EXPECTED_BFF_ID="$T_BFF"; EXPECTED_STATIC_ID="$T_STATIC"
	EXPECTED_MIGRATION="$T_MIGRATION"; PROTOCOL_VERSION="$T_PROTOCOL"; PRIOR_SHA="$T_PRIOR_SHA"
	RESTORE_DRILL_TARGET="$T_TAG"; RELEASE_LABEL="$T_LABEL"; PRIOR_LABEL="$T_PRIOR_LABEL"
	ok "target $T_TAG ($T_LABEL): source $T_SHA, protocol $T_PROTOCOL, migrations 0001..$T_MIGRATION (registry sha256 $T_REGISTRY_SHA256)"
	# The finalizer evidence names the operator; never a secret or contact detail beyond a name/handle.
	[[ "${DRILL_OPERATOR:-}" =~ ^[A-Za-z0-9][A-Za-z0-9\ ._@-]{0,99}$ ]] \
		|| die "set DRILL_OPERATOR=<operator name or handle> (1-100 characters: letters, digits, space, . _ @ -)"
	verify_driver
	ok "recovery driver $VERIFIED_DRIVER_IMAGE (never deployed; source $VERIFIED_DRIVER_SHA) verified for baselines and finalization"
	local existing; existing="$(current_id)"
	if [ -n "$existing" ] && [ -f "$DRILL_ROOT/$existing/phases" ] \
		&& ! grep -q '^cleanup=' "$DRILL_ROOT/$existing/phases"; then
		die "drill $existing is still in progress (RTO clock running). Continue it, or run '$0 cleanup'."
	fi
	local t0; t0="$(now_epoch)"
	log "preflight (read-only). T0=$(date -u -r "$t0" +%FT%TZ 2>/dev/null || date -u -d "@$t0" +%FT%TZ)"

	# Clock window: stay clear of the 01:15 maintenance and 02:15 backup timers.
	local hm; hm="$(date -u +%H%M)"
	if [ "$hm" -ge 0100 ] && [ "$hm" -lt 0330 ] && [ "$DRILL_ALLOW_TIMER_WINDOW" != "1" ]; then
		die "it is $(date -u +%H:%M)Z, inside the 01:00-03:30 UTC maintenance/backup window; run later"
	fi
	ok "outside the 01:00-03:30 UTC timer window"

	# Files and secrets (presence only; values are never printed).
	[ -f "$HUB_ENV_FILE" ] || die "missing $HUB_ENV_FILE"
	[ "$(file_mode "$HUB_ENV_FILE")" = "600" ] || die "$HUB_ENV_FILE must be mode 0600"
	local k
	for k in HUB_BACKUP_ENCRYPTION_KEY HUB_METRICS_TOKEN; do
		env_get "$HUB_ENV_FILE" "$k" >/dev/null || die "$k is not set in $HUB_ENV_FILE"
	done
	[ -n "$MONITOR_METRICS_URL" ] || env_get "$HUB_ENV_FILE" HUB_PUBLIC_DOMAIN >/dev/null \
		|| die "HUB_PUBLIC_DOMAIN is not set in $HUB_ENV_FILE"
	ok "$HUB_ENV_FILE is 0600 with the backup key and metrics token"
	# Non-secret rollout fields (for the fallback qualification). Only these exact keys are read.
	for k in HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS HUB_AUTH_PROVIDERS \
		HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS HUB_CAMPAIGN_RULES_POLICY_ENABLED \
		HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED HUB_DM_TYPED_ACTIONS_ENABLED; do
		printf '  env  %s=%s\n' "$k" "$(env_get "$HUB_ENV_FILE" "$k" 2>/dev/null || printf '<unset>')"
	done
	[ -n "$RELEASE_ID" ] || RELEASE_ID="$(find_release_dir)"
	case "$RELEASE_ID" in *"-$T_TAG-"*) ;; *) die "RELEASE_ID $RELEASE_ID is not a release of $T_TAG" ;; esac
	RELEASE_STATE="${RELEASE_STATE:-$STATE_ROOT/releases/$RELEASE_ID/state.tsv}"
	[ -f "$RELEASE_STATE" ] || die "missing release state $RELEASE_STATE"
	[ "$(file_mode "$RELEASE_STATE")" = "600" ] || die "$RELEASE_STATE must be mode 0600"
	[ "$(state_tsv status)" = "succeeded" ] || die "release state $RELEASE_STATE is not a succeeded release"
	[ "$(state_tsv dry_run)" = "false" ] || die "release state $RELEASE_STATE is a dry run"
	[ "$(state_tsv requested_tag)" = "$T_TAG" ] || die "release state $RELEASE_STATE is for '$(state_tsv requested_tag)', not $T_TAG"
	git -C "$HUB_ROOT" cat-file -e "$DRILL_SOURCE_SHA^{commit}" 2>/dev/null \
		|| die "commit $DRILL_SOURCE_SHA is not present in $HUB_ROOT (git fetch origin first)"
	ok "release state $RELEASE_ID and source commit $DRILL_SOURCE_SHA present"

	# Exact released images from state.tsv (never from mutable compose references).
	local target_sha; target_sha="$(state_tsv target_sha)"
	[ "$target_sha" = "$DRILL_SOURCE_SHA" ] || die "state.tsv target_sha '$target_sha' != $DRILL_SOURCE_SHA"
	local i id ids=()
	for i in 0 1 2 3 4; do
		id="$(state_tsv "candidate_image_$i")"
		[ -n "$id" ] || die "state.tsv has no candidate_image_$i"
		[ "$(image_id "$id")" = "$id" ] || die "released image candidate_image_$i ($id) is not on this host"
		if [ "$i" != 3 ]; then
			[ "$(image_rev "$id")" = "$target_sha" ] || die "candidate_image_$i revision label != $target_sha"
		fi
		ids+=("$id")
	done
	[ "${ids[2]}" = "$EXPECTED_BFF_ID" ] || die "state.tsv BFF ${ids[2]} != reviewed $RELEASE_LABEL pin $EXPECTED_BFF_ID"
	[ "${ids[3]}" = "$EXPECTED_STATIC_ID" ] || die "state.tsv static ${ids[3]} != reviewed $RELEASE_LABEL pin $EXPECTED_STATIC_ID"
	local deployed
	deployed="$(state_tsv deployed_bff_image_id)"
	[ "$deployed" = "$EXPECTED_BFF_ID" ] || die "state.tsv deployed_bff_image_id '$deployed' != reviewed $RELEASE_LABEL pin"
	deployed="$(state_tsv deployed_static_image_id)"
	[ "$deployed" = "$EXPECTED_STATIC_ID" ] || die "state.tsv deployed_static_image_id '$deployed' != reviewed $RELEASE_LABEL pin"
	ok "released $RELEASE_LABEL images present: migrate, grant-roles, BFF, static, operations (labels = $target_sha)"

	# Rollback leg. A protocol-7 / 0015+ target rolls back to the qualified fallback C (registry pins equal to
	# release.sh's qualified-fallback.json, switches from C's own compose.hub.yml); never to a protocol-6 previous
	# release and never from state.tsv previous_image_* records. Otherwise: the preserved previous application.
	# Unknown or missing images block only that leg.
	local prior_ok=yes prior_source=registry
	if [ "$T_ROLLBACK_KIND" = qualified-fallback ]; then
		preflight_fallback_rollback
		prior_source="$PRIOR_PIN_SOURCE"; prior_ok="$PRIOR_PRESENT"
	else
		PRIOR_KIND=previous-release; PRIOR_PROTOCOL_VERSION=""
		local p2 p3 psha
		p2="$(state_tsv previous_image_2_id)"; p3="$(state_tsv previous_image_3_id)"; psha="$(state_tsv previous_sha)"
		if [ -n "$T_PRIOR_BFF" ] && [ -n "$T_PRIOR_STATIC" ]; then
			check_override PRIOR_BFF_ID "$T_PRIOR_BFF" "$PRIOR_BFF_ID"
			check_override PRIOR_STATIC_ID "$T_PRIOR_STATIC" "$PRIOR_STATIC_ID"
			PRIOR_BFF_ID="$T_PRIOR_BFF"; PRIOR_STATIC_ID="$T_PRIOR_STATIC"
			if [ -n "$p2$p3" ] && { [ "$p2" != "$PRIOR_BFF_ID" ] || [ "$p3" != "$PRIOR_STATIC_ID" ]; }; then
				warn "state.tsv previous_image_2/3 differ from the reviewed $PRIOR_LABEL IDs; using the reviewed $PRIOR_LABEL IDs"
			fi
		else
			# No reviewed pin: accept only release.sh's own preserved-image record for exactly this previous release.
			[ -z "$PRIOR_BFF_ID$PRIOR_STATIC_ID" ] \
				|| die "PRIOR_BFF_ID/PRIOR_STATIC_ID cannot supply unreviewed $PRIOR_LABEL image IDs; unset them"
			prior_source=release-state
			local r2 r3
			r2="$(state_tsv previous_image_2_preservation_ref)"; r3="$(state_tsv previous_image_3_preservation_ref)"
			if [ "$psha" = "$PRIOR_SHA" ] && [ "$(state_tsv previous_images_preserved)" = "true" ] \
				&& [ -n "$p2" ] && [ -n "$p3" ] && [ "$(image_id "$r2")" = "$p2" ] && [ "$(image_id "$r3")" = "$p3" ]; then
				PRIOR_BFF_ID="$p2"; PRIOR_STATIC_ID="$p3"
				ok "previous $PRIOR_LABEL images from the release.sh preserved-image record ($r2, $r3)"
			else
				prior_ok=no
				warn "no exact $PRIOR_LABEL images: the registry has no pin and state.tsv does not record preserved images of previous_sha $PRIOR_SHA (got '$psha'); the rollback leg will stop and report"
			fi
		fi
		if [ "$prior_ok" = yes ]; then
			if [ "$(image_id "$PRIOR_BFF_ID")" != "$PRIOR_BFF_ID" ] || [ "$(image_id "$PRIOR_STATIC_ID")" != "$PRIOR_STATIC_ID" ]; then
				prior_ok=no
				warn "preserved $PRIOR_LABEL BFF/static images are NOT on this host; the rollback leg will stop and report"
			elif [ "$(image_rev "$PRIOR_BFF_ID")" != "$PRIOR_SHA" ]; then
				die "preserved prior BFF revision label != $PRIOR_SHA"
			else
				ok "preserved prior $PRIOR_LABEL BFF/static present (BFF label $PRIOR_SHA)"
			fi
		fi
		if PRIOR_RULES_POLICY="$(rules_policy_for "$PRIOR_SHA")"; then
			ok "$PRIOR_LABEL rollback leg: HUB_CAMPAIGN_RULES_POLICY_ENABLED=$PRIOR_RULES_POLICY (as its compose.hub.yml runs it)"
		else
			PRIOR_RULES_POLICY=""
			warn "cannot read compose.hub.yml of $PRIOR_LABEL $PRIOR_SHA in $HUB_ROOT (git fetch origin first); the rollback leg will stop and report"
		fi
		if PRIOR_STASH_WITHDRAW="$(stash_withdraw_for "$PRIOR_SHA")"; then
			ok "$PRIOR_LABEL rollback leg: HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=$PRIOR_STASH_WITHDRAW (as its compose.hub.yml runs it)"
		else
			PRIOR_STASH_WITHDRAW=""
			warn "cannot read compose.hub.yml of $PRIOR_LABEL $PRIOR_SHA in $HUB_ROOT (git fetch origin first); the rollback leg will stop and report"
		fi
		if PRIOR_DM_TYPED_ACTIONS="$(dm_typed_actions_for "$PRIOR_SHA")"; then
			ok "$PRIOR_LABEL rollback leg: HUB_DM_TYPED_ACTIONS_ENABLED=$PRIOR_DM_TYPED_ACTIONS (as its compose.hub.yml runs it)"
		else
			PRIOR_DM_TYPED_ACTIONS=""
			warn "cannot read compose.hub.yml of $PRIOR_LABEL $PRIOR_SHA in $HUB_ROOT (git fetch origin first); the rollback leg will stop and report"
		fi
	fi
	# Each BFF leg runs with the rules-policy switch its own release's Compose file would give it in production.
	DRILL_RULES_POLICY="$(rules_policy_for "$DRILL_SOURCE_SHA")" \
		|| die "cannot read compose.hub.yml of $DRILL_SOURCE_SHA in $HUB_ROOT"
	ok "$RELEASE_LABEL BFF legs: HUB_CAMPAIGN_RULES_POLICY_ENABLED=$DRILL_RULES_POLICY (as its compose.hub.yml runs it with $HUB_ENV_FILE)"
	# Likewise the self-service stash withdraw switch (ADR 0021).
	DRILL_STASH_WITHDRAW="$(stash_withdraw_for "$DRILL_SOURCE_SHA")" \
		|| die "cannot read compose.hub.yml of $DRILL_SOURCE_SHA in $HUB_ROOT"
	ok "$RELEASE_LABEL BFF legs: HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=$DRILL_STASH_WITHDRAW (as its compose.hub.yml runs it with $HUB_ENV_FILE)"
	# And DM typed actions (character.dm_typed_actions.v1): on only when this release's Compose file interpolates it.
	DRILL_DM_TYPED_ACTIONS="$(dm_typed_actions_for "$DRILL_SOURCE_SHA")" \
		|| die "cannot read compose.hub.yml of $DRILL_SOURCE_SHA in $HUB_ROOT"
	ok "$RELEASE_LABEL BFF legs: HUB_DM_TYPED_ACTIONS_ENABLED=$DRILL_DM_TYPED_ACTIONS (as its compose.hub.yml runs it with $HUB_ENV_FILE)"

	# Production DB container and private network (discovered, never hard-coded).
	local dbs; dbs="$(docker ps --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
		--filter label=com.docker.compose.service=db --format '{{.ID}}')"
	[ "$(printf '%s\n' "$dbs" | grep -c .)" = "1" ] || die "expected exactly one running production db container in $COMPOSE_PROJECT"
	local prod_db="$dbs" nets prod_net="${PROD_NETWORK:-}"
	nets="$(docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$prod_db")"
	if [ -z "$prod_net" ]; then
		if [ "$(printf '%s\n' $nets | grep -c .)" = "1" ]; then prod_net="$(printf '%s' "$nets" | tr -d ' ')"
		else prod_net="$(printf '%s\n' $nets | grep -E '_hub-private$' || true)"; fi
	fi
	printf '%s\n' $nets | grep -qx "$prod_net" || die "could not determine the production private network (found: $nets)"
	docker inspect --format "{{json (index .NetworkSettings.Networks \"$prod_net\").Aliases}}" "$prod_db" | grep -q '"db"' \
		|| die "production db container has no 'db' alias on $prod_net"
	local pg_image="${PG_IMAGE:-$(docker inspect --format '{{.Image}}' "$prod_db")}" pg_ver
	pg_ver="$(docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$pg_image" | awk -F= '$1=="PG_VERSION"{print $2}')"
	case "$pg_ver" in "$PG_VERSION_PREFIX"*) ;; *) die "drill PostgreSQL image version '$pg_ver' is not $PG_VERSION_PREFIX" ;; esac
	[ -n "$(image_id "$EDGE_IMAGE")" ] || die "edge image $EDGE_IMAGE is not on this host"
	ok "production db $(docker inspect --format '{{.Name}}' "$prod_db") on network $prod_net; drill PG $pg_ver"

	# Ports, leftovers, host headroom against the monitor thresholds.
	local port
	for port in "$DRILL_EDGE_PORT" "$MW_DB_PORT"; do
		if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then die "127.0.0.1:$port is already in use"; fi
	done
	ok "loopback ports $DRILL_EDGE_PORT (edge) and $MW_DB_PORT (optional 0009-archive measurement) are free"
	local left; left="$(docker ps -a --filter "label=$LABEL_KEY" --format '{{.Names}}' | tr '\n' ' ')"
	[ -z "$left" ] || warn "containers from an earlier drill exist: $left"
	local disk; disk="$(df -P / | awk 'NR==2 {gsub("%", "", $5); print $5}')"
	[ "$disk" -lt 85 ] || die "root filesystem is ${disk}% used (monitor stops at 85%)"
	ok "root filesystem ${disk}% used (< 85%)"
	if [ -r /proc/meminfo ]; then
		local total avail
		total="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"; avail="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
		[ $((avail * 100 / total)) -ge 10 ] || die "available memory is below 10%"
		# Drill caps: DB 768M + BFF 768M + static/edge 256M + runner 512M = 2304 MiB.
		[ $(((avail - 2304 * 1024) * 100 / total)) -ge 10 ] \
			|| die "available memory minus the 2.3 GiB drill caps would fall below the monitor's 10%"
		ok "available memory $((avail / 1024)) MiB of $((total / 1024)) MiB leaves >= 10% after drill caps"
	else
		warn "no /proc/meminfo (not Linux); memory headroom check skipped"
	fi

	# Newest nightly archive (RPO <= 24 h at T0). Pre-release archives are excluded.
	local sel
	sel="$(python3 - "$BACKUP_DIR" <<'PY'
import os, re, sys, calendar, time
d = sys.argv[1]
c = [f for f in os.listdir(d) if re.fullmatch(r"hub-\d{8}T\d{6}Z\.dump\.enc", f)]
if not c:
	sys.exit(4)
f = max(c, key=lambda n: os.stat(os.path.join(d, n)).st_mtime)
print(f, calendar.timegm(time.strptime(f[4:20], "%Y%m%dT%H%M%SZ")))
PY
)" || die "no nightly archive (hub-YYYYMMDDTHHMMSSZ.dump.enc) in $BACKUP_DIR"
	local archive_name="${sel% *}" archive_ts="${sel#* }"
	local archive_path="$BACKUP_DIR/$archive_name"
	local rpo=$((t0 - archive_ts))
	[ "$rpo" -le "$MAX_RPO_SECONDS" ] || die "newest nightly $archive_name is ${rpo}s old (RPO limit ${MAX_RPO_SECONDS}s)"
	[ "$(file_mode "$archive_path")" = "600" ] || die "$archive_name is not mode 0600"
	[ "$(file_uid "$archive_path")" = "$EXPECTED_ARCHIVE_OWNER" ] || die "$archive_name is not owned by uid $EXPECTED_ARCHIVE_OWNER"
	[ "$(head -c 7 "$archive_path")" = "HUBENC1" ] || die "$archive_name has no HUBENC1 header"
	local archive_size archive_sha archive_mtime
	archive_size="$(file_size "$archive_path")"; archive_sha="$(sha256_of "$archive_path")"; archive_mtime="$(file_mtime "$archive_path")"
	ok "archive $archive_name: ${archive_size} bytes, 0600, uid $EXPECTED_ARCHIVE_OWNER, HUBENC1, RPO ${rpo}s"
	ok "archive sha256 $archive_sha"

	# Create the drill state (local to this user; nothing in production changes).
	DRILL_ID="$(date -u -r "$t0" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -d "@$t0" +%Y%m%dT%H%M%SZ)-$(rand_hex 3)"
	mkdir -p "$DRILL_ROOT"; chmod 700 "$DRILL_ROOT"
	DIR="$DRILL_ROOT/$DRILL_ID"
	mkdir -m 700 "$DIR" "$DIR/logs" "$DIR/tmp" "$DIR/src"
	: >"$DIR/vars"
	for k in HUB_ROOT HUB_ENV_FILE BACKUP_DIR STATE_ROOT RELEASE_ID RELEASE_STATE EVIDENCE_DIR COMPOSE_PROJECT \
		RESTORE_DRILL_TARGET RESTORE_DRILL_TARGETS_FILE RESTORE_DRILL_TARGETS_JS FALLBACK_MANIFEST RELEASE_LABEL PRIOR_LABEL \
		DRILL_SOURCE_SHA EXPECTED_BFF_ID EXPECTED_STATIC_ID PRIOR_BFF_ID PRIOR_STATIC_ID PRIOR_SHA \
		EXPECTED_MIGRATION PROTOCOL_VERSION DRILL_EDGE_PORT DRILL_ORIGIN_PORT MW_DB_PORT MW_MAC_PORT \
		EDGE_IMAGE MAX_RPO_SECONDS MAX_RTO_SECONDS DRILL_SSH_TARGET MONITOR_METRICS_URL MONITOR_CMD \
		ROLLBACK_AUTH_PROVIDERS; do
		save_var "$k" "${!k}"
	done
	freeze_rollback_auth_override
	save_var DRILL_ID "$DRILL_ID"; save_var T0 "$t0"; save_var DRILL_OPERATOR "$DRILL_OPERATOR"
	save_var STARTED_AT "$(iso_ms "$t0")"; save_var ARCHIVE_CREATED_AT "$(iso_ms "$archive_ts")"
	save_var RECOVERY_DRIVER_IMAGE "$VERIFIED_DRIVER_IMAGE"; save_var RECOVERY_DRIVER_SHA "$VERIFIED_DRIVER_SHA"
	save_var TARGET_REGISTRY_SHA256 "$T_REGISTRY_SHA256"; save_var EXPECTED_LEDGER_SHA256 "$T_LEDGER"
	save_var PRIOR_TAG "$T_PRIOR_TAG"; save_var PRIOR_PIN_SOURCE "$prior_source"
	save_var PRIOR_KIND "$PRIOR_KIND"; save_var PRIOR_PROTOCOL_VERSION "$PRIOR_PROTOCOL_VERSION"
	save_var DRILL_RULES_POLICY "$DRILL_RULES_POLICY"; save_var PRIOR_RULES_POLICY "$PRIOR_RULES_POLICY"
	save_var DRILL_STASH_WITHDRAW "$DRILL_STASH_WITHDRAW"; save_var PRIOR_STASH_WITHDRAW "$PRIOR_STASH_WITHDRAW"
	save_var DRILL_DM_TYPED_ACTIONS "$DRILL_DM_TYPED_ACTIONS"; save_var PRIOR_DM_TYPED_ACTIONS "$PRIOR_DM_TYPED_ACTIONS"
	save_var PG_IMAGE "$pg_image"; save_var PG_VER "$pg_ver"
	save_var PROD_DB "$prod_db"; save_var PROD_NETWORK "$prod_net"
	save_var MIGRATE_IMAGE "${ids[0]}"; save_var GRANT_IMAGE "${ids[1]}"; save_var BFF_IMAGE "${ids[2]}"
	save_var STATIC_IMAGE "${ids[3]}"; save_var OPS_IMAGE "${ids[4]}"; save_var PRIOR_PRESENT "$prior_ok"
	save_var ARCHIVE_NAME "$archive_name"; save_var ARCHIVE_PATH "$archive_path"; save_var ARCHIVE_TS "$archive_ts"
	save_var ARCHIVE_SIZE "$archive_size"; save_var ARCHIVE_SHA "$archive_sha"; save_var ARCHIVE_MTIME "$archive_mtime"
	git -C "$HUB_ROOT" archive "$DRILL_SOURCE_SHA" deploy/hub/init-roles.sh deploy/hub/Caddyfile \
		server/test.Dockerfile test/e2e/hub/test-server.mjs | tar -x -C "$DIR/src"
	docker ps -a --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" -q \
		| xargs docker inspect --format '{{.Id}} {{.Name}} {{.RestartCount}} {{.State.Status}} {{.State.StartedAt}}' \
		| sort >"$DIR/prod-snapshot.txt"
	ok "production snapshot: $(wc -l <"$DIR/prod-snapshot.txt" | tr -d ' ') containers recorded (IDs + restart counts)"
	printf '%s\n' "$DRILL_ID" >"$DRILL_ROOT/current"
	mark preflight ok
	log "drill id $DRILL_ID (state: $DIR). Next: $0 import"
}

phase_import () {
	load_drill; refuse_if_schema_forwarded import; require_phase preflight ok
	[ -z "$(phase_status import)" ] || die "import already ran for drill $DRILL_ID; continue with validate or run cleanup"
	log "import: isolated network, empty PostgreSQL $PG_VER, validation restore WITHOUT the evidence URL"
	docker network create --internal --label "$LABEL" "$NET" >/dev/null
	ok "internal network $NET (no external route)"

	write_env "$SECRETS" \
		"OWNER_PW=$(rand_hex 24)" "RUNTIME_PW=$(rand_hex 24)" "BACKUP_PW=$(rand_hex 24)" "OPERATIONS_PW=$(rand_hex 24)" \
		"COOKIE_SECRET=$(rand_hex 32)" "CSRF_SECRET=$(rand_hex 32)" "INVITE_SECRET=$(rand_hex 32)" \
		"METRICS_TOKEN=$(rand_hex 32)" "TEST_AUTH_SECRET=$(rand_hex 32)"
	ok "drill-only credentials generated ($SECRETS, 0600)"

	start_pg "$DB_CT" "$PG_VOL"
	ok "empty PostgreSQL $DB_CT (1 CPU / 768 MiB) on $NET with D init-roles"
	stage_archive

	# Runbook drill env. Deliberately NO HUB_OPERATIONS_DATABASE_URL: this import must not write evidence.
	write_env "$DRILL_ENV" \
		"DATABASE_URL=postgresql://hub_owner:$(secret OWNER_PW)@$DB_CT:5432/hub" \
		"HUB_BACKUP_ENCRYPTION_KEY=$(env_get "$HUB_ENV_FILE" HUB_BACKUP_ENCRYPTION_KEY)"
	[ "$(file_mode "$DRILL_ENV")" = "600" ] || die "$DRILL_ENV is not 0600"
	! docker container inspect "$RUNNER_CT" >/dev/null 2>&1 || die "$RUNNER_CT already exists"
	docker create --name "$RUNNER_CT" --label "$LABEL" --network "$NET" \
		--cpus 0.5 --memory 512m --pull never \
		--env-file "$DRILL_ENV" --env HUB_RESTORE_CONFIRM=RESTORE \
		--mount "type=volume,src=$ARCHIVE_VOL,dst=/secure,readonly" \
		"$OPS_IMAGE" node server/scripts/restore-encrypted.mjs "/secure/$ARCHIVE_NAME" >/dev/null
	local t_start; t_start="$(now_epoch)"
	docker start --attach "$RUNNER_CT" >"$DIR/logs/import.log" 2>&1 || true
	local rc; rc="$(docker inspect --format '{{.State.ExitCode}}' "$RUNNER_CT")"
	save_var IMPORT_SECONDS "$(( $(now_epoch) - t_start ))"
	# pg_restore --single-transaction commits, then either an r11f-era importer's evidence recording refuses
	# (no URL) -> exit != 0, or a current archive-import-only importer reports completedDrill:false -> exit 0.
	if grep -q 'pg_restore exited' "$DIR/logs/import.log"; then die "pg_restore failed (see $DIR/logs/import.log)"; fi
	if grep -q 'HUB_OPERATIONS_DATABASE_URL is required' "$DIR/logs/import.log"; then
		[ "$rc" != "0" ] || die "runner exited 0 after an evidence refusal; stop and investigate"
		ok "runner exit $rc with the expected 'HUB_OPERATIONS_DATABASE_URL is required' after a committed restore"
	elif [ "$rc" = "0" ] && grep -q '"phase": "archive-import-only"' "$DIR/logs/import.log" \
		&& grep -q '"completedDrill": false' "$DIR/logs/import.log"; then
		ok "runner exit 0 with archive-import-only output (completedDrill: false; never credited as a drill)"
	else
		die "runner exited $rc without the expected post-restore output (see $DIR/logs/import.log)"
	fi
	[ "$(psql_db -c "SELECT to_regclass('hub.schema_migrations') IS NOT NULL")" = "t" ] \
		|| die "restored database has no migration ledger"
	ok "restored database has hub.schema_migrations (import judged by database checks, not exit code)"
	save_var RESTORE_COMPLETED_AT "$(iso_ms)"
	docker rm "$RUNNER_CT" >/dev/null
	mark import ok
	log "next: $0 validate"
}

phase_validate () {
	load_drill; refuse_if_schema_forwarded validate; require_phase import ok
	log "validate: archive, ledger, constraints, counts, invariants, released jobs, exact $RELEASE_LABEL readiness"
	verify_source_immutable
	verify_staged
	ok "archive $ARCHIVE_NAME sha256 $ARCHIVE_SHA, 0600, uid $EXPECTED_ARCHIVE_OWNER, HUBENC1"

	# Migration ledger: exactly 0001..EXPECTED_MIGRATION.
	local want got
	want="$(seq -f '%04g' 1 "$((10#$EXPECTED_MIGRATION))" | paste -sd, -)"
	got="$(psql_db -c "SELECT string_agg(version, ',' ORDER BY version) FROM hub.schema_migrations")"
	[ "$got" = "$want" ] || die "ledger is '$got', expected '$want'"
	ok "migration ledger 0001..$EXPECTED_MIGRATION"

	# Exact released migrate image: plan shows nothing pending; apply verifies checksums and applies nothing.
	local owner_url jobenv="$DIR/job.env"
	owner_url="postgresql://hub_owner:$(secret OWNER_PW)@$DB_CT:5432/hub"
	write_env "$jobenv" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false"
	local op
	for op in plan apply; do
		docker run --rm --label "$LABEL" --network "$NET" --cpus 0.5 --memory 512m --pull never \
			--env-file "$jobenv" "$MIGRATE_IMAGE" node server/scripts/migrate.mjs "$op" \
			>"$DIR/logs/migrate-$op.json" 2>"$DIR/logs/migrate-$op.err" \
			|| die "released migrate image '$op' failed (see $DIR/logs/migrate-$op.err)"
		[ "$(json_get "$DIR/logs/migrate-$op.json" pending)" = "[]" ] || die "migrate $op reports pending migrations"
	done
	[ "$(json_get "$DIR/logs/migrate-apply.json" appliedNow)" = "[]" ] || die "migrate apply applied something"
	ok "released migrate image: checksums verified, no pending migration, nothing applied"

	# Exact released grant-role image (restores are --no-privileges).
	write_env "$jobenv" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false" \
		"HUB_RUNTIME_DB_ROLE=hub_runtime" "HUB_RUNTIME_DB_PASSWORD=$(secret RUNTIME_PW)" \
		"HUB_BACKUP_DB_ROLE=hub_backup" "HUB_BACKUP_DB_PASSWORD=$(secret BACKUP_PW)" \
		"HUB_OPERATIONS_DB_ROLE=hub_operations" "HUB_OPERATIONS_DB_PASSWORD=$(secret OPERATIONS_PW)"
	docker run --rm --label "$LABEL" --network "$NET" --cpus 0.5 --memory 512m --pull never \
		--env-file "$jobenv" "$GRANT_IMAGE" node server/scripts/grant-roles.mjs \
		>"$DIR/logs/grant-roles.log" 2>&1 || die "released grant-roles image failed (see $DIR/logs/grant-roles.log)"
	ok "released grant-roles image completed"

	# Auth-provider rollback preflight (count only), before any drill test account exists.
	# Production's legacy HUB_ALLOWED_OAUTH_SUBJECTS is deliberately not passed; only the preflight-frozen override is.
	local providers="${ROLLBACK_AUTH_PROVIDERS:-$(prod_env HUB_AUTH_PROVIDERS github)}"
	local auth_override="$DIR/rollback-auth.env" allowlist_note="with no OAuth subject allowlist"
	write_env "$jobenv" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false" \
		"HUB_ROLLBACK_SUPPORTED_AUTH_PROVIDERS=$providers"
	if [ "${ROLLBACK_AUTH_ALLOWLIST_OVERRIDE:-false}" = true ]; then
		[ -f "$auth_override" ] || { wipe "$jobenv"; die "the ROLLBACK_AUTH_ALLOWED_SUBJECTS override frozen at preflight is missing"; }
		printf 'HUB_ALLOWED_OAUTH_SUBJECTS=%s\n' "$(env_get "$auth_override" HUB_ALLOWED_OAUTH_SUBJECTS)" >>"$jobenv"
		allowlist_note="with the operator's ROLLBACK_AUTH_ALLOWED_SUBJECTS override"
	fi
	wipe "$auth_override"
	local arc=0
	docker run --rm --label "$LABEL" --network "$NET" --cpus 0.5 --memory 512m --pull never \
		--env-file "$jobenv" "$BFF_IMAGE" node server/scripts/check-auth-provider-rollback.mjs \
		>"$DIR/logs/auth-rollback.json" 2>"$DIR/logs/auth-rollback.err" || arc=$?
	wipe "$jobenv"
	[ "$arc" = 0 ] || [ "$arc" = 2 ] || die "auth rollback preflight failed (see $DIR/logs/auth-rollback.err)"
	local blocked; blocked="$(json_get "$DIR/logs/auth-rollback.json" blockedAccounts)"
	save_var AUTH_ROLLBACK_BLOCKED "$blocked"
	if [ "$blocked" = "0" ]; then ok "auth rollback preflight to providers [$providers] $allowlist_note: 0 blocked accounts"
	else warn "auth rollback preflight: $blocked accounts would be blocked by a rollback to [$providers] $allowlist_note (recorded)"; fi

	# Constraints and aggregate counts only (no row contents leave the database).
	local unvalidated
	unvalidated="$(psql_db -c "SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'hub' AND NOT c.convalidated")"
	[ "$unvalidated" = "0" ] || die "$unvalidated hub constraints are NOT VALID"
	psql_db -F ' ' -c "SELECT contype, count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'hub' GROUP BY 1 ORDER BY 1" >"$DIR/constraints.txt"
	grep -q '^f ' "$DIR/constraints.txt" || die "no foreign-key constraints in schema hub"
	ok "all hub constraints validated ($(tr '\n' ' ' <"$DIR/constraints.txt"| sed 's/ $//'); c=check f=fk p=pk t=trigger u=unique)"
	psql_db -F ' ' -c "SELECT table_name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM hub.%I', table_name), false, true, '')))[1]::text::bigint FROM information_schema.tables WHERE table_schema = 'hub' AND table_type = 'BASE TABLE' ORDER BY 1" >"$DIR/counts.txt"
	ok "row counts per table (aggregate only):"
	sed 's/^/         /' "$DIR/counts.txt"
	local t
	for t in accounts account_entitlements campaigns characters; do
		grep -q "^$t " "$DIR/counts.txt" || die "table hub.$t missing from the restored schema"
	done

	local operators
	operators="$(psql_db -c "SELECT count(DISTINCT e.account_id) FROM hub.account_entitlements e JOIN hub.accounts a ON a.id = e.account_id WHERE e.entitlement_name = 'platform:operate' AND e.revoked_at IS NULL AND a.status = 'active'")"
	[ "$operators" -ge 1 ] || die "no active platform operator in the restored database"
	ok "$operators active platform operator(s)"
	local bad_source missing
	bad_source="$(psql_db -c "SELECT count(*) FROM hub.account_entitlements WHERE source = 'campaign_owner_backfill' AND entitlement_name <> 'campaign:create'")"
	[ "$bad_source" = "0" ] || die "0009 invariant: $bad_source backfill rows are not campaign:create"
	missing="$(psql_db -c "SELECT count(DISTINCT c.owner_account_id) FROM hub.campaigns c JOIN hub.accounts a ON a.id = c.owner_account_id WHERE a.status <> 'deleted' AND c.status IN ('active', 'archived', 'deleting') AND NOT EXISTS (SELECT 1 FROM hub.account_entitlements e WHERE e.account_id = c.owner_account_id AND e.entitlement_name = 'campaign:create')")"
	if [ "$missing" != "0" ]; then
		[ "$(prod_env HUB_ACCOUNT_ENTITLEMENTS_ENABLED false)" = "true" ] \
			&& die "0009 invariant: $missing non-deleted campaign owners lack campaign:create"
		warn "0009: $missing non-deleted campaign owners lack campaign:create (entitlements not enforced)"
	fi
	ok "0009 creator-backfill invariants hold (backfill rows are campaign:create; owners without one: $missing)"
	save_var COUNT_OPERATORS "$operators"; save_var COUNT_OWNERS_MISSING_CREATE "$missing"

	# Exact target production BFF + static behind a loopback-only edge, as hub_runtime, test auth off.
	start_static "$STATIC_IMAGE"
	start_edge; save_var EDGE_IP "$EDGE_IP"
	write_bff_env "$DIR/bff.env" "$(prod_env HUB_INVITE_ACCOUNT_ADMISSION_ENABLED false)" "${DRILL_RULES_POLICY:-}" \
		"${DRILL_STASH_WITHDRAW:-}" "${DRILL_DM_TYPED_ACTIONS:-}"
	start_bff "$BFF_IMAGE" "$DIR/bff.env"
	wait_ready "exact $RELEASE_LABEL BFF"
	[ "$(docker inspect --format '{{.Image}}' "$BFF_CT")" = "$BFF_IMAGE" ] || die "drill BFF is not the exact $RELEASE_LABEL image"
	local runtime_conns
	runtime_conns="$(psql_db -c "SELECT count(*) FROM pg_stat_activity WHERE usename = 'hub_runtime' AND datname = 'hub'")"
	[ "$runtime_conns" -ge 1 ] || die "BFF is ready but has no hub_runtime connection"
	ok "BFF connected as hub_runtime ($runtime_conns connection(s))"
	assert_test_auth_off
	assert_rules_policy "exact $RELEASE_LABEL BFF" "$DRILL_RULES_POLICY"
	assert_stash_withdraw "exact $RELEASE_LABEL BFF" "$DRILL_STASH_WITHDRAW" "$DRILL_RULES_POLICY"
	assert_dm_typed_actions "exact $RELEASE_LABEL BFF" "$DRILL_DM_TYPED_ACTIONS"
	assert_static
	save_var EDGE_IMAGE_ID "$(image_id "$EDGE_IMAGE")"
	mark validate ok
	log "next: $0 baseline-before"
}

phase_harness () {
	load_drill; require_phase validate ok; require_phase baseline-before ok
	refuse_if_schema_forwarded harness
	[ -z "$(phase_status harness)" ] || die "harness already ran for drill $DRILL_ID"
	log "harness: server/test.Dockerfile on the exact $RELEASE_LABEL BFF image, loopback-only edge"
	local ctx="$DIR/tmp/testbuild" base_tag="hub-restore-bffbase:$DRILL_ID"
	rm -rf "$ctx"; mkdir -p "$ctx/server" "$ctx/test/e2e/hub"
	cp "$DIR/src/server/test.Dockerfile" "$ctx/server/test.Dockerfile"
	cp "$DIR/src/test/e2e/hub/test-server.mjs" "$ctx/test/e2e/hub/test-server.mjs"
	docker tag "$BFF_IMAGE" "$base_tag"
	docker build -q --label "$LABEL" --build-arg "HUB_TEST_BASE_IMAGE=$base_tag" \
		-f "$ctx/server/test.Dockerfile" -t "$TEST_IMAGE" "$ctx" >"$DIR/logs/testbff-build.log" 2>&1 \
		|| die "test image build failed (see $DIR/logs/testbff-build.log)"
	untag_base
	rm -rf "$ctx"
	# The test image must be the exact target BFF plus the test-server layer.
	python3 - "$(docker image inspect --format '{{json .RootFS.Layers}}' "$BFF_IMAGE")" \
		"$(docker image inspect --format '{{json .RootFS.Layers}}' "$TEST_IMAGE")" <<'PY' || die "test image is not built on the exact $RELEASE_LABEL BFF layers"
import json, sys
base, test = json.loads(sys.argv[1]), json.loads(sys.argv[2])
sys.exit(0 if test[:len(base)] == base and len(test) > len(base) else 1)
PY
	ok "test image $TEST_IMAGE = exact $RELEASE_LABEL BFF layers + test-server.mjs"
	# Built from the target's own test.Dockerfile/test-server.mjs (git archive of $DRILL_SOURCE_SHA) on its BFF.
	local test_rev; test_rev="$(image_rev "$TEST_IMAGE")"
	[ "$test_rev" = "$DRILL_SOURCE_SHA" ] || die "test image revision label '$test_rev' != $DRILL_SOURCE_SHA"
	save_var TEST_IMAGE_ID "$(image_id "$TEST_IMAGE")"; save_var TEST_IMAGE_SOURCE_SHA "$test_rev"

	write_env "$DIR/testbff.env" \
		"HUB_TEST_AUTH_ENABLED=true" "HUB_APP_ORIGIN=$ORIGIN" "HUB_HOST=0.0.0.0" "HUB_PORT=5052" \
		"HUB_COOKIE_SECRET=$(secret COOKIE_SECRET)" "HUB_CSRF_SECRET=$(secret CSRF_SECRET)" \
		"HUB_TEST_AUTH_SECRET=$(secret TEST_AUTH_SECRET)" "HUB_INVITE_TOKEN_SECRET=$(secret INVITE_SECRET)" \
		"HUB_METRICS_TOKEN=$(secret METRICS_TOKEN)" "HUB_LOG_LEVEL=info" \
		"DATABASE_URL=postgresql://hub_runtime:$(secret RUNTIME_PW)@$DB_CT:5432/hub" \
		"HUB_DATABASE_SSL=false" "HUB_TRUST_PROXY=$EDGE_IP" "HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS=*"
	save_var FIXTURE_STARTED_AT "$(iso_ms)"
	start_bff "$TEST_IMAGE" "$DIR/testbff.env"
	wait_ready "test BFF"
	printf 'x-hub-test-auth: %s\n' "$(secret TEST_AUTH_SECRET)" >"$DIR/test-auth.header"
	secret TEST_AUTH_SECRET >"$DIR/test-auth.secret"
	chmod 600 "$DIR/test-auth.header" "$DIR/test-auth.secret"
	mint_session "$DIR/jar-probe" "drill-probe-$DRILL_ID" "Drill Probe"
	ok "test authentication works on the test image only"
	wipe "$DIR/jar-probe" "$DIR/jar-probe.csrf"
	mark harness ok
	cat <<EOF

Next, on the operator's Mac (never on Oracle), from a CLEAN checkout of $DRILL_SOURCE_SHA:
  1) once:      npm ci && npx playwright install chromium
  2) terminal A: ssh -N -L $DRILL_ORIGIN_PORT:127.0.0.1:$DRILL_EDGE_PORT $DRILL_SSH_TARGET
  3) terminal B: export HUB_TEST_AUTH_SECRET="\$(ssh $DRILL_SSH_TARGET cat $DIR/test-auth.secret)"
                HUB_E2E_ORIGIN=$ORIGIN npx playwright test --config playwright.hub.config.ts \\
                  test/e2e/hub/private-v1.spec.ts \\
                  test/e2e/hub/private-v1-character-campaigns.spec.ts \\
                  test/e2e/hub/character-sheet-party-inventory.spec.ts
                unset HUB_TEST_AUTH_SECRET
  4) on Oracle: $0 playwright-passed     (or: $0 playwright-failed)
Mac port $DRILL_ORIGIN_PORT must be free: the app origin is $ORIGIN.
EOF
}

untag_base () {
	local base_tag="hub-restore-bffbase:$DRILL_ID" tags
	docker image inspect "$base_tag" >/dev/null 2>&1 || return 0
	tags="$(docker image inspect --format '{{len .RepoTags}}' "$base_tag")"
	if [ "$tags" -gt 1 ]; then docker rmi "$base_tag" >/dev/null
	else warn "left temporary tag $base_tag on the released BFF image (its only tag; removing it could delete the image)"; fi
}

phase_playwright () {
	load_drill; require_phase harness ok
	mark playwright "$1"
	if [ "$1" != passed ]; then
		record_safe_failure workflows WORKFLOW_FAILED
		die "Playwright failed: the drill has failed. Run '$0 cleanup' to finish and record the failure locally."
	fi
	save_var PLAYWRIGHT_PASSED_AT "$(iso_ms)"
	log "next: $0 rollback"
}

json_id () { python3 -c 'import json,sys
d=json.load(open(sys.argv[1]))
for p in sys.argv[2:]:
	v=d
	for k in p.split("."):
		v = v.get(k) if isinstance(v, dict) else None
	if isinstance(v, str) and v:
		print(v); sys.exit(0)
sys.exit(1)' "$@"; }

phase_rollback () {
	load_drill; refuse_if_schema_forwarded rollback; require_phase playwright passed; require_protocol7_for_forwarded_schema rollback
	log "rollback rehearsal: preserved $PRIOR_LABEL application against the restored $EXPECTED_MIGRATION schema, then back to $RELEASE_LABEL"
	if [ -z "$PRIOR_BFF_ID" ] || [ -z "$PRIOR_STATIC_ID" ]; then
		mark rollback unknown-prior-images
		die "the exact $PRIOR_LABEL BFF/static image IDs are unknown (no reviewed registry pin and no release.sh preserved-image record for $PRIOR_SHA). Do not substitute: report this to the coordinator."
	fi
	if [ "$(image_id "$PRIOR_BFF_ID")" != "$PRIOR_BFF_ID" ] || [ "$(image_id "$PRIOR_STATIC_ID")" != "$PRIOR_STATIC_ID" ]; then
		mark rollback missing-prior-images
		die "preserved $PRIOR_LABEL images are not on this host (BFF $PRIOR_BFF_ID, static $PRIOR_STATIC_ID). Do not substitute: report this to the coordinator."
	fi
	case "${PRIOR_RULES_POLICY:-}" in
		true|false) ;;
		*) mark rollback unknown-prior-rules-policy
			die "preflight could not determine how production runs $PRIOR_LABEL's HUB_CAMPAIGN_RULES_POLICY_ENABLED (its compose.hub.yml was unreadable). Do not guess: report this to the coordinator." ;;
	esac
	case "${PRIOR_STASH_WITHDRAW:-}" in
		true|false) ;;
		*) mark rollback unknown-prior-stash-withdraw
			die "preflight could not determine how production runs $PRIOR_LABEL's HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED (its compose.hub.yml was unreadable). Do not guess: report this to the coordinator." ;;
	esac
	case "${PRIOR_DM_TYPED_ACTIONS:-}" in
		true|false) ;;
		*) mark rollback unknown-prior-dm-typed-actions
			die "preflight could not determine how production runs $PRIOR_LABEL's HUB_DM_TYPED_ACTIONS_ENABLED (its compose.hub.yml was unreadable). Do not guess: report this to the coordinator." ;;
	esac
	if [ "${PRIOR_KIND:-}" = qualified-fallback ] && [ "$PRIOR_DM_TYPED_ACTIONS" != false ]; then
		mark rollback unknown-prior-dm-typed-actions
		die "qualified fallback $PRIOR_LABEL was never qualified with DM typed actions, but the drill recorded HUB_DM_TYPED_ACTIONS_ENABLED=$PRIOR_DM_TYPED_ACTIONS for it. Do not guess: start a new drill from preflight."
	fi
	[ "$(docker inspect --format '{{.Image}}' "$BFF_CT")" = "$(image_id "$TEST_IMAGE")" ] || die "the test BFF from 'harness' is not running"

	# Probe data written through the test harness, readable afterwards with the same signed sessions.
	mint_session "$DIR/jar-a" "drill-owner-$DRILL_ID" "Drill Owner"
	mint_session "$DIR/jar-b" "drill-other-$DRILL_ID" "Drill Other"
	local out="$DIR/tmp/write.json" code
	code="$(api POST /api/campaigns "$DIR/jar-a" "$out" "{\"name\":\"Restore drill $DRILL_ID\"}")"
	expect "create probe campaign" "$code" 201
	PROBE_CAMPAIGN="$(json_id "$out" campaign.id id)" || die "could not read the probe campaign id"
	code="$(api POST /api/characters "$DIR/jar-a" "$out" \
		"{\"clientImportId\":\"drill-$DRILL_ID\",\"schemaVersion\":1,\"campaignId\":\"$PROBE_CAMPAIGN\",\"data\":{\"name\":\"Drill Probe\"}}")"
	expect "create probe character" "$code" 201
	PROBE_CHARACTER="$(json_id "$out" projection.id character.id id)" || die "could not read the probe character id"
	wipe "$out"
	save_var PROBE_CAMPAIGN "$PROBE_CAMPAIGN"; save_var PROBE_CHARACTER "$PROBE_CHARACTER"
	probe_reads "$RELEASE_LABEL test harness"
	# Last fixture write/read through the test harness: the workflows are complete. Then stop the test BFF
	# explicitly (the test-auth image never serves again) before any other application starts.
	save_var WORKFLOWS_COMPLETED_AT "$(iso_ms)"
	docker rm -f "$BFF_CT" >/dev/null
	! docker container inspect "$BFF_CT" >/dev/null 2>&1 || die "the test BFF $BFF_CT is still present"
	save_var TEST_SERVICES_STOPPED_AT "$(iso_ms)"; save_var TEST_SERVICES_STOPPED true
	ok "test BFF $BFF_CT stopped and removed"

	# Previous release: admission forced off (rollback.md), the rules-policy switch as its own Compose file runs it
	# (the .env.hub value for r14 and later, so r15; off for r13 and older), the self-service stash withdraw switch
	# likewise (the .env.hub value for r16 and later; off for r15.2 and older), same drill secrets, same restored DB.
	# DM typed actions likewise (on only for a release whose Compose file interpolates them, r19 and later).
	# A qualified-fallback leg (C) starts as release.sh recovers to it: switches from C's own contract (preflight)
	# and DM typed actions pinned off (C was never qualified with them), whatever .env.hub says.
	write_bff_env "$DIR/bff-prior.env" false "$PRIOR_RULES_POLICY" "$PRIOR_STASH_WITHDRAW" "$PRIOR_DM_TYPED_ACTIONS"
	start_static "$PRIOR_STATIC_ID"
	start_bff "$PRIOR_BFF_ID" "$DIR/bff-prior.env"
	wait_ready "prior $PRIOR_LABEL BFF"
	[ "$(docker inspect --format '{{.Image}}' "$BFF_CT")" = "$PRIOR_BFF_ID" ] || die "drill BFF is not the exact $PRIOR_LABEL image"
	[ "$(docker inspect --format '{{.Image}}' "$STATIC_CT")" = "$PRIOR_STATIC_ID" ] || die "drill static is not the exact $PRIOR_LABEL image"
	assert_test_auth_off
	assert_rules_policy "prior $PRIOR_LABEL BFF" "$PRIOR_RULES_POLICY"
	assert_stash_withdraw "prior $PRIOR_LABEL BFF" "$PRIOR_STASH_WITHDRAW" "$PRIOR_RULES_POLICY"
	assert_dm_typed_actions "prior $PRIOR_LABEL BFF" "$PRIOR_DM_TYPED_ACTIONS"
	assert_static
	probe_reads "$PRIOR_LABEL"
	local ledger; ledger="$(psql_db -c "SELECT max(version) FROM hub.schema_migrations")"
	[ "$ledger" = "$EXPECTED_MIGRATION" ] || die "ledger moved to $ledger under $PRIOR_LABEL"
	ok "$PRIOR_LABEL left the schema at $EXPECTED_MIGRATION"

	# Back to the exact current release.
	start_static "$STATIC_IMAGE"
	start_bff "$BFF_IMAGE" "$DIR/bff.env"
	wait_ready "exact $RELEASE_LABEL BFF (return)"
	[ "$(docker inspect --format '{{.Image}}' "$BFF_CT")" = "$BFF_IMAGE" ] || die "drill BFF is not the exact $RELEASE_LABEL image"
	[ "$(docker inspect --format '{{.Image}}' "$STATIC_CT")" = "$STATIC_IMAGE" ] || die "drill static is not the exact $RELEASE_LABEL image"
	assert_test_auth_off
	assert_rules_policy "exact $RELEASE_LABEL BFF (return)" "$DRILL_RULES_POLICY"
	assert_stash_withdraw "exact $RELEASE_LABEL BFF (return)" "$DRILL_STASH_WITHDRAW" "$DRILL_RULES_POLICY"
	assert_dm_typed_actions "exact $RELEASE_LABEL BFF (return)" "$DRILL_DM_TYPED_ACTIONS"
	assert_static
	probe_reads "$RELEASE_LABEL"
	save_var EXACT_RELEASE_RETURNED_AT "$(iso_ms)"
	wipe "$DIR/jar-a" "$DIR/jar-a.csrf" "$DIR/jar-b" "$DIR/jar-b.csrf" "$DIR/bff-prior.env"
	mark rollback ok
	if [ "$EXPECTED_MIGRATION" = "0009" ]; then log "next: $0 baseline-after   (then optionally the 0010-0014 measurement: $0 mw-expose)"
	else log "next: $0 baseline-after"; fi
}

# ------------------------------------------------------------------------------------ baselines
# restore-drill-baseline.mjs in the verified recovery driver against the isolated drill database only, as the
# read-only hub_backup role: validate granted it SELECT on every hub table (database-roles.js), and pg_catalog
# is readable by every role, so neither the owner nor the read/write runtime role is needed. The URL exists
# only in a 0600 env file under $DIR that is wiped on every exit path and is never printed.
# phase_baseline before|after
phase_baseline () {
	local which="$1" phase="baseline-$1"
	load_drill; refuse_if_schema_forwarded "$phase"
	[ -z "$(phase_status "$phase")" ] || die "$phase already ran for drill $DRILL_ID (a snapshot is taken once)"
	if [ "$which" = before ]; then
		require_phase validate ok
		[ -z "$(phase_status harness)" ] || die "the test harness already started: a pre-fixture baseline is no longer possible"
	else
		require_phase rollback ok
		[ -z "$(phase_status mw-expose)" ] || die "the migration-window proof already replaced the exact $RELEASE_LABEL application"
		[ -z "$(phase_status cleanup)" ] || die "cleanup already ran; the drill database is gone"
	fi
	require_driver
	docker container inspect "$DB_CT" >/dev/null 2>&1 || die "drill database $DB_CT is not present"
	local envf="$DIR/baseline.env" out="$DIR/$phase.json" logf="$DIR/logs/$phase.log"
	[ ! -e "$out" ] || die "$out already exists"
	mkdir -p "$DIR/logs"
	trap 'wipe "$DIR/baseline.env"' EXIT
	write_env "$envf" "DATABASE_URL=postgresql://hub_backup:$(secret BACKUP_PW)@$DB_CT:5432/hub?sslmode=disable"
	local rc=0
	docker run --rm --label "$LABEL" --network "$NET" --read-only --cpus 0.5 --memory 512m --pull never \
		--env-file "$envf" "$RECOVERY_DRIVER_IMAGE" \
		node server/scripts/restore-drill-baseline.mjs "$which" --target "$RESTORE_DRILL_TARGET" >"$out" 2>"$logf" || rc=$?
	wipe "$envf"; trap - EXIT
	chmod 600 "$out" "$logf"
	if [ "$rc" = 0 ] && python3 - "$out" "$which" "$RESTORE_DRILL_TARGET" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
ok = s.get("status") == "ready" and s.get("phase") == sys.argv[2] and s.get("releaseTag") == sys.argv[3] \
	and s.get("unvalidatedConstraintCount") == 0 and s.get("fixtureCollisionChecked") is (sys.argv[2] == "before") \
	and (s.get("fixtureCollision") is False if sys.argv[2] == "before" else isinstance(s.get("fixtureCollision"), bool))
sys.exit(0 if ok else 1)
PY
	then
		mark "$phase" ok
		ok "$phase snapshot $out (0600) captured $(json_get "$out" capturedAt), sha256 $(sha256_of "$out")"
		if [ "$which" = before ]; then log "next: $0 harness"
		elif [ "$EXPECTED_MIGRATION" = "0014" ] && [ "$PROTOCOL_VERSION" = "6" ]; then
			log "next: $0 cleanup   (or first, for DRILL-REPIN only, the optional forward-copy leg: $0 fwd-migrate --r18-tag <tag>, then $0 fwd-prove)"
		else log "next: $0 cleanup"; fi
		return
	fi
	local code=OTHER_SAFE_FAILURE
	# Only the pre-fixture snapshot proves fixed-fixture absence; after rollback the drill's own fixtures exist.
	if grep -q 'collides with fixed' "$logf" \
		|| { [ "$which" = before ] && grep -q '"fixtureCollision":true' "$out"; }; then code=FIXTURE_COLLISION
	elif grep -Eq 'is not exactly at|migration filenames/checksums' "$logf"; then code=MIGRATION_LEDGER_MISMATCH
	elif grep -q 'unvalidated constraints' "$logf"; then code=CONSTRAINT_VALIDATION_FAILED
	fi
	record_safe_failure baseline "$code"
	mark "$phase" failed
	die "$phase is not ready ($code; private log $logf). STOP: do not continue the drill; run '$0 cleanup'."
}

# ------------------------------------------------------------------------- safe failures (operator)
phase_safe_failure () {
	[ "$#" = 2 ] || die "usage: $0 safe-failure <phase> <code>"
	load_drill
	[ -z "$(phase_status finalize)" ] || die "drill $DRILL_ID is already finalized"
	record_safe_failure "$1" "$2"
}

# ------------------------------------------------- optional 0010-0014 migration-window proof (0009 archive)
phase_mw_expose () {
	require_mw_archive mw-expose
	load_drill; refuse_if_schema_forwarded mw-expose; require_phase rollback ok; require_phase baseline-after ok
	[ -z "$(phase_status mw-expose)" ] || die "mw-expose already ran"
	[ -z "$(phase_status cleanup)" ] || die "cleanup already ran; the validation copy is gone"
	log "mw-expose: stop the drill application, expose the 0009 validation copy on 127.0.0.1:$MW_DB_PORT only"
	docker rm -f "$BFF_CT" "$STATIC_CT" "$EDGE_CT" >/dev/null 2>&1 || true
	docker network rm "$EDGE_NET" >/dev/null 2>&1 || true
	ok "drill BFF, static and edge removed (the tool refuses while other clients are connected)"
	[ "$(psql_db -c "SELECT max(version) FROM hub.schema_migrations")" = "$EXPECTED_MIGRATION" ] \
		|| die "validation copy is not at $EXPECTED_MIGRATION"
	local role pw
	for role in hub_runtime hub_backup hub_operations; do
		if [ "$(psql_db -c "SELECT count(*) FROM pg_roles WHERE rolname = '$role'")" = "0" ]; then
			case "$role" in hub_runtime) pw="$(secret RUNTIME_PW)" ;; hub_backup) pw="$(secret BACKUP_PW)" ;; *) pw="$(secret OPERATIONS_PW)" ;; esac
			printf "CREATE ROLE %s LOGIN PASSWORD '%s';\n" "$role" "$pw" | psql_db -q >/dev/null
			warn "created missing role $role on the validation copy"
		fi
	done
	ok "validation copy at $EXPECTED_MIGRATION with roles hub_runtime, hub_backup, hub_operations"

	# Recreate the DB container (same name + data volume) with a loopback-only publish on a drill bridge.
	docker stop -t 30 "$DB_CT" >/dev/null && docker rm "$DB_CT" >/dev/null
	docker network create --label "$LABEL" "$MW_NET" >/dev/null
	local envf="$DIR/pg.env"
	write_env "$envf" "POSTGRES_USER=hub_owner" "POSTGRES_DB=hub" "POSTGRES_PASSWORD=$(secret OWNER_PW)"
	docker create --name "$DB_CT" --label "$LABEL" --network "$MW_NET" -p "127.0.0.1:$MW_DB_PORT:5432" \
		--cpus 1 --memory 768m --pull never --env-file "$envf" \
		--mount "type=volume,src=$PG_VOL,dst=/var/lib/postgresql/data" "$PG_IMAGE" >/dev/null
	wipe "$envf"
	docker network connect "$NET" "$DB_CT"
	docker start "$DB_CT" >/dev/null
	wait_pg "$DB_CT"
	local binding; binding="$(docker port "$DB_CT" 5432/tcp)"
	[ "$binding" = "127.0.0.1:$MW_DB_PORT" ] || { docker rm -f "$DB_CT" >/dev/null; die "DB publish was '$binding'; removed"; }
	local others
	others="$(psql_db -c "SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()")"
	[ "$others" = "0" ] || die "$others other client backends are connected"
	ok "validation copy published on 127.0.0.1:$MW_DB_PORT only; no other client backends"
	write_env "$DIR/mw.env" "HUB_DATABASE_SSL=false" \
		"HUB_MIGRATION_WINDOW_DATABASE_URL=postgresql://hub_owner:$(secret OWNER_PW)@127.0.0.1:$MW_MAC_PORT/hub"
	mark mw-expose ok
	cat <<EOF

On the operator's Mac, from a CLEAN reviewed checkout that contains hub:migration-window:measure
(6cf4d902f0c9cdd73c18ab50a7d750b73cc38ec5 or a descendant; after npm ci):
  terminal A: ssh -N -L $MW_MAC_PORT:127.0.0.1:$MW_DB_PORT $DRILL_SSH_TARGET
  terminal B: umask 077
              ssh $DRILL_SSH_TARGET cat $DIR/mw.env > ~/hub-mw-$DRILL_ID.env
              set -a; . ~/hub-mw-$DRILL_ID.env; set +a
              npm run hub:migration-window:measure -- --isolated-copy --label oracle-restored \\
                --output ~/hub-mw-oracle-restored-$DRILL_ID.json --hardware-factor 1
              rm -f ~/hub-mw-$DRILL_ID.env; unset HUB_MIGRATION_WINDOW_DATABASE_URL HUB_DATABASE_SSL
Then on Oracle: $0 mw-close passed    (or: $0 mw-close failed)
The tool migrates this disposable copy to 0014; 'cleanup' removes it.
EOF
}

phase_mw_close () {
	require_mw_archive mw-close
	load_drill; require_phase mw-expose ok
	case "${1:-}" in passed | failed) ;; *) die "usage: $0 mw-close passed|failed" ;; esac
	docker rm -f "$DB_CT" >/dev/null 2>&1 || true
	docker network rm "$MW_NET" >/dev/null 2>&1 || true
	wipe "$DIR/mw.env"
	docker network inspect "$MW_NET" >/dev/null 2>&1 && die "could not remove $MW_NET"
	if (exec 3<>"/dev/tcp/127.0.0.1/$MW_DB_PORT") 2>/dev/null; then die "127.0.0.1:$MW_DB_PORT is still open"; fi
	ok "measured copy, its loopback publish and $MW_NET removed"
	mark mw-close "$1"
	[ "$1" = passed ] || warn "0014 measurement failed; this does not change the restore drill result (reported separately)"
	log "next: $0 cleanup"
}

# ---------------------------------------------------------- DRILL-REPIN forward-copy leg (r18)
# Pre-deploy, on the credited drill of the deployed protocol-6 0014 target, after its own legs (baseline-after)
# and before cleanup: forward the disposable copy to 0016 with a source-identical rebuild of the r18 migrate
# image, then prove the protocol-7 qualified fallback C against it. A separate leg with its own private evidence
# (fwd-copy-evidence.json); the credited drill's phases, vars, baselines and evidence are not changed.
phase_fwd_migrate () {
	if [ "$#" -ne 2 ] || [ "$1" != --r18-tag ] || [ -z "$2" ]; then
		die "usage: $0 fwd-migrate --r18-tag <annotated hub-* tag>"
	fi
	local tag="$2"
	need git; need python3; need docker
	load_drill; refuse_if_schema_forwarded fwd-migrate
	[ "${EXPECTED_MIGRATION:-}" = 0014 ] && [ "${PROTOCOL_VERSION:-}" = 6 ] \
		|| die "fwd-migrate runs only on a protocol-6 0014 drill copy (this drill: protocol ${PROTOCOL_VERSION:-?}, migration ${EXPECTED_MIGRATION:-?})"
	local default_target
	default_target="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["defaultTarget"])' "$RESTORE_DRILL_TARGETS_FILE")" \
		|| die "cannot read defaultTarget from $RESTORE_DRILL_TARGETS_FILE"
	[ "$RESTORE_DRILL_TARGET" = "$default_target" ] \
		|| die "fwd-migrate runs only on the credited drill of the registry defaultTarget ($default_target), not $RESTORE_DRILL_TARGET"
	require_phase baseline-after ok
	[ -z "$(phase_status cleanup)" ] || die "this drill is already cleaned up; start a new credited drill"
	[ -z "$(phase_status mw-expose)" ] || die "the 0010-0014 measurement leg already used this copy; start a new credited drill"
	[ -z "$(phase_status fwd-migrate)" ] || die "fwd-migrate already ran on this drill ($(phase_status fwd-migrate)); run '$0 cleanup'"
	docker container inspect "$DB_CT" >/dev/null 2>&1 || die "the drill database $DB_CT is not present"
	log "fwd-migrate: forward the disposable $RESTORE_DRILL_TARGET copy from 0014 to 0016 with the r18 tag $tag"

	# Read-only checks first: a refusal here leaves the drill unchanged and may be retried.
	read_fallback_manifest 0016
	fallback_switches
	resolve_r18_tag "$tag" "$FB_SHA"
	check_r18_migration_set "$FWD_PEELED_SHA"
	ok "r18 tag $FWD_TAG (tag object $FWD_TAG_OBJECT) peels to $FWD_PEELED_SHA, descends from fallback $FB_TAG ($FB_SHA), migrations exactly 0001-0016"
	fwd_build_migrate_image
	FWD_LEDGER_0016="$(ledger_0016_constant)" || die "cannot read SOURCE_0016_MIGRATION_LEDGER_SHA256"
	FWD_LEDGER_BEFORE="$(db_ledger_sha)" || die "cannot read the drill copy's migration ledger"
	[ "$FWD_LEDGER_BEFORE" = "$EXPECTED_LEDGER_SHA256" ] \
		|| die "the drill copy's ledger $FWD_LEDGER_BEFORE is not the credited 0014 ledger $EXPECTED_LEDGER_SHA256"
	local ops_query="SELECT coalesce(string_agg(version || ':' || n, ',' ORDER BY version), '') FROM (SELECT version, count(*) AS n FROM hub.semantic_operations GROUP BY version) AS s"
	local ops_before ops_after
	ops_before="$(psql_db -c "$ops_query")" || die "cannot count semantic operations"
	local running_bff
	running_bff="$(docker inspect --format '{{.Image}}' "$BFF_CT" 2>/dev/null || true)"
	[ -z "$running_bff" ] || [ "$running_bff" = "$BFF_IMAGE" ] \
		|| die "drill BFF $BFF_CT runs $running_bff, not the exact $RELEASE_LABEL image rollback returned to; this drill's state is unknown"

	# From here a failure is recorded (fwd-migrate failed + failed forward-copy evidence); only cleanup remains.
	trap '[ "${FWD_DONE:-}" = yes ] || { mark fwd-migrate failed; ( write_fwd_evidence failed fwd-migrate ) || true; }' EXIT
	docker rm -f "$BFF_CT" "$STATIC_CT" "$EDGE_CT" >/dev/null 2>&1 || true
	docker network rm "$EDGE_NET" >/dev/null 2>&1 || true
	assert_no_protocol6_running
	: >"$DIR/schema-forwarded"
	chmod 600 "$DIR/schema-forwarded"
	FWD_SCHEMA_FORWARDED_AT="$(iso_ms)"; save_var FWD_SCHEMA_FORWARDED_AT "$FWD_SCHEMA_FORWARDED_AT"
	ok "schema-forwarded marker written: no protocol-6 image starts against this copy again"

	local owner_url jobenv="$DIR/fwd-job.env" op
	owner_url="postgresql://hub_owner:$(secret OWNER_PW)@$DB_CT:5432/hub"
	write_env "$jobenv" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false"
	for op in plan apply; do
		docker run --rm --label "$LABEL" --network "$NET" --cpus 0.5 --memory 512m --pull never \
			--env-file "$jobenv" "$FWD_IMAGE" node server/scripts/migrate.mjs "$op" \
			>"$DIR/logs/fwd-migrate-$op.json" 2>"$DIR/logs/fwd-migrate-$op.err" \
			|| { wipe "$jobenv"; die "r18 migrate '$op' failed (see $DIR/logs/fwd-migrate-$op.err)"; }
		if [ "$op" = plan ]; then fwd_check_versions "$DIR/logs/fwd-migrate-plan.json" pending 0015,0016; fi
	done
	fwd_check_versions "$DIR/logs/fwd-migrate-apply.json" appliedNow 0015,0016
	ok "r18 migrate: planned and applied exactly 0015,0016"
	write_env "$jobenv" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false" \
		"HUB_RUNTIME_DB_ROLE=hub_runtime" "HUB_RUNTIME_DB_PASSWORD=$(secret RUNTIME_PW)" \
		"HUB_BACKUP_DB_ROLE=hub_backup" "HUB_BACKUP_DB_PASSWORD=$(secret BACKUP_PW)" \
		"HUB_OPERATIONS_DB_ROLE=hub_operations" "HUB_OPERATIONS_DB_PASSWORD=$(secret OPERATIONS_PW)"
	docker run --rm --label "$LABEL" --network "$NET" --cpus 0.5 --memory 512m --pull never \
		--env-file "$jobenv" "$FWD_IMAGE" node server/scripts/grant-roles.mjs \
		>"$DIR/logs/fwd-grant-roles.log" 2>&1 \
		|| { wipe "$jobenv"; die "r18 grant-roles failed (see $DIR/logs/fwd-grant-roles.log)"; }
	wipe "$jobenv"
	ok "r18 grant-roles completed"

	local want got
	want="$(seq -f '%04g' 1 16 | paste -sd, -)"
	got="$(psql_db -c "SELECT string_agg(version, ',' ORDER BY version) FROM hub.schema_migrations")"
	[ "$got" = "$want" ] || die "ledger is '$got', expected exactly 0001-0016"
	FWD_LEDGER_AFTER="$(db_ledger_sha)" || die "cannot read the forwarded ledger"
	[ "$FWD_LEDGER_AFTER" = "$FWD_LEDGER_0016" ] \
		|| die "forwarded ledger $FWD_LEDGER_AFTER does not equal SOURCE_0016_MIGRATION_LEDGER_SHA256 ($FWD_LEDGER_0016)"
	ok "migration ledger exactly 0001-0016 ($FWD_LEDGER_AFTER)"

	# 0016 replaces the v1-only version CHECK with the named-modifier operation-version contract, NOT VALID. Prove
	# every pre-existing row satisfies it by validating inside a rolled-back transaction, so the copy stays exactly
	# as release.sh will leave production.
	[ "$(psql_db -c "SELECT count(*) FROM pg_constraint WHERE conrelid = 'hub.semantic_operations'::regclass AND conname = 'semantic_operations_version_contract_check' AND contype = 'c'")" = 1 ] \
		|| die "0016's semantic_operations_version_contract_check is missing"
	[ "$(psql_db -c "SELECT count(*) FROM pg_constraint WHERE conrelid = 'hub.semantic_operations'::regclass AND conname = 'semantic_operations_version_check'")" = 0 ] \
		|| die "the v1-only semantic_operations_version_check is still present after 0016"
	[ "$(printf '%s\n' "BEGIN;" \
		"ALTER TABLE hub.semantic_operations VALIDATE CONSTRAINT semantic_operations_version_contract_check;" \
		"SELECT convalidated FROM pg_constraint WHERE conrelid = 'hub.semantic_operations'::regclass AND conname = 'semantic_operations_version_contract_check';" \
		"ROLLBACK;" | psql_db -q | grep -x '[tf]')" = t ] \
		|| die "pre-existing semantic operations do not satisfy semantic_operations_version_contract_check"
	ok "semantic_operations_version_contract_check present; every pre-existing row satisfies it (validated in a rolled-back transaction)"
	ops_after="$(psql_db -c "$ops_query")" || die "cannot count semantic operations"
	[ "$ops_after" = "$ops_before" ] || die "semantic-operation history changed across 0015/0016 ('$ops_before' -> '$ops_after')"
	fwd_assert_semantic_ops_all_v1
	[ "$(psql_db -c "SELECT count(*) FROM hub.characters WHERE data->>'_hubNamedModifierProtocolVersion' = '2'")" = 0 ] \
		|| die "the forwarded copy holds _hubNamedModifierProtocolVersion 2 character documents"
	ok "semantic-operation history unchanged and all version 1 (${ops_after:-none}); no v2 named-modifier rows or documents"

	FWD_CHECKS="$(python3 -c 'import json, sys
print(json.dumps({"pendingBefore": ["0015", "0016"], "appliedNow": ["0015", "0016"], "ledgerVersions": sys.argv[1].split(","),
	"versionContractConstraintPresent": True, "legacyVersionCheckDropped": True, "existingRowsSatisfyVersionContract": True,
	"versionContractValidatedInRolledBackTransaction": True, "semanticOperationsBefore": sys.argv[2], "semanticOperationsAfter": sys.argv[3],
	"semanticOperationsAllVersion1": True, "namedModifierV2Documents": 0, "grantRoles": "completed"}, separators=(",", ":")))' "$got" "$ops_before" "$ops_after")"
	local k
	for k in FWD_TAG FWD_TAG_OBJECT FWD_PEELED_SHA FWD_MIGRATE_IMAGE_ID FWD_MIGRATE_IMAGE_REVISION FWD_LEDGER_BEFORE \
		FWD_LEDGER_AFTER FWD_LEDGER_0016 FWD_CHECKS FB_SHA FB_TAG FB_TAG_OBJECT FB_BFF FB_STATIC FB_SCHEMA; do
		save_var "$k" "${!k}"
	done
	FWD_DONE=yes; trap - EXIT
	mark fwd-migrate ok
	log "migrate image $FWD_MIGRATE_IMAGE_ID is a source-identical rebuild of $FWD_TAG; it is NOT the image release.sh will deploy (image ID equality is not asserted)"
	log "next: $0 fwd-prove"
}

phase_fwd_prove () {
	load_drill; require_phase fwd-migrate ok
	[ -e "$DIR/schema-forwarded" ] || die "the schema-forwarded marker is missing; this copy's state is unknown: run '$0 cleanup'"
	[ -z "$(phase_status cleanup)" ] || die "this drill is already cleaned up"
	[ -z "$(phase_status fwd-prove)" ] || die "fwd-prove already ran on this drill ($(phase_status fwd-prove)); run '$0 cleanup'"
	log "fwd-prove: exact qualified fallback C against the forwarded 0016 copy"
	trap '[ "${FWD_DONE:-}" = yes ] || { mark fwd-prove failed; ( write_fwd_evidence failed fwd-prove ) || true; }' EXIT
	local migrated_fb="${FB_SHA:-}|${FB_BFF:-}|${FB_STATIC:-}"
	read_fallback_manifest 0016
	[ "$FB_SHA|$FB_BFF|$FB_STATIC" = "$migrated_fb" ] || die "the qualified-fallback manifest changed since fwd-migrate"
	[ "$(image_id "$FB_BFF" || true)" = "$FB_BFF" ] || die "fallback $FB_TAG BFF image $FB_BFF is not on this host. Do not substitute."
	[ "$(image_id "$FB_STATIC" || true)" = "$FB_STATIC" ] || die "fallback $FB_TAG static image $FB_STATIC is not on this host. Do not substitute."
	[ "$(image_rev "$FB_BFF" || true)" = "$FB_SHA" ] || die "fallback $FB_TAG BFF image revision label is not $FB_SHA"
	fallback_switches
	mkdir -p "$DIR/tmp" "$DIR/logs"

	# C exactly as release.sh's qualified-fallback recovery starts it: admission off, contract-derived switches,
	# DM typed actions off.
	start_edge
	write_bff_env "$DIR/bff-fwd.env" false "$FB_RULES_POLICY" "$FB_STASH_WITHDRAW" false
	start_static "$FB_STATIC"
	start_bff "$FB_BFF" "$DIR/bff-fwd.env"
	wait_ready "qualified fallback $FB_TAG BFF"
	[ "$(docker inspect --format '{{.Image}}' "$BFF_CT")" = "$FB_BFF" ] || die "drill BFF is not the exact fallback $FB_TAG image"
	[ "$(docker inspect --format '{{.Image}}' "$STATIC_CT")" = "$FB_STATIC" ] || die "drill static is not the exact fallback $FB_TAG image"
	assert_test_auth_off
	assert_rules_policy "fallback $FB_TAG BFF" "$FB_RULES_POLICY"
	assert_stash_withdraw "fallback $FB_TAG BFF" "$FB_STASH_WITHDRAW" "$FB_RULES_POLICY"
	assert_dm_typed_actions "fallback $FB_TAG BFF" false
	assert_static
	local out="$DIR/tmp/meta.json" code protocol
	code="$(edge_curl -o "$out" -w '%{http_code}' "$(edge_url /api/meta)")"
	[ "$code" = 200 ] || die "fallback /api/meta returned $code"
	protocol="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1])).get("protocolVersion"))' "$out")" \
		|| die "fallback /api/meta is not JSON"
	rm -f "$out"
	[ "$protocol" = 7 ] || die "fallback $FB_TAG advertises protocol '$protocol', expected 7"
	ok "fallback $FB_TAG /api/meta: protocolVersion 7"
	# The credited drill's probe records survive the forward copy (its signed test sessions were wiped at the end of
	# rollback and production images cannot mint new ones, so the proof here is unauthenticated).
	[ "$(psql_db -c "SELECT count(*) FROM hub.campaigns WHERE id = '${PROBE_CAMPAIGN:-00000000-0000-0000-0000-000000000000}'")" = 1 ] \
		&& [ "$(psql_db -c "SELECT count(*) FROM hub.characters WHERE id = '${PROBE_CHARACTER:-00000000-0000-0000-0000-000000000000}'")" = 1 ] \
		|| die "the credited drill's probe campaign/character is missing from the forwarded copy"
	ok "probe campaign and character present in the forwarded copy"
	local ledger
	ledger="$(db_ledger_sha)" || die "cannot read the forwarded ledger"
	[ "$ledger" = "$(ledger_0016_constant)" ] || die "the ledger moved under fallback $FB_TAG ($ledger)"
	ok "fallback $FB_TAG left the ledger at 0001-0016"

	docker rm -f "$BFF_CT" "$STATIC_CT" "$EDGE_CT" >/dev/null 2>&1 || true
	docker network rm "$EDGE_NET" >/dev/null 2>&1 || true
	wipe "$DIR/bff-fwd.env"
	FWD_PROBES="$(python3 -c 'import json, sys
print(json.dumps({"ready": True, "exactImages": True, "testAuthOff": True, "rulesPolicy": sys.argv[1] == "true",
	"stashWithdraw": sys.argv[2] == "true", "dmTypedActions": False, "static": True, "protocolVersion": 7,
	"probeRecordsPresent": True, "authenticatedReads": "not-run: production images cannot mint sessions and the credited jars were wiped",
	"ledgerUnchanged": True}, separators=(",", ":")))' "$FB_RULES_POLICY" "$FB_STASH_WITHDRAW")"
	write_fwd_evidence passed ""
	FWD_DONE=yes; trap - EXIT
	mark fwd-prove ok
	ok "forward-copy evidence: $DIR/fwd-copy-evidence.json (mode 0600; the credited drill result is unchanged)"
	log "r18 migrate image $FWD_MIGRATE_IMAGE_ID: source-identical rebuild of $FWD_TAG; it is NOT the image release.sh will deploy (image ID equality is not asserted)"
	log "next: $0 cleanup"
}

# print-target-entry --release-tag TAG: read-only, after the r18 release succeeded. Prints the registry entry for a
# reviewed pin commit from release.sh's succeeded non-dry-run state and the qualified-fallback manifest.
phase_print_target_entry () {
	if [ "$#" -ne 2 ] || [ "$1" != --release-tag ] || [ -z "$2" ]; then
		die "usage: $0 print-target-entry --release-tag <hub-* tag>"
	fi
	local tag="$2" f found=() n
	case "$tag" in hub-*) ;; *) die "--release-tag '$tag' must be a hub-* tag" ;; esac
	for f in "$STATE_ROOT"/releases/*-"$tag"-*/state.tsv; do
		[ -f "$f" ] || continue
		if [ "$(awk -F '\t' '$1 == "status" {print $2}' "$f")" = succeeded ] \
			&& [ "$(awk -F '\t' '$1 == "dry_run" {print $2}' "$f")" = false ] \
			&& [ "$(awk -F '\t' '$1 == "requested_tag" {print $2}' "$f")" = "$tag" ]; then
			found+=("$f")
		fi
	done
	n="${#found[@]}"
	[ "$n" = 1 ] || die "expected exactly one succeeded non-dry-run release.sh state for $tag (found $n)"
	f="${found[0]}"
	local sha obj bff static cand_bff cand_static
	IFS='|' read -r sha obj bff static cand_bff cand_static <<<"$(awk -F '\t' '{v[$1] = $2} END {
		print v["target_sha"] "|" v["tag_object"] "|" v["deployed_bff_image_id"] "|" v["deployed_static_image_id"] "|" v["candidate_image_2"] "|" v["candidate_image_3"]
	}' "$f")"
	[[ "$bff" =~ ^sha256:[0-9a-f]{64}$ ]] && [ "$bff" = "$cand_bff" ] \
		|| die "$f: deployed BFF image differs from the candidate (deployed '$bff', candidate '$cand_bff')"
	[[ "$static" =~ ^sha256:[0-9a-f]{64}$ ]] && [ "$static" = "$cand_static" ] \
		|| die "$f: deployed static image differs from the candidate (deployed '$static', candidate '$cand_static')"
	[ "$(git -C "$HUB_ROOT" rev-parse -q --verify "refs/tags/$tag" 2>/dev/null)" = "$obj" ] \
		|| die "$f: tag object $obj is not refs/tags/$tag in $HUB_ROOT"
	[ "$(git -C "$HUB_ROOT" rev-parse -q --verify "$obj^{commit}" 2>/dev/null)" = "$sha" ] \
		|| die "$f: target_sha $sha is not what $tag peels to"
	check_r18_migration_set "$sha"
	read_fallback_manifest 0016
	git -C "$HUB_ROOT" merge-base --is-ancestor "$FB_SHA" "$sha" 2>/dev/null \
		|| die "qualified fallback source $FB_SHA is not an ancestor of $tag ($sha)"
	ENTRY_TAG="$tag" ENTRY_SHA="$sha" ENTRY_BFF="$bff" ENTRY_STATIC="$static" ENTRY_LEDGER="$(ledger_0016_constant)" \
		FB_TAG="$FB_TAG" FB_SHA="$FB_SHA" FB_BFF="$FB_BFF" FB_STATIC="$FB_STATIC" python3 -c 'import json, os
e = os.environ
print(json.dumps({
	"releaseTag": e["ENTRY_TAG"], "label": e["ENTRY_TAG"].rsplit("-", 1)[-1], "releaseSourceSha": e["ENTRY_SHA"],
	"protocolVersion": 7, "requiredMigrationVersion": "0016", "appliedMigrationVersions": [f"{n:04d}" for n in range(1, 17)],
	"migrationLedgerSha256": e["ENTRY_LEDGER"], "bffImageId": e["ENTRY_BFF"], "staticImageId": e["ENTRY_STATIC"],
	"rollbackFallback": {"kind": "qualified-fallback", "releaseTag": e["FB_TAG"], "label": "C", "releaseSourceSha": e["FB_SHA"],
		"protocolVersion": 7, "bffImageId": e["FB_BFF"], "staticImageId": e["FB_STATIC"]},
}, indent="\t"))'
	printf '%s\n' "paste this entry into server/src/restore-drill-targets.json (and set defaultTarget) in a reviewed pin commit; see backup-restore.md DRILL-REPIN" >&2
}

# --------------------------------------------------------------------- no production write from here
# The r11f importer wrote the freshness row when given HUB_OPERATIONS_DATABASE_URL and the production network.
# The current contract forbids both: restore-encrypted.mjs is archive-import-only, and only
# finalize-restore-drill.mjs (--private-only, then the separately approved --record-operational) may write
# the `restore_drill` row that hub_last_restore_drill_age_seconds and monitor-host.sh read.
phase_record () {
	die "record is not supported: this script never connects an importer to production or writes the restore_drill row. Run '$0 cleanup' and '$0 finalize' (private evidence), then the separately approved $SCRIPT_DIR/record-restore-drill.sh <drill-id> (finalize-restore-drill.mjs --record-operational) per docs/hub/runbooks/backup-restore.md."
}

# ------------------------------------------------------------------------------------------- cleanup
phase_cleanup () {
	load_drill
	[ -z "$(phase_status cleanup)" ] || die "drill $DRILL_ID is already cleaned up"
	[ "$(phase_status baseline-after)" = ok ] \
		|| warn "baseline-after is not ok: cleanup still removes the drill resources, but this drill cannot be finalized or credited"
	log "cleanup: only resources labelled $LABEL"
	local ids
	ids="$(docker ps -aq --filter "label=$LABEL")"; [ -z "$ids" ] || docker rm -f $ids >/dev/null
	ids="$(docker network ls -q --filter "label=$LABEL")"; [ -z "$ids" ] || docker network rm $ids >/dev/null
	ids="$(docker volume ls -q --filter "label=$LABEL")"; [ -z "$ids" ] || docker volume rm $ids >/dev/null
	docker image inspect "$TEST_IMAGE" >/dev/null 2>&1 && docker rmi "$TEST_IMAGE" >/dev/null
	docker image inspect "$FWD_IMAGE" >/dev/null 2>&1 && docker rmi "$FWD_IMAGE" >/dev/null
	untag_base
	local left
	left="$(docker ps -aq --filter "label=$LABEL")$(docker network ls -q --filter "label=$LABEL")$(docker volume ls -q --filter "label=$LABEL")$(docker images -q --filter "label=$LABEL")"
	local cleanup_ok=true
	if [ -n "$left" ]; then cleanup_ok=false; warn "labelled drill resources remain"; else ok "no drill containers, networks, volumes or images remain"; fi

	docker ps -a --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" -q \
		| xargs docker inspect --format '{{.Id}} {{.Name}} {{.RestartCount}} {{.State.Status}} {{.State.StartedAt}}' \
		| sort >"$DIR/prod-snapshot-after.txt"
	local prod_ok=true
	if cmp -s "$DIR/prod-snapshot.txt" "$DIR/prod-snapshot-after.txt"; then
		ok "production containers unchanged (IDs, restart counts, status, start times)"
	else
		prod_ok=false; warn "production container snapshot changed during the drill:"; diff "$DIR/prod-snapshot.txt" "$DIR/prod-snapshot-after.txt" >&2 || true
	fi
	wipe "$SECRETS" "$DRILL_ENV" "$DIR"/*.env "$DIR/test-auth.header" "$DIR/test-auth.secret" "$DIR"/jar-*
	rm -rf "$DIR/tmp" "$DIR/src"
	ok "temporary credentials, env files and session cookies deleted"
	local credentials_removed=true
	if [ -n "$(find "$DIR" -maxdepth 1 \( -name '*.env' -o -name 'jar-*' -o -name 'test-auth*' \) -print)" ] \
		|| [ -e "$SECRETS" ] || [ -e "$DRILL_ENV" ]; then
		cleanup_ok=false; credentials_removed=false; warn "credential files remain in $DIR"
	fi
	save_var CLEANUP_COMPLETED_AT "$(iso_ms)"; save_var PROD_UNCHANGED "$prod_ok"
	save_var CREDENTIALS_REMOVED "$credentials_removed"
	[ "$cleanup_ok" = true ] || record_safe_failure cleanup CLEANUP_FAILED

	mark cleanup "$([ "$cleanup_ok" = true ] && echo ok || echo incomplete)"
	mkdir -p "$EVIDENCE_DIR"; chmod 700 "$EVIDENCE_DIR"
	local end ts evidence; end="$(now_epoch)"; ts="$(date -u +%Y%m%dT%H%M%SZ)"
	evidence="$EVIDENCE_DIR/hub-rto-$ts.json"
	python3 - "$DIR" "$evidence" "$end" "$cleanup_ok" "$prod_ok" <<'PY'
import json, os, sys
d, out, end, cleanup_ok, prod_ok = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4] == "true", sys.argv[5] == "true"
v = {}
for line in open(os.path.join(d, "vars")):
	k, _, val = line.rstrip("\n").partition("=")
	v[k] = val.strip("'").replace("\\ ", " ")
phases, times = {}, {}
for line in open(os.path.join(d, "phases")):
	key, ts = line.split()
	name, _, status = key.partition("=")
	phases[name] = status
	times[name] = int(ts)
counts = {}
for line in open(os.path.join(d, "counts.txt")) if os.path.exists(os.path.join(d, "counts.txt")) else []:
	name, _, count = line.strip().rpartition(" ")
	if name:
		counts[name] = int(count)
t0 = int(v["T0"])
rpo = t0 - int(v["ARCHIVE_TS"])
rto = end - t0
required = {"preflight": "ok", "import": "ok", "validate": "ok", "harness": "ok", "playwright": "passed",
	"rollback": "ok", "cleanup": "ok"}
passed = all(phases.get(k) == s for k, s in required.items()) and prod_ok and rpo <= int(v["MAX_RPO_SECONDS"]) \
	and rto <= int(v["MAX_RTO_SECONDS"])
mw = None
if "mw-expose" in times:
	mw = {"result": phases.get("mw-close", "not-closed"), "exposedSeconds": times.get("mw-close", end) - times["rollback"]}
evidence = {
	"drillId": v["DRILL_ID"], "result": "passed" if passed else "failed",
	"release": v["RELEASE_ID"], "releaseTag": v.get("RESTORE_DRILL_TARGET"), "sourceCommit": v["DRILL_SOURCE_SHA"],
	"targetRegistrySha256": v.get("TARGET_REGISTRY_SHA256"), "protocolVersion": v["PROTOCOL_VERSION"],
	"images": {k: v[k] for k in ("MIGRATE_IMAGE", "GRANT_IMAGE", "BFF_IMAGE", "STATIC_IMAGE", "OPS_IMAGE")},
	"priorImages": {"bff": v["PRIOR_BFF_ID"], "static": v["PRIOR_STATIC_ID"], "sourceCommit": v["PRIOR_SHA"],
		"releaseTag": v.get("PRIOR_TAG"), "pinSource": v.get("PRIOR_PIN_SOURCE")},
	"archive": {"name": v["ARCHIVE_NAME"], "bytes": int(v["ARCHIVE_SIZE"]), "sha256": v["ARCHIVE_SHA"], "mode": "0600"},
	"postgres": v["PG_VER"], "schema": v["EXPECTED_MIGRATION"],
	"t0": t0, "end": end, "rpoSeconds": rpo, "continuousRtoSeconds": rto,
	"limits": {"rpoSeconds": int(v["MAX_RPO_SECONDS"]), "rtoSeconds": int(v["MAX_RTO_SECONDS"])},
	"phases": phases, "phaseCompletedAt": times,
	"counts": counts, "activePlatformOperators": int(v.get("COUNT_OPERATORS") or 0),
	"campaignOwnersWithoutCreate": int(v.get("COUNT_OWNERS_MISSING_CREATE") or 0),
	"authRollbackBlockedAccounts": v.get("AUTH_ROLLBACK_BLOCKED"),
	"authRollbackAllowlistOverride": v.get("ROLLBACK_AUTH_ALLOWLIST_OVERRIDE") == "true",
	"validationImportSeconds": int(v.get("IMPORT_SECONDS") or 0),
	"migrationWindowMeasurement": mw,
	"productionContainersUnchanged": prod_ok, "drillResourcesRemoved": cleanup_ok,
	"operationalFreshnessRecorded": False,
}
fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w") as handle:
	json.dump(evidence, handle, indent=2)
	handle.write("\n")
print(f"{evidence['result']} rpo={rpo}s rto={rto}s")
PY
	chmod 600 "$evidence"
	log "evidence $evidence (0600) sha256 $(sha256_of "$evidence")"
	log "result: $(json_get "$evidence" result); RPO $(json_get "$evidence" rpoSeconds)s; continuous RTO $(json_get "$evidence" continuousRtoSeconds)s"
	if [ "$(phase_status baseline-after)" = ok ] && [ "$cleanup_ok" = true ]; then log "next: $0 finalize   (within 4 h of T0)"
	else warn "this drill is not creditable (baseline-after/cleanup not ok); do not finalize or record it"; fi
}

# ------------------------------------------------------------------------------------------ finalize
# Assembles the exact finalizer input (assemble-restore-drill-evidence.py: pure, host python3, every check
# mapped from a recorded phase) and runs finalize-restore-drill.mjs --private-only in the verified recovery
# driver with no network. Writes no production row: that is the separately approved record-restore-drill.sh.
phase_finalize () {
	load_drill
	[ -z "$(phase_status finalize)" ] || die "drill $DRILL_ID is already finalized"
	require_phase baseline-before ok; require_phase baseline-after ok; require_phase cleanup ok
	local elapsed=$(( $(now_epoch) - T0 ))
	[ "$elapsed" -le "$MAX_RTO_SECONDS" ] \
		|| die "finalization is ${elapsed}s after T0 (limit ${MAX_RTO_SECONDS}s): this drill cannot be credited"
	require_driver
	mkdir -p "$EVIDENCE_DIR" "$DIR/logs"; chmod 700 "$EVIDENCE_DIR"
	local evidence="$EVIDENCE_DIR/hub-restore-drill-$DRILL_ID.json" summary="$EVIDENCE_DIR/hub-restore-drill-$DRILL_ID-summary.json"
	[ ! -e "$evidence" ] && [ ! -e "$summary" ] || die "finalizer evidence for $DRILL_ID already exists"
	python3 "$SCRIPT_DIR/assemble-restore-drill-evidence.py" --drill-dir "$DIR" \
		--registry "$RESTORE_DRILL_TARGETS_FILE" --binding "$STATE_ROOT/recovery-driver/$RECOVERY_DRIVER_SHA/binding.tsv" \
		--output "$evidence" \
		|| { record_safe_failure finalization FINALIZATION_FAILED; die "finalizer input assembly failed (nothing finalized)"; }
	ok "finalizer input $evidence (0600) sha256 $(sha256_of "$evidence")"
	local tmp="$summary.partial" rc=0
	( set -o noclobber; : >"$tmp" ) || die "$tmp already exists"
	chmod 600 "$tmp"
	docker run --rm --user "$(id -u):$(id -g)" --network none --read-only --pull never \
		--mount "type=bind,src=$evidence,dst=/evidence.json,readonly" "$RECOVERY_DRIVER_IMAGE" \
		node server/scripts/finalize-restore-drill.mjs /evidence.json --private-only >"$tmp" 2>"$DIR/logs/finalize.log" || rc=$?
	chmod 600 "$DIR/logs/finalize.log"
	if [ "$rc" != 0 ] || ! python3 - "$tmp" "$(sha256_of "$evidence")" "$DRILL_ID" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
sys.exit(0 if s.get("status") == "private-evidence-finalized" and s.get("evidenceSha256") == sys.argv[2]
	and s.get("drillId") == sys.argv[3] else 1)
PY
	then
		rm -f "$tmp"
		record_safe_failure finalization FINALIZATION_FAILED
		mark finalize failed
		die "the finalizer rejected the evidence (private log $DIR/logs/finalize.log; it never echoes the input)"
	fi
	mv -n "$tmp" "$summary"; [ ! -e "$tmp" ] || die "could not move the summary into place"
	mark finalize ok
	python3 - "$summary" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
for key in ("status", "evidenceSha256", "operationalRunId", "completedAt", "rtoSeconds", "rpoSeconds"):
	print(f"  {key}: {s[key]}")
PY
	log "private summary $summary (0600)"
	log "next (separately approved production write): $SCRIPT_DIR/record-restore-drill.sh $DRILL_ID; then $0 monitor"
}

# ------------------------------------------------------------------------------------------- monitor
phase_monitor () {
	load_drill
	local url="${MONITOR_METRICS_URL:-https://$(env_get "$HUB_ENV_FILE" HUB_PUBLIC_DOMAIN)/api/metrics}"
	local hdr out; hdr="$(mktemp)"; out="$(mktemp)"; chmod 600 "$hdr" "$out"
	printf 'Authorization: Bearer %s\n' "$(env_get "$HUB_ENV_FILE" HUB_METRICS_TOKEN)" >"$hdr"
	local code; code="$(curl -sS --max-time 20 -o "$out" -w '%{http_code}' -H @"$hdr" "$url" || true)"
	wipe "$hdr"
	[ "$code" = "200" ] || { wipe "$out"; die "metrics returned HTTP $code"; }
	local age; age="$(awk '$1 == "hub_last_restore_drill_age_seconds" {print $2}' "$out")"
	wipe "$out"
	[ -n "$age" ] || die "metrics have no hub_last_restore_drill_age_seconds"
	python3 -c 'import sys; v=float(sys.argv[1]); sys.exit(0 if 0 <= v <= 3024000 else 1)' "$age" \
		|| die "hub_last_restore_drill_age_seconds=$age (monitor requires 0..3024000)"
	ok "hub_last_restore_drill_age_seconds=$age (monitor limit 3024000 = 35 days)"
	if [ -n "$MONITOR_CMD" ]; then
		log "running: $MONITOR_CMD"
		bash -c "$MONITOR_CMD" || die "monitor command failed"
		ok "monitor command succeeded"
	fi
	mark monitor ok
}

show_status () {
	local id; id="$(current_id)"
	[ -n "$id" ] || { echo "no drill"; return; }
	echo "drill $id ($DRILL_ROOT/$id)"
	[ -f "$DRILL_ROOT/$id/phases" ] && awk '{print "  " $1}' "$DRILL_ROOT/$id/phases"
	docker ps -a --filter "label=$LABEL_KEY=$id" --format '  container {{.Names}} {{.Status}}'
}

main () {
	case "${1:-}" in
		target) phase_target ;;
		preflight) phase_preflight ;;
		import) phase_import ;;
		validate) phase_validate ;;
		harness) phase_harness ;;
		playwright-passed) phase_playwright passed ;;
		playwright-failed) phase_playwright failed ;;
		rollback) phase_rollback ;;
		baseline-before) phase_baseline before ;;
		baseline-after) phase_baseline after ;;
		safe-failure) shift; phase_safe_failure "$@" ;;
		finalize) phase_finalize ;;
		mw-expose) phase_mw_expose ;;
		mw-close) phase_mw_close "${2:-}" ;;
		fwd-migrate) shift; phase_fwd_migrate "$@" ;;
		fwd-prove) phase_fwd_prove ;;
		print-target-entry) shift; phase_print_target_entry "$@" ;;
		record) phase_record ;;
		cleanup) phase_cleanup ;;
		monitor) phase_monitor ;;
		status) show_status ;;
		*) awk 'NR > 1 && !/^#/ {exit} NR > 1' "$0"; exit 2 ;;
	esac
}
main "$@"
