import { normalizeNotificationLocale, notificationCadence } from "./presentation-locale.js";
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
import { escapeEmailHtml, getEmailBrandName, getEmailWebBaseUrl, renderEmailShell, } from "../email.service.js";
import type { NotificationEventType } from "@proovra/shared";
import { formatTimestampForReportUtc } from "@proovra/shared";
// -----------------------------------------------------------------------------
// Per-event template context shapes — strictly typed to enforce the
// "never leak internals" rule. Adding a new field requires explicit
// review.
// -----------------------------------------------------------------------------
export type EvidenceRequestTemplateContext = {
    presentationLocale?: "en" | "de";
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
    presentationLocale?: "en" | "de";
    workspaceName: string;
    requestTitle: string;
    // Deep link to the authenticated evidence detail view.
    evidenceUrl: string | null;
};
export type EvidenceRequestNeedsMoreInfoContext = {
    presentationLocale?: "en" | "de";
    workspaceName: string;
    requestTitle: string;
    // Operator-facing safe summary — NOT the raw reviewer note.
    // Templates accept a single safe-to-show "context message" already
    // sanitized by the caller.
    contextMessage: string;
    intakeUrl: string | null;
};
export type ReviewRequestAssignedContext = {
    presentationLocale?: "en" | "de";
    workspaceName: string;
    requestTitle: string;
    reviewerName: string | null;
    requestUrl: string | null;
};
export type ExternalIntakeLinkCreatedContext = {
    presentationLocale?: "en" | "de";
    workspaceName: string;
    intakeUrl: string;
    expiresAtUtcIso: string | null;
};
export type ExternalIntakeSubmittedContext = {
    presentationLocale?: "en" | "de";
    workspaceName: string;
    evidenceUrl: string | null;
    intakeMode: string;
};
export type EvidenceRequestSimpleContext = {
    presentationLocale?: "en" | "de";
    workspaceName: string;
    requestTitle: string;
};
/**
 * Operations Center digest — bounded list of item TITLES + categories the
 * recipient was already authorized to see when the item surfaced. Never
 * raw content, never other users' data, never admin-only enrichment.
 */
export type OperationsDigestContext = {
    presentationLocale?: "en" | "de";
    workspaceName: string;
    cadenceLabel: string; // "Hourly" | "Daily" | "Weekly"
    items: Array<{
        title: string;
        category: string;
        severity: string;
    }>;
    totalUnread: number;
    operationsCenterUrl: string | null;
};
/**
 * Members & access lifecycle (members audit AUD-04). The workspace name, the
 * change, and — for a role change — the new role's display label. Nothing
 * else: no other member, no actor identity, no reason text.
 */
