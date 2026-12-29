"use client";
import { confirmationText } from "../../../../lib/confirmation-copy";
import { catalogOptionLabel } from "../../../../lib/catalog-option-copy";
import { filterOptionLabel } from "../../../../lib/filter-option-copy";
import {useAdvancedCopy as useExpansionCopy} from "../../../../lib/advanced-copy/use-advanced-copy";

/**
 * Phase 27 — Destruction Review Queue.
 *
 * Operator approval surface for the destruction workflow. Reviewers
 * see every non-terminal review row, can step through the state
 * machine, and inspect the lifecycle timeline of the linked evidence.
 *
 * Hard rules:
 *   - Destructive actions (APPROVE / EXECUTE) require step-up. The
 *     route layer enforces this — the UI surfaces a clear note so
 *     reviewers know an MFA prompt will appear.
 *   - Decision notes are required on APPROVE / DENY / RESTORE.
 *   - The certificate hash is shown read-only on EXECUTED rows.
 *   - Privileged legal text is NEVER displayed here. The fields shown
 *     are bounded-catalog and operator-readable only.
 *
 * Tone: enterprise / SOC. No emoji. The destructive button is red but
 * understated; the state-machine flow is explicit in the action set.
 */

import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  GOVERNANCE_RECONCILIATION_KINDS,
  identifierLabel,
  type GovernanceReconciliationKind,
} from "@proovra/shared";
import { reconciliationKindLabel } from "../../../../lib/labels/governanceReviewLabels";

import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { useTeamId, useTenantGuard } from "../../../../lib/platform-context";
import { useWorkspacePermissionAccess } from "../../../../components/governance/governance-action-state";
import type { Permission } from "@proovra/shared";
import { Card } from "../../../../components/ui/Card";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { OperationalBreadcrumb } from "../../../../components/navigation/OperationalBreadcrumb";
import { DestructionImpactPreview } from "../../../../components/governance/DestructionImpactPreview";
import { DestructionCertificate } from "../../../../components/governance/DestructionCertificate";
import { DestructionReviewForm } from "../../../../components/governance/DestructionReviewForm";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { StatusBadge } from "../../../../components/ui/StatusBadge";
import { PageShell, PageHeader, PageSection } from "../../../../components/ui/PageShell";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { FilterBar } from "../../../../components/ui/FilterBar";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";

type ReviewStatus =
  | "PENDING"
  | "UNDER_REVIEW"
  | "APPROVED"
  | "DENIED"
  | "DEFERRED"
  | "RESTORED"
  | "EXECUTED"
  | "CANCELLED";

type Review = {
  id: string;
  teamId: string;
  evidenceId: string;
  retentionPolicyId: string | null;
  retentionPolicyVersion: number | null;
  status: ReviewStatus;
  reason: "retention_expired" | "manual_review" | "policy_supersede";
  decisionNote: string | null;
  deferredUntilUtc: string | null;
  initiatedByUserId: string | null;
  decidedByUserId: string | null;
  decidedAtUtc: string | null;
  executedAtUtc: string | null;
  certificateHash: string | null;
  createdAt: string;
  updatedAt: string;
};

type LifecycleEvent = {
  id: string;
  teamId: string;
  evidenceId: string;
  fromState: string | null;
  toState: string;
  eventType: string;
  summary: string;
  metadata: unknown;
  actorUserId: string | null;
  requestId: string | null;
  createdAt: string;
};

/**
 * RT-012 — what a button DOES. These read like the statuses they lead to, so a row
 * of "Approved", "Denied", "Cancelled" looked like a record of what had happened.
 */
const ACTION_LABEL: Record<ReviewStatus, string> = {
  PENDING: "Return to queue",
  UNDER_REVIEW: "Start review",
  APPROVED: "Approve",
  DENIED: "Deny",
  DEFERRED: "Defer",
  RESTORED: "Restore",
  EXECUTED: "Execute",
  CANCELLED: "Cancel review",
};

const REASON_LABEL: Record<Review["reason"], string> = {
  retention_expired: "Retention expired",
  manual_review: "Manual review",
  policy_supersede: "Policy supersede",
};

// -----------------------------------------------------------------------------
// PHASE 12B CLUSTER 10 — worker execution telemetry.
//
// Both projections below are STRICTLY READ-ONLY. The destruction orchestrator
// and the reconciliation worker are the only writers; this console reports
// what they did. No row here exposes a control that mutates evidence — the
// only destructive path on this page remains the reviewer state machine
// above, which is gated by confirmation + step-up.
// -----------------------------------------------------------------------------

/** `GET /v1/governance/destruction-executions` */
type DestructionExecution = {
  id: string;
  teamId: string;
  evidenceId: string;
  destructionReviewId: string;
  status: string;
  phase: string | null;
  attemptCount: number;
  plannedAtUtc: string;
  startedAtUtc: string | null;
  storageDeletedAtUtc: string | null;
  tombstonedAtUtc: string | null;
  completedAtUtc: string | null;
  failedAtUtc: string | null;
  rolledBackAtUtc: string | null;
  certificateHash: string | null;
  lineageHash: string | null;
  errorCode: string | null;
  errorDetail: string | null;
};

