import test from "node:test";
import assert from "node:assert/strict";

// 2026-12-01 — primary reauthentication is allowed for exactly one purpose,
// is never a second-factor kind, and the copy names only accepted factors.

import {
  PRIMARY_REAUTH_TTL_SECONDS,
  REVIEW_GATE_TABLE,
  STEP_UP_FACTOR_KINDS,
  STEP_UP_PRIMARY_REAUTH_PURPOSES,
  STEP_UP_PURPOSES,
  isPrimaryReauthPurpose,
  reviewStepUpAlwaysOn,
  stepUpAcceptedFactorPhrase,
  stepUpEnrollmentSentence,
  stepUpFactorKindsFor,
  stepUpMethodCategory,
  stepUpReasonSentence,
} from "../dist/index.js";

test("only GOVERNANCE_POLICY_UPDATE admits PRIMARY_REAUTH; no review purpose, no external grant", () => {
  assert.deepEqual([...STEP_UP_PRIMARY_REAUTH_PURPOSES], ["GOVERNANCE_POLICY_UPDATE"]);
  const admitted = STEP_UP_PURPOSES.filter((p) => isPrimaryReauthPurpose(p));
  assert.deepEqual(admitted, ["GOVERNANCE_POLICY_UPDATE"]);
  for (const row of Object.values(REVIEW_GATE_TABLE)) assert.equal(isPrimaryReauthPurpose(row.purpose), false, row.purpose);
  assert.equal(isPrimaryReauthPurpose("EXTERNAL_REVIEW_GRANT_ISSUE"), false);
  assert.equal(isPrimaryReauthPurpose(null), false);
});

test("PRIMARY_REAUTH is not a second-factor kind and lives five minutes", () => {
  assert.equal(STEP_UP_FACTOR_KINDS.includes("PRIMARY_REAUTH"), false);
  assert.equal(PRIMARY_REAUTH_TTL_SECONDS, 300);
  assert.equal(stepUpMethodCategory("PRIMARY_REAUTH"), "PRIMARY_REAUTH");
});

test("accepted-factor copy is generated from the purpose's policy", () => {
  assert.equal(stepUpAcceptedFactorPhrase(stepUpFactorKindsFor("GOVERNANCE_POLICY_UPDATE")), "an authenticator app or a verified phone");
  assert.equal(stepUpAcceptedFactorPhrase(stepUpFactorKindsFor("REVIEW_APPROVAL_HIGH_RISK")), "an authenticator app or a verified phone");
  assert.equal(stepUpAcceptedFactorPhrase(["PASSKEY", "IDP_REAUTH"]), "a passkey or security key or your organization's sign-in");
  assert.equal(stepUpAcceptedFactorPhrase([]), "a second factor");
  const s = stepUpEnrollmentSentence(null, ["TOTP", "SMS", "WHATSAPP"]);
  assert.match(s, /accepts an authenticator app or a verified phone/);
  assert.doesNotMatch(s, /passkey|organization/);
});

test("the always-on save line follows the server's verification answer", () => {
  assert.match(reviewStepUpAlwaysOn("reauth")[2], /confirm it's you \(your password or a fresh sign-in\)/);
  assert.match(reviewStepUpAlwaysOn("factor")[2], /second factor here/);
  for (const v of ["reauth", "factor", "enroll_required", "refused", null]) {
    assert.doesNotMatch(reviewStepUpAlwaysOn(v).join(" "), /always needs a second factor/);
  }
  assert.ok(stepUpReasonSentence("save_policy_requires_reauth"));
  assert.doesNotMatch(stepUpReasonSentence("save_policy_requires_mfa"), /always/);
});
