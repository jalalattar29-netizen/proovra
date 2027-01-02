CREATE TABLE "consumer_withdrawals" (
  "id" UUID PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "contract" TEXT NOT NULL,
  "locale" TEXT NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "receiptAt" TIMESTAMPTZ(3),
  "notifiedAt" TIMESTAMPTZ(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextTry" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMPTZ(3),
  "reviewedBy" TEXT,
  "caseRef" TEXT
);
CREATE INDEX "consumer_withdrawals_nextTry_idx" ON "consumer_withdrawals" ("nextTry");
CREATE INDEX "consumer_withdrawals_reviewedAt_receivedAt_id_idx" ON "consumer_withdrawals" ("reviewedAt", "receivedAt", "id");
