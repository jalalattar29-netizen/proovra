"use client";
import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";
import { AdmReadFailure } from "../../../../components/admin/AdminSurfaces";
import {
  ADMIN_FAILURE_COPY,
  classifyAdminReadFailure,
  type AdminReadFailure,
} from "../../../../lib/admin/read-state";

// Minimal read-only admin surface for Contact Sales submissions.
// Mirrors /admin/demo-requests structure but intentionally focused:
// list, view body, update status. No follow-up automation, no
// routing, no auto-reply tools — those land in a later phase.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  PageShell,
  PageHeader,
  Input,
  Select,
  useToast,
} from "../../../../components/ui";
import {
  DataTable,
} from "../../../../components/ui/DataTable";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { Card } from "../../../../components/ui/Card";
import { Badge } from "../../../../components/ui/Badge";
import type { BadgeTone } from "../../../../components/ui/Badge";
import { Button, buttonSurfaceStyle } from "../../../../components/ui/Button";
import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { ResultCount } from "../../../../components/ui/ResultCount";
import { useConfirmAction } from "../../../../components/ui/ConfirmActionModal";
// PHASE 6 §7 — carry the list state onto the detail URL so the return link
// puts the operator back on the queue they filtered.
import { detailHrefWithReturn } from "../../../../lib/navigation/adminReturnState";
import { useSearchParams } from "next/navigation";
import { useUrlFilterSync } from "../../../../lib/use-url-filter-sync";
import {
  autoReplyOf,
  ownerNotificationOf,
  webhookOf,
} from "../../../../lib/admin/lead-notification-state";
import { LeadNotificationProblems } from "../../../../components/admin/LeadNotificationProblems";
import {
  classifyStatusRefusal,
  commercialStatusActions,
  COMMERCIAL_STATUS_LABEL,
  describeRefusal,
  statusActionConfirmation,
  statusActionLabel,
  statusPatchBody,
} from "../../../../lib/admin/commercialStatusActions";

type Status =
  | "NEW"
  | "REVIEWED"
  | "CONTACTED"
  | "QUALIFIED"
  | "REJECTED"
  | "ARCHIVED";

type Priority = "LOW" | "NORMAL" | "HIGH";

type ListItem = {
  id: string;
  fullName: string;
  workEmail: string;
  organization: string;
  jobTitle: string | null;
  country: string | null;
  teamSize: string | null;
  discussionTopic: string;
  stage: string;
  deploymentTimeline: string | null;
  estimatedUsers: string | null;
  sourcePage: string | null;
  sourcePath: string | null;
  status: Status;
  priority: Priority;
  isSpam: boolean;
  emailSentAt: string | null;
  webhookSentAt?: string | null;
  // OA-14 — what actually happened to each notification of this lead.
  notificationEmailStatus?: string | null;
  notificationEmailErrorCode?: string | null;
  notificationEmailAttemptedAt?: string | null;
  autoReplyStatus?: string | null;
  autoReplyErrorCode?: string | null;
  webhookStatus?: string | null;
  webhookErrorCode?: string | null;
  reviewedAt: string | null;
  reviewedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
};

type Summary = Record<Status, number>;

type Details = ListItem & {
  currentChallenge: string;
  additionalDetails: string | null;
  source: string | null;
  referrer: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  webhookSentAt: string | null;
  notes: string | null;
  ipAddress: string | null;
  userAgent: string | null;
};

function formatTimestamp(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : formatUserDateTime(value);
}

const STATUS_TONE: Record<Status, BadgeTone> = {
  NEW: "info",
  REVIEWED: "info",
  CONTACTED: "governance",
  QUALIFIED: "verified",
  REJECTED: "risk",
  ARCHIVED: "neutral",
};

const STATUS_LABEL: Record<Status, string> = {
  NEW: "New",
  REVIEWED: "Reviewed",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  REJECTED: "Rejected",
  ARCHIVED: "Archived",
};

