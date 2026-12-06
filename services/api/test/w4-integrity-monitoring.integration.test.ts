// Database acquisition: bootOps() -> bootIntegrationHarness() (the ONE canonical helper).
/**
 * W4 (PRA-B-04/07/08/09) — integrity monitoring against a real PostgreSQL.
 *
 *   - The scheduled FULL audit-chain verification (shared-runtime, the worker's
 *     tick) walks the whole chain in pages up to the head it snapshotted, so
 *     rows appended while it runs are outside the boundary, not a break.
 *   - A break outside the newest 1,000 rows is invisible to the console's tail
 *     check and found by the full run; a later partial pass never clears it;
 *     a full pass covering it does.
 *   - Two workers: one leased run. A dead holder's run is resumed from its
 *     checkpoint with the same boundary; a holder that lost its lease stops.
 *   - A failing verifier is retried and then recorded FAILED; the rule says
 *     "not evaluated" with the reason, and a stale full result is not "ok".
 *   - The console's Verify records a PARTIAL row.
 *   - Alert delivery attempts are written and pruned by age.
 *
 * Everything this file writes to audit_chain_verifications and
 * ops_alert_delivery_attempts is removed again (CI runs every suite on one
 * database). The audit rows it appends stay: the table is append-only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type {
  AdminAuditPageReader,
  runScheduledAuditChainVerification as RunScheduled,
  verifyAdminAuditChainRecorded as VerifyRecorded,
} from "@proovra/shared-runtime";

import { bootOps, makeUser, type Ctx } from "./operations-truth-fixtures.js";
import { provenCase, recordSuiteProof } from "./point5/family-coverage-manifest.js";

const HOUR = 3600_000;

describe("W4 — integrity monitoring (live PostgreSQL)", () => {
  let c: Ctx;
  let admin: { id: string; token: string };
  let runScheduled: typeof RunScheduled;
  let verifyRecorded: typeof VerifyRecorded;
  let prismaReader: (db: never) => AdminAuditPageReader;
  let append: typeof import("../src/services/platform-audit-log.service.js")["appendPlatformAuditLog"];
  let evaluatePlatformAlertRules: typeof import("../src/services/observability/alert-rule-evaluation.service.js")["evaluatePlatformAlertRules"];
  const created = new Set<string>();
  let alerts: typeof import("../src/services/alerts/alert.service.js");
  let log: typeof import("../src/services/alerts/alert-delivery-log.js");

  const db = () => c.prisma as never;
  const write = (tag: string) =>
    append({ userId: admin.id, action: `w4.integrity.${tag}`, category: "test", metadata: { run: randomUUID() } } as never);
  const tick = async (opts: Partial<Parameters<typeof RunScheduled>[1]> & { holder: string }) => {
    const r = await runScheduled(db(), { everyMs: 0, retryAfterFailureMs: 0, ...opts });
    if (r.ran) created.add(r.verificationId);
    return r;
  };
  // A tick is deliberately bounded. Larger shared CI chains require resume;
  // retain the default page cap and prove checkpoints reach the SAME run's end.
  const completeTick = async (opts: Partial<Parameters<typeof RunScheduled>[1]> & { holder: string }) => {
    let result = await tick(opts);
    for (let resumes = 0; result.ran && result.status === "RUNNING"; resumes += 1) {
      expect(resumes, "verification did not finish within the bounded resume loop").toBeLessThan(1000);
      expect(result.paused, JSON.stringify(result)).toBe(true);
      expect(result.leaseLost, JSON.stringify(result)).toBe(false);
      const previous = result;
      result = await tick(opts);
      expect(result.ran, "a paused run must be resumable").toBe(true);
      if (!result.ran) return result;
      expect(result.verificationId).toBe(previous.verificationId);
      expect(result.rowsVerified).toBeGreaterThanOrEqual(previous.rowsVerified);
      if (result.status === "RUNNING") {
        expect(result.rowsVerified, "a resumed tick must advance its checkpoint").toBeGreaterThan(previous.rowsVerified);
      }
    }
    return result;
  };
  const chainRule = async () => (await evaluatePlatformAlertRules()).rules.find((r) => r.id === "audit_chain_drift")!;
  const tamper = async (id: string, data: Record<string, unknown>) =>
    c.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE admin_audit_logs DISABLE TRIGGER admin_audit_logs_append_only`);
      await tx.adminAuditLog.update({ where: { id }, data: data as never });
      await tx.$executeRawUnsafe(`ALTER TABLE admin_audit_logs ENABLE TRIGGER admin_audit_logs_append_only`);
    });

  beforeAll(async () => {
    c = await bootOps({ isolate: true });
    const rt = await import("@proovra/shared-runtime");
    runScheduled = rt.runScheduledAuditChainVerification;
    verifyRecorded = rt.verifyAdminAuditChainRecorded;
    prismaReader = rt.prismaAdminAuditPageReader as never;
    ({ appendPlatformAuditLog: append } = await import("../src/services/platform-audit-log.service.js"));
    ({ evaluatePlatformAlertRules } = await import("../src/services/observability/alert-rule-evaluation.service.js"));
    alerts = await import("../src/services/alerts/alert.service.js");
    log = await import("../src/services/alerts/alert-delivery-log.js");
    admin = await makeUser(c, "w4-admin", { platformRole: "admin" });
    for (let i = 0; i < 30; i += 1) await write(`seed-${i}`);
  }, 300_000);

  afterEach(async () => {
    // No leased run may outlive a case: the next one would find it "held".
    if (c) await c.prisma.auditChainVerification.deleteMany({ where: { id: { in: [...created] }, status: "RUNNING" } });
  });

  afterAll(async () => {
    try {
      await recordSuiteProof(import.meta.url);
    } finally {
      try {
        await c?.prisma.auditChainVerification.deleteMany({ where: { id: { in: [...created] } } });
      } finally {
        await c?.h?.cleanup();
      }
    }
  }, 120_000);

  it("a FULL run verifies every row up to the head it snapshotted, in pages", async () => {
    const head = await c.prisma.adminAuditLog.findFirst({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    const total = await c.prisma.adminAuditLog.count();
    const reader = prismaReader(db());
    let intentChecked = false;
    const r = await completeTick({
      holder: "w4-a", pageSize: 7, maxPagesPerTick: 2,
      readPage: async (after, boundary, limit) => {
        const intent = await c.prisma.auditChainVerification.findFirst({
          where: { status: "RUNNING", leaseHolder: "w4-a" },
        });
        expect(intent).not.toBeNull();
        expect(intent!.boundaryHeadId).toBe(head!.id);
        intentChecked = true;
        return reader(after, boundary, limit);
      },
    });
    expect(r.ran && r.status, JSON.stringify(r)).toBe("VALID");
    if (!r.ran) return;
    expect(r.rowsVerified).toBe(total);
    expect(r.finished).toMatchObject({ coverage: "FULL", trigger: "scheduled", boundaryHeadId: head!.id, leaseHolder: "w4-a" });
    expect(r.finished!.firstRowId).not.toBeNull();
    expect(intentChecked).toBe(true);
    provenCase("audit_chain.durable.intent_before_work");
  });

  it("rows appended while it runs are outside the boundary — never a break; the verifier's own record lands after it", async () => {
    const before = await c.prisma.adminAuditLog.count();
    let appended = 0;
    const r = await completeTick({
      holder: "w4-a",
      pageSize: 5,
      maxPagesPerTick: 2,
      afterCheckpoint: async () => {
        appended += 1;
        await write(`during-${appended}`);
      },
    });
    expect(r.ran && r.status, JSON.stringify(r)).toBe("VALID");
    if (!r.ran) return;
    expect(appended).toBeGreaterThan(3);
    expect(r.rowsVerified).toBe(before);
    // The verifier's own audit record, appended after the run, is after its boundary.
    await write("verifier-own-record");
    const own = await c.prisma.adminAuditLog.findFirst({ where: { action: "w4.integrity.verifier-own-record" }, orderBy: { createdAt: "desc" } });
    expect(own!.createdAt.getTime()).toBeGreaterThan(r.finished!.boundaryHeadCreatedAt!.getTime());
  });

  it("platform audit scope is reloaded from each stored row across workspaces", async () => {
    const marker = "w4.scope." + randomUUID();
    const teams = [c.h.fixtures.teamA.teamId, c.h.fixtures.teamB.teamId];
    for (const workspaceId of teams) {
      await append({ userId: admin.id, action: marker, category: "test", workspaceId, metadata: { run: marker } });
    }
    const expected = await c.prisma.adminAuditLog.findMany({ where: { action: marker }, select: { id: true, workspaceId: true } });
    expect(expected).toHaveLength(2);
    expect(expected.map(row => row.workspaceId).sort()).toEqual([...teams].sort());
    const observed = new Map<string, string | null>();
    const reader = prismaReader(db());
    const result = await completeTick({
      holder: "w4-scope",
      readPage: async (after, boundary, limit) => {
        const rows = await reader(after, boundary, limit);
        for (const row of rows) if (expected.some(item => item.id === row.id)) observed.set(row.id, row.workspaceId);
        return rows;
      },
    });
    expect(result.ran && result.status, JSON.stringify(result)).toBe("VALID");
    expect([...observed.entries()].sort()).toEqual(expected.map(row => [row.id, row.workspaceId]).sort());
    provenCase("audit_chain.tenant.workspace_reloaded");
  });

  it("a workspace owner cannot invoke platform verification or create a verification run", async () => {
    const before = await c.prisma.auditChainVerification.count();
    for (const team of [c.h.fixtures.teamA, c.h.fixtures.teamB]) {
      const denied = await c.inj("GET", "/v1/admin/audit-log/verify?limit=200", team.ownerToken);
      expect(denied.statusCode, denied.body).toBe(403);
    }
    expect(await c.prisma.auditChainVerification.count()).toBe(before);
    provenCase("audit_chain.tenant.cross_workspace_denied");
  });

  it("a break outside the newest 1,000 rows: the tail check misses it, the full run finds it, a partial pass never clears it", async () => {
    await write("victim");
    const victim = (await c.prisma.adminAuditLog.findFirst({ where: { action: "w4.integrity.victim" }, orderBy: { createdAt: "desc" } }))!;
    for (let i = 0; i < 1005; i += 1) await write(`after-victim-${i}`);
    const position = await c.prisma.adminAuditLog.count({
      where: { OR: [{ createdAt: { lt: victim.createdAt } }, { createdAt: victim.createdAt, id: { lte: victim.id } }] },
    });
    const valid = await tick({ holder: "w4-a" });
    expect(valid.ran && valid.status).toBe("VALID");
    await tamper(victim.id, { action: "w4.integrity.victim-rewritten" });
    try {
      const tail = await verifyRecorded(db(), { tailLimit: 1000, requestedByUserId: admin.id });
      created.add(tail.verificationId);
      expect(tail).toMatchObject({ valid: true, coverage: "PARTIAL", partial: true });

      const full = await tick({ holder: "w4-a", pageSize: 200 });
      expect(full.ran && full.status, JSON.stringify(full)).toBe("BROKEN");
      if (!full.ran) return;
      expect(full.finished).toMatchObject({ breakRowId: victim.id, breakPosition: position, breakReason: "hash_mismatch" });
      let rule = await chainRule();
      expect(rule).toMatchObject({ status: "firing", observedValue: 1 });
      expect(rule.caveat).toContain(`position ${position}`);

      // PRA-B-09 — a newer partial pass does not clear it.
      const again = await verifyRecorded(db(), { tailLimit: 1000 });
      created.add(again.verificationId);
      expect(again.valid).toBe(true);
      rule = await chainRule();
      expect(rule.status).toBe("firing");
    } finally {
      await tamper(victim.id, { action: victim.action });
    }
    // Repaired: a FULL run that covers the position establishes continuity.
    const repaired = await tick({ holder: "w4-a" });
    expect(repaired.ran && repaired.status).toBe("VALID");
    expect(await chainRule()).toMatchObject({ status: "ok", observedValue: 0 });
  }, 180_000);

  it("two workers race: exactly one holds the run", async () => {
    const slow = async () => new Promise<void>((resolve) => setTimeout(resolve, 20));
    const [a, b] = await Promise.all([
      tick({ holder: "w4-a", pageSize: 100, afterCheckpoint: slow }),
      tick({ holder: "w4-b", pageSize: 100, afterCheckpoint: slow }),
    ]);
    const ran = [a, b].filter((r) => r.ran);
    expect(ran, JSON.stringify([a, b])).toHaveLength(1);
    expect([a, b].find((r) => !r.ran)).toEqual({ ran: false, reason: "held" });
    provenCase("audit_chain.claim.one_winner");
  });

  it("a paused run is resumed by another worker from its checkpoint, with the same boundary; a live lease is not taken", async () => {
    const total = await c.prisma.adminAuditLog.count();
    const first = await tick({ holder: "w4-a", pageSize: 100, maxPagesPerTick: 2 });
    expect(first.ran && first.status).toBe("RUNNING");
    if (!first.ran) return;
    expect(first.paused).toBe(true);
    expect(first.rowsVerified).toBe(200);
    const row = await c.prisma.auditChainVerification.findUniqueOrThrow({ where: { id: first.verificationId } });

    // A live lease held by another worker is not taken.
    await c.prisma.auditChainVerification.update({
      where: { id: row.id },
      data: { leaseHolder: "w4-a", leaseExpiresAtUtc: new Date(Date.now() + HOUR) },
    });
    expect(await tick({ holder: "w4-b" })).toEqual({ ran: false, reason: "held" });
    provenCase("audit_chain.claim.active_not_stolen");

    // It expires (the holder died): the other worker resumes it.
    await c.prisma.auditChainVerification.update({ where: { id: row.id }, data: { leaseExpiresAtUtc: new Date(Date.now() - 1000) } });
    await write("appended-while-paused");
    const resumed = await tick({ holder: "w4-b", pageSize: 100 });
    expect(resumed.ran && resumed.verificationId).toBe(first.verificationId);
    expect(resumed.ran && resumed.status).toBe("VALID");
    if (!resumed.ran) return;
    // The same boundary: the row appended while paused is not counted.
    expect(resumed.rowsVerified).toBe(total);
    expect(resumed.finished).toMatchObject({ boundaryHeadId: row.boundaryHeadId, leaseHolder: "w4-b" });
  });

  it("a replay before the next due time creates no run and reads no audit pages", async () => {
    const before = await c.prisma.auditChainVerification.count();
    let reads = 0;
    const result = await runScheduled(db(), {
      holder: "w4-replay", everyMs: HOUR,
      readPage: async () => { reads += 1; return []; },
    });
    expect(result).toEqual({ ran: false, reason: "not_due" });
    expect(reads).toBe(0);
    expect(await c.prisma.auditChainVerification.count()).toBe(before);
    provenCase("audit_chain.idempotency.duplicate_is_noop");
  });

  it("a stale checker cannot overwrite a run another holder made terminal", async () => {
    const finishedAt = new Date();
    let transitions = 0;
    const result = await tick({
      holder: "w4-terminal", pageSize: 50,
      afterCheckpoint: async () => {
        const changed = await c.prisma.auditChainVerification.updateMany({
          where: { status: "RUNNING", leaseHolder: "w4-terminal" },
          data: { status: "VALID", finishedAtUtc: finishedAt, leaseHolder: null, leaseExpiresAtUtc: null },
        });
        transitions += changed.count;
      },
    });
    expect(result.ran && result.leaseLost, JSON.stringify(result)).toBe(true);
    if (!result.ran) return;
    const row = await c.prisma.auditChainVerification.findUniqueOrThrow({ where: { id: result.verificationId } });
    expect(transitions).toBe(1);
    expect(row.status).toBe("VALID");
    expect(row.finishedAtUtc).toEqual(finishedAt);
    expect(row.rowsVerified).toBe(50);
    provenCase("audit_chain.terminal.stale_cannot_overwrite");
  });

  it("a holder whose lease was taken over stops at its next checkpoint and writes nothing more", async () => {
    let calls = 0;
    const r = await tick({
      holder: "w4-a",
      pageSize: 50,
      afterCheckpoint: async () => {
        calls += 1;
        if (calls === 1) {
          await c.prisma.auditChainVerification.updateMany({
            where: { status: "RUNNING", leaseHolder: "w4-a" },
            data: { leaseHolder: "w4-b", leaseExpiresAtUtc: new Date(Date.now() + HOUR) },
          });
        }
      },
    });
    expect(r.ran && r.leaseLost, JSON.stringify(r)).toBe(true);
    expect(r.ran && r.status).toBe("RUNNING");
    if (!r.ran) return;
    const row = await c.prisma.auditChainVerification.findUniqueOrThrow({ where: { id: r.verificationId } });
    expect(row.leaseHolder).toBe("w4-b");
    expect(row.rowsVerified).toBe(50);
  });

  it("a failing verifier is retried from its checkpoint, then recorded FAILED; the rule is not evaluated, with the reason", async () => {
    const real = prismaReader(db());
    let pagesRead = 0;
    const flaky: AdminAuditPageReader = async (after, boundary, limit) => {
      pagesRead += 1;
      if (pagesRead >= 2) throw Object.assign(new Error("connection reset reading postgresql://u:p@db/x"), { code: "P1017" });
      return real(after, boundary, limit);
    };
    const t1 = await tick({ holder: "w4-a", pageSize: 100, maxFailures: 2, readPage: flaky });
    expect(t1.ran && t1.status).toBe("RUNNING");
    expect(t1.ran && t1.failure).toMatch(/^P1017: connection reset/);
    expect(t1.ran && t1.failure).not.toContain("u:p@");
    expect(t1.ran && t1.rowsVerified).toBe(100);
    const t2 = await tick({ holder: "w4-b", pageSize: 100, maxFailures: 2, readPage: flaky });
    expect(t2.ran && t2.status).toBe("FAILED");
    const rule = await chainRule();
    expect(rule.status).toBe("not_evaluated");
    expect(rule.notEvaluatedReason).toMatch(/newest full verification failed .* without reaching a verdict \(P1017/);

    // A later good run recovers the rule.
    const ok = await tick({ holder: "w4-a" });
    expect(ok.ran && ok.status).toBe("VALID");
    expect((await chainRule()).status).toBe("ok");
  });

  it("a full result older than the window is stale, not ok", async () => {
    // Age this file's runs by 30 hours, keeping their order (the repaired
    // break and the failed run stay older than the newest valid full run).
    await c.prisma.$executeRaw`
      UPDATE audit_chain_verifications
         SET finished_at_utc = finished_at_utc - interval '30 hours'
       WHERE id = ANY(${[...created]}::uuid[])`;
    const rule = await chainRule();
    expect(rule.status).toBe("not_evaluated");
    expect(rule.notEvaluatedReason).toMatch(/^Stale:/);
  });

  it("the console's Verify is recorded as PARTIAL and says so", async () => {
    const res = await c.inj("GET", "/v1/admin/audit-log/verify?limit=200", admin.token);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { valid: boolean; coverage: string; partial: boolean; verificationId: string };
    created.add(body.verificationId);
    expect(body).toMatchObject({ valid: true, coverage: "PARTIAL", partial: true });
    const row = await c.prisma.auditChainVerification.findUniqueOrThrow({ where: { id: body.verificationId } });
    expect(row).toMatchObject({ coverage: "PARTIAL", status: "VALID", trigger: "manual", requestedByUserId: admin.id, rowsVerified: 200 });
  });

  it("alert delivery attempts are durable, read back by the console, and pruned by age", async () => {
    const fp = `w4-delivery-${randomUUID().slice(0, 8)}`;
    try {
      await deliveryCase(fp);
    } finally {
      await c.prisma.opsAlertDeliveryAttempt.deleteMany({ where: { fingerprint: { startsWith: fp } } });
    }
  });

  async function deliveryCase(fp: string) {
    alerts.setAlertProviderForTests({
      name: "webhook",
      isReady: () => true,
      dispatch: async () => ({ ok: false, provider: "webhook", reason: "webhook_http_502" }),
    });
    try {
      await alerts.dispatchOpsAlert({
        category: "WORKER_NOT_LIVE" as never,
        severity: "HIGH",
        title: "t",
        safeSummary: "s",
        fingerprint: fp,
        notice: "start",
      });
      await log.flushAlertDeliveryRecords();
    } finally {
      alerts.setAlertProviderForTests(null);
    }
    const rows = await c.prisma.opsAlertDeliveryAttempt.findMany({ where: { fingerprint: fp } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: "REFUSED", httpStatus: 502, notice: "start", provider: "webhook" });

    const history = await log.readAlertDeliveryHistory(c.prisma as never);
    expect(history.recent.some((a) => a.fingerprint === fp)).toBe(true);

    await c.prisma.opsAlertDeliveryAttempt.create({
      data: {
        dispatchId: randomUUID(),
        attemptedAtUtc: new Date(Date.now() - 40 * 24 * HOUR),
        attempt: 1,
        notice: "start",
        category: "WORKER_NOT_LIVE",
        severity: "HIGH",
        fingerprint: `${fp}-old`,
        provider: "webhook",
        outcome: "ACCEPTED",
      },
    });
    const pruned = await log.pruneAlertDeliveryAttempts(c.prisma as never, { retentionDays: 30 });
    expect(pruned.deleted).toBeGreaterThanOrEqual(1);
    expect(await c.prisma.opsAlertDeliveryAttempt.count({ where: { fingerprint: `${fp}-old` } })).toBe(0);
    expect(await c.prisma.opsAlertDeliveryAttempt.count({ where: { fingerprint: fp } })).toBe(1);
  }
});

it("post-release raw-schema ownership on a migrated database", async () => {
  const { acquireIntegrationDatabase } = await import("./integration-harness.js");
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");

  const database = await acquireIntegrationDatabase({ isolate: true });
  try {
    const target = new URL(database.url);
    expect(["localhost", "127.0.0.1", "[::1]", "::1"]).toContain(
      target.hostname
    );

    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../scripts/raw-schema-verify.mjs", import.meta.url)),
        "--database-url=" + database.url,
      ],
      {
        cwd: fileURLToPath(new URL("../", import.meta.url)),
        env: {
          ...process.env,
          DATABASE_URL: database.url,
          DIRECT_URL: database.url,
          DRIFT_CHECK_DATABASE_URL: database.url,
        },
        encoding: "utf8",
        timeout: 120000,
      },
    );

    const diagnostic = [
      result.error?.message ?? "",
      result.stdout ?? "",
      result.stderr ?? "",
    ].join("\n");

    expect(result.status, diagnostic).toBe(0);
  } finally {
    await database.release();
  }
}, 900000);
