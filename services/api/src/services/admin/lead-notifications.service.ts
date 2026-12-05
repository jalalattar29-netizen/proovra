import type { Prisma, PrismaClient } from "@prisma/client";
import type { EmailDeliveryOutcome } from "@proovra/shared-runtime";

import { prisma as defaultPrisma } from "../../db.js";
import { DEMO_FOLLOW_UP_EVENT_TYPE } from "../demo-follow-up.service.js";

/**
 * WHAT HAPPENED TO A LEAD'S NOTIFICATIONS (OA-14, OA-16).
 *
 * WHAT WAS WRONG
 * ---------------------------------------------------------------------------
 * A demo request stamped `emailSentAt` after calling the transport, whatever
 * the transport answered. The transport does not throw on a refusal — it
 * returns one — so a notification the provider rejected, or that never got an
 * answer, read "Email sent" in the console. The lead itself was always saved;
 * what was lost was the owner's knowledge that nobody had been told about it.
 *
 * THE STATES
 * ---------------------------------------------------------------------------
 *   QUEUED             written before the provider call. A row still QUEUED
 *                      minutes later is an attempt that never recorded an
 *                      answer (the process stopped mid-send).
 *   PROVIDER_ACCEPTED  the provider accepted the message and named it. This is
 *                      NOT delivery: nothing here learns whether it reached a
 *                      mailbox.
 *   FAILED             the provider refused it, or no transport is configured.
 *   UNKNOWN            the request left and no answer came back; the message
 *                      may or may not have been accepted.
 *   SUPPRESSED         deliberately not sent (a spam-scored lead; a channel
 *                      that is switched off).
 *   null               recorded before outcomes were kept: unknown, legacy.
 *
 * DELIVERED is not a state here because no channel reports it: the email
 * transport has no delivery-receipt ingestion and the webhook only sees the
 * receiver's HTTP answer. `LEAD_NOTIFICATION_INSTRUMENTATION` says so, per
 * channel, and the console shows it.
 */

export const LEAD_NOTIFICATION_STATUSES = [
  "QUEUED",
  "PROVIDER_ACCEPTED",
  "FAILED",
  "UNKNOWN",
  "SUPPRESSED",
] as const;
export type LeadNotificationStatus = (typeof LEAD_NOTIFICATION_STATUSES)[number];

/** A QUEUED attempt older than this never recorded its answer. */
export const LEAD_NOTIFICATION_QUEUED_STALE_MS = 5 * 60 * 1000;

export type LeadChannelOutcome = {
  status: LeadNotificationStatus;
  errorCode: string | null;
};

const clip = (v: string | null | undefined): string | null => (v ? v.slice(0, 80) : null);

/** Project one transport answer onto the lead's stored state. */
export function leadOutcomeFromEmail(outcome: EmailDeliveryOutcome): LeadChannelOutcome {
  // No answer object at all is "no answer came back", never "sent".
  if (!outcome || typeof outcome !== "object" || typeof outcome.kind !== "string") {
    return { status: "UNKNOWN", errorCode: "no_outcome" };
  }
  switch (outcome.kind) {
    case "acknowledged":
      return { status: "PROVIDER_ACCEPTED", errorCode: null };
    case "not_configured":
      return { status: "FAILED", errorCode: "not_configured" };
    case "permanent":
    case "retryable":
      // Lead notifications are sent once, in the request; there is no retry
      // worker behind them, so "not now" is a failure to notify.
      return { status: "FAILED", errorCode: clip(outcome.errorCode) ?? outcome.kind };
    case "ambiguous":
      return { status: "UNKNOWN", errorCode: clip(outcome.errorCode) ?? "provider_ack_unknown" };
    default:
      return { status: "UNKNOWN", errorCode: "unrecognised_outcome" };
  }
}

/** A lead webhook that threw: the receiver's status when it answered, else the request failed. */
export function leadOutcomeFromWebhookThrow(err: unknown): LeadChannelOutcome {
  const message = err instanceof Error ? err.message : String(err);
  const status = /(?:status |failed: )(\d{3})/.exec(message)?.[1];
  return { status: "FAILED", errorCode: status ? `http_${status}` : "request_failed" };
}

/** A send that threw before the transport answered. */
export function leadOutcomeFromThrow(err: unknown): LeadChannelOutcome {
  const message = err instanceof Error ? err.message : String(err);
  // "not configured" is the one throw whose cause is known and structural.
  if (/not configured/i.test(message)) return { status: "FAILED", errorCode: "not_configured" };
  return { status: "FAILED", errorCode: "send_threw" };
}

