import { expect, it } from "vitest";
import { outputOperationError } from "@proovra/shared";
import { evidenceText } from "../../lib/evidence-copy/text";

it("localizes report and package failures without changing English", () => {
  const keys = [
    "OFFER_LOAD_FAILED",
    "OFFER_STALE",
    "REASON_INVALID",
    "REQUEST_ACTIVE",
    "VERSION_CONFLICT",
    "TECHNICAL_TERMINAL_RETRYABLE",
    "RETRY_BUDGET_EXHAUSTED",
    "INTEGRITY_TERMINAL",
    "PERMISSION_REFUSED",
    "MEMBERSHIP_REFUSED",
    "PLAN_REFUSED",
    "PAYMENT_CONFIRMATION_REQUIRED",
    "WORKSPACE_UNRESOLVED",
    "CREDIT_REFUSED",
    "STORAGE_REFUSED",
    "POLICY_REFUSED",
    "LEGAL_HOLD",
    "RATE_LIMITED",
    "QUEUE_UNAVAILABLE",
    "ENQUEUE_FAILED",
    "WORKER_FAILED",
    "REPORT_RENDER_FAILED",
    "REPORT_PUBLICATION_FAILED",
    "REPORT_VERIFICATION_FAILED",
    "REPORT_READBACK_FAILED",
    "PACKAGE_RENDER_FAILED",
    "PACKAGE_PUBLICATION_FAILED",
    "PACKAGE_READBACK_FAILED",
    "REPORT_OBJECT_MISSING",
    "PACKAGE_OBJECT_MISSING",
    "RECOVERY_REQUIRED",
    "UNKNOWN",
  ] as const;
  for (const key of keys) {
    const { title, description } = outputOperationError(key);
    for (const text of [title, description, description.replace(/ with the reference below/g, "")]) {
      expect(evidenceText(text, "de")).not.toBe(text);
      expect(evidenceText(text, "en")).toBe(text);
    }
  }
  expect(evidenceText("Report — generation stopped", "de")).toBe("Bericht — Erstellung gestoppt");
  expect(evidenceText("Verification package v12 could not be completed.", "de"))
    .toBe("Das Verifizierungspaket v12 konnte nicht fertiggestellt werden.");
});
