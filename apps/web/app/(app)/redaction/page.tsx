"use client";
import { filterOptionLabel } from "../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../lib/closure-copy/use-closure-copy";
import { useEvidenceCopy as useExpansionCopy } from "../../../lib/evidence-copy/use-evidence-copy";

/**
 * PROOVRA Phase 3A — Redaction Projects list (Review pillar entry).
 *
 * Bounded landing page that lists the workspace's redaction projects
 * + the per-workspace summary tile. Every interaction round-trips
 * through the workspace-anchored API; the page never assumes a
 * server-side state.
 *
 * Hard rule: original evidence is NEVER referenced as a download
 * target from this page. Project rows link into the bounded
 * redaction workspace at `/redaction/[projectId]`.
 */

import {
  isRedactionReadDenied,
  REDACTION_READ_DENIED_MESSAGE,
  redactionRefusalMessage,
} from "../../../lib/redaction/refusal";
import {
  REDACTION_READ_ONLY_MESSAGE,
  REDACTION_READ_ONLY_TITLE,
  useRedactionReadOnly,
} from "../../../lib/redaction/read-only";
import { AppListbox } from "../../../components/app-primitives/AppListbox";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageRouteGate } from "../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../lib/api";
// PHASE 7 §10 — canonical context-safety primitives.
import {
  WorkspaceContextBanner,
  useWorkspaceContextSafety,
  usePlatformContext,
} from "../../../lib/platform-context";
import { formatUserDateTime } from "../../../lib/date";
import { PageShell, PageHeader, PageSection } from "../../../components/ui/PageShell";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Badge, type BadgeTone } from "../../../components/ui/Badge";
import { DataTable } from "../../../components/ui/DataTable";
import { EmptyState } from "../../../components/ui/EmptyState";
import { identifierLabel } from "@proovra/shared";
import { redactionProviderLabel } from "../../../lib/labels/governanceReviewLabels";

type ProjectRow = {
  id: string;
  evidenceId: string;
  artifactKind: string;
  title: string | null;
  state: string;
  createdAtUtc: string;
  createdByUserId: string;
};

type WorkspaceSummary = {
  pendingDecisionCount: number;
  awaitingApprovalCount: number;
  approvedPendingDerivativeCount: number;
  publishedCount: number;
  rejectedCount: number;
};

type ProviderHealthRow = {
  provider: string;
  state: string;
  reason: string | null;
  policyAllowed: boolean;
};

export default function RedactionProjectsPage() {
  return (
    <PageRouteGate routeId="workspace.review_redaction">
      <RedactionProjectsShell />
    </PageRouteGate>
  );
}

