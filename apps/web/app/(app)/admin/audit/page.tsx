"use client";

import { identifierLabel } from "@proovra/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { PageShell, PageHeader, PageSection, FilterBar } from "../../../../components/ui";
import {
  adminAuditExportSummary,
  downloadAdminAuditExport,
  readAdminAuditExportHeaders,
} from "../../../../lib/admin/audit-export";
import { Card } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import type { BadgeTone } from "../../../../components/ui/Badge";
import { DataTable, type DataTableColumn } from "../../../../components/ui/DataTable";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { useSearchParams } from "next/navigation";
import { useUrlFilterSync } from "../../../../lib/use-url-filter-sync";
import { apiFetch } from "../../../../lib/api";
import { useToast } from "../../../../components/ui";
import { severityTone } from "../../../../components/ui/StatusBadge";
import { notifyApiError } from "../../../../lib/feedback/notify";
import { useTenantGuard } from "../../../../lib/platform-context";
import { formatUtcAuditDateTime } from "../../../../lib/date";
import {
  presentAction,
  presentActor,
  presentOutcome,
  presentTarget,
  presentTransition,
  presentMetadata,
} from "../../../../lib/audit/auditPresentation";

/**
 * ONE PAGE OF THE LOG, AND THE CURSOR TO THE NEXT.
 *
 * The list read has accepted `cursor=` since it was written and this page
 * never sent one: it showed the newest 25 rows as full cards and offered no
 * way past them. Every row is still reachable — through Next/Previous over
 * the server's own cursor, not through a longer first page.
 */
type AuditPage = {
  items: AuditRow[];
  nextCursor: string | null;
  hasMore: boolean;
  /** OA-42 — view / list / search records the default view leaves out (first page). */
  hiddenReadCount?: number | null;
};

/**
 * OA-42 — the platform action families the API can narrow to (its
 * `actionPrefix` values), with what an operator calls them.
 */
const ACTION_FAMILIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "All actions" },
  { value: "admin.", label: "Console actions (admin.*)" },
  { value: "identity.support_access.", label: "Support access" },
  { value: "identity.break_glass.", label: "Emergency access" },
  { value: "ENTERPRISE_", label: "Customer provisioning" },
  { value: "mfa.platform_recovery.", label: "Second-factor recovery" },
  { value: "operations.queue_job.", label: "Queue actions" },
  { value: "operations.signer.", label: "Signer actions" },
  { value: "operations.media_intelligence_job.", label: "Media-intelligence jobs" },
];

const PAGE_SIZE = 25;

type AuditRow = {
  id: string;
  userId: string | null;
  isPublic: boolean;
  action: string;
  category?: string | null;
  severity?: string | null;
  source?: string | null;
  outcome?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  requestId?: string | null;
  // PHASE 5 — the identity and transition contract, as the API now returns it.
  actorType?: string | null;
  actorDisplay?: string | null;
  actorAuthority?: string | null;
  targetDisplay?: string | null;
  previousState?: string | null;
  requestedState?: string | null;
  resultingState?: string | null;
  reasonCode?: string | null;
  organizationId?: string | null;
  workspaceId?: string | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
  anchoredAt: string | null;
};

type VerifyState =
  | { valid: true; partial?: boolean; verifiedCount?: number }
  | { valid: false; brokenAt: string }
  | null;

const BORDER_DEFAULT = "var(--border-default)";

function formatTimestamp(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return formatUtcAuditDateTime(value);
}

/*
 * PHASE 7 §B3 — `severityTone` is now the one in `components/ui/StatusBadge`,
 * imported below. See the note on /admin/alerts for the three copies this
 * replaces.
 */

/**
 * PHASE 5 §10 — outcome tone comes from the canonical presenter now.
 *
 * The previous local version ended `return "verified"`, so every value it did
 * not recognise — including the empty string of a row with no outcome at all —
 * was painted as a success. `presentOutcome` distinguishes "not recorded" from
 * every real outcome, and this only translates its tone to the Badge palette.
 */
function badgeToneForOutcome(tone: string): BadgeTone {
  if (tone === "danger") return "risk";
  if (tone === "warning") return "pending";
  if (tone === "success") return "verified";
  return "info";
}

function dash(value: string | null | undefined): string {
  return value && value.trim() ? value : "—";
}

/**
 * THE LONG TAIL OF ONE ROW, shown only when asked for.
 *
 * Every entry used to be a card printing all of this — identifiers, flags and
 * the raw metadata preview — whether or not anyone wanted it, which is how
 * the log came to be nine screens tall. The row now carries what an operator
 * scans by; this carries what they investigate with.
 */
