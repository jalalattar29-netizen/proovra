#!/usr/bin/env bash
# Exercises the same networkless renderer and read-only client mount as production.
set -euo pipefail
cd "$(dirname "$0")/../.."
export OFFICE_PREVIEW_IMAGE="${1:?image required}"
if [[ "$OFFICE_PREVIEW_IMAGE" != proovra-local-office:test ]]; then
  [[ "$OFFICE_PREVIEW_IMAGE" =~ @sha256:[a-f0-9]{64}$ ]]
  docker pull "$OFFICE_PREVIEW_IMAGE"
  test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$OFFICE_PREVIEW_IMAGE")" = "${2:?revision required}"
fi
project="officecheck-$(date +%s)-$$"
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'
dc() {
  docker compose -p "$project" -f scripts/release/office-check/compose.test.yml -f infra/office-preview/compose.yml "$@"
}
dc config -q
trap 'dc down -v || echo "Check test project cleanup: $project" >&2' EXIT
dc up -d --wait --wait-timeout 90 office-preview
dc run --no-deps --rm -T proovra-api
