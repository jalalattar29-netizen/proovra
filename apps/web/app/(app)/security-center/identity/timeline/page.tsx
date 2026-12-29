"use client";
import { filterOptionLabel } from "../../../../../lib/filter-option-copy";
import {useClosureCopy} from "../../../../../lib/closure-copy/use-closure-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../../../lib/assurance-copy/use-assurance-copy";

/**
 * Phase 26.5 — Identity Event Timeline admin page.
 *
 * Single chronological feed of every identity-governance event:
 * SSO logins, SCIM syncs, session revocations, suspicious sessions,
 * temporary elevations, access reviews, trusted-device changes,
 * step-up events, privilege changes.
 *
 * Operator-safe: each row carries the eventType + a humanised label.
 * No private notes, no raw IPs, no secrets.
 */

import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../../../../lib/api";
import { useTeamId } from "../../../../../lib/platform-context";
import { PageShell, PageHeader, PageSection } from "../../../../../components/ui/PageShell";
import { Button } from "../../../../../components/ui/Button";
import { FilterBar } from "../../../../../components/ui/FilterBar";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { DataTable, type DataTableColumn } from "../../../../../components/ui/DataTable";
import { ResultCount } from "../../../../../components/ui/ResultCount";
import { presentActor } from "../../../../../lib/audit/auditPresentation";
import {
  AdmInline,
} from "../../../../../components/admin/AdminSurfaces";
import { formatCellDateTime } from "../../../../../lib/date";
import { Badge, type BadgeTone } from "../../../../../components/ui/Badge";

/**
 * A SEVERITY IS NOT A STATUS, AND THE STATUS MAP MUST NOT DECIDE IT.
 *
 * This column carries INFO / WARNING / HIGH. Routing those through the
 * product's status→tone map would find no entry for any of them and fall
 * through to the default informational blue, so a HIGH-severity identity
 * event — a revoke, a quarantine — would look exactly like a sign-in.
 */
const SEVERITY_TONE: Record<TimelineEvent["severity"], BadgeTone> = {
  HIGH: "risk",
  WARNING: "pending",
  INFO: "info",
};

/**
 * WHO ACTED, AS THE EVENT RECORDED IT.
 *
 * The server resolves this from the event itself (security-event.service.ts
 * `resolveSecurityEventActor`). `source: "NOT_RECORDED"` means the event never
 * said who acted — it is rendered as exactly that, not as "System".
 */
type TimelineActor = {
  type: "HUMAN" | "SERVICE" | "WORKER" | "SYSTEM" | "SUPPORT_CONTEXT" | null;
  userId: string | null;
  displayName: string | null;
  supportGrantId: string | null;
  source: "RECORDED" | "EVENT_AUTHORITY" | "NOT_RECORDED";
};

type TimelineEvent = {
  id: string;
  kind: string;
  severity: "INFO" | "WARNING" | "HIGH";
  occurredAtUtc: string;
  actor?: TimelineActor | null;
  /** PV-LANG-001 — the server's operator label for `kind`. */
  label: string;
};

const FILTERS: { label: string; kinds: string }[] = [
  { label: "All identity events", kinds: "" },
  {
    label: "SSO",
    kinds: [
      "sso_login_started",
      "sso_login_succeeded",
      "sso_login_failed",
      "sso_jit_provisioned",
      "sso_jit_denied",
      "sso_callback_replay_detected",
      "sso_state_expired",
      "sso_connection_created",
      "sso_connection_revoked",
      "idp_outage_detected",
      "idp_outage_cleared",
    ].join(","),
  },
  {
    label: "SCIM",
    kinds: [
      "scim_token_created",
      "scim_token_revoked",
      "scim_user_created",
      "scim_user_deactivated",
      "scim_group_created",
      "scim_group_updated",
      "scim_group_synced",
      "scim_group_deleted",
      "scim_group_membership_changed",
    ].join(","),
  },
  {
    label: "Sessions",
    kinds: [
      "session_revoked_admin",
      "all_sessions_revoked_admin",
      "session_inventory_viewed",
      "suspicious_session_detected",
      "forced_reauthentication",
      "session_replay_detected",
      "session_heartbeat_timeout",
      "stale_session_swept",
    ].join(","),
  },
  {
    label: "Adaptive auth + RBAC",
    kinds: [
      "adaptive_step_up_triggered",
      "adaptive_block_triggered",
      "rbac_temporary_elevation_granted",
      "rbac_temporary_elevation_expired",
      "rbac_permission_matrix_viewed",
    ].join(","),
  },
  {
    label: "Access reviews",
    kinds: ["access_review_initiated", "access_review_completed", "access_review_decided"].join(","),
  },
];

