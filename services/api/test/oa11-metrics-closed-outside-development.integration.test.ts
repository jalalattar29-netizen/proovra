/**
 * OA-11 — GET /metrics IS OPEN IN EXACTLY ONE CASE, AND PRODUCTION IS NEVER IT.
 *
 * The route (routes/ops.routes.ts) has three branches:
 *
 *   token set, 16+ characters   401 without it, 200 with it
 *   token set, shorter          503 METRICS_SCRAPE_TOKEN_TOO_WEAK — to everyone,
 *                               including a caller presenting that token. The
 *                               environment is not consulted on this branch.
 *   no token                    200 ONLY when `developmentSurfacesAllowed()`:
 *                               an UNAMBIGUOUS development or test environment.
 *                               Otherwise 503 METRICS_SCRAPE_TOKEN_NOT_CONFIGURED.
 *
 * `developmentSurfacesAllowed` (shared-runtime/config/deployment-environment.ts)
 * is true only when
 *     PROOVRA_ENV / APP_ENV / DEPLOY_ENV all name development (dev, local) or
 *     test (ci) AND NODE_ENV is not "production",
 *   or none of the three is set and NODE_ENV is exactly "development" or "test".
 * NODE_ENV=production alone is "production"; NODE_ENV=production beside a
 * declared development is AMBIGUOUS, and ambiguous is closed; an undeclared
 * environment (NODE_ENV unset) is unknown, and unknown is closed.
 *
 * The isolated browser stack answers 200 because it is a declared test
 * environment with no token. This file drives the REAL route through every
 * environment shape and proves that a production one can never take the open
 * branch — with no token and with a weak one.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { developmentSurfacesAllowed, resolveDeploymentEnvironment } from "@proovra/shared-runtime";

import type { IntegrationHarness } from "./integration-harness.js";

const ENV_KEYS = ["NODE_ENV", "PROOVRA_ENV", "APP_ENV", "DEPLOY_ENV", "METRICS_SCRAPE_TOKEN"] as const;
type EnvShape = Partial<Record<(typeof ENV_KEYS)[number], string>>;

const GOOD_TOKEN = "oa11-scrape-token-0123456789abcdef";
const WEAK_TOKEN = "short-token";

/** Environments that are, or may be, a deployment. /metrics must be closed in every one. */
const CLOSED: ReadonlyArray<[string, EnvShape]> = [
  ["NODE_ENV=production", { NODE_ENV: "production" }],
  ["NODE_ENV=production, PROOVRA_ENV=production", { NODE_ENV: "production", PROOVRA_ENV: "production" }],
  ["PROOVRA_ENV=prod with NODE_ENV=test", { NODE_ENV: "test", PROOVRA_ENV: "prod" }],
  ["PROOVRA_ENV=staging", { NODE_ENV: "production", PROOVRA_ENV: "staging" }],
  // A production build mislabelled as development is AMBIGUOUS — closed.
  ["NODE_ENV=production, PROOVRA_ENV=development (ambiguous)", { NODE_ENV: "production", PROOVRA_ENV: "development" }],
  ["NODE_ENV=production, APP_ENV=test (ambiguous)", { NODE_ENV: "production", APP_ENV: "test" }],
  // Two declarations that disagree — closed.
  ["PROOVRA_ENV=development, DEPLOY_ENV=production (disagree)", { NODE_ENV: "development", PROOVRA_ENV: "development", DEPLOY_ENV: "production" }],
  // An unrecognised declaration — closed.
  ["PROOVRA_ENV=qa (unrecognised)", { NODE_ENV: "development", PROOVRA_ENV: "qa" }],
  // Nothing declared at all — unknown is not development.
  ["nothing declared (NODE_ENV unset)", {}],
];

/** The only shapes in which an untokened /metrics is readable. */
const OPEN: ReadonlyArray<[string, EnvShape]> = [
  ["NODE_ENV=test", { NODE_ENV: "test" }],
  ["NODE_ENV=development", { NODE_ENV: "development" }],
  ["PROOVRA_ENV=local", { NODE_ENV: "development", PROOVRA_ENV: "local" }],
];

