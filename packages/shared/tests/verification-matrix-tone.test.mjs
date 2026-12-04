/**
 * AUD-27 (2026-10-20) — THE SUMMARY TONE IS THE SERVER'S, DECIDED FROM EVERY
 * MATRIX ROW. Characterization (before): the page recomputed a tone from the
 * trust decision, which does not see the package rows — green beside a FAILED
 * package seal.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildVerificationMatrix, parseVerificationMatrix, verificationMatrixTone } from "../dist/index.js";

test("danger when any row failed; success only when every row is verified or not applicable", () => {
  assert.equal(verificationMatrixTone([{ status: "VERIFIED" }, { status: "FAILED" }]), "danger");
  assert.equal(verificationMatrixTone([{ status: "VERIFIED" }, { status: "NOT_APPLICABLE" }]), "success");
  assert.equal(verificationMatrixTone([{ status: "VERIFIED" }, { status: "NOT_CHECKED" }]), "warning");
  assert.equal(verificationMatrixTone([]), "warning");
});

test("a FAILED package seal makes the built matrix danger, and the tone survives the wire", () => {
  const m = buildVerificationMatrix({ signals: [], identity: null, acquisitionMode: null, packageSeal: { kind: "FAILED" }, publication: { kind: "DOCUMENT" } });
  assert.equal(m.tone, "danger");
  assert.equal(parseVerificationMatrix(JSON.parse(JSON.stringify(m))).tone, "danger");
});

test("the summary rail is the tone of the result the summary states (2026-12-04)", async () => {
  const { verificationSummaryTone, verificationMatrixSummary } = await import("../dist/index.js");
  const rows = (o) =>
    [
      { key: "file_integrity", label: "File integrity", status: "VERIFIED" },
      { key: "custody_chain", label: "Custody chain", status: "VERIFIED" },
      { key: "tsa_token", label: "Trusted timestamp", status: "NOT_CHECKED" },
      { key: "account_identity", label: "Account identity", status: "NOT_CHECKED" },
    ].map((r) => ({ ...r, status: o[r.key] ?? r.status }));
  // Passed integrity and custody, optional signals not checked: success, while
  // the whole matrix stays warning and the summary still names "Not checked".
  const passed = rows({});
  assert.equal(verificationSummaryTone(passed), "success");
  assert.equal(verificationMatrixTone(passed), "warning");
  assert.match(verificationMatrixSummary(passed), /checks passed for the preserved bytes\. Any signal marked “Not checked” was not independently verified\./);
  // Custody not verified, integrity not checked, or a missing row: warning.
  assert.equal(verificationSummaryTone(rows({ custody_chain: "UNAVAILABLE" })), "warning");
  assert.equal(verificationSummaryTone(rows({ file_integrity: "NOT_CHECKED" })), "warning");
  assert.equal(verificationSummaryTone([]), "warning");
  // Any failure: danger.
  assert.equal(verificationSummaryTone(rows({ tsa_token: "FAILED" })), "danger");
  assert.equal(verificationSummaryTone(rows({ file_integrity: "FAILED" })), "danger");
});
