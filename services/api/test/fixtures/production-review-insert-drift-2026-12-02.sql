-- Reproduces, on a database built from the migrations (empty tables), the
-- production schema facts read on 2026-12-02 with
-- services/api/scripts/diagnose-insert-defaults.cjs (production row counts: 0).
-- For an ISOLATED test database only. Applied before the drift repair migration
-- (20281202090000_review_insert_drift_repair) to prove the failure and the repair.

-- saved_search_views: the legacy camelCase columns beside the current ones.
ALTER TABLE "saved_search_views"
  ADD COLUMN "teamId" uuid NOT NULL,
  ADD COLUMN "createdByUserId" uuid NOT NULL,
  ADD COLUMN "queryJson" jsonb NOT NULL,
  ADD COLUMN "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "saved_search_views"
  ADD CONSTRAINT "saved_search_views_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams" ("id") ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE "saved_search_views"
  ADD CONSTRAINT "saved_search_views_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users" ("id") ON UPDATE CASCADE ON DELETE CASCADE;
-- production: created_at NOT NULL with no default.
ALTER TABLE "saved_search_views" ALTER COLUMN "created_at" DROP DEFAULT;

-- workspace_governance_policies: metadata_redaction_default NOT NULL, no default;
-- created_at defaults to CURRENT_TIMESTAMP; no foreign keys.
ALTER TABLE "workspace_governance_policies" ALTER COLUMN "metadata_redaction_default" SET NOT NULL;
ALTER TABLE "workspace_governance_policies" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "workspace_governance_policies" DROP CONSTRAINT "workspace_governance_policies_team_id_fkey";
ALTER TABLE "workspace_governance_policies" DROP CONSTRAINT "workspace_governance_policies_updated_by_user_id_fkey";
