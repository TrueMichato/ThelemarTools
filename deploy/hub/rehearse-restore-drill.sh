#!/usr/bin/env bash
# Campaign Hub: disposable LOCAL rehearsal of the whole restore-drill credit chain, against real Docker and a
# real PostgreSQL 17.6 (never the Oracle host, never production):
#
#   DRILL_OPERATOR=<name> deploy/hub/rehearse-restore-drill.sh
#   REHEARSAL_BREAK=<mode> DRILL_OPERATOR=<name> deploy/hub/rehearse-restore-drill.sh   (red-first: must STOP)
#
# It builds a throwaway "production" from the real r15.2 release source (d60b1a9, previous release r15 0978db2):
# release BFF/static/operations images, a compose-labelled PostgreSQL 17.6 with the real migrations, role grants
# and one platform operator, a release-shaped state.tsv, a real encrypted nightly from backup-encrypted.mjs, and
# the release BFF serving /api/metrics, with HUB_CAMPAIGN_RULES_POLICY_ENABLED=true in env.hub so each leg's
# /api/meta proves the drill runs r15.2 and the r15 rollback leg both with the switch on (r15's compose.hub.yml passes it
# through, unlike r13's). env.hub also sets HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true, which neither r15.2's
# nor r15's compose.hub.yml passes through, so both legs must run it off and never advertise
# party_stash.self_service_withdraw.v1 even though both BFFs read it. A throwaway pin commit (a detached worktree of this checkout's HEAD plus
# one registry target pinning those image IDs and the preserved r15 pair; never on a branch, never pushed) then runs, unchanged:
#   recovery-driver.sh build + verify (real never-deployed driver image and provenance);
#   restore-drill.sh preflight, import, validate, baseline-before, harness, rollback, baseline-after, cleanup,
#   finalize, monitor (the only simulated step is `playwright-passed`: the Mac Playwright run is not executed);
#   record-restore-drill.sh driven through a pseudo-terminal with the typed `RECORD <id> <sha256>` line;
# and proves hub_last_restore_drill_age_seconds goes from -1 (monitor-host.sh's assertion fails) to a small
# value (it passes) through the real BFF store code path.
#
# Safety by construction: refuses when the host looks like the Hub host (a thelemartools-hub Compose project,
# ~/.local/state/thelemar-hub, /home/ubuntu/ThelemarTools, or thelemar-hub systemd units); every container,
# network, volume and image tag it creates is named rehearsal-<rand>* (drill resources keep the drill's own
# hub-restore-<id> names and thelemar.hub.drill label); all host paths live under .cache/hub-rehearsal/ in
# this checkout; an EXIT trap removes everything it created and then verifies that nothing is left.
#
# REHEARSAL_BREAK (each must STOP at the named invariant and land no credit; the run then exits 0):
#   wrong-driver          forge a self-consistent driver provenance naming the released operations image
#   skip-baseline-after   omit baseline-after, then try to finalize
#   tamper-evidence       edit the finalized evidence, then try to record it
#   tamper-rebound        edit the evidence and re-bind the private summary to it, then record (finalizer must refuse)
# REHEARSAL_PLAYWRIGHT=1 runs the three runbook Playwright specs for real (from the r15.2 source, through this
# checkout's node_modules, straight at the loopback edge) instead of simulating `playwright-passed`.
# Optional: REHEARSAL_EDGE_PORT (default 18443), REHEARSAL_MW_PORT (default 15439), HUB_NPM_REGISTRY (npm registry
# for the release BFF/static builds; default: npm_config_registry, then `npm config get registry`).
# Jest wrapper (skipped unless opted in): HUB_REHEARSAL_DOCKER=1 npm run test:unit -- test/jest/hub/HubRestoreDrillRehearsal.test.js
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO="$(cd "$SCRIPT_DIR/../.." && pwd -P)"
readonly REPO

readonly R15_2_TAG=hub-staging-2026-11-29-r15.2
readonly R15_2_SHA=d60b1a9a03d71c47306c06934e8e9d501ea92006
readonly R15_TAG=hub-staging-2026-11-28-r15
readonly R15_SHA=0978db25405fc26512ec5b785cd6a5bd5e5a5e61
readonly PG_IMAGE_REF=postgres:17.6-bookworm
readonly EDGE_IMAGE_REF=caddy:2.8.4-alpine
readonly MONITOR_LIMIT=3024000

BREAK="${REHEARSAL_BREAK:-}"
EDGE_PORT="${REHEARSAL_EDGE_PORT:-18443}"
MW_PORT="${REHEARSAL_MW_PORT:-15439}"
NPM_REGISTRY="${HUB_NPM_REGISTRY:-${npm_config_registry:-$(npm config get registry 2>/dev/null || printf 'https://registry.npmjs.org/')}}"

say () { printf '[rehearsal %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
ok () { printf '  ok   %s\n' "$*"; }
die () { printf '\nREHEARSAL STOP: %s\n' "$*" >&2; exit 1; }
need () { command -v "$1" >/dev/null 2>&1 || die "required command '$1' is not installed"; }
rand_hex () { openssl rand -hex "$1"; }
sha256_of () { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }
image_id () { docker image inspect --format '{{.Id}}' "$1"; }

case "$BREAK" in
	""|wrong-driver|skip-baseline-after|tamper-evidence|tamper-rebound) ;;
	*) die "unknown REHEARSAL_BREAK '$BREAK'" ;;
esac
[ -n "${DRILL_OPERATOR:-}" ] || die "set DRILL_OPERATOR=<name> (recorded in the rehearsal evidence only)"

