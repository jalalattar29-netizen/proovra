/**
 * Phase 32.8C (Full Rebuild) — Enterprise Evidence Operations Command Center.
 *
 * Read-only aggregator that powers `/v1/dashboard/command-center`.
 * The envelope is the canonical operator view of the workspace:
 * operational pressure, investigation pressure, reviewer
 * orchestration, evidence pipeline health, governance posture,
 * organizational intelligence, operational timeline, and audit
 * readiness.
 *
 * Hard rules:
 *   - READ ONLY. No `prisma.*.create / update / delete / upsert`.
 *   - NEVER emits an audit / analytics / security event. The
 *     existing audited endpoints remain the canonical signal for
 *     "the operator viewed evidence X".
 *   - Bounded queries. Every `findMany` carries `take`.
 *   - Per-section try/catch — partial failures degrade individual
 *     sections, never the whole envelope.
 *   - NEVER projects raw file content, signed URLs, storage keys,
 *     custody payloads, privileged legal text, or step-up secrets.
 *   - Personal vs team detection is heuristic (single ACTIVE
 *     member). Sections that require team semantics return
 *     `not_applicable` for personal workspaces.
 */

import { readRetentionPosture } from "../governance-lifecycle/retention-posture.service.js";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../db.js";
import { OTS_ANCHORING_RECORD_SELECT, resolveRecordOtsAnchoring } from "@proovra/shared";
/*
 * The ONE tenant predicate for incidents. Five reads on this endpoint composed
 * `OR: [{ teamId }, { teamId: null }]` by hand — the predicate that hands a
 * tenant every other tenant's orphaned incidents. Every other dashboard
 * service had already converged here.
 */
import { workspaceIncidentWhereWith } from "../observability/incident-scope.js";
import { openReviewWhere } from "../reviewer-ops/review-count-definitions.js";
import { countSlaViewsByAssignee, resolveSlaReadWindow } from "../reviewer-ops/review-sla-membership.js";
import {
  DESTRUCTION_REVIEW_AWAITING_DECISION,
  DESTRUCTION_REVIEW_PROPOSED,
  loadEvidenceCounters,
  loadOperationsCounters,
  loadReviewQueueCounters,
  reviewQueueWindow,
  type EvidenceCounters,
  type OperationsCounters,
  type ReviewQueueCounters,
} from "./command-center-counters.js";
// COMMERCIAL CLOSURE (2026-09-08) — the ONE narrowing that keeps a commercial
// product decision out of the operational backlog counters.
import { outputEntitledEvidenceWhere } from "../billing/evidence-output-eligibility.service.js";
import {
  caseScopeFor,
  evidenceScopeFor,
  resolvePersonalScope,
  type WorkspaceCaseScope,
  type WorkspaceEvidenceScope,
} from "@proovra/shared-runtime";
import {
  evidenceIdInReach,
  hiddenWorkflowIdsInWorkspace,
  holdInReach,
  incidentInReach,
  viewerReachInWorkspace,
  type ViewerReach,
} from "../access/record-reach.js";
import { listIncidents } from "../observability/incident.service.js";
import { buildOperationsSummary } from "../operations/operations-summary.service.js";
// Phase 37.98 — Projection-backed dashboard reads.
//
// WORKSPACE-SCOPE CONVERGENCE — from `@proovra/shared-runtime`, not from a
// local API module. The arithmetic existed twice (here and in the Worker's
// refresh job) and the two disagreed about which records are "pending a
// report": only one carried the pipeline-status filter. One implementation
// now, consumed by both hosts.
import {
  readLatestOrgHealthProjection,
  refreshOrgHealthProjection,
  activeEvidenceWhere,
  unlinkedActiveEvidenceWhere,
  workingEvidenceWhere,
} from "@proovra/shared-runtime";
import {
  backfillIntegritySnapshots,
  hasWorkspaceIntegritySnapshots,
  listWorkspaceIntegritySnapshots,
} from "./integrity-snapshot.service.js";
import {
  listWorkspaceAccessAnomalies,
  runClassifierForWorkspace,
} from "./access-anomaly.service.js";
import {
  listCaseSharedEvidenceClusters,
  listEvidenceLinkedToMultipleCases,
} from "./case-evidence-link.service.js";
import {
  listWorkspaceTimelineEvents,
  projectWorkspaceTimeline,
} from "./operational-timeline.service.js";
import { getWorkspaceCaseCommentBacklog } from "./case-comment.service.js";
/*
 * READERS ONLY. The generators these modules also export
 * (`correlateWorkspaceIncidents`, `generateWorkflowsForWorkspace`,
 * `detectCausalityForWorkspace`) belong to the scheduled sweep now — see
 * `runIncidents` and `operations-reconciliation.service.ts`. Importing them
 * here again is how they would find their way back onto a GET.
 */
import { listWorkspaceCorrelations } from "./incident-correlation.service.js";
import { listWorkspaceWorkflows } from "./workflow-generator.service.js";
import { listWorkspaceCausalityChains } from "./causality.service.js";
/* The two GENERATORS are not imported. The note above says importing them
   here again is how they find their way back onto a GET, and they were in
   fact still imported — unused, but one keystroke from being called.
   phase-32-8-c-control-plane.test.ts asserts neither is awaited on this path;
   not naming them at all is the stronger form of the same statement. */
import {
  listReviewerCapacity,
  listReviewerRoutingRecommendations,
} from "./reviewer-capacity.service.js";
import { getOperationalGraphSummary } from "./operational-graph.service.js";
import {
  getLatestOrgHealthSnapshot,
} from "./org-health.service.js";
import {
  resolveCapabilityMatrix,
  type CapabilityMatrix,
} from "./persona-resolver.service.js";
import { evaluateTelemetryHealth } from "../ops-health/telemetry-health.service.js";
import { evaluateReconcileHealth } from "../ops-health/reconcile-health.service.js";
import { evaluateSecurityRollupHealth } from "../ops-health/security-rollup-health.service.js";
import type { OpsHealthState } from "../ops-health/types.js";
import { evidenceRecordName } from "./evidence-record-name.js";

import { primaryPublishedPackageWhere, asPublishedPackage } from "@proovra/shared-runtime/reports";
// ---------------------------------------------------------------------------
// Public contract types
// ---------------------------------------------------------------------------

export type SectionStatus = "ok" | "degraded" | "unavailable" | "not_applicable";

/**
 * @deprecated PHASE 3 — Inline `"SINGLE_OCCUPANT" | "SHARED"` declaration.
 *   Prefer the canonical `WorkspaceScope` from
 *   `services/api/src/services/platform-context/types.ts`, or — for
 *   new code that speaks in the Target Domain Blueprint vocabulary —
 *   the `TargetWorkspaceKind` re-exported from `@proovra/shared`.
 *   This is one of 9 parallel `WorkspaceScope` declarations; Phase 3
 *   retains them to avoid a cascading import refactor but new code
 *   MUST consume the canonical type.
 *   See docs/architecture/domain-debt-register.md (DBT-WS-04).
 */
export type WorkspaceScope = "SINGLE_OCCUPANT" | "SHARED";

export type SeverityTone = "info" | "warning" | "high" | "critical";

/** Operational pressure item — what needs attention NOW. */
export type OperationalPressureItem = {
  id: string;
  category:
    | "overdue_review"
    | "stalled_review"
    | "unassigned_review"
    | "open_escalation"
    | "stuck_upload"
    | "missing_report"
    | "missing_package"
    | "failed_report"
    | "failed_package"
    // Phase HOME-TRUTH-FIX — timestamp-provider failure items so
    // TSA / OTS issues escalate into the Operational Queue rather
    // than living only in the Trust State row counts.
    | "tsa_failed"
    | "ots_failed"
    | "governance_conflict"
    | "policy_conflict"
    | "evidence_no_case"
    | "unsigned_evidence_old"
    | "blocked_export"
    | "operational_incident";
  severity: SeverityTone;
  title: string;
  subtitle: string | null;
  href: string;
  occurredAt: string | null;
  // Phase 32.8C+ routing metadata — populated by the enricher
  // (catalog-driven from the bounded category enum). Every emitted
  // item carries these fields so the routing queue can render the
  // actionable form without duplicating the catalog.
  reasonCode: ReasonCode;
  affectedDomain: OperationalDomain;
  affectedEntityType: AffectedEntityType;
  affectedEntityId: string | null;
  operationalExplanation: string;
  recommendedAction: string;
  primaryRoute: string;
  secondaryRoute: string | null;
  ageMs: number | null;
  sourceTable: string;
  // Phase 32.8C++ action-routing permission metadata
  requiredPermission: string | null;
  requiredRoles: string[];
  canCurrentUserAct: boolean;
  safeActionLabel: string;
  escalationPath: string | null;
};

// =============================================================================
// Phase 32.8C+ — Operational routing catalog
// =============================================================================

export type ReasonCode =
  | "REVIEW_OVERDUE"
  | "REVIEW_DUE_SOON"
  | "REVIEW_UNASSIGNED"
  | "REVIEW_STALLED"
  | "REVIEWER_INACTIVE"
  | "REVIEWER_OVERLOADED"
  | "CASE_AT_RISK"
  | "CASE_EVIDENCE_GAP"
  | "EVIDENCE_STUCK_UPLOAD"
  | "EVIDENCE_UNSIGNED_TOO_LONG"
  | "EVIDENCE_NO_CASE"
  | "REPORT_MISSING"
  | "REPORT_FAILED"
  | "PACKAGE_MISSING"
  | "PACKAGE_FAILED"
  | "PACKAGE_BLOCKED_BY_GOVERNANCE"
  | "EXPORT_BLOCKED_BY_GOVERNANCE"
  | "GOVERNANCE_CONFLICT"
  | "LEGAL_HOLD_ACTIVE"
  | "RETENTION_REVIEW_DUE"
  | "DESTRUCTION_REVIEW_PENDING"
  | "QUEUE_CONGESTION"
  | "OPERATIONAL_INCIDENT"
  | "INTEGRITY_REVIEW_REQUIRED"
  | "INTEGRITY_FAILED"
  | "CUSTODY_GAP"
  | "ACCESS_ANOMALY"
  // Phase HOME-TRUTH-FIX — timestamp-provider failures (RFC 3161 /
  // OpenTimestamps). Operational issue, NOT a content-integrity
  // claim — wording is deliberately neutral about evidence validity.
  | "TSA_FAILED"
  | "OTS_FAILED";

export type OperationalDomain =
  | "review_ops"
  | "evidence_pipeline"
  | "reports"
  | "packages"
  | "governance"
  | "custody_integrity"
  | "security_access"
  | "operational_health"
  | "case_ops";

export type AffectedEntityType =
  | "evidence"
  | "review_workflow"
  | "escalation"
  | "case"
  | "case_hold"
  | "evidence_hold"
  | "incident"
  | "destruction_review"
  | "policy"
  | "security_event";

type RoutingMeta = {
  reasonCode: ReasonCode;
  affectedDomain: OperationalDomain;
  affectedEntityType: AffectedEntityType;
  operationalExplanation: string;
  recommendedAction: string;
  primaryRoute: string;
  secondaryRoute: string | null;
  sourceTable: string;
  // Phase 32.8C++ — permission metadata for action routing
  requiredPermission: string | null;
  requiredRoles: ReadonlyArray<"OWNER" | "ADMIN" | "MEMBER" | "REVIEWER" | "VIEWER">;
  escalationPath: string | null;
};

/**
 * Catalog mapping pressure category → bounded routing metadata.
 * Every emitted pressure item is enriched through this catalog so
 * the routing-queue view never invents action copy. The recommended-
 * action strings are bounded operator copy; they are NOT marketing
 * copy and never make legal-admissibility claims.
 */
const ROUTING_CATALOG: Record<
  OperationalPressureItem["category"],
  RoutingMeta
> = {
  overdue_review: {
    reasonCode: "REVIEW_OVERDUE",
    affectedDomain: "review_ops",
    affectedEntityType: "review_workflow",
    operationalExplanation:
      "A review workflow is past its due time and remains open.",
    recommendedAction:
      "Open the review and either complete, reassign, or escalate it.",
    primaryRoute: "/reviewer-ops",
    secondaryRoute: "/reviewer-ops/sla",
    sourceTable: "EvidenceReviewWorkflow",
    requiredPermission: "evidence_request.review",
    requiredRoles: ["OWNER", "ADMIN", "REVIEWER"],
    escalationPath: "Workspace owner",
  },
  stalled_review: {
    reasonCode: "REVIEW_STALLED",
    affectedDomain: "review_ops",
    affectedEntityType: "review_workflow",
    operationalExplanation:
      "A review has been in progress without any recorded touch beyond the stall window.",
    recommendedAction:
      "Reassign the reviewer or move the workflow forward.",
    primaryRoute: "/reviewer-ops",
    secondaryRoute: null,
    sourceTable: "EvidenceReviewWorkflow",
    requiredPermission: "evidence_request.review",
    requiredRoles: ["OWNER", "ADMIN", "REVIEWER"],
    escalationPath: "Workspace owner",
  },
  unassigned_review: {
    reasonCode: "REVIEW_UNASSIGNED",
    affectedDomain: "review_ops",
    affectedEntityType: "review_workflow",
    operationalExplanation:
      "A queued review has remained unassigned beyond the bounded queue window.",
    recommendedAction:
      "Assign a reviewer or rebalance the queue.",
    primaryRoute: "/reviewer-ops",
    secondaryRoute: null,
    sourceTable: "EvidenceReviewWorkflow",
    requiredPermission: "review.assign",
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Workspace owner",
  },
  open_escalation: {
    reasonCode: "OPERATIONAL_INCIDENT",
    affectedDomain: "review_ops",
    affectedEntityType: "escalation",
    operationalExplanation:
      "A reviewer escalation is open and requires triage.",
    recommendedAction:
      "Acknowledge, resolve, or reassign the escalation.",
    primaryRoute: "/reviewer-ops/escalations",
    secondaryRoute: null,
    sourceTable: "ReviewEscalation",
    requiredPermission: "review.escalation.resolve",
    requiredRoles: ["OWNER", "ADMIN", "REVIEWER"],
    escalationPath: "Workspace owner",
  },
  stuck_upload: {
    reasonCode: "EVIDENCE_STUCK_UPLOAD",
    affectedDomain: "evidence_pipeline",
    affectedEntityType: "evidence",
    operationalExplanation:
      "Evidence has been in the UPLOADING state without progress beyond the stall window.",
    recommendedAction:
      "Review the upload session and resume or cancel.",
    primaryRoute: "/evidence",
    secondaryRoute: null,
    sourceTable: "Evidence",
    requiredPermission: "evidence.write",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: null,
  },
  missing_report: {
    reasonCode: "REPORT_MISSING",
    affectedDomain: "reports",
    affectedEntityType: "evidence",
    operationalExplanation:
      "Evidence is finalized (SIGNED) but no report row has been generated.",
    recommendedAction:
      "Confirm the report pipeline is healthy and trigger generation if required.",
    primaryRoute: "/evidence",
    secondaryRoute: "/operations", // PRO-N1C-02: the tenant queue, never a platform page
    sourceTable: "Evidence + Report",
    requiredPermission: "evidence.finalize",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: "Workspace owner",
  },
  missing_package: {
    reasonCode: "PACKAGE_MISSING",
    affectedDomain: "packages",
    affectedEntityType: "evidence",
    operationalExplanation:
      "Evidence is REPORTED but no verification package row has been generated.",
    recommendedAction:
      "Confirm the verification-package pipeline is healthy.",
    primaryRoute: "/evidence",
    secondaryRoute: "/operations", // PRO-N1C-02: the tenant queue, never a platform page
    sourceTable: "Evidence + VerificationPackage",
    requiredPermission: "evidence.finalize",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: "Workspace owner",
  },
  failed_report: {
    reasonCode: "REPORT_FAILED",
    affectedDomain: "reports",
    affectedEntityType: "incident",
    operationalExplanation:
      "An operational incident classified as a report-generation failure is open.",
    recommendedAction:
      "Open the incident in Operations and acknowledge or resolve it.",
    primaryRoute: "/operations", // PRO-N1C-02
    secondaryRoute: null,
    sourceTable: "OperationalIncident",
    requiredPermission: null,
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Platform on-call",
  },
  failed_package: {
    reasonCode: "PACKAGE_FAILED",
    affectedDomain: "packages",
    affectedEntityType: "incident",
    operationalExplanation:
      "An operational incident classified as a package-generation failure is open.",
    recommendedAction:
      "Open the incident in Operations and acknowledge or resolve it.",
    primaryRoute: "/operations", // PRO-N1C-02
    secondaryRoute: null,
    sourceTable: "OperationalIncident",
    requiredPermission: null,
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Platform on-call",
  },
  governance_conflict: {
    reasonCode: "GOVERNANCE_CONFLICT",
    affectedDomain: "governance",
    affectedEntityType: "policy",
    operationalExplanation:
      "Governance reports an active policy conflict.",
    recommendedAction:
      "Open the governance policy editor and reconcile.",
    primaryRoute: "/governance/policy",
    secondaryRoute: "/governance",
    sourceTable: "EvidenceRetentionPolicy",
    requiredPermission: "governance.policy.update",
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Workspace owner",
  },
  policy_conflict: {
    reasonCode: "GOVERNANCE_CONFLICT",
    affectedDomain: "governance",
    affectedEntityType: "policy",
    operationalExplanation:
      "An active retention policy conflict was detected.",
    recommendedAction:
      "Open the governance policy editor and reconcile.",
    primaryRoute: "/governance/policy",
    secondaryRoute: "/governance",
    sourceTable: "EvidenceRetentionPolicy",
    requiredPermission: "governance.policy.update",
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Workspace owner",
  },
  evidence_no_case: {
    reasonCode: "EVIDENCE_NO_CASE",
    affectedDomain: "case_ops",
    affectedEntityType: "evidence",
    operationalExplanation:
      "Recently created evidence is not linked to any case.",
    recommendedAction:
      "Link the evidence to the relevant investigation or matter.",
    primaryRoute: "/evidence",
    secondaryRoute: "/cases",
    sourceTable: "Evidence",
    requiredPermission: "case.write",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: null,
  },
  unsigned_evidence_old: {
    reasonCode: "EVIDENCE_UNSIGNED_TOO_LONG",
    affectedDomain: "evidence_pipeline",
    affectedEntityType: "evidence",
    operationalExplanation:
      "Evidence has been unsigned for longer than the bounded age window.",
    recommendedAction:
      "Finalize or revoke the evidence to clear the audit-readiness gap.",
    primaryRoute: "/evidence",
    secondaryRoute: null,
    sourceTable: "Evidence",
    requiredPermission: "evidence.finalize",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: null,
  },
  blocked_export: {
    reasonCode: "EXPORT_BLOCKED_BY_GOVERNANCE",
    affectedDomain: "governance",
    affectedEntityType: "evidence",
    operationalExplanation:
      "An evidence verification package was blocked by the governance gate.",
    recommendedAction:
      "Open the evidence detail page and review the governance block reason.",
    primaryRoute: "/evidence",
    secondaryRoute: "/governance",
    sourceTable: "Evidence",
    requiredPermission: "governance.hold.read",
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Workspace owner",
  },
  operational_incident: {
    reasonCode: "OPERATIONAL_INCIDENT",
    affectedDomain: "operational_health",
    affectedEntityType: "incident",
    operationalExplanation:
      "A high-severity operational incident is open and unacknowledged.",
    recommendedAction:
      "Open the incident in Operations and acknowledge or resolve it.",
    primaryRoute: "/operations", // PRO-N1C-02
    secondaryRoute: null,
    sourceTable: "OperationalIncident",
    requiredPermission: null,
    requiredRoles: ["OWNER", "ADMIN"],
    escalationPath: "Platform on-call",
  },
  // Phase HOME-TRUTH-FIX — TSA / OTS escalation entries. Wording is
  // deliberately neutral: a timestamp-provider failure means the
  // RFC 3161 / OpenTimestamps anchoring step did not complete; it is
  // NOT a claim that the evidence content is invalid or tampered.
  /*
   * TSA — THERE IS NO RETRY, AND THIS CATALOG MAY NOT IMPLY ONE.
   *
   * The recommended action read "retry anchoring if appropriate", and no such
   * action exists anywhere in the product. That absence is deliberate and is
   * the correct behaviour: a timestamp proves a record existed at a moment, so
   * re-contacting the authority now would mint a token whose genTime is later
   * than the evidence it certifies, and presenting that as the record's
   * timestamp would assert something untrue. `remediation-registry.ts`
   * classifies this condition `NO_SAFE_REMEDIATION_AUTHORITY` and offers no
   * button; there is no TSA queue in the canonical registry and no route.
   *
   * The two catalogs disagreed, and this one was the wrong side of the
   * disagreement: it advised an operator to do something the platform has
   * deliberately made impossible. They now say the same thing.
   */
  tsa_failed: {
    reasonCode: "TSA_FAILED",
    affectedDomain: "evidence_pipeline",
    affectedEntityType: "evidence",
    operationalExplanation:
      "Trusted timestamp (RFC 3161) anchoring did not complete when this evidence was finalized.",
    recommendedAction:
      "Open the evidence to review the timestamp status. A timestamp cannot be obtained after the fact — the record remains valid evidence, and its RFC 3161 timestamp is simply absent. Contact support if the failure needs investigating.",
    primaryRoute: "/evidence",
    secondaryRoute: "/operations", // PRO-N1C-02: the tenant queue, never a platform page
    sourceTable: "Evidence",
    requiredPermission: "evidence.finalize",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: "Workspace owner",
  },
  /*
   * OTS is the opposite case and the wording keeps them apart. An
   * OpenTimestamps proof anchors on Bitcoin's schedule, so resuming the upgrade
   * is real, safe and offered — `ots.resume_anchoring` in the remediation
   * registry. It asks the pipeline to try again; it cannot make an anchor
   * appear, and the copy says so rather than promising one.
   */
  ots_failed: {
    reasonCode: "OTS_FAILED",
    affectedDomain: "evidence_pipeline",
    affectedEntityType: "evidence",
    operationalExplanation:
      "OpenTimestamps public anchoring did not complete for this evidence.",
    recommendedAction:
      "Open the evidence to review the OpenTimestamps status, or resume anchoring from Operations. Anchoring completes on the public chain's schedule, not ours.",
    primaryRoute: "/evidence",
    secondaryRoute: "/operations", // PRO-N1C-02: the tenant queue, never a platform page
    sourceTable: "Evidence",
    requiredPermission: "evidence.finalize",
    requiredRoles: ["OWNER", "ADMIN", "MEMBER"],
    escalationPath: "Workspace owner",
  },
};

/**
 * Phase 32.8C+ — apply the routing catalog to enrich pressure items
 * with reasonCode + recommendedAction + bounded routing fields. The
 * enrichment is fully data-driven; callers don't have to remember
 * which metadata to attach.
 */
function enrichPressureItems(
  items: ReadonlyArray<Omit<OperationalPressureItem, "reasonCode" | "affectedDomain" | "affectedEntityType" | "affectedEntityId" | "operationalExplanation" | "recommendedAction" | "primaryRoute" | "secondaryRoute" | "ageMs" | "sourceTable" | "requiredPermission" | "requiredRoles" | "canCurrentUserAct" | "safeActionLabel" | "escalationPath"> & {
    affectedEntityId?: string | null;
  }>,
  viewerRole: string,
): OperationalPressureItem[] {
  const now = Date.now();
  return items.map((it) => {
    const meta = ROUTING_CATALOG[it.category];
    const ageMs =
      it.occurredAt !== null ? now - new Date(it.occurredAt).getTime() : null;
    // Compute permission gate: viewer role must be in the bounded
    // requiredRoles list for the operator to be able to act. Backend
    // authorization remains authoritative on each mutation surface.
    const canCurrentUserAct = (meta.requiredRoles as ReadonlyArray<string>).includes(
      viewerRole,
    );
    const safeActionLabel = canCurrentUserAct
      ? meta.recommendedAction
      : `Requires ${meta.requiredRoles[0] ?? "elevated"} access · ${meta.escalationPath ?? "ask workspace owner"}`;
    return {
      ...it,
      reasonCode: meta.reasonCode,
      affectedDomain: meta.affectedDomain,
      affectedEntityType: meta.affectedEntityType,
      affectedEntityId: it.affectedEntityId ?? null,
      operationalExplanation: meta.operationalExplanation,
      recommendedAction: meta.recommendedAction,
      primaryRoute: meta.primaryRoute,
      secondaryRoute: meta.secondaryRoute,
      ageMs: ageMs !== null && ageMs >= 0 ? ageMs : null,
      sourceTable: meta.sourceTable,
      requiredPermission: meta.requiredPermission,
      requiredRoles: [...meta.requiredRoles],
      canCurrentUserAct,
      safeActionLabel,
      escalationPath: meta.escalationPath,
    };
  });
}

/** Case-operations row — investigation pressure per case. */
export type CaseOperationsItem = {
  caseId: string;
  caseName: string;
  evidenceCount: number;
  unreviewedCount: number;
  overdueReviewCount: number;
  openEscalationsCount: number;
  hasActiveLegalHold: boolean;
  lastActivityAtUtc: string | null;
  // Phase HOME-DECISIONS — per-matter deliverable readiness. Bounded
  // read-only aggregates over the existing Evidence relations
  // (reports / verificationPackages / canonical verification pages), computed
  // ONLY for the ≤TOP_CASES_LIMIT case ids already selected above —
  // never a workspace-wide scan.
  /** Evidence records in this matter with ≥1 report. */
  reportsReadyCount: number;
  /** Evidence records in this matter with ≥1 verification package. */
  packagesReadyCount: number;
  /** Evidence records in this matter whose canonical verification page is available. */
  verifyLiveCount: number;
};

/** Reviewer orchestration — per-reviewer triage snapshot. */
export type ReviewerOrchestrationRow = {
  userId: string;
  displayName: string | null;
  email: string | null;
  assignedCount: number;
  overdueCount: number;
  dueSoonCount: number;
  lastActionAtUtc: string | null;
  inactive: boolean;
};

/** Pipeline detail — every stage including report/package readiness. */
export type PipelineDetail = {
  evidence: {
    created: number;
    uploading: number;
    uploaded: number;
    signed: number;
    reported: number;
    stuckUploading: number;
  };
  reports: {
    /**
     * Phase HOME-TRUTH-FIX — `ready` is the number of EVIDENCE
     * RECORDS with at least one Report row (deleted evidence
     * excluded). Previously this counted Report ROWS, which inflated
     * with each regenerated version.
     */
    ready: number;
    /**
     * Raw count of Report rows for non-deleted evidence — the
     * "versions" metric. Never label this as "reports ready" in UI.
     */
    versionsTotal: number;
    queued: number;
    failed: number;
    missingFromSigned: number;
  };
  packages: {
    /**
     * Phase HOME-TRUTH-FIX — number of EVIDENCE RECORDS with at least
     * one VerificationPackage row (deleted evidence excluded).
     */
    ready: number;
    versionsTotal: number;
    queued: number;
    blocked: number;
    failed: number;
    missingFromReported: number;
  };
  /**
   * (2026-10-18) The records' canonical verification pages: what each page
   * discloses (its disclosure policy), and pages whose access is withdrawn or
   * suspended. Every finalized record has a page; nothing is "unpublished".
   */
  verificationPages: {
    contentPreview: number;
    verificationOnly: number;
    unavailable: number;
  };
};

/** Timeline event — operational heartbeat. */
export type TimelineEvent = {
  id: string;
  kind:
    | "evidence_finalized"
    | "report_generated"
    | "package_generated"
    // (2026-10-18) An owner changed what a record's verification page
    // discloses (Evidence.verificationDisclosureChangedAtUtc, read-only).
    | "verification_disclosure_changed"
    | "lifecycle_transition"
    | "hold_placed"
    | "hold_released"
    | "destruction_review"
    | "escalation_opened"
    | "incident_opened"
    | "workspace_activity";
  occurredAt: string;
  label: string;
  subtitle: string | null;
  href: string | null;
  severity: SeverityTone;
};

/** Audit-readiness counter — single dimension of organizational readiness. */
export type AuditReadinessCounter = {
  key:
    | "unsigned_evidence_old"
    | "incomplete_custody_chains"
    | "missing_reports"
    | "failed_packages"
    | "pending_governance_reviews"
    | "unresolved_escalations"
    | "evidence_pending_reviewer_signoff"
    | "blocked_exports";
  label: string;
  value: number;
  severity: SeverityTone;
};

export type CommandCenterAttentionItem = OperationalPressureItem;

export type CommandCenterRecentEvidenceItem = {
  id: string;
  title: string;
  status: string;
  verificationStatus: string | null;
  createdAt: string;
  caseId: string | null;
};

export type CommandCenterIncidentItem = {
  id: string;
  category: string;
  severity: string;
  status: string;
  title: string;
  safeSummary: string;
  runbookSlug: string | null;
  occurrenceCount: number;
  lastSeenAtUtc: string;
  /** Phase 32.8C control plane — assignment lifecycle. */
  assignedOperatorUserId: string | null;
  assignedAtUtc: string | null;
  acknowledgedByUserId: string | null;
  acknowledgedAtUtc: string | null;
};

/**
 * Phase 32.8C control plane — cross-system correlation projection.
 *
 * An advisory grouping of N >= 2 active incidents that match a known
 * operational pattern. Operators read the correlation to understand the
 * root cause; the individual incidents remain accessible for action.
 */
