"use client";
import { catalogOptionLabel } from "../../../../../lib/catalog-option-copy";
import {useClosureCopy} from "../../../../../lib/closure-copy/use-closure-copy";
import { useAssuranceCopy as useExpansionCopy } from "../../../../../lib/assurance-copy/use-assurance-copy";

/**
 * PHASE 12B — Access reviews.
 *
 *   GET  /v1/identity/access-reviews
 *   POST /v1/identity/access-reviews/regenerate
 *   POST /v1/identity/access-reviews/:id/decision
 *
 * The certification queue: periodic and triggered reviews of who still needs
 * the access they hold. Three things changed in this pass:
 *
 *   1. REGENERATE is wired. An administrator can rebuild the queue on demand
 *      (stale access, unused service accounts, expiring temporary access) and
 *      is told how many NEW items were created — never a silent refresh.
 *   2. The decision payload now matches the server contract (`decision`, one of
 *      KEEP / SUSPEND_MEMBER / REVOKE_MEMBER / NO_ACTION / CANCEL). It
 *      previously sent a `status` field the API never read, so decisions were
 *      rejected as invalid.
 *   3. Denials are distinct from emptiness: a workspace without the access-review
 *      entitlement, or an operator without the capability, sees an explicit
 *      refusal instead of "no campaigns".
 *
 * The workspace is SERVER-derived (the API resolves it from the active
 * workspace and echoes it back); responses landing after a workspace switch are
 * dropped.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { apiFetch } from "../../../../../lib/api";
import { ResultCount } from "../../../../../components/ui/ResultCount";
import { useTeamId, useTenantGuard } from "../../../../../lib/platform-context";
import { useConfirmAction } from "../../../../../components/ui/ConfirmActionModal";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../../components/identity-security/StepUpModal";
import {
  classifyFailure,
  isStepUpCancel,
  type RowResult,
  type SurfaceFailure,
} from "../_sections/identity-admin-shared";
import { PageShell, PageHeader, PageSection } from "../../../../../components/ui/PageShell";
import { Button } from "../../../../../components/ui/Button";
import { Card } from "../../../../../components/ui/Card";
import { FilterBar } from "../../../../../components/ui/FilterBar";
import { EmptyState } from "../../../../../components/ui/EmptyState";
import { DataTable, type DataTableColumn } from "../../../../../components/ui/DataTable";
import { formatCellDateTime } from "../../../../../lib/date";
import { Badge, type BadgeTone } from "../../../../../components/ui/Badge";
import { accessReviewKindLabel } from "../../../../../lib/labels/identityOrgLabels";

type AccessReview = {
  id: string;
  kind: string;
  status: string;
  subjectKind: string;
  subjectUserId: string | null;
  subjectApiCredentialId: string | null;
  initiatedAtUtc: string;
  dueAtUtc: string | null;
  completedAtUtc: string | null;
  decisionNote: string | null;
};

/** Server decision vocabulary → operator wording. */
const DECISIONS = [
  {
    decision: "KEEP",
    label: "Certify",
    tone: "secondary" as const,
    noteRequired: false,
    confirm:
      "You are certifying that this access is still needed. The decision is recorded against your identity.",
  },
  {
    decision: "SUSPEND_MEMBER",
    label: "Suspend",
    tone: "secondary" as const,
    noteRequired: true,
    confirm:
      "The subject's access stops immediately and their sessions are revoked. The held role is preserved so they can be restored.",
  },
  {
    decision: "REVOKE_MEMBER",
    label: "Revoke",
    tone: "destructive" as const,
    noteRequired: true,
    confirm:
      "The subject's access is removed for good. Re-admitting them requires a new invitation.",
  },
  {
    decision: "NO_ACTION",
    label: "No action",
    tone: "ghost" as const,
    noteRequired: true,
    confirm:
      "The review is closed without a change. Record why, so the next reviewer understands the context.",
  },
] as const;

const STATUS_OPTIONS = [
  "",
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED_KEEP",
  "COMPLETED_REVOKED",
  "COMPLETED_SUSPENDED",
  "COMPLETED_NO_ACTION",
  "CANCELLED",
];

