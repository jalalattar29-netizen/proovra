-- Owner administration remediation (OA-14, 2026-12-06). Additive, metadata-only:
-- nullable columns, no default, no index, no backfill.
--
-- "Email sent" on a lead was stamped after the send call whatever the transport
-- answered. These columns keep the answer itself, per channel:
--   QUEUED            the attempt started and no answer has been recorded
--   PROVIDER_ACCEPTED the provider accepted the message (NOT proof of delivery)
--   FAILED            the provider refused it, or no transport is configured
--   UNKNOWN           the request left and no answer came back
--   SUPPRESSED        deliberately not sent (spam-scored lead, switched off)
-- NULL = the lead was recorded before outcomes were kept; its old "sent"
-- timestamp is not evidence either way and is NOT rewritten here.
--
-- An older image never reads or writes them. Rollback: leave the columns.
--
-- ONE STATEMENT, ON PURPOSE (see 20281206030000): `prisma migrate deploy` does
-- not wrap a migration file in a transaction, so the fourteen columns are added
-- inside one DO block — all of them, or none.
DO $$
BEGIN
  ALTER TABLE "demo_requests"
    ADD COLUMN "notification_email_status" VARCHAR(24),
    ADD COLUMN "notification_email_error_code" VARCHAR(80),
    ADD COLUMN "notification_email_attempted_at" TIMESTAMPTZ(6),
    ADD COLUMN "auto_reply_status" VARCHAR(24),
    ADD COLUMN "auto_reply_error_code" VARCHAR(80),
    ADD COLUMN "webhook_status" VARCHAR(24),
    ADD COLUMN "webhook_error_code" VARCHAR(80);

  ALTER TABLE "contact_sales_requests"
    ADD COLUMN "notification_email_status" VARCHAR(24),
    ADD COLUMN "notification_email_error_code" VARCHAR(80),
    ADD COLUMN "notification_email_attempted_at" TIMESTAMPTZ(6),
    ADD COLUMN "auto_reply_status" VARCHAR(24),
    ADD COLUMN "auto_reply_error_code" VARCHAR(80),
    ADD COLUMN "webhook_status" VARCHAR(24),
    ADD COLUMN "webhook_error_code" VARCHAR(80);
END
$$;
