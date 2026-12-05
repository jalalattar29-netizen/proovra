"use client";

/**
 * Phase P2.6 — Recovery operations dashboard.
 *
 * Consumes the P2.5 backend:
 *
 *   GET  /v1/operations/recovery
 *   POST /v1/operations/recovery/validate-backup
 *   POST /v1/operations/recovery/validate-restore   (step-up)
 *   GET  /v1/operations/recovery/reports
 *   GET  /v1/operations/recovery/reports/:id
 *
 * Sections:
 *   1. Readiness header — last backup / restore report + Object Lock mode.
 *   2. Unsupported domains panel — honest disclosure.
 *   3. Run-backup-validation button.
 *   4. Run-restore-validation button (step-up gated).
 *   5. Recent reports table + drawer.
 *
 * Hard rules:
 *   * Unsupported checks render with a distinct neutral badge.
 *     NEVER green.
 *   * No fake "everything healthy" copy. The dashboard always names
 *     the unsupported domains.
 *   * Restore validation requires step-up server-side; the UI
 *     surfaces the modal via `useStepUpAction`.
 */

import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { useTeamId } from "../../../../../lib/platform-context";
import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import {
  PageShell,
  PageHeader,
} from "../../../../../components/ui/PageShell";
import "../admin-platform.css";
import { AccessGate } from "../../../../../components/access/AccessGate";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";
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
import { identifierLabel } from "@proovra/shared";

type ValidationOutcome = "passed" | "warning" | "failed" | "unsupported";

/**
 * OA-38 — WHAT THE TWO RUNS ACTUALLY EXECUTE.
 *
 * The confirmation dialogs said the backup run "checks the most recent backup
 * set" and the restore run "rehearses a restore … into an isolated validation
 * target". Neither happens. These lists restate, check for check, what
 * `recovery-validation.service.ts` executes (validateBackupInner /
 * validateRestoreInner), and what it reports as unsupported.
 */
const BACKUP_VALIDATION_CHECKS: ReadonlyArray<string> = [
  "Database connectivity (one read query)",
  "S3 Object Lock status of the evidence bucket",
  "A sample of this workspace's recent export artifacts is present in storage",
  "Audit-trail continuity over the last 24 hours",
];
const BACKUP_VALIDATION_UNSUPPORTED: ReadonlyArray<string> = [
  "Database backups (not read by this run)",
  "S3 object backups / versioning",
];
const RESTORE_VALIDATION_CHECKS: ReadonlyArray<string> = [
  "Schema migrations are recorded in the database",
  "Object Lock retention is configured on the evidence bucket",
  "Audit lineage continuity over the last 7 days",
  "Queue / Redis reachability",
];
const RESTORE_VALIDATION_UNSUPPORTED: ReadonlyArray<string> = [
  "Full disaster-recovery rehearsal",
  "Cross-region failover",
];

const BACKUP_VALIDATION_DESCRIPTION =
  "Runs four application-layer checks for the active workspace: database connectivity, S3 Object Lock status, presence of a sample of recent export artifacts, and audit-trail continuity over 24 hours. It does not read or verify a database backup. Nothing is restored and no evidence or configuration is changed; the result is recorded as a report in the workspace's recovery history.";
const RESTORE_VALIDATION_DESCRIPTION =
  "Runs four readiness checks: schema migrations recorded, Object Lock retention configured, audit lineage continuity over 7 days, and queue / Redis reachability. It does not restore a database or any object, and it is not a restore drill. Live data is not modified; the result is recorded as a report in the workspace's recovery history. Step-up is required before it runs.";

type ValidationCheck = {
  id: string;
  label: string;
  outcome: ValidationOutcome;
  detail: string;
  unsupported: boolean;
};

type RecoveryReportKind =
  | "backup_validation_report"
  | "restore_validation_report"
  | "recovery_readiness_report"
  | "missing_coverage_report";

const REPORT_KIND_LABEL: Record<string, string> = {
  backup_validation_report: "Backup validation",
  restore_validation_report: "Restore validation",
  recovery_readiness_report: "Recovery readiness",
  missing_coverage_report: "Missing coverage",
};

function reportKindLabel(kind: string): string {
  return REPORT_KIND_LABEL[kind] ?? identifierLabel(kind);
}

type RecoveryValidationReport = {
  reportId: string;
  kind: RecoveryReportKind;
  teamId: string;
  startedAtUtc: string;
  finishedAtUtc: string;
  overallOutcome: ValidationOutcome;
  checks: ReadonlyArray<ValidationCheck>;
  unsupportedDomains: ReadonlyArray<string>;
  recommendedAction: string | null;
};