/**
 * ONE PAGE OF THE FEED, AND THE CURSOR TO THE NEXT.
 *
 * The page asked for 250 rows and rendered them all — ten screens on a
 * desktop — and then filtered severity in the browser, so "HIGH" showed only
 * the HIGH rows that happened to fall inside the newest 250. Both filters now
 * go to the server, the page is 25 rows, and the server says whether more
 * exist. Nothing is hidden: Next walks the whole feed.
 */
type TimelinePage = {
  events: TimelineEvent[];
  nextCursor: string | null;
  hasMore: boolean;
};

const PAGE_SIZE = 25;

export default function IdentityTimelinePage() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filterIdx, setFilterIdx] = useState(0);
  const [severityFilter, setSeverityFilter] = useState<"" | "INFO" | "WARNING" | "HIGH">("");
  /** Cursors that led to the current page, oldest first; page one is []. */
  const [cursors, setCursors] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const load = useCallback((cursor: string | null) => {
    if (!teamId) return;
    const filter = FILTERS[filterIdx];
    const qs = new URLSearchParams();
    qs.set("teamId", teamId);
    if (filter.kinds) qs.set("kinds", filter.kinds);
    if (severityFilter) qs.set("severity", severityFilter);
    qs.set("limit", String(PAGE_SIZE));
    if (cursor) qs.set("cursor", cursor);
    setEvents(null);
    apiFetch(`/v1/admin/identity/timeline?${qs.toString()}`, { method: "GET" })
      .then((r: Partial<TimelinePage> | null) => {
        setEvents(Array.isArray(r?.events) ? r.events : []);
        setNextCursor(typeof r?.nextCursor === "string" ? r.nextCursor : null);
        setHasMore(r?.hasMore === true);
        setError(null);
      })
      .catch((err: { message?: string }) => {
        setEvents([]);
        setError(toSafeUserError(err, { message: "Could not load timeline." }).message);
      });
  }, [teamId, filterIdx, severityFilter]);

  // A filter change is a new query, so it restarts at page one: a cursor
  // issued under the old filters names a position in a different list.
  useEffect(() => {
    setCursors([]);
    load(null);
  }, [load]);

  const currentCursor = cursors.length > 0 ? cursors[cursors.length - 1] : null;

  const goNext = () => {
    if (!nextCursor) return;
    setCursors((prev) => [...prev, nextCursor]);
    load(nextCursor);
  };

  const goPrevious = () => {
    if (cursors.length === 0) return;
    const remaining = cursors.slice(0, -1);
    setCursors(remaining);
    load(remaining.length > 0 ? remaining[remaining.length - 1] : null);
  };

  if (!teamId) {
    return (
      <PageShell header={expansionCopy.text(<PageHeader eyebrow={expansionCopy.text("Identity operations")} title={expansionCopy.text("Identity Audit")} />)}>
        <EmptyState variant="inline"
          framed
          title={expansionCopy.text("No workspace selected")}
          purpose="Switch to a workspace to view its identity-governance event timeline."
        />
      </PageShell>
    );
  }

  // Next/Previous over the SERVER's cursor, disabled truthfully: Previous has
  // nothing to pop on page one, Next nothing to follow when hasMore is false.
  const pager = (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span className="adm-help">{expansionCopy.text(`Page ${cursors.length + 1}`)}</span>
      <Button
        variant="secondary"
        size="sm"
        disabled={events === null || cursors.length === 0}
        disabledReason={cursors.length === 0 ? closureCopy.text("This is the first page.") : undefined}
        onClick={goPrevious}
        data-testid="admin-identity-timeline-previous"
      >{expansionCopy.text("Previous")}</Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={events === null || !hasMore || !nextCursor}
        disabledReason={events !== null && (!hasMore || !nextCursor) ? closureCopy.text("This is the last page.") : undefined}
        onClick={goNext}
        data-testid="admin-identity-timeline-next"
      >{expansionCopy.text("Next")}</Button>
    </div>
  );

  const columns: DataTableColumn<TimelineEvent>[] = [
    {
      key: "when",
      header: expansionCopy.text("When"),
      nowrap: true,
      render: (e) => (
        <span className="adm-help">{expansionCopy.text(formatCellDateTime(e.occurredAtUtc))}</span>
      ),
    },
    {
      key: "severity",
      header: expansionCopy.text("Severity"),
      render: (e) => (
        <Badge tone={SEVERITY_TONE[e.severity]}>{expansionCopy.text(identifierLabel(e.severity))}</Badge>
      ),
    },
    {
      key: "kind",
      header: expansionCopy.text("Event"),
      // PV-LANG-001 — the event reads as words; the stored identifier stays
      // beneath it as the detail an operator quotes to support. The separate
      // "Summary" column repeated the identifier title-cased and is gone.
      render: (e) => (
        <span style={{ display: "grid", gap: 1 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>{e.label}</span>
          <span
            style={{
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
              fontSize: 11,
              color: "var(--ink-muted)",
            }}
          >
            {expansionCopy.text(identifierLabel(e.kind))}
          </span>
        </span>
      ),
    },
    {
      key: "actor",
      header: expansionCopy.text("Actor"),
      /*
       * PHASE 5 §6 — THIS COLUMN DID NOT EXIST.
       *
       * `actorUserId` has been on the row type since this page was written and
       * nothing rendered it, so an identity timeline — the surface an operator
       * opens to answer "who changed our SSO" — showed what happened and never
       * who. The presenter is the same one the Admin Audit table uses, so the
       * two surfaces cannot describe the same actor two ways.
       *
       * PV-AUD-001 — the type used to be inferred here as
       * `actorUserId ? "HUMAN" : "SYSTEM"`, which turned "this event did not
       * record who acted" into "the system did it". The type is now the
       * server's answer from the event itself, and an unrecorded actor says so.
       */
      render: (e) => {
        const recorded = e.actor && e.actor.source !== "NOT_RECORDED" && e.actor.type;
        if (!e.actor || !recorded) {
          return (
            <span data-closure-ui={closureCopy.locale}
              style={{ fontSize: 12 }}
              title={expansionCopy.text("This event did not record who performed it.")}
            >{expansionCopy.text("Not recorded")}</span>
          );
        }
        const actor = presentActor({
          actorType: e.actor.type,
          userId: e.actor.userId,
          actorDisplay: e.actor.displayName,
          actorAuthority: e.actor.supportGrantId
            ? `Support grant …${e.actor.supportGrantId.slice(-6)}`
            : null,
        });
        return (
          <span data-closure-ui={closureCopy.locale} style={{ display: "grid", gap: 1, fontSize: 12 }}>
            <span>
              {actor.name}
            </span>
            {expansionCopy.text(actor.reference ? (
              <span style={{ fontSize: 11, opacity: 0.75 }}>{actor.reference}</span>
            ) : null)}
          </span>
        );
      },
    },
  ];

  return (
    <PageShell
      header={
        expansionCopy.text(<PageHeader
          eyebrow={expansionCopy.text("Identity operations")}
          title={expansionCopy.text("Identity Audit")}
          subtitle={closureCopy.text("Workspace-wide identity events: SSO logins, SCIM syncs, session revocations, suspicious sessions, temporary elevations, access reviews, and adaptive auth decisions. Sourced from the security audit log — operator-safe projections only.")}
          secondaryActions={
            <Button variant="secondary" onClick={() => load(currentCursor)}>{expansionCopy.text("Refresh")}</Button>
          }
        />)
      }
      >
      {expansionCopy.text(error ? <AdmInline state="error">{expansionCopy.text(error)}</AdmInline> : null)}

      <PageSection>
        <FilterBar
          filtered={filterIdx !== 0 || severityFilter !== ""}
          onReset={() => {
            setFilterIdx(0);
            setSeverityFilter("");
          }}
        >
          <FilterBar.Select
            label={expansionCopy.text("Event category")}
            value={String(filterIdx)}
            onChange={(v) => setFilterIdx(Number(v))}
            options={FILTERS.map((f, i) => ({
              value: String(i),
              label: f.label,
            }))}
          />
          <FilterBar.Select
            label={expansionCopy.text("Severity")}
            value={severityFilter}
            onChange={(v) =>
              setSeverityFilter(v as "" | "INFO" | "WARNING" | "HIGH")
            }
            options={[
              { value: "", label: filterOptionLabel("All severities", expansionCopy.locale) },
              { value: "INFO", label: filterOptionLabel("Info", expansionCopy.locale) },
              { value: "WARNING", label: filterOptionLabel("Warning", expansionCopy.locale) },
              { value: "HIGH", label: filterOptionLabel("High", expansionCopy.locale) },
            ]}
          />
        </FilterBar>
        <div style={{ marginTop: 12 }}>
          <DataTable
            columns={closureCopy.columns(columns)}
            rows={events ?? []}
            getRowId={(e) => e.id}
            loading={events === null}
            ariaLabel={expansionCopy.text("Identity event timeline")}
            emptyState={
              <EmptyState variant="inline"
                title={expansionCopy.text("No identity events")}
                purpose="No events match the selected category and severity. Adjust the filters or refresh."
              />
            }
          />
          {/* The server says whether another page exists; the count never claims a total it was not given. */}
          <ResultCount
            shown={events?.length ?? 0}
            hasMore={hasMore}
            noun="event"
            filtered={filterIdx !== 0 || severityFilter !== ""}
            loading={events === null}
            failed={error !== null}
            data-testid="admin-identity-timeline-count"
            action={pager}
          />
        </div>
      </PageSection>
    </PageShell>
  );
}
