/**
 * Stage D (team remediation, T-065 / T-092 / T-081) — THE INBOX VIEWS.
 *
 * `/review` is the one review Inbox. A view is a queue slice the reviewer-ops
 * queue route serves (`GET /v1/reviewer-ops/queue?queue=<VIEW>`), selected by
 * `?view=` in the URL. The URL and the highlighted view always agree: the
 * page reads the view from the URL, and choosing a view writes the URL.
 *
 * One label per view, everywhere (T-092): "Assigned to me" is the view the
 * product called "My reviews", "Assigned (mine)" and "Open my queue";
 * "Inbox" is the page. The adjudication slice is "Conflicts", named apart from
 * filed challenges ("Challenged decisions", T-081).
 */

import { REVIEWER_OPS_QUEUE_TYPES, type ReviewerOpsQueueType } from "@proovra/shared";

/** The handoff slices the queue route derives from the current decision round. */
export const HANDOFF_VIEWS = ["AWAITING_SECOND_REVIEW", "AWAITING_ADJUDICATION"] as const;

export type InboxView = ReviewerOpsQueueType | (typeof HANDOFF_VIEWS)[number];

export const INBOX_VIEWS: ReadonlyArray<InboxView> = [...REVIEWER_OPS_QUEUE_TYPES, ...HANDOFF_VIEWS];

export const DEFAULT_INBOX_VIEW: InboxView = "MY_REVIEWS";

/** The page's name. */
export const INBOX_TITLE = "Inbox";

/** THE label map (T-092): exactly one label per view. */
export const INBOX_VIEW_LABELS: Readonly<Record<InboxView, string>> = {
  ALL_OPEN: "All open reviews",
  MY_REVIEWS: "Assigned to me",
  UNASSIGNED: "Unassigned",
  OVERDUE: "Overdue",
  DUE_SOON: "Due soon",
  ESCALATED: "Escalated",
  AWAITING_SECOND_REVIEW: "Awaiting second review",
  AWAITING_ADJUDICATION: "Conflicts",
  HIGH_PRIORITY: "High priority",
  LEGAL_HOLD: "Legal hold",
  WORKFLOW_BLOCKED: "Paused",
  INTEGRITY_RISK: "Integrity risk",
  EXTERNAL_INTAKE: "External intake",
  COMPLETED_RECENTLY: "Completed recently",
};

/**
 * Team experience 2026-11-29 — THE VIEW HIERARCHY. The Inbox shows a few
 * PRIMARY views as tabs at every width (they fit at 390 px and wrap at 200 %
 * zoom) and every other view in ONE "More views" menu, each option with a
 * one-line explanation. The primary views are the work a reviewer returns to:
 * what is theirs, and what is waiting for an owner; a member who may act on
 * others' reviews also gets the whole open queue. Deadline, escalation,
 * second-review and archive slices are states of that work, so they are menu
 * options — still one click, still `?view=`, never removed.
 */
export const PRIMARY_INBOX_VIEWS: ReadonlyArray<InboxView> = ["MY_REVIEWS", "UNASSIGNED"];

/**
 * Round 2 (2026-11-25) — views served only to members who may act on others'
 * reviews (`review.assign`, the REVIEW_ASSIGN capability): "All open reviews",
 * the whole workspace queue whoever holds each review. Never offered to anyone
 * else (the route refuses it with 403).
 */
export const ASSIGNER_INBOX_VIEWS: ReadonlyArray<InboxView> = ["ALL_OPEN"];

/** The tabs a viewer is offered, in order. */
export function primaryInboxViewsFor(canAssign: boolean): ReadonlyArray<InboxView> {
  return canAssign ? [...PRIMARY_INBOX_VIEWS, ...ASSIGNER_INBOX_VIEWS] : PRIMARY_INBOX_VIEWS;
}

export type InboxViewGroup = { label: string; views: ReadonlyArray<InboxView> };

/** The "More views" menu, grouped: attention, second review, everything else. */
export const MORE_INBOX_VIEW_GROUPS: ReadonlyArray<InboxViewGroup> = [
  { label: "Needs attention", views: ["OVERDUE", "DUE_SOON", "ESCALATED", "HIGH_PRIORITY", "WORKFLOW_BLOCKED"] },
  { label: "Second review", views: ["AWAITING_SECOND_REVIEW", "AWAITING_ADJUDICATION"] },
  { label: "Risk and holds", views: ["INTEGRITY_RISK", "LEGAL_HOLD"] },
  { label: "Other", views: ["EXTERNAL_INTAKE", "COMPLETED_RECENTLY"] },
];

export const MORE_INBOX_VIEWS: ReadonlyArray<InboxView> = MORE_INBOX_VIEW_GROUPS.flatMap((g) => g.views);

