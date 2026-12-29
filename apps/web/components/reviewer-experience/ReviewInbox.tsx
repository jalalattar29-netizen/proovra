"use client";
import { controlText } from "../../lib/customer-control-labels";
import { filterOptionLabel } from "../../lib/filter-option-copy";
import {reviewText} from "../../lib/reviewer-workspace/review-hub-copy";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";

/**
 * THE REVIEW INBOX — `/review` (team remediation stage D).
 *
 * One Inbox with views replaces the "My reviews" console and the separate
 * Queues page (T-065). A view is a queue slice the reviewer-ops queue route
 * serves; the URL (`?view=`) and the highlighted view always agree because the
 * page READS the view from the URL and choosing a view WRITES the URL.
 * `/review/queues?queue=X` redirects to `/review?view=X`.
 *
 *   - Columns: Evidence · Status · Due · Assignee · Actions (the duplicate
 *     Workflow column is gone). Status is the lifecycle word plus ONE
 *     sentence "Needs attention because …" (T-069) in plain status text with
 *     severity tones (T-071); Normal priority says nothing (T-070).
 *   - Due is the governing deadline from the SLA rollup when the row was
 *     scored, else the workflow's due date (T-096).
 *   - Assignee is the server's identity (display name or masked e-mail), the
 *     same rendering as the picker and the lineage (T-086).
 *   - A failed load or a plan refusal shows the alert and Retry only — never
 *     the confirmed-empty copy (T-067).
 *   - The QC line appears only while samples are pending and only where the
 *     QC page opens (T-068). The evidence-request panel lives on Requests
 *     (T-066); Copilot output checks live in Monitoring → Quality (T-080).
 *   - Keyboard: the INBOX_KEYMAP, and the help lists exactly the registered
 *     keys (T-094). Opening a row carries the view, so Back on the Review page
 *     returns here and Next item moves within the view (T-074, T-077).
 *   - Bulk: one bar (the reviewer-ops bulk door, step-up honoured) with
 *     "Assign to…" and coded-value tags that are labelled as tags, never as
 *     decisions (T-082).
 *   - Initial load: the queue page, its signals and the QC count — no console aggregator, no per-row suggestion ranking (T-095).
 */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { REVIEWER_VERDICTS } from "@proovra/shared";

import { apiFetch } from "../../lib/api";
import { formatUserDate } from "../../lib/date";
import { PLAN_REFUSAL_COPY, isPlanRefusal } from "../../lib/feedback/plan-refusal";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { useActiveSpaceId, useCan, usePlanFeatureGate } from "../../lib/platform-context";
import { useOptionalPlatformContext } from "../../lib/platform-context/PlatformContextProvider";
import { recordReference } from "../../lib/short-id";
import { bulkAssign, bulkDecide } from "../../lib/reviewer-workspace/reviewer-api";
import {
  INBOX_EMPTY_COPY,
  INBOX_TITLE,
  INBOX_VIEW_LABELS,
  MORE_INBOX_VIEW_GROUPS,
  INBOX_VIEW_HINTS,
  inboxViewParamIsUnknown,
  primaryInboxViewsFor,
  inboxHref,
  inboxViewFromParams,
  reviewHrefFromInbox,
  type InboxView,
} from "../../lib/reviewer-workspace/inbox-views";
import { INBOX_KEYMAP, useKeymap } from "../../lib/reviewer-workspace/review-keymap";
import {
  isNotablePriority,
  priorityLabel,
  priorityTone,
  reviewLifecycleLabel,
  reviewLifecycleTone,
} from "../../lib/reviewer-workspace/review-status";
import { assigneeLabel } from "../../lib/reviewer-workspace/reviewer-identity";
import { AppListbox } from "../app-primitives/AppListbox";
import { AppStatusText } from "../app-primitives/AppStatusText";
import { Modal } from "../cases-experience/matter-modals/Modal";
import { StepUpModal, useStepUpAction } from "../identity-security/StepUpModal";
import { RuntimeStatusBanner } from "../operational";
import { PageShell } from "../ui";
import { EmptyState } from "../ui/EmptyState";
import { ReviewerShortcutsHelp } from "../../app/(app)/reviewer-ops/components/ReviewerShortcutsHelp";
import { ReviewHubNav, ReviewToolsPanel } from "./ReviewHubNav";
import { ReviewPageHeader } from "./ReviewPageHeader";
import {
  ReviewerBulkOpsBar,
  bulkRequestErrorMessage,
  failedIdsOf,
  normalizeBulkResponse,
  selectionAfterBulk,
  type BulkReport,
  type BulkResult,
} from "./ReviewerBulkOpsBar";
import { ReviewerPickerModal, useReviewerPicker } from "./ReviewerPickerModal";
import { QueueAttentionLine, QueueIntelligenceNotice, useQueueIntelligence } from "./queueIntelligence";
import { isQueueRowActionable, toQueueRows, type QueueRow } from "./queueRow";
import { useReviewDestination } from "./reviewDestination";
import "./review-surfaces.css";

/** First page and each "Load more" (the route caps `limit` at 100). */
const INBOX_PAGE_SIZE = 50;
const EMPTY_ROWS: QueueRow[] = [];
const TAG_NONE_BOUND =
  "None of the selected reviews uses a template, so there is nothing to tag. Choose a template on a review first.";
/** Bulk server cap. */
const BULK_ACTION_CAP = 100;

/** Team experience 2026-11-29 — why a bulk action over the cap sent nothing. */
export function bulkCapMessage(selected: number): string {
  return `Nothing was changed: bulk actions apply to at most ${BULK_ACTION_CAP} reviews at a time, and ${selected} are selected. Clear some of the selection and apply it again.`;
}

