#!/usr/bin/env bash
# PRODUCTION API + WORKER DEPLOY — server-side, owner-run, on the Production host.
#
#   GHCR_OWNER=<owner> RELEASE_SHA=<40-hex commit> IMAGE_TAG=sha-<first 7 of it> \
#     bash scripts/deploy-prod-pull.sh [--plan]
#   GHCR_OWNER=<owner> bash scripts/deploy-prod-pull.sh --rollback [--plan]
#
#   --plan      validate and print what WOULD be deployed; change nothing.
#   --rollback  redeploy the release that was running before the last deploy
#               (recorded in $STATE_DIR/previous-release by that deploy).
#   DEPLOY_ORDER=worker-first|api-first (env, optional) overrides the default
#               recreate order: worker-first for a deploy, api-first for a
#               rollback (see ORDER below).
#
# It pulls PREBUILT images (.github/workflows/deploy-images.yml) and recreates
# the containers. It does NOT build, does NOT run migrations and does NOT print
# any environment value. Migrations go FIRST, through the migration runbook
# (docs/operations/internal-grant-production-rollout.md); this script refuses to
# start an image whose schema requirements the database does not meet.
#
# IMMUTABILITY: the only tag CI publishes per commit is `sha-<7 hex>` (`main` and
# `latest` float). A tag can in principle be re-pushed, so the tag is never the
# proof: RELEASE_SHA is the full commit, the tag must be derived from it, and
# each pulled image's OCI `org.opencontainers.image.revision` label must equal it.
#
# ORDER: record the running release (rollback point) → check out the compose
# file at RELEASE_SHA → pull both images → verify revisions → runtime schema gate
# (from the NEW image, read-only) → recreate the FIRST service, wait healthy +
# /readyz → recreate the SECOND, wait healthy + /readyz → verify what is running.
#
# WORKER FIRST ON A DEPLOY (ROLLOUT-HANDOFF D2). The API writes rows the worker
# acts on. A NEW API beside an OLD worker lets the old worker act on a request
# it does not understand: an exchange package the new API stored as
# EXTERNAL_DISCLOSURE was built FULL_FORENSIC by the cdcb8aef8 worker (an
# over-disclosure), and a reserved package quota was metered twice
# (20281121130000 says "migration, then worker, then API"). An old worker
# cannot be changed, so the order is the fix. A NEW worker beside the OLD API
# only meets rows the old API wrote, which every new worker must read anyway.
# A ROLLBACK reverses it (API first): the old API stops writing what only the
# new worker understands before the old worker returns. DEPLOY_ORDER overrides
# both, for a release whose handoff names the other order.
#
# The whole body is ONE function, parsed before anything runs: `git checkout`
# below replaces this very file, and bash otherwise reads a script as it goes.

set -euo pipefail

