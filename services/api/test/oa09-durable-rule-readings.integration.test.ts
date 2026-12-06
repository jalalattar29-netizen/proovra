// Database acquisition: bootOps() -> bootIntegrationHarness() (the ONE canonical helper).
/**
 * OA-09 — the four alert rules that looked uninstrumented, read from the
 * durable records that already exist, against a real PostgreSQL.
 *
 *   immutable_storage_drift_open   immutable_storage_checks (the worker's
 *                                  reconciler appends one row per check)
 *   ots_failure_rate               evidence.ots_status + ots_upgraded_at_utc
 *                                  (the worker stamps the failure time)
 *   audit_chain_drift              audit_chain_verifications (W4): the
 *                                  console's check records PARTIAL, a full
 *                                  verification records FULL
 *   stale_session_backlog          authenticated_sessions
 *
 * The unit file proves the classification with doubles. This proves the
 * queries are real — the columns exist, `distinct` returns the newest verdict
 * per record, and the audit row has the shape the reading expects when the
 * REAL endpoint writes it.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootOps, makeUser, makeWorkspace, seedEvidence, type Ctx } from "./operations-truth-fixtures.js";

const HOUR = 60 * 60 * 1000;

describe("OA-09 — durable readings behind four alert rules", () => {
  let c: Ctx;
  let admin: { id: string; token: string };
  let teamId: string;
  let ownerId: string;
  let evaluatePlatformAlertRules: typeof import("../src/services/observability/alert-rule-evaluation.service.js").evaluatePlatformAlertRules;

  const rule = async (id: string) => {
    const { rules } = await evaluatePlatformAlertRules();
    const r = rules.find((x) => x.id === id);
    if (!r) throw new Error(`no rule ${id}`);
    return r;
  };

  beforeAll(async () => {
    c = await bootOps();
    ({ evaluatePlatformAlertRules } = await import(
      "../src/services/observability/alert-rule-evaluation.service.js"
    ));
    admin = await makeUser(c, "oa09-admin", { platformRole: "admin" });
    const owner = await makeUser(c, "oa09-owner");
    ownerId = owner.id;
    teamId = (await makeWorkspace(c, owner.id, { name: "oa09-ws" })).teamId;
  }, 300_000);

  /** audit_chain_verifications rows this file created (CI shares one database). */
  const verifications: string[] = [];

  afterAll(async () => {
    await c?.prisma.auditChainVerification.deleteMany({ where: { id: { in: verifications } } });
    await c?.h?.cleanup();
  });

  it("immutable storage drift: nothing recorded, then checks that compared nothing, then real verdicts", async () => {
    await c.prisma.immutableStorageCheck.deleteMany({});
    let r = await rule("immutable_storage_drift_open");
    expect(r.status).toBe("not_evaluated");
    expect(r.notEvaluatedReason).toMatch(/none has ever been recorded/);

    const a = await seedEvidence(c, teamId, ownerId, {});
    const b = await seedEvidence(c, teamId, ownerId, {});
    const d = await seedEvidence(c, teamId, ownerId, {});
    const check = (evidenceId: string, outcome: string, msAgo: number) =>
      c.prisma.immutableStorageCheck.create({
        data: { teamId, evidenceId, outcome: outcome as never, checkedAtUtc: new Date(Date.now() - msAgo) },
      });

    // What production records today: the reconciler has no storage probe.
    await check(a.id, "STORAGE_UNAVAILABLE", 30 * 60 * 1000);
    await check(b.id, "STORAGE_UNAVAILABLE", 20 * 60 * 1000);
    r = await rule("immutable_storage_drift_open");
    expect(r.status).toBe("not_evaluated");
    expect(r.observedValue).toBeNull();
    expect(r.notEvaluatedReason).toMatch(/2 checks recorded in the last 24 hours and none compared anything/);

    // Conclusive verdicts. A drifted and later OK; B drifted and still is; D
    // drifted two days ago (outside the window) and was not checked since.
    await check(a.id, "RETENTION_MISMATCH", 3 * HOUR);
    await check(a.id, "OK", 1 * HOUR);
    await check(b.id, "OK", 5 * HOUR);
    const newestDrift = await check(b.id, "MISSING_LOCK", 10 * 60 * 1000);
    await check(d.id, "LEGAL_HOLD_MISMATCH", 50 * HOUR);

    r = await rule("immutable_storage_drift_open");
    expect(r.status).toBe("firing");
    // B and D: A's newest conclusive verdict is OK. D drifted two days ago and
    // was not checked since — PRA-B-06: open drift does not age out.
    expect(r.observedValue).toBe(2);
    expect(r.observedAtUtc).toBe(newestDrift.checkedAtUtc.toISOString());
    expect(r.caveat).toMatch(/stays open until the same record is checked OK/);

    // B is corrected and re-checked: D is still open.
    await check(b.id, "OK", 1000);
    r = await rule("immutable_storage_drift_open");
    expect(r).toMatchObject({ status: "firing", observedValue: 1 });

    // D is re-checked OK: the rule is evaluated and quiet.
    await check(d.id, "OK", 500);
    r = await rule("immutable_storage_drift_open");
    expect(r).toMatchObject({ status: "ok", observedValue: 0 });
  });

  it("OTS failures: only records FAILED with a failure time inside the last hour", async () => {
    const seed = (data: Record<string, unknown>) => seedEvidence(c, teamId, ownerId, data);
    const before = (await rule("ots_failure_rate")).observedValue ?? 0;
    // Failed 10 minutes ago — counted.
    await seed({ otsStatus: "FAILED", otsFailureReason: "MALFORMED_PROOF", otsUpgradedAtUtc: new Date(Date.now() - 10 * 60 * 1000) });
    // Failed three hours ago — outside the window.
    await seed({ otsStatus: "FAILED", otsFailureReason: "MALFORMED_PROOF", otsUpgradedAtUtc: new Date(Date.now() - 3 * HOUR) });
    // Failed with no recorded time — cannot be placed in the hour.
    await seed({ otsStatus: "FAILED", otsFailureReason: "OTS_PROCESSING_FAILED", otsUpgradedAtUtc: null });
    // Upgraded a minute ago and anchored — not a failure.
    await seed({ otsStatus: "ANCHORED", otsUpgradedAtUtc: new Date(Date.now() - 60 * 1000) });

    const r = await rule("ots_failure_rate");
    expect(r.evaluated).toBe(true);
    expect(r.observedValue).toBe(before + 1);
    expect(r.status).toBe("ok");
    expect(typeof r.observedAtUtc).toBe("string");
  });

  it("audit chain: the console's tail check is recorded PARTIAL; only a FULL verification is a reading", async () => {
    // The operator verifies the chain from Admin activity (the console sends ?limit=…).
    const tail = await c.inj("GET", "/v1/admin/audit-log/verify?limit=200", admin.token);
    expect(tail.statusCode, tail.body).toBe(200);
    const partial = tail.json() as { valid: boolean; coverage: string; verificationId: string };
    expect(partial.coverage).toBe("PARTIAL");
    const partialRow = await c.prisma.auditChainVerification.findUniqueOrThrow({ where: { id: partial.verificationId } });
    expect(partialRow).toMatchObject({ coverage: "PARTIAL", trigger: "manual" });
    let r = await rule("audit_chain_drift");
    // PRA-B-08 — a partial check never reads as the whole chain verified.
    if (r.status === "ok") expect(r.caveat).toMatch(/full verification/);

    // A full verification (no limit) walks the whole chain and is a reading.
    const full = await c.inj("GET", "/v1/admin/audit-log/verify", admin.token);
    expect(full.statusCode, full.body).toBe(200);
    const verdict = full.json() as { valid: boolean; coverage: string; verificationId: string };
    expect(verdict.coverage).toBe("FULL");
    const fullRow = await c.prisma.auditChainVerification.findUniqueOrThrow({ where: { id: verdict.verificationId } });
    r = await rule("audit_chain_drift");
    expect(r.evaluated).toBe(true);
    expect(r.observedValue).toBe(verdict.valid ? 0 : 1);
    expect(r.status).toBe(verdict.valid ? "ok" : "firing");
    if (verdict.valid) expect(r.observedAtUtc).toBe(fullRow.finishedAtUtc!.toISOString());
    verifications.push(partial.verificationId, verdict.verificationId);
  });

  it("stale sessions: active sessions idle past the default threshold, across every workspace", async () => {
    // Two users of their own, so the administrator's session is left alone.
    const idle = [await makeUser(c, "oa09-idle-1"), await makeUser(c, "oa09-idle-2")];
    const sessions = await c.prisma.authenticatedSession.findMany({
      where: { userId: { in: idle.map((u) => u.id) }, revokedAtUtc: null, expiresAtUtc: { gt: new Date() } },
      select: { id: true },
      orderBy: { userId: "asc" },
      distinct: ["userId"],
    });
    const before = (await rule("stale_session_backlog")).observedValue ?? 0;
    expect(sessions.length, "the fixture users have live sessions").toBeGreaterThanOrEqual(2);
    // One goes idle by heartbeat; one has no heartbeat and an old last-seen.
    await c.prisma.authenticatedSession.update({
      where: { id: sessions[0]!.id },
      data: { lastHeartbeatAtUtc: new Date(Date.now() - 45 * 60 * 1000), lastSeenAtUtc: new Date() },
    });
    await c.prisma.authenticatedSession.update({
      where: { id: sessions[1]!.id },
      data: { lastHeartbeatAtUtc: null, lastSeenAtUtc: new Date(Date.now() - 2 * HOUR) },
    });
    let r = await rule("stale_session_backlog");
    expect(r.evaluated).toBe(true);
    expect(r.observedValue).toBe(before + 2);

    // A revoked session is no longer backlog.
    await c.prisma.authenticatedSession.update({
      where: { id: sessions[1]!.id },
      data: { revokedAtUtc: new Date() },
    });
    r = await rule("stale_session_backlog");
    expect(r.observedValue).toBe(before + 1);
  });

  it("the endpoint returns all thirteen rules, each with a source, and none retired", async () => {
    const res = await c.inj("GET", "/v1/admin/platform/alerts", admin.token);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as {
      rules: Array<{ id: string; evaluated: boolean; source: string; observedAtUtc: string | null; notEvaluatedReason: string | null }>;
      counts: { rules: number; evaluated: number; notEvaluated: number };
    };
    expect(body.rules).toHaveLength(13);
    expect(body.counts.rules).toBe(13);
    for (const id of ["immutable_storage_drift_open", "ots_failure_rate", "audit_chain_drift", "stale_session_backlog"]) {
      const r = body.rules.find((x) => x.id === id)!;
      // After the cases above each of the four has a durable reading.
      expect(r.evaluated, id).toBe(true);
      expect(typeof r.observedAtUtc, id).toBe("string");
      expect(r.source.length, id).toBeGreaterThan(20);
    }
  });
});