# ------------------------------------------------------------------------------------------- refusals
# Before any Docker call: this must never run where the real Hub lives.
[ ! -e "$HOME/.local/state/thelemar-hub" ] || die "refusing: $HOME/.local/state/thelemar-hub exists (Hub host state)"
[ ! -e /home/ubuntu/ThelemarTools ] || die "refusing: /home/ubuntu/ThelemarTools exists (Hub host checkout)"
if command -v systemctl >/dev/null 2>&1 \
	&& systemctl list-unit-files --no-legend 'thelemar-hub*' 2>/dev/null | grep -q .; then
	die "refusing: thelemar-hub systemd units exist (Hub host)"
fi
need docker; need git; need python3; need curl; need openssl; need awk
docker info >/dev/null 2>&1 || die "docker is not available"
[ -z "$(docker ps -aq --filter label=com.docker.compose.project=thelemartools-hub)" ] \
	|| die "refusing: thelemartools-hub Compose containers exist on this Docker host"
[ -z "$(docker network ls -q --filter name=thelemartools-hub)$(docker volume ls -q --filter name=thelemartools-hub)" ] \
	|| die "refusing: thelemartools-hub networks/volumes exist on this Docker host"
for port in "$EDGE_PORT" "$MW_PORT"; do
	if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then die "127.0.0.1:$port is in use (set REHEARSAL_EDGE_PORT/REHEARSAL_MW_PORT)"; fi
done
docker image inspect "$PG_IMAGE_REF" >/dev/null 2>&1 || docker pull -q "$PG_IMAGE_REF" >/dev/null
docker image inspect "$EDGE_IMAGE_REF" >/dev/null 2>&1 || docker pull -q "$EDGE_IMAGE_REF" >/dev/null
git -C "$REPO" cat-file -e "$R15_2_SHA^{commit}" && git -C "$REPO" cat-file -e "$R15_SHA^{commit}" \
	|| die "release commits $R15_2_SHA / $R15_SHA are not in this repository"

# Nothing inherited may redirect the drill tooling at real paths or pre-supply pins.
unset RELEASE_ID RELEASE_STATE EVIDENCE_DIR DRILL_ROOT DRILL_SOURCE_SHA EXPECTED_BFF_ID EXPECTED_STATIC_ID \
	PRIOR_BFF_ID PRIOR_STATIC_ID PRIOR_SHA EXPECTED_MIGRATION PROTOCOL_VERSION PROD_NETWORK PG_IMAGE \
	DRILL_ORIGIN_PORT MW_MAC_PORT ROLLBACK_AUTH_PROVIDERS ROLLBACK_AUTH_ALLOWED_SUBJECTS RESTORE_DRILL_TARGETS_FILE

# --------------------------------------------------------------------------------------------- layout
PREFIX="rehearsal-$(rand_hex 4)"
WORK="$REPO/.cache/hub-rehearsal/$PREFIX"
readonly PREFIX WORK
mkdir -p "$WORK/tmp"
chmod 700 "$WORK"
export TMPDIR="$WORK/tmp"
STATE="$WORK/state"; BACKUPS="$WORK/backups"; HUBROOT="$WORK/r15-2"; PRIORWT="$WORK/r15"; SRC="$WORK/pin"
ENVF="$WORK/env.hub"; LOGS="$WORK/logs"
CP="$PREFIX-hub"; PRIV_NET="${CP}_hub-private"; EGRESS_NET="${CP}_hub-egress"; PG_VOL="${CP}_hub-postgres"
DB_CT="$CP-db-1"; BFF_CT="$CP-bff-1"
TAG="hub-rehearsal-$(date -u +%Y%m%d)-${PREFIX#rehearsal-}"
LABEL_NAME="rh${PREFIX#rehearsal-}"
DRIVER_TAG=""
CREATED_IMAGES=()
mkdir -p "$STATE" "$BACKUPS" "$LOGS"
chmod 700 "$STATE" "$BACKUPS" "$LOGS"

# ---------------------------------------------------------------------------------------------- cleanup
drill_ids () { [ -d "$STATE/restore-drill" ] && find "$STATE/restore-drill" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; || true; }
cleanup () {
	local rc=$? id ct net vol img wt left=""
	set +e
	# bash may run this trap with the failing command's redirections still applied.
	exec 1>&8 2>&9
	say "cleanup: removing every resource this rehearsal created"
	for id in $(drill_ids); do
		for ct in $(docker ps -aq --filter "label=thelemar.hub.drill=$id"); do docker rm -f "$ct" >/dev/null; done
		for net in $(docker network ls -q --filter "label=thelemar.hub.drill=$id"); do docker network rm "$net" >/dev/null; done
		for vol in $(docker volume ls -q --filter "label=thelemar.hub.drill=$id"); do docker volume rm "$vol" >/dev/null; done
		for img in "hub-restore-testbff:$id" "hub-restore-bffbase:$id"; do
			docker image inspect "$img" >/dev/null 2>&1 && docker rmi "$img" >/dev/null
		done
	done
	for ct in $(docker ps -aq --filter "name=^$PREFIX"); do docker rm -f "$ct" >/dev/null; done
	for net in $(docker network ls -q --filter "name=^$PREFIX"); do docker network rm "$net" >/dev/null; done
	for vol in $(docker volume ls -q --filter "name=^$PREFIX"); do docker volume rm "$vol" >/dev/null; done
	if [ -n "$DRIVER_TAG" ] && docker image inspect "$DRIVER_TAG" >/dev/null 2>&1; then docker rmi "$DRIVER_TAG" >/dev/null; fi
	for img in ${CREATED_IMAGES[@]+"${CREATED_IMAGES[@]}"}; do
		docker image inspect "$img" >/dev/null 2>&1 && docker rmi "$img" >/dev/null
	done
	[ -L "$HUBROOT/node_modules" ] && rm -f "$HUBROOT/node_modules"
	for wt in "$SRC" "$HUBROOT" "$PRIORWT"; do
		[ -d "$wt" ] && git -C "$REPO" worktree remove --force "$wt" >/dev/null 2>&1
	done
	git -C "$REPO" worktree prune
	rm -rf "$WORK"
	left="$(docker ps -a --format '{{.Names}}' | grep -E "^$PREFIX|^hub-restore-.*($(drill_ids_re))" || true)"
	left="$left$(docker network ls --format '{{.Name}}' | grep "^$PREFIX" || true)"
	left="$left$(docker volume ls --format '{{.Name}}' | grep "^$PREFIX" || true)"
	left="$left$(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$PREFIX|^$DRIVER_TAG\$" || true)"
	left="$left$(git -C "$REPO" worktree list | grep "$PREFIX" || true)"
	if [ -n "$left" ]; then
		printf 'LEFTOVER rehearsal resources:\n%s\n' "$left" >&2
		[ "$rc" != 0 ] || rc=3
	else
		say "cleanup verified: no container, network, volume, image tag, worktree or file named $PREFIX remains"
	fi
	exit "$rc"
}
DRILL_IDS_SEEN=""
drill_ids_re () { [ -n "$DRILL_IDS_SEEN" ] && printf '%s' "$DRILL_IDS_SEEN" || printf 'no-drill-id'; }
exec 8>&1 9>&2
trap cleanup EXIT
trap 'exit 130' INT TERM

