import test from "node:test";
import assert from "node:assert/strict";
import { getRouteDefinition } from "../lib/navigation/routeRegistry";
import { representationFor } from "../components/home-experience/operations-condition-map";

test("Operations account-security fallback names the canonical account route", () => {
  const route = getRouteDefinition("account.security");
  assert.equal(route?.href, "/settings#security");
  assert.deepEqual(route?.requiredCapabilities, []);
  assert.equal(route?.requiredActiveSpace, "NONE");
});

test("home security-condition rows open their Operations context rather than an unavailable Enterprise console", () => {
  for (const source of ["identity.security_condition", "identity.idp_outage", "identity.runtime_block", "identity.high_risk_session_surge"] as const) {
    const target = representationFor(source);
    assert.ok(target);
    assert.equal(target.kind, "ROW");
    if (target.kind === "ROW") assert.equal(target.href, "/operations");
  }
});