/**
 * THIS PAGE'S OWN STATUS VOCABULARY, MAPPED EXPLICITLY.
 *
 * It used to colour the chip with `statusTone(status.split("_")[0])`, which is
 * a guess dressed as a lookup: `IN_PROGRESS` split to `IN`, matched nothing,
 * and fell through to the default. Naming the seven values costs three lines
 * and cannot silently mis-colour an eighth.
 *
 * Every COMPLETED_* outcome is `verified` because what completed is the
 * REVIEW. `COMPLETED_REVOKED` is a review that did its job and withdrew
 * access; painting it as a danger would report a successful control as a
 * failure.
 */
function reviewStatusTone(status: string): BadgeTone {
  if (status.startsWith("COMPLETED_")) return "verified";
  if (status === "PENDING" || status === "IN_PROGRESS") return "pending";
  if (status === "CANCELLED") return "neutral";
  return "info";
}

/** PRO-N1Z-04 — the notification's review first; the rest in the server's order. */
function orderLinkedFirst(rows: AccessReview[], linkedId: string | null): AccessReview[] {
  if (!linkedId) return rows;
  const hit = rows.find((r) => r.id === linkedId);
  return hit ? [hit, ...rows.filter((r) => r.id !== linkedId)] : rows;
}

export default function AccessReviewsPage() {
  const closureCopy = useClosureCopy();
  const expansionCopy = useExpansionCopy();
  const teamId = useTeamId();
  const { stamp, isStale } = useTenantGuard();
  const stepUp = useStepUpAction({ teamId });
  const { confirm } = useConfirmAction();

  const [reviews, setReviews] = useState<ReadonlyArray<AccessReview> | null>(
    null,
  );
  /** The cap the read ran under, as reported by the route. */
  const [reviewsLimit, setReviewsLimit] = useState<number | undefined>(
    undefined,
  );
  const [statusFilter, setStatusFilter] = useState<string>("PENDING");
  const [failure, setFailure] = useState<SurfaceFailure | null>(null);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [rowResult, setRowResult] = useState<RowResult | null>(null);
  const [note, setNote] = useState("");
  const [regenBusy, setRegenBusy] = useState(false);
  const [regenNotice, setRegenNotice] = useState<string | null>(null);
  const [regenFailure, setRegenFailure] = useState<SurfaceFailure | null>(null);
  // PRO-N1Z-04 — an access-review notification links here as `?reviewId=<id>`.
  // The queue is opened on every status (the review may no longer be pending)
  // and that review is listed first and marked; an id not in the list says so.
  const [linkedReviewId, setLinkedReviewId] = useState<string | null>(null);
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("reviewId");
    if (raw && /^[0-9a-f-]{36}$/i.test(raw)) {
      setLinkedReviewId(raw);
      setStatusFilter("");
    }
  }, []);

  const load = useCallback(async () => {
    const captured = stamp();
    setFailure(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      const res = await apiFetch(
        `/v1/identity/access-reviews${qs.toString() ? `?${qs.toString()}` : ""}`,
        { method: "GET" },
      );
      if (isStale(captured)) return;
      setReviews((res?.accessReviews ?? []) as ReadonlyArray<AccessReview>);
      setReviewsLimit((res as { limit?: number } | null)?.limit);
    } catch (err) {
      if (isStale(captured)) return;
      setReviews([]);
      setFailure(classifyFailure(err, "Unable to load the access-review queue."));
    }
  }, [statusFilter, stamp, isStale]);

  useEffect(() => {
    void load();
  }, [load]);

  const regenerate = useCallback(async () => {
    const ok = await confirm({
      title: expansionCopy.text("Regenerate the review queue?"),
      description:
        expansionCopy.text("The platform re-scans this workspace for access that needs certifying — stale memberships, unused service accounts, expiring temporary access — and adds any newly-detected items. Existing decisions are untouched."),
      confirmLabel: expansionCopy.text("Regenerate queue"),
      tone: "warning",
      testId: "identity-access-review-regenerate",
    });
    if (!ok) return;
    const captured = stamp();
    setRegenBusy(true);
    setRegenFailure(null);
    setRegenNotice(null);
    try {
      const res = await apiFetch("/v1/identity/access-reviews/regenerate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      if (isStale(captured)) return;
      const created = Number((res as { created?: number })?.created ?? 0);
      setRegenNotice(
        created === 0
          ? "No new review items — nothing in this workspace currently needs certifying."
          : `${created} new review item${created === 1 ? "" : "s"} added to the queue.`,
      );
      await load();
    } catch (err) {
      if (isStale(captured)) return;
      setRegenFailure(
        classifyFailure(err, "Could not regenerate the review queue."),
      );
    } finally {
      if (!isStale(captured)) setRegenBusy(false);
    }
  }, [confirm, load, stamp, isStale, expansionCopy]);

  const decide = useCallback(
    async (review: AccessReview, option: (typeof DECISIONS)[number]) => {
      if (option.noteRequired && note.trim().length === 0) {
        setRowResult({
          rowId: review.id,
          ok: false,
          message:
            "This decision needs a note. Record why before applying it — the note is part of the audit record.",
        });
        return;
      }
      const ok = await confirm({
        title: expansionCopy.text(`${option.label} this access?`),
        description: expansionCopy.text(option.confirm),
        confirmLabel: option.label,
        tone: option.decision === "REVOKE_MEMBER" ? "danger" : "warning",
        testId: `identity-access-review-${option.decision.toLowerCase()}`,
      });
      if (!ok) return;
      const captured = stamp();
      setBusyRow(review.id);
      setRowResult(null);
      try {
        /*
          RECORDING A CERTIFICATION IS STEP-UP GATED, AND THIS PAGE HAD NO WAY
          TO SATISFY IT.

          `POST /v1/identity/access-reviews/:id/decision` calls
          `requireStepUpForSensitiveAction`. The page already imported
          `isStepUpCancel` and branched on it below — a guard against a
          cancellation that could never happen, because nothing here ever
          raised a challenge. Every decision an operator recorded answered 401
          and reported as a failure they could do nothing about, on the one
          control the page exists for.
        */
        await stepUp.runStepUpAction(async (headers) =>
          apiFetch(
            `/v1/identity/access-reviews/${encodeURIComponent(review.id)}/decision`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                ...(headers ?? {}),
              },
              body: JSON.stringify({
                decision: option.decision,
                ...(note.trim()
                  ? { decisionNote: note.trim().slice(0, 2000) }
                  : {}),
              }),
            },
          ),
        );
        if (isStale(captured)) return;
        setRowResult({
          rowId: review.id,
          ok: true,
          message: `Recorded: ${option.label}.`,
        });
        setNote("");
        await load();
      } catch (err) {
        if (isStale(captured)) return;
        if (isStepUpCancel(err)) return;
        setRowResult({
          rowId: review.id,
          ok: false,
          message: classifyFailure(err, "Could not record the decision.").message,
        });
      } finally {
        if (!isStale(captured)) setBusyRow(null);
      }
    },
    [note, confirm, load, stepUp, stamp, isStale, expansionCopy],
  );

  if (!teamId) {
    return (
      <PageShell
        header={
          expansionCopy.text(<PageHeader eyebrow={expansionCopy.text("Identity operations")} title={expansionCopy.text("Access reviews")} />)
        }
      >
        <EmptyState variant="inline"
          framed
          title={expansionCopy.text("No workspace selected")}
          purpose="Switch to a workspace to view and act on its access-review queue."
        />
      </PageShell>
    );
  }

  const columns: DataTableColumn<AccessReview>[] = [
    {
      key: "kind",
      header: expansionCopy.text("Kind"),
      render: (r) => (
        <div data-access-review-row={r.id} data-access-review-linked={r.id === linkedReviewId ? "true" : undefined}>
          {expansionCopy.text(r.id === linkedReviewId ? (
            <span className="adm-help" style={{ fontSize: 11, fontWeight: 600, display: "block" }}>{expansionCopy.text("Opened from your notification")}</span>
          ) : null)}
          <span className="adm-help" style={{ fontSize: 11 }}>
            {expansionCopy.text(accessReviewKindLabel(r.kind))}
          </span>
          {expansionCopy.text(rowResult && rowResult.rowId === r.id ? (
            <div
              data-access-review-result={rowResult.ok ? "ok" : "failed"}
              className="adm-help" style={{ color: rowResult.ok ? "var(--success-strong)" : "var(--danger-strong)" }}
            >
              {rowResult.message}
            </div>
          ) : null)}
        </div>
      ),
    },
    {
      key: "status",
      header: expansionCopy.text("Status"),
      render: (r) => (
        <Badge tone={reviewStatusTone(r.status)}>
          {catalogOptionLabel(r.status, expansionCopy.locale, expansionCopy.text(r.status.toLowerCase().replace(/_/g, " ")))}
        </Badge>
      ),
    },
    {
      key: "subject",
      header: expansionCopy.text("Subject"),
      render: (r) => (
        <code
          style={{
            fontFamily:
              "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            fontSize: 11,
          }}
        >
          {r.subjectKind}{expansionCopy.text(" ")}
          {expansionCopy.text((r.subjectUserId ?? r.subjectApiCredentialId ?? "").slice(0, 8))}{expansionCopy.text("…")}</code>
      ),
    },
    {
      key: "initiated",
      header: expansionCopy.text("Initiated"),
      nowrap: true,
      render: (r) => (
        <span className="adm-help">{expansionCopy.text(formatCellDateTime(r.initiatedAtUtc))}</span>
      ),
    },
    {
      key: "due",
      header: expansionCopy.text("Due"),
      nowrap: true,
      render: (r) => <span className="adm-help">{expansionCopy.text(formatCellDateTime(r.dueAtUtc))}</span>,
    },
    {
      key: "note",
      header: expansionCopy.text("Note"),
      render: (r) => (
        <span
          className="adm-help"
          style={{
            fontSize: 11,
            maxWidth: 240,
            display: "block",
          }}
        >
          {expansionCopy.text(r.decisionNote ?? "—")}
        </span>
      ),
    },
  ];

  return (
    <PageShell
      data-access-reviews-page
      header={
        expansionCopy.text(<PageHeader
          eyebrow={expansionCopy.text("Identity operations")}
          title={expansionCopy.text("Access reviews")}
          subtitle={closureCopy.text("Periodic and triggered certification of the access people and machines still hold. Every decision is recorded in the immutable audit trail with your identity and the subject's.")}
          contextStrip={
            <Link
              href="/security-center/identity"
              // 44px hit box; the header keeps its height (admin-console.css).
              className="admin-hit-link"
              style={{ fontSize: 12 }}
            >{expansionCopy.text("← Back to identity administration")}</Link>
          }
          primaryAction={
            /* DISABLED WITH THE REASON, when the surface has been refused.
               A filled primary that cannot succeed is worse than no button:
               the operator presses it, gets a second refusal, and now has two
               messages and no idea which one to act on. It stays visible —
               removing it would leave the header looking like the page has no
               action at all — and says why it cannot be used. */
            <Button
              variant="enterprise"
              data-access-review-regenerate
              loading={regenBusy}
              disabled={regenBusy || failure !== null}
              title={
                expansionCopy.text(failure
                  ? failure.message
                  : undefined)
              }
              onClick={() => void regenerate()}
            >{expansionCopy.text("Regenerate queue")}</Button>
          }
          secondaryActions={
            <Button variant="secondary" onClick={() => void load()}>{expansionCopy.text("Refresh")}</Button>
          }
        />)
      }
      >
      {expansionCopy.text(failure ? (
        <Card
          variant="status"
          tone="risk"
          padding="compact"
          data-access-reviews-failure={failure.kind}
        >
          <strong>
            {expansionCopy.text(failure.kind === "denied"
              ? "Not available to you"
              : failure.kind === "blocked"
                ? "Refused"
                : "Could not load")}
          </strong>
          <div style={{ marginTop: 4 }}>{failure.message}</div>
        </Card>
      ) : null)}

      {expansionCopy.text(regenFailure ? (
        <Card
          variant="status"
          tone="risk"
          padding="compact"
          data-access-review-regenerate-failure={regenFailure.kind}
        >
          {regenFailure.message}
        </Card>
      ) : null)}
      {expansionCopy.text(regenNotice ? (
        <Card
          variant="status"
          tone="verified"
          padding="compact"
          data-access-review-regenerate-notice
        >
          {regenNotice}
        </Card>
      ) : null)}

      {/* A REFUSED SURFACE STOPS HERE.
          This rendered the refusal FOUR TIMES — the card above, the table's
          empty row repeating it verbatim, "Count unavailable" beneath, and a
          filled "Regenerate queue" in the header — and left the status filter
          and the decision-note field live. Every one of those controls acts on
          a queue the server has just refused to return, so the page invited an
          operator to filter nothing, write a note nobody will read, and press
          a button that cannot succeed.

          The refusal is stated once, by the card above, and everything that
          depends on the data it refused is not rendered. */}
      {expansionCopy.text(failure ? null : (
      <PageSection>
        <FilterBar
          filtered={statusFilter !== ""}
          onReset={() => setStatusFilter("")}
        >
          <FilterBar.Select
            label={expansionCopy.text("Status")}
            showLabel
            value={statusFilter}
            onChange={setStatusFilter}
            options={STATUS_OPTIONS.map((s) => ({
              value: s,
              label: s
                ? catalogOptionLabel(s, expansionCopy.locale, s.toLowerCase().replace(/_/g, " "))
                : expansionCopy.locale === "de" ? "Alle Statuswerte" : "All statuses",
            }))}
          />
        </FilterBar>

        <Card variant="admin" padding="compact" style={{ marginTop: 12 }}>
          <label
            htmlFor="access-review-note"
            className="adm-help" style={{ display: "block", marginBottom: 4 }}
          >{expansionCopy.text("Decision note — required for Suspend, Revoke and No action. Applied to the next decision you record.")}</label>
          <input
            id="access-review-note"
            data-access-review-note
            className="adm-input" style={{ maxWidth: 560 }}
            value={note}
            maxLength={2000}
            placeholder={expansionCopy.text("e.g. contractor rolled off, confirmed with the engagement lead")}
            onChange={(e) => setNote(e.target.value)}
          />
        </Card>

        <div style={{ marginTop: 12 }} data-access-reviews-table>
          {expansionCopy.text(reviews !== null && linkedReviewId && !reviews.some((r) => r.id === linkedReviewId) ? (
            <p className="adm-help" data-access-review-linked-missing="true">{expansionCopy.text("The review your notification pointed to is not in this queue. It may already be decided, or it belongs to another workspace.")}</p>
          ) : null)}
          <DataTable<AccessReview>
            columns={closureCopy.columns(columns)}
            rows={orderLinkedFirst((reviews ?? []) as AccessReview[], linkedReviewId)}
            getRowId={(r) => r.id}
            loading={reviews === null}
            ariaLabel={expansionCopy.text("Access reviews")}
            emptyState={
              /* No `failure` branch: the table is not rendered at all when the
                 read was refused, so this only ever describes a genuine
                 emptiness. */
              <EmptyState
                variant="inline"
                title={expansionCopy.text("Nothing to certify")}
                purpose="No access reviews match this filter. Regenerate the queue to re-scan for stale access, unused service accounts and expiring temporary access."
              />
            }
            rowActions={(r) =>
              r.status === "PENDING" || r.status === "IN_PROGRESS" ? (
                <div
                  style={{
                    display: "flex",
                    gap: 4,
                    flexWrap: "wrap",
                    justifyContent: "flex-end",
                  }}
                >
                  {expansionCopy.text(DECISIONS.map((option) => (
                    <Button
                      key={option.decision}
                      variant={option.tone}
                      size="sm"
                      data-access-review-decision={`${r.id}:${option.decision}`}
                      disabled={busyRow === r.id}
                      onClick={() => void decide(r, option)}
                    >
                      {expansionCopy.text(option.label)}
                    </Button>
                  )))}
                </div>
              ) : null
            }
          />
          {/* The queue reads under a server cap the route now reports. A
              certification queue that shows fifty of eighty pending reviews,
              with nothing saying so, is a review somebody signs off as done. */}
          <ResultCount
            shown={(reviews ?? []).length}
            cap={reviewsLimit}
            noun="access review"
            filtered={statusFilter !== ""}
            loading={reviews === null}
            data-testid="admin-access-reviews-count"
          />
        </div>
      </PageSection>
      ))}

      <StepUpModal control={stepUp} />
    </PageShell>
  );
}
