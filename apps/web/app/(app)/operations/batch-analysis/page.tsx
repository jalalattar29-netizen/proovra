"use client";
import { confirmationText } from "../../../../lib/confirmation-copy";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";
import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../../providers";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { useToast, Skeleton } from "../../../../components/ui";
import { Button } from "../../../../components/ui/Button";
import { Card } from "../../../../components/ui/Card";
import { EmptyState } from "../../../../components/ui/EmptyState";
import DashboardShell from "../../../../components/dashboard/DashboardShell";
import {
  dashboardStyles,
  getStatusPillStyle,
} from "../../../../components/dashboard/styles";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { SurfaceGate } from "../../../../components/surface/SurfaceGate";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import {
  BATCH_ANALYSIS_MODE_NOTE,
  summarizeBatchResults,
  type BatchResultsSummary,
} from "../../../../lib/operations/batch-analysis-results";

interface BatchJob {
  id: string;
  name: string;
  status: "pending" | "processing" | "completed" | "failed" | "cancelled";
  totalItems: number;
  processedItems: number;
  failedItems: number;
  createdAt: string;
  completedAt?: string;
  progress: number;
}

// Phase 38.14 — wrap in canonical PageRouteGate.
// F-21 — and in the surface gate: this page's PROFESSIONAL tier rule was keyed
// to the retired /dashboard/batch-analysis URL, so a Free account loaded it.
export default function BatchAnalysisPage() {
  return (
    <SurfaceGate>
      <PageRouteGate routeId="dashboard.batch_analysis">
        <BatchAnalysisPageInner />
      </PageRouteGate>
    </SurfaceGate>
  );
}

/** F-21 — poll cadence while a job is running; none once every job has settled. */
const BATCH_POLL_INTERVAL_MS = 4_000;

