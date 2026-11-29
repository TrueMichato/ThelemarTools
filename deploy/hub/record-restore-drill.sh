#!/usr/bin/env bash
# Campaign Hub: record ONE finalized restore drill as the production `restore_drill` operational row.
#
#   ./record-restore-drill.sh <drill-id>
#
# This is the only production write of the restore-drill procedure and a separately approved operator action
# (backup-restore.md). Run it as `ubuntu` on the Oracle host, from the same clean pin-commit checkout that ran
# restore-drill.sh, after `restore-drill.sh finalize` wrote the mode-0600 evidence and private summary. It:
#   - refuses unless stdin is an interactive terminal and the operator types `RECORD <drill-id> <evidenceSha256>`
#     (there is deliberately no --yes or other non-interactive bypass);
#   - re-verifies the drill's never-deployed recovery driver (recovery-driver.sh verify) and the summary binding;
#   - writes a mode-0600 env file holding only HUB_OPERATIONS_DATABASE_URL, built exactly as compose.hub.yml's
#     backup service builds it (hub_operations @ db:5432/hub, from .env.hub), wiped on every exit path;
#   - runs finalize-restore-drill.mjs --record-operational COMPLETE in the driver on the production private
#     network only, with the evidence and summary mounted read-only, and keeps the acknowledgement (0600).
# It never prints the URL or the password. A retry reuses the same summary (same operational run ID), so it
# cannot create a second row; it refuses once an acknowledgement exists.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
HUB_ROOT="${HUB_ROOT:-/home/ubuntu/ThelemarTools}"
HUB_ENV_FILE="${HUB_ENV_FILE:-$HUB_ROOT/.env.hub}"
STATE_ROOT="${STATE_ROOT:-$HOME/.local/state/thelemar-hub}"
DRILL_ROOT="${DRILL_ROOT:-$STATE_ROOT/restore-drill}"
EVIDENCE_DIR="${EVIDENCE_DIR:-$STATE_ROOT/recovery-evidence}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-thelemartools-hub}"

