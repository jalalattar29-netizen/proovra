import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import {
  ACTIVE_USER_DEFINITION,
  interactiveSignInSessionWhere,
  legacySignInEventWhere,
  NON_ACTIVITY_EVENT_NOTES,
  QUALIFYING_ACTIVITY_EVENT_TYPES,
  readSessionInventoryStart,
} from "../identity/sign-in-activity.js";
import { REGISTRATION_CHANNELS, type RegistrationChannel } from "../identity/registration-channel.js";
import { registeredAccountWhere } from "./people-population.js";

/**
 * ACTIVE REGISTERED ACCOUNTS AND NEW REGISTRATIONS, FOR A PERIOD (OA-03, OA-43).
 *
 * WHAT WAS WRONG
 * ---------------------------------------------------------------------------
 * "Active users" on Traffic was every registered account that had EVER written
 * an analytics event — and registration itself writes one. So it was not
 * windowed (the same number at 24 hours, 7 days and 30 days), it counted an
 * account that signed up and never came back, and on a page whose header says
 * its figures are "for the selected window".
 *
 * THE DEFINITION (owner decision 2A)
 * ---------------------------------------------------------------------------
 * Distinct non-closed registered accounts with, inside the period,
 *   - a successful interactive sign-in (a session-inventory row; before the
 *     inventory began, a legacy `login_completed` event — PRA-A-19, see
 *     identity/sign-in-activity.ts), OR
 *   - a qualifying signed-in action (an analytics event of an allow-listed
 *     type carrying the account's id).
 * Registration alone, guest/anonymous traffic, background refreshes, polling,
 * health probes and platform/provider-written events do not count.
 *
 * COVERAGE
 * ---------------------------------------------------------------------------
 * Both sources have a first record. A period that starts before it is only
 * partly covered, and the figure for it is a floor, not a count. The first
 * record of each source is returned so the page can say so; nothing is
 * estimated for the time before it.
 */

export type ActivityWindow = { start: Date; end: Date };

export type AccountActivityFigures = {
  window: { startUtc: string; endUtc: string };
  /** Distinct non-closed registered accounts active in the window. */
  activeRegisteredAccounts: number;
  /** Of those, the ones with an interactive sign-in in the window. */
  signedInAccounts: number;
  /** Of those, the ones with a qualifying signed-in action in the window. */
  actedAccounts: number;
  /**
   * The same active accounts, by the record that shows it. An account can be
   * in several; the parts overlap and must not be added.
   */
  bySource: {
    /** Sessions and, before the inventory began, legacy sign-in events. */
    signIns: number;
    /** Of `signIns`, the accounts found only through a legacy sign-in event. */
    legacySignInsOnly: number;
    activityEvents: number;
    evidenceCaptured: number;
    reportsRequested: number;
  };
  /**
   * Accounts CREATED in the window (provider other than guest), by
   * `users.created_at`. Counts each account once, at its creation: a repeated
   * registration of the same address and a linked sign-in method create no
   * row. Includes accounts closed since — they were registered then.
   */
  newRegistrations: number;
  newRegistrationsByChannel: Record<RegistrationChannel, number>;
  definition: string;
  qualifyingEventTypes: ReadonlyArray<string>;
  exclusions: ReadonlyArray<string>;
  coverage: {
    /**
     * The first interactive sign-in on record, from either sign-in source.
     * Null when there is none.
     */
    signInRecordsStartAtUtc: string | null;
    /**
     * PRA-A-19 — the boundary between the two sign-in sources: the first
     * session-inventory row. Legacy `login_completed` events count only
     * before it; People "Last sign-in" uses the same boundary.
     */
    sessionInventoryStartAtUtc: string | null;
    /** The first signed-in activity event on record. Null when there is none. */
    activityEventsStartAtUtc: string | null;
    /**
     * When registration channel started being recorded: the first account
     * with a channel other than "unknown". Null when none has one yet.
     */
    registrationChannelStartAtUtc: string | null;
    /**
     * False when the window starts before the first record of either source:
     * the active figure is then a floor for the covered part of the window.
     */
    windowFullyCovered: boolean;
    /**
     * Every record source the figure is built from, with its first record.
     * A source with no record yet has `startAtUtc: null`.
     */
    sources: ReadonlyArray<{ source: ActivitySource; label: string; startAtUtc: string | null }>;
    /** What the records cannot see, in words the page shows as they are. */
    limitations: ReadonlyArray<string>;
  };
};

/**
 * The limits of the event model, stated rather than hidden. Sign-ins are
 * complete; signed-in ACTIONS are not, and the page says why.
 */
