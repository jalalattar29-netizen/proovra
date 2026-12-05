/**
 * Phase 8 — Notification template renderer.
 *
 * Pure. No I/O. The renderer is the privacy boundary: every field that
 * reaches an outgoing email body MUST be one of the explicitly-passed
 * fields below. Reviewer notes, raw tokens, token hashes, IP/UA, and
 * other workspace internals are not in the type — so they cannot be
 * accidentally rendered.
 *
 * Wording rule: every template avoids truth claims (authentic /
 * admissible / proven). PROOVRA notifications are operational; they do
 * not assert anything about the evidence content.
 */

import {
  escapeEmailHtml,
  getEmailBrandName,
  getEmailWebBaseUrl,
  renderEmailShell,
} from "../email.service.js";
import type { NotificationEventType } from "@proovra/shared";
import { formatTimestampForReportUtc } from "@proovra/shared";

// -----------------------------------------------------------------------------
// Per-event template context shapes — strictly typed to enforce the
// "never leak internals" rule. Adding a new field requires explicit
// review.
// -----------------------------------------------------------------------------

export type EvidenceRequestTemplateContext = {
  workspaceName: string;
  requestTitle: string;
  requestInstructions: string | null;
  dueAtUtcIso: string | null;
  // Intake URL is the only token-bearing field — it is the contributor's
  // entry point. Token hash NEVER appears.
  intakeUrl: string | null;
  // What the recipient is being asked to provide.
  deliverableSummaries: Array<{
    title: string;
    required: boolean;
  }>;
};

export type EvidenceRequestResponseReceivedContext = {
  workspaceName: string;
  requestTitle: string;
  // Deep link to the authenticated evidence detail view.
  evidenceUrl: string | null;
};

export type EvidenceRequestNeedsMoreInfoContext = {
  workspaceName: string;
  requestTitle: string;
  // Operator-facing safe summary — NOT the raw reviewer note.
  // Templates accept a single safe-to-show "context message" already
  // sanitized by the caller.
  contextMessage: string;
  intakeUrl: string | null;
};

export type ReviewRequestAssignedContext = {
  workspaceName: string;
  requestTitle: string;
  reviewerName: string | null;
  requestUrl: string | null;
};

export type ExternalIntakeLinkCreatedContext = {
  workspaceName: string;
  intakeUrl: string;
  expiresAtUtcIso: string | null;
};

export type ExternalIntakeSubmittedContext = {
  workspaceName: string;
  evidenceUrl: string | null;
  intakeMode: string;
};

export type EvidenceRequestSimpleContext = {
  workspaceName: string;
  requestTitle: string;
};

/**
 * Operations Center digest — bounded list of item TITLES + categories the
 * recipient was already authorized to see when the item surfaced. Never
 * raw content, never other users' data, never admin-only enrichment.
 */
export type OperationsDigestContext = {
  workspaceName: string;
  cadenceLabel: string; // "Hourly" | "Daily" | "Weekly"
  items: Array<{ title: string; category: string; severity: string }>;
  totalUnread: number;
  operationsCenterUrl: string | null;
};

/**
 * Members & access lifecycle (members audit AUD-04). The workspace name, the
 * change, and — for a role change — the new role's display label. Nothing
 * else: no other member, no actor identity, no reason text.
 */
export type MembershipLifecycleContext = {
  workspaceName: string;
  roleLabel: string | null;
  actionUrl: string | null;
  effectiveOnLabel?: string | null;
  /**
   * OA-40 — the customer-safe reason CATEGORY sentence for an organization
   * suspension or resume ("a billing matter"). Never the operator's note.
   */
  reasonLabel?: string | null;
};

/**
 * B7A-F-006 — the owner's key-compromise notice. Deliberately minimal: a link
 * to the record and whether a replacement can be requested. No key identity,
 * fingerprint, operator reason, record title or content.
 */
export type SigningKeyCompromiseNoticeContext = {
  actionUrl: string | null;
  replacementAvailable: boolean;
  /**
   * What the notice is about (absent = a record). A destruction certificate is
   * the workspace's record that records were destroyed; it is never re-issued.
   */
  subject?: "record" | "destruction_certificate";
  /**
   * Affected outputs no replacement restores, stated plainly so the notice
   * never implies a valid replacement exists for them.
   */
  notReplaceable?: Array<"RECORD_SIGNATURE" | "CUSTODY_ATTESTATIONS">;
};