/** What each menu view holds, in one line (shown under its name). */
export const INBOX_VIEW_HINTS: Readonly<Record<InboxView, string>> = {
  ALL_OPEN: "Every open review in the workspace, whoever holds it.",
  MY_REVIEWS: "Open reviews assigned to you.",
  UNASSIGNED: "Open reviews waiting for an owner.",
  OVERDUE: "Past a review deadline.",
  DUE_SOON: "Inside the due-soon window.",
  ESCALATED: "With an active escalation.",
  HIGH_PRIORITY: "Marked high priority or urgent.",
  WORKFLOW_BLOCKED: "Paused reviews.",
  AWAITING_SECOND_REVIEW: "A first decision waits for an independent reviewer.",
  AWAITING_ADJUDICATION: "First and second decisions differ.",
  INTEGRITY_RISK: "Carrying an integrity escalation.",
  LEGAL_HOLD: "Evidence under an active legal hold.",
  EXTERNAL_INTAKE: "Submitted through an external intake link.",
  COMPLETED_RECENTLY: "Finished in the last 7 days.",
};

/**
 * Every view a viewer can choose, grouped as the menu shows them: the primary
 * views first ("Your work"), then the "More views" groups.
 */
export function inboxViewGroupsFor(canAssign: boolean): ReadonlyArray<InboxViewGroup> {
  return [{ label: "Your work", views: primaryInboxViewsFor(canAssign) }, ...MORE_INBOX_VIEW_GROUPS];
}

/**
 * F-30 — true when the URL names a view the Inbox does not know (`?view=` or
 * the legacy `?queue=` is present but neither is a view). The page then
 * replaces the URL with the default view so the address and the highlighted
 * view never disagree.
 */
export function inboxViewParamIsUnknown(params: ParamSource): boolean {
  const view = params?.get("view") ?? null;
  const queue = params?.get("queue") ?? null;
  if (isInboxView(view) || isInboxView(queue)) return false;
  return view !== null || queue !== null;
}

/** What a confirmed-empty view says (never shown for a failed load, T-067). */
export const INBOX_EMPTY_COPY: Readonly<Record<InboxView, string>> = {
  ALL_OPEN: "No reviews are open in this workspace.",
  MY_REVIEWS: "No reviews are assigned to you.",
  UNASSIGNED: "No reviews are waiting for an owner.",
  OVERDUE: "No reviews are overdue.",
  DUE_SOON: "No reviews are due soon.",
  ESCALATED: "No reviews have an active escalation.",
  HIGH_PRIORITY: "No reviews are high priority or urgent.",
  LEGAL_HOLD: "No reviews are under an active legal hold.",
  WORKFLOW_BLOCKED: "No reviews are paused.",
  INTEGRITY_RISK: "No reviews carry an integrity escalation.",
  EXTERNAL_INTAKE: "No external-intake reviews are waiting.",
  COMPLETED_RECENTLY: "No reviews were completed in the last 7 days.",
  AWAITING_SECOND_REVIEW: "No reviews are waiting for an independent second reviewer.",
  AWAITING_ADJUDICATION: "No conflicting reviews are waiting for adjudication.",
};

export function isInboxView(value: string | null | undefined): value is InboxView {
  return typeof value === "string" && (INBOX_VIEWS as ReadonlyArray<string>).includes(value);
}

type ParamSource = { get(name: string): string | null } | null | undefined;

/**
 * The view a URL asks for: `?view=` (canonical), else the legacy `?queue=`
 * that `/review/queues` links and saved bookmarks carry; else the default.
 */
export function inboxViewFromParams(params: ParamSource): InboxView {
  const view = params?.get("view") ?? null;
  if (isInboxView(view)) return view;
  const queue = params?.get("queue") ?? null;
  if (isInboxView(queue)) return queue;
  return DEFAULT_INBOX_VIEW;
}

/** The Inbox URL for a view. */
export function inboxHref(view: InboxView | null | undefined): string {
  return view && view !== DEFAULT_INBOX_VIEW ? `/review?view=${encodeURIComponent(view)}` : "/review";
}

/**
 * Where a retired `/review/queues?queue=X` link lands: the same view in the
 * Inbox (T-065). An unknown or missing queue lands on the default view.
 */
export function reviewQueuesRedirectTarget(params: Record<string, string | string[] | undefined>): string {
  const raw = params.view ?? params.queue;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return inboxHref(isInboxView(value ?? null) ? (value as InboxView) : null);
}

/**
 * T-074 — the Review page URL opened from an Inbox view: it carries the view,
 * so Back returns to it and Next item moves within it.
 */
export function reviewHrefFromInbox(workflowId: string, view: InboxView, opts: { focus?: boolean } = {}): string {
  const q = new URLSearchParams();
  q.set("from", "inbox");
  q.set("view", view);
  if (opts.focus) q.set("mode", "focus");
  return `/reviewer-ops/${encodeURIComponent(workflowId)}?${q.toString()}`;
}

/**
 * T-074 — the Back target of the Review page: the Inbox view it was opened
 * from, else the default Inbox.
 */
export function reviewBackTarget(params: ParamSource): { href: string; label: string } {
  const view = params?.get("view") ?? null;
  if (isInboxView(view)) {
    return { href: inboxHref(view), label: `Inbox · ${INBOX_VIEW_LABELS[view]}` };
  }
  return { href: "/review", label: INBOX_TITLE };
}