type ReadinessOverview = {
  readiness: {
    objectLockMode: string;
    lastBackupReport: {
      reportId: string;
      generatedAtUtc: string;
      outcome: ValidationOutcome | null;
    } | null;
    lastRestoreReport: {
      reportId: string;
      generatedAtUtc: string;
      outcome: ValidationOutcome | null;
    } | null;
    unsupportedDomains: ReadonlyArray<string>;
  };
  recentReports: ReadonlyArray<{
    reportId: string;
    kind: RecoveryReportKind;
    generatedAtUtc: string;
    outcome: ValidationOutcome | null;
  }>;
  /** The server's own cap on `recentReports` — see the GET handler. */
  recentReportsCap?: number;
};

export default function OperationsRecoveryPage() {
  return (
    <PageRouteGate routeId="operations.recovery">
      <OperationsRecoveryContent />
    </PageRouteGate>
  );
}

function OperationsRecoveryContent() {
  const teamId = useTeamId();
  const stepUp = useStepUpAction({ teamId });
  const [overview, setOverview] = useState<ReadinessOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] =
    useState<RecoveryValidationReport | null>(null);
  const { confirm } = useConfirmAction();

  /**
   * A RESPONSE THAT LANDS AFTER A WORKSPACE SWITCH BELONGS TO THE OLD ONE.
   *
   * GATE B §B1 (STALE). `load` is keyed on `teamId` and re-runs on a switch,
   * and the in-flight read from the PREVIOUS workspace had nothing to stop it:
   * its `.then` still called `setOverview`, so whichever request finished last
   * decided what a recovery-readiness page showed. On a surface whose whole
   * purpose is to say whether THIS workspace can be restored, attributing one
   * workspace's readiness to another is the worst answer available.
   *
   * `load` is also re-invoked by the two validate mutations, so the generation
   * lives in a ref that every caller shares rather than in one closure.
   */
  const loadGeneration = useRef(0);

  const load = useCallback(() => {
    if (!teamId) return;
    const generation = loadGeneration.current + 1;
    loadGeneration.current = generation;
    const isStale = () => loadGeneration.current !== generation;
    setError(null);
    apiFetch(
      `/v1/operations/recovery?teamId=${encodeURIComponent(teamId)}`,
      { method: "GET" },
    )
      .then((r: ReadinessOverview) => {
        if (isStale()) return;
        setOverview(r);
      })
      .catch((err: { message?: string }) => {
        if (isStale()) return;
        setError(toSafeUserError(err, { message: "Could not load recovery overview." }).message);
      });
  }, [teamId]);

  useEffect(() => {
    load();
  }, [load]);

  const runBackup = useCallback(async () => {
    if (!teamId || busy !== null) return;
    // OA-38 — this said it "checks the most recent backup set". It does not
    // read a backup at all: see BACKUP_VALIDATION_CHECKS for what executes.
    const ok = await confirm({
      title: "Run backup validation for this workspace?",
      description:
        BACKUP_VALIDATION_DESCRIPTION,
      confirmLabel: "Validate backup",
      tone: "warning",
      testId: "recovery-validate-backup",
    });
    if (!ok) return;
    setBusy("backup");
    setError(null);
    setSuccess(null);
    try {
      // OA-31 — backup validation records a report exactly as restore
      // validation does, so it takes the same fresh step-up.
      const r = (await stepUp.runStepUpAction(async (headers) => {
        return (await apiFetch("/v1/operations/recovery/validate-backup", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({ teamId }),
        })) as { report: RecoveryValidationReport };
      })) as { report: RecoveryValidationReport };
      setSelectedReport(r.report);
      setSuccess(
        `Backup validation completed (${r.report.overallOutcome}).`,
      );
      load();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "STEP_UP_CANCEL") {
        setError("Step-up cancelled — backup validation did not run.");
      } else {
        setError(
          toSafeUserError(err, { message: "Backup validation failed." }).message,
        );
      }
    } finally {
      setBusy(null);
    }
  }, [teamId, stepUp, load, busy, confirm]);

  const runRestore = useCallback(async () => {
    if (!teamId || busy !== null) return;
    const ok = await confirm({
      title: "Run restore validation for this workspace?",
      description:
        RESTORE_VALIDATION_DESCRIPTION,
      confirmLabel: "Validate restore",
      tone: "warning",
      testId: "recovery-validate-restore",
    });
    if (!ok) return;
    setBusy("restore");
    setError(null);
    setSuccess(null);
    try {
      const r = (await stepUp.runStepUpAction(async (headers) => {
        return (await apiFetch("/v1/operations/recovery/validate-restore", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(headers ?? {}) },
          body: JSON.stringify({ teamId }),
        })) as { report: RecoveryValidationReport };
      })) as { report: RecoveryValidationReport };
      setSelectedReport(r.report);
      setSuccess(
        `Restore validation completed (${r.report.overallOutcome}).`,
      );
      load();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "STEP_UP_CANCEL") {
        setError("Step-up cancelled — restore validation did not run.");
      } else {
        setError(
          toSafeUserError(err, { message: "Restore validation failed." }).message,
        );
      }
    } finally {
      setBusy(null);
    }
  }, [teamId, stepUp, load, busy, confirm]);

  const openReport = useCallback(
    async (reportId: string) => {
      if (!teamId) return;
      try {
        const r = (await apiFetch(
          `/v1/operations/recovery/reports/${encodeURIComponent(
            reportId,
          )}?teamId=${encodeURIComponent(teamId)}`,
          { method: "GET" },
        )) as { report: RecoveryValidationReport };
        setSelectedReport(r.report);
      } catch (err) {
        setError(
          toSafeUserError(err, { message: "Could not load report." }).message,
        );
      }
    },
    [teamId],
  );

  const pageHeader = (
    <PageHeader
      eyebrow="Platform operations"
      title="Recovery Validation"
      subtitle={"Application-layer checks for the active workspace: connectivity, Object Lock configuration, a sample of export artifacts, audit continuity and queue reachability. These runs do not read a database backup and do not restore anything. Recorded database backups and the scheduled restore drill are reported on Production readiness; full disaster-recovery rehearsals and cross-region failover are listed below as unsupported."}
      secondaryActions={
        <>
          <button type="button" className="apf-control" onClick={load}>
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
          surface="Recovery"
          headline="Switch to a workspace to view recovery readiness"
          reason="Recovery validation is workspace-scoped."
          actions={[
            { label: "Open workspaces", href: "/workspaces", variant: "primary" },
          ]}
          testid="recovery-no-workspace"
        />
      </PageShell>
    );
  }

  return (
    <PageShell width="full" header={pageHeader} data-testid="operations-recovery-root">

      {error ? <div className="apf-note" data-tone="critical">{error}</div> : null}
      {success ? <AdmInline state="done">{success}</AdmInline> : null}

      {!overview ? (
        <p className="adm-help" style={{ marginTop: 16 }}>
          Loading recovery overview…
        </p>
      ) : (
        <>
          <WhatTheseValidationsExecute />

          <ReadinessSummary
            overview={overview}
            busy={busy}
            onRunBackup={runBackup}
            onRunRestore={runRestore}
          />

          <UnsupportedDomainsPanel
            domains={overview.readiness.unsupportedDomains}
          />

          <RecentReportsTable
            reports={overview.recentReports}
            cap={overview.recentReportsCap}
            onOpen={openReport}
          />
        </>
      )}

      {selectedReport ? (
        <ReportDrawer
          report={selectedReport}
          onClose={() => setSelectedReport(null)}
        />
      ) : null}

      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

// ============================================================================
// Components
// ============================================================================

function outcomeBadge(outcome: ValidationOutcome | null) {
  if (outcome === "passed")
    return "verified";
  if (outcome === "warning")
    return "pending";
  if (outcome === "failed")
    return "risk";
  return "neutral";
}

function ReadinessSummary({
  overview,
  busy,
  onRunBackup,
  onRunRestore,
}: {
  overview: ReadinessOverview;
  busy: string | null;
  onRunBackup: () => void;
  onRunRestore: () => void;
}) {
  const last = overview.readiness;
  return (
    <section className="adm-card" style={{ marginTop: 16 }} data-testid="readiness">
      <h2 className="apf-section-title">Readiness</h2>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
        }}
      >
        <div>
          <div className="apf-muted">S3 Object Lock platform mode</div>
          <div style={{ marginTop: 4 }}>
            <Badge tone={last.objectLockMode === "verified"
                  ? "verified"
                  : "pending"}>
              {last.objectLockMode}
            </Badge>
          </div>
        </div>
        <div>
          <div className="apf-muted">Last backup validation</div>
          <div style={{ marginTop: 4 }}>
            {last.lastBackupReport ? (
              <>
                <Badge tone={outcomeBadge(last.lastBackupReport.outcome)}>
                  {last.lastBackupReport.outcome ? identifierLabel(last.lastBackupReport.outcome) : "Unknown"}
                </Badge>
                <div className="adm-help" style={{ fontSize: 12, marginTop: 4 }}>
                  {formatCellDateTime(last.lastBackupReport.generatedAtUtc)}
                </div>
              </>
            ) : (
              <span className="apf-muted">Never run.</span>
            )}
          </div>
        </div>
        <div>
          <div className="apf-muted">Last restore validation</div>
          <div style={{ marginTop: 4 }}>
            {last.lastRestoreReport ? (
              <>
                <Badge tone={outcomeBadge(last.lastRestoreReport.outcome)}>
                  {last.lastRestoreReport.outcome ? identifierLabel(last.lastRestoreReport.outcome) : "Unknown"}
                </Badge>
                <div className="adm-help" style={{ fontSize: 12, marginTop: 4 }}>
                  {formatCellDateTime(last.lastRestoreReport.generatedAtUtc)}
                </div>
              </>
            ) : (
              <span className="apf-muted">Never run.</span>
            )}
          </div>
        </div>
      </div>
      {/* `adm-row` wraps, so on a 375px screen the step-up restore button
          drops under the backup one instead of running past the edge
          (measured 223..455 in a non-wrapping row). AUD-0060. */}
      <div className="adm-row" style={{ marginTop: 16 }} data-testid="recovery-validation-actions">
        <Button variant="primary" size="sm"
          onClick={onRunBackup}
          disabled={busy !== null}
          data-testid="run-backup-validation"
        >
          {busy === "backup" ? "Running…" : "Run backup validation"}
        </Button>
        {/* SECONDARY, beside a primary, deliberately.
            Two filled purple buttons sat side by side here, identical in
            weight — so nothing on the card said which validation an operator
            should reach for, and the one that needs a SECOND FACTOR looked
            exactly as routine as the one that does not. The backup validation
            is the ordinary run; the restore validation is the escalation, and
            its own label already says so. */}
        <Button variant="secondary" size="sm"
          onClick={onRunRestore}
          disabled={busy !== null}
          data-testid="run-restore-validation"
        >
          {busy === "restore" ? "Running…" : "Run restore validation (step-up)"}
        </Button>
      </div>
    </section>
  );
}

