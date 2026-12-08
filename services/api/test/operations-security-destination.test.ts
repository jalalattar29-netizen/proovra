import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { resolveRemediations, type RemediationContext } from "../src/services/operations/remediation-registry.js";

const context = (available?: boolean, permission = true): RemediationContext => ({
  workspaceSecurityAvailable: available,
  can: () => false, hasPermission: () => permission,
  workspaceCanMutate: true, incidentStatus: "OPEN",
});
const condition = (event: string) => ({
  category: "IDENTITY_SECURITY", sourceId: "identity.security_condition",
  fingerprint: "identity_security:security_event:" + event,
});

describe("Operations security destinations", () => {
  for (const event of ["suspicious_session_detected", "step_up_denied"]) {
    it(event + ": personal/Team context opens the existing account Security pane", () => {
      const result = resolveRemediations(condition(event), context(false));
      assert.equal(result.deepLink?.href, "/settings#security");
      assert.equal(result.deepLink?.label, "Open account security");
      assert.match(result.guidance!, /your own/);
      assert.match(result.guidance!, /may include other members/);
      assert.match(result.guidance!, /does not resolve it/);
      assert.deepEqual(result.actions, []);
    });
  }
  it("missing destination availability never advertises an Enterprise console", () => {
    assert.equal(resolveRemediations(condition("step_up_denied"), context()).deepLink?.href, "/settings#security");
  });
  it("an entitled workspace operator retains Security Center", () => {
    const result = resolveRemediations(condition("suspicious_session_detected"), context(true));
    assert.equal(result.deepLink?.href, "/security-center");
    assert.equal(result.deepLink?.label, "Open Security Center");
  });
  it("destination availability does not bypass its audit permission", () => {
    assert.equal(resolveRemediations(condition("step_up_denied"), context(true, false)).deepLink, null);
  });
  it("self-scoped account security does not require workspace audit access", () => {
    assert.equal(resolveRemediations(condition("step_up_denied"), context(false, false)).deepLink?.href, "/settings#security");
  });
  it("does not offer an unavailable SSO administration page or pretend account settings repair an identity provider", () => {
    const result = resolveRemediations({ category: "IDENTITY_SECURITY", sourceId: "identity.idp_outage", fingerprint: "idp-outage:test" }, context(false));
    assert.equal(result.deepLink, null);
    assert.match(result.guidance!, /identity-provider configuration/);
  });
  it("non-security record remediation is unchanged", () => {
    const result = resolveRemediations({ category: "EVIDENCE_INTEGRITY", fingerprint: "tsa_not_validated:test", relatedEvidenceId: "11111111-1111-4111-8111-111111111111" }, context(false));
    assert.ok(!result.deepLink?.href.startsWith("/settings"));
  });
});