export const ACTIVITY_COVERAGE_LIMITATIONS = [
  "Sign-ins, evidence captured, reports requested and the actions the server records (cases, workspaces, search, AI review, billing, batch jobs) are recorded for every account and every client: web, native app and browser extension.",
  "Opening a screen is recorded only where the server sees it: the cases list, a case and a workspace are recorded for every client, but other pages are recorded only as page views, which only browsers that accepted analytics send. The native app and the browser extension send no page views, so an account whose only use in the period was browsing such screens on an earlier sign-in, without any of the actions above, can be missing from the active count.",
  "Sign-ins before the session inventory began are taken from the older sign-in event; from the inventory's first record on, only the inventory counts (the boundary is listed above).",
] as const;

/**
 * THE RECORD SOURCES OF "ACTIVE" (owner decision 2A: a successful interactive
 * sign-in OR a qualifying authenticated user action in the period).
 *
 * Analytics events alone under-counted: evidence creation writes no analytics
 * event, so someone who captured evidence on a session from last month was
 * not active. The durable records already hold that fact with its actor, so
 * they are read directly — no new event store and nothing added to a request:
 *
 *   EVIDENCE_CAPTURED  `evidence.created_by_user_id` + `created_at`, for
 *                      records the account itself brought in. Records that
 *                      arrived through an external intake link
 *                      (`SECURE_INTAKE_LINK`) were submitted by an outside
 *                      party and are not the member's action.
 *   REPORT_REQUESTED   `report_generation_requests.requested_by_user_id` +
 *                      `created_at_utc`, when a person asked. Rows a machine
 *                      asked for (`requested_by_machine_id`, e.g. the anchoring
 *                      worker) and rows with no requester are service activity.
 */
export type ActivitySource =
  | "SIGN_IN"
  | "LEGACY_SIGN_IN"
  | "ACTIVITY_EVENT"
  | "EVIDENCE_CAPTURED"
  | "REPORT_REQUESTED";

const SOURCE_LABEL: Record<ActivitySource, string> = {
  SIGN_IN: "Interactive sign-ins (session inventory)",
  LEGACY_SIGN_IN: "Older sign-in events, counted only before the session inventory began",
  ACTIVITY_EVENT: "Signed-in actions recorded by the server, and page views (page views need analytics consent)",
  EVIDENCE_CAPTURED: "Evidence captured by the account",
  REPORT_REQUESTED: "Reports requested by the account",
};

/** Evidence the account itself brought in (not an external intake submission). */
export const ownEvidenceWhere: Prisma.EvidenceWhereInput = {
  createdByUserId: { not: null },
  OR: [{ acquisitionMode: null }, { acquisitionMode: { not: "SECURE_INTAKE_LINK" } }],
};

/** A report generation a PERSON asked for (never a machine, never unattributed). */
export const personRequestedReportWhere: Prisma.ReportGenerationRequestWhereInput = {
  requestedByUserId: { not: null },
  requestedByMachineId: null,
};

async function registeredAmong(
  client: PrismaClient,
  ids: ReadonlyArray<string>,
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const out = new Set<string>();
  // Chunked so an id list never becomes one unbounded IN (...).
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await client.user.findMany({
      where: { AND: [{ id: { in: ids.slice(i, i + 5000) } }, registeredAccountWhere()] },
      select: { id: true },
    });
    for (const r of rows) out.add(r.id);
  }
  return out;
}

/**
 * The accounts behind each figure, for one window — the sets the counts are
 * the sizes of. Exported so a test can ask whether ITS account is in a set
 * instead of comparing platform-wide totals.
 */
export type ActiveAccountSets = {
  /** The session-inventory boundary the sign-in sources were split at. */
  inventoryStart: Date | null;
  bySession: Set<string>;
  byLegacySignIn: Set<string>;
  byEvent: Set<string>;
  byEvidence: Set<string>;
  byReport: Set<string>;
  signedIn: Set<string>;
  acted: Set<string>;
  active: Set<string>;
};