/** OA-38 — always visible: what runs, what does not, where the real drill is. */
function WhatTheseValidationsExecute() {
  const list = (items: ReadonlyArray<string>) => (
    <ul style={{ margin: "6px 0 0", paddingInlineStart: 18, fontSize: 13 }}>
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );
  return (
    <section className="adm-card" style={{ marginTop: 16 }} data-testid="recovery-what-executes">
      <h2 className="apf-section-title">What these validations execute</h2>
      <p className="adm-help" style={{ marginTop: 4 }}>
        Neither run reads a database backup or restores a database. They are not a
        restore drill. Recorded backups, the off-host copy and the scheduled
        restore drill are on{" "}
        <a className="adm-link" href="/admin/platform/readiness" data-testid="recovery-readiness-link">
          Production readiness
        </a>
        .
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 16,
          marginTop: 12,
        }}
      >
        <div data-testid="recovery-backup-checks">
          <div className="apf-muted">Backup validation runs</div>
          {list(BACKUP_VALIDATION_CHECKS)}
          <div className="apf-muted" style={{ marginTop: 8 }}>Reported as unsupported</div>
          {list(BACKUP_VALIDATION_UNSUPPORTED)}
        </div>
        <div data-testid="recovery-restore-checks">
          <div className="apf-muted">Restore validation runs (step-up)</div>
          {list(RESTORE_VALIDATION_CHECKS)}
          <div className="apf-muted" style={{ marginTop: 8 }}>Reported as unsupported</div>
          {list(RESTORE_VALIDATION_UNSUPPORTED)}
        </div>
      </div>
    </section>
  );
}