build_image () { # build_image TAG CONTEXT DOCKERFILE [build-arg...]
	local tag="$1" ctx="$2" file="$3"; shift 3
	local args=() a
	for a in "$@"; do args+=(--build-arg "$a"); done
	CREATED_IMAGES+=("$tag")
	DOCKER_BUILDKIT=1 docker build --pull=false -q -f "$ctx/$file" ${args[@]+"${args[@]}"} -t "$tag" "$ctx" \
		>"$LOGS/build-${tag//[:\/]/_}.log" 2>&1 || { tail -n 30 "$LOGS/build-${tag//[:\/]/_}.log" >&2; die "image build $tag failed"; }
	ok "built $tag = $(image_id "$tag")"
}

env_value () { awk -F= -v k="$1" '$1 == k {sub(/^[^=]*=/, ""); print}' "$ENVF"; }
metric_age () { # prints hub_last_restore_drill_age_seconds from the fake production BFF (no secret printed)
	local hdr="$WORK/tmp/metrics.hdr" out="$WORK/tmp/metrics.out"
	( umask 077; printf 'Authorization: Bearer %s\n' "$(env_value HUB_METRICS_TOKEN)" >"$hdr" )
	curl -fsS --max-time 15 -H @"$hdr" -o "$out" "$METRICS_URL"
	rm -f "$hdr"
	awk '$1 == "hub_last_restore_drill_age_seconds" {print $2}' "$out"
	cp "$out" "$WORK/tmp/metrics.last"; rm -f "$out"
}
# monitor-host.sh's own metric assertion, extracted verbatim (read_metric/assert_max_metric/fail) so the
# rehearsal checks the restore-drill age exactly as the host monitor does.
write_monitor_assertion () {
	{
		printf '#!/bin/sh\nset -eu\nmetrics_file="$1"\n'
		awk '/^fail \(\) \{/,/^\}/' "$SCRIPT_DIR/monitor-host.sh"
		awk '/^read_metric \(\) \{/,/^\}/' "$SCRIPT_DIR/monitor-host.sh"
		awk '/^assert_max_metric \(\) \{/,/^\}/' "$SCRIPT_DIR/monitor-host.sh"
		grep -E '^assert_max_metric hub_last_restore_drill_age_seconds [0-9]+$' "$SCRIPT_DIR/monitor-host.sh"
		printf "printf 'monitor-host.sh assertion passed: hub_last_restore_drill_age_seconds <= %s\\\\n'\n" "$MONITOR_LIMIT"
	} >"$WORK/monitor-assert.sh"
	chmod 700 "$WORK/monitor-assert.sh"
	grep -q "assert_max_metric hub_last_restore_drill_age_seconds $MONITOR_LIMIT" "$WORK/monitor-assert.sh" \
		|| die "monitor-host.sh no longer asserts hub_last_restore_drill_age_seconds <= $MONITOR_LIMIT"
}
monitor_assert () { metric_age >/dev/null && sh "$WORK/monitor-assert.sh" "$WORK/tmp/metrics.last"; }
psql_prod () { docker exec -i "$DB_CT" psql -X -v ON_ERROR_STOP=1 -U hub_owner -d hub -tA "$@"; }

expect_stop () { # expect_stop LABEL PATTERN CMD...: the command must fail and print PATTERN (red-first)
	local label="$1" pattern="$2" out="$WORK/tmp/expect.out" rc=0; shift 2
	"$@" >"$out" 2>&1 || rc=$?
	sed 's/^/    | /' "$out"
	[ "$rc" != 0 ] || die "INVARIANT NOT ENFORCED: $label succeeded"
	grep -Eq "$pattern" "$out" || die "$label stopped (exit $rc) but not with /$pattern/"
	ok "expected STOP observed: $label (exit $rc)"
}
finish_red () { # the break must leave no credit behind
	local age; age="$(metric_age)"
	[ "$age" = "-1" ] || die "a broken drill landed credit: hub_last_restore_drill_age_seconds=$age"
	ok "no credit landed: hub_last_restore_drill_age_seconds=$age"
	say "RED-FIRST PASS ($BREAK): the tooling stopped and nothing was recorded"
	exit 0
}

