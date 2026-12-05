/**
 * WHAT A LEAD'S NOTIFICATION STATE MEANS, IN WORDS (OA-14).
 *
 * The lead inboxes showed "Email sent" from a timestamp that was written
 * whatever the email provider answered. The API now keeps the answer itself;
 * this is the one place that turns it into what an operator reads, so the two
 * inboxes, their detail pages and the failure view cannot describe the same
 * state differently.
 *
 * "Delivered" is deliberately absent. No channel reports delivery to a
 * mailbox: the furthest state is "accepted by the email provider".
 */

export type LeadNotificationTone = "verified" | "pending" | "risk" | "neutral" | "info";

export type LeadNotificationView = {
  /** Short state for a badge. */
  label: string;
  tone: LeadNotificationTone;
  /** One sentence saying exactly what is and is not known. */
  detail: string;
  /** True when somebody should look: refused, unanswered, or never finished. */
  needsAttention: boolean;
};

/** A QUEUED attempt older than this never recorded its answer (mirrors the API). */
const QUEUED_STALE_MS = 5 * 60 * 1000;

const ERROR_WORDS: Record<string, string> = {
  not_configured: "no email transport is configured",
  invalid_recipient: "the provider rejected the recipient address",
  provider_unavailable: "the provider was unavailable",
  provider_timeout: "the provider did not answer in time",
  provider_ack_unknown: "the provider did not confirm",
  send_threw: "the send failed before the provider answered",
  no_outcome: "no answer was recorded",
  request_failed: "the endpoint could not be reached",
  spam_scored: "the lead was scored as spam",
  disabled: "this message is switched off",
};

function reason(errorCode: string | null | undefined): string {
  if (!errorCode) return "";
  const http = /^http_(\d{3})$/.exec(errorCode);
  if (http) return ` (the endpoint answered ${http[1]})`;
  return ` (${ERROR_WORDS[errorCode] ?? errorCode.replace(/_/g, " ")})`;
}

export type LeadChannel = "ownerEmail" | "autoReply" | "webhook";

const CHANNEL_NOUN: Record<LeadChannel, string> = {
  ownerEmail: "The notification to the team",
  autoReply: "The automatic reply to the requester",
  webhook: "The webhook",
};

export function describeLeadNotification(input: {
  channel: LeadChannel;
  status: string | null | undefined;
  errorCode?: string | null;
  /** The older "sent at" timestamp. Evidence of nothing on its own. */
  legacySentAt?: string | null;
  attemptedAt?: string | null;
  now?: number;
}): LeadNotificationView {
  const noun = CHANNEL_NOUN[input.channel];
  const now = input.now ?? Date.now();
  const provider = input.channel === "webhook" ? "the receiving endpoint" : "the email provider";
  switch (input.status) {
    case "PROVIDER_ACCEPTED":
      return {
        label: input.channel === "webhook" ? "Accepted by endpoint" : "Accepted by provider",
        tone: "verified",
        detail: `${noun} was accepted by ${provider}. That is not proof it was delivered or read.`,
        needsAttention: false,
      };
    case "FAILED":
      return {
        label: "Failed",
        tone: "risk",
        detail: `${noun} was not sent${reason(input.errorCode)}. The lead itself is saved.`,
        needsAttention: true,
      };
    case "UNKNOWN":
      return {
        label: "Unknown",
        tone: "pending",
        detail: `${noun} left the platform and no answer came back${reason(input.errorCode)}. It may or may not have been accepted.`,
        needsAttention: true,
      };
    case "SUPPRESSED":
      return {
        label: input.errorCode === "not_configured" ? "Not configured" : "Not sent",
        tone: "neutral",
        detail:
          input.errorCode === "not_configured"
            ? `${noun} has no destination configured, so nothing was sent.`
            : `${noun} was deliberately not sent${reason(input.errorCode)}.`,
        needsAttention: false,
      };
    case "QUEUED": {
      const at = input.attemptedAt ? new Date(input.attemptedAt).getTime() : NaN;
      const stale = Number.isFinite(at) && now - at > QUEUED_STALE_MS;
      return stale
        ? {
            label: "Queued, never finished",
            tone: "risk",
            detail: `${noun} was started and no answer was ever recorded. Treat it as not sent.`,
            needsAttention: true,
          }
        : {
            label: "Queued",
            tone: "info",
            detail: `${noun} is being sent now.`,
            needsAttention: false,
          };
    }
    default:
      return {
        label: "Unknown (older record)",
        tone: "neutral",
        detail: input.legacySentAt
          ? `${noun} has only an older “sent” time, which was recorded whatever the provider answered. Whether it was accepted is not known.`
          : `This lead was recorded before notification outcomes were kept. Whether ${noun.toLowerCase()} was sent is not known.`,
        needsAttention: false,
      };
  }
}

/** The fields a lead row or detail carries for its three channels. */
export type LeadNotificationFields = {
  emailSentAt?: string | null;
  autoReplySentAt?: string | null;
  webhookSentAt?: string | null;
  notificationEmailStatus?: string | null;
  notificationEmailErrorCode?: string | null;
  notificationEmailAttemptedAt?: string | null;
  autoReplyStatus?: string | null;
  autoReplyErrorCode?: string | null;
  webhookStatus?: string | null;
  webhookErrorCode?: string | null;
};

export function ownerNotificationOf(lead: LeadNotificationFields, now?: number): LeadNotificationView {
  return describeLeadNotification({
    channel: "ownerEmail",
    status: lead.notificationEmailStatus,
    errorCode: lead.notificationEmailErrorCode,
    legacySentAt: lead.emailSentAt,
    attemptedAt: lead.notificationEmailAttemptedAt,
    now,
  });
}

export function autoReplyOf(lead: LeadNotificationFields, now?: number): LeadNotificationView {
  return describeLeadNotification({
    channel: "autoReply",
    status: lead.autoReplyStatus,
    errorCode: lead.autoReplyErrorCode,
    legacySentAt: lead.autoReplySentAt,
    now,
  });
}

export function webhookOf(lead: LeadNotificationFields, now?: number): LeadNotificationView {
  return describeLeadNotification({
    channel: "webhook",
    status: lead.webhookStatus,
    errorCode: lead.webhookErrorCode,
    legacySentAt: lead.webhookSentAt,
    now,
  });
}
