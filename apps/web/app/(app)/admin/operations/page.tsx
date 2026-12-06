"use client";

/**
 * PLATFORM ADMIN — Operations (ADM-010, ADM-011, ADM-034).
 *
 * WHAT THIS REPLACES
 * ---------------------------------------------------------------------------
 * The platform incident feed used to live as one section of `/admin/security`,
 * a page that also carried tenant MFA policy, tenant security scans and a
 * tenant member-posture table. Two audiences, two scopes, one page (ADM-034).
 * Platform operations gets its own surface here; `/admin/security` keeps the
 * workspace security administration it actually is.
 *
 * WHAT IS NEW
 * ---------------------------------------------------------------------------
 * Incidents now carry their tenant (ADM-010) — the projection omitted `teamId`
 * entirely, so an operator looking at forty open incidents could not tell
 * whether they belonged to forty customers or to one — and they can now be
 * ACTED on (ADM-011). Acknowledge, resolve and assign previously existed only
 * as workspace-scoped endpoints that answer 404 to a cross-workspace id, so the
 * console could see every incident on the platform and act on none of them.
 *
 * A refused resolve is reported as a refusal, not as a failure: the canonical
 * lifecycle declines to close a condition whose own source still says it is
 * live, and that is the rule working rather than the button being broken.
 */

import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import {
  PageShell,
  PageHeader,
  PageSection,
  FilterBar,
  DataTable,
  useToast,
  type DataTableColumn,
} from "../../../../components/ui";
import { Badge, type BadgeTone } from "../../../../components/ui/Badge";
import { Button, buttonSurfaceStyle } from "../../../../components/ui/Button";
import { Card } from "../../../../components/ui/Card";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
import { useActiveWorkspaceId, usePlatformContext } from "../../../../lib/platform-context";
import { StepUpModal, useStepUpAction } from "../../../../components/identity-security/StepUpModal";
import { PlatformSecurityEvents } from "./_sections/PlatformSecurityEvents";
import { apiFetch } from "../../../../lib/api";
import { formatRelativeTime, formatUserDateTime } from "../../../../lib/date";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  ADMIN_EMPTY_COPY,
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";
import { hasRunbook, resolveRunbookSlug } from "../../../../lib/runbooks/slugs.generated";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { shortId } from "../../../../lib/short-id";
import { useUrlFilterSync } from "../../../../lib/use-url-filter-sync";
import type { HealthSemantic } from "@proovra/shared";
import { badgeToneForHealth } from "../../../../lib/healthTone";

type IncidentRow = {
  id: string;
  teamId: string | null;
  /**
   * The exact report/package a record condition names (2026-09-29) — also for
   * a condition with no owning workspace (a Personal record, team_id NULL).
   */
  target?: { component: "REPORT" | "VERIFICATION_PACKAGE"; evidenceId: string; reportVersion: number | null } | null;
  scope: string;
  category: string;
  severity: string;
  status: string;
  title: string;
  safeSummary: string;
  occurrenceCount: number;
  firstSeenAtUtc: string;
  lastSeenAtUtc: string;
  /**
   * PRA-D-06 — the last time a recovery probe CONFIRMED this condition still
   * holds. Null when none has; absent from an older API.
   */
  lastConfirmedAtUtc?: string | null;
  acknowledgedAtUtc: string | null;
  resolvedAtUtc: string | null;
  assignedOperatorUserId: string | null;
  runbookSlug: string | null;
  // THE SUBJECT THE CONDITION IS ABOUT.
  //
  // `projectIncident` has always returned these three and this page declared
  // none of them, so a per-record condition rendered with nothing that said
  // WHICH record. Five rows read "Trusted timestamping failed ·
  // EVIDENCE_INTEGRITY · seen 10x · last 1m ago" against the same workspace at
  // the same severity and status, and their own safeSummary said "Each
  // affected record is tracked separately — this condition covers one record
  // only". An operator could not tell them apart, could not say which one a
  // colleague had acknowledged, and had no basis for choosing between them.
  relatedEvidenceId: string | null;
  relatedJobId: string | null;
  relatedProvider: string | null;
  affected: {
    workspaceId: string;
    workspaceName: string;
    workspaceKind: string;
    workspaceLifecycle: "LIVE" | "CLOSED";
    customer: { id: string; name: string } | null;
  } | null;
  /**
   * PV-OPS-001 (owner decision) — the resolution decision, projected by the
   * server from the condition's own source contract. The queue offered
   * Resolve on every open row and let the server refuse; it now renders the
   * decision instead. The runbook destination is derived below from
   * `runbookSlug` through the generated runbook catalog — the only authority
   * on which runbooks exist.
   */
  lifecycle?: {
    resolutionAuthority: string;
    resolvableByOperator?: boolean;
    refusalCode?: string | null;
    requiresResolutionNote?: boolean;
  };
  /**
   * OA-46 — is this unresolved incident a current condition, a stale one (its
   * source re-records it every sweep and has stopped), or history (its source
   * is retired)? Null once resolved or suppressed.
   */
  currency?: IncidentCurrency | null;
  currencyReason?: string | null;
};