export type CommandCenterCorrelationItem = {
  id: string;
  correlationType: string;
  severity: string;
  rootOperationalCause: string;
  operationalSummary: string;
  recommendedAction: string;
  confidence: string;
  linkedIncidentIds: string[];
  firstDetectedAtUtc: string;
  lastDetectedAtUtc: string;
};

/**
 * Phase 32.8C FINAL-2 — operational workflow projection.
 *
 * Read-only projection of an `OperationalWorkflow` for the dashboard.
 * Includes the bounded action catalog so the dashboard can render
 * permission-aware buttons that route to the existing ops surface.
 */
export type CommandCenterWorkflowItem = {
  id: string;
  workflowType: string;
  status: string;
  severity: string;
  priority: string;
  title: string;
  safeSummary: string;
  sourceIncidentId: string | null;
  sourceCorrelationId: string | null;
  caseId: string | null;
  evidenceId: string | null;
  queueName: string | null;
  assignedOwnerUserId: string | null;
  assignedAtUtc: string | null;
  escalationLevel: number;
  retryCount: number;
  dueAtUtc: string | null;
  mitigationSummary: string | null;
  resolutionSummary: string | null;
  lastFailureCode: string | null;
  nextRetryAtUtc: string | null;
  createdAt: string;
  updatedAt: string;
  actions: Array<{
    actionType: string;
    permissionRequired: string;
    requiredRoles: string[];
    safeActionLabel: string;
    route: string | null;
  }>;
};

/**
 * Phase 32.8C FINAL-2 — operational causality chain projection.
 *
 * Idempotent grouping of related incidents + workflows + correlations
 * with a single root-cause label. Answers "Why is this workspace
 * unhealthy?" — not just "What happened?".
 */
export type CommandCenterCausalityChainItem = {
  id: string;
  chainKey: string;
  title: string;
  summary: string;
  rootCauseType: string;
  severity: string;
  status: string;
  linkedIncidentIds: string[];
  linkedWorkflowIds: string[];
  linkedCorrelationIds: string[];
  linkedCaseIds: string[];
  linkedEvidenceIds: string[];
  startAtUtc: string;
  lastSeenAtUtc: string;
};

export type CommandCenterEnvelope = {
  generatedAt: string;
  workspace: {
    id: string;
    role: string;
    scope: WorkspaceScope;
    memberCount: number;
  };
  /**
   * Phase 37.98 — Projection-backed summary.
   *
   * Read from `OrgHealthProjection` instead of running the live aggregate
   * cluster. Falls back to a single bounded live query when no projection
   * row exists. NEVER reports stale data as fresh — `projectionStatus`,
   * `projectionRefreshedAt`, and `projectionAgeSeconds` document the
   * exact freshness so callers can render an honest staleness chip.
   *
   * Staleness policy:
   *   - fresh    — projection exists, age <= PROJECTION_FRESH_THRESHOLD_SEC
   *   - stale    — projection exists, age >  PROJECTION_FRESH_THRESHOLD_SEC
   *   - missing  — no projection exists; counts come from a bounded live
   *                fallback. `usedLiveFallback` is `true`.
   */
  projectionSummary: {
    projectionStatus: "fresh" | "stale" | "missing";
    projectionRefreshedAt: string | null;
    projectionAgeSeconds: number | null;
    usedLiveFallback: boolean;
    teamId: string;
    counts: {
      evidenceCount: number;
      caseCount: number;
      pendingReportCount: number;
      pendingPackageCount: number;
      openIncidentCount: number;
      slaBreachCount: number;
      governanceBlockerCount: number;
      recentVerificationCount: number;
    };
  };
  sections: {
    // === Hero / overview ===
    summary: {
      status: SectionStatus;
      data: {
        evidenceActiveCount: number;
        evidenceRecentCount: number;
        reportReadyCount: number;
        reviewerPendingCount: number;
        governanceAttentionCount: number;
        openIncidentsCount: number;
        operationalPressureCount: number;
        auditReadinessFlags: number;
      } | null;
    };
    // === 1. ACTIVE OPERATIONAL PRESSURE (the hero of the page) ===
    operationalPressure: {
      status: SectionStatus;
      items: OperationalPressureItem[];
      counts: {
        critical: number;
        high: number;
        warning: number;
        info: number;
      };
    };
    // === Legacy attention queue (kept for backward compat — same shape as
    //     operationalPressure.items) ===
    attentionQueue: {
      status: SectionStatus;
      items: CommandCenterAttentionItem[];
    };
    // === 2. INVESTIGATION & CASE OPERATIONS ===
    caseOperations: {
      status: SectionStatus;
      data: {
        activeCasesCount: number;
        casesWithEvidenceGapsCount: number;
        unreviewedEvidenceCount: number;
        unlinkedEvidenceCount: number;
        topCases: CaseOperationsItem[];
      } | null;
    };
    // === 3. REVIEWER ORCHESTRATION ===
    reviewerOrchestration: {
      status: SectionStatus;
      data: {
        queueDepth: number;
        overdueCount: number;
        dueSoonCount: number;
        /**
         * Review L-4 — present (true) when the overdue / due-soon figures,
         * workspace or per reviewer, are lower bounds (count cap reached).
         */
        slaCountsCapped?: true;
        unassignedCount: number;
        openEscalationsCount: number;
        completedLast7dCount: number;
        completedPrev7dCount: number;
        inactiveReviewerCount: number;
        topReviewers: ReviewerOrchestrationRow[];
      } | null;
    };
    // === 4. EVIDENCE PIPELINE VISIBILITY ===
    pipelineDetail: {
      status: SectionStatus;
      data: PipelineDetail | null;
    };
    // === 5. GOVERNANCE & COMPLIANCE POSTURE ===
    governancePosture: {
      status: SectionStatus;
      data: {
        activeLegalHoldsCount: number;
        activeCaseLegalHoldsCount: number;
        retentionCandidatesCount: number;
        pendingDestructionReviewsCount: number;
        activePoliciesCount: number;
        policyConflictsCount: number;
        blockedExportsCount: number;
        recentLifecycleEventsCount: number;
      } | null;
    };
    // === 6. ORGANIZATIONAL INTELLIGENCE ===
    organizationalIntelligence: {
      status: SectionStatus;
      data: {
        evidenceCreatedLast24h: number;
        evidenceCreatedLast7d: number;
        evidenceFinalizedLast7d: number;
        reportsGeneratedLast7d: number;
        packagesGeneratedLast7d: number;
        activityLast7d: number;
      } | null;
    };
    // === 7. OPERATIONAL TIMELINE ===
    timeline: {
      status: SectionStatus;
      items: TimelineEvent[];
    };
    // === 8. AUDIT READINESS ===
    auditReadiness: {
      status: SectionStatus;
      counters: AuditReadinessCounter[];
    };
    // === Recent evidence (for activity stream) ===
    recentEvidence: {
      status: SectionStatus;
      items: CommandCenterRecentEvidenceItem[];
    };
    // === Existing pipeline (5-stage summary) — preserved for back-compat ===
    pipeline: {
      status: SectionStatus;
      data: {
        reported: number;
        signed: number;
        uploaded: number;
        uploading: number;
        created: number;
      } | null;
    };
    // === Existing reviewerWorkload (preserved for back-compat) ===
    reviewerWorkload: {
      status: SectionStatus;
      data: {
        queuedCount: number;
        assignedCount: number;
        inReviewCount: number;
        overdueCount: number;
        /** Review L-4 — present (true) when `overdueCount` is a lower bound. */
        slaCountsCapped?: true;
        openEscalationsCount: number;
      } | null;
    };
    // === Operational incidents (workspace + global) ===
    incidents: {
      status: SectionStatus;
      items: CommandCenterIncidentItem[];
      /** Phase 32.8C control plane — cross-system root-cause correlations. */
      correlations: CommandCenterCorrelationItem[];
      /** Phase 32.8C FINAL-2 — active operational workflows. */
      workflows: CommandCenterWorkflowItem[];
      /** Phase 32.8C FINAL-2 — causality chains (root-cause groupings). */
      causalityChains: CommandCenterCausalityChainItem[];
    };
    // === Phase 32.8C+ intelligence engines ===
    investigationIntelligence: {
      meta: SectionMeta;
      items: InvestigationRiskItem[];
      crossCaseSignals: CrossCaseSignal[];
    };
    routingQueue: {
      meta: SectionMeta;
      items: OperationalPressureItem[];
    };
    queueCongestion: {
      meta: SectionMeta;
      items: QueueCongestionItem[];
    };
    custodyIntegrityAnomalies: {
      meta: SectionMeta;
      items: IntegrityAnomalyItem[];
    };
    accessSecurityAnomalies: {
      meta: SectionMeta;
      items: SecurityAnomalyItem[];
    };
    workloadEngine: {
      meta: SectionMeta;
      health: WorkloadHealth;
      reviewers: WorkloadEngineRow[];
      saturationScore: number;
      bottlenecks: number;
    };
    timelineIntelligence: {
      status: SectionStatus;
      events: Array<TimelineEvent & { domain: OperationalDomain; operationalMeaning: string }>;
      groupings: TimelineGroupedView;
    };
    pipelineIntelligence: {
      status: SectionStatus;
      data: PipelineDetail | null;
    };
    // Phase 32.8C++ deep operations intelligence
    relationshipIntelligence: {
      meta: SectionMeta;
      clusters: RelationshipCluster[];
    };
    crossCaseIntelligenceV2: {
      meta: SectionMeta;
      signals: CrossCaseSignalV2[];
    };
    reconstructedTimeline: {
      meta: SectionMeta;
      events: ReconstructedTimelineEvent[];
    };
    deepIntegrityWatch: {
      meta: SectionMeta;
      items: DeepIntegritySignal[];
    };
    accessSecurityClassifier: {
      meta: SectionMeta;
      anomalies: ClassifiedSecurityAnomaly[];
    };
    queueWorkerTelemetry: {
      meta: SectionMeta;
      data: QueueWorkerTelemetry;
    };
    coordinationSignals: {
      meta: SectionMeta;
      signals: CoordinationSignal[];
      backlog: CoordinationBacklog;
    };
    predictiveRisk: {
      meta: SectionMeta;
      forecasts: PredictiveRiskForecast[];
    };
    organizationalIntelligenceV2: {
      meta: SectionMeta;
      data: OrgIntelligenceV2;
    };
    /**
     * Phase 32.8C FINAL-3 — Reviewer capacity board (per-reviewer
     * saturation + bounded routing recommendations).
     */
    reviewerCapacity: {
      meta: SectionMeta;
      reviewers: Array<{
        reviewerUserId: string;
        assignedCount: number;
        overdueCount: number;
        dueSoonCount: number;
        staleCount: number;
        completed7d: number;
        completed30d: number;
        saturationLevel: string;
        capacityScore: number;
        sampledAtUtc: string;
      }>;
      recommendations: Array<{
        id: string;
        sourceReviewerUserId: string | null;
        targetReviewerUserId: string | null;
        recommendationType: string;
        severity: string;
        reasonCode: string;
        explanation: string;
        status: string;
        createdAt: string;
      }>;
    };
    /**
     * Phase 32.8C FINAL-3 — Operational graph summary (top root causes
     * + blast-radius counts + per-type node/edge counts).
     */
    operationalGraph: {
      meta: SectionMeta;
      data: {
        nodeCountsByType: Array<{ nodeType: string; count: number }>;
        edgeCountsByType: Array<{ edgeType: string; count: number }>;
        topRootCauses: Array<{
          nodeId: string;
          nodeType: string;
          entityId: string;
          label: string;
          severity: string;
          status: string;
          outDegree: number;
        }>;
        blastRadius: {
          impactedEvidenceCount: number;
          impactedCaseCount: number;
          impactedReviewerCount: number;
        };
      };
    };
    /**
     * Phase 32.8C FINAL-3 — Organizational maturity / health snapshot.
     */
    organizationalHealth: {
      meta: SectionMeta;
      data: {
        healthScore: number | null;
        operationalMaturityScore: number | null;
        governanceMaturityScore: number | null;
        auditReadinessScore: number | null;
        reviewerMaturityScore: number | null;
        incidentFrequency7d: number | null;
        workflowCompletion7d: number | null;
        queueReliabilityScore: number | null;
        artifactReliabilityScore: number | null;
        sampledAtUtc: string | null;
      };
    };
  };
  /**
   * Phase 32.8C FINAL-3 — persona-aware capability matrix. Frontend
   * uses this to order sections + label/disable team-only actions.
   * NEVER weakens auth; the canonical permission gates remain at the
   * route layer.
   */
  capabilityMatrix: CapabilityMatrix;
  /**
   * Phase 32.8C+++++++ — Per-subsystem operational health state.
   * Frontend uses this to render the correct severity (STALE/DEGRADED
   * AMBER rather than UNAVAILABLE RED) so an alive-but-delayed
   * subsystem never reads as a hard failure.
   */
  opsHealth: {
    telemetry: OpsHealthState;
    reconcile: OpsHealthState;
    /**
     * AUD-0030 — null when the viewer may not read security (`audit.read`):
     * withheld like the security sections, never a classifier status and a
     * 7-day security-event count to a member the sections are withheld from.
     */
    securityRollup: OpsHealthState | null;
  };
  unsupportedSignals: Array<{ signal: string; reason: string }>;
};

// ---------------------------------------------------------------------------
// Bounded limits
// ---------------------------------------------------------------------------

const PRESSURE_TOTAL = 32;
const TOP_CASES_LIMIT = 8;
const TOP_REVIEWERS_LIMIT = 8;
const TIMELINE_LIMIT = 30;
const RECENT_EVIDENCE_LIMIT = 8;
const INCIDENTS_LIMIT = 10;
const STUCK_UPLOAD_HOURS = 4;
const STALLED_REVIEW_HOURS = 48;
const REVIEWER_INACTIVITY_HOURS = 72;
const UNSIGNED_EVIDENCE_AGE_DAYS = 7;

/**
 * PHASE 4D (2026-08-22) — incident severity -> Command Center tone.
 *
 * ONE mapping. The Command Center now PROJECTS the incident authority, so it
 * must not develop a second severity vocabulary alongside it: a condition
 * that reads CRITICAL on /operations has to read critical here, and the only
 * way to guarantee that is to translate in exactly one place.
 */
const SEVERITY_FROM_INCIDENT: Record<string, SeverityTone> = {
  CRITICAL: "critical",
  HIGH: "high",
  WARNING: "warning",
  INFO: "info",
};


// ---------------------------------------------------------------------------
// Personal vs team detection
// ---------------------------------------------------------------------------

/**
 * WORKSPACE-SCOPE CONVERGENCE — the populations every section below reads.
 *
 * Resolved ONCE per envelope and threaded, rather than re-derived inside each
 * of the seventeen sections that touch Evidence or Case. That is not an
 * optimisation: sections that each build their own filter are sections that
 * can each be wrong differently, and this envelope's whole job is to present
 * one coherent picture of one workspace. A `teamId` still travels beside them
 * because most models here — Report, VerificationPackage, OperationalIncident,
 * TeamMember, CaseComment — have a NOT NULL `team_id` and are correctly read
 * with a strict predicate. Widening those would be a different defect.
 */
type WorkspacePopulation = {
  /** Physical workspace id. For models whose `team_id` is NOT NULL. */
  readonly teamId: string;
  /** Canonical Evidence population, personal NULL-team rows included. */
  readonly evidence: WorkspaceEvidenceScope;
  /**
   * LEGACY LIFECYCLE RECONCILIATION (2026-10-15) — the workspace's ACTIVE
   * records (`activeEvidenceWhere`): sealed, active lifecycle, no deletion
   * (legacy `deleted_at` or canonical `deleted_at_utc`), archive or purge
   * marker. Every count of "records" reads this, so a deleted, trashed,
   * archived or abandoned row can never inflate one.
   */
  readonly activeEvidence: Prisma.EvidenceWhereInput;
  /** Active records plus uploads still in flight (`workingEvidenceWhere`) — pipeline views. */
  readonly workingEvidence: Prisma.EvidenceWhereInput;
  /** Canonical Case population, personal NULL-team rows included. */
  readonly cases: WorkspaceCaseScope;
};

async function detectWorkspaceScope(
  teamId: string,
  reach: ViewerReach,
): Promise<{
  scope: WorkspaceScope;
  memberCount: number;
  population: WorkspacePopulation;
}> {
  const [memberCount, personal] = await Promise.all([
    prisma.teamMember.count({
      where: { teamId, status: "ACTIVE" },
    }),
    // The SAME lookup that used to read `isPersonal` alone. It now resolves
    // through the canonical scope authority, so "is this workspace personal"
    // is answered once, by the module that owns the answer, and the display
    // scope below and the read populations above cannot disagree about it.
    resolvePersonalScope(teamId, prisma),
  ]);
  const scopeInput = {
    physicalWorkspaceId: teamId,
    workspaceKind: personal.isPersonal
      ? ("PERSONAL" as const)
      : ("ORGANIZATION" as const),
    personalOwnerUserId: personal.ownerUserId,
  };
  return {
    scope: personal.isPersonal ? "SINGLE_OCCUPANT" : "SHARED",
    memberCount,
    population: (() => {
      // COUNTERS OBEY REACH (EVID-019, AUTHZ-002). The workspace population is
      // narrowed once, here, so every engine reading it agrees with the
      // Evidence and Cases lists this viewer gets, and a count that moves
      // cannot disclose activity on a record they cannot open.
      const evidence = { AND: [evidenceScopeFor(scopeInput), reach.evidence] } as never as WorkspaceEvidenceScope;
      return {
        teamId,
        evidence,
        activeEvidence: { AND: [evidence, activeEvidenceWhere()] },
        workingEvidence: { AND: [evidence, workingEvidenceWhere()] },
        cases: { AND: [caseScopeFor(scopeInput), reach.cases] } as never as WorkspaceCaseScope,
      };
    })(),
  };
}

/** The Home sections a caller without `audit.read` does not receive (AUTHZ-004). */
function withheldSecurityMeta(): SectionMeta {
  return { status: "not_applicable", warnings: [], unsupportedSignals: [], sourceSummary: [] };
}
async function securityWithheld(): Promise<{ meta: SectionMeta; items: SecurityAnomalyItem[] }> {
  return { meta: withheldSecurityMeta(), items: [] };
}
async function securityClassifierWithheld(): Promise<{
  meta: SectionMeta;
  anomalies: ClassifiedSecurityAnomaly[];
}> {
  return { meta: withheldSecurityMeta(), anomalies: [] };
}

/**
 * Section: Operational pressure — A PROJECTION, NOT AN AUTHORITY.
 *
 * ---------------------------------------------------------------------------
 * ATTENTION ARCHITECTURE PHASE 4D (2026-08-22)
 * ---------------------------------------------------------------------------
 * This function used to be a SECOND general Operations computation. It ran
 * about a dozen bespoke scans of its own — overdue reviews, stalled reviews,
 * unassigned reviews, open escalations, stuck uploads, missing/failed reports
 * and packages, TSA/OTS failures, retry storms, governance conflicts, unsigned
 * evidence, blocked exports — sorted them by its own severity ranking, capped
 * them with its own limits, and reported the result as the workspace's
 * operational pressure.
 *
 * Meanwhile `/operations` reported the same workspace's operational state from
 * `OperationalIncident`. Two authorities, two severity vocabularies, two caps,
 * two answers to one question — and an operator who acknowledged something in
 * one surface saw no change in the other, because the other had never heard of
 * acknowledgement.
 *
 * It is now a PROJECTION of the one authority:
 *
 *   counts  <- buildOperationsSummary()   the canonical workspace summary
 *   items   <- listIncidents()            the canonical condition list
 *
 * so the number on the Command Center and the number on /operations are the
 * same number, computed once. The Command Center still deep-links every row,
 * which is what it is good at; ACTING on a condition happens on /operations,
 * where the capability gates live.
 *
 * The individual signals the old scans surfaced did not disappear. Those that
 * are genuinely shared unresolved work are opened as conditions by the
 * incident generator and by the Phase-3 evidence-integrity writer, which is
 * where they can be acknowledged, assigned, resolved and audited.
 */