function RedactionProjectsShell() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const [rows, setRows] = useState<ProjectRow[] | null>(null);
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [providers, setProviders] = useState<ProviderHealthRow[] | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  // B5B-F-200 — a refused read is a permission state, never endless loading or "no projects".
  const [readDenied, setReadDenied] = useState(false);
  const [summaryFailed, setSummaryFailed] = useState<string | null>(null);
  // PHASE 7 §10.7 — redaction projects are workspace-anchored; re-scope
  // the whole page on a workspace switch (never show the prior tenant's
  // projects/summary/provider health).
  const { activeWorkspaceId } = usePlatformContext();
  // PRO-R3-06 / DEC-10 — after a lapse the existing projects stay readable;
  // opening a new project is new work and is not offered.
  const readOnly = useRedactionReadOnly();

  const refresh = useCallback(async () => {
    let denied = false;
    try {
      const r = await apiFetch("/v1/redaction/projects", { method: "GET" });
      setRows((r?.projects ?? []) as ProjectRow[]);
    } catch (err) {
      if (isRedactionReadDenied(err)) denied = true;
      setRows([]);
    }
    try {
      const s = await apiFetch("/v1/redaction/workspace/summary", {
        method: "GET",
      });
      setSummary((s?.summary ?? null) as WorkspaceSummary | null);
      setSummaryFailed(null);
    } catch (err) {
      if (isRedactionReadDenied(err)) denied = true;
      setSummary(null);
      setSummaryFailed(redactionRefusalMessage(err, "The workspace summary could not be loaded."));
    }
    setReadDenied(denied);
    try {
      const h = await apiFetch("/v1/redaction/providers/health", {
        method: "GET",
      });
      setProviders((h?.providers ?? []) as ProviderHealthRow[]);
    } catch {
      setProviders([]);
    }
  }, []);

  useEffect(() => {
    // §10.G — drop the prior tenant's data on switch before re-fetch.
    setRows(null);
    setSummary(null);
    setSummaryFailed(null);
    setReadDenied(false);
    setProviders(null);
    void refresh();
  }, [refresh, activeWorkspaceId]);

  return (
    <PageShell
      data-redaction-projects-page
      header={
        <PageHeader
          eyebrow={expansionCopy.text("Redaction")}
          title={expansionCopy.text("Enterprise Redaction Platform")}
          subtitle={closureCopy.text("Workspace-anchored redaction projects. Original evidence is NEVER modified — every approved version generates a derivative artifact with its own bounded audit trail.")}
          secondaryActions={
            // PRO-R3-17 — the policy console was reachable only by typing its URL.
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} href="/redaction/policy" data-redaction-policy-link className="ui-link">{expansionCopy.text("Detection policy")}</Link>
          }
        />
      }
    >
      {expansionCopy.text(readDenied ? (
        <div className="app-alert app-alert--warn" role="status" data-redaction-access-denied>
          <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Redaction is not available to your role")}</strong>
          <p>{REDACTION_READ_DENIED_MESSAGE}</p>
        </div>
      ) : (
        <SummaryTiles summary={summary} failed={summaryFailed} />
      ))}

      <ProviderHealthRibbon providers={providers} />

      {expansionCopy.text(banner ? (
        <div
          data-redaction-banner
          style={{
            padding: "10px 12px",
            borderRadius: "var(--radius-md, 8px)",
            background: "var(--status-risk-bg, #fef2f2)",
            border: "1px solid var(--status-risk-border, #fecaca)",
            color: "var(--status-risk-fg, #991b1b)",
            fontSize: 12.5,
          }}
        >
          {banner}
        </div>
      ) : null)}

      {expansionCopy.text(readOnly ? (
        <div className="app-alert app-alert--warn" role="status" data-redaction-read-only>
          <strong>{REDACTION_READ_ONLY_TITLE}</strong>
          <p>{REDACTION_READ_ONLY_MESSAGE}</p>
        </div>
      ) : (
        <RedactionOpenForm
          onOpened={(msg) => {
            setBanner(msg);
            void refresh();
          }}
          onRefuse={(msg) => setBanner(msg)}
        />
      ))}

      {expansionCopy.text(readDenied ? null : <ProjectsTable rows={rows ?? []} />)}
    </PageShell>
  );
}

function SummaryTiles({ summary, failed = null }: { summary: WorkspaceSummary | null; failed?: string | null }) {
 const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  if (!summary && failed) {
    return (
      <div className="app-alert app-alert--danger" role="alert" data-redaction-summary-failed>
        <p>{failed}</p>
      </div>
    );
  }
  if (!summary) {
    return (
      <div
        data-redaction-summary-tiles-empty
        style={{ marginBottom: 14, color: "#475569", fontSize: 12 }}
      >{expansionCopy.text("Loading workspace summary…")}</div>
    );
  }
  const tiles: Array<{ label: string; value: number; key: string }> = [
    { label: "Pending decisions", value: summary.pendingDecisionCount, key: "PENDING_DECISIONS" },
    { label: "Awaiting approval", value: summary.awaitingApprovalCount, key: "AWAITING_APPROVAL" },
    {
      label: "Approved, derivative pending",
      value: summary.approvedPendingDerivativeCount,
      key: "APPROVED_PENDING_DERIVATIVE",
    },
    { label: "Published", value: summary.publishedCount, key: "PUBLISHED" },
    { label: "Rejected", value: summary.rejectedCount, key: "REJECTED" },
  ];
  return (
    <div data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-redaction-summary-tiles
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
        gap: 12,
      }}
    >
      {expansionCopy.text(tiles.map((t) => (
        <Card key={t.key} padding="compact" data-redaction-summary-tile={t.key}>
          <small style={tileLabelStyle}>{closureCopy.text(t.label)}</small>
          <strong style={tileValueStyle}>{t.value}</strong>
        </Card>
      )))}
    </div>
  );
}

