import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";

/**
 * PLATFORM ADMIN — account closure / data-export request queue (ADM-031, OA-06).
 *
 * WHAT WAS WRONG
 * ---------------------------------------------------------------------------
 * The queue read the NEWEST `limit` rows of each table, with no total and no
 * way to ask for more. A queue's job is the opposite: the request that has
 * waited longest is the one that matters, and it was exactly the one a
 * newest-first cap hid first. Nothing said how many requests existed either.
 *
 * WHAT THIS DOES
 * ---------------------------------------------------------------------------
 * One merged list across both request kinds, with a `view`:
 *
 *   outstanding  (default) requests still waiting on something — OLDEST FIRST
 *   finished     completed, ready, cancelled, expired — newest first
 *   all          everything — newest first
 *
 * with real totals and page-based pagination, so every request is reachable.
 *
 * READ-ONLY. Each request is driven by its own state machine (cooling-off
 * window, blocker preflight, cron execution); nothing here writes a status.
 */

export const LIFECYCLE_REQUEST_KINDS = ["CLOSURE", "DATA_EXPORT", "ALL"] as const;
export type LifecycleRequestKindFilter = (typeof LIFECYCLE_REQUEST_KINDS)[number];

export const LIFECYCLE_REQUEST_VIEWS = ["outstanding", "finished", "all"] as const;
export type LifecycleRequestView = (typeof LIFECYCLE_REQUEST_VIEWS)[number];

/**
 * Still waiting on the platform or blocked. FAILED is outstanding on purpose:
 * a closure or export that failed has not been fulfilled, and a person is
 * still waiting for it.
 */
/*
 * COOLING_OFF is the status EVERY ordinary closure request holds for its
 * seven-day cancellation window (account-closure.routes.ts: `billingPending ?
 * "SCHEDULED" : "COOLING_OFF"`). It was missing here, so a real request made
 * from Settings was classified as finished and never appeared in the
 * outstanding queue — found by driving the closure flow in a browser
 * (2026-12-05); the fixtures before that only used the other statuses.
 */
export const OUTSTANDING_CLOSURE_STATUSES = [
  "REQUESTED",
  "COOLING_OFF",
  "SCHEDULED",
  "BLOCKED",
  "PROCESSING",
  "FAILED",
] as const;
export const OUTSTANDING_EXPORT_STATUSES = ["REQUESTED", "PROCESSING", "FAILED"] as const;

/** The merged read is a top-K merge; this bounds K (page × pageSize). */
export const LIFECYCLE_MAX_WINDOW = 5000;

export type LifecycleRequestItem = {
  kind: "CLOSURE" | "DATA_EXPORT";
  id: string;
  userId: string;
  userEmail: string | null;
  status: string;
  outstanding: boolean;
  requestedAtUtc: string;
  startedAtUtc: string | null;
  completedAtUtc: string | null;
  failureCode: string | null;
  /** Closure only. */
  reason: string | null;
  coolingOffEndsAtUtc: string | null;
  cancelledAtUtc: string | null;
  blockers: string | null;
  /** Data export only. */
  expiresAtUtc: string | null;
  downloadCount: number | null;
};

export type LifecycleRequestsResult = {
  items: LifecycleRequestItem[];
  page: number;
  pageSize: number;
  /** Requests matching the kind, view and status — what the pager counts. */
  total: number;
  totalPages: number;
  kind: LifecycleRequestKindFilter;
  view: LifecycleRequestView;
  order: "oldest_first" | "newest_first";
  /** Platform totals, independent of the page and of the view. */
  totals: {
    outstanding: { closure: number; dataExport: number; total: number };
    all: { closure: number; dataExport: number; total: number };
  };
  /** When the longest-waiting outstanding request was made. Null when none. */
  oldestOutstandingRequestedAtUtc: string | null;
  timeZone: "UTC";
};

export class LifecycleWindowTooLargeError extends Error {
  constructor() {
    super("LIFECYCLE_WINDOW_TOO_LARGE");
    this.name = "LifecycleWindowTooLargeError";
  }
}

function statusWhere(
  view: LifecycleRequestView,
  outstanding: ReadonlyArray<string>,
  status: string | undefined,
): { status?: string | { in: string[] } | { notIn: string[] } } {
  if (status) {
    // An explicit status narrows inside the view; a status the view excludes
    // matches nothing rather than silently widening the view.
    const inOutstanding = outstanding.includes(status);
    if (view === "outstanding" && !inOutstanding) return { status: { in: [] } };
    if (view === "finished" && inOutstanding) return { status: { in: [] } };
    return { status };
  }
  if (view === "outstanding") return { status: { in: [...outstanding] } };
  if (view === "finished") return { status: { notIn: [...outstanding] } };
  return {};
}

