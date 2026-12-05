"use client";

/**
 * PROOVRA Platform Admin (item K) — Alerts Center console.
 *
 * READ-ONLY platform-admin surface. Renders the current, severity-grouped list
 * of alert-worthy platform signals (open incidents, recent HIGH/CRITICAL
 * security events, failed jobs / degraded queues + workers, failed reports /
 * packages, recent failed payments, SSO outages), each with its source and an
 * action link back to the surface that owns it.
 *
 * There is no platform-alert resolution workflow — the backend list is a
 * read-only point-in-time snapshot; operators resolve an alert at its source.
 * This is stated honestly in the page copy.
 *
 * The page inherits the `platform.admin` gate from admin/layout.tsx AND wraps
 * itself in an explicit gate on `platform.alerts` — its OWN registry id, so
 * the gate, the breadcrumb and the command palette all resolve the same entry.
 * It previously gated on the layout's id, which made the page unable to
 * require anything the layout did not.
 *
 * Errors surface via toSafeUserError. When there are no signals the page shows
 * an honest "No active alerts" EmptyState.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { PageShell, PageHeader, PageSection } from "../../../../components/ui";
import { Card } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { Button, buttonSurfaceStyle } from "../../../../components/ui/Button";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
import { apiFetch } from "../../../../lib/api";
import { useToast } from "../../../../components/ui";
import { severityTone } from "../../../../components/ui/StatusBadge";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import {
  ADMIN_EMPTY_COPY,
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";
import { formatUserDateTime } from "../../../../lib/date";
import { badgeToneForHealth } from "../../../../lib/healthTone";
import { HEALTH_SEMANTIC_LABEL, type HealthSemantic } from "@proovra/shared";

type AlertSeverity = "critical" | "high" | "medium" | "low";

type AlertSource =
  | "incident"
  | "security"
  | "operational"
  | "delivery"
  | "health"
  | "billing"
  | "identity";

type PlatformAlert = {
  severity: AlertSeverity;
  source: AlertSource;
  title: string;
  organizationId: string | null;
  createdAt: string;
  href: string | null;
  /** OA-45 / OA-46 — does this condition hold now, or is it a retained record? */
  currency?: "current" | "stale" | "historical";
};

/** OA-08 — what happened when one alert source was read. */
type AlertSourceStatus = {
  id: AlertSource;
  label: string;
  outcome: "read" | "partial" | "unavailable";
  state: HealthSemantic;
  detail: string | null;
  observedAtUtc: string;
};

type AlertsResponse = {
  items: PlatformAlert[];
  counts: Record<AlertSeverity, number>;
  total: number;
  readOnly: boolean;
  /**
   * The alert list is a UNION of several capped queries. When a contributing
   * source came back full there are signals this page never received, so a
   * severity group's length is a floor rather than a count.
   */
  truncated?: boolean;
  cappedSources?: string[];
  sourceCap?: number;
  /** OA-08 — one entry per source, whatever happened to it. */
  sources?: AlertSourceStatus[];
  unavailableSources?: AlertSource[];
  partialSources?: AlertSource[];
  /** True only when there are no signals AND every source was fully read. */
  allClear?: boolean;
  currentCounts?: Record<AlertSeverity, number>;
  currencyCounts?: { current: number; stale: number; historical: number };
};

const CURRENCY_LABEL: Record<NonNullable<PlatformAlert["currency"]>, string> = {
  current: "Current",
  stale: "Stale — not re-observed",
  historical: "Historical",
};


const SEVERITY_ORDER: AlertSeverity[] = ["critical", "high", "medium", "low"];

const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

const SOURCE_LABEL: Record<AlertSource, string> = {
  incident: "Incident",
  security: "Security",
  operational: "Operational",
  delivery: "Delivery",
  health: "Health",
  billing: "Billing",
  identity: "Identity",
};

/*
 * PHASE 7 §B3 — the severity→tone mapping is `severityTone` in
 * `components/ui/StatusBadge`. Three copies of it existed: this one,
 * /admin/audit's, and a raw-hex `severityPalette` in the reviewer-ops design
 * system — and they had already drifted, the reviewer one painting CRITICAL a
 * darker red than HIGH, a distinction the Badge palette does not make and
 * which no operator was ever told the meaning of.
 */

function formatTimestamp(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return formatUserDateTime(value);
}

/**
 * OA-08 — the sources that were not (fully) read, named, with the shared
 * state and tone. Rendered as an alert: the page cannot be trusted for these.
 */
