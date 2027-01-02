-- NULL kind preserves existing withdrawal receipts and their retry keys.
ALTER TABLE "consumer_withdrawals"
  ADD COLUMN "terminationKind" TEXT,
  ADD COLUMN "requestedEnd" TEXT,
  ADD COLUMN "terminationReason" TEXT,
  ADD COLUMN "submittedAt" TEXT,
  ADD CONSTRAINT "termination_fields" CHECK (
    ("terminationKind" IS NULL AND "requestedEnd" IS NULL AND "terminationReason" IS NULL AND "submittedAt" IS NULL)
    OR ("terminationKind" IS NOT NULL AND "submittedAt" IS NOT NULL AND "requestedEnd" IS NOT NULL
      AND (("terminationKind" = 'ordinary' AND "terminationReason" IS NULL)
        OR ("terminationKind" = 'extraordinary' AND "terminationReason" IS NOT NULL)))
  );
