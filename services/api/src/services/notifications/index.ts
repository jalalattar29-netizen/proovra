import { snapshotRecipientPresentation } from "./presentation-locale.js";
/**
 * Phase 8 — Notification orchestration service.
 *
 * Single entry point for every operational notification PROOVRA sends.
 * Business code calls `notificationService.sendEvidenceRequestSent({...})`
 * and never touches the Resend SDK directly.
 *
 * Responsibilities:
 *   1. Feature-flag gate — if NOTIFICATIONS_ENABLED is not "true", every
 *      send is a no-op recorded as a SKIPPED NotificationDelivery row.
 *   2. Persist a NotificationDelivery row in PENDING before send (so a
 *      crash mid-send leaves a recoverable record).
 *   3. Dispatch through the provider abstraction (Resend today; SMS /
 *      webhook in future phases).
 *   4. Update the delivery row to SENT (with providerMessageId) or
 *      FAILED + RETRY_SCHEDULED (with errorCode/message + nextAttemptAtUtc).
 *   5. Never throw to the business caller — workflow lifecycle is
 *      decoupled from email delivery. The caller may inspect the returned
 *      result if they care.
 *
 * Privacy contract:
 *   - The renderer is the ONLY place that builds outgoing message bodies.
 *     It scrubs reviewer notes, hides token internals, and renders ONLY
 *     the safe-to-show fields documented in renderers below.
 *   - NotificationDelivery.metadata never contains tokens, hashes, IPs,
 *     reviewer notes, or workspace internals.
 *   - The `rendered_preview` column carries a short plaintext snippet
 *     bounded to 2000 chars — useful for support but never sufficient to
 *     reconstruct the full HTML.
 */

import {
  resolveEmailDeliveryChoice,
  type NotificationPreferenceType,
} from "./notification-preferences.service.js";
import {
  classifyNotificationProviderError,
  NotificationEventType,
  notificationRetryDelaySeconds,
  NOTIFICATION_RETRY_MAX_ATTEMPTS,
} from "@proovra/shared";
import { createHash, randomUUID } from "node:crypto";

import { Prisma } from "@prisma/client";
import type {
  PrismaClient,
  NotificationDelivery as DbNotificationDelivery,
} from "@prisma/client";

import {
  mintEmailIdempotencyKey,
  readStoredIdempotencyKey,
  STORED_IDEMPOTENCY_KEY_FIELD,
} from "@proovra/shared-runtime";

import type { RecipientContactDisclosure } from "../privacy/recipient-contact-disclosure.js";
import { maskEmail, maskPhonePreview, sanitizeIntakeMessagePreview } from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { resolveAccessibleWorkspace } from "../access/accessible-workspaces.js";
import { emitWebhookEvent } from "../integrations/webhook-dispatcher.js";
import { renderTransactionalTemplate, TemplateContext } from "./templates.js";
import { sendViaResend } from "./resend-provider.js";

// -----------------------------------------------------------------------------
// Phase closure — `notification.failed` lifecycle event.
//
// Fires AFTER the durable status transition to FAILED — never before, so a
// subscriber that triggers another webhook delivery cannot observe a row
// that the DB has not yet committed as terminal. Six call sites converge
// through this helper:
//   1. sendEmailNotification → provider threw, non-retriable
//   2. sendEmailNotification → provider returned error, non-retriable
//   3. dispatchDelivery       → missing_template_context (immediate FAILED)
//   4. dispatchDelivery       → provider threw, non-retriable
//   5. dispatchDelivery       → provider returned error, non-retriable
//   6. (none else — RETRY_SCHEDULED is NOT terminal and MUST NOT emit)
//
// Privacy contract:
//   - `recipient` is hashed (sha256, hex, full 64 chars). The raw value
//     never crosses into webhook payloads — only the deterministic hash so
//     a subscriber can correlate failures across deliveries without seeing
//     the email/phone.
//   - `errorMessage` is dropped entirely. Provider stack traces / SDK
//     error text frequently echo addresses, query strings, or token
//     fragments; we surface only the bounded `errorCode` literal which the
//     codebase always populates with a known sentinel ("provider_threw",
//     "missing_template_context", etc.).
//   - Never throws into the caller. Webhook persistence failures are
//     swallowed by the dispatcher; this helper additionally try/catches
//     to absorb a hashing or env-flag error.
// -----------------------------------------------------------------------------

const NOTIFICATION_FAILED_EVENT = "notification.failed" as const;

/** Operation discriminator for this family provider idempotency keys. */
export const NOTIFICATION_IDEMPOTENCY_OPERATION = "notification_delivery";

function hashRecipientForWebhook(recipient: string): string | null {
  if (!recipient) return null;
  try {
    return createHash("sha256").update(recipient, "utf8").digest("hex");
  } catch {
    return null;
  }
}

async function emitNotificationFailedWebhook(
  delivery: DbNotificationDelivery,
  client: PrismaClient,
): Promise<void> {
  try {
    // The integrations dispatcher already no-ops when the feature flag
    // is off and when no subscribed endpoint matches. We still gate on
    // teamId because deliveries without a workspace anchor cannot fan
    // out to any tenant's endpoints.
    if (!delivery.teamId) return;
    const payload: Record<string, unknown> = {
      teamId: delivery.teamId,
      notificationId: delivery.id,
      eventType: delivery.eventType,
      channel: delivery.channel,
      provider: delivery.provider,
      // Bounded sentinel set by every FAILED branch in this file
      // ("provider_threw", "missing_template_context", "feature_flag_off",
      // "missing_recipient", or a provider-returned <= 80 char code).
      reason: delivery.errorCode ?? "unknown",
      failedAtUtc:
        delivery.failedAtUtc?.toISOString() ?? new Date().toISOString(),
      // Hash, not raw — see privacy contract above.
      recipientHash: hashRecipientForWebhook(delivery.recipient),
      ...(delivery.evidenceRequestId
        ? { evidenceRequestId: delivery.evidenceRequestId }
        : {}),
      ...(delivery.evidenceId ? { evidenceId: delivery.evidenceId } : {}),
      ...(delivery.intakeLinkId ? { intakeLinkId: delivery.intakeLinkId } : {}),
    };
    await emitWebhookEvent(
      {
        teamId: delivery.teamId,
        eventType: NOTIFICATION_FAILED_EVENT,
        payload,
        // Defer to the retry sweeper — the notification lifecycle has
        // already terminated, no need to block the originating workflow
        // on an outbound webhook attempt.
        attemptInline: false,
      },
      client,
    );
  } catch {
    // Best-effort. A webhook emit MUST NEVER unwind the notification
    // failure write. The row is already FAILED in the DB.
  }
}

