import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import {
  ACTIVE_USER_DEFINITION,
  interactiveSignInSessionWhere,
  NON_ACTIVITY_EVENT_NOTES,
  QUALIFYING_ACTIVITY_EVENT_TYPES,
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
 *   - a successful interactive sign-in (a session-inventory row, see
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
    /** The first interactive sign-in on record. Null when there is none. */
    signInRecordsStartAtUtc: string | null;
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
    /** What the records cannot see, in words the page shows as they are. */
    limitations: ReadonlyArray<string>;
  };
};

/**
 * The limits of the event model, stated rather than hidden. Sign-ins are
 * complete; signed-in ACTIONS are not, and the page says why.
 */
export const ACTIVITY_COVERAGE_LIMITATIONS = [
  "Sign-ins are recorded for every account. Page views are recorded only in browsers that accepted analytics, so an account that stays signed in for the whole period without accepting analytics can be missing from the active count.",
  "Evidence creation writes no activity event; it is reported under Evidence, not counted here.",
] as const;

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

export async function readAccountActivity(
  window: ActivityWindow,
  client: PrismaClient = defaultPrisma,
): Promise<AccountActivityFigures> {
  const range = { gte: window.start, lt: window.end };

  const [
    sessionUsers,
    eventUsers,
    newByChannel,
    firstSession,
    firstEvent,
    firstChannelled,
  ] = await Promise.all([
    client.authenticatedSession.groupBy({
      by: ["userId"],
      where: { issuedAtUtc: range, ...interactiveSignInSessionWhere() },
    }),
    client.analyticsEvent.groupBy({
      by: ["userId"],
      where: {
        userId: { not: null },
        createdAt: range,
        eventType: { in: [...QUALIFYING_ACTIVITY_EVENT_TYPES] },
      },
    }),
    client.user.groupBy({
      by: ["registrationChannel"],
      where: { provider: { not: "GUEST" }, createdAt: range },
      _count: { _all: true },
    }),
    client.authenticatedSession.findFirst({
      where: interactiveSignInSessionWhere(),
      orderBy: { issuedAtUtc: "asc" },
      select: { issuedAtUtc: true },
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
  ]);

  const sessionIds = sessionUsers.map((r) => r.userId);
  const eventIds = eventUsers
    .map((r) => r.userId)
    .filter((v): v is string => typeof v === "string" && v.length > 0);

  const [signedIn, acted] = await Promise.all([
    registeredAmong(client, sessionIds),
    registeredAmong(client, eventIds),
  ]);
  const active = new Set<string>([...signedIn, ...acted]);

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

  const signInStart = firstSession?.issuedAtUtc ?? null;
  const activityStart = firstEvent?.createdAt ?? null;
  const starts = [signInStart, activityStart].filter((d): d is Date => d instanceof Date);
  // Covered when BOTH sources already had a record at the window's start.
  const windowFullyCovered =
    starts.length === 2 && starts.every((d) => d.getTime() <= window.start.getTime());

  return {
    window: { startUtc: window.start.toISOString(), endUtc: window.end.toISOString() },
    activeRegisteredAccounts: active.size,
    signedInAccounts: signedIn.size,
    actedAccounts: acted.size,
    newRegistrations,
    newRegistrationsByChannel: byChannel,
    definition: ACTIVE_USER_DEFINITION,
    qualifyingEventTypes: QUALIFYING_ACTIVITY_EVENT_TYPES,
    exclusions: NON_ACTIVITY_EVENT_NOTES,
    coverage: {
      signInRecordsStartAtUtc: signInStart?.toISOString() ?? null,
      activityEventsStartAtUtc: activityStart?.toISOString() ?? null,
      registrationChannelStartAtUtc: firstChannelled?.createdAt.toISOString() ?? null,
      windowFullyCovered,
      limitations: ACTIVITY_COVERAGE_LIMITATIONS,
    },
  };
}