main() {
  local MODE="deploy" PLAN_ONLY=0 arg
  for arg in "$@"; do
    case "${arg}" in
      --rollback) MODE="rollback" ;;
      --plan) PLAN_ONLY=1 ;;
      *) fail "unknown argument '${arg}' (expected --rollback and/or --plan)" ;;
    esac
  done

  local SCRIPT_DIR REPO_ROOT
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
  cd "${REPO_ROOT}"

  local COMPOSE_FILE="${COMPOSE_FILE:-infra/docker/docker-compose.prod.yml}"
  # The compose file interpolates DATABASE_URL, REDIS_URL, … from the server's
  # env file (/opt/proovra/app/.env); without --env-file they would be empty.
  local COMPOSE_ENV_FILE="${COMPOSE_ENV_FILE:-${REPO_ROOT}/.env}"
  local STATE_DIR="${STATE_DIR:-${REPO_ROOT}/.deploy-state}"
  local API_READY_URL="${API_READY_URL:-http://127.0.0.1:8080/readyz}"
  # AUD-023 — the worker is gated on READINESS (database, Redis, storage), as
  # the API is; /health is liveness only.
  # B8-F-305 — the worker publishes no host port (so it can run as N replicas):
  # its readiness is asked INSIDE each container (wait_healthy, below). An
  # explicit WORKER_READY_URL / WORKER_HEALTH_URL is still honoured as an extra
  # host-side check.
  local WORKER_HEALTH_URL="${WORKER_READY_URL:-${WORKER_HEALTH_URL:-}}"
  local HEALTH_TIMEOUT_S="${HEALTH_TIMEOUT_S:-180}"
  local API_SVC="proovra-api" WORKER_SVC="proovra-worker"

  [ -r "${COMPOSE_ENV_FILE}" ] ||
    fail "the compose env file ${COMPOSE_ENV_FILE} is not readable (set COMPOSE_ENV_FILE)."

  # OPS-009 / CRYPTO-004 — ONE VALUE PER KEY. Compose keeps the LAST occurrence of a
  # key and the in-process loaders keep the FIRST, so a repeated key means a host
  # script and a container can disagree on a signing identity or a hash secret, and
  # rotating the wrong occurrence does nothing. Refused before anything is pulled.
  # Names only; values are never printed.
  local dupes
  dupes="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=.*/\2/p' "${COMPOSE_ENV_FILE}" | sort | uniq -d | tr '\n' ' ')"
  [ -z "${dupes}" ] ||
    fail "the env file ${COMPOSE_ENV_FILE} sets these keys more than once: ${dupes% }. Compose keeps the last and the in-process loaders keep the first, so the effective value depends on the reader. Keep one line for each."

  # THE BITCOIN VERIFIER IS WORKER-ONLY. Both services load the shared env file
  # through env_file, which injects EVERY key into the container — so a verifier
  # setting or credential placed there reaches the API. Refused before anything
  # is pulled or restarted; names only, values are never printed.
  local VERIFIER_ENV_FILE="${BITCOIN_VERIFIER_ENV_FILE:-/opt/proovra/app/secrets/bitcoin-rpc/verifier.env}"
  local leaked
  leaked="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?(OTS_BITCOIN_[A-Z0-9_]+)[[:space:]]*=.*/\2/p' "${COMPOSE_ENV_FILE}" | sort -u | tr '\n' ' ')"
  [ -z "${leaked}" ] ||
    fail "the shared env file ${COMPOSE_ENV_FILE} carries worker-only Bitcoin verifier settings (${leaked% }) — the API would receive them. Move them to ${VERIFIER_ENV_FILE} (template: infra/docker/bitcoin-verifier.env.example); the RPC password belongs only in the file 'password' beside it."
  if [ -e "${VERIFIER_ENV_FILE}" ]; then
    [ -r "${VERIFIER_ENV_FILE}" ] ||
      fail "${VERIFIER_ENV_FILE} exists but is not readable by this user; docker compose must read it to start the worker."
    ! grep -Eq '^[[:space:]]*(export[[:space:]]+)?OTS_BITCOIN_RPC_PASSWORD[[:space:]]*=' "${VERIFIER_ENV_FILE}" ||
      fail "${VERIFIER_ENV_FILE} sets OTS_BITCOIN_RPC_PASSWORD — the password must be only the read-only file '$(dirname "${VERIFIER_ENV_FILE}")/password' (it would otherwise appear in docker inspect)."
    if grep -Eq '^[[:space:]]*(export[[:space:]]+)?OTS_BITCOIN_VERIFY_ENABLED[[:space:]]*=[[:space:]]*"?true"?[[:space:]]*$' "${VERIFIER_ENV_FILE}"; then
      [ -s "$(dirname "${VERIFIER_ENV_FILE}")/password" ] ||
        fail "Bitcoin verification is enabled in ${VERIFIER_ENV_FILE} but '$(dirname "${VERIFIER_ENV_FILE}")/password' is missing or empty."
    fi
  fi

  # B8-F-305 — N worker replicas need N identities. WORKER_ID in the shared env
  # file would give every replica the same lease row, hiding a dead one.
  local WORKER_REPLICAS_SET
  WORKER_REPLICAS_SET="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?WORKER_REPLICAS[[:space:]]*=[[:space:]]*"?([0-9]+)"?[[:space:]]*$/\2/p' "${COMPOSE_ENV_FILE}" | tail -n 1)"
  if [ "${WORKER_REPLICAS_SET:-1}" -gt 1 ] && grep -Eq '^[[:space:]]*(export[[:space:]]+)?WORKER_ID[[:space:]]*=' "${COMPOSE_ENV_FILE}"; then
    fail "WORKER_REPLICAS=${WORKER_REPLICAS_SET} with WORKER_ID set in ${COMPOSE_ENV_FILE}: every replica would share one worker identity. Remove WORKER_ID (each container then uses its own hostname)."
  fi

  [[ "${GHCR_OWNER:-}" =~ ^[a-z0-9][a-z0-9-]{0,38}$ ]] ||
    fail "GHCR_OWNER is required and must be a lowercase GitHub owner (e.g. the repository owner)."

  if [ "${MODE}" = "rollback" ]; then
    [ -f "${STATE_DIR}/previous-release" ] ||
      fail "no recorded previous release at ${STATE_DIR}/previous-release — roll back by naming RELEASE_SHA + IMAGE_TAG explicitly."
    RELEASE_SHA="$(sed -n 's/^RELEASE_SHA=//p' "${STATE_DIR}/previous-release")"
    IMAGE_TAG="$(sed -n 's/^IMAGE_TAG=//p' "${STATE_DIR}/previous-release")"
  fi

  local SHA="${RELEASE_SHA:-}" TAG="${IMAGE_TAG:-}"
  validate_release "${SHA}" "${TAG}"
  export GHCR_OWNER IMAGE_TAG="${TAG}"

  local ORDER="${DEPLOY_ORDER:-}"
  if [ -z "${ORDER}" ]; then
    ORDER="worker-first"
    [ "${MODE}" = "rollback" ] && ORDER="api-first"
  fi
  case "${ORDER}" in
    worker-first | api-first) ;;
    *) fail "DEPLOY_ORDER must be 'worker-first' or 'api-first' (got '${ORDER}')." ;;
  esac
  local FIRST_SVC="${WORKER_SVC}" FIRST_URL="${WORKER_HEALTH_URL}" SECOND_SVC="${API_SVC}" SECOND_URL="${API_READY_URL}"
  if [ "${ORDER}" = "api-first" ]; then
    FIRST_SVC="${API_SVC}" FIRST_URL="${API_READY_URL}" SECOND_SVC="${WORKER_SVC}" SECOND_URL="${WORKER_HEALTH_URL}"
  fi

  local API_IMAGE="ghcr.io/${GHCR_OWNER}/proovra-api:${TAG}"
  local WORKER_IMAGE="ghcr.io/${GHCR_OWNER}/proovra-worker:${TAG}"

  echo "Selected release (${MODE}):"
  echo "  RELEASE_SHA  = ${SHA}"
  echo "  IMAGE_TAG    = ${TAG}"
  echo "  api image    = ${API_IMAGE}"
  echo "  worker image = ${WORKER_IMAGE}"
  echo "  compose file = ${COMPOSE_FILE} (checked out at ${SHA})"
  echo "  env file     = ${COMPOSE_ENV_FILE} (values never printed)"
  echo "  order        = ${ORDER} (${FIRST_SVC}, then ${SECOND_SVC})"

  # --- the rollback point: what is running NOW ---------------------------------
  local CUR_SHA="" CUR_TAG="" CUR_REF CUR_CID
  CUR_CID="$(compose ps -q "${API_SVC}" 2>/dev/null | head -n 1 || true)"
  if [ -n "${CUR_CID}" ]; then
    CUR_REF="$(docker inspect --format '{{.Config.Image}}' "${CUR_CID}")"
    CUR_TAG="${CUR_REF##*:}"
    CUR_SHA="$(image_revision "${CUR_REF}" || true)"
  fi
  if [[ "${CUR_SHA}" =~ ^[0-9a-f]{40}$ ]] && [ "${CUR_TAG}" = "sha-${CUR_SHA:0:7}" ]; then
    echo "Currently running: ${CUR_TAG} (${CUR_SHA}) — this is the rollback point."
  else
    echo "WARNING: the running ${API_SVC} is not an immutable release (tag '${CUR_TAG:-none}', revision '${CUR_SHA:-unknown}')."
    echo "         No rollback point can be recorded; a rollback must name RELEASE_SHA + IMAGE_TAG explicitly."
    CUR_SHA=""
  fi

  if [ "${PLAN_ONLY}" -eq 1 ]; then
    echo "PLAN ONLY — nothing pulled, checked out or restarted."
    return 0
  fi

  # A deploy records what it replaces; a rollback keeps that record (so a
  # second --rollback does not bounce back to the release that just failed).
  if [ "${MODE}" = "deploy" ] && [ -n "${CUR_SHA}" ] && [ "${CUR_SHA}" != "${SHA}" ]; then
    mkdir -p "${STATE_DIR}"
    printf 'RELEASE_SHA=%s\nIMAGE_TAG=%s\n' "${CUR_SHA}" "${CUR_TAG}" >"${STATE_DIR}/previous-release"
  fi
  # `bash …`: on the host the file is not executable (mode 644).
  ROLLBACK_HINT="GHCR_OWNER=${GHCR_OWNER} bash scripts/deploy-prod-pull.sh --rollback"

  # --- compose file at exactly the release commit -----------------------------
  git fetch --quiet --tags origin
  git diff --quiet HEAD -- ||
    fail "the server checkout has modified TRACKED files; refusing to overwrite them (review 'git status', then retry)."
  git cat-file -e "${SHA}^{commit}" 2>/dev/null ||
    fail "commit ${SHA} is not in the server checkout after 'git fetch' — is it pushed to origin?"
  local old_office="" old_project=""
  if [ "$MODE" = rollback ] && [ -f infra/office-preview/compose.yml ] && [ -n "$CUR_CID" ]; then
    old_project="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$CUR_CID")"
    if [[ "$old_project" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
      old_office="$(docker ps -q --filter "label=com.docker.compose.project=$old_project" --filter "label=com.docker.compose.service=office-preview")"
    fi
  fi
  git checkout --quiet --detach "${SHA}"

  # --- pull + prove the bytes are the release ---------------------------------
  compose pull "${API_SVC}" "${WORKER_SVC}"
  local ref rev
  for ref in "${API_IMAGE}" "${WORKER_IMAGE}"; do
    rev="$(image_revision "${ref}")"
    [ "${rev}" = "${SHA}" ] ||
      fail "${ref} carries revision '${rev}', not ${SHA} — the tag does not point at this release."
    echo "  verified ${ref} revision=${rev} digest=$(docker image inspect --format '{{join .RepoDigests ","}}' "${ref}")"
  done

  # Resolve the reviewed release tag once. Pin the exact pulled manifest in Compose.
  local office_file=infra/office-preview/compose.yml office_ref="" office_repo
  local -a office_args=()
  if [ -f "$office_file" ]; then
    office_repo="ghcr.io/${GHCR_OWNER}/proovra-office-preview"
    docker pull "$office_repo:$TAG"
    office_ref="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$office_repo:$TAG" |
      awk -v prefix="$office_repo@" 'index($0,prefix)==1 {print;exit}')"
    [[ "${office_ref#*@}" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "No Office digest for $TAG"
    [ "$(image_revision "$office_ref")" = "$SHA" ] || fail "Wrong Office revision"
    export OFFICE_PREVIEW_IMAGE="$office_ref"
    docker compose --env-file "$COMPOSE_ENV_FILE" -f "$COMPOSE_FILE" -f "$office_file" config -q
  fi

  # --- the database must already have what this image reads -------------------
  echo "Runtime schema gate (read-only, from the new image)..."
  compose run --rm --no-deps -T --entrypoint node "${API_SVC}" scripts/runtime-schema-gate.mjs ||
    fail "the database does not meet ${TAG}'s schema requirements — apply the migrations first. Nothing was restarted."

  # --- worker first on a deploy, API first on a rollback (ORDER above) --------
  # A failure of the FIRST service stops here: the second is never touched.
  # Start only immediately before the API. Schema checks must not create the IPC volume.
  start_office() {
    [ -n "$office_ref" ] || return 0
    office_args=(-f "$office_file")
    compose up -d --no-deps --wait --wait-timeout 90 office-preview
    local office_id
    office_id="$(compose ps -q office-preview)"
    [ -n "$office_id" ] && [ "$(docker inspect --format '{{.Image}}' "$office_id")" = "$(docker image inspect --format '{{.Id}}' "$office_ref")" ] || fail "Office digest mismatch"
  }
  if [ "$FIRST_SVC" = "$API_SVC" ]; then start_office; fi
  compose up -d --no-deps "${FIRST_SVC}"
  wait_healthy "${FIRST_SVC}" "${FIRST_URL}"
  if [ "$SECOND_SVC" = "$API_SVC" ]; then start_office; fi
  compose up -d --no-deps "${SECOND_SVC}"
  wait_healthy "${SECOND_SVC}" "${SECOND_URL}"

  local svc want cid running
  for svc in "${API_SVC}" "${WORKER_SVC}"; do
    want="${API_IMAGE}"
    [ "${svc}" = "${WORKER_SVC}" ] && want="${WORKER_IMAGE}"
    # B8-F-305 — every container of the service (a scaled worker has N), not
    # one id: each must run the release image.
    local cids
    cids="$(compose ps -q "${svc}")"
    [ -n "${cids}" ] || fail "${svc} has no container after 'up'."
    for cid in ${cids}; do
      running="$(docker inspect --format '{{.Config.Image}}' "${cid}")"
      [ "${running}" = "${want}" ] || fail "${svc} container ${cid} is running '${running}', expected '${want}'."
    done
  done

  if [ -n "$office_ref" ]; then
    for cid in $(compose ps -q "$API_SVC"); do
      docker exec "$cid" node -e '
        if(process.env.PROOVRA_OFFICE_PREVIEW !== "1") process.exit(1);
        const s=require("node:net").connect("/run/proovra-office/office.sock");
        s.setTimeout(5000,()=>process.exit(1));
        s.on("error",()=>process.exit(1));
        s.on("connect",()=>s.end());
      ' || fail "Office socket inaccessible from API"
    done
  fi
  if [ ! -f "$office_file" ] && [[ "$old_office" =~ ^[0-9a-f]{12,64}$ ]]; then
    docker stop "$old_office" || echo "WARNING: check retired Office service"
  fi
  mkdir -p "${STATE_DIR}"
  printf '%s %s %s -> %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${MODE}" "${CUR_TAG:-unknown}" "${TAG}" >>"${STATE_DIR}/history.log"
  record_release "${MODE}" "${SHA}" "${TAG}" "${API_IMAGE}" "${WORKER_IMAGE}"
  warn_unattended "${REPO_ROOT}"
  echo ""
  echo "DEPLOY SUCCEEDED: ${API_SVC} + ${WORKER_SVC} at ${TAG} (${SHA})."
  if [ -n "${CUR_SHA}" ] && [ "${CUR_SHA}" != "${SHA}" ]; then
    echo "Rollback (code only; migrations are forward-only): ${ROLLBACK_HINT}"
  fi
}

ROLLBACK_HINT=""

# OPS-015 — THE RELEASE RECORD. One line per deploy naming the web, API and worker
# builds, so "what was live on this date" has an answer. Web deploys on its own
# through Vercel, so its build is read from its health route when WEB_HEALTH_URL
# names it, and a difference is said out loud. A deploy is not failed over this:
# the API and worker are already up, and web normally leads.
record_release() {
  local mode="$1" sha="$2" tag="$3" api_image="$4" worker_image="$5" web="" note=""
  if [ -n "${WEB_HEALTH_URL:-}" ]; then
    web="$(curl -fsS --max-time 10 "${WEB_HEALTH_URL}" 2>/dev/null | sed -nE 's/.*"revision":"([0-9a-f]{40})".*/\1/p' || true)"
    if [ -z "${web}" ]; then
      note="the web build could not be read from WEB_HEALTH_URL"
    elif [ "${web}" != "${sha}" ]; then
      note="web is at ${web}, not this release"
    fi
  else
    note="WEB_HEALTH_URL is not set, so the web build is not recorded"
  fi
  [ -z "${note}" ] || echo "WARNING: ${note}."
  printf '{"deployedAtUtc":"%s","mode":"%s","api":"%s","worker":"%s","web":"%s","imageTag":"%s","apiDigest":"%s","workerDigest":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${mode}" "${sha}" "${sha}" "${web}" "${tag}" \
    "$(docker image inspect --format '{{join .RepoDigests ","}}' "${api_image}")" \
    "$(docker image inspect --format '{{join .RepoDigests ","}}' "${worker_image}")" \
    >>"${STATE_DIR}/releases.jsonl"
}

# What a deploy cannot fix but must not hide (OPS-004, OPS-007).
warn_unattended() {
  local root="$1"
  local backup_cid backup_state
  backup_cid="$(compose --profile backup ps -q pg-backup 2>/dev/null | head -n 1 || true)"
  if [ -z "${backup_cid}" ]; then
    echo "WARNING: the pg-backup service is not running. See docs/runbooks/disaster-recovery.md."
  else
    # OPS closure — a container that exists is not a backup that works: one
    # that keeps restarting (e.g. a client image older than the server) is said.
    backup_state="$(docker inspect --format '{{.State.Status}} {{.RestartCount}}' "${backup_cid}" 2>/dev/null || echo "unknown 0")"
    case "${backup_state}" in
      "running 0") ;;
      *) echo "WARNING: the pg-backup service is not healthy (state/restarts: ${backup_state}). Read its log: docker compose --profile backup logs pg-backup. See docs/runbooks/disaster-recovery.md." ;;
    esac
  fi
  [ -f "${root}/infra/caddy/Caddyfile" ] ||
    echo "WARNING: infra/caddy/Caddyfile is not a file on this host, so the edge cannot be rebuilt from here. See infra/caddy/Caddyfile.example."
}

