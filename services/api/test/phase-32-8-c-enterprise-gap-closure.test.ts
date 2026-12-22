import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * Phase 32.8C FINAL-3 — Enterprise Gap Closure.
 *
 * Source-contract tests covering:
 *
 *  PART 1 — Reviewer Ops + Governance: no hard personal-workspace fallback
 *  PART 2 — Header: no raw UUID; scope-derived label
 *  PART 3 — Schema: 4 new tables + 9 new enums
 *  PART 4 — Migration: idempotent + rollback documented
 *  PART 5 — Reviewer capacity engine (deterministic, real sources)
 *  PART 6 — Bulk actions service + routes (audited, permission gates,
 *           no destructive retry)
 *  PART 7 — Operational graph engine (real sources, idempotent)
 *  PART 8 — Organizational health writer (deterministic scoring)
 *  PART 9 — Persona resolver + capability matrix
 *  PART 10 — Dashboard envelope wiring
 *  PART 11 — Frontend renders new boards
 *  PART 12 — No regression invariants (no fake data, no overclaim,
 *            no auth bypass, no destructive retry)
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { webDictionaryEnValue } from "./_helpers/web-dictionary-copy";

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
  "prisma/migrations/20260629100000_phase328c_enterprise_gap_closure/migration.sql",
);
const REV_CAP = readApi("src/services/dashboard/reviewer-capacity.service.ts");
const BULK = readApi("src/services/dashboard/bulk-actions.service.ts");
const GRAPH = readApi("src/services/dashboard/operational-graph.service.ts");
const ORG_HEALTH = readApi("src/services/dashboard/org-health.service.ts");
const PERSONA = readApi("src/services/dashboard/persona-resolver.service.ts");
const OPS_ROUTES = readApi("src/routes/ops.routes.ts");
const COMMAND_CENTER = readApi(
  "src/services/dashboard/command-center.service.ts",
);
// Phase 12 Point 4 — the reviewer-ops command aggregator + its
// unmounted `ReviewerCommandConsole` were removed. The canonical
// reviewer read path is the console aggregator, and the canonical
// reviewer surface is `/review` → `ReviewerConsole`.
const REVIEWER_BACKEND = readApi("src/routes/reviewer-console.routes.ts");
const REVIEWER_TSX = readWeb(
  "components/reviewer-experience/ReviewInbox.tsx",
);
const REVIEWER_BULK_TSX = readWeb(
  "components/reviewer-experience/ReviewerBulkOpsBar.tsx",
);
const GOVERNANCE_TSX = readWeb(
  "components/governance-experience/GovernanceControlPlane.tsx",
);
// Product-reset: AppTopbarV2 (dead duplicate topbar) deleted; contract
// retargeted to the live AppAccountToolbar.
const TOPBAR_TSX = readWeb("components/app-shell-v2/AppAccountToolbar.tsx");
// account-menu refactor 2026-07-21 — the canonical account/workspace labels
// now live in the single client resolver; the toolbar renders them by binding.
const ACCOUNT_RESOLVER = readWeb("lib/navigation/accountMenu.ts");
const CC_TYPES = readWeb("components/command-center/types.ts");
const CC_TSX = readWeb("components/command-center/CommandCenter.tsx");

// =============================================================================
// PART 1 — Reviewer Ops + Governance: no hard personal-workspace fallback
// =============================================================================

