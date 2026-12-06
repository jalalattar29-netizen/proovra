/**
 * PRA-A-09 — WHO WROTE A SECURITY EVENT, WHO IT IS ABOUT, AND WHICH PROCESS.
 *
 * Three facts that the security-event writer used to collapse into none: the
 * `userId` column was never written by the API (one worker writer stores a
 * digest RECIPIENT there), so the Global timeline labelled every row, including
 * the reviewer heartbeat written every five minutes, "Unknown legacy actor ·
 * Historical record".
 *
 *   ACTOR    who caused the row. Taken ONLY from trusted request state:
 *            - PERSON: the principal `requireAuth` verified for the request
 *              in progress (`currentRequestAttribution().sessionUserId`);
 *            - SYSTEM: a request admitted by a machine credential (cron secret,
 *              internal service token), code running outside any request (a
 *              timer, a queue consumer), or an event type that only a system
 *              process writes;
 *            - UNAUTHENTICATED_REQUEST: a request with no verified session (a
 *              failed password, a pending second factor, a public endpoint).
 *            Caller-supplied metadata (`details.actorUserId`, `details.userId`,
 *            `details.subjectUserId`) NEVER decides the actor.
 *   SUBJECT  the account the event is about. Declared by the caller
 *            (`subjectUserId`) or read from the conventional metadata keys. It
 *            is stored apart from the actor and never presented as one.
 *   PRODUCER for SYSTEM rows, the process that wrote it.
 *
 * Rows written before migration 20281207020000 have no attribution. They stay
 * "Unknown (not recorded)" — except event types that ONLY a system process
 * writes, which are system rows by construction, not by inference.
 */
import type { Prisma } from "@prisma/client";

import { currentRequestAttribution } from "../auth/request-session-context.js";

export const SECURITY_EVENT_ACTOR_KINDS = ["PERSON", "UNAUTHENTICATED_REQUEST", "SYSTEM"] as const;
export type SecurityEventActorKind = (typeof SECURITY_EVENT_ACTOR_KINDS)[number];

/**
 * Event types written only by a machine: a sweep, a heartbeat, a worker job.
 * Value = the producer name shown to the operator. Each writer was read:
 *   reviewer_reconcile_run       POST /v1/reviewer-ops/reconcile (cron secret)
 *                                and the per-team reconcile pass it drives
 *   reviewer_workload_computed   the workload snapshot inside that reconcile
 *   reconciliation_triggered     upload reconciliation + retention sweeper
 *   stale_session_swept          the stale-session reconcile sweep
 *   mfa_challenge_gc_completed   worker mfa-challenge-gc
 *   mfa_recovery_digest_sent     worker mfa-recovery-digest
 *   mfa_recovery_digest_failed   worker mfa-recovery-digest
 *   evidence_integrity_rejected  worker integrity rejection
 */
export const SYSTEM_PRODUCER_EVENT_TYPES: Readonly<Record<string, string>> = {
  reviewer_reconcile_run: "Reviewer reconcile sweep",
  reviewer_workload_computed: "Reviewer workload computation",
  reconciliation_triggered: "Reconciliation sweep",
  stale_session_swept: "Stale-session sweep",
  mfa_challenge_gc_completed: "Second-factor challenge cleanup",
  mfa_recovery_digest_sent: "Second-factor recovery digest",
  mfa_recovery_digest_failed: "Second-factor recovery digest",
  evidence_integrity_rejected: "Evidence integrity check",
};