export async function listLifecycleRequests(
  input: {
    kind?: LifecycleRequestKindFilter;
    view?: LifecycleRequestView;
    status?: string;
    page?: number;
    pageSize?: number;
  },
  client: PrismaClient = defaultPrisma,
): Promise<LifecycleRequestsResult> {
  const kind = input.kind ?? "ALL";
  const view = input.view ?? "outstanding";
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, input.pageSize ?? 50));
  const window = page * pageSize;
  if (window > LIFECYCLE_MAX_WINDOW) throw new LifecycleWindowTooLargeError();

  const wantClosure = kind === "ALL" || kind === "CLOSURE";
  const wantExport = kind === "ALL" || kind === "DATA_EXPORT";
  const order = view === "outstanding" ? ("oldest_first" as const) : ("newest_first" as const);
  const dir = order === "oldest_first" ? ("asc" as const) : ("desc" as const);

  const closureWhere = statusWhere(view, OUTSTANDING_CLOSURE_STATUSES, input.status);
  const exportWhere = statusWhere(view, OUTSTANDING_EXPORT_STATUSES, input.status);

  const [
    closures,
    exports,
    closureMatching,
    exportMatching,
    closureOutstanding,
    exportOutstanding,
    closureAll,
    exportAll,
    oldestClosure,
    oldestExport,
  ] = await Promise.all([
    wantClosure
      ? client.accountClosureRequest.findMany({
          where: closureWhere,
          // `id` breaks ties so a page boundary never repeats or skips a row.
          orderBy: [{ requestedAtUtc: dir }, { id: "asc" }],
          // The first `window` rows of each kind are enough to produce the
          // first `window` rows of the merged order.
          take: window,
          select: {
            id: true,
            userId: true,
            status: true,
            reason: true,
            requestedAtUtc: true,
            startedAtUtc: true,
            coolingOffEndsAtUtc: true,
            completedAtUtc: true,
            cancelledAtUtc: true,
            failureCode: true,
            blockersJson: true,
            user: { select: { email: true } },
          },
        })
      : Promise.resolve([]),
    wantExport
      ? client.accountDataExportRequest.findMany({
          where: exportWhere,
          orderBy: [{ requestedAtUtc: dir }, { id: "asc" }],
          take: window,
          // packageJson / packageSha256 DELIBERATELY omitted — the export
          // package is the user's own data and a queue view has no business
          // carrying it.
          select: {
            id: true,
            userId: true,
            status: true,
            requestedAtUtc: true,
            startedAtUtc: true,
            completedAtUtc: true,
            expiresAtUtc: true,
            failureCode: true,
            downloadCount: true,
            user: { select: { email: true } },
          },
        })
      : Promise.resolve([]),
    wantClosure ? client.accountClosureRequest.count({ where: closureWhere }) : Promise.resolve(0),
    wantExport ? client.accountDataExportRequest.count({ where: exportWhere }) : Promise.resolve(0),
    client.accountClosureRequest.count({ where: { status: { in: [...OUTSTANDING_CLOSURE_STATUSES] } } }),
    client.accountDataExportRequest.count({ where: { status: { in: [...OUTSTANDING_EXPORT_STATUSES] } } }),
    client.accountClosureRequest.count(),
    client.accountDataExportRequest.count(),
    client.accountClosureRequest.findFirst({
      where: { status: { in: [...OUTSTANDING_CLOSURE_STATUSES] } },
      orderBy: { requestedAtUtc: "asc" },
      select: { requestedAtUtc: true },
    }),
    client.accountDataExportRequest.findFirst({
      where: { status: { in: [...OUTSTANDING_EXPORT_STATUSES] } },
      orderBy: { requestedAtUtc: "asc" },
      select: { requestedAtUtc: true },
    }),
  ]);

  const merged: LifecycleRequestItem[] = [
    ...closures.map((c) => ({
      kind: "CLOSURE" as const,
      id: c.id,
      userId: c.userId,
      userEmail: c.user?.email ?? null,
      status: c.status,
      outstanding: (OUTSTANDING_CLOSURE_STATUSES as readonly string[]).includes(c.status),
      requestedAtUtc: c.requestedAtUtc.toISOString(),
      startedAtUtc: c.startedAtUtc?.toISOString() ?? null,
      completedAtUtc: c.completedAtUtc?.toISOString() ?? null,
      failureCode: c.failureCode ?? null,
      reason: c.reason ?? null,
      coolingOffEndsAtUtc: c.coolingOffEndsAtUtc?.toISOString() ?? null,
      cancelledAtUtc: c.cancelledAtUtc?.toISOString() ?? null,
      blockers: c.blockersJson ?? null,
      expiresAtUtc: null,
      downloadCount: null,
    })),
    ...exports.map((e) => ({
      kind: "DATA_EXPORT" as const,
      id: e.id,
      userId: e.userId,
      userEmail: e.user?.email ?? null,
      status: e.status,
      outstanding: (OUTSTANDING_EXPORT_STATUSES as readonly string[]).includes(e.status),
      requestedAtUtc: e.requestedAtUtc.toISOString(),
      startedAtUtc: e.startedAtUtc?.toISOString() ?? null,
      completedAtUtc: e.completedAtUtc?.toISOString() ?? null,
      failureCode: e.failureCode ?? null,
      reason: null,
      coolingOffEndsAtUtc: null,
      cancelledAtUtc: null,
      blockers: null,
      expiresAtUtc: e.expiresAtUtc?.toISOString() ?? null,
      downloadCount: e.downloadCount,
    })),
  ].sort((a, b) => {
    const byTime = a.requestedAtUtc.localeCompare(b.requestedAtUtc);
    if (byTime !== 0) return order === "oldest_first" ? byTime : -byTime;
    // Stable across kinds as well: same instant → by kind, then id.
    return a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind.localeCompare(b.kind);
  });

  const total = closureMatching + exportMatching;
  const oldestTimes = [oldestClosure?.requestedAtUtc, oldestExport?.requestedAtUtc].filter(
    (d): d is Date => d instanceof Date,
  );
  const oldest = oldestTimes.length
    ? new Date(Math.min(...oldestTimes.map((d) => d.getTime()))).toISOString()
    : null;

  return {
    items: merged.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    kind,
    view,
    order,
    totals: {
      outstanding: {
        closure: closureOutstanding,
        dataExport: exportOutstanding,
        total: closureOutstanding + exportOutstanding,
      },
      all: { closure: closureAll, dataExport: exportAll, total: closureAll + exportAll },
    },
    oldestOutstandingRequestedAtUtc: oldest,
    timeZone: "UTC",
  };
}