fail() {
  echo "ERROR: $*" >&2
  if [ -n "${ROLLBACK_HINT}" ]; then
    echo "If containers were already recreated, the previous release is one command away: ${ROLLBACK_HINT}" >&2
  fi
  exit 1
}

validate_release() {
  local sha="$1" tag="$2"
  [ -n "${tag}" ] || fail "IMAGE_TAG is required (sha-<first 7 hex of RELEASE_SHA>)."
  case "${tag}" in
    latest | main | master | stable | prod | production)
      fail "IMAGE_TAG '${tag}' is a moving tag; deploy an immutable sha-<7 hex> release." ;;
  esac
  [[ "${sha}" =~ ^[0-9a-f]{40}$ ]] || fail "RELEASE_SHA must be the full 40-hex commit SHA being deployed."
  [ "${tag}" = "sha-${sha:0:7}" ] ||
    fail "IMAGE_TAG '${tag}' does not name RELEASE_SHA; it must be exactly sha-${sha:0:7} (the tag CI publishes for that commit)."
}

# Every compose call names the env file and the compose file (main's locals).
compose() {
  docker compose --env-file "${COMPOSE_ENV_FILE}" -f "${COMPOSE_FILE}" "${office_args[@]}" "$@"
}

image_revision() {
  docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$1"
}

