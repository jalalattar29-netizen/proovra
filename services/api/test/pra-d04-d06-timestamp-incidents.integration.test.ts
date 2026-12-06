// Database acquisition: bootOps() -> bootIntegrationHarness() (the ONE canonical helper).
/**
 * PRA-D-04 / PRA-D-06 (post-release audit, 2026-12-06) — on live PostgreSQL.
 *
 * D-04  The incident source opens ONE condition class per stored-failed
 *       timestamp fact, and each class is exactly the population of its
 *       Evidence-ops predicate (TSA_CONDITION_CLASS_WHERE): no token (null or
 *       ''), kept-not-validated, validation refused. Pending and validated
 *       timestamps open nothing. An existing "missing" condition on a record
 *       with a kept token (the 4 production rows) is reconciled by the normal
 *       sync: the right condition opens, the old one closes as RECLASSIFIED
 *       (own event, never a recovery). Validation resolves from domain truth.
 * D-06  The source-truth recovery sweep stamps `lastConfirmedAtUtc` when its
 *       probe CONFIRMS a condition still holds, and never on a probe that
 *       could not check (UNKNOWN) or found nothing to check (NOT_APPLICABLE).
 *
 * Scoped to this file's own workspace, records and incidents; everything it
 * creates is removed in afterAll (CI runs every suite on one database).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TSA_VALIDATION_FAILED_CODE_LIST } from "@proovra/shared";

import { bootOps, makeUser, makeWorkspace, seedEvidence, type Ctx } from "./operations-truth-fixtures.js";

const REFUSED = TSA_VALIDATION_FAILED_CODE_LIST[0];
const TOKEN = "dG9rZW4=";

describe("PRA-D-04 / PRA-D-06 — timestamp condition classes and probe confirmation", () => {
  let c: Ctx;
  let teamId: string;
  let ownerId: string;
  let integrity: typeof import("../src/services/operations/evidence-integrity-conditions.service.js");
  let cohorts: typeof import("../src/services/admin/evidence-health-cohorts.service.js");
  let recovery: typeof import("../src/services/operations/source-truth-recovery.service.js");
  let projectIncident: typeof import("../src/services/observability/incident.service.js").projectIncident;
  let readUnresolvedIncidentCurrency: typeof import("../src/services/operations/incident-currency.service.js").readUnresolvedIncidentCurrency;
  const ev: Record<string, string> = {};

  const incidentsFor = (evidenceId: string) =>
    c.prisma.operationalIncident.findMany({
      where: { teamId, fingerprint: { endsWith: `:${evidenceId}` } },
      orderBy: { firstSeenAtUtc: "asc" },
    });

  beforeAll(async () => {
    c = await bootOps();
    integrity = await import("../src/services/operations/evidence-integrity-conditions.service.js");
    cohorts = await import("../src/services/admin/evidence-health-cohorts.service.js");
    recovery = await import("../src/services/operations/source-truth-recovery.service.js");
    ({ projectIncident } = await import("../src/services/observability/incident.service.js"));
    ({ readUnresolvedIncidentCurrency } = await import("../src/services/operations/incident-currency.service.js"));
    const owner = await makeUser(c, "pra-d04-owner");
    ownerId = owner.id;
    teamId = (await makeWorkspace(c, owner.id, { name: "pra-d04-ws" })).teamId;

    const seed = async (key: string, shape: Record<string, unknown>) => {
      const row = await seedEvidence(c, teamId, ownerId, { title: `pra-d04 ${key}`, ...shape });
      ev[key] = row.id as string;
    };
    await seed("nullToken", { tsaStatus: "FAILED", tsaTokenBase64: null, tsaFailureCode: "tsa_provider_unreachable" });
    await seed("emptyToken", { tsaStatus: "FAILED", tsaTokenBase64: "", tsaFailureCode: null });
    await seed("emptyTokenRefusedCode", { tsaStatus: "FAILED", tsaTokenBase64: "", tsaFailureCode: REFUSED });
    await seed("keptNoCode", { tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: null });
    await seed("keptRefused", { tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: REFUSED });
    await seed("pending", { tsaStatus: "PENDING", tsaTokenBase64: null });
    await seed("validated", { tsaStatus: "STAMPED", tsaTokenBase64: TOKEN, tsaValidatedAtUtc: new Date() });
    await seed("legacyStamped", { tsaStatus: "STAMPED", tsaTokenBase64: TOKEN, tsaValidatedAtUtc: null });
    // The 4-production-records shape, with the condition the OLD source opened.
    await seed("legacyMisfiled", { tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaFailureCode: "tsa_trust_anchor_not_configured" });
    await c.prisma.operationalIncident.create({
      data: {
        teamId,
        scope: "WORKSPACE",
        sourceId: "evidence_integrity.tsa_failed",
        category: "EVIDENCE_INTEGRITY",
        severity: "CRITICAL",
        status: "OPEN",
        fingerprint: `tsa_failure:${ev.legacyMisfiled}`,
        title: "Trusted timestamp missing",
        safeSummary: "pra-d04 legacy",
        relatedEvidenceId: ev.legacyMisfiled,
        lastSeenAtUtc: new Date("2026-10-05T00:00:00Z"),
        updatedAt: new Date(),
      },
    });
  }, 900_000);

  afterAll(async () => {
    if (c && teamId) {
      await c.prisma.operationalIncidentSlaCycle.deleteMany({ where: { incident: { teamId } } });
      await c.prisma.operationalIncidentEvent.deleteMany({ where: { incident: { teamId } } });
      await c.prisma.operationalIncident.deleteMany({ where: { teamId } });
    }
    await c?.h.cleanup();
  });

  it("D-04 the sync opens one class per record, and pending / validated / legacy-stamped open nothing", async () => {
    await integrity.syncEvidenceIntegrityConditions({ teamId }, c.prisma);
    const open = await c.prisma.operationalIncident.findMany({
      where: { teamId, category: "EVIDENCE_INTEGRITY", status: { in: ["OPEN", "ACKNOWLEDGED"] }, fingerprint: { startsWith: "tsa_" } },
      select: { fingerprint: true, sourceId: true, title: true },
    });
    const byFp = new Map(open.map((o) => [o.fingerprint, o]));
    const expected: Array<[string, string]> = [
      ["nullToken", "tsa_failure"],
      ["emptyToken", "tsa_failure"],
      ["emptyTokenRefusedCode", "tsa_failure"],
      ["keptNoCode", "tsa_not_validated"],
      ["keptRefused", "tsa_validation_failed"],
      ["legacyMisfiled", "tsa_not_validated"],
    ];
    for (const [key, cls] of expected) {
      const row = byFp.get(`${cls}:${ev[key]}`);
      expect(row, `${key} → ${cls}`).toBeDefined();
      expect(row!.sourceId).toBe("evidence_integrity.tsa_failed");
    }
    // Exactly one OPEN TSA class per record.
    for (const key of Object.keys(ev)) {
      const mine = open.filter((o) => o.fingerprint.endsWith(`:${ev[key]}`));
      const want = expected.some(([k]) => k === key) ? 1 : 0;
      expect(mine.length, key).toBe(want);
    }
    expect(byFp.get(`tsa_not_validated:${ev.keptNoCode}`)!.title).toMatch(/^Timestamp kept, not validated/);
    expect(byFp.get(`tsa_validation_failed:${ev.keptRefused}`)!.title).toMatch(/^Trusted timestamp validation failed/);
    expect(byFp.get(`tsa_failure:${ev.emptyToken}`)!.title).toMatch(/^Trusted timestamp missing/);
  });

  it("D-04 each condition class is exactly its Evidence-ops predicate's population", async () => {
    const mine = Object.values(ev);
    for (const [cls, where] of Object.entries(cohorts.TSA_CONDITION_CLASS_WHERE)) {
      const records = await c.prisma.evidence.findMany({
        where: { AND: [{ id: { in: mine } }, { deletedAt: null }, where] },
        select: { id: true },
      });
      const conditions = await c.prisma.operationalIncident.findMany({
        where: { teamId, fingerprint: { startsWith: `${cls}:` }, status: { in: ["OPEN", "ACKNOWLEDGED", "SUPPRESSED"] } },
        select: { relatedEvidenceId: true },
      });
      expect(conditions.map((x) => x.relatedEvidenceId).sort(), cls).toEqual(records.map((r) => r.id).sort());
    }
  });

  it("D-04 the misfiled 'missing' condition is closed as RECLASSIFIED (not recovered), with an audit event", async () => {
    const rows = await incidentsFor(ev.legacyMisfiled);
    const old = rows.find((r) => r.fingerprint === `tsa_failure:${ev.legacyMisfiled}`)!;
    expect(old.status).toBe("RESOLVED");
    expect(old.resolvedByUserId).toBeNull();
    expect(old.resolutionNote).toMatch(/^Reclassified, not recovered/);
    const events = await c.prisma.operationalIncidentEvent.findMany({ where: { incidentId: old.id }, select: { eventType: true, metadataJson: true } });
    const reclass = events.find((e) => e.eventType === "closed_reclassified");
    expect(reclass).toBeDefined();
    expect(reclass!.metadataJson).toMatchObject({ integrityClass: "tsa_failure", reclassifiedAs: "tsa_not_validated" });
    expect(events.some((e) => e.eventType === "resolved_by_domain_truth")).toBe(false);
    const replacement = rows.find((r) => r.fingerprint === `tsa_not_validated:${ev.legacyMisfiled}`)!;
    expect(replacement.status).toBe("OPEN");
    // The evidence row itself is untouched: nothing was requested or rewritten.
    const record = await c.prisma.evidence.findUnique({ where: { id: ev.legacyMisfiled }, select: { tsaStatus: true, tsaTokenBase64: true, tsaValidatedAtUtc: true } });
    expect(record).toEqual({ tsaStatus: "FAILED", tsaTokenBase64: TOKEN, tsaValidatedAtUtc: null });
  });

  it("D-04 a second pass changes nothing (idempotent)", async () => {
    const before = await c.prisma.operationalIncident.count({ where: { teamId } });
    const r = await integrity.syncEvidenceIntegrityConditions({ teamId }, c.prisma);
    expect(r.opened).toBe(0);
    expect(r.resolved).toBe(0);
    expect(await c.prisma.operationalIncident.count({ where: { teamId } })).toBe(before);
  });

  it("D-06 the probe sweep stamps lastConfirmedAtUtc on a confirmed condition only", async () => {
    // A row whose probe cannot check it: a TSA source row naming an OTS class
    // (routing mismatch → UNKNOWN), and one naming no record (NOT_APPLICABLE).
    const unknown = await c.prisma.operationalIncident.create({
      data: {
        teamId, scope: "WORKSPACE", sourceId: "evidence_integrity.tsa_failed", category: "EVIDENCE_INTEGRITY",
        severity: "WARNING", status: "OPEN", fingerprint: `ots_failure:${ev.nullToken}`, title: "pra-d06 unknown",
        safeSummary: "pra-d06", updatedAt: new Date(),
      },
    });
    const missingSubject = await c.prisma.operationalIncident.create({
      data: {
        teamId, scope: "WORKSPACE", sourceId: "evidence_integrity.tsa_failed", category: "EVIDENCE_INTEGRITY",
        severity: "WARNING", status: "OPEN", fingerprint: "tsa_failure:00000000-0000-4000-8000-00000000d06a", title: "pra-d06 gone",
        safeSummary: "pra-d06", updatedAt: new Date(),
      },
    });
    const now = new Date();
    await recovery.sweepSourceTruthRecoveries({ teamId, sourceId: "evidence_integrity.tsa_failed", now }, c.prisma);

    const confirmed = await c.prisma.operationalIncident.findFirst({ where: { teamId, fingerprint: `tsa_failure:${ev.emptyToken}` } });
    expect(confirmed!.status).toBe("OPEN");
    expect(confirmed!.lastConfirmedAtUtc?.toISOString()).toBe(now.toISOString());
    // A confirmation is not an occurrence: lastSeenAtUtc is the producer's.
    expect(confirmed!.lastSeenAtUtc.toISOString()).not.toBe(now.toISOString());

    const notChecked = await c.prisma.operationalIncident.findMany({
      where: { id: { in: [unknown.id, missingSubject.id] } },
      select: { id: true, status: true, lastConfirmedAtUtc: true },
    });
    for (const r of notChecked) {
      expect(r.status, r.id).toBe("OPEN");
      expect(r.lastConfirmedAtUtc, r.id).toBeNull();
    }
    // A reclassified (closed) row is never confirmed either.
    const old = await c.prisma.operationalIncident.findFirst({ where: { teamId, fingerprint: `tsa_failure:${ev.legacyMisfiled}` } });
    expect(old!.lastConfirmedAtUtc).toBeNull();
    await c.prisma.operationalIncident.deleteMany({ where: { id: { in: [unknown.id, missingSubject.id] } } });
  });

  it("D-06 the platform incident projection carries the confirmation and the currency reason states it", async () => {
    const row = await c.prisma.operationalIncident.findFirst({ where: { teamId, fingerprint: `tsa_failure:${ev.emptyToken}` } });
    const projected = projectIncident(row!, { audience: "PLATFORM" });
    expect(projected.lastConfirmedAtUtc).toBe(row!.lastConfirmedAtUtc!.toISOString());
    const reading = await readUnresolvedIncidentCurrency({ where: { id: row!.id } }, c.prisma);
    expect(reading.byId.get(row!.id)).toMatchObject({ currency: "current", rule: "RECORD_PROBE_CONFIRMED" });
  });

  it("D-04 a validated timestamp resolves its condition from domain truth", async () => {
    await c.prisma.evidence.update({
      where: { id: ev.keptNoCode },
      data: { tsaStatus: "STAMPED", tsaValidatedAtUtc: new Date(), tsaFailureCode: null },
    });
    await integrity.syncEvidenceIntegrityConditions({ teamId }, c.prisma);
    const row = await c.prisma.operationalIncident.findFirst({ where: { teamId, fingerprint: `tsa_not_validated:${ev.keptNoCode}` } });
    expect(row!.status).toBe("RESOLVED");
    expect(row!.resolutionNote).toMatch(/timestamp is validated/);
    const events = await c.prisma.operationalIncidentEvent.findMany({ where: { incidentId: row!.id }, select: { eventType: true } });
    expect(events.some((e) => e.eventType === "resolved_by_domain_truth")).toBe(true);
  });
});