async function runOperationalPressure(
  teamId: string,
  scope: WorkspaceScope,
  viewerRole: string,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["operationalPressure"]> {
  // `scope` is no longer consulted: shared operational conditions are shared
  // regardless of how many operators a workspace has, and the SINGLE_OCCUPANT
  // branches the old scans carried were a UI concern that now lives in the
  // Operations console's density, not in what gets counted.
  void scope;

  const summary = await buildOperationsSummary({ workspaceId: teamId, reach });

  // An unreadable summary is UNAVAILABLE, never a tidy set of zeros. The
  // Command Center renders the section's status; it must never present a
  // failed read as a healthy workspace.
  if (!summary.complete && summary.incompleteReason === "SOURCE_FAILED") {
    return {
      status: "unavailable",
      items: [],
      counts: { critical: 0, high: 0, warning: 0, info: 0 },
    };
  }

  let page: Awaited<ReturnType<typeof listIncidents>>;
  try {
    page = await listIncidents({
      teamId,
      incidentReach: incidentInReach(reach),
      // The canonical unresolved set; the filter below keeps OPEN and
      // ACKNOWLEDGED, because a SUPPRESSED condition's notifications are
      // paused and it is not current pressure (it is still unresolved, and
      // still counted as such by the summary).
      status: "UNRESOLVED",
      limit: PRESSURE_TOTAL,
    });
  } catch {
    return {
      status: "degraded",
      items: [],
      // The COUNTS still come from the summary, which succeeded — a failed
      // list read costs the rows, not the totals.
      counts: knownCounts(summary),
    };
  }

  const unresolved = page.incidents.filter(
    (incident) =>
      incident.status === "OPEN" || incident.status === "ACKNOWLEDGED",
  );

  const items = enrichPressureItems(
    unresolved.map((incident) => ({
      id: `operational_incident:${incident.id}`,
      // ONE category, because these are all the same KIND of thing now: a
      // shared operational condition. The condition's own category lives on
      // the row and is rendered by /operations, which owns that vocabulary.
      category: "operational_incident" as const,
      severity: SEVERITY_FROM_INCIDENT[incident.severity] ?? "warning",
      title: incident.title,
      subtitle: incident.safeSummary,
      // Deep-link into the canonical surface. The Command Center shows what
      // is outstanding; acting on it is capability-gated on /operations.
      href: `/operations?incident=${encodeURIComponent(incident.id)}`,
      occurredAt: incident.firstSeenAtUtc.toISOString(),
      affectedEntityId: incident.relatedEvidenceId,
    })),
    viewerRole,
  );

  return {
    // `complete: false` from a bounded read is DEGRADED, not ok: the section
    // is showing a floor rather than a total, and says so.
    status: summary.complete && page.complete ? "ok" : "degraded",
    items,
    counts: knownCounts(summary),
  };
}

/**
 * The summary's severity counts, for a summary that WAS read. Counts are null
 * only when the summary itself failed (`SOURCE_FAILED`), and that case returns
 * `unavailable` above before any count is used — so this never turns an
 * unknown into a zero.
 */
function knownCounts(summary: {
  critical: number | null;
  high: number | null;
  warning: number | null;
  info: number | null;
}): { critical: number; high: number; warning: number; info: number } {
  if (summary.critical === null || summary.high === null || summary.warning === null || summary.info === null) {
    throw new Error("operations summary counts are unknown");
  }
  return { critical: summary.critical, high: summary.high, warning: summary.warning, info: summary.info };
}

// ---------------------------------------------------------------------------
// Section: Case operations
// ---------------------------------------------------------------------------

/**
 * Do not ask a question whose answer is already known.
 *
 * Prisma compiles `{ in: [] }` into `WHERE 1=0` and issues it: a full round
 * trip to a database that is guaranteed to return no rows. Measured on one
 * organization-workspace request, sixteen of 167 statements were of this shape
 * — ten percent of the traffic spent confirming emptiness the caller had
 * already established when it built the empty list.
 *
 * This is not a cache and not an optimisation of the query. The caller HAS the
 * list; when it is empty the result is `[]` by the definition of `IN`, and
 * that is what is returned.
 */
function whenAnyOf<T>(
  ids: readonly string[],
  run: () => Promise<T[]>,
): Promise<T[]> {
  return ids.length === 0 ? Promise.resolve([]) : run();
}

async function runCaseOperations(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["caseOperations"]> {
  try {
    const now = new Date();

    /*
     * FIVE INDEPENDENT READS, ONE BARRIER.
     *
     * These were five sequential awaits. Only the arithmetic below joins them
     * — `casesWithEvidenceGapsCount` subtracts the second from the first —
     * and arithmetic on two results does not require the two queries to run
     * one after the other.
     */
    const [
      activeCasesCount,
      evidenceWithCase,
      unlinkedEvidenceCount,
      unreviewedEvidenceCount,
      recentCases,
    ] = await Promise.all([
      prisma.case.count({ where: { AND: [pop.cases] } }),
      prisma.caseEvidenceLink.groupBy({
        by: ["caseId"],
        where: { evidence: { teamId, AND: [reach.evidence] } },
        _count: { _all: true },
        orderBy: { caseId: "asc" },
        take: 1000,
      }),
      prisma.evidence.count({
        where: { AND: [pop.evidence, unlinkedActiveEvidenceWhere()] },
      }),
      scope === "SHARED"
        ? prisma.evidence.count({
            where: {
              AND: [pop.activeEvidence],
              status: { in: ["UPLOADED", "SIGNED"] },
              reviewWorkflow: null,
            },
          })
        : Promise.resolve(0),
      // Top cases by overdue review pressure + recent activity.
      prisma.case.findMany({
        where: { AND: [pop.cases] },
        orderBy: { updatedAt: "desc" },
        take: TOP_CASES_LIMIT,
        select: {
          id: true,
          name: true,
          updatedAt: true,
        },
      }),
    ]);
    const casesWithEvidenceCount = evidenceWithCase.length;
    const casesWithEvidenceGapsCount = Math.max(
      0,
      activeCasesCount - casesWithEvidenceCount,
    );
    const caseIds = recentCases.map((c) => c.id);
    const [evidenceCounts, holdsByCase, reviewByCase, unreviewedByCase] = await Promise.all([
      // A workspace with no cases has no per-case counts; asking anyway is
      // four round trips to be told what the empty list already said.
      whenAnyOf(caseIds, () =>
        prisma.caseEvidenceLink.groupBy({
          by: ["caseId"],
          where: { caseId: { in: caseIds }, evidence: reach.evidence },
          _count: { _all: true },
        }),
      ),
      // P12.3 canonical-only (scope=CASE).
      whenAnyOf(caseIds, () =>
        prisma.evidenceLegalHold
          .findMany({
            where: { caseId: { in: caseIds }, scope: "CASE", status: "ACTIVE" },
            select: { caseId: true },
            take: caseIds.length * 4,
          })
          .catch(() => []),
      ),
      scope === "SHARED" && caseIds.length > 0
        ? prisma.evidenceReviewWorkflow.findMany({
            where: {
              teamId,
        AND: [{ evidence: reach.evidence }],
              evidence: { caseLinks: { some: { caseId: { in: caseIds } } } },
              status: {
                in: ["QUEUED", "ASSIGNED", "IN_REVIEW", "NEEDS_INFO"],
              },
            },
            select: {
              dueAt: true,
              evidence: {
                select: {
                  caseLinks: {
                    where: { caseId: { in: caseIds } },
                    orderBy: { linkedAtUtc: "asc" },
                    select: { caseId: true },
                    take: 1,
                  },
                },
              },
            },
            take: 500,
          })
        : Promise.resolve([]),
      scope === "SHARED" && caseIds.length > 0
        ? prisma.caseEvidenceLink.groupBy({
            by: ["caseId"],
            where: {
              caseId: { in: caseIds },
              evidence: {
                teamId,
                AND: [reach.evidence],
                status: { in: ["UPLOADED", "SIGNED"] },
                reviewWorkflow: null,
              },
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);
    const reviewByCaseMap = new Map<
      string,
      { open: number; overdue: number }
    >();
    for (const r of reviewByCase) {
      const cid = r.evidence?.caseLinks[0]?.caseId;
      if (!cid) continue;
      const entry = reviewByCaseMap.get(cid) ?? { open: 0, overdue: 0 };
      entry.open += 1;
      if (r.dueAt && r.dueAt.getTime() < now.getTime()) entry.overdue += 1;
      reviewByCaseMap.set(cid, entry);
    }
    const evidenceCountMap = new Map<string, number>();
    for (const e of evidenceCounts) {
      if (e.caseId) evidenceCountMap.set(e.caseId, e._count._all);
    }
    const unreviewedByCaseMap = new Map<string, number>();
    for (const e of unreviewedByCase) {
      if (e.caseId) unreviewedByCaseMap.set(e.caseId, e._count._all);
    }
    const holdsSet = new Set<string>();
    for (const h of holdsByCase) if (h.caseId) holdsSet.add(h.caseId);

    let openEscalationsByCase = new Map<string, number>();
    if (scope === "SHARED") {
      try {
        const escalations = await prisma.reviewEscalation.findMany({
          where: {
            teamId,
        AND: [{ workflow: { evidence: reach.evidence } }],
            status: "OPEN",
            workflow: {
              evidence: { caseLinks: { some: { caseId: { in: caseIds } } } },
            },
          },
          select: {
            workflow: {
              select: {
                evidence: {
                  select: {
                    caseLinks: {
                      where: { caseId: { in: caseIds } },
                      orderBy: { linkedAtUtc: "asc" },
                      select: { caseId: true },
                      take: 1,
                    },
                  },
                },
              },
            },
          },
          take: 200,
        });
        for (const e of escalations) {
          const cid = e.workflow?.evidence?.caseLinks[0]?.caseId;
          if (!cid) continue;
          openEscalationsByCase.set(
            cid,
            (openEscalationsByCase.get(cid) ?? 0) + 1,
          );
        }
      } catch {
        openEscalationsByCase = new Map();
      }
    }

    // Phase HOME-DECISIONS — per-matter deliverable readiness. Three
    // bounded groupBy queries over the ≤TOP_CASES_LIMIT case ids (the
    // relations are the same ones the anomaly/timeline sections already
    // traverse). Failure degrades to zeros, never poisons the section.
    const toCaseCountMap = (
      rows: Array<{ caseId: string | null; _count: { _all: number } }>,
    ): Map<string, number> => {
      const m = new Map<string, number>();
      for (const r of rows) if (r.caseId) m.set(r.caseId, r._count._all);
      return m;
    };
    const [reportsByCase, packagesByCase, verifyLiveByCase] =
      await Promise.all([
        prisma.caseEvidenceLink
          .groupBy({
            by: ["caseId"],
            where: {
              caseId: { in: caseIds },
              evidence: { teamId, reports: { some: {} } },
            },
            _count: { _all: true },
          })
          .then(toCaseCountMap)
          .catch(() => new Map<string, number>()),
        prisma.caseEvidenceLink
          .groupBy({
            by: ["caseId"],
            where: {
              caseId: { in: caseIds },
              evidence: { teamId, verificationPackages: { some: primaryPublishedPackageWhere() } },
            },
            _count: { _all: true },
          })
          .then(toCaseCountMap)
          .catch(() => new Map<string, number>()),
        prisma.caseEvidenceLink
          .groupBy({
            by: ["caseId"],
            where: {
              caseId: { in: caseIds },
              evidence: { teamId, verificationRef: { not: null }, verificationAccessState: "AVAILABLE" },
            },
            _count: { _all: true },
          })
          .then(toCaseCountMap)
          .catch(() => new Map<string, number>()),
      ]);

    const topCases: CaseOperationsItem[] = recentCases.map((c) => ({
      caseId: c.id,
      caseName: c.name,
      evidenceCount: evidenceCountMap.get(c.id) ?? 0,
      unreviewedCount: unreviewedByCaseMap.get(c.id) ?? 0,
      overdueReviewCount: reviewByCaseMap.get(c.id)?.overdue ?? 0,
      openEscalationsCount: openEscalationsByCase.get(c.id) ?? 0,
      hasActiveLegalHold: holdsSet.has(c.id),
      lastActivityAtUtc: c.updatedAt.toISOString(),
      reportsReadyCount: reportsByCase.get(c.id) ?? 0,
      packagesReadyCount: packagesByCase.get(c.id) ?? 0,
      verifyLiveCount: verifyLiveByCase.get(c.id) ?? 0,
    }));

    return {
      status: "ok",
      data: {
        activeCasesCount,
        casesWithEvidenceGapsCount,
        unreviewedEvidenceCount,
        unlinkedEvidenceCount,
        topCases,
      },
    };
  } catch {
    return { status: "unavailable", data: null };
  }
}

// ---------------------------------------------------------------------------
// Section: Reviewer orchestration
// ---------------------------------------------------------------------------

async function runReviewerOrchestration(
  teamId: string,
  scope: WorkspaceScope,
  counters: ReviewQueueCounters,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["reviewerOrchestration"]> {
  if (scope === "SINGLE_OCCUPANT") {
    return { status: "not_applicable", data: null };
  }
  try {
    /*
     * SEVEN COUNTS, NONE OF THEM ISSUED HERE.
     *
     * Every figure below came from its own `COUNT(*)` against
     * `evidence_review_workflows`, and four of the seven were asked again by
     * other engines in the same request. They are read from the request's
     * snapshot now — same predicates, same exactness, two round trips for the
     * whole page instead of thirteen.
     *
     * `now` is the SNAPSHOT's clock rather than a fresh one, so this section
     * and the reviewer-workload section below cannot disagree about which
     * items are overdue.
     */
    const now = counters.now;
    const inactivityCutoff = new Date(
      now.getTime() - REVIEWER_INACTIVITY_HOURS * 60 * 60 * 1000,
    );

    const queueDepth = counters.openReviews;
    const overdueCount = counters.overdue;
    const dueSoonCount = counters.dueSoon;
    const unassignedCount = counters.unassignedReviews;
    const openEscalationsCount = counters.openEscalations;
    const completedLast7dCount = counters.closedLast7d;
    const completedPrev7dCount = counters.closedPrev7d;

    // Top reviewers by load + inactivity flag
    const grouped = await prisma.evidenceReviewWorkflow.groupBy({
      by: ["assignedToUserId"],
      where: {
        teamId,
        AND: [{ evidence: reach.evidence }],
        assignedToUserId: { not: null },
        // Round 2 (C H-3): a reviewer's load is their OPEN reviews (the definitions).
        ...openReviewWhere(),
      },
      _count: { _all: true },
      orderBy: { _count: { assignedToUserId: "desc" } },
      take: TOP_REVIEWERS_LIMIT,
    });
    const reviewerIds = grouped
      .map((g) => g.assignedToUserId)
      .filter((v): v is string => v !== null);

    let topReviewers: ReviewerOrchestrationRow[] = [];
    let inactiveReviewerCount = 0;
    let reviewerSlaCapped = false;
    if (reviewerIds.length > 0) {
      const [users, perReviewerSla, lastActions] =
        await Promise.all([
          prisma.user.findMany({
            where: { id: { in: reviewerIds } },
            select: { id: true, email: true, displayName: true },
            take: TOP_REVIEWERS_LIMIT,
          }),
          // Review follow-up (D-16) — each reviewer's overdue / due-soon chip
          // is the badge's reading at the snapshot's `now` (read-time facts,
          // the workspace's window), the same figures the Inbox views and the
          // tiles above show, never the stored latch the sweep refreshes.
          resolveSlaReadWindow(teamId, prisma as never).then((w) =>
            countSlaViewsByAssignee(
              { teamId, AND: [{ evidence: reach.evidence }], assignedToUserId: { in: reviewerIds } },
              { now, window: w },
              prisma as never,
            ),
          ),
          prisma.evidenceReviewWorkflow.groupBy({
            by: ["assignedToUserId"],
            where: {
              teamId,
        AND: [{ evidence: reach.evidence }],
              assignedToUserId: { in: reviewerIds },
              lastReviewedAt: { not: null },
            },
            _max: { lastReviewedAt: true },
          }),
        ]);
      const userById = new Map(users.map((u) => [u.id, u]));
      reviewerSlaCapped = perReviewerSla.capped;
      const overdueById = new Map(
        [...perReviewerSla.byAssignee].map(([id, c]) => [id, c.overdue] as const),
      );
      const dueSoonById = new Map(
        [...perReviewerSla.byAssignee].map(([id, c]) => [id, c.dueSoon] as const),
      );
      const lastActionById = new Map(
        lastActions
          .filter((g) => g.assignedToUserId && g._max.lastReviewedAt)
          .map((g) => [
            g.assignedToUserId as string,
            g._max.lastReviewedAt as Date,
          ]),
      );
      topReviewers = grouped
        .filter(
          (g): g is typeof g & { assignedToUserId: string } =>
            g.assignedToUserId !== null,
        )
        .map((g) => {
          const lastAction = lastActionById.get(g.assignedToUserId) ?? null;
          const inactive =
            lastAction === null ||
            lastAction.getTime() < inactivityCutoff.getTime();
          if (inactive) inactiveReviewerCount += 1;
          return {
            userId: g.assignedToUserId,
            displayName: userById.get(g.assignedToUserId)?.displayName ?? null,
            email: userById.get(g.assignedToUserId)?.email ?? null,
            assignedCount: g._count._all,
            overdueCount: overdueById.get(g.assignedToUserId) ?? 0,
            dueSoonCount: dueSoonById.get(g.assignedToUserId) ?? 0,
            lastActionAtUtc: lastAction ? lastAction.toISOString() : null,
            inactive,
          };
        });
    }

    return {
      status: "ok",
      data: {
        queueDepth,
        overdueCount,
        dueSoonCount,
        ...(counters.slaCountsCapped || reviewerSlaCapped ? { slaCountsCapped: true as const } : {}),
        unassignedCount,
        openEscalationsCount,
        completedLast7dCount,
        completedPrev7dCount,
        inactiveReviewerCount,
        topReviewers,
      },
    };
  } catch {
    return { status: "unavailable", data: null };
  }
}

// ---------------------------------------------------------------------------
// Section: Pipeline detail (granular)
// ---------------------------------------------------------------------------

async function runPipelineDetail(
  teamId: string,
  pop: WorkspacePopulation,
  opsCounters: OperationsCounters,
  evidenceCounters: EvidenceCounters,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["pipelineDetail"]> {
  try {
    const stuckCutoff = new Date(
      Date.now() - STUCK_UPLOAD_HOURS * 60 * 60 * 1000,
    );
    // Phase HOME-TRUTH-FIX —
    //   * `reportsReady` / `packagesReady` are now evidence-distinct
    //     counts ("number of EVIDENCE records with at least one report",
    //     not "number of report ROWS"). The previous shape inflated
    //     with each regenerated version and ignored deleted-evidence
    //     reports — drifting away from /v1/reports' user-visible list.
    //   * `reportVersionsTotal` / `packageVersionsTotal` preserve the
    //     raw-row count for surfaces that explicitly want it; they
    //     must NEVER be labelled "reports ready".
    const [
      grouped,
      stuckUploading,
      reportsReady,
      packagesReady,
      reportVersionsTotal,
      packageVersionsTotal,
      publicVerify,
    ] = await Promise.all([
        // Phase HOME-NUMERIC-TRUTH-FIX — soft-deleted rows MUST be
        // excluded from the status groupBy. Without `deletedAt: null`
        // every status bucket (CREATED/UPLOADING/UPLOADED/SIGNED/
        // REPORTED) inflated by any soft-deleted row, and the
        // downstream arithmetic at line 2316-2317 ran:
        //
        //   reportsQueued  = max(0, signed   - reportsReady)
        //   packagesQueued = max(0, reported - packagesReady)
        //
        // — where `signed`/`reported` came from this groupBy (no
        // deletedAt filter) but `reportsReady`/`packagesReady` DO
        // filter `deletedAt: null`. The asymmetry produced impossible
        // numbers like "Records reported = 222" against "Total
        // evidence = 123" on dashboards where soft-deletes existed
        // (the proof sandbox in /tmp/audit-prove-hypothesis.sql shows
        // 100 active REPORTED + 99 soft-deleted REPORTED reproducing
        // `reported=200`, `packagesQueued=199` exactly via the
        // unfixed query, then `reported=101`, `packagesQueued=100`
        // with this filter applied).
        prisma.evidence.groupBy({
          by: ["status"],
          where: { AND: [pop.workingEvidence] },
          _count: { _all: true },
        }),
        prisma.evidence.count({
          where: {
            AND: [pop.workingEvidence],
            status: "UPLOADING",
            updatedAt: { lt: stuckCutoff },
          },
        }),
        prisma.evidence.count({
          where: {
            AND: [pop.activeEvidence],
            reports: { some: {} },
          },
        }),
        prisma.evidence.count({
          where: {
            AND: [pop.activeEvidence],
            verificationPackages: { some: primaryPublishedPackageWhere() },
          },
        }),
        prisma.report.count({
          where: { evidence: { teamId, deletedAt: null, AND: [reach.evidence] } },
        }),
        prisma.verificationPackage.count({
          where: primaryPublishedPackageWhere({ evidence: { teamId, deletedAt: null, AND: [reach.evidence] } }),
        }),
        // Phase HOME-NUMERIC-TRUTH-FIX — same `deletedAt: null`
        // omission as the status groupBy above. verificationPages feed the
        // Verification Health widget; soft-deleted rows would inflate every
        // bucket here too.
        prisma.evidence.groupBy({
          by: ["verificationDisclosureMode", "verificationAccessState"],
          where: { AND: [pop.workingEvidence] },
          _count: { _all: true },
        }),
      ]);

    const stateCount = (s: string): number => {
      const row = grouped.find((g) => String(g.status) === s);
      return row ? row._count._all : 0;
    };
    const pageCount = (match: (g: { verificationDisclosureMode: string; verificationAccessState: string }) => boolean): number =>
      publicVerify.filter(match).reduce((n, g) => n + g._count._all, 0);
    const pageUnavailable = (g: { verificationAccessState: string }) => g.verificationAccessState !== "AVAILABLE";

    const signed = stateCount("SIGNED");
    const reported = stateCount("REPORTED");
    const reportsQueued = Math.max(0, signed - reportsReady);
    const packagesQueued = Math.max(0, reported - packagesReady);

    // Failed report / package counts from open operational incidents — from
    // the request snapshot, where one GROUP BY answers every category.
    const failedReports = opsCounters.openIncidents(["REPORT"]);
    const failedPackages = opsCounters.openIncidents(["PACKAGE"]);
    /*
     * Blocked packages — a JSON metadata flag, so it needs a 500-row scan
     * rather than a count. THREE engines ran that same scan: this one,
     * Governance Posture and Audit Readiness, each reducing the identical rows
     * to the identical number under a different label. One scan in the request
     * snapshot answers all three, and they can no longer disagree.
     */
    const blockedPackages = evidenceCounters.blockedExports;

    return {
      status: "ok",
      data: {
        evidence: {
          created: stateCount("CREATED"),
          uploading: stateCount("UPLOADING"),
          uploaded: stateCount("UPLOADED"),
          signed,
          reported,
          stuckUploading,
        },
        reports: {
          // Phase HOME-TRUTH-FIX — `ready` is the number of EVIDENCE
          // RECORDS with at least one Report row (deleted evidence
          // excluded). Previously this counted Report ROWS, inflating
          // with each regenerated version. `versionsTotal` preserves
          // the raw-row count for surfaces that explicitly want it.
          ready: reportsReady,
          versionsTotal: reportVersionsTotal,
          // `queued` = signed evidence with no report yet (eligible for
          // generation): max(0, signed − reportsReady). There is no
          // separate "actively generating" counter in this projection.
          queued: reportsQueued,
          failed: failedReports,
          // Phase HOME-FIELD-WIRING — `missingFromSigned` is a LITERAL
          // ALIAS of `queued`, kept for response-shape compatibility.
          // Consumers must read ONE of the two, never sum them (the
          // Home dashboard double-counted pending until Ticket 1).
          missingFromSigned: reportsQueued,
        },
        packages: {
          ready: packagesReady,
          versionsTotal: packageVersionsTotal,
          // `queued` = reported evidence with no package yet:
          // max(0, reported − packagesReady).
          queued: packagesQueued,
          blocked: blockedPackages,
          failed: failedPackages,
          // ALIAS of `queued` — same compatibility note as
          // `reports.missingFromSigned` above. Never sum with `queued`.
          missingFromReported: packagesQueued,
        },
        verificationPages: {
          contentPreview: pageCount((g) => !pageUnavailable(g) && g.verificationDisclosureMode === "CONTENT_PREVIEW"),
          verificationOnly: pageCount((g) => !pageUnavailable(g) && g.verificationDisclosureMode !== "CONTENT_PREVIEW"),
          unavailable: pageCount(pageUnavailable),
        },
      },
    };
  } catch {
    return { status: "unavailable", data: null };
  }
}

// ---------------------------------------------------------------------------
// Section: Governance posture (extended)
// ---------------------------------------------------------------------------

async function runGovernancePosture(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  evidenceCounters: EvidenceCounters,
  opsCounters: OperationsCounters,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["governancePosture"]> {
  if (scope === "SINGLE_OCCUPANT") {
    return { status: "not_applicable", data: null };
  }

  /*
   * EIGHT INDEPENDENT PROBES, ONE ROUND TRIP DEEP.
   *
   * These were eight sequential `await`s, each in its own `try`, because
   * per-subsystem fault tolerance is the requirement: retention policy
   * conflicts living in an optional module must not take governance down with
   * them, and a missing destruction-review table must degrade rather than
   * fail. `try { await } catch` is the obvious way to express that, and it
   * also serialises everything — the request waited for eight round trips in
   * a row for eight facts that have nothing to do with each other.
   *
   * The tolerance is unchanged and so is its shape: each probe still fails
   * alone, and each still contributes to `anyOk` / `anyFailed` exactly as it
   * did — the three that used to mark the section DEGRADED still do, and the
   * five best-effort ones still stay silent. What changed is that they are
   * awaited together.
   *
   * The two destruction-review counts were previously in ONE try block, so a
   * failure of the first also zeroed the second. They are separate probes now,
   * which can only produce more truth, not less.
   */
  type Probe<T> = {
    run: () => Promise<T>;
    /** Whether a failure of this probe degrades the whole section. */
    degrades: boolean;
    fallback: T;
  };
  const probe = <T,>(run: () => Promise<T>, degrades: boolean, fallback: T): Probe<T> => ({
    run,
    degrades,
    fallback,
  });

  const probes = {
    activeLegalHoldsCount: probe(
      () => prisma.evidenceLegalHold.count({ where: { teamId, status: "ACTIVE", AND: holdInReach(reach) } }),
      true,
      0,
    ),
    activeCaseLegalHoldsCount: probe(
      // P12.3 canonical-only (scope='CASE').
      () =>
        prisma.evidenceLegalHold.count({
          where: { scope: "CASE", teamId, status: "ACTIVE", AND: holdInReach(reach) },
        }),
      false,
      0,
    ),
    // Both from the request snapshot: one GROUP BY status covers the pending
    // pair and the proposed subset, and Audit Readiness and Queue Congestion
    // read the same rows rather than counting them again.
    pendingDestructionReviewsCount: probe(
      async () => opsCounters.destructionReviews(DESTRUCTION_REVIEW_AWAITING_DECISION),
      true,
      0,
    ),
    retentionCandidatesCount: probe(
      async () => opsCounters.destructionReviews(DESTRUCTION_REVIEW_PROPOSED),
      true,
      0,
    ),
    activePoliciesCount: probe(
      () => readRetentionPosture([teamId], prisma).then((p) => p.activePolicyCount),
      true,
      0,
    ),
    policyConflictsCount: probe(
      async () => {
        const { countActivePolicyConflicts } = await import(
          "../governance-lifecycle/retention-engine.service.js"
        );
        return countActivePolicyConflicts(teamId);
      },
      false,
      0,
    ),
    // From the request snapshot. Audit Readiness ran the identical 500-row
    // scan for the identical figure; one scan now answers both, and the two
    // sections can no longer report different numbers for the same thing.
    blockedExportsCount: probe(async () => evidenceCounters.blockedExports, false, 0),
    recentLifecycleEventsCount: probe(
      () =>
        prisma.evidenceLifecycleEvent.count({
          where: {
            teamId,
            ...evidenceIdInReach(reach),
            createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
          },
        }),
      false,
      0,
    ),
  } as const;

  const keys = Object.keys(probes) as (keyof typeof probes)[];
  const settled = await Promise.allSettled(keys.map((k) => probes[k].run()));

  let anyOk = false;
  let anyFailed = false;
  const data = {} as Record<keyof typeof probes, number>;
  keys.forEach((k, i) => {
    const r = settled[i];
    if (r.status === "fulfilled") {
      data[k] = r.value;
      anyOk = true;
    } else {
      data[k] = probes[k].fallback;
      if (probes[k].degrades) anyFailed = true;
    }
  });

  return {
    status: !anyOk ? "unavailable" : anyFailed ? "degraded" : "ok",
    data: anyOk
      ? {
          activeLegalHoldsCount: data.activeLegalHoldsCount,
          activeCaseLegalHoldsCount: data.activeCaseLegalHoldsCount,
          retentionCandidatesCount: data.retentionCandidatesCount,
          pendingDestructionReviewsCount: data.pendingDestructionReviewsCount,
          activePoliciesCount: data.activePoliciesCount,
          policyConflictsCount: data.policyConflictsCount,
          blockedExportsCount: data.blockedExportsCount,
          recentLifecycleEventsCount: data.recentLifecycleEventsCount,
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Section: Organizational intelligence
// ---------------------------------------------------------------------------

async function runOrganizationalIntelligence(
  teamId: string,
  pop: WorkspacePopulation,
  evidenceCounters: EvidenceCounters,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["organizationalIntelligence"]> {
  try {
    // Only the 7d cutoff is still computed here; the 24h one moved to the
    // request snapshot along with the counts that used it.
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    /*
     * The two "evidence created in the last N" figures come from the request
     * snapshot. They were counted here AND in queue telemetry, each against
     * its own `new Date()` — so two sections of one page could measure "the
     * last 24 hours" from instants milliseconds apart and disagree.
     */
    const evidenceCreatedLast24h = evidenceCounters.createdSince["24h"];
    const evidenceCreatedLast7d = evidenceCounters.createdSince["7d"];

    const [
      evidenceFinalizedLast7d,
      reportsGeneratedLast7d,
      packagesGeneratedLast7d,
      activityLast7d,
    ] = await Promise.all([
      prisma.evidence.count({
        where: {
          AND: [pop.activeEvidence],
          status: { in: ["SIGNED", "REPORTED"] },
          updatedAt: { gte: since7d },
        },
      }),
      prisma.report.count({
        where: {
          evidence: { teamId, AND: [reach.evidence] },
          generatedAtUtc: { gte: since7d },
        },
      }),
      prisma.verificationPackage.count({
        where: primaryPublishedPackageWhere({
          evidence: { teamId, AND: [reach.evidence] },
          generatedAtUtc: { gte: since7d },
        }),
      }),
      prisma.teamActivity
        .count({ where: { teamId, createdAt: { gte: since7d } } })
        .catch(() => 0),
    ]);

    return {
      status: "ok",
      data: {
        evidenceCreatedLast24h,
        evidenceCreatedLast7d,
        evidenceFinalizedLast7d,
        reportsGeneratedLast7d,
        packagesGeneratedLast7d,
        activityLast7d,
      },
    };
  } catch {
    return { status: "unavailable", data: null };
  }
}

// ---------------------------------------------------------------------------
// Section: Operational timeline (union of real events)
// ---------------------------------------------------------------------------

/**
 * Read one settled source, re-throwing its failure INSIDE the caller's try.
 *
 * The point of settling first is to start every query at once; the point of
 * re-throwing here is that each timeline source keeps handling its own
 * failure exactly where it did before.
 */
function settledRows<T>(r: PromiseSettledResult<T>): T {
  if (r.status === "rejected") throw r.reason;
  return r.value;
}

async function runTimeline(
  teamId: string,
  pop: WorkspacePopulation,
  opsCounters: OperationsCounters,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["timeline"]> {
  const items: TimelineEvent[] = [];
  let anyOk = false;
  let anyFailed = false;
  const since14d = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  /*
   * SEVEN SOURCES, ONE BARRIER.
   *
   * The timeline is a union of seven independent reads, each previously
   * awaited inside its own try/catch so that one unavailable source
   * degrades the section instead of emptying it. That per-source tolerance
   * is the requirement and is unchanged — but `try { await } catch` also
   * serialised them, so the section paid seven round trips end to end for
   * seven queries that never look at each other.
   *
   * They are started together and settled once. Every block below still
   * catches its own failure, still sets `anyOk` / `anyFailed` the same way,
   * and still pushes in the same order.
   */
  const sources = await Promise.allSettled([
    prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        status: { in: ["SIGNED", "REPORTED"] },
        updatedAt: { gte: since14d },
      },
      orderBy: { updatedAt: "desc" },
      take: 10,
      // Phase HOME-PROOF — pull filename fallbacks so the activity
      // label never collapses to "Evidence signed — Untitled ×5". The
      // VM groups by `${kind}:${label}`, so distinct titles produce
      // distinct rows.
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        status: true,
        updatedAt: true,
      },
    }),
    prisma.report.findMany({
      where: {
        evidence: { teamId, AND: [reach.evidence] },
        generatedAtUtc: { gte: since14d },
      },
      orderBy: { generatedAtUtc: "desc" },
      take: 10,
      select: {
        id: true,
        evidenceId: true,
        version: true,
        generatedAtUtc: true,
        // Phase HOME-PROOF — entity title (with filename fallback) for
        // a rich activity label ("Report v2 generated — Water damage
        // record"), so distinct reports never collapse into an
        // anonymous "×N" row.
        evidence: {
          select: { title: true, displayFileName: true, originalFileName: true },
        },
      },
    }),
    prisma.verificationPackage.findMany({
      where: primaryPublishedPackageWhere({
        evidence: { teamId, AND: [reach.evidence] },
        generatedAtUtc: { gte: since14d },
      }),
      orderBy: { generatedAtUtc: "desc" },
      take: 10,
      select: {
        id: true,
        evidenceId: true,
        version: true,
        generatedAtUtc: true,
        evidence: {
          select: { title: true, displayFileName: true, originalFileName: true },
        },
      },
    }).then((rows) => rows.map(asPublishedPackage)),
    prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        verificationDisclosureChangedAtUtc: { gte: since14d },
      },
      orderBy: { verificationDisclosureChangedAtUtc: "desc" },
      take: 10,
      select: {
        id: true,
        title: true,
        verificationDisclosureMode: true,
        verificationDisclosureChangedAtUtc: true,
      },
    }),
    prisma.evidenceLifecycleEvent.findMany({
      where: { teamId, ...evidenceIdInReach(reach), createdAt: { gte: since14d } },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: {
        id: true,
        eventType: true,
        summary: true,
        toState: true,
        evidenceId: true,
        createdAt: true,
      },
    }),
    // From the request snapshot — the reconstructed timeline reads the same
    // list, and both used to fetch it against a clock of their own.
    Promise.resolve(opsCounters.recentEscalations),
    prisma.operationalIncident.findMany({
      where: {
        ...workspaceIncidentWhereWith(teamId, incidentInReach(reach)),
        firstSeenAtUtc: { gte: since14d },
      },
      orderBy: { firstSeenAtUtc: "desc" },
      take: 10,
      select: {
        id: true,
        title: true,
        category: true,
        severity: true,
        runbookSlug: true,
        firstSeenAtUtc: true,
      },
    }),
  ]);


  // Evidence finalized (status changed to SIGNED/REPORTED — proxied by updatedAt)
  try {
    const rows = settledRows(sources[0]);
    anyOk = true;
    for (const r of rows) {
      const entityName =
        evidenceRecordName(r) ?? `record ${r.id.slice(0, 8)}`;
      items.push({
        id: `evidence_finalized:${r.id}:${r.updatedAt.getTime()}`,
        kind: "evidence_finalized",
        occurredAt: r.updatedAt.toISOString(),
        label: `Evidence ${r.status.toLowerCase()} — ${entityName}`,
        subtitle: null,
        href: `/evidence/${r.id}`,
        severity: "info",
      });
    }
  } catch {
    anyFailed = true;
  }

  // Reports generated
  try {
    const rows = settledRows(sources[1]);
    anyOk = true;
    for (const r of rows) {
      const name =
        (r.evidence?.title?.trim() && !/^digital evidence record$/i.test(r.evidence.title.trim())
          ? r.evidence.title.trim()
          : null) ??
        r.evidence?.displayFileName?.trim() ??
        r.evidence?.originalFileName?.trim() ??
        null;
      items.push({
        id: `report:${r.id}`,
        kind: "report_generated",
        occurredAt: r.generatedAtUtc.toISOString(),
        label: name
          ? `Report v${r.version} generated — ${name}`
          : `Report v${r.version} generated — record ${r.evidenceId.slice(0, 8)}`,
        subtitle: null,
        href: `/evidence/${r.evidenceId}`,
        severity: "info",
      });
    }
  } catch {
    anyFailed = true;
  }

  // Verification packages
  try {
    const rows = settledRows(sources[2]);
    anyOk = true;
    for (const r of rows) {
      const name =
        (r.evidence?.title?.trim() && !/^digital evidence record$/i.test(r.evidence.title.trim())
          ? r.evidence.title.trim()
          : null) ??
        r.evidence?.displayFileName?.trim() ??
        r.evidence?.originalFileName?.trim() ??
        null;
      items.push({
        id: `package:${r.id}`,
        kind: "package_generated",
        occurredAt: r.generatedAtUtc.toISOString(),
        label: name
          ? `Package v${r.version} generated — ${name}`
          : `Package v${r.version} generated — record ${r.evidenceId.slice(0, 8)}`,
        subtitle: null,
        href: `/evidence/${r.evidenceId}`,
        severity: "info",
      });
    }
  } catch {
    anyFailed = true;
  }

  // (2026-10-18) A verification page's disclosure changed. The disclosure
  // authority persists verificationDisclosureChangedAtUtc (and a
  // VERIFICATION_DISCLOSURE_CHANGED custody event); read-only projection.
  try {
    const rows = settledRows(sources[3]);
    anyOk = true;
    for (const r of rows) {
      if (!r.verificationDisclosureChangedAtUtc) continue;
      const what = r.verificationDisclosureMode === "CONTENT_PREVIEW" ? "shows a content preview" : "shows verification only";
      items.push({
        id: `verify-disclosure:${r.id}:${r.verificationDisclosureChangedAtUtc.getTime()}`,
        kind: "verification_disclosure_changed",
        occurredAt: r.verificationDisclosureChangedAtUtc.toISOString(),
        label: r.title
          ? `Verification page ${what} — ${r.title}`
          : `Verification page ${what}`,
        subtitle: null,
        href: `/evidence/${r.id}`,
        severity: "info",
      });
    }
  } catch {
    anyFailed = true;
  }

  // Lifecycle events
  try {
    const rows = settledRows(sources[4]);
    anyOk = true;
    for (const r of rows) {
      const isHold = r.eventType.startsWith("hold_");
      const isDestruction = r.eventType.includes("destruction");
      items.push({
        id: `lifecycle:${r.id}`,
        kind: isHold
          ? r.eventType === "hold_placed"
            ? "hold_placed"
            : "hold_released"
          : isDestruction
            ? "destruction_review"
            : "lifecycle_transition",
        occurredAt: r.createdAt.toISOString(),
        label: r.summary.slice(0, 140),
        subtitle: `→ ${r.toState}`,
        href: `/evidence/${r.evidenceId}`,
        severity: isHold || isDestruction ? "warning" : "info",
      });
    }
  } catch {
    /* lifecycle events optional */
  }

  // Escalations
  try {
    const rows = settledRows(sources[5]);
    anyOk = true;
    for (const r of rows) {
      items.push({
        id: `escalation_event:${r.id}`,
        kind: "escalation_opened",
        occurredAt: r.createdAt.toISOString(),
        label: `Escalation opened — ${humanize(String(r.reason))}`,
        subtitle: `Workflow ${r.workflowId.slice(0, 8)}`,
        href: "/reviewer-ops/escalations",
        severity: (r.severity === "CRITICAL"
          ? "critical"
          : r.severity === "HIGH"
            ? "high"
            : "warning") as SeverityTone,
      });
    }
  } catch {
    /* best-effort */
  }

  // Incidents
  try {
    const rows = settledRows(sources[6]);
    anyOk = true;
    for (const r of rows) {
      items.push({
        id: `incident_event:${r.id}`,
        kind: "incident_opened",
        occurredAt: r.firstSeenAtUtc.toISOString(),
        label: `Incident opened — ${r.title}`,
        subtitle: r.category,
        // PRO-N1C-02 (WS-ENT) — /ops/* redirects to platform-staff pages that
        // refuse every tenant; the workspace incident is acted on in Operations.
        href: `/operations?incident=${encodeURIComponent(r.id)}`,
        severity: (r.severity === "CRITICAL"
          ? "critical"
          : r.severity === "HIGH"
            ? "high"
            : "warning") as SeverityTone,
      });
    }
  } catch {
    anyFailed = true;
  }

  // Sort + cap
  items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  return {
    status: !anyOk ? "unavailable" : anyFailed ? "degraded" : "ok",
    items: items.slice(0, TIMELINE_LIMIT),
  };
}

// ---------------------------------------------------------------------------
// Section: Audit readiness
// ---------------------------------------------------------------------------

async function runAuditReadiness(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  reviewCounters: ReviewQueueCounters,
  evidenceCounters: EvidenceCounters,
  opsCounters: OperationsCounters,
): Promise<CommandCenterEnvelope["sections"]["auditReadiness"]> {
  try {
    const unsignedAgeCutoff = new Date(
      Date.now() - UNSIGNED_EVIDENCE_AGE_DAYS * 24 * 60 * 60 * 1000,
    );

    /*
     * FIVE COUNTS, ONE BARRIER.
     *
     * Each counter was awaited and then pushed, so the section paid five round
     * trips in a row to build a list whose entries never look at each other.
     * Sequential `await` was just how the list reads on the page.
     *
     * Two of the five are gone entirely: "signed evidence without report"
     * already exists in the request's evidence snapshot, and blocked exports
     * came from a 500-row scan this engine and Governance Posture were each
     * running separately.
     *
     * ORDER IS PRESERVED. These render in the order they are pushed, so the
     * results are placed back in the original sequence rather than in
     * completion order.
     */
    const shared = scope === "SHARED";
    /*
     * Only ONE of these five counters still needs the database. Failed
     * packages, pending destruction reviews and open escalations all come from
     * the request's operations snapshot, where Pipeline Detail, Governance
     * Posture and Queue Congestion were each asking the same questions.
     */
    const failedPackages = opsCounters.openIncidents(["PACKAGE"]);
    const pendingGovReviews = shared
      ? opsCounters.destructionReviews(DESTRUCTION_REVIEW_AWAITING_DECISION)
      : 0;
    const unresolvedEscalations = shared ? opsCounters.escalations(["OPEN"]) : 0;
    const unsignedOld = await prisma.evidence.count({
      where: {
        AND: [pop.workingEvidence],
        status: { in: ["CREATED", "UPLOADING", "UPLOADED"] },
        createdAt: { lt: unsignedAgeCutoff },
      },
    });

    const missingReports = evidenceCounters.signedWithoutReport;
    const blockedExportsCount = evidenceCounters.blockedExports;

    const counters: AuditReadinessCounter[] = [
      {
        key: "unsigned_evidence_old",
        label: "Unsigned evidence > 7 days",
        value: unsignedOld,
        severity: unsignedOld > 0 ? "warning" : "info",
      },
      {
        key: "missing_reports",
        label: "Signed evidence without report",
        value: missingReports,
        severity: missingReports > 0 ? "warning" : "info",
      },
      {
        key: "failed_packages",
        label: "Failed package generations",
        value: failedPackages,
        severity: failedPackages > 0 ? "high" : "info",
      },
    ];

    if (shared) {
      const pendingReviewerSignoff = reviewCounters.inStatus([
        "IN_REVIEW",
        "NEEDS_INFO",
      ]);
      counters.push(
        {
          key: "pending_governance_reviews",
          label: "Pending destruction reviews",
          value: pendingGovReviews,
          severity: pendingGovReviews > 0 ? "warning" : "info",
        },
        {
          key: "unresolved_escalations",
          label: "Unresolved reviewer escalations",
          value: unresolvedEscalations,
          severity: unresolvedEscalations > 0 ? "high" : "info",
        },
        {
          // From the request snapshot; the same two statuses, exactly counted.
          key: "evidence_pending_reviewer_signoff",
          label: "Evidence pending reviewer signoff",
          value: pendingReviewerSignoff,
          severity: pendingReviewerSignoff > 0 ? "warning" : "info",
        },
      );
    }

    counters.push({
      key: "blocked_exports",
      label: "Exports blocked by governance",
      value: blockedExportsCount,
      severity: blockedExportsCount > 0 ? "high" : "info",
    });

    return { status: "ok", counters };
  } catch {
    return { status: "unavailable", counters: [] };
  }
}

// ---------------------------------------------------------------------------
// Smaller legacy/auxiliary sections (preserved)
// ---------------------------------------------------------------------------

async function runRecentEvidence(
  teamId: string,
  pop: WorkspacePopulation,
): Promise<CommandCenterEnvelope["sections"]["recentEvidence"]> {
  try {
    const items = await prisma.evidence.findMany({
      where: { AND: [pop.workingEvidence] },
      orderBy: { createdAt: "desc" },
      take: RECENT_EVIDENCE_LIMIT,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        status: true,
        verificationStatus: true,
        createdAt: true,
        caseLinks: {
          orderBy: { linkedAtUtc: "asc" },
          select: { caseId: true },
          take: 1,
        },
      },
    });
    return {
      status: "ok",
      items: items.map((e) => ({
        id: e.id,
        title: evidenceRecordName(e) ?? "Untitled evidence",
        status: e.status,
        verificationStatus: e.verificationStatus ?? null,
        createdAt: e.createdAt.toISOString(),
        caseId: e.caseLinks[0]?.caseId ?? null,
      })),
    };
  } catch {
    return { status: "unavailable", items: [] };
  }
}

async function runIncidents(
  teamId: string,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["incidents"]> {
  // WORKSPACE-SCOPE CONVERGENCE (§7.3) — DEMOTED from generator to consumer.
  //
  // This line used to be `generateIncidentsForWorkspace({ teamId })`: opening
  // Home ran the full multi-source discovery sweep inline, and it was the ONLY
  // thing that ever ran it. The consequences were all silent — a workspace
  // nobody opened was never scanned and rendered "clear" because nothing had
  // looked; two people opening Home at once ran two unbounded discoveries over
  // the same workspace; and a discovery that failed halfway left a partial set
  // of conditions with no record that it had failed.
  //
  // Discovery is now a SCHEDULED run under a durable per-workspace lock
  // (`jobs/workspace-operations-reconciliation.job.ts`). What remains here is
  // an ENSURE: if the picture has never been built or has gone stale, ask for
  // one and return what is currently known. It does not run discovery inline
  // and it does not wait — a GET that performs an unbounded scan before
  // answering is the shape this phase exists to remove.
  //
  // `.catch` is retained deliberately: Home must render even when Operations
  // discovery cannot be scheduled at all. What changed is that the failure is
  // now durable on a run row instead of vanishing into this empty handler.
  /*
   * NOTHING IS GENERATED HERE ANY MORE. THIS IS A READ.
   *
   * Four generators used to run, sequentially, on every Home navigation:
   *
   *   ensureWorkspaceOperationsFresh  a full discovery sweep, INLINE and
   *                                   awaited whenever the picture was stale
   *   correlateWorkspaceIncidents     wrote correlations
   *   generateWorkflowsForWorkspace   wrote workflows and workflow events
   *   detectCausalityForWorkspace     wrote causality chains and links
   *
   * Measured on the local fixture, one command-center GET for an ordinary
   * organization workspace executed 272 SQL statements and 36 WRITES — 15
   * UPDATEs to operational_workflows and 15 INSERTs to
   * operational_workflow_events among them, on a request whose entire job is
   * to answer "what does this workspace look like right now". Opening a page
   * rebuilt the world; opening it twice rebuilt it twice.
   *
   * That is invisible on a local database and it is the whole problem on a
   * managed one. Round trips do not get cheaper with distance: at a 2ms
   * database RTT those statements are about half a second of pure waiting, at
   * 5ms well over a second, and command-center is the slowest request on Home
   * and the one its render barrier waits for.
   *
   * WHERE THE WORK WENT. Not away — into the sweep that already exists for
   * exactly this. `reconcileWorkspaceOperations` runs on a schedule, holds a
   * durable per-workspace lock, records its outcome on a run row, and is the
   * authority a previous phase built when it moved discovery off this same
   * read path. The three dashboard generators had NO other caller: Home was
   * their scheduler. They are now part of that sweep's body, so they run for
   * every workspace on a timer instead of for whichever workspace happens to
   * have someone looking at it.
   *
   * `ensureWorkspaceOperationsFresh` is simply gone from here. Its return value
   * was discarded on the line it was called — Home never read the run, the
   * refreshing flag or the blocked reason — so the call was a side effect and
   * nothing else. The Operations surface still calls it, which is the surface
   * that renders freshness and can honestly say "refreshing".
   *
   * WHAT HOME SHOWS NOW. Exactly what is in the projections, which is what it
   * showed before for every workspace the sweep had already covered. A
   * workspace the sweep has not reached yet shows what has been discovered so
   * far rather than a picture built on demand — and the sections below already
   * render an empty list as an empty list. Nothing is fabricated and no
   * condition is dropped.
   */

  let correlations: CommandCenterCorrelationItem[] = [];
  try {
    correlations = await listWorkspaceCorrelations({ teamId, limit: 12 });
  } catch {
    correlations = [];
  }

  let workflows: CommandCenterWorkflowItem[] = [];
  try {
    // Projection rows name their record; a closed record's row is closed too.
    workflows = ((await listWorkspaceWorkflows({ teamId, limit: 24 })) as CommandCenterWorkflowItem[]).filter(
      (w) =>
        !(w.evidenceId && reach.hidden.evidenceIds.includes(w.evidenceId)) &&
        !(w.caseId && reach.hidden.caseIds.includes(w.caseId)),
    );
  } catch {
    workflows = [];
  }

  let causalityChains: CommandCenterCausalityChainItem[] = [];
  try {
    // The reach filter lives in the reader itself (PRO-P1-01), one rule for
    // the dashboard and the Operations route.
    causalityChains = await listWorkspaceCausalityChains({
      teamId,
      limit: 12,
      hidden: reach.hidden,
    });
  } catch {
    causalityChains = [];
  }

  try {
    const incidents = await prisma.operationalIncident.findMany({
      where: {
        ...workspaceIncidentWhereWith(teamId, incidentInReach(reach)),
        status: { in: ["OPEN", "ACKNOWLEDGED"] },
      },
      orderBy: [{ severity: "desc" }, { lastSeenAtUtc: "desc" }],
      take: INCIDENTS_LIMIT,
      select: {
        id: true,
        category: true,
        severity: true,
        status: true,
        title: true,
        safeSummary: true,
        runbookSlug: true,
        occurrenceCount: true,
        lastSeenAtUtc: true,
        assignedOperatorUserId: true,
        assignedAtUtc: true,
        acknowledgedByUserId: true,
        acknowledgedAtUtc: true,
      },
    });
    return {
      status: "ok",
      items: incidents.map((i) => ({
        id: i.id,
        category: String(i.category),
        severity: String(i.severity),
        status: String(i.status),
        title: i.title,
        safeSummary: i.safeSummary,
        runbookSlug: i.runbookSlug ?? null,
        occurrenceCount: i.occurrenceCount,
        lastSeenAtUtc: i.lastSeenAtUtc.toISOString(),
        assignedOperatorUserId: i.assignedOperatorUserId ?? null,
        assignedAtUtc: i.assignedAtUtc?.toISOString() ?? null,
        acknowledgedByUserId: i.acknowledgedByUserId ?? null,
        acknowledgedAtUtc: i.acknowledgedAtUtc?.toISOString() ?? null,
      })),
      correlations,
      workflows,
      causalityChains,
    };
  } catch {
    return {
      status: "unavailable",
      items: [],
      correlations,
      workflows,
      causalityChains,
    };
  }
}

async function runLegacyPipelineSummary(
  teamId: string,
  pop: WorkspacePopulation,
): Promise<CommandCenterEnvelope["sections"]["pipeline"]> {
  try {
    const grouped = await prisma.evidence.groupBy({
      by: ["status"],
      where: { AND: [pop.workingEvidence] },
      _count: { _all: true },
    });
    const data = { reported: 0, signed: 0, uploaded: 0, uploading: 0, created: 0 };
    for (const row of grouped) {
      switch (row.status) {
        case "REPORTED":
          data.reported = row._count._all;
          break;
        case "SIGNED":
          data.signed = row._count._all;
          break;
        case "UPLOADED":
          data.uploaded = row._count._all;
          break;
        case "UPLOADING":
          data.uploading = row._count._all;
          break;
        case "CREATED":
          data.created = row._count._all;
          break;
      }
    }
    return { status: "ok", data };
  } catch {
    return { status: "unavailable", data: null };
  }
}

async function runLegacyReviewerWorkload(
  teamId: string,
  scope: WorkspaceScope,
  counters: ReviewQueueCounters,
): Promise<CommandCenterEnvelope["sections"]["reviewerWorkload"]> {
  if (scope === "SINGLE_OCCUPANT") return { status: "not_applicable", data: null };
  try {
    // Read from the request snapshot. Four of these five were already being
    // counted by the orchestration engine above, against a different `now`.
    const queuedCount = counters.inStatus(["QUEUED"]);
    const assignedCount = counters.inStatus(["ASSIGNED"]);
    const inReviewCount = counters.inStatus(["IN_REVIEW"]);
    const overdueCount = counters.overdue;
    const openEscalationsCount = counters.openEscalations;
    void teamId;
    return {
      status: "ok",
      data: {
        queuedCount,
        assignedCount,
        inReviewCount,
        overdueCount,
        ...(counters.slaCountsCapped ? { slaCountsCapped: true as const } : {}),
        openEscalationsCount,
      },
    };
  } catch {
    return { status: "unavailable", data: null };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function humanize(s: string): string {
  return s
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Public entrypoint
// ---------------------------------------------------------------------------

export async function buildCommandCenter(input: {
  teamId: string;
  role: string;
  /** The viewer. Names, ids and counts are scoped to what they may open. */
  userId: string;
  /** Holds `audit.read`: the security sections are built only for them. */
  canReadSecurity: boolean;
}): Promise<CommandCenterEnvelope> {
  const reach = await viewerReachInWorkspace(input.teamId, input.userId);
  const { scope, memberCount, population: pop } =
    await detectWorkspaceScope(input.teamId, reach);

  /*
   * THE REVIEW-QUEUE COUNTERS, LOADED ONCE.
   *
   * Five of the engines below each issued their own COUNT(*) against
   * `evidence_review_workflows` — thirteen in total for one page, and
   * `{ status: "QUEUED" }` four times over. They read a request-scoped
   * snapshot instead, built by two queries: one GROUP BY status, one
   * conditional aggregate for the time-windowed figures.
   *
   * Loaded HERE rather than inside the barrier because it is an input to the
   * engines, not one of them. It costs one sequential step and removes eleven
   * round trips; `detectWorkspaceScope` above already establishes the same
   * shape of dependency.
   */
  /*
   * COMMERCIAL CLOSURE (2026-09-08) — the output-entitled narrowing for the
   * two artifact backlogs, resolved ONCE beside the counters that consume it.
   * `null` on a plan that includes reports, which is the common case and adds
   * nothing to the query.
   */
  const outputEntitledWhere = await outputEntitledEvidenceWhere({
    teamId: input.teamId,
  });

  const [counters, evidenceCounters, opsCounters] = await Promise.all([
    loadReviewQueueCounters(input.teamId, reviewQueueWindow(), reach),
    loadEvidenceCounters(pop.workingEvidence as never, new Date(), outputEntitledWhere),
    loadOperationsCounters(input.teamId, reach),
  ]);

  /*
   * TWENTY-FOUR ENGINES, ONE BARRIER.
   *
   * These were THREE consecutive `await Promise.all(...)` statements — twelve
   * engines, then five, then seven — so the endpoint paid three round-trip
   * barriers back to back and each batch waited for the slowest member of the
   * one before it.
   *
   * Nothing made them three. Every engine below takes its arguments from
   * `input`, from `scope` and from `pop`, all of which are resolved by
   * `detectWorkspaceScope` above; not one of them reads a result produced by
   * an earlier batch. The grouping was how the file grew — Phase 32.8C added a
   * batch, then Phase 32.8C++ added another — rather than a dependency anyone
   * had to honour.
   *
   * It is the single slowest read on Home. Measured on the local fixture in an
   * organization workspace, `/v1/dashboard/command-center` took 406ms while
   * every other Home read had settled by 925ms and the page's own barrier ran
   * to 1173ms: a quarter of Home's data phase was this one endpoint finishing
   * after everything else.
   *
   * The two things that DO depend on these outputs — the predictive risk
   * forecast and Org Intelligence V2 — still run afterwards, unchanged. Same
   * calls, same arguments, same results; only the waiting is gone.
   */
  const [
    pressure,
    caseOps,
    reviewerOrch,
    pipelineDetail,
    governance,
    organizational,
    timeline,
    auditReadiness,
    recentEvidence,
    incidents,
    legacyPipeline,
    legacyReviewer,
    investigation,
    queueCongestionResult,
    integrityResult,
    securityResult,
    workloadEngineResult,
    relationshipResult,
    crossCaseV2Result,
    reconstructedTimelineResult,
    deepIntegrityResult,
    securityClassifierResult,
    queueWorkerTelemetryResult,
    coordinationResult,
  ] = await Promise.all([
    runOperationalPressure(input.teamId, scope, input.role, reach),
    runCaseOperations(input.teamId, scope, pop, reach),
    runReviewerOrchestration(input.teamId, scope, counters, reach),
    runPipelineDetail(input.teamId, pop, opsCounters, evidenceCounters, reach),
    runGovernancePosture(input.teamId, scope, pop, evidenceCounters, opsCounters, reach),
    runOrganizationalIntelligence(input.teamId, pop, evidenceCounters, reach),
    runTimeline(input.teamId, pop, opsCounters, reach),
    runAuditReadiness(input.teamId, scope, pop, counters, evidenceCounters, opsCounters),
    runRecentEvidence(input.teamId, pop),
    runIncidents(input.teamId, reach),
    runLegacyPipelineSummary(input.teamId, pop),
    runLegacyReviewerWorkload(input.teamId, scope, counters),

    // Phase 32.8C intelligence engines (partial-failure tolerant).
    runInvestigationIntelligence(input.teamId, scope, pop, reach),
    runQueueCongestion(input.teamId, scope, pop, counters, evidenceCounters, opsCounters, reach),
    runCustodyIntegrityAnomalies(input.teamId, pop),
    input.canReadSecurity ? runAccessSecurityAnomalies(input.teamId) : securityWithheld(),
    runWorkloadEngine(input.teamId, scope, reach),

    // Phase 32.8C++ deep operations intelligence (partial-failure tolerant).
    runRelationshipIntelligence(input.teamId, pop, reach),
    runCrossCaseIntelligenceV2(input.teamId, scope, pop, reach),
    runReconstructedTimeline(input.teamId, opsCounters, reach, input.canReadSecurity),
    runDeepIntegrityWatch(input.teamId, pop, reach),
    input.canReadSecurity ? runAccessSecurityClassifier(input.teamId) : securityClassifierWithheld(),
    runQueueWorkerTelemetry(input.teamId, scope, pop, counters, evidenceCounters, reach),
    runCoordinationSignals(input.teamId, scope, reach),
  ]);

  // Predictive risk forecast is computed from the engine outputs above
  // (no extra DB round-trip). Deterministic heuristics only — no ML.
  const predictiveRiskResult = runPredictiveRisk({
    reviewer: reviewerOrch,
    governance,
    pipeline: pipelineDetail,
    audit: auditReadiness,
  });

  // Org Intelligence V2 — derived from pressure + workload (no extra
  // round-trip beyond a 30d evidence count).
  const orgIntelligenceV2Result = await runOrgIntelligenceV2(
    input.teamId,
    pressure,
    {
      meta: workloadEngineResult.meta,
      health: workloadEngineResult.health,
      reviewers: workloadEngineResult.reviewers,
      saturationScore: workloadEngineResult.saturationScore,
      bottlenecks: workloadEngineResult.bottlenecks,
    }, pop,
    evidenceCounters,
  );

  // Phase 32.8C FINAL-3 — reviewer capacity / operational graph /
  // organizational health. Each runs lazy-generate then read; failures
  // are wrapped inside the helper so they never block the envelope.
  const [
    reviewerCapacityResult,
    operationalGraphResult,
    orgHealthResult,
  ] = await Promise.all([
    runReviewerCapacityBoard(
      input.teamId,
      scope,
      await hiddenWorkflowIdsInWorkspace(input.teamId, input.userId),
    ),
    runOperationalGraphSection(input.teamId, reach),
    runOrganizationalHealthSection(input.teamId, reach),
  ]);

  // Phase 32.8C FINAL-3 — capability matrix (deterministic; never
  // weakens auth — used by the frontend for ordering + labelling).
  const capabilityMatrix = resolveCapabilityMatrix({
    role: input.role,
    scope,
  });

  // Phase 32.8C+++++++ — operational health evaluators. Each runs
  // independently and never throws; failures degrade to a DEGRADED
  // state with `canonicalSourceHealthy` set so the frontend knows
  // the underlying subsystem is alive.
  const [telemetryHealth, reconcileHealth, securityRollupHealth] =
    await Promise.all([
      evaluateTelemetryHealth({ teamId: input.teamId }).catch(() => ({
        status: "DEGRADED" as const,
        severity: "warning" as const,
        reason:
          "Telemetry health evaluator could not complete on this cycle.",
        recoverable: true,
        lastSuccessfulRunAt: null,
        retrying: true,
        degradedSince: new Date().toISOString(),
        canonicalSourceHealthy: true,
      })),
      evaluateReconcileHealth({ teamId: input.teamId }).catch(() => ({
        status: "DEGRADED" as const,
        severity: "warning" as const,
        reason:
          "Reconcile health evaluator could not complete on this cycle.",
        recoverable: true,
        lastSuccessfulRunAt: null,
        retrying: true,
        degradedSince: new Date().toISOString(),
        canonicalSourceHealthy: true,
      })),
      // AUD-0030 — only for a viewer who may read security.
      input.canReadSecurity
        ? evaluateSecurityRollupHealth({ teamId: input.teamId }).catch(() => ({
            status: "DEGRADED" as const,
            severity: "warning" as const,
            reason:
              "Security rollup health evaluator could not complete on this cycle.",
            recoverable: true,
            lastSuccessfulRunAt: null,
            retrying: true,
            degradedSince: new Date().toISOString(),
            canonicalSourceHealthy: true,
          }))
        : Promise.resolve(null),
    ]);

  // Routing queue — top-N actionable items, severity ≥ warning.
  const routingQueueItems = pressure.items
    .filter(
      (i) =>
        i.severity === "critical" ||
        i.severity === "high" ||
        i.severity === "warning",
    )
    .slice(0, ROUTING_QUEUE_LIMIT);
  const routingQueue: CommandCenterEnvelope["sections"]["routingQueue"] = {
    meta: {
      status: pressure.status,
      warnings: [],
      unsupportedSignals: [],
      sourceSummary: [
        "EvidenceReviewWorkflow",
        "ReviewEscalation",
        "Evidence",
        "OperationalIncident",
      ],
    },
    items: routingQueueItems,
  };

  // Timeline intelligence — group + annotate the existing timeline.
  const annotatedTimeline = annotateTimelineEvents(timeline.items);
  const timelineIntelligence: CommandCenterEnvelope["sections"]["timelineIntelligence"] = {
    status: timeline.status,
    events: annotatedTimeline,
    groupings: buildTimelineGroupings(timeline.items),
  };

  // Top-level unsupported signals catalog — surfaced for operator
  // transparency. Frontend renders this in a collapsed section.
  const unsupportedSignals = buildUnsupportedSignalsCatalog([
    investigation.meta,
    queueCongestionResult.meta,
    integrityResult.meta,
    securityResult.meta,
    workloadEngineResult.meta,
    relationshipResult.meta,
    crossCaseV2Result.meta,
    reconstructedTimelineResult.meta,
    deepIntegrityResult.meta,
    securityClassifierResult.meta,
    queueWorkerTelemetryResult.meta,
    coordinationResult.meta,
    predictiveRiskResult.meta,
    orgIntelligenceV2Result.meta,
  ]);

  // Phase 37.98 — Projection-backed summary. Reads from
  // OrgHealthProjection (refreshed on read by buildProjectionSummary when
  // missing or stale; the `org-health-refresh` worker this comment used to
  // credit never had a producer and was retired — ET-Q-07, 2026-09-30).
  // Falls back to two bounded live counts when no projection exists.
  const projectionSummary = await buildProjectionSummary(input.teamId, pop, reach);

  // Compose summary from real sections (no fake metrics).
  const summary: CommandCenterEnvelope["sections"]["summary"] = {
    status: "ok",
    data: {
      evidenceActiveCount:
        (pipelineDetail.data?.evidence.uploaded ?? 0) +
        (pipelineDetail.data?.evidence.uploading ?? 0) +
        (pipelineDetail.data?.evidence.signed ?? 0) +
        (pipelineDetail.data?.evidence.reported ?? 0) +
        (pipelineDetail.data?.evidence.created ?? 0),
      evidenceRecentCount: organizational.data?.evidenceCreatedLast7d ?? 0,
      reportReadyCount: pipelineDetail.data?.reports.ready ?? 0,
      reviewerPendingCount: reviewerOrch.data?.queueDepth ?? 0,
      governanceAttentionCount:
        (governance.data?.activeLegalHoldsCount ?? 0) +
        (governance.data?.pendingDestructionReviewsCount ?? 0) +
        (governance.data?.blockedExportsCount ?? 0),
      openIncidentsCount: incidents.items.length,
      operationalPressureCount: pressure.items.length,
      auditReadinessFlags: auditReadiness.counters.filter(
        (c) => c.severity !== "info" && c.value > 0,
      ).length,
    },
  };

  return {
    generatedAt: new Date().toISOString(),
    workspace: { id: input.teamId, role: input.role, scope, memberCount },
    projectionSummary,
    sections: {
      summary,
      operationalPressure: pressure,
      attentionQueue: { status: pressure.status, items: pressure.items },
      caseOperations: caseOps,
      reviewerOrchestration: reviewerOrch,
      pipelineDetail,
      governancePosture: governance,
      organizationalIntelligence: organizational,
      timeline,
      auditReadiness,
      recentEvidence,
      pipeline: legacyPipeline,
      reviewerWorkload: legacyReviewer,
      incidents,
      investigationIntelligence: {
        meta: investigation.meta,
        items: investigation.items,
        crossCaseSignals: investigation.crossCaseSignals,
      },
      routingQueue,
      queueCongestion: {
        meta: queueCongestionResult.meta,
        items: queueCongestionResult.items,
      },
      custodyIntegrityAnomalies: {
        meta: integrityResult.meta,
        items: integrityResult.items,
      },
      accessSecurityAnomalies: {
        meta: securityResult.meta,
        items: securityResult.items,
      },
      workloadEngine: {
        meta: workloadEngineResult.meta,
        health: workloadEngineResult.health,
        reviewers: workloadEngineResult.reviewers,
        saturationScore: workloadEngineResult.saturationScore,
        bottlenecks: workloadEngineResult.bottlenecks,
      },
      timelineIntelligence,
      pipelineIntelligence: pipelineDetail,
      relationshipIntelligence: {
        meta: relationshipResult.meta,
        clusters: relationshipResult.clusters,
      },
      crossCaseIntelligenceV2: {
        meta: crossCaseV2Result.meta,
        signals: crossCaseV2Result.signals,
      },
      reconstructedTimeline: {
        meta: reconstructedTimelineResult.meta,
        events: reconstructedTimelineResult.events,
      },
      deepIntegrityWatch: {
        meta: deepIntegrityResult.meta,
        items: deepIntegrityResult.items,
      },
      accessSecurityClassifier: {
        meta: securityClassifierResult.meta,
        anomalies: securityClassifierResult.anomalies,
      },
      queueWorkerTelemetry: {
        meta: queueWorkerTelemetryResult.meta,
        data: queueWorkerTelemetryResult.data,
      },
      coordinationSignals: {
        meta: coordinationResult.meta,
        signals: coordinationResult.signals,
        backlog: coordinationResult.backlog,
      },
      predictiveRisk: {
        meta: predictiveRiskResult.meta,
        forecasts: predictiveRiskResult.forecasts,
      },
      organizationalIntelligenceV2: {
        meta: orgIntelligenceV2Result.meta,
        data: orgIntelligenceV2Result.data,
      },
      reviewerCapacity: reviewerCapacityResult,
      operationalGraph: operationalGraphResult,
      organizationalHealth: orgHealthResult,
    },
    capabilityMatrix,
    opsHealth: {
      telemetry: telemetryHealth,
      reconcile: reconcileHealth,
      securityRollup: securityRollupHealth,
    },
    unsupportedSignals,
  };
}

// ---------------------------------------------------------------------------
// Phase 32.8C FINAL-3 — Reviewer Capacity / Operational Graph /
// Organizational Health section helpers
// ---------------------------------------------------------------------------

async function runReviewerCapacityBoard(
  teamId: string,
  scope: WorkspaceScope,
  closedWorkflowIds: readonly string[],
): Promise<CommandCenterEnvelope["sections"]["reviewerCapacity"]> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "ReviewerCapacitySnapshot (Phase 32.8C FINAL-3 — bounded per-reviewer saturation)",
      "ReviewerRoutingRecommendation (Phase 32.8C FINAL-3 — REASSIGN suggestions)",
      "EvidenceReviewWorkflow (real source)",
    ],
  };
  if (scope === "SINGLE_OCCUPANT") {
    return {
      meta: { ...meta, status: "not_applicable" },
      reviewers: [],
      recommendations: [],
    };
  }
  /*
   * READ, NOT COMPUTE. Reviewer capacity is persisted by the scheduled sweep
   * along with the rest of the derived intelligence; this section reads the
   * latest projection. It used to compute-then-read on every Home
   * navigation, which is a write on a GET wherever the workspace has
   * reviewers to persist capacity for.
   */
  let reviewers: CommandCenterEnvelope["sections"]["reviewerCapacity"]["reviewers"] = [];
  let recommendations: CommandCenterEnvelope["sections"]["reviewerCapacity"]["recommendations"] =
    [];
  try {
    reviewers = await listReviewerCapacity({ teamId, limit: 20, closedWorkflowIds });
  } catch {
    /* degrade */
  }
  try {
    recommendations = await listReviewerRoutingRecommendations({
      teamId,
      limit: 12,
      closedWorkflowIds,
    });
  } catch {
    /* degrade */
  }
  return { meta, reviewers, recommendations };
}

async function runOperationalGraphSection(
  teamId: string,
  /** PRO-N1-08 — the reader's reach; root causes and counts are narrowed by it. */
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["operationalGraph"]> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "OperationalGraphNode / OperationalGraphEdge (Phase 32.8C FINAL-3 — derived projection)",
      "OperationalIncident / OperationalWorkflow / OperationalCorrelation (real sources)",
    ],
  };
  /*
   * "LAZY GENERATE" NOW MEANS IT.
   *
   * This line said lazy and generated unconditionally, so the operational
   * graph was re-projected on EVERY read of the command centre — which is
   * every load of Home.
   *
   * That projection is not cheap and it is not a read.
   * `projectOperationalGraphForWorkspace` upserts one row per node and one per
   * edge, each awaited in turn, so it is a sequential write fan-out on a path
   * whose own file header states "READ ONLY. No prisma.*.create / update /
   * delete / upsert."
   *
   * Measured against the local fixture, one GET of
   * /v1/dashboard/command-center: 320 SQL statements and 822ms of cumulative
   * database time, of which 83 statements were writes — 34 INSERTs into
   * operational_graph_nodes, plus the workflow rows the same projection
   * touches. Repeating the request produced the same 320 and the same 83, so
   * this was the steady-state cost of opening Home, not a first-run cost.
   *
   * On a database on the same machine that compresses to ~300ms of wall clock
   * and looks survivable. It is not what a deployed instance sees: 320
   * statements against a managed Postgres, through a pool whose default
   * ceiling is ten connections, is roughly thirty serialised waves of network
   * round trips before any of the writes' commit costs. That is the shape of
   * a page that takes seconds rather than milliseconds, and no amount of
   * client-side parallelism can help with it.
   *
   * The fix is the pattern this file already chose for exactly this problem
   * one projection further down — refresh on a stale read, with the same
   * PROJECTION_FRESH_THRESHOLD_SEC bound and for the same stated reasons:
   * freshness only matters when somebody is looking, and a per-tenant
   * scheduler would project graphs for tenants nobody has opened in months.
   * A window of that length also means concurrent loads converge on one
   * projection instead of each doing the whole fan-out.
   *
   * Nothing about the RESPONSE changes: the summary below is read after this,
   * from the same rows, exactly as before. What changes is that a second Home
   * load inside the window reads the projection instead of rebuilding it.
   */
  let graphFreshAtUtc: Date | null = null;
  try {
    const newest = await prisma.operationalGraphNode.findFirst({
      where: { teamId },
      select: { updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    graphFreshAtUtc = newest?.updatedAt ?? null;
  } catch {
    // A failed freshness probe must not skip the projection — an unknown age
    // is treated as stale, which is the safe direction.
    graphFreshAtUtc = null;
  }

  const graphStale =
    graphFreshAtUtc === null ||
    Date.now() - graphFreshAtUtc.getTime() >
      PROJECTION_FRESH_THRESHOLD_SEC * 1000;

  if (graphStale) {
    /*
     * READ, NOT PROJECT — see the reviewer-capacity note above. The graph is
     * projected by the sweep; this section reads it.
     */
  }
  let data: CommandCenterEnvelope["sections"]["operationalGraph"]["data"] = {
    nodeCountsByType: [],
    edgeCountsByType: [],
    topRootCauses: [],
    blastRadius: {
      impactedEvidenceCount: 0,
      impactedCaseCount: 0,
      impactedReviewerCount: 0,
    },
  };
  try {
    data = await getOperationalGraphSummary({ teamId, hidden: reach.hidden });
  } catch {
    /* degrade */
  }
  return { meta, data };
}

async function runOrganizationalHealthSection(
  teamId: string,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["sections"]["organizationalHealth"]> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "OrganizationalHealthSnapshot (Phase 32.8C FINAL-3 — deterministic 0..100 scores from real counters)",
    ],
  };
  /*
   * NOT GENERATED HERE EITHER — and this one INSERTED.
   *
   * "Lazy generate" meant every Home navigation appended a new
   * OrganizationalHealthSnapshot row: a read that grows a table, without
   * bound, at the rate people open a page. Ten operators refreshing Home
   * wrote ten snapshots of the same instant, and the section below then read
   * the newest one — so all ten were discarded except the last.
   *
   * The snapshot is now written by the scheduled operations sweep, which
   * samples once per workspace per run. That is what a health SNAPSHOT is:
   * a periodic sample, not a side effect of somebody looking. This section
   * reads the latest one and renders `sampledAtUtc` alongside it, so a
   * reader can already see how fresh the sample is; where none exists yet
   * every score is null and the section says so rather than inventing a
   * score to fill the gap.
   */
  let data: CommandCenterEnvelope["sections"]["organizationalHealth"]["data"] = {
    healthScore: null,
    operationalMaturityScore: null,
    governanceMaturityScore: null,
    auditReadinessScore: null,
    reviewerMaturityScore: null,
    incidentFrequency7d: null,
    workflowCompletion7d: null,
    queueReliabilityScore: null,
    artifactReliabilityScore: null,
    sampledAtUtc: null,
  };
  try {
    data = await getLatestOrgHealthSnapshot({ teamId, reach });
  } catch {
    /* degrade */
  }
  return { meta, data };
}

// =============================================================================
// Phase 32.8C+ — INTELLIGENCE ENGINES
// =============================================================================

/**
 * Every Phase 32.8C+ section ships these meta fields so the frontend
 * can render bounded warnings + a transparent "not yet supported"
 * list. The brief requires these explicitly so operators can see
 * what intelligence the platform DOES have and what it does NOT.
 */
export type SectionMeta = {
  status: SectionStatus;
  warnings: string[];
  unsupportedSignals: string[];
  sourceSummary: string[];
};

export type InvestigationRiskLevel =
  | "CRITICAL"
  | "HIGH"
  | "MEDIUM"
  | "LOW"
  | "NONE";

export type InvestigationRiskItem = {
  caseId: string;
  caseName: string;
  riskLevel: InvestigationRiskLevel;
  riskScore: number;
  reasonCodes: string[];
  recommendedAction: string;
  evidenceCount: number;
  overdueReviewCount: number;
  openEscalationsCount: number;
  hasActiveLegalHold: boolean;
  lastActivityAtUtc: string | null;
  href: string;
};

export type CrossCaseSignal = {
  kind: "evidence_in_multiple_cases" | "reviewer_overload_multi_case" | "governance_block_multi_case";
  affectedCount: number;
  description: string;
  href: string;
};

export type WorkloadHealth = "HEALTHY" | "WATCH" | "DEGRADED" | "CRITICAL";

export type WorkloadEngineRow = {
  userId: string;
  displayName: string | null;
  email: string | null;
  assignedCount: number;
  overdueCount: number;
  dueSoonCount: number;
  saturationScore: number;
  bottleneck: boolean;
  lastActionAtUtc: string | null;
  inactive: boolean;
};

export type QueueCongestionItem = {
  queueId:
    | "review_queue"
    | "report_queue_pending"
    | "package_queue_pending"
    | "destruction_review_queue"
    | "escalation_queue";
  label: string;
  depth: number;
  oldestAgeMs: number | null;
  severity: SeverityTone;
  source: string;
};

export type IntegrityAnomalyItem = {
  evidenceId: string;
  title: string;
  reasonCode:
    | "INTEGRITY_REVIEW_REQUIRED"
    | "INTEGRITY_FAILED"
    | "REPORT_BUT_NO_PACKAGE"
    | "PACKAGE_BUT_NO_REPORT"
    | "PACKAGE_BLOCKED";
  severity: SeverityTone;
  detectedAt: string;
  href: string;
};

export type SecurityAnomalyItem = {
  eventId: string;
  eventType: string;
  severity: SeverityTone;
  detectedAt: string;
  userId: string | null;
  source: string;
};

export type TimelineGroupedView = {
  byDomain: Record<OperationalDomain, number>;
  bySeverity: Record<SeverityTone, number>;
  byWindow: {
    last24h: number;
    last7d: number;
    last30d: number;
  };
};

// ---------------------------------------------------------------------------
// Bounded limits
// ---------------------------------------------------------------------------

const INVESTIGATION_TOP_LIMIT = 12;
const ROUTING_QUEUE_LIMIT = 16;
const SECURITY_ANOMALY_LIMIT = 12;
const INTEGRITY_ANOMALY_LIMIT = 12;
const WORKLOAD_TOP_LIMIT = 10;

const CRITICAL_REASON_CODES = new Set([
  "OVERDUE_REVIEWS",
  "OPEN_ESCALATIONS",
  "REPORT_FAILED",
  "PACKAGE_BLOCKED",
  "INCOMPLETE_LIFECYCLE",
]);

// ---------------------------------------------------------------------------
// Investigation Intelligence
// ---------------------------------------------------------------------------

async function runInvestigationIntelligence(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  reach: ViewerReach,
): Promise<{
  meta: SectionMeta;
  items: InvestigationRiskItem[];
  crossCaseSignals: CrossCaseSignal[];
}> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "Case",
      "Evidence",
      "EvidenceReviewWorkflow",
      "ReviewEscalation",
      "CaseLegalHold",
    ],
  };

  // Cross-case signals supported today:
  //   - reviewer overload affecting multiple cases (derivable)
  //   - governance block affecting multiple cases (derivable)
  // NOT supported (no schema):
  //   - same submitter/source across cases (no submitter identity table)
  // CLOSED (Phase 32.8C+++++): cross_case_evidence_linkage is now handled
  // by CaseEvidenceLink; surfaced via runCrossCaseIntelligenceV2.
  meta.unsupportedSignals.push(
    "cross_case_same_submitter (no canonical submitter-identity table)",
  );

  try {
    const cases = await prisma.case.findMany({
      where: { AND: [pop.cases] },
      orderBy: { updatedAt: "desc" },
      take: INVESTIGATION_TOP_LIMIT,
      select: { id: true, name: true, updatedAt: true },
    });
    if (cases.length === 0) {
      return {
        meta,
        items: [],
        crossCaseSignals: [],
      };
    }
    const caseIds = cases.map((c) => c.id);

    const now = new Date();
    const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [
      evidenceByCase,
      // reviewByCase is intentionally elided — this destructuring never reads
      // it, and an array elision keeps the remaining positions correct.
      ,
      overdueByCase,
      escalationsByCase,
      holdsByCase,
      blockedExportsByCase,
      missingReportsByCase,
    ] = await Promise.all([
      prisma.caseEvidenceLink.groupBy({
        by: ["caseId"],
        where: { caseId: { in: caseIds }, evidence: reach.evidence },
        _count: { _all: true },
        orderBy: { caseId: "asc" },
        take: caseIds.length,
      }),
      prisma.evidenceReviewWorkflow.groupBy({
        by: ["evidenceId"],
        where: {
          teamId,
        AND: [{ evidence: reach.evidence }],
          status: { in: ["QUEUED", "ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
        },
        _count: { _all: true },
        orderBy: { evidenceId: "asc" },
        take: 2000,
      }),
      prisma.evidenceReviewWorkflow
        .findMany({
          where: {
            teamId,
        AND: [{ evidence: reach.evidence }],
            status: { in: ["QUEUED", "ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
            dueAt: { lt: now },
            evidence: { caseLinks: { some: { caseId: { in: caseIds } } } },
          },
          select: {
            evidence: {
              select: {
                caseLinks: {
                  where: { caseId: { in: caseIds } },
                  orderBy: { linkedAtUtc: "asc" },
                  select: { caseId: true },
                  take: 1,
                },
              },
            },
          },
          take: 500,
        })
        .catch(() => []),
      prisma.reviewEscalation
        .findMany({
          where: {
            teamId,
            status: "OPEN",
            workflow: {
              evidence: { caseLinks: { some: { caseId: { in: caseIds } } } },
            },
          },
          select: {
            workflow: {
              select: {
                evidence: {
                  select: {
                    caseLinks: {
                      where: { caseId: { in: caseIds } },
                      orderBy: { linkedAtUtc: "asc" },
                      select: { caseId: true },
                      take: 1,
                    },
                  },
                },
              },
            },
          },
          take: 500,
        })
        .catch(() => []),
      // P12.3 canonical-only (scope=CASE).
      prisma.evidenceLegalHold
        .findMany({
          where: { caseId: { in: caseIds }, scope: "CASE", status: "ACTIVE" },
          select: { caseId: true },
          take: caseIds.length * 4,
        })
        .catch(() => []),
      prisma.caseEvidenceLink
        .findMany({
          where: {
            caseId: { in: caseIds },
            evidence: { status: { in: ["SIGNED", "REPORTED"] } },
          },
          select: {
            caseId: true,
            evidence: { select: { verificationPackageMetadata: true } },
          },
          take: 1000,
        })
        .catch(() => []),
      prisma.caseEvidenceLink
        .findMany({
          where: {
            caseId: { in: caseIds },
            evidence: { status: "SIGNED", reports: { none: {} } },
          },
          select: { caseId: true },
          take: 500,
        })
        .catch(() => []),
    ]);

    // Build per-case maps.
    const evidenceCountByCase = new Map<string, number>();
    for (const g of evidenceByCase) {
      if (g.caseId) evidenceCountByCase.set(g.caseId, g._count._all);
    }
    const overdueCountByCase = new Map<string, number>();
    for (const r of overdueByCase) {
      const cid = r.evidence?.caseLinks[0]?.caseId;
      if (typeof cid === "string") {
        overdueCountByCase.set(cid, (overdueCountByCase.get(cid) ?? 0) + 1);
      }
    }
    const escalationsCountByCase = new Map<string, number>();
    for (const e of escalationsByCase) {
      const cid = e.workflow?.evidence?.caseLinks[0]?.caseId;
      if (typeof cid === "string") {
        escalationsCountByCase.set(
          cid,
          (escalationsCountByCase.get(cid) ?? 0) + 1,
        );
      }
    }
    const holdsByCaseSet = new Set<string>();
    // scope='CASE' guarantees a case target; narrow rather than assert.
    for (const h of holdsByCase) if (h.caseId) holdsByCaseSet.add(h.caseId);
    const blockedByCase = new Map<string, number>();
    for (const row of blockedExportsByCase) {
      const meta = row.evidence?.verificationPackageMetadata as Record<
        string,
        unknown
      > | null;
      if (meta && meta.blocked === true && row.caseId) {
        blockedByCase.set(row.caseId, (blockedByCase.get(row.caseId) ?? 0) + 1);
      }
    }
    const missingReportsByCaseMap = new Map<string, number>();
    for (const m of missingReportsByCase) {
      if (m.caseId)
        missingReportsByCaseMap.set(
          m.caseId,
          (missingReportsByCaseMap.get(m.caseId) ?? 0) + 1,
        );
    }

    const items: InvestigationRiskItem[] = cases.map((c) => {
      const evidenceCount = evidenceCountByCase.get(c.id) ?? 0;
      const overdueReviewCount = overdueCountByCase.get(c.id) ?? 0;
      const openEscalationsCount = escalationsCountByCase.get(c.id) ?? 0;
      const hasActiveLegalHold = holdsByCaseSet.has(c.id);
      const blockedExports = blockedByCase.get(c.id) ?? 0;
      const missingReports = missingReportsByCaseMap.get(c.id) ?? 0;
      const isStale = c.updatedAt.getTime() < since30d.getTime();

      const reasonCodes: string[] = [];
      let score = 0;
      if (evidenceCount === 0) {
        reasonCodes.push("CASE_NO_EVIDENCE");
        score += 1;
      }
      if (openEscalationsCount > 0) {
        reasonCodes.push("OPEN_ESCALATIONS");
        score += 3 + Math.min(openEscalationsCount, 5);
      }
      if (overdueReviewCount > 0) {
        reasonCodes.push("OVERDUE_REVIEWS");
        score += 2 + Math.min(overdueReviewCount, 5);
      }
      if (blockedExports > 0) {
        reasonCodes.push("PACKAGE_BLOCKED");
        score += 3 + Math.min(blockedExports, 4);
      }
      if (missingReports > 0) {
        reasonCodes.push("MISSING_REPORTS");
        score += 1 + Math.min(missingReports, 3);
      }
      if (hasActiveLegalHold && isStale) {
        reasonCodes.push("ACTIVE_HOLD_STALE");
        score += 2;
      }

      const riskLevel: InvestigationRiskLevel =
        score >= 10 ||
        reasonCodes.some((r) => CRITICAL_REASON_CODES.has(r))
          ? score >= 12
            ? "CRITICAL"
            : "HIGH"
          : score >= 5
            ? "MEDIUM"
            : score >= 1
              ? "LOW"
              : "NONE";

      const recommendedAction =
        riskLevel === "NONE"
          ? "Case operating within bounded thresholds."
          : reasonCodes.includes("OPEN_ESCALATIONS")
            ? "Triage the open escalation(s) for this case in Reviewer Ops."
            : reasonCodes.includes("PACKAGE_BLOCKED")
              ? "Review the governance block and update the policy or hold."
              : reasonCodes.includes("OVERDUE_REVIEWS")
                ? "Reassign or complete the overdue review workflow(s)."
                : reasonCodes.includes("CASE_NO_EVIDENCE")
                  ? "Link evidence to this case or close it."
                  : "Open the case workspace and address the flagged signals.";

      return {
        caseId: c.id,
        caseName: c.name,
        riskLevel,
        riskScore: score,
        reasonCodes,
        recommendedAction,
        evidenceCount,
        overdueReviewCount,
        openEscalationsCount,
        hasActiveLegalHold,
        lastActivityAtUtc: c.updatedAt.toISOString(),
        href: `/cases/${c.id}`,
      };
    });

    // Sort by risk score desc.
    items.sort((a, b) => b.riskScore - a.riskScore);

    // Cross-case signals from real data.
    const crossCaseSignals: CrossCaseSignal[] = [];
    const casesWithBlockedExports = blockedByCase.size;
    if (casesWithBlockedExports >= 2) {
      crossCaseSignals.push({
        kind: "governance_block_multi_case",
        affectedCount: casesWithBlockedExports,
        description: `Governance gate blocked package generation across ${casesWithBlockedExports} cases.`,
        href: "/governance",
      });
    }
    if (scope === "SHARED") {
      try {
        // Reviewer overload affecting multi-case = reviewer with >= 5
        // assignments that touch >= 2 distinct cases.
        const overloadAssignments = await prisma.evidenceReviewWorkflow.groupBy(
          {
            by: ["assignedToUserId"],
            where: {
              teamId,
        AND: [{ evidence: reach.evidence }],
              assignedToUserId: { not: null },
              status: { in: ["ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
              evidence: { caseLinks: { some: { caseId: { in: caseIds } } } },
            },
            _count: { _all: true },
            having: { assignedToUserId: { _count: { gte: 5 } } },
            orderBy: { _count: { assignedToUserId: "desc" } },
            take: 10,
          },
        );
        if (overloadAssignments.length > 0) {
          crossCaseSignals.push({
            kind: "reviewer_overload_multi_case",
            affectedCount: overloadAssignments.length,
            description: `${overloadAssignments.length} reviewer${overloadAssignments.length === 1 ? "" : "s"} carry ≥ 5 open assignments across multiple cases.`,
            href: "/reviewer-ops",
          });
        }
      } catch {
        meta.warnings.push(
          "Multi-case reviewer overload check could not complete.",
        );
      }
    }

    return { meta, items, crossCaseSignals };
  } catch {
    return {
      meta: { ...meta, status: "unavailable" },
      items: [],
      crossCaseSignals: [],
    };
  }
}

// ---------------------------------------------------------------------------
// Queue Congestion Engine
// ---------------------------------------------------------------------------

async function runQueueCongestion(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  counters: ReviewQueueCounters,
  evidenceCounters: EvidenceCounters,
  opsCounters: OperationsCounters,
  reach: ViewerReach,
): Promise<{ meta: SectionMeta; items: QueueCongestionItem[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "bullmq_infra_queues (BullMQ queue depth is in-memory; no DB snapshot)",
      "worker_stalled_jobs (worker stall signal lives in the worker process, not DB)",
    ],
    sourceSummary: [
      "EvidenceReviewWorkflow",
      "Evidence",
      "Report",
      "VerificationPackage",
      "DestructionReview",
      "ReviewEscalation",
    ],
  };
  const items: QueueCongestionItem[] = [];

  try {
    // Review queue depth (QUEUED workflows + oldest age)
    if (scope === "SHARED") {
      // The fourth engine in this request to want this number.
      const queuedDepth = counters.inStatus(["QUEUED"]);
      const oldestQueued = await prisma.evidenceReviewWorkflow.findFirst({
        where: { teamId,
        AND: [{ evidence: reach.evidence }], status: "QUEUED" },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      });
      const oldestAgeMs = oldestQueued
        ? Date.now() - oldestQueued.createdAt.getTime()
        : null;
      const severity: SeverityTone =
        queuedDepth >= 25 ? "high" : queuedDepth >= 10 ? "warning" : "info";
      items.push({
        queueId: "review_queue",
        label: "Review queue",
        depth: queuedDepth,
        oldestAgeMs,
        severity,
        source: "EvidenceReviewWorkflow(status=QUEUED)",
      });
    }

    // Report pipeline pressure: evidence SIGNED without a Report row.
    // From the request snapshot — three engines asked this same question.
    const reportPending = evidenceCounters.signedWithoutReport;
    items.push({
      queueId: "report_queue_pending",
      label: "Report generation pending",
      depth: reportPending,
      oldestAgeMs: null,
      severity: reportPending >= 15 ? "high" : reportPending >= 5 ? "warning" : "info",
      source: "Evidence(status=SIGNED, reports={none})",
    });

    // Package pipeline pressure: evidence REPORTED without a Package row.
    const packagePending = evidenceCounters.reportedWithoutPackage;
    items.push({
      queueId: "package_queue_pending",
      label: "Verification package pending",
      depth: packagePending,
      oldestAgeMs: null,
      severity:
        packagePending >= 15 ? "high" : packagePending >= 5 ? "warning" : "info",
      source: "Evidence(status=REPORTED, verificationPackages={none})",
    });

    if (scope === "SHARED") {
      // Both depths come from the request snapshot. Governance Posture and
      // Audit Readiness were counting the same two queues, so a page could
      // show one depth in the queue list and a different one in the counters.
      const destructionPending = opsCounters.destructionReviews(
        DESTRUCTION_REVIEW_AWAITING_DECISION,
      );
      items.push({
        queueId: "destruction_review_queue",
        label: "Destruction reviews pending",
        depth: destructionPending,
        oldestAgeMs: null,
        severity: destructionPending >= 5 ? "warning" : "info",
        source: "DestructionReview(status in PENDING|UNDER_REVIEW)",
      });

      const openEscalations = opsCounters.escalations(["OPEN"]);
      items.push({
        queueId: "escalation_queue",
        label: "Open escalations",
        depth: openEscalations,
        oldestAgeMs: null,
        severity:
          openEscalations >= 5 ? "high" : openEscalations >= 1 ? "warning" : "info",
        source: "ReviewEscalation(status=OPEN)",
      });
    }
  } catch {
    return { meta: { ...meta, status: "unavailable" }, items: [] };
  }

  return { meta, items };
}

// ---------------------------------------------------------------------------
// Custody / Integrity Anomaly Engine
// ---------------------------------------------------------------------------

async function runCustodyIntegrityAnomalies(
  teamId: string,
  pop: WorkspacePopulation,
): Promise<{ meta: SectionMeta; items: IntegrityAnomalyItem[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "custody_chain_hash_recompute (per-evidence chain recompute is a worker-side audit, not a dashboard query)",
      "tsa_signal_unavailable (TSA failures are surfaced as OperationalIncident rows; see Operational Incidents section)",
      "ots_signal_unavailable (OTS failures are surfaced via OperationalIncident category=PACKAGE)",
      "signature_mismatch (no dedicated mismatch column; integrity classifier lives in worker)",
    ],
    sourceSummary: ["Evidence (verificationStatus + report/package relations)"],
  };
  const items: IntegrityAnomalyItem[] = [];

  try {
    // Integrity REVIEW_REQUIRED or FAILED — real classifications on Evidence.
    const integrityRows = await prisma.evidence.findMany({
      where: {
        AND: [pop.activeEvidence],
        verificationStatus: { in: ["REVIEW_REQUIRED", "FAILED"] },
      },
      orderBy: { updatedAt: "desc" },
      take: INTEGRITY_ANOMALY_LIMIT,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        verificationStatus: true,
        updatedAt: true,
      },
    });
    for (const r of integrityRows) {
      const failed = r.verificationStatus === "FAILED";
      items.push({
        evidenceId: r.id,
        title: evidenceRecordName(r) ?? "Untitled evidence",
        reasonCode: failed ? "INTEGRITY_FAILED" : "INTEGRITY_REVIEW_REQUIRED",
        severity: failed ? "critical" : "high",
        detectedAt: r.updatedAt.toISOString(),
        href: `/evidence/${r.id}`,
      });
    }

    // Package exists but no Report — integrity inconsistency.
    const packageButNoReport = await prisma.evidence.findMany({
      where: {
        AND: [pop.activeEvidence],
        status: "REPORTED",
        reports: { none: {} },
        verificationPackages: { some: primaryPublishedPackageWhere() },
      },
      orderBy: { updatedAt: "desc" },
      take: 6,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        updatedAt: true,
      },
    });
    for (const r of packageButNoReport) {
      items.push({
        evidenceId: r.id,
        title: evidenceRecordName(r) ?? "Untitled evidence",
        reasonCode: "PACKAGE_BUT_NO_REPORT",
        severity: "warning",
        detectedAt: r.updatedAt.toISOString(),
        href: `/evidence/${r.id}`,
      });
    }

    // Package blocked by governance metadata.
    const sample = await prisma.evidence.findMany({
      where: {
        AND: [pop.activeEvidence],
        status: { in: ["SIGNED", "REPORTED"] },
      },
      take: 500,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        updatedAt: true,
        verificationPackageMetadata: true,
      },
    });
    for (const row of sample) {
      const m = row.verificationPackageMetadata as Record<
        string,
        unknown
      > | null;
      if (m && m.blocked === true) {
        items.push({
          evidenceId: row.id,
          title: evidenceRecordName(row) ?? "Untitled evidence",
          reasonCode: "PACKAGE_BLOCKED",
          severity: "high",
          detectedAt: row.updatedAt.toISOString(),
          href: `/evidence/${row.id}`,
        });
      }
      if (items.length >= INTEGRITY_ANOMALY_LIMIT * 2) break;
    }

    return {
      meta,
      items: items.slice(0, INTEGRITY_ANOMALY_LIMIT * 2),
    };
  } catch {
    return { meta: { ...meta, status: "unavailable" }, items: [] };
  }
}

// ---------------------------------------------------------------------------
// Access / Security Anomaly Engine
// ---------------------------------------------------------------------------

async function runAccessSecurityAnomalies(
  teamId: string,
): Promise<{ meta: SectionMeta; items: SecurityAnomalyItem[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "access_anomaly_classifier (no DB-side classifier; operator-side review is the canonical path)",
      "failed_login_burst (auth failure events live in IdentitySecurity stream, not in SecurityEvent table)",
    ],
    sourceSummary: ["SecurityEvent (severity in WARNING|HIGH, last 24h)"],
  };

  try {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await prisma.securityEvent.findMany({
      where: {
        teamId,
        severity: { in: ["WARNING", "HIGH"] },
        createdAt: { gte: since24h },
      },
      orderBy: { createdAt: "desc" },
      take: SECURITY_ANOMALY_LIMIT,
      select: {
        id: true,
        eventType: true,
        severity: true,
        createdAt: true,
        userId: true,
      },
    });
    const items: SecurityAnomalyItem[] = rows.map((r) => ({
      eventId: r.id,
      eventType: r.eventType,
      severity: (r.severity === "HIGH" ? "high" : "warning") as SeverityTone,
      detectedAt: r.createdAt.toISOString(),
      userId: r.userId,
      source: "SecurityEvent",
    }));
    return { meta, items };
  } catch {
    return { meta: { ...meta, status: "unavailable" }, items: [] };
  }
}

// ---------------------------------------------------------------------------
// Workload Engine (extends reviewer orchestration)
// ---------------------------------------------------------------------------

async function runWorkloadEngine(
  teamId: string,
  scope: WorkspaceScope,
  reach: ViewerReach,
): Promise<{
  meta: SectionMeta;
  health: WorkloadHealth;
  reviewers: WorkloadEngineRow[];
  saturationScore: number;
  bottlenecks: number;
}> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "EvidenceReviewWorkflow (groupBy assignedToUserId)",
      "User (display)",
    ],
  };

  if (scope === "SINGLE_OCCUPANT") {
    return {
      meta: { ...meta, status: "not_applicable" },
      health: "HEALTHY",
      reviewers: [],
      saturationScore: 0,
      bottlenecks: 0,
    };
  }

  try {
    const now = new Date();
    const dueSoonCutoff = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const inactivityCutoff = new Date(
      Date.now() - REVIEWER_INACTIVITY_HOURS * 60 * 60 * 1000,
    );

    const grouped = await prisma.evidenceReviewWorkflow.groupBy({
      by: ["assignedToUserId"],
      where: {
        teamId,
        AND: [{ evidence: reach.evidence }],
        assignedToUserId: { not: null },
        status: { in: ["ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
      },
      _count: { _all: true },
      orderBy: { _count: { assignedToUserId: "desc" } },
      take: WORKLOAD_TOP_LIMIT,
    });
    const reviewerIds = grouped
      .map((g) => g.assignedToUserId)
      .filter((v): v is string => v !== null);

    if (reviewerIds.length === 0) {
      return {
        meta,
        health: "HEALTHY",
        reviewers: [],
        saturationScore: 0,
        bottlenecks: 0,
      };
    }

    const [users, overdueGroups, dueSoonGroups, lastActions] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: reviewerIds } },
        select: { id: true, email: true, displayName: true },
        take: WORKLOAD_TOP_LIMIT,
      }),
      prisma.evidenceReviewWorkflow.groupBy({
        by: ["assignedToUserId"],
        where: {
          teamId,
        AND: [{ evidence: reach.evidence }],
          assignedToUserId: { in: reviewerIds },
          status: { in: ["QUEUED", "ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
          dueAt: { lt: now },
        },
        _count: { _all: true },
      }),
      prisma.evidenceReviewWorkflow.groupBy({
        by: ["assignedToUserId"],
        where: {
          teamId,
        AND: [{ evidence: reach.evidence }],
          assignedToUserId: { in: reviewerIds },
          status: { in: ["QUEUED", "ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
          dueAt: { gte: now, lt: dueSoonCutoff },
        },
        _count: { _all: true },
      }),
      prisma.evidenceReviewWorkflow.groupBy({
        by: ["assignedToUserId"],
        where: {
          teamId,
        AND: [{ evidence: reach.evidence }],
          assignedToUserId: { in: reviewerIds },
          lastReviewedAt: { not: null },
        },
        _max: { lastReviewedAt: true },
      }),
    ]);

    const userById = new Map(users.map((u) => [u.id, u]));
    const overdueById = new Map(
      overdueGroups
        .filter((g) => g.assignedToUserId)
        .map((g) => [g.assignedToUserId as string, g._count._all]),
    );
    const dueSoonById = new Map(
      dueSoonGroups
        .filter((g) => g.assignedToUserId)
        .map((g) => [g.assignedToUserId as string, g._count._all]),
    );
    const lastActionById = new Map(
      lastActions
        .filter((g) => g.assignedToUserId && g._max.lastReviewedAt)
        .map((g) => [
          g.assignedToUserId as string,
          g._max.lastReviewedAt as Date,
        ]),
    );

    const reviewers: WorkloadEngineRow[] = grouped
      .filter(
        (g): g is typeof g & { assignedToUserId: string } =>
          g.assignedToUserId !== null,
      )
      .map((g) => {
        const lastAction = lastActionById.get(g.assignedToUserId) ?? null;
        const inactive =
          lastAction === null ||
          lastAction.getTime() < inactivityCutoff.getTime();
        const overdue = overdueById.get(g.assignedToUserId) ?? 0;
        const dueSoon = dueSoonById.get(g.assignedToUserId) ?? 0;
        // Saturation = normalized load 0–10 based on assigned + overdue weighting.
        const saturationScore = Math.min(
          10,
          Math.round(g._count._all + overdue * 1.5),
        );
        return {
          userId: g.assignedToUserId,
          displayName: userById.get(g.assignedToUserId)?.displayName ?? null,
          email: userById.get(g.assignedToUserId)?.email ?? null,
          assignedCount: g._count._all,
          overdueCount: overdue,
          dueSoonCount: dueSoon,
          saturationScore,
          bottleneck: saturationScore >= 8 || overdue >= 4,
          lastActionAtUtc: lastAction ? lastAction.toISOString() : null,
          inactive,
        };
      });

    const bottlenecks = reviewers.filter((r) => r.bottleneck).length;
    const meanSaturation =
      reviewers.reduce((s, r) => s + r.saturationScore, 0) /
      Math.max(1, reviewers.length);
    const teamOverdue = reviewers.reduce((s, r) => s + r.overdueCount, 0);

    const health: WorkloadHealth =
      bottlenecks >= 2 || teamOverdue >= 8
        ? "CRITICAL"
        : bottlenecks >= 1 || teamOverdue >= 4 || meanSaturation >= 7
          ? "DEGRADED"
          : meanSaturation >= 5
            ? "WATCH"
            : "HEALTHY";

    return {
      meta,
      health,
      reviewers,
      saturationScore: Number(meanSaturation.toFixed(1)),
      bottlenecks,
    };
  } catch {
    return {
      meta: { ...meta, status: "unavailable" },
      health: "HEALTHY",
      reviewers: [],
      saturationScore: 0,
      bottlenecks: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Timeline Intelligence (groupings from existing timeline events)
// ---------------------------------------------------------------------------

function classifyTimelineDomain(kind: TimelineEvent["kind"]): OperationalDomain {
  switch (kind) {
    case "evidence_finalized":
      return "evidence_pipeline";
    case "report_generated":
      return "reports";
    case "package_generated":
      return "packages";
    case "verification_disclosure_changed":
      return "packages";
    case "lifecycle_transition":
      return "evidence_pipeline";
    case "hold_placed":
    case "hold_released":
      return "governance";
    case "destruction_review":
      return "governance";
    case "escalation_opened":
      return "review_ops";
    case "incident_opened":
      return "operational_health";
    case "workspace_activity":
      return "operational_health";
  }
}

function buildTimelineGroupings(events: TimelineEvent[]): TimelineGroupedView {
  const now = Date.now();
  const _24h = 24 * 60 * 60 * 1000;
  const _7d = 7 * _24h;
  const _30d = 30 * _24h;
  const byDomain: Record<OperationalDomain, number> = {
    review_ops: 0,
    evidence_pipeline: 0,
    reports: 0,
    packages: 0,
    governance: 0,
    custody_integrity: 0,
    security_access: 0,
    operational_health: 0,
    case_ops: 0,
  };
  const bySeverity: Record<SeverityTone, number> = {
    critical: 0,
    high: 0,
    warning: 0,
    info: 0,
  };
  const byWindow = { last24h: 0, last7d: 0, last30d: 0 };
  for (const ev of events) {
    byDomain[classifyTimelineDomain(ev.kind)] += 1;
    bySeverity[ev.severity] += 1;
    const age = now - new Date(ev.occurredAt).getTime();
    if (age <= _24h) byWindow.last24h += 1;
    if (age <= _7d) byWindow.last7d += 1;
    if (age <= _30d) byWindow.last30d += 1;
  }
  return { byDomain, bySeverity, byWindow };
}

function annotateTimelineEvents(
  events: TimelineEvent[],
): Array<TimelineEvent & { domain: OperationalDomain; operationalMeaning: string }> {
  return events.map((ev) => {
    const domain = classifyTimelineDomain(ev.kind);
    const operationalMeaning = (() => {
      switch (ev.kind) {
        case "evidence_finalized":
          return "Evidence transitioned to a finalized state. The downstream report + package pipeline takes over from here.";
        case "report_generated":
          return "A report row was created. The verification package pipeline continues if governance permits.";
        case "verification_disclosure_changed":
          return "An owner changed what this record's permanent verification page discloses. The verification result it states is unchanged.";
        case "package_generated":
          return "A verification package row was created. Operators may now offer download or external review.";
        case "lifecycle_transition":
          return "Workspace lifecycle event (retention / hold / destruction / archive).";
        case "hold_placed":
          return "Legal preservation was applied. Affected exports are blocked until the hold is released.";
        case "hold_released":
          return "Legal preservation was released. Affected exports may resume subject to other governance gates.";
        case "destruction_review":
          return "A destruction review is moving through the bounded workflow. Final destruction requires step-up.";
        case "escalation_opened":
          return "A reviewer escalation was opened. Triage required.";
        case "incident_opened":
          return "An operational incident fired and is unacknowledged or open.";
        case "workspace_activity":
          return "Workspace administration event.";
      }
    })();
    return { ...ev, domain, operationalMeaning };
  });
}

// =============================================================================
// Phase 32.8C+ — Top-level unsupported-signals catalog
// =============================================================================

function buildUnsupportedSignalsCatalog(metas: SectionMeta[]): Array<{
  signal: string;
  reason: string;
}> {
  const result: Array<{ signal: string; reason: string }> = [];
  for (const m of metas) {
    for (const entry of m.unsupportedSignals) {
      // Each unsupported entry is `signal_name (reason)` from the engines.
      const idx = entry.indexOf("(");
      if (idx > 0) {
        const signal = entry.slice(0, idx).trim();
        const reason = entry.slice(idx + 1).replace(/\)$/, "").trim();
        result.push({ signal, reason });
      } else {
        result.push({ signal: entry, reason: "no schema/data source" });
      }
    }
  }
  return result;
}

// =============================================================================
// Phase 32.8C++ — DEEP OPERATIONS INTELLIGENCE
// =============================================================================

export type Confidence = "direct" | "inferred" | "low" | "medium" | "high";

// ---------------------------------------------------------------------------
// Relationship Intelligence
// ---------------------------------------------------------------------------

export type RelationshipClusterKind =
  | "duplicate_hash"
  | "same_intake_session"
  | "same_submitter"
  | "explicit_relationship"
  | "same_case";

export type RelationshipCluster = {
  id: string;
  kind: RelationshipClusterKind;
  reasonCode: string;
  severity: SeverityTone;
  evidenceIds: string[];
  caseIds: string[];
  operationalExplanation: string;
  recommendedAction: string;
  route: string;
  confidence: Confidence;
};

const RELATIONSHIP_CLUSTER_LIMIT = 12;

async function runRelationshipIntelligence(
  teamId: string,
  pop: WorkspacePopulation,
  reach: ViewerReach,
): Promise<{ meta: SectionMeta; clusters: RelationshipCluster[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "evidence_in_multiple_cases (Evidence.caseId is singular; no join table)",
      "same_capture_session_full_graph (CaptureSession→Evidence linkage is many-to-one via session metadata, not a dedicated join)",
    ],
    sourceSummary: [
      "Evidence (fileSha256, submittedByUserId, submittedByEmail)",
      "EvidenceRelationship",
      "WorkflowIntakeSession",
    ],
  };
  const clusters: RelationshipCluster[] = [];

  // (1) Duplicate file hash clusters — REAL signal from Evidence.fileSha256.
  try {
    const dupHashes = await prisma.evidence.groupBy({
      by: ["fileSha256"],
      where: { AND: [pop.activeEvidence], fileSha256: { not: null } },
      _count: { _all: true },
      having: { fileSha256: { _count: { gt: 1 } } },
      orderBy: { _count: { fileSha256: "desc" } },
      take: RELATIONSHIP_CLUSTER_LIMIT,
    });
    for (const g of dupHashes) {
      if (!g.fileSha256) continue;
      const members = await prisma.evidence.findMany({
        where: { AND: [pop.activeEvidence], fileSha256: g.fileSha256 },
        select: { id: true, caseLinks: { select: { caseId: true } } },
        take: 10,
      });
      const evidenceIds = members.map((m) => m.id);
      const caseIds = Array.from(
        new Set(members.flatMap((m) => m.caseLinks.map((l) => l.caseId))),
      );
      clusters.push({
        id: `dup_hash:${g.fileSha256.slice(0, 16)}`,
        kind: "duplicate_hash",
        reasonCode: "DUPLICATE_FILE_HASH",
        severity: g._count._all >= 5 ? "high" : "warning",
        evidenceIds,
        caseIds,
        operationalExplanation: `${g._count._all} evidence records share the same fileSha256. This may indicate duplicate uploads, intake replay, or shared source material.`,
        recommendedAction:
          "Open each record and confirm whether the duplication is intentional. Consider linking duplicates to the same case.",
        route: `/evidence?filter=hash:${encodeURIComponent(g.fileSha256.slice(0, 16))}`,
        confidence: "direct",
      });
    }
  } catch {
    meta.warnings.push("Duplicate-hash clustering could not complete.");
  }

  // (2) Explicit EvidenceRelationship rows.
  try {
    const rels = await prisma.evidenceRelationship.findMany({
      where: { teamId, sourceEvidence: reach.evidence, targetEvidence: reach.evidence },
      orderBy: { createdAt: "desc" },
      take: RELATIONSHIP_CLUSTER_LIMIT,
      select: {
        id: true,
        sourceEvidenceId: true,
        targetEvidenceId: true,
        relationshipType: true,
      },
    });
    for (const r of rels) {
      clusters.push({
        id: `rel:${r.id}`,
        kind: "explicit_relationship",
        reasonCode: r.relationshipType.toUpperCase(),
        severity: "info",
        evidenceIds: [r.sourceEvidenceId, r.targetEvidenceId],
        caseIds: [],
        operationalExplanation: `Explicit relationship recorded · type ${r.relationshipType}.`,
        recommendedAction:
          "Open the related evidence to confirm the operational link.",
        route: `/evidence/${r.sourceEvidenceId}`,
        confidence: "direct",
      });
    }
  } catch {
    /* relationship table missing or unreadable — skip silently */
  }

  // (3) Submitter clusters — same submittedByUserId/email producing ≥ 3 records.
  try {
    const submitterGroups = await prisma.evidence.groupBy({
      by: ["submittedByUserId"],
      // F-03 (closure re-audit O-2) — an intake record's submittedByUserId is the
      // LINK ISSUER's account (the contributor has none): it is not a submitter
      // cluster of that account, so intake records are not counted here. (The
      // NULL arm is explicit: a legacy record with no recorded mode is kept.)
      where: { AND: [pop.activeEvidence], submittedByUserId: { not: null }, OR: [{ acquisitionMode: null }, { acquisitionMode: { not: "SECURE_INTAKE_LINK" } }] },
      _count: { _all: true },
      having: { submittedByUserId: { _count: { gte: 3 } } },
      orderBy: { _count: { submittedByUserId: "desc" } },
      take: 6,
    });
    for (const g of submitterGroups) {
      if (!g.submittedByUserId) continue;
      const sample = await prisma.evidence.findMany({
        where: { AND: [pop.evidence], submittedByUserId: g.submittedByUserId, OR: [{ acquisitionMode: null }, { acquisitionMode: { not: "SECURE_INTAKE_LINK" } }] },
        take: 5,
        select: { id: true, caseLinks: { select: { caseId: true } } },
      });
      const caseIds = Array.from(
        new Set(sample.flatMap((s) => s.caseLinks.map((l) => l.caseId))),
      );
      clusters.push({
        id: `submitter:${g.submittedByUserId.slice(0, 12)}`,
        kind: "same_submitter",
        reasonCode: "SAME_SUBMITTER_USER",
        severity: caseIds.length >= 2 ? "warning" : "info",
        evidenceIds: sample.map((s) => s.id),
        caseIds,
        operationalExplanation: `Submitter user has contributed ${g._count._all} evidence records${caseIds.length >= 2 ? ` across ${caseIds.length} cases` : ""}.`,
        recommendedAction:
          "Confirm the submission pattern aligns with the expected intake plan.",
        route: "/evidence",
        confidence: "direct",
      });
    }
  } catch {
    /* best-effort */
  }

  // (4) Intake-session clusters — DEFERRED. Evidence has no
  // `intakeSessionId` column today; the join would route through
  // EvidenceRequest → WorkflowIntakeSession. Surfaced as unsupported.
  meta.unsupportedSignals.push(
    "intake_session_clustering (Evidence has no intakeSessionId column; clustering requires join through EvidenceRequest)",
  );

  return {
    meta: { ...meta, status: clusters.length === 0 ? "ok" : "ok" },
    clusters: clusters.slice(0, RELATIONSHIP_CLUSTER_LIMIT * 2),
  };
}

// ---------------------------------------------------------------------------
// Cross-Case Intelligence V2 (extension of investigation engine signals)
// ---------------------------------------------------------------------------

export type CrossCaseSignalV2 = {
  id: string;
  signalType:
    | "shared_governance_block"
    | "shared_reviewer_overload"
    | "shared_failed_report_pattern"
    | "shared_failed_package_pattern"
    | "repeated_evidence_gaps"
    | "repeated_overdue_reviews"
    | "stale_with_active_hold";
  severity: SeverityTone;
  reasonCode: string;
  affectedCaseIds: string[];
  affectedEvidenceIds: string[];
  operationalMeaning: string;
  recommendedAction: string;
  route: string;
};

async function runCrossCaseIntelligenceV2(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  reach: ViewerReach,
): Promise<{ meta: SectionMeta; signals: CrossCaseSignalV2[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "cases_with_same_submitter_identity (no canonical submitter identity table)",
    ],
    sourceSummary: [
      "CaseEvidenceLink (Phase 32.8C+++++ — many-to-many evidence ↔ case linkage)",
      "Case",
      "Evidence (verificationPackageMetadata.blocked)",
      "EvidenceReviewWorkflow",
      "OperationalIncident",
      "CaseLegalHold",
    ],
  };
  const signals: CrossCaseSignalV2[] = [];
  if (scope === "SINGLE_OCCUPANT") {
    return { meta: { ...meta, status: "not_applicable" }, signals: [] };
  }

  // Cross-case evidence: evidence rows linked to >1 cases.
  try {
    const multiCaseEvidence = (
      await listEvidenceLinkedToMultipleCases({
        teamId,
        limit: 12,
      })
    ).filter(
      (m) =>
        !reach.hidden.evidenceIds.includes(m.evidenceId) &&
        !m.caseIds.some((c) => reach.hidden.caseIds.includes(c)),
    );
    if (multiCaseEvidence.length > 0) {
      const allCases = new Set<string>();
      const allEvidence: string[] = [];
      for (const m of multiCaseEvidence) {
        allEvidence.push(m.evidenceId);
        for (const c of m.caseIds) allCases.add(c);
      }
      signals.push({
        id: `multi_case_evidence:${multiCaseEvidence.length}`,
        signalType: "shared_governance_block",
        severity: "warning",
        reasonCode: "EVIDENCE_LINKED_TO_MULTIPLE_CASES",
        affectedCaseIds: Array.from(allCases).slice(0, 12),
        affectedEvidenceIds: allEvidence.slice(0, 12),
        operationalMeaning: `${multiCaseEvidence.length} evidence rows are linked to multiple cases.`,
        recommendedAction:
          "Review the cross-linked evidence to confirm the linkage is intended.",
        route: "/cases",
      });
    }
  } catch {
    /* degrade — keep existing signals */
  }

  // Case clusters: cases that share evidence rows with another case.
  try {
    const clusters = (
      await listCaseSharedEvidenceClusters({
        teamId,
        limit: 12,
      })
    ).filter((c) => !reach.hidden.caseIds.includes(c.caseId));
    if (clusters.length >= 2) {
      signals.push({
        id: `case_clusters:${clusters.length}`,
        signalType: "shared_governance_block",
        severity: "info",
        reasonCode: "CASE_SHARED_EVIDENCE_CLUSTER",
        affectedCaseIds: clusters.map((c) => c.caseId).slice(0, 12),
        affectedEvidenceIds: [],
        operationalMeaning: `${clusters.length} cases share at least one evidence row with another case.`,
        recommendedAction:
          "Open the cross-case cluster view to confirm investigation scope.",
        route: "/cases",
      });
    }
  } catch {
    /* degrade — keep existing signals */
  }

  try {
    // Shared governance block — multiple cases with package-blocked evidence.
    const blockedSample = await prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        status: { in: ["SIGNED", "REPORTED"] },
        caseLinks: { some: {} },
      },
      take: 500,
      select: {
        id: true,
        caseLinks: { select: { caseId: true } },
        verificationPackageMetadata: true,
      },
    });
    const blockedCases = new Set<string>();
    const blockedEvidence: string[] = [];
    for (const row of blockedSample) {
      const m = row.verificationPackageMetadata as Record<
        string,
        unknown
      > | null;
      if (m && m.blocked === true && row.caseLinks.length > 0) {
        for (const l of row.caseLinks) blockedCases.add(l.caseId);
        blockedEvidence.push(row.id);
      }
    }
    if (blockedCases.size >= 2) {
      signals.push({
        id: `gov_block:${Array.from(blockedCases).slice(0, 3).join("_")}`,
        signalType: "shared_governance_block",
        severity: "high",
        reasonCode: "SHARED_GOVERNANCE_BLOCK",
        affectedCaseIds: Array.from(blockedCases),
        affectedEvidenceIds: blockedEvidence.slice(0, 12),
        operationalMeaning: `${blockedCases.size} cases have evidence with packages blocked by governance.`,
        recommendedAction:
          "Review the governance policy or hold causing the cross-case block.",
        route: "/governance",
      });
    }

    // Shared failed pattern — multiple cases affected by same incident category.
    const incidentSample = await prisma.operationalIncident.findMany({
      where: {
        ...workspaceIncidentWhereWith(teamId, incidentInReach(reach)),
        status: { in: ["OPEN", "ACKNOWLEDGED"] },
        category: { in: ["REPORT", "PACKAGE"] },
        relatedEvidenceId: { not: null },
      },
      orderBy: { lastSeenAtUtc: "desc" },
      take: 50,
      select: { id: true, category: true, relatedEvidenceId: true },
    });
    const evidenceIds = incidentSample
      .map((i) => i.relatedEvidenceId)
      .filter((v): v is string => v !== null);
    if (evidenceIds.length >= 3) {
      const relatedEvidence = await prisma.evidence.findMany({
        where: { id: { in: evidenceIds } },
        select: { id: true, caseLinks: { select: { caseId: true } } },
        take: 50,
      });
      const cases = new Set<string>();
      const evs: string[] = [];
      for (const e of relatedEvidence) {
        if (e.caseLinks.length > 0) {
          for (const l of e.caseLinks) cases.add(l.caseId);
          evs.push(e.id);
        }
      }
      if (cases.size >= 2) {
        const isReport = incidentSample.some((i) => i.category === "REPORT");
        signals.push({
          id: `failed_pattern:${incidentSample[0]?.category ?? "unknown"}`,
          signalType: isReport
            ? "shared_failed_report_pattern"
            : "shared_failed_package_pattern",
          severity: "high",
          reasonCode: isReport
            ? "SHARED_FAILED_REPORT_PATTERN"
            : "SHARED_FAILED_PACKAGE_PATTERN",
          affectedCaseIds: Array.from(cases),
          affectedEvidenceIds: evs.slice(0, 12),
          operationalMeaning: `${cases.size} cases are affected by the same ${isReport ? "report" : "package"} generation failure pattern.`,
          recommendedAction:
            "Open the underlying incident in Operations.",
          route: "/operations", // PRO-N1C-02
        });
      }
    }

    // Cases stale with active hold — preservation pressure cross-case.
    const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const heldButStale = await prisma.case.findMany({
      where: {
        AND: [pop.cases],
        updatedAt: { lt: since30d },
        // PHASE 12 POINT 3 — the legacy `legalHolds` relation pointed at the
        // dropped `case_legal_holds` table. CASE-scoped rows now live in the
        // canonical store, reached through `canonicalLegalHolds`; `scope` is
        // stated explicitly so this cannot silently widen if the relation
        // ever carries another scope.
        canonicalLegalHolds: { some: { scope: "CASE", status: "ACTIVE" } },
      },
      orderBy: { updatedAt: "asc" },
      take: 12,
      select: { id: true },
    });
    if (heldButStale.length >= 2) {
      signals.push({
        id: `stale_held:${heldButStale.length}`,
        signalType: "stale_with_active_hold",
        severity: "warning",
        reasonCode: "STALE_CASE_ACTIVE_HOLD",
        affectedCaseIds: heldButStale.map((c) => c.id),
        affectedEvidenceIds: [],
        operationalMeaning: `${heldButStale.length} cases have legal preservation active but no activity in 30 days.`,
        recommendedAction:
          "Review whether preservation is still required or update the hold reason.",
        route: "/governance",
      });
    }
  } catch {
    return { meta: { ...meta, status: "unavailable" }, signals: [] };
  }
  return { meta, signals };
}