/**
 * What this module recovers, for the Point 5 topology gate. The sweep below
 * collects any delivery a failed send scheduled, and anything the outbox enqueued
 * that the inline dispatch never reached. Keys, not values: the registry addresses
 * work through `SWEEP_NAMES`.
 */
export const RECOVERED_WORK_TYPES = ["API_DELIVERY"] as const;

// -----------------------------------------------------------------------------
// Feature flag
// -----------------------------------------------------------------------------

const FLAG_ENV = "NOTIFICATIONS_ENABLED";

export function isNotificationsFeatureEnabled(): boolean {
  return process.env[FLAG_ENV] === "true";
}

// -----------------------------------------------------------------------------
// Input shapes
// -----------------------------------------------------------------------------

/** The operational mail a member's preference governs, by category. */
const EMAIL_EVENT_PREFERENCE: Partial<Record<NotificationEventType, NotificationPreferenceType>> = {
  REVIEW_REQUEST_ASSIGNED: "REVIEWER_ASSIGNMENT",
  REVIEW_REASSIGNED: "REVIEWER_ASSIGNMENT",
  REVIEW_NEEDS_MORE_INFO: "REVIEWER_ASSIGNMENT",
  REVIEW_RESPONSE_RECEIVED: "REVIEWER_ASSIGNMENT",
  // TEAM-SPEC R3 — "assign an independent second reviewer", to assignment managers.
  REVIEW_SECOND_REVIEW_REQUIRED: "REVIEWER_ASSIGNMENT",
  REVIEW_SECOND_REVIEW_ASSIGNED: "REVIEWER_ASSIGNMENT",
  REVIEW_SECOND_REVIEWER_UNAVAILABLE: "REVIEWER_ASSIGNMENT",
  REVIEW_ESCALATED: "ESCALATION",
  REVIEW_OVERDUE_REMINDER: "SLA_NEAR_BREACH",
  REVIEW_DUE_SOON_REMINDER: "SLA_NEAR_BREACH",
  REVIEW_INACTIVITY_REMINDER: "SLA_NEAR_BREACH",
  DISCUSSION_MENTION_RECEIVED: "MENTION",
  // PRO-N1-04 — member-addressed evidence-request mail follows the panel's
  // "Evidence request updates" Email choice (it ignored it). Only a member has
  // a preference: mail to an outside recipient is not governed by this map.
  EVIDENCE_REQUEST_RESPONSE_RECEIVED: "EVIDENCE_REQUEST_UPDATE",
};

/**
 * PRO-N1-04 — events that were ALWAYS mailed before the preference governed
 * them: a member who never opened the panel keeps receiving them (an explicit
 * Off now stops them). Preserves existing behaviour (DEC-22).
 */
const EMAIL_EVENT_MAILED_BY_DEFAULT: ReadonlySet<NotificationEventType> = new Set([
  "EVIDENCE_REQUEST_RESPONSE_RECEIVED",
]);

export type SendEmailNotificationInput = {
  eventType: NotificationEventType;
  teamId?: string | null;
  recipientEmail: string;
  recipientName?: string | null;
  recipientUserId?: string | null;
  evidenceRequestId?: string | null;
  evidenceId?: string | null;
  intakeLinkId?: string | null;
  initiatedByUserId?: string | null;
  /**
   * Template inputs — the renderer is responsible for using only the safe
   * fields below. Adding new fields here requires updating
   * templates.ts AND verifying privacy with a renderer test.
   */
  template: TemplateContext;
};

export type NotificationSendResult = {
  delivery: DbNotificationDelivery;
  status:
    | "sent"
    | "skipped_feature_disabled"
    | "skipped_no_recipient"
    | "skipped_recipient_preference"
    | "failed"
    | "retry_scheduled";
};

// -----------------------------------------------------------------------------
// sendEmailNotification — the single dispatch entry point
// -----------------------------------------------------------------------------

