"use client";

/**
 * Phase P2.4 — Queue operations console.
 *
 * Consumes the P2.3 backend:
 *
 *   GET  /v1/operations/queues
 *   GET  /v1/operations/queues/workers
 *   GET  /v1/operations/queues/replay-safety
 *   GET  /v1/operations/queues/:queueName/failed
 *   POST /v1/operations/queues/:queueName/jobs/:jobId/retry
 *   POST /v1/operations/queues/:queueName/jobs/:jobId/replay
 *   POST /v1/operations/queues/:queueName/jobs/:jobId/cancel
 *
 * Sections:
 *   1. Queue overview cards
 *   2. Worker health panel
 *   3. Selected-queue failed-jobs table with replay-safety badges
 *   4. Replay dialog: reason input, step-up modal (auto-surfaces),
 *      bounded outcome states
 *
 * Hard rules:
 *   * Replay button only renders for `safe` or `requires_step_up`.
 *   * `forbidden` shows an explicit refusal copy, NEVER a button.
 *   * Replay always requires a reason (≥1 char).
 *   * Step-up modal handled via `useStepUpAction`.
 */

import {
  HEALTH_SEMANTIC_LABEL,
  identifierLabel,
  toHealthSemantic,
  type HealthSemantic,
  type QueueClassification,
  type QueueFleetClassification,
} from "@proovra/shared";
import { badgeToneForHealth } from "../../../../../lib/healthTone";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { useTeamId } from "../../../../../lib/platform-context";
import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import {
  PageShell,
  PageHeader,
} from "../../../../../components/ui/PageShell";
import "../admin-platform.css";
import { AccessGate } from "../../../../../components/access/AccessGate";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../../components/identity-security/StepUpModal";
import { ResultCount } from "../../../../../components/ui/ResultCount";
import {
  AdmInline,
  AdmOverlay,
} from "../../../../../components/admin/AdminSurfaces";
import { Badge } from "../../../../../components/ui/Badge";
import { Button } from "../../../../../components/ui/Button";
import { formatCellDateTime } from "../../../../../lib/date";

type QueueInventoryItem = {
  queueName: string;
  label: string;
  counts: {
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
    completed: number;
  };
  stalledCount: number;
  health:
    | "healthy"
    | "degraded"
    | "outage"
    | "unconfigured"
    | "disabled"
    | "unknown";
  oldestWaitingAgeMs: number | null;
  /** Operator-readable reason when the queue is unconfigured / disabled. */
  disabledReason?: string | null;
  /** OA-45 — the shared classification this page, System health and Alerts all read. */
  classification?: QueueClassification;
  failedOldestAtUtc?: string | null;
  failedNewestAtUtc?: string | null;
};

/** OA-45 — the one queue measurement, with the time it was made. */
type QueueMeasurementView = {
  measuredAtUtc: string;
  heldFromEarlierProbe: boolean;
  fleet: QueueFleetClassification;
  lastKnown: { measuredAtUtc: string; fleet: QueueFleetClassification } | null;
};

type WorkerHealthRow = {
  queueName: string;
  status: "healthy" | "degraded" | "missing" | "unknown";
  lastActivityAtUtc: string | null;
  stalledCount: number;
  recommendedAction: string | null;
};

type ReplayCategory =
  | "safe"
  | "requires_step_up"
  | "forbidden"
  | "unknown";

type MatrixEntry = {
  queueName: string;
  jobKind: string;
  category: ReplayCategory;
  rationale: string;
};

type FailedJobItem = {
  jobId: string;
  jobName: string;
  failedAtUtc: string | null;
  attemptsMade: number;
  maxAttempts: number | null;
  failureReason: string;
  stackSnippet: string | null;
  safeRefs: {
    teamId: string | null;
    evidenceId: string | null;
    matterId: string | null;
  };
};

export default function OperationsQueuesPage() {
  return (
    <PageRouteGate routeId="platform.queue_ops">
      <OperationsQueuesContent />
    </PageRouteGate>
  );
}

