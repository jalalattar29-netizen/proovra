// Database acquisition: bootOps() -> bootIntegrationHarness() (the ONE canonical helper).
/**
 * OA-46 — per-workspace "Worker heartbeat stale" copies close when the
 * heartbeat recovers (live PostgreSQL).
 *
 * Production held 33 workspace-scoped `platform.worker_heartbeat_stale`
 * incidents, OPEN and CRITICAL, two months after the worker came back. The
 * source's writer had moved to ONE platform condition; its recovery call
 * resolves only the platform row, and the workspace sweep skips
 * platform-internal sources — so the old copies had no recovery path.
 *
 *   1. With a live worker, one pass of the platform-conditions writer resolves
 *      the workspace copies (declared source id AND the legacy NULL-source
 *      fingerprint shape) from source truth: `resolved_by_domain_truth` event,
 *      no human resolver.
 *   2. With NO live worker (recovery not observed) the same pass closes nothing.
 *   3. A retired-source incident (no recovery signal) is never closed by it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootOps, makeUser, makeWorkspace, seedIncident, type Ctx } from "./operations-truth-fixtures.js";

describe("OA-46 — workspace heartbeat copies close from the recovered heartbeat", () => {
  let c: Ctx;
  let teamA: string;
  let teamB: string;
  const leaseTag = `oa46-live-${Date.now()}`;
  // Loaded once in beforeAll, AFTER the harness has pointed DATABASE_URL at its
  // own PostgreSQL: a static import would bind db.js before that.
  let reconcilePlatformConditions: typeof import("../src/services/operations/platform-conditions.service.js").reconcilePlatformConditions;
  let resolveSupersededScopeCopiesFromSourceRecovery: typeof import("../src/services/observability/incident.service.js").resolveSupersededScopeCopiesFromSourceRecovery;

  beforeAll(async () => {
    c = await bootOps();
    ({ reconcilePlatformConditions } = await import("../src/services/operations/platform-conditions.service.js"));
    ({ resolveSupersededScopeCopiesFromSourceRecovery } = await import("../src/services/observability/incident.service.js"));
    await c.prisma.workerLease.deleteMany({});
    const owner = await makeUser(c, "oa46-owner");
    teamA = (await makeWorkspace(c, owner.id, { name: "oa46-a" })).teamId;
    teamB = (await makeWorkspace(c, owner.id, { name: "oa46-b" })).teamId;
  }, 900_000);

  afterAll(async () => {
    // CI runs every suite on one database: leave no incident behind for a later
    // suite that counts a source platform-wide (operations-truth-platform OPS-001).
    const teams = [teamA, teamB].filter(Boolean);
    if (c && teams.length) {
      await c.prisma.operationalIncidentEvent.deleteMany({ where: { incident: { teamId: { in: teams } } } });
      await c.prisma.operationalIncident.deleteMany({ where: { teamId: { in: teams } } });
    }
    await c?.prisma.workerLease.deleteMany({ where: { workerId: { startsWith: "oa46-" } } });
    await c?.h.cleanup();
  });

  async function seedCopies() {
    const declared = await seedIncident(c, teamA, {
      sourceId: "platform.worker_heartbeat_stale",
      category: "WORKER",
      severity: "CRITICAL",
      fingerprint: `dashboard:worker:heartbeat_stale:${teamA}`,
      title: "Worker heartbeat stale",
    });
    const legacyNullSource = await seedIncident(c, teamB, {
      sourceId: null,
      category: "WORKER",
      severity: "CRITICAL",
      status: "ACKNOWLEDGED",
      fingerprint: `dashboard:worker:heartbeat_stale:${teamB}`,
      title: "Worker heartbeat stale",
    });
    const retired = await seedIncident(c, teamA, {
      sourceId: "platform.telemetry_stale",
      category: "WORKER",
      fingerprint: `dashboard:telemetry:queue_stale:${teamA}:${Date.now()}`,
      title: "Queue telemetry sampler delayed (retired)",
    });
    const unrelated = await seedIncident(c, teamA, { title: "unrelated governance condition" });
    return { declared, legacyNullSource, retired, unrelated };
  }

  const statusOf = async (id: string) =>
    (await c.prisma.operationalIncident.findUnique({ where: { id }, select: { status: true, resolvedByUserId: true, resolvedAtUtc: true } }))!;

  it("closes nothing while no live heartbeat is observed", async () => {
    const rows = await seedCopies();
    // A crashed worker: LIVE lease, an hour old, no stop marker.
    const crashedAt = new Date(Date.now() - 60 * 60 * 1000);
    await c.prisma.workerLease.create({
      data: { workerId: `oa46-crashed-${Date.now()}`, workerKind: "WORKER", state: "LIVE", startedAtUtc: crashedAt, lastSeenAtUtc: crashedAt },
    });
    const out = await reconcilePlatformConditions();
    expect(out.heartbeat).toBe("ACTIVE");
    expect((await statusOf(rows.declared.id)).status).toBe("OPEN");
    expect((await statusOf(rows.legacyNullSource.id)).status).toBe("ACKNOWLEDGED");
    await c.prisma.operationalIncident.deleteMany({ where: { id: { in: Object.values(rows).map((r) => r.id) } } });
  });

  it("a recovered heartbeat resolves the workspace copies from source truth, and only those", async () => {
    const rows = await seedCopies();
    await c.prisma.workerLease.create({
      data: { workerId: leaseTag, workerKind: "WORKER", state: "LIVE", lastSeenAtUtc: new Date() },
    });

    const out = await reconcilePlatformConditions();
    expect(out.heartbeat).toBe("RECOVERED");
    expect(out.supersededCopiesResolved).toBeGreaterThanOrEqual(2);

    for (const row of [rows.declared, rows.legacyNullSource]) {
      const after = await statusOf(row.id);
      expect(after.status).toBe("RESOLVED");
      // Source truth, not a person and not a bulk operator action.
      expect(after.resolvedByUserId).toBeNull();
      expect(after.resolvedAtUtc).not.toBeNull();
      const events = await c.prisma.operationalIncidentEvent.findMany({
        where: { incidentId: row.id },
        select: { eventType: true },
      });
      expect(events.map((e) => e.eventType)).toContain("resolved_by_domain_truth");
    }

    // A retired source has no recovery signal: its stored state is untouched.
    expect((await statusOf(rows.retired.id)).status).toBe("OPEN");
    expect((await statusOf(rows.unrelated.id)).status).toBe("OPEN");

    // Idempotent: a second pass finds nothing left to close.
    const again = await reconcilePlatformConditions();
    expect(again.supersededCopiesResolved).toBe(0);
  });

  it("refuses a retired source outright: no recovery is declared, so nothing closes", async () => {
    const retired = await seedIncident(c, teamB, {
      sourceId: "platform.telemetry_stale",
      category: "WORKER",
      fingerprint: `dashboard:telemetry:queue_stale:${teamB}:${Date.now()}`,
    });
    const out = await resolveSupersededScopeCopiesFromSourceRecovery({
      sourceId: "platform.telemetry_stale",
      safeMessage: "must not be written",
    });
    expect(out).toEqual({ examined: 0, resolved: 0, truncated: false });
    expect((await statusOf(retired.id)).status).toBe("OPEN");
  });
});