wait_healthy() {
  # B8-F-305 — a scaled service has several containers; ALL must be healthy.
  local svc="$1" url="$2" cids cid status i all
  cids="$(compose ps -q "${svc}")"
  [ -n "${cids}" ] || fail "${svc} has no container after 'up'."
  for ((i = 1; i <= HEALTH_TIMEOUT_S; i++)); do
    all="healthy"
    for cid in ${cids}; do
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${cid}")"
      [ "${status}" = "unhealthy" ] && break 2
      [ "${status}" = "healthy" ] || all="${status}"
    done
    status="${all}"
    if [ "${status}" = "healthy" ]; then
      if [ -n "${url}" ]; then
        if curl -fsS --max-time 5 -o /dev/null "${url}"; then
          echo "  ${svc} healthy after ${i}s (${url} OK)."
          return 0
        fi
      elif ready_in_each "${cids}"; then
        # No host URL (the worker publishes no port): readiness asked inside
        # every container, the same probe its healthcheck runs.
        echo "  ${svc} healthy after ${i}s ($(printf '%s\n' ${cids} | wc -l | tr -d ' ') container(s), /readyz OK in each)."
        return 0
      fi
    fi
    sleep 1
  done
  fail "${svc} did not become healthy within ${HEALTH_TIMEOUT_S}s (last health: ${status})."
}

# B8-F-305 — /readyz inside each container, on the port that container serves.
ready_in_each() {
  local cid
  for cid in $1; do
    docker exec "${cid}" sh -c 'wget -qO- "http://localhost:${WORKER_PORT:-8090}/readyz" >/dev/null' || return 1
  done
}

main "$@"