export async function readActiveAccountSets(
  window: ActivityWindow,
  client: PrismaClient = defaultPrisma,
): Promise<ActiveAccountSets> {
  const range = { gte: window.start, lt: window.end };
  // PRA-A-19 — the one boundary between the two sign-in sources.
  const inventoryStart = await readSessionInventoryStart(client);

  const [sessionUsers, legacySignInUsers, eventUsers, evidenceUsers, reportUsers] = await Promise.all([
    client.authenticatedSession.groupBy({
      by: ["userId"],
      where: { issuedAtUtc: range, ...interactiveSignInSessionWhere() },
    }),
    // Legacy sign-ins: only before the inventory began. For a period that
    // starts at or after the boundary this cannot match, so it is not read.
    inventoryStart && inventoryStart.getTime() <= window.start.getTime()
      ? Promise.resolve([] as Array<{ userId: string | null }>)
      : client.analyticsEvent.groupBy({
          by: ["userId"],
          where: { AND: [legacySignInEventWhere(inventoryStart), { createdAt: range }] },
        }),
    client.analyticsEvent.groupBy({
      by: ["userId"],
      where: {
        userId: { not: null },
        createdAt: range,
        eventType: { in: [...QUALIFYING_ACTIVITY_EVENT_TYPES] },
      },
    }),
    // Durable records of a qualifying action (see ActivitySource).
    client.evidence.groupBy({
      by: ["createdByUserId"],
      where: { ...ownEvidenceWhere, createdAt: range },
    }),
    client.reportGenerationRequest.groupBy({
      by: ["requestedByUserId"],
      where: { ...personRequestedReportWhere, createdAtUtc: range },
    }),
  ]);

  const idsOf = (rows: ReadonlyArray<Record<string, unknown>>, key: string) =>
    rows.map((r) => r[key]).filter((v): v is string => typeof v === "string" && v.length > 0);

  // Every source is narrowed to registered, non-closed accounts: a guest
  // identity, a closed account and an id that is no account at all drop out.
  const [bySession, byLegacySignIn, byEvent, byEvidence, byReport] = await Promise.all([
    registeredAmong(client, idsOf(sessionUsers, "userId")),
    registeredAmong(client, idsOf(legacySignInUsers, "userId")),
    registeredAmong(client, idsOf(eventUsers, "userId")),
    registeredAmong(client, idsOf(evidenceUsers, "createdByUserId")),
    registeredAmong(client, idsOf(reportUsers, "requestedByUserId")),
  ]);
  const signedIn = new Set<string>([...bySession, ...byLegacySignIn]);
  const acted = new Set<string>([...byEvent, ...byEvidence, ...byReport]);
  const active = new Set<string>([...signedIn, ...acted]);
  return { inventoryStart, bySession, byLegacySignIn, byEvent, byEvidence, byReport, signedIn, acted, active };
}