// Discriminated union the renderer accepts. Adding an event type means
// adding both an entry here and a renderer branch below.
export type TemplateContext =
  | { kind: "EvidenceRequest"; data: EvidenceRequestTemplateContext }
  | { kind: "ResponseReceived"; data: EvidenceRequestResponseReceivedContext }
  | { kind: "NeedsMoreInfo"; data: EvidenceRequestNeedsMoreInfoContext }
  | { kind: "ReviewAssigned"; data: ReviewRequestAssignedContext }
  | { kind: "IntakeLinkCreated"; data: ExternalIntakeLinkCreatedContext }
  | { kind: "IntakeSubmitted"; data: ExternalIntakeSubmittedContext }
  | { kind: "Simple"; data: EvidenceRequestSimpleContext }
  | { kind: "OperationsDigest"; data: OperationsDigestContext }
  | { kind: "MembershipLifecycle"; data: MembershipLifecycleContext }
  | { kind: "SigningKeyCompromiseNotice"; data: SigningKeyCompromiseNoticeContext };

export type RenderedTemplate = {
  subject: string;
  html: string;
  text: string;
  plaintextPreview: string;
};

// -----------------------------------------------------------------------------
// B2B-F-08 — every member-addressed, preference-governed email (digests,
// review / escalation / SLA reminders, discussion mentions and replies)
// carries the way to the control that stops it: the Notifications pane of
// Settings (`/settings#notifications`, signed-in). There is no signed
// one-click unsubscribe token in the platform today, so no List-Unsubscribe
// header is claimed; the link is the honest equivalent.
// -----------------------------------------------------------------------------

export const MANAGE_NOTIFICATION_PREFERENCES_LABEL =
  "Manage notification preferences";

export function manageNotificationPreferencesUrl(): string {
  return `${getEmailWebBaseUrl().replace(/\/+$/, "")}/settings#notifications`;
}

function managePreferencesLinks(): Array<{ label: string; url: string }> {
  return [
    {
      label: MANAGE_NOTIFICATION_PREFERENCES_LABEL,
      url: manageNotificationPreferencesUrl(),
    },
  ];
}

function managePreferencesTextLine(): string {
  return `${MANAGE_NOTIFICATION_PREFERENCES_LABEL}: ${manageNotificationPreferencesUrl()}`;
}

// -----------------------------------------------------------------------------
// renderTransactionalTemplate
// -----------------------------------------------------------------------------