// ---------------------------------------------------------------------------
// Reconstructed Timeline (AdminAuditLog + actor + confidence + safeToDisplay)
// ---------------------------------------------------------------------------

export type ReconstructedTimelineEvent = {
  id: string;
  type: string;
  family:
    | "evidence"
    | "report"
    | "package"
    | "governance"
    | "review"
    | "incident"
    | "audit"
    | "security";
  timestamp: string;
  severity: SeverityTone;
  actor: string | null;
  entityType: string | null;
  entityId: string | null;
  caseId: string | null;
  evidenceId: string | null;
  operationalMeaning: string;
  route: string | null;
  sourceTable: string;
  confidence: Confidence;
  safeToDisplay: boolean;
};

const RECONSTRUCTED_TIMELINE_LIMIT = 60;
const RECONSTRUCTED_TIMELINE_WINDOW_DAYS = 14;

async function runReconstructedTimeline(
  teamId: string,
  opsCounters: OperationsCounters,
  reach: ViewerReach,
  /** PRO-N1C-01 — audit.read: workspace security events are withheld without it (AUD-0030). */
  canReadSecurity: boolean,
): Promise<{ meta: SectionMeta; events: ReconstructedTimelineEvent[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "public_verify_view_actor (anonymous public-verify views do not record actor)",
      "external_review_action_actor (external grants may carry only a grant id, not a workspace user)",
    ],
    sourceSummary: [
      "OperationalTimelineEvent (Phase 32.8C+++++ — normalized projection)",
      "AdminAuditLog",
      "OperationalIncident",
      "ReviewEscalation",
      "EvidenceLifecycleEvent",
      "Report",
      "VerificationPackage",
    ],
  };
  const events: ReconstructedTimelineEvent[] = [];
  const since = new Date(
    Date.now() - RECONSTRUCTED_TIMELINE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  );

  // Phase 32.8C+++++ — lazy projection. If the table is empty, build a
  // bounded slice from source tables, then read from the projection.
  try {
    const existing = await listWorkspaceTimelineEvents({ teamId, limit: 1 });
    if (existing.length === 0) {
      await projectWorkspaceTimeline({
        teamId,
        sinceMinutes: 60 * 24 * RECONSTRUCTED_TIMELINE_WINDOW_DAYS,
      }).catch(() => {});
    }
  } catch {
    /* degrade — projection unavailable, fall back to live aggregation below */
  }

  // AdminAuditLog — NOT included in this section. AdminAuditLog has
  // no teamId column; surfacing rows without a workspace join would
  // leak cross-workspace admin actions. The audit chain remains
  // canonical, just not surfaced through this dashboard view.
  meta.unsupportedSignals.push(
    "admin_audit_log_workspace_scope (AdminAuditLog has no teamId; workspace scoping would require joining through resourceId for every resourceType)",
  );

  // Reports + packages
  try {
    const [reports, packages] = await Promise.all([
      prisma.report.findMany({
        where: {
          evidence: { teamId, AND: [reach.evidence] },
          generatedAtUtc: { gte: since },
        },
        orderBy: { generatedAtUtc: "desc" },
        take: 10,
        select: {
          id: true,
          evidenceId: true,
          version: true,
          generatedAtUtc: true,
        },
      }),
      prisma.verificationPackage.findMany({
        where: primaryPublishedPackageWhere({
          evidence: { teamId, AND: [reach.evidence] },
          generatedAtUtc: { gte: since },
        }),
        orderBy: { generatedAtUtc: "desc" },
        take: 10,
        select: {
          id: true,
          evidenceId: true,
          version: true,
          generatedAtUtc: true,
        },
      }).then((rows) => rows.map(asPublishedPackage)),
    ]);
    for (const r of reports) {
      events.push({
        id: `report:${r.id}`,
        type: "report_generated",
        family: "report",
        timestamp: r.generatedAtUtc.toISOString(),
        severity: "info",
        actor: null,
        entityType: "evidence",
        entityId: r.evidenceId,
        caseId: null,
        evidenceId: r.evidenceId,
        operationalMeaning: `Report v${r.version} generated.`,
        route: `/evidence/${r.evidenceId}`,
        sourceTable: "Report",
        confidence: "direct",
        safeToDisplay: true,
      });
    }
    for (const p of packages) {
      events.push({
        id: `pkg:${p.id}`,
        type: "package_generated",
        family: "package",
        timestamp: p.generatedAtUtc.toISOString(),
        severity: "info",
        actor: null,
        entityType: "evidence",
        entityId: p.evidenceId,
        caseId: null,
        evidenceId: p.evidenceId,
        operationalMeaning: `Verification package v${p.version} generated.`,
        route: `/evidence/${p.evidenceId}`,
        sourceTable: "VerificationPackage",
        confidence: "direct",
        safeToDisplay: true,
      });
    }
  } catch {
    meta.warnings.push("Report/package timeline read could not complete.");
  }

  // EvidenceLifecycleEvent
  try {
    const rows = await prisma.evidenceLifecycleEvent.findMany({
      where: { teamId, ...evidenceIdInReach(reach), createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: {
        id: true,
        eventType: true,
        summary: true,
        evidenceId: true,
        actorUserId: true,
        createdAt: true,
      },
    });
    for (const r of rows) {
      const isHold = r.eventType.startsWith("hold_");
      const isDestruction = r.eventType.includes("destruction");
      events.push({
        id: `lifecycle:${r.id}`,
        type: r.eventType,
        family: "governance",
        timestamp: r.createdAt.toISOString(),
        severity: isDestruction ? "high" : isHold ? "warning" : "info",
        actor: r.actorUserId ? r.actorUserId.slice(0, 8) : null,
        entityType: "evidence",
        entityId: r.evidenceId,
        caseId: null,
        evidenceId: r.evidenceId,
        operationalMeaning: r.summary.slice(0, 200),
        route: `/evidence/${r.evidenceId}`,
        sourceTable: "EvidenceLifecycleEvent",
        confidence: "direct",
        safeToDisplay: true,
      });
    }
  } catch {
    meta.warnings.push("Lifecycle timeline read could not complete.");
  }

  // Operational incidents + escalations + security events (with safe actor masking).
  try {
    const [incidents, escalations, security] = await Promise.all([
      prisma.operationalIncident.findMany({
        where: {
          ...workspaceIncidentWhereWith(teamId, incidentInReach(reach)),
          firstSeenAtUtc: { gte: since },
        },
        orderBy: { firstSeenAtUtc: "desc" },
        take: 10,
        select: {
          id: true,
          title: true,
          category: true,
          severity: true,
          runbookSlug: true,
          firstSeenAtUtc: true,
        },
      }),
      // The same shared list the operational timeline reads.
      Promise.resolve(opsCounters.recentEscalations),
      // PRO-N1C-01 — never read for a caller without audit.read.
      (canReadSecurity ? prisma.securityEvent : { findMany: async () => [] as never[] }).findMany({
        where: {
          teamId,
          severity: { in: ["WARNING", "HIGH"] },
          createdAt: { gte: since },
        },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          eventType: true,
          severity: true,
          userId: true,
          createdAt: true,
        },
      }),
    ]);
    for (const i of incidents) {
      events.push({
        id: `incident:${i.id}`,
        type: "incident_opened",
        family: "incident",
        timestamp: i.firstSeenAtUtc.toISOString(),
        severity: (i.severity === "CRITICAL"
          ? "critical"
          : i.severity === "HIGH"
            ? "high"
            : "warning") as SeverityTone,
        actor: "system",
        entityType: "incident",
        entityId: i.id,
        caseId: null,
        evidenceId: null,
        operationalMeaning: `Incident · ${i.category} · ${i.title}`,
        route: `/operations?incident=${encodeURIComponent(i.id)}`, // PRO-N1C-02
        sourceTable: "OperationalIncident",
        confidence: "direct",
        safeToDisplay: true,
      });
    }
    for (const e of escalations) {
      events.push({
        id: `escalation:${e.id}`,
        type: "escalation_opened",
        family: "review",
        timestamp: e.createdAt.toISOString(),
        severity: (e.severity === "CRITICAL"
          ? "critical"
          : e.severity === "HIGH"
            ? "high"
            : "warning") as SeverityTone,
        actor: null,
        entityType: "escalation",
        entityId: e.id,
        caseId: null,
        evidenceId: null,
        operationalMeaning: `Escalation · ${String(e.reason)}`,
        route: "/reviewer-ops/escalations",
        sourceTable: "ReviewEscalation",
        confidence: "direct",
        safeToDisplay: true,
      });
    }
    for (const s of security) {
      events.push({
        id: `sec:${s.id}`,
        type: s.eventType,
        family: "security",
        timestamp: s.createdAt.toISOString(),
        severity: (s.severity === "HIGH" ? "high" : "warning") as SeverityTone,
        actor: s.userId ? s.userId.slice(0, 8) : "anonymous",
        entityType: "security_event",
        entityId: s.id,
        caseId: null,
        evidenceId: null,
        operationalMeaning: `Security · ${s.eventType}`,
        route: "/security-center",
        sourceTable: "SecurityEvent",
        confidence: "direct",
        safeToDisplay: true,
      });
    }
  } catch {
    meta.warnings.push("Incident/escalation/security timeline read could not complete.");
  }

  events.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  // PRO-N1C-01 — no security-family event (from any source, the projection
  // included) reaches a caller without audit.read.
  const visible = canReadSecurity ? events : events.filter((e) => e.family !== "security");
  return {
    meta,
    events: visible.slice(0, RECONSTRUCTED_TIMELINE_LIMIT),
  };
}