function OperationsQueuesContent() {
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });
  const [queues, setQueues] = useState<QueueInventoryItem[] | null>(null);
  const [measurement, setMeasurement] = useState<QueueMeasurementView | null>(null);
  const [workers, setWorkers] = useState<WorkerHealthRow[] | null>(null);
  const [matrix, setMatrix] = useState<MatrixEntry[] | null>(null);
  const [selectedQueue, setSelectedQueue] = useState<string | null>(null);
  const [failedJobs, setFailedJobs] = useState<FailedJobItem[] | null>(null);
  /**
   * The queue's ACTUAL failed depth, from Redis.
   *
   * The request caps at 50, so a dead-letter queue with 900 jobs and one with
   * exactly 50 both rendered as "50 failed jobs". Deciding whether a subsystem
   * is degraded or destroyed depends on telling those apart.
   */
  const [failedTotal, setFailedTotal] = useState<number | null>(null);
  const [failedLimit, setFailedLimit] = useState<number | null>(null);
  /* One failure container per source: a shared one means the first failure
     blanks the other two, which is the defect this replaces. */
  const [queuesError, setQueuesError] = useState<string | null>(null);
  const [workersError, setWorkersError] = useState<string | null>(null);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [replayReason, setReplayReason] = useState("");
  const [replayTarget, setReplayTarget] = useState<{
    jobId: string;
    jobName: string;
    category: ReplayCategory;
  } | null>(null);

  /**
   * THREE SOURCES, THREE OUTCOMES.
   *
   * This was `Promise.all` over the queue inventory, worker health and the
   * replay-safety matrix, behind ONE `.catch`. Any one of them failing threw
   * away the two that had answered and left the page showing no queues, no
   * workers and no replay guidance under a single sentence — during an
   * incident, on the console an operator opens to find out which queue is
   * backed up. The replay matrix is the worst of the three to lose silently:
   * `categoryFor` reads it to decide whether replaying a job is safe, and an
   * empty matrix is not "unsafe", it is "unknown".
   *
   * Each source now answers for itself, and each failure is reported where
   * that source's own section renders.
   */
  const loadAll = useCallback(() => {
    if (!teamId) return;
    setError(null);
    void Promise.allSettled([
      apiFetch(`/v1/operations/queues?teamId=${encodeURIComponent(teamId)}`, {
        method: "GET",
      }),
      apiFetch(
        `/v1/operations/queues/workers?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      ),
      apiFetch(
        `/v1/operations/queues/replay-safety?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      ),
    ]).then(([qOut, wOut, mOut]) => {
      if (qOut.status === "fulfilled") {
        const body = qOut.value as {
          queues: QueueInventoryItem[];
          measurement?: QueueMeasurementView;
        };
        setQueues(body.queues ?? []);
        setMeasurement(body.measurement ?? null);
        setQueuesError(null);
      } else {
        setQueues(null);
        setMeasurement(null);
        setQueuesError(
          toSafeUserError(qOut.reason, {
            message: "The queue inventory could not be read.",
          }).message,
        );
      }
      if (wOut.status === "fulfilled") {
        setWorkers((wOut.value as { workers: WorkerHealthRow[] }).workers ?? []);
        setWorkersError(null);
      } else {
        setWorkers(null);
        setWorkersError(
          toSafeUserError(wOut.reason, {
            message: "Worker health could not be read.",
          }).message,
        );
      }
      if (mOut.status === "fulfilled") {
        setMatrix((mOut.value as { matrix: MatrixEntry[] }).matrix ?? []);
        setMatrixError(null);
      } else {
        setMatrix(null);
        setMatrixError(
          toSafeUserError(mOut.reason, {
            message: "The replay-safety matrix could not be read.",
          }).message,
        );
      }
    });
  }, [teamId]);

  const loadFailed = useCallback(
    (queueName: string) => {
      if (!teamId) return;
      setFailedJobs(null);
      apiFetch(
        `/v1/operations/queues/${encodeURIComponent(
          queueName,
        )}/failed?teamId=${encodeURIComponent(teamId)}&limit=50`,
        { method: "GET" },
      )
        .then((r: { jobs?: FailedJobItem[]; total?: number; limit?: number }) => {
          setFailedJobs(r.jobs ?? []);
          setFailedTotal(typeof r.total === "number" ? r.total : null);
          setFailedLimit(typeof r.limit === "number" ? r.limit : null);
        })
        .catch((err: { message?: string }) =>
          setError(toSafeUserError(err, { message: "Could not load failed jobs." }).message),
        );
    },
    [teamId],
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedQueue) loadFailed(selectedQueue);
  }, [selectedQueue, loadFailed]);

  const categoryFor = useCallback(
    (queueName: string, jobName: string): ReplayCategory => {
      if (!matrix) return "unknown";
      const e = matrix.find(
        (m) => m.queueName === queueName && m.jobKind === jobName,
      );
      return e?.category ?? "unknown";
    },
    [matrix],
  );

  const performReplay = useCallback(
    async (action: "retry" | "replay") => {
      if (!teamId || !selectedQueue || !replayTarget) return;
      if (replayReason.trim().length === 0) {
        setError("Operator reason is required.");
        return;
      }
      setBusyJobId(replayTarget.jobId);
      setError(null);
      setSuccess(null);
      try {
        // D25 — the API gates RETRY exactly as it gates replay (both derive
        // the step-up need from the real job), so both go through the step-up
        // wrapper. It is transparent when no step-up is needed; a 401
        // STEP_UP_REQUIRED opens the challenge and resumes the same request.
        // Retry used to be sent bare, so retrying a signing-bearing job from
        // this page could only ever show an error.
        await stepUp.runStepUpAction(async (headers) => {
          return await apiFetch(
            `/v1/operations/queues/${encodeURIComponent(
              selectedQueue,
            )}/jobs/${encodeURIComponent(replayTarget.jobId)}/${action}`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(headers ?? {}),
              },
              body: JSON.stringify({
                teamId,
                reason: replayReason.trim(),
                expectedJobName: replayTarget.jobName,
              }),
            },
          );
        });
        setSuccess(`Job ${action} recorded.`);
        setReplayTarget(null);
        setReplayReason("");
        loadFailed(selectedQueue);
        loadAll();
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === "STEP_UP_CANCEL") {
          setError(`Step-up cancelled — no ${action} was performed.`);
        } else {
          setError(
            toSafeUserError(err, { message: `${action} failed.` }).message,
          );
        }
      } finally {
        setBusyJobId(null);
      }
    },
    [teamId, selectedQueue, replayTarget, replayReason, stepUp, loadFailed, loadAll],
  );

  const pageHeader = (
    <PageHeader
      eyebrow="Platform operations"
      title="Queue Operations"
      subtitle={"Inspect queues, triage failed jobs, replay safe jobs, and detect worker degradation. The replay-safety matrix below enforces what kinds of jobs may be replayed; destructive job kinds are hard-refused."}
      secondaryActions={
        <>
          <button type="button" className="apf-control" onClick={loadAll}>
          Refresh
          </button>
        </>
      }
    />
  );

  if (!teamId) {
    return (
      <PageShell width="full" header={pageHeader}>
        <AccessGate
          kind="WORKSPACE_REQUIRED"
          surface="Queue Operations"
          headline="Switch to a workspace to operate queues"
          reason="Queue operations are audit-attributed to the workspace you operate from."
          actions={[
            { label: "Open workspaces", href: "/workspaces", variant: "primary" },
          ]}
          testid="queue-ops-no-workspace"
        />
      </PageShell>
    );
  }

  return (
    <PageShell width="full" header={pageHeader} data-testid="operations-queues-root">

      {error ? <div className="apf-note" data-tone="critical">{error}</div> : null}
      {success ? <AdmInline state="done">{success}</AdmInline> : null}

      {/*
        Each source reports where it renders. One failing no longer removes the
        other two, and the replay matrix says so explicitly: an operator
        deciding whether a replay is safe must not read a missing matrix as
        permission.
      */}
      {queuesError ? (
        <div className="apf-note" data-tone="critical" data-queues-inventory-error>
          {queuesError} Worker health and replay safety below are unaffected.
        </div>
      ) : null}
      {measurement ? <QueueMeasurementSummary measurement={measurement} /> : null}
      <QueueOverviewCards
        queues={queues}
        workers={workers}
        selectedQueue={selectedQueue}
        onSelect={setSelectedQueue}
      />

      {workersError ? (
        <div className="apf-note" data-tone="critical" data-queues-workers-error>
          {workersError} The queue list above is unaffected.
        </div>
      ) : null}
      <WorkerHealthPanel workers={workers} />

      {matrixError ? (
        <div className="apf-note" data-tone="warning" data-queues-matrix-error>
          {matrixError} Replay safety is therefore unknown for every job below —
          not safe. Reload before replaying anything.
        </div>
      ) : null}

      {selectedQueue ? (
        <FailedJobsPanel
          queueName={selectedQueue}
          jobs={failedJobs}
          total={failedTotal}
          limit={failedLimit}
          categoryFor={categoryFor}
          onPickReplay={(j, category) => {
            setReplayTarget({
              jobId: j.jobId,
              jobName: j.jobName,
              category,
            });
            setReplayReason("");
          }}
          busyJobId={busyJobId}
        />
      ) : null}

      {replayTarget ? (
        <ReplayDialog
          target={replayTarget}
          reason={replayReason}
          onReasonChange={setReplayReason}
          onCancel={() => {
            setReplayTarget(null);
            setReplayReason("");
          }}
          onRetry={() => performReplay("retry")}
          onReplay={() => performReplay("replay")}
          busy={busyJobId !== null}
        />
      ) : null}

      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

/**
 * OA-37 — the queue's state on the shared six-state scale. The classification
 * the API sends is the authority; the legacy `health` word is mapped through
 * the shared table only when an older API omitted the classification.
 */
function queueSemantic(q: QueueInventoryItem): HealthSemantic {
  return q.classification?.state ?? toHealthSemantic(q.health);
}

/**
 * OA-45 — the four queue facts for the whole platform, above the per-queue
 * cards. One measurement: System health, Observability and Alerts read it too.
 */
function QueueMeasurementSummary({ measurement }: { measurement: QueueMeasurementView }) {
  const f = measurement.fleet;
  const r = f.retainedFailures;
  return (
    <section className="adm-card" style={{ marginTop: 16, padding: 12 }} data-testid="queue-measurement">
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Badge tone={badgeToneForHealth(f.state)}>
          <span data-testid="queue-measurement-state">{HEALTH_SEMANTIC_LABEL[f.state]}</span>
        </Badge>
        <strong style={{ fontSize: 13 }}>Queues, as measured {formatCellDateTime(measurement.measuredAtUtc)}</strong>
      </div>
      <dl
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 12,
          margin: "10px 0 0",
          fontSize: 12.5,
        }}
      >
        <div>
          <dt className="adm-help">Reachability</dt>
          <dd style={{ margin: 0 }} data-testid="queue-measurement-reachability">
            {f.reachable} of {f.queueCount} queues answered
            {f.unreachable > 0 ? ` · ${f.unreachable} did not answer` : ""}
            {f.notProbed > 0 ? ` · ${f.notProbed} not probed` : ""}
          </dd>
        </div>
        <div>
          <dt className="adm-help">Processing now</dt>
          <dd style={{ margin: 0 }} data-testid="queue-measurement-processing">
            {f.reachable === 0
              ? "Not known"
              : f.processingProblems === 0
                ? "Normal"
                : `${f.processingProblems} queue${f.processingProblems === 1 ? "" : "s"} with a current problem`}
          </dd>
        </div>
        <div>
          <dt className="adm-help">Backlog</dt>
          <dd style={{ margin: 0 }} data-testid="queue-measurement-backlog">
            {f.backlog === null
              ? "Not known"
              : `${f.backlog} waiting, active or delayed${f.backlogIsPartial ? " (a floor: not every queue answered)" : ""}`}
          </dd>
        </div>
        <div>
          <dt className="adm-help">Retained failed jobs</dt>
          <dd style={{ margin: 0 }} data-testid="queue-measurement-failures">
            {r.count === null
              ? "Not known"
              : r.count === 0
                ? "None"
                : `${r.count} on ${r.queuesWithFailures} queue${r.queuesWithFailures === 1 ? "" : "s"}`}
            {r.count && r.newestFailureAtUtc ? ` · newest ${formatCellDateTime(r.newestFailureAtUtc)}` : ""}
            {r.count && r.oldestFailureAtUtc && r.oldestFailureAtUtc !== r.newestFailureAtUtc
              ? ` · oldest ${formatCellDateTime(r.oldestFailureAtUtc)}`
              : ""}
            {r.count && r.recentQueues === 0 && r.newestFailureAtUtc
              ? " · historical: none failed in the last hour, so this is not a current outage"
              : ""}
          </dd>
        </div>
      </dl>
      <p className="adm-help" style={{ margin: "10px 0 0" }}>
        A queue is degraded only by a current problem: stalled work, a job waiting more than five
        minutes, or a failure in the last hour. Failed jobs stay in the queue until removed, so older
        ones are shown with their dates and do not by themselves mark a queue degraded. Nothing is
        replayed automatically, and destruction (purge) jobs can never be replayed.
        {measurement.heldFromEarlierProbe
          ? " The queue backend did not answer at the time shown and is not re-probed on every request; this result is held for a few seconds."
          : ""}
      </p>
      {measurement.lastKnown ? (
        <div className="apf-note" data-tone="warning" data-testid="queue-measurement-last-known">
          Last complete measurement {formatCellDateTime(measurement.lastKnown.measuredAtUtc)}:{" "}
          {measurement.lastKnown.fleet.summary} These are earlier values, not the current state.
        </div>
      ) : null}
    </section>
  );
}