export const INBOX_SUBTITLE = "Reviews in this workspace, one view at a time.";

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; rows: QueueRow[]; nextCursor: string | null };

type QcLine = { kind: "none" } | { kind: "pending"; count: number };

type BulkTag = "APPROVE" | "REJECT" | "ESCALATE" | "NEEDS_INFO";

/**
 * T-082 — a coded value is a TAG on the review, never a decision: the bulk
 * options read "Tag: proposed approve", never a bare decision verb.
 */
export const BULK_TAG_LABELS: Readonly<Record<BulkTag, string>> = {
  APPROVE: "Tag: proposed approve",
  REJECT: "Tag: proposed reject",
  ESCALATE: "Tag: proposed escalation",
  NEEDS_INFO: "Tag: needs information",
};
const BULK_TAGS = REVIEWER_VERDICTS.filter((v) => v !== "PENDING") as ReadonlyArray<BulkTag>;

/**
 * F-37 / BEHAVIOUR-SPEC §8 — `/v1/reviewer/bulk/decide` writes the coded
 * assessment only; the control says so and never reads as a decision.
 */
export const BULK_ASSESSMENT_TAG_LABEL = "Set assessment tag";
export const BULK_ASSESSMENT_TAG_HELP = "Tags the assessment only — it does not record a review decision.";

/** A bulk refusal as a person reads it. */
function bulkReasonLabel(code: string | null | undefined): string {
  switch (code) {
    case "NOT_PERMITTED":
    case "FORBIDDEN":
      return "your role cannot do this";
    case "WORKSPACE_NOT_FOUND":
      return "not available in this workspace";
    case "NOT_FOUND":
    case "WORKFLOW_NOT_FOUND":
      return "review not found";
    case "ENTITLEMENT_REQUIRED":
    case "REVIEW_CAPABILITY_NOT_INCLUDED":
      return "not included in this workspace's plan";
    case "ASSIGNEE_NOT_ELIGIBLE":
    case "assignee_not_eligible":
    case "assignee_not_placed":
      return "that reviewer cannot take this review";
    case "WORKFLOW_CLOSED":
    case "workflow_closed":
      return "the review is closed";
    case "SCHEMA_NOT_FOUND":
      return "this review uses no template";
    case "VERDICT_REQUIRED":
      return "this review's template has no recommendation field";
    case "RATE_LIMITED":
      return "too many reviews in one request (at most 100)";
    case "STEP_UP_REQUIRED":
    case "reauth_required":
      return "identity confirmation is required";
    case "NETWORK_ERROR":
      return "the server could not be reached";
    default:
      return "not applied";
  }
}

function evidenceRef(r: QueueRow): string {
  return r.evidenceId ? recordReference("Evidence", r.evidenceId) : recordReference("Review", r.id);
}

function inboxRef(row: QueueRow, locale: string) {
  const ref = evidenceRef(row);
  return locale === "de" ? ref.replace(/^Evidence ref /, "Beweismittel ").replace(/^Review ref /, "Prüfung ").replace(": not available", ": nicht verfügbar") : ref;
}