// ---------------------------------------------------------------------------
// Deep Integrity Watch (TSA / OTS / verificationStatus signals + sourceFields)
// ---------------------------------------------------------------------------

export type DeepIntegritySignal = {
  evidenceId: string;
  title: string;
  reasonCode:
    | "INTEGRITY_REVIEW_REQUIRED"
    | "INTEGRITY_FAILED"
    | "TSA_UNAVAILABLE"
    | "OTS_UNAVAILABLE"
    | "OTS_FAILED"
    | "PACKAGE_BUT_NO_REPORT"
    | "REPORT_FINALIZED_NO_PACKAGE_AGED"
    | "PACKAGE_BLOCKED";
  severity: SeverityTone;
  detectedAt: string;
  sourceFields: string[];
  confidence: Confidence;
  explanation: string;
  recommendedAction: string;
  href: string;
  /** Phase 32.8C++++++ — TSA timestamp intelligence from
   *  EvidenceIntegritySnapshot. Null when the snapshot is absent. */
  tsaTimestampIntelligence?: {
    /** "PARSED" | "UNAVAILABLE" | "FAILED" — null when no snapshot row exists. */
    parseStatus: string | null;
    parseErrorCode: string | null;
    issuerCommonName: string | null;
    issuerOrganization: string | null;
    policyOid: string | null;
    parsedAtUtc: string | null;
  };
};

