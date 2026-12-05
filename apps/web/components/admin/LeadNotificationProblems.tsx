"use client";

/**
 * LEAD NOTIFICATION PROBLEMS — the owner-facing failure view (OA-14).
 *
 * A demo request or a contact-sales inquiry is always saved. What can fail is
 * telling anybody about it: the notification email can be refused, can get no
 * answer, or can be started and never finished. Those leads used to read
 * "Email sent". This panel lists them — across both inboxes and the demo
 * follow-up sequence — from the delivery records the platform keeps, and says
 * plainly what no channel can report.
 *
 * Read-only. Nothing here re-sends anything.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageSection, DataTable, type DataTableColumn } from "../ui";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { EmptyState } from "../ui/EmptyState";
import { AdmReadFailure } from "./AdminSurfaces";
import { apiFetch } from "../../lib/api";
import { formatUserDateTime } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { classifyAdminReadFailure, type AdminReadFailure } from "../../lib/admin/read-state";

type Problem = {
  source: "DEMO_REQUEST" | "CONTACT_SALES" | "DEMO_FOLLOW_UP";
  leadId: string | null;
  leadName: string | null;
  leadEmail: string | null;
  channel: "OWNER_EMAIL" | "WEBHOOK" | "DEMO_FOLLOW_UP";
  state: "failed" | "unknown" | "queued";
  errorCode: string | null;
  occurredAtUtc: string;
  href: string | null;
};

type Instrumentation = {
  channel: string;
  label: string;
  records: string[];
  notRecorded: string[];
  note: string;
};

type Response = {
  items: Problem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totals: { demoRequests: number; contactSales: number; demoFollowUps: number };
  instrumentation: Instrumentation[];
};

const PAGE_SIZE = 10;

const SOURCE_LABEL: Record<Problem["source"], string> = {
  DEMO_REQUEST: "Demo request",
  CONTACT_SALES: "Contact sales",
  DEMO_FOLLOW_UP: "Demo follow-up",
};

const CHANNEL_LABEL: Record<Problem["channel"], string> = {
  OWNER_EMAIL: "Owner notification email",
  WEBHOOK: "Webhook",
  DEMO_FOLLOW_UP: "Follow-up email",
};

const STATE_VIEW: Record<Problem["state"], { label: string; tone: "risk" | "pending" }> = {
  failed: { label: "Failed", tone: "risk" },
  unknown: { label: "Unknown — no answer", tone: "pending" },
  queued: { label: "Queued, never finished", tone: "risk" },
};

const STATE_WORD: Record<string, string> = {
  queued: "queued",
  provider_accepted: "accepted by the provider",
  failed: "failed",
  unknown: "unknown (no answer)",
  suppressed: "deliberately not sent",
  delivered: "delivered to a mailbox",
  bounced: "bounced",
  opened: "opened",
};

const FAILURE_COPY =
  "The lead notification records could not be read. This is a not-connected state: it does not mean every notification was sent.";

const words = (list: string[]) => list.map((s) => STATE_WORD[s] ?? s).join(", ");

export function LeadNotificationProblems() {
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Response | null>(null);
  const [failure, setFailure] = useState<AdminReadFailure | null>(null);

  const load = useCallback(async (target: number) => {
    setLoading(true);
    try {
      const res = (await apiFetch(
        `/v1/admin/lead-notifications?page=${target}&pageSize=${PAGE_SIZE}`,
      )) as Response;
      setData(res ?? null);
      setFailure(null);
      setPage(res?.page ?? target);
    } catch (err) {
      setData(null);
      setFailure(classifyAdminReadFailure(err, FAILURE_COPY, toSafeUserError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(1);
  }, [load]);

  const columns: DataTableColumn<Problem>[] = [
    {
      key: "lead",
      header: "Lead",
      render: (p) => {
        const name = p.leadName ?? p.leadEmail ?? "Lead";
        return p.href ? <Link href={p.href}>{name}</Link> : <span>{name}</span>;
      },
    },
    { key: "source", header: "From", render: (p) => SOURCE_LABEL[p.source] },
    { key: "channel", header: "Message", render: (p) => CHANNEL_LABEL[p.channel] },
    {
      key: "state",
      header: "What happened",
      render: (p) => (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Badge tone={STATE_VIEW[p.state].tone} dot>
            {STATE_VIEW[p.state].label}
          </Badge>
          {p.errorCode ? (
            <Badge tone="neutral" subtle>
              {p.errorCode}
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: "occurredAtUtc",
      header: "Lead received",
      nowrap: true,
      render: (p) => formatUserDateTime(p.occurredAtUtc),
    },
  ];

  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;

  return (
    <PageSection
      title="Notification problems"
      description="Leads that were saved but whose notification was refused, got no answer, or was started and never finished — across demo requests, contact-sales inquiries and demo follow-ups. Read-only; nothing here re-sends a message."
    >
      <Card>
        {data ? (
          <p className="adm-help" data-testid="lead-notification-totals" style={{ marginTop: 0 }}>
            <strong>{total.toLocaleString("en-US")}</strong> need a look: {data.totals.demoRequests.toLocaleString("en-US")}{" "}
            demo requests · {data.totals.contactSales.toLocaleString("en-US")} contact-sales inquiries ·{" "}
            {data.totals.demoFollowUps.toLocaleString("en-US")} follow-up emails.
          </p>
        ) : null}

        <DataTable<Problem>
          ariaLabel="Lead notification problems"
          columns={columns}
          rows={data?.items ?? []}
          getRowId={(p) => `${p.source}:${p.leadId ?? ""}:${p.channel}:${p.occurredAtUtc}`}
          loading={loading}
          emptyState={
            failure ? (
              <AdmReadFailure failure={failure} onRetry={() => void load(page)} />
            ) : (
              <EmptyState
                variant="inline"
                title="No notification problems on record"
                purpose="No lead has a refused, unanswered or unfinished notification in the records the platform keeps. Read the note below for what those records cannot see."
              />
            )
          }
        />

        {!failure && data && totalPages > 1 ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 8,
              marginTop: 12,
              fontSize: 13,
              color: "var(--ink-secondary)",
            }}
          >
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load(page - 1)}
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
              onClick={() => void load(page + 1)}
              disabled={loading || page >= totalPages}
              disabledReason={page >= totalPages ? "This is the last page." : undefined}
            >
              Next
            </Button>
          </div>
        ) : null}

        {/* What the records can and cannot say — always shown with a result. */}
        {data && data.instrumentation.length > 0 ? (
          <details data-testid="lead-notification-instrumentation" style={{ marginTop: 14 }} open>
            <summary style={{ cursor: "pointer", fontWeight: 620, fontSize: 13, minHeight: 44, display: "flex", alignItems: "center" }}>
              What these records can and cannot tell you
            </summary>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18, display: "grid", gap: 8 }}>
              {data.instrumentation.map((c) => (
                <li key={c.channel} className="adm-help">
                  <strong>{c.label}.</strong>{" "}
                  {c.records.length > 0 ? <>Recorded: {words(c.records)}. </> : null}
                  Not recorded: {words(c.notRecorded)}. {c.note}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>
    </PageSection>
  );
}