/**
 * A "healthy" queue with no worker is UNOBSERVED, not healthy.
 *
 * Returns the server's own verdict unchanged in every case except the one the
 * Worker health table already contradicts: the server says healthy purely
 * from counts, and no worker has ever registered a lease for that queue.
 * When the worker read has not answered yet (`null`) nothing is overridden —
 * an unknown is not evidence either way.
 */
function effectiveHealth(
  q: QueueInventoryItem,
  workers: WorkerHealthRow[] | null,
): HealthSemantic {
  const state = queueSemantic(q);
  if (state !== "healthy" || workers === null) return state;
  const worker = workers.find((w) => w.queueName === q.queueName);
  if (!worker) return state;
  // No worker has registered: the queue is unobserved, not healthy.
  return worker.status === "missing" ? "not_measured" : state;
}

function QueueOverviewCards({
  queues,
  workers,
  selectedQueue,
  onSelect,
}: {
  queues: QueueInventoryItem[] | null;
  workers: WorkerHealthRow[] | null;
  selectedQueue: string | null;
  onSelect: (q: string) => void;
}) {
  if (queues === null) {
    return (
      <section className="adm-card" style={{ marginTop: 16 }}>
        <p className="apf-muted">Loading queues…</p>
      </section>
    );
  }
  return (
    <section
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
        gap: 8,
        marginTop: 16,
      }}
      data-testid="queue-overview"
    >
      {queues.map((q) => {
        const isSelected = selectedQueue === q.queueName;
        return (
          <button
            key={q.queueName}
            type="button"
            onClick={() => onSelect(q.queueName)}
            className="adm-card"
            style={{
              cursor: "pointer",
              textAlign: "left",
              border: isSelected
                ? `2px solid var(--accent-500)`
                : `1px solid var(--border-default)`,
              background: "var(--surface-card)",
              padding: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <strong style={{ fontSize: 13 }}>{q.label}</strong>
              {/* ===============================================================
                  THE TWO HALVES OF THIS PAGE CONTRADICTED EACH OTHER.
                  ===============================================================
                  These cards said "healthy" for all fifteen queues while the
                  Worker health table directly beneath them said every one of
                  the same fifteen was "missing", with the sentence that
                  explains exactly why the badge above was wrong:

                    "No worker has ever registered a lease. An empty queue is
                     not evidence that a worker is running."

                  The queue health is derived from COUNTS — 0 waiting, 0
                  active, 0 failed — which is precisely the inference that
                  sentence refuses. A queue nothing is consuming is not
                  healthy; it is unobserved, and on this console that is the
                  difference between "nothing to do" and "nothing is running".

                  The page already reads the worker leases for the table. The
                  badge now uses them: where the server reports the queue
                  healthy but no worker holds a lease, it says so instead.
                  Every other health verdict is the server's and is
                  untouched. */}
              <Badge tone={badgeToneForHealth(effectiveHealth(q, workers))}>
                {HEALTH_SEMANTIC_LABEL[effectiveHealth(q, workers)]}
              </Badge>
            </div>
            <div className="adm-help" style={{ marginTop: 6, fontSize: 11 }}>
              {q.queueName}
            </div>
            {q.classification && q.classification.reachability !== "reachable" ? (
              /* OA-12 — a queue that did not answer has no counts. The zeros
                 the row carries are placeholders and are not printed. */
              <div
                style={{ marginTop: 8, fontSize: 12, color: "var(--ink-secondary)" }}
                data-queue-counts="not-known"
              >
                {q.classification.reachability === "unreachable"
                  ? "Did not answer — waiting, active and failed counts are not known."
                  : "Not probed in this measurement — counts are not known."}
              </div>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    gap: 12,
                    marginTop: 8,
                    fontSize: 12,
                  }}
                >
                  <span>
                    <strong>{q.counts.waiting}</strong> waiting
                  </span>
                  <span>
                    <strong>{q.counts.active}</strong> active
                  </span>
                  <span
                    style={{
                      // Red is for a failure that is current (or whose age is
                      // not known) — not for one retained from months ago.
                      color:
                        q.counts.failed > 0 &&
                        q.classification?.retainedFailures?.recency !== "historical"
                          ? "var(--danger-strong)"
                          : "var(--ink-secondary)",
                    }}
                  >
                    <strong>{q.counts.failed}</strong>{" "}
                    {q.classification?.retainedFailures?.recency === "historical"
                      ? "retained failed"
                      : "failed"}
                  </span>
                  {q.stalledCount > 0 ? (
                    <span style={{ color: "var(--danger-strong)" }}>
                      <strong>{q.stalledCount}</strong> stalled
                    </span>
                  ) : null}
                </div>
                {q.counts.failed > 0 && q.classification?.retainedFailures ? (
                  <div
                    className="adm-help"
                    style={{ marginTop: 6, fontSize: 11 }}
                    data-queue-failure-age={q.classification.retainedFailures.recency}
                  >
                    {q.classification.retainedFailures.recency === "age_unknown"
                      ? "Failure time could not be read."
                      : <>
                          Newest failure{" "}
                          {q.classification.retainedFailures.newestFailureAtUtc
                            ? formatCellDateTime(q.classification.retainedFailures.newestFailureAtUtc)
                            : "—"}
                          {q.classification.retainedFailures.oldestFailureAtUtc &&
                          q.classification.retainedFailures.oldestFailureAtUtc !==
                            q.classification.retainedFailures.newestFailureAtUtc
                            ? <> · oldest {formatCellDateTime(q.classification.retainedFailures.oldestFailureAtUtc)}</>
                            : null}
                          {q.classification.retainedFailures.recency === "historical"
                            ? " · historical, not a current outage"
                            : " · within the last hour"}
                        </>}
                  </div>
                ) : null}
              </>
            )}
          </button>
        );
      })}
    </section>
  );
}

