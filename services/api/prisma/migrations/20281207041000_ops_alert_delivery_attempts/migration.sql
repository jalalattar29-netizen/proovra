-- Post-release remediation W4 (PRA-B-04, 2026-12-07). Additive: one new table.
--
-- EVERY OPERATIONAL ALERT DELIVERY ATTEMPT, DURABLY.
--
-- Delivery outcomes lived only in the API process's memory (counters and one
-- "last attempt"), so every release or restart reset them and an alert channel
-- that had started failing before a deploy read as "not measured" afterwards.
-- One row per attempt:
--
--   dispatch_id    groups the attempts of one dispatch (a retried send).
--   notice         start | reminder | resolved | alert | test.
--   outcome        ACCEPTED (the receiver answered 2xx — not proof anyone read
--                  it) | REFUSED (non-2xx) | TIMEOUT | TRANSPORT_ERROR |
--                  RATE_LIMITED | NO_PROVIDER | ABANDONED (the watchdog gave up
--                  on a resolved notice).
--   reason         a closed reason code. Never the webhook URL, a response
--                  body or an alert payload.
--   will_retry     whether this attempt is followed by another in the same
--                  dispatch.
--
-- Bounded by the API's retention step (OPS_ALERT_DELIVERY_RETENTION_DAYS,
-- default 30). An older image never reads or writes this table. Rollback:
-- leave it.
--
-- ONE STATEMENT, ON PURPOSE (see 20281207040000): the table and its indexes are
-- created inside one DO block — all of them, or none.
DO $$
BEGIN
  CREATE TABLE "ops_alert_delivery_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dispatch_id" UUID NOT NULL,
    "attempted_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "attempt" INTEGER NOT NULL,
    "notice" VARCHAR(16) NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "fingerprint" VARCHAR(200) NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "http_status" INTEGER,
    "reason" VARCHAR(80),
    "duration_ms" INTEGER,
    "will_retry" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ops_alert_delivery_attempts_pkey" PRIMARY KEY ("id")
  );

  CREATE INDEX "ops_alert_delivery_attempts_attempted_idx"
    ON "ops_alert_delivery_attempts" ("attempted_at_utc" DESC);

  CREATE INDEX "ops_alert_delivery_attempts_outcome_attempted_idx"
    ON "ops_alert_delivery_attempts" ("outcome", "attempted_at_utc" DESC);
END
$$;