function UnsupportedDomainsPanel({
  domains,
}: {
  domains: ReadonlyArray<string>;
}) {
  return (
    <section
      className="adm-card"
      style={{
        marginTop: 12,
        background: "var(--surface-muted)",
      }}
      data-testid="unsupported-domains"
    >
      <h2 className="apf-section-title">Unsupported domains (honest disclosure)</h2>
      <p className="apf-muted">
        These categories are explicitly NOT validated by the runs on this
        page. Recorded database backups and the scheduled restore drill are
        reported on Production readiness; everything else here must be
        exercised through the infrastructure provider's tooling and confirmed
        out-of-band.
      </p>
      <ul style={{ marginTop: 8, paddingInlineStart: 18, fontSize: 13 }}>
        {domains.map((d) => (
          <li key={d}>
            <code style={{ fontFamily: "monospace", fontSize: 11 }}>{d}</code>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecentReportsTable({
  reports,
  cap,
  onOpen,
}: {
  reports: ReadonlyArray<{
    reportId: string;
    kind: RecoveryReportKind;
    generatedAtUtc: string;
    outcome: ValidationOutcome | null;
  }>;
  cap?: number;
  onOpen: (id: string) => void;
}) {
  return (
    <section
      className="adm-card" style={{ marginTop: 12, padding: 0 }}
      data-testid="recent-reports"
    >
      <div style={{ padding: 12, borderBottom: `1px solid var(--border-default)` }}>
        <strong style={{ fontSize: 14 }}>Recent reports</strong>
      </div>
      {reports.length === 0 ? (
        <p className="adm-help" style={{ padding: 24 }}>
          No reports yet. Run a backup or restore validation above.
        </p>
      ) : (
        <div className="apf-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Kind</th>
                <th>Generated</th>
                <th>Outcome</th>
                <th>Report id</th>
                <th>{" "}</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.reportId}>
                  <td>{reportKindLabel(r.kind)}</td>
                  <td>
                    <span className="apf-muted">
                      {formatCellDateTime(r.generatedAtUtc)}
                    </span>
                  </td>
                  <td>
                    <Badge tone={outcomeBadge(r.outcome)}>
                      {r.outcome ? identifierLabel(r.outcome) : "Unknown"}
                    </Badge>
                  </td>
                  <td>
                    <code style={{ fontFamily: "monospace", fontSize: 11 }}>
                      {r.reportId.slice(0, 28)}
                      {r.reportId.length > 28 ? "…" : ""}
                    </code>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="apf-control"
                      onClick={() => onOpen(r.reportId)}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* The overview returns only the most recent reports — the cap is
              the server's, and it now travels with the list instead of being a
              literal nobody downstream could see. */}
          <ResultCount
            shown={reports.length}
            cap={cap}
            noun="validation report"
            data-testid="admin-recovery-reports-count"
          />
        </div>
      )}
    </section>
  );
}

function ReportDrawer({
  report,
  onClose,
}: {
  report: RecoveryValidationReport;
  onClose: () => void;
}) {
  return (
    <AdmOverlay
      shape="drawer"
      title="Recovery report"
      subtitle="What the validation run read, what it verified, and what it could not."
      onClose={onClose}
      testId="report-drawer"
    >
            <p className="adm-help" style={{ marginTop: 8 }}>
        Report id <code style={{ fontFamily: "monospace" }}>{report.reportId}</code>
        <br />
        Started {formatCellDateTime(report.startedAtUtc)} · finished{" "}
        {formatCellDateTime(report.finishedAtUtc)}
      </p>
      <div style={{ marginTop: 12 }}>
        <Badge tone={outcomeBadge(report.overallOutcome)}>
          {report.overallOutcome}
        </Badge>
        {report.recommendedAction ? (
          <p style={{ marginTop: 8, fontSize: 13 }}>
            <strong>Recommended action:</strong> {report.recommendedAction}
          </p>
        ) : null}
      </div>
      <section style={{ marginTop: 16 }}>
        <h2 className="apf-section-title">Checks</h2>
        <div className="apf-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>Check</th>
                <th>Outcome</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {report.checks.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong style={{ fontSize: 13 }}>{c.label}</strong>
                    <div className="adm-help" style={{ fontSize: 11 }}>{c.id}</div>
                  </td>
                  <td>
                    <Badge tone={outcomeBadge(c.outcome)}>{identifierLabel(c.outcome)}</Badge>
                  </td>
                  <td>
                    <span style={{ fontSize: 12 }}>{c.detail}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {report.unsupportedDomains.length > 0 ? (
        <section style={{ marginTop: 16 }}>
          <h2 className="apf-section-title">Unsupported domains</h2>
          <ul style={{ paddingInlineStart: 18, fontSize: 12 }}>
            {report.unsupportedDomains.map((d) => (
              <li key={d}>
                <code style={{ fontFamily: "monospace" }}>{d}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </AdmOverlay>
  );
}
