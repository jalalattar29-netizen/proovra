import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IntegrationHarness } from "./integration-harness.js";

describe("Operations security destination reach (live PostgreSQL)", () => {
  let harness: IntegrationHarness;
  let prisma: typeof import("../src/db.js").prisma;
  const records: Array<{ id: string; teamId: string; token: string }> = [];

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    const personal = harness.fixtures.personal;
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: personal.teamId, userId: harness.fixtures.teamA.memberUserId } },
      create: { teamId: personal.teamId, userId: harness.fixtures.teamA.memberUserId, role: "MEMBER", status: "ACTIVE" },
      update: { status: "ACTIVE" },
    });
    // Both an actively shared Personal space and a non-Enterprise workspace
    // have Operations without granting the Enterprise identity console.
    for (const target of [
      { teamId: personal.teamId, token: personal.token },
      { teamId: harness.fixtures.teamA.teamId, token: harness.fixtures.teamA.ownerToken },
    ]) {
      for (const event of ["suspicious_session_detected", "step_up_denied"]) {
        const row = await prisma.operationalIncident.create({ data: {
          teamId: target.teamId, scope: "WORKSPACE",
          category: "IDENTITY_SECURITY", severity: "WARNING", status: "OPEN",
          sourceId: "identity.security_condition",
          fingerprint: `identity_security:security_event:${event}:${randomUUID()}`,
          title: "Security condition", safeSummary: "Recorded workspace security activity.",
        } });
        records.push({ id: row.id, ...target });
      }
    }
  }, 900_000);

  afterAll(async () => { await harness?.cleanup(); }, 300_000);
  const read = (id: string, token: string, teamId: string) => harness.app.inject({
    method: "GET", url: `/v1/ops/incidents/${id}?teamId=${teamId}`,
    headers: { authorization: `Bearer ${token}` },
  });

  it("both warnings offer the account Security pane without changing incident status", async () => {
    for (const { id, token, teamId } of records) {
      const res = await read(id, token, teamId);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().remediation.deepLink.href).toBe("/settings#security");
      expect(res.json().remediation.guidance).toContain("may include other members");
      expect((await prisma.operationalIncident.findUniqueOrThrow({ where: { id } })).status).toBe("OPEN");
    }
  });

  it("another workspace cannot open these incidents", async () => {
    const other = harness.fixtures.teamB;
    const res = await read(records[0]!.id, other.ownerToken, other.teamId);
    expect(res.statusCode, res.body).toBe(404);
    expect(res.body).not.toContain("remediation");
  });

  it("a non-member cannot obtain the condition or a remediation link", async () => {
    const other = harness.fixtures.teamB;
    const res = await read(records[0]!.id, other.ownerToken, records[0]!.teamId);
    expect(res.statusCode, res.body).toBe(404);
    expect(res.body).not.toContain("/settings#security");
  });
});