type IncidentCurrency = "current" | "stale" | "historical";
type IncidentCurrencyCounts = Record<IncidentCurrency, number>;

/**
 * OA-46 / OA-37 — the tone comes from the shared health STATE the currency
 * maps to, not from its label: a current condition is a measured problem, a
 * stale one is a stale reading, history is no current claim at all.
 */
const CURRENCY_HEALTH: Record<IncidentCurrency, HealthSemantic> = {
  current: "degraded",
  stale: "stale",
  historical: "not_measured",
};
const CURRENCY_LABEL: Record<IncidentCurrency, string> = {
  current: "Current",
  stale: "Stale",
  historical: "Historical",
};
const CURRENCY_MEANING: Record<IncidentCurrency, string> = {
  current: "Its source still stands behind it.",
  stale: "Its source re-records it every sweep and has stopped. Nothing currently observes it.",
  historical: "Its source is retired. Nothing can observe it recovering; only a person can close it.",
};

type IncidentsResponse = {
  items: IncidentRow[];
  /** Unresolved (open + acknowledged) incidents by severity — the tiles' population. */
  severityBreakdown: Record<string, number>;
  statusBreakdown: Record<string, number>;
  unresolvedCount: number;
  /** Incidents matching the list filters (not the rows returned). */
  totalIncidents: number;
  returnedCount?: number;
  truncated?: boolean;
  /** OA-46 — the unresolved population by currency, and by severity x currency. */
  currencyBreakdown?: {
    total: IncidentCurrencyCounts;
    bySeverity: Record<string, IncidentCurrencyCounts>;
    partial: boolean;
    staleAfterMinutes: number;
  };
};

const SEVERITY_TONE: Record<string, BadgeTone> = {
  CRITICAL: "risk",
  HIGH: "risk",
  WARNING: "pending",
  INFO: "neutral",
};

const STATUS_TONE: Record<string, BadgeTone> = {
  OPEN: "risk",
  ACKNOWLEDGED: "pending",
  RESOLVED: "verified",
  SUPPRESSED: "neutral",
};

/**
 * WHICH THING THIS CONDITION IS ABOUT.
 *
 * Renders at most one subject, in the order of how specifically it identifies
 * the condition: the affected record, else the job, else the provider. A
 * condition with none — a platform-wide rollup, a workspace aggregate —
 * renders nothing rather than an empty line, because for those the workspace
 * in the Affected column IS the subject.
 *
 * The record links to `/admin/evidence-ops/records?evidenceId=…`, which
 * resolves exactly one record and whose default signal is TSA_FAILED. The job
 * and the provider do not link: no admin surface resolves a single job id, and
 * this page's rule is already that a control which dead-ends mid-incident is
 * worse than no control (see the Runbook button).
 */
function ConditionSubject({ row }: { row: IncidentRow }) {
  const style = { marginTop: 2, fontVariantNumeric: "tabular-nums" } as const;

  if (row.relatedEvidenceId) {
    return (
      <div className="adm-help" style={style} data-incident-target={row.target ? row.target.component : undefined}>
        {row.target
          ? `${row.target.component === "VERIFICATION_PACKAGE" ? "Package" : "Report"}${
              row.target.reportVersion != null ? ` v${row.target.reportVersion}` : ""
            } · record `
          : "Record "}
        <Link
          href={`/admin/evidence-ops/records?evidenceId=${encodeURIComponent(
            row.relatedEvidenceId,
          )}`}
          title={row.relatedEvidenceId}
        >
          {shortId(row.relatedEvidenceId)}
        </Link>
      </div>
    );
  }
  if (row.relatedJobId) {
    return (
      <div className="adm-help" style={style} title={row.relatedJobId}>
        Job {shortId(row.relatedJobId)}
      </div>
    );
  }
  if (row.relatedProvider) {
    return (
      <div className="adm-help" style={style}>
        Provider {row.relatedProvider}
      </div>
    );
  }
  return null;
}

