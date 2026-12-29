"use client";
import { inspectorText } from "../../../../lib/reviewer-workspace/inspector-copy";
import {usePublicCompletionCopy as useExpansionCopy} from "../../../../lib/public-completion-copy/use-public-completion-copy";
import { PLAN_REFUSAL_COPY, isPlanRefusal } from "../../../../lib/feedback/plan-refusal";
import { AppListbox } from "../../../../components/app-primitives/AppListbox";
import { toSafeUserError } from "../../../../lib/feedback/toSafeUserError";

/**
 * Phase 25 — Review Workspace (single review).
 *
 * Full-page reviewer workspace surface. Loads `/workspace/:workflowId`,
 * shows lifecycle / SLA / escalation panels and the reviewer action surface.
 *
 * TEAM-UI-SPEC §2 (round 3) — ONE decision-entry flow. The "Record decision"
 * panel is the only place a verdict (FIRST, SECOND) or an adjudication is
 * entered; it posts `POST /v1/reviewer-ops/workspace/:id/decisions` through the
 * shared step-up flow. The standalone Approve / Reject / Request information
 * buttons and their dialogs are gone. The "Next step" panel offers one
 * contextual primary and only the secondary actions the server allows.
 *
 * Actions come from the server's `viewer.actions` (who may do what now, and
 * why not); the old lifecycle-only rule is a fallback for an API that does
 * not send them. Decision copy comes from the server's `outcome`, so a FIRST
 * decision under a second-review requirement never reads as an approval.
 * After any action the workspace AND the decision lineage / notes panels
 * reload, and a lineage decision reloads the workspace.
 *
 * Wording: operator-safe only. Approvals and rejections are INTERNAL review
 * decisions. Never composes legal / forensic overclaim phrases.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";

import { apiFetch } from "../../../../lib/api";
import { formatUserDateTime } from "../../../../lib/date";
import { useActiveSpaceId, useOptionalPlatformContext } from "../../../../lib/platform-context";
import { reviewLocationOffer } from "../../../../lib/reviewer-workspace/review-location-offer";
import { PageRouteGate } from "../../../../components/navigation/PageRouteGate";
// Phase G3.2 — Presence + collision wiring for the reviewer
// inspector. Mirrors the evidence detail page's presence surfacing
// so reviewers see when a peer is acting on the same workflow + when
// the workflow has moved under them.
import { PresenceIndicator } from "../../../../components/presence/PresenceIndicator";
import { CollisionWarning } from "../../../../components/presence/CollisionWarning";
import {
  StepUpModal,
  isStepUpCancelled,
  stepUpCancelMessage,
  useStepUpAction,
} from "../../../../components/identity-security/StepUpModal";
import { ReviewerCopilotPanel } from "../../../../components/ai-copilot/ReviewerCopilotPanel";
import { useCopilotAvailability } from "../../../../lib/ai/copilot-availability";
import {
  ReviewerReasonModal,
  type ReviewerReasonKind,
} from "../components/ReviewerReasonModal";
// Batch J — POST /v1/reviewer/work/:workflowId/bind-schema (coding fields
// only appear once a review is bound to a published schema).
import { ReviewerShortcutsHelp } from "../components/ReviewerShortcutsHelp";
import {
  escalationSummaryText,
  governingDeadlineText,
  presentDeadlines,
  type SlaDimensionWire,
} from "../../../../lib/reviewer-workspace/sla-presentation";
import { PageShell } from "../../../../components/ui/PageShell";
// TEAM-UI-SPEC (structure) — the one review page header, with the back link
// to the Inbox view the review was opened from (T-074) above the title.
import {
  ReviewPageHeader,
  type ReviewPageHeaderBack,
} from "../../../../components/reviewer-experience/ReviewPageHeader";
import "../../../../components/reviewer-experience/review-surfaces.css";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { identifierLabel, notRecordedMessage } from "@proovra/shared";
import { recordReference } from "../../../../lib/short-id";
import { AppStatusText } from "../../../../components/app-primitives/AppStatusText";
import {
  deadlineKindTone,
  escalationSeverityTone,
  isNotablePriority,
  priorityLabel,
  priorityTone,
  reviewLifecycleTone,
} from "../../../../lib/reviewer-workspace/review-status";
import { reviewerIdentityLabel } from "../../../../lib/reviewer-workspace/reviewer-identity";
import {
  inboxViewFromParams,
  isInboxView,
  reviewBackTarget,
  reviewHrefFromInbox,
  type InboxView,
} from "../../../../lib/reviewer-workspace/inbox-views";
import { REVIEW_PAGE_KEYMAP, useKeymap } from "../../../../lib/reviewer-workspace/review-keymap";
import { toQueueRows } from "../../../../components/reviewer-experience/queueRow";
import { ReviewEvidencePreview } from "../../../../components/reviewer-experience/ReviewEvidencePreview";
import { ReviewCodingSection } from "../../../../components/reviewer-experience/ReviewCodingSection";
import { ChallengeDecision } from "../../../../components/reviewer-experience/ChallengeDecision";
import { EVIDENCE_LIBRARY_LEGAL_BOUNDARY } from "../../evidence/lib/evidence-library-formatters";
import { CopyIdButton } from "./_components/CopyIdButton";
import { DECISION_ANCHOR_ID, InspectorActions } from "./_components/InspectorActions";
import {
  type CodedAssessment,
  type DecisionFocusRequest,
  type DecisionSubmitBody,
  type DecisionSubmitResult,
} from "./_components/DecisionPanel";
import {
  ReviewerDecisionLineagePanel,
  decisionRefusal,
  refusalMessage,
  reviewerName,
  type DecisionsSummary,
} from "./_components/DecisionLineagePanel";
import {
  ArchiveDialog,
  EscalateDialog,
  LeaveUnsavedCodingDialog,
  REQUEST_INDEPENDENT_REVIEW_SUCCESS,
  ReassignDialog,
  RequestIndependentReviewDialog,
  type EscalateInput,
} from "./_components/InspectorDialogs";
import {
  CODING_UNSAVED_EVENT,
  beginCodingSubmission,
  codingHoldMessage,
  hasUnsavedCoding,
} from "../../../../components/reviewer-workspace/CodingPanel";
import { fetchCodingState } from "../../../../lib/reviewer-workspace/reviewer-api";
import { HandoffBanner, MembersAccessLink, handoffAwaitsManager, type ReviewHandoff } from "./_components/HandoffBanner";
import {
  VERDICT_ACTION,
  VERDICT_CHOICES,
  deriveActions,
  describeOutcome,
  lifecycleLabel,
  nextStepPrimary,
  type ActionMap,
  type DecisionOutcome,
  type LifecycleActionKind,
  type LifecycleState,
  type SlaState,
  type Viewer,
  type ViewerActionName,
} from "./_components/inspector-model";

type WorkspaceResponse = {
  projection: {
    workflowId: string;
    evidenceId: string;
    /** Optional readable evidence name, when the API projects one. */
    evidenceTitle?: string | null;
    lifecycleState: LifecycleState;
    assignedToUserId: string | null;
    /** Optional readable assignee name, when the API projects one. */
    assignedToDisplayName?: string | null;
    /** T-086 — the assignee's masked e-mail, when the API projects one. */
    assignedToMaskedEmail?: string | null;
    assignedAtUtc: string | null;
    priority: string;
    slaPausedAtUtc: string | null;
    pausedReason: string | null;
    slaRollupState: SlaState;
    slaDimensions: Array<SlaDimensionWire & { state: SlaState }>;
  };
  openEscalation: null | {
    id: string;
    reason: string;
    severity: string;
    status: string;
    safeSummary: string;
    createdAt: string;
    assignedToUserId: string | null;
  };
  /** unit: escalations — how many are active on this review (T-049). */
  activeEscalationCount?: number;
  /** Kept by the API for compatibility; the page renders `viewer.actions`. */
  allowedLifecycleTransitions: LifecycleState[];
  /**
   * Who may do what now, computed by the server from lifecycle, role,
   * assignment, stage and independence. Optional: an older API omits it and
   * the page falls back to the lifecycle-only rule.
   */
  viewer?: Viewer | null;
  /**
   * TEAM-SPEC R3 — the second-review / adjudication handoff (who recorded the
   * first review, whether anyone eligible exists, staffing). Optional: an
   * older API omits it and no banner is shown.
   */
  handoff?: ReviewHandoff | null;
  /**
   * The opaque analysis revision for this review's evidence.
   *
   * Optional so an older API degrades to a panel that offers no selection
   * rather than one that selects records nobody can say are current.
   */
  analysisRevision?: string | null;
  // Phase B-2 — additive governance signals from the workspace
  // endpoint. Optional so older API versions degrade gracefully.
  governance?: {
    legalHold: {
      activeCount: number;
      mostRecent: null | {
        id: string;
        title: string;
        placedAtUtc: string;
      };
    };
    requiresRedaction: boolean;
    requiresRedactionFieldCount: number;
  };
};

/**
 * The reviewer-ops lifecycle actions this page can POST.
 *
 * A CLOSED set, matching the registered
 * `POST /v1/reviewer-ops/reviews/:workflowId/<action>` routes one-for-one. Typed
 * as a union rather than `string` so the call site resolves statically: the
 * route-consumer analyzer can then prove exactly which routes this page
 * consumes instead of reporting an unresolvable dynamic call.
 *
 * TEAM-UI-SPEC §2 — approve / reject / request-info are no longer posted from
 * here: every verdict goes through the decisions route.
 */
type ReviewerOpsAction = "start" | "pause" | "resume" | "response-received";

/** Stable (module-level) so the reassign dialog's load effect does not refire. */
function reassignRefusalMessage(err: unknown): string {
  return refusalMessage(err, "The review could not be reassigned. Nothing was changed.");
}

const STEP_UP_CANCELLED = "Identity confirmation was cancelled. Nothing was recorded.";