# ------------------------------------------------------------------------------------------ worktrees
say "rehearsal $PREFIX (work $WORK)"
( umask 022
	git -C "$REPO" worktree add -q --detach "$HUBROOT" "$R15_2_SHA"
	git -C "$REPO" worktree add -q --detach "$PRIORWT" "$R15_SHA"
	git -C "$REPO" worktree add -q --detach "$SRC" HEAD )
ok "worktrees: r15.2 $R15_2_SHA (production checkout/HUB_ROOT), r15 $R15_SHA, pin base $(git -C "$SRC" rev-parse HEAD)"

# ------------------------------------------------------------------------------------- release images
say "building the r15.2 release images and the preserved r15 BFF/static from their release sources"
build_image "$PREFIX-bff:release" "$HUBROOT" server/Dockerfile "VCS_REF=$R15_2_SHA" "VERSION=$TAG" "NPM_REGISTRY=$NPM_REGISTRY"
build_image "$PREFIX-static:release" "$HUBROOT" deploy/hub/static.Dockerfile "NPM_REGISTRY=$NPM_REGISTRY"
build_image "$PREFIX-ops:release" "$HUBROOT" server/ops.Dockerfile "VCS_REF=$R15_2_SHA" "VERSION=$TAG"
build_image "$PREFIX-bff:prior" "$PRIORWT" server/Dockerfile "VCS_REF=$R15_SHA" "VERSION=$R15_TAG-$PREFIX" "NPM_REGISTRY=$NPM_REGISTRY"
build_image "$PREFIX-static:prior" "$PRIORWT" deploy/hub/static.Dockerfile "NPM_REGISTRY=$NPM_REGISTRY"
BFF_ID="$(image_id "$PREFIX-bff:release")"; STATIC_ID="$(image_id "$PREFIX-static:release")"
OPS_ID="$(image_id "$PREFIX-ops:release")"
PRIOR_BFF="$(image_id "$PREFIX-bff:prior")"; PRIOR_STATIC="$(image_id "$PREFIX-static:prior")"

# --------------------------------------------------------------------------------- throwaway pin commit
say "pin commit: registry target $TAG (r15.2 source, ledger and migrations; local image pins; local prior r15 pins)"
python3 - "$SRC/server/src/restore-drill-targets.json" "$TAG" "$LABEL_NAME" "$R15_2_TAG" "$BFF_ID" "$STATIC_ID" \
	"$PRIOR_BFF" "$PRIOR_STATIC" <<'PY'
import json, sys
path, tag, label, base_tag, bff, static, prior_bff, prior_static = sys.argv[1:]
with open(path, encoding="utf-8") as handle:
	registry = json.load(handle)
base = next(t for t in registry["targets"] if t["releaseTag"] == base_tag)
target = json.loads(json.dumps(base))
target.update({"releaseTag": tag, "label": label, "bffImageId": bff, "staticImageId": static})
# The copied r15 pins name host-only images; pin the locally built preserved r15 pair instead.
target["previousRelease"].update({"bffImageId": prior_bff, "staticImageId": prior_static})
registry["targets"].append(target)
with open(path, "w", encoding="utf-8") as handle:
	handle.write(json.dumps(registry, indent="\t") + "\n")
PY
git -C "$SRC" add server/src/restore-drill-targets.json
git -C "$SRC" -c user.name=rehearsal -c user.email=rehearsal@invalid -c commit.gpgsign=false \
	commit -q --no-verify -m "rehearsal: throwaway pin of $TAG (never on a branch)"
PIN_SHA="$(git -C "$SRC" rev-parse HEAD)"
DRIVER_TAG="hub-recovery-driver:${PIN_SHA:0:12}"
ok "pin commit $PIN_SHA (detached; unreachable once the worktree is removed)"

# ----------------------------------------------------------------------------------- fake production
say "fake production $CP: PostgreSQL 17.6, migrations, grants, platform operator, release BFF"
( umask 077
	{
		printf 'HUB_POSTGRES_PASSWORD=%s\n' "$(rand_hex 24)"
		printf 'HUB_RUNTIME_DB_PASSWORD=%s\n' "$(rand_hex 24)"
		printf 'HUB_BACKUP_DB_PASSWORD=%s\n' "$(rand_hex 24)"
		printf 'HUB_OPERATIONS_DB_PASSWORD=%s\n' "$(rand_hex 24)"
		printf 'HUB_COOKIE_SECRET=%s\nHUB_CSRF_SECRET=%s\nHUB_INVITE_TOKEN_SECRET=%s\n' "$(rand_hex 32)" "$(rand_hex 32)" "$(rand_hex 32)"
		printf 'HUB_METRICS_TOKEN=%s\n' "$(rand_hex 32)"
		printf 'HUB_BACKUP_ENCRYPTION_KEY=%s\n' "$(openssl rand -base64 32)"
		printf 'HUB_PUBLIC_DOMAIN=localhost\nHUB_AUTH_PROVIDERS=github\nHUB_CAMPAIGN_RULES_POLICY_ENABLED=true\n'
		printf 'HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true\n'
		printf 'GITHUB_CLIENT_ID=rehearsal-client\nGITHUB_CLIENT_SECRET=%s\n' "$(rand_hex 16)"
	} >"$ENVF" )