export async function sendEmailNotification(
  input: SendEmailNotificationInput,
  client: PrismaClient = defaultPrisma,
): Promise<NotificationSendResult> {
  const recipientEmail = (input.recipientEmail ?? "").trim();
  if (!recipientEmail) {
    // We don't have anyone to send to. Record a SKIPPED row so the audit
    // trail explains the gap, but treat it as success from the caller's
    // perspective.
    const delivery = await client.notificationDelivery.create({
      data: {
        teamId: input.teamId ?? null,
        eventType: input.eventType,
        channel: "EMAIL",
        provider: "RESEND",
        recipient: "(missing)",
        recipientName: input.recipientName ?? null,
        recipientUserId: input.recipientUserId ?? null,
        evidenceRequestId: input.evidenceRequestId ?? null,
        evidenceId: input.evidenceId ?? null,
        intakeLinkId: input.intakeLinkId ?? null,
        status: "SKIPPED",
        templateKey: input.eventType,
        errorCode: "missing_recipient",
        initiatedByUserId: input.initiatedByUserId ?? null,
      },
    });
    return { delivery, status: "skipped_no_recipient" };
  }

  // Feature-flag short-circuit. The row is still persisted so admins see
  // the intent in the audit trail; production may have notifications off
  // intentionally during rollout.
  if (!isNotificationsFeatureEnabled()) {
    const delivery = await client.notificationDelivery.create({
      data: {
        teamId: input.teamId ?? null,
        eventType: input.eventType,
        channel: "EMAIL",
        provider: "RESEND",
        recipient: recipientEmail,
        recipientName: input.recipientName ?? null,
        recipientUserId: input.recipientUserId ?? null,
        evidenceRequestId: input.evidenceRequestId ?? null,
        evidenceId: input.evidenceId ?? null,
        intakeLinkId: input.intakeLinkId ?? null,
        status: "SKIPPED",
        templateKey: input.eventType,
        errorCode: "feature_flag_off",
        initiatedByUserId: input.initiatedByUserId ?? null,
      },
    });
    return { delivery, status: "skipped_feature_disabled" };
  }

  // WORKFLOW-015 — a member's email choice governs this category. Only a member
  // has one: mail to an outside recipient is not operational mail. The SKIPPED row
  // keeps the delivery log honest about why nothing was sent.
  const preferenceType = EMAIL_EVENT_PREFERENCE[input.eventType];
  if (preferenceType && input.recipientUserId && input.teamId) {
    const choice = await resolveEmailDeliveryChoice(
      {
        userId: input.recipientUserId,
        teamId: input.teamId,
        preferenceType,
        ...(EMAIL_EVENT_MAILED_BY_DEFAULT.has(input.eventType) ? { whenAbsent: "IMMEDIATE" as const } : {}),
      },
      client,
    );
    if (choice !== "IMMEDIATE") {
      const delivery = await client.notificationDelivery.create({
        data: {
          teamId: input.teamId,
          eventType: input.eventType,
          channel: "EMAIL",
          provider: "RESEND",
          recipient: recipientEmail,
          recipientName: input.recipientName ?? null,
          recipientUserId: input.recipientUserId,
          evidenceRequestId: input.evidenceRequestId ?? null,
          evidenceId: input.evidenceId ?? null,
          intakeLinkId: input.intakeLinkId ?? null,
          status: "SKIPPED",
          templateKey: input.eventType,
          errorCode: choice === "OFF" ? "recipient_preference_off" : "recipient_preference_digest",
          initiatedByUserId: input.initiatedByUserId ?? null,
        },
      });
      return { delivery, status: "skipped_recipient_preference" };
    }
  }

  // Render the template before persisting. Rendering is pure — failure
  // here is a programming bug, not a transient runtime issue, so we let
  // it surface. The caller wraps the whole notification call in a
  // try/catch that does not abort the business workflow.
  const template = await snapshotRecipientPresentation(client, input.recipientUserId, input.template);
  const rendered = renderTransactionalTemplate(input.eventType, template);

  // PHASE 12 POINT 5 — the id is minted here so the provider idempotency
  // key can be derived from it and stored in the SAME insert. Every retry of
  // this delivery loads that key rather than re-deriving one.
  const deliveryId = randomUUID();
  const deliveryIdempotencyKey = mintEmailIdempotencyKey(
    NOTIFICATION_IDEMPOTENCY_OPERATION,
    deliveryId,
  );
  const delivery = await client.notificationDelivery.create({
    data: {
      id: deliveryId,
      teamId: input.teamId ?? null,
      eventType: input.eventType,
      channel: "EMAIL",
      provider: "RESEND",
      recipient: recipientEmail,
      recipientName: input.recipientName ?? null,
      recipientUserId: input.recipientUserId ?? null,
      evidenceRequestId: input.evidenceRequestId ?? null,
      evidenceId: input.evidenceId ?? null,
      intakeLinkId: input.intakeLinkId ?? null,
      status: "PENDING",
      subject: rendered.subject.slice(0, 400),
      templateKey: input.eventType,
      // PRO-N1-06 — the stored preview never carries a bearer link.
      renderedPreview: redactDeliveryPreview(rendered.plaintextPreview),
      // Phase 8.5 — persist the exact context used to render this
      // notification so retries / manual resends can reproduce the
      // original message without re-reaching into workspace state.
      // The renderer's TemplateContext shape is the privacy boundary;
      // no reviewer note, no token hash, no IP/UA ever lands here.
      templateContextJson: template as unknown as Prisma.InputJsonValue,
      // Ids and the minted provider key ONLY — the metadata contract for this
      // model forbids tokens, hashes, IPs and workspace internals, and a key
      // derived through the idempotency authority discloses none of them.
      metadata: { [STORED_IDEMPOTENCY_KEY_FIELD]: deliveryIdempotencyKey },
      initiatedByUserId: input.initiatedByUserId ?? null,
    },
  });

  // Provider call. Wrapped so any throw is captured as a delivery
  // failure rather than propagating to the business workflow.
  let providerResult: Awaited<ReturnType<typeof sendViaResend>>;
  try {
    providerResult = await sendViaResend({
      to: recipientEmail,
      recipientName: input.recipientName ?? null,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      deliveryId: delivery.id,
      idempotencyKey:
        readStoredIdempotencyKey(delivery.metadata) ??
        mintEmailIdempotencyKey(
          NOTIFICATION_IDEMPOTENCY_OPERATION,
          delivery.id,
        ),
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "unknown_error";
    const classification = classifyNotificationProviderError(null, errorMessage);
    const retriable =
      classification === "transient" &&
      delivery.retryCount + 1 < NOTIFICATION_RETRY_MAX_ATTEMPTS;
    const updated = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: retriable
        ? {
            status: "RETRY_SCHEDULED",
            retryCount: { increment: 1 },
            nextAttemptAtUtc: new Date(
              Date.now() +
                notificationRetryDelaySeconds(delivery.retryCount + 2) * 1000,
            ),
            errorCode: "provider_threw",
            errorMessage: errorMessage.slice(0, 2000),
          }
        : {
            status: "FAILED",
            failedAtUtc: new Date(),
            errorCode: "provider_threw",
            errorMessage: errorMessage.slice(0, 2000),
          },
    });
    // Post-commit emit — only on the terminal FAILED branch. RETRY_SCHEDULED
    // is not terminal and MUST NOT advertise a failure to subscribers.
    if (!retriable) {
      await emitNotificationFailedWebhook(updated, client);
    }
    return {
      delivery: updated,
      status: retriable ? "retry_scheduled" : "failed",
    };
  }

  if (providerResult.ok) {
    const updated = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "SENT",
        sentAtUtc: new Date(),
        providerMessageId: providerResult.providerMessageId ?? null,
      },
    });
    return { delivery: updated, status: "sent" };
  }

  // Provider returned a typed error.
  const classification = classifyNotificationProviderError(
    providerResult.errorCode,
    providerResult.errorMessage,
  );
  const retriable =
    classification === "transient" &&
    delivery.retryCount + 1 < NOTIFICATION_RETRY_MAX_ATTEMPTS;
  const updated = await client.notificationDelivery.update({
    where: { id: delivery.id },
    data: retriable
      ? {
          status: "RETRY_SCHEDULED",
          retryCount: { increment: 1 },
          nextAttemptAtUtc: new Date(
            Date.now() +
              notificationRetryDelaySeconds(delivery.retryCount + 2) * 1000,
          ),
          errorCode: providerResult.errorCode?.slice(0, 80) ?? null,
          errorMessage: providerResult.errorMessage?.slice(0, 2000) ?? null,
        }
      : {
          status: "FAILED",
          failedAtUtc: new Date(),
          errorCode: providerResult.errorCode?.slice(0, 80) ?? null,
          errorMessage: providerResult.errorMessage?.slice(0, 2000) ?? null,
        },
  });
  if (!retriable) {
    await emitNotificationFailedWebhook(updated, client);
  }
  return {
    delivery: updated,
    status: retriable ? "retry_scheduled" : "failed",
  };
}