const PRIORITY_TONE: Record<Priority, BadgeTone> = {
  LOW: "neutral",
  NORMAL: "info",
  HIGH: "risk",
};

function StatusPill({ value }: { value: Status }) {
  return (
    <Badge tone={STATUS_TONE[value]} dot>
      {STATUS_LABEL[value]}
    </Badge>
  );
}

function PriorityPill({ value }: { value: Priority }) {
  return <Badge tone={PRIORITY_TONE[value]} subtle>{value}</Badge>;
}

export default function AdminContactSalesPage() {
  const { addToast } = useToast();
  // PHASE 6 §7 — the queue state an operator filtered, carried onto the detail
  // so the return link can restore it.
  const listParams = useSearchParams();
  const [loading, setLoading] = useState(true);
  /**
   * ADM-P2-002 — the roster read either answered or it did not.
   *
   * The catch showed a toast and left `items` at its previous value (an empty
   * array on first load), so an aborted read rendered the empty state: "No
   * contact-sales inquiries yet — new enquiries from the public site appear
   * here as they are submitted." That sentence asserts the pipeline is empty,
   * which is the one thing this page cannot know when the read failed, and the
   * toast that carried the difference is gone in seconds.
   *
   * There is a second, quieter half: the handler answers `{ ok, data }` and the
   * old code only acted `if (res.ok)`. A response with `ok: false` fell
   * through every branch — no rows, no toast, no failure — so the most
   * explicit refusal the API can give was the one the page said nothing about.
   */
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);
  const [items, setItems] = useState<ListItem[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  /*
   * OA-16 — THE FILTERS, THE SEARCH AND THE PAGE ARE PART OF THE ADDRESS, AND
   * THE LIST HAS PAGES.
   *
   * The page knew the true total ("Showing 50 of 214") and had no way to reach
   * row 51. Its filters lived in `useState` alone, so a reload, a shared link
   * and Back from an inquiry returned to an unfiltered list. Both are seeded
   * from the URL here and written back below; changing a filter starts again
   * from page one.
   */
  const initialStatus = listParams.get("status");
  const [statusFilter, setStatusFilterRaw] = useState<Status | "">(
    initialStatus && initialStatus in STATUS_LABEL ? (initialStatus as Status) : "",
  );
  const [search, setSearchRaw] = useState(listParams.get("search") ?? "");
  // OA-14 — leads whose owner notification or webhook needs a look.
  const [notificationFilter, setNotificationFilterRaw] = useState(
    listParams.get("notification") === "attention" ? "attention" : "",
  );
  const [page, setPage] = useState(() => {
    const n = Number(listParams.get("page"));
    return Number.isInteger(n) && n >= 1 ? n : 1;
  });
  const [totalPages, setTotalPages] = useState(0);
  const [totals, setTotals] = useState<{ all: number; spamFlagged: number; notificationAttention: number } | null>(null);
  const setStatusFilter = (v: Status | "") => {
    setStatusFilterRaw(v);
    setPage(1);
  };
  const setSearch = (v: string) => {
    setSearchRaw(v);
    setPage(1);
  };
  const setNotificationFilter = (v: string) => {
    setNotificationFilterRaw(v);
    setPage(1);
  };
  useUrlFilterSync("/admin/contact-sales", {
    status: statusFilter,
    search: search.trim(),
    notification: notificationFilter,
    page: page > 1 ? page : "",
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  /**
   * WHICH transition is in flight, not merely that one is.
   *
   * Every status button disabled together and none of them showed anything,
   * so a slow PATCH looked exactly like a click that had not registered — and
   * the natural response to that is to press another one. Knowing which
   * button is working is what makes the other buttons being disabled read as
   * "wait" rather than "broken".
   */
  const [pendingStatus, setPendingStatus] = useState<Status | null>(null);

  // The cap lives here so the count can name it. It was previously a bare
  // literal in the query string, which is how the page came to carry a comment
  // saying there was no server cap while sending one on every request.
  const PAGE_LIMIT = 50;

  /** Whether anything is currently narrowing the list. */
  const isFiltered = statusFilter !== "" || search.trim() !== "" || notificationFilter !== "";

  const queryString = useMemo(() => {
    const p = new URLSearchParams({ limit: String(PAGE_LIMIT), page: String(page) });
    if (statusFilter) p.set("status", statusFilter);
    if (search.trim()) p.set("search", search.trim());
    if (notificationFilter) p.set("notification", notificationFilter);
    return p.toString();
  }, [statusFilter, search, notificationFilter, page]);

  async function load() {
    setLoading(true);
    try {
      const res = (await apiFetch(
        `/v1/admin/contact-sales?${queryString}`
      )) as {
        ok: boolean;
        data: {
          items: ListItem[];
          total: number;
          summary: Summary;
          totalPages?: number;
          totals?: { all: number; spamFlagged: number; notificationAttention: number };
        };
      };
      if (!res.ok) {
        // An explicit refusal is a failure, not an empty pipeline.
        throw new Error("contact_sales_read_refused");
      }
      setItems(res.data.items);
      // `total` is a server COUNT over the same filter as the rows, not the
      // length of what came back — so "Showing 50 of 214" is a fact rather
      // than an inference from a full page.
      setTotal(res.data.total ?? null);
      setTotalPages(res.data.totalPages ?? 0);
      setTotals(res.data.totals ?? null);
      setSummary(res.data.summary);
      setFailure(null);
    } catch (err) {
      const classified = classifyAdminReadFailure(
        err,
        ADMIN_FAILURE_COPY["/admin/contact-sales"],
        toSafeUserError,
      );
      // Nothing from before a failed read is left on screen as the answer.
      setItems([]);
      setTotal(null);
      setTotalPages(0);
      setTotals(null);
      setFailure(classified);
      addToast(classified.message, "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryString]);

  async function openDetails(id: string) {
    setSelectedId(id);
    setDetailLoading(true);
    try {
      const res = (await apiFetch(
        `/v1/admin/contact-sales/${encodeURIComponent(id)}`
      )) as { ok: boolean; data: Details };
      if (res.ok) setDetails(res.data);
    } catch (err) {
      addToast(
        toSafeUserError(err, { message: "Failed to load record" }).message,
        "error"
      );
    } finally {
      setDetailLoading(false);
    }
  }

  const { confirm } = useConfirmAction();

  /**
   * One status move, as the shared transition table defines it.
   *
   * The button only exists for an allowed move; a consequential one asks
   * first, naming the inquiry and the effect. The request carries the status
   * this page showed, so a colleague's concurrent change comes back as a
   * refusal — and the refusal reloads the record rather than pretending.
   * Success is announced only after the server's row has replaced the local
   * one.
   */
  async function patchStatus(next: Status) {
    // Reads the loaded record from state rather than taking it as an
    // argument: the route-consumer analyzer resolves this call's request
    // from the literal inside, and an object first-argument made the call
    // unresolvable — one blind spot in the capability map is one too many.
    const current = details;
    if (updating || !current) return;
    const rule = commercialStatusActions(current.status).find((r) => r.to === next);
    if (!rule) return;
    const subject = {
      id: current.id,
      fullName: current.fullName,
      organization: current.organization,
      noun: "inquiry",
    };
    const ask = statusActionConfirmation(rule, subject);
    if (ask && !(await confirm(ask))) return;

    setUpdating(true);
    setPendingStatus(next);
    try {
      const res = (await apiFetch(
        `/v1/admin/contact-sales/${encodeURIComponent(current.id)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(statusPatchBody(current.status, next)),
        }
      )) as { ok: boolean; data: Details };
      if (res.ok) {
        setDetails(res.data);
        await load();
        addToast(`Status updated to ${COMMERCIAL_STATUS_LABEL[next]}`, "success");
      }
    } catch (err) {
      const refusal = classifyStatusRefusal(err);
      if (refusal) {
        addToast(describeRefusal(refusal, "inquiry"), "error");
        await Promise.all([openDetails(current.id), load()]);
        return;
      }
      addToast(
        toSafeUserError(err, { message: "Failed to update" }).message,
        "error"
      );
    } finally {
      setUpdating(false);
      setPendingStatus(null);
    }
  }

  return (
    <PageShell
      width="full"
      header={
        <PageHeader
          eyebrow="Platform admin"
          title="Contact Sales"
          subtitle="Submissions from the public /contact-sales form. An inquiry is saved even when the owner notification fails; the Owner notified column and the Notification problems list show which ones nobody was told about."
        />
      }
      >

      <Card>
        {summary ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {(
              [
                "NEW",
                "REVIEWED",
                "CONTACTED",
                "QUALIFIED",
                "REJECTED",
                "ARCHIVED",
              ] as Status[]
            ).map((s) => {
                  const active = statusFilter === s;
                  return (
                    <button
                      type="button"
                      key={s}
                      onClick={() => setStatusFilter(active ? "" : s)}
                      style={{
                        appearance: "none",
                        cursor: "pointer",
                        background: active
                          ? "var(--accent-050)"
                          : "var(--surface-card)",
                        border: active
                          ? "1px solid var(--accent-500)"
                          : "1px solid var(--border-default)",
                        borderRadius: 999,
                        // 44px touch floor — these chips ARE the status filter,
                        // measured at 30px tall by the verification matrix.
                        minHeight: 44,
                        padding: "5px 12px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 12,
                        fontWeight: 600,
                        color: "var(--ink-secondary)",
                        transition: "background 120ms ease, border-color 120ms ease",
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: "50%",
                          background: "var(--accent-500)",
                          opacity: active ? 1 : 0.45,
                          flexShrink: 0,
                        }}
                      />
                      <span>{STATUS_LABEL[s]}</span>
                      <span style={{ color: "var(--ink-primary)", fontWeight: 700 }}>
                        {summary[s] ?? 0}
                      </span>
                    </button>
                  );
                })}
            {/* OA-14 — inquiries that were saved but whose team notification
                or webhook failed or got no answer. A server count over every
                inquiry; the chip filters the list to them. */}
            {totals ? (
              <button
                type="button"
                data-testid="contact-sales-notification-problems"
                aria-pressed={notificationFilter === "attention"}
                onClick={() => setNotificationFilter(notificationFilter === "attention" ? "" : "attention")}
                style={{
                  appearance: "none",
                  cursor: "pointer",
                  background: notificationFilter === "attention" ? "var(--accent-050)" : "var(--surface-card)",
                  border:
                    notificationFilter === "attention"
                      ? "1px solid var(--accent-500)"
                      : "1px solid var(--border-default)",
                  borderRadius: 999,
                  minHeight: 44,
                  padding: "5px 12px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--ink-secondary)",
                }}
              >
                <span>Notification problems</span>
                <span style={{ color: "var(--ink-primary)", fontWeight: 700 }}>
                  {totals.notificationAttention}
                </span>
              </button>
            ) : null}
          </div>
        ) : null}

        <div
          style={{
            marginTop: summary ? 16 : 0,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-end",
            gap: 12,
          }}
        >
          <Input
            value={search}
            onChange={(v) => setSearch(v)}
            placeholder="Search name, email, organization"
            aria-label="Search contact-sales requests by name, email, or organization"
            className="min-w-[260px]"
          />
          <Select
            aria-label="Filter contact-sales requests by status"
            value={statusFilter}
            onChange={(v) => setStatusFilter(v as Status | "")}
            options={[
              { value: "", label: "All statuses" },
              { value: "NEW", label: "New" },
              { value: "REVIEWED", label: "Reviewed" },
              { value: "CONTACTED", label: "Contacted" },
              { value: "QUALIFIED", label: "Qualified" },
              { value: "REJECTED", label: "Rejected" },
              { value: "ARCHIVED", label: "Archived" },
            ]}
          />
          <Button
            variant="secondary"
            onClick={() => {
              setStatusFilter("");
              setSearch("");
              setNotificationFilter("");
            }}
          >
            Reset
          </Button>
        </div>
      </Card>

      {/*
        §B6 — THE CANONICAL TABLE, NOT A COPY OF IT.

        This was a hand-rolled `<table>`: its own header styling, its own row
        borders, its own loading skeleton, its own empty cell, and its own
        sticky actions column — the last of which had to be added here by hand
        after a measurement found "Open →" rendering five pixels past the
        container edge, precisely because the fork inherits none of
        `DataTable`'s rules. Every one of those is a thing the component
        already does, and every one of them was a second place to fix a bug.

        Nothing about the page's BEHAVIOUR is a reason to fork it. The filters
        are server-backed and stay above the table; the status transitions live
        in the detail panel, not in a cell; row selection is a Quick view
        button and a real link; the counts come from `ResultCount` either way.
        What the fork bought was styling, and the styling is what was wrong
        with it.
      */}
      <Card padding="none">
        <DataTable
          ariaLabel="Contact-sales inquiries"
          rows={loading ? [] : items}
          getRowId={(it) => it.id}
          loading={loading}
          columns={[
            {
              key: "createdAt",
              header: "Submitted",
              nowrap: true,
              render: (it) => (
                <span style={{ color: "var(--ink-secondary)" }}>
                  {formatTimestamp(it.createdAt)}
                </span>
              ),
            },
            {
              key: "fullName",
              header: "Name",
              render: (it) => (
                <>
                  <div style={{ fontWeight: 600, color: "var(--ink-primary)" }}>
                    {it.fullName}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                    {it.workEmail}
                  </div>
                </>
              ),
            },
            { key: "organization", header: "Organization" },
            {
              key: "discussionTopic",
              header: "Topic",
              render: (it) => (
                <span style={{ color: "var(--ink-secondary)" }}>
                  {it.discussionTopic}
                </span>
              ),
            },
            {
              key: "stage",
              header: "Stage",
              render: (it) => (
                <span style={{ color: "var(--ink-secondary)" }}>{identifierLabel(it.stage)}</span>
              ),
            },
            {
              key: "priority",
              header: "Priority",
              render: (it) => <PriorityPill value={it.priority} />,
            },
            {
              key: "status",
              header: "Status",
              render: (it) => <StatusPill value={it.status} />,
            },
            {
              key: "emailSentAt",
              header: "Owner notified",
              nowrap: true,
              /* OA-14 — this column read "Sent" from a timestamp that was
                 written whatever the email provider answered. It now shows the
                 answer: accepted by the provider (which is not delivery),
                 failed, unknown, or deliberately not sent. */
              render: (it) => {
                const n = ownerNotificationOf(it);
                return (
                  <Badge tone={n.tone} subtle={!n.needsAttention} dot={n.needsAttention} title={n.detail}>
                    {n.label}
                  </Badge>
                );
              },
            },
          ]}
          emptyState={
            /*
              EMPTY AND FILTERED-EMPTY ARE NOT THE SAME SENTENCE. One message
              said "match your filters" whether or not any were set, so an
              operator looking at a genuinely empty inbox was told their
              filters were hiding something. The first case has nothing to
              clear; the second says what to clear and offers it.
            */
            /*
              A FAILED READ IS NEITHER OF THOSE TWO SENTENCES, so it is tested
              first. Both branches below assert something about the pipeline —
              that it is empty, or that a filter hid everything — and neither is
              knowable when the read did not answer.
            */
            failure ? (
              <AdmReadFailure failure={failure} onRetry={() => void load()} />
            ) : isFiltered ? (
              <EmptyState
                variant="inline"
                title="No inquiry matches these filters"
                purpose={`No contact-sales inquiry matches ${
                  statusFilter
                    ? `the ${COMMERCIAL_STATUS_LABEL[statusFilter]} status`
                    : "that search"
                }${statusFilter && search.trim() ? " and that search" : ""}.`}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStatusFilter("");
                      setSearch("");
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                variant="inline"
                title="No contact-sales inquiries yet"
                purpose="New enquiries from the public site appear here as they are submitted."
              />
            )
          }
          rowActions={(it) => (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Button variant="secondary" size="sm" onClick={() => openDetails(it.id)}>
                Quick view
              </Button>
              {/* ONE ELEMENT, NOT A BUTTON INSIDE A LINK. `<a><button></a>` is
                  invalid HTML — interactive content may not nest — and the
                  keyboard sweep reported it as a nested interactive stop.
                  `buttonSurfaceStyle` on the anchor is the console's existing
                  shape for a link that looks like a button. */}
              <Link
                href={detailHrefWithReturn(
                  `/admin/contact-sales/${encodeURIComponent(it.id)}`,
                  listParams?.toString() ?? null,
                )}
                className="ui-button"
                data-variant="ghost"
                data-size="sm"
                style={buttonSurfaceStyle("ghost", "sm")}
              >
                Open →
              </Link>
            </div>
          )}
        />
        <ResultCount
          shown={items.length}
          total={total ?? undefined}
          // OA-16 — the list is paged, so the count names the range on screen
          // ("Showing 51–100 of 120 inquiries"), as the demo inbox does.
          rangeStart={(page - 1) * PAGE_LIMIT + 1}
          cap={PAGE_LIMIT}
          noun="inquiry"
          pluralNoun="inquiries"
          filtered={isFiltered}
          loading={loading}
          // ADM-P2-002 — a refused or failed read is not "no inquiries".
          failed={failure !== null}
          data-testid="admin-contact-sales-count"
        />
        {/* OA-16 — the pages behind the count. Not shown for a failed read. */}
        {!failure && !loading && totalPages > 1 ? (
          <div
            data-testid="admin-contact-sales-pager"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 8,
              padding: "0 16px 16px",
              fontSize: 13,
              color: "var(--ink-secondary)",
            }}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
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
              onClick={() => setPage(page + 1)}
              disabled={page >= totalPages}
              disabledReason={page >= totalPages ? "This is the last page." : undefined}
            >
              Next
            </Button>
          </div>
        ) : null}
      </Card>

      {selectedId ? (
        <Card
          title={
            detailLoading
              ? "Loading…"
              : details
                ? `${details.fullName} · ${details.organization}`
                : "Record"
          }
          headerAction={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setSelectedId(null);
                setDetails(null);
              }}
            >
              Close
            </Button>
          }
          >
          {details ? (
            <div
              style={{
                display: "grid",
                gap: 24,
                gridTemplateColumns: "minmax(0, 1fr) 320px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 16,
                  fontSize: 14,
                  color: "var(--ink-primary)",
                  minWidth: 0,
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <StatusPill value={details.status} />
                  <PriorityPill value={details.priority} />
                  {details.isSpam ? <Badge tone="risk">Spam</Badge> : null}
                </div>

                <div>
                  <FieldLabel>Email</FieldLabel>
                  <div
                    style={{ marginTop: 4, color: "var(--ink-primary)" }}
                  >
                    {details.workEmail}
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gap: 12,
                    gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
                  }}
                >
                  <Field label="Job title" value={details.jobTitle} />
                  <Field label="Country" value={details.country} />
                  <Field label="Workspace size" value={details.teamSize} />
                  <Field
                    label="Deployment timeline"
                    value={details.deploymentTimeline}
                  />
                  <Field label="Estimated users" value={details.estimatedUsers} />
                  <Field label="Topic" value={details.discussionTopic} />
                  <Field label="Stage" value={details.stage} />
                  <Field label="Source page" value={details.sourcePage} />
                </div>

                <div>
                  <FieldLabel>Current challenge</FieldLabel>
                  <p
                    style={{
                      marginTop: 8,
                      whiteSpace: "pre-wrap",
                      borderRadius: 10,
                      border: "1px solid var(--border-default)",
                      background: "var(--surface-muted)",
                      padding: 12,
                      fontSize: 13.5,
                      lineHeight: 1.6,
                      color: "var(--ink-primary)",
                    }}
                  >
                    {details.currentChallenge}
                  </p>
                </div>

                {details.additionalDetails ? (
                  <div>
                    <FieldLabel>Additional details</FieldLabel>
                    <p
                      style={{
                        marginTop: 8,
                        whiteSpace: "pre-wrap",
                        borderRadius: 10,
                        border: "1px solid var(--border-default)",
                        background: "var(--surface-muted)",
                        padding: 12,
                        fontSize: 13.5,
                        lineHeight: 1.6,
                        color: "var(--ink-primary)",
                      }}
                    >
                      {details.additionalDetails}
                    </p>
                  </div>
                ) : null}
              </div>

              <aside
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  fontSize: 12.5,
                  color: "var(--ink-secondary)",
                }}
              >
                <Field
                  label="Submitted"
                  value={formatTimestamp(details.createdAt)}
                />
                {/* OA-14 — the provider's answer for each message, not a
                    timestamp that was written whatever it answered. */}
                {(
                  [
                    ["Owner notification", ownerNotificationOf(details), details.emailSentAt],
                    ["Auto reply", autoReplyOf(details), null],
                    ["Webhook", webhookOf(details), details.webhookSentAt],
                  ] as const
                ).map(([name, view, at]) => (
                  <div key={name} data-testid="contact-sales-notification-line">
                    <FieldLabel>{name}</FieldLabel>
                    <div style={{ marginTop: 4 }}>
                      <Badge tone={view.tone} dot>
                        {view.label}
                      </Badge>
                      {view.label.startsWith("Accepted") && at ? <> at {formatTimestamp(at)}</> : null}
                    </div>
                    <div style={{ marginTop: 2, color: "var(--ink-muted)" }}>{view.detail}</div>
                  </div>
                ))}
                <Field
                  label="Reviewed"
                  value={formatTimestamp(details.reviewedAt)}
                />
                <Field label="UTM source" value={details.utmSource} />
                <Field label="UTM campaign" value={details.utmCampaign} />
                <Field label="Referrer" value={details.referrer} />
                <Field label="Source path" value={details.sourcePath} />

                <div
                  style={{
                    borderTop: "1px solid var(--border-default)",
                    paddingTop: 12,
                  }}
                >
                  <FieldLabel>Set status</FieldLabel>
                  <div
                    style={{
                      marginTop: 8,
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    {commercialStatusActions(details.status).map((rule) => (
                      <Button
                        key={rule.to}
                        variant={
                          rule.to === "REJECTED" || rule.to === "ARCHIVED"
                            ? "destructive"
                            : "secondary"
                        }
                        size="sm"
                        disabled={updating}
                        loading={pendingStatus === rule.to}
                        aria-label={statusActionLabel(rule, {
                          id: details.id,
                          fullName: details.fullName,
                          organization: details.organization,
                          noun: "inquiry",
                        })}
                        title={rule.effect}
                        data-testid={`contact-sales-status-${rule.to.toLowerCase()}`}
                        onClick={() => void patchStatus(rule.to)}
                      >
                        {COMMERCIAL_STATUS_LABEL[rule.to]}
                      </Button>
                    ))}
                  </div>
                </div>
              </aside>
            </div>
          ) : null}
        </Card>
      ) : null}

      <LeadNotificationProblems />
    </PageShell>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: "0.14em",
        textTransform: "uppercase",
        color: "var(--ink-muted)",
      }}
    >
      {children}
    </div>
  );
}

function Field({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div style={{ marginTop: 4, color: "var(--ink-primary)" }}>
        {value && value.trim() ? value : "—"}
      </div>
    </div>
  );
}