chmod 600 "$ENVF"
penv () { # penv FILE KEY=VALUE...: a 0600 env file for one container (values never printed)
	local f="$1"; shift
	( umask 077; printf '%s\n' "$@" >"$f" )
}
docker network create --internal "$PRIV_NET" >/dev/null
docker network create "$EGRESS_NET" >/dev/null
docker volume create "$PG_VOL" >/dev/null
penv "$WORK/db.env" "POSTGRES_DB=hub" "POSTGRES_USER=hub_owner" \
	"POSTGRES_PASSWORD=$(env_value HUB_POSTGRES_PASSWORD)" \
	"HUB_RUNTIME_DB_PASSWORD=$(env_value HUB_RUNTIME_DB_PASSWORD)" \
	"HUB_BACKUP_DB_PASSWORD=$(env_value HUB_BACKUP_DB_PASSWORD)" \
	"HUB_OPERATIONS_DB_PASSWORD=$(env_value HUB_OPERATIONS_DB_PASSWORD)"
docker create --name "$DB_CT" --label "com.docker.compose.project=$CP" --label com.docker.compose.service=db \
	--network "$PRIV_NET" --network-alias db --env-file "$WORK/db.env" \
	--mount "type=volume,src=$PG_VOL,dst=/var/lib/postgresql/data" --pull never "$PG_IMAGE_REF" >/dev/null
rm -f "$WORK/db.env"
docker cp "$HUBROOT/deploy/hub/init-roles.sh" "$DB_CT:/docker-entrypoint-initdb.d/10-hub-roles.sh" >/dev/null
docker start "$DB_CT" >/dev/null
for _ in $(seq 1 90); do
	docker exec "$DB_CT" pg_isready -q -h 127.0.0.1 -U hub_owner -d hub 2>/dev/null && break
	sleep 2
done
docker exec "$DB_CT" pg_isready -q -h 127.0.0.1 -U hub_owner -d hub || die "fake production PostgreSQL did not start"
ok "db $DB_CT (alias db on $PRIV_NET, compose project $CP)"
owner_url="postgresql://hub_owner:$(env_value HUB_POSTGRES_PASSWORD)@db:5432/hub"
penv "$WORK/migrate.env" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false"
docker run --rm --name "$PREFIX-migrate" --network "$PRIV_NET" --env-file "$WORK/migrate.env" --pull never \
	"$PREFIX-bff:release" node server/scripts/migrate.mjs >"$LOGS/migrate.log" 2>&1 || { cat "$LOGS/migrate.log" >&2; die "migrate failed"; }
penv "$WORK/grant.env" "DATABASE_URL=$owner_url" "HUB_DATABASE_SSL=false" \
	"HUB_RUNTIME_DB_ROLE=hub_runtime" "HUB_RUNTIME_DB_PASSWORD=$(env_value HUB_RUNTIME_DB_PASSWORD)" \
	"HUB_BACKUP_DB_ROLE=hub_backup" "HUB_BACKUP_DB_PASSWORD=$(env_value HUB_BACKUP_DB_PASSWORD)" \
	"HUB_OPERATIONS_DB_ROLE=hub_operations" "HUB_OPERATIONS_DB_PASSWORD=$(env_value HUB_OPERATIONS_DB_PASSWORD)"
docker run --rm --name "$PREFIX-grant-roles" --network "$PRIV_NET" --env-file "$WORK/grant.env" --pull never \
	"$PREFIX-bff:release" node server/scripts/grant-roles.mjs >"$LOGS/grant.log" 2>&1 || { cat "$LOGS/grant.log" >&2; die "grant-roles failed"; }
rm -f "$WORK/migrate.env" "$WORK/grant.env"
ok "real migrations applied through $(psql_prod -c "SELECT max(version) FROM hub.schema_migrations") and roles granted (release images)"
psql_prod >/dev/null <<'SQL'
BEGIN;
INSERT INTO hub.accounts (id, display_name) VALUES ('8d3c7a1e-0000-4000-8000-00000000a001', 'Rehearsal Operator');
INSERT INTO hub.external_identities (id, account_id, provider, provider_subject)
	VALUES ('8d3c7a1e-0000-4000-8000-00000000d001', '8d3c7a1e-0000-4000-8000-00000000a001', 'github', 'rehearsal-operator');
INSERT INTO hub.account_entitlements (id, account_id, entitlement_name, source)
	VALUES ('8d3c7a1e-0000-4000-8000-00000000e001', '8d3c7a1e-0000-4000-8000-00000000a001', 'platform:operate', 'rehearsal-seed');
COMMIT;
SQL
ok "seeded one active platform operator"

penv "$WORK/bff.env" "HUB_APP_ORIGIN=https://localhost:8443" "HUB_HOST=0.0.0.0" "HUB_PORT=5052" \
	"HUB_COOKIE_SECRET=$(env_value HUB_COOKIE_SECRET)" "HUB_CSRF_SECRET=$(env_value HUB_CSRF_SECRET)" \
	"HUB_INVITE_TOKEN_SECRET=$(env_value HUB_INVITE_TOKEN_SECRET)" "HUB_METRICS_TOKEN=$(env_value HUB_METRICS_TOKEN)" \
	"HUB_AUTH_PROVIDERS=github" "GITHUB_CLIENT_ID=rehearsal-client" "GITHUB_CLIENT_SECRET=$(env_value GITHUB_CLIENT_SECRET)" \
	"DATABASE_URL=postgresql://hub_runtime:$(env_value HUB_RUNTIME_DB_PASSWORD)@db:5432/hub" \
	"HUB_DATABASE_SSL=false" "HUB_TRUST_PROXY=127.0.0.1" "HUB_CAMPAIGN_RULES_POLICY_ENABLED=true"
docker create --name "$BFF_CT" --label "com.docker.compose.project=$CP" --label com.docker.compose.service=bff \
	--network "$EGRESS_NET" -p 127.0.0.1::5052 --read-only --tmpfs /tmp --env-file "$WORK/bff.env" --pull never \
	"$PREFIX-bff:release" >/dev/null
