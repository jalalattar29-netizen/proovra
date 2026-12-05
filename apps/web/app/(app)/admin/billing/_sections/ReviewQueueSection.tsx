"use client";

/**
 * OA-19 — the billing REVIEW QUEUE, rendered.
 *
 * `GET /v1/admin/billing/detail` has returned `reviewQueue` since the queue
 * existed, and this console rendered it nowhere. The customer's Billing banner
 * tells a payer "support is reviewing" their payment; this is the queue that
 * sentence refers to, and no operator screen showed it.
 *
 * SCOPE, STATED ON THE SECTION: every OPEN item, across all accounts on the
 * platform. Totals are exact (counted over the whole queue); the rows are the
 * oldest first, capped, and the cap is said.
 *
 * READ-ONLY. Resolving an item is not an action this page offers, and no
 * provider is called to draw it: everything here is PROOVRA's own table.
 * A queue that could not be read is shown as NOT MEASURED — never as empty.
 */

import Link from "next/link";

import { DataTable, PageSection, type DataTableColumn } from "../../../../../components/ui";
import { Badge } from "../../../../../components/ui/Badge";
import { Card } from "../../../../../components/ui/Card";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { ResultCount } from "../../../../../components/ui/ResultCount";
import { formatRelativeTime, formatUserDateTime } from "../../../../../lib/date";
import { identifierLabel } from "@proovra/shared";
import { billingProviderLabel } from "../../../../../lib/labels/adminPlatformLabels";

export type ReviewQueueRow = {
  id: string;
  userId: string;
  userEmail?: string | null;
  provider: string;
  product: string;
  reason: string;
  providerAction: string;
  refundReviewRequired: boolean;
  createdAtUtc: string;
};

export type ReviewQueueValue = {
  open: number;
  byReason: Array<{ reason: string; count: number }>;
  refundReviewOpen?: number;
  oldestOpenAtUtc?: string | null;
  rows: ReviewQueueRow[];
  truncated: boolean;
};

export type ReviewQueueMetric = {
  state: string;
  value: ReviewQueueValue | null;
  reason?: string;
};

/** What PROOVRA did at the provider, in words. */
const PROVIDER_ACTION_LABEL: Record<string, string> = {
  NONE: "Nothing done at the provider",
  CANCELED_AT_PROVIDER: "Cancelled at the provider",
  CANCEL_FAILED: "Provider cancellation failed",
};

const columns: DataTableColumn<ReviewQueueRow>[] = [
  {
    key: "payer",
    header: "Payer",
    render: (r) => (
      <Link
        href={`/admin/users/${encodeURIComponent(r.userId)}`}
        data-review-queue-payer={r.userId}
      >
        {r.userEmail ?? "View person"}
      </Link>
    ),
  },
  { key: "product", header: "Product", render: (r) => identifierLabel(r.product) },
  {
    key: "reason",
    header: "Why it is here",
    render: (r) => (
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <span>{identifierLabel(r.reason)}</span>
        {r.refundReviewRequired ? (
          <Badge tone="pending" title="A refund decision is still owed on this item">
            Refund decision needed
          </Badge>
        ) : null}
      </div>
    ),
  },
  {
    key: "provider",
    header: "Provider",
    render: (r) => (
      <div>
        {billingProviderLabel(r.provider)}
        <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
          {PROVIDER_ACTION_LABEL[r.providerAction] ?? identifierLabel(r.providerAction)}
        </div>
      </div>
    ),
  },
  {
    key: "raised",
    header: "Raised",
    nowrap: true,
    render: (r) => (
      <span title={formatUserDateTime(r.createdAtUtc)}>{formatRelativeTime(r.createdAtUtc)}</span>
    ),
  },
];

export function ReviewQueueSection({ queue }: { queue: ReviewQueueMetric | undefined }) {
  const value = queue && queue.state === "VALUE" ? queue.value : null;
  return (
    <PageSection
      id="reviewQueue"
      title="Review queue"
      description="Open billing review items across every account on the platform: provider money PROOVRA would not silently turn into, or away from, an entitlement. The payer's Billing page tells them support is reviewing it. Read from PROOVRA's own records — no payment provider is called."
    >
      {!value ? (
        <EmptyState
          variant="inline"
          title="Review queue not measured"
          purpose={
            queue?.reason ??
            "This API response carried no review queue. This is not an empty queue."
          }
        />
      ) : (
        <>
          <div className="admin-stat-grid" data-testid="admin-billing-review-totals">
            <div className="admin-stat">
              <div className="admin-stat-label">Open items</div>
              <div
                className="admin-stat-value"
                data-emphasis={value.open > 0 ? "attention" : undefined}
                data-testid="admin-billing-review-open"
              >
                {value.open}
              </div>
              <div className="admin-stat-hint">All accounts. Exact, not capped.</div>
            </div>
            {typeof value.refundReviewOpen === "number" ? (
              <div className="admin-stat">
                <div className="admin-stat-label">Refund decisions needed</div>
                <div
                  className="admin-stat-value"
                  data-emphasis={value.refundReviewOpen > 0 ? "attention" : undefined}
                >
                  {value.refundReviewOpen}
                </div>
                <div className="admin-stat-hint">Open items flagged for a refund review</div>
              </div>
            ) : null}
            <div className="admin-stat">
              <div className="admin-stat-label">Oldest open item</div>
              <div
                className="admin-stat-value"
                style={{ fontSize: "1.05rem" }}
                data-state={value.oldestOpenAtUtc ? "VALUE" : "UNKNOWN"}
              >
                {value.oldestOpenAtUtc ? (
                  <span title={formatUserDateTime(value.oldestOpenAtUtc)}>
                    {formatRelativeTime(value.oldestOpenAtUtc)}
                  </span>
                ) : value.open === 0 ? (
                  "None"
                ) : (
                  "Not reported"
                )}
              </div>
            </div>
          </div>

          {value.byReason.length > 0 ? (
            <div
              style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}
              data-testid="admin-billing-review-reasons"
            >
              {value.byReason.map((g) => (
                <Badge key={g.reason} tone="neutral" subtle>
                  {identifierLabel(g.reason)}: {g.count}
                </Badge>
              ))}
            </div>
          ) : null}

          <Card style={{ marginTop: 12 }}>
            <DataTable
              ariaLabel="Open billing review items"
              columns={columns}
              rows={value.rows}
              getRowId={(r) => r.id}
              emptyState={
                <EmptyState
                  variant="inline"
                  title="Nothing is waiting for review"
                  purpose="No billing review item is open. This is a real zero: the queue was read."
                />
              }
            />
            <ResultCount
              shown={value.rows.length}
              total={value.open}
              noun="open review item"
              data-testid="admin-billing-review-count"
            />
          </Card>
        </>
      )}
    </PageSection>
  );
}