function ProviderHealthRibbon({
  providers,
}: {
  providers: ProviderHealthRow[] | null;
}) {
  const expansionCopy = useExpansionCopy();
  if (providers === null) {
    return (
      <div
        data-redaction-provider-health-empty
        style={{ marginBottom: 12, color: "#475569", fontSize: 12 }}
      >{expansionCopy.text("Loading provider health…")}</div>
    );
  }
  if (providers.length === 0) return null;
  return (
    <Card
      data-redaction-provider-health
      padding="compact"
      title={expansionCopy.text("Detection provider health")}
    >
      <div
        style={{
          display: "flex",
          gap: 6,
          flexWrap: "wrap",
        }}
      >
        {expansionCopy.text(providers.map((p) => {
          const tone: BadgeTone =
            p.state === "READY"
              ? "verified"
              : p.state === "RATE_LIMITED" || p.state === "DISABLED_BY_POLICY"
              ? "info"
              : p.state === "ERROR"
              ? "risk"
              : "neutral";
          return (
            <Badge
              key={p.provider}
              tone={tone}
              subtle
              data-redaction-provider-health-row={p.provider}
              data-redaction-provider-health-state={p.state}
              title={expansionCopy.text(p.reason ?? "")}
            >
              {expansionCopy.text(redactionProviderLabel(p.provider))}{expansionCopy.text(" · ")}{expansionCopy.text(identifierLabel(p.state))}
              {expansionCopy.text(p.policyAllowed ? "" : " · disabled")}
            </Badge>
          );
        }))}
      </div>
      <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        style={{
          display: "block",
          marginTop: 8,
          color: "var(--ink-secondary, #475569)",
          fontSize: 11.5,
        }}
      >{expansionCopy.text("Ready means the provider is set up for this workspace. Not configured means it is available but has no credentials yet.")}</small>
    </Card>
  );
}

function RedactionOpenForm({
  onOpened,
  onRefuse,
}: {
  onOpened: (msg: string) => void;
  onRefuse: (msg: string) => void;
}) {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const [evidenceId, setEvidenceId] = useState("");
  const [artifactKind, setArtifactKind] = useState<
    "IMAGE" | "PDF" | "VIDEO" | "AUDIO"
  >("IMAGE");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  // PHASE 7 §10.1/§10.3 — unsaved open-form content is dirty work; guard
  // the open against a mid-flight workspace switch.
  const { runGuarded } = useWorkspaceContextSafety({
    isDirty: evidenceId.trim().length > 0 || title.trim().length > 0,
    dirtyLabel: "Unsaved redaction project",
  });
  const onOpen = useCallback(async () => {
    if (!evidenceId) return;
    setBusy(true);
    try {
      await runGuarded(
        () =>
          apiFetch("/v1/redaction/projects", {
            method: "POST",
            body: JSON.stringify({
              evidenceId: evidenceId.trim(),
              artifactKind,
              title: title.trim() || undefined,
            }),
          }),
        (res) => {
          onOpened(
            `Opened redaction project ${(res?.projectId ?? "").slice(0, 8)}…`,
          );
          setEvidenceId("");
          setTitle("");
        },
      );
    } catch (err) {
      onRefuse(redactionRefusalMessage(err, "The redaction project could not be opened."));
    } finally {
      setBusy(false);
    }
  }, [evidenceId, artifactKind, title, onOpened, onRefuse, runGuarded]);
  return (
    <Card
      data-redaction-open-form
      title={expansionCopy.text("Open a redaction project")}
      subtitle={closureCopy.text("Original evidence is never modified — this opens a bounded, workspace-anchored project.")}
    >
      {/* PHASE 7 §10.5 — show the owning workspace before opening a
          redaction project against evidence in it. */}
      <WorkspaceContextBanner action="Redaction project will open in" />
      <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))",
        gap: 10,
        alignItems: "end",
      }}
    >
      <Field label={expansionCopy.text("Evidence ID")}>
        <input
          data-redaction-open-evidence
          value={evidenceId}
          onChange={(e) => setEvidenceId(e.target.value)}
          placeholder={expansionCopy.text("00000000-0000-0000-0000-000000000000")}
          style={inputStyle}
        />
      </Field>
      <Field label={expansionCopy.text("Artifact")}>
        <AppListbox
          value={artifactKind}
          options={[
            { value: "IMAGE", label: filterOptionLabel("Image", expansionCopy.locale) },
            { value: "PDF", label: filterOptionLabel("PDF", expansionCopy.locale) },
            { value: "VIDEO", label: filterOptionLabel("Video", expansionCopy.locale) },
            { value: "AUDIO", label: filterOptionLabel("Audio", expansionCopy.locale) },
          ]}
          onChange={(next) => setArtifactKind(
                        next as "IMAGE" | "PDF" | "VIDEO" | "AUDIO",
                      )}
          triggerProps={{ "data-redaction-open-artifact": "" }}
        />
      </Field>
      <Field label={expansionCopy.text("Title (optional)")}>
        <input
          data-redaction-open-title
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          style={inputStyle}
        />
      </Field>
      <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        variant="primary"
        data-redaction-open-submit
        onClick={onOpen}
        disabled={busy || !evidenceId}
        disabledReason={!evidenceId ? closureCopy.text("Enter the ID of the evidence record to redact.") : undefined}
        loading={busy}
      >{expansionCopy.text("Open project")}</Button>
      </div>
      {expansionCopy.text(artifactKind === "VIDEO" || artifactKind === "AUDIO" ? (
        // Product contract: regions are drawn and a redacted copy is produced
        // for image and PDF records only (video/audio: UNSUPPORTED_REDACTION_MEDIA).
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          role="note"
          data-redaction-open-media-unsupported
          style={{ margin: "8px 0 0", fontSize: 12, color: "var(--status-warn-fg, #92400e)" }}
        >{expansionCopy.text("Redaction regions are drawn and a redacted copy is produced for image and PDF records only. A ")}{expansionCopy.text(artifactKind === "VIDEO" ? "video" : "audio")}{expansionCopy.text(" project holds review decisions, but no region can be drawn and no redacted copy is produced.")}</p>
      ) : null)}
    </Card>
  );
}