export async function readAccountActivity(
  window: ActivityWindow,
  client: PrismaClient = defaultPrisma,
): Promise<AccountActivityFigures> {
  const range = { gte: window.start, lt: window.end };

  const [sets, newByChannel, firstEvent, firstChannelled, firstEvidence, firstReportRequest] =
    await Promise.all([
      readActiveAccountSets(window, client),
      client.user.groupBy({
        by: ["registrationChannel"],
        where: { provider: { not: "GUEST" }, createdAt: range },
        _count: { _all: true },
      }),
      client.analyticsEvent.findFirst({
        where: { userId: { not: null }, eventType: { in: [...QUALIFYING_ACTIVITY_EVENT_TYPES] } },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
      client.user.findFirst({
        where: { registrationChannel: { not: "unknown" } },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
      client.evidence.findFirst({
        where: ownEvidenceWhere,
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
      client.reportGenerationRequest.findFirst({
        where: personRequestedReportWhere,
        orderBy: { createdAtUtc: "asc" },
        select: { createdAtUtc: true },
      }),
    ]);
  const { inventoryStart, bySession, byLegacySignIn, byEvent, byEvidence, byReport, signedIn, acted, active } = sets;
  const firstLegacySignIn = await client.analyticsEvent.findFirst({
    where: legacySignInEventWhere(inventoryStart),
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const legacyOnly = [...byLegacySignIn].filter((id) => !bySession.has(id)).length;

  const byChannel = Object.fromEntries(REGISTRATION_CHANNELS.map((c) => [c, 0])) as Record<
    RegistrationChannel,
    number
  >;
  let newRegistrations = 0;
  for (const row of newByChannel) {
    const n = row._count._all;
    newRegistrations += n;
    const key = (REGISTRATION_CHANNELS as readonly string[]).includes(row.registrationChannel)
      ? (row.registrationChannel as RegistrationChannel)
      : "unknown";
    byChannel[key] += n;
  }

  const legacyStart = firstLegacySignIn?.createdAt ?? null;
  // The first sign-in on record, from either source.
  const signInStart =
    legacyStart && (!inventoryStart || legacyStart.getTime() < inventoryStart.getTime())
      ? legacyStart
      : inventoryStart;
  const activityStart = firstEvent?.createdAt ?? null;
  const sources: Array<{ source: ActivitySource; label: string; startAtUtc: string | null }> = [
    { source: "SIGN_IN", label: SOURCE_LABEL.SIGN_IN, startAtUtc: inventoryStart?.toISOString() ?? null },
    {
      source: "LEGACY_SIGN_IN",
      label: SOURCE_LABEL.LEGACY_SIGN_IN,
      startAtUtc: legacyStart?.toISOString() ?? null,
    },
    { source: "ACTIVITY_EVENT", label: SOURCE_LABEL.ACTIVITY_EVENT, startAtUtc: activityStart?.toISOString() ?? null },
    {
      source: "EVIDENCE_CAPTURED",
      label: SOURCE_LABEL.EVIDENCE_CAPTURED,
      startAtUtc: firstEvidence?.createdAt.toISOString() ?? null,
    },
    {
      source: "REPORT_REQUESTED",
      label: SOURCE_LABEL.REPORT_REQUESTED,
      startAtUtc: firstReportRequest?.createdAtUtc.toISOString() ?? null,
    },
  ];
  // Covered when the two sources every account produces — sign-ins and
  // activity events — already had a record at the window's start. Evidence and
  // report requests begin when somebody first does them, which is not a gap.
  const starts = [signInStart, activityStart].filter((d): d is Date => d instanceof Date);
  const windowFullyCovered =
    starts.length === 2 && starts.every((d) => d.getTime() <= window.start.getTime());

  return {
    window: { startUtc: window.start.toISOString(), endUtc: window.end.toISOString() },
    activeRegisteredAccounts: active.size,
    signedInAccounts: signedIn.size,
    actedAccounts: acted.size,
    bySource: {
      signIns: signedIn.size,
      legacySignInsOnly: legacyOnly,
      activityEvents: byEvent.size,
      evidenceCaptured: byEvidence.size,
      reportsRequested: byReport.size,
    },
    newRegistrations,
    newRegistrationsByChannel: byChannel,
    definition: ACTIVE_USER_DEFINITION,
    qualifyingEventTypes: QUALIFYING_ACTIVITY_EVENT_TYPES,
    exclusions: NON_ACTIVITY_EVENT_NOTES,
    coverage: {
      signInRecordsStartAtUtc: signInStart?.toISOString() ?? null,
      sessionInventoryStartAtUtc: inventoryStart?.toISOString() ?? null,
      activityEventsStartAtUtc: activityStart?.toISOString() ?? null,
      registrationChannelStartAtUtc: firstChannelled?.createdAt.toISOString() ?? null,
      windowFullyCovered,
      sources,
      limitations: ACTIVITY_COVERAGE_LIMITATIONS,
    },
  };
}

/**
 * LAST ACTIVITY PER ACCOUNT — the same qualifying actions the active count
 * unions, newest first, for a set of accounts (OA-04).
 *
 * The People roster shows "Last activity" beside "Last sign-in". It read
 * activity events only, so an account the active count included because it
 * captured evidence showed no activity on its own row. This is the ONE reader
 * for both: the event allow-list and the two durable-record predicates above
 * are the ones `readAccountActivity` counts with, so the list and the count
 * cannot drift.
 *
 * A sign-in is NOT activity here; it stays its own figure. Three grouped reads
 * for the whole id set — never one per account.
 */
export async function readLastActivityByAccount(
  client: PrismaClient,
  userIds: ReadonlyArray<string>,
): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (userIds.length === 0) return out;
  const ids = [...userIds];
  const [events, evidence, reports] = await Promise.all([
    client.analyticsEvent.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, eventType: { in: [...QUALIFYING_ACTIVITY_EVENT_TYPES] } },
      _max: { createdAt: true },
    }),
    client.evidence.groupBy({
      by: ["createdByUserId"],
      where: { AND: [ownEvidenceWhere, { createdByUserId: { in: ids } }] },
      _max: { createdAt: true },
    }),
    client.reportGenerationRequest.groupBy({
      by: ["requestedByUserId"],
      where: { AND: [personRequestedReportWhere, { requestedByUserId: { in: ids } }] },
      _max: { createdAtUtc: true },
    }),
  ]);
  const note = (userId: string | null, at: Date | null) => {
    if (!userId || !at) return;
    const held = out.get(userId);
    if (!held || held.getTime() < at.getTime()) out.set(userId, at);
  };
  for (const e of events) note(e.userId, e._max.createdAt);
  for (const e of evidence) note(e.createdByUserId, e._max.createdAt);
  for (const r of reports) note(r.requestedByUserId, r._max.createdAtUtc);
  return out;
}