export function renderTransactionalTemplate(
  eventType: NotificationEventType,
  ctx: TemplateContext,
): RenderedTemplate {
  switch (eventType) {
    case "EVIDENCE_REQUEST_SENT":
      return renderEvidenceRequestSent(expectCtx(ctx, "EvidenceRequest"));
    case "EVIDENCE_REQUEST_REMINDER":
      return renderEvidenceRequestReminder(expectCtx(ctx, "EvidenceRequest"));
    case "EVIDENCE_REQUEST_RESPONSE_RECEIVED":
      return renderResponseReceived(expectCtx(ctx, "ResponseReceived"));
    case "EVIDENCE_REQUEST_NEEDS_MORE_INFO":
      return renderNeedsMoreInfo(expectCtx(ctx, "NeedsMoreInfo"));
    case "EVIDENCE_REQUEST_FULFILLED":
      return renderRequestStatusUpdate(
        expectCtx(ctx, "Simple"),
        "fulfilled",
      );
    case "EVIDENCE_REQUEST_CANCELLED":
      return renderRequestStatusUpdate(
        expectCtx(ctx, "Simple"),
        "cancelled",
      );
    case "EVIDENCE_REQUEST_CLOSED":
      return renderRequestStatusUpdate(expectCtx(ctx, "Simple"), "closed");
    case "REVIEW_REQUEST_ASSIGNED":
      return renderReviewAssigned(expectCtx(ctx, "ReviewAssigned"));
    // Phase 13 — extra review-operations templates. All reuse the
    // ReviewAssigned context shape (which already includes workspace
    // name + request title + url). We adjust the subject line below
    // to reflect the action; private review notes are NEVER emitted.
    case "REVIEW_REASSIGNED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review reassigned",
        "You have been assigned as the new reviewer",
      );
    case "REVIEW_ESCALATED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review escalated",
        "A review you own has been escalated",
      );
    case "REVIEW_OVERDUE_REMINDER":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review overdue",
        "A review you own is past its due date",
      );
    case "REVIEW_DUE_SOON_REMINDER":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review due soon",
        "A review you own is coming up on its due date",
      );
    case "REVIEW_INACTIVITY_REMINDER":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review waiting on you",
        "A review you own has had no recent activity",
      );
    case "REVIEW_NEEDS_MORE_INFO":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review needs more information",
        "Additional information has been requested",
      );
    case "REVIEW_RESPONSE_RECEIVED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Review response received",
        "A response has been received on a review you own",
      );
    // TEAM-SPEC R3 — a first review was recorded and an independent second
    // reviewer must be assigned. Sent to assignment managers, never to the
    // first reviewer; the link opens the review inspector (reassign lives there).
    case "REVIEW_SECOND_REVIEW_REQUIRED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Second review required",
        "A first review was recorded. Assign an independent second reviewer",
      );
    // Team remediation T-159 — the reviewer the second review was handed to.
    case "REVIEW_SECOND_REVIEW_ASSIGNED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Second review assigned to you",
        "A first review was recorded. You are the independent second reviewer",
      );
    // Team remediation T-160 — nobody in the workspace can give the required
    // second review; the owner is told what they can do.
    case "REVIEW_SECOND_REVIEWER_UNAVAILABLE":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "No one can give the second decision yet",
        // Review remediation (F-05) — the shared wording: the first decision is
        // recorded and pending; the staffing path is an invitation, never
        // "placement" (Team placement is an opt-in policy).
        "A first decision is recorded and is waiting for an independent second decision, and nobody else in the workspace can give it yet. Invite a member with review permission, then assign the second review",
      );
    case "EXTERNAL_INTAKE_LINK_CREATED":
      return renderIntakeLinkCreated(expectCtx(ctx, "IntakeLinkCreated"));
    case "EXTERNAL_INTAKE_SUBMITTED":
      return renderIntakeSubmitted(expectCtx(ctx, "IntakeSubmitted"));
    case "OPERATIONS_DIGEST":
      return renderOperationsDigest(expectCtx(ctx, "OperationsDigest"));
    // Phase 16 — collaboration variants reuse the ReviewAssigned
    // context shape so bodies stay workspace-only (no message text,
    // no thread internals).
    case "DISCUSSION_MENTION_RECEIVED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "You were mentioned",
        "You were @mentioned in a workspace discussion",
      );
    case "DISCUSSION_REPLY_RECEIVED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Discussion reply",
        "A discussion you participate in has a new reply",
      );
    case "DISCUSSION_RESOLVED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Discussion resolved",
        "A discussion you participate in has been resolved",
      );
    case "DISCUSSION_REOPENED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Discussion reopened",
        "A discussion you participate in has been reopened",
      );
    case "CONTRIBUTOR_REPLY_RECEIVED":
      return renderReviewVariant(
        expectCtx(ctx, "ReviewAssigned"),
        "Contributor reply",
        "An external contributor replied on a discussion you own",
      );
    case "WORKSPACE_ACCESS_REMOVED":
    case "WORKSPACE_ACCESS_SUSPENDED":
    case "WORKSPACE_ACCESS_RESTORED":
    case "WORKSPACE_ROLE_CHANGED":
    case "WORKSPACE_OWNERSHIP_RECEIVED":
    case "WORKSPACE_CLOSED":
    case "ACCOUNT_CLOSED":
    case "ACCOUNT_CLOSURE_BLOCKED":
    case "ORGANIZATION_TERMINATION_SCHEDULED":
    case "ORGANIZATION_SUSPENDED":
    case "ORGANIZATION_RESUMED":
      return renderMembershipLifecycle(eventType, expectCtx(ctx, "MembershipLifecycle"));
    case "SIGNING_KEY_COMPROMISE_NOTICE":
      return renderSigningKeyCompromiseNotice(expectCtx(ctx, "SigningKeyCompromiseNotice"));
    case "SUPPORT_ACCESS_REQUESTED":
    case "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL":
      return renderSupportAccessNotice(eventType, expectCtx(ctx, "MembershipLifecycle"));
    default: {
      const _exhaustive: never = eventType;
      throw new Error(
        `renderTransactionalTemplate: no renderer for ${_exhaustive}`,
      );
    }
  }
}

// Type-safe context extractor. Each overload returns the precise data
// shape for the requested kind. Using overloads instead of `Extract<>`
// because TypeScript cannot narrow Extract<> conditionally inside a
// generic function body, but it CAN match overloads at the call site.
function expectCtx(ctx: TemplateContext, kind: "EvidenceRequest"): EvidenceRequestTemplateContext;
function expectCtx(ctx: TemplateContext, kind: "ResponseReceived"): EvidenceRequestResponseReceivedContext;
function expectCtx(ctx: TemplateContext, kind: "NeedsMoreInfo"): EvidenceRequestNeedsMoreInfoContext;
function expectCtx(ctx: TemplateContext, kind: "ReviewAssigned"): ReviewRequestAssignedContext;
function expectCtx(ctx: TemplateContext, kind: "IntakeLinkCreated"): ExternalIntakeLinkCreatedContext;
function expectCtx(ctx: TemplateContext, kind: "IntakeSubmitted"): ExternalIntakeSubmittedContext;
function expectCtx(ctx: TemplateContext, kind: "Simple"): EvidenceRequestSimpleContext;
function expectCtx(ctx: TemplateContext, kind: "OperationsDigest"): OperationsDigestContext;
function expectCtx(ctx: TemplateContext, kind: "MembershipLifecycle"): MembershipLifecycleContext;
function expectCtx(ctx: TemplateContext, kind: "SigningKeyCompromiseNotice"): SigningKeyCompromiseNoticeContext;
function expectCtx(ctx: TemplateContext, kind: TemplateContext["kind"]): unknown {
  if (ctx.kind !== kind) {
    throw new Error(
      `renderTransactionalTemplate: expected context kind "${kind}" but got "${ctx.kind}"`,
    );
  }
  return ctx.data;
}