function AuditEntryDetails({ entry }: { entry: AuditRow }) {
  const actor = presentActor(entry);
  const target = presentTarget(entry);
  const transition = presentTransition(entry);
  const meta = presentMetadata(entry.metadata);
  const facts: Array<[string, string]> = [
    /* Not "Automated service · Automated service". `presentActor` returns a
       name and a kind, and for a non-human actor they are the same words. */
    [
      "Actor",
      actor.kind && actor.kind !== actor.name
        ? `${actor.name} · ${actor.kind}`
        : actor.name,
    ],
    ["Acting as", dash(entry.actorAuthority)],
    ["Actor reference", dash(actor.reference)],
    ["Target", `${target.name}${target.reference ? ` · ${target.reference}` : ""}`],
    ["Scope", target.scope],
    ["State", transition ? transition.text : "—"],
    ["Reason", dash(entry.reasonCode)],
    ["Request ID", dash(entry.requestId)],
    ["Resource", `${dash(entry.resourceType)} · ${dash(entry.resourceId)}`],
    ["Source", dash(entry.source)],
    ["Category", dash(entry.category)],
    // The API masks this on the way out — a legacy row that stored a full
    // address is reduced before it is serialized, not here.
    ["Client address", dash(entry.ipAddress)],
    ["Public / system", entry.isPublic ? "yes" : "no"],
    ["Anchored", entry.anchoredAt ? formatTimestamp(entry.anchoredAt) : "not anchored"],
  ];
  return (
    <div data-admin-audit-details={entry.id} style={{ display: "grid", gap: 12, minWidth: 0 }}>
      <dl
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
          gap: "8px 16px",
          margin: 0,
          fontSize: 12.5,
          color: "var(--ink-secondary)",
        }}
      >
        {facts.map(([label, value]) => (
          <div key={label} style={{ minWidth: 0 }}>
            <dt style={{ fontSize: 11, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
              {label}
            </dt>
            <dd style={{ margin: "2px 0 0", color: "var(--ink-primary)", overflowWrap: "anywhere" }}>{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <div style={{ fontSize: 11, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
          Metadata
        </div>
        {/*
          PHASE 5 §12 — this was `JSON.stringify(entry.metadata)`.

          The writer strips known secrets, so it was not a live leak; it was a
          standing invitation to become one. Metadata is free-form and written
          from 232 call sites, and the next caller to put a provider payload,
          a stack trace or an internal path in it would have had that reach the
          screen with nobody deciding it should. An allowlist inverts the
          default: a new key is invisible until someone names it.

          What is withheld is COUNTED rather than hidden, so an operator can
          see that the row carries more and ask for it deliberately.
        */}
        {meta.entries.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--ink-muted)", marginTop: 4 }}>
            No recognised context fields on this record.
          </div>
        ) : (
          <dl
            data-admin-audit-metadata={entry.id}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              gap: "8px 16px",
              margin: "4px 0 0",
              fontSize: 12.5,
              background: "var(--surface-card)",
              border: `1px solid ${BORDER_DEFAULT}`,
              borderRadius: 10,
              padding: 12,
            }}
          >
            {meta.entries.map(([label, value]) => (
              <div key={label} style={{ minWidth: 0 }}>
                <dt style={{ fontSize: 11, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  {label}
                </dt>
                <dd style={{ margin: "2px 0 0", color: "var(--ink-primary)", overflowWrap: "anywhere" }}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {meta.withheldCount > 0 ? (
          <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 6 }}>
            {meta.withheldCount} further field
            {meta.withheldCount === 1 ? " is" : "s are"} recorded on this event and not shown here.
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A TILE THAT CANNOT SHOW A NUMBER IT DOES NOT HAVE.
 *
 * These four tiles were derived from `items`, which initialises to `[]` and
 * is never reset on failure. So a total backend outage rendered
 * "AUDIT ENTRIES 0 · ANCHORED ROWS 0 · FAILURES 0 · HIGH SEVERITY 0" — four
 * confident zeros, in the tamper-evidence surface, while a red connection
 * toast sat on the same screen. Zero failures and "I could not ask" are the
 * distinction an operator most needs during an incident, and this page
 * already knew the difference: `loadFailed` existed and was passed to exactly
 * one `ResultCount`.
 *
 * They are also PARTIAL even on success: they count the rows currently loaded
 * (≤100), not the population. "Rollup of the rows currently loaded" was in the
 * subtitle; it is now in the tile, where the number is.
 */
function SummaryCard({
  label,
  value,
  note,
  tone,
  state = "MEASURED",
}: {
  label: string;
  value: number;
  note: string;
  tone: BadgeTone;
  state?: "MEASURED" | "UNAVAILABLE" | "PARTIAL";
}) {
  return (
    <Card padding="comfortable" style={{ minWidth: 0 }}>
      <div
        style={{
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: "var(--ink-muted)",
        }}
      >
        {label}
      </div>
      <div
        style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10 }}
        data-metric-state={state}
      >
        <span
          style={{
            fontSize: state === "UNAVAILABLE" ? 17 : 30,
            fontWeight: 750,
            letterSpacing: "-0.02em",
            color: state === "UNAVAILABLE" ? "var(--ink-muted)" : "var(--ink-primary)",
          }}
        >
          {state === "UNAVAILABLE" ? "Unavailable" : value}
        </span>
        {/* A tile with no number has nothing to be verified or at risk about. */}
        <Badge tone={state === "UNAVAILABLE" ? "neutral" : tone} dot>
          {label}
        </Badge>
      </div>
      <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--ink-secondary)", lineHeight: 1.6 }}>
        {state === "UNAVAILABLE"
          ? "The audit log could not be read, so this is not a zero. Reload to try the read again."
          : note}
      </div>
    </Card>
  );
}

export default function AdminAuditPage() {
  const { addToast } = useToast();
  const [items, setItems] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [exporting, setExporting] = useState(false);
  // PHASE 12 — context-generation guard: an export that resolves after the
  // operator switched context must not produce a file from the old context.
  const { stamp, isStale } = useTenantGuard();
  const [verify, setVerify] = useState<VerifyState>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [categoryFilter, setCategoryFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("");
  /**
   * OA-42 — WHOSE EVENTS. The chain also records tenant-sourced and ordinary
   * account events (a customer's own billing views, sign-ins), and they were
   * interleaved here with what administrators did. "Admin activity" now opens
   * on platform administrative events; every other source is one explicit
   * choice away, and the choice is sent to the list AND the export.
   */
  const urlParams = useSearchParams();
  const [scopeFilter, setScopeFilter] = useState<"platform_admin" | "all">(
    urlParams.get("events") === "all" ? "all" : "platform_admin",
  );
  /*
   * OA-42 — CHANGES AND DECISIONS FIRST. Most audit records are reads: an
   * administrator opening a list writes one. With them in the default view
   * the actions an owner is looking for sat many pages down. The page opens
   * on changes and decisions; "Include views and searches" brings the reads
   * back; the choice is the server's filter (so paging and the export follow
   * it) and is kept in the address. Independent of the Events scope above.
   */
  const [includeReads, setIncludeReads] = useState(urlParams.get("views") === "1");
  const [actionFamily, setActionFamily] = useState(() => {
    const family = urlParams.get("family") ?? "";
    return ACTION_FAMILIES.some((f) => f.value === family) ? family : "";
  });
  const [hiddenReadCount, setHiddenReadCount] = useState<number | null>(null);
  useUrlFilterSync("/admin/audit", {
    events: scopeFilter === "all" ? "all" : null,
    views: includeReads ? "1" : null,
    family: actionFamily || null,
  });
  /**
   * The cursors that led to the current page, oldest first. Page one is the
   * empty stack; Previous pops it. The server issues the cursors, the page
   * only remembers the route it took.
   */
  const [cursors, setCursors] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const toggleExpanded = (id: string) => {
    setExpandedRows((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const isExpanded = (id: string) => Boolean(expandedRows[id]);

  const loadAudit = useCallback(async (cursor: string | null) => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set("limit", String(PAGE_SIZE));
      if (cursor) params.set("cursor", cursor);
      if (categoryFilter.trim()) params.set("category", categoryFilter.trim());
      if (severityFilter !== "all") params.set("severity", severityFilter);
      if (sourceFilter.trim()) params.set("source", sourceFilter.trim());
      params.set("scope", scopeFilter);
      params.set("activity", includeReads ? "all" : "changes");
      if (actionFamily) params.set("actionPrefix", actionFamily);
      const data = (await apiFetch(`/v1/admin/audit-log?${params.toString()}`)) as
        | Partial<AuditPage>
        | null;
      setItems(Array.isArray(data?.items) ? data.items : []);
      setNextCursor(typeof data?.nextCursor === "string" ? data.nextCursor : null);
      setHasMore(data?.hasMore === true);
      // Stated on the first page only; a later page keeps what the first said.
      if (!cursor) setHiddenReadCount(typeof data?.hiddenReadCount === "number" ? data.hiddenReadCount : null);
      setExpandedRows({});
      setLoadFailed(false);
    } catch (err) {
      setLoadFailed(true);
      notifyApiError(addToast, err, { message: "We couldn't load the admin audit log." });
    } finally {
      setLoading(false);
    }
  }, [addToast, categoryFilter, severityFilter, sourceFilter, scopeFilter, includeReads, actionFamily]);

  const currentCursor = cursors.length > 0 ? cursors[cursors.length - 1] : null;

  const goNext = useCallback(() => {
    if (!nextCursor) return;
    setCursors((prev) => [...prev, nextCursor]);
    void loadAudit(nextCursor);
  }, [nextCursor, loadAudit]);

  const goPrevious = useCallback(() => {
    if (cursors.length === 0) return;
    const remaining = cursors.slice(0, -1);
    setCursors(remaining);
    void loadAudit(remaining.length > 0 ? remaining[remaining.length - 1] : null);
  }, [cursors, loadAudit]);

  /**
   * PHASE 12 — Admin audit export.
   *
   * Uses the ONE canonical export authority (`GET /v1/admin/audit-log/export`),
   * which applies the platform-admin gate and the row projection server-side and
   * returns CSV. Nothing is filtered or shaped in the browser.
   *
   * FILTER FIDELITY: the export sends the SAME filter set as the list read
   * above — category, severity and source. `source` is now honoured
   * database-side by the canonical `listAdminAuditLogs` query (PHASE 12 BATCH
   * A1); before that fix the backend silently ignored it, so the table and the
   * exported file could disagree. Both paths build their filters from the same
   * page state and hit the same authority, so they cannot diverge.
   */
  const exportAudit = useCallback(async () => {
    const captured = stamp();
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (categoryFilter.trim()) params.set("category", categoryFilter.trim());
      if (severityFilter !== "all") params.set("severity", severityFilter);
      if (sourceFilter.trim()) params.set("source", sourceFilter.trim());
      params.set("scope", scopeFilter);
      // The export is the list: the same activity and family as the view.
      params.set("activity", includeReads ? "all" : "changes");
      if (actionFamily) params.set("actionPrefix", actionFamily);
      /*
       * OA-15 — the export is the FILTERED LOG. The server returns it in
       * bounded parts and says, in headers, how many rows each holds and
       * whether more follow; this follows them to the end. It is read as TEXT:
       * the response is text/csv, and reading it as JSON dropped the body, so
       * the saved file was empty while the toast said "exported".
       */
      const result = await downloadAdminAuditExport(async (cursor) => {
        const query = new URLSearchParams(params);
        if (cursor) query.set("cursor", cursor);
        let stated = { rows: null as number | null, truncated: false, nextCursor: null as string | null };
        const text = await apiFetch(
          `/v1/admin/audit-log/export?${query.toString()}`,
          { method: "GET" },
          {
            rawText: true,
            onResponseHeaders: (headers) => {
              stated = readAdminAuditExportHeaders(headers);
            },
          },
        );
        return { body: typeof text === "string" ? text : "", ...stated };
      });
      // A context switch mid-export must not hand the operator a file built
      // from the previous context.
      if (isStale(captured)) return;
      const body = result.csv;
      const stampText = new Date().toISOString().replace(/[:.]/g, "-");
      const blob = new Blob([body], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `admin-audit-log-${stampText}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      // What the file holds, as the server stated it — including when rows
      // were left out.
      const summary = adminAuditExportSummary(result);
      addToast(summary.message, summary.tone);
    } catch (err) {
      // A denial must produce NO file at all — the download only runs past a
      // successful response.
      notifyApiError(addToast, err, {
        message: "We couldn't export the admin audit log.",
      });
    } finally {
      setExporting(false);
    }
  }, [addToast, categoryFilter, severityFilter, sourceFilter, scopeFilter, includeReads, actionFamily, stamp, isStale]);

  const verifyChain = useCallback(async () => {
    try {
      setVerifying(true);
      const data = await apiFetch("/v1/admin/audit-log/verify?limit=1000");
      setVerify(data ?? null);
      addToast("Audit chain verification completed", "success");
    } catch (err) {
      notifyApiError(addToast, err, { message: "We couldn't verify the audit chain." });
    } finally {
      setVerifying(false);
    }
  }, [addToast]);

  // A filter change is a NEW query, so it starts from page one: a cursor
  // issued under the old filters describes a position in a different list.
  useEffect(() => {
    setCursors([]);
    void loadAudit(null);
  }, [loadAudit]);

  useEffect(() => {
    void verifyChain();
  }, [verifyChain]);

  const summary = useMemo(() => {
    let publicCount = 0;
    let anchoredCount = 0;
    let failureCount = 0;
    let highSeverityCount = 0;

    for (const item of items) {
      if (item.isPublic) publicCount += 1;
      if (item.anchoredAt) anchoredCount += 1;

      const outcome = (item.outcome ?? "").toLowerCase();
      const severity = (item.severity ?? "").toLowerCase();

      if (outcome === "failed" || outcome === "error" || outcome === "denied") {
        failureCount += 1;
      }

      if (severity === "high" || severity === "critical") {
        highSeverityCount += 1;
      }
    }

    return {
      total: items.length,
      publicCount,
      anchoredCount,
      failureCount,
      highSeverityCount,
    };
  }, [items]);

  const filtered =
    categoryFilter.trim() !== "" || severityFilter !== "all" || sourceFilter.trim() !== "" || actionFamily !== "";

  const columns = useMemo<DataTableColumn<AuditRow>[]>(
    () => [
      {
        key: "createdAt",
        header: "When",
        nowrap: true,
        render: (entry) => (
          <span style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>{formatTimestamp(entry.createdAt)}</span>
        ),
      },
      {
        key: "action",
        header: "Action",
        render: (entry) => (
          <div style={{ minWidth: 0 }}>
            {/*
              PHASE 5 §10 — operator language first, canonical code second.
              The raw code is not hidden: it is what an engineer greps for and
              what the API filter accepts, so it stays on the row rather than
              being replaced by a friendlier name that means something subtly
              different.
            */}
            <div style={{ fontWeight: 620, overflowWrap: "anywhere" }}>
              {presentAction(entry.action)}
            </div>
            <div
              style={{
                fontSize: 11,
                color: "var(--ink-muted)",
                fontFamily: "var(--font-mono)",
                overflowWrap: "anywhere",
              }}
            >
              {entry.action}
            </div>
            <div style={{ fontSize: 12, color: "var(--ink-muted)", overflowWrap: "anywhere" }}>
              {dash(entry.category)}
              {entry.source ? ` · ${entry.source}` : ""}
            </div>
          </div>
        ),
      },
      {
        key: "severity",
        header: "Severity",
        render: (entry) => <Badge tone={severityTone(entry.severity)}>{identifierLabel(entry.severity ?? "info")}</Badge>,
      },
      {
        key: "outcome",
        header: "Outcome",
        // PHASE 5 §10 — this rendered `entry.outcome ?? "success"`, so a row
        // that recorded NO outcome was shown as having succeeded. Absence is
        // now said as absence.
        render: (entry) => {
          const o = presentOutcome(entry.outcome);
          return <Badge tone={badgeToneForOutcome(o.tone)}>{o.label}</Badge>;
        },
      },
      {
        key: "actor",
        header: "Actor",
        // PHASE 5 §10 — this printed a bare UUID, or the literal string
        // "public/system" for everything without one. Three lines now: who,
        // what kind of thing they were, and a short stable reference.
        render: (entry) => {
          const actor = presentActor(entry);
          return (
            <span style={{ display: "grid", gap: 1, fontSize: 12.5 }}>
              <span
                style={{
                  color: actor.unknown ? "var(--ink-muted)" : "var(--ink-primary)",
                  fontStyle: actor.unknown ? "italic" : "normal",
                }}
              >
                {actor.name}
              </span>
              {actor.kind && actor.kind !== actor.name ? (
                <span style={{ color: "var(--ink-secondary)", fontSize: 11.5 }}>
                  {identifierLabel(actor.kind)}
                </span>
              ) : null}
              {actor.reference ? (
                /* The full id on the hover. Six characters of tail tell two
                   rows apart and cannot answer "which user is this?", and
                   before this the whole value existed nowhere on the page —
                   so an operator correlating an audit row against a person
                   had nothing to correlate with. */
                <span
                  style={{ color: "var(--ink-muted)", fontSize: 11 }}
                  title={actor.referenceFull ?? undefined}
                >
                  {actor.reference}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        key: "target",
        header: "Target",
        render: (entry) => {
          const target = presentTarget(entry);
          const transition = presentTransition(entry);
          return (
            <span style={{ display: "grid", gap: 1, fontSize: 12.5 }}>
              <span
                style={{ color: "var(--ink-primary)" }}
                title={target.referenceFull ?? undefined}
              >
                {target.name}
              </span>
              <span
                style={{ color: "var(--ink-secondary)", fontSize: 11.5 }}
                title={target.scopeFull ?? undefined}
              >
                {identifierLabel(target.scope)}
              </span>
              {transition ? (
                <span style={{ color: "var(--ink-muted)", fontSize: 11 }}>{transition.text}</span>
              ) : null}
            </span>
          );
        },
      },
    ],
    [],
  );

  // Next/Previous over the SERVER's cursor. Disabled truthfully: Previous has
  // nothing to pop on page one, Next has nothing to follow when the server
  // said there is no more.
  const pager = (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>{`Page ${cursors.length + 1}`}</span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={loading || cursors.length === 0}
        disabledReason={cursors.length === 0 ? "This is the first page." : undefined}
        onClick={goPrevious}
        data-testid="admin-audit-previous"
      >
        Previous
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={loading || !hasMore || !nextCursor}
        disabledReason={!loading && (!hasMore || !nextCursor) ? "This is the last page." : undefined}
        onClick={goNext}
        data-testid="admin-audit-next"
      >
        Next
      </Button>
    </div>
  );

  return (
    <PageShell
      width="full"
      header={
        <PageHeader
          eyebrow="Platform admin"
          title="Audit Integrity"
          subtitle="Tamper-evident, hash-chained record of privileged admin actions with on-demand chain-integrity verification."
          secondaryActions={
            <Button variant="secondary" onClick={() => void loadAudit(currentCursor)}>
              Refresh
            </Button>
          }
          primaryAction={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button
                variant="secondary"
                data-admin-audit-export
                disabled={exporting}
                loading={exporting}
                onClick={() => void exportAudit()}
              >
                {exporting ? "Exporting…" : "Export CSV"}
              </Button>
              <Button variant="primary" onClick={() => void verifyChain()}>
                {verifying ? "Verifying..." : "Verify Chain"}
              </Button>
            </div>
          }
        />
      }
      >

      {/* A <p>, not a <div>: this is one running sentence, and the element
          says so — a reader in a screen reader hears a paragraph, and the
          "Global timeline" link is a link IN PROSE (read, not tapped at),
          which is exactly the WCAG 2.5.8 inline exemption. */}
      <p
        style={{
          margin: 0,
          fontSize: 13,
          color: "var(--ink-secondary)",
          lineHeight: 1.6,
        }}
      >
        This is the <strong style={{ color: "var(--ink-primary)" }}>tamper-evident admin audit log</strong> — a
        hash-chained record of privileged actions with chain-integrity verification. For the
        broader platform event feed (security events, incidents, org lifecycle, billing/team
        events), see the{" "}
        <Link
          href="/admin/timeline"
          style={{ color: "var(--accent-500)", fontWeight: 700, textDecoration: "underline" }}
        >
          Global timeline
        </Link>
        . The timeline is a broader, non-tamper-evident operational feed; this page is the
        authoritative, verifiable admin audit trail.
      </p>
      {/* PRA-D-08 — the owner looked here for a customer's sign-in. This list
          is ADMINISTRATOR actions by design; say where sign-ins are instead. */}
      <p
        style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ink-secondary)", lineHeight: 1.6 }}
        data-testid="admin-audit-sign-ins-pointer"
      >
        <strong style={{ color: "var(--ink-primary)" }}>Customer sign-ins are not listed here</strong>: this
        log records what administrators did. To see who signed in, open{" "}
        <Link
          href="/admin/timeline?source=sign_in"
          style={{ color: "var(--accent-500)", fontWeight: 700, textDecoration: "underline" }}
        >
          Sign-ins on the Global timeline
        </Link>{" "}
        for every account, or a person&apos;s page under People for that account&apos;s sign-ins and sessions.
      </p>

      <PageSection
        title="Audit summary"
        description="Rollup of the audit rows currently loaded in this view."
      >
        <div
          style={{
            display: "grid",
            gap: 16,
            gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
          }}
        >
          <SummaryCard
            label="Audit Entries"
            value={summary.total}
            note="Recent administrative actions currently visible in this log view."
            tone="info"
            state={loadFailed ? "UNAVAILABLE" : "PARTIAL"}
          />
          <SummaryCard
            label="Anchored Rows"
            value={summary.anchoredCount}
            note="Entries that include an anchor timestamp in the current result set."
            tone="verified"
            state={loadFailed ? "UNAVAILABLE" : "PARTIAL"}
          />
          <SummaryCard
            label="Failures"
            value={summary.failureCount}
            note="Requests marked with failed, denied, or error outcomes."
            tone="risk"
            state={loadFailed ? "UNAVAILABLE" : "PARTIAL"}
          />
          <SummaryCard
            label="High Severity"
            value={summary.highSeverityCount}
            note="Actions classified as high or critical severity."
            tone="risk"
            state={loadFailed ? "UNAVAILABLE" : "PARTIAL"}
          />
        </div>
        {/*
          The coverage belongs to the section, not to each tile: all four are
          counted over the same loaded rows. Stated once, and citing the
          server's own `hasMore` so the reader is told whether this window is
          the whole log or the start of it.
        */}
        <p
          data-audit-coverage
          style={{ marginTop: 12, fontSize: 13, color: "var(--silver-ink)" }}
        >
          {loadFailed
            ? "These rollups could not be counted — the audit log did not load, so no figure above is a measurement."
            : hasMore
              ? `Counted over the ${items.length} row(s) loaded in this view. The server holds more entries beyond this window, so these are not totals for the whole log.`
              : `Counted over the ${items.length} row(s) loaded in this view, which is the full result set for the current filters.`}
        </p>
      </PageSection>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 16,
        }}
      >
        <Card padding="comfortable" style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--ink-primary)", letterSpacing: "-0.01em" }}>
            Chain Status
          </div>
          <div style={{ marginTop: 8, color: "var(--ink-secondary)", lineHeight: 1.6, fontSize: 13.5 }}>
            Verify whether the administrative audit chain is still intact and whether the
            currently checked segment passed validation.
          </div>

          <div style={{ display: "grid", gap: 14, marginTop: 18 }}>
            {verify === null ? (
              <div
                style={{
                  border: `1px solid ${BORDER_DEFAULT}`,
                  background: "var(--surface-muted)",
                  borderRadius: 14,
                  padding: 16,
                  minWidth: 0,
                }}
              >
                <div style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-secondary)", overflowWrap: "anywhere" }}>
                  Verification unavailable
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 6, lineHeight: 1.6, overflowWrap: "anywhere" }}>
                  Chain status could not be determined yet. Refresh or re-run verification to
                  fetch the latest integrity result.
                </div>
              </div>
            ) : verify.valid ? (
              <div
                style={{
                  border: `1px solid ${BORDER_DEFAULT}`,
                  background: "var(--surface-muted)",
                  borderRadius: 14,
                  padding: 16,
                  minWidth: 0,
                }}
              >
                {/*
                  THE HEADLINE MAY NOT OUTRUN THE VERIFICATION.
                  The page always requests `?limit=1000`, so `partial: true` is
                  the NORMAL response — and it rendered as a green
                  "Audit chain verified · Verified" with the word "Tail" in
                  smaller type below. On a tamper-evidence surface the headline
                  is the claim; a tail check is not a chain check, and it does
                  not get the verified tone.
                */}
                <div
                  style={{ display: "flex", alignItems: "center", gap: 10 }}
                  data-metric-state={verify.partial ? "PARTIAL" : "MEASURED"}
                >
                  <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-primary)", overflowWrap: "anywhere" }}>
                    {verify.partial
                      ? "Audit chain tail verified"
                      : "Audit chain verified"}
                  </span>
                  <Badge tone={verify.partial ? "neutral" : "verified"} dot>
                    {verify.partial ? "Partial" : "Verified"}
                  </Badge>
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-secondary)", marginTop: 6, lineHeight: 1.6, overflowWrap: "anywhere" }}>
                  {verify.partial
                    ? "Only the most recent rows were checked — earlier rows in the chain were not. This is recorded as a partial check: it does not establish the integrity of the whole chain and does not clear the audit-chain alert, which follows the scheduled full verification."
                    : "Full verification across the whole chain."}
                  {typeof verify.verifiedCount === "number"
                    ? ` ${verify.verifiedCount} row(s) checked.`
                    : ""}
                </div>
              </div>
            ) : (
              <div
                style={{
                  border: `1px solid ${BORDER_DEFAULT}`,
                  background: "var(--surface-muted)",
                  borderRadius: 14,
                  padding: 16,
                  minWidth: 0,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-primary)", overflowWrap: "anywhere" }}>
                    Integrity issue detected
                  </span>
                  <Badge tone="risk" dot>
                    Broken
                  </Badge>
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-secondary)", marginTop: 6, lineHeight: 1.6, overflowWrap: "anywhere" }}>
                  brokenAt: {verify.brokenAt}
                </div>
              </div>
            )}

            <div
              style={{
                border: `1px solid ${BORDER_DEFAULT}`,
                background: "var(--surface-muted)",
                borderRadius: 14,
                padding: 16,
                minWidth: 0,
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  color: "var(--ink-muted)",
                }}
              >
                Current Snapshot
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 12,
                  marginTop: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Loaded rows</div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 20,
                      fontWeight: 750,
                      color: "var(--ink-primary)",
                      letterSpacing: "-0.02em",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {summary.total}
                  </div>
                </div>

                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Public/system</div>
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: 20,
                      fontWeight: 750,
                      color: "var(--ink-primary)",
                      letterSpacing: "-0.02em",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {summary.publicCount}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Card>

        <Card padding="comfortable" style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--ink-primary)", letterSpacing: "-0.01em" }}>
            Audit Overview
          </div>
          <div style={{ marginTop: 8, color: "var(--ink-secondary)", lineHeight: 1.6, fontSize: 13.5 }}>
            Use this page to inspect administrative actions, review metadata, and quickly
            identify elevated severity or failed outcomes.
          </div>

          <div style={{ display: "grid", gap: 12, marginTop: 18 }}>
            <div
              style={{
                border: `1px solid ${BORDER_DEFAULT}`,
                background: "var(--surface-muted)",
                borderRadius: 14,
                padding: 16,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink-primary)" }}>
                What you can check here
              </div>
              <div
                style={{
                  display: "grid",
                  gap: 8,
                  marginTop: 12,
                  fontSize: 13,
                  color: "var(--ink-secondary)",
                  lineHeight: 1.7,
                }}
              >
                <div>• action names and categories</div>
                <div>• outcome and severity markers</div>
                <div>• linked request, resource, and user identifiers</div>
                <div>• raw metadata for deeper investigation</div>
              </div>
            </div>

            <div
              style={{
                border: `1px solid ${BORDER_DEFAULT}`,
                background: "var(--surface-muted)",
                borderRadius: 14,
                padding: 16,
              }}
            >
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Badge tone={severityTone("low")}>Low / Info</Badge>
                <Badge tone={severityTone("medium")}>Medium</Badge>
                <Badge tone={severityTone("high")}>High</Badge>
              </div>
              {/*
                The legend showed Success / Warning / Failed — two of which are
                not outcomes this system records. It now teaches the actual
                vocabulary, including the three that separate an accepted
                request from work that finished.
              */}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                {["success", "completed", "queued", "denied", "error", "no_op"].map((value) => {
                  const o = presentOutcome(value);
                  return (
                    <Badge key={value} tone={badgeToneForOutcome(o.tone)}>
                      {o.label}
                    </Badge>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>
      </div>

      <PageSection
        title="Recent Admin Actions"
        description={
          scopeFilter === "platform_admin"
            ? "Platform administrative events — what administrators and platform operations did — newest first, in pages of 25. Choose All event sources to include customer and system events. The export follows the same choice."
            : "Every event source, including customer accounts and system jobs, newest first, in pages of 25. The export follows the same choice."
        }
      >
        <FilterBar
          style={{ marginBottom: 16 }}
          filtered={
            categoryFilter !== "" ||
            severityFilter !== "all" ||
            sourceFilter !== "" ||
            actionFamily !== ""
          }
          onReset={() => {
            setCategoryFilter("");
            setSeverityFilter("all");
            setSourceFilter("");
            setActionFamily("");
          }}
        >
          <FilterBar.Select
            label="Events"
            value={scopeFilter}
            onChange={(next) => setScopeFilter(next === "all" ? "all" : "platform_admin")}
            options={[
              { value: "platform_admin", label: "Platform administration" },
              { value: "all", label: "All event sources" },
            ]}
          />
          <FilterBar.Select
            label="Action"
            value={actionFamily}
            onChange={(next) => setActionFamily(ACTION_FAMILIES.some((f) => f.value === next) ? next : "")}
            options={ACTION_FAMILIES.map((f) => ({ value: f.value, label: f.label }))}
          />
          <FilterBar.Search
            label="Category"
            placeholder="Filter by category"
            value={categoryFilter}
            onChange={setCategoryFilter}
          />
          <FilterBar.Select
            label="Severity"
            value={severityFilter}
            onChange={setSeverityFilter}
            options={[
              { value: "all", label: "All severities" },
              { value: "info", label: "Info" },
              { value: "warning", label: "Warning" },
              { value: "critical", label: "Critical" },
            ]}
          />
          <FilterBar.Search
            label="Source"
            placeholder="Filter by source"
            value={sourceFilter}
            onChange={setSourceFilter}
          />
        </FilterBar>

        {/*
          OA-42 - what this view is leaving out, and the control that brings
          it back. A real checkbox with its label: reachable by Tab, toggled
          by Space, named by its text.
        */}
        <div
          data-testid="admin-audit-activity"
          style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "0 0 12px", fontSize: 12.5, color: "var(--ink-secondary)" }}
        >
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={includeReads}
              onChange={(e) => setIncludeReads(e.target.checked)}
              data-testid="admin-audit-include-reads"
            />
            Include views and searches
          </label>
          <span role="status" data-testid="admin-audit-hidden-reads">
            {includeReads
              ? "Showing changes, decisions, views and searches."
              : loadFailed || hiddenReadCount === null
                ? "Showing changes and decisions. Views and searches are hidden."
                : hiddenReadCount === 0
                  ? "Showing changes and decisions. No view or search records match these filters."
                  : `Showing changes and decisions. ${hiddenReadCount.toLocaleString("en-US")} view/search record${hiddenReadCount === 1 ? "" : "s"} hidden.`}
          </span>
        </div>

        <DataTable<AuditRow>
          ariaLabel="Recent admin actions"
          density="compact"
          columns={columns}
          rows={items}
          getRowId={(entry) => entry.id}
          loading={loading}
          emptyState={
            /* `loadFailed` already reached the ResultCount; it never reached
               the table, so a failed read still rendered "No privileged admin
               actions have been recorded yet" — an absence claim about the
               audit log itself. */
            loadFailed ? (
              <AdmReadFailure
                failure={{
                  kind: "error",
                  message:
                    "The admin audit log could not be read. This is a not-connected state — it does not mean no privileged actions were taken.",
                  retryable: true,
                }}
                onRetry={() => void loadAudit(currentCursor)}
              />
            ) : (
              <EmptyState variant="inline"
                title="No audit entries"
                purpose={
                  filtered
                    ? "No audit entries match the current filters. Clear them to see the whole log."
                    : "No privileged admin actions have been recorded yet."
                }
              />
            )
          }
          rowActions={(entry) => (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-expanded={isExpanded(entry.id)}
              data-admin-audit-details-toggle={entry.id}
              onClick={() => toggleExpanded(entry.id)}
            >
              {isExpanded(entry.id) ? "Hide details" : "Details"}
            </Button>
          )}
          expandedContent={(entry) =>
            isExpanded(entry.id) ? <AuditEntryDetails entry={entry} /> : null
          }
        />

        <ResultCount
          shown={items.length}
          hasMore={hasMore}
          noun="audit entry"
          pluralNoun="audit entries"
          filtered={filtered}
          loading={loading}
          failed={loadFailed}
          data-testid="admin-audit-count"
          action={pager}
        />
      </PageSection>
    </PageShell>
  );
}