describe("OA-11 — /metrics is closed everywhere except an unambiguous development or test environment", () => {
  let h: IntegrationHarness;
  const saved: Record<string, string | undefined> = {};
  const env = process.env as Record<string, string | undefined>;

  const apply = (shape: EnvShape) => {
    for (const key of ENV_KEYS) {
      if (shape[key] === undefined) delete env[key];
      else env[key] = shape[key];
    }
  };
  const metrics = (authorization?: string) =>
    h.app.inject({ method: "GET", url: "/metrics", headers: authorization ? { authorization } : {} });
  const servesCounters = (body: string) => body.includes("# TYPE") || body.includes("# HELP");

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    for (const key of ENV_KEYS) saved[key] = env[key];
  }, 300_000);

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete env[key];
      else env[key] = saved[key];
    }
  });

  afterAll(async () => {
    await h?.cleanup();
  });

  for (const [name, shape] of CLOSED) {
    it(`${name}: no token → 503, never the counters`, async () => {
      apply(shape);
      expect(developmentSurfacesAllowed(), JSON.stringify(resolveDeploymentEnvironment())).toBe(false);
      for (const authorization of [undefined, "Bearer anything-at-all-0123456789", `Bearer ${GOOD_TOKEN}`]) {
        const res = await metrics(authorization);
        expect(res.statusCode, `${name} / ${authorization ?? "anonymous"}`).toBe(503);
        expect(res.body).toContain("METRICS_SCRAPE_TOKEN_NOT_CONFIGURED");
        expect(servesCounters(res.body)).toBe(false);
      }
    });

    it(`${name}: weak token → 503, even for a caller presenting it`, async () => {
      apply({ ...shape, METRICS_SCRAPE_TOKEN: WEAK_TOKEN });
      for (const authorization of [undefined, `Bearer ${WEAK_TOKEN}`]) {
        const res = await metrics(authorization);
        expect(res.statusCode, `${name} / ${authorization ?? "anonymous"}`).toBe(503);
        expect(res.body).toContain("METRICS_SCRAPE_TOKEN_TOO_WEAK");
        expect(servesCounters(res.body)).toBe(false);
      }
    });

    it(`${name}: proper token → 401 without it, 200 with it`, async () => {
      apply({ ...shape, METRICS_SCRAPE_TOKEN: GOOD_TOKEN });
      const anonymous = await metrics();
      expect(anonymous.statusCode).toBe(401);
      expect(servesCounters(anonymous.body)).toBe(false);
      expect((await metrics("Bearer wrong-token-0123456789abcdef00")).statusCode).toBe(401);
      const scraper = await metrics(`Bearer ${GOOD_TOKEN}`);
      expect(scraper.statusCode).toBe(200);
      expect(servesCounters(scraper.body)).toBe(true);
    });
  }

  for (const [name, shape] of OPEN) {
    it(`${name}: the one open case — no token is readable; a weak token still closes it`, async () => {
      apply(shape);
      expect(developmentSurfacesAllowed()).toBe(true);
      const open = await metrics();
      expect(open.statusCode).toBe(200);
      expect(servesCounters(open.body)).toBe(true);

      // The weak-token branch does not consult the environment at all.
      apply({ ...shape, METRICS_SCRAPE_TOKEN: WEAK_TOKEN });
      const weak = await metrics();
      expect(weak.statusCode).toBe(503);
      expect(weak.body).toContain("METRICS_SCRAPE_TOKEN_TOO_WEAK");
    });
  }

  it("the monitoring readiness report says the same thing the route does, for every shape", async () => {
    const { readMetricsEndpointReadiness } = await import("../src/services/operations/monitoring-readiness.service.js");
    for (const [name, shape] of CLOSED) {
      expect(readMetricsEndpointReadiness(shape as NodeJS.ProcessEnv).configuration, name).toBe("token_missing");
      expect(readMetricsEndpointReadiness({ ...shape, METRICS_SCRAPE_TOKEN: WEAK_TOKEN } as NodeJS.ProcessEnv).configuration, name).toBe("token_too_weak");
      expect(readMetricsEndpointReadiness({ ...shape, METRICS_SCRAPE_TOKEN: GOOD_TOKEN } as NodeJS.ProcessEnv).configuration, name).toBe("token_configured");
    }
    for (const [name, shape] of OPEN) {
      expect(readMetricsEndpointReadiness(shape as NodeJS.ProcessEnv).configuration, name).toBe("open_development");
    }
  });
});