export const SYSTEM_PRODUCER_EVENT_TYPE_LIST: readonly string[] = Object.keys(SYSTEM_PRODUCER_EVENT_TYPES);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrNull(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

export type SecurityEventAttribution = {
  actorKind: SecurityEventActorKind;
  actorUserId: string | null;
  subjectUserId: string | null;
  producer: string | null;
};

/**
 * The attribution for a row being written now. Pure apart from reading the
 * request scope; never throws.
 */
export function resolveSecurityEventAttribution(input: {
  eventType: string;
  /** A caller that IS a system process may say so and name itself. */
  producer?: string | null;
  /** The account the event is about, when the caller knows it. */
  subjectUserId?: string | null;
  details?: unknown;
}): SecurityEventAttribution {
  const details =
    input.details && typeof input.details === "object" && !Array.isArray(input.details)
      ? (input.details as Record<string, unknown>)
      : {};
  // The subject: declared, or the conventional metadata keys. Metadata may
  // NAME a subject; it can never make anyone an actor.
  const subjectUserId =
    uuidOrNull(input.subjectUserId) ??
    uuidOrNull(details.subjectUserId) ??
    uuidOrNull(details.targetUserId) ??
    uuidOrNull(details.userId) ??
    null;

  const typeProducer = SYSTEM_PRODUCER_EVENT_TYPES[input.eventType] ?? null;
  const declaredProducer =
    typeof input.producer === "string" && input.producer.trim() ? input.producer.trim().slice(0, 64) : null;
  if (declaredProducer || typeProducer) {
    return { actorKind: "SYSTEM", actorUserId: null, subjectUserId, producer: declaredProducer ?? typeProducer };
  }

  let scope: ReturnType<typeof currentRequestAttribution>;
  try {
    scope = currentRequestAttribution();
  } catch {
    scope = { inRequest: false, sessionUserId: null, machineCaller: null };
  }
  if (scope.sessionUserId) {
    return { actorKind: "PERSON", actorUserId: scope.sessionUserId, subjectUserId, producer: null };
  }
  if (scope.machineCaller) {
    return { actorKind: "SYSTEM", actorUserId: null, subjectUserId, producer: scope.machineCaller };
  }
  if (scope.inRequest) {
    return { actorKind: "UNAUTHENTICATED_REQUEST", actorUserId: null, subjectUserId, producer: null };
  }
  return { actorKind: "SYSTEM", actorUserId: null, subjectUserId, producer: "Background process" };
}

/**
 * Rows a reader counts as SYSTEM: recorded so, or (rows from before the
 * attribution was recorded) of a type only a system process writes.
 */
export function systemSecurityEventWhere(): Prisma.SecurityEventWhereInput {
  return {
    OR: [
      { actorKind: "SYSTEM" },
      { actorKind: null, eventType: { in: [...SYSTEM_PRODUCER_EVENT_TYPE_LIST] } },
    ],
  };
}

/**
 * The complement, written positively so SQL's NULL logic cannot drop an
 * unattributed row (`NOT (actorKind = 'SYSTEM' ...)` is NULL, not true, for
 * a NULL actorKind).
 */
export function nonSystemSecurityEventWhere(): Prisma.SecurityEventWhereInput {
  return {
    OR: [
      { actorKind: { in: ["PERSON", "UNAUTHENTICATED_REQUEST"] } },
      { actorKind: null, eventType: { notIn: [...SYSTEM_PRODUCER_EVENT_TYPE_LIST] } },
    ],
  };
}

/** The reader's vocabulary (apps/web/lib/audit/auditPresentation.ts). */
export type PresentedSecurityEventActor = {
  actorType: "HUMAN" | "SYSTEM" | "UNAUTHENTICATED_REQUEST" | "UNKNOWN_NOT_RECORDED";
  /** Shown as the actor's name. Null for a person whose address is not resolved. */
  actorDisplay: string | null;
  /** Only a verified requester; never a subject. */
  actorUserId: string | null;
  isSystem: boolean;
};

export function presentSecurityEventActor(row: {
  eventType: string;
  actorKind: string | null;
  actorUserId: string | null;
  producer: string | null;
}): PresentedSecurityEventActor {
  if (row.actorKind === "PERSON" && row.actorUserId) {
    return { actorType: "HUMAN", actorDisplay: null, actorUserId: row.actorUserId, isSystem: false };
  }
  if (row.actorKind === "SYSTEM") {
    return {
      actorType: "SYSTEM",
      actorDisplay: `System (${row.producer ?? SYSTEM_PRODUCER_EVENT_TYPES[row.eventType] ?? "process not named"})`,
      actorUserId: null,
      isSystem: true,
    };
  }
  if (row.actorKind === "UNAUTHENTICATED_REQUEST") {
    return { actorType: "UNAUTHENTICATED_REQUEST", actorDisplay: null, actorUserId: null, isSystem: false };
  }
  // Not recorded. A type only a system process writes is a system row by
  // construction; anything else stays unknown.
  const typeProducer = SYSTEM_PRODUCER_EVENT_TYPES[row.eventType];
  if (typeProducer) {
    return { actorType: "SYSTEM", actorDisplay: `System (${typeProducer})`, actorUserId: null, isSystem: true };
  }
  return { actorType: "UNKNOWN_NOT_RECORDED", actorDisplay: null, actorUserId: null, isSystem: false };
}

/**
 * The four columns for a writer that inserts a security event directly (inside
 * its own transaction) instead of through `emitSecurityEvent`.
 */
export function securityEventAttributionColumns(input: {
  eventType: string;
  subjectUserId?: string | null;
  producer?: string | null;
}): SecurityEventAttribution {
  return resolveSecurityEventAttribution(input);
}