const DEEP_INTEGRITY_LIMIT = 24;
const REPORT_BUT_NO_PACKAGE_AGE_HOURS = 6;

async function runDeepIntegrityWatch(
  teamId: string,
  pop: WorkspacePopulation,
  reach: ViewerReach,
): Promise<{ meta: SectionMeta; items: DeepIntegritySignal[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "tsa_issuer_real_parsing (worker-side ASN.1 TSA parser not yet deployed; EvidenceIntegritySnapshot.tsaParseStatus surfaces 'UNAVAILABLE' instead of fabricated issuer data)",
    ],
    sourceSummary: [
      "EvidenceIntegritySnapshot (Phase 32.8C++++ + 32.8C+++++ — bounded advisory snapshot, TSA issuer columns)",
      "Evidence (verificationStatus, tsaTokenBase64, tsaGenTimeUtc, tsaSerialNumber, otsStatus)",
      "Report",
      "VerificationPackage",
    ],
  };
  const items: DeepIntegritySignal[] = [];

  // Phase 32.8C++++ — prefer the persisted snapshot when present.
  // Lazy backfill on first read: if no rows exist, populate from real
  // Evidence + TSA + OTS columns then continue with the live
  // derivation below. The snapshot write is advisory — failures here
  // never block the dashboard.
  try {
    const snapshots = (
      await listWorkspaceIntegritySnapshots({
        teamId,
        limit: DEEP_INTEGRITY_LIMIT,
      })
    ).filter((s) => !reach.hidden.evidenceIds.includes(s.evidenceId));
    /*
     * AN EMPTY LIST IS NOT AN EMPTY TABLE.
     *
     * This branch used `snapshots.length === 0` as "no rows exist yet", but
     * the list above narrows to REVIEW_REQUIRED and FAILED — the signals an
     * operator has to action. A workspace whose evidence is all healthy
     * therefore returns an empty list forever, the backfill re-ran on every
     * read, and the rows it wrote could never satisfy the guard because
     * healthy rows are exactly what the list excludes.
     *
     * Measured before this fix: 21 INSERTs into evidence_integrity_snapshots
     * on every load of Home, repeating identically on the next load and the
     * one after.
     */
    const needsBackfill =
      snapshots.length === 0 && !(await hasWorkspaceIntegritySnapshots({ teamId }));
    if (needsBackfill) {
      // Lazy backfill — small bounded slice. Wrapped in try/catch so
      // a failure never blocks the rest of the engine.
      try {
        await backfillIntegritySnapshots({ teamId, limit: 100 });
      } catch {
        meta.warnings.push(
          "EvidenceIntegritySnapshot lazy-backfill could not complete; falling back to live derivation.",
        );
      }
    } else {
      for (const s of snapshots) {
        const failed = s.overallStatus === "FAILED";
        const reason: DeepIntegritySignal["reasonCode"] = failed
          ? "INTEGRITY_FAILED"
          : "INTEGRITY_REVIEW_REQUIRED";
        items.push({
          evidenceId: s.evidenceId,
          title: `Evidence ${s.evidenceId.slice(0, 8)}`,
          reasonCode: reason,
          severity: failed ? "critical" : "high",
          detectedAt: s.computedAtUtc,
          sourceFields: [
            "EvidenceIntegritySnapshot.overallStatus",
            "EvidenceIntegritySnapshot.reasonCodes",
            "EvidenceIntegritySnapshot.tsaParseStatus",
          ],
          confidence: "direct",
          explanation: failed
            ? "Worker integrity classifier marked this evidence FAILED. Operator review is required."
            : "Worker integrity classifier flagged this evidence for review.",
          recommendedAction:
            "Open the evidence detail and consult the integrity panel.",
          href: `/evidence/${s.evidenceId}`,
          tsaTimestampIntelligence: {
            parseStatus: s.tsaParseStatus,
            parseErrorCode: s.tsaParseErrorCode,
            issuerCommonName: s.tsaIssuerCommonName,
            issuerOrganization: s.tsaIssuerOrganization,
            policyOid: s.tsaPolicyOid,
            parsedAtUtc: s.tsaParsedAtUtc,
          },
        });
      }
    }
  } catch {
    meta.warnings.push(
      "EvidenceIntegritySnapshot read could not complete; falling back to live derivation.",
    );
  }

  try {
    // verificationStatus = REVIEW_REQUIRED / FAILED
    const reviewRequired = await prisma.evidence.findMany({
      where: {
        AND: [pop.activeEvidence],
        verificationStatus: { in: ["REVIEW_REQUIRED", "FAILED"] },
      },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        verificationStatus: true,
        updatedAt: true,
      },
    });
    for (const r of reviewRequired) {
      const failed = r.verificationStatus === "FAILED";
      items.push({
        evidenceId: r.id,
        title: evidenceRecordName(r) ?? "Untitled evidence",
        reasonCode: failed ? "INTEGRITY_FAILED" : "INTEGRITY_REVIEW_REQUIRED",
        severity: failed ? "critical" : "high",
        detectedAt: r.updatedAt.toISOString(),
        sourceFields: ["Evidence.verificationStatus"],
        confidence: "direct",
        explanation: failed
          ? "Worker integrity classifier marked this evidence FAILED. Operator review is required."
          : "Worker integrity classifier flagged this evidence for review.",
        recommendedAction:
          "Open the evidence detail and consult the integrity panel.",
        href: `/evidence/${r.id}`,
      });
    }

    // TSA unavailable for finalized evidence (REPORTED but no tsaTokenBase64).
    const tsaUnavailable = await prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        status: "REPORTED",
        tsaTokenBase64: null,
      },
      orderBy: { updatedAt: "desc" },
      take: 6,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        updatedAt: true,
      },
    });
    for (const r of tsaUnavailable) {
      items.push({
        evidenceId: r.id,
        title: evidenceRecordName(r) ?? "Untitled evidence",
        reasonCode: "TSA_UNAVAILABLE",
        severity: "warning",
        detectedAt: r.updatedAt.toISOString(),
        sourceFields: ["Evidence.tsaTokenBase64", "Evidence.status"],
        confidence: "direct",
        explanation:
          "Evidence is REPORTED but no TSA token was recorded. Timestamp signal is unavailable for this record.",
        recommendedAction:
          "Confirm the TSA pipeline is healthy and reprocess if required.",
        href: `/evidence/${r.id}`,
      });
    }

    // OTS unavailable / failed. (2026-10-13) Each candidate's state is the
    // ONE OTS authority (resolveRecordOtsAnchoring over the stored proof): a
    // FAILED proof or unreadable proof material is listed; PENDING (Bitcoin
    // has not confirmed yet) and ANCHORED are not defects and are skipped.
    const otsCandidates = await prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        status: "REPORTED",
        OR: [
          { otsStatus: { in: ["FAILED", "ANCHORED"] } },
          { otsStatus: "PENDING", otsProofBase64: null },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 24,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        updatedAt: true,
        ...OTS_ANCHORING_RECORD_SELECT,
      },
    });
    const otsUnavailable = otsCandidates
      .map((r) => ({ ...r, otsState: resolveRecordOtsAnchoring(r).state }))
      .filter((r) => r.otsState === "FAILED" || r.otsState === "UNAVAILABLE")
      .slice(0, 6);
    for (const r of otsUnavailable) {
      const failed = r.otsState === "FAILED";
      items.push({
        evidenceId: r.id,
        title: evidenceRecordName(r) ?? "Untitled evidence",
        reasonCode: failed ? "OTS_FAILED" : "OTS_UNAVAILABLE",
        severity: failed ? "high" : "warning",
        detectedAt: r.updatedAt.toISOString(),
        sourceFields: ["Evidence.otsStatus", "Evidence.status"],
        confidence: "direct",
        explanation: failed
          ? "Bitcoin anchoring failed for this finalized record. Anchor signal requires reprocessing."
          : "The OpenTimestamps proof material for this finalized record cannot currently be read.",
        recommendedAction:
          "Confirm the OTS pipeline is healthy and reprocess if required.",
        href: `/evidence/${r.id}`,
      });
    }

    // REPORTED for > N hours without a package.
    const cutoff = new Date(
      Date.now() - REPORT_BUT_NO_PACKAGE_AGE_HOURS * 60 * 60 * 1000,
    );
    const reportFinalizedNoPackage = await prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        status: "REPORTED",
        updatedAt: { lt: cutoff },
        verificationPackages: { none: primaryPublishedPackageWhere() },
      },
      orderBy: { updatedAt: "asc" },
      take: 6,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        updatedAt: true,
      },
    });
    for (const r of reportFinalizedNoPackage) {
      items.push({
        evidenceId: r.id,
        title: evidenceRecordName(r) ?? "Untitled evidence",
        reasonCode: "REPORT_FINALIZED_NO_PACKAGE_AGED",
        severity: "warning",
        detectedAt: r.updatedAt.toISOString(),
        sourceFields: ["Evidence.status", "VerificationPackage relation"],
        confidence: "direct",
        explanation: `Evidence has been REPORTED for more than ${REPORT_BUT_NO_PACKAGE_AGE_HOURS}h without a verification package row.`,
        recommendedAction:
          "Confirm the package generator is healthy and reprocess if required.",
        href: `/evidence/${r.id}`,
      });
    }

    // Package blocked.
    const sample = await prisma.evidence.findMany({
      where: {
        AND: [pop.evidence],
        status: { in: ["SIGNED", "REPORTED"] },
      },
      take: 400,
      select: {
        id: true,
        title: true,
        displayFileName: true,
        originalFileName: true,
        updatedAt: true,
        verificationPackageMetadata: true,
      },
    });
    for (const row of sample) {
      const m = row.verificationPackageMetadata as Record<
        string,
        unknown
      > | null;
      if (m && m.blocked === true) {
        items.push({
          evidenceId: row.id,
          title: evidenceRecordName(row) ?? "Untitled evidence",
          reasonCode: "PACKAGE_BLOCKED",
          severity: "high",
          detectedAt: row.updatedAt.toISOString(),
          sourceFields: ["Evidence.verificationPackageMetadata.blocked"],
          confidence: "direct",
          explanation:
            "Package generation was blocked by governance gate. The block reason is recorded in the metadata blob.",
          recommendedAction:
            "Open the evidence detail and review the governance block reason.",
          href: `/evidence/${row.id}`,
        });
      }
      if (items.length >= DEEP_INTEGRITY_LIMIT * 2) break;
    }
  } catch {
    return { meta: { ...meta, status: "unavailable" }, items: [] };
  }
  return { meta, items: items.slice(0, DEEP_INTEGRITY_LIMIT * 2) };
}