// -----------------------------------------------------------------------------
// Individual renderers
// -----------------------------------------------------------------------------

function renderEvidenceRequestSent(
  d: EvidenceRequestTemplateContext,
): RenderedTemplate {
  const app = getEmailBrandName();
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const title = escapeEmailHtml(d.requestTitle);
  const instructions = d.requestInstructions
    ? escapeEmailHtml(d.requestInstructions)
    : "";
  const due = d.dueAtUtcIso
    ? `<div style="margin:0 0 12px 0;"><strong>Please respond by:</strong> ${escapeEmailHtml(
        formatTimestampForReportUtc(d.dueAtUtcIso),
      )}</div>`
    : "";
  const deliverableList =
    d.deliverableSummaries.length > 0
      ? `
        <div style="margin:0 0 12px 0;"><strong>What's needed:</strong></div>
        <ul style="margin:0 0 16px 18px; padding:0;">
          ${d.deliverableSummaries
            .map(
              (item) =>
                `<li style="margin:0 0 6px 0;">${escapeEmailHtml(item.title)}${item.required ? " (required)" : ""}</li>`,
            )
            .join("")}
        </ul>
      `
      : "";

  const body = `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> has asked you to provide evidence
      using a secure ${escapeEmailHtml(app)} link.
    </div>
    <div style="margin:0 0 12px 0;"><strong>Request:</strong> ${title}</div>
    ${instructions ? `<div style="margin:0 0 12px 0;">${instructions}</div>` : ""}
    ${due}
    ${deliverableList}
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      The link below is unique to this request. Please do not share it.
    </div>
  `.trim();

  const html = renderEmailShell({
    title: `Evidence requested by ${d.workspaceName}`,
    preheader: `${d.workspaceName} is asking you to submit evidence securely.`,
    bodyHtml: body,
    ctaText: d.intakeUrl ? "Open secure upload page" : undefined,
    ctaUrl: d.intakeUrl ?? undefined,
    secondaryText:
      "If you didn't expect this request, you can ignore this email.",
  });

  const text = [
    `Evidence requested by ${d.workspaceName}`,
    "",
    `Request: ${d.requestTitle}`,
    d.requestInstructions ? "" : null,
    d.requestInstructions ?? "",
    d.dueAtUtcIso
      ? `Please respond by: ${formatTimestampForReportUtc(d.dueAtUtcIso)}`
      : null,
    d.deliverableSummaries.length > 0 ? "" : null,
    d.deliverableSummaries.length > 0 ? "What's needed:" : null,
    ...d.deliverableSummaries.map(
      (item) => `  - ${item.title}${item.required ? " (required)" : ""}`,
    ),
    "",
    d.intakeUrl ? `Secure upload link: ${d.intakeUrl}` : null,
    "",
    "If you didn't expect this request, you can safely ignore this email.",
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");

  return {
    subject: `Evidence requested by ${d.workspaceName}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderEvidenceRequestReminder(
  d: EvidenceRequestTemplateContext,
): RenderedTemplate {
  const base = renderEvidenceRequestSent(d);
  return {
    ...base,
    subject: `Reminder: ${base.subject}`,
  };
}

function renderResponseReceived(
  d: EvidenceRequestResponseReceivedContext,
): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const title = escapeEmailHtml(d.requestTitle);
  const body = `
    <div style="margin:0 0 12px 0;">
      A response has been submitted for the request
      <strong>${title}</strong> in ${workspaceName}.
    </div>
    <div style="margin:0 0 12px 0;">
      Open the request to review the submitted materials and record your
      decision.
    </div>
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      Submission of a response does not assert authenticity or legal
      admissibility. Your review decision is recorded for internal
      workflow tracking only.
    </div>
  `.trim();

  const html = renderEmailShell({
    title: "Response received",
    preheader: `New submission for "${d.requestTitle}".`,
    bodyHtml: body,
    ctaText: d.evidenceUrl ? "Open in review queue" : undefined,
    ctaUrl: d.evidenceUrl ?? undefined,
  });

  const text = [
    `Response received for "${d.requestTitle}"`,
    "",
    `Workspace: ${d.workspaceName}`,
    d.evidenceUrl ? `Open in review queue: ${d.evidenceUrl}` : null,
    "",
    "Submission of a response does not assert authenticity or legal admissibility.",
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");

  return {
    subject: `Response received: ${d.requestTitle}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderNeedsMoreInfo(
  d: EvidenceRequestNeedsMoreInfoContext,
): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const title = escapeEmailHtml(d.requestTitle);
  const contextMessage = escapeEmailHtml(d.contextMessage);
  const body = `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> has reviewed the materials submitted
      for the request <strong>${title}</strong> and is asking for additional
      context.
    </div>
    <div style="margin:0 0 12px 0;">${contextMessage}</div>
    ${
      d.intakeUrl
        ? `<div style="margin:0 0 12px 0;">You can return to the secure upload page using the button below.</div>`
        : ""
    }
  `.trim();

  const html = renderEmailShell({
    title: "Additional information requested",
    preheader: `${d.workspaceName} needs more context for "${d.requestTitle}".`,
    bodyHtml: body,
    ctaText: d.intakeUrl ? "Open secure upload page" : undefined,
    ctaUrl: d.intakeUrl ?? undefined,
  });

  const text = [
    `Additional information requested: ${d.requestTitle}`,
    "",
    d.contextMessage,
    "",
    d.intakeUrl ? `Secure upload link: ${d.intakeUrl}` : null,
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");

  return {
    subject: `Additional information requested: ${d.requestTitle}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderRequestStatusUpdate(
  d: EvidenceRequestSimpleContext,
  decision: "fulfilled" | "cancelled" | "closed",
): RenderedTemplate {
  const labels: Record<typeof decision, string> = {
    fulfilled: "Fulfilled",
    cancelled: "Cancelled",
    closed: "Closed",
  };
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const title = escapeEmailHtml(d.requestTitle);
  const body = `
    <div style="margin:0 0 12px 0;">
      The request <strong>${title}</strong> in ${workspaceName} has been
      marked <strong>${labels[decision]}</strong>.
    </div>
  `.trim();
  const html = renderEmailShell({
    title: `Request ${labels[decision].toLowerCase()}`,
    preheader: `"${d.requestTitle}" — ${labels[decision]}.`,
    bodyHtml: body,
  });
  const text = [
    `Request ${labels[decision].toLowerCase()}: ${d.requestTitle}`,
    "",
    `Workspace: ${d.workspaceName}`,
  ].join("\n");
  return {
    subject: `Request ${labels[decision].toLowerCase()}: ${d.requestTitle}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderReviewAssigned(
  d: ReviewRequestAssignedContext,
): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const title = escapeEmailHtml(d.requestTitle);
  const body = `
    <div style="margin:0 0 12px 0;">
      You have been assigned as the reviewer for the request
      <strong>${title}</strong> in ${workspaceName}.
    </div>
  `.trim();
  const html = renderEmailShell({
    title: "You have a new review assignment",
    preheader: `Assigned: "${d.requestTitle}".`,
    bodyHtml: body,
    ctaText: d.requestUrl ? "Open the request" : undefined,
    ctaUrl: d.requestUrl ?? undefined,
    secondaryLinks: managePreferencesLinks(),
  });
  const text = [
    `New review assignment: ${d.requestTitle}`,
    "",
    `Workspace: ${d.workspaceName}`,
    d.requestUrl ? `Open: ${d.requestUrl}` : null,
    managePreferencesTextLine(),
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
  return {
    subject: `Assigned: ${d.requestTitle}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderReviewVariant(
  d: ReviewRequestAssignedContext,
  subjectPrefix: string,
  headline: string,
): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const title = escapeEmailHtml(d.requestTitle);
  const headlineEsc = escapeEmailHtml(headline);
  const body = `
    <div style="margin:0 0 12px 0;">
      ${headlineEsc} for
      <strong>${title}</strong> in ${workspaceName}.
    </div>
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      Open the workspace to see the latest review status and history.
      Internal review notes and decisions stay in the workspace and are
      never sent by email.
    </div>
  `.trim();
  const html = renderEmailShell({
    title: subjectPrefix,
    preheader: `${subjectPrefix}: "${d.requestTitle}".`,
    bodyHtml: body,
    ctaText: d.requestUrl ? "Open the workspace" : undefined,
    ctaUrl: d.requestUrl ?? undefined,
    secondaryLinks: managePreferencesLinks(),
  });
  const text = [
    `${subjectPrefix}: ${d.requestTitle}`,
    "",
    `Workspace: ${d.workspaceName}`,
    d.requestUrl ? `Open: ${d.requestUrl}` : null,
    managePreferencesTextLine(),
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
  return {
    subject: `${subjectPrefix}: ${d.requestTitle}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderIntakeLinkCreated(
  d: ExternalIntakeLinkCreatedContext,
): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const expiry = d.expiresAtUtcIso
    ? formatTimestampForReportUtc(d.expiresAtUtcIso)
    : null;
  const body = `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> has shared a secure upload link
      with you.
    </div>
    ${
      expiry
        ? `<div style="margin:0 0 12px 0;"><strong>Expires:</strong> ${escapeEmailHtml(expiry)}</div>`
        : ""
    }
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      The link is unique to you. Please do not share it.
    </div>
  `.trim();
  const html = renderEmailShell({
    title: `Secure upload link from ${d.workspaceName}`,
    preheader: `${d.workspaceName} sent a secure upload link.`,
    bodyHtml: body,
    ctaText: "Open secure upload page",
    ctaUrl: d.intakeUrl,
  });
  const text = [
    `Secure upload link from ${d.workspaceName}`,
    "",
    `Open: ${d.intakeUrl}`,
    expiry ? `Expires: ${expiry}` : null,
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
  return {
    subject: `Secure upload link from ${d.workspaceName}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

function renderOperationsDigest(d: OperationsDigestContext): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const listedItems = d.items.slice(0, 15);
  const overflow = d.totalUnread - listedItems.length;
  const rowsHtml = listedItems
    .map(
      (it) =>
        `<li style="margin:0 0 6px 0;">[${escapeEmailHtml(it.severity.toUpperCase())}] ${escapeEmailHtml(it.category)} — ${escapeEmailHtml(it.title)}</li>`,
    )
    .join("");
  const body = `
    <div style="margin:0 0 12px 0;">
      Your ${escapeEmailHtml(d.cadenceLabel.toLowerCase())} Operations Center
      digest for ${workspaceName}: ${d.totalUnread} unread operational
      item${d.totalUnread === 1 ? "" : "s"}.
    </div>
    <ul style="margin:0 0 12px 0; padding-left:18px;">${rowsHtml}</ul>
    ${overflow > 0 ? `<div style="margin:0 0 12px 0;">…and ${overflow} more in the Operations Center.</div>` : ""}
  `.trim();
  const html = renderEmailShell({
    title: `${d.cadenceLabel} operations digest`,
    preheader: `${d.totalUnread} unread operational item${d.totalUnread === 1 ? "" : "s"} in ${d.workspaceName}.`,
    bodyHtml: body,
    ctaText: d.operationsCenterUrl ? "Open the Operations Center" : undefined,
    ctaUrl: d.operationsCenterUrl ?? undefined,
    secondaryLinks: managePreferencesLinks(),
  });
  const text = [
    `${d.cadenceLabel} operations digest — ${d.workspaceName}`,
    `${d.totalUnread} unread operational item${d.totalUnread === 1 ? "" : "s"}:`,
    ...listedItems.map(
      (it) => `- [${it.severity.toUpperCase()}] ${it.category} — ${it.title}`,
    ),
    overflow > 0 ? `…and ${overflow} more.` : null,
    d.operationsCenterUrl ? `Open: ${d.operationsCenterUrl}` : null,
    managePreferencesTextLine(),
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
  return {
    subject: `${d.cadenceLabel} operations digest — ${d.workspaceName} (${d.totalUnread} unread)`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

type MembershipLifecycleEvent =
  | "WORKSPACE_ACCESS_REMOVED"
  | "WORKSPACE_ACCESS_SUSPENDED"
  | "WORKSPACE_ACCESS_RESTORED"
  | "WORKSPACE_ROLE_CHANGED"
  | "WORKSPACE_OWNERSHIP_RECEIVED"
  | "WORKSPACE_CLOSED"
  | "ACCOUNT_CLOSED"
  | "ACCOUNT_CLOSURE_BLOCKED"
  | "ORGANIZATION_TERMINATION_SCHEDULED"
  | "ORGANIZATION_SUSPENDED"
  | "ORGANIZATION_RESUMED";

function renderMembershipLifecycle(
  eventType: MembershipLifecycleEvent,
  d: MembershipLifecycleContext,
): RenderedTemplate {
  const brand = getEmailBrandName();
  const role = d.roleLabel ?? "a new role";
  const copy: Record<MembershipLifecycleEvent, { title: string; line: string }> = {
    WORKSPACE_ACCESS_REMOVED: {
      title: "Your workspace access was removed",
      // F-16 — the removal also ends every session of the account (Phase 19
      // invariant, session-revocation.service.ts), so the person is told why
      // their devices asked them to sign in again.
      line: `Your access to the workspace ${d.workspaceName} was removed. Records you created there stay with the workspace under its retention and legal hold rules. For security, a change to your workspace access signs you out on every device; sign in again to continue in your own workspace.`,
    },
    WORKSPACE_ACCESS_SUSPENDED: {
      title: "Your workspace access was suspended",
      line: `Your access to the workspace ${d.workspaceName} was suspended. A workspace administrator can restore it. For security, a change to your workspace access signs you out on every device; sign in again to continue in your own workspace.`,
    },
    WORKSPACE_ACCESS_RESTORED: {
      title: "Your workspace access was restored",
      line: `Your access to the workspace ${d.workspaceName} was restored.`,
    },
    WORKSPACE_ROLE_CHANGED: {
      title: "Your workspace role changed",
      line: `Your role in the workspace ${d.workspaceName} is now ${role}.`,
    },
    WORKSPACE_OWNERSHIP_RECEIVED: {
      title: "You now own a workspace",
      line: `Ownership of the workspace ${d.workspaceName} was transferred to you.`,
    },
    WORKSPACE_CLOSED: {
      title: "A workspace you belonged to was closed",
      line: `The workspace ${d.workspaceName} was closed, and your access to it has ended. Its records remain governed by retention and legal hold.`,
    },
    ORGANIZATION_TERMINATION_SCHEDULED: {
      title: "Your organization's contract is ending",
      line: `The contract of ${d.workspaceName} is being terminated${
        d.effectiveOnLabel ? `, and the organization closes on ${d.effectiveOnLabel}` : ""
      }. Export what you need before then, and contact your account manager with any questions. Records remain governed by retention and legal hold.`,
    },
    // OA-40 (owner decision 2E) — the organization's owners and administrators
    // hear about a platform suspension and its end. A reason CATEGORY only:
    // the operator's own note is never part of this message.
    ORGANIZATION_SUSPENDED: {
      title: "Your organization has been suspended",
      line: `${brand} has suspended the organization ${d.workspaceName}${
        d.reasonLabel ? ` because of ${d.reasonLabel}` : ""
      }. While it is suspended its members cannot sign in to its workspaces, and its single sign-on, provisioning and API access are paused. Nothing has been deleted: records remain governed by retention and legal hold. Contact your account manager or ${brand} support to resolve this.`,
    },
    ORGANIZATION_RESUMED: {
      title: "Your organization has been resumed",
      line: `${brand} has resumed the organization ${d.workspaceName}. Members can sign in again; sessions that were ended need a new sign-in, and invitations that were open when it was suspended need to be sent again.`,
    },
    ACCOUNT_CLOSED: {
      title: `Your ${brand} account was closed`,
      line: `Your ${brand} account was closed. Records held by workspaces remain governed by their retention and legal hold rules.`,
    },
    // PRO-N1-12 — the person must not believe the account closed.
    ACCOUNT_CLOSURE_BLOCKED: {
      title: `Your ${brand} account was not closed`,
      line: `Your request to close your ${brand} account could not be carried out, usually because something that prevents closure appeared during the waiting period (for example an active subscription, a legal hold or an organization you own). Your account is unchanged and you can still sign in. Open Settings, Privacy and data, to see what is needed, then request closure again.`,
    },
  };
  const { title, line } = copy[eventType];
  const html = renderEmailShell({
    title,
    preheader: line.slice(0, 120),
    bodyHtml: `<div style="margin:0 0 12px 0;">${escapeEmailHtml(line)}</div>`,
    ctaText: d.actionUrl ? "Open your workspaces" : undefined,
    ctaUrl: d.actionUrl ?? undefined,
  });
  const text = [title, "", line, d.actionUrl ? `Open: ${d.actionUrl}` : null]
    .filter((l): l is string => typeof l === "string")
    .join("\n");
  return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
}

/**
 * OA-13 — support access notices to the customer's owners and administrators.
 * `workspaceName` carries the customer's name and `actionUrl` the signed-in
 * page where the request is decided. Nothing else: no operator reason, no
 * grant id, no token, no record detail.
 */
function renderSupportAccessNotice(
  eventType: "SUPPORT_ACCESS_REQUESTED" | "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL",
  d: MembershipLifecycleContext,
): RenderedTemplate {
  const brand = getEmailBrandName();
  const requested = eventType === "SUPPORT_ACCESS_REQUESTED";
  const title = requested
    ? `${brand} support is asking for access to ${d.workspaceName}`
    : `${brand} support started emergency access to ${d.workspaceName}`;
  const line = requested
    ? `${brand} support has asked for time-limited support access to ${d.workspaceName}. Nothing is disclosed until an owner or administrator approves it. Sign in to read what is requested, for how long and why, and to approve or deny it. If nobody answers, the request lapses.`
    : `${brand} support started time-limited support access to ${d.workspaceName} without a customer approval, and recorded why. Sign in to read the reason and the time it ends. An owner or administrator can revoke it at any moment.`;
  const html = renderEmailShell({
    title,
    preheader: line.slice(0, 120),
    bodyHtml: `<div style="margin:0 0 12px 0;">${escapeEmailHtml(line)}</div>`,
    ctaText: d.actionUrl ? "Review support access" : undefined,
    ctaUrl: d.actionUrl ?? undefined,
  });
  const text = [title, "", line, d.actionUrl ? `Open: ${d.actionUrl}` : null]
    .filter((l): l is string => typeof l === "string")
    .join("\n");
  return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
}

function renderSigningKeyCompromiseNotice(d: SigningKeyCompromiseNoticeContext): RenderedTemplate {
  const brand = getEmailBrandName();
  // B7A-F-006 — a destruction certificate: what is true, and that it is not re-issued.
  if (d.subject === "destruction_certificate") {
    const title = `A ${brand} signing key used for a destruction certificate was withdrawn`;
    const lines = [
      `As a precaution, ${brand} withdrew a signing key that signed a destruction certificate of your workspace.`,
      "The certificate is kept exactly as it was. Verification now shows its signature as made by a revoked key, so it is no longer presented as presently trusted.",
      "A destruction certificate records a destruction that already happened, so it is not re-issued and no replacement certificate is available.",
    ];
    const html = renderEmailShell({
      title,
      preheader: lines[0]!.slice(0, 120),
      bodyHtml: lines.map((l) => `<div style="margin:0 0 12px 0;">${escapeEmailHtml(l)}</div>`).join(""),
      ctaText: d.actionUrl ? "Open destruction requests" : undefined,
      ctaUrl: d.actionUrl ?? undefined,
    });
    const text = [title, "", ...lines, d.actionUrl ? `Open: ${d.actionUrl}` : null]
      .filter((l): l is string => typeof l === "string")
      .join("\n");
    return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
  }
  const title = `A ${brand} signing key used for one of your records was withdrawn`;
  const notReplaceable = new Set(d.notReplaceable ?? []);
  const lines = [
    `As a precaution, ${brand} withdrew a signing key that signed or sealed an issued report or verification package of one of your records.`,
    "Your record and everything already issued stay exactly as they were. Verification now shows that signature as made by a revoked key, so it is no longer presented as presently trusted.",
    d.replacementAvailable
      ? "You can request a replacement verification package from the record. It is linked to the original and costs nothing."
      : "Open the record to see what verification shows now.",
    notReplaceable.has("RECORD_SIGNATURE")
      ? "The record's own signature was made with that key. A replacement cannot re-sign the record without changing its history, so no replacement is issued for it."
      : null,
    notReplaceable.has("CUSTODY_ATTESTATIONS")
      ? "Custody-event attestations made with that key are not re-signed by a replacement; they stay in the record's history."
      : null,
  ].filter((l): l is string => typeof l === "string");
  const html = renderEmailShell({
    title,
    preheader: lines[0]!.slice(0, 120),
    bodyHtml: lines.map((l) => `<div style="margin:0 0 12px 0;">${escapeEmailHtml(l)}</div>`).join(""),
    ctaText: d.actionUrl ? "Open the record" : undefined,
    ctaUrl: d.actionUrl ?? undefined,
  });
  const text = [title, "", ...lines, d.actionUrl ? `Open: ${d.actionUrl}` : null]
    .filter((l): l is string => typeof l === "string")
    .join("\n");
  return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
}

function renderIntakeSubmitted(
  d: ExternalIntakeSubmittedContext,
): RenderedTemplate {
  const workspaceName = escapeEmailHtml(d.workspaceName);
  const body = `
    <div style="margin:0 0 12px 0;">
      A new submission has arrived in ${workspaceName} from an external
      intake link (mode: ${escapeEmailHtml(d.intakeMode)}).
    </div>
  `.trim();
  const html = renderEmailShell({
    title: "New external submission",
    preheader: `Submission via ${d.intakeMode}.`,
    bodyHtml: body,
    ctaText: d.evidenceUrl ? "Open the evidence" : undefined,
    ctaUrl: d.evidenceUrl ?? undefined,
  });
  const text = [
    `New external submission in ${d.workspaceName}`,
    `Mode: ${d.intakeMode}`,
    d.evidenceUrl ? `Open: ${d.evidenceUrl}` : null,
  ]
    .filter((line): line is string => typeof line === "string")
    .join("\n");
  return {
    subject: `New external submission in ${d.workspaceName}`,
    html,
    text,
    plaintextPreview: text.slice(0, 2000),
  };
}

// Re-export so business code can construct a context object directly.
export { getEmailWebBaseUrl };