log () { printf '[record %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
ok () { printf '  ok   %s\n' "$*"; }
die () { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
need () { command -v "$1" >/dev/null 2>&1 || die "required command '$1' is not installed"; }
usage () { awk 'NR > 1 && !/^#/ {exit} NR > 1' "$0"; exit 2; }
file_mode () { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }
file_uid () { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1"; }
sha256_of () { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }
wipe () { for f in "$@"; do [ -e "$f" ] || continue; if command -v shred >/dev/null 2>&1; then shred -u "$f"; else rm -f "$f"; fi; done; }

# Read one key from a dotenv file without printing it (same parser as restore-drill.sh). Exit 3 when absent.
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

private_file () { # private_file PATH LABEL: a regular, non-symlink, mode-0600 file owned by this user
	[ -f "$1" ] && [ ! -L "$1" ] || die "$2 $1 is missing or not a regular file"
	[ "$(file_mode "$1")" = 600 ] || die "$2 $1 is not mode 0600"
	[ "$(file_uid "$1")" = "$(id -u)" ] || die "$2 $1 is not owned by $(id -un)"
}

phase_status () { awk -v p="$1" '$1 ~ "^"p"=" {split($1, a, "="); s = a[2]} END {print s}' "$DIR/phases"; }

main () {
	[ "$#" = 1 ] || usage
	case "$1" in -*) die "no options are accepted (there is no --yes): run '$0 <drill-id>' on an interactive terminal" ;; esac
	[[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$ ]] || die "invalid drill id"
	local drill_id="$1"
	[ -t 0 ] || die "record-restore-drill.sh writes production evidence and requires the operator's typed confirmation on an interactive terminal; there is no non-interactive mode"
	need docker; need python3; need awk

	DIR="$DRILL_ROOT/$drill_id"
	[ -f "$DIR/vars" ] && [ -f "$DIR/phases" ] || die "no drill state for $drill_id under $DRILL_ROOT"
	[ "$(phase_status finalize)" = ok ] || die "drill $drill_id is not finalized ('restore-drill.sh finalize' must be ok)"
	[ "$(phase_status cleanup)" = ok ] || die "drill $drill_id cleanup is not ok"
	# shellcheck disable=SC1091
	. "$DIR/vars"
	# shellcheck disable=SC2153 # DRILL_ID comes from the sourced drill vars
	[ "$DRILL_ID" = "$drill_id" ] || die "drill state $DIR names a different drill"

	local evidence="$EVIDENCE_DIR/hub-restore-drill-$drill_id.json" summary="$EVIDENCE_DIR/hub-restore-drill-$drill_id-summary.json"
	local ack="$EVIDENCE_DIR/hub-restore-drill-$drill_id-acknowledgement.json"
	private_file "$evidence" "evidence"; private_file "$summary" "private summary"
	[ ! -e "$ack" ] || die "drill $drill_id already has an operational acknowledgement ($ack); nothing to record"
	local evidence_sha; evidence_sha="$(sha256_of "$evidence")"
	python3 - "$summary" "$drill_id" "$evidence_sha" <<'PY' || die "the private summary does not bind this drill's evidence"
import json, sys
s = json.load(open(sys.argv[1]))
sys.exit(0 if s.get("status") == "private-evidence-finalized" and s.get("drillId") == sys.argv[2]
	and s.get("evidenceSha256") == sys.argv[3] else 1)
PY
	ok "evidence $evidence sha256 $evidence_sha bound by the private summary"

	local binding; binding="$(STATE_ROOT="$STATE_ROOT" HUB_ROOT="$HUB_ROOT" COMPOSE_PROJECT="$COMPOSE_PROJECT" \
		"$SCRIPT_DIR/recovery-driver.sh" verify)" || die "the drill's recovery driver no longer verifies"
	[ "$binding" = "$RECOVERY_DRIVER_IMAGE"$'\t'"$RECOVERY_DRIVER_SHA" ] \
		|| die "the verified recovery driver differs from the one that finalized drill $drill_id"
	ok "recovery driver $RECOVERY_DRIVER_IMAGE (never deployed; source $RECOVERY_DRIVER_SHA)"

	# Production db container and private network, discovered exactly as restore-drill.sh preflight does.
	local dbs nets prod_net
	dbs="$(docker ps --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
		--filter label=com.docker.compose.service=db --format '{{.ID}}')"
	[ "$(printf '%s\n' "$dbs" | grep -c .)" = "1" ] || die "expected exactly one running production db container in $COMPOSE_PROJECT"
	nets="$(docker inspect --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{"\n"}}{{end}}' "$dbs")"
	prod_net="$(printf '%s\n' "$nets" | grep -E '_hub-private$' || true)"
	[ "$(printf '%s\n' "$prod_net" | grep -c .)" = "1" ] || die "could not determine the production private network"
	docker inspect --format "{{json (index .NetworkSettings.Networks \"$prod_net\").Aliases}}" "$dbs" | grep -q '"db"' \
		|| die "production db container has no 'db' alias on $prod_net"
	[ -f "$HUB_ENV_FILE" ] || die "missing $HUB_ENV_FILE"
	env_get "$HUB_ENV_FILE" HUB_OPERATIONS_DB_PASSWORD >/dev/null || die "HUB_OPERATIONS_DB_PASSWORD is not set in $HUB_ENV_FILE"
	ok "production operations target: role hub_operations on db:5432/hub via $prod_net (password from $HUB_ENV_FILE, not shown)"

	cat <<EOF

This writes ONE production hub.operational_runs row (job_type restore_drill, status succeeded) for drill
$drill_id, completed $(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["completedAt"])' "$summary").
To proceed type exactly:  RECORD $drill_id $evidence_sha
EOF
	local answer=""
	IFS= read -r -p "> " answer || true
	[ "$answer" = "RECORD $drill_id $evidence_sha" ] || die "confirmation did not match; nothing was written"

	local envf="$DIR/record.env" partial="$ack.partial" logf="$DIR/logs/record.log" rc=0
	mkdir -p "$DIR/logs"
	trap 'wipe "$DIR/record.env"' EXIT
	: >"$envf"; chmod 600 "$envf"
	printf 'HUB_OPERATIONS_DATABASE_URL=postgresql://hub_operations:%s@db:5432/hub\n' \
		"$(env_get "$HUB_ENV_FILE" HUB_OPERATIONS_DB_PASSWORD)" >"$envf"
	( set -o noclobber; : >"$partial" ) || die "$partial already exists"
	chmod 600 "$partial"
	docker run --rm --user "$(id -u):$(id -g)" --network "$prod_net" --read-only --pull never \
		--cpus 0.5 --memory 256m --env-file "$envf" \
		--mount "type=bind,src=$evidence,dst=/evidence.json,readonly" \
		--mount "type=bind,src=$summary,dst=/private-summary.json,readonly" \
		"$RECOVERY_DRIVER_IMAGE" \
		node server/scripts/finalize-restore-drill.mjs /evidence.json --record-operational COMPLETE /private-summary.json \
		>"$partial" 2>"$logf" || rc=$?
	wipe "$envf"; trap - EXIT
	chmod 600 "$logf"
	if [ "$rc" != 0 ] || ! python3 - "$partial" "$summary" <<'PY'
import json, sys
a, s = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
sys.exit(0 if a.get("status") == "operational-evidence-acknowledged" and a.get("drillId") == s["drillId"]
	and a.get("operationalRunId") == s["operationalRunId"] and a.get("drillCompletedAt") == s["completedAt"] else 1)
PY
	then
		rm -f "$partial"
		die "no operational acknowledgement (private log $logf). Retry only with this same summary; resolve an uncertain write with a separately authorized read-back."
	fi
	mv -n "$partial" "$ack"; [ ! -e "$partial" ] || die "could not move the acknowledgement into place"
	python3 - "$ack" <<'PY'
import json, sys
a = json.load(open(sys.argv[1]))
for key in ("status", "drillId", "operationalRunId", "drillCompletedAt", "acknowledgedAt", "rtoSeconds", "rpoSeconds"):
	print(f"  {key}: {a[key]}")
PY
	log "acknowledgement $ack (0600). next: restore-drill.sh monitor"
}

main "$@"