export const SUPPRESSED_SPAM: LeadChannelOutcome = { status: "SUPPRESSED", errorCode: "spam_scored" };
export const SUPPRESSED_DISABLED: LeadChannelOutcome = { status: "SUPPRESSED", errorCode: "disabled" };
export const FAILED_NOT_CONFIGURED: LeadChannelOutcome = { status: "FAILED", errorCode: "not_configured" };
/** The webhook has no URL configured: nothing to send to, and nothing failed. */
export const WEBHOOK_NOT_CONFIGURED: LeadChannelOutcome = { status: "SUPPRESSED", errorCode: "not_configured" };

/** The words the console shows for one channel's state. */
export function describeLeadChannel(input: {
  status: string | null;
  errorCode: string | null;
  legacySentAt: Date | string | null;
  attemptedAt?: Date | string | null;
  now?: number;
}): { state: "queued" | "provider_accepted" | "failed" | "unknown" | "suppressed"; needsAttention: boolean } {
  const now = input.now ?? Date.now();
  switch (input.status) {
    case "PROVIDER_ACCEPTED":
      return { state: "provider_accepted", needsAttention: false };
    case "FAILED":
      return { state: "failed", needsAttention: true };
    case "UNKNOWN":
      return { state: "unknown", needsAttention: true };
    case "SUPPRESSED":
      return { state: "suppressed", needsAttention: false };
    case "QUEUED": {
      const at = input.attemptedAt ? new Date(input.attemptedAt).getTime() : null;
      const stale = at !== null && now - at > LEAD_NOTIFICATION_QUEUED_STALE_MS;
      return { state: "queued", needsAttention: stale };
    }
    default:
      // A legacy row: its timestamp was stamped whatever the outcome, so it is
      // not evidence of a send and not evidence of a failure.
      return { state: "unknown", needsAttention: false };
  }
}

/**
 * Leads whose OWNER notification needs a look: refused, unanswered, or queued
 * and never finished. Used by the inbox filter, the tile and the failure view,
 * so all three count the same thing.
 */
export function ownerNotificationAttentionWhere(now: Date = new Date()): {
  OR: Array<Record<string, unknown>>;
} {
  return {
    OR: [
      { notificationEmailStatus: { in: ["FAILED", "UNKNOWN"] } },
      {
        notificationEmailStatus: "QUEUED",
        notificationEmailAttemptedAt: { lt: new Date(now.getTime() - LEAD_NOTIFICATION_QUEUED_STALE_MS) },
      },
      { webhookStatus: { in: ["FAILED", "UNKNOWN"] } },
    ],
  };
}

/** What each channel can and cannot tell the owner. Shown in the console. */
export const LEAD_NOTIFICATION_INSTRUMENTATION = [
  {
    channel: "OWNER_EMAIL",
    label: "Owner notification email",
    records: ["queued", "provider_accepted", "failed", "unknown"],
    notRecorded: ["delivered", "bounced", "opened"],
    note:
      "The email provider's answer to the send request is recorded. Delivery to a mailbox, bounces and opens are not reported back to the platform, so provider-accepted is the furthest state this channel can show.",
  },
  {
    channel: "AUTO_REPLY",
    label: "Automatic reply to the requester",
    records: ["provider_accepted", "failed", "unknown", "suppressed"],
    notRecorded: ["delivered", "bounced"],
    note: "Same transport and the same limit as the owner email.",
  },
  {
    channel: "WEBHOOK",
    label: "Lead webhook",
    records: ["provider_accepted", "failed", "suppressed"],
    notRecorded: ["delivered"],
    note:
      "One request, no retry. A 2xx answer from the receiving endpoint is recorded as accepted; what the receiver did with it is not known. Not configured means no endpoint is set.",
  },
  {
    channel: "DEMO_FOLLOW_UP",
    label: "Demo follow-up sequence",
    records: ["queued", "provider_accepted", "failed", "unknown"],
    notRecorded: ["delivered", "bounced"],
    note: "Each follow-up attempt has its own delivery record with the provider's answer.",
  },
  {
    channel: "LEGACY",
    label: "Leads recorded before 2026-12-06",
    records: [],
    notRecorded: ["queued", "provider_accepted", "delivered", "failed"],
    note:
      "Older leads kept only a 'sent' time that was written whatever the provider answered. Their notification outcome is unknown and is shown as unknown.",
  },
] as const;