rm -f "$WORK/bff.env"
docker network connect --alias bff "$PRIV_NET" "$BFF_CT"
docker start "$BFF_CT" >/dev/null
METRICS_URL="http://$(docker port "$BFF_CT" 5052/tcp | head -n 1)/api/metrics"
for _ in $(seq 1 60); do
	curl -fsS --max-time 3 -o /dev/null "${METRICS_URL%/metrics}/ready" 2>/dev/null && break
	sleep 1
done
curl -fsS --max-time 5 -o /dev/null "${METRICS_URL%/metrics}/ready" || { docker logs --tail 30 "$BFF_CT" >&2; die "fake production BFF is not ready"; }
ok "release BFF $BFF_CT ready; metrics at $METRICS_URL (bearer token from env.hub, not shown)"

# ------------------------------------------------------------------------------- nightly + state.tsv
say "nightly: backup-encrypted.mjs in the release operations image (the timer's command)"
penv "$WORK/backup.env" \
	"DATABASE_URL=postgresql://hub_backup:$(env_value HUB_BACKUP_DB_PASSWORD)@db:5432/hub" \
	"HUB_OPERATIONS_DATABASE_URL=postgresql://hub_operations:$(env_value HUB_OPERATIONS_DB_PASSWORD)@db:5432/hub" \
	"HUB_BACKUP_ENCRYPTION_KEY=$(env_value HUB_BACKUP_ENCRYPTION_KEY)"
docker run --rm --name "$PREFIX-backup" --network "$PRIV_NET" --user "$(id -u):$(id -g)" --env-file "$WORK/backup.env" \
	--mount "type=bind,src=$BACKUPS,dst=/backups" --pull never "$PREFIX-ops:release" \
	sh -ec 'node server/scripts/backup-encrypted.mjs "/backups/hub-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"' \
	>"$LOGS/backup.log" 2>&1 || { cat "$LOGS/backup.log" >&2; die "backup failed"; }
rm -f "$WORK/backup.env"
ARCHIVE="$(find "$BACKUPS" -name 'hub-*.dump.enc' | head -n 1)"
[ -n "$ARCHIVE" ] || die "backup wrote no archive"
ok "archive $(basename "$ARCHIVE") mode $(stat -f '%Lp' "$ARCHIVE" 2>/dev/null || stat -c '%a' "$ARCHIVE") header $(head -c 7 "$ARCHIVE")"

RELEASE_DIR="$STATE/releases/$(date -u +%Y%m%dT%H%M%SZ)-$TAG-$$"
mkdir -p "$RELEASE_DIR"; chmod 700 "$STATE/releases" "$RELEASE_DIR"
( umask 077; {
	printf 'status\tsucceeded\ndry_run\tfalse\nrequested_tag\t%s\ntarget_sha\t%s\n' "$TAG" "$R15_2_SHA"
	printf 'candidate_image_0\t%s\ncandidate_image_1\t%s\ncandidate_image_2\t%s\n' "$BFF_ID" "$BFF_ID" "$BFF_ID"
	printf 'candidate_image_3\t%s\ncandidate_image_4\t%s\n' "$STATIC_ID" "$OPS_ID"
	printf 'deployed_bff_image_id\t%s\ndeployed_static_image_id\t%s\n' "$BFF_ID" "$STATIC_ID"
	printf 'previous_sha\t%s\nprevious_images_preserved\ttrue\n' "$R15_SHA"
	printf 'previous_image_2_id\t%s\nprevious_image_3_id\t%s\n' "$PRIOR_BFF" "$PRIOR_STATIC"
	printf 'previous_image_2_preservation_ref\t%s\nprevious_image_3_preservation_ref\t%s\n' "$PREFIX-bff:prior" "$PREFIX-static:prior"
} >"$RELEASE_DIR/state.tsv" )
ok "release state $(basename "$RELEASE_DIR")/state.tsv (0600; release.sh's preserved-image record for r15)"

# ----------------------------------------------------------------------------------- drill environment
export HUB_ROOT="$HUBROOT" HUB_ENV_FILE="$ENVF" BACKUP_DIR="$BACKUPS" STATE_ROOT="$STATE"
export RESTORE_DRILL_TARGET="$TAG" COMPOSE_PROJECT="$CP" DRILL_OPERATOR
export DRILL_EDGE_PORT="$EDGE_PORT" MW_DB_PORT="$MW_PORT" EDGE_IMAGE="$EDGE_IMAGE_REF"
export MONITOR_METRICS_URL="$METRICS_URL"
# Local rehearsal only: there is no production backup timer here to collide with.
export DRILL_ALLOW_TIMER_WINDOW=1
write_monitor_assertion
export MONITOR_CMD="curl -fsS --max-time 15 -H @$WORK/tmp/monitor.hdr -o $WORK/tmp/monitor.out $METRICS_URL && sh $WORK/monitor-assert.sh $WORK/tmp/monitor.out; rc=\$?; rm -f $WORK/tmp/monitor.out; exit \$rc"
( umask 077; printf 'Authorization: Bearer %s\n' "$(env_value HUB_METRICS_TOKEN)" >"$WORK/tmp/monitor.hdr" )
DRILL="$SRC/deploy/hub/restore-drill.sh"
RECORD="$SRC/deploy/hub/record-restore-drill.sh"
phase () { say "restore-drill.sh $*"; "$DRILL" "$@" 2>&1 | tee "$LOGS/phase-$1.out" | sed 's/^/    | /'; return "${PIPESTATUS[0]}"; }
expect_line () { # expect_line PHASE FIXED-TEXT: the phase's own output must contain this line fragment
	grep -qF -- "$2" "$LOGS/phase-$1.out" || die "restore-drill.sh $1 did not print: $2"
	ok "$1 printed: $2"
}