// -----------------------------------------------------------------------------
// safeSend — wrapper that NEVER throws.
//
// Business code calls this. Even if the entire notification stack is
// broken (DB unreachable, render throws), the caller's workflow continues
// unaffected; the failure is logged.
// -----------------------------------------------------------------------------

export async function safeSendEmailNotification(
  input: SendEmailNotificationInput,
  client: PrismaClient = defaultPrisma,
): Promise<NotificationSendResult | null> {
  try {
    return await sendEmailNotification(input, client);
  } catch {
    // Last-resort safety. The business flow MUST continue.
    return null;
  }
}

// -----------------------------------------------------------------------------
// dispatchDelivery — internal helper shared by send / retry / resend paths.
//
// Reads the stored templateContextJson, re-renders, calls the provider,
// updates the row. Pure of any business workflow side-effects.
// -----------------------------------------------------------------------------

/**
 * B2B-F-06 — null when the recipient of a stored delivery may still receive it;
 * otherwise the bounded reason code the row is cancelled with.
 */
async function currentRecipientIneligibility(
  delivery: Pick<DbNotificationDelivery, "eventType" | "recipientUserId" | "teamId">,
  client: PrismaClient,
): Promise<"recipient_preference_off" | "recipient_preference_digest" | "recipient_access_lost" | null> {
  const preferenceType =
    EMAIL_EVENT_PREFERENCE[delivery.eventType as NotificationEventType];
  if (!preferenceType || !delivery.recipientUserId || !delivery.teamId) {
    return null;
  }
  const reach = await resolveAccessibleWorkspace(
    { userId: delivery.recipientUserId, workspaceId: delivery.teamId },
    client,
  );
  if (!reach) return "recipient_access_lost";
  const choice = await resolveEmailDeliveryChoice(
    {
      userId: delivery.recipientUserId,
      teamId: delivery.teamId,
      preferenceType,
      // PRO-N1-04 — the same default the first send used (retry/resend re-check).
      ...(EMAIL_EVENT_MAILED_BY_DEFAULT.has(delivery.eventType as NotificationEventType)
        ? { whenAbsent: "IMMEDIATE" as const }
        : {}),
    },
    client,
  );
  if (choice === "IMMEDIATE") return null;
  return choice === "OFF" ? "recipient_preference_off" : "recipient_preference_digest";
}