export type LeadNotificationProblem = {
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

export type LeadNotificationProblemsResult = {
  items: LeadNotificationProblem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totals: { demoRequests: number; contactSales: number; demoFollowUps: number };
  instrumentation: typeof LEAD_NOTIFICATION_INSTRUMENTATION;
  timeZone: "UTC";
};


/**
 * The owner-facing failure view: every lead whose notification needs a look,
 * newest first, across both inboxes and the follow-up delivery records.
 * A top-K merge over three bounded reads, with real totals.
 */
export async function listLeadNotificationProblems(
  input: { page?: number; pageSize?: number },
  client: PrismaClient = defaultPrisma,
): Promise<LeadNotificationProblemsResult> {
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 25));
  const window = Math.min(2000, page * pageSize);
  const now = new Date();
  const attention = ownerNotificationAttentionWhere(now);
  const followUpWhere: Prisma.NotificationDeliveryWhereInput = {
    eventType: DEMO_FOLLOW_UP_EVENT_TYPE,
    // FAILED: refused for good. SKIPPED: no transport was configured — an
    // operator outage the owner should see. RETRY_SCHEDULED: refused "not
    // now", or no answer came back; a later attempt has its own row.
    status: { in: ["FAILED", "SKIPPED", "RETRY_SCHEDULED"] },
  };
  const leadSelect = {
    id: true,
    fullName: true,
    workEmail: true,
    createdAt: true,
    notificationEmailStatus: true,
    notificationEmailErrorCode: true,
    notificationEmailAttemptedAt: true,
    webhookStatus: true,
    webhookErrorCode: true,
  } as const;

  const [demo, contact, followUps, demoTotal, contactTotal, followUpTotal] = await Promise.all([
    client.demoRequest.findMany({
      where: attention as Prisma.DemoRequestWhereInput,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: window,
      select: leadSelect,
    }),
    client.contactSalesRequest.findMany({
      where: attention as Prisma.ContactSalesRequestWhereInput,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: window,
      select: leadSelect,
    }),
    client.notificationDelivery.findMany({
      where: followUpWhere,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: window,
      select: { id: true, recipient: true, status: true, errorCode: true, createdAt: true, metadata: true },
    }),
    client.demoRequest.count({ where: attention as Prisma.DemoRequestWhereInput }),
    client.contactSalesRequest.count({ where: attention as Prisma.ContactSalesRequestWhereInput }),
    client.notificationDelivery.count({ where: followUpWhere }),
  ]);

  const fromLead = (
    source: "DEMO_REQUEST" | "CONTACT_SALES",
    row: (typeof demo)[number],
  ): LeadNotificationProblem => {
    const emailProblem =
      row.notificationEmailStatus === "FAILED" ||
      row.notificationEmailStatus === "UNKNOWN" ||
      row.notificationEmailStatus === "QUEUED";
    const status = emailProblem ? row.notificationEmailStatus : row.webhookStatus;
    return {
      source,
      leadId: row.id,
      leadName: row.fullName,
      leadEmail: row.workEmail,
      channel: emailProblem ? "OWNER_EMAIL" : "WEBHOOK",
      state: status === "FAILED" ? "failed" : status === "QUEUED" ? "queued" : "unknown",
      errorCode: emailProblem ? row.notificationEmailErrorCode : row.webhookErrorCode,
      // The lead's own time: each source is read in this order, so the merged
      // order is the order of the reads.
      occurredAtUtc: row.createdAt.toISOString(),
      href:
        source === "DEMO_REQUEST"
          ? `/admin/demo-requests/${row.id}`
          : `/admin/contact-sales/${row.id}`,
    };
  };

  const merged: LeadNotificationProblem[] = [
    ...demo.map((r) => fromLead("DEMO_REQUEST", r)),
    ...contact.map((r) => fromLead("CONTACT_SALES", r)),
    ...followUps.map((d): LeadNotificationProblem => {
      const meta = (d.metadata ?? null) as { demoRequestId?: unknown } | null;
      const leadId = typeof meta?.demoRequestId === "string" ? meta.demoRequestId : null;
      return {
        source: "DEMO_FOLLOW_UP",
        leadId,
        leadName: null,
        leadEmail: d.recipient,
        channel: "DEMO_FOLLOW_UP",
        // Only the "no answer came back" code is unknown; the rest were refused.
        state: d.status === "RETRY_SCHEDULED" && d.errorCode === "provider_ack_unknown" ? "unknown" : "failed",
        errorCode: d.errorCode ?? null,
        occurredAtUtc: d.createdAt.toISOString(),
        href: leadId ? `/admin/demo-requests/${leadId}` : null,
      };
    }),
  ].sort((a, b) => b.occurredAtUtc.localeCompare(a.occurredAtUtc) || String(a.leadId).localeCompare(String(b.leadId)));

  const total = demoTotal + contactTotal + followUpTotal;
  return {
    items: merged.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    totals: { demoRequests: demoTotal, contactSales: contactTotal, demoFollowUps: followUpTotal },
    instrumentation: LEAD_NOTIFICATION_INSTRUMENTATION,
    timeZone: "UTC",
  };
}