/** `GET /v1/governance/reconciliation-runs` */
type ReconciliationRun = {
  id: string;
  teamId: string | null;
  kind: string;
  status: string;
  trigger: string;
  startedAtUtc: string;
  finishedAtUtc: string | null;
  scannedCount: number;
  matchedCount: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  incidentCount: number;
  errorSummary: string | null;
};

/** Deterministic page sizes. The API caps both listings at 200. */
const OPS_PAGE_SIZES = [25, 50, 100, 200] as const;

type ReadFailure = { kind: "denied" | "error"; message: string };

/**
 * Bounded resolution of a read failure into the two states this page renders
 * differently. Never surfaces a raw backend message.
 */
function classifyReadFailure(err: unknown): ReadFailure {
  const e = err as { statusCode?: number };
  if (e?.statusCode === 403 || e?.statusCode === 404) {
    return {
      kind: "denied",
      message:
        "You do not have the governance permission required to read execution telemetry in the current workspace.",
    };
  }
  return {
    kind: "error",
    message: toSafeUserError(err, {
      message: "Unable to load execution telemetry.",
    }).message,
  };
}

/**
 * PRO-G2Z-02 (WS-ENT) — what each move takes, the route's own table
 * (permissionForReviewTransition, governance-lifecycle.routes.ts): deciding is
 * governance.destruction.approve and executing governance.destruction.execute
 * (OWNER, or a delegated grant); the rest is evidence.delete. An ADMIN was
 * offered Approve and refused 403.
 */
function permissionForMove(next: ReviewStatus): Permission {
  if (next === "EXECUTED") return "governance.destruction.execute";
  if (next === "APPROVED" || next === "DENIED" || next === "RESTORED") return "governance.destruction.approve";
  return "evidence.delete";
}

const ALLOWED_NEXT: Record<ReviewStatus, ReviewStatus[]> = {
  PENDING: ["UNDER_REVIEW", "DEFERRED", "CANCELLED"],
  UNDER_REVIEW: ["APPROVED", "DENIED", "DEFERRED", "CANCELLED"],
  APPROVED: ["EXECUTED", "CANCELLED"],
  DENIED: ["RESTORED", "CANCELLED"],
  DEFERRED: ["PENDING", "CANCELLED"],
  RESTORED: [],
  EXECUTED: [],
  CANCELLED: [],
};

// Phase 38.11 — wrap in canonical PageRouteGate.
export default function DestructionQueuePage() {
  return (
    <PageRouteGate routeId="governance.destruction">
      <DestructionQueuePageInner />
    </PageRouteGate>
  );
}