// ---------------------------------------------------------------------------
// Access Security Classifier (SecurityEvent → categorized anomaly)
// ---------------------------------------------------------------------------

export type SecurityAnomalyCategory =
  | "repeated_failed_access"
  | "blocked_export_attempt"
  | "api_credential_change"
  | "webhook_failure_spike"
  | "admin_role_change"
  | "step_up_failed"
  | "permission_denied_burst"
  | "uncategorized";

export type ClassifiedSecurityAnomaly = {
  category: SecurityAnomalyCategory;
  severity: SeverityTone;
  eventType: string;
  count: number;
  timeWindow: string;
  userId: string | null;
  firstSeen: string;
  lastSeen: string;
  explanation: string;
  recommendedAction: string;
  sourceTable: string;
};

function classifySecurityEventType(eventType: string): SecurityAnomalyCategory {
  const t = eventType.toLowerCase();
  if (t.includes("login_failed") || t.includes("auth_failed") || t.includes("failed_login"))
    return "repeated_failed_access";
  if (t.includes("permission_denied")) return "permission_denied_burst";
  if (t.includes("step_up_failed") || t.includes("stepup_failed"))
    return "step_up_failed";
  if (t.includes("export") && (t.includes("block") || t.includes("denied")))
    return "blocked_export_attempt";
  if (t.includes("api_credential") || t.includes("api_key"))
    return "api_credential_change";
  if (t.includes("webhook") && (t.includes("fail") || t.includes("error")))
    return "webhook_failure_spike";
  if (t.includes("admin_role") || t.includes("role_change"))
    return "admin_role_change";
  return "uncategorized";
}

async function runAccessSecurityClassifier(
  teamId: string,
): Promise<{ meta: SectionMeta; anomalies: ClassifiedSecurityAnomaly[] }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "ml_anomaly_score (no ML pipeline; classifier is rule-based on eventType strings)",
      "geo_login_pattern (no geo enrichment column)",
      "device_fingerprint (no device fingerprint column on SecurityEvent)",
    ],
    sourceSummary: [
      "AccessAnomaly (Phase 32.8C++++ — persisted classifier output)",
      "SecurityEvent (last 24h, severity in WARNING|HIGH)",
    ],
  };

  // Phase 32.8C++++ — prefer persisted AccessAnomaly rows. If the
  // table is empty for this workspace, run the classifier lazily to
  // populate it. Classifier failures never block the dashboard.
  try {
    const persisted = await listWorkspaceAccessAnomalies({
      teamId,
      limit: 16,
    });
    if (persisted.length === 0) {
      try {
        await runClassifierForWorkspace({ teamId });
      } catch {
        meta.warnings.push(
          "AccessAnomaly classifier lazy-run could not complete; falling back to live grouping.",
        );
      }
      // Re-read after the lazy classifier run.
      const refreshed = await listWorkspaceAccessAnomalies({
        teamId,
        limit: 16,
      });
      if (refreshed.length > 0) {
        return {
          meta,
          anomalies: refreshed.map((r) => ({
            category: r.category as ClassifiedSecurityAnomaly["category"],
            severity: (r.severity === "HIGH" || r.severity === "CRITICAL"
              ? "high"
              : "warning") as SeverityTone,
            eventType: r.sampleEventType,
            count: r.count,
            timeWindow: "24h",
            userId: r.actorUserId,
            firstSeen: r.windowStartUtc,
            lastSeen: r.windowEndUtc,
            explanation:
              r.summary ??
              "Classified security anomaly persisted by the dashboard classifier.",
            recommendedAction: recommendAnomalyAction(
              r.category as ClassifiedSecurityAnomaly["category"],
            ),
            sourceTable: "AccessAnomaly",
          })),
        };
      }
    } else {
      return {
        meta,
        anomalies: persisted.map((r) => ({
          category: r.category as ClassifiedSecurityAnomaly["category"],
          severity: (r.severity === "HIGH" || r.severity === "CRITICAL"
            ? "high"
            : "warning") as SeverityTone,
          eventType: r.sampleEventType,
          count: r.count,
          timeWindow: "24h",
          userId: r.actorUserId,
          firstSeen: r.windowStartUtc,
          lastSeen: r.windowEndUtc,
          explanation:
            r.summary ??
            "Classified security anomaly persisted by the dashboard classifier.",
          recommendedAction: recommendAnomalyAction(
            r.category as ClassifiedSecurityAnomaly["category"],
          ),
          sourceTable: "AccessAnomaly",
        })),
      };
    }
  } catch {
    meta.warnings.push(
      "AccessAnomaly read could not complete; falling back to live grouping.",
    );
  }

  try {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await prisma.securityEvent.findMany({
      where: {
        teamId,
        severity: { in: ["WARNING", "HIGH"] },
        createdAt: { gte: since24h },
      },
      orderBy: { createdAt: "asc" },
      take: 500,
      select: {
        eventType: true,
        severity: true,
        userId: true,
        createdAt: true,
      },
    });
    // Group by (category, userId, eventType) — bursts.
    const grouped = new Map<
      string,
      {
        category: SecurityAnomalyCategory;
        severity: SeverityTone;
        eventType: string;
        userId: string | null;
        count: number;
        firstSeen: Date;
        lastSeen: Date;
      }
    >();
    for (const r of rows) {
      const category = classifySecurityEventType(r.eventType);
      const key = `${category}|${r.userId ?? "anon"}|${r.eventType}`;
      const sev: SeverityTone =
        r.severity === "HIGH" ? "high" : "warning";
      const entry = grouped.get(key);
      if (entry) {
        entry.count += 1;
        if (r.createdAt > entry.lastSeen) entry.lastSeen = r.createdAt;
        if (r.createdAt < entry.firstSeen) entry.firstSeen = r.createdAt;
        if (
          sev === "high" ||
          (entry.severity !== "high" && sev === "warning")
        ) {
          entry.severity = sev;
        }
      } else {
        grouped.set(key, {
          category,
          severity: sev,
          eventType: r.eventType,
          userId: r.userId,
          count: 1,
          firstSeen: r.createdAt,
          lastSeen: r.createdAt,
        });
      }
    }

    const anomalies: ClassifiedSecurityAnomaly[] = [];
    for (const v of grouped.values()) {
      if (v.category === "uncategorized" && v.count < 3) continue;
      anomalies.push({
        category: v.category,
        severity: v.severity,
        eventType: v.eventType,
        count: v.count,
        timeWindow: "24h",
        userId: v.userId,
        firstSeen: v.firstSeen.toISOString(),
        lastSeen: v.lastSeen.toISOString(),
        explanation: describeAnomalyCategory(v.category, v.count),
        recommendedAction: recommendAnomalyAction(v.category),
        sourceTable: "SecurityEvent",
      });
    }
    anomalies.sort((a, b) => b.count - a.count);
    return { meta, anomalies: anomalies.slice(0, 16) };
  } catch {
    return { meta: { ...meta, status: "unavailable" }, anomalies: [] };
  }
}

function describeAnomalyCategory(
  c: SecurityAnomalyCategory,
  count: number,
): string {
  switch (c) {
    case "repeated_failed_access":
      return `${count} failed access events recorded in 24h.`;
    case "blocked_export_attempt":
      return `${count} blocked export attempts in 24h.`;
    case "api_credential_change":
      return `${count} API credential change event(s) in 24h.`;
    case "webhook_failure_spike":
      return `${count} webhook failure event(s) in 24h.`;
    case "admin_role_change":
      return `${count} admin role-change event(s) in 24h.`;
    case "step_up_failed":
      return `${count} step-up authentication failure(s) in 24h.`;
    case "permission_denied_burst":
      return `${count} permission-denied event(s) in 24h.`;
    case "uncategorized":
      return `${count} security event(s) outside the classified catalog in 24h.`;
  }
}

function recommendAnomalyAction(c: SecurityAnomalyCategory): string {
  switch (c) {
    case "repeated_failed_access":
      return "Review the affected user and consider an identity check.";
    case "blocked_export_attempt":
      return "Confirm whether the export was legitimately blocked by governance.";
    case "api_credential_change":
      return "Confirm the credential change was authorized.";
    case "webhook_failure_spike":
      return "Inspect the webhook endpoint and recent deliveries.";
    case "admin_role_change":
      return "Confirm the admin role change was authorized.";
    case "step_up_failed":
      return "Review the failed step-up challenge and verify operator identity.";
    case "permission_denied_burst":
      return "Review the access pattern and confirm the user's role assignment.";
    case "uncategorized":
      return "Review the event in the Security Center for context.";
  }
}

// ---------------------------------------------------------------------------
// Queue / Worker Telemetry (heartbeat freshness from SecurityEvent + DB queues)
// ---------------------------------------------------------------------------

export type QueueWorkerTelemetry = {
  reconcileLastRunAtUtc: string | null;
  reconcileFreshnessHours: number | null;
  reconcileHealth: "FRESH" | "STALE" | "UNAVAILABLE";
  reviewQueueDepth: number;
  reportQueuePending: number;
  packageQueuePending: number;
  oldestQueuedAgeHours: number | null;
  /** Phase 32.8C+++++ — persisted queue snapshots (BullMQ or DB-derived). */
  queueSnapshots: Array<{
    queueName: string;
    queueDomain: string;
    waitingCount: number;
    activeCount: number;
    delayedCount: number;
    failedCount: number;
    retryCount: number;
    stalledCount: number;
    sampledAtUtc: string;
    source: string;
  }>;
  /** Phase 32.8C+++++ — persisted worker heartbeat per workerKind. */
  workerHeartbeats: Array<{
    workerId: string;
    workerKind: string;
    status: string;
    heartbeatAtUtc: string;
    ageSeconds: number;
    lastErrorCode: string | null;
    processedCount: number | null;
    failedCount: number | null;
  }>;
};