function ProjectsTable({ rows }: { rows: ReadonlyArray<ProjectRow> }) {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  return (
    <PageSection title={expansionCopy.text("Redaction projects")}>
      <div data-redaction-projects-table-wrap>
        <DataTable
          ariaLabel={expansionCopy.text("Redaction projects")}
          rows={[...rows]}
          getRowId={(p) => p.id}
          columns={[
            {
              key: "project",
              header: closureCopy.text("Project"),
              render: (p) => (
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-redaction-project-row={p.id}>
                  {expansionCopy.text(p.title ?? `Project ${p.id.slice(0, 8)}`)}
                </strong>
              ),
            },
            {
              key: "evidence",
              header: closureCopy.text("Evidence"),
              render: (p) => <code>{p.evidenceId.slice(0, 8)}{expansionCopy.text("…")}</code>,
            },
            {
              key: "artifact",
              header: closureCopy.text("Artifact"),
              render: (p) => <code>{p.artifactKind}</code>,
            },
            {
              key: "state",
              header: closureCopy.text("State"),
              render: (p) => (
                <Badge tone={stateTone(p.state)} subtle>
                  {expansionCopy.text(identifierLabel(p.state))}
                </Badge>
              ),
            },
            {
              key: "created",
              header: closureCopy.text("Created"),
              nowrap: true,
              render: (p) => formatUserDateTime(p.createdAtUtc),
            },
          ]}
          rowActions={(p) => (
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              data-redaction-project-open={p.id}
              href={`/redaction/${p.id}`}
              style={{
                color: "var(--ink-primary, #0f172a)",
                textDecoration: "underline",
                fontWeight: 600,
              }}
            >{expansionCopy.text("Open →")}</Link>
          )}
          emptyState={
            <EmptyState
              data-redaction-projects-empty
              title={expansionCopy.text("No redaction projects yet")}
              purpose="Open a project above to redact an evidence artifact. The original is never modified."
            />
          }
        />
      </div>
    </PageSection>
  );
}

function stateTone(state: string): BadgeTone {
  switch (state) {
    case "PUBLISHED":
      return "verified";
    case "APPROVED":
    case "IN_REVIEW":
      return "info";
    case "REJECTED":
      return "risk";
    default:
      return "neutral";
  }
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const expansionCopy = useExpansionCopy();
  return (
    <label data-evidence-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <small style={{ fontSize: 11, color: "#475569", fontWeight: 600 }}>
        {label}
      </small>
      {children}
    </label>
  );
}

const inputStyle = {
  width: "100%",
  padding: "6px 8px",
  border: "1px solid #cbd5e1",
  borderRadius: 6,
  fontSize: 12,
  boxSizing: "border-box" as const,
};
const tileLabelStyle = {
  fontSize: 11,
  color: "#475569",
  fontWeight: 600,
};
const tileValueStyle = {
  fontSize: 22,
  color: "#0f172a",
  fontWeight: 700,
};
