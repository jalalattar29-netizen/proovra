/**
 * W5 (PRA-C-04, 2026-12-07) — THE CUSTOMER'S NOTICE OF SUPPORT ACCESS, DURABLE.
 *
 * A notice is information, never an approval: it tells the customer's owners
 * and administrators that support asked for access, or started it without them
 * as an emergency, and where to answer or revoke.
 *
 * Before this module the emergency notice was written AFTER the grant
 * committed and, when that write failed, nothing was kept: the operator was
 * told "could not be written" and the customer was never told. Now the notice
 * rows are written to the notification outbox (`NotificationDelivery`) INSIDE
 * the grant's own transaction, so a grant cannot exist without its queued
 * notices. After the commit they are dispatched inline; a delivery the provider
 * refuses stays RETRY_SCHEDULED and the existing retry sweeper
 * (`processDueNotificationRetries`) re-sends it until its budget is spent, when
 * it is FAILED on the row — durable either way, and reported to the operator as
 * what it is (sent, queued for retry, or failed), never as "the customer was
 * informed" when they were not.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { absoluteInternalUrl, internalNavPath } from "@proovra/shared";

import { dispatchEnqueuedEmailNotifications, enqueueEmailNotificationTx } from "../notifications/index.js";
import { getEmailWebBaseUrl } from "../notifications/templates.js";

export type SupportNoticeEvent = "SUPPORT_ACCESS_REQUESTED" | "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL";

export type QueuedSupportNotices = {
  /** Owners/administrators of the customer (the support actor excluded). */
  approvers: number;
  /** Outbox rows written for them and due to be sent. */
  deliveryIds: string[];
  /** Recipients recorded as SKIPPED because email notifications are switched off here. */
  switchedOff?: number;
};

/** The customer-side people who can decide a request (and are told about it). */
export async function customerSupportApprovers(
  client: Prisma.TransactionClient | PrismaClient,
  organizationId: string,
  kind: string,
): Promise<Array<{ userId: string }>> {
  const now = new Date();
  return client.organizationMembership.findMany({
    where: {
      organizationId,
      status: "ACTIVE",
      role: { in: kind === "SYSTEM" ? ["ORG_OWNER"] : ["ORG_OWNER", "ORG_ADMIN"] },
      OR: [{ validUntilUtc: null }, { validUntilUtc: { gt: now } }],
    },
    select: { userId: true },
  });
}

/** Write the notices into the caller's transaction. Throws with it. */
export async function enqueueSupportNoticesTx(
  tx: Prisma.TransactionClient,
  input: {
    eventType: SupportNoticeEvent;
    organizationId: string;
    organizationName: string;
    organizationKind: string;
    supportUserId: string;
  },
): Promise<QueuedSupportNotices> {
  const approvers = (await customerSupportApprovers(tx, input.organizationId, input.organizationKind)).filter(
    (a) => a.userId !== input.supportUserId,
  );
  if (approvers.length === 0) return { approvers: 0, deliveryIds: [] };
  const path =
    input.organizationKind === "SYSTEM"
      ? "/settings#security"
      : `/organizations/${input.organizationId}/admin/security`;
  const actionUrl = absoluteInternalUrl(getEmailWebBaseUrl(), internalNavPath(path));
  const deliveryIds: string[] = [];
  let switchedOff = 0;
  for (const { userId } of approvers) {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { email: true, displayName: true },
    });
    if (!user?.email) continue;
    const id = await enqueueEmailNotificationTx(tx, {
      eventType: input.eventType,
      teamId: null,
      recipientEmail: user.email,
      recipientName: user.displayName ?? null,
      recipientUserId: userId,
      initiatedByUserId: input.supportUserId,
      template: {
        kind: "MembershipLifecycle",
        data: { workspaceName: input.organizationName, roleLabel: null, actionUrl },
      },
    });
    // A null id for a recipient WITH an address is the feature switch: the
    // row is written as SKIPPED and nothing will be sent.
    if (id) deliveryIds.push(id);
    else switchedOff += 1;
  }
  return { approvers: approvers.length, deliveryIds, switchedOff };
}

export type SupportNoticeOutcome = {
  /** Owners/administrators of the customer who can decide. */
  approvers: number;
  /** Notices written to the notification outbox for them. */
  enqueued: number;
  /** True when the notices could not be written at all. */
  failed: boolean;
  /** Of the enqueued: accepted by the email provider on the first attempt. */
  sent?: number;
  /** Of the enqueued: not yet accepted; the retry sweeper owns them. */
  retrying?: number;
  /** Of the enqueued: refused for good (recorded on the delivery row). */
  undeliverable?: number;
  /** Recorded but not sent: email notifications are switched off on this deployment. */
  switchedOff?: number;
};

/** After the commit: send what the transaction queued, and say what happened. Never throws. */
export async function dispatchSupportNotices(
  queued: QueuedSupportNotices,
  client: PrismaClient,
): Promise<SupportNoticeOutcome> {
  const base = {
    approvers: queued.approvers,
    enqueued: queued.deliveryIds.length,
    failed: false,
    switchedOff: queued.switchedOff ?? 0,
  };
  if (queued.deliveryIds.length === 0) return { ...base, sent: 0, retrying: 0, undeliverable: 0 };
  await dispatchEnqueuedEmailNotifications(queued.deliveryIds, client);
  try {
    const rows = await client.notificationDelivery.findMany({
      where: { id: { in: queued.deliveryIds } },
      select: { status: true },
    });
    let sent = 0;
    let undeliverable = 0;
    for (const r of rows) {
      const s = String(r.status);
      if (s === "SENT" || s === "DELIVERED") sent += 1;
      else if (s === "FAILED" || s === "CANCELLED" || s === "SKIPPED") undeliverable += 1;
    }
    return { ...base, sent, retrying: queued.deliveryIds.length - sent - undeliverable, undeliverable };
  } catch {
    // The rows exist; only the read of their state failed.
    return { ...base, sent: 0, retrying: queued.deliveryIds.length, undeliverable: 0 };
  }
}
