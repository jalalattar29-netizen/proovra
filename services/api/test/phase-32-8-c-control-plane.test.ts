import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * Phase 32.8C — Enterprise Operations Control Plane.
 *
 * Source-contract tests:
 *
 *  PART 1 — Schema: assignment lifecycle fields on OperationalIncident +
 *           OperationalCorrelation model + 1 new enum
 *  PART 2 — Migration: idempotent, additive, with rollback plan
 *  PART 3 — Incident generator: deterministic, real sources, bounded,
 *           non-blocking, no fake incidents
 *  PART 4 — Correlation engine: deterministic patterns, bounded reads,
 *           idempotent upsert, expiry, no fake data
 *  PART 5 — assignIncident action: workspace-member check, audited,
 *           metric registered, no auth weakening
 *  PART 6 — Routes: /v1/ops/incidents/:id/assign exists; ack/resolve/
 *           suppress preserved
 *  PART 7 — Envelope: incidents.correlations[] exposed; assignment
 *           fields exposed on IncidentItem
 *  PART 8 — Frontend renders correlations + assignment chips
 *  PART 9 — No fake data / no legal overclaim / no secret leakage /
 *           no page-load side effects
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { renderConditionMessage } from "@proovra/shared";

function readApi(rel: string): string {
  return translatedDisplaySource(readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8"));
}
function readWeb(rel: string): string {
  return translatedDisplaySource(readFileSync(
    fileURLToPath(new URL(`../../../apps/web/${rel}`, import.meta.url)),
    "utf8",
  ));
}

const SCHEMA = readApi("prisma/schema.prisma");
const MIGRATION = readApi(
  "prisma/migrations/20260627100000_phase328c_control_plane_closure/migration.sql",
);
const GENERATOR = readApi("src/services/dashboard/incident-generator.service.ts");
/** The ONE observation authority per source — counts, thresholds, identities. */
const PROBES = readApi("src/services/operations/operations-source-probes.ts");
/** The ONE writer of the platform's own conditions (OPS-009 / OPS-022). */
const PLATFORM_CONDITIONS = readApi("src/services/operations/platform-conditions.service.ts");
const CORRELATION = readApi(
  "src/services/dashboard/incident-correlation.service.ts",
);
const INCIDENT_SVC = readApi("src/services/observability/incident.service.ts");
const OPS_ROUTES = readApi("src/routes/ops.routes.ts");
const COMMAND_CENTER = readApi(
  "src/services/dashboard/command-center.service.ts",
);
const RECONCILIATION = readApi(
  "src/services/operations/operations-reconciliation.service.ts",
);
const CC_TYPES = readWeb("components/command-center/types.ts");
const CC_TSX = readWeb("components/command-center/CommandCenter.tsx");

// =============================================================================
// PART 1 — Schema
// =============================================================================

describe("Phase 32.8C control plane — schema additions", () => {
  it("OperationalIncident gains assignment lifecycle fields", () => {
    const block = SCHEMA.match(/model\s+OperationalIncident\s*\{[\s\S]*?\n\}/);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/assignedOperatorUserId\s+String\?\s+@map\("assigned_operator_user_id"\)/);
    expect(block![0]).toMatch(/assignedByUserId\s+String\?\s+@map\("assigned_by_user_id"\)/);
    expect(block![0]).toMatch(/assignedAtUtc\s+DateTime\?\s+@map\("assigned_at_utc"\)/);
    expect(block![0]).toMatch(/@@index\(\[assignedOperatorUserId\]\)/);
  });

  it("OperationalCorrelation model + enum exist", () => {
    expect(SCHEMA).toMatch(/model\s+OperationalCorrelation\s*\{/);
    expect(SCHEMA).toMatch(/enum\s+OperationalCorrelationType\s*\{/);
    expect(SCHEMA).toMatch(/@@map\("operational_correlations"\)/);
  });

  it("OperationalCorrelation has unique (teamId, correlationKey)", () => {
    expect(SCHEMA).toMatch(/@@unique\(\[teamId,\s*correlationKey\]\)/);
  });

  it("OperationalCorrelationType lists the bounded pattern catalog", () => {
    for (const v of [
      "PIPELINE_DEGRADATION",
      "REVIEW_BOTTLENECK",
      "AUDIT_READINESS_GAP",
      "GOVERNANCE_ESCALATION",
      "INFRASTRUCTURE_PRESSURE",
      "QUEUE_SATURATION_CHAIN",
      "RETRY_STORM_CHAIN",
      "OTHER",
    ]) {
      expect(SCHEMA).toContain(v);
    }
  });

  it("OperationalCorrelation bounds operator-safe strings to 400 chars", () => {
    expect(SCHEMA).toMatch(/rootOperationalCause\s+String\s+@map\("root_operational_cause"\)\s+@db\.VarChar\(400\)/);
    expect(SCHEMA).toMatch(/operationalSummary\s+String\s+@map\("operational_summary"\)\s+@db\.VarChar\(400\)/);
    expect(SCHEMA).toMatch(/recommendedAction\s+String\s+@map\("recommended_action"\)\s+@db\.VarChar\(400\)/);
  });

  it("OperationalCorrelation has expiry field for auto-rotation", () => {
    expect(SCHEMA).toMatch(/expiresAtUtc\s+DateTime\s+@map\("expires_at_utc"\)/);
  });
});

// =============================================================================
// PART 2 — Migration
// =============================================================================

describe("Phase 32.8C control plane — migration source-contract", () => {
  it("ADD COLUMN IF NOT EXISTS on operational_incidents (assignment columns)", () => {
    expect(MIGRATION).toMatch(/ALTER TABLE "operational_incidents"[\s\S]*?ADD COLUMN IF NOT EXISTS "assigned_operator_user_id"/);
    expect(MIGRATION).toMatch(/ADD COLUMN IF NOT EXISTS "assigned_by_user_id"/);
    expect(MIGRATION).toMatch(/ADD COLUMN IF NOT EXISTS "assigned_at_utc"/);
  });

  it("creates operational_correlations idempotently", () => {
    expect(MIGRATION).toMatch(/CREATE TABLE IF NOT EXISTS "operational_correlations"/);
  });

  it("creates OperationalCorrelationType enum with IF NOT EXISTS guard", () => {
    expect(MIGRATION).toMatch(
      /IF NOT EXISTS \(SELECT 1 FROM pg_type WHERE typname = 'OperationalCorrelationType'\)/,
    );
  });

  it("documents that the data is ADVISORY and writes never block core flows", () => {
    expect(MIGRATION).toMatch(/ADVISORY operational data/);
  });

  it("documents a full rollback plan in header", () => {
    expect(MIGRATION).toMatch(/Rollback \(operator-side, in psql\):/);
    expect(MIGRATION).toMatch(/DROP TABLE IF EXISTS "operational_correlations"/);
    expect(MIGRATION).toMatch(/DROP COLUMN IF EXISTS "assigned_at_utc"/);
  });

  it("creates dashboard read-pattern indexes", () => {
    expect(MIGRATION).toContain('"operational_correlations_team_id_last_detected_at_utc_idx"');
    expect(MIGRATION).toContain('"operational_correlations_team_id_severity_idx"');
    expect(MIGRATION).toContain('"operational_incidents_assigned_operator_user_id_idx"');
  });
});

// =============================================================================
// PART 3 — Incident generator
// =============================================================================

describe("Phase 32.8C control plane — incident generator", () => {
  it("exports generateIncidentsForWorkspace as the public entry point", () => {
    expect(GENERATOR).toMatch(/export async function generateIncidentsForWorkspace\(/);
  });

  it("routes every generated incident through the existing recordIncident upsert", () => {
    expect(GENERATOR).toMatch(/import\s*\{[\s\S]*?recordIncident[\s\S]*?\}\s*from\s*"\.\.\/observability\/incident\.service\.js"/);
    expect(GENERATOR).toMatch(/await\s+recordIncident\(/);
  });

  // -------------------------------------------------------------------------
  // THE RULES MOVED, AND THE THREE ASSERTIONS BELOW MOVED WITH THEM.
  //
  // Each per-rule scanner used to be a private function in the generator, so
  // the count, the threshold and the fingerprint were things only DISCOVERY
  // could reach. That is precisely why an operator could declare a report
  // backlog resolved while 26 records were still above the threshold: the
  // resolve path had no way to ask.
  //
  // The observation now lives with its SOURCE, in `operations-source-probes`,
  // and five callers share it. These assertions therefore read that module —
  // they are the same claims about the same code, pointed at where the code
  // now is, plus one new claim that the generator still consumes it.
  // -------------------------------------------------------------------------
  it("every rule reads from real existing tables — no fabricated data", () => {
    expect(PROBES).toMatch(/client\.evidence\.count/);
    expect(PROBES).toMatch(/client\.evidenceReviewWorkflow\.count/);
    // OPS-001 / OPS-002 / OPS-009 — the three "rules" that read the incident
    // table itself, page-visit telemetry snapshots and a second heartbeat
    // detector are gone. Platform health is read from its own authorities.
    expect(PROBES).not.toMatch(/client\.operationalIncident\.count/);
    expect(PROBES).not.toMatch(/queueTelemetrySnapshot|workerTelemetrySnapshot/);
    expect(PLATFORM_CONDITIONS).toMatch(/getWorkerFleetHealth/);
    expect(PLATFORM_CONDITIONS).toMatch(/listFailedJobs/);
    expect(PLATFORM_CONDITIONS).toMatch(/getQueueInventory/);
    // …and the generator observes through that module rather than counting
    // anything itself. A second count here would be the defect again.
    expect(GENERATOR).toMatch(/observeAggregate\(spec,/);
    expect(GENERATOR).not.toMatch(/prisma\.\w+\.count\(/);
  });

  it("every threshold is a named constant (deterministic, no magic numbers in fingerprints)", () => {
    for (const k of [
      "REPORT_BACKLOG_HIGH",
      "REPORT_BACKLOG_CRITICAL",
      "PACKAGE_BACKLOG_HIGH",
      "PACKAGE_BACKLOG_CRITICAL",
      "STALE_REVIEW_HOURS",
      "COORDINATION_STALE_DAYS",
    ]) {
      expect(PROBES).toContain(k);
    }
    for (const k of ["QUEUE_FAILURE_WINDOW_MS", "QUEUE_FAILURE_HIGH_COUNT"]) {
      expect(PLATFORM_CONDITIONS).toContain(`export const ${k}`);
    }
    // The heartbeat window is the fleet authority's own, never a second copy.
    for (const k of ["RETRY_STORM_OCCURRENCE_THRESHOLD", "TELEMETRY_STALE_MINUTES", "WORKER_HEARTBEAT_STALE_MINUTES"]) {
      expect(PROBES).not.toContain(k);
    }
  });

  it("generator wraps every rule in try/catch and never throws", () => {
    expect(GENERATOR).toMatch(/Generator failures NEVER block/);
    expect(GENERATOR).toMatch(/try\s*\{[\s\S]*?recordIncident/);
  });

  it("fingerprints are stable per (workspace, rule) for idempotent dedup", () => {
    // Every aggregate fingerprint is `<prefix>:<teamId>`, so the existing
    // unique(teamId, fingerprint) constraint collapses repeats — and it is
    // built in exactly ONE place, so the sweep, the resolve path and the
    // recovery sweep address the same row by construction rather than by six
    // template literals happening to agree.
    expect(PROBES).toMatch(/return `\$\{spec\.fingerprintPrefix\}:\$\{teamId\}`/);
    const prefixes = PROBES.match(/fingerprintPrefix:\s*"[^"]+"/g);
    expect(prefixes).not.toBeNull();
    // Four workspace aggregates (the unreachable unsigned-aged count was
    // retired, OPS-13). The three platform "aggregates" became ONE platform
    // writer with no tenant in the key (OPS-009).
    expect(prefixes!.length).toBeGreaterThanOrEqual(4);
    // Distinct: two sources sharing a prefix would share a condition.
    expect(new Set(prefixes).size).toBe(prefixes!.length);
  });

  it("titles carry no count, so a value cannot freeze in one", () => {
    // The defect: `Report backlog above threshold (26)` was written on create
    // and never rewritten, so 26 stayed true-looking for the life of the
    // condition. Titles are stable now and the value lives in the metric.
    const titles = PROBES.match(/stableTitle:\s*"[^"]+"/g) ?? [];
    expect(titles.length).toBeGreaterThanOrEqual(4);
    for (const t of titles) expect(t).not.toMatch(/\d/);
    // The platform writer's titles carry no count either: the value is in the
    // metric, and a queue's label is a name. Its titles are catalogue codes
    // now, so the check reads the codes it writes and the titles they render.
    const platformCodes = [...PLATFORM_CONDITIONS.matchAll(/code:\s*"(ops\.[a-z0-9_.]+)"/g)].map((m) => m[1]!);
    expect(platformCodes).toEqual(expect.arrayContaining(["ops.platform.worker_heartbeat_stale", "ops.job.background_failure"]));
    expect(PLATFORM_CONDITIONS).not.toMatch(/^\s*title:/m);
    // Each code is rendered with the params its writer passes, so a title that
    // embedded one of them would show a digit here.
    const PARAMS: Record<string, Record<string, unknown>> = {
      "ops.job.background_failure": { queue: "Reports" },
      "ops.platform.unreferenced_published_artifacts": { recent: 2, total: 7 },
    };
    for (const code of platformCodes) {
      for (const locale of ["en", "de", "ar"] as const) {
        const rendered = renderConditionMessage(locale, code, (PARAMS[code] ?? {}) as never);
        expect(rendered, code).not.toBeNull();
        expect(rendered!.title, `${code}/${locale}`).not.toMatch(/\d/);
      }
    }
  });

  it("never projects raw bytes / signed URLs / storage keys", () => {
    expect(GENERATOR).not.toMatch(/storageKey/i);
    expect(GENERATOR).not.toMatch(/signedUrl/i);
    expect(GENERATOR).not.toMatch(/canonicalBytes/);
  });

  it("never uses legal-overclaim language", () => {
    for (const banned of ["admissible", "authentic", "proves", "court-ready"]) {
      expect(GENERATOR).not.toMatch(new RegExp(`\\b${banned}\\b`, "i"));
    }
  });
});

// =============================================================================
// PART 4 — Correlation engine
// =============================================================================

describe("Phase 32.8C control plane — correlation engine", () => {
  it("exports correlateWorkspaceIncidents + listWorkspaceCorrelations", () => {
    expect(CORRELATION).toMatch(/export async function correlateWorkspaceIncidents\(/);
    expect(CORRELATION).toMatch(/export async function listWorkspaceCorrelations\(/);
  });

  it("scan is bounded (≤ 200 incidents, ≤ 2h window)", () => {
    expect(CORRELATION).toMatch(/take:\s*200/);
    expect(CORRELATION).toMatch(/CORRELATION_WINDOW_HOURS\s*=\s*2/);
  });

  it("correlations expire automatically", () => {
    expect(CORRELATION).toMatch(/CORRELATION_EXPIRY_HOURS\s*=\s*24/);
    expect(CORRELATION).toMatch(/expiresAtUtc:\s*\{\s*gt:\s*now\s*\}/);
  });

  it("upserts on (teamId, correlationKey) — idempotent on re-detection", () => {
    expect(CORRELATION).toMatch(/prisma\.operationalCorrelation\.upsert/);
    expect(CORRELATION).toMatch(/teamId_correlationKey/);
  });

  it("detects each bounded pattern (no statistical scoring, no ML)", () => {
    for (const pattern of [
      "PIPELINE_DEGRADATION",
      "RETRY_STORM_CHAIN",
      "INFRASTRUCTURE_PRESSURE",
      "GOVERNANCE_ESCALATION",
      "AUDIT_READINESS_GAP",
      "QUEUE_SATURATION_CHAIN",
    ]) {
      expect(CORRELATION).toContain(`"${pattern}"`);
    }
  });

  it("never reads job payloads / signed URLs / raw bytes", () => {
    expect(CORRELATION).not.toMatch(/storageKey/i);
    expect(CORRELATION).not.toMatch(/signedUrl/i);
    // The string "payloads" appears once in a comment promising NOT to
    // expose them. We forbid the explicit `payload:` query selector
    // pattern instead.
    expect(CORRELATION).not.toMatch(/payload:\s*true/);
  });

  it("scan failure returns zero — never blocks dashboard", () => {
    expect(CORRELATION).toMatch(
      /Read failure — return zero/,
    );
  });

  it("bounded strings: every operator-facing string is .slice(0, 400)", () => {
    expect(CORRELATION).toMatch(/rootOperationalCause\.slice\(0,\s*400\)/);
    expect(CORRELATION).toMatch(/operationalSummary\.slice\(0,\s*400\)/);
    expect(CORRELATION).toMatch(/recommendedAction\.slice\(0,\s*400\)/);
  });
});

// =============================================================================
// PART 5 — assignIncident action
// =============================================================================

describe("Phase 32.8C control plane — assignIncident action", () => {
  it("exports assignIncident from the existing incident service", () => {
    expect(INCIDENT_SVC).toMatch(/export async function assignIncident\(/);
  });
  // Members re-audit 3 (B5): `assignIncident` runs `assignIncidentWithin` in one
  // transaction; the body these pins read is the inner writer.

  it("assignIncident emits a tenant audit log row via the canonical facade", () => {
    const block = INCIDENT_SVC.match(/async function assignIncidentWithin[\s\S]*?\n\}\s*\n/);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/emitTenantAudit\(/);
    expect(block![0]).toMatch(// CONTRACT MIGRATION — closure pass (2026-08-22). The action is now chosen
    // by the transition: unassign is a real operation and deserves its own
    // audit verb rather than being logged as an assignment to nobody. The
    // assigned branch is unchanged and still asserted.
    /action: isUnassign\s*\n?\s*\? "observability\.incident\.unassigned"\s*\n?\s*: "observability\.incident\.assigned"/);
  });

  it("assignIncident emits an OperationalIncidentEvent history row", () => {
    const block = INCIDENT_SVC.match(/async function assignIncidentWithin[\s\S]*?\n\}\s*\n/);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/operationalIncidentEvent\.create/);
    expect(block![0]).toMatch(// CONTRACT MIGRATION — closure pass (2026-08-22). Same reason: the history
    // row names which transition happened, so "who gave this up, and when" is
    // answerable and not merely absent.
    /eventType: isUnassign \? "unassigned" : "assigned"/);
  });

  it("assignIncident bumps the operational_incident_assigned counter", () => {
    expect(INCIDENT_SVC).toMatch(/bump\("operational_incident_assigned"\)/);
  });

  it("assignIncident throws incident_not_found when row missing in workspace scope", () => {
    expect(INCIDENT_SVC).toMatch(
      /assignIncident[\s\S]*?if \(!existing\) throw new IncidentError\("incident_not_found"\)/,
    );
  });
});

// =============================================================================
// PART 6 — Routes
// =============================================================================

describe("Phase 32.8C control plane — routes", () => {
  it("POST /v1/ops/incidents/:id/assign is registered", () => {
    expect(OPS_ROUTES).toMatch(
      /app\.post\(\s*"\/v1\/ops\/incidents\/:id\/assign"/,
    );
  });

  /**
   * CONTRACT MIGRATION — Attention Architecture Phase 4B / D29 (2026-08-22).
   *
   * The INVARIANT is unchanged and still asserted: this mutation sits behind
   * `requireAuth` AND an authorization gate, and cannot reach its handler
   * without both. What changed is WHICH permission the gate asks for.
   *
   * `requireOpsActorAction` resolved to `identity.access_review.action` — the
   * permission that decides whether somebody keeps their ACCESS to a
   * workspace. Sixteen generic Operations mutations were gated on it, so
   * anyone allowed to acknowledge a failed report was thereby allowed to
   * adjudicate access reviews. The gate is now `requireOpsCapability` with the
   * Operations permission that describes the action, which is strictly
   * NARROWER than what this test used to accept.
   */
  it("assign route requires auth + the operations.assign capability", () => {
    const block = OPS_ROUTES.match(/app\.post\(\s*"\/v1\/ops\/incidents\/:id\/assign"[\s\S]*?\}\s*,\s*\)/);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/preHandler:\s*requireAuth/);
    expect(block![0]).toMatch(
      /requireOpsCapability\(req,\s*reply,\s*body\.teamId,\s*"operations\.assign"\)/,
    );
  });

  it("assign route validates assigneeUserId as a UUID", () => {
    expect(OPS_ROUTES).toMatch(/assigneeUserId:\s*z\.string\(\)\.uuid\(\)/);
  });

  it("assign route enforces workspace membership on the assignee", () => {
    const block = OPS_ROUTES.match(/app\.post\(\s*"\/v1\/ops\/incidents\/:id\/assign"[\s\S]*?\}\s*,\s*\)/);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(// CONTRACT MIGRATION — closure pass (2026-08-22).
    //
    // The INVARIANT is unchanged and is now STRICTER: the assignee must
    // belong to this workspace. What changed is that mere membership is no
    // longer enough. `prisma.teamMember.findFirst({ teamId, userId })` had NO
    // status predicate, so a SUSPENDED or REVOKED member — or one whose
    // temporary access had lapsed — was assignable, and the condition then
    // looked owned while nobody could act on it.
    //
    // `isAssignableOperator` is the canonical resolver that also powers the
    // picker, so the set shown and the set accepted cannot drift, and
    // cross-workspace assignment is refused by construction because the
    // resolver is scoped to teamId.
    /isAssignableOperator\(\{/);
    expect(block![0]).toMatch(/invalid_assignee/);
  });

  it("existing ack/resolve/suppress routes preserved", () => {
    expect(OPS_ROUTES).toMatch(/\/v1\/ops\/incidents\/:id\/ack/);
    expect(OPS_ROUTES).toMatch(/\/v1\/ops\/incidents\/:id\/resolve/);
    expect(OPS_ROUTES).toMatch(/\/v1\/ops\/incidents\/:id\/suppress/);
  });
});

// =============================================================================
// PART 7 — Envelope changes
// =============================================================================

describe("Phase 32.8C control plane — envelope changes", () => {
  it("CommandCenterIncidentItem exposes assignment + ack fields", () => {
    expect(COMMAND_CENTER).toMatch(/assignedOperatorUserId:\s*string \| null/);
    expect(COMMAND_CENTER).toMatch(/assignedAtUtc:\s*string \| null/);
    expect(COMMAND_CENTER).toMatch(/acknowledgedByUserId:\s*string \| null/);
    expect(COMMAND_CENTER).toMatch(/acknowledgedAtUtc:\s*string \| null/);
  });

  it("CommandCenterCorrelationItem type is exported", () => {
    expect(COMMAND_CENTER).toMatch(/export type CommandCenterCorrelationItem\s*=/);
    expect(COMMAND_CENTER).toMatch(/rootOperationalCause:\s*string/);
    expect(COMMAND_CENTER).toMatch(/linkedIncidentIds:\s*string\[\]/);
  });

  it("incidents section in envelope now carries correlations[]", () => {
    expect(COMMAND_CENTER).toMatch(
      /incidents:\s*\{[\s\S]*?correlations:\s*CommandCenterCorrelationItem\[\]/,
    );
  });

  it("runIncidents neither generates NOR ensures — it reads", () => {
    // WORKSPACE-SCOPE CONVERGENCE (§7.3) — this contract INVERTED, deliberately.
    //
    // It used to pin `generateIncidentsForWorkspace({ teamId }).catch(...)`:
    // opening Home ran the full multi-source discovery sweep inline, and it
    // was the ONLY thing that ever ran it. A workspace nobody opened was never
    // scanned and its Operations page rendered "clear" — not because it was,
    // but because nothing had looked.
    //
    // Discovery is now a scheduled run under a durable per-workspace lock.
    // Home ensures freshness and reads; it does not discover. The negative
    // assertion is the load-bearing half: it is what stops the inline sweep
    // being reintroduced by someone restoring "the missing generator call".
    /*
     * THIS CONTRACT INVERTED A SECOND TIME, AND FOR THE SAME REASON.
     *
     * The first inversion moved DISCOVERY off the read path and left an
     * "ensure" behind: Home would ask for a fresh run if the picture was
     * stale. But `ensureWorkspaceOperationsFresh` awaits
     * `reconcileWorkspaceOperations` when the run is stale, never-run or
     * stalled — so on those paths Home was still running the sweep inline and
     * waiting for it, which is what the first inversion set out to stop. Home
     * also discarded the return value on the line it called it, so it was a
     * side effect and nothing more.
     *
     * Correlation stayed here on the reasoning that "a projection over
     * conditions that already exist" is not a discovery sweep. True, and it
     * still WROTE: measured on the local fixture, one command-center GET
     * performed 36 database writes, 30 of them from the workflow generator
     * that correlation feeds. A read that writes is the thing being removed,
     * whether or not it also scans.
     *
     * All of it now runs in the scheduled sweep. The negative assertions are
     * the load-bearing half — they are what stops any of it being restored by
     * someone reinstating "the missing generator call".
     */
    for (const call of [
      "ensureWorkspaceOperationsFresh",
      "generateIncidentsForWorkspace",
      "correlateWorkspaceIncidents",
      "generateWorkflowsForWorkspace",
      "detectCausalityForWorkspace",
      "recordOrgHealthSnapshotForWorkspace",
      "computeReviewerCapacityForWorkspace",
      "projectOperationalGraphForWorkspace",
    ]) {
      expect(
        COMMAND_CENTER,
        `${call} must not be invoked on the command-center read path`,
      ).not.toMatch(new RegExp(`await\\s+${call}\\(`));
    }

    // The readers remain: Home shows what the sweep built.
    expect(COMMAND_CENTER).toMatch(/listWorkspaceCorrelations\(/);
    expect(COMMAND_CENTER).toMatch(/listWorkspaceWorkflows\(/);
    expect(COMMAND_CENTER).toMatch(/listWorkspaceCausalityChains\(/);
  });

  it("the work did not disappear — the scheduled sweep runs every generator", () => {
    /*
     * Moving work off a read path is only correct if something still does it.
     * The sweep already held a durable per-workspace lock and already ran on a
     * timer, so it is where these belong; a second scheduler for them would be
     * a second thing to keep alive.
     */
    for (const call of [
      "correlateWorkspaceIncidents",
      "generateWorkflowsForWorkspace",
      "detectCausalityForWorkspace",
      "recordOrgHealthSnapshotForWorkspace",
      "computeReviewerCapacityForWorkspace",
      "projectOperationalGraphForWorkspace",
    ]) {
      expect(
        RECONCILIATION,
        `${call} must run in the scheduled sweep`,
      ).toMatch(new RegExp(`await ${call}\\(`));
    }
    // Each one wrapped on its own: one failing generator must not take the
    // others, nor the discovery run, down with it.
    expect(
      (RECONCILIATION.match(/} catch \{/g) ?? []).length,
      "every generator is individually wrapped",
    ).toBeGreaterThanOrEqual(6);
  });

  it("runIncidents selects the assignment + acknowledgment fields", () => {
    expect(COMMAND_CENTER).toMatch(/assignedOperatorUserId:\s*true/);
    expect(COMMAND_CENTER).toMatch(/acknowledgedByUserId:\s*true/);
  });

  it("frontend types.ts mirrors backend additions", () => {
    expect(CC_TYPES).toMatch(/export type IncidentCorrelationItem\s*=/);
    expect(CC_TYPES).toMatch(/correlations:\s*IncidentCorrelationItem\[\]/);
    expect(CC_TYPES).toMatch(/assignedOperatorUserId:\s*string \| null/);
  });
});

// =============================================================================
// PART 8 — Frontend renders correlations + assignment
// =============================================================================

describe("Phase 32.8C control plane — frontend rendering", () => {
  it("IncidentCorrelations component renders the correlations strip", () => {
    expect(CC_TSX).toMatch(/function IncidentCorrelations\(/);
    expect(CC_TSX).toMatch(/data-cc-incident-correlations\b/);
    expect(CC_TSX).toMatch(/data-cc-incident-correlations-block\b/);
  });

  it("each correlation row exposes the operational hooks (root cause + summary + action)", () => {
    expect(CC_TSX).toMatch(/data-cc-correlation-type/);
    expect(CC_TSX).toMatch(/data-cc-correlation-severity/);
    expect(CC_TSX).toMatch(/data-cc-correlation-root/);
    expect(CC_TSX).toMatch(/data-cc-correlation-summary/);
    expect(CC_TSX).toMatch(/data-cc-correlation-action/);
  });

  it("incident row exposes assignment status hooks for accessibility/testing", () => {
    expect(CC_TSX).toMatch(/data-cc-incident-id/);
    expect(CC_TSX).toMatch(/data-cc-incident-status/);
    expect(CC_TSX).toMatch(/data-cc-incident-assigned/);
  });

  it("incident row renders assignment chip when an operator is assigned", () => {
    expect(CC_TSX).toMatch(/data-cc-incident-assigned-label/);
    // JSX expression form: `assigned {i.assignedOperatorUserId.slice(0, 8)}`
    expect(CC_TSX).toMatch(
      /assigned \{i\.assignedOperatorUserId\.slice\(0,\s*8\)\}/,
    );
  });

  it("dashboard is read-only: the incidents section explicitly states operator actions live on the ops page", () => {
    expect(CC_TSX).toMatch(
      /Operator actions[\s\S]*?live on the[\s\S]*?Operations Center/,
    );
  });

  it("no inline mutation buttons in the incidents section", () => {
    const block = CC_TSX.match(/function IncidentsSection\([\s\S]*?\n\}\s*\n/);
    expect(block).not.toBeNull();
    expect(block![0]).not.toMatch(/<button/);
    expect(block![0]).not.toMatch(/onClick/);
  });

  it("empty state enumerates every real source the generator scans", () => {
    // In customer words since a7b27efb5: stale telemetry and the worker
    // heartbeat are both "background processing", a retry storm is "repeated
    // retries". Every source the generator scans is still named.
    expect(CC_TSX).toMatch(/No open operational incidents/);
    expect(CC_TSX).toMatch(/report and package backlogs/);
    expect(CC_TSX).toMatch(/stale review assignments/);
    expect(CC_TSX).toMatch(/repeated retries/);
    expect(CC_TSX).toMatch(/background processing/);
    expect(CC_TSX).toMatch(/aged unsigned evidence/);
    expect(CC_TSX).toMatch(/stale coordination work/);
  });
});

// =============================================================================
// PART 9 — No-regression invariants
// =============================================================================

describe("Phase 32.8C control plane — no-regression invariants", () => {
  it("generator + correlation services never emit security/audit/custody events", () => {
    for (const src of [GENERATOR, CORRELATION]) {
      expect(src).not.toMatch(/recordSecurityEvent\(/);
      expect(src).not.toMatch(/recordCustodyEvent\(/);
    }
  });

  it("generator + correlation never generate signed URLs or report/package output", () => {
    for (const src of [GENERATOR, CORRELATION]) {
      expect(src).not.toMatch(/getSignedUrl/i);
      expect(src).not.toMatch(/generateReport/i);
      expect(src).not.toMatch(/generatePackage/i);
    }
  });

  it("assignIncident does NOT change incident status (assignment is orthogonal to lifecycle)", () => {
    const block = INCIDENT_SVC.match(/async function assignIncidentWithin[\s\S]*?\n\}\s*\n/);
    expect(block).not.toBeNull();
    // Allow `status` in the audit log metadata payload, but not as a
    // mutated field on the update.
    expect(block![0]).not.toMatch(/data:\s*\{[^}]*status:/);
  });

  it("envelope additions are nullable / default-empty (graceful degradation)", () => {
    // correlations falls back to an empty array on any read failure; the
    // mapping `correlations: section.correlations ?? []` is the operator-
    // visible guarantee.
    expect(CC_TSX).toMatch(/section\.correlations \?\? \[\]/);
  });

  it("control plane does NOT bypass auth: assign route still gates on a capability", () => {
    const block = OPS_ROUTES.match(/app\.post\(\s*"\/v1\/ops\/incidents\/:id\/assign"[\s\S]*?\}\s*,\s*\)/);
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/preHandler:\s*requireAuth/);
    expect(block![0]).toMatch(/requireOpsCapability/);
    // And specifically NOT the identity permission it used to borrow.
    expect(block![0]).not.toMatch(/identity\.access_review\.action/);
  });
});
