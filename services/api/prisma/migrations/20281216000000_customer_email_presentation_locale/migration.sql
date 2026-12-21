-- Presentation metadata only. Nullable, no default and no backfill.
ALTER TABLE "demo_requests" ADD COLUMN "email_locale" VARCHAR(2);
ALTER TABLE "contact_sales_requests" ADD COLUMN "email_locale" VARCHAR(2);
ALTER TABLE "external_review_invitation_deliveries" ADD COLUMN "email_locale" VARCHAR(2);
