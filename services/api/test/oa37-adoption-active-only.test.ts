/**
 * OA-37 — an adoption row's "Used" badge counts the population its label names.
 *
 * SSO, SCIM and API-credential rows are labelled "status=ACTIVE", and their
 * "enabled" figure did filter on it — but the usage count behind the "Used"
 * badge aggregated EVERY row. A workspace whose only SSO connection had been
 * disabled still read "Used", in green, beside "0 enabled".
 */

import { describe, expect, it, vi } from "vitest";

const calls: Array<{ model: string; op: string; args: Record<string, unknown> | undefined }> = [];

/** Rows per model, with a status, so the double can honour a status filter. */
const rows: Record<string, Array<{ status: string; createdAt: Date }>> = {
  ssoConnection: [{ status: "DISABLED", createdAt: new Date("2026-03-01T00:00:00Z") }],
  scimProvisioningToken: [{ status: "REVOKED", createdAt: new Date("2026-03-02T00:00:00Z") }],
  apiCredential: [
    { status: "REVOKED", createdAt: new Date("2026-03-03T00:00:00Z") },
    { status: "ACTIVE", createdAt: new Date("2026-04-01T00:00:00Z") },
  ],
};

vi.mock("../src/db.js", () => {
  const model = (name: string) => ({
    aggregate: async (args?: { where?: { status?: string } }) => {
      calls.push({ model: name, op: "aggregate", args });
      const all = rows[name] ?? [];
      const matching = args?.where?.status ? all.filter((r) => r.status === args.where!.status) : all;
      const times = matching.map((r) => r.createdAt.getTime());
      const min = times.length ? new Date(Math.min(...times)) : null;
      const max = times.length ? new Date(Math.max(...times)) : null;
      return {
        _count: { _all: matching.length },
        _min: new Proxy({}, { get: () => min }),
        _max: new Proxy({}, { get: () => max }),
      };
    },
    findMany: async (args?: { where?: { status?: string } }) => {
      calls.push({ model: name, op: "findMany", args });
      const all = rows[name] ?? [];
      const matching = args?.where?.status ? all.filter((r) => r.status === args.where!.status) : all;
      return matching.map((_, i) => ({ teamId: `team-${i}`, userId: `user-${i}`, organizationId: `org-${i}` }));
    },
    count: async () => 0,
    groupBy: async () => [],
  });
  return { prisma: new Proxy({}, { get: (_t, name: string) => model(name) }) };
});

import { computeAdoptionReport } from "../src/services/admin/adoption.service.js";

describe("OA-37 — adoption 'Used' counts the ACTIVE rows its label names", () => {
  it("a capability whose only rows are disabled or revoked is not 'Used'", async () => {
    const report = await computeAdoptionReport();
    const by = Object.fromEntries(report.capabilities.map((c) => [c.key, c]));

    // One disabled SSO connection: nothing enabled, and nothing used.
    expect(by.sso!.source).toMatch(/status=ACTIVE/);
    expect(by.sso!.enabled).toBe(0);
    expect(by.sso!.usageCount).toBe(0);
    expect(by.sso!.used).toBe(false);
    expect(by.sso!.neverUsed).toBe(true);
    expect(by.sso!.firstUsedAt).toBeNull();

    expect(by.scim!.usageCount).toBe(0);
    expect(by.scim!.used).toBe(false);

    // One revoked and one active API credential: one is counted.
    expect(by.apiIntegrations!.enabled).toBe(1);
    expect(by.apiIntegrations!.usageCount).toBe(1);
    expect(by.apiIntegrations!.used).toBe(true);
    expect(by.apiIntegrations!.firstUsedAt).toBe("2026-04-01T00:00:00.000Z");
  });

  it("the usage aggregate carries the same status filter as the 'enabled' read", () => {
    for (const model of ["ssoConnection", "scimProvisioningToken", "apiCredential"]) {
      const aggregate = calls.find((c) => c.model === model && c.op === "aggregate");
      const findMany = calls.find((c) => c.model === model && c.op === "findMany");
      expect(aggregate?.args?.where, model).toEqual({ status: "ACTIVE" });
      expect((findMany?.args?.where as { status?: string } | undefined)?.status, model).toBe("ACTIVE");
    }
  });
});