export type MembershipLifecycleContext = {
    presentationLocale?: "en" | "de";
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
    presentationLocale?: "en" | "de";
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
export type TemplateContext = {
    kind: "EvidenceRequest";
    data: EvidenceRequestTemplateContext;
} | {
    kind: "ResponseReceived";
    data: EvidenceRequestResponseReceivedContext;
} | {
    kind: "NeedsMoreInfo";
    data: EvidenceRequestNeedsMoreInfoContext;
} | {
    kind: "ReviewAssigned";
    data: ReviewRequestAssignedContext;
} | {
    kind: "IntakeLinkCreated";
    data: ExternalIntakeLinkCreatedContext;
} | {
    kind: "IntakeSubmitted";
    data: ExternalIntakeSubmittedContext;
} | {
    kind: "Simple";
    data: EvidenceRequestSimpleContext;
} | {
    kind: "OperationsDigest";
    data: OperationsDigestContext;
} | {
    kind: "MembershipLifecycle";
    data: MembershipLifecycleContext;
} | {
    kind: "SigningKeyCompromiseNotice";
    data: SigningKeyCompromiseNoticeContext;
};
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
export const MANAGE_NOTIFICATION_PREFERENCES_LABEL = "Manage notification preferences";
export function manageNotificationPreferencesUrl(): string {
    return `${getEmailWebBaseUrl().replace(/\/+$/, "")}/settings#notifications`;
}
function managePreferencesLinks(locale: "en" | "de" = "en"): Array<{
    label: string;
    url: string;
}> {
    return [
        {
            label: locale === "de" ? "Benachrichtigungseinstellungen verwalten" : MANAGE_NOTIFICATION_PREFERENCES_LABEL,
            url: manageNotificationPreferencesUrl(),
        },
    ];
}
function managePreferencesTextLine(locale: "en" | "de" = "en"): string {
    return `${locale === "de" ? "Benachrichtigungseinstellungen verwalten" : MANAGE_NOTIFICATION_PREFERENCES_LABEL}: ${manageNotificationPreferencesUrl()}`;
}
// -----------------------------------------------------------------------------
// renderTransactionalTemplate
// -----------------------------------------------------------------------------
export function renderTransactionalTemplate(eventType: NotificationEventType, ctx: TemplateContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(ctx.data.presentationLocale);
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
            return renderRequestStatusUpdate(expectCtx(ctx, "Simple"), "fulfilled");
        case "EVIDENCE_REQUEST_CANCELLED":
            return renderRequestStatusUpdate(expectCtx(ctx, "Simple"), "cancelled");
        case "EVIDENCE_REQUEST_CLOSED":
            return renderRequestStatusUpdate(expectCtx(ctx, "Simple"), "closed");
        case "REVIEW_REQUEST_ASSIGNED":
            return renderReviewAssigned(expectCtx(ctx, "ReviewAssigned"));
        // Phase 13 — extra review-operations templates. All reuse the
        // ReviewAssigned context shape (which already includes workspace
        // name + request title + url). We adjust the subject line below
        // to reflect the action; private review notes are NEVER emitted.
        case "REVIEW_REASSIGNED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Pr\u00FCfung neu zugewiesen" : "Review reassigned", locale === "de" ? "Sie wurden als neue pr\u00FCfende Person zugewiesen" : "You have been assigned as the new reviewer");
        case "REVIEW_ESCALATED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Pr\u00FCfung eskaliert" : "Review escalated", locale === "de" ? "Eine Ihnen zugeordnete Pr\u00FCfung wurde eskaliert" : "A review you own has been escalated");
        case "REVIEW_OVERDUE_REMINDER":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Pr\u00FCfung \u00FCberf\u00E4llig" : "Review overdue", locale === "de" ? "Eine Ihnen zugeordnete Pr\u00FCfung ist \u00FCberf\u00E4llig" : "A review you own is past its due date");
        case "REVIEW_DUE_SOON_REMINDER":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Pr\u00FCfung bald f\u00E4llig" : "Review due soon", locale === "de" ? "Eine Ihnen zugeordnete Pr\u00FCfung wird bald f\u00E4llig" : "A review you own is coming up on its due date");
        case "REVIEW_INACTIVITY_REMINDER":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Pr\u00FCfung wartet auf Sie" : "Review waiting on you", locale === "de" ? "Bei einer Ihnen zugeordneten Pr\u00FCfung gab es zuletzt keine Aktivit\u00E4t" : "A review you own has had no recent activity");
        case "REVIEW_NEEDS_MORE_INFO":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Pr\u00FCfung ben\u00F6tigt weitere Informationen" : "Review needs more information", locale === "de" ? "Weitere Informationen wurden angefordert" : "Additional information has been requested");
        case "REVIEW_RESPONSE_RECEIVED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Antwort zur Pr\u00FCfung eingegangen" : "Review response received", locale === "de" ? "Zu einer Ihnen zugeordneten Pr\u00FCfung ist eine Antwort eingegangen" : "A response has been received on a review you own");
        // TEAM-SPEC R3 — a first review was recorded and an independent second
        // reviewer must be assigned. Sent to assignment managers, never to the
        // first reviewer; the link opens the review inspector (reassign lives there).
        case "REVIEW_SECOND_REVIEW_REQUIRED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Zweite Pr\u00FCfung erforderlich" : "Second review required", locale === "de" ? "Eine erste Pr\u00FCfung wurde erfasst. Weisen Sie eine unabh\u00E4ngige zweite pr\u00FCfende Person zu" : "A first review was recorded. Assign an independent second reviewer");
        // Team remediation T-159 — the reviewer the second review was handed to.
        case "REVIEW_SECOND_REVIEW_ASSIGNED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Zweite Pr\u00FCfung an Sie zugewiesen" : "Second review assigned to you", locale === "de" ? "Eine erste Pr\u00FCfung wurde erfasst. Sie sind die unabh\u00E4ngige zweite pr\u00FCfende Person" : "A first review was recorded. You are the independent second reviewer");
        // Team remediation T-160 — nobody in the workspace can give the required
        // second review; the owner is told what they can do.
        case "REVIEW_SECOND_REVIEWER_UNAVAILABLE":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Die zweite Entscheidung kann derzeit niemand abgeben" : "No one can give the second decision yet", locale === "de" ? "Eine erste Entscheidung wurde erfasst und wartet auf eine unabh\u00E4ngige zweite Entscheidung, die derzeit niemand sonst im Arbeitsbereich abgeben kann. Laden Sie ein Mitglied mit Pr\u00FCfberechtigung ein und weisen Sie anschlie\u00DFend die zweite Pr\u00FCfung zu" :
                // Review remediation (F-05) — the shared wording: the first decision is
                // recorded and pending; the staffing path is an invitation, never
                // "placement" (Team placement is an opt-in policy).
                "A first decision is recorded and is waiting for an independent second decision, and nobody else in the workspace can give it yet. Invite a member with review permission, then assign the second review");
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
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Sie wurden erw\u00E4hnt" : "You were mentioned", locale === "de" ? "Sie wurden in einer Arbeitsbereichsdiskussion mit @ erw\u00E4hnt" : "You were @mentioned in a workspace discussion");
        case "DISCUSSION_REPLY_RECEIVED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Antwort in einer Diskussion" : "Discussion reply", locale === "de" ? "Eine Diskussion, an der Sie teilnehmen, hat eine neue Antwort" : "A discussion you participate in has a new reply");
        case "DISCUSSION_RESOLVED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Diskussion abgeschlossen" : "Discussion resolved", locale === "de" ? "Eine Diskussion, an der Sie teilnehmen, wurde abgeschlossen" : "A discussion you participate in has been resolved");
        case "DISCUSSION_REOPENED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Diskussion wieder ge\u00F6ffnet" : "Discussion reopened", locale === "de" ? "Eine Diskussion, an der Sie teilnehmen, wurde wieder ge\u00F6ffnet" : "A discussion you participate in has been reopened");
        case "CONTRIBUTOR_REPLY_RECEIVED":
            return renderReviewVariant(expectCtx(ctx, "ReviewAssigned"), locale === "de" ? "Antwort einer beitragenden Person" : "Contributor reply", locale === "de" ? "Eine externe beitragende Person hat in einer Ihnen zugeordneten Diskussion geantwortet" : "An external contributor replied on a discussion you own");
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
            throw new Error(`renderTransactionalTemplate: no renderer for ${_exhaustive}`);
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
        throw new Error(`renderTransactionalTemplate: expected context kind "${kind}" but got "${ctx.kind}"`);
    }
    return ctx.data;
}
// -----------------------------------------------------------------------------
// Individual renderers
// -----------------------------------------------------------------------------
function renderEvidenceRequestSent(d: EvidenceRequestTemplateContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const app = getEmailBrandName();
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const title = escapeEmailHtml(d.requestTitle);
    const instructions = d.requestInstructions
        ? escapeEmailHtml(d.requestInstructions)
        : "";
    const due = d.dueAtUtcIso
        ? locale === "de" ? `<div style="margin:0 0 12px 0;"><strong>Bitte antworten Sie bis:</strong> ${escapeEmailHtml(formatTimestampForReportUtc(d.dueAtUtcIso))}</div>` : `<div style="margin:0 0 12px 0;"><strong>Please respond by:</strong> ${escapeEmailHtml(formatTimestampForReportUtc(d.dueAtUtcIso))}</div>` : "";
    const deliverableList = d.deliverableSummaries.length > 0
        ? locale === "de" ? `
        <div style="margin:0 0 12px 0;"><strong>Ben\u00F6tigte Materialien:</strong></div>
        <ul style="margin:0 0 16px 18px; padding:0;">
          ${d.deliverableSummaries
            .map((item) => `<li style="margin:0 0 6px 0;">${escapeEmailHtml(item.title)}${item.required ? " (erforderlich)" : ""}</li>`)
            .join("")}
        </ul>
      ` : `
        <div style="margin:0 0 12px 0;"><strong>What's needed:</strong></div>
        <ul style="margin:0 0 16px 18px; padding:0;">
          ${d.deliverableSummaries
            .map((item) => `<li style="margin:0 0 6px 0;">${escapeEmailHtml(item.title)}${item.required ? " (required)" : ""}</li>`)
            .join("")}
        </ul>
      ` : "";
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> bittet Sie, Beweismittel \u00FCber einen sicheren Link von ${escapeEmailHtml(app)} bereitzustellen.
    </div>
    <div style="margin:0 0 12px 0;"><strong>Anfrage:</strong> ${title}</div>
    ${instructions ? `<div style="margin:0 0 12px 0;">${instructions}</div>` : ""}
    ${due}
    ${deliverableList}
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      Der folgende Link geh\u00F6rt ausschlie\u00DFlich zu dieser Anfrage. Bitte geben Sie ihn nicht weiter.
    </div>
  ` : `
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
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? `Beweismittel angefordert von ${d.workspaceName}` : `Evidence requested by ${d.workspaceName}`,
        preheader: locale === "de" ? `${d.workspaceName} bittet Sie um die sichere Einreichung von Beweismitteln.` : `${d.workspaceName} is asking you to submit evidence securely.`,
        bodyHtml: body,
        ctaText: d.intakeUrl ? locale === "de" ? "Sichere Uploadseite \u00F6ffnen" : "Open secure upload page" : undefined,
        ctaUrl: d.intakeUrl ?? undefined,
        secondaryText: locale === "de" ? "Wenn Sie diese Anfrage nicht erwartet haben, k\u00F6nnen Sie diese E-Mail ignorieren." : "If you didn't expect this request, you can ignore this email.",
    });
    const text = [
        locale === "de" ? `Beweismittel angefordert von ${d.workspaceName}` : `Evidence requested by ${d.workspaceName}`,
        "",
        locale === "de" ? `Anfrage: ${d.requestTitle}` : `Request: ${d.requestTitle}`,
        d.requestInstructions ? "" : null,
        d.requestInstructions ?? "",
        d.dueAtUtcIso
            ? locale === "de" ? `Bitte antworten Sie bis: ${formatTimestampForReportUtc(d.dueAtUtcIso)}` : `Please respond by: ${formatTimestampForReportUtc(d.dueAtUtcIso)}` : null,
        d.deliverableSummaries.length > 0 ? "" : null,
        d.deliverableSummaries.length > 0 ? locale === "de" ? "Ben\u00F6tigte Materialien:" : "What's needed:" : null,
        ...d.deliverableSummaries.map((item) => `  - ${item.title}${item.required ? locale === "de" ? " (erforderlich)" : " (required)" : ""}`),
        "",
        d.intakeUrl ? locale === "de" ? `Sicherer Uploadlink: ${d.intakeUrl}` : `Secure upload link: ${d.intakeUrl}` : null,
        "",
        locale === "de" ? "Wenn Sie diese Anfrage nicht erwartet haben, k\u00F6nnen Sie diese E-Mail bedenkenlos ignorieren." : "If you didn't expect this request, you can safely ignore this email.",
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `Beweismittel angefordert von ${d.workspaceName}` : `Evidence requested by ${d.workspaceName}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
function renderEvidenceRequestReminder(d: EvidenceRequestTemplateContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const base = renderEvidenceRequestSent(d);
    return {
        ...base,
        subject: locale === "de" ? `Erinnerung: ${base.subject}` : `Reminder: ${base.subject}`,
    };
}
function renderResponseReceived(d: EvidenceRequestResponseReceivedContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const title = escapeEmailHtml(d.requestTitle);
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      Zur Anfrage <strong>${title}</strong> in ${workspaceName} wurde eine Antwort eingereicht.
    </div>
    <div style="margin:0 0 12px 0;">
      \u00D6ffnen Sie die Anfrage, um die eingereichten Materialien zu pr\u00FCfen und Ihre Entscheidung zu erfassen.
    </div>
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      Die Einreichung einer Antwort best\u00E4tigt weder Echtheit noch rechtliche Beweiszul\u00E4ssigkeit. Ihre Pr\u00FCfentscheidung wird ausschlie\u00DFlich zur internen Nachverfolgung des Arbeitsablaufs erfasst.
    </div>
  ` : `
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
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? "Antwort eingegangen" : "Response received",
        preheader: locale === "de" ? `Neue Einreichung f\u00FCr \u201E${d.requestTitle}\u201C.` : `New submission for "${d.requestTitle}".`,
        bodyHtml: body,
        ctaText: d.evidenceUrl ? locale === "de" ? "In der Pr\u00FCfwarteschlange \u00F6ffnen" : "Open in review queue" : undefined,
        ctaUrl: d.evidenceUrl ?? undefined,
    });
    const text = [
        locale === "de" ? `Antwort eingegangen f\u00FCr \u201E${d.requestTitle}\u201C` : `Response received for "${d.requestTitle}"`,
        "",
        locale === "de" ? `Arbeitsbereich: ${d.workspaceName}` : `Workspace: ${d.workspaceName}`,
        d.evidenceUrl ? locale === "de" ? `In der Pr\u00FCfwarteschlange \u00F6ffnen: ${d.evidenceUrl}` : `Open in review queue: ${d.evidenceUrl}` : null,
        "",
        locale === "de" ? "Die Einreichung einer Antwort best\u00E4tigt weder Echtheit noch rechtliche Beweiszul\u00E4ssigkeit." : "Submission of a response does not assert authenticity or legal admissibility.",
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `Antwort eingegangen: ${d.requestTitle}` : `Response received: ${d.requestTitle}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
function renderNeedsMoreInfo(d: EvidenceRequestNeedsMoreInfoContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const title = escapeEmailHtml(d.requestTitle);
    const contextMessage = escapeEmailHtml(d.contextMessage);
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> hat die zur Anfrage <strong>${title}</strong> eingereichten Materialien gepr\u00FCft und bittet um zus\u00E4tzlichen Kontext.
    </div>
    <div style="margin:0 0 12px 0;">${contextMessage}</div>
    ${d.intakeUrl
        ? `<div style="margin:0 0 12px 0;">\u00DCber die folgende Schaltfl\u00E4che k\u00F6nnen Sie zur sicheren Uploadseite zur\u00FCckkehren.</div>` : ""}
  ` : `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> has reviewed the materials submitted
      for the request <strong>${title}</strong> and is asking for additional
      context.
    </div>
    <div style="margin:0 0 12px 0;">${contextMessage}</div>
    ${d.intakeUrl
        ? `<div style="margin:0 0 12px 0;">You can return to the secure upload page using the button below.</div>` : ""}
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? "Weitere Informationen angefordert" : "Additional information requested",
        preheader: locale === "de" ? `${d.workspaceName} ben\u00F6tigt zus\u00E4tzlichen Kontext f\u00FCr \u201E${d.requestTitle}\u201C.` : `${d.workspaceName} needs more context for "${d.requestTitle}".`,
        bodyHtml: body,
        ctaText: d.intakeUrl ? locale === "de" ? "Sichere Uploadseite \u00F6ffnen" : "Open secure upload page" : undefined,
        ctaUrl: d.intakeUrl ?? undefined,
    });
    const text = [
        locale === "de" ? `Weitere Informationen angefordert: ${d.requestTitle}` : `Additional information requested: ${d.requestTitle}`,
        "",
        d.contextMessage,
        "",
        d.intakeUrl ? locale === "de" ? `Sicherer Uploadlink: ${d.intakeUrl}` : `Secure upload link: ${d.intakeUrl}` : null,
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `Weitere Informationen angefordert: ${d.requestTitle}` : `Additional information requested: ${d.requestTitle}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
function renderRequestStatusUpdate(d: EvidenceRequestSimpleContext, decision: "fulfilled" | "cancelled" | "closed"): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const labels: Record<typeof decision, string> = {
        fulfilled: locale === "de" ? "Erf\u00FCllt" : "Fulfilled",
        cancelled: locale === "de" ? "Storniert" : "Cancelled",
        closed: locale === "de" ? "Geschlossen" : "Closed",
    };
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const title = escapeEmailHtml(d.requestTitle);
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      Die Anfrage <strong>${title}</strong> in ${workspaceName} wurde als <strong>${labels[decision]}</strong> gekennzeichnet.
    </div>
  ` : `
    <div style="margin:0 0 12px 0;">
      The request <strong>${title}</strong> in ${workspaceName} has been
      marked <strong>${labels[decision]}</strong>.
    </div>
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? `Anfrage ${labels[decision].toLowerCase()}` : `Request ${labels[decision].toLowerCase()}`,
        preheader: `"${d.requestTitle}" — ${labels[decision]}.`,
        bodyHtml: body,
    });
    const text = [
        locale === "de" ? `Anfrage ${labels[decision].toLowerCase()}: ${d.requestTitle}` : `Request ${labels[decision].toLowerCase()}: ${d.requestTitle}`,
        "",
        locale === "de" ? `Arbeitsbereich: ${d.workspaceName}` : `Workspace: ${d.workspaceName}`,
    ].join("\n");
    return {
        subject: locale === "de" ? `Anfrage ${labels[decision].toLowerCase()}: ${d.requestTitle}` : `Request ${labels[decision].toLowerCase()}: ${d.requestTitle}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
function renderReviewAssigned(d: ReviewRequestAssignedContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const title = escapeEmailHtml(d.requestTitle);
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      Ihnen wurde die Pr\u00FCfung der Anfrage <strong>${title}</strong> in ${workspaceName} zugewiesen.
    </div>
  ` : `
    <div style="margin:0 0 12px 0;">
      You have been assigned as the reviewer for the request
      <strong>${title}</strong> in ${workspaceName}.
    </div>
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? "Sie haben eine neue Pr\u00FCfzuweisung" : "You have a new review assignment",
        preheader: locale === "de" ? `Zugewiesen: \u201E${d.requestTitle}\u201C.` : `Assigned: "${d.requestTitle}".`,
        bodyHtml: body,
        ctaText: d.requestUrl ? locale === "de" ? "Anfrage \u00F6ffnen" : "Open the request" : undefined,
        ctaUrl: d.requestUrl ?? undefined,
        secondaryLinks: managePreferencesLinks(locale),
    });
    const text = [
        locale === "de" ? `Neue Pr\u00FCfzuweisung: ${d.requestTitle}` : `New review assignment: ${d.requestTitle}`,
        "",
        locale === "de" ? `Arbeitsbereich: ${d.workspaceName}` : `Workspace: ${d.workspaceName}`,
        d.requestUrl ? locale === "de" ? `\u00D6ffnen: ${d.requestUrl}` : `Open: ${d.requestUrl}` : null,
        managePreferencesTextLine(locale),
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `Zugewiesen: ${d.requestTitle}` : `Assigned: ${d.requestTitle}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
function renderReviewVariant(d: ReviewRequestAssignedContext, subjectPrefix: string, headline: string): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const title = escapeEmailHtml(d.requestTitle);
    const headlineEsc = escapeEmailHtml(headline);
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      ${headlineEsc} f\u00FCr
      <strong>${title}</strong> in ${workspaceName}.
    </div>
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      \u00D6ffnen Sie den Arbeitsbereich, um den aktuellen Pr\u00FCfstatus und Verlauf zu sehen. Interne Pr\u00FCfnotizen und Entscheidungen bleiben im Arbeitsbereich und werden niemals per E-Mail versendet.
    </div>
  ` : `
    <div style="margin:0 0 12px 0;">
      ${headlineEsc} for
      <strong>${title}</strong> in ${workspaceName}.
    </div>
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      Open the workspace to see the latest review status and history.
      Internal review notes and decisions stay in the workspace and are
      never sent by email.
    </div>
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: subjectPrefix,
        preheader: `${subjectPrefix}: "${d.requestTitle}".`,
        bodyHtml: body,
        ctaText: d.requestUrl ? locale === "de" ? "Arbeitsbereich \u00F6ffnen" : "Open the workspace" : undefined,
        ctaUrl: d.requestUrl ?? undefined,
        secondaryLinks: managePreferencesLinks(locale),
    });
    const text = [
        `${subjectPrefix}: ${d.requestTitle}`,
        "",
        locale === "de" ? `Arbeitsbereich: ${d.workspaceName}` : `Workspace: ${d.workspaceName}`,
        d.requestUrl ? locale === "de" ? `\u00D6ffnen: ${d.requestUrl}` : `Open: ${d.requestUrl}` : null,
        managePreferencesTextLine(locale),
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
function renderIntakeLinkCreated(d: ExternalIntakeLinkCreatedContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const expiry = d.expiresAtUtcIso
        ? formatTimestampForReportUtc(d.expiresAtUtcIso)
        : null;
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> hat einen sicheren Uploadlink mit Ihnen geteilt.
    </div>
    ${expiry
        ? `<div style="margin:0 0 12px 0;"><strong>L\u00E4uft ab:</strong> ${escapeEmailHtml(expiry)}</div>` : ""}
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      Dieser Link ist ausschlie\u00DFlich f\u00FCr Sie bestimmt. Bitte geben Sie ihn nicht weiter.
    </div>
  ` : `
    <div style="margin:0 0 12px 0;">
      <strong>${workspaceName}</strong> has shared a secure upload link
      with you.
    </div>
    ${expiry
        ? `<div style="margin:0 0 12px 0;"><strong>Expires:</strong> ${escapeEmailHtml(expiry)}</div>` : ""}
    <div style="margin:0 0 12px 0; color:#64748b; font-size:13px;">
      The link is unique to you. Please do not share it.
    </div>
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? `Sicherer Uploadlink von ${d.workspaceName}` : `Secure upload link from ${d.workspaceName}`,
        preheader: locale === "de" ? `${d.workspaceName} hat einen sicheren Uploadlink gesendet.` : `${d.workspaceName} sent a secure upload link.`,
        bodyHtml: body,
        ctaText: locale === "de" ? "Sichere Uploadseite \u00F6ffnen" : "Open secure upload page",
        ctaUrl: d.intakeUrl,
    });
    const text = [
        locale === "de" ? `Sicherer Uploadlink von ${d.workspaceName}` : `Secure upload link from ${d.workspaceName}`,
        "",
        locale === "de" ? `\u00D6ffnen: ${d.intakeUrl}` : `Open: ${d.intakeUrl}`,
        expiry ? locale === "de" ? `L\u00E4uft ab: ${expiry}` : `Expires: ${expiry}` : null,
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `Sicherer Uploadlink von ${d.workspaceName}` : `Secure upload link from ${d.workspaceName}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
function renderOperationsDigest(d: OperationsDigestContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const listedItems = d.items.slice(0, 15);
    const overflow = d.totalUnread - listedItems.length;
    const rowsHtml = listedItems
        .map((it) => `<li style="margin:0 0 6px 0;">[${escapeEmailHtml(it.severity.toUpperCase())}] ${escapeEmailHtml(it.category)} — ${escapeEmailHtml(it.title)}</li>`)
        .join("");
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      Ihre ${escapeEmailHtml(notificationCadence(d.cadenceLabel, locale).toLowerCase())} Betriebs\u00FCbersicht f\u00FCr ${workspaceName}: ${d.totalUnread} ungelesene betriebliche Meldung${d.totalUnread === 1 ? "" : "en"}.
    </div>
    <ul style="margin:0 0 12px 0; padding-left:18px;">${rowsHtml}</ul>
    ${overflow > 0 ? `<div style="margin:0 0 12px 0;">\u2026und ${overflow} weitere im Betriebszentrum.</div>` : ""}
  ` : `
    <div style="margin:0 0 12px 0;">
      Your ${escapeEmailHtml(notificationCadence(d.cadenceLabel, locale).toLowerCase())} Operations Center
      digest for ${workspaceName}: ${d.totalUnread} unread operational
      item${d.totalUnread === 1 ? "" : "s"}.
    </div>
    <ul style="margin:0 0 12px 0; padding-left:18px;">${rowsHtml}</ul>
    ${overflow > 0 ? `<div style="margin:0 0 12px 0;">…and ${overflow} more in the Operations Center.</div>` : ""}
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? `${notificationCadence(d.cadenceLabel, locale)} Betriebs\u00FCbersicht` : `${notificationCadence(d.cadenceLabel, locale)} operations digest`,
        preheader: locale === "de" ? `${d.totalUnread} ungelesene betriebliche Meldung${d.totalUnread === 1 ? "" : "en"} in ${d.workspaceName}.` : `${d.totalUnread} unread operational item${d.totalUnread === 1 ? "" : "s"} in ${d.workspaceName}.`,
        bodyHtml: body,
        ctaText: d.operationsCenterUrl ? locale === "de" ? "Betriebszentrum \u00F6ffnen" : "Open the Operations Center" : undefined,
        ctaUrl: d.operationsCenterUrl ?? undefined,
        secondaryLinks: managePreferencesLinks(locale),
    });
    const text = [
        locale === "de" ? `${notificationCadence(d.cadenceLabel, locale)} Betriebs\u00FCbersicht \u2014 ${d.workspaceName}` : `${notificationCadence(d.cadenceLabel, locale)} operations digest — ${d.workspaceName}`,
        locale === "de" ? `${d.totalUnread} ungelesene betriebliche Meldung${d.totalUnread === 1 ? "" : "en"}:` : `${d.totalUnread} unread operational item${d.totalUnread === 1 ? "" : "s"}:`,
        ...listedItems.map((it) => `- [${it.severity.toUpperCase()}] ${it.category} — ${it.title}`),
        overflow > 0 ? locale === "de" ? `\u2026und ${overflow} weitere.` : `…and ${overflow} more.` : null,
        d.operationsCenterUrl ? locale === "de" ? `\u00D6ffnen: ${d.operationsCenterUrl}` : `Open: ${d.operationsCenterUrl}` : null,
        managePreferencesTextLine(locale),
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `${notificationCadence(d.cadenceLabel, locale)} Betriebs\u00FCbersicht \u2014 ${d.workspaceName} (${d.totalUnread} ungelesen)` : `${notificationCadence(d.cadenceLabel, locale)} operations digest — ${d.workspaceName} (${d.totalUnread} unread)`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
type MembershipLifecycleEvent = "WORKSPACE_ACCESS_REMOVED" | "WORKSPACE_ACCESS_SUSPENDED" | "WORKSPACE_ACCESS_RESTORED" | "WORKSPACE_ROLE_CHANGED" | "WORKSPACE_OWNERSHIP_RECEIVED" | "WORKSPACE_CLOSED" | "ACCOUNT_CLOSED" | "ACCOUNT_CLOSURE_BLOCKED" | "ORGANIZATION_TERMINATION_SCHEDULED" | "ORGANIZATION_SUSPENDED" | "ORGANIZATION_RESUMED";
function renderMembershipLifecycle(eventType: MembershipLifecycleEvent, d: MembershipLifecycleContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const brand = getEmailBrandName();
    const role = d.roleLabel ?? (locale === "de" ? "eine neue Rolle" : "a new role");
    const copy: Record<MembershipLifecycleEvent, {
        title: string;
        line: string;
    }> = {
        WORKSPACE_ACCESS_REMOVED: {
            title: locale === "de" ? "Ihr Arbeitsbereichszugriff wurde entfernt" : "Your workspace access was removed",
            // F-16 — the removal also ends every session of the account (Phase 19
            // invariant, session-revocation.service.ts), so the person is told why
            // their devices asked them to sign in again.
            line: locale === "de" ? `Ihr Zugriff auf den Arbeitsbereich ${d.workspaceName} wurde entfernt. Dort von Ihnen erstellte Datens\u00E4tze bleiben nach den Aufbewahrungs- und Sperrregeln im Arbeitsbereich. Aus Sicherheitsgr\u00FCnden meldet eine \u00C4nderung Ihres Arbeitsbereichszugriffs Sie auf allen Ger\u00E4ten ab; melden Sie sich erneut an, um in Ihrem eigenen Arbeitsbereich fortzufahren.` : `Your access to the workspace ${d.workspaceName} was removed. Records you created there stay with the workspace under its retention and legal hold rules. For security, a change to your workspace access signs you out on every device; sign in again to continue in your own workspace.`,
        },
        WORKSPACE_ACCESS_SUSPENDED: {
            title: locale === "de" ? "Ihr Arbeitsbereichszugriff wurde ausgesetzt" : "Your workspace access was suspended",
            line: locale === "de" ? `Ihr Zugriff auf den Arbeitsbereich ${d.workspaceName} wurde ausgesetzt. Ein Arbeitsbereichsadministrator kann ihn wiederherstellen. Aus Sicherheitsgr\u00FCnden meldet eine \u00C4nderung Ihres Arbeitsbereichszugriffs Sie auf allen Ger\u00E4ten ab; melden Sie sich erneut an, um in Ihrem eigenen Arbeitsbereich fortzufahren.` : `Your access to the workspace ${d.workspaceName} was suspended. A workspace administrator can restore it. For security, a change to your workspace access signs you out on every device; sign in again to continue in your own workspace.`,
        },
        WORKSPACE_ACCESS_RESTORED: {
            title: locale === "de" ? "Ihr Arbeitsbereichszugriff wurde wiederhergestellt" : "Your workspace access was restored",
            line: locale === "de" ? `Ihr Zugriff auf den Arbeitsbereich ${d.workspaceName} wurde wiederhergestellt.` : `Your access to the workspace ${d.workspaceName} was restored.`,
        },
        WORKSPACE_ROLE_CHANGED: {
            title: locale === "de" ? "Ihre Arbeitsbereichsrolle wurde ge\u00E4ndert" : "Your workspace role changed",
            line: locale === "de" ? `Ihre Rolle im Arbeitsbereich ${d.workspaceName} ist jetzt ${role}.` : `Your role in the workspace ${d.workspaceName} is now ${role}.`,
        },
        WORKSPACE_OWNERSHIP_RECEIVED: {
            title: locale === "de" ? "Sie sind jetzt Inhaber eines Arbeitsbereichs" : "You now own a workspace",
            line: locale === "de" ? `Die Inhaberschaft des Arbeitsbereichs ${d.workspaceName} wurde auf Sie \u00FCbertragen.` : `Ownership of the workspace ${d.workspaceName} was transferred to you.`,
        },
        WORKSPACE_CLOSED: {
            title: locale === "de" ? "Ein Arbeitsbereich, dem Sie angeh\u00F6rten, wurde geschlossen" : "A workspace you belonged to was closed",
            line: locale === "de" ? `Der Arbeitsbereich ${d.workspaceName} wurde geschlossen und Ihr Zugriff beendet. Seine Datens\u00E4tze unterliegen weiterhin Aufbewahrung und rechtlichen Aufbewahrungssperren.` : `The workspace ${d.workspaceName} was closed, and your access to it has ended. Its records remain governed by retention and legal hold.`,
        },
        ORGANIZATION_TERMINATION_SCHEDULED: {
            title: locale === "de" ? "Der Vertrag Ihrer Organisation endet" : "Your organization's contract is ending",
            line: locale === "de" ? `Der Vertrag von ${d.workspaceName} wird beendet${d.effectiveOnLabel ? `, und die Organisation wird geschlossen am ${d.effectiveOnLabel}` : ""}. Exportieren Sie ben\u00F6tigte Daten vorher und wenden Sie sich bei Fragen an Ihre Kundenbetreuung. Datens\u00E4tze unterliegen weiterhin Aufbewahrung und rechtlichen Aufbewahrungssperren.` : `The contract of ${d.workspaceName} is being terminated${d.effectiveOnLabel ? `, and the organization closes on ${d.effectiveOnLabel}` : ""}. Export what you need before then, and contact your account manager with any questions. Records remain governed by retention and legal hold.`,
        },
        // OA-40 (owner decision 2E) — the organization's owners and administrators
        // hear about a platform suspension and its end. A reason CATEGORY only:
        // the operator's own note is never part of this message.
        ORGANIZATION_SUSPENDED: {
            title: locale === "de" ? "Ihre Organisation wurde ausgesetzt" : "Your organization has been suspended",
            line: locale === "de" ? `${brand} hat die Organisation ausgesetzt: ${d.workspaceName}${d.reasonLabel ? ` wegen ${d.reasonLabel}` : ""}. W\u00E4hrend der Aussetzung k\u00F6nnen Mitglieder sich nicht in ihren Arbeitsbereichen anmelden; Single Sign-On, Benutzerbereitstellung und API-Zugriff sind pausiert. Es wurde nichts gel\u00F6scht: Datens\u00E4tze unterliegen weiterhin Aufbewahrung und rechtlichen Aufbewahrungssperren. Wenden Sie sich zur Kl\u00E4rung an Ihre Kundenbetreuung oder den ${brand} Support.` : `${brand} has suspended the organization ${d.workspaceName}${d.reasonLabel ? ` because of ${d.reasonLabel}` : ""}. While it is suspended its members cannot sign in to its workspaces, and its single sign-on, provisioning and API access are paused. Nothing has been deleted: records remain governed by retention and legal hold. Contact your account manager or ${brand} support to resolve this.`,
        },
        ORGANIZATION_RESUMED: {
            title: locale === "de" ? "Ihre Organisation wurde wieder freigegeben" : "Your organization has been resumed",
            line: locale === "de" ? `${brand} hat die Organisation wieder freigegeben: ${d.workspaceName}. Mitglieder k\u00F6nnen sich wieder anmelden; beendete Sitzungen erfordern eine neue Anmeldung, und bei der Aussetzung noch offene Einladungen m\u00FCssen erneut versendet werden.` : `${brand} has resumed the organization ${d.workspaceName}. Members can sign in again; sessions that were ended need a new sign-in, and invitations that were open when it was suspended need to be sent again.`,
        },
        ACCOUNT_CLOSED: {
            title: locale === "de" ? `Ihr ${brand} Konto wurde geschlossen` : `Your ${brand} account was closed`,
            line: locale === "de" ? `Ihr ${brand} Konto wurde geschlossen. Datens\u00E4tze in Arbeitsbereichen unterliegen weiterhin deren Aufbewahrungs- und Sperrregeln.` : `Your ${brand} account was closed. Records held by workspaces remain governed by their retention and legal hold rules.`,
        },
        // PRO-N1-12 — the person must not believe the account closed.
        ACCOUNT_CLOSURE_BLOCKED: {
            title: locale === "de" ? `Ihr ${brand} Konto wurde nicht geschlossen` : `Your ${brand} account was not closed`,
            line: locale === "de" ? `Ihr Antrag auf Schlie\u00DFung Ihres ${brand} Kontos konnte nicht ausgef\u00FChrt werden, gew\u00F6hnlich weil w\u00E4hrend der Wartezeit ein Hinderungsgrund entstand (etwa ein aktives Abonnement, eine rechtliche Aufbewahrungssperre oder eine Organisation in Ihrer Inhaberschaft). Ihr Konto ist unver\u00E4ndert und die Anmeldung weiterhin m\u00F6glich. \u00D6ffnen Sie Einstellungen, Datenschutz und Daten, pr\u00FCfen Sie die erforderlichen Schritte und beantragen Sie die Schlie\u00DFung anschlie\u00DFend erneut.` : `Your request to close your ${brand} account could not be carried out, usually because something that prevents closure appeared during the waiting period (for example an active subscription, a legal hold or an organization you own). Your account is unchanged and you can still sign in. Open Settings, Privacy and data, to see what is needed, then request closure again.`,
        },
    };
    const { title, line } = copy[eventType];
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title,
        preheader: line.slice(0, 120),
        bodyHtml: `<div style="margin:0 0 12px 0;">${escapeEmailHtml(line)}</div>`,
        ctaText: d.actionUrl ? locale === "de" ? "Ihre Arbeitsbereiche \u00F6ffnen" : "Open your workspaces" : undefined,
        ctaUrl: d.actionUrl ?? undefined,
    });
    const text = [title, "", line, d.actionUrl ? locale === "de" ? `\u00D6ffnen: ${d.actionUrl}` : `Open: ${d.actionUrl}` : null]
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
function renderSupportAccessNotice(eventType: "SUPPORT_ACCESS_REQUESTED" | "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL", d: MembershipLifecycleContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const brand = getEmailBrandName();
    const requested = eventType === "SUPPORT_ACCESS_REQUESTED";
    const title = requested
        ? locale === "de" ? `${brand} Support bittet um Zugriff auf ${d.workspaceName}` : `${brand} support is asking for access to ${d.workspaceName}` : locale === "de" ? `Der Support von ${brand} hat einen Notfallzugriff auf ${d.workspaceName} begonnen` : `${brand} support started emergency access to ${d.workspaceName}`;
    const line = requested
        ? locale === "de" ? `Der Support von ${brand} hat zeitlich begrenzten Zugriff auf ${d.workspaceName} angefragt. Bis zur Genehmigung durch einen Inhaber oder Administrator wird nichts offengelegt. Melden Sie sich an, um Umfang, Dauer und Begr\u00FCndung zu lesen und zu genehmigen oder abzulehnen. Ohne Antwort verf\u00E4llt die Anfrage.` : `${brand} support has asked for time-limited support access to ${d.workspaceName}. Nothing is disclosed until an owner or administrator approves it. Sign in to read what is requested, for how long and why, and to approve or deny it. If nobody answers, the request lapses.` : locale === "de" ? `Der Support von ${brand} hat ohne Kundengenehmigung einen zeitlich begrenzten Zugriff auf ${d.workspaceName} begonnen und den Grund dokumentiert. Melden Sie sich an, um Begr\u00FCndung und Endzeit zu lesen. Ein Inhaber oder Administrator kann den Zugriff jederzeit widerrufen.` : `${brand} support started time-limited support access to ${d.workspaceName} without a customer approval, and recorded why. Sign in to read the reason and the time it ends. An owner or administrator can revoke it at any moment.`;
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title,
        preheader: line.slice(0, 120),
        bodyHtml: `<div style="margin:0 0 12px 0;">${escapeEmailHtml(line)}</div>`,
        ctaText: d.actionUrl ? locale === "de" ? "Supportzugriff pr\u00FCfen" : "Review support access" : undefined,
        ctaUrl: d.actionUrl ?? undefined,
    });
    const text = [title, "", line, d.actionUrl ? locale === "de" ? `\u00D6ffnen: ${d.actionUrl}` : `Open: ${d.actionUrl}` : null]
        .filter((l): l is string => typeof l === "string")
        .join("\n");
    return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
}
function renderSigningKeyCompromiseNotice(d: SigningKeyCompromiseNoticeContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const brand = getEmailBrandName();
    // B7A-F-006 — a destruction certificate: what is true, and that it is not re-issued.
    if (d.subject === "destruction_certificate") {
        const title = locale === "de" ? `Ein Signaturschlüssel von ${brand} für ein Vernichtungszertifikat wurde zurückgezogen` : `A ${brand} signing key used for a destruction certificate was withdrawn`;
        const lines = [
            locale === "de" ? `Vorsorglich hat ${brand} einen Signaturschl\u00FCssel zur\u00FCckgezogen, mit dem ein Vernichtungszertifikat Ihres Arbeitsbereichs signiert wurde.` : `As a precaution, ${brand} withdrew a signing key that signed a destruction certificate of your workspace.`,
            locale === "de" ? "Das Zertifikat bleibt exakt erhalten. Die Verifizierung zeigt seine Signatur jetzt als mit einem widerrufenen Schl\u00FCssel erstellt an; sie wird daher nicht mehr als aktuell vertrauensw\u00FCrdig dargestellt." : "The certificate is kept exactly as it was. Verification now shows its signature as made by a revoked key, so it is no longer presented as presently trusted.",
            locale === "de" ? "Ein Vernichtungszertifikat dokumentiert eine bereits erfolgte Vernichtung. Es wird deshalb nicht neu ausgestellt und es gibt kein Ersatzzertifikat." : "A destruction certificate records a destruction that already happened, so it is not re-issued and no replacement certificate is available.",
        ];
        const html = renderEmailShell({
            locale: locale === "de" ? "de" : undefined,
            title,
            preheader: lines[0]!.slice(0, 120),
            bodyHtml: lines.map((l) => `<div style="margin:0 0 12px 0;">${escapeEmailHtml(l)}</div>`).join(""),
            ctaText: d.actionUrl ? locale === "de" ? "Vernichtungsantr\u00E4ge \u00F6ffnen" : "Open destruction requests" : undefined,
            ctaUrl: d.actionUrl ?? undefined,
        });
        const text = [title, "", ...lines, d.actionUrl ? locale === "de" ? `\u00D6ffnen: ${d.actionUrl}` : `Open: ${d.actionUrl}` : null]
            .filter((l): l is string => typeof l === "string")
            .join("\n");
        return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
    }
    const title = locale === "de" ? `Ein Signaturschlüssel von ${brand} für einen Ihrer Datensätze wurde zurückgezogen` : `A ${brand} signing key used for one of your records was withdrawn`;
    const notReplaceable = new Set(d.notReplaceable ?? []);
    const lines = [
        locale === "de" ? `Vorsorglich hat ${brand} einen Signaturschl\u00FCssel zur\u00FCckgezogen, mit dem ein ausgegebener Bericht oder ein Verifizierungspaket eines Ihrer Datens\u00E4tze signiert oder versiegelt wurde.` : `As a precaution, ${brand} withdrew a signing key that signed or sealed an issued report or verification package of one of your records.`,
        locale === "de" ? "Ihr Datensatz und alle bereits ausgegebenen Materialien bleiben exakt erhalten. Die Verifizierung zeigt die betreffende Signatur jetzt als mit einem widerrufenen Schl\u00FCssel erstellt an; sie wird daher nicht mehr als aktuell vertrauensw\u00FCrdig dargestellt." : "Your record and everything already issued stay exactly as they were. Verification now shows that signature as made by a revoked key, so it is no longer presented as presently trusted.",
        d.replacementAvailable
            ? locale === "de" ? "Sie k\u00F6nnen vom Datensatz aus ein Ersatz-Verifizierungspaket anfordern. Es wird mit dem Original verkn\u00FCpft und ist kostenlos." : "You can request a replacement verification package from the record. It is linked to the original and costs nothing." : locale === "de" ? "\u00D6ffnen Sie den Datensatz, um den aktuellen Verifizierungsstand zu sehen." : "Open the record to see what verification shows now.",
        notReplaceable.has("RECORD_SIGNATURE")
            ? locale === "de" ? "Die eigene Signatur des Datensatzes wurde mit diesem Schl\u00FCssel erstellt. Ein Ersatz kann den Datensatz nicht erneut signieren, ohne seine Historie zu \u00E4ndern; daher wird daf\u00FCr kein Ersatz ausgegeben." : "The record's own signature was made with that key. A replacement cannot re-sign the record without changing its history, so no replacement is issued for it." : null,
        notReplaceable.has("CUSTODY_ATTESTATIONS")
            ? locale === "de" ? "Mit diesem Schl\u00FCssel erstellte Bescheinigungen zu Ereignissen der Beweismittelkette werden durch einen Ersatz nicht neu signiert; sie bleiben in der Historie des Datensatzes." : "Custody-event attestations made with that key are not re-signed by a replacement; they stay in the record's history." : null,
    ].filter((l): l is string => typeof l === "string");
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title,
        preheader: lines[0]!.slice(0, 120),
        bodyHtml: lines.map((l) => `<div style="margin:0 0 12px 0;">${escapeEmailHtml(l)}</div>`).join(""),
        ctaText: d.actionUrl ? locale === "de" ? "Datensatz \u00F6ffnen" : "Open the record" : undefined,
        ctaUrl: d.actionUrl ?? undefined,
    });
    const text = [title, "", ...lines, d.actionUrl ? locale === "de" ? `\u00D6ffnen: ${d.actionUrl}` : `Open: ${d.actionUrl}` : null]
        .filter((l): l is string => typeof l === "string")
        .join("\n");
    return { subject: title, html, text, plaintextPreview: text.slice(0, 2000) };
}
function renderIntakeSubmitted(d: ExternalIntakeSubmittedContext): RenderedTemplate {
    const locale = normalizeNotificationLocale(d.presentationLocale);
    const workspaceName = escapeEmailHtml(d.workspaceName);
    const body = (locale === "de" ? `
    <div style="margin:0 0 12px 0;">
      In ${workspaceName} ist eine neue Einreichung \u00FCber einen externen Einreichungslink eingegangen (Modus: ${escapeEmailHtml(d.intakeMode)}).
    </div>
  ` : `
    <div style="margin:0 0 12px 0;">
      A new submission has arrived in ${workspaceName} from an external
      intake link (mode: ${escapeEmailHtml(d.intakeMode)}).
    </div>
  `).trim();
    const html = renderEmailShell({
        locale: locale === "de" ? "de" : undefined,
        title: locale === "de" ? "Neue externe Einreichung" : "New external submission",
        preheader: locale === "de" ? `Einreichung \u00FCber ${d.intakeMode}.` : `Submission via ${d.intakeMode}.`,
        bodyHtml: body,
        ctaText: d.evidenceUrl ? locale === "de" ? "Beweismittel \u00F6ffnen" : "Open the evidence" : undefined,
        ctaUrl: d.evidenceUrl ?? undefined,
    });
    const text = [
        locale === "de" ? `Neue externe Einreichung in ${d.workspaceName}` : `New external submission in ${d.workspaceName}`,
        locale === "de" ? `Modus: ${d.intakeMode}` : `Mode: ${d.intakeMode}`,
        d.evidenceUrl ? locale === "de" ? `\u00D6ffnen: ${d.evidenceUrl}` : `Open: ${d.evidenceUrl}` : null,
    ]
        .filter((line): line is string => typeof line === "string")
        .join("\n");
    return {
        subject: locale === "de" ? `Neue externe Einreichung in ${d.workspaceName}` : `New external submission in ${d.workspaceName}`,
        html,
        text,
        plaintextPreview: text.slice(0, 2000),
    };
}
// Re-export so business code can construct a context object directly.
export { getEmailWebBaseUrl };
