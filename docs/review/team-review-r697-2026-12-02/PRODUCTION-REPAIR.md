# Production repair — review insert drift (for approval; NOT applied)

**Status:** prepared and tested locally. Nothing here has been run against production. Every step
marked **WRITES** needs the owner's explicit approval at the time.

## The two defects (owner's read-only diagnostic, 2026-12-02)

| Table | Production fact | Effect | Repair (migration `20281202090000_review_insert_drift_repair`) |
|---|---|---|---|
| `saved_search_views` | Legacy `"teamId"`, `"createdByUserId"`, `"queryJson"` (uuid/uuid/jsonb, NOT NULL, no default) and `"createdAt"`, `"updatedAt"` (defaults) beside the mapped `team_id`, `created_by_user_id`, `query_json`, `created_at`, `updated_at`. FKs on both sets. No triggers. 0 rows. | Prisma writes only the mapped columns. `"teamId"` stays NULL → 23502 → P2011 (Sentry 165133362). | **A.** Relax NOT NULL on `"teamId"`, `"createdByUserId"`, `"queryJson"` only (nothing dropped), under the preconditions below. **B.** Ensure unique `(team_id, created_by_user_id, name)`. |
| `workspace_governance_policies` | `metadata_redaction_default` jsonb NOT NULL, no default; schema `Json?` (NULL = no override = default redaction policy). No FKs. 0 rows. | The first policy create leaves it NULL → 23502 → P2011 (Sentry 165134509). | **C.** Restore nullability (no default invented, no value changed). **D.** Ensure unique `team_id` and the `team_id` / `updated_by_user_id` FKs. |

**Root cause.** The production tables predate the migrations that create them: `CREATE TABLE IF NOT
EXISTS` skipped them. Later repairs added the snake_case columns beside the camelCase ones. The
type repair of `metadata_redaction_default` (boolean → jsonb, `20270906060000`) kept an old NOT
NULL. Neither release check looked at this. The schema audit compared no defaults, ignored unmapped
columns, and rated "optional in the schema, NOT NULL in the database" LOW. The release gate checks
declared objects only.

## Why non-destructive now, the drop later

The migration is a **REPAIR**: it removes nothing. Relaxing NOT NULL on an unmapped column is
enough to unblock the inserts, cannot break any running or older build, and leaves every legacy
column, FK and value in place for review. The physical removal of the five duplicates is a
separate **CONTRACT_DROP** for a later release, prepared as a reviewed draft
(`saved-search-views-legacy-contract-drop.draft.sql`, beside this file; not in the migrations
tree). This follows the Point 4 precedent (`20271112000000` repair, then `20271117000000` drop),
and the migration-inventory governance refuses a REPAIR that removes objects.

**Compatibility.** 69768d37b and this change set never read or write the legacy columns. Prisma
maps only the snake_case ones. After the repair, new rows leave the duplicates NULL, which the
contract draft accepts. The mapped columns keep their NOT NULL and FKs.

## Preconditions the migration enforces itself

A refusal RAISES inside the migration's transaction and changes nothing.

- A legacy duplicate is relaxed only if its mapped twin exists with the same type.
- No duplicate `(team_id, created_by_user_id, name)` and no duplicate policy `team_id`, if the
  unique index must be created.
- No policy row references a missing team or user, if an FK must be added.

On a database built from the migrations every block is a no-op.

The later contract draft adds its own preconditions: each remaining duplicate is NULL or equal to
its twin; nothing but its default and its own single-column FK depends on it; the mapped FKs exist.

**Proven locally:**

| Evidence | Result |
|---|---|
| `services/api/test/review-insert-drift-repair.integration.test.ts` (8 tests, real PostgreSQL) | REPAIR: no-op on the clean shape; on the production drift the code's inserts fail before and succeed after, nothing is removed, idempotent; refuses (schema unchanged) on duplicate policies; the gate fails before and passes after. CONTRACT draft, after the repair: retires the duplicates and keeps rows (NULL or equal duplicates); refuses (schema unchanged) on a differing value and on an index over a duplicate |
| Isolated drift DB (`proovra_ty_drift`: all migrations, then `test/fixtures/production-review-insert-drift-2026-12-02.sql`) | its diagnostic matches production's NOT NULL / no-default set and constraint set |
| Real API, before the repair | 500 on the first saved view (log `db.column = "teamId"`) and on the first policy (`metadata_redaction_default`) |
| `safe-migrate deploy`, then after the repair | view saves, reads back, duplicate refused; policy v1 → v2 with a NULL redaction override; the full first-create spec passes |
| Extended `full-production-schema-audit.mjs` | before: CRITICAL `EXTRA_REQUIRED_COLUMN` ×3 + `REQUIRED_DB_OPTIONAL_PRISMA_NO_DEFAULT`; after: none of these |
| `runtime-schema-gate.mjs` | before: FAIL (exit 12) naming `20281202090000_review_insert_drift_repair`; after: PASS (116) |

## Release interaction

This change set contains the migration and two new runtime-schema requirements. The automatic
release never migrates. After an approved push:

1. CI, then images, then `backend-release`.
2. The backend release takes its backup, then **refuses before change** at the runtime schema gate:
   the two requirements are missing in production.
3. Production keeps running 69768d37b. The web continuation waits for the API.
4. The owner runs the migration (§3), then dispatches `release` (approval needed).