const ACTION_ROUTE: Record<"start" | "pause" | "resume" | "record_response", ReviewerOpsAction> = {
  start: "start",
  pause: "pause",
  resume: "resume",
  record_response: "response-received",
};

const TERMINAL_LIFECYCLE: LifecycleState[] = ["APPROVED", "REJECTED", "ARCHIVED"];

// Phase 38.12 — wrap in canonical PageRouteGate.
export default function ReviewWorkspacePage() {
  return (
    <PageRouteGate routeId="review.queue_detail">
      <ReviewWorkspacePageInner />
    </PageRouteGate>
  );
}

function deriveSignature(r: WorkspaceResponse | null): string | null {
  if (!r) return null;
  const p = r.projection;
  return [
    p.lifecycleState,
    p.assignedToUserId ?? "",
    p.slaRollupState,
    p.assignedAtUtc ?? "",
    r.openEscalation?.id ?? "",
    r.openEscalation?.status ?? "",
  ].join("|");
}

type InspectorDialog =
  | "reassign"
  | "assign_second_reviewer"
  | "escalate"
  | "archive"
  | "request_independent_review"
  | null;

function ReviewWorkspacePageInner() {
  const expansionCopy = useExpansionCopy();
  const params = useParams<{ reviewId: string }>();
  const workflowId = params?.reviewId ?? "";
  const router = useRouter();
  const searchParams = useSearchParams();
  // T-074 — the Inbox view this review was opened from (Back returns to it,
  // Next item moves within it). T-077 — `?mode=focus` is the focus layout.
  const fromView: InboxView | null = isInboxView(searchParams?.get("view") ?? null)
    ? inboxViewFromParams(searchParams)
    : null;
  const focusMode = searchParams?.get("mode") === "focus";
  const targetBack = reviewBackTarget(searchParams);
  const back: ReviewPageHeaderBack = { ...targetBack, label: inspectorText(targetBack.label, expansionCopy.locale) };
  const viewerUserId = useOptionalPlatformContext()?.envelope?.user?.id ?? null;
  // PageRouteGate guarantees an entitled active workspace here.
  const teamId = useActiveSpaceId();
  // T-091 (round 2) — the workspace AI policy, for this viewer, decides whether the copilot is offered.
  const copilots = useCopilotAvailability(teamId);
  // The envelope's REVIEW_ESCALATE capability gates the Escalate entry point
  // (fail-closed without an envelope). The server still decides the POST.
  const platform = useOptionalPlatformContext();
  const envelopeMayEscalate = platform?.envelope?.capabilities?.REVIEW_ESCALATE === true;
  // Archive uses the bulk CLOSE door: OWNER/ADMIN bulk authority only.
  const envelopeMayArchive = platform?.envelope?.capabilities?.BULK_ACTIONS === true;
  const [data, setData] = useState<WorkspaceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A failed READ of the workspace, kept apart from an action refusal so a
  // reload after a refusal never wipes the refusal off the screen.
  const [loadError, setLoadError] = useState<string | null>(null);
  // Journeys D-1 — a reload the server REFUSES (403: the viewer's membership
  // or review access ended meanwhile) means the last projection no longer
  // speaks for this viewer: every action is withdrawn and "You" is never shown.
  const [accessEnded, setAccessEnded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<ViewerActionName | null>(null);
  // Bumped after every action so the lineage and notes panels reread.
  const [panelsVersion, setPanelsVersion] = useState(0);
  const [decisions, setDecisions] = useState<DecisionsSummary | null>(null);
  // Phase G3.2 — collision detection. The reviewer workspace
  // projection doesn't surface `updatedAt` directly, so we derive a
  // stable signature from the fields that mutating actions move
  // (lifecycle, assignment, SLA, escalation). String equality on the
  // signature is the same check CollisionWarning performs against an
  // ISO timestamp — both modes are honest, neither claims false
  // precision.
  const [initialSignature, setInitialSignature] = useState<string | null>(null);
  // Phase 2.4 — structured reason dialog (Pause, Record response).
  const [reasonModal, setReasonModal] = useState<ReviewerReasonKind | null>(
    null,
  );
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<InspectorDialog>(null);
  // "Go to decision" and M ask the decision form for focus.
  const [focusRequest, setFocusRequest] = useState<DecisionFocusRequest | null>(null);
  const focusNonce = useRef(0);
  // Phase 2.5 — keyboard shortcuts + help overlay (T-094: generated keymap).
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // T-077 — Next / Previous move within the Inbox view the review came from.
  const [moveState, setMoveState] = useState<null | "loading" | "end" | "failed" | "not_in_view">(null);
  // A verdict, an escalation and an archive take the shared step-up challenge
  // when the workspace policy (or the adaptive gate) asks for one.
  const stepUp = useStepUpAction({ teamId });
  // F-16 — an in-app move away while coding has pending or failed writes asks
  // first (in-page dialog). Holds the move to make on "Leave anyway".
  const [leaveTarget, setLeaveTarget] = useState<null | (() => void)>(null);
  const guardedLeave = useCallback((go: () => void) => {
    if (hasUnsavedCoding()) setLeaveTarget(() => go);
    else go();
  }, []);
  // Team experience 2026-11-29 — the guard covers EVERY in-app link on this
  // page (Open evidence, the escalation link, Members & access, Challenged
  // decisions…), not only Back and Previous/Next: a same-origin link to a
  // different path asks first while coding is unsaved. Modified clicks and
  // new-tab links are left alone (they do not leave this page).
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      let url: URL;
      try {
        url = new URL(link.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (!hasUnsavedCoding()) return;
      e.preventDefault();
      e.stopPropagation();
      const href = url.pathname + url.search + url.hash;
      setLeaveTarget(() => () => router.push(href));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [router]);
  // F-18 — the coded REVIEWER_VERDICT assessments on this review (value
  // `{ verdict }`), compared with the chosen decision. Advisory only.
  const [codedVerdicts, setCodedVerdicts] = useState<Array<{ verdict: string; authorUserId: string; updatedAt: string }>>([]);

  // Closure 2026-11-29 (UX-05) — the collision baseline follows the reads this
  // viewer has ACKNOWLEDGED. The first read of a review sets it; a successful
  // own mutation and an explicit Reload acknowledge the authoritative state
  // the next successful read returns. A background reread (after a refusal)
  // never moves it, so a change made by someone else still raises the warning,
  // and a failed read acknowledges nothing. `loadSeq` drops late responses:
  // only the newest read (of the review on screen) may update the page.
  const loadSeq = useRef(0);
  const ackFromSeq = useRef<number | null>(null);
  const load = useCallback((opts: { acknowledge?: boolean } = {}) => {
    if (!teamId || !workflowId) return;
    const seq = ++loadSeq.current;
    if (opts.acknowledge) ackFromSeq.current = seq;
    apiFetch(
      `/v1/reviewer-ops/workspace/${encodeURIComponent(
        workflowId,
      )}?teamId=${encodeURIComponent(teamId)}`,
      { method: "GET" },
    )
      .then((r: WorkspaceResponse) => {
        if (seq !== loadSeq.current) return;
        setData(r);
        setLoadError(null);
        setAccessEnded(false);
        const acknowledge = ackFromSeq.current !== null && seq >= ackFromSeq.current;
        if (acknowledge) ackFromSeq.current = null;
        setInitialSignature((prev) => (prev === null || acknowledge ? deriveSignature(r) : prev));
      })
      .catch((err: { message?: string; statusCode?: number }) => {
        if (seq !== loadSeq.current) return;
        // A failed read acknowledges nothing, and the pending acknowledgement
        // is dropped: a later background reread must not move the baseline.
        ackFromSeq.current = null;
        if (err?.statusCode === 403) setAccessEnded(true);
        setLoadError(toSafeUserError(err, { message: "Could not load workspace." }).message);
        // Closure 2026-11-29 (CTX-3) — a direct link into another workspace:
        // ask where the review lives (answered only if the viewer could open
        // it there) and offer the switch. Nothing moves until they choose.
        if (err?.statusCode === 403 || err?.statusCode === 404) {
          apiFetch(`/v1/reviewer-ops/reviews/${encodeURIComponent(workflowId)}/location`, { method: "GET" })
            .then((loc: { workspaceId?: string }) => {
              if (seq !== loadSeq.current) return;
              setLocatedWorkspaceId(typeof loc?.workspaceId === "string" ? loc.workspaceId : null);
            })
            .catch(() => {
              if (seq === loadSeq.current) setLocatedWorkspaceId(null);
            });
        }
      });
  }, [teamId, workflowId]);
  const [locatedWorkspaceId, setLocatedWorkspaceId] = useState<string | null>(null);
  const locationOffer = reviewLocationOffer(platform?.envelope?.contextOptions, locatedWorkspaceId, teamId);
  const [switchingTo, setSwitchingTo] = useState(false);

  // Another review (or workspace) on the same page instance starts from a clean
  // baseline; in-flight reads of the previous one are invalidated by `loadSeq`.
  useEffect(() => {
    setData(null);
    setInitialSignature(null);
    setLoadError(null);
    setAccessEnded(false);
    setLocatedWorkspaceId(null);
    ackFromSeq.current = null;
    load();
  }, [load]);

  useEffect(() => {
    if (!teamId || !workflowId) return;
    let live = true;
    const read = () => {
      fetchCodingState(workflowId, teamId)
        .then((r) => {
          if (!live) return;
          const rows = Array.isArray(r?.values) ? r.values : [];
          setCodedVerdicts(
            rows
              .filter((v) => v && typeof v.value === "object" && v.value !== null && typeof (v.value as { verdict?: unknown }).verdict === "string")
              .map((v) => ({ verdict: String((v.value as { verdict: string }).verdict), authorUserId: v.authorUserId, updatedAt: v.updatedAt })),
          );
        })
        .catch(() => {
          // Advisory: without the coding read there is simply no mismatch note.
          if (live) setCodedVerdicts([]);
        });
    };
    read();
    const onCoding = (e: Event) => {
      const detail = (e as CustomEvent<{ hasUnsaved?: boolean }>).detail;
      if (!detail?.hasUnsaved) read();
    };
    window.addEventListener(CODING_UNSAVED_EVENT, onCoding);
    return () => {
      live = false;
      window.removeEventListener(CODING_UNSAVED_EVENT, onCoding);
    };
  }, [teamId, workflowId, panelsVersion]);

  /**
   * Reload the workspace AND the lineage / notes panels. `acknowledge` is set
   * after this viewer's own successful action and by the explicit Reload: the
   * state read back becomes the new collision baseline. Refusal rereads leave
   * it alone.
   */
  const reloadAll = useCallback(
    (opts: { acknowledge?: boolean } = {}) => {
      load(opts);
      setPanelsVersion((v) => v + 1);
    },
    [load],
  );
  const reloadAcknowledged = useCallback(() => reloadAll({ acknowledge: true }), [reloadAll]);

  const post = useCallback(
    // `action` is the TRAILING SEGMENT of a reviewer-ops action route, and the
    // set is CLOSED — typed as the union rather than as `string`, so the
    // route-consumer analyzer can prove which routes the page consumes and a
    // typo is a compile error rather than a 404 discovered by a reviewer.
    //
    // PRO-R2-16 — resolves true only when the action succeeded, so a caller
    // holding typed input (the reason dialog) keeps it on a refusal. A refusal
    // from a dialog is shown inside that dialog.
    async (
      name: ViewerActionName & keyof typeof ACTION_ROUTE,
      body: Record<string, unknown>,
      opts: { kind?: LifecycleActionKind; inDialog?: boolean } = {},
    ): Promise<boolean> => {
      if (!teamId) return false;
      const action: ReviewerOpsAction = ACTION_ROUTE[name];
      setBusy(name);
      setNotice(null);
      if (opts.inDialog) setDialogError(null);
      else setError(null);
      try {
        const resp = (await apiFetch(
          `/v1/reviewer-ops/reviews/${encodeURIComponent(
            workflowId,
          )}/${action}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ teamId, ...body }),
          },
        )) as { outcome?: DecisionOutcome | null } | null;
        if (opts.kind) setNotice(describeOutcome(opts.kind, resp?.outcome ?? null));
        else if (name === "pause") setNotice("Review paused. The SLA clock is stopped.");
        else if (name === "resume") setNotice("Review resumed.");
        else if (name === "start") setNotice("Review started.");
        reloadAll({ acknowledge: true });
        return true;
      } catch (err) {
        const message = refusalMessage(err, "The action could not be completed. Nothing was changed.");
        if (opts.inDialog) setDialogError(message);
        else setError(message);
        // A stale or out-of-stage refusal means the page is behind: reread.
        reloadAll();
        return false;
      } finally {
        setBusy(null);
      }
    },
    [teamId, workflowId, reloadAll],
  );

  const ACCESS_ENDED_REASON = "Your access to this review has ended. Nothing more can be done here.";
  const effectiveViewer =
    accessEnded && data?.viewer
      ? {
          ...data.viewer,
          isAssignee: false,
          actions: data.viewer.actions.map((a) => ({ action: a.action, allowed: false as const, reason: ACCESS_ENDED_REASON })),
        }
      : data?.viewer;
  const derivedActions: ActionMap | null = data
    ? deriveActions({
        viewer: effectiveViewer,
        lifecycleState: data.projection.lifecycleState,
        paused: Boolean(data.projection.slaPausedAtUtc),
        assigned: Boolean(data.projection.assignedToUserId),
      })
    : null;
  // Closure 2026-11-29 (RP-5) — "reassign it" is only advice when someone else
  // could take it: with nobody eligible the sentence says so and how to fix it.
  const nobodyToReassign =
    data?.handoff?.staffing === "no_eligible_reviewer" || data?.handoff?.eligibleReviewerCount === 0;
  const REASSIGN_SENTENCE = "A different reviewer must make the second decision — reassign it.";
  const actions: ActionMap | null =
    derivedActions && nobodyToReassign
      ? (Object.fromEntries(
          Object.entries(derivedActions).map(([k, v]) => [
            k,
            v.reason === REASSIGN_SENTENCE
              ? { ...v, reason: "A different reviewer must make the second decision, and nobody else is eligible yet. Invite a member with review permission, then assign it." }
              : v,
          ]),
        ) as ActionMap)
      : derivedActions;

  const nextAction = decisions?.nextAction ?? null;
  const inConflict =
    decisions?.state === "conflict_detected" || decisions?.state === "adjudication_required";
  // The decision form opens for FIRST / SECOND when the lineage asks this
  // viewer and at least one verdict kind is open in the action map.
  const mayDecide = Boolean(
    actions &&
      (nextAction === "submit_first" || nextAction === "submit_second") &&
      VERDICT_CHOICES.some((c) => actions[VERDICT_ACTION[c]].allowed),
  );
  const mayAdjudicate = Boolean(
    actions &&
      inConflict &&
      (nextAction === "submit_adjudication" || (data?.viewer ? actions.adjudicate.allowed : false)),
  );

  /** Move focus to the decision panel, optionally preselecting a choice. */
  const goToDecision = useCallback((choice: string | null) => {
    focusNonce.current += 1;
    setFocusRequest({ choice, nonce: focusNonce.current });
    if (typeof document !== "undefined") {
      document.getElementById(DECISION_ANCHOR_ID)?.scrollIntoView?.({ block: "start" });
    }
  }, []);

  /**
   * T-077 — move to the next (or previous) review of the Inbox view this one
   * was opened from, keeping the layout (focus mode stays on). A review that
   * left the view (it was just decided) is followed by the view's first row.
   */
  const moveInView = useCallback(
    async (direction: 1 | -1) => {
      if (!teamId || !fromView) return;
      setMoveState("loading");
      try {
        // Closure 2026-11-29 (D-06 / RP-13) — walk the view with its cursor
        // (pages of 100, the route's cap) until this review is found and its
        // neighbour is known, instead of reading only the first 100 rows (a
        // later review used to jump to the first one, or read as the end).
        // A review no longer in the view is said so; nothing is guessed.
        const ids: string[] = [];
        let cursor: string | null = null;
        let at = -1;
        for (let page = 0; page < 20; page += 1) {
          const params = new URLSearchParams({ teamId, queue: fromView, limit: "100" });
          if (cursor) params.set("cursor", cursor);
          const res = (await apiFetch(`/v1/reviewer-ops/queue?${params.toString()}`, { method: "GET" })) as {
            rows?: ReadonlyArray<unknown>;
            nextCursor?: string | null;
          } | null;
          ids.push(...toQueueRows(res?.rows).map((r) => r.id));
          cursor = typeof res?.nextCursor === "string" && res.nextCursor.length > 0 ? res.nextCursor : null;
          at = ids.indexOf(workflowId);
          // Found, and the neighbour in this direction is loaded (or cannot exist).
          if (at !== -1 && (direction === -1 || at + 1 < ids.length || !cursor)) break;
          if (!cursor) break;
        }
        if (at === -1) {
          setMoveState("not_in_view");
          return;
        }
        const target = ids[at + direction];
        if (!target) {
          setMoveState("end");
          return;
        }
        setMoveState(null);
        router.push(reviewHrefFromInbox(target, fromView, { focus: focusMode }));
      } catch {
        setMoveState("failed");
      }
    },
    [teamId, fromView, workflowId, router, focusMode],
  );

  const toggleFocus = useCallback(() => {
    const q = new URLSearchParams(searchParams?.toString() ?? "");
    if (focusMode) q.delete("mode");
    else q.set("mode", "focus");
    const qs = q.toString();
    router.replace(`/reviewer-ops/${encodeURIComponent(workflowId)}${qs ? `?${qs}` : ""}`);
  }, [focusMode, router, searchParams, workflowId]);

  // Phase 2.5 / T-094 — the Review page keymap. A verdict key only PRESELECTS
  // that choice in the decision form (nothing is submitted by a key), and only
  // when the server's action map opens it; S starts, E opens Escalate, J / K
  // move within the Inbox view, F toggles focus mode. Silent while typing, while
  // a dialog is open and while an action is in flight.
  const keyHandlers = useMemo(() => {
    const h: Partial<Record<(typeof REVIEW_PAGE_KEYMAP)[number]["action"], () => void>> = {
      focus: toggleFocus,
      help: () => setShortcutsOpen((o) => !o),
    };
    if (fromView) {
      h.next = () => guardedLeave(() => void moveInView(1));
      h.previous = () => guardedLeave(() => void moveInView(-1));
    }
    if (actions && mayDecide) {
      if (actions.approve.allowed) h.approve = () => goToDecision("APPROVE");
      if (actions.reject.allowed) h.reject = () => goToDecision("REJECT");
      if (actions.request_info.allowed) h.request_info = () => goToDecision("REQUEST_INFO");
    }
    if (actions?.start.allowed) h.start = () => void post("start", {});
    const escalateOpen = data?.viewer
      ? Boolean(actions?.escalate.allowed)
      : envelopeMayEscalate && Boolean(data) && !TERMINAL_LIFECYCLE.includes(data!.projection.lifecycleState) && !data!.openEscalation;
    if (escalateOpen) h.escalate = () => setDialog("escalate");
    return h;
  }, [toggleFocus, fromView, moveInView, guardedLeave, actions, mayDecide, goToDecision, post, data, envelopeMayEscalate]);
  const keysEnabled = reasonModal === null && dialog === null && busy === null && leaveTarget === null;
  const helpRows = useKeymap(REVIEW_PAGE_KEYMAP, keyHandlers, keysEnabled);

  /**
   * THE verdict / adjudication POST (TEAM-UI-SPEC §2): the decisions route,
   * through the shared step-up flow — the route answers the same step-up
   * challenge as approve / reject. Resolves to an error message, or null.
   */
  const postDecision = useCallback(
    async (body: DecisionSubmitBody): Promise<DecisionSubmitResult> => {
      if (!teamId) return "No active workspace.";
      setNotice(null);
      setError(null);
      // Review remediation IR-02 — a verdict / adjudication closes the round
      // with a snapshot of the stored coding, so first save what the reviewer
      // has entered in Coding and wait for it. If an entry cannot be stored,
      // hold the decision with the reason: the decision draft and the coding
      // drafts stay, nothing is discarded silently. Requesting information
      // closes nothing, so it is never held by coding.
      //
      // IR-02 (closure) — the whole submission is one boundary: Coding is
      // paused from here until the decision is recorded, held, refused or
      // cancelled (the flush, the identity confirmation and the request), so
      // no edit can enter the UI and be left out of the round's snapshot.
      const final = body.decision !== "REQUEST_INFO";
      const submission = final ? beginCodingSubmission() : null;
      if (final && !submission) return "A decision is already being recorded. Wait until it finishes.";
      let recorded = false;
      try {
        if (submission) {
          const coding = await submission.flush();
          if (!coding.ok) return codingHoldMessage(coding.fields);
          submission.recording();
        }
        try {
          const resp = (await stepUp.runStepUpAction((headers) =>
            apiFetch(`/v1/reviewer-ops/workspace/${encodeURIComponent(workflowId)}/decisions`, {
              method: "POST",
              headers: { "content-type": "application/json", ...(headers ?? {}) },
              body: JSON.stringify({ teamId, ...body }),
            }),
          )) as { outcome?: DecisionOutcome | null } | null;
          const outcome = resp?.outcome ?? null;
          const kind: LifecycleActionKind =
            body.decision === "APPROVE"
              ? "approve"
              : body.decision === "REJECT"
                ? "reject"
                : body.decision === "REQUEST_INFO"
                  ? "request_info"
                  : "decision";
          setNotice(outcome || kind !== "decision" ? describeOutcome(kind, outcome) : "Decision recorded.");
          // Coding stays paused until it has been re-read (reloadAll below).
          recorded = true;
          submission?.recorded();
          reloadAll({ acknowledge: true });
          return null;
        } catch (err) {
          // T-027 (stage B) — closing the enrolment or re-sign-in state is not
          // "cancelling a confirmation"; the line says what is needed instead.
          if (isStepUpCancelled(err)) return stepUpCancelMessage(err, STEP_UP_CANCELLED);
          // F-21 — "Not recorded: <reason>" beside the form; the form keeps the
          // draft and the page rereads the current state.
          reloadAll();
          return decisionRefusal(err, "The decision could not be recorded.");
        }
      } finally {
        // Held, refused, failed or cancelled: Coding is editable again, with
        // every draft as entered.
        if (!recorded) submission?.release();
      }
    },
    [teamId, workflowId, reloadAll, stepUp],
  );

  /**
   * Closure 2026-11-29 (UX-06 / D-09) — claim an unassigned queued review: the
   * existing self-claim door (evidence_request.review; assignee eligibility is
   * decided inside its transaction). Refusals are shown, nothing is assumed.
   */
  const postClaim = useCallback(async () => {
    if (!teamId || !data) return;
    setBusy("claim");
    setNotice(null);
    setError(null);
    try {
      await apiFetch(`/v1/review-operations/evidence/${encodeURIComponent(data.projection.evidenceId)}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId }),
      });
      setNotice("Review claimed. It is assigned to you; start it when you are ready.");
      reloadAll({ acknowledge: true });
    } catch (err) {
      setError(refusalMessage(err, "The review could not be claimed. Nothing was changed."));
      reloadAll();
    } finally {
      setBusy(null);
    }
  }, [teamId, data, reloadAll]);

  /** Reassign (or assign the independent second reviewer). */
  const postReassign = useCallback(
    async (newAssigneeUserId: string, handoff: boolean): Promise<string | null> => {
      if (!teamId) return "No active workspace.";
      try {
        await apiFetch(`/v1/reviewer-ops/reviews/${encodeURIComponent(workflowId)}/reassign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId, newAssigneeUserId }),
        });
        setError(null);
        setNotice(handoff ? "Second reviewer assigned." : "Review reassigned.");
        setDialog(null);
        reloadAll({ acknowledge: true });
        return null;
      } catch (err) {
        return reassignRefusalMessage(err);
      }
    },
    [teamId, workflowId, reloadAll],
  );

  /** Escalate — the same body the reviewer console raises. */
  const postEscalate = useCallback(
    async (input: EscalateInput): Promise<string | null> => {
      if (!teamId) return "No active workspace.";
      try {
        // T-037 (stage B) — raising an escalation is never step-up gated, so
        // it is not wrapped (the wrapper was a no-op that implied otherwise).
        const res = (await apiFetch("/v1/reviewer-ops/escalations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId,
            workflowId,
            reason: input.reason,
            severity: input.severity,
            safeSummary: input.safeSummary,
            // F-09 — the effect the dialog stated: explicit independence.
            requireIndependentReview: input.requireIndependentReview,
            ...(input.independenceNote ? { independenceNote: input.independenceNote } : {}),
          }),
        })) as { created?: boolean; escalation?: { forcesIndependentReview?: boolean } } | null;
        setError(null);
        // Team experience 2026-11-29 — a same-day repeat of an open escalation
        // is answered with the existing row (created: false): say so, and
        // never claim a requirement the existing escalation does not carry.
        if (res?.created === false) {
          const dropped = input.requireIndependentReview && res.escalation?.forcesIndependentReview !== true;
          setNotice(
            dropped
              ? "This review already has an open escalation for that reason, so nothing new was raised and no independent second decision was added. To require one, use \"Request independent review\"."
              : "This review already has an open escalation for that reason, so nothing new was raised.",
          );
        } else {
          setNotice("Escalation raised.");
        }
        setDialog(null);
        reloadAll({ acknowledge: true });
        return null;
      } catch (err) {
        return refusalMessage(err, "The escalation could not be raised. Nothing was changed.");
      }
    },
    [teamId, workflowId, reloadAll],
  );

  /**
   * 2026-11-27 — the explicit "Request independent review" (BEHAVIOUR-SPEC
   * §2.1): stored as an escalation that requires an independent second decision.
   */
  const postRequestIndependent = useCallback(
    async (note: string): Promise<string | null> => {
      if (!teamId) return "No active workspace.";
      try {
        await apiFetch(`/v1/reviewer-ops/reviews/${encodeURIComponent(workflowId)}/request-independent-review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId, note }),
        });
        setError(null);
        setNotice(REQUEST_INDEPENDENT_REVIEW_SUCCESS);
        setDialog(null);
        reloadAll({ acknowledge: true });
        return null;
      } catch (err) {
        reloadAll();
        return notRecordedMessage(refusalMessage(err, "The request could not be recorded."));
      }
    },
    [teamId, workflowId, reloadAll],
  );

  /**
   * Archive — the single-review archive route (T-161): CLOSE ends the workflow
   * and keeps whatever the round decided; it is never a verdict and never a
   * bulk triage. The Close guard refuses it while a second review or an
   * adjudication is pending.
   */
  const postArchive = useCallback(
    async (note: string): Promise<string | null> => {
      if (!teamId) return "No active workspace.";
      try {
        await stepUp.runStepUpAction((headers) =>
          apiFetch(`/v1/reviewer-ops/reviews/${encodeURIComponent(workflowId)}/archive`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ teamId, ...(note ? { note } : {}) }),
          }),
        );
        setError(null);
        setNotice("Review archived.");
        setDialog(null);
        reloadAll({ acknowledge: true });
        return null;
      } catch (err) {
        if (isStepUpCancelled(err)) {
          return stepUpCancelMessage(err, "Identity confirmation was cancelled. The review was not archived.");
        }
        reloadAll();
        return refusalMessage(err, "The review could not be archived. Nothing was changed.");
      }
    },
    [teamId, workflowId, reloadAll, stepUp],
  );

  /**
   * Reopen (T-009) — the same lifecycle transition the Evidence page uses
   * (a finished review moves to Reopened and the next decision opens a new
   * round), through the same door and its gate. Resolves true on success.
   */
  const postReopen = useCallback(
    async (note: string): Promise<boolean> => {
      if (!data) return false;
      setDialogError(null);
      setBusy("reopen");
      try {
        await stepUp.runStepUpAction((headers) =>
          apiFetch(`/v1/review-operations/evidence/${encodeURIComponent(data.projection.evidenceId)}/decision`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(headers ?? {}) },
            body: JSON.stringify({ decision: "REOPEN", note }),
          }),
        );
        setError(null);
        setNotice("Review reopened. The next decision starts a new round.");
        reloadAll({ acknowledge: true });
        return true;
      } catch (err) {
        setDialogError(
          isStepUpCancelled(err)
            ? "Identity confirmation was cancelled. The review was not reopened."
            : refusalMessage(err, "The review could not be reopened. Nothing was changed."),
        );
        reloadAll();
        return false;
      } finally {
        setBusy(null);
      }
    },
    [data, reloadAll, stepUp],
  );

  const openReason = useCallback((kind: ReviewerReasonKind) => {
    setDialogError(null);
    setReasonModal(kind);
  }, []);

  // PageRouteGate already guaranteed ALLOWED. If the envelope is
  // still hydrating, render the bounded loading shell.
  if (!teamId) {
    return (
      <PageShell
        width="full"
        data-review-workspace-loading
        header={
          <ReviewPageHeader back={back} title={expansionCopy.text("Review")} subtitle={expansionCopy.text("Loading workspace…")} />
        }
      />
    );
  }

  if (!data || !actions) {
    return (
      <PageShell
        width="full"
        header={
          <ReviewPageHeader back={back} title={expansionCopy.text("Review")} />
        }
      >
        {loadError && locationOffer ? (
          /* Closure 2026-11-29 (CTX-3) — the review is in another workspace the
             viewer belongs to: say where, and offer the switch they choose. */
          <div role="alert" className="app-alert app-alert--warn" data-review-location-offer={locationOffer.workspaceId}>
            <p style={{ margin: 0 }}>{expansionCopy.text("This review is in ")}{locationOffer.name}{expansionCopy.text(", not in the workspace you have open. Switch to it to continue.")}</p>
            <button
              type="button"
              className="app-primary-action"
              data-review-location-switch
              disabled={switchingTo}
              style={{ marginTop: 8 }}
              onClick={() => {
                setSwitchingTo(true);
                void Promise.resolve(platform?.switchWorkspace(locationOffer.workspaceId)).finally(() => setSwitchingTo(false));
              }}
            >
              {switchingTo ? expansionCopy.text("Switching…") : expansionCopy.text(`Switch to ${locationOffer.name}`)}
            </button>
          </div>
        ) : loadError ? (
          <p role="alert" className="app-alert app-alert--danger" data-reviewer-load-error>
            {loadError}{" "}
            <button type="button" className="app-secondary-action" onClick={() => load()} data-reviewer-load-retry>{expansionCopy.text("Retry")}</button>
          </p>
        ) : (
          <EmptyState variant="inline" title={expansionCopy.text("Loading the review…")} />
        )}
      </PageShell>
    );
  }

  const p = data.projection;
  const evidenceName = p.evidenceTitle?.trim() || (expansionCopy.locale === "de"
    ? recordReference("Evidence", p.evidenceId).replace(/^Evidence ref /, "Beweismittel ")
    : recordReference("Evidence", p.evidenceId));
  const adjudicationBlockedReason =
    data.viewer && !actions.adjudicate.allowed
      ? actions.adjudicate.reason
      : decisions?.nextAction === "blocked_not_adjudicator"
        ? "Adjudication needs a workspace owner or admin who made neither decision."
        : null;
  // T-086 — the one identity rendering (display name, else masked e-mail).
  const assignee = accessEnded
    ? "Unknown — your access to this review has ended"
    : p.assignedToUserId
    ? effectiveViewer?.isAssignee
      ? inspectorText("You", expansionCopy.locale)
      : reviewerIdentityLabel(
          { userId: p.assignedToUserId, displayName: p.assignedToDisplayName ?? null, maskedEmail: p.assignedToMaskedEmail ?? null },
          viewerUserId,
        )
    : inspectorText("Unassigned", expansionCopy.locale);
  const mayReassign = Boolean(data.viewer && actions.reassign.allowed);
  const handoffAssign = handoffAwaitsManager(data.handoff, mayReassign);
  // Closure 2026-11-29 (UX-06) — lifecycle, decisions and assignment are read
  // separately so the Next step never mixes "archived" with "first review
  // required" or offers no way forward on an unassigned review.
  const unassignedOpen = !p.assignedToUserId && !TERMINAL_LIFECYCLE.includes(p.lifecycleState);
  const statusContext = {
    lifecycle: p.lifecycleState,
    decisionsRecorded: decisions?.decisions.length ?? 0,
    unassigned: !p.assignedToUserId,
  };
  const primary = nextStepPrimary({ actions, mayDecide, mayAdjudicate, handoffAssign, unassignedOpen });
  // T-019 — the server's viewer.actions.escalate decides when present; an
  // older API falls back to the envelope rule.
  const canEscalate =
    envelopeMayEscalate && !TERMINAL_LIFECYCLE.includes(p.lifecycleState) && !data.openEscalation;
  // F-18 — the assessment the decision is compared with: the viewer's own
  // coded verdict, else the latest one (named by whose it is).
  const ownVerdict = viewerUserId ? codedVerdicts.find((v) => v.authorUserId === viewerUserId) ?? null : null;
  const latestVerdict =
    ownVerdict ?? [...codedVerdicts].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))[0] ?? null;
  const assessment: CodedAssessment | null = latestVerdict
    ? {
        verdict: latestVerdict.verdict,
        ownerLabel:
          ownVerdict || latestVerdict.authorUserId === viewerUserId
            ? null
            : (() => {
                const decided = decisions?.decisions.find((d) => d.reviewer.userId === latestVerdict.authorUserId);
                return decided ? reviewerName(decided.reviewer) : "Another reviewer";
              })(),
      }
    : null;
  // F-07 — the challenge panel only where the server offers a challengeable decision.
  const mayChallenge = Boolean(data.viewer && actions.challenge.allowed && (data.viewer.challengeableDecisionIds?.length ?? 0) > 0);
  const handoffShown = Boolean(
    data.handoff && data.handoff.requirement === "second_review" && data.handoff.awaitingAssignment,
  );
  const deadline = governingDeadlineText(p.slaDimensions);
  const deadlineRows = presentDeadlines(p.slaDimensions);
  const escalationText = data.openEscalation
    ? escalationSummaryText(data.openEscalation.severity, data.activeEscalationCount) ?? "Escalation open"
    : null;
  const escalationHref = data.openEscalation
    ? `/reviewer-ops/sla?section=escalations&escalationId=${encodeURIComponent(data.openEscalation.id)}`
    : null;

  const nextStep = (
    <InspectorActions
      actions={actions}
      primary={primary}
      fromViewer={Boolean(data.viewer)}
      busy={busy}
      paused={Boolean(p.slaPausedAtUtc)}
      canEscalate={canEscalate}
      canArchive={envelopeMayArchive}
      statusContext={statusContext}
      handlers={{
        start: () => void post("start", {}),
        claim: () => void postClaim(),
        assign_reviewer: () => setDialog("reassign"),
        record_response: () => openReason("RECORD_RESPONSE"),
        pause: () => openReason("PAUSE"),
        resume: () => void post("resume", {}),
        reassign: () => setDialog("reassign"),
        assign_second_reviewer: () => setDialog("assign_second_reviewer"),
        escalate: () => setDialog("escalate"),
        archive: () => setDialog("archive"),
        reopen: () => openReason("REOPEN"),
        request_independent_review: () => setDialog("request_independent_review"),
        go_to_decision: () => goToDecision(null),
      }}
    />
  );

  const decisionPanel = (
    <ReviewerDecisionLineagePanel
      workflowId={workflowId}
      teamId={teamId}
      refreshKey={panelsVersion}
      onLoaded={setDecisions}
      onSubmitDecision={postDecision}
      actions={actions}
      mayDecide={mayDecide}
      mayAdjudicate={mayAdjudicate}
      adjudicationBlockedReason={adjudicationBlockedReason}
      focusRequest={focusRequest}
      handoffShown={handoffShown}
      onAssignSecondReviewer={mayReassign ? () => setDialog("assign_second_reviewer") : null}
      staffingLink={<MembersAccessLink testId="review-decision-people-link" />}
      lifecycle={p.lifecycleState}
      unassigned={!p.assignedToUserId}
      assessment={assessment}
    />
  );

  const viewNavigation = fromView ? (
    <div className="review-view-move" data-review-view-move>
      <button
        type="button"
        className="app-secondary-action"
        data-review-previous-item
        disabled={moveState === "loading"}
        onClick={() => guardedLeave(() => void moveInView(-1))}
      >{expansionCopy.text("Previous")}</button>
      <button
        type="button"
        className="app-secondary-action"
        data-review-next-item
        disabled={moveState === "loading"}
        onClick={() => guardedLeave(() => void moveInView(1))}
      >{expansionCopy.text("Next item")}</button>
      {moveState === "end" ? (
        <span className="app-field-help" role="status" data-review-view-end>{expansionCopy.text("No more reviews in this view.")}</span>
      ) : moveState === "not_in_view" ? (
        <span className="app-field-help" role="status" data-review-view-not-in-view>{expansionCopy.text("This review is no longer in that Inbox view, so there is no previous or next item. Go back to the Inbox to continue.")}</span>
      ) : moveState === "failed" ? (
        <span className="app-field-error" role="alert">{expansionCopy.text("The next review could not be found. Try again.")}</span>
      ) : null}
    </div>
  ) : null;

  return (
    <PageShell
      width="full"
      className="review-launcher-clearance"
      data-review-page
      data-review-mode={focusMode ? "focus" : "standard"}
      header={
        /* F-16 — leaving with unsaved coding asks first (document-level guard above). */
        <div
          style={{ display: "contents" }}

        >
        {/* T-072 (stage D) — the compact header: the evidence reference, the
           lifecycle word, the governing deadline, the assignee, the active
           escalation (linking to it in Monitoring) and Open evidence. The
           standalone "Assignment & SLA" card is gone: "Assigned at" is in the
           history, per-deadline detail in Monitoring → Deadlines. Every status
           is plain text (T-071). */}
        <ReviewPageHeader
          back={back}
          title={<span data-reviewer-evidence-title>{evidenceName}</span>}
          contextStrip={
            <div className="review-header-facts" data-review-header>
              <span className="app-status-text-row">
                <AppStatusText tone={reviewLifecycleTone(p.lifecycleState)} data-reviewer-lifecycle-badge>
                  {expansionCopy.text(lifecycleLabel(p.lifecycleState))}
                </AppStatusText>
                {/* T-043 / T-045 (stage C) — the governing deadline, never
                    "SLA overdue" because an escalation is open. */}
                <AppStatusText tone={deadlineKindTone(deadline.kind)} data-reviewer-sla-badge data-review-header-deadline>
                  {inspectorText(deadline.text, expansionCopy.locale)}
                </AppStatusText>
                {isNotablePriority(p.priority) ? (
                  <AppStatusText tone={priorityTone(p.priority)} data-review-header-priority>
                    {expansionCopy.text(priorityLabel(p.priority))}
                  </AppStatusText>
                ) : null}
                {p.slaPausedAtUtc ? (
                  <AppStatusText tone="slate" data-review-header-paused>{expansionCopy.text("Paused")}{p.pausedReason?.trim() ? `: ${p.pausedReason.trim()}` : ""}
                  </AppStatusText>
                ) : null}
              </span>
              <span className="review-header-facts__line">
                <span data-review-header-assignee>{expansionCopy.text("Assignee: ")}<strong>{assignee}</strong>
                </span>
                {escalationText && escalationHref && data.openEscalation ? (
                  <Link
                    href={escalationHref}
                    className="review-header-escalation"
                    data-reviewer-escalation-summary
                    data-review-header-escalation={data.openEscalation.id}
                  >
                    <AppStatusText tone={escalationSeverityTone(data.openEscalation.severity)}>{inspectorText(escalationText, expansionCopy.locale)}</AppStatusText>
                  </Link>
                ) : null}
                <Link
                  href={`/evidence/${encodeURIComponent(p.evidenceId)}`}
                  className="app-ghost-action"
                  data-reviewer-link="open-evidence"
                  data-review-header-open-evidence
                >{expansionCopy.text("Open evidence")}</Link>
                <CopyIdButton value={p.evidenceId} label={expansionCopy.text("Evidence")} />
                <button
                  type="button"
                  className="app-ghost-action"
                  aria-pressed={focusMode}
                  data-review-focus-toggle
                  onClick={toggleFocus}
                  title={expansionCopy.text("Focus mode (F)")}
                >
                  {focusMode ? expansionCopy.text("Leave focus mode") : expansionCopy.text("Focus mode")}
                </button>
              </span>
              {/* T-043 / T-045 / T-046 (stage C) — each of the review's own
                  deadlines that exists, in plain text, behind one disclosure
                  instead of a card ("Met" carries the completion date). */}
              {deadlineRows.length > 0 ? (
                <details className="review-header-deadlines" data-review-header-deadlines>
                  <summary>{expansionCopy.text("All deadlines")}</summary>
                  <ul data-reviewer-sla-clocks>
                    {deadlineRows.map((d) => (
                      <li key={d.dimension} data-reviewer-sla-dimension={d.dimension}>
                        <span>{d.label}</span>{" "}
                        <AppStatusText tone={deadlineKindTone(d.toneKey)}>{d.word}</AppStatusText>{" "}
                        <span className="app-field-help" data-reviewer-sla-detail>
                          {d.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          }
        />
        </div>
      }
    >
      {notice ? (
        <p role="status" className="app-alert app-alert--ok" data-reviewer-action-notice style={{ marginTop: 0 }}>
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="app-alert app-alert--danger" data-reviewer-action-error style={{ marginTop: 0 }}>
          {expansionCopy.text(error)}
        </p>
      ) : null}

      {loadError ? (
        <p role="alert" className="app-alert app-alert--danger" data-reviewer-load-error style={{ marginTop: 0 }}>
          {loadError}
        </p>
      ) : null}

      {focusMode ? (
        /* T-077 (stage D) — FOCUS MODE: the same page, the same decision,
           preview, coding and step-up components, laid out for one review at a
           time: the evidence beside the decision, Next item within the Inbox
           view, and the keyboard. It replaced the Reviewer Workspace. */
        <div className="review-focus" data-review-focus>
          {/* Closure 2026-11-29 (UX-05 / RP-11) — focus mode keeps the
              collision warning and every task the viewer may do here: the
              challenge entry is shown as in the full view, and the notes
              (a secondary panel) are one visible step away. */}
          <CollisionWarning
            entityLabel="Review workflow"
            initialUpdatedAtUtc={initialSignature}
            currentUpdatedAtUtc={deriveSignature(data)}
            onReload={reloadAcknowledged}
          />
          {viewNavigation}
          <div className="review-focus__grid">
            <div className="review-focus__evidence">
              <ReviewEvidencePreview evidenceId={p.evidenceId} />
            </div>
            <div className="review-focus__work">
              {nextStep}
              <HandoffBanner handoff={data.handoff} mayReassign={mayReassign} />
              {decisionPanel}
              <ReviewCodingSection teamId={teamId} workflowId={workflowId} refreshKey={panelsVersion} />
              {mayChallenge ? (
                <ChallengeDecision
                  teamId={teamId}
                  workflowId={workflowId}
                  viewerUserId={viewerUserId}
                  challengeableDecisionIds={data.viewer?.challengeableDecisionIds ?? []}
                  onFiled={reloadAcknowledged}
                />
              ) : null}
              <p className="app-field-help" data-review-focus-notes-hint>{expansionCopy.text("Reviewer notes are in the full view.")}{" "}
                <button type="button" className="app-ghost-action" onClick={toggleFocus} data-review-focus-leave>{expansionCopy.text("Leave focus mode")}</button>
              </p>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Phase G3.2 — Presence + collision wiring for the inspector. */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 8, minWidth: 0 }}>
            <PresenceIndicator teamId={teamId} resourceKind="reviewer_workflow" resourceId={workflowId} />
          </div>
          <CollisionWarning
            entityLabel="Review workflow"
            initialUpdatedAtUtc={initialSignature}
            currentUpdatedAtUtc={deriveSignature(data)}
            onReload={reloadAcknowledged}
          />

          {/* Phase B-2 — governance signals: an ACTIVE legal hold and
              redaction-required decisions for the underlying evidence. Hidden
              when there is no signal. Plain text, no capsules (T-071). */}
          {data.governance &&
            (data.governance.legalHold.activeCount > 0 || data.governance.requiresRedaction) && (
              <section
                data-section="reviewer-governance-signals"
                data-reviewer-legal-hold-active={data.governance.legalHold.activeCount > 0 ? "true" : "false"}
                data-reviewer-legal-hold-count={data.governance.legalHold.activeCount}
                data-reviewer-requires-redaction={data.governance.requiresRedaction ? "true" : "false"}
                data-reviewer-redaction-field-count={data.governance.requiresRedactionFieldCount}
                className="app-alert app-alert--warn"
                aria-labelledby="review-governance-title"
                style={{ marginBottom: 12, display: "grid", gap: 6, minWidth: 0 }}
              >
                <h2 id="review-governance-title" className="app-panel__title" style={{ margin: 0 }}>{expansionCopy.text("Governance signals")}</h2>
                <span className="app-status-text-row">
                  {data.governance.legalHold.activeCount > 0 && (
                    <AppStatusText tone="amber" data-reviewer-governance-chip="legal-hold">{expansionCopy.text("Legal hold active (")}{data.governance.legalHold.activeCount}{expansionCopy.text(")")}{data.governance.legalHold.mostRecent ? ` — “${data.governance.legalHold.mostRecent.title}”` : ""}
                    </AppStatusText>
                  )}
                  {data.governance.requiresRedaction && (
                    <AppStatusText tone="amber" data-reviewer-governance-chip="requires-redaction">{expansionCopy.text("Redaction required (")}{data.governance.requiresRedactionFieldCount}{expansionCopy.text(data.governance.requiresRedactionFieldCount === 1 ? " field" : " fields")}{expansionCopy.text(")")}</AppStatusText>
                  )}
                </span>
                <p className="app-field-help" style={{ margin: 0 }}>
                  {data.governance.legalHold.activeCount > 0
                    ? expansionCopy.text("Evidence under legal hold cannot be deleted or purged. Export gating applies; package downloads remain subject to workspace policy. See Governance → Lifecycle for the full hold history. ")
                    : ""}
                  {data.governance.requiresRedaction
                    ? expansionCopy.text("One or more visibility decisions for this evidence flag fields that need redaction before a report or package is exported. The export gate enforces this on the server.")
                    : ""}
                </p>
              </section>
            )}

          {/* TEAM-SPEC R3 — the second-review handoff. */}
          <HandoffBanner handoff={data.handoff} mayReassign={mayReassign} />

          {/* The "Next step" strip, FULL WIDTH under the header. */}
          {nextStep}
          {viewNavigation}

          {/* Two columns: the ONE decision-entry panel | the inline evidence
              preview (T-076) and coding (T-082). One column below 1100 px. */}
          <div className="review-inspector-columns" data-reviewer-inspector-grid>
            {/* Team experience 2026-11-29 — the main column carries the
                decision, the reviewer notes and the challenge entry, so it no
                longer stops after the decision card beside the taller
                evidence + coding column (a large empty area at desktop). */}
            <div className="review-inspector-columns__main">
              {decisionPanel}
              <ReviewerNotesPanel workflowId={workflowId} teamId={teamId} refreshKey={panelsVersion} />
              {mayChallenge ? (
                <ChallengeDecision
                  teamId={teamId}
                  workflowId={workflowId}
                  viewerUserId={viewerUserId}
                  challengeableDecisionIds={data.viewer?.challengeableDecisionIds ?? []}
                  onFiled={reloadAcknowledged}
                />
              ) : null}
            </div>
            <div className="review-inspector-columns__side">
              <ReviewEvidencePreview evidenceId={p.evidenceId} />
              <ReviewCodingSection teamId={teamId} workflowId={workflowId} refreshKey={panelsVersion} />
            </div>
          </div>

          {/* Phase D3 — Reviewer Copilot (advisory only; final decision stays human). */}
          <div style={{ marginBottom: 12, minWidth: 0 }}>
            <ReviewerCopilotPanel
              reviewId={workflowId}
              aiEnabled={copilots?.reviewer === true}
              aiStatus={copilots === null ? "checking" : copilots.unknown ? "unknown" : "known"}
              offState={copilots?.states?.reviewer ?? null}
              isOrganization={platform?.envelope?.contextOptions?.activeContext?.kind === "ORGANIZATION"}
              canManageSettings={platform?.envelope?.capabilities?.SETTINGS_MANAGE === true}
              evidence={[
                {
                  id: p.evidenceId,
                  title: evidenceName,
                  analysisRevision: data.analysisRevision ?? undefined,
                  status: p.lifecycleState,
                },
              ]}
            />
          </div>

          {/* T-093 — the integrity limits, in the Evidence Library's words. */}
          <p className="app-field-help" data-review-integrity-limits>
            {inspectorText(EVIDENCE_LIBRARY_LEGAL_BOUNDARY, expansionCopy.locale)}
          </p>
        </>
      )}

      {/* Phase 2.5 / T-094 — Keyboard shortcuts help (`?`), generated from the keymap. */}
      <ReviewerShortcutsHelp
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        rows={helpRows}
        variant="inspector"
      />

      {/* Phase 2.4 — Structured reason dialog (Pause, Record response). A
          refusal stays inside the dialog with the typed reason kept. */}
      <ReviewerReasonModal
        kind={reasonModal}
        open={reasonModal !== null}
        error={dialogError}
        onCancel={() => {
          setReasonModal(null);
          setDialogError(null);
        }}
        onSubmit={async (reason) => {
          if (!reasonModal) return;
          let ok = false;
          if (reasonModal === "PAUSE") {
            ok = await post("pause", { pausedReason: reason }, { inDialog: true });
          } else if (reasonModal === "REOPEN") {
            ok = await postReopen(reason);
          } else if (reasonModal === "RECORD_RESPONSE") {
            ok = await post(
              "record_response",
              reason ? { note: reason } : {},
              { kind: "record_response", inDialog: true },
            );
          }
          // PRO-R2-16 — close only on success; a refusal keeps the dialog,
          // its message and the typed reason for the retry.
          if (ok) {
            setReasonModal(null);
            setDialogError(null);
          }
        }}
      />

      <ReassignDialog
        open={dialog === "reassign" || dialog === "assign_second_reviewer"}
        teamId={teamId}
        handoff={dialog === "assign_second_reviewer"}
        excludeUserId={dialog === "assign_second_reviewer" ? data.handoff?.firstReviewerUserId ?? null : null}
        currentAssigneeUserId={p.assignedToUserId}
        onCancel={() => setDialog(null)}
        onSubmit={(userId) => postReassign(userId, dialog === "assign_second_reviewer")}
        describeError={reassignRefusalMessage}
      />
      <EscalateDialog
        open={dialog === "escalate"}
        onCancel={() => setDialog(null)}
        onSubmit={postEscalate}
        teamId={teamId}
        workflowId={workflowId}
      />
      <RequestIndependentReviewDialog
        open={dialog === "request_independent_review"}
        onCancel={() => setDialog(null)}
        onSubmit={postRequestIndependent}
        teamId={teamId}
        workflowId={workflowId}
      />
      <LeaveUnsavedCodingDialog
        open={leaveTarget !== null}
        onStay={() => setLeaveTarget(null)}
        onLeave={() => {
          const go = leaveTarget;
          setLeaveTarget(null);
          go?.();
        }}
      />
      <ArchiveDialog open={dialog === "archive"} onCancel={() => setDialog(null)} onSubmit={postArchive} />

      {/* Step-up — dormant until a verdict, escalation or archive meets the
          server's STEP_UP_REQUIRED gate; retries the request exactly once. */}
      <StepUpModal control={stepUp} />
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Phase B.1-1 + B.1-2 — Structured Reviewer Notes panel + Timeline.
//
// Wired to:
//   GET  /v1/reviewer-ops/workspace/:workflowId/notes?teamId=<uuid>
//   POST /v1/reviewer-ops/workspace/:workflowId/notes  body: { teamId, type, body }
//
// Backend stores notes as a v1 JSON envelope inside
// EvidenceReviewerComment.body so we don't need a schema migration.
// Audit emission is workspace-scoped via TeamActivity. RBAC mirrors
// the rest of reviewer-ops (requireReviewerActor on the workflow's
// team).
//
// Note types (operator-readable categories the brief specified):
//   observation, concern, request_info, escalation_context,
//   decision_rationale, legal_hold_context, redaction_context.
//
// Legacy plain-text comments created BEFORE Phase B.1 surface with
// type "general" — the parser tolerates them so we don't blow up on
// pre-existing rows.
// ---------------------------------------------------------------------------

type ReviewerNoteType =
  | "observation"
  | "concern"
  | "request_info"
  | "escalation_context"
  | "decision_rationale"
  | "legal_hold_context"
  | "redaction_context";

const NOTE_TYPE_OPTIONS: ReadonlyArray<{ value: ReviewerNoteType; label: string }> = [
  { value: "observation", label: "Observation" },
  { value: "concern", label: "Concern" },
  { value: "request_info", label: "Request info" },
  { value: "escalation_context", label: "Escalation context" },
  { value: "decision_rationale", label: "Decision rationale" },
  { value: "legal_hold_context", label: "Legal hold context" },
  { value: "redaction_context", label: "Redaction context" },
];

const NOTE_TYPE_LABELS: Record<string, string> = {
  observation: "Observation",
  concern: "Concern",
  request_info: "Request info",
  escalation_context: "Escalation context",
  decision_rationale: "Decision rationale",
  legal_hold_context: "Legal hold context",
  redaction_context: "Redaction context",
  general: "Note",
};

type ReviewerNote = {
  id: string;
  type: string;
  body: string;
  isLegacyPlainText: boolean;
  visibility: string;
  author: {
    userId: string;
    email: string | null;
    displayName: string | null;
  };
  createdAt: string;
  resolvedAt: string | null;
  resolvedByUserId: string | null;
};

type NotesEnvelope = {
  workflowId: string;
  evidenceId: string;
  summary: { total: number };
  items: ReviewerNote[];
  /** Closure 2026-11-29 (RP-12) — older notes; absent on an older API. */
  nextCursor?: string | null;
  /** Closure 2026-11-29 (RP-12) — the POST requires the review permission. */
  viewerMayAdd?: boolean;
};

function ReviewerNotesPanel({
  workflowId,
  teamId,
  refreshKey = 0,
}: {
  workflowId: string;
  teamId: string;
  /** Bumped by the page after any action, so the notes reread. */
  refreshKey?: number;
}) {
  const expansionCopy = useExpansionCopy();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; data: NotesEnvelope }
    | { kind: "error"; status: number; message: string }
  >({ kind: "loading" });
  const [filterType, setFilterType] = useState<"all" | ReviewerNoteType | "general">(
    "all",
  );
  const [composeType, setComposeType] = useState<ReviewerNoteType>("observation");
  const [composeBody, setComposeBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const formId = useId();

  // Closure 2026-11-29 (RP-12) — older notes are read page by page; the
  // total is the real count, not the size of the first page.
  const loadOlder = useCallback(async () => {
    if (state.kind !== "ready" || !state.data.nextCursor) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const data = (await apiFetch(
        `/v1/reviewer-ops/workspace/${encodeURIComponent(workflowId)}/notes?teamId=${encodeURIComponent(teamId)}&cursor=${encodeURIComponent(state.data.nextCursor)}`,
        { method: "GET" },
      )) as NotesEnvelope;
      setState((prev) => {
        if (prev.kind !== "ready") return prev;
        const seen = new Set(prev.data.items.map((n) => n.id));
        return {
          kind: "ready",
          data: {
            ...prev.data,
            items: [...prev.data.items, ...data.items.filter((n) => !seen.has(n.id))],
            nextCursor: data.nextCursor ?? null,
            summary: data.summary,
          },
        };
      });
    } catch (err) {
      setMoreError(toSafeUserError(err, { message: "Older notes could not be loaded. Try again." }).message);
    } finally {
      setMoreBusy(false);
    }
  }, [state, workflowId, teamId]);
  const mayAdd = state.kind !== "ready" || state.data.viewerMayAdd !== false;

  const load = useCallback(async () => {
    // A refresh keeps the current list on screen instead of flashing to a
    // loading state.
    setState((prev) => (prev.kind === "ready" ? prev : { kind: "loading" }));
    try {
      const data = (await apiFetch(
        `/v1/reviewer-ops/workspace/${encodeURIComponent(workflowId)}/notes?teamId=${encodeURIComponent(teamId)}`,
        { method: "GET" },
      )) as NotesEnvelope;
      setState({ kind: "ready", data });
    } catch (err: unknown) {
      const status =
        typeof (err as { statusCode?: number }).statusCode === "number"
          ? ((err as { statusCode: number }).statusCode)
          : 0;
      const message =
        toSafeUserError(err, { message: "Could not load notes." }).message;
      setState({ kind: "error", status, message });
    }
  }, [workflowId, teamId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const submitNote = useCallback(async () => {
    const trimmed = composeBody.trim();
    if (!trimmed) {
      setComposeError("Body is required.");
      return;
    }
    setSubmitting(true);
    setComposeError(null);
    try {
      await apiFetch(
        `/v1/reviewer-ops/workspace/${encodeURIComponent(workflowId)}/notes`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ teamId, type: composeType, body: trimmed }),
        },
      );
      setComposeBody("");
      // Reload so the new note appears with its real audit-emitted state.
      await load();
    } catch (err: unknown) {
      const status =
        typeof (err as { statusCode?: number }).statusCode === "number"
          ? ((err as { statusCode: number }).statusCode)
          : 0;
      if (isPlanRefusal(err)) {
        // PRO-R2-14 — the plan, not a membership problem.
        setComposeError(PLAN_REFUSAL_COPY);
      } else if (status === 403) {
        setComposeError(
          "Permission denied. Reviewer note creation requires workspace membership.",
        );
      } else if (status === 404) {
        setComposeError("Workflow not found in this workspace.");
      } else if (status === 400) {
        setComposeError(
          "Request rejected — note body must be 1–4000 characters.",
        );
      } else {
        const message =
          toSafeUserError(err, { message: "Could not create note." }).message;
        setComposeError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }, [composeBody, composeType, workflowId, teamId, load]);

  const visibleNotes =
    state.kind === "ready"
      ? filterType === "all"
        ? state.data.items
        : state.data.items.filter((n) => n.type === filterType)
      : [];

  return (
    <section
      className="app-panel"
      aria-labelledby={`${formId}-title`}
      style={{ marginBottom: 12, minWidth: 0 }}
      data-section="reviewer-notes"
      data-reviewer-notes-total={
        state.kind === "ready" ? state.data.summary.total : 0
      }
    >
      <div className="app-panel__head">
        <h2 id={`${formId}-title`} className="app-panel__title">{expansionCopy.text("Reviewer notes")}{state.kind === "ready" ? (
            <span className="app-field-help" style={{ margin: "0 0 0 6px", display: "inline" }}>{expansionCopy.text("· ")}{state.data.summary.total}{expansionCopy.text(" total")}</span>
          ) : null}
        </h2>
      </div>
      <div className="app-panel__body" style={{ minWidth: 0 }}>
      <p className="app-field-help" style={{ marginTop: 0, marginBottom: 8 }}>{expansionCopy.text("Structured notes attached to the evidence under this review. Every note is recorded in the workspace activity feed. Notes persist across reviewers and survive workflow transitions.")}</p>

      {/* ---- compose ---- (only for viewers the POST would accept) */}
      {!mayAdd ? (
        <p className="app-field-help" data-reviewer-notes-read-only style={{ marginTop: 0 }}>{expansionCopy.text("You can read these notes. Adding a note needs review permission in this workspace.")}</p>
      ) : null}
      {mayAdd ? (
      <form
        data-reviewer-notes-form
        onSubmit={(e) => {
          e.preventDefault();
          void submitNote();
        }}
        style={{ display: "grid", gap: 6, marginBottom: 10, minWidth: 0 }}
      >
        <label className="app-field-label" htmlFor={`${formId}-type`}>{expansionCopy.text("Type")}</label>
        <AppListbox
          id={`${formId}-type`}
          value={composeType}
          options={[
            ...NOTE_TYPE_OPTIONS.map((o) => ({ value: o.value, label: inspectorText(o.label, expansionCopy.locale) })),
          ]}
          onChange={(next) => setComposeType(next as ReviewerNoteType)}
          disabled={submitting}
          style={{ maxWidth: "100%" }}
          triggerProps={{ "data-reviewer-notes-compose-type": "" }}
        />
        <label className="app-field-label" htmlFor={`${formId}-body`}>{expansionCopy.text("Note")}</label>
        <textarea
          id={`${formId}-body`}
          className="app-input app-textarea"
          value={composeBody}
          onChange={(e) => setComposeBody(e.target.value)}
          disabled={submitting}
          maxLength={4000}
          rows={3}
          placeholder={expansionCopy.text("Write a structured reviewer note (1–4000 chars). Every note is audited.")}
          data-reviewer-notes-compose-body
          style={{ boxSizing: "border-box" }}
        />
        {composeError ? (
          <p role="alert" className="app-field-error" data-reviewer-notes-compose-error style={{ margin: 0 }}>
            {composeError}
          </p>
        ) : null}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <span className="app-field-help" style={{ margin: 0 }}>
            {composeBody.length}{expansionCopy.text("/4000")}</span>
          {!submitting && composeBody.trim().length === 0 ? (
            <span id={`${formId}-add-reason`} className="app-visually-hidden">{expansionCopy.text("Write the note first.")}</span>
          ) : null}
          {/* As Evidence notes: the filled secondary, never a page primary. */}
          <button
            type="submit"
            disabled={submitting || composeBody.trim().length === 0}
            aria-busy={submitting || undefined}
            aria-describedby={!submitting && composeBody.trim().length === 0 ? `${formId}-add-reason` : undefined}
            title={!submitting && composeBody.trim().length === 0 ? expansionCopy.text("Write the note first.") : undefined}
            data-reviewer-notes-compose-submit
            className="app-secondary-action app-secondary-action--filled"
          >
            {submitting ? expansionCopy.text("Adding…") : expansionCopy.text("Add note")}
          </button>
        </div>
      </form>
      ) : null}

      {/* ---- filter chips ---- */}
      {state.kind === "ready" && state.data.summary.total > 0 ? (
        <div
          role="group"
          aria-label={expansionCopy.text("Filter notes by type")}
          className="app-tabs"
          data-reviewer-notes-filter
          style={{ flexWrap: "wrap", height: "auto", marginBottom: 8, minWidth: 0 }}
        >
          <FilterChip
            label={expansionCopy.text("All")}
            active={filterType === "all"}
            onClick={() => setFilterType("all")}
            count={state.data.summary.total}
            dataValue="all"
          />
          {(["observation", "concern", "request_info", "escalation_context", "decision_rationale", "legal_hold_context", "redaction_context"] as ReviewerNoteType[]).map((t) => {
            const c = state.data.items.filter((n) => n.type === t).length;
            if (c === 0) return null;
            return (
              <FilterChip
                key={t}
                label={expansionCopy.text(inspectorText(NOTE_TYPE_LABELS[t], expansionCopy.locale))}
                active={filterType === t}
                onClick={() => setFilterType(t)}
                count={c}
                dataValue={t}
              />
            );
          })}
          {state.data.items.some((n) => n.type === "general") ? (
            <FilterChip
              label={expansionCopy.text("Legacy")}
              active={filterType === "general"}
              onClick={() => setFilterType("general")}
              count={state.data.items.filter((n) => n.type === "general").length}
              dataValue="general"
            />
          ) : null}
        </div>
      ) : null}

      {/* ---- list ---- */}
      {state.kind === "loading" ? (
        <div data-reviewer-notes-state="loading" className="app-field-help">{expansionCopy.text("Loading notes…")}</div>
      ) : null}
      {state.kind === "error" ? (
        <div
          role="alert"
          data-reviewer-notes-state="error"
          style={{ fontSize: 13, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}
        >
          {/* raw-identifier-ok: state.status here is the HTTP status number of a failed read */}
          {state.status === 403
            ? expansionCopy.text("You don't have permission to view notes for this workflow.")
            : state.status === 404
              ? expansionCopy.text("Workflow not found in this workspace.")
              : expansionCopy.text("Could not load notes.")}
          <button
            type="button"
            onClick={() => void load()}
            data-reviewer-notes-retry
            className="app-secondary-action"
          >{expansionCopy.text("Retry")}</button>
        </div>
      ) : null}
      {state.kind === "ready" && state.data.summary.total === 0 ? (
        <div data-reviewer-notes-state="empty" className="app-field-help" style={{ margin: 0 }}>
          {mayAdd
            ? expansionCopy.text("No notes yet. Add the first structured note above to anchor this review's context for future reviewers.")
            : expansionCopy.text("No notes yet.")}
        </div>
      ) : null}
      {state.kind === "ready" && visibleNotes.length === 0 && state.data.summary.total > 0 ? (
        <div data-reviewer-notes-state="filter-empty" style={{ fontSize: 13 }}>{expansionCopy.text("No notes of type")}{" "}
          <strong>{inspectorText(NOTE_TYPE_LABELS[filterType] ?? filterType, expansionCopy.locale)}</strong>{expansionCopy.text(". ")}{" "}
          <button
            type="button"
            onClick={() => setFilterType("all")}
            className="app-ghost-action"
          >{expansionCopy.text("Show all")}</button>
        </div>
      ) : null}
      {state.kind === "ready" && visibleNotes.length > 0 ? (
        <ul
          data-reviewer-notes-items
          data-reviewer-notes-visible-count={visibleNotes.length}
          style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}
        >
          {visibleNotes.map((n) => {
            return (
              <li
                key={n.id}
                data-reviewer-note-id={n.id}
                data-reviewer-note-type={n.type}
                data-reviewer-note-legacy={n.isLegacyPlainText ? "true" : "false"}
                className="app-inner-surface"
                style={{ padding: "0.55rem 0.7rem", minWidth: 0 }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 6,
                    flexWrap: "wrap",
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <AppStatusText
                      data-reviewer-note-type-chip={n.type}
                      tone={n.type === "concern" || n.type === "escalation_context" || n.type === "legal_hold_context" || n.type === "redaction_context" ? "amber" : "slate"}
                    >
                      {NOTE_TYPE_LABELS[n.type] ? inspectorText(NOTE_TYPE_LABELS[n.type], expansionCopy.locale) : expansionCopy.text(identifierLabel(n.type))}
                    </AppStatusText>
                    <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                      {reviewerIdentityLabel({ userId: n.author.userId, displayName: n.author.displayName, maskedEmail: n.author.email })}
                    </span>
                  </div>
                  <time dateTime={n.createdAt} className="app-field-help" style={{ margin: 0 }}>
                    {formatUserDateTime(n.createdAt)}
                  </time>
                </div>
                <div
                  data-reviewer-note-body
                  style={{
                    fontSize: 13,
                    marginTop: 4,
                    whiteSpace: "pre-wrap",
                    overflowWrap: "anywhere",
                  }}
                >
                  {n.body}
                </div>
                {n.isLegacyPlainText ? (
                  <div data-reviewer-note-legacy-banner className="app-field-help" style={{ marginTop: 4 }}>{expansionCopy.text("An older note, written before notes had a type.")}</div>
                ) : null}
                {n.resolvedAt ? (
                  <div data-reviewer-note-resolved className="app-field-help" style={{ marginTop: 4 }}>{expansionCopy.text("Resolved ")}{formatUserDateTime(n.resolvedAt)}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {state.kind === "ready" && state.data.nextCursor ? (
        <div className="review-toolbar" data-reviewer-notes-more>
          <button type="button" className="app-secondary-action" onClick={() => void loadOlder()} disabled={moreBusy} aria-busy={moreBusy || undefined}>
            {moreBusy ? expansionCopy.text("Loading…") : moreError ? expansionCopy.text("Retry loading older notes") : expansionCopy.text(`Load older notes (${state.data.items.length} of ${state.data.summary.total} shown)`)}
          </button>
          {moreError ? <span role="alert" className="app-field-error">{moreError}</span> : null}
        </div>
      ) : null}
      </div>
    </section>
  );
}

function FilterChip({
  label,
  active,
  onClick,
  count,
  dataValue,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  count: number;
  dataValue: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-reviewer-notes-filter-chip={dataValue}
      data-reviewer-notes-filter-active={active ? "true" : "false"}
      aria-pressed={active}
      className={active ? "app-tab is-active" : "app-tab"}
    >
      {label} <span className="app-tab__count">{count}</span>
    </button>
  );
}