async function runQueueWorkerTelemetry(
  teamId: string,
  scope: WorkspaceScope,
  pop: WorkspacePopulation,
  counters: ReviewQueueCounters,
  evidenceCounters: EvidenceCounters,
  reach: ViewerReach,
): Promise<{ meta: SectionMeta; data: QueueWorkerTelemetry }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "SecurityEvent(eventType=reviewer_reconcile_run)",
      "EvidenceReviewWorkflow",
      "Evidence",
    ],
  };
  // OPS-001 / OPS-010 — NO TELEMETRY IS WRITTEN OR READ HERE.
  //
  // This GET used to lazy-write "DB-derived queue snapshots" for the
  // workspace whenever it found none from the last four hours, and those rows
  // were then read by Operations as "the queue telemetry sampler" — so a
  // workspace's worker health was a measure of when somebody last opened this
  // page. It also returned the global worker heartbeats (worker ids, status)
  // to every workspace member. Worker and queue health are PLATFORM facts and
  // live in the platform control plane; a page visit never produces them.
  const queueSnapshots: QueueWorkerTelemetry["queueSnapshots"] = [];
  const workerHeartbeats: QueueWorkerTelemetry["workerHeartbeats"] = [];
  try {
    const heartbeat = await prisma.securityEvent.findFirst({
      where: { teamId, eventType: "reviewer_reconcile_run" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const heartbeatAtUtc = heartbeat?.createdAt ?? null;
    const heartbeatHours = heartbeatAtUtc
      ? (Date.now() - heartbeatAtUtc.getTime()) / 60 / 60 / 1000
      : null;
    const reconcileHealth: "FRESH" | "STALE" | "UNAVAILABLE" =
      heartbeatHours === null
        ? "UNAVAILABLE"
        : heartbeatHours <= 1
          ? "FRESH"
          : "STALE";

    const [
      reviewQueueDepth,
      reportQueuePending,
      packageQueuePending,
      oldestQueued,
    ] = await Promise.all([
      // Same number again; the guard stays, the query does not.
      Promise.resolve(scope === "SHARED" ? counters.inStatus(["QUEUED"]) : 0),
      // Both already in the snapshot; the shape of the array is preserved.
      Promise.resolve(evidenceCounters.signedWithoutReport),
      Promise.resolve(evidenceCounters.reportedWithoutPackage),
      scope === "SHARED"
        ? prisma.evidenceReviewWorkflow.findFirst({
            where: { teamId,
        AND: [{ evidence: reach.evidence }], status: "QUEUED" },
            orderBy: { createdAt: "asc" },
            select: { createdAt: true },
          })
        : Promise.resolve(null),
      // OPS-002 — the "retry storm" count (conditions re-observed five times)
      // is retired: it measured nothing about queues.
    ]);

    const oldestQueuedAgeHours = oldestQueued
      ? (Date.now() - oldestQueued.createdAt.getTime()) / 60 / 60 / 1000
      : null;

    return {
      meta,
      data: {
        reconcileLastRunAtUtc: heartbeatAtUtc?.toISOString() ?? null,
        reconcileFreshnessHours:
          heartbeatHours !== null
            ? Number(heartbeatHours.toFixed(2))
            : null,
        reconcileHealth,
        reviewQueueDepth,
        reportQueuePending,
        packageQueuePending,
        oldestQueuedAgeHours:
          oldestQueuedAgeHours !== null
            ? Number(oldestQueuedAgeHours.toFixed(2))
            : null,
        queueSnapshots,
        workerHeartbeats,
      },
    };
  } catch {
    return {
      meta: { ...meta, status: "unavailable" },
      data: {
        reconcileLastRunAtUtc: null,
        reconcileFreshnessHours: null,
        reconcileHealth: "UNAVAILABLE",
        reviewQueueDepth: 0,
        reportQueuePending: 0,
        packageQueuePending: 0,
        oldestQueuedAgeHours: null,
        queueSnapshots,
        workerHeartbeats,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Coordination Signals (escalations w/o owner + annotations + legal notes)
// ---------------------------------------------------------------------------

export type CoordinationSignal = {
  id: string;
  signalType:
    | "escalation_unassigned"
    | "annotation_requires_review"
    | "annotation_unresolved"
    | "reviewer_comment_unresolved"
    | "case_comment_unresolved"
    | "legal_note_pending"
    | "review_without_recent_activity";
  severity: SeverityTone;
  reasonCode: string;
  entityId: string;
  entityType: "escalation" | "evidence" | "review_workflow" | "case";
  detectedAt: string;
  explanation: string;
  route: string;
};

export type CoordinationBacklog = {
  caseCommentOpenCount: number;
  caseCommentResolvedCount: number;
  caseCommentStaleOpenCount: number;
  reviewerCommentOpenCount: number;
  annotationOpenCount: number;
};

async function runCoordinationSignals(
  teamId: string,
  scope: WorkspaceScope,
  reach: ViewerReach,
): Promise<{
  meta: SectionMeta;
  signals: CoordinationSignal[];
  backlog: CoordinationBacklog;
}> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "ReviewEscalation(acknowledgedByUserId IS NULL)",
      "EvidenceAnnotation(resolvedAtUtc IS NULL — Phase 32.8C++++)",
      "EvidenceReviewerComment(resolvedAtUtc IS NULL — Phase 32.8C++++)",
      "CaseComment(resolvedAtUtc IS NULL — Phase 32.8C+++++)",
      "EvidenceLegalNote",
      "EvidenceReviewWorkflow(updatedAt stale)",
    ],
  };
  const emptyBacklog: CoordinationBacklog = {
    caseCommentOpenCount: 0,
    caseCommentResolvedCount: 0,
    caseCommentStaleOpenCount: 0,
    reviewerCommentOpenCount: 0,
    annotationOpenCount: 0,
  };
  if (scope === "SINGLE_OCCUPANT") {
    return {
      meta: { ...meta, status: "not_applicable" },
      signals: [],
      backlog: emptyBacklog,
    };
  }
  const signals: CoordinationSignal[] = [];
  // Backlog counts from Phase 32.8C++++ + Phase 32.8C+++++ resolved-tracking
  // columns. Each query is wrapped — a single failure degrades that count
  // to 0 without breaking the whole section.
  const [
    caseCommentBacklog,
    reviewerCommentOpen,
    annotationOpen,
  ] = await Promise.all([
    getWorkspaceCaseCommentBacklog({ teamId, staleAfterDays: 14 }),
    prisma.evidenceReviewerComment
      .count({
        where: { evidence: { teamId, AND: [reach.evidence] }, resolvedAtUtc: null },
      })
      .catch(() => 0),
    prisma.evidenceAnnotation
      .count({
        where: { evidence: { teamId, AND: [reach.evidence] }, resolvedAtUtc: null },
      })
      .catch(() => 0),
  ]);
  const backlog: CoordinationBacklog = {
    caseCommentOpenCount: caseCommentBacklog.openCount,
    caseCommentResolvedCount: caseCommentBacklog.resolvedCount,
    caseCommentStaleOpenCount: caseCommentBacklog.staleOpenCount,
    reviewerCommentOpenCount: reviewerCommentOpen,
    annotationOpenCount: annotationOpen,
  };
  try {
    // Unresolved reviewer comments — surface the oldest ones as signals.
    const unresolvedReviewerComments = await prisma.evidenceReviewerComment
      .findMany({
        where: { evidence: { teamId, AND: [reach.evidence] }, resolvedAtUtc: null },
        orderBy: { createdAt: "asc" },
        take: 6,
        select: { id: true, evidenceId: true, createdAt: true },
      })
      .catch(() => []);
    for (const c of unresolvedReviewerComments) {
      signals.push({
        id: `unresolved_rc:${c.id}`,
        signalType: "reviewer_comment_unresolved",
        severity: "warning",
        reasonCode: "REVIEWER_COMMENT_UNRESOLVED",
        entityId: c.evidenceId,
        entityType: "evidence",
        detectedAt: c.createdAt.toISOString(),
        explanation: "Reviewer comment recorded but not marked resolved.",
        route: `/evidence/${c.evidenceId}`,
      });
    }
    // Unresolved annotations.
    const unresolvedAnnotations = await prisma.evidenceAnnotation
      .findMany({
        where: { evidence: { teamId, AND: [reach.evidence] }, resolvedAtUtc: null },
        orderBy: { createdAt: "asc" },
        take: 6,
        select: { id: true, evidenceId: true, createdAt: true },
      })
      .catch(() => []);
    for (const a of unresolvedAnnotations) {
      signals.push({
        id: `unresolved_ann:${a.id}`,
        signalType: "annotation_unresolved",
        severity: "warning",
        reasonCode: "ANNOTATION_UNRESOLVED",
        entityId: a.evidenceId,
        entityType: "evidence",
        detectedAt: a.createdAt.toISOString(),
        explanation: "Annotation recorded but not marked resolved.",
        route: `/evidence/${a.evidenceId}`,
      });
    }
    // Unresolved case-level comments.
    const unresolvedCaseComments = await prisma.caseComment
      .findMany({
        where: { teamId, resolvedAtUtc: null },
        orderBy: { createdAt: "asc" },
        take: 6,
        select: { id: true, caseId: true, createdAt: true },
      })
      .catch(() => []);
    for (const c of unresolvedCaseComments) {
      signals.push({
        id: `unresolved_cc:${c.id}`,
        signalType: "case_comment_unresolved",
        severity: "warning",
        reasonCode: "CASE_COMMENT_UNRESOLVED",
        entityId: c.caseId,
        entityType: "case",
        detectedAt: c.createdAt.toISOString(),
        explanation: "Case-level comment recorded but not marked resolved.",
        route: `/cases/${c.caseId}`,
      });
    }
    // Unowned open escalations.
    const unowned = await prisma.reviewEscalation.findMany({
      where: { teamId,
        AND: [{ workflow: { evidence: reach.evidence } }], status: "OPEN", acknowledgedByUserId: null },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, severity: true, createdAt: true, reason: true },
    });
    for (const e of unowned) {
      signals.push({
        id: `unowned_esc:${e.id}`,
        signalType: "escalation_unassigned",
        severity: (e.severity === "CRITICAL"
          ? "critical"
          : e.severity === "HIGH"
            ? "high"
            : "warning") as SeverityTone,
        reasonCode: "ESCALATION_UNASSIGNED",
        entityId: e.id,
        entityType: "escalation",
        detectedAt: e.createdAt.toISOString(),
        explanation: `Open escalation has no acknowledging user · ${String(e.reason)}.`,
        route: "/reviewer-ops/escalations",
      });
    }
    // Recent annotations (assumed to require review on creation; we surface
    // recent ones as coordination signals — no dedicated "resolved" column).
    const annotations = await prisma.evidenceAnnotation
      .findMany({
        where: { evidence: { teamId, AND: [reach.evidence] } },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: { id: true, evidenceId: true, createdAt: true },
      })
      .catch(() => []);
    for (const a of annotations) {
      signals.push({
        id: `ann:${a.id}`,
        signalType: "annotation_requires_review",
        severity: "info",
        reasonCode: "ANNOTATION_NEW",
        entityId: a.evidenceId,
        entityType: "evidence",
        detectedAt: a.createdAt.toISOString(),
        explanation:
          "A new annotation was recorded; resolution tracking is not yet modeled in this workspace.",
        route: `/evidence/${a.evidenceId}`,
      });
    }
    // Recent legal notes.
    const legalNotes = await prisma.evidenceLegalNote
      .findMany({
        where: { evidence: { teamId, AND: [reach.evidence] } },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: { id: true, evidenceId: true, createdAt: true, noteType: true },
      })
      .catch(() => []);
    for (const n of legalNotes) {
      signals.push({
        id: `legal_note:${n.id}`,
        signalType: "legal_note_pending",
        severity: "info",
        reasonCode: `LEGAL_NOTE_${String(n.noteType).toUpperCase()}`,
        entityId: n.evidenceId,
        entityType: "evidence",
        detectedAt: n.createdAt.toISOString(),
        explanation: `Legal note · ${String(n.noteType)}`,
        route: `/evidence/${n.evidenceId}`,
      });
    }
    // Review workflows with no recent activity (assigned but stale).
    const stale = await prisma.evidenceReviewWorkflow.findMany({
      where: {
        teamId,
        AND: [{ evidence: reach.evidence }],
        status: { in: ["ASSIGNED", "IN_REVIEW", "NEEDS_INFO"] },
        updatedAt: {
          lt: new Date(Date.now() - STALLED_REVIEW_HOURS * 60 * 60 * 1000),
        },
      },
      orderBy: { updatedAt: "asc" },
      take: 6,
      select: { id: true, evidenceId: true, updatedAt: true },
    });
    for (const r of stale) {
      signals.push({
        id: `stale_rev:${r.id}`,
        signalType: "review_without_recent_activity",
        severity: "warning",
        reasonCode: "REVIEW_NO_RECENT_ACTIVITY",
        entityId: r.id,
        entityType: "review_workflow",
        detectedAt: r.updatedAt.toISOString(),
        explanation: `Assigned review workflow has not been touched in ${STALLED_REVIEW_HOURS}h+.`,
        route: `/evidence/${r.evidenceId}`,
      });
    }
  } catch {
    return {
      meta: { ...meta, status: "unavailable" },
      signals: [],
      backlog,
    };
  }
  return { meta, signals: signals.slice(0, 16), backlog };
}

// ---------------------------------------------------------------------------
// Predictive Risk Forecast (deterministic heuristics — no ML/AI)
// ---------------------------------------------------------------------------

export type PredictiveRiskForecast = {
  id: string;
  forecastType:
    | "sla_breach_imminent"
    | "reviewer_capacity_breach"
    | "report_pipeline_degradation"
    | "package_pipeline_degradation"
    | "governance_pressure_rising"
    | "audit_readiness_gap";
  severity: SeverityTone;
  reason: string;
  likelyImpact: string;
  recommendedAction: string;
  confidence: "low" | "medium" | "high";
  evidenceCount: number;
  caseCount: number;
};

function runPredictiveRisk(input: {
  reviewer: CommandCenterEnvelope["sections"]["reviewerOrchestration"];
  governance: CommandCenterEnvelope["sections"]["governancePosture"];
  pipeline: CommandCenterEnvelope["sections"]["pipelineDetail"];
  audit: CommandCenterEnvelope["sections"]["auditReadiness"];
}): { meta: SectionMeta; forecasts: PredictiveRiskForecast[] } {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [
      "ml_probability_model (no ML in scope; this is deterministic heuristic forecast)",
      "historical_trend_baseline (only last 7d + prev 7d windows; no longer baseline persisted)",
    ],
    sourceSummary: [
      "ReviewerOrchestration (overdueCount, dueSoonCount, completedLast7dCount vs completedPrev7dCount)",
      "GovernancePosture (policyConflictsCount, blockedExportsCount)",
      "PipelineDetail (reports/packages failed/blocked counts)",
      "AuditReadiness (severity != info counters)",
      "OperationalIncident (retry storms)",
    ],
  };
  const forecasts: PredictiveRiskForecast[] = [];

  const reviewer = input.reviewer.data;
  const pipeline = input.pipeline.data;
  const governance = input.governance.data;
  const audit = input.audit.counters;

  if (reviewer) {
    if (reviewer.dueSoonCount >= 5 && reviewer.queueDepth >= 10) {
      forecasts.push({
        id: "fc_sla_imminent",
        forecastType: "sla_breach_imminent",
        severity: reviewer.dueSoonCount >= 12 ? "high" : "warning",
        reason: `${reviewer.dueSoonCount} review workflows are due within 24h and the queue depth is ${reviewer.queueDepth}.`,
        likelyImpact:
          "Without rebalancing, several reviews will breach SLA inside the next operational window.",
        recommendedAction:
          "Reassign or expedite the due-soon workflows.",
        confidence: reviewer.dueSoonCount >= 12 ? "high" : "medium",
        evidenceCount: reviewer.dueSoonCount,
        caseCount: 0,
      });
    }
    const delta =
      reviewer.completedLast7dCount - reviewer.completedPrev7dCount;
    if (delta <= -3 && reviewer.queueDepth >= 10) {
      forecasts.push({
        id: "fc_reviewer_capacity",
        forecastType: "reviewer_capacity_breach",
        severity: "warning",
        reason: `Throughput dropped by ${Math.abs(delta)} reviews week-over-week while queue depth remains at ${reviewer.queueDepth}.`,
        likelyImpact:
          "Backlog growth without capacity intervention.",
        recommendedAction:
          "Investigate reviewer availability and redistribute workload.",
        confidence: "medium",
        evidenceCount: reviewer.queueDepth,
        caseCount: 0,
      });
    }
  }

  if (pipeline) {
    if (pipeline.reports.failed >= 2 || pipeline.reports.queued >= 10) {
      forecasts.push({
        id: "fc_report_pipeline",
        forecastType: "report_pipeline_degradation",
        severity: pipeline.reports.failed >= 4 ? "high" : "warning",
        reason: `Reports failed: ${pipeline.reports.failed} · reports queued: ${pipeline.reports.queued}.`,
        likelyImpact:
          "Report pipeline backlog will continue to grow without operator intervention.",
        recommendedAction:
          "Investigate the report generator and the affected runbooks.",
        confidence: pipeline.reports.failed >= 4 ? "high" : "medium",
        evidenceCount: pipeline.reports.queued + pipeline.reports.failed,
        caseCount: 0,
      });
    }
    if (pipeline.packages.blocked >= 3 || pipeline.packages.failed >= 2) {
      forecasts.push({
        id: "fc_package_pipeline",
        forecastType: "package_pipeline_degradation",
        severity:
          pipeline.packages.blocked >= 5 || pipeline.packages.failed >= 4
            ? "high"
            : "warning",
        reason: `Packages blocked: ${pipeline.packages.blocked} · packages failed: ${pipeline.packages.failed}.`,
        likelyImpact:
          "Deliverable generation will stall without governance review or runbook intervention.",
        recommendedAction:
          "Address blocked packages in Governance and failed packages in Operations Center.",
        confidence: "medium",
        evidenceCount:
          pipeline.packages.blocked + pipeline.packages.failed,
        caseCount: 0,
      });
    }
  }

  if (governance) {
    if (
      governance.policyConflictsCount >= 1 ||
      governance.blockedExportsCount >= 3
    ) {
      forecasts.push({
        id: "fc_governance",
        forecastType: "governance_pressure_rising",
        severity:
          governance.policyConflictsCount >= 3 ||
          governance.blockedExportsCount >= 6
            ? "high"
            : "warning",
        reason: `Policy conflicts: ${governance.policyConflictsCount} · blocked exports: ${governance.blockedExportsCount}.`,
        likelyImpact:
          "Governance gate denials will continue to interfere with downstream operations.",
        recommendedAction:
          "Open the governance control plane and reconcile policy + holds.",
        confidence:
          governance.policyConflictsCount >= 3 ||
          governance.blockedExportsCount >= 6
            ? "high"
            : "medium",
        evidenceCount: governance.blockedExportsCount,
        caseCount: 0,
      });
    }
  }

  const flagged = audit.filter(
    (c) => c.severity !== "info" && c.value > 0,
  ).length;
  if (flagged >= 3) {
    forecasts.push({
      id: "fc_audit",
      forecastType: "audit_readiness_gap",
      severity: flagged >= 5 ? "high" : "warning",
      reason: `${flagged} audit-readiness signals are flagged.`,
      likelyImpact:
        "An external audit pass would surface unresolved gaps without operator action.",
      recommendedAction:
        "Resolve the flagged audit-readiness counters before the next reporting cycle.",
      confidence: "medium",
      evidenceCount: audit.reduce(
        (s, c) => (c.severity !== "info" ? s + c.value : s),
        0,
      ),
      caseCount: 0,
    });
  }

  return { meta, forecasts };
}

// ---------------------------------------------------------------------------
// Organizational Intelligence V2 (bottleneck domains + top pressure sources)
// ---------------------------------------------------------------------------

export type OrgIntelligenceV2 = {
  orgHealth: "HEALTHY" | "WATCH" | "DEGRADED" | "CRITICAL";
  bottleneckDomains: Array<{
    domain: OperationalDomain;
    pressureItems: number;
  }>;
  topPressureSources: Array<{ sourceTable: string; itemCount: number }>;
  throughputWindows: {
    last24h: number;
    last7d: number;
    last30d: number;
  };
  recommendedActions: string[];
};

async function runOrgIntelligenceV2(
  teamId: string,
  pressure: CommandCenterEnvelope["sections"]["operationalPressure"],
  workload: CommandCenterEnvelope["sections"]["workloadEngine"],
  pop: WorkspacePopulation,
  evidenceCounters: EvidenceCounters,
): Promise<{ meta: SectionMeta; data: OrgIntelligenceV2 }> {
  const meta: SectionMeta = {
    status: "ok",
    warnings: [],
    unsupportedSignals: [],
    sourceSummary: [
      "OperationalPressure items (by affectedDomain + sourceTable)",
      "Evidence (24h / 7d / 30d windows)",
      "WorkloadEngine.health",
    ],
  };
  try {
    /*
     * All three windows come from the request snapshot. This engine issued a
     * 30d count, then awaited a second batch for 24h and 7d — three round
     * trips, two of them duplicating Organizational Intelligence, and each
     * against its own clock.
     */
    const evidence30d = evidenceCounters.createdSince["30d"];
    const last24h = evidenceCounters.createdSince["24h"];
    const last7d = evidenceCounters.createdSince["7d"];

    // Bottleneck domains — group pressure items by affectedDomain.
    const domainCounts = new Map<OperationalDomain, number>();
    for (const item of pressure.items) {
      domainCounts.set(
        item.affectedDomain,
        (domainCounts.get(item.affectedDomain) ?? 0) + 1,
      );
    }
    const bottleneckDomains = Array.from(domainCounts.entries())
      .map(([domain, pressureItems]) => ({ domain, pressureItems }))
      .sort((a, b) => b.pressureItems - a.pressureItems)
      .slice(0, 5);

    // Top pressure sources — group by sourceTable.
    const sourceCounts = new Map<string, number>();
    for (const item of pressure.items) {
      sourceCounts.set(
        item.sourceTable,
        (sourceCounts.get(item.sourceTable) ?? 0) + 1,
      );
    }
    const topPressureSources = Array.from(sourceCounts.entries())
      .map(([sourceTable, itemCount]) => ({ sourceTable, itemCount }))
      .sort((a, b) => b.itemCount - a.itemCount)
      .slice(0, 5);

    const critical = pressure.counts.critical;
    const high = pressure.counts.high;
    const orgHealth: OrgIntelligenceV2["orgHealth"] =
      critical > 0 || workload.health === "CRITICAL"
        ? "CRITICAL"
        : high > 0 || workload.health === "DEGRADED"
          ? "DEGRADED"
          : pressure.counts.warning > 0 || workload.health === "WATCH"
            ? "WATCH"
            : "HEALTHY";

    const recommendedActions: string[] = [];
    for (const b of bottleneckDomains.slice(0, 3)) {
      if (b.pressureItems > 0) {
        recommendedActions.push(
          `Address pressure in domain · ${b.domain} (${b.pressureItems} items)`,
        );
      }
    }
    if (workload.health === "CRITICAL" || workload.health === "DEGRADED") {
      recommendedActions.push(
        "Rebalance reviewer workload — team health is " + workload.health,
      );
    }

    return {
      meta,
      data: {
        orgHealth,
        bottleneckDomains,
        topPressureSources,
        throughputWindows: {
          last24h,
          last7d,
          last30d: evidence30d,
        },
        recommendedActions,
      },
    };
  } catch {
    return {
      meta: { ...meta, status: "unavailable" },
      data: {
        orgHealth: "WATCH",
        bottleneckDomains: [],
        topPressureSources: [],
        throughputWindows: { last24h: 0, last7d: 0, last30d: 0 },
        recommendedActions: [],
      },
    };
  }
}

// =============================================================================
// PHASE 37.98 — Projection-backed summary
// =============================================================================

/**
 * Threshold for "fresh" projection rows. The refresh worker is expected to
 * tick every 60s; anything older than 90s is reported as stale so the UI
 * can render an honest chip.
 */
const PROJECTION_FRESH_THRESHOLD_SEC = 90;

/**
 * PHASE 13 §4 (2026-08-17) — THIS READ REFRESHES THE PROJECTION WHEN IT IS
 * MISSING OR STALE. That is what makes the projection a projection.
 *
 * `refreshOrgHealthProjection` was the only writer of `orgHealthProjection` and
 * nothing called it, so the row read below was never written by anything: every
 * request took the "missing" branch, reported `usedLiveFallback: true`, and
 * returned two of the eight counters with the other six defaulted to zero. The
 * comment further down still said "until the refresh worker populates the row";
 * there was no refresh worker. The worker-side queue processor that would have
 * been one had no producer either — nothing ever enqueued `org-health-refresh` —
 * so neither half of the pair ran. (ET-Q-07, 2026-09-30: that queue, its
 * processor and its registration are now deleted; this read-time refresh is the
 * only writer.)
 *
 * Refresh-on-stale-read rather than a new scheduler, deliberately:
 *
 *   - freshness only matters when somebody is looking, and this IS the moment
 *     somebody is looking;
 *   - a per-tenant scheduler for every workspace in the system would compute
 *     eight counters for tenants nobody has opened in months;
 *   - the write is bounded by the sample bucket. `sampledAtUtc` is floored to
 *     the minute and the upsert keys on it, so concurrent dashboard loads inside
 *     one minute converge on ONE row rather than racing to append.
 *
 * Failure is non-fatal and falls through to the branches below: a dashboard must
 * render when its cache cannot be written.
 *
 * PHASE 13 (NEW-047) — THIS CONSTRAINT NO LONGER EXISTS, AND SAYING SO MATTERS.
 *
 * This paragraph used to instruct future editors to keep commentary out of the
 * body because `phase-37-98-command-center-projection-consumption.test.ts`
 * pinned the live fallback with a 3000-CHARACTER WINDOW measured from the
 * `buildProjectionSummary` token — so a long comment between the two could fail
 * the assertion while the code it described was unchanged.
 *
 * That test now resolves this declaration through the module's import table and
 * walks the resolved call graph, so distance in the source text decides nothing
 * and a comment cannot break it. Write the explanation wherever it belongs.
 *
 * The instruction is removed rather than softened because a comment that
 * invents a constraint is how the next reader arranges real code around a rule
 * that is not there — the same defect class as NEW-038.
 */
async function buildProjectionSummary(
  teamId: string,
  pop: WorkspacePopulation,
  reach: ViewerReach,
): Promise<CommandCenterEnvelope["projectionSummary"]> {
  // The projection is one workspace-wide row, so its figures are only true for
  // a viewer with nothing closed to them. Anyone else gets the live counts from
  // their own population below.
  const anythingClosed = reach.hidden.evidenceIds.length + reach.hidden.caseIds.length > 0;
  // Read the most recent projection row for THIS tenant. The Prisma
  // helper filters by teamId; cross-tenant read is impossible.
  let row: Awaited<ReturnType<typeof readLatestOrgHealthProjection>> = null;
  try {
    row = await readLatestOrgHealthProjection({ teamId });
  } catch {
    row = null;
  }

  // PHASE 13 §4 (2026-08-17) — refresh when the read finds the projection
  // missing or stale. Rationale in the docblock above; the bound is the sample
  // bucket, so concurrent loads inside a minute converge on one row.
  const projectionStale =
    row === null ||
    Date.now() - row.sampledAtUtc.getTime() > PROJECTION_FRESH_THRESHOLD_SEC * 1000;
  if (projectionStale) {
    try {
      row = await refreshOrgHealthProjection({ teamId });
    } catch {
      /* keep whatever the read returned; the branches below cope with null */
    }
  }

  if (row && !anythingClosed) {
    const ageSec = Math.max(
      0,
      Math.floor((Date.now() - row.sampledAtUtc.getTime()) / 1000),
    );
    const projectionStatus =
      ageSec <= PROJECTION_FRESH_THRESHOLD_SEC ? "fresh" : "stale";
    return {
      projectionStatus,
      projectionRefreshedAt: row.sampledAtUtc.toISOString(),
      projectionAgeSeconds: ageSec,
      usedLiveFallback: false,
      teamId,
      counts: {
        evidenceCount: row.evidenceCount,
        caseCount: row.caseCount,
        pendingReportCount: row.pendingReportCount,
        pendingPackageCount: row.pendingPackageCount,
        openIncidentCount: row.openIncidentCount,
        slaBreachCount: row.slaBreachCount,
        governanceBlockerCount: row.governanceBlockerCount,
        recentVerificationCount: row.recentVerificationCount,
      },
    };
  }

  // No projection — bounded live fallback. Only the two counters that
  // live-aggregate cheaply (evidence + case totals) are queried; the
  // other six default to 0 and the consumer renders an "unavailable"
  // chip until the refresh worker populates the row.
  try {
    const [evidenceCount, caseCount] = await Promise.all([
      prisma.evidence.count({ where: { AND: [pop.evidence], deletedAt: null } }),
      prisma.case.count({ where: { AND: [pop.cases] } }),
    ]);
    return {
      projectionStatus: "missing",
      projectionRefreshedAt: null,
      projectionAgeSeconds: null,
      usedLiveFallback: true,
      teamId,
      counts: {
        evidenceCount,
        caseCount,
        pendingReportCount: 0,
        pendingPackageCount: 0,
        openIncidentCount: 0,
        slaBreachCount: 0,
        governanceBlockerCount: 0,
        recentVerificationCount: 0,
      },
    };
  } catch {
    return {
      projectionStatus: "missing",
      projectionRefreshedAt: null,
      projectionAgeSeconds: null,
      usedLiveFallback: true,
      teamId,
      counts: {
        evidenceCount: 0,
        caseCount: 0,
        pendingReportCount: 0,
        pendingPackageCount: 0,
        openIncidentCount: 0,
        slaBreachCount: 0,
        governanceBlockerCount: 0,
        recentVerificationCount: 0,
      },
    };
  }
}