# ---------------------------------------------------------------------------------- recovery driver
say "recovery-driver.sh build + verify from the clean pin commit"
"$SRC/deploy/hub/recovery-driver.sh" build 2>&1 | sed 's/^/    | /'
[ "${PIPESTATUS[0]}" = 0 ] || die "recovery-driver.sh build failed"
BINDING="$("$SRC/deploy/hub/recovery-driver.sh" verify)" || die "recovery-driver.sh verify failed"
DRIVER_ID="${BINDING%%$'\t'*}"
[ "${BINDING#*$'\t'}" = "$PIN_SHA" ] || die "driver binding is for ${BINDING#*$'\t'}, not $PIN_SHA"
ok "verified never-deployed driver $DRIVER_TAG = $DRIVER_ID (source $PIN_SHA)"

# ------------------------------------------------------------------------------ metric before (red)
AGE_BEFORE="$(metric_age)"
ok "before: hub_last_restore_drill_age_seconds=$AGE_BEFORE"
[ "$AGE_BEFORE" = "-1" ] || die "expected -1 before any drill was recorded"
expect_stop "monitor-host.sh assertion before recording" 'hub_last_restore_drill_age_seconds is -1' monitor_assert

if [ "$BREAK" = wrong-driver ]; then
	say "BREAK wrong-driver: forge a self-consistent provenance naming the released operations image"
	python3 - "$STATE/recovery-driver/$PIN_SHA" "$DRIVER_ID" "$OPS_ID" <<'PY'
import hashlib, json, os, sys
d, old, new = sys.argv[1:]
ev = json.load(open(os.path.join(d, "evidence.json"))); ev["imageId"] = new
data = (json.dumps(ev, indent=2) + "\n").encode(); open(os.path.join(d, "evidence.json"), "wb").write(data)
man = json.load(open(os.path.join(d, "manifest.json"))); man["image"]["id"] = new
man["qualification"]["evidenceSha256"] = hashlib.sha256(data).hexdigest()
open(os.path.join(d, "manifest.json"), "w").write(json.dumps(man, indent=2) + "\n")
b = open(os.path.join(d, "binding.tsv")).read().replace(old, new); open(os.path.join(d, "binding.tsv"), "w").write(b)
PY
	expect_stop "restore-drill.sh preflight with a forged driver" 'no verified never-deployed recovery driver|driver image revision label|recorded in release state' \
		"$DRILL" preflight
	finish_red
fi

# ------------------------------------------------------------------------------------- drill phases
T_START="$(date -u +%s)"
phase preflight || die "preflight failed"
DRILL_ID="$(cat "$STATE/restore-drill/current")"; DRILL_IDS_SEEN="$DRILL_ID"
# env.hub says true, but neither release's compose.hub.yml passes the stash switch through: both legs run it off.
expect_line preflight "BFF legs: HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false (as its compose.hub.yml runs it"
expect_line preflight "rollback leg: HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false (as its compose.hub.yml runs it)"
phase import || die "import failed"
phase validate || die "validate failed"
expect_line validate "BFF /api/meta: campaign.rules_policy.v1 advertised (switch true, as in production)"
expect_line validate "BFF /api/meta: party_stash.self_service_withdraw.v1 not advertised (stash switch false, rules switch true, as in production)"
phase baseline-before || die "baseline-before failed"
phase harness || die "harness failed"
if [ "${REHEARSAL_PLAYWRIGHT:-0}" = 1 ]; then
	# The three runbook specs from the r15.2 source, straight at the loopback edge (no tunnel needed locally).
	say "REAL: Playwright specs from $R15_2_SHA against https://localhost:$EDGE_PORT"
	[ -e "$HUBROOT/node_modules" ] || ln -s "$REPO/node_modules" "$HUBROOT/node_modules"
	pw_rc=0
	( cd "$HUBROOT" && HUB_TEST_AUTH_SECRET="$(cat "$STATE/restore-drill/$DRILL_ID/test-auth.secret")" \
		HUB_E2E_ORIGIN="https://localhost:$EDGE_PORT" npx playwright test --config playwright.hub.config.ts --reporter=line \
		test/e2e/hub/private-v1.spec.ts test/e2e/hub/private-v1-character-campaigns.spec.ts \
		test/e2e/hub/character-sheet-party-inventory.spec.ts ) 2>&1 | sed 's/^/    | /' || pw_rc=$?
	if [ "$pw_rc" != 0 ]; then phase playwright-failed || true; die "Playwright failed (drill recorded the safe failure)"; fi
	phase playwright-passed || die "playwright-passed failed"
else
	say "SIMULATED: the Mac Playwright run (three specs through the ssh tunnel) is not executed (REHEARSAL_PLAYWRIGHT=1 runs it)"
	phase playwright-passed || die "playwright-passed failed"
fi
phase rollback || die "rollback failed"
# r15's compose.hub.yml passes the switch through, so the rollback leg runs it as env.hub sets it (true), like r15.2.
expect_line rollback "prior r15 BFF /api/meta: campaign.rules_policy.v1 advertised (switch true, as in production)"
expect_line rollback "BFF (return) /api/meta: campaign.rules_policy.v1 advertised (switch true, as in production)"
expect_line rollback "prior r15 BFF /api/meta: party_stash.self_service_withdraw.v1 not advertised (stash switch false, rules switch true, as in production)"
expect_line rollback "BFF (return) /api/meta: party_stash.self_service_withdraw.v1 not advertised (stash switch false, rules switch true, as in production)"
if [ "$BREAK" != skip-baseline-after ]; then phase baseline-after || die "baseline-after failed"
else say "BREAK skip-baseline-after: baseline-after deliberately not run"; fi
phase cleanup || die "cleanup failed"
if [ "$BREAK" = skip-baseline-after ]; then
	expect_stop "restore-drill.sh finalize without baseline-after" "phase 'baseline-after' must be 'ok' first" "$DRILL" finalize
	expect_stop "assembler on a drill directory without baseline-after" 'baseline-after' \
		python3 "$SRC/deploy/hub/assemble-restore-drill-evidence.py" --drill-dir "$STATE/restore-drill/$DRILL_ID" \
		--registry "$SRC/server/src/restore-drill-targets.json" --binding "$STATE/recovery-driver/$PIN_SHA/binding.tsv" \
		--output "$WORK/tmp/forced-evidence.json"
	finish_red