/** A posture tile that is a button: it sets the filters it counted. */
const TILE_BUTTON: React.CSSProperties = {
  textAlign: "left",
  font: "inherit",
  color: "inherit",
  cursor: "pointer",
  width: "100%",
};

export default function AdminOperationsPage() {
  const { addToast } = useToast();
  // OA-31 — the operator's own workspace scopes the step-up challenge.
  const stepUpTeamId = useActiveWorkspaceId();
  const stepUp = useStepUpAction({ teamId: stepUpTeamId });
  const params = useSearchParams();
  const { confirm } = useConfirmAction();
  // ADM-011 — "Assign to me" needs the operator's own id. It comes from the
  // platform context the whole app already resolves, never from a client-
  // supplied field: the server re-derives the actor from the session anyway,
  // so a spoofed id here would simply be ignored.
  const platform = usePlatformContext();
  const currentUserId = platform?.envelope?.user?.id ?? null;

  const [status, setStatus] = useState(params.get("status") ?? "OPEN");
  const [severity, setSeverity] = useState(params.get("severity") ?? "");
  const [teamId, setTeamId] = useState(params.get("teamId") ?? "");
  // OA-46 — current / stale / historical. Unresolved incidents only.
  const [currency, setCurrency] = useState(params.get("currency") ?? "");

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The condition whose Resolve is waiting for a written conclusion, and the
  // conclusion. Kept until the resolve SUCCEEDS, so a refused attempt does not
  // throw the operator's text away.
  const [noteFor, setNoteFor] = useState<IncidentRow | null>(null);
  const [noteText, setNoteText] = useState("");
  // Recovery of the exact component a record condition names (2026-09-29).
  const [recoverFor, setRecoverFor] = useState<IncidentRow | null>(null);
  const [recoverReason, setRecoverReason] = useState("");
  const [recoverSupersede, setRecoverSupersede] = useState(false);
  // What the condition's source says NOW, read in the record's workspace.
  const [recoverDetail, setRecoverDetail] = useState<{
    sourceActivity: string | null;
    recordWorkspaceId: string | null;
  } | null>(null);
  const openRecover = useCallback(async (row: IncidentRow) => {
    setRecoverReason("");
    setRecoverSupersede(false);
    setRecoverDetail(null);
    setRecoverFor(row);
    try {
      const detail = (await apiFetch(`/v1/admin/incidents/${encodeURIComponent(row.id)}`)) as {
        sourceActivity?: string | null;
        recordWorkspaceId?: string | null;
      };
      setRecoverDetail({
        sourceActivity: detail.sourceActivity ?? null,
        recordWorkspaceId: detail.recordWorkspaceId ?? null,
      });
    } catch {
      setRecoverDetail({ sourceActivity: null, recordWorkspaceId: null });
    }
  }, []);
  const [data, setData] = useState<IncidentsResponse | null>(null);
  /**
   * ADM-P1-002 — the state that made the empty table lie.
   *
   * The catch set `data` to null and the table fell through to an EmptyState
   * reading "…an empty table means nothing is currently open — not that nothing
   * was measured." That sentence was written for a SUCCESSFUL empty response
   * and it actively pre-empts the correct reading of a failed one. Measured
   * live, it rendered directly above a Security-events section that had loaded
   * real rows — so the page looked healthy while its primary source was gone.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set("limit", "200");
      if (status) qs.set("status", status);
      if (severity) qs.set("severity", severity);
      if (teamId) qs.set("teamId", teamId);
      if (currency) qs.set("currency", currency);

      const res = (await apiFetch(
        `/v1/admin/incidents?${qs.toString()}`,
      )) as IncidentsResponse;
      setData(res ?? null);
      setFailure(null);
    } catch (err) {
      const classified = classifyAdminReadFailure(
        err,
        ADMIN_FAILURE_COPY["/admin/operations"],
        toSafeUserError,
      );
      addToast(classified.message, "error");
      setData(null);
      setFailure(classified);
    } finally {
      setLoading(false);
    }
  }, [addToast, status, severity, teamId, currency]);

  // The shareable URL follows the FILTERS, not the response — see
  // `lib/use-url-filter-sync.ts` for the click this used to cancel.
  useUrlFilterSync("/admin/operations", { status, severity, teamId, currency });

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, severity, teamId, currency]);

  // ADM-017 — `?tab=security` means "you clicked the security-events number",
  // so land on that table rather than at the top of the incident feed.
  useEffect(() => {
    if (loading || params.get("tab") !== "security") return;
    document
      .getElementById("security")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loading, params]);

  const runAction = useCallback(
    async (
      row: IncidentRow,
      action: "acknowledge" | "resolve" | "assign",
      body?: Record<string, unknown>,
    ) => {
      setBusyId(row.id);
      try {
        await apiFetch(`/v1/admin/incidents/${encodeURIComponent(row.id)}/${action}`, {
          method: "POST",
          body: JSON.stringify(body ?? {}),
        });
        addToast(
          action === "acknowledge"
            ? "Incident acknowledged."
            : action === "resolve"
              ? "Incident resolved."
              : body?.assigneeUserId
                ? "Incident assigned to you."
                : "Incident returned to the unassigned queue.",
          "success",
        );
        await load();
        return true;
      } catch (err) {
        // PV-OPS-001 — a refused resolve carries its reason as a code, and each
        // code has its own sentence (toSafeUserError's CODE_MAP: still active,
        // activity unknown, not directly resolvable, conclusion required). The
        // fallback below is only for a failure that carried NO code, so it
        // claims nothing about the source — the old sentence ("its source
        // still reports it as live") was false for every other refusal.
        addToast(
          toSafeUserError(err, {
            message:
              action === "resolve"
                ? "This condition was not resolved. Nothing was changed."
                : action === "acknowledge"
                  ? "The incident could not be acknowledged."
                  : "The assignment could not be changed.",
          }).message,
          "error",
        );
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [addToast, load],
  );

  const columns = useMemo<DataTableColumn<IncidentRow>[]>(
    () => [
      {
        key: "title",
        header: "Condition",
        render: (r) => (
          <div style={{ minWidth: 0 }}>
            {/* The summary is the only description of the condition that
                exists — there is no platform incident detail surface, and
                `/operations`' inspector is workspace-scoped and 404s a
                cross-workspace id by design. Three sentences per row across
                thirteen rows is not a table, so it reads on the hover of the
                line it describes. */}
            <div style={{ fontWeight: 620 }} title={r.safeSummary}>
              {r.title}
            </div>
            {/* RECENCY IS THE FACT AN OPERATOR IS TRIAGING FOR, so it reads
                "last 3m ago" rather than "last 05 Sept 2026, 16:21:53
                Europe/Berlin" — which wrapped to two lines and made every
                condition row three lines tall while still requiring the
                operator to subtract. The exact instant is on the hover, so
                nothing is lost. */}
            <div
              className="adm-help"
              style={{ marginTop: 2 }}
              title={`Last seen ${formatUserDateTime(r.lastSeenAtUtc)}`}
            >
              {identifierLabel(r.category)} · seen {r.occurrenceCount}× · last{" "}
              {formatRelativeTime(r.lastSeenAtUtc)}
              {/* PRA-D-06 — "Current" beside a months-old "last" read as stale.
                  A record-probed condition says when its probe last confirmed
                  it still holds; nothing is shown when no probe has. */}
              {r.lastConfirmedAtUtc ? (
                <span
                  data-incident-last-confirmed={r.lastConfirmedAtUtc}
                  title={`Last confirmed by its recovery probe ${formatUserDateTime(r.lastConfirmedAtUtc)}`}
                >
                  {" "}· confirmed {formatRelativeTime(r.lastConfirmedAtUtc)}
                </span>
              ) : null}
            </div>
            <ConditionSubject row={r} />
          </div>
        ),
      },
      {
        // ADM-010 — the whole point. This column did not exist because the
        // projection did not carry a tenant.
        key: "affected",
        header: "Affected",
        render: (r) => {
          if (!r.affected) {
            return (
              <span
                style={{ fontSize: 12, color: "var(--ink-muted)" }}
                title={`Scope: ${identifierLabel(r.scope)}`}
              >
                {r.scope === "PLATFORM" ? "Platform-wide" : "No owning workspace"}
              </span>
            );
          }
          return (
            <div style={{ minWidth: 0 }}>
              <Link href={`/admin/workspaces/${encodeURIComponent(r.affected.workspaceId)}`}>
                {r.affected.workspaceName}
              </Link>
              {/* THE SECOND LINE ANSWERS "WHICH CUSTOMER", AND WHEN THE
                  CUSTOMER IS SELF-TITLED IT ANSWERED IT WITH THE LINE ABOVE.
                  Every row read "Northwind Legal / Northwind Legal" — the same
                  string stacked twice, on thirteen rows, which reads as a
                  rendering fault rather than as a fact. The customer is still
                  one click away; only the repeated name is gone. */}
              <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
                {r.affected.customer ? (
                  <Link
                    href={`/admin/customers/${encodeURIComponent(r.affected.customer.id)}`}
                    title={r.affected.customer.name}
                  >
                    {r.affected.customer.name === r.affected.workspaceName
                      ? "Customer account"
                      : r.affected.customer.name}
                  </Link>
                ) : (
                  "Self-service"
                )}
                {r.affected.workspaceLifecycle === "CLOSED" ? " · workspace closed" : ""}
              </div>
            </div>
          );
        },
      },
      {
        key: "severity",
        header: "Severity",
        render: (r) => (
          <Badge tone={SEVERITY_TONE[r.severity] ?? "neutral"}>{identifierLabel(r.severity)}</Badge>
        ),
      },
      {
        key: "status",
        header: "Status",
        render: (r) => (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
            <Badge tone={STATUS_TONE[r.status] ?? "neutral"} dot>
              {identifierLabel(r.status)}
            </Badge>
            {r.currency ? (
              <span title={r.currencyReason ?? CURRENCY_MEANING[r.currency]} data-incident-currency={r.currency}>
                <Badge tone={badgeToneForHealth(CURRENCY_HEALTH[r.currency])} subtle>
                  {CURRENCY_LABEL[r.currency]}
                </Badge>
              </span>
            ) : null}
          </div>
        ),
      },
      {
        key: "assigned",
        header: "Assigned",
        render: (r) =>
          r.assignedOperatorUserId ? (
            <Link href={`/admin/users/${encodeURIComponent(r.assignedOperatorUserId)}`}>
              Assigned
            </Link>
          ) : (
            <span style={{ color: "var(--ink-muted)" }}>Unassigned</span>
          ),
      },
      {
        key: "actions",
        header: "Actions",
        // Declared as an ordinary column rather than via rowActions, so the
        // table's own no-wrap rule for the actions cell does not reach it.
        // Four buttons wrapping in a 352px column made every row 113px tall.
        render: (r) => (
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "nowrap",
              whiteSpace: "nowrap",
            }}
          >
            {r.status === "OPEN" ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={busyId === r.id}
                aria-label={`Acknowledge "${r.title}"`}
                title="Marks the condition as seen by an operator. It stays open and can still be resolved or reassigned."
                onClick={() => void runAction(r, "acknowledge")}
              >
                Acknowledge
              </Button>
            ) : null}
            {r.status === "OPEN" || r.status === "ACKNOWLEDGED" ? (
              <Button
                size="sm"
                variant="secondary"
                data-incident-resolve={r.id}
                disabled={busyId === r.id || r.lifecycle?.resolvableByOperator === false}
                disabledReason={
                  r.lifecycle?.resolvableByOperator === false
                    ? "This condition closes when the surface that reported it recovers — it cannot be resolved by hand. Acknowledge, assign or suppress it instead."
                    : undefined
                }
                onClick={async () => {
                  if (r.lifecycle?.requiresResolutionNote) {
                    // An operator decision that must say why: collect the
                    // conclusion first rather than discovering the rule as a
                    // refusal.
                    setNoteText("");
                    setNoteFor(r);
                    return;
                  }
                  const ok = await confirm({
                    title: "Resolve this condition?",
                    description: `"${r.title}" affects ${
                      r.affected?.workspaceName ?? "no specific workspace"
                    }. ${
                      r.lifecycle?.resolutionAuthority === "SOURCE_TRUTH"
                        ? "The platform re-checks the condition's source and refuses the resolve while it still reports the condition as live."
                        : "Resolving records your decision that the condition is over."
                    }`,
                    confirmLabel: "Resolve",
                    tone: "warning",
                  });
                  if (ok) await runAction(r, "resolve");
                }}
              >
                Resolve
              </Button>
            ) : null}
            {/*
              ADM-011 — ASSIGN / UNASSIGN. One column, one transition, one gate:
              a null assignee IS the unassign, so there is no second endpoint
              whose authorization could drift from this one's.
            */}
            <Button
              size="sm"
              variant="ghost"
              disabled={busyId === r.id}
              aria-label={`${r.assignedOperatorUserId ? "Unassign" : "Assign to me"}: "${r.title}"`}
              title={
                r.assignedOperatorUserId
                  ? "Returns the condition to the unassigned queue. Nothing else changes."
                  : "Records you as the operator working this condition. Reversible with Unassign."
              }
              onClick={() =>
                void runAction(r, "assign", {
                  assigneeUserId: r.assignedOperatorUserId ? null : currentUserId,
                })
              }
            >
              {r.assignedOperatorUserId ? "Unassign" : "Assign to me"}
            </Button>
            {r.target && r.status !== "RESOLVED" ? (
              <Button
                size="sm"
                variant="secondary"
                data-incident-recover={r.id}
                disabled={busyId === r.id}
                aria-label={`Recover the ${r.target.component === "VERIFICATION_PACKAGE" ? "package" : "report"}: "${r.title}"`}
                title="Requests the canonical recovery of exactly this component. The condition closes only when its source confirms the repair."
                onClick={() => void openRecover(r)}
              >
                Recover
              </Button>
            ) : null}
            {/* Only a slug with a runbook behind it gets a button. Most
                incident `runbookSlug` values are condition labels with no
                document, and the reader 404s an unknown slug by design — a
                Runbook button that dead-ends mid-incident is worse than no
                button. The old link pointed at `#<slug>`, an anchor the
                catalog never rendered, so it landed at the top of a list of
                thirty. */}
            {r.runbookSlug && hasRunbook(r.runbookSlug) ? (
              <Link
                href={`/admin/platform/runbooks/${resolveRunbookSlug(r.runbookSlug)}`}
                className="ui-button"
                data-variant="ghost"
                data-size="sm"
                style={buttonSurfaceStyle("ghost", "sm")}
              >
                Runbook
              </Link>
            ) : null}
          </div>
        ),
      },
    ],
    [busyId, runAction, confirm, currentUserId],
  );

  return (
    <>
    <PageShell
      width="full"
      header={
        <PageHeader
          eyebrow="Platform control center"
          title="Operations"
          subtitle="Every operational condition on the platform, with the workspace and customer it affects. Acknowledge and resolve run through the same canonical lifecycle a workspace operator uses — including its refusal to close a condition whose source still reports it live."
          secondaryActions={
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </Button>
          }
        />
      }
      >

      {data ? (
        /* OA-07 — ONE POPULATION. Every tile here counts UNRESOLVED incidents
           (open + acknowledged) inside the workspace filter, all-time; the
           severity tiles add up to "Unresolved", and so do the currency
           tiles. Each tile is a button that sets exactly the filters it
           counted, so the list below it shows those rows. */
        <PageSection
          title="Posture"
          description={
            teamId
              ? "Unresolved incidents (open + acknowledged) for the filtered workspace. Select a figure to list exactly the incidents it counts."
              : "Unresolved incidents (open + acknowledged) across the platform. Select a figure to list exactly the incidents it counts."
          }
        >
          <div className="admin-stat-grid" data-testid="admin-operations-posture">
            <button
              type="button"
              className="admin-stat"
              style={TILE_BUTTON}
              data-testid="admin-operations-tile-unresolved"
              aria-pressed={status === "UNRESOLVED" && severity === "" && currency === ""}
              onClick={() => {
                setStatus("UNRESOLVED");
                setSeverity("");
                setCurrency("");
              }}
            >
              <div className="admin-stat-label">Unresolved</div>
              <div
                className="admin-stat-value"
                data-emphasis={data.unresolvedCount > 0 ? "critical" : undefined}
              >
                {data.unresolvedCount}
              </div>
              <div className="admin-stat-hint">
                Open + acknowledged
                {(data.statusBreakdown?.SUPPRESSED ?? 0) > 0
                  ? ` · ${data.statusBreakdown.SUPPRESSED} suppressed not included`
                  : ""}
              </div>
            </button>
            {(["CRITICAL", "HIGH", "WARNING", "INFO"] as const).map((s) => {
              const count = data.severityBreakdown[s] ?? 0;
              const split = data.currencyBreakdown?.bySeverity?.[s];
              return (
                <button
                  type="button"
                  className="admin-stat"
                  style={TILE_BUTTON}
                  key={s}
                  data-testid={`admin-operations-tile-${s}`}
                  aria-pressed={status === "UNRESOLVED" && severity === s && currency === ""}
                  onClick={() => {
                    setStatus("UNRESOLVED");
                    setSeverity(s);
                    setCurrency("");
                  }}
                >
                  <div className="admin-stat-label">{identifierLabel(s)} · unresolved</div>
                  <div
                    className="admin-stat-value"
                    // Emphasis is earned by the value: zero is the good state.
                    data-emphasis={
                      count === 0 ? undefined : s === "CRITICAL" ? "critical" : s === "HIGH" ? "attention" : undefined
                    }
                  >
                    {count}
                  </div>
                  {split ? (
                    <div className="admin-stat-hint">
                      {split.current} current · {split.stale} stale · {split.historical} historical
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
          {data.currencyBreakdown ? (
            <div className="admin-stat-grid" style={{ marginTop: 12 }} data-testid="admin-operations-currency">
              {(["current", "stale", "historical"] as const).map((c) => {
                const count = data.currencyBreakdown!.total[c] ?? 0;
                return (
                  <button
                    type="button"
                    className="admin-stat"
                    style={TILE_BUTTON}
                    key={c}
                    data-testid={`admin-operations-tile-${c}`}
                    aria-pressed={status === "UNRESOLVED" && currency === c && severity === ""}
                    onClick={() => {
                      setStatus("UNRESOLVED");
                      setSeverity("");
                      setCurrency(c);
                    }}
                  >
                    <div className="admin-stat-label">{CURRENCY_LABEL[c]} · unresolved</div>
                    <div className="admin-stat-value">{count}</div>
                    <div className="admin-stat-hint">
                      {c === "stale"
                        ? `Not re-observed by its source in ${data.currencyBreakdown!.staleAfterMinutes} minutes`
                        : CURRENCY_MEANING[c]}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}
          {data.currencyBreakdown?.partial ? (
            <div className="adm-help" style={{ marginTop: 8 }}>
              More unresolved incidents exist than were classified; the current / stale / historical figures are a floor.
            </div>
          ) : null}
        </PageSection>
      ) : null}

      <FilterBar
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus("OPEN");
              setSeverity("");
              setTeamId("");
              setCurrency("");
            }}
          >
            Clear
          </Button>
        }
        >
        <FilterBar.Select
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "", label: "All statuses" },
            { value: "UNRESOLVED", label: "Unresolved (open + acknowledged)" },
            { value: "OPEN", label: "Open" },
            { value: "ACKNOWLEDGED", label: "Acknowledged" },
            { value: "RESOLVED", label: "Resolved" },
            { value: "SUPPRESSED", label: "Suppressed" },
          ]}
        />
        <FilterBar.Select
          label="Severity"
          value={severity}
          onChange={setSeverity}
          options={[
            { value: "", label: "All severities" },
            { value: "CRITICAL", label: "Critical" },
            { value: "HIGH", label: "High" },
            { value: "WARNING", label: "Warning" },
            { value: "INFO", label: "Info" },
          ]}
        />
        <FilterBar.Select
          label="Currency"
          value={currency}
          onChange={setCurrency}
          options={[
            { value: "", label: "Current, stale and historical" },
            { value: "current", label: "Current conditions" },
            { value: "stale", label: "Stale (not re-observed)" },
            { value: "historical", label: "Historical (source retired)" },
          ]}
        />
        <FilterBar.Search
          label="Workspace ID"
          value={teamId}
          onChange={setTeamId}
          placeholder="Filter by workspace…"
        />
      </FilterBar>

      <Card>
        {recoverFor && recoverFor.target ? (
          <div
            data-incident-recover-panel={recoverFor.id}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: 12,
              marginBottom: 12,
              border: "1px solid var(--border-default)",
              borderRadius: 10,
            }}
          >
            <label htmlFor="incident-recover-reason" style={{ fontSize: 13, fontWeight: 600 }}>
              Recover the {recoverFor.target.component === "VERIFICATION_PACKAGE" ? "verification package" : "report"}
              {recoverFor.target.reportVersion != null ? ` for report v${recoverFor.target.reportVersion}` : ""} of record{" "}
              {shortId(recoverFor.target.evidenceId)}. Why? (recorded in the audit log)
            </label>
            <div className="adm-help" data-incident-source-activity={recoverDetail?.sourceActivity ?? "loading"}>
              {recoverDetail === null
                ? "Checking the component's current state…"
                : recoverDetail.sourceActivity === "ACTIVE"
                  ? "Its source still reports this component missing."
                  : recoverDetail.sourceActivity === "RECOVERED"
                    ? "Its source already reports this component present — the condition will close on the next sweep."
                    : "Its current state could not be read."}
              {recoverDetail?.recordWorkspaceId
                ? ` Record workspace ${shortId(recoverDetail.recordWorkspaceId)}.`
                : ""}
            </div>
            <textarea
              id="incident-recover-reason"
              value={recoverReason}
              onChange={(e) => setRecoverReason(e.target.value)}
              maxLength={300}
              rows={2}
              style={{ fontSize: 13, padding: 8, borderRadius: 8 }}
            />
            <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={recoverSupersede}
                onChange={(e) => setRecoverSupersede(e.target.checked)}
              />
              Retry after an exhausted or deterministic failure (only once its cause is fixed)
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <Button
                size="sm"
                variant="primary"
                disabled={busyId === recoverFor.id || recoverReason.trim().length < 3}
                disabledReason={recoverReason.trim().length < 3 ? "State why this recovery is being requested." : undefined}
                onClick={async () => {
                  const row = recoverFor;
                  setBusyId(row.id);
                  try {
                    if (!stepUpTeamId) {
                      addToast("Your workspace context is still loading. Try again in a moment.", "error");
                      return;
                    }
                    // OA-31 — queuing a recovery takes a fresh step-up; the
                    // dialog opens in place and the same request goes again.
                    const res = (await stepUp.runStepUpAction(async (headers) =>
                      apiFetch(
                        `/v1/admin/incidents/${encodeURIComponent(row.id)}/remediate`,
                        {
                          method: "POST",
                          headers: { "content-type": "application/json", ...(headers ?? {}) },
                          body: JSON.stringify({
                            reason: recoverReason.trim(),
                            supersede: recoverSupersede,
                            teamId: stepUpTeamId,
                          }),
                        },
                      ),
                    )) as { message?: string };
                    addToast(res.message ?? "Recovery requested.", "success");
                    setRecoverFor(null);
                    await load();
                  } catch (err) {
                    if ((err as { code?: string })?.code === "STEP_UP_CANCEL") {
                      addToast("Step-up cancelled — no recovery was requested.", "error");
                      return;
                    }
                    addToast(
                      toSafeUserError(err, { message: "The recovery could not be requested." }).message,
                      "error",
                    );
                  } finally {
                    setBusyId(null);
                  }
                }}
              >
                Request recovery
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRecoverFor(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
        {noteFor ? (
          <div
            data-incident-resolution-note={noteFor.id}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: 12,
              marginBottom: 12,
              border: "1px solid var(--border-default)",
              borderRadius: 10,
            }}
          >
            <label htmlFor="incident-resolution-note" style={{ fontSize: 13, fontWeight: 600 }}>
              Why is “{noteFor.title}” over? Resolving it records your decision and
              this conclusion.
            </label>
            <textarea
              id="incident-resolution-note"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              maxLength={2000}
              rows={3}
              style={{ fontSize: 13, padding: 8, borderRadius: 8 }}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <Button
                size="sm"
                variant="primary"
                disabled={busyId === noteFor.id || noteText.trim().length === 0}
                disabledReason={
                  noteText.trim().length === 0
                    ? "Write the conclusion that justifies closing this condition."
                    : undefined
                }
                onClick={async () => {
                  const row = noteFor;
                  const resolved = await runAction(row, "resolve", {
                    note: noteText.trim(),
                  });
                  if (resolved) {
                    setNoteFor(null);
                    setNoteText("");
                  }
                }}
              >
                Resolve with this conclusion
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setNoteFor(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
        {failure ? (
          /* THE FAILURE GOES WHERE THE TABLE GOES.
             Rendering it above the table and leaving the table's empty state
             underneath would put both claims on screen at once, which is the
             defect with an extra sentence attached. The independent Security
             events section below is untouched: one failed source must not
             blank a page that has two. */
          <AdmReadFailure failure={failure} onRetry={() => void load()} />
        ) : (
          <DataTable<IncidentRow>
            ariaLabel="Platform operational incidents"
            columns={columns}
            rows={data?.items ?? []}
            getRowId={(r) => r.id}
            loading={loading}
            emptyState={
              <EmptyState variant="inline"
                title={ADMIN_EMPTY_COPY["/admin/operations"].title}
                purpose={ADMIN_EMPTY_COPY["/admin/operations"].body}
              />
            }
          />
        )}
        {/* The request caps at 200. Without saying so, "200 incidents" reads
            as the total, and somebody counting open conditions during a
            review gets a confident wrong answer. */}
        {/* OA-07 — the server now says how many incidents MATCH the filters,
            so a capped page reads "Showing 200 of 253" rather than implying
            the page is the population. */}
        <ResultCount
          shown={data?.items?.length ?? 0}
          total={typeof data?.totalIncidents === "number" && typeof data?.returnedCount === "number" ? data.totalIncidents : undefined}
          cap={200}
          failed={failure !== null}
          noun="condition"
          filtered={status !== "" || severity !== "" || currency !== "" || teamId !== ""}
          loading={loading}
          data-testid="admin-operations-count"
        />
      </Card>

      <div id="security">
        <PlatformSecurityEvents />
      </div>
    </PageShell>
    {/* A sibling of the page, never inside a form (OA-01). */}
    <StepUpModal control={stepUp} />
    </>
  );
}