async function dispatchDelivery(
  delivery: DbNotificationDelivery,
  client: PrismaClient,
): Promise<NotificationSendResult> {
  if (!isNotificationsFeatureEnabled()) {
    const updated = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "SKIPPED",
        errorCode: "feature_flag_off",
      },
    });
    return { delivery: updated, status: "skipped_feature_disabled" };
  }
  if (!delivery.recipient || delivery.recipient === "(missing)") {
    return { delivery, status: "skipped_no_recipient" };
  }

  // B2B-F-06 — eligibility is a property of NOW, not of the first attempt.
  // A retry or resend of a member-addressed, preference-governed email
  // (review / escalation / SLA / mention) re-asks the member's current email
  // choice and whether they still reach the workspace; either no longer
  // holding CANCELS the row (terminal, no send, no failure webhook). Only the
  // preference-governed event types are re-checked: lifecycle notices such as
  // WORKSPACE_ACCESS_REMOVED are addressed to someone who has just lost access
  // and must stay exempt from the access check.
  const ineligibility = await currentRecipientIneligibility(delivery, client);
  if (ineligibility) {
    const cancelled = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "CANCELLED",
        errorCode: ineligibility,
        nextAttemptAtUtc: null,
      },
    });
    return { delivery: cancelled, status: "skipped_recipient_preference" };
  }

  // Re-render from the stored context if available; otherwise we cannot
  // safely retry (we don't have the original payload) — mark FAILED so
  // operators see the gap rather than silently giving up.
  const ctx = delivery.templateContextJson;
  if (!ctx || typeof ctx !== "object") {
    const failed = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "FAILED",
        failedAtUtc: new Date(),
        errorCode: "missing_template_context",
        errorMessage:
          "Cannot retry: stored template context is missing. Re-issue the original notification through the business workflow.",
      },
    });
    await emitNotificationFailedWebhook(failed, client);
    return { delivery: failed, status: "failed" };
  }

  const rendered = renderTransactionalTemplate(
    delivery.eventType as NotificationEventType,
    ctx as unknown as TemplateContext,
  );

  let providerResult: Awaited<ReturnType<typeof sendViaResend>>;
  try {
    providerResult = await sendViaResend({
      to: delivery.recipient,
      recipientName: delivery.recipientName,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      deliveryId: delivery.id,
      idempotencyKey:
        readStoredIdempotencyKey(delivery.metadata) ??
        mintEmailIdempotencyKey(
          NOTIFICATION_IDEMPOTENCY_OPERATION,
          delivery.id,
        ),
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : "unknown_error";
    const classification = classifyNotificationProviderError(null, errorMessage);
    const retriable =
      classification === "transient" &&
      delivery.retryCount + 1 < NOTIFICATION_RETRY_MAX_ATTEMPTS;
    const updated = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: retriable
        ? {
            status: "RETRY_SCHEDULED",
            retryCount: { increment: 1 },
            nextAttemptAtUtc: new Date(
              Date.now() +
                notificationRetryDelaySeconds(delivery.retryCount + 2) * 1000,
            ),
            errorCode: "provider_threw",
            errorMessage: errorMessage.slice(0, 2000),
          }
        : {
            status: "FAILED",
            failedAtUtc: new Date(),
            errorCode: "provider_threw",
            errorMessage: errorMessage.slice(0, 2000),
          },
    });
    if (!retriable) {
      await emitNotificationFailedWebhook(updated, client);
    }
    return {
      delivery: updated,
      status: retriable ? "retry_scheduled" : "failed",
    };
  }

  if (providerResult.ok) {
    const updated = await client.notificationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "SENT",
        sentAtUtc: new Date(),
        providerMessageId: providerResult.providerMessageId ?? null,
        errorCode: null,
        errorMessage: null,
        nextAttemptAtUtc: null,
      },
    });
    return { delivery: updated, status: "sent" };
  }

  const classification = classifyNotificationProviderError(
    providerResult.errorCode,
    providerResult.errorMessage,
  );
  const retriable =
    classification === "transient" &&
    delivery.retryCount + 1 < NOTIFICATION_RETRY_MAX_ATTEMPTS;
  const updated = await client.notificationDelivery.update({
    where: { id: delivery.id },
    data: retriable
      ? {
          status: "RETRY_SCHEDULED",
          retryCount: { increment: 1 },
          nextAttemptAtUtc: new Date(
            Date.now() +
              notificationRetryDelaySeconds(delivery.retryCount + 2) * 1000,
          ),
          errorCode: providerResult.errorCode?.slice(0, 80) ?? null,
          errorMessage: providerResult.errorMessage?.slice(0, 2000) ?? null,
        }
      : {
          status: "FAILED",
          failedAtUtc: new Date(),
          errorCode: providerResult.errorCode?.slice(0, 80) ?? null,
          errorMessage: providerResult.errorMessage?.slice(0, 2000) ?? null,
        },
  });
  if (!retriable) {
    await emitNotificationFailedWebhook(updated, client);
  }
  return {
    delivery: updated,
    status: retriable ? "retry_scheduled" : "failed",
  };
}

// -----------------------------------------------------------------------------
// resendNotificationDelivery — manual operator action.
//
// Allowed status transitions:
//   FAILED          → re-dispatch
//   RETRY_SCHEDULED → re-dispatch immediately (bypasses nextAttemptAtUtc)
//   SKIPPED         → re-dispatch only when a template was stored (B2B-F-06);
//                     a SKIPPED row without one is terminal (skipped_terminal)
//   SENT/DELIVERED  → blocked unless `force: true`
//
// Always safe — failure does not throw to the caller's workflow.
// -----------------------------------------------------------------------------

export type ResendOutcome =
  | "resent"
  | "skipped_terminal"
  | "blocked_already_sent"
  | "not_found"
  | "failed_to_dispatch"
  // PRO-N1Z-02 — a re-invitation to a contributor the intake plan gate refuses.
  | "blocked_plan"
  // PRO-N1Z-02 — the evidence request was cancelled or closed.
  | "blocked_request_closed"
  // PRO-N1-14 — another resend or the retry sweeper holds the row.
  | "in_progress";

/**
 * PRO-N1Z-02 — THE re-invitation gate for a stored delivery: a message that
 * invites an outside contributor to an evidence request's intake link is sent
 * again only while the request is open and the workspace's plan still includes
 * secure intake (the same intakePlanRefusal link resend and redemption ask).
 * Used by every resend path (delivery log, contextual retry) and by reminders.
 */
export async function deliveryReinvitationRefusal(
  delivery: { eventType: string; teamId: string | null; evidenceRequestId: string | null; intakeLinkId: string | null },
  client: PrismaClient = defaultPrisma,
): Promise<null | { outcome: "blocked_plan"; code: string } | { outcome: "blocked_request_closed" }> {
  if (!delivery.eventType.startsWith("EVIDENCE_REQUEST_") || !delivery.teamId) return null;
  if (delivery.evidenceRequestId) {
    const request = await client.evidenceRequest.findUnique({
      where: { id: delivery.evidenceRequestId },
      select: { status: true },
    });
    if (request && (request.status === "CANCELLED" || request.status === "CLOSED")) {
      return { outcome: "blocked_request_closed" };
    }
  }
  if (!delivery.intakeLinkId) return null;
  const link = await client.workflowIntakeLink.findUnique({
    where: { id: delivery.intakeLinkId },
    select: { createdByUserId: true },
  });
  if (!link) return null;
  const { intakePlanRefusal } = await import("../intake/intake-link-mint-gate.js");
  const refusal = await intakePlanRefusal({ teamId: delivery.teamId, requesterUserId: link.createdByUserId });
  if (refusal && refusal.kind === "plan") return { outcome: "blocked_plan", code: refusal.code };
  return null;
}

