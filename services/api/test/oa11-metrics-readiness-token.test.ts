/**
 * OA-11 — the readiness "metrics" subsystem reports what GET /metrics does.
 *
 * /metrics stays protected: without a usable scrape token it answers 503, and
 * that is correct. What was wrong is the REPORT of it: a token shorter than
 * sixteen characters makes the endpoint answer 503 TOO_WEAK to everybody, and
 * readiness called that deployment "token-gated" and HEALTHY.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { checkMetrics } from "../src/runtime/runtime-readiness.js";

afterEach(() => vi.unstubAllEnvs());

/** A closed (production-like) environment: no development surfaces. */
function closedEnvironment() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_ENV", "production");
}

describe("OA-11 — metrics readiness mirrors the protected endpoint", () => {
  it("no token in a closed environment is DEGRADED, and names the prerequisite", () => {
    closedEnvironment();
    vi.stubEnv("METRICS_SCRAPE_TOKEN", "");
    const r = checkMetrics();
    expect(r.status).toBe("DEGRADED");
    expect(r.reasonCode).toBe("token_missing");
    expect(r.detail).toMatch(/503/);
    expect(r.remediationHint).toMatch(/METRICS_SCRAPE_TOKEN/);
  });

  it("a token the endpoint refuses as too weak is DEGRADED — not 'token-gated'", () => {
    closedEnvironment();
    vi.stubEnv("METRICS_SCRAPE_TOKEN", "short-token");
    const r = checkMetrics();
    expect(r.status).toBe("DEGRADED");
    expect(r.reasonCode).toBe("token_too_weak");
    expect(r.metadata).toMatchObject({ tokenGated: false });
    expect(r.detail).toMatch(/shorter than 16 characters/);
    // The token never appears in the report.
    expect(JSON.stringify(r)).not.toContain("short-token");
  });

  it("a token of sixteen characters or more is HEALTHY and token-gated", () => {
    closedEnvironment();
    vi.stubEnv("METRICS_SCRAPE_TOKEN", "x".repeat(32));
    const r = checkMetrics();
    expect(r.status).toBe("HEALTHY");
    expect(r.reasonCode).toBe("token_configured");
    expect(r.metadata).toMatchObject({ tokenGated: true });
    expect(JSON.stringify(r)).not.toContain("x".repeat(32));
  });
});
