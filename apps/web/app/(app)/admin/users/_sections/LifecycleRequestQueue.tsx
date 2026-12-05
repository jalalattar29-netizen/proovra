"use client";

/**
 * PLATFORM ADMIN — account closure / data-export queue (ADM-031, OA-06).
 *
 * `AccountClosureRequest` and `AccountDataExportRequest` are both real, both
 * driven by their own state machines, and both were invisible to Platform
 * Admin: an operator could not see who had asked for erasure or for their data,
 * which is a compliance-relevant blind spot rather than a convenience gap.
 *
 * READ-ONLY, deliberately. Each machine owns its own cooling-off window, blocker
 * preflight and cron execution. An admin button that wrote a status directly
 * would be the "direct DB state hacking from UI" this remediation forbids — and
 * it would be a second authority over a lifecycle that already has one.
 *
 * OA-06 — WHAT THIS PANEL USED TO GET WRONG
 * ---------------------------------------------------------------------------
 *   1. A failed load emptied the list, and the empty list said "Nobody has an
 *      outstanding … request. This is a real zero". A request that could not be
 *      read was reported as a request that does not exist — on the queue for
 *      erasure and data-access requests.
 *   2. It asked for the newest 100 rows of each kind and nothing else. The
 *      request that has waited longest is the one that matters, and it was the
 *      first one a newest-first cap hid.
 *
 * Now: the default view is the OUTSTANDING requests, OLDEST FIRST, with the
 * platform totals and pages; a failed load renders the failure and no count;
 * "nothing outstanding" is said only by a response that says so.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import {
  PageSection,
  FilterBar,
  DataTable,
  useToast,
  type DataTableColumn,
} from "../../../../../components/ui";
import { Badge, type BadgeTone } from "../../../../../components/ui/Badge";
import { Button } from "../../../../../components/ui/Button";
import { Card } from "../../../../../components/ui/Card";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { AdmReadFailure } from "../../../../../components/admin/AdminSurfaces";
import { apiFetch } from "../../../../../lib/api";
import { formatUserDateTime } from "../../../../../lib/date";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import {
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../../lib/admin/read-state";
import { useUrlFilterSync } from "../../../../../lib/use-url-filter-sync";
import { identifierLabel } from "@proovra/shared";

type Row = {
  kind: "CLOSURE" | "DATA_EXPORT";
  id: string;
  userId: string;
  userEmail: string | null;
  status: string;
  outstanding?: boolean;
  requestedAtUtc: string;
  completedAtUtc: string | null;
  failureCode: string | null;
  reason?: string | null;
  coolingOffEndsAtUtc?: string | null;
  blockers?: string | null;
  expiresAtUtc?: string | null;
  downloadCount?: number | null;
};

type KindTotals = { closure: number; dataExport: number; total: number };

type Response = {
  items?: Row[];
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  view?: string;
  order?: "oldest_first" | "newest_first";
  totals?: { outstanding: KindTotals; all: KindTotals };
  oldestOutstandingRequestedAtUtc?: string | null;
};

const PAGE_SIZE = 25;

const VIEWS = [
  { value: "outstanding", label: "Outstanding (oldest first)" },
  { value: "finished", label: "Finished (newest first)" },
  { value: "all", label: "All requests (newest first)" },
] as const;
type View = (typeof VIEWS)[number]["value"];

const KINDS = [
  { value: "ALL", label: "All requests" },
  { value: "CLOSURE", label: "Account closure" },
  { value: "DATA_EXPORT", label: "Data export" },
] as const;

const STATUS_TONE: Record<string, BadgeTone> = {
  REQUESTED: "pending",
  COOLING_OFF: "pending",
  SCHEDULED: "pending",
  PROCESSING: "info",
  BLOCKED: "risk",
  FAILED: "risk",
  COMPLETED: "verified",
  READY: "verified",
  CANCELLED: "neutral",
  EXPIRED: "neutral",
};

const FAILURE_COPY =
  "The account lifecycle requests could not be read. This is a not-connected state: it says nothing about whether anyone is waiting on a closure or a data export.";

function detailOf(r: Row): string | null {
  if (r.kind === "CLOSURE") {
    if (r.status === "BLOCKED" && r.blockers) return "Blocked — see blockers";
    if (r.coolingOffEndsAtUtc) return `Cooling off until ${formatUserDateTime(r.coolingOffEndsAtUtc)}`;
    return r.reason ?? null;
  }
  if (r.expiresAtUtc) {
    const n = r.downloadCount ?? 0;
    return `Expires ${formatUserDateTime(r.expiresAtUtc)} · ${n} download${n === 1 ? "" : "s"}`;
  }
  return null;
}

function parseView(raw: string | null): View {
  return raw === "finished" || raw === "all" ? raw : "outstanding";
}

function parsePage(raw: string | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export function LifecycleRequestQueue() {
  const { addToast } = useToast();
  const params = useSearchParams();
  // The queue's own view, kind and page live in the address beside the roster's
  // filters (prefixed so the two never collide): a reload, a shared link and
  // Back from a person all return to the same place in the queue.
  const [kind, setKind] = useState(() => {
    const raw = params?.get("lcKind");
    return raw === "CLOSURE" || raw === "DATA_EXPORT" ? raw : "ALL";
  });
  const [view, setView] = useState<View>(() => parseView(params?.get("lcView") ?? null));
  const [page, setPage] = useState(() => parsePage(params?.get("lcPage") ?? null));
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Response | null>(null);
  /**
   * OA-06 — a failure has its own state and its own render branch. It used to
   * share both with an empty response, whose copy asserts that nobody is
   * waiting.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);

  useUrlFilterSync("/admin/users", {
    lcKind: kind === "ALL" ? "" : kind,
    lcView: view === "outstanding" ? "" : view,
    lcPage: page > 1 ? page : "",
  });

  const load = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          kind,
          view,
          page: String(targetPage),
          pageSize: String(PAGE_SIZE),
        });
        const res = (await apiFetch(`/v1/admin/lifecycle-requests?${qs.toString()}`)) as Response;
        setData(res ?? null);
        setFailure(null);
      } catch (err) {
        const classified = classifyAdminReadFailure(err, FAILURE_COPY, toSafeUserError);
        addToast(classified.message, "error");
        // No rows and no totals survive a failed read: a count shown beside a
        // failure is a count nobody can vouch for.
        setData(null);
        setFailure(classified);
      } finally {
        setLoading(false);
      }
    },
    [addToast, kind, view],
  );

  // A new view or kind starts from its first page; the first render opens the
  // page the address names.
  // Keyed on the values, so an effect that runs twice for the same view loads
  // the same page twice rather than falling through to page one.
  const viewKey = `${kind}|${view}`;
  const loadedViewKey = useRef(viewKey);
  useEffect(() => {
    if (loadedViewKey.current === viewKey) {
      void load(page);
      return;
    }
    loadedViewKey.current = viewKey;
    setPage(1);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, view]);

  const goToPage = (target: number) => {
    setPage(target);
    void load(target);
  };

  const columns: DataTableColumn<Row>[] = [
    {
      key: "kind",
      header: "Request",
      render: (r) => (
        <Badge tone={r.kind === "CLOSURE" ? "risk" : "info"} subtle>
          {r.kind === "CLOSURE" ? "Account closure" : "Data export"}
        </Badge>
      ),
    },
    {
      key: "subject",
      header: "Person",
      render: (r) => (
        <Link href={`/admin/users/${encodeURIComponent(r.userId)}`}>
          {r.userEmail ?? "View person"}
        </Link>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (r) => (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Badge tone={STATUS_TONE[r.status] ?? "neutral"} dot>
            {identifierLabel(r.status)}
          </Badge>
          {r.failureCode ? (
            <Badge tone="risk" subtle>
              {r.failureCode}
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: "detail",
      header: "Detail",
      render: (r) => (
        <span style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>
          {detailOf(r) ?? "—"}
        </span>
      ),
    },
    {
      key: "requestedAtUtc",
      header: "Requested",
      nowrap: true,
      render: (r) => formatUserDateTime(r.requestedAtUtc),
    },
  ];

  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const totals = data?.totals ?? null;
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);
  // A count and a page position are facts about a response.
  const showFooter = !failure && data !== null;
  const nothingOutstanding = totals !== null && totals.outstanding.total === 0;

  return (
    <PageSection
      title="Account lifecycle requests"
      description="Closure and data-export requests across the platform. The requests still waiting are listed first, oldest first. Read-only — each request is driven by its own state machine with a cooling-off window and a blocker preflight, and this console never writes their status directly."
    >
      {/* The platform totals — only from a response that carried them. */}
      {totals ? (
        <p className="adm-help" data-testid="lifecycle-totals" style={{ marginTop: 0 }}>
          <strong>{totals.outstanding.total.toLocaleString("en-US")}</strong> outstanding (
          {totals.outstanding.closure.toLocaleString("en-US")} account closure ·{" "}
          {totals.outstanding.dataExport.toLocaleString("en-US")} data export) of{" "}
          {totals.all.total.toLocaleString("en-US")} requests ever made.
          {data?.oldestOutstandingRequestedAtUtc
            ? ` The longest-waiting one was requested ${formatUserDateTime(data.oldestOutstandingRequestedAtUtc)}.`
            : ""}
        </p>
      ) : null}

      <FilterBar
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load(page)}>
            Refresh
          </Button>
        }
      >
        <FilterBar.Select
          label="View"
          value={view}
          onChange={(v) => setView(parseView(v))}
          options={VIEWS.map((v) => ({ value: v.value, label: v.label }))}
        />
        <FilterBar.Select
          label="Request type"
          value={kind}
          onChange={setKind}
          options={KINDS.map((k) => ({ value: k.value, label: k.label }))}
        />
      </FilterBar>

      <Card>
        <DataTable<Row>
          ariaLabel="Account lifecycle requests"
          columns={columns}
          rows={rows}
          getRowId={(r) => `${r.kind}:${r.id}`}
          loading={loading}
          emptyState={
            failure ? (
              <AdmReadFailure failure={failure} onRetry={() => void load(page)} />
            ) : view === "outstanding" && kind === "ALL" && nothingOutstanding ? (
              <EmptyState
                variant="inline"
                title="No outstanding lifecycle requests"
                purpose="Nobody is waiting on an account closure or a data export right now. The platform read both request tables and counted none still outstanding."
              />
            ) : (
              <EmptyState
                variant="inline"
                title="No requests in this view"
                purpose="No lifecycle request matches the selected view and request type. Change the view or the request type above."
              />
            )
          }
        />

        {showFooter ? (
          <div
            data-testid="lifecycle-footer"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              fontSize: 13,
              color: "var(--ink-secondary)",
              marginTop: 16,
            }}
          >
            <span data-testid="lifecycle-result-count">
              {total === 0
                ? "No requests in this view"
                : `Showing ${rangeStart}–${rangeEnd} of ${total.toLocaleString("en-US")} request${total === 1 ? "" : "s"} · ${
                    data?.order === "newest_first" ? "newest first" : "oldest first"
                  }`}
            </span>
            {totalPages > 1 ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => goToPage(page - 1)}
                  disabled={loading || page <= 1}
                  disabledReason={page <= 1 ? "This is the first page." : undefined}
                >
                  Previous
                </Button>
                <span style={{ minWidth: 90, textAlign: "center" }}>
                  Page {page} of {totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => goToPage(page + 1)}
                  disabled={loading || page >= totalPages}
                  disabledReason={page >= totalPages ? "This is the last page." : undefined}
                >
                  Next
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>
    </PageSection>
  );
}
