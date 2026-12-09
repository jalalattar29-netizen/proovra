import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IntegrationHarness } from "./integration-harness.js";

describe("admin Sign-ins continuation (live PostgreSQL)", () => {
  let harness: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let build: (typeof import("../src/services/admin/timeline.service.js"))["buildPlatformTimeline"];
  const ids: string[] = Array.from({ length: 76 }, () => randomUUID()).sort().reverse();
  const excludedIds = [randomUUID(), randomUUID()];
  const at = new Date("2050-01-01T12:00:00.000Z");

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    // This is a GLOBAL platform feed. The shared CI database contains sign-ins
    // from hundreds of earlier suites; their tail has no relation to our 76
    // fixture rows or the bounded request guard below. Use the existing fresh
    // test-database harness so pagination reaches a real, fixture-owned tail.
    // Never delete other suites' sessions or change the production query.
    harness = await bootIntegrationHarness({ isolate: true });
    ({ prisma } = await import("../src/db.js"));
    ({ buildPlatformTimeline: build } = await import("../src/services/admin/timeline.service.js"));
    const { teamId, ownerUserId } = harness.fixtures.teamA;
    await prisma.authenticatedSession.createMany({ data: [...ids, ...excludedIds].map(id => ({
      id, teamId, userId: ownerUserId,
      sessionIdHash: createHash("sha256").update(id).digest("hex"),
      authMethod: id === excludedIds[0] ? "ADOPTED_LEGACY" : "PASSWORD",
      parentSessionIdHash: id === excludedIds[1] ? "f".repeat(64) : null,
      issuedAtUtc: at, expiresAtUtc: new Date("2050-01-02T12:00:00.000Z"),
    })) });
  }, 180_000);

  afterAll(async () => { if (harness) await harness.cleanup(); });

  it("reaches all 76 equal-timestamp sign-ins, once each, through real database predicates", async () => {
    const seen: string[] = [];
    let cursor: string | null = "2050-01-01T12:00:01.000Z";
    let requests = 0;
    do {
      const page = await build({ source: "sign_in", limit: 25, cursor });
      expect(page.items.length).toBeLessThanOrEqual(25);
      seen.push(...page.items.map(row => row.id!));
      cursor = page.nextCursor;
      expect(++requests).toBeLessThan(30);
    } while (cursor);
    expect(seen.filter(id => ids.includes(id))).toEqual(ids);
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of excludedIds) expect(seen).not.toContain(id);
    expect(requests).toBeGreaterThanOrEqual(4);
  });

  it("keeps the platform-admin gate on the HTTP route", async () => {
    const response = await harness.app.inject({
      method: "GET", url: "/v1/admin/timeline?source=sign_in&limit=25",
      headers: { authorization: `Bearer ${harness.fixtures.teamA.ownerToken}` },
    });
    expect(response.statusCode).toBe(403);
  });
});