function BatchAnalysisPageInner() {
  const expansionCopy = useExpansionCopy();
  const { user } = useAuth();
  const { addToast } = useToast();
  const { confirm } = useConfirmAction();

  const [jobs, setJobs] = useState<BatchJob[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  /**
   * B6-F-42 — a failed list read is said, never shown as "No Batch Jobs". A
   * plan without this surface (ENTITLEMENT_REQUIRED) is NOT_INCLUDED, which no
   * retry can change; anything else is FAILED, with a retry.
   */
  const [listState, setListState] = useState<"ok" | "failed" | "not_included">("ok");
  const [submitting, setSubmitting] = useState(false);
  /**
   * B6-F-42 (native D11 parity) — create and process are two calls. When the
   * second fails the job EXISTS (pending); it is remembered against the draft
   * it was made from so a retry starts THAT job instead of creating another.
   * `creating` holds across a double click before React re-renders.
   */
  const creating = useRef(false);
  const createdNotStarted = useRef<{ signature: string; id: string } | null>(null);
  const [showNewJobForm, setShowNewJobForm] = useState(false);
  const [evidenceIds, setEvidenceIds] = useState("");
  const [jobName, setJobName] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  /**
   * B6-F-41 — per-job metadata summary (type / verification breakdowns) read
   * from GET /results on request. "failed" is said, never drawn as empty data.
   */
  const [summaries, setSummaries] = useState<
    Record<string, BatchResultsSummary | "loading" | "failed">
  >({});

  /*
   * F-21 — POLL ONLY WHILE SOMETHING CAN CHANGE, AND ONLY WHILE VISIBLE.
   *
   * This polled every 4 s for as long as the page was mounted — hidden tab or
   * not, and with every job long finished — and each poll is an audited list
   * read. A settled list changes only when the person acts here (create,
   * process, cancel), and each of those reloads the list itself.
   */
  const hasActiveJobs = jobs.some((j) => j.status === "pending" || j.status === "processing");

  useEffect(() => {
    void loadJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadJobs();
    }, BATCH_POLL_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void loadJobs();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveJobs, user?.id]);

  const loadJobs = async () => {
    try {
      const data = await apiFetch("/v1/batch-analysis");
      setJobs(Array.isArray(data?.data) ? data.data : []);
      setTruncated(data?.truncated === true);
      setListState("ok");
    } catch (err) {
      const e = (err ?? {}) as { code?: unknown; details?: Record<string, unknown> };
      if (e.code === "ENTITLEMENT_REQUIRED") setListState("not_included");
      // A failed POLL keeps the list on screen; with nothing on screen the
      // failure is the state.
      else setListState("failed");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!jobName.trim() || !evidenceIds.trim()) {
      addToast("Please fill in all required fields", "error");
      return;
    }

    const ids = evidenceIds
      .split("\n")
      .map((id) => id.trim())
      .filter(Boolean);

    if (ids.length === 0) {
      addToast("Please enter at least one evidence ID", "error");
      return;
    }

    if (creating.current) return;
    creating.current = true;
    setSubmitting(true);
    const signature = JSON.stringify([jobName.trim(), jobDescription.trim(), [...ids].sort()]);
    let id: string | null =
      createdNotStarted.current?.signature === signature ? createdNotStarted.current.id : null;
    try {
      if (!id) {
        const data = await apiFetch("/v1/batch-analysis", {
          method: "POST",
          body: JSON.stringify({
            evidenceIds: ids,
            name: jobName.trim(),
            description: jobDescription.trim() || undefined,
          }),
        });
        id = typeof data?.data?.id === "string" ? data.data.id : null;
        if (!id) {
          addToast("The batch job could not be confirmed. Check the list before trying again.", "error");
          await loadJobs();
          return;
        }
        createdNotStarted.current = { signature, id };
      }

      try {
        await apiFetch(`/v1/batch-analysis/${id}/process`, {
          method: "POST",
        });
      } catch (err) {
        // The job exists and is NOT running. Keep the draft so a retry starts
        // this same job.
        addToast(
          `The batch job was created but did not start. Press Create & Start again to start it — no second job is created. ${
            toSafeUserError(err, { message: "" }).message
          }`.trim(),
          "error",
        );
        await loadJobs();
        return;
      }

      createdNotStarted.current = null;
      setJobName("");
      setEvidenceIds("");
      setJobDescription("");
      setShowNewJobForm(false);

      await loadJobs();
      addToast("Batch job created and processing started", "success");
    } catch (err) {
      const message =
        toSafeUserError(err, { message: "Failed to create batch job" }).message;
      addToast(message, "error");
    } finally {
      creating.current = false;
      setSubmitting(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    const ok = await confirm({
      title: confirmationText("Cancel this batch job?", expansionCopy.locale),
      description:
        confirmationText("In-progress items will stop. Already completed items keep their results.", expansionCopy.locale),
      confirmLabel: confirmationText("Cancel job", expansionCopy.locale),
      cancelLabel: confirmationText("Keep running", expansionCopy.locale),
      tone: "warning",
      testId: "batch-cancel",
    });
    if (!ok) return;

    try {
      await apiFetch(`/v1/batch-analysis/${jobId}/cancel`, {
        method: "POST",
      });

      await loadJobs();
      addToast("Batch job cancelled", "success");
    } catch (err) {
      const message =
        toSafeUserError(err, { message: "Failed to cancel batch job" }).message;
      addToast(message, "error");
    }
  };

  const handleViewSummary = async (jobId: string) => {
    setSummaries((prev) => ({ ...prev, [jobId]: "loading" }));
    try {
      const body = await apiFetch(`/v1/batch-analysis/${jobId}/results`);
      setSummaries((prev) => ({ ...prev, [jobId]: summarizeBatchResults(body) }));
    } catch {
      setSummaries((prev) => ({ ...prev, [jobId]: "failed" }));
    }
  };

  const handleExportResults = async (jobId: string) => {
    try {
      // B6-F-42 / AUTHZ-006 — through apiFetch, which names the workspace on
      // screen (x-proovra-workspace-id), carries the session and the auth
      // retry, and raises a typed refusal. The raw fetch sent none of that,
      // so the API read the account's stored workspace pointer instead — one
      // another tab may have moved.
      const csv = String(
        (await apiFetch(`/v1/batch-analysis/${jobId}/export`, {}, { rawText: true })) ?? "",
      );
      const blob = new Blob([csv], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");

      a.href = url;
      a.download = `batch-${jobId}.csv`;
      a.click();

      window.URL.revokeObjectURL(url);
      addToast("Results exported successfully", "success");
    } catch (err) {
      const message =
        toSafeUserError(err, { message: "Failed to export results" }).message;
      addToast(message, "error");
    }
  };

  const pendingJobs = useMemo(
    () => jobs.filter((job) => ["pending", "processing"].includes(job.status)).length,
    [jobs]
  );

  return (
    <DashboardShell
      eyebrow={expansionCopy.text("Batch Analysis")}
      title={expansionCopy.text("Analyze multiple evidence items")}
      highlight={expansionCopy.text("at once.")}
      description={
        expansionCopy.text(<>{expansionCopy.text("Create batch jobs, monitor progress, review outcomes, and export result sets for larger evidence workloads.")}</>)
      }
      action={
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          variant="primary"
          onClick={() => setShowNewJobForm((prev) => !prev)}
          className="dashboard-batch-responsive-btn"
        >{expansionCopy.text("+ New Batch Job")}</Button>
      }
    >
      <style jsx global>{`
        .dashboard-batch-page {
          display: grid;
          gap: 16px;
        }

        .dashboard-batch-page .dashboard-batch-metrics-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
          gap: 16px;
        }

        .dashboard-batch-page .dashboard-batch-job-list {
          display: grid;
          gap: 16px;
        }

        .dashboard-batch-page .dashboard-batch-job-card-inner {
          display: grid;
          gap: 16px;
          min-width: 0;
        }

        .dashboard-batch-page .dashboard-batch-job-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 14px;
          flex-wrap: wrap;
        }

        .dashboard-batch-page .dashboard-batch-job-header-main {
          min-width: 0;
          flex: 1 1 320px;
        }

        .dashboard-batch-page .dashboard-batch-job-title {
          font-size: 18px;
          font-weight: 700;
          color: var(--app-ink-heading);
          margin: 0;
          line-height: 1.35;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-batch-page .dashboard-batch-job-date {
          font-size: 12px;
          color: var(--app-ink-secondary);
          margin-top: 6px;
          margin-bottom: 0;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-batch-page .dashboard-batch-job-status {
          flex-shrink: 0;
          max-width: 100%;
          white-space: normal;
          text-align: center;
          line-height: 1.35;
        }

        .dashboard-batch-page .dashboard-batch-progress-row {
          display: flex;
          justify-content: space-between;
          gap: 12px;
          align-items: center;
          flex-wrap: wrap;
          font-size: 13px;
          margin-bottom: 8px;
        }

        .dashboard-batch-page .dashboard-batch-progress-row span {
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-batch-page .dashboard-batch-stats-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
          gap: 14px;
        }

        .dashboard-batch-page .dashboard-batch-actions-row {
          display: flex;
          gap: 10px;
          padding-top: 12px;
          border-top: 1px solid var(--border-default);
          flex-wrap: wrap;
        }

        .dashboard-batch-page .dashboard-batch-form-grid {
          display: grid;
          gap: 14px;
          min-width: 0;
        }

        .dashboard-batch-page .dashboard-batch-form-actions {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
        }

        .dashboard-batch-page .dashboard-batch-form-actions > * {
          flex: 1 1 220px;
        }

        .dashboard-batch-page .dashboard-batch-mono {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 13px;
        }

        .dashboard-batch-page .dashboard-batch-card-metric-value {
          font-size: 34px;
          font-weight: 800;
          margin-top: 8px;
          line-height: 1;
          letter-spacing: -0.04em;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        .dashboard-batch-page .dashboard-batch-card-metric-sub {
          font-size: 12px;
          color: var(--app-ink-secondary);
          margin-top: 8px;
          overflow-wrap: anywhere;
          word-break: break-word;
        }

        @media (max-width: 760px) {
          .dashboard-batch-page .dashboard-batch-form-actions {
            flex-direction: column;
          }

          .dashboard-batch-page .dashboard-batch-form-actions > * {
            width: 100%;
            flex: 1 1 100%;
          }

          .dashboard-batch-page .dashboard-batch-actions-row {
            flex-direction: column;
            align-items: stretch;
          }

          .dashboard-batch-page .dashboard-batch-actions-row > * {
            width: 100%;
          }

          .dashboard-batch-page .dashboard-batch-job-header {
            flex-direction: column;
            align-items: stretch;
          }

          .dashboard-batch-page .dashboard-batch-job-status {
            align-self: flex-start;
          }

          .dashboard-batch-page .dashboard-batch-responsive-btn {
            width: 100%;
            min-width: 0;
          }
        }
      `}</style>

      <div className="dashboard-batch-page">
        {/* B6-F-41 — say what a batch run is: a metadata pass, not content analysis. */}
        <p
          data-batch-mode-note="METADATA_ONLY"
          style={{ margin: 0, fontSize: 13, color: "var(--app-ink-secondary)" }}
        >
          {BATCH_ANALYSIS_MODE_NOTE}
        </p>
        {showNewJobForm && (
          <Card
            padding="none"
          >
            <div className="p-6 md:p-7">
              <form onSubmit={handleCreateJob} className="dashboard-batch-form-grid">
                <div>
                  <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    style={{
                      display: "block",
                      fontSize: 13,
                      marginBottom: 6,
                      color: "var(--app-ink-secondary)",
                    }}
                  >{expansionCopy.text("Batch Name")}</label>
                  <input
                    type="text"
                    value={jobName}
                    onChange={(e) => setJobName(e.target.value)}
                    placeholder={expansionCopy.text("e.g., Q1 2026 Review")}
                    className="app-form-input"
                  />
                </div>

                <div>
                  <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    style={{
                      display: "block",
                      fontSize: 13,
                      marginBottom: 6,
                      color: "var(--app-ink-secondary)",
                    }}
                  >{expansionCopy.text("Description (optional)")}</label>
                  <textarea
                    value={jobDescription}
                    onChange={(e) => setJobDescription(e.target.value)}
                    placeholder={expansionCopy.text("Add notes about this batch")}
                    rows={2}
                    className="app-form-input"
                  />
                </div>

                <div>
                  <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    style={{
                      display: "block",
                      fontSize: 13,
                      marginBottom: 6,
                      color: "var(--app-ink-secondary)",
                    }}
                  >{expansionCopy.text("Evidence IDs (one per line)")}</label>
                  <textarea
                    value={evidenceIds}
                    onChange={(e) => setEvidenceIds(e.target.value)}
                    placeholder={expansionCopy.text("e.g.\nabc-123\ndef-456\nghi-789")}
                    rows={6}
                    className="app-form-input dashboard-batch-mono"
                  />
                </div>

                <div className="dashboard-batch-form-actions">
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="submit"
                    variant="primary"
                    disabled={submitting}
                    loading={submitting}
                    data-batch-create-submit
                  >{expansionCopy.text("Create & Start Batch")}</Button>

                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    type="button"
                    onClick={() => setShowNewJobForm(false)}
                    variant="secondary"
                  >{expansionCopy.text("Cancel")}</Button>
                </div>
              </form>
            </div>
          </Card>
        )}

        <div className="dashboard-batch-metrics-grid">
          {[
            {
              label: "Total Jobs",
              value: jobs.length,
              sub: "All batch jobs",
              color: "var(--app-ink-heading)",
            },
            {
              label: "Active Jobs",
              value: pendingJobs,
              sub: "Pending or processing",
              color: "var(--app-ink-heading)",
            },
          ].map((item) => (
            <Card
              key={item.label}
              padding="none"
            >
              <div className="p-6">
                <div style={{ fontSize: 13, color: "var(--app-ink-secondary)" }}>
                  {expansionCopy.text(item.label)}
                </div>
                <div
                  className="dashboard-batch-card-metric-value"
                  style={{ color: item.color }}
                >
                  {item.value}
                </div>
                <div className="dashboard-batch-card-metric-sub">{item.sub}</div>
              </div>
            </Card>
          ))}
        </div>

        {listState !== "ok" && jobs.length === 0 && !loading ? (
          <Card padding="none">
            <div className="p-6" data-batch-list-state={listState}>
              {expansionCopy.text(listState === "not_included" ? (
                <EmptyState
                  title={expansionCopy.text("Batch analysis is not included")}
                  purpose="Batch analysis is not part of this workspace's plan."
                />
              ) : (
                <EmptyState
                  title={expansionCopy.text("Batch jobs could not be loaded")}
                  purpose="This is not an empty list — the jobs could not be read just now."
                  action={
                    <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" onClick={() => void loadJobs()}>{expansionCopy.text("Try again")}</Button>
                  }
                />
              ))}
            </div>
          </Card>
        ) : loading && jobs.length === 0 ? (
          <div style={{ display: "grid", gap: 16 }}>
            <Card
              padding="none"
            >
              <div className="p-6">
                <Skeleton width="100%" height="200px" />
              </div>
            </Card>
          </div>
        ) : jobs.length === 0 ? (
          <Card
            padding="none"
          >
            <div className="p-6">
              <EmptyState
                title={expansionCopy.text("No Batch Jobs")}
                purpose="Create your first batch job to analyze multiple evidence items."
                action={
                  <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="primary" onClick={() => setShowNewJobForm(true)}>{expansionCopy.text("Create Batch Job")}</Button>
                }
              />
            </div>
          </Card>
        ) : (
          <div className="dashboard-batch-job-list">
            {expansionCopy.text(truncated ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="text-sm" data-batch-list-truncated>{expansionCopy.text("Showing your ")}{jobs.length}{expansionCopy.text(" most recent jobs.")}</p>
            ) : null)}
            {jobs.map((job) => (
              <Card
                key={job.id}
                padding="none"
              >
                <div className="p-6 md:p-7">
                  <div className="dashboard-batch-job-card-inner">
                    <div className="dashboard-batch-job-header">
                      <div className="dashboard-batch-job-header-main">
                        <h3 className="dashboard-batch-job-title">{job.name}</h3>
                        <p className="dashboard-batch-job-date">
                          {formatUserDateTime(job.createdAt)}
                        </p>
                      </div>

                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                        className="dashboard-batch-job-status"
                        style={{
                          ...getStatusPillStyle(job.status),
                          padding: "8px 12px",
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                          textTransform: "capitalize",
                        }}
                      >
                        {expansionCopy.text(identifierLabel(job.status))}
                      </span>
                    </div>

                    <div>
                      <div className="dashboard-batch-progress-row">
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "var(--app-ink-secondary)" }}>{expansionCopy.text("Progress")}</span>
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "var(--app-ink-heading)", fontWeight: 600 }}>
                          {expansionCopy.text(job.processedItems + job.failedItems)}{expansionCopy.text(" / ")}{job.totalItems}
                        </span>
                      </div>

                      <div style={dashboardStyles.progressTrack}>
                        <div
                          style={{
                            width: `${job.progress}%`,
                            height: "100%",
                            background: "var(--accent-500)",
                            borderRadius: 999,
                          }}
                        />
                      </div>
                    </div>

                    <div className="dashboard-batch-stats-grid">
                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 14,
                          borderRadius: 16,
                        }}
                      >
                        <div style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}>{expansionCopy.text("Processed")}</div>
                        <div
                          style={{
                            fontSize: 24,
                            fontWeight: 800,
                            color: "var(--success-ink)",
                            marginTop: 4,
                          }}
                        >
                          {job.processedItems}
                        </div>
                      </div>

                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 14,
                          borderRadius: 16,
                        }}
                      >
                        <div style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}>{expansionCopy.text("Failed")}</div>
                        <div
                          style={{
                            fontSize: 24,
                            fontWeight: 800,
                            color: "var(--error)",
                            marginTop: 4,
                          }}
                        >
                          {job.failedItems}
                        </div>
                      </div>

                      <div
                        style={{
                          ...dashboardStyles.softCard,
                          padding: 14,
                          borderRadius: 16,
                        }}
                      >
                        <div style={{ fontSize: 12, color: "var(--app-ink-secondary)" }}>{expansionCopy.text("Pending")}</div>
                        <div
                          style={{
                            fontSize: 24,
                            fontWeight: 800,
                            color: "var(--app-ink-heading)",
                            marginTop: 4,
                          }}
                        >
                          {expansionCopy.text(Math.max(
                            0,
                            job.totalItems - job.processedItems - job.failedItems
                          ))}
                        </div>
                      </div>
                    </div>

                    {(() => {
                      const summary = summaries[job.id];
                      if (!summary) return null;
                      if (summary === "loading") {
                        return <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, fontSize: 13 }}>{expansionCopy.text("Loading summary…")}</p>;
                      }
                      if (summary === "failed") {
                        return (
                          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-batch-summary-state="failed" style={{ margin: 0, fontSize: 13 }}>{expansionCopy.text("The summary could not be loaded. Try again.")}</p>
                        );
                      }
                      const empty =
                        summary.typeBreakdown.length === 0 &&
                        summary.verificationBreakdown.length === 0;
                      return (
                        <div data-batch-summary={job.id} style={{ display: "grid", gap: 8, fontSize: 13 }}>
                          {empty ? (
                            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0 }}>{expansionCopy.text("This run recorded no metadata breakdown.")}</p>
                          ) : (
                            <>
                              {[
                                { title: "Record types", rows: summary.typeBreakdown, key: "type" },
                                { title: "Verification status", rows: summary.verificationBreakdown, key: "verification" },
                              ].map((group) =>
                                group.rows.length > 0 ? (
                                  <div key={group.key} data-batch-breakdown={group.key}>
                                    <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(group.title)}</strong>
                                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                                      {group.rows.map((row) => (
                                        <li key={row.label}>
                                          {identifierLabel(row.label)}{expansionCopy.text(": ")}{row.count}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                ) : null,
                              )}
                            </>
                          )}
                        </div>
                      );
                    })()}

                    <div className="dashboard-batch-actions-row">
                      {expansionCopy.text((job.status === "completed" || job.status === "cancelled") && (
                        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          onClick={() => void handleViewSummary(job.id)}
                          variant="secondary"
                          data-batch-view-summary={job.id}
                        >{expansionCopy.text("View summary")}</Button>
                      ))}
                      {expansionCopy.text(job.status === "completed" && (
                        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          onClick={() => handleExportResults(job.id)}
                          variant="secondary"
                        >{expansionCopy.text("Export CSV")}</Button>
                      ))}

                      {expansionCopy.text(["pending", "processing"].includes(job.status) && (
                        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                          onClick={() => handleCancelJob(job.id)}
                          variant="destructive"
                        >{expansionCopy.text("Cancel")}</Button>
                      ))}
                    </div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}