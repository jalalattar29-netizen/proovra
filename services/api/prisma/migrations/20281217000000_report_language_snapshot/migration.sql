-- Presentation only: existing rows, signed reports and idempotency keys remain unchanged.
ALTER TABLE "report_generation_requests" ADD COLUMN "render_locale" VARCHAR(2);
ALTER TABLE "reports" ADD COLUMN "language_snapshot" VARCHAR(2);
ALTER TABLE "report_generation_requests" ADD CONSTRAINT "report_requests_render_locale_supported" CHECK ("render_locale" IS NULL OR "render_locale" IN ('en','de'));
ALTER TABLE "reports" ADD CONSTRAINT "reports_language_snapshot_supported" CHECK ("language_snapshot" IS NULL OR "language_snapshot" IN ('en','de'));