export function ReviewInbox() {
  const closureCopy = useClosureCopy();
  const router = useRouter();
  const searchParams = useSearchParams();
  const teamId = useActiveSpaceId();
  const view: InboxView = inboxViewFromParams(searchParams);
  // F-30 — an unknown `?view=` is replaced by the default view, so the URL
  // and the highlighted view never silently disagree.
  const unknownView = inboxViewParamIsUnknown(searchParams);
  useEffect(() => {
    if (unknownView) router.replace(inboxHref(null));
  }, [unknownView, router]);

  // Bulk eligibility (TEAM-SPEC R1): the plan's Team review tools + the role.
  const bulkPlanIncluded = usePlanFeatureGate("reviewQueuesIncluded");
  const canBulk = useCan("BULK_ACTIONS");
  const canAssign = useCan("REVIEW_ASSIGN");
  const canDecideRole = useCan("REVIEWER_OPS_ACT");
  const bulkEnabled = bulkPlanIncluded && canBulk;
  const bulkAssignAllowed = bulkEnabled && canAssign;
  const bulkTagAllowed = bulkEnabled && canDecideRole;
  // Closure 2026-11-29 (D-13) — a tag is a coded value: it needs a bound
  // coding schema. Say how many selected reviews have none (known from the
  // queue projection; an older API that omits it is not guessed).

  const platform = useOptionalPlatformContext();
  const viewerUserId = platform?.envelope?.user?.id ?? platform?.envelope?.account?.userId ?? null;

  const activeTeamRef = useRef<string | null>(teamId);
  activeTeamRef.current = teamId;
  const generationRef = useRef(0);
  const [generation, setGeneration] = useState(0);

  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [selectionIndex, setSelectionIndex] = useState(0);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [bulkReport, setBulkReport] = useState<BulkReport | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  // Closure 2026-11-29 (D-11) — the row-assign banner says whether it is a
  // success or a refusal, and can be dismissed; a new view clears it.
  const [banner, setBanner] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [filterText, setFilterText] = useState("");
  const filterRef = useRef<HTMLInputElement | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const picker = useReviewerPicker(teamId);
  const [pickerTarget, setPickerTarget] = useState<null | { kind: "BULK" } | { kind: "ROW"; workflowId: string }>(null);
  const [rowAssignBusy, setRowAssignBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<
    null | { kind: "TAG"; tag: BulkTag } | { kind: "ASSIGN"; assigneeUserId: string; assigneeLabel?: string | null }
  >(null);
  const [tag, setTag] = useState<BulkTag | null>(null);
  const stepUp = useStepUpAction({ teamId });

  // ---- The view's rows ------------------------------------------------------
  const loadPage = useCallback(
    async (cursor: string | null) => {
      if (!teamId) return;
      const requestTeamId = teamId;
      const mine = cursor === null ? ++generationRef.current : generationRef.current;
      const stale = () => requestTeamId !== activeTeamRef.current || mine !== generationRef.current;
      const params = new URLSearchParams({ teamId, queue: view, limit: String(INBOX_PAGE_SIZE) });
      if (cursor) params.set("cursor", cursor);
      try {
        const res = (await apiFetch(`/v1/reviewer-ops/queue?${params.toString()}`, { method: "GET" })) as {
          rows?: ReadonlyArray<unknown>;
          nextCursor?: string | null;
        } | null;
        if (stale()) return;
        const pageRows = toQueueRows(res?.rows);
        const next = typeof res?.nextCursor === "string" && res.nextCursor.length > 0 ? res.nextCursor : null;
        if (cursor === null) {
          setLoad({ kind: "ready", rows: pageRows, nextCursor: next });
          setGeneration(mine);
          setSelectionIndex(0);
        } else {
          setLoad((prev) => {
            if (prev.kind !== "ready") return prev;
            const seen = new Set(prev.rows.map((r) => r.id));
            return { kind: "ready", rows: [...prev.rows, ...pageRows.filter((r) => !seen.has(r.id))], nextCursor: next };
          });
        }
      } catch (err) {
        if (stale()) return;
        const code = (err as { code?: string } | null)?.code;
        const message = isPlanRefusal(err)
          ? PLAN_REFUSAL_COPY
          : code === "NOT_PERMITTED" || code === "FORBIDDEN"
            ? "You do not have permission to view this Inbox view."
            : toSafeUserError(err, { message: "This view could not be loaded. Nothing is shown until it loads." }).message;
        if (cursor === null) {
          // T-067 — a failed first page is an error, never a confirmed-empty view.
          setLoad({ kind: "error", message });
        } else {
          // Closure 2026-11-29 (D-04) — the cursor is KEPT: "Load more" becomes
          // a retry from the same place, and the pages already loaded stay.
          setMoreError(toSafeUserError(err, { message: "More reviews could not be loaded." }).message);
        }
      }
    },
    [teamId, view],
  );

  const reload = useCallback(() => {
    setLoad({ kind: "loading" });
    setMoreError(null);
    void loadPage(null);
  }, [loadPage]);

  /**
   * Closure 2026-11-29 (D-03) — after an assignment or a bulk action, re-read
   * AS MANY rows as were loaded (pages of 100, the route's cap) and swap them
   * in at once: the list keeps its depth, the selection keeps the rows that
   * still exist, and a failed refresh leaves the current list with a note
   * instead of blanking it.
   */
  const loadedCountRef = useRef(0);
  useEffect(() => {
    loadedCountRef.current = load.kind === "ready" ? load.rows.length : 0;
  }, [load]);
  const refreshLoaded = useCallback(async () => {
    if (!teamId) return;
    const requestTeamId = teamId;
    const mine = ++generationRef.current;
    const stale = () => requestTeamId !== activeTeamRef.current || mine !== generationRef.current;
    const target = Math.max(loadedCountRef.current, INBOX_PAGE_SIZE);
    const collected: QueueRow[] = [];
    let cursor: string | null = null;
    try {
      for (let page = 0; page < 20; page += 1) {
        const params = new URLSearchParams({ teamId, queue: view, limit: "100" });
        if (cursor) params.set("cursor", cursor);
        const res = (await apiFetch(`/v1/reviewer-ops/queue?${params.toString()}`, { method: "GET" })) as {
          rows?: ReadonlyArray<unknown>;
          nextCursor?: string | null;
        } | null;
        if (stale()) return;
        const seen = new Set(collected.map((r) => r.id));
        collected.push(...toQueueRows(res?.rows).filter((r) => !seen.has(r.id)));
        cursor = typeof res?.nextCursor === "string" && res.nextCursor.length > 0 ? res.nextCursor : null;
        if (!cursor || collected.length >= target) break;
      }
      setLoad({ kind: "ready", rows: collected, nextCursor: cursor });
      setGeneration(mine);
      setMoreError(null);
      const ids = new Set(collected.map((r) => r.id));
      setSelection((prev) => new Set([...prev].filter((id) => ids.has(id))));
    } catch (err) {
      if (stale()) return;
      setMoreError(toSafeUserError(err, { message: "The list could not be refreshed, so it may be out of date. Reload the view to try again." }).message);
    }
  }, [teamId, view]);

  useEffect(() => {
    setSelection(new Set());
    setBulkResult(null);
    setBulkReport(null);
    setBulkError(null);
    setFilterText("");
    setBanner(null);
    reload();
  }, [reload]);

  // One stable array while loading, so the memos and effects below do not see
  // a "new" row list on every render.
  const rows = useMemo(() => (load.kind === "ready" ? load.rows : EMPTY_ROWS), [load]);
  const uiLocale = closureCopy.locale;
  const visibleRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [inboxRef(r, uiLocale), reviewText(reviewLifecycleLabel(r.status), uiLocale), r.assignee?.displayName ?? "", r.assignee?.maskedEmail ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [rows, filterText, uiLocale]);

  // F-34 — the selection is exactly the selected rows on screen: ids that
  // left the view after a refresh (or are hidden by the filter) are pruned,
  // so the count and a bulk call never include a row the reviewer cannot see.
  // Only a loaded view prunes; a reload in flight keeps the selection.
  const loaded = load.kind === "ready";
  useEffect(() => {
    if (!loaded) return;
    const visible = new Set(visibleRows.map((r) => r.id));
    setSelection((s) => {
      let changed = false;
      const next = new Set<string>();
      s.forEach((id) => {
        if (visible.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : s;
    });
  }, [loaded, visibleRows]);

  const rowIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const { state: intelligence, refresh: refreshIntelligence } = useQueueIntelligence(
    teamId,
    rowIds,
    activeTeamRef,
    `${view}|${generation}`,
  );

  // ---- QC line (T-068) -------------------------------------------------------
  const qcDestination = useReviewDestination("workspace.review_qc", { label: "Open QC samples" });
  const qcOpens = qcDestination?.kind === "link";
  const [qc, setQc] = useState<QcLine>({ kind: "none" });
  useEffect(() => {
    setQc({ kind: "none" });
    if (!teamId || !qcOpens) return;
    let cancelled = false;
    const requestTeamId = teamId;
    apiFetch(`/v1/reviewer-ops/qc/pending-count?teamId=${encodeURIComponent(teamId)}`, { method: "GET" })
      .then((res: { pendingCount?: unknown }) => {
        if (cancelled || requestTeamId !== activeTeamRef.current) return;
        const n = typeof res?.pendingCount === "number" && Number.isFinite(res.pendingCount) ? res.pendingCount : 0;
        setQc(n > 0 ? { kind: "pending", count: n } : { kind: "none" });
      })
      // A refusal or a failure is not a reason to show anything here: QC has
      // its own page and section. No link into a refusal (T-068).
      .catch(() => {
        if (!cancelled) setQc({ kind: "none" });
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, qcOpens]);

  // ---- Navigation ------------------------------------------------------------
  const goToView = useCallback(
    (next: InboxView) => {
      router.push(inboxHref(next));
    },
    [router],
  );
  const openRow = useCallback(
    (row: QueueRow | undefined, focus = false) => {
      if (!row) return;
      router.push(reviewHrefFromInbox(row.id, view, { focus }));
    },
    [router, view],
  );

  // ---- Assign ------------------------------------------------------------------
  const openPicker = (target: { kind: "BULK" } | { kind: "ROW"; workflowId: string }) => {
    setPickerTarget(target);
    void picker.open();
  };
  const closePicker = () => {
    picker.close();
    setPickerTarget(null);
  };
  async function runRowAssign(workflowId: string, assigneeUserId: string) {
    if (!teamId) return;
    setRowAssignBusy(true);
    try {
      // T-036 (stage B) — assignment is not a step-up action.
      await apiFetch(`/v1/reviewer-ops/reviews/${encodeURIComponent(workflowId)}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId, assignedToUserId: assigneeUserId, note: null }),
      });
      setBanner({ tone: "ok", text: "Reviewer assigned." });
      closePicker();
      void refreshLoaded();
    } catch (err) {
      setBanner({ tone: "error", text: toSafeUserError(err, { message: "Could not assign reviewer." }).message });
      closePicker();
    } finally {
      setRowAssignBusy(false);
    }
  }
  const rowAssignable = (r: QueueRow) => canAssign && !r.assignedToUserId && isQueueRowActionable(r);

  /**
   * F-34 / F-37 — the Inbox's own bulk calls (assessment tag, assign to a
   * chosen reviewer) report exactly like the bar's: counts in the live
   * region, failed rows named with their reason, succeeded rows leave the
   * selection, failed rows stay selected, and "Retry failed" re-sends only
   * those ids with the same action. A whole-call refusal is an alert that
   * nothing was changed — never a success line.
   */
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  async function runBulk(confirmation: NonNullable<typeof pendingConfirm>, onlyIds?: ReadonlyArray<string>) {
    const ids = onlyIds ? Array.from(onlyIds) : Array.from(selectionRef.current);
    if (ids.length === 0) return;
    // Team experience 2026-11-29 — the server takes at most 100 reviews per
    // bulk request. Sending only the first 100 silently left the rest
    // undone; the reviewer is told instead, and nothing is sent.
    if (ids.length > BULK_ACTION_CAP) {
      setPendingConfirm(null);
      setBulkError(bulkCapMessage(ids.length));
      return;
    }
    const label =
      confirmation.kind === "TAG" ? `${BULK_ASSESSMENT_TAG_LABEL} (${BULK_TAG_LABELS[confirmation.tag]})` : "Assign";
    setBulkError(null);
    setBulkReport(null);
    setBulkResult(null);
    setBulkBusy(true);
    let res: unknown;
    try {
      if (confirmation.kind === "TAG") {
        res = await stepUp.runStepUpAction((headers) =>
          bulkDecide({ verdict: confirmation.tag, workflowIds: ids, teamId }, { headers, rethrowChallenges: true }),
        );
      } else {
        res = await bulkAssign({ assigneeUserId: confirmation.assigneeUserId, workflowIds: ids, teamId });
      }
    } catch (err) {
      setBulkError(bulkRequestErrorMessage(err));
      return;
    } finally {
      setBulkBusy(false);
      setPendingConfirm(null);
    }
    const r = res as { denial?: unknown } | null;
    if (r && typeof r === "object" && typeof r.denial === "string" && r.denial) {
      // The client folds a 4xx refusal into `{ denial }`: nothing was changed.
      setBulkError(`Nothing was changed: ${label} was refused — ${bulkReasonLabel(r.denial)}.`);
      return;
    }
    const result = normalizeBulkResponse(res, ids, (code) => bulkReasonLabel(code));
    const failedIds = failedIdsOf(result, ids);
    setBulkResult(result);
    setBulkReport({
      label,
      result,
      retry: failedIds.length > 0 ? () => runBulk(confirmation, failedIds) : null,
    });
    setSelection(selectionAfterBulk(selectionRef.current, ids, result));
    void refreshLoaded();
  }

  // ---- Keyboard (T-094) --------------------------------------------------------
  const keyHandlers = useMemo(
    () => ({
      next: () => setSelectionIndex((i) => Math.min(i + 1, Math.max(visibleRows.length - 1, 0))),
      previous: () => setSelectionIndex((i) => Math.max(i - 1, 0)),
      open: () => openRow(visibleRows[selectionIndex]),
      focus: () => openRow(visibleRows[selectionIndex], true),
      ...(canAssign
        ? {
            assign: () => {
              const row = visibleRows[selectionIndex];
              if (row && rowAssignable(row)) openPicker({ kind: "ROW", workflowId: row.id });
            },
          }
        : {}),
      filter: () => filterRef.current?.focus(),
      help: () => setHelpOpen((o) => !o),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleRows, selectionIndex, canAssign, openRow],
  );
  const dialogOpen = helpOpen || pickerTarget !== null || pendingConfirm !== null;
  const helpRows = useKeymap(INBOX_KEYMAP, keyHandlers, !dialogOpen || helpOpen);

  const tagUnbound = useMemo(() => {
    const chosen = rows.filter((r) => selection.has(r.id));
    const unbound = chosen.filter((r) => r.codingSchemaBound === false).length;
    return { count: unbound, all: chosen.length > 0 && unbound === chosen.length };
  }, [rows, selection]);

  // ---- Render ------------------------------------------------------------------
  const header = <ReviewPageHeader title={reviewText(INBOX_TITLE, uiLocale)} subtitle={reviewText(INBOX_SUBTITLE, uiLocale)} />;

  if (!teamId) {
    return (
      <PageShell className="review-inbox" header={header}>
        <ReviewHubNav active="inbox" />
        <section className="app-panel">
          <div className="app-panel__body"><p role="status" className="app-field-help" data-workspace-loading>{closureCopy.text("Loading workspace…")}</p></div>
        </section>
      </PageShell>
    );
  }

  const selectable = bulkEnabled;
  const allIds = visibleRows.map((r) => r.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));

  return (
    <PageShell className="review-inbox review-launcher-clearance" data-review-inbox data-inbox-view={view} header={header}>
      <ReviewHubNav active="inbox" />
      <RuntimeStatusBanner requires={["reviewAutomation"]} />

      {/* T-065 / F-10 — the views. The URL decides which one is highlighted. */}
      <InboxViewNav view={view} canAssign={canAssign} onChoose={goToView} />

      {qc.kind === "pending" && qcDestination?.kind === "link" ? (
        <p className="app-field-help review-inline-line" data-inbox-qc-line={qc.count}>
          {qc.count}{closureCopy.text(" quality-control sample")}{qc.count === 1 ? closureCopy.text(" is") : closureCopy.text("s are")}{closureCopy.text(" waiting for a verdict ·")}{" "}
          <Link href={qcDestination.href} className="app-ghost-action" data-inbox-qc-link>{closureCopy.text("Open quality control")}</Link>
        </p>
      ) : null}

      {view === "AWAITING_ADJUDICATION" ? (
        <ChallengedDecisionsHint />
      ) : null}

      {banner ? (
        <div
          className={banner.tone === "error" ? "app-alert app-alert--danger" : "app-alert app-alert--ok"}
          role={banner.tone === "error" ? "alert" : "status"}
          data-inbox-banner={banner.tone}
        >
          {banner.text}{" "}
          <button type="button" className="app-ghost-action" onClick={() => setBanner(null)} data-inbox-banner-dismiss>{closureCopy.text("Dismiss")}</button>
        </div>
      ) : null}

      {load.kind === "loading" ? (
        <p className="app-field-help" aria-live="polite" data-inbox-loading>{closureCopy.text("Loading ")}{uiLocale === "de" ? reviewText(INBOX_VIEW_LABELS[view], uiLocale) : INBOX_VIEW_LABELS[view].toLowerCase()}{closureCopy.text("…")}</p>
      ) : null}

      {load.kind === "error" ? (
        <div className="app-alert app-alert--danger" role="alert" data-inbox-load-error>
          {load.message}{" "}
          <button type="button" className="app-secondary-action" data-inbox-retry onClick={reload}>{closureCopy.text("Retry")}</button>
        </div>
      ) : null}

      {load.kind === "ready" ? (
        <>
          <div className="review-toolbar review-inbox__filter">
            <input
              ref={filterRef}
              type="search"
              className="app-input"
              placeholder={closureCopy.text("Filter loaded reviews (press /)")}
              aria-label={closureCopy.text("Filter the loaded reviews in this view")}
              aria-describedby="inbox-filter-scope"
              value={filterText}
              onChange={(e) => {
                setFilterText(e.target.value);
                setSelectionIndex(0);
              }}
              data-inbox-filter
            />
            <span className="app-field-help" data-inbox-count id="inbox-filter-scope">
              {visibleRows.length}{closureCopy.text(" shown")}{load.nextCursor ? closureCopy.text(" · the filter covers loaded reviews only; load more to include the rest") : ""}
            </span>
          </div>

          <QueueIntelligenceNotice state={intelligence} onRetry={refreshIntelligence} />

          {bulkError ? (
            <p role="alert" className="app-alert app-alert--danger" data-inbox-bulk-error>
              {bulkError}
            </p>
          ) : null}

          <ReviewerBulkOpsBar
            teamId={teamId}
            selection={selection}
            callerUserId={viewerUserId}
            enabled={bulkEnabled}
            onClearSelection={() => setSelection(new Set())}
            onSelectionChange={(next) => setSelection(new Set(next))}
            onMutated={reload}
            onResult={setBulkResult}
            hasRows={visibleRows.length > 0}
            report={bulkReport}
            onReport={setBulkReport}
            busy={bulkBusy}
            runStepUpAction={stepUp.runStepUpAction}
            rowLabel={(id) => {
              const row = rows.find((r) => r.id === id);
              return row ? inboxRef(row, uiLocale) : uiLocale === "de" ? "Eine Prüfung" : "A review";
            }}
            extraActions={
              <>
                {bulkAssignAllowed ? (
                  <button
                    type="button"
                    className="app-secondary-action"
                    data-inbox-bulk-assign
                    onClick={() => openPicker({ kind: "BULK" })}
                  >{closureCopy.text("Assign to…")}</button>
                ) : null}
                {bulkTagAllowed ? (
                  <span className="review-bulk-code" data-inbox-bulk-tag-group>
                    <AppListbox<BulkTag>
                      value={tag}
                      ariaLabel={closureCopy.text("Assessment tag")}
                      placeholder={closureCopy.text("Assessment tag")}
                      options={BULK_TAGS.map((t) => ({ value: t, label: filterOptionLabel(BULK_TAG_LABELS[t], closureCopy.locale) }))}
                      onChange={(t) => setTag(t)}
                      triggerProps={{ "data-inbox-bulk-tag-select": "" }}
                    />
                    <button
                      type="button"
                      className="app-secondary-action"
                      data-inbox-bulk-tag-apply
                      disabled={tag === null || bulkBusy || tagUnbound.all}
                      data-disabled-reason={tagUnbound.all ? TAG_NONE_BOUND : undefined}
                      title={tagUnbound.all ? TAG_NONE_BOUND : tag === null ? closureCopy.text("Choose an assessment tag first.") : BULK_ASSESSMENT_TAG_HELP}
                      aria-describedby="inbox-bulk-tag-help"
                      onClick={() => {
                        if (tag) setPendingConfirm({ kind: "TAG", tag });
                      }}
                    >
                      {BULK_ASSESSMENT_TAG_LABEL}
                    </button>
                    <span id="inbox-bulk-tag-help" className="app-field-help review-bulk-code__help" data-inbox-bulk-tag-help>
                      {tagUnbound.all
                        ? TAG_NONE_BOUND
                        : tagUnbound.count > 0
                          ? closureCopy.text(`${BULK_ASSESSMENT_TAG_HELP} ${tagUnbound.count} of the selected reviews ${tagUnbound.count === 1 ? "has" : "have"} no template and will not change.`)
                          : BULK_ASSESSMENT_TAG_HELP}
                    </span>
                  </span>
                ) : null}
              </>
            }
          />

          {visibleRows.length === 0 ? (
            <section className="app-panel" data-inbox-empty={view}>
              <EmptyState
                title={filterText.trim() ? closureCopy.text("No reviews in this view match the filter.") : reviewText(INBOX_EMPTY_COPY[view], uiLocale)}
                purpose={
                  filterText.trim()
                    ? "Clear the filter to see every review in this view."
                    : "Choose another view above to see other reviews."
                }
              />
            </section>
          ) : (
            <div className="app-table-surface" data-ui-datatable-scroll>
              <table
                className="app-table review-rows review-cards-900"
                data-responsive
                data-inbox-table
                data-review-selectable={selectable ? "true" : "false"}
              >
                <thead>
                  <tr>
                    {selectable ? (
                      <th>
                        <input
                          type="checkbox"
                          className="app-checkbox"
                          aria-label={closureCopy.text("Select every review shown")}
                          data-inbox-select-all
                          checked={allSelected}
                          onChange={() => setSelection(allSelected ? new Set() : new Set(allIds))}
                        />
                      </th>
                    ) : null}
                    <th>{closureCopy.text("Evidence")}</th>
                    <th>{closureCopy.text("Status")}</th>
                    <th>{closureCopy.text("Due")}</th>
                    <th>{closureCopy.text("Assignee")}</th>
                    <th>
                      <span className="app-visually-hidden">{closureCopy.text("Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((r, idx) => {
                    const scored = intelligence.kind === "READY" ? intelligence.byWorkflowId.get(r.id) : undefined;
                    const escalationShown = Boolean(scored?.escalationState?.activeEscalationId);
                    const showLifecycle = !(r.status.toUpperCase() === "ESCALATED" && escalationShown);
                    // T-096 — the governing deadline when the row was scored.
                    const due = scored?.slaState?.dueAtUtc ?? r.dueAt;
                    const outcome = bulkResult?.items.find((i) => i.workflowId === r.id) ?? null;
                    const href = reviewHrefFromInbox(r.id, view);
                    return (
                      <tr data-closure-ui={closureCopy.locale}
                        key={r.id}
                        data-inbox-row={r.id}
                        data-selected={idx === selectionIndex ? "true" : "false"}
                        data-review-row-selected={selection.has(r.id) ? "true" : undefined}
                        data-inbox-row-outcome={outcome ? (outcome.ok ? "ok" : "failed") : undefined}
                      >
                        {selectable ? (
                          <td data-review-cell="check" data-label="">
                            <input
                              type="checkbox"
                              className="app-checkbox"
                              aria-label={closureCopy.text(`Select review of ${inboxRef(r, uiLocale)}`)}
                              data-inbox-row-checkbox={r.id}
                              checked={selection.has(r.id)}
                              onChange={() =>
                                setSelection((s) => {
                                  const next = new Set(s);
                                  if (next.has(r.id)) next.delete(r.id);
                                  else next.add(r.id);
                                  return next;
                                })
                              }
                            />
                          </td>
                        ) : null}
                        <td data-review-cell="ref" data-label={controlText("Evidence", uiLocale)}>
                          <Link href={href} className="review-rows__ref" data-inbox-row-ref={r.id}>
                            {inboxRef(r, uiLocale)}
                          </Link>
                        </td>
                        <td data-review-cell="status" data-label="Status">
                          <span className="review-status-cell">
                            <span className="app-status-text-row">
                              {showLifecycle ? (
                                <AppStatusText tone={reviewLifecycleTone(r.status)} data-inbox-row-status={r.status}>
                                  {reviewText(reviewLifecycleLabel(r.status), uiLocale)}
                                </AppStatusText>
                              ) : null}
                              {isNotablePriority(r.priority) ? (
                                <AppStatusText tone={priorityTone(r.priority)} data-inbox-row-priority={r.priority}>
                                  {reviewText(priorityLabel(r.priority), uiLocale)}
                                </AppStatusText>
                              ) : null}
                            </span>
                            <QueueAttentionLine intelligence={scored} />
                          </span>
                        </td>
                        <td data-review-cell="due" data-label={controlText("Due", uiLocale)}>
                          <span className="app-table__muted" data-inbox-row-due>
                            {due ? formatUserDate(due) : closureCopy.text("No deadline")}
                          </span>
                        </td>
                        <td data-review-cell="assignee" data-label={controlText("Assignee", uiLocale)}>
                          <span className="app-table__muted" data-inbox-row-assignee={r.id}>
                            {uiLocale === "de" && !r.assignedToUserId ? "Nicht zugewiesen"
                              : uiLocale === "de" && viewerUserId === r.assignedToUserId ? "Sie"
                              : uiLocale === "de" && !r.assignee?.displayName?.trim() && !r.assignee?.maskedEmail?.trim() ? "Mitglied"
                              : assigneeLabel(r.assignedToUserId, r.assignee, viewerUserId)}
                          </span>
                        </td>
                        <td data-review-cell="actions" data-label="">
                          <div className="app-table__actions">
                            <Link href={href} className="app-ghost-action" data-row-action="open" data-inbox-row-open={r.id}>{closureCopy.text("Open")}</Link>
                            {rowAssignable(r) ? (
                              <button
                                type="button"
                                className="app-secondary-action"
                                data-row-action="assign"
                                data-inbox-row-assign={r.id}
                                disabled={rowAssignBusy}
                                onClick={() => openPicker({ kind: "ROW", workflowId: r.id })}
                              >{closureCopy.text("Assign")}</button>
                            ) : null}
                            {outcome && !outcome.ok ? (
                              <AppStatusText tone="amber" data-inbox-row-not-applied>{closureCopy.text("Not applied")}{outcome.message ? `: ${outcome.message}` : ""}
                              </AppStatusText>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {load.nextCursor || moreError ? (
            <div className="review-toolbar" data-inbox-load-more-wrap>
              {load.nextCursor ? (
                <button
                  type="button"
                  className="app-secondary-action"
                  data-inbox-load-more
                  disabled={loadingMore}
                  aria-busy={loadingMore || undefined}
                  onClick={() => {
                    if (!load.nextCursor) return;
                    setLoadingMore(true);
                    setMoreError(null);
                    void loadPage(load.nextCursor).finally(() => setLoadingMore(false));
                  }}
                >
                  {loadingMore ? closureCopy.text("Loading…") : moreError ? closureCopy.text("Retry loading more") : closureCopy.text("Load more")}
                </button>
              ) : null}
              {moreError ? (
                <span role="alert" className="app-field-error" data-inbox-load-more-error>
                  {moreError}
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      <ReviewToolsPanel />

      <ReviewerShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} rows={helpRows} variant="console" />

      {picker.state && pickerTarget ? (
        <ReviewerPickerModal
          state={picker.state}
          title={pickerTarget.kind === "ROW" ? closureCopy.text("Assign reviewer") : closureCopy.text("Assign the selected reviews to")}
          busy={rowAssignBusy}
          onRetry={() => void picker.open()}
          onCancel={closePicker}
          onSelect={(userId) => {
            if (pickerTarget.kind === "ROW") {
              void runRowAssign(pickerTarget.workflowId, userId);
              return;
            }
            // Closure 2026-11-29 (D-12) — keep the chosen reviewer's name for the confirmation.
            const chosen = picker.state?.kind === "READY" ? picker.state.reviewers.find((r) => r.userId === userId) : undefined;
            closePicker();
            setPendingConfirm({
              kind: "ASSIGN",
              assigneeUserId: userId,
              assigneeLabel: chosen?.displayName ?? chosen?.maskedEmail ?? null,
            });
          }}
        />
      ) : null}

      {pendingConfirm ? (
        <BulkConfirmModal
          confirmation={pendingConfirm}
          count={selection.size}
          onCancel={() => setPendingConfirm(null)}
          onConfirm={() => runBulk(pendingConfirm)}
        />
      ) : null}

      <StepUpModal control={stepUp} />
    </PageShell>
  );
}


/**
 * Team experience 2026-11-29 — the Inbox view control, ONE control at every
 * width: the primary views as tabs (two, or three for a member who may act on
 * others' reviews — they fit at 390 px and wrap at 200 % zoom) and a single
 * "More views" menu holding every other view, each with a one-line
 * explanation. The active view is always visible: a primary tab carries
 * aria-current and the accent rule; a secondary view turns the menu trigger
 * into "More views · <view>" with the same rule. Every view is still a URL
 * (`?view=`), so refresh and Back/Forward keep it.
 */
export function InboxViewNav({
  view,
  canAssign,
  onChoose,
}: {
  view: InboxView;
  canAssign: boolean;
  onChoose: (view: InboxView) => void;
}) {
  const closureCopy = useClosureCopy();
  const primary = primaryInboxViewsFor(canAssign);
  const secondaryActive = !primary.includes(view);
  const options = MORE_INBOX_VIEW_GROUPS.flatMap((g) =>
    g.views.map((v) => ({ value: v, label: reviewText(INBOX_VIEW_LABELS[v], closureCopy.locale), description: `${reviewText(g.label, closureCopy.locale)} · ${reviewText(INBOX_VIEW_HINTS[v], closureCopy.locale)}` })),
  );
  return (
    <div data-closure-ui={closureCopy.locale} className="review-view-nav" data-inbox-views>
      <nav className="app-tabs review-view-tabs" aria-label={closureCopy.text("Inbox views")} data-inbox-view-tabs>
        {primary.map((v) => {
          const active = v === view;
          return (
            <Link
              key={v}
              href={inboxHref(v)}
              className={active ? "app-tab is-active" : "app-tab"}
              aria-current={active ? "page" : undefined}
              data-inbox-view-tab={v}
            >
              {reviewText(INBOX_VIEW_LABELS[v], closureCopy.locale)}
            </Link>
          );
        })}
      </nav>
      <AppListbox<InboxView>
        className={secondaryActive ? "review-view-nav__more is-active" : "review-view-nav__more"}
        value={secondaryActive ? view : null}
        ariaLabel={secondaryActive ? closureCopy.text(`More views: ${reviewText(INBOX_VIEW_LABELS[view], closureCopy.locale)} (current view)`) : closureCopy.text("More views")}
        placeholder={closureCopy.text("More views")}
        options={options}
        renderValue={(opt) => (opt ? <>{closureCopy.locale !== "de" && closureCopy.text("More views · ")}<strong>{opt.label}</strong></> : closureCopy.text("More views"))}
        onChange={(v) => onChoose(v)}
        triggerProps={{
          "data-inbox-more-views": "",
          "data-inbox-more-views-active": secondaryActive ? "true" : "false",
        }}
      />
    </div>
  );
}

/** T-081 — the Conflicts view names its sibling: filed challenges. */
function ChallengedDecisionsHint() {
  const closureCopy = useClosureCopy();
  const d = useReviewDestination("workspace.review_disagreements", { label: "Challenged decisions" });
  return (
    <p data-closure-ui={closureCopy.locale} className="app-field-help review-inline-line" data-inbox-conflicts-hint>{closureCopy.text("Conflicts are reviews whose first and second reviews reached different outcomes; they wait for adjudication.")}{d?.kind === "link" ? (
        <>
          {" "}{closureCopy.text("Decisions a reviewer formally challenged are under")}{" "}
          <Link href={d.href} className="app-ghost-action" data-inbox-challenged-link>{closureCopy.text("Challenged decisions")}</Link>{closureCopy.text(".")}</>
      ) : null}
    </p>
  );
}

function BulkConfirmModal({
  confirmation,
  count,
  onConfirm,
  onCancel,
}: {
  confirmation: { kind: "TAG"; tag: BulkTag } | { kind: "ASSIGN"; assigneeUserId: string; assigneeLabel?: string | null };
  count: number;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  const closureCopy = useClosureCopy();
  const [applying, setApplying] = useState(false);
  return (
    <Modal
      open
      title={
        confirmation.kind === "TAG"
          ? closureCopy.text(`${BULK_ASSESSMENT_TAG_LABEL} (${BULK_TAG_LABELS[confirmation.tag]}) on ${count} reviews?`)
          : closureCopy.text(`Assign ${count} reviews to ${confirmation.assigneeLabel ?? "the chosen reviewer"}?`)
      }
      onClose={onCancel}
      dismissDisabled={applying}
      testid="inbox-bulk-confirm"
      footer={
        <>
          <button type="button" className="app-secondary-action" disabled={applying} onClick={onCancel} data-inbox-bulk-cancel>{closureCopy.text("Cancel")}</button>
          <button
            type="button"
            className="app-primary-action"
            disabled={applying}
            aria-busy={applying || undefined}
            data-inbox-bulk-confirm
            onClick={() => {
              if (applying) return;
              setApplying(true);
              void onConfirm().finally(() => setApplying(false));
            }}
          >
            {applying ? closureCopy.text("Applying…") : closureCopy.text("Apply")}
          </button>
        </>
      }
    >
      <p className="app-field-help" data-inbox-bulk-confirm-kind={confirmation.kind}>
        {confirmation.kind === "TAG"
          ? closureCopy.text(`${BULK_ASSESSMENT_TAG_HELP} No review is approved, rejected, escalated or closed.`)
          : closureCopy.text(`Each selected review is assigned to ${confirmation.assigneeLabel ?? "the reviewer you chose"}. The audit trail records every outcome.`)}
      </p>
    </Modal>
  );
}
