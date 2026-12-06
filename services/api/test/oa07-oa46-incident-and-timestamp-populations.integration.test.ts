// Database acquisition: bootOps() -> bootIntegrationHarness() (the ONE canonical helper).
/**
 * OA-07 / OA-46 — one population per figure, on live PostgreSQL through the
 * real route (`GET /v1/admin/incidents`) and the real evidence-health reads.
 *
 * OA-07   the severity tiles, the "Unresolved" tile and the currency split
 *         count ONE population (unresolved incidents inside the scope filters);
 *         a resolved incident is in none of them; each tile's drill-down lists
 *         exactly the rows it counted; a truncated page says so.
 * OA-46a  timestamp ABSENT / PENDING / VALIDATION FAILED / NOT CHECKED are four
 *         predicates that agree, row for row, with `resolveTsaProofStatus`; the
 *         evidence-health tiles and the drill-down list count the same rows.
 * OA-46c  a retired-source incident is listed as historical, its stored state
 *         untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveTsaProofStatus, TSA_VALIDATION_FAILED_CODE_LIST } from "@proovra/shared";

import { bootOps, makeUser, makeWorkspace, seedEvidence, type Ctx } from "./operations-truth-fixtures.js";

type IncidentsBody = {
  items: Array<{ id: string; status: string; severity: string; currency: string | null; currencyReason: string | null }>;
  severityBreakdown: Record<string, number>;
  statusBreakdown: Record<string, number>;
  unresolvedCount: number;
  totalIncidents: number;
  returnedCount: number;
  truncated: boolean;
  currencyBreakdown: {
    total: Record<string, number>;
    bySeverity: Record<string, Record<string, number>>;
    partial: boolean;
  };
  breakdownPopulation: { statuses: string[]; window: null; scopeFilters: Record<string, string | null> };
};

describe("OA-07 / OA-46 — incident and timestamp populations", () => {
  let c: Ctx;
  let admin: { id: string; token: string };
  let teamId: string;
  let ownerId: string;
  const ids: Record<string, string> = {};
  // Loaded in beforeAll, after the harness has pointed DATABASE_URL at its own PostgreSQL.
  let buildEvidenceHealthSnapshot: typeof import("../src/services/operations/evidence-health.service.js").buildEvidenceHealthSnapshot;
  let listAdminEvidenceRecords: typeof import("../src/services/admin/evidence-records.service.js").listAdminEvidenceRecords;
  let cohorts: typeof import("../src/services/admin/evidence-health-cohorts.service.js");

  const get = async (qs: string): Promise<IncidentsBody> => {
    const res = await c.inj("GET", `/v1/admin/incidents?${qs}`, admin.token);
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as IncidentsBody;
  };

  beforeAll(async () => {
    c = await bootOps();
    ({ buildEvidenceHealthSnapshot } = await import("../src/services/operations/evidence-health.service.js"));
    ({ listAdminEvidenceRecords } = await import("../src/services/admin/evidence-records.service.js"));
    cohorts = await import("../src/services/admin/evidence-health-cohorts.service.js");
    admin = await makeUser(c, "oa07-admin", { platformRole: "admin" });
    const owner = await makeUser(c, "oa07-owner");
    ownerId = owner.id;
    teamId = (await makeWorkspace(c, owner.id, { name: "oa07-ws" })).teamId;

    const longAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    const seed = async (
      key: string,
      o: { sourceId: string | null; category: string; severity: string; status?: string; fingerprint: string; lastSeenAtUtc?: Date },
    ) => {
      const row = await c.prisma.operationalIncident.create({
        data: {
          teamId,
          scope: "WORKSPACE",
          sourceId: o.sourceId,
          category: o.category as never,
          severity: o.severity as never,
          status: (o.status ?? "OPEN") as never,
          fingerprint: o.fingerprint,
          title: `oa07 ${key}`,
          safeSummary: "oa07",
          lastSeenAtUtc: o.lastSeenAtUtc ?? new Date(),
          ...(o.status === "RESOLVED" ? { resolvedAtUtc: new Date() } : {}),
          updatedAt: new Date(),
        },
      });
      ids[key] = row.id;
    };
    const t = Date.now();
    // Current: a per-record condition, old but still true of its record.
    await seed("A", { sourceId: "evidence_integrity.tsa_failed", category: "EVIDENCE_INTEGRITY", severity: "CRITICAL", fingerprint: `tsa_failure:oa07-a-${t}`, lastSeenAtUtc: longAgo });
    await seed("B", { sourceId: "evidence_integrity.tsa_failed", category: "EVIDENCE_INTEGRITY", severity: "CRITICAL", status: "ACKNOWLEDGED", fingerprint: `tsa_failure:oa07-b-${t}` });
    // Stale: a workspace copy of the worker heartbeat, not re-observed for two months.
    await seed("C", { sourceId: "platform.worker_heartbeat_stale", category: "WORKER", severity: "CRITICAL", fingerprint: `dashboard:worker:heartbeat_stale:${teamId}`, lastSeenAtUtc: longAgo });
    // Historical: retired sources, one declared and one claimed by its legacy fingerprint.
    await seed("D", { sourceId: "platform.telemetry_stale", category: "WORKER", severity: "HIGH", fingerprint: `dashboard:telemetry:queue_stale:${teamId}`, lastSeenAtUtc: longAgo });
    await seed("E", { sourceId: null, category: "WORKER", severity: "WARNING", fingerprint: `dashboard:reliability:retry_storms:${teamId}`, lastSeenAtUtc: longAgo });
    // Resolved: must be in NO unresolved figure.
    await seed("F", { sourceId: "governance.notification_escalated", category: "GOVERNANCE", severity: "WARNING", status: "RESOLVED", fingerprint: `oa07-f-${t}` });
    // Current: a sweep-observed condition re-recorded just now.
    await seed("G", { sourceId: "pipeline.report_backlog", category: "REPORT", severity: "WARNING", fingerprint: `report_backlog:oa07-g-${t}` });
  }, 900_000);

  afterAll(async () => {
    // CI runs every suite on one database: leave no incident behind for a later
    // suite that counts a source platform-wide (operations-truth-platform OPS-001).
    if (c && teamId) {
      await c.prisma.operationalIncidentEvent.deleteMany({ where: { incident: { teamId } } });
      await c.prisma.operationalIncident.deleteMany({ where: { teamId } });
    }
    await c?.h.cleanup();
  });

  it("OA-07 the severity tiles and the Unresolved tile count the same population; a resolved incident is in neither", async () => {
    const body = await get(`teamId=${teamId}&limit=500`);
    expect(body.unresolvedCount).toBe(6);
    expect(body.severityBreakdown).toEqual({ CRITICAL: 3, HIGH: 1, WARNING: 2, INFO: 0 });
    const sum = Object.values(body.severityBreakdown).reduce((a, b) => a + b, 0);
    expect(sum).toBe(body.unresolvedCount);
    // The status breakdown keeps every status, and says the resolved one exists.
    expect(body.statusBreakdown).toMatchObject({ OPEN: 5, ACKNOWLEDGED: 1, RESOLVED: 1 });
    expect(body.breakdownPopulation.statuses).toEqual(["OPEN", "ACKNOWLEDGED"]);
    expect(body.breakdownPopulation.window).toBeNull();
    expect(body.breakdownPopulation.scopeFilters.teamId).toBe(teamId);
  });

  it("OA-07 the same holds platform-wide, with no scope filter", async () => {
    const body = await get("limit=1");
    const sum = Object.values(body.severityBreakdown).reduce((a, b) => a + b, 0);
    expect(sum).toBe(body.unresolvedCount);
    const split = body.currencyBreakdown.total;
    expect(split.current + split.stale + split.historical).toBe(body.unresolvedCount);
    expect(body.statusBreakdown.OPEN + body.statusBreakdown.ACKNOWLEDGED).toBe(body.unresolvedCount);
  });

  it("OA-07 a severity tile's drill-down lists exactly the rows the tile counted", async () => {
    const tiles = await get(`teamId=${teamId}&limit=500`);
    for (const severity of ["CRITICAL", "HIGH", "WARNING", "INFO"]) {
      const list = await get(`teamId=${teamId}&status=UNRESOLVED&severity=${severity}&limit=500`);
      expect(list.totalIncidents, severity).toBe(tiles.severityBreakdown[severity]);
      expect(list.items.length, severity).toBe(tiles.severityBreakdown[severity]);
      // The tiles do not move when the list is narrowed.
      expect(list.severityBreakdown).toEqual(tiles.severityBreakdown);
      expect(list.unresolvedCount).toBe(tiles.unresolvedCount);
    }
    const warning = await get(`teamId=${teamId}&status=UNRESOLVED&severity=WARNING&limit=500`);
    expect(warning.items.map((i) => i.id).sort()).toEqual([ids.E, ids.G].sort());
    const unresolved = await get(`teamId=${teamId}&status=UNRESOLVED&limit=500`);
    expect(unresolved.totalIncidents).toBe(tiles.unresolvedCount);
    expect(unresolved.items.some((i) => i.id === ids.F)).toBe(false);
  });

  it("OA-07 a truncated page reports the real total, not the page size", async () => {
    const body = await get(`teamId=${teamId}&status=UNRESOLVED&limit=2`);
    expect(body.returnedCount).toBe(2);
    expect(body.items.length).toBe(2);
    expect(body.totalIncidents).toBe(6);
    expect(body.truncated).toBe(true);
    const whole = await get(`teamId=${teamId}&status=UNRESOLVED&limit=500`);
    expect(whole.truncated).toBe(false);
  });

  it("OA-46 the unresolved population splits into current, stale and historical, and each filter lists its rows", async () => {
    const body = await get(`teamId=${teamId}&limit=500`);
    expect(body.currencyBreakdown.total).toEqual({ current: 3, stale: 1, historical: 2 });
    expect(body.currencyBreakdown.bySeverity.CRITICAL).toEqual({ current: 2, stale: 1, historical: 0 });
    expect(body.currencyBreakdown.bySeverity.HIGH).toEqual({ current: 0, stale: 0, historical: 1 });
    expect(body.currencyBreakdown.partial).toBe(false);

    const byId = new Map(body.items.map((i) => [i.id, i]));
    expect(byId.get(ids.A)?.currency).toBe("current");
    expect(byId.get(ids.C)?.currency).toBe("stale");
    expect(byId.get(ids.D)?.currency).toBe("historical");
    expect(byId.get(ids.E)?.currency).toBe("historical");
    expect(byId.get(ids.G)?.currency).toBe("current");
    // A resolved incident is neither current nor history: the reading is about unresolved ones.
    expect(byId.get(ids.F)?.currency).toBeNull();
    expect(byId.get(ids.C)?.currencyReason).toMatch(/has not re-recorded/);

    for (const [currency, expected] of [
      ["current", [ids.A, ids.B, ids.G]],
      ["stale", [ids.C]],
      ["historical", [ids.D, ids.E]],
    ] as const) {
      const list = await get(`teamId=${teamId}&status=UNRESOLVED&currency=${currency}&limit=500`);
      expect(list.items.map((i) => i.id).sort(), currency).toEqual([...expected].sort());
      expect(list.totalIncidents, currency).toBe(body.currencyBreakdown.total[currency]);
    }
  });

  it("OA-46 reading the list changes no stored state: the retired-source incidents are still OPEN", async () => {
    await get(`teamId=${teamId}&status=UNRESOLVED&currency=historical&limit=500`);
    const rows = await c.prisma.operationalIncident.findMany({
      where: { id: { in: [ids.C, ids.D, ids.E] } },
      select: { status: true, resolvedAtUtc: true },
    });
    expect(rows.map((r) => r.status)).toEqual(["OPEN", "OPEN", "OPEN"]);
    expect(rows.every((r) => r.resolvedAtUtc === null)).toBe(true);
  });

  it("OA-46 an unknown currency or status is refused, not silently ignored", async () => {
    expect((await c.inj("GET", "/v1/admin/incidents?currency=ancient", admin.token)).statusCode).toBe(400);
    expect((await c.inj("GET", "/v1/admin/incidents?status=EVERYTHING", admin.token)).statusCode).toBe(400);
  });

  describe("OA-46a — the timestamp states", () => {
    type Shape = {
      tsaStatus: string | null;
      tsaTokenBase64: string | null;
      tsaFailureCode: string | null;
      tsaValidatedAtUtc: Date | null;
    };
    const VALIDATION_CODE = TSA_VALIDATION_FAILED_CODE_LIST[0];
    // Every stored shape a writer produces, plus the legacy ones.
    const SHAPES: Shape[] = [
      { tsaStatus: null, tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "PENDING", tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "STAMPED", tsaTokenBase64: "dG9rZW4=", tsaFailureCode: null, tsaValidatedAtUtc: new Date() },
      { tsaStatus: "STAMPED", tsaTokenBase64: "dG9rZW4=", tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "FAILED", tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "FAILED", tsaTokenBase64: null, tsaFailureCode: "tsa_provider_unreachable", tsaValidatedAtUtc: null },
      { tsaStatus: "FAILED", tsaTokenBase64: "", tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "UNAVAILABLE", tsaTokenBase64: null, tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "FAILED", tsaTokenBase64: "dG9rZW4=", tsaFailureCode: VALIDATION_CODE, tsaValidatedAtUtc: null },
      { tsaStatus: "FAILED", tsaTokenBase64: "dG9rZW4=", tsaFailureCode: null, tsaValidatedAtUtc: null },
      { tsaStatus: "FAILED", tsaTokenBase64: "dG9rZW4=", tsaFailureCode: "tsa_trust_anchor_unavailable", tsaValidatedAtUtc: null },
      { tsaStatus: "GRANTED", tsaTokenBase64: "dG9rZW4=", tsaFailureCode: null, tsaValidatedAtUtc: null },
    ];
    const seeded: Array<{ id: string; shape: Shape }> = [];

    beforeAll(async () => {
      for (const shape of SHAPES) {
        const row = await seedEvidence(c, teamId, ownerId, { ...shape });
        seeded.push({ id: row.id as string, shape });
      }
    });

    it("each category's predicate selects exactly the rows resolveTsaProofStatus reads as that state", async () => {
      const seededIds = seeded.map((s) => s.id);
      for (const category of cohorts.TSA_TIMESTAMP_CATEGORIES) {
        const rows = await c.prisma.evidence.findMany({
          where: { AND: [{ id: { in: seededIds } }, cohorts.TSA_TIMESTAMP_CATEGORY_WHERE[category]] },
          select: { id: true },
        });
        const expected = seeded
          .filter((s) => resolveTsaProofStatus(s.shape) === cohorts.TSA_TIMESTAMP_CATEGORY_PROOF_STATUS[category])
          .map((s) => s.id);
        expect(rows.map((r) => r.id).sort(), category).toEqual(expected.sort());
        expect(expected.length, `${category} has at least one seeded shape`).toBeGreaterThan(0);
        for (const s of seeded.filter((x) => expected.includes(x.id))) {
          expect(cohorts.tsaTimestampCategoryOf(s.shape)).toBe(category);
        }
      }
    });

    it("the categories are disjoint, and a validated or never-requested record is in none", async () => {
      const seen = new Map<string, string>();
      for (const category of cohorts.TSA_TIMESTAMP_CATEGORIES) {
        const rows = await c.prisma.evidence.findMany({
          where: { AND: [{ id: { in: seeded.map((s) => s.id) } }, cohorts.TSA_TIMESTAMP_CATEGORY_WHERE[category]] },
          select: { id: true },
        });
        for (const r of rows) {
          expect(seen.get(r.id), `row in both ${seen.get(r.id)} and ${category}`).toBeUndefined();
          seen.set(r.id, category);
        }
      }
      const none = seeded.filter((s) => !seen.has(s.id)).map((s) => resolveTsaProofStatus(s.shape));
      expect(none.sort()).toEqual(["NOT_REQUESTED", "VALIDATED"]);
    });

    it("absent timestamps are counted apart from validation failures, and each tile agrees with its drill-down list", async () => {
      const before = await buildEvidenceHealthSnapshot();
      const t = before.preservation.timestamps;
      // The seeded matrix: four absent, one pending, one validation failure, four not validated.
      expect(t.absent).toBeGreaterThanOrEqual(4);
      expect(t.pending).toBeGreaterThanOrEqual(1);
      expect(t.validationFailed).toBeGreaterThanOrEqual(1);
      expect(t.notChecked).toBeGreaterThanOrEqual(4);
      // "TSA validation failures" is the validation-failed state and nothing else.
      expect(before.preservation.tsaFailures).toBe(t.validationFailed);

      for (const [signal, count] of [
        ["TSA_ABSENT", t.absent],
        ["TSA_PENDING", t.pending],
        ["TSA_FAILED", t.validationFailed],
        ["TSA_NOT_CHECKED", t.notChecked],
      ] as const) {
        const list = await listAdminEvidenceRecords({ signal, page: 1, limit: 200 });
        expect(list.total, signal).toBe(count);
      }

      // One more record with NO token moves "absent" and leaves "validation failures" alone.
      await seedEvidence(c, teamId, ownerId, { tsaStatus: "FAILED", tsaTokenBase64: null, tsaFailureCode: null });
      const after = await buildEvidenceHealthSnapshot();
      expect(after.preservation.timestamps.absent).toBe((t.absent ?? 0) + 1);
      expect(after.preservation.timestamps.validationFailed).toBe(t.validationFailed);
      expect(after.preservation.tsaFailures).toBe(before.preservation.tsaFailures);
    });
  });
});