export async function resendNotificationDelivery(
  input: {
    id: string;
    teamId: string;
    actorUserId: string;
    force?: boolean;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ delivery: DbNotificationDelivery | null; outcome: ResendOutcome }> {
  const delivery = await client.notificationDelivery.findUnique({
    where: { id: input.id },
  });
  if (!delivery || delivery.teamId !== input.teamId) {
    return { delivery: null, outcome: "not_found" };
  }
  if (delivery.status === "CANCELLED") {
    return { delivery, outcome: "skipped_terminal" };
  }
  // B2B-F-06 — a SKIPPED row recorded without a template (no recipient,
  // feature off, member preference) never stored the message, so re-dispatch
  // can only fail as missing_template_context and fire a failure webhook for
  // an email that was never meant to exist. It is terminal for resend.
  if (
    delivery.status === "SKIPPED" &&
    (!delivery.templateContextJson ||
      typeof delivery.templateContextJson !== "object")
  ) {
    return { delivery, outcome: "skipped_terminal" };
  }
  if (
    (delivery.status === "SENT" || delivery.status === "DELIVERED") &&
    !input.force
  ) {
    return { delivery, outcome: "blocked_already_sent" };
  }
  // A row a process holds right now (another resend, the retry sweeper) is not
  // taken over: the claim below would race it.
  if (delivery.status === "PENDING") {
    return { delivery, outcome: "in_progress" };
  }
  const reinvite = await deliveryReinvitationRefusal(delivery, client);
  if (reinvite) return { delivery, outcome: reinvite.outcome };

  // Reset the row to PENDING before dispatch so the lifecycle remains
  // observable to a concurrent reader. PRO-N1-14 — a CONDITIONAL claim on the
  // status read above, so a concurrent resend or sweeper pass dispatches once.
  const claimed = await client.notificationDelivery.updateMany({
    where: { id: delivery.id, status: delivery.status },
    data: {
      status: "PENDING",
      errorCode: null,
      errorMessage: null,
      nextAttemptAtUtc: null,
      initiatedByUserId: input.actorUserId,
    },
  });
  if (claimed.count !== 1) return { delivery, outcome: "in_progress" };
  const refreshed = await client.notificationDelivery.findUniqueOrThrow({ where: { id: delivery.id } });

  try {
    const result = await dispatchDelivery(refreshed, client);
    return {
      delivery: result.delivery,
      outcome: result.status === "sent" ? "resent" : "failed_to_dispatch",
    };
  } catch {
    return { delivery: refreshed, outcome: "failed_to_dispatch" };
  }
}

// -----------------------------------------------------------------------------
// processDueNotificationRetries — sweeper.
//
// Picks N rows where status = RETRY_SCHEDULED, nextAttemptAtUtc <= now,
// retryCount < max attempts, channel = EMAIL. Re-dispatches each.
//
// Idempotency: each row is flipped to PENDING with a single conditional
// UPDATE before dispatch so two concurrent sweepers can't both pick the
// same row.
//
// PENDING therefore means "a process holds this row". A process that died
// holding it left the row PENDING with nothing coming back for it, so each sweep
// first returns the claims that outlived their lease to the schedule, through
// the same retry budget. The provider key is stored on the row, so if the lost
// attempt did reach the provider, the second send carries the same key.
// -----------------------------------------------------------------------------

export type ProcessRetriesSummary = {
  pickedUp: number;
  resent: number;
  rescheduled: number;
  failed: number;
  /** Claims a crash lost, returned to the schedule by this sweep. */
  reclaimed: number;
  /** B2B-F-06 — rows cancelled because the recipient is no longer eligible. */
  cancelled: number;
};

/**
 * How long a PENDING row may sit before its holder is presumed dead. Twice the
 * provider client's five minute response limit (undici's default, since the Resend
 * call sets none) plus a margin, so a slow send that is still alive is not
 * taken over. Taking one over anyway costs a repeat of the same provider key.
 */
export const NOTIFICATION_CLAIM_LEASE_MS = 15 * 60 * 1000;

export async function processDueNotificationRetries(
  input: { batchSize?: number } = {},
  client: PrismaClient = defaultPrisma,
): Promise<ProcessRetriesSummary> {
  const batchSize = Math.min(Math.max(input.batchSize ?? 50, 1), 500);
  const summary: ProcessRetriesSummary = {
    pickedUp: 0,
    resent: 0,
    rescheduled: 0,
    failed: 0,
    reclaimed: 0,
    cancelled: 0,
  };
  if (!isNotificationsFeatureEnabled()) return summary;

  summary.reclaimed = await reclaimLostNotificationClaims(batchSize, client);

  const now = new Date();
  const candidates = await client.notificationDelivery.findMany({
    where: {
      status: "RETRY_SCHEDULED",
      channel: "EMAIL",
      provider: "RESEND",
      retryCount: { lt: NOTIFICATION_RETRY_MAX_ATTEMPTS },
      nextAttemptAtUtc: { lte: now },
    },
    orderBy: { nextAttemptAtUtc: "asc" },
    take: batchSize,
  });

  for (const row of candidates) {
    const result = await claimAndDispatch(row.id, client);
    if (result === "not_claimed") continue;
    summary.pickedUp += 1;
    if (result === "sent") summary.resent += 1;
    else if (result === "retry_scheduled") summary.rescheduled += 1;
    else if (result === "skipped_recipient_preference") summary.cancelled += 1;
    else summary.failed += 1;
  }

  return summary;
}

/**
 * Return claims that outlived their lease to the schedule. A lost attempt counts
 * against the retry budget like any other, so a row that keeps killing its
 * sender ends FAILED and is reported, instead of being sent for ever. The update
 * repeats the lease test, so a holder that finished in the meantime keeps its
 * result, and exactly one of two overlapping sweeps takes the row: this write
 * moves `updatedAt` past the cutoff.
 */
async function reclaimLostNotificationClaims(
  batchSize: number,
  client: PrismaClient,
): Promise<number> {
  const leaseExpired = { updatedAt: { lte: new Date(Date.now() - NOTIFICATION_CLAIM_LEASE_MS) } };
  const stale = await client.notificationDelivery.findMany({
    where: { status: "PENDING", channel: "EMAIL", provider: "RESEND", ...leaseExpired },
    orderBy: { updatedAt: "asc" },
    take: batchSize,
  });
  let reclaimed = 0;
  for (const row of stale) {
    const retriable = row.retryCount + 1 < NOTIFICATION_RETRY_MAX_ATTEMPTS;
    const claim = await client.notificationDelivery.updateMany({
      where: { id: row.id, status: "PENDING", ...leaseExpired },
      data: retriable
        ? {
            status: "RETRY_SCHEDULED",
            retryCount: { increment: 1 },
            nextAttemptAtUtc: new Date(),
            errorCode: "claim_lease_expired",
          }
        : {
            status: "FAILED",
            failedAtUtc: new Date(),
            errorCode: "claim_lease_expired",
          },
    });
    if (claim.count !== 1) continue;
    reclaimed += 1;
    if (!retriable) {
      const failed = await client.notificationDelivery.findUnique({ where: { id: row.id } });
      if (failed) await emitNotificationFailedWebhook(failed, client);
    }
  }
  return reclaimed;
}

/**
 * The ONE claim of a scheduled delivery, shared by the sweeper and the
 * post-commit dispatch below. Atomic: only a row still RETRY_SCHEDULED is
 * taken, so a sweeper and an inline dispatch racing on the same row send it
 * once.
 */
async function claimAndDispatch(
  deliveryId: string,
  client: PrismaClient,
): Promise<"not_claimed" | NotificationSendResult["status"] | "threw"> {
  const claim = await client.notificationDelivery.updateMany({
    where: { id: deliveryId, status: "RETRY_SCHEDULED" },
    data: { status: "PENDING" },
  });
  if (claim.count !== 1) return "not_claimed";
  const refreshed = await client.notificationDelivery.findUnique({
    where: { id: deliveryId },
  });
  if (!refreshed) return "not_claimed";
  // PRO-N1Z-02 / RG-24 (matrix review NEW-RG-24-2) — the automatic retry is a
  // resend too: an outside contributor's invitation is not mailed again once
  // the evidence request is cancelled or closed, or the plan no longer
  // includes secure intake. The row is CANCELLED (terminal, no send).
  try {
    const reinvite = await deliveryReinvitationRefusal(refreshed, client);
    if (reinvite) {
      await client.notificationDelivery.update({
        where: { id: refreshed.id },
        data: {
          status: "CANCELLED",
          errorCode: reinvite.outcome === "blocked_plan" ? `blocked_plan:${reinvite.code}`.slice(0, 80) : reinvite.outcome,
          nextAttemptAtUtc: null,
        },
      });
      return "skipped_recipient_preference";
    }
  } catch {
    // The gate could not be read: put the row back on the schedule rather than
    // sending an invitation whose standing is unknown.
    await client.notificationDelivery
      .updateMany({
        where: { id: refreshed.id, status: "PENDING" },
        data: { status: "RETRY_SCHEDULED", nextAttemptAtUtc: new Date(Date.now() + 60_000) },
      })
      .catch(() => null);
    return "retry_scheduled";
  }
  try {
    return (await dispatchDelivery(refreshed, client)).status;
  } catch {
    return "threw";
  }
}

// -----------------------------------------------------------------------------
// THE NOTIFICATION OUTBOX (members audit AUD-04).
//
// `sendEmailNotification` sends after the business write has committed, so a
// crash between the two loses the message, and a rolled-back write can still
// have sent one. A lifecycle notice ("your access was removed") must be
// neither lost nor sent for a change that did not happen. So the delivery row
// is written INSIDE the caller's transaction, already scheduled
// (RETRY_SCHEDULED, due now, retryCount 0): it commits or rolls back with the
// change. After the commit the caller dispatches it inline
// (`dispatchEnqueuedEmailNotifications`); if that never runs, the existing
// sweeper (`processDueNotificationRetries`) claims it through the same claim.
// No second queue: the NotificationDelivery table is the outbox.
// -----------------------------------------------------------------------------

export async function enqueueEmailNotificationTx(
  tx: Prisma.TransactionClient,
  input: SendEmailNotificationInput,
): Promise<string | null> {
  const recipientEmail = (input.recipientEmail ?? "").trim();
  if (!recipientEmail) return null;
  const base = {
    teamId: input.teamId ?? null,
    eventType: input.eventType,
    channel: "EMAIL" as const,
    provider: "RESEND" as const,
    recipient: recipientEmail,
    recipientName: input.recipientName ?? null,
    recipientUserId: input.recipientUserId ?? null,
    evidenceRequestId: input.evidenceRequestId ?? null,
    evidenceId: input.evidenceId ?? null,
    intakeLinkId: input.intakeLinkId ?? null,
    templateKey: input.eventType,
    initiatedByUserId: input.initiatedByUserId ?? null,
  };
  if (!isNotificationsFeatureEnabled()) {
    await tx.notificationDelivery.create({
      data: { ...base, status: "SKIPPED", errorCode: "feature_flag_off" },
    });
    return null;
  }
  const template = await snapshotRecipientPresentation(tx, input.recipientUserId, input.template);
  const rendered = renderTransactionalTemplate(input.eventType, template);
  const deliveryId = randomUUID();
  await tx.notificationDelivery.create({
    data: {
      ...base,
      id: deliveryId,
      status: "RETRY_SCHEDULED",
      nextAttemptAtUtc: new Date(),
      subject: rendered.subject.slice(0, 400),
      // PRO-N1-06 — the stored preview never carries a bearer link.
      renderedPreview: redactDeliveryPreview(rendered.plaintextPreview),
      templateContextJson: template as unknown as Prisma.InputJsonValue,
      metadata: {
        [STORED_IDEMPOTENCY_KEY_FIELD]: mintEmailIdempotencyKey(
          NOTIFICATION_IDEMPOTENCY_OPERATION,
          deliveryId,
        ),
      },
    },
  });
  return deliveryId;
}

/** Post-commit: send what a transaction enqueued. Never throws. */
export async function dispatchEnqueuedEmailNotifications(
  deliveryIds: ReadonlyArray<string | null>,
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  for (const id of deliveryIds) {
    if (!id) continue;
    try {
      await claimAndDispatch(id, client);
    } catch {
      // The row stays RETRY_SCHEDULED; the sweeper owns it from here.
    }
  }
}

// -----------------------------------------------------------------------------
// listNotificationDeliveries — admin helper. The route layer applies the
// safe projection.
// -----------------------------------------------------------------------------

export async function listNotificationDeliveries(
  input: {
    teamId: string;
    evidenceRequestId?: string;
    status?: string;
    eventType?: string;
    recipient?: string;
    channel?: string;
    provider?: string;
    createdAfter?: Date;
    createdBefore?: Date;
    limit?: number;
  },
  client: PrismaClient = defaultPrisma,
): Promise<DbNotificationDelivery[]> {
  const dateFilter: Prisma.DateTimeFilter = {};
  if (input.createdAfter) dateFilter.gte = input.createdAfter;
  if (input.createdBefore) dateFilter.lte = input.createdBefore;
  const hasDate =
    Object.keys(dateFilter).length > 0
      ? { createdAt: dateFilter as Prisma.DateTimeFilter }
      : {};

  return client.notificationDelivery.findMany({
    where: {
      teamId: input.teamId,
      ...(input.evidenceRequestId
        ? { evidenceRequestId: input.evidenceRequestId }
        : {}),
      ...(input.status
        ? { status: input.status as Prisma.NotificationDeliveryWhereInput["status"] }
        : {}),
      ...(input.eventType ? { eventType: input.eventType } : {}),
      ...(input.recipient ? { recipient: input.recipient } : {}),
      ...(input.channel
        ? { channel: input.channel as Prisma.NotificationDeliveryWhereInput["channel"] }
        : {}),
      ...(input.provider
        ? { provider: input.provider as Prisma.NotificationDeliveryWhereInput["provider"] }
        : {}),
      ...hasDate,
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(input.limit ?? 50, 1), 200),
  });
}

export async function getNotificationDelivery(
  id: string,
  teamId: string,
  client: PrismaClient = defaultPrisma,
): Promise<DbNotificationDelivery | null> {
  const row = await client.notificationDelivery.findUnique({
    where: { id },
  });
  if (!row || row.teamId !== teamId) return null;
  return row;
}

// -----------------------------------------------------------------------------
// Safe public projection — used by the route handlers. The renderedPreview
// is plaintext-only (bounded), templateContextJson is NEVER returned, and
// recipient is partially masked when it contains an email.
// -----------------------------------------------------------------------------

/**
 * THE OUTBOUND DELIVERY LOG'S PROJECTION.
 *
 * `recipient` here is the address a message was actually sent to. For a
 * delivery carrying an `intakeLinkId` that is the External Intake recipient —
 * the same data class the recipient-contact policy governs everywhere else —
 * so this surface has to obey the same rule.
 *
 * It used to be raw by DEFAULT, masked only if the client passed
 * `?maskRecipient=true`, and SMS/WhatsApp were never masked at all because
 * the branch tested `channel === "EMAIL"`. A disclosure the caller opts out
 * of is not a policy. The decision now arrives from the server-side authority
 * and the client cannot influence it.
 */
/**
 * PRO-N1-06 / PRO-I1Z-01 — a delivery preview with every bearer link removed
 * (intake upload URLs, secret-shaped query values, token-shaped strings), by
 * THE intake preview sanitizer. The provider still receives the real message;
 * templateContextJson (server-private) keeps what reminders and resends need.
 */
export function redactDeliveryPreview(preview: string): string {
  return sanitizeIntakeMessagePreview(preview).slice(0, 2000);
}

export function projectNotificationDelivery(
  delivery: DbNotificationDelivery,
  opts: { disclosure?: RecipientContactDisclosure } = {},
): {
  id: string;
  eventType: string;
  channel: string;
  provider: string;
  recipient: string;
  recipientName: string | null;
  status: string;
  subject: string | null;
  templateKey: string;
  renderedPreview: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  nextAttemptAtUtc: string | null;
  sentAtUtc: string | null;
  deliveredAtUtc: string | null;
  failedAtUtc: string | null;
  evidenceRequestId: string | null;
  evidenceId: string | null;
  intakeLinkId: string | null;
  initiatedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
} {
  /*
   * Masked unless the caller was resolved as REVEALED, and masked for every
   * channel rather than only for email — a phone number is not less personal
   * than an address. MASKED is the default so a caller that forgets to pass a
   * decision discloses less, not more.
   */
  const disclosure = opts.disclosure ?? "MASKED";
  const recipient =
    disclosure === "REVEALED"
      ? delivery.recipient
      : delivery.channel === "EMAIL"
        ? (maskEmail(delivery.recipient) ?? "")
        : maskPhonePreview(delivery.recipient);
  return {
    id: delivery.id,
    eventType: delivery.eventType,
    channel: delivery.channel,
    provider: delivery.provider,
    recipient,
    // PRO-N1-06 — an external intake recipient's name follows the same
    // contact disclosure as their address.
    recipientName:
      disclosure === "REVEALED" || !delivery.intakeLinkId ? delivery.recipientName : null,
    status: delivery.status,
    subject: delivery.subject,
    templateKey: delivery.templateKey,
    // renderedPreview is plaintext (per Phase 8 schema). It is bounded
    // 2000 chars and the renderer never includes reviewer notes, token
    // hashes, or IP/UA — only safe message body fragments.
    // PRO-N1-06 — redacted again on read, so a row stored before the
    // write-time redaction never returns a live bearer link.
    renderedPreview: delivery.renderedPreview === null ? null : redactDeliveryPreview(delivery.renderedPreview),
    providerMessageId: delivery.providerMessageId,
    errorCode: delivery.errorCode,
    errorMessage: delivery.errorMessage,
    retryCount: delivery.retryCount,
    nextAttemptAtUtc: delivery.nextAttemptAtUtc?.toISOString() ?? null,
    sentAtUtc: delivery.sentAtUtc?.toISOString() ?? null,
    deliveredAtUtc: delivery.deliveredAtUtc?.toISOString() ?? null,
    failedAtUtc: delivery.failedAtUtc?.toISOString() ?? null,
    evidenceRequestId: delivery.evidenceRequestId,
    evidenceId: delivery.evidenceId,
    intakeLinkId: delivery.intakeLinkId,
    initiatedByUserId: delivery.initiatedByUserId,
    createdAt: delivery.createdAt.toISOString(),
    updatedAt: delivery.updatedAt.toISOString(),
    // Intentionally NOT returned:
    //   - metadata (may contain operator-only context)
    //   - templateContextJson (renderer payload; never exposed)
  };
}