fi
phase finalize || die "finalize failed"
EVIDENCE="$STATE/recovery-evidence/hub-restore-drill-$DRILL_ID.json"
SUMMARY="$STATE/recovery-evidence/hub-restore-drill-$DRILL_ID-summary.json"
ok "drill $DRILL_ID finalized in $(( $(date -u +%s) - T_START ))s; evidence sha256 $(sha256_of "$EVIDENCE")"
expect_stop "restore-drill.sh monitor before recording" 'hub_last_restore_drill_age_seconds=-1' "$DRILL" monitor

# --------------------------------------------------------------------------- record through a pty
record_via_pty () { # types the RECORD line computed independently from the evidence file
	python3 - "$RECORD" "$DRILL_ID" "$(sha256_of "$EVIDENCE")" <<'PY'
import os, pty, select, sys, time
script, drill_id, sha = sys.argv[1:]
expected = f"RECORD {drill_id} {sha}"
pid, fd = pty.fork()
if pid == 0:
	os.execv(script, [script, drill_id])
buf, sent, deadline = b"", False, time.time() + 600
while time.time() < deadline:
	r, _, _ = select.select([fd], [], [], 1)
	if fd in r:
		try:
			chunk = os.read(fd, 4096)
		except OSError:
			break
		if not chunk:
			break
		buf += chunk
		sys.stdout.write(chunk.decode(errors="replace")); sys.stdout.flush()
		if not sent and b"To proceed type exactly:  " + expected.encode() in buf and buf.rstrip().endswith(b">"):
			os.write(fd, (expected + "\n").encode()); sent = True
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
PY
}

if [ "$BREAK" = tamper-evidence ] || [ "$BREAK" = tamper-rebound ]; then
	say "BREAK $BREAK: edit the finalized evidence (drop the post-fixture baseline)"
	python3 - "$EVIDENCE" <<'PY' || die "could not tamper the evidence"
import json, sys
e = json.load(open(sys.argv[1]))
if not isinstance(e.get("postFixtureSnapshot"), dict):
	sys.exit("evidence has no postFixtureSnapshot to drop; the tamper would be ineffective")
del e["postFixtureSnapshot"]
json.dump(e, open(sys.argv[1], "w"), indent=2)
PY
	chmod 600 "$EVIDENCE"
	if [ "$BREAK" = tamper-rebound ]; then
		python3 - "$SUMMARY" "$(sha256_of "$EVIDENCE")" <<'PY'
import json, sys
s = json.load(open(sys.argv[1])); s["evidenceSha256"] = sys.argv[2]
json.dump(s, open(sys.argv[1], "w"), indent=2)
PY
		chmod 600 "$SUMMARY"
		expect_stop "record-restore-drill.sh with re-bound tampered evidence" 'no operational acknowledgement' record_via_pty
		grep -q 'after restore snapshot is required' "$STATE/restore-drill/$DRILL_ID/logs/record.log" \
			|| die "the finalizer refused the re-bound evidence for an unexpected reason"
		ok "the finalizer re-validated the evidence: 'after restore snapshot is required'"
	else
		expect_stop "record-restore-drill.sh with tampered evidence" 'does not bind this drill' record_via_pty
	fi
	[ "$(psql_prod -c "SELECT count(*) FROM hub.operational_runs WHERE job_type = 'restore_drill'")" = 0 ] \
		|| die "a restore_drill row exists after a refused record"
	ok "no hub.operational_runs restore_drill row was written"
	finish_red
fi

say "record-restore-drill.sh $DRILL_ID (typed confirmation through a pseudo-terminal)"
record_via_pty 2>&1 | sed 's/^/    | /'
[ "${PIPESTATUS[0]}" = 0 ] || die "record-restore-drill.sh failed"
ROWS="$(psql_prod -c "SELECT status || ' x' || count(*) FROM hub.operational_runs WHERE job_type = 'restore_drill' GROUP BY status")"
[ "$ROWS" = "succeeded x1" ] || die "expected exactly one succeeded restore_drill row, got '$ROWS'"
ok "production hub.operational_runs restore_drill rows: $ROWS"
expect_stop "record-restore-drill.sh a second time" 'already has an operational acknowledgement' record_via_pty

# --------------------------------------------------------------------------------------- after (green)
AGE_AFTER="$(metric_age)"
ok "after: hub_last_restore_drill_age_seconds=$AGE_AFTER"
python3 -c 'import sys; v=float(sys.argv[1]); sys.exit(0 if 0 <= v <= 3600 else 1)' "$AGE_AFTER" \
	|| die "expected a small non-negative age after recording, got $AGE_AFTER"
monitor_assert | sed 's/^/    | /'
[ "${PIPESTATUS[0]}" = 0 ] || die "monitor-host.sh assertion failed after recording"
phase monitor || die "restore-drill.sh monitor failed after recording"
say "REHEARSAL PASSED: metric $AGE_BEFORE -> $AGE_AFTER; drill $DRILL_ID; target $TAG; driver $DRIVER_ID"
