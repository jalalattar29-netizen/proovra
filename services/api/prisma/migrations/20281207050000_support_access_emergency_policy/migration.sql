-- Post-release remediation W5 (PRA-C-02 / PRA-C-03, 2026-12-07). Support access
-- hardening: the emergency start's two-person escalation and the durable record
-- of an audit write that a containment transition could not complete.
--
-- Additive, metadata-only:
--   * support_access_escalations (new table). A second platform administrator's
--     co-signature that lets ONE named operator start ONE emergency grant over
--     ONE organization during the cool-down that follows a customer's
--     revocation or denial. Single use (consumed_at_utc / consumed_grant_id),
--     short-lived (expires_at_utc). No foreign keys, like the other audit-shaped
--     tables: the row outlives the people and organizations it names.
--   * support_access_grants.owed_audits / audit_owed_since_utc. A revocation,
--     withdrawal, denial or expiry is never held back because an audit sink
--     failed: the transition commits on its own and the audit rows it still
--     owes are written here, then appended by the maintenance sweep. NULL = owes
--     nothing (every existing row).
--   * support_access_grants.escalation_id. The co-signature an emergency grant
--     was started under. NULL = none (every existing row).
--
-- An image older than this migration never names the table or the columns.
-- Rollback: revert the code and leave the schema.
--
-- ONE STATEMENT, ON PURPOSE. `prisma migrate deploy` does not wrap a migration
-- file in a transaction; a DO block is a single statement, so either all of it
-- exists afterwards or none of it does.
DO $$
BEGIN
  CREATE TABLE "support_access_escalations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "operator_user_id" UUID NOT NULL,
    "approver_user_id" UUID NOT NULL,
    "reason" VARCHAR(600) NOT NULL,
    "created_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at_utc" TIMESTAMPTZ(6) NOT NULL,
    "consumed_at_utc" TIMESTAMPTZ(6),
    "consumed_grant_id" UUID,
    CONSTRAINT "support_access_escalations_pkey" PRIMARY KEY ("id")
  );
  ALTER TABLE "support_access_grants"
    ADD COLUMN "owed_audits" JSONB,
    ADD COLUMN "audit_owed_since_utc" TIMESTAMPTZ(6),
    ADD COLUMN "escalation_id" UUID;
END
$$;