function DestructionQueuePageInner() {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ACTIVE" | "ALL" | ReviewStatus>(
    "ACTIVE",
  );
  const [timelineFor, setTimelineFor] = useState<Review | null>(null);
  const [timeline, setTimeline] = useState<LifecycleEvent[] | null>(null);
  // Phase F — operator-facing impact preview + destruction certificate
  // modals. Both surfaces are read-only and route through the new
  // governance endpoints.
  const [previewFor, setPreviewFor] = useState<Review | null>(null);
  const [certificateFor, setCertificateFor] = useState<Review | null>(null);
  const { confirm, askReason } = useConfirmAction();
  // PRO-G2Z-02 — the advisory permission mirror the create forms already use.
  const permissionAccess = useWorkspacePermissionAccess();

  // PHASE 12B CLUSTER 10 — tenant generation guard: drop any telemetry
  // response that lands after the operator switched workspace.
  const { stamp, isStale } = useTenantGuard();

  // --- Destruction executions ---------------------------------------------
  const [executions, setExecutions] = useState<DestructionExecution[] | null>(
    null,
  );
  const [executionsFailure, setExecutionsFailure] =
    useState<ReadFailure | null>(null);
  const [executionLimit, setExecutionLimit] = useState<number>(
    OPS_PAGE_SIZES[1],
  );
  const [executionReviewFilter, setExecutionReviewFilter] = useState<
    string | null
  >(null);

  // --- Reconciliation runs -------------------------------------------------
  const [runs, setRuns] = useState<ReconciliationRun[] | null>(null);
  const [runsFailure, setRunsFailure] = useState<ReadFailure | null>(null);
  const [runKind, setRunKind] = useState<GovernanceReconciliationKind | "ALL">(
    "ALL",
  );
  const [runLimit, setRunLimit] = useState<number>(OPS_PAGE_SIZES[1]);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    const q = filter === "ALL" ? "" : `&status=${filter}`;
    apiFetch(
      `/v1/governance/destruction-reviews?teamId=${encodeURIComponent(teamId)}${q}`,
      { method: "GET" },
    )
      .then((res: { reviews: Review[] }) => {
        if (cancelled) return;
        setReviews(res.reviews);
        setError(null);
      })
      .catch((err: { message?: string }) => {
        if (cancelled) return;
        setError(toSafeUserError(err, { message: "Unable to load destruction queue." }).message);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, filter]);

  async function refresh() {
    if (!teamId) return;
    const q = filter === "ALL" ? "" : `&status=${filter}`;
    const res: { reviews: Review[] } = await apiFetch(
      `/v1/governance/destruction-reviews?teamId=${encodeURIComponent(teamId)}${q}`,
      { method: "GET" },
    );
    setReviews(res.reviews);
  }

  async function transition(review: Review, nextStatus: ReviewStatus) {
    if (!teamId) return;
    let decisionNote: string | null = null;
    if (
      nextStatus === "APPROVED" ||
      nextStatus === "DENIED" ||
      nextStatus === "RESTORED"
    ) {
      const note = await askReason({
        title: expansionCopy.text("Decision note"),
        description: expansionCopy.text("Required. It is kept in the audit trail."),
        reasonLabel: "Why this decision?",
        confirmLabel: expansionCopy.text("Continue"),
        testId: "destruction-decision-note",
      });
      if (!note) return;
      decisionNote = note;
    }
    let deferredUntilUtc: string | null = null;
    if (nextStatus === "DEFERRED") {
      const until = await askReason({
        title: expansionCopy.text("Defer this review"),
        description: expansionCopy.text("Leave the date empty to defer with no end date."),
        reasonLabel: "Defer until",
        reasonInput: "datetime-local",
        reasonOptional: true,
        confirmLabel: expansionCopy.text("Defer"),
        testId: "destruction-defer-until",
      });
      if (until === null) return;
      if (until) {
        const d = new Date(until.trim());
        if (!Number.isNaN(d.getTime())) {
          deferredUntilUtc = d.toISOString();
        }
      }
    }
    const isDestructive = nextStatus === "APPROVED" || nextStatus === "EXECUTED";
    if (isDestructive) {
      const confirmed = await confirm(
        nextStatus === "EXECUTED"
          ? {
              title: confirmationText("Execute destruction?", expansionCopy.locale),
              description:
                confirmationText("This is irreversible and happens now. Every stored object is deleted and verified gone, then a destruction certificate is issued. Step-up authentication is required.", expansionCopy.locale),
              confirmLabel: confirmationText("Execute destruction", expansionCopy.locale),
              tone: "danger",
              requireConfirmText: "EXECUTE",
              testId: "destruction-execute",
            }
          : {
              title: confirmationText("Approve destruction?", expansionCopy.locale),
              description:
                confirmationText("Nothing is destroyed by approving. The record stops being downloadable and waits for someone to execute this review, which can still be cancelled until then. The person who opened the review cannot approve it. Step-up authentication is required.", expansionCopy.locale),
              confirmLabel: confirmationText("Approve", expansionCopy.locale),
              tone: "warning",
              testId: "destruction-approve",
            },
      );
      if (!confirmed) return;
    }
    try {
      await stepUp.runStepUpAction((headers?: Record<string, string>) =>
        apiFetch(`/v1/governance/destruction-reviews/${review.id}/transition`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({
            teamId,
            nextStatus,
            decisionNote,
            deferredUntilUtc,
          }),
        }),
      );
      await refresh();
    } catch (err) {
      if ((err as { code?: string })?.code === "STEP_UP_CANCEL") return;
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: `Could not transition review to ${nextStatus}.` }).message);
    }
  }

  async function viewTimeline(review: Review) {
    if (!teamId) return;
    setTimelineFor(review);
    setTimeline(null);
    try {
      const res: { events: LifecycleEvent[] } = await apiFetch(
        `/v1/governance/lifecycle/evidence/${review.evidenceId}/events?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      );
      setTimeline(res.events);
    } catch (err) {
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not load lifecycle timeline." }).message);
      setTimelineFor(null);
    }
  }

  const loadExecutions = useCallback(async () => {
    if (!teamId) return;
    const captured = stamp();
    setExecutions(null);
    setExecutionsFailure(null);
    const params = new URLSearchParams({
      teamId,
      limit: String(executionLimit),
    });
    if (executionReviewFilter) params.set("reviewId", executionReviewFilter);
    try {
      const res: { executions: DestructionExecution[] } = await apiFetch(
        `/v1/governance/destruction-executions?${params.toString()}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setExecutions(res.executions);
    } catch (err) {
      if (isStale(captured)) return;
      setExecutions([]);
      setExecutionsFailure(classifyReadFailure(err));
    }
  }, [teamId, executionLimit, executionReviewFilter, stamp, isStale]);

  useEffect(() => {
    void loadExecutions();
  }, [loadExecutions]);

  const loadRuns = useCallback(async () => {
    if (!teamId) return;
    const captured = stamp();
    setRuns(null);
    setRunsFailure(null);
    const params = new URLSearchParams({ teamId, limit: String(runLimit) });
    if (runKind !== "ALL") params.set("kind", runKind);
    try {
      const res: { runs: ReconciliationRun[] } = await apiFetch(
        `/v1/governance/reconciliation-runs?${params.toString()}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setRuns(res.runs);
    } catch (err) {
      if (isStale(captured)) return;
      setRuns([]);
      setRunsFailure(classifyReadFailure(err));
    }
  }, [teamId, runKind, runLimit, stamp, isStale]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const visible = useMemo(() => reviews ?? [], [reviews]);

  // PHASE 12B CLUSTER 10 — execution columns. Drill-down targets the
  // canonical evidence record; the certificate hash is read-only proof.
  const executionColumns: DataTableColumn<DestructionExecution>[] = [
    {
      key: "evidence",
      header: expansionCopy.text("Evidence"),
      render: (x) => (
        <div data-destruction-execution-row={x.id}>
          <Link href={`/evidence/${x.evidenceId}`} style={monoLinkStyle}>
            {x.evidenceId.slice(0, 8)}{expansionCopy.text("…")}</Link>
          <div style={mutedStyle}>{expansionCopy.text("Review ")}{x.destructionReviewId.slice(0, 8)}{expansionCopy.text("…")}</div>
        </div>
      ),
    },
    {
      key: "status",
      header: expansionCopy.text("Status"),
      render: (x) => (
        <div>
          <StatusBadge status={x.status} />
          {x.phase ? <div style={mutedStyle}>{expansionCopy.text(identifierLabel(x.phase))}</div> : null}
        </div>
      ),
    },
    {
      key: "attempts",
      header: expansionCopy.text("Attempts"),
      nowrap: true,
      render: (x) => x.attemptCount,
    },
    {
      key: "progress",
      header: expansionCopy.text("Progress"),
      render: (x) => (
        <div style={{ fontSize: 12, color: "#334155" }}>
          <div>{expansionCopy.text("Planned ")}{formatUserDateTime(x.plannedAtUtc)}</div>
          {x.storageDeletedAtUtc ? (
            <div>{expansionCopy.text("Storage deleted ")}{formatUserDateTime(x.storageDeletedAtUtc)}</div>
          ) : null}
          {x.tombstonedAtUtc ? (
            <div>{expansionCopy.text("Tombstoned ")}{formatUserDateTime(x.tombstonedAtUtc)}</div>
          ) : null}
          {x.completedAtUtc ? (
            <div>{expansionCopy.text("Completed ")}{formatUserDateTime(x.completedAtUtc)}</div>
          ) : null}
          {x.rolledBackAtUtc ? (
            <div>{expansionCopy.text("Rolled back ")}{formatUserDateTime(x.rolledBackAtUtc)}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "proof",
      header: expansionCopy.text("Proof"),
      render: (x) =>
        x.certificateHash || x.lineageHash ? (
          <div>
            {x.certificateHash ? (
              <div style={monoSmallStyle}>{expansionCopy.text("cert ")}{x.certificateHash.slice(0, 16)}{expansionCopy.text("…")}</div>
            ) : null}
            {x.lineageHash ? (
              <div style={monoSmallStyle}>{expansionCopy.text("lineage ")}{x.lineageHash.slice(0, 16)}{expansionCopy.text("…")}</div>
            ) : null}
          </div>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
    {
      key: "failure",
      header: expansionCopy.text("Failure"),
      render: (x) =>
        x.errorCode ? (
          <div>
            <Badge tone="risk" subtle>
              {x.errorCode}
            </Badge>
            {x.errorDetail ? (
              <div style={mutedStyle}>{x.errorDetail}</div>
            ) : null}
            {x.failedAtUtc ? (
              <div style={mutedStyle}>
                {formatUserDateTime(x.failedAtUtc)}
              </div>
            ) : null}
          </div>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
  ];

  const runColumns: DataTableColumn<ReconciliationRun>[] = [
    {
      key: "kind",
      header: expansionCopy.text("Run"),
      render: (r) => (
        <div data-reconciliation-run-row={r.id}>
          <div style={{ fontWeight: 600, fontSize: 13 }}>{catalogOptionLabel(r.kind, expansionCopy.locale, reconciliationKindLabel(r.kind))}</div>
          <div style={mutedStyle}>
            {expansionCopy.text(identifierLabel(r.trigger))}
            {r.teamId === null ? expansionCopy.text(" · platform-wide") : ""}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: expansionCopy.text("Status"),
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "window",
      header: expansionCopy.text("Window"),
      render: (r) => (
        <div style={{ fontSize: 12, color: "#334155" }}>
          <div>{formatUserDateTime(r.startedAtUtc)}</div>
          <div style={mutedStyle}>
            {r.finishedAtUtc
              ? formatUserDateTime(r.finishedAtUtc)
              : expansionCopy.text("Still running")}
          </div>
        </div>
      ),
    },
    {
      key: "counts",
      header: expansionCopy.text("Scanned / matched / created"),
      nowrap: true,
      render: (r) =>
        `${r.scannedCount.toLocaleString()} / ${r.matchedCount.toLocaleString()} / ${r.createdCount.toLocaleString()}`,
    },
    {
      key: "exceptions",
      header: expansionCopy.text("Skipped / failed / incidents"),
      nowrap: true,
      render: (r) => (
        <span
          style={
            r.failedCount > 0 || r.incidentCount > 0
              ? { fontWeight: 600, color: "#991b1b" }
              : undefined
          }
        >
          {r.skippedCount.toLocaleString()}{expansionCopy.text(" / ")}{r.failedCount.toLocaleString()}{expansionCopy.text(" /")}{" "}
          {r.incidentCount.toLocaleString()}
        </span>
      ),
    },
    {
      key: "error",
      header: expansionCopy.text("Error"),
      render: (r) =>
        r.errorSummary ? (
          <span style={{ fontSize: 12 }}>{r.errorSummary}</span>
        ) : (
          <span style={mutedStyle}>{expansionCopy.text("—")}</span>
        ),
    },
  ];

  const columns: DataTableColumn<Review>[] = [
    {
      key: "review",
      header: expansionCopy.text("Review"),
      render: (r) => (
        <div>
          <div style={monoStyle}>{r.id.slice(0, 8)}{expansionCopy.text("…")}</div>
          <div style={mutedStyle}>{formatUserDateTime(r.createdAt)}</div>
        </div>
      ),
    },
    {
      key: "evidence",
      header: expansionCopy.text("Evidence"),
      render: (r) => (
        <div>
          <div style={monoStyle}>{r.evidenceId.slice(0, 8)}{expansionCopy.text("…")}</div>
          {r.retentionPolicyId ? (
            <div style={mutedStyle}>{expansionCopy.text("Policy ")}{r.retentionPolicyId.slice(0, 8)}{expansionCopy.text("… v")}{r.retentionPolicyVersion ?? "?"}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "reason",
      header: expansionCopy.text("Reason"),
      render: (r) => REASON_LABEL[r.reason],
    },
    {
      key: "status",
      header: expansionCopy.text("Status"),
      render: (r) => (
        <div>
          <StatusBadge status={r.status} />
          {r.deferredUntilUtc ? (
            <div style={mutedStyle}>{expansionCopy.text("Until ")}{formatUserDateTime(r.deferredUntilUtc)}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "decision",
      header: expansionCopy.text("Decision"),
      render: (r) => (
        <div>
          {r.decisionNote ? (
            <div style={{ fontSize: 13 }}>{r.decisionNote}</div>
          ) : (
            <span style={mutedStyle}>{expansionCopy.text("—")}</span>
          )}
          {r.decidedAtUtc ? (
            <div style={mutedStyle}>{formatUserDateTime(r.decidedAtUtc)}</div>
          ) : null}
          {r.certificateHash ? (
            <div style={{ marginTop: 4 }}>
              <Badge tone="risk" subtle>{expansionCopy.text("Certificate")}</Badge>
              <div style={monoSmallStyle}>
                {r.certificateHash.slice(0, 16)}{expansionCopy.text("…")}</div>
            </div>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <PageShell
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Governance")}
          title={expansionCopy.text("Destruction queue")}
          subtitle={expansionCopy.text("Every proposed destruction lands here for a second person to decide. Holds, retention and immutable policies block approval. Nothing is destroyed until someone executes an approved review, and both steps require step-up authentication.")}
          contextStrip={
            <OperationalBreadcrumb
              routeId="governance.destruction"
              items={[
                { label: "Governance", href: "/governance" },
                { label: "Destruction queue" },
              ]}
            />
          }
        />
      }
    >
      <nav style={navStyle}>
        <Link href="/governance/lifecycle" style={navLinkStyle}>{expansionCopy.text("← Governance operations")}</Link>
        <Link href="/governance/retention" style={navLinkStyle}>{expansionCopy.text("Retention policies →")}</Link>
      </nav>

      <PageSection
        title={expansionCopy.text("Review queue")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Status")}
              showLabel
              value={filter}
              onChange={(v) =>
                setFilter(v as "ACTIVE" | "ALL" | ReviewStatus)
              }
              options={[
                { value: "ACTIVE", label: filterOptionLabel("Active (non-terminal)", expansionCopy.locale) },
                { value: "ALL", label: filterOptionLabel("All", expansionCopy.locale) },
                { value: "PENDING", label: filterOptionLabel("Pending", expansionCopy.locale) },
                { value: "UNDER_REVIEW", label: filterOptionLabel("Under review", expansionCopy.locale) },
                { value: "APPROVED", label: filterOptionLabel("Approved", expansionCopy.locale) },
                { value: "DEFERRED", label: filterOptionLabel("Deferred", expansionCopy.locale) },
                { value: "DENIED", label: filterOptionLabel("Denied", expansionCopy.locale) },
                { value: "RESTORED", label: filterOptionLabel("Restored", expansionCopy.locale) },
                { value: "EXECUTED", label: filterOptionLabel("Executed", expansionCopy.locale) },
                { value: "CANCELLED", label: filterOptionLabel("Cancelled", expansionCopy.locale) },
              ]}
            />
          </FilterBar>
        }
      >
        {error ? <div style={errorBoxStyle}>{expansionCopy.text(error)}</div> : null}

        {/* PHASE 13 — POST /v1/governance/destruction-reviews. Every row in
            this queue was written by the retention sweeper or the
            reconciliation worker; an operator could walk the state machine
            but could never enqueue evidence themselves. The parallel
            Evidence Lifecycle destruction-request surface is NOT a
            substitute: it writes the DestructionRequest model, which this
            queue never reads. */}
        <DestructionReviewForm teamId={teamId} onCreated={refresh} />

        {!teamId ? (
          <EmptyState
            framed
            title={expansionCopy.text("No workspace selected")}
            purpose="Switch to an organization workspace to view its destruction review queue."
          />
        ) : (
          <DataTable
            ariaLabel={expansionCopy.text("Destruction review queue")}
            columns={expansionCopy.columns(columns)}
            rows={visible}
            getRowId={(r) => r.id}
            loading={!reviews}
            rowActions={(r) => (
              <div style={actionRowStyle}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => viewTimeline(r)}
                >{expansionCopy.text("Timeline")}</Button>
                {/* Phase F — operational impact preview. Shows
                    consequences before destructive transitions. */}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setPreviewFor(r)}
                  data-action="preview-impact"
                >{expansionCopy.text("Impact")}</Button>
                {/* PHASE 12B CLUSTER 10 — canonical drill-down from a
                    review into the orchestrator's execution telemetry for
                    that same review. Read-only navigation, no mutation. */}
                <Button
                  variant="secondary"
                  size="sm"
                  data-destruction-review-executions={r.id}
                  onClick={() => setExecutionReviewFilter(r.id)}
                >{expansionCopy.text("Executions")}</Button>
                {/* Phase F — destruction certificate viewer.
                    Only available for EXECUTED reviews. */}
                {r.status === "EXECUTED" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setCertificateFor(r)}
                    data-action="view-certificate"
                  >{expansionCopy.text("Certificate")}</Button>
                ) : null}
                {ALLOWED_NEXT[r.status].map((next) => (
                  <Button
                    key={next}
                    variant={next === "EXECUTED" ? "destructive" : "secondary"}
                    size="sm"
                    onClick={() => transition(r, next)}
                    disabled={!permissionAccess.allows(permissionForMove(next))}
                    title={
                      !permissionAccess.allows(permissionForMove(next))
                        ? expansionCopy.text("Your role cannot take this step. Deciding and executing destruction is the workspace owner's, or a delegated approver's.")
                        : next === "APPROVED" || next === "EXECUTED"
                          ? expansionCopy.text("Step-up authentication required")
                          : undefined
                    }
                  >
                    {expansionCopy.text(ACTION_LABEL[next])}
                  </Button>
                ))}
              </div>
            )}
            emptyState={
              <EmptyState
                title={expansionCopy.text("No destruction requests pending")}
                purpose="No reviews match the current filter. Proposed destructions awaiting reviewer approval will appear here."
              />
            }
          />
        )}
      </PageSection>

      {/* PHASE 12B CLUSTER 10 — destruction executions. The orchestrator's
          own record of what physically happened per approved review:
          storage delete, tombstone, certificate, rollback. Read-only. */}
      <PageSection
        title={expansionCopy.text("Destruction executions")}
        action={
          <FilterBar>
            {executionReviewFilter ? (
              <Button
                variant="secondary"
                size="sm"
                data-destruction-executions-clear-filter
                onClick={() => setExecutionReviewFilter(null)}
              >{expansionCopy.text("Clear review filter")}</Button>
            ) : null}
            <FilterBar.Select
              label={expansionCopy.text("Page size")}
              showLabel
              value={String(executionLimit)}
              onChange={(v) => setExecutionLimit(Number(v))}
              options={OPS_PAGE_SIZES.map((n) => ({
                value: String(n),
                label: `${n} rows`,
              }))}
            />
          </FilterBar>
        }
      >
        <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("What the destruction orchestrator actually did, newest plan first. Each row is append-only telemetry — nothing on this table can start, retry, or cancel an execution.")}{executionReviewFilter
            ? expansionCopy.text(` Filtered to review ${executionReviewFilter.slice(0, 8)}….`)
            : ""}
        </p>
        {!teamId ? (
          <EmptyState
            framed
            title={expansionCopy.text("No workspace selected")}
            purpose="Switch to an organization workspace to view its destruction executions."
          />
        ) : executionsFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-destruction-executions-failure={executionsFailure.kind}
          >
            {executionsFailure.message}
          </Card>
        ) : (
          <div data-destruction-executions-table>
            <DataTable
              ariaLabel={expansionCopy.text("Destruction executions")}
              columns={expansionCopy.columns(executionColumns)}
              rows={executions ?? []}
              getRowId={(x) => x.id}
              loading={!executions}
              emptyState={
                <EmptyState
                  title={expansionCopy.text("No executions recorded")}
                  purpose="No approved destruction has reached the execution stage in this workspace."
                />
              }
            />
          </div>
        )}
      </PageSection>

      {/* PHASE 12B CLUSTER 10 — reconciliation runs. The worker sweeps that
          produce the queue above (RETENTION flags, DESTRUCTION_SWEEP,
          IMMUTABLE_STORAGE drift, LIFECYCLE_DRIFT). Read-only. */}
      <PageSection
        title={expansionCopy.text("Reconciliation runs")}
        action={
          <FilterBar>
            <FilterBar.Select
              label={expansionCopy.text("Kind")}
              showLabel
              value={runKind}
              onChange={(v) =>
                setRunKind(v as GovernanceReconciliationKind | "ALL")
              }
              options={[
                { value: "ALL", label: filterOptionLabel("All kinds", expansionCopy.locale) },
                ...GOVERNANCE_RECONCILIATION_KINDS.map((k) => ({
                  value: k,
                  label: catalogOptionLabel(k, expansionCopy.locale, k),
                })),
              ]}
            />
            <FilterBar.Select
              label={expansionCopy.text("Page size")}
              showLabel
              value={String(runLimit)}
              onChange={(v) => setRunLimit(Number(v))}
              options={OPS_PAGE_SIZES.map((n) => ({
                value: String(n),
                label: `${n} rows`,
              }))}
            />
          </FilterBar>
        }
      >
        <p style={{ ...mutedStyle, marginTop: 0 }}>{expansionCopy.text("Governance sweeps, newest first. A run with failures or incidents means the sweep did not complete cleanly — the queue above may be incomplete until the next successful run.")}</p>
        {!teamId ? (
          <EmptyState
            framed
            title={expansionCopy.text("No workspace selected")}
            purpose="Switch to an organization workspace to view its reconciliation runs."
          />
        ) : runsFailure ? (
          <Card
            variant="status"
            tone="risk"
            padding="compact"
            data-reconciliation-runs-failure={runsFailure.kind}
          >
            {runsFailure.message}
          </Card>
        ) : (
          <div data-reconciliation-runs-table>
            <DataTable
              ariaLabel={expansionCopy.text("Reconciliation runs")}
              columns={expansionCopy.columns(runColumns)}
              rows={runs ?? []}
              getRowId={(r) => r.id}
              loading={!runs}
              emptyState={
                <EmptyState
                  title={expansionCopy.text("No reconciliation runs recorded")}
                  purpose="No governance sweep has been recorded for this workspace yet."
                />
              }
            />
          </div>
        )}
      </PageSection>

      {timelineFor ? (
        <TimelineModal
          evidenceId={timelineFor.evidenceId}
          events={timeline}
          onClose={() => {
            setTimelineFor(null);
            setTimeline(null);
          }}
        />
      ) : null}

      {/* Phase F — destruction impact preview modal. */}
      {previewFor ? (
        <div style={modalBackdropStyle} role="dialog" aria-modal>
          <div style={{ ...modalStyle, maxWidth: 820 }}>
            <header
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 12,
              }}
            >
              <h2 style={{ margin: 0, fontSize: 18 }}>{expansionCopy.text("Destruction impact")}</h2>
              <button
                type="button"
                style={secondaryButtonStyle}
                onClick={() => setPreviewFor(null)}
              >{expansionCopy.text("Close")}</button>
            </header>
            <DestructionImpactPreview
              reviewId={previewFor.id}
              teamId={teamId ?? null}
            />
          </div>
        </div>
      ) : null}

      {/* Phase F — destruction certificate modal. */}
      {certificateFor ? (
        <div style={modalBackdropStyle} role="dialog" aria-modal>
          <div style={{ ...modalStyle, maxWidth: 820 }}>
            <header
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 12,
              }}
            >
              <h2 style={{ margin: 0, fontSize: 18 }}>{expansionCopy.text("Destruction certificate")}</h2>
              <button
                type="button"
                style={secondaryButtonStyle}
                onClick={() => setCertificateFor(null)}
              >{expansionCopy.text("Close")}</button>
            </header>
            <DestructionCertificate
              reviewId={certificateFor.id}
              teamId={teamId ?? null}
            />
          </div>
        </div>
      ) : null}
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

function TimelineModal({
  evidenceId,
  events,
  onClose,
}: {
  evidenceId: string;
  events: LifecycleEvent[] | null;
  onClose: () => void;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <div style={modalBackdropStyle} role="dialog" aria-modal>
      <div style={{ ...modalStyle, maxWidth: 720 }}>
        <h3 style={sectionTitleStyle}>{expansionCopy.text("Lifecycle timeline — ")}{evidenceId.slice(0, 8)}{expansionCopy.text("…")}</h3>
        <p style={{ ...mutedStyle, marginBottom: 12 }}>{expansionCopy.text("Append-only history of every lifecycle event on this evidence record. The orchestrator is the only writer; entries cannot be edited or removed.")}</p>
        {!events ? (
          <p style={mutedStyle}>{expansionCopy.text("Loading timeline…")}</p>
        ) : events.length === 0 ? (
          <p style={mutedStyle}>{expansionCopy.text("No lifecycle events recorded.")}</p>
        ) : (
          <ul style={listStyle}>
            {events.map((e) => (
              <li key={e.id} style={timelineRowStyle}>
                <div
                  style={{
                    display: "flex",
                    gap: 12,
                    alignItems: "center",
                    flexWrap: "wrap",
                  }}
                >
                  <span style={eventTypeBadgeStyle}>{expansionCopy.text(identifierLabel(e.eventType))}</span>
                  <code data-identifier style={mutedStyle}>{e.eventType}</code>
                  {e.fromState && e.fromState !== e.toState ? (
                    <span style={transitionTextStyle}>
                      {e.fromState}{expansionCopy.text(" → ")}{e.toState}
                    </span>
                  ) : (
                    <span style={transitionTextStyle}>{e.toState}</span>
                  )}
                  <span style={mutedStyle}>
                    {formatUserDateTime(e.createdAt)}
                  </span>
                </div>
                <div style={{ fontSize: 13, marginTop: 4 }}>{e.summary}</div>
                {e.metadata ? (
                  <details style={{ marginTop: 6 }}>
                    <summary style={{ fontSize: 12, color: "#475569" }}>{expansionCopy.text("Metadata")}</summary>
                    <pre style={preStyle}>
                      {JSON.stringify(e.metadata, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: 16,
          }}
        >
          <button type="button" style={secondaryButtonStyle} onClick={onClose}>{expansionCopy.text("Close")}</button>
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Styles
// -----------------------------------------------------------------------------

const mutedStyle: React.CSSProperties = { fontSize: 12, color: "#64748b" };
const sectionTitleStyle: React.CSSProperties = {
  fontSize: 16,
  fontWeight: 600,
  marginBottom: 8,
};
const navStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 16,
  marginTop: 16,
  marginBottom: 8,
  fontSize: 13,
};
const navLinkStyle: React.CSSProperties = {
  color: "#4338ca",
  fontWeight: 600,
  textDecoration: "none",
};
const actionRowStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
};
const secondaryButtonStyle: React.CSSProperties = {
  padding: "5px 10px",
  fontWeight: 500,
  color: "#0f172a",
  background: "#f1f5f9",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  cursor: "pointer",
  fontSize: 12,
};
const errorBoxStyle: React.CSSProperties = {
  marginTop: 12,
  padding: 12,
  background: "#fef2f2",
  color: "#7f1d1d",
  border: "1px solid #fecaca",
  borderRadius: 8,
  fontSize: 14,
};
const modalBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(15, 23, 42, 0.6)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  zIndex: 1000,
  padding: 16,
  overflow: "auto",
};
const modalStyle: React.CSSProperties = {
  background: "#fff",
  borderRadius: 12,
  padding: 24,
  width: "100%",
  boxShadow: "0 20px 60px rgba(15, 23, 42, 0.25)",
  maxHeight: "90vh",
  overflow: "auto",
};
const listStyle: React.CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: "12px 0 0",
};
const timelineRowStyle: React.CSSProperties = {
  padding: "12px 0",
  borderBottom: "1px solid #f1f5f9",
};
const monoStyle: React.CSSProperties = {
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 12,
  fontWeight: 600,
};
const monoLinkStyle: React.CSSProperties = {
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 12,
  fontWeight: 600,
  color: "#4338ca",
  textDecoration: "none",
};
const monoSmallStyle: React.CSSProperties = {
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  fontSize: 11,
  color: "#64748b",
  marginTop: 2,
};
const preStyle: React.CSSProperties = {
  fontSize: 12,
  fontFamily:
    "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace",
  background: "#f8fafc",
  padding: 10,
  borderRadius: 6,
  border: "1px solid #e2e8f0",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  marginTop: 4,
};
const eventTypeBadgeStyle: React.CSSProperties = {
  padding: "3px 8px",
  fontSize: 11,
  fontWeight: 600,
  background: "#eff6ff",
  border: "1px solid #bfdbfe",
  color: "#1e40af",
  borderRadius: 999,
};
const transitionTextStyle: React.CSSProperties = {
  fontSize: 12,
  color: "#334155",
  fontWeight: 600,
};
