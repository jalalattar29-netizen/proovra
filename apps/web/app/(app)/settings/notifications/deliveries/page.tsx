"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../../lib/business-copy/use-business-copy";

/**
 * Phase 8.5 — Notification log / admin UI.
 *
 * Compact authenticated view of NotificationDelivery rows for the current
 * workspace. Operators can:
 *   - filter by status / event type
 *   - inspect the safe delivery projection
 *   - resend FAILED / RETRY_SCHEDULED / SKIPPED rows
 *
 * Privacy boundary: the page only renders fields returned by the safe
 * projector (services/api/src/services/notifications/index.ts —
 * projectNotificationDelivery). It does NOT render templateContextJson,
 * raw token bytes, IP/UA, or any workspace-internal field.
 */

import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { formatUserDateTime } from "../../../../../lib/date";
import { useTeamId } from "../../../../../lib/platform-context";
import { PageRouteGate } from "../../../../../components/navigation/PageRouteGate";
import { PageShell, PageHeader } from "../../../../../components/ui";
import {
  AppListbox,
  AppStatusBadge,
  type AppTone,
} from "../../../../../components/app-primitives";
import { identifierLabel } from "@proovra/shared";
type Delivery = {
  id: string;
  eventType: string;
  channel: string;
  provider: string;
  recipient: string;
  recipientName: string | null;
  status: string;
  subject: string | null;
  templateKey: string;
  renderedPreview: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  nextAttemptAtUtc: string | null;
  sentAtUtc: string | null;
  deliveredAtUtc: string | null;
  failedAtUtc: string | null;
  evidenceRequestId: string | null;
  createdAt: string;
};

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "PENDING", label: "Pending" },
  { value: "SENT", label: "Sent" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "RETRY_SCHEDULED", label: "Retry scheduled" },
  { value: "FAILED", label: "Failed" },
  { value: "SKIPPED", label: "Skipped" },
  { value: "CANCELLED", label: "Cancelled" },
];

const EVENT_FILTERS: Array<{ value: string; label: string }> = [
  { value: "", label: "All events" },
  { value: "EVIDENCE_REQUEST_SENT", label: "Evidence request sent" },
  { value: "EVIDENCE_REQUEST_REMINDER", label: "Reminder" },
  { value: "EVIDENCE_REQUEST_RESPONSE_RECEIVED", label: "Response received" },
  { value: "EVIDENCE_REQUEST_NEEDS_MORE_INFO", label: "Needs more info" },
  { value: "REVIEW_REQUEST_ASSIGNED", label: "Review assignment" },
  { value: "EXTERNAL_INTAKE_LINK_CREATED", label: "Intake link created" },
  { value: "WORKSPACE_ACCESS_REMOVED", label: "Access removed" },
  { value: "WORKSPACE_ACCESS_SUSPENDED", label: "Access suspended" },
  { value: "WORKSPACE_ACCESS_RESTORED", label: "Access restored" },
  { value: "WORKSPACE_ROLE_CHANGED", label: "Role changed" },
  { value: "WORKSPACE_OWNERSHIP_RECEIVED", label: "Ownership received" },
  { value: "WORKSPACE_CLOSED", label: "Workspace closed" },
];

// PV-LANG-003 — the filter vocabulary is the label source for a row's event
// and status; a value the filters do not list still reads as words.
function optionLabel(
  options: ReadonlyArray<{ value: string; label: string }>,
  value: string,
): string {
  return options.find((o) => o.value === value)?.label ?? identifierLabel(value);
}

const RESEND_ELIGIBLE = new Set([
  "FAILED",
  "RETRY_SCHEDULED",
  "SKIPPED",
]);

/** Delivery status → shared semantic badge tone. */
function deliveryTone(status: string): AppTone {
  switch (status) {
    case "DELIVERED":
    case "SENT":
      return "green";
    case "PENDING":
    case "RETRY_SCHEDULED":
      return "amber";
    case "FAILED":
      return "red";
    case "SKIPPED":
    case "CANCELLED":
    default:
      return "slate";
  }
}

// Phase 38.9 — wrap in canonical PageRouteGate.
export default function NotificationsPage() {
  return (
    <PageRouteGate routeId="workspace.notification_deliveries">
      <NotificationsPageInner />
    </PageRouteGate>
  );
}