describe("Phase 32.8C FINAL-3 — Reviewer Ops + Governance gating fix", () => {
  it("Reviewer Ops does NOT early-return a plain text fallback for personal workspace", () => {
    // The previous broken pattern wrapped EVERY non-team workspace in a
    // <section data-reviewer-personal> with only text. The reviewer
    // surface never ships that shape: page-level denial is the
    // structured PageRouteGate panel, and the only team-only affordance
    // inside the console (bulk triage) degrades to a labelled banner
    // rather than blanking the surface.
    expect(REVIEWER_TSX).not.toMatch(
      /<section className="cc-section" data-reviewer-personal>/,
    );
    // TEAM-SPEC R1 (2026-11-23) — the banner now explains the plan + role
    // requirement (bulk is no longer refused by workspace kind).
    expect(REVIEWER_BULK_TSX).toMatch(/data-reviewer-bulk-unavailable-banner/);
  });

  it("Reviewer Ops renders every console section for both scopes", () => {
    // The console renders its sections unconditionally; scope only
    // changes what is actionable, never what is visible.
    // Stage D (T-065) — the Inbox table; the review-stage summary moved to
    // Monitoring → Workload.
    expect(REVIEWER_TSX).toContain("data-inbox-table");
    // TEAM-SPEC §3 (2026-11-23) — the console's Escalations / Workload / SLA
    // tabs duplicated the Monitoring pages and were removed; the Review hub
    // tabs lead to /reviewer-ops/sla and /reviewer-ops/escalations instead.
    expect(REVIEWER_TSX).not.toMatch(/<EscalationsTable/);
    expect(REVIEWER_TSX).not.toMatch(/<WorkloadTable/);
    expect(REVIEWER_TSX).not.toMatch(/<SlaPanel/);
    // 2026-12-03 — the Inbox no longer has a saved-views panel.
    expect(REVIEWER_TSX).not.toMatch(/<SavedViewsPanel/);
    // No scope-conditional early return that swaps the whole surface.
    expect(REVIEWER_TSX).not.toMatch(/!isTeam \? \(/);
  });

  it("Governance does NOT early-return a plain text fallback for personal workspace", () => {
    expect(GOVERNANCE_TSX).not.toMatch(
      /<section className="cc-section" data-governance-personal>/,
    );
    expect(GOVERNANCE_TSX).toMatch(/data-governance-personal-banner/);
  });

  it("Reviewer Ops backend never marks a section 'not_applicable' by scope", () => {
    // The console aggregator degrades a section only when its own
    // sub-query fails; workspace scope never turns a section off.
    expect(REVIEWER_BACKEND).toMatch(/status:\s*"degraded"/);
    expect(REVIEWER_BACKEND).not.toMatch(/status:\s*"not_applicable"/);
  });

  it("Reviewer Ops personal banner labels the team-only action explicitly", () => {
    // TEAM-SPEC R1 — names the real requirement (plan + role), not "a workspace".
    expect(REVIEWER_BULK_TSX).toMatch(
      /Bulk review actions are available to workspace owners and admins[\s\S]{0,200}Open each review individually/,
    );
  });

  it("Governance personal banner labels team-only actions explicitly", () => {
    expect(GOVERNANCE_TSX).toMatch(
      /Team-only mutating actions[\s\S]{0,200}disabled with clear labels/,
    );
  });
});

// =============================================================================
// PART 2 — Header: no raw UUID
// =============================================================================

describe("Phase 32.8C FINAL-3 — header workspace display", () => {
  it("topbar NEVER falls back to a raw workspace id in the display (account-menu refactor 2026-07-21)", () => {
    // The active-workspace badge in the folded account menu renders the
    // canonical workspace NAME (getWorkspaceLabels → "Personal Space" or the
    // org displayName), never the raw id. Selector updated for the new DOM
    // (data-account-menu-header-workspace replaces the retired
    // data-workspace-name chip).
    const block = TOPBAR_TSX.match(
      /data-account-menu-header-workspace[\s\S]*?<\/span>/,
    );
    expect(block).not.toBeNull();
    expect(block![0]).not.toMatch(/workspaceId/);
    // The label is resolved by getWorkspaceLabels, not a raw id read.
    expect(TOPBAR_TSX).toMatch(/getWorkspaceLabels/);
  });

  it("topbar renders scope-derived label when name is missing", () => {
    // B2A-F-12 — copy moved to the web dictionary (i18n-app-shell.ts).
    expect(TOPBAR_TSX).toMatch(/name: t\("shellPersonalSpace"\)/);
    expect(TOPBAR_TSX).toMatch(/name: t\("shellWorkspace"\)/);
    expect(webDictionaryEnValue("app-shell", "shellPersonalSpace")).toBe("Personal Space");
    expect(webDictionaryEnValue("app-shell", "shellWorkspace")).toBe("Workspace");
  });

  // OBSOLETE — Phase 32.8 Foundation: topbar no longer fetches
  // /v1/teams itself. The canonical envelope's
  // `envelope.availableWorkspaces` carries pre-resolved names. See
  // phase-32-8-foundation-platform-context.test.ts.
  it("workspace switcher options render canonical labels, never raw UUIDs (P3/P4 domain remediation 2026-07-21)", () => {
    // ENTERPRISE TENANT MODEL — the switcher is the persistent context chip's
    // canonical panel; EVERY group renders its options through the ONE shared
    // SwitcherOption component, whose visible text is the resolver-produced
    // `label`. The raw id is only ever the `data-context-option={option.id}`
    // attribute, never display text.
    expect(TOPBAR_TSX).toMatch(/function SwitcherOption\(/); // (P3/P4 domain remediation 2026-07-21)
    // B2A-F-12 — a translated name may stand in for a resolver-fixed label
    // (Personal Space, from the dictionary); otherwise the resolver's label.
    expect(TOPBAR_TSX).toMatch(/\{label \?\? option\.label\}/); // (P3/P4 domain remediation 2026-07-21)
    expect(TOPBAR_TSX).toMatch(/label=\{t\("shellPersonalSpace"\)\}/);
    // Only the personal option is relabelled; every other option shows its own label.
    expect(TOPBAR_TSX.match(/(?<![-\w])label=\{/g) ?? []).toHaveLength(1);
    expect(TOPBAR_TSX).toMatch(/data-context-option=\{option\.id\}/); // (P3/P4 domain remediation 2026-07-21)
    // No id-as-visible-label fallback anywhere in the toolbar.
    expect(TOPBAR_TSX).not.toMatch(/option\.label \?\? option\.id/); // (P3/P4 domain remediation 2026-07-21)
    expect(TOPBAR_TSX).not.toMatch(/\{option\.id\}\s*<\//); // (P3/P4 domain remediation 2026-07-21)
    // The canonical labels themselves are produced by the client resolver:
    // the personal entry uses the bounded "Personal Space" literal;
    // organizations fall back to displayName / name / "Organization
    // workspace", never to the raw id.
    expect(ACCOUNT_RESOLVER).toMatch(/label:\s*"Personal Space"/);
    // Phase 12 Point 4: this pinned a dead `orgLabel(org)` helper that read the
    // FLAT `organizations` list Pass E replaced with the server-authorized
    // `contextOptions` projection. The live organization-workspace label comes
    // from that projection, and still falls back to a bounded literal rather
    // than to the raw id.
    expect(ACCOUNT_RESOLVER).toMatch(
      /label:\s*w\.workspaceName \?\? "Organization workspace"/,
    );
    expect(ACCOUNT_RESOLVER).not.toMatch(/function orgLabel\(/);
    // The resolver never uses the workspace id as a label fallback either.
    expect(ACCOUNT_RESOLVER).not.toMatch(/label:\s*w\.workspaceId/); // (P3/P4 domain remediation 2026-07-21)
  });
});

// =============================================================================
// PART 3 — Schema
// =============================================================================

describe("Phase 32.8C FINAL-3 — schema additions", () => {
  it("ReviewerCapacitySnapshot + ReviewerRoutingRecommendation models exist", () => {
    expect(SCHEMA).toMatch(/model\s+ReviewerCapacitySnapshot\s*\{/);
    expect(SCHEMA).toMatch(/model\s+ReviewerRoutingRecommendation\s*\{/);
    expect(SCHEMA).toMatch(/@@map\("reviewer_capacity_snapshots"\)/);
    expect(SCHEMA).toMatch(/@@map\("reviewer_routing_recommendations"\)/);
  });

  it("BulkOperationalActionRun + Item models + 3 enums exist", () => {
    expect(SCHEMA).toMatch(/model\s+BulkOperationalActionRun\s*\{/);
    expect(SCHEMA).toMatch(/model\s+BulkOperationalActionItem\s*\{/);
    expect(SCHEMA).toMatch(/enum\s+BulkOperationalActionType\s*\{/);
    expect(SCHEMA).toMatch(/enum\s+BulkOperationalActionStatus\s*\{/);
    expect(SCHEMA).toMatch(/enum\s+BulkOperationalActionItemStatus\s*\{/);
  });

  it("OperationalGraphNode + Edge models exist with unique constraints", () => {
    expect(SCHEMA).toMatch(/model\s+OperationalGraphNode\s*\{/);
    expect(SCHEMA).toMatch(/model\s+OperationalGraphEdge\s*\{/);
    expect(SCHEMA).toMatch(/@@unique\(\[teamId,\s*nodeType,\s*entityId\]\)/);
    expect(SCHEMA).toMatch(
      /@@unique\(\[teamId,\s*sourceNodeId,\s*targetNodeId,\s*edgeType\]\)/,
    );
  });

  it("OrganizationalHealthSnapshot model exists with bounded score columns", () => {
    expect(SCHEMA).toMatch(/model\s+OrganizationalHealthSnapshot\s*\{/);
    expect(SCHEMA).toMatch(/healthScore\s+Int\?/);
    expect(SCHEMA).toMatch(/auditReadinessScore\s+Int\?/);
    expect(SCHEMA).toMatch(/queueReliabilityScore\s+Int\?/);
  });

  it("BulkOperationalActionType enum lists the 8 bounded action types", () => {
    for (const v of [
      "BULK_ASSIGN_WORKFLOWS",
      "BULK_ESCALATE_WORKFLOWS",
      "BULK_SUPPRESS_INCIDENTS",
      "BULK_RESOLVE_WORKFLOWS",
      "BULK_SCHEDULE_RETRY",
      "BULK_ACKNOWLEDGE_INCIDENTS",
      "BULK_ADD_MITIGATION",
      "BULK_DISMISS_RECOMMENDATIONS",
    ]) {
      expect(SCHEMA).toContain(v);
    }
  });

  it("OperationalGraphNodeType lists the 12 bounded node types", () => {
    for (const v of [
      "INCIDENT",
      "WORKFLOW",
      "CORRELATION",
      "CASE",
      "EVIDENCE",
      "QUEUE",
      "WORKER",
      "REVIEWER",
      "GOVERNANCE_POLICY",
      "EXPORT",
      "REPORT",
      "PACKAGE",
    ]) {
      expect(SCHEMA).toContain(v);
    }
  });

  it("OperationalGraphEdgeType lists the 9 bounded edge types", () => {
    for (const v of [
      "CAUSED",
      "BLOCKS",
      "DEPENDS_ON",
      "IMPACTS",
      "ESCALATES_TO",
      "MITIGATES",
      "OWNS",
      "ASSIGNED_TO",
      "RELATED_TO",
    ]) {
      expect(SCHEMA).toContain(v);
    }
  });
});

// =============================================================================
// PART 4 — Migration
// =============================================================================

describe("Phase 32.8C FINAL-3 — migration source-contract", () => {
  it("creates all 7 tables idempotently", () => {
    for (const t of [
      "reviewer_capacity_snapshots",
      "reviewer_routing_recommendations",
      "bulk_operational_action_runs",
      "bulk_operational_action_items",
      "operational_graph_nodes",
      "operational_graph_edges",
      "organizational_health_snapshots",
    ]) {
      expect(MIGRATION).toMatch(
        new RegExp(`CREATE TABLE IF NOT EXISTS "${t}"`),
      );
    }
  });

  it("creates all 9 new enums with IF NOT EXISTS guards", () => {
    for (const name of [
      "ReviewerSaturationLevel",
      "ReviewerCapacitySource",
      "ReviewerRoutingRecommendationType",
      "ReviewerRoutingRecommendationStatus",
      "BulkOperationalActionType",
      "BulkOperationalActionStatus",
      "BulkOperationalActionItemStatus",
      "OperationalGraphNodeType",
      "OperationalGraphEdgeType",
    ]) {
      expect(MIGRATION).toMatch(
        new RegExp(`IF NOT EXISTS \\(SELECT 1 FROM pg_type WHERE typname = '${name}'\\)`),
      );
    }
  });

  it("documents rollback plan", () => {
    expect(MIGRATION).toMatch(/Rollback \(operator-side, in psql\):/);
    expect(MIGRATION).toMatch(/DROP TABLE IF EXISTS "organizational_health_snapshots"/);
    expect(MIGRATION).toMatch(/DROP TABLE IF EXISTS "reviewer_capacity_snapshots"/);
  });

  it("bulk_action_items has CASCADE FK to parent run", () => {
    expect(MIGRATION).toMatch(
      /bulk_operational_action_items_run_id_fkey[\s\S]*?ON DELETE CASCADE/,
    );
  });
});

// =============================================================================
// PART 5 — Reviewer capacity engine
// =============================================================================

describe("Phase 32.8C FINAL-3 — reviewer capacity engine", () => {
  it("exports computeReviewerCapacityForWorkspace + listReviewerCapacity + listReviewerRoutingRecommendations", () => {
    expect(REV_CAP).toMatch(/export async function computeReviewerCapacityForWorkspace\(/);
    expect(REV_CAP).toMatch(/export async function listReviewerCapacity\(/);
    expect(REV_CAP).toMatch(/export async function listReviewerRoutingRecommendations\(/);
  });

  it("reads from real EvidenceReviewWorkflow rows — no fake reviewers", () => {
    expect(REV_CAP).toMatch(/prisma\.evidenceReviewWorkflow\.findMany/);
  });

  it("recommendations are idempotent on (teamId, recommendationKey)", () => {
    expect(REV_CAP).toMatch(/prisma\.reviewerRoutingRecommendation\.upsert/);
    expect(REV_CAP).toMatch(/teamId_recommendationKey/);
  });

  it("never projects raw bytes / signed URLs / storage keys", () => {
    expect(REV_CAP).not.toMatch(/storageKey/i);
    expect(REV_CAP).not.toMatch(/signedUrl/i);
  });

  it("never uses legal-overclaim language", () => {
    for (const banned of ["admissible", "authentic", "proves", "court-ready"]) {
      expect(REV_CAP).not.toMatch(new RegExp(`\\b${banned}\\b`, "i"));
    }
  });
});

// =============================================================================
// PART 6 — Bulk actions service + routes
// =============================================================================

describe("Phase 32.8C FINAL-3 — bulk actions", () => {
  it("exports runBulkAction + getBulkActionRun", () => {
    expect(BULK).toMatch(/export async function runBulkAction\(/);
    expect(BULK).toMatch(/export async function getBulkActionRun\(/);
  });

  it("MAX_TARGETS is bounded at 200", () => {
    expect(BULK).toMatch(/MAX_TARGETS\s*=\s*200/);
  });

  it("fans out to the underlying lifecycle service per target (not a bypass)", () => {
    for (const fn of [
      "assignWorkflow",
      "escalateWorkflow",
      "resolveWorkflow",
      "addMitigation",
      "scheduleRetry",
      "suppressIncident",
      "acknowledgeIncident",
    ]) {
      expect(BULK).toContain(fn);
    }
  });

  it("BULK_SCHEDULE_RETRY only records intent — does NOT invoke a queue", () => {
    // The directive: "If a retry is unsafe: record 'retry review
    // scheduled' only."
    expect(BULK).toMatch(/SAFE retry intent only — does NOT invoke BullMQ/);
    expect(BULK).not.toMatch(/queue\.add/);
  });

  it("emits a single canonical tenant-audit row per run + per-target audit via the lifecycle service", () => {
    // PHASE 11 §3 Batch A — migrated onto the canonical emitTenantAudit
    // facade (authoritative workspaceId column instead of a free-form
    // metadata.teamId field).
    expect(BULK).toMatch(/emitTenantAudit\(/);
    expect(BULK).toMatch(/action:\s*`observability\.bulk_action\./);
  });

  it("BULK_ASSIGN_WORKFLOWS decides each assignee through the one assignment authority (proof: members-assignment-surfaces defect 2)", () => {
    expect(BULK).toMatch(/assertWorkAssigneeEligible\(/);
    expect(BULK).toMatch(/invalid_assignee/);
  });

  it("ops routes register POST + GET bulk-action endpoints", () => {
    expect(OPS_ROUTES).toMatch(
      /app\.post\(\s*"\/v1\/ops\/bulk-actions"/,
    );
    expect(OPS_ROUTES).toMatch(
      /app\.get\(\s*"\/v1\/ops\/bulk-actions\/:id"/,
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
  it("bulk-action POST gates on the permission of the action it fans out into", () => {
    const block = OPS_ROUTES.match(
      /app\.post\(\s*"\/v1\/ops\/bulk-actions"[\s\S]*?\}\s*,\s*\)/,
    );
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/preHandler:\s*requireAuth/);
    expect(block![0]).toMatch(/requireOpsCapability/);
    // STRONGER than the assertion this replaces: the bulk gate is per
    // ACTION TYPE, so an operator authorized only to acknowledge cannot
    // suppress 200 conditions by routing through this endpoint.
    expect(block![0]).toMatch(/BULK_ACTION_PERMISSION\[body\.actionType\]/);
  });

  it("body schema caps targetIds at 200 + validates UUIDs", () => {
    expect(OPS_ROUTES).toMatch(/targetIds:\s*z\.array\(z\.string\(\)\.uuid\(\)\)\.min\(1\)\.max\(200\)/);
  });
});

// =============================================================================
// PART 7 — Operational graph engine
// =============================================================================

describe("Phase 32.8C FINAL-3 — operational graph engine", () => {
  it("exports projectOperationalGraphForWorkspace + getOperationalGraphSummary", () => {
    expect(GRAPH).toMatch(/export async function projectOperationalGraphForWorkspace\(/);
    expect(GRAPH).toMatch(/export async function getOperationalGraphSummary\(/);
  });

  it("reads from real incidents/workflows/correlations only", () => {
    expect(GRAPH).toMatch(/prisma\.operationalIncident\.findMany/);
    expect(GRAPH).toMatch(/prisma\.operationalWorkflow\.findMany/);
    expect(GRAPH).toMatch(/prisma\.operationalCorrelation\.findMany/);
  });

  it("nodes are idempotent on (teamId, nodeType, entityId)", () => {
    // CAP-6 — one INSERT … ON CONFLICT DO UPDATE on the model's unique key per
    // pass; an existing node's fields and updated_at (freshness) are refreshed.
    const model = SCHEMA.slice(
      SCHEMA.indexOf("model OperationalGraphNode {"),
      SCHEMA.indexOf("}", SCHEMA.indexOf("model OperationalGraphNode {")),
    );
    expect(model).toMatch(/@@unique\(\[teamId, nodeType, entityId\]\)/);
    expect(GRAPH).toMatch(/ON CONFLICT \("team_id", "node_type", "entity_id"\) DO UPDATE SET/);
    expect(GRAPH).toMatch(/"updated_at" = EXCLUDED\."updated_at"/);
    expect(GRAPH).not.toMatch(/prisma\.operationalGraphNode\.(create|update|upsert)\(/);
  });

  it("edges are idempotent on (teamId, source, target, edgeType)", () => {
    // CAP-6 — written in one statement, INSERT … ON CONFLICT DO NOTHING on the
    // model's unique key: a missing edge is created, an existing one untouched.
    const model = SCHEMA.slice(
      SCHEMA.indexOf("model OperationalGraphEdge {"),
      SCHEMA.indexOf("}", SCHEMA.indexOf("model OperationalGraphEdge {")),
    );
    expect(model).toMatch(/@@unique\(\[teamId, sourceNodeId, targetNodeId, edgeType\]\)/);
    expect(GRAPH).toMatch(/prisma\.operationalGraphEdge\.createMany\(\{[\s\S]*?skipDuplicates: true/);
    expect(GRAPH).not.toMatch(/prisma\.operationalGraphEdge\.(create|update|upsert)\(/);
  });

  it("blast-radius reads bounded counts only — no raw entity bodies", () => {
    expect(GRAPH).toMatch(/impactedEvidenceCount/);
    expect(GRAPH).toMatch(/impactedCaseCount/);
    expect(GRAPH).toMatch(/impactedReviewerCount/);
    expect(GRAPH).not.toMatch(/fileBytes/);
    expect(GRAPH).not.toMatch(/storageKey/i);
  });

  it("top root causes are derived from edge out-degree (no fake ranking)", () => {
    expect(GRAPH).toMatch(/prisma\.operationalGraphEdge\.groupBy/);
    expect(GRAPH).toMatch(/sourceNodeId.*"desc"/);
  });
});

// =============================================================================
// PART 8 — Organizational health writer
// =============================================================================

describe("Phase 32.8C FINAL-3 — organizational health writer", () => {
  it("exports recordOrgHealthSnapshotForWorkspace + getLatestOrgHealthSnapshot", () => {
    expect(ORG_HEALTH).toMatch(/export async function recordOrgHealthSnapshotForWorkspace\(/);
    expect(ORG_HEALTH).toMatch(/export async function getLatestOrgHealthSnapshot\(/);
  });

  it("scores are deterministic 0..100 — bounded by clamp100", () => {
    expect(ORG_HEALTH).toMatch(/function clamp100/);
    expect(ORG_HEALTH).toMatch(/Math\.max\(0,\s*Math\.min\(100/);
  });

  it("reads real counters only — no fabricated scores", () => {
    // Allow chained calls broken across multiple lines for readability.
    expect(ORG_HEALTH).toMatch(/prisma\.operationalIncident\s*\n?\s*\.count|prisma\.operationalIncident\.count/);
    expect(ORG_HEALTH).toMatch(/prisma\.operationalWorkflow\s*\n?\s*\.count|prisma\.operationalWorkflow\.count/);
    expect(ORG_HEALTH).toMatch(/prisma\.queueTelemetrySnapshot\s*\n?\s*\.count|prisma\.queueTelemetrySnapshot\.count/);
    expect(ORG_HEALTH).toMatch(/prisma\.evidence\s*\n?\s*\.count|prisma\.evidence\.count/);
  });

  it("never uses AI/ML scoring terminology", () => {
    for (const banned of ["machine learning", "ML score", "AI model", "ai-derived"]) {
      expect(ORG_HEALTH).not.toMatch(new RegExp(banned, "i"));
    }
  });
});

// =============================================================================
// PART 9 — Persona resolver + capability matrix
// =============================================================================

describe("Phase 32.8C FINAL-3 — persona resolver + capability matrix", () => {
  it("exports resolveCapabilityMatrix + CapabilityMatrix type", () => {
    expect(PERSONA).toMatch(/export function resolveCapabilityMatrix\(/);
    expect(PERSONA).toMatch(/export type CapabilityMatrix\s*=/);
  });

  it("enumerates the 6 personas (OWNER_ADMIN / REVIEWER / GOVERNANCE_OFFICER / OPERATOR / INVESTIGATOR / VIEWER)", () => {
    for (const p of [
      "OWNER_ADMIN",
      "REVIEWER",
      "GOVERNANCE_OFFICER",
      "OPERATOR",
      "INVESTIGATOR",
      "VIEWER",
    ]) {
      expect(PERSONA).toContain(`"${p}"`);
    }
  });

  it("capability matrix gates bulk actions to OWNER_ADMIN + team workspace", () => {
    // bulkActions: canMutate && isAdmin
    expect(PERSONA).toMatch(/bulkActions:\s*canMutate && isAdmin/);
  });

  it("VIEWER persona cannot mutate even in team workspace", () => {
    expect(PERSONA).toMatch(/persona !== "VIEWER"/);
  });

  it("sectionOrder is deterministic per persona", () => {
    expect(PERSONA).toMatch(/function sectionOrderForPersona/);
    expect(PERSONA).toMatch(/case "REVIEWER":[\s\S]*?reviewerCapacity/);
    expect(PERSONA).toMatch(/case "GOVERNANCE_OFFICER":[\s\S]*?governancePosture/);
    expect(PERSONA).toMatch(/case "OPERATOR":[\s\S]*?incidents/);
  });

  it("matrix never weakens auth (explicit doc note)", () => {
    expect(PERSONA).toMatch(/NEVER weakens auth/);
  });
});

// =============================================================================
// PART 10 — Dashboard envelope wiring
// =============================================================================

describe("Phase 32.8C FINAL-3 — dashboard envelope wiring", () => {
  it("envelope adds reviewerCapacity + operationalGraph + organizationalHealth sections", () => {
    expect(COMMAND_CENTER).toMatch(/reviewerCapacity:\s*\{/);
    expect(COMMAND_CENTER).toMatch(/operationalGraph:\s*\{/);
    expect(COMMAND_CENTER).toMatch(/organizationalHealth:\s*\{/);
  });

  it("envelope adds top-level capabilityMatrix", () => {
    expect(COMMAND_CENTER).toMatch(/capabilityMatrix:\s*CapabilityMatrix/);
  });

  it("runReviewerCapacityBoard + runOperationalGraphSection + runOrganizationalHealthSection are defined", () => {
    expect(COMMAND_CENTER).toMatch(/async function runReviewerCapacityBoard\(/);
    expect(COMMAND_CENTER).toMatch(/async function runOperationalGraphSection\(/);
    expect(COMMAND_CENTER).toMatch(/async function runOrganizationalHealthSection\(/);
  });

  it("each section READS its projection — it no longer generates one", () => {
    /*
     * "Lazy-generate then read" is a write on a GET. `recordOrgHealthSnapshot`
     * was the plainest case: it INSERTED a row every time anyone opened Home,
     * so the sampling rate of a health TREND was a function of how often
     * somebody looked at the dashboard, and ten operators refreshing wrote ten
     * snapshots of the same instant for the section to then read the newest of.
     *
     * All three are produced by the scheduled sweep now. These sections read
     * the latest projection and render its absence honestly — which they
     * already had to do, because a workspace whose projection had never been
     * built has always been possible.
     */
    for (const call of [
      "computeReviewerCapacityForWorkspace",
      "projectOperationalGraphForWorkspace",
      "recordOrgHealthSnapshotForWorkspace",
    ]) {
      expect(COMMAND_CENTER).not.toMatch(new RegExp(`await\\s+${call}\\(`));
    }
    expect(COMMAND_CENTER).toMatch(/listReviewerCapacity\(/);
    expect(COMMAND_CENTER).toMatch(/getLatestOrgHealthSnapshot\(/);
  });

  it("personal workspaces get reviewerCapacity status=not_applicable, not unavailable", () => {
    const block = COMMAND_CENTER.match(
      /async function runReviewerCapacityBoard[\s\S]*?\n\}\s*\n/,
    );
    expect(block).not.toBeNull();
    expect(block![0]).toMatch(/scope === "SINGLE_OCCUPANT"[\s\S]*?status:\s*"not_applicable"/);
  });

  it("frontend types.ts mirrors the new envelope shape", () => {
    expect(CC_TYPES).toMatch(/reviewerCapacity\?:\s*\{/);
    expect(CC_TYPES).toMatch(/operationalGraph\?:\s*\{/);
    expect(CC_TYPES).toMatch(/organizationalHealth\?:\s*\{/);
    expect(CC_TYPES).toMatch(/capabilityMatrix\?:\s*\{/);
  });
});

// =============================================================================
// PART 11 — Frontend renders new boards
// =============================================================================

describe("Phase 32.8C FINAL-3 — frontend renders new boards", () => {
  it("ReviewerCapacityBoard component is defined", () => {
    expect(CC_TSX).toMatch(/function ReviewerCapacityBoard\(/);
    expect(CC_TSX).toMatch(/data-cc-reviewer-capacity\b/);
    expect(CC_TSX).toMatch(/data-cc-reviewer-saturation/);
  });

  it("OperationalGraphSummaryBoard component is defined", () => {
    expect(CC_TSX).toMatch(/function OperationalGraphSummaryBoard\(/);
    expect(CC_TSX).toMatch(/data-cc-graph-counts\b/);
    expect(CC_TSX).toMatch(/data-cc-graph-blast-radius\b/);
    expect(CC_TSX).toMatch(/data-cc-graph-root-causes\b/);
  });

  it("OrganizationalHealthBoard component is defined", () => {
    expect(CC_TSX).toMatch(/function OrganizationalHealthBoard\(/);
    expect(CC_TSX).toMatch(/data-cc-org-health-tiles\b/);
    expect(CC_TSX).toMatch(/data-cc-health-key="audit"/);
    expect(CC_TSX).toMatch(/data-cc-health-key="reviewer"/);
  });

  it("ReviewerCapacityBoard renders routing recommendations strip", () => {
    expect(CC_TSX).toMatch(/data-cc-reviewer-recommendations-block/);
    expect(CC_TSX).toMatch(/data-cc-reviewer-recommendations\b/);
  });

  it("Operational graph shows blast-radius tiles (impacted evidence / cases / reviewers)", () => {
    expect(CC_TSX).toMatch(/data-cc-blast-evidence/);
    expect(CC_TSX).toMatch(/data-cc-blast-cases/);
    expect(CC_TSX).toMatch(/data-cc-blast-reviewers/);
  });

  it("OrganizationalHealthBoard renders 9 deterministic-score tiles", () => {
    for (const k of [
      "health",
      "operational",
      "governance",
      "audit",
      "reviewer",
      "queue-reliability",
      "artifact-reliability",
      "workflow-completion",
      "incident-frequency",
    ]) {
      expect(CC_TSX).toContain(`data-cc-health-key="${k}"`);
    }
  });

  it("new boards are read-only (no inline mutation buttons)", () => {
    for (const fn of [
      "ReviewerCapacityBoard",
      "OperationalGraphSummaryBoard",
      "OrganizationalHealthBoard",
    ]) {
      const block = CC_TSX.match(new RegExp(`function ${fn}\\([\\s\\S]*?\\n\\}\\s*\\n`));
      expect(block).not.toBeNull();
      expect(block![0]).not.toMatch(/<button/);
      expect(block![0]).not.toMatch(/onClick/);
    }
  });
});

// =============================================================================
// PART 12 — No-regression invariants
// =============================================================================

describe("Phase 32.8C FINAL-3 — no-regression invariants", () => {
  it("no service generates signed URLs or report/package output", () => {
    for (const src of [REV_CAP, BULK, GRAPH, ORG_HEALTH, PERSONA]) {
      expect(src).not.toMatch(/getSignedUrl/i);
      expect(src).not.toMatch(/generateReport/i);
      expect(src).not.toMatch(/generatePackage/i);
    }
  });

  it("no service uses legal-overclaim language (word-boundary)", () => {
    for (const src of [REV_CAP, BULK, GRAPH, ORG_HEALTH, PERSONA]) {
      for (const banned of ["admissible", "authentic", "proves", "court-ready"]) {
        expect(src).not.toMatch(new RegExp(`\\b${banned}\\b`, "i"));
      }
    }
  });

  it("no service writes to custody/security/audit chains directly", () => {
    for (const src of [REV_CAP, GRAPH, ORG_HEALTH, PERSONA]) {
      expect(src).not.toMatch(/recordCustodyEvent\(/);
      expect(src).not.toMatch(/recordSecurityEvent\(/);
    }
  });

  it("bulk action runner audits every run via the canonical emitTenantAudit facade", () => {
    expect(BULK).toMatch(/emitTenantAudit\(/);
  });

  it("frontend new sections never emit POSTs (dashboard remains read-only)", () => {
    for (const fn of [
      "ReviewerCapacityBoard",
      "OperationalGraphSummaryBoard",
      "OrganizationalHealthBoard",
    ]) {
      const block = CC_TSX.match(new RegExp(`function ${fn}\\([\\s\\S]*?\\n\\}\\s*\\n`));
      expect(block).not.toBeNull();
      expect(block![0]).not.toMatch(/method:\s*"POST"/);
      expect(block![0]).not.toMatch(/<form/);
    }
  });

  it("topbar fix does NOT break the workspace switcher menu", () => {
    // ENTERPRISE TENANT MODEL — the live toolbar iterates the canonical
    // envelope sections and still exposes the scope chip hook.
    expect(TOPBAR_TSX).toMatch(/envelope\?\.organizations/);
    expect(TOPBAR_TSX).toMatch(/data-workspace-scope-chip/);
  });

  it("reviewer-ops + governance UI gating fix preserves the SectionShell pattern", () => {
    // TEAM-UI-SPEC §1 (round 3) — the console's sections are canonical
    // app-panel cards (the Evidence Library pattern), not PageSection.
    expect(REVIEWER_TSX).toMatch(/className="app-panel/);
    // The Governance Control Plane kept its sectioned tab navigation but moved
    // off the borrowed `case-tabs` class onto the canonical `app-tabs`
    // primitive. Assert the NAVIGATION CONTRACT (a labelled tablist), which is
    // what the SectionShell pattern actually guaranteed, rather than the name
    // of the class that used to carry it.
    expect(GOVERNANCE_TSX).toMatch(/<nav className="app-tabs"/);
    expect(GOVERNANCE_TSX).toMatch(/role="tablist"/);
    expect(GOVERNANCE_TSX).toMatch(/aria-label="Governance tabs"/);
  });
});