function WorkerHealthPanel({ workers }: { workers: WorkerHealthRow[] | null }) {
  if (workers === null) return null;
  const degradedOrMissing = workers.filter(
    (w) => w.status === "degraded" || w.status === "missing",
  );
  if (degradedOrMissing.length === 0) {
    return (
      <section
        className="adm-card"
        style={{
          marginTop: 12,
          background: "var(--success-subtle-bg)",
          border: "1px solid var(--success-border)",
        }}
      >
        <span style={{ fontSize: 13, color: "var(--success-strong)" }}>
          All workers reporting healthy.
        </span>
      </section>
    );
  }
  return (
    <section
      className="adm-card" style={{ marginTop: 12 }}
      data-testid="worker-health"
    >
      <h2 className="apf-section-title">Worker health</h2>
      <div className="apf-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Queue</th>
              <th>Status</th>
              <th>Stalled</th>
              <th>Recommended action</th>
            </tr>
          </thead>
          <tbody>
            {degradedOrMissing.map((w) => (
              <tr key={w.queueName}>
                <td>
                  <code style={{ fontFamily: "monospace", fontSize: 12 }}>
                    {w.queueName}
                  </code>
                </td>
                <td>
                  <Badge tone={w.status === "missing"
                        ? "risk"
                        : "pending"}>
                    {identifierLabel(w.status)}
                  </Badge>
                </td>
                <td>{w.stalledCount}</td>
                <td>
                  <span style={{ fontSize: 12 }}>
                    {w.recommendedAction ?? "—"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function categoryBadge(c: ReplayCategory) {
  if (c === "safe")
    return "verified";
  if (c === "requires_step_up")
    return "pending";
  if (c === "forbidden")
    return "risk";
  return "neutral";
}

function FailedJobsPanel({
  queueName,
  jobs,
  total,
  limit,
  categoryFor,
  onPickReplay,
  busyJobId,
}: {
  queueName: string;
  jobs: FailedJobItem[] | null;
  /** The queue's exact failed depth from Redis; null when unavailable. */
  total: number | null;
  /** The cap the request applied, echoed back. */
  limit: number | null;
  categoryFor: (queueName: string, jobName: string) => ReplayCategory;
  onPickReplay: (j: FailedJobItem, category: ReplayCategory) => void;
  busyJobId: string | null;
}) {
  return (
    <section
      className="adm-card" style={{ marginTop: 12, padding: 0 }}
      data-testid="failed-jobs-panel"
    >
      <div
        style={{
          padding: 12,
          borderBottom: `1px solid var(--border-default)`,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <strong style={{ fontSize: 14 }}>Failed jobs · {queueName}</strong>
      </div>
      {jobs === null ? (
        <p className="adm-help" style={{ padding: 16 }}>Loading…</p>
      ) : jobs.length === 0 ? (
        <p className="adm-help" style={{ padding: 24 }}>
          {/* The queue name is the filter on this page, so the empty message
              has to name it. "No failed jobs" alone reads as "the platform has
              no failed jobs", which during an incident is the difference
              between all clear and looking in the wrong place. */}
          No failed jobs in <strong>{queueName}</strong>. Other queues may still
          have failures — pick another above to check.
        </p>
      ) : (
        <div className="apf-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Job id</th>
                <th>Job name</th>
                <th>Replay safety</th>
                <th>Failed</th>
                <th>Attempts</th>
                <th>Reason</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const cat = categoryFor(queueName, j.jobName);
                const disabled = cat === "forbidden" || cat === "unknown";
                return (
                  <tr key={j.jobId}>
                    <td>
                      <code style={{ fontFamily: "monospace", fontSize: 11 }}>
                        {j.jobId.slice(0, 18)}
                        {j.jobId.length > 18 ? "…" : ""}
                      </code>
                    </td>
                    <td>{j.jobName}</td>
                    <td>
                      <Badge tone={categoryBadge(cat)}>{cat}</Badge>
                    </td>
                    <td>
                      <span className="apf-muted">
                        {formatCellDateTime(j.failedAtUtc)}
                      </span>
                    </td>
                    <td>
                      {j.attemptsMade}
                      {j.maxAttempts ? ` / ${j.maxAttempts}` : ""}
                    </td>
                    <td>
                      <span
                        style={{
                          fontSize: 11,
                          fontFamily: "monospace",
                          color: "var(--ink-secondary)",
                        }}
                      >
                        {j.failureReason}
                      </span>
                    </td>
                    <td>
                      {disabled ? (
                        <span className="adm-help" style={{ fontSize: 11 }}>
                          {cat === "forbidden"
                            ? "Forbidden — diagnose via audit center"
                            : "Unknown kind — refused"}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="apf-control"
                          disabled={busyJobId !== null}
                          onClick={() => onPickReplay(j, cat)}
                        >
                          Replay…
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* The failed-job list asks for 50. An operator draining a queue needs to know whether 50 is the backlog or the first page of it. */}
          <ResultCount
            shown={jobs?.length ?? 0}
            total={total ?? undefined}
            cap={limit ?? undefined}
            noun="failed job"
            loading={jobs === null}
            data-testid="admin-queues-failed-count"
          />
        </div>
      )}
    </section>
  );
}

function ReplayDialog({
  target,
  reason,
  onReasonChange,
  onCancel,
  onRetry,
  onReplay,
  busy,
}: {
  target: { jobId: string; jobName: string; category: ReplayCategory };
  reason: string;
  onReasonChange: (s: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onReplay: () => void;
  busy: boolean;
}) {
  return (
    <AdmOverlay
      shape="dialog"
      title="Replay job"
      subtitle={
        <>
          <span className="adm-mono">{target.jobName}</span>{" "}
          <span className="adm-mono">{target.jobId.slice(0, 24)}</span>{" "}
          <Badge tone={categoryBadge(target.category)}>{identifierLabel(target.category)}</Badge>
        </>
      }
      onClose={onCancel}
      testId="replay-dialog"
    >
      {/* What each button does to THIS job, before the operator picks one.
          The dialog is the confirmation for both actions: it names the job,
          demands a reason, and is the only way either request is sent. */}
      <p className="adm-help" style={{ marginTop: 8 }} data-testid="replay-effect">
        <strong>Retry attempt</strong> re-runs this one failed job in place and
        keeps its history. <strong>Replay</strong> enqueues a fresh copy of the
        job; if the original completed part of its work, that work is repeated.
        Both are recorded with your reason in the operations audit log.
        {target.category === "forbidden"
          ? " This job kind is forbidden to replay and the server will refuse the replay."
          : null}
      </p>
      <label style={{ display: "block", marginTop: 8, fontSize: 12 }}>
        Operator reason (required)
        <input
          className="adm-input" style={{ marginTop: 4 }}
          value={reason}
          onChange={(e) => onReasonChange(e.target.value)}
          placeholder="e.g. upstream API recovered; investigated incident XYZ"
          data-testid="replay-reason"
        />
      </label>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button
          type="button"
          className="apf-control"
          onClick={onRetry}
          disabled={busy || reason.trim().length === 0}
        >
          {busy ? "Retrying…" : "Retry attempt"}
        </button>
        <Button variant="primary" size="sm"
          onClick={onReplay}
          disabled={busy || reason.trim().length === 0}
        >
          {busy
            ? "Replaying…"
            : target.category === "requires_step_up"
              ? "Replay (step-up)"
              : "Replay"}
        </Button>
      </div>
      {target.category === "requires_step_up" ? (
        <p className="adm-help" style={{ marginTop: 8 }}>
          ⚠ This job kind requires step-up confirmation before the replay
          executes.
        </p>
      ) : null}
    </AdmOverlay>
  );
}