The deployment therefore cannot outrun the database prerequisite.

## Procedure (production host, deploy user, one shell)

### 0. Release variables

```bash
cd /opt/proovra/app && git fetch --tags origin
export GHCR_OWNER=jalalattar29-netizen
export RELEASE_SHA="$(git rev-parse origin/main)"      # must equal the approved head
export IMAGE_TAG="sha-${RELEASE_SHA:0:7}"
export PROJECT="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$(docker ps -qf name=proovra-api | head -n1)")"
export NEW_COMPOSE="/tmp/proovra-compose-${IMAGE_TAG}.yml"
git show "${RELEASE_SHA}:infra/docker/docker-compose.prod.yml" > "$NEW_COMPOSE"
export DC="docker compose -p $PROJECT --project-directory /opt/proovra/app/infra/docker -f $NEW_COMPOSE"
```

### 1. Read-only recheck (must match before anything is written)

```bash
git show "${RELEASE_SHA}:services/api/scripts/diagnose-insert-defaults.cjs" > /tmp/diagnose-insert-defaults.cjs
docker exec -i -w /app/services/api "$(docker ps -qf name=proovra-api | head -n1)" node - < /tmp/diagnose-insert-defaults.cjs > /tmp/insert-defaults-pre.json; echo "exit $?"
```

Expected in `/tmp/insert-defaults-pre.json`:

- `rowCount` 0 for both tables. If not 0, stop and send the file: the data rule still applies, but
  it must be reviewed.
- `tables.saved_search_views.columns`: `teamId` / `createdByUserId` / `queryJson` have the types
  of `team_id` / `created_by_user_id` / `query_json` (uuid, uuid, jsonb). If not, stop: the
  migration would refuse.
- `tables.saved_search_views.dependents`: record them (no action now; the later contract drop
  needs them to be only the two legacy FKs).
- `tables.*.indexes`: note whether `saved_search_views_team_user_name_uk` and
  `workspace_governance_policies_team_id_key` exist. If absent, the migration creates them.
- `migrations`: `20281202090000_review_insert_drift_repair` absent.

### 2. Backup

The refused release run has already taken one (`release/backend` status names it, for example
`proovra-<stamp>.dump`). Use its id. If more than an hour has passed, take a fresh one by the
standard procedure.

### 3. Migration — **WRITES the schema** (approval required)

```bash
export MIGRATE_BACKUP_ID=<the backup id from step 2>
$DC run --rm --no-deps -T -e MIGRATE_ALLOW_REMOTE=1 -e MIGRATE_BACKUP_ID="$MIGRATE_BACKUP_ID" \
  --entrypoint node proovra-api scripts/safe-migrate.mjs deploy --allow-remote </dev/null; echo "exit $?"
```

Expected: `Applying migration 20281202090000_review_insert_drift_repair`, exit 0, three notices
"saved_search_views.teamId (unmapped duplicate of team_id) no longer NOT NULL" (likewise
`createdByUserId`, `queryJson`) and "workspace_governance_policies.metadata_redaction_default is
nullable again". Prisma may not print NOTICEs; step 4 is the check.

If a precondition fails, the migration raises a message ending "manual review required", applies
nothing, and records the attempt as failed. Stop and send the output. Never mark it applied.

### 4. Verify (read-only)

```bash
docker exec -i -w /app/services/api "$(docker ps -qf name=proovra-api | head -n1)" node - < /tmp/diagnose-insert-defaults.cjs > /tmp/insert-defaults-post.json; echo "exit $?"
$DC run --rm --no-deps -T --entrypoint node proovra-api scripts/runtime-schema-gate.mjs; echo "exit $?"   # PASS
```

Expected in `/tmp/insert-defaults-post.json`:

- `teamId` / `createdByUserId` / `queryJson` still present, now `is_nullable: "YES"`; `team_id` /
  `created_by_user_id` / `query_json` still `"NO"`; every FK of step 1 still listed;
- `metadata_redaction_default` `is_nullable: "YES"`;
- `workspace_governance_policies` lists both FKs;
- the migration is `finished: true`.

### 5. Release — dispatch `release` (approval required), then follow it as usual

API + worker revision, web continuation, `/health` on api/www/app.

### 6. Functional check by the owner (in the app)

1. Review → Inbox → Save view: the view appears, and appears again after reload.
2. Review settings → Policy → change a value → Save → Confirm it's you: "Review settings saved."
3. Reload: the value is stored.

Sentry should record no new P2011.

### Rollback

- The schema change is **expand-safe for the running code**. 69768d37b never reads the legacy
  columns, and a nullable column with no override is what it already expects. Rolling the
  **code** back needs no schema change.
- Nothing was dropped. Re-adding NOT NULL would recreate the defect (and fails once new rows
  exist), so it is not part of a rollback.
- A full restore from the step-2 backup is the last resort.

## Later: the contract drop (separate approval, separate release)

Not part of this change. When the repaired runtime has been observed writing saved views (the
duplicates NULL on new rows), the draft SQL is copied into a new CONTRACT_DROP migration
(`releaseWave CONTRACT_DROP_LATER`), reviewed, and applied by the same procedure. It refuses,
changing nothing, if any duplicate holds a value different from its twin or anything else depends
on a duplicate.