function AlertSourcesNotice({
  sources,
  total,
  empty,
}: {
  sources: AlertSourceStatus[];
  total: number;
  /** True when no alert came back at all. */
  empty?: boolean;
}) {
  return (
    <Card variant="status" tone="neutral" padding="comfortable">
      <div role="alert" data-testid="admin-alerts-sources-partial" style={{ display: "grid", gap: 8 }}>
        <div style={{ fontWeight: 650, color: "var(--ink-primary)" }}>
          {empty
            ? "No alerts were returned — but this is not an all-clear"
            : "This list is incomplete"}
        </div>
        <div style={{ fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.55 }}>
          {sources.length} of {total} alert source{total === 1 ? "" : "s"} could not be fully read.
          Alerts from {sources.length === 1 ? "that source" : "those sources"} are not known; they are not counted as none.
        </div>
        <ul style={{ margin: 0, paddingLeft: 0, listStyle: "none", display: "grid", gap: 6 }}>
          {sources.map((x) => (
            <li key={x.id} className="adm-row" style={{ gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
              <Badge tone={badgeToneForHealth(x.state)} dot>
                {x.label}: {x.outcome === "partial" ? "Partly read" : HEALTH_SEMANTIC_LABEL[x.state]}
              </Badge>
              {x.detail ? (
                <span style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>{x.detail}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

export default function AdminAlertsPage() {
  const { addToast } = useToast();
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  /**
   * THE STATE THIS PAGE DID NOT HAVE.
   *
   * A failed read left `data` null, `total` fell to `?? 0`, `hasAlerts` went
   * false, and the page printed "…right now there are none." on the one surface
   * whose entire job is to say what is wrong. The toast that carried the real
   * news had already gone. Measured live against an aborted read, that sentence
   * was on screen with no other indication anything had failed.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setFailure(null);
      const res: AlertsResponse = await apiFetch(`/v1/admin/alerts`);
      setData(res ?? null);
    } catch (err) {
      const classified = classifyAdminReadFailure(
        err,
        ADMIN_FAILURE_COPY["/admin/alerts"],
        toSafeUserError,
      );
      // The list is dropped as well as flagged: showing the previous snapshot
      // beside a failure notice would be a second way of implying currency.
      setData(null);
      setFailure(classified);
      addToast(classified.message, "error");
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => {
    const buckets: Record<AlertSeverity, PlatformAlert[]> = {
      critical: [],
      high: [],
      medium: [],
      low: [],
    };
    for (const a of data?.items ?? []) {
      (buckets[a.severity] ?? buckets.low).push(a);
    }
    return buckets;
  }, [data]);

  const total = data?.total ?? 0;
  const hasAlerts = total > 0;
  /*
   * OA-08 — AN EMPTY LIST IS ONLY "NO ACTIVE ALERTS" WHEN EVERY SOURCE WAS READ.
   *
   * The list is a union of six source reads. Each used to fail silently, so an
   * empty list could mean "nothing is wrong" or "the incident table could not
   * be read" and this page printed the same sentence for both. The API now
   * reports each source; the all-clear is the API's `allClear`, never
   * `total === 0`.
   */
  const sources = data?.sources ?? [];
  const unreadSources = sources.filter((x) => x.outcome !== "read");
  const allClear = data ? (data.allClear ?? (total === 0 && unreadSources.length === 0)) : false;
  const currency = data?.currencyCounts ?? null;

  return (
    <PageRouteGate routeId="platform.alerts">
      <PageShell width="full" data-testid="admin-alerts">
        <PageHeader
          eyebrow="Platform admin"
          title="Alerts center"
          subtitle="Current alert-worthy platform signals, grouped by severity: open incidents, recent high/critical security events, failed jobs and degraded queues, failed reports or packages, recent failed payments, and SSO outages. Read-only and live — no secrets, tokens, or raw IP addresses are surfaced."
          secondaryActions={
            <Button variant="secondary" onClick={() => void load()}>
              Refresh
            </Button>
          }
        />


        <PageSection
          title="Active alerts"
          description="This list is a read-only point-in-time snapshot. There is no per-alert acknowledge / resolve workflow — resolve an alert at its source (resolve the incident, drain the failed job, fix the SSO connection) and it clears on the next refresh. Each alert links to the surface that owns it."
        >
          {failure ? (
            /* A read that did not complete is not an all-clear, and it does not
               get to borrow the empty state's sentence. */
            <AdmReadFailure failure={failure} onRetry={() => void load()} />
          ) : !loading && !hasAlerts && allClear ? (
            <div style={{ display: "grid", gap: 12 }}>
              <EmptyState variant="inline"
                framed
                title={ADMIN_EMPTY_COPY["/admin/alerts"].title}
                purpose={ADMIN_EMPTY_COPY["/admin/alerts"].body}
                data-testid="admin-alerts-empty"
              />
              {sources.length > 0 ? (
                <div data-testid="admin-alerts-sources-read" style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  All {sources.length} alert sources were read at{" "}
                  {formatTimestamp(sources[0]!.observedAtUtc)}:{" "}
                  {sources.map((x) => x.label).join(", ")}.
                </div>
              ) : null}
            </div>
          ) : !loading && !hasAlerts ? (
            /* No signals came back AND a source was not read: that is not an
               all-clear, and it does not borrow the empty state's sentence. */
            <AlertSourcesNotice sources={unreadSources} total={sources.length} empty />
          ) : (
            <div style={{ display: "grid", gap: 20 }}>
              {!loading && unreadSources.length > 0 ? (
                <AlertSourcesNotice sources={unreadSources} total={sources.length} />
              ) : null}
              {!loading && currency ? (
                <div data-testid="admin-alerts-currency" style={{ fontSize: 12.5, color: "var(--ink-secondary)", lineHeight: 1.55 }}>
                  <strong>{currency.current}</strong> current
                  {currency.stale > 0 ? <> · <strong>{currency.stale}</strong> stale (an incident whose source has not re-observed it)</> : null}
                  {currency.historical > 0 ? <> · <strong>{currency.historical}</strong> historical (a retained record, not a condition that holds now)</> : null}
                  . Stale and historical signals keep their severity and are marked on the row; nothing is hidden.
                </div>
              ) : null}
              {SEVERITY_ORDER.map((sev) => {
                const rows = grouped[sev];
                if (!loading && rows.length === 0) return null;
                return (
                  <div key={sev} data-testid={`admin-alerts-group-${sev}`}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 10,
                      }}
                    >
                      <Badge tone={severityTone(sev)} dot>
                        {SEVERITY_LABEL[sev]}
                      </Badge>
                      <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                        <ResultCount
                          shown={rows.length}
                          hasMore={data?.truncated ?? false}
                          noun="alert"
                          loading={loading}
                          data-testid={`admin-alerts-count-${sev}`}
                        />
                      </span>
                    </div>

                    <div style={{ display: "grid", gap: 10 }}>
                      {loading ? (
                        <Card padding="comfortable" style={{ color: "var(--ink-muted)" }}>
                          Loading alerts…
                        </Card>
                      ) : (
                        /*
                          A LIST ROW, NOT A CARD PER ALERT.

                          Each alert carries a title, a category chip, a
                          timestamp and one action — two lines of content — and
                          it was a `padding="comfortable"` Card, which put it
                          at 106px. Twenty-six of them is 2,760px of scroll to
                          read twenty-six one-line facts, and §8 puts a normal
                          list row at 48-56px.

                          It is a LIST because the rows are heterogeneous
                          one-liners rather than grouped concepts, and because
                          the severity headings above them are already the
                          grouping. Nothing is dropped: the title, the
                          category, the timestamp, the organization and the
                          action are all still on the row.

                          The rows are NOT grouped by cause, deliberately.
                          Fifteen of the sixteen criticals here are "Worker
                          unreachable: <queue>" — one root cause fanned out per
                          queue — and collapsing them would mean INFERRING that
                          relationship from a title prefix. The projection does
                          not express it, so inventing it here would be this
                          console asserting something nobody measured. It is
                          recorded as a finding for whoever owns the alert
                          builder instead.
                        */
                        <ul className="adm-alert-list">
                          {rows.map((a, index) => (
                            <li
                              key={`${a.source}:${a.createdAt}:${index}`}
                              className="adm-alert-row"
                            >
                              <span className="adm-alert-row__title">
                                {a.title}
                              </span>
                              <span className="adm-alert-row__meta">
                                <Badge tone="neutral" subtle>
                                  {SOURCE_LABEL[a.source] ?? a.source}
                                </Badge>
                                {a.currency && a.currency !== "current" ? (
                                  <Badge tone="neutral" subtle>
                                    {CURRENCY_LABEL[a.currency]}
                                  </Badge>
                                ) : null}
                                <span className="adm-alert-row__when">
                                  {formatTimestamp(a.createdAt)}
                                </span>
                                {a.organizationId ? (
                                  <span className="adm-alert-row__org">
                                    org · {a.organizationId}
                                  </span>
                                ) : null}
                              </span>
                              {a.href ? (
                                <Link
                                  href={a.href}
                                  className="ui-button adm-alert-row__action"
                                  data-variant="secondary"
                                  data-size="sm"
                                  style={buttonSurfaceStyle("secondary", "sm")}
                                >
                                  View
                                </Link>
                              ) : (
                                <span />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </PageSection>
      </PageShell>
    </PageRouteGate>
  );
}