function NotificationsPageInner() {
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const [items, setItems] = useState<Delivery[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [eventFilter, setEventFilter] = useState<string>("");
  const [resendBusyId, setResendBusyId] = useState<string | null>(null);


const queryString = useMemo(() => {
    if (!teamId) return "";
    const params = new URLSearchParams({ teamId });
    if (statusFilter) params.set("status", statusFilter);
    if (eventFilter) params.set("eventType", eventFilter);
    params.set("limit", "100");
    return params.toString();
  }, [teamId, statusFilter, eventFilter]);

  // `queryString` already carries teamId + both filters, so it IS the query
  // key. `isStale` lets the effect drop a response that arrived after the
  // workspace or filters changed — the old tenant's deliveries must never
  // render under the new selection.
  const reload = useCallback(async (isStale?: () => boolean) => {
    if (!teamId) return;
    try {
      const res: { deliveries: Delivery[] } = await apiFetch(
        `/v1/notifications/deliveries?${queryString}`,
        { method: "GET" },
      );
      if (isStale?.()) return;
      setItems(res.deliveries ?? []);
      setError(null);
    } catch (err) {
      if (isStale?.()) return;
      const e = err as { message?: string };
      setError(toSafeUserError(e, { message: "Unable to load notification log." }).message);
    }
  }, [teamId, queryString]);

  useEffect(() => {
    if (!queryString) return;
    let cancelled = false;
    void reload(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [queryString, reload]);

  async function resend(id: string) {
    if (!teamId) return;
    setResendBusyId(id);
    try {
      await apiFetch(`/v1/notifications/deliveries/${id}/resend`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      await reload();
    } catch (err) {
      const e = err as { message?: string };
      alert(toSafeUserError(e, { message: "Could not resend." }).message);
    } finally {
      setResendBusyId(null);
    }
  }

  return (
    <PageShell>
      <PageHeader
        title={expansionCopy.text("Notification deliveries")}
        subtitle={
          <>{expansionCopy.text("Outbound delivery log for this workspace — sent, queued, failed, and retried communications with resend controls. Available to workspace owners and admins. This is a delivery-debugging surface, not your notifications: those live in the Operations Center.")}</>
        }
      />

      <section
        style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}
      >
        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ops-filter-label" id="notifications-status-filter-label">{expansionCopy.text("Status")}</label>
        <AppListbox
          value={statusFilter}
          options={STATUS_FILTERS.map(o => ({...o, label: expansionCopy.text(o.label)}))}
          onChange={(v) => setStatusFilter(v)}
          ariaLabelledby="notifications-status-filter-label" wrapValue={expansionCopy.locale === "de"}
        />

        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ops-filter-label" id="notifications-event-filter-label">{expansionCopy.text("Event")}</label>
        <AppListbox
          value={eventFilter}
          options={EVENT_FILTERS.map(o => ({...o, label: expansionCopy.text(o.label)}))}
          onChange={(v) => setEventFilter(v)}
          ariaLabelledby="notifications-event-filter-label" wrapValue={expansionCopy.locale === "de"}
        />
      </section>

      {expansionCopy.text(error ? <div className="ops-error-box">{expansionCopy.text(error)}</div> : null)}

      {expansionCopy.text(!teamId ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ops-muted">{expansionCopy.text("Switch to a workspace to view notifications.")}</p>
      ) : items === null ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ops-muted">{expansionCopy.text("Loading…")}</p>
      ) : items.length === 0 ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} className="ops-muted">{expansionCopy.text("No notifications match the current filters.")}</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {expansionCopy.text(items.map((it) => (
            <li key={it.id} className="ops-log-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="ops-log-row__subject">
                  {expansionCopy.text(it.subject ?? "(no subject)")}
                </div>
                <div className="ops-muted">
                  {expansionCopy.text(optionLabel(EVENT_FILTERS, it.eventType))}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
                  {expansionCopy.text(identifierLabel(it.channel))}{expansionCopy.text(" via")}{expansionCopy.text(" ")}
                  {expansionCopy.text(identifierLabel(it.provider))}{expansionCopy.text(" · ")}{it.recipient}
                </div>
                <div className="ops-muted">{expansionCopy.text("Created ")}{formatUserDateTime(it.createdAt)}
                  {expansionCopy.text(it.sentAtUtc
                    ? ` · sent ${formatUserDateTime(it.sentAtUtc)}`
                    : "")}
                  {expansionCopy.text(it.failedAtUtc
                    ? ` · failed ${formatUserDateTime(it.failedAtUtc)}`
                    : "")}
                </div>
                {expansionCopy.text(it.errorCode || it.errorMessage ? (
                  <div className="ops-error">
                    {expansionCopy.text(it.errorCode ? `${it.errorCode}: ` : "")}
                    {expansionCopy.text(it.errorMessage ?? "")}
                  </div>
                ) : null)}
                {expansionCopy.text(it.retryCount > 0 ? (
                  <div className="ops-muted">{expansionCopy.text("Retry attempts: ")}{it.retryCount}
                    {expansionCopy.text(it.nextAttemptAtUtc
                      ? ` · next ${formatUserDateTime(it.nextAttemptAtUtc)}`
                      : "")}
                  </div>
                ) : null)}
              </div>
              <AppStatusBadge tone={deliveryTone(it.status)}>
                {expansionCopy.text(optionLabel(STATUS_FILTERS, it.status))}
              </AppStatusBadge>
              {expansionCopy.text(RESEND_ELIGIBLE.has(it.status) ? (
                <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  type="button"
                  className="ops-retry-btn"
                  onClick={() => resend(it.id)}
                  disabled={resendBusyId === it.id}
                >
                  {expansionCopy.text(resendBusyId === it.id ? "Sending…" : "Resend")}
                </button>
              ) : null)}
            </li>
          )))}
        </ul>
      ))}
    </PageShell>
  );
}

// Phase Final-Closure — local statusBadgeStyle removed; the canonical
// version lives in components/ui/StatusBadge.tsx. CANCELLED now renders
// neutral (terminal-passive), matching ARCHIVED elsewhere.
// Ops-restyle — visual styling now comes from notifications.css
// (`ops-log-row`, `ops-muted`, `ops-error`, `ops-error-box`,
// `ops-retry-btn`, `ops-filter-label`) plus the shared AppListbox /
// AppStatusBadge primitives. No literal colors remain in this file.
