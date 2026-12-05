/**
 * Phase P2.3 — Queue inventory + failed-job listing + worker health.
 *
 * Reads BullMQ queues by name (lazy + memoised) and projects an
 * operator-safe snapshot. NEVER returns raw Redis errors / payloads.
 * NEVER calls IORedis.eval / KEYS / similar raw commands; everything
 * goes through the BullMQ Queue API.
 *
 * Hard rules:
 *   * Returned data is bounded. Listings cap at 50 jobs; we do not
 *     paginate beyond that — operators with thousands of failed
 *     jobs should triage via the audit center.
 *   * Stack traces are sanitised through `sanitiseStack()` —
 *     bounded to 800 chars, with absolute file paths stripped to
 *     basename + line:col.
 *   * The Redis connection is lazily created and shared across
 *     all queue handles to avoid hitting Redis's per-client cap.
 *   * Queue handles are READ-ONLY: we never call `queue.add()` from
 *     this module. Mutations (retry, replay, cancel) live in
 *     `queue-replay-action.service.ts`.
 */

import { Queue, type QueueOptions } from "bullmq";
import IORedis from "ioredis";

import {
  classifyQueue,
  classifyQueueFleet,
  deadLetterNeedsAttention,
  isDeadLetterQueue,
  type DeadLetterSummary,
  type QueueClassification,
  type QueueFleetClassification,
} from "@proovra/shared";
import { readDeadLetterSummary, type DeadLetterQueueLike } from "@proovra/shared-runtime/ops";

import { prisma } from "../../db.js";
import { KNOWN_QUEUE_NAMES } from "./queue-replay-safety.service.js";
import { getWorkerFleetLiveness } from "./worker-liveness.service.js";

// ---------------------------------------------------------------------------
// Shared connection + queue handle cache
// ---------------------------------------------------------------------------

let _connection: IORedis | null = null;

function getConnection(): IORedis {
  if (_connection) return _connection;
  const url = (process.env.REDIS_URL ?? "").trim();
  if (!url) {
    throw new Error("REDIS_URL is not set");
  }
  _connection = new IORedis(url, {
    maxRetriesPerRequest: null,
    // The inventory service is read-mostly; we accept lazyConnect
    // so a Redis outage does not crash the api at construction
    // time. The first `getJobCounts()` call surfaces the error.
    enableOfflineQueue: false,
    lazyConnect: false,
    // PHASE 12 POINT 8 — bound the SOCKET attempt too. `maxRetriesPerRequest:
    // null` is what BullMQ wants, and it is kept, but it means a command is
    // retried indefinitely; without a connect timeout each retry also waits on
    // the OS default. The per-call deadline in `withDeadline` is the guarantee;
    // this stops the client accumulating long-lived connect attempts behind it.
    connectTimeout: 2000,
  });
  // An unreachable Redis emits `error` on every retry. Without a listener those
  // are unhandled 'error' events on an EventEmitter, which crash the process.
  // The inventory's job is to PROJECT unavailability, not to be killed by it.
  _connection.on("error", () => {
    /* projected as `outage` by the inventory; never rethrown */
  });
  return _connection;
}

/**
 * PHASE 12 — POINT 8: every Redis await in this module is bounded.
 *
 * The module's contract says it is best-effort and projects `outage` when a
 * queue cannot be read. That projection was UNREACHABLE. `getConnection()`
 * builds the client with `maxRetriesPerRequest: null`, so a command issued
 * against an unreachable Redis is retried forever rather than rejected — and a
 * promise that never settles is not caught by `catch`. Measured: with
 * `REDIS_URL` pointing at a closed loopback port, `getQueueInventory()` was
 * still pending after six seconds with two live sockets retrying.
 *
 * That is a production hang, not only a test problem: `GET /v1/graph/diagnostics`
 * awaits this helper, and its own `try/catch` is equally powerless. With Redis
 * down the request would hang until something upstream gave up.
 *
 * A deadline turns "never settles" into the rejection the existing failure
 * projection already knows how to render. It does not swallow anything — a
 * timed-out queue is reported as `outage`, which is honest, rather than as
 * healthy-with-zero-counts.
 */
const QUEUE_PROBE_TIMEOUT_MS = Number(process.env.QUEUE_PROBE_TIMEOUT_MS ?? 2000);

/**
 * A per-probe deadline alone is NOT a bound on this function. The inventory
 * walks every queue SEQUENTIALLY — fifteen when this was measured (twelve since
 * ET-Q-07 retired five producerless ones, 2026-09-30) — so fifteen timeouts is
 * thirty seconds — measured, not assumed: with the per-probe deadline in place and Redis
 * unreachable, `getQueueInventory()` was still pending after six.
 *
 * So the whole call carries a budget. When it is spent, the remaining queues
 * are projected without being probed. They are reported `unknown` rather than
 * `outage`: "we ran out of time" and "Redis refused us" are different facts,
 * and neither is ever reported as healthy.
 */
const QUEUE_INVENTORY_BUDGET_MS = Number(process.env.QUEUE_INVENTORY_BUDGET_MS ?? 3000);

class QueueProbeTimeout extends Error {
  constructor(operation: string) {
    super(`queue probe "${operation}" exceeded ${QUEUE_PROBE_TIMEOUT_MS}ms`);
    this.name = "QueueProbeTimeout";
  }
}

function withDeadline<T>(operation: string, work: Promise<T>, budgetMs?: number): Promise<T> {
  const ms = Math.max(1, Math.min(QUEUE_PROBE_TIMEOUT_MS, budgetMs ?? QUEUE_PROBE_TIMEOUT_MS));
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new QueueProbeTimeout(operation)), ms);
      // The API process must not be held open by a probe timer.
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  }) as Promise<T>;
}

const _queues = new Map<string, Queue>();

/**
 * Resolve a BullMQ `Queue` handle by name. Refuses unknown names.
 */
export function getQueueHandle(name: string): Queue | null {
  if (!KNOWN_QUEUE_NAMES.includes(name)) return null;
  const existing = _queues.get(name);
  if (existing) return existing;
  const opts: QueueOptions = {
    // BullMQ accepts the IORedis instance directly as connection.
    connection: getConnection() as unknown as QueueOptions["connection"],
  };
  const q = new Queue(name, opts);
  _queues.set(name, q);
  return q;
}

// ---------------------------------------------------------------------------
// Inventory projection
// ---------------------------------------------------------------------------

export type QueueHealthStatus =
  | "healthy"
  | "degraded"
  | "outage"
  | "unconfigured"
  | "disabled"
  | "unknown";

export type QueueInventoryItem = {
  queueName: string;
  /** Operator-readable label. */
  label: string;
  counts: {
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
    completed: number;
  };
  /** Number of currently-stalled jobs (jobs whose worker lost the lock). */
  stalledCount: number;
  /** Operator-safe health classification. */
  health: QueueHealthStatus;
  /** Oldest waiting job age (ms). null when no waiting jobs. */
  oldestWaitingAgeMs: number | null;
  /** When health is "disabled" or "unconfigured", an operator-readable
   *  reason. null otherwise. */
  disabledReason: string | null;
  /** WORK queue, or a dead-letter SINK whose counts are retained history. */
  role?: "WORK" | "DEAD_LETTER";
  /**
   * OA-45 — did the queue backend answer THIS probe? `false` = it did not;
   * `null` = the probe was not made. In both cases `counts` are placeholders,
   * not measurements: read them through `classification`, which carries null.
   */
  reachable?: boolean | null;
  /** Failure time of the oldest / newest failed job the queue still retains. */
  failedOldestAtUtc?: string | null;
  failedNewestAtUtc?: string | null;
  /**
   * OA-45 — THE classification, from the shared rule. System health,
   * Observability, Queues and Alerts all render this and nothing else, so the
   * four cannot disagree. `health` above is derived from it.
   */
  classification?: QueueClassification;
  /** A sink's entries by the state of the condition each records (2026-10-13). */
  deadLetter?: DeadLetterSummary | null;
};

// ---------------------------------------------------------------------------
// Bounded reason copy for queues whose processor is not wired in this
// build. The dead-processor list is small + fixed — keep it explicit so
// adding a new queue here is a deliberate review step.
// ---------------------------------------------------------------------------

// PHASE 12 POINT 5 — this map is EMPTY, and that is the outcome, not an
// oversight. Its only two entries were `mi-ocr` and `mi-transcript`, queues
// whose processors logged "not_configured_completed" and returned success.
// Those queues no longer exist: OCR and transcript extraction run on the
// media-intelligence queue (extract_ocr_azure / extract_transcript_deepgram)
// against a durable run row, which is where they always actually ran.
//
// A queue that needs an entry here is a queue with no live processor — which
// Point 5 does not permit. Keep the map so adding one stays a deliberate
// review step, and keep it empty.
const DISABLED_QUEUES: Record<string, string> = {};

/** Read-only view for the honesty contract test. Not a runtime seam. */
export const DISABLED_QUEUES_FOR_TESTS: Readonly<Record<string, string>> =
  DISABLED_QUEUES;

const QUEUE_LABELS: Record<string, string> = {
  report: "Report PDFs",
  "report-dlq": "Report DLQ",
  "evidence-purge": "Evidence purge",
  "ots-upgrade": "OpenTimestamps upgrade",
  "search-indexing": "Search indexing",
  "media-intelligence": "Media intelligence",
  "media-intelligence-dlq": "Media intelligence DLQ",
  "mi-derived-assets": "MI · derived assets",
  "graph-reconcile": "Graph reconcile",
  "graph-search-projection": "Graph · search projection",
  // ET-Q-07 (2026-09-30) — five labels were removed with their producerless
  // queues: "MI · EXIF", "MI · search index", "Graph · domain sync",
  // "Graph · timeline sync" and "Org health refresh". Each rendered a row in
  // the Operations inventory that read `healthy`, zero waiting, zero failed —
  // true, and meaningless, because nothing ever enqueued onto them.
};

/**
 * OA-45 — ONE CLASSIFICATION, FOUR SEPARATE FACTS.
 *
 * This used to end with `if (counts.failed > 0) return "degraded"`. BullMQ keeps
 * a failed job until somebody removes it, so a queue whose last failure was in
 * August read "degraded" in December with no age beside it, while System health
 * — asking a different question of a different table — read "healthy". Both
 * were faithful to their own definition and neither said which one it used.
 *
 * The shared rule (`classifyQueue`) keeps the facts apart: reachability,
 * processing now, backlog, and retained failures with their oldest and newest
 * failure time. Only a CURRENT problem degrades a queue.
 */
function classifyItem(
  item: {
    counts: QueueInventoryItem["counts"];
    stalledCount: number;
    oldestWaitingAgeMs: number | null;
    deadLetter?: DeadLetterSummary | null;
    failedOldestAtUtc: string | null;
    failedNewestAtUtc: string | null;
  },
  nowMs: number,
): QueueClassification {
  // A SINK (2026-10-13): its retained entries never age into "waiting too
  // long" — nothing processes them. It needs an operator only while an entry's
  // condition is unresolved (an unclassifiable sink is reported not measured).
  if (item.deadLetter !== undefined) {
    if (item.deadLetter === null) {
      return {
        state: "not_measured",
        reachability: "reachable",
        processing: "unknown",
        backlog: null,
        retainedFailures: null,
        summary: "Reachable; its dead-letter entries could not be classified, so whether any needs attention is not known.",
      };
    }
    const unresolved = item.deadLetter.unresolvedNew + item.deadLetter.unresolvedOlder;
    return {
      state: deadLetterNeedsAttention(item.deadLetter) ? "degraded" : "healthy",
      reachability: "reachable",
      processing: "normal",
      // A sink is history, never backlog: nothing processes it.
      backlog: 0,
      retainedFailures: null,
      summary:
        unresolved > 0
          ? `Reachable; ${unresolved} dead-letter ${unresolved === 1 ? "entry records a condition" : "entries record conditions"} not yet acknowledged or resolved; ${item.deadLetter.retained} retained in total.`
          : `Reachable; ${item.deadLetter.retained} retained dead-letter ${item.deadLetter.retained === 1 ? "entry" : "entries"}, none awaiting attention.`,
    };
  }
  return classifyQueue(
    {
      reachable: true,
      waiting: item.counts.waiting,
      active: item.counts.active,
      delayed: item.counts.delayed,
      stalled: item.stalledCount,
      failed: item.counts.failed,
      oldestWaitingAgeSeconds:
        item.oldestWaitingAgeMs === null ? null : Math.round(item.oldestWaitingAgeMs / 1000),
      oldestFailureAtUtc: item.failedOldestAtUtc,
      newestFailureAtUtc: item.failedNewestAtUtc,
    },
    nowMs,
  );
}

/** The legacy `health` word, derived from the classification — never separately. */
function classifyHealth(item: { classification: QueueClassification }): QueueHealthStatus {
  switch (item.classification.state) {
    case "healthy":
      return "healthy";
    case "degraded":
      return "degraded";
    case "failed":
      return "outage";
    default:
      return "unknown";
  }
}

const NOT_PROBED: QueueClassification = classifyQueue(
  { reachable: null, waiting: 0, active: 0, delayed: 0, stalled: 0, failed: 0, oldestWaitingAgeSeconds: null, oldestFailureAtUtc: null, newestFailureAtUtc: null },
  0,
);
const UNREACHABLE: QueueClassification = classifyQueue(
  { reachable: false, waiting: 0, active: 0, delayed: 0, stalled: 0, failed: 0, oldestWaitingAgeSeconds: null, oldestFailureAtUtc: null, newestFailureAtUtc: null },
  0,
);

/**
 * The classification of any inventory row, including one built by an older
 * caller or a test double that carries only `health`. A row without failure
 * times is classified with their age unknown — never assumed old.
 */
export function queueClassificationOf(
  item: QueueInventoryItem,
  nowMs: number = Date.now(),
): QueueClassification {
  if (item.classification) return item.classification;
  if (item.health === "outage") return UNREACHABLE;
  if (item.health === "unknown" || item.health === "disabled" || item.health === "unconfigured") {
    return NOT_PROBED;
  }
  return classifyItem(
    {
      counts: item.counts,
      stalledCount: item.stalledCount,
      oldestWaitingAgeMs: item.oldestWaitingAgeMs,
      ...(item.role === "DEAD_LETTER" || item.deadLetter !== undefined
        ? { deadLetter: item.deadLetter ?? null }
        : {}),
      failedOldestAtUtc: item.failedOldestAtUtc ?? null,
      failedNewestAtUtc: item.failedNewestAtUtc ?? null,
    },
    nowMs,
  );
}

/** The `finishedOn` of the job at one end of the failed set, bounded. */
async function failedJobTimeAt(
  q: Queue,
  name: string,
  end: "oldest" | "newest",
  budgetMs: number,
): Promise<string | null> {
  try {
    // The failed set is ordered by failure time: ascending = oldest first.
    const jobs = await withDeadline(
      `${name}.failed.${end}`,
      q.getJobs(["failed"], 0, 0, end === "oldest"),
      Math.max(1, budgetMs),
    );
    const at = jobs[0]?.finishedOn;
    return typeof at === "number" && Number.isFinite(at) ? new Date(at).toISOString() : null;
  } catch {
    // Unreadable: the age is unknown, which the classification reports as such.
    return null;
  }
}

export type QueueMeasurement = {
  /** When THIS set of rows was actually probed — not when it was returned. */
  measuredAtUtc: string;
  /**
   * True when the rows were not probed for this call: the backend was found
   * unreachable moments ago and is not hammered again until the hold expires.
   */
  heldFromEarlierProbe: boolean;
  queues: ReadonlyArray<QueueInventoryItem>;
  /** The platform-level verdict, from the same per-queue classifications. */
  fleet: QueueFleetClassification;
  /**
   * The last measurement in which EVERY queue answered, when the current one
   * is not such a measurement. Old values, explicitly dated: a console may show
   * them as "last known at <time>", never as the current state.
   */
  lastKnown: {
    measuredAtUtc: string;
    queues: ReadonlyArray<QueueInventoryItem>;
    fleet: QueueFleetClassification;
  } | null;
};

/**
 * OA-12 — NO REPEATED WORK DURING AN OUTAGE.
 *
 * One page load of Overview used to walk the whole inventory about nine times
 * (alerts → inventory + worker health → inventory; evidence health → inventory;
 * the snapshot → all of those again), sequentially. With Redis answering that
 * is wasteful; with Redis hung each walk spends its full three-second budget,
 * so the page waited for the sum.
 *
 *   * Concurrent callers share ONE probe (single flight).
 *   * A completed measurement is reused for `QUEUE_MEASUREMENT_REUSE_MS`, so
 *     the aggregates of one request read one measurement. Callers that must
 *     see a change they just made (the Queues page after a retry) pass
 *     `fresh: true`.
 *   * When the backend did not answer, that result is HELD for
 *     `QUEUE_OUTAGE_HOLD_MS`: the next caller is told "unreachable as of
 *     <time>" at once instead of spending another budget finding out again.
 *     `fresh: true` does not override the hold — a refresh button must not
 *     be able to queue probes against a dead backend.
 */
const QUEUE_MEASUREMENT_REUSE_MS = Number(process.env.QUEUE_MEASUREMENT_REUSE_MS ?? 1500);
const QUEUE_OUTAGE_HOLD_MS = Number(process.env.QUEUE_OUTAGE_HOLD_MS ?? 10_000);

let _inFlight: Promise<QueueMeasurement> | null = null;
let _last: { atMs: number; value: QueueMeasurement } | null = null;
let _lastGood: QueueMeasurement["lastKnown"] = null;

/** Test seam. Never called by production code. */
export function __resetQueueMeasurementForTests(): void {
  _inFlight = null;
  _last = null;
  _lastGood = null;
}

export async function getQueueMeasurement(options?: {
  fresh?: boolean;
}): Promise<QueueMeasurement> {
  const now = Date.now();
  if (_last) {
    const age = now - _last.atMs;
    const backendDown = _last.value.fleet.reachable === 0 && _last.value.fleet.queueCount > 0;
    if (backendDown && age < QUEUE_OUTAGE_HOLD_MS) {
      return { ..._last.value, heldFromEarlierProbe: true };
    }
    if (!options?.fresh && age < QUEUE_MEASUREMENT_REUSE_MS) return _last.value;
  }
  if (_inFlight) return _inFlight;
  _inFlight = (async () => {
    try {
      const startedMs = Date.now();
      const queues = await probeQueueInventory();
      const fleet = classifyQueueFleet(queues.map((q) => queueClassificationOf(q, startedMs)));
      const measuredAtUtc = new Date(startedMs).toISOString();
      const complete = fleet.queueCount > 0 && fleet.reachable === fleet.queueCount;
      if (complete) _lastGood = { measuredAtUtc, queues, fleet };
      const value: QueueMeasurement = {
        measuredAtUtc,
        heldFromEarlierProbe: false,
        queues,
        fleet,
        lastKnown: complete ? null : _lastGood,
      };
      _last = { atMs: Date.now(), value };
      return value;
    } finally {
      _inFlight = null;
    }
  })();
  return _inFlight;
}

/**
 * The inventory rows of the current measurement. Kept for its many callers;
 * it is `getQueueMeasurement().queues` and nothing else.
 */
export async function getQueueInventory(options?: {
  fresh?: boolean;
}): Promise<ReadonlyArray<QueueInventoryItem>> {
  return (await getQueueMeasurement(options)).queues;
}

async function probeQueueInventory(): Promise<ReadonlyArray<QueueInventoryItem>> {
  const out: QueueInventoryItem[] = [];
  const budgetExpiresAt = Date.now() + QUEUE_INVENTORY_BUDGET_MS;
  for (const name of KNOWN_QUEUE_NAMES) {
    const remainingBudgetMs = budgetExpiresAt - Date.now();
    const disabledReason = DISABLED_QUEUES[name] ?? null;
    if (disabledReason) {
      out.push({
        queueName: name,
        label: QUEUE_LABELS[name] ?? name,
        counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
        stalledCount: 0,
        reachable: null,
        classification: NOT_PROBED,
        health: "disabled",
        oldestWaitingAgeMs: null,
        disabledReason,
      });
      continue;
    }
    const q = getQueueHandle(name);
    if (!q) continue;
    if (remainingBudgetMs <= 0) {
      // Budget spent by earlier queues. Say so rather than probing a Redis
      // that is evidently not answering, and never claim health we did not
      // observe.
      out.push({
        queueName: name,
        label: QUEUE_LABELS[name] ?? name,
        counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
        stalledCount: 0,
        health: "unknown",
        oldestWaitingAgeMs: null,
        disabledReason: "not probed — queue inventory time budget exhausted",
        reachable: null,
        classification: NOT_PROBED,
      });
      continue;
    }
    try {
      const counts = await withDeadline(
        `${name}.getJobCounts`,
        q.getJobCounts("waiting", "active", "delayed", "failed", "completed"),
        remainingBudgetMs,
      );
      // Stalled count: BullMQ tracks stalled jobs separately; we
      // peek at the waiting queue and check for jobs older than the
      // lock duration. This is a best-effort signal.
      let stalledCount = 0;
      try {
        const waitingJobs = await withDeadline(`${name}.getWaiting.stalled`, q.getWaiting(0, 1), budgetExpiresAt - Date.now());
        const now = Date.now();
        for (const j of waitingJobs) {
          if (
            typeof j.timestamp === "number" &&
            now - j.timestamp > 5 * 60_000
          ) {
            stalledCount++;
          }
        }
      } catch {
        // Non-fatal
      }
      // Oldest waiting age.
      let oldestWaitingAgeMs: number | null = null;
      try {
        const waitingJobs = await withDeadline(`${name}.getWaiting.oldest`, q.getWaiting(0, 0), budgetExpiresAt - Date.now());
        if (waitingJobs.length > 0 && typeof waitingJobs[0].timestamp === "number") {
          oldestWaitingAgeMs = Date.now() - waitingJobs[0].timestamp;
        }
      } catch {
        // Non-fatal
      }
      const sink = isDeadLetterQueue(name);
      const deadLetter = sink
        ? await withDeadline(
            `${name}.deadLetter`,
            readDeadLetterSummary(prisma as never, q as unknown as DeadLetterQueueLike),
            Math.max(1, budgetExpiresAt - Date.now()),
          ).catch(() => null)
        : undefined;
      // OA-45 — WHEN did the retained failures happen? Read only when there
      // are any; two bounded single-job reads of the failed set's two ends.
      const failedCount = Number(counts.failed ?? 0);
      const failedNewestAtUtc =
        !sink && failedCount > 0
          ? await failedJobTimeAt(q, name, "newest", budgetExpiresAt - Date.now())
          : null;
      const failedOldestAtUtc =
        !sink && failedCount > 0
          ? failedCount === 1
            ? failedNewestAtUtc
            : await failedJobTimeAt(q, name, "oldest", budgetExpiresAt - Date.now())
          : null;
      const measured = {
        failedOldestAtUtc,
        failedNewestAtUtc,
        counts: {
          waiting: Number(counts.waiting ?? 0),
          active: Number(counts.active ?? 0),
          delayed: Number(counts.delayed ?? 0),
          failed: Number(counts.failed ?? 0),
          completed: Number(counts.completed ?? 0),
        },
        // A sink's waiting entries are not stalled work.
        stalledCount: sink ? 0 : stalledCount,
        // A sink's age is the age of its oldest UNRESOLVED entry.
        oldestWaitingAgeMs: sink
          ? deadLetter?.oldestUnresolvedAgeSeconds != null
            ? deadLetter.oldestUnresolvedAgeSeconds * 1000
            : null
          : oldestWaitingAgeMs,
        ...(sink ? { deadLetter } : {}),
      };
      // Classified ONCE; `health` below is read off this classification.
      const projection = { ...measured, classification: classifyItem(measured, Date.now()) };
      out.push({
        queueName: name,
        label: QUEUE_LABELS[name] ?? name,
        ...projection,
        role: sink ? "DEAD_LETTER" : "WORK",
        reachable: true,
        health: classifyHealth(projection),
        disabledReason: null,
      });
    } catch {
      out.push({
        queueName: name,
        label: QUEUE_LABELS[name] ?? name,
        counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
        stalledCount: 0,
        health: "outage",
        oldestWaitingAgeMs: null,
        disabledReason: null,
        reachable: false,
        classification: UNREACHABLE,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Failed job listing
// ---------------------------------------------------------------------------

export type FailedJobItem = {
  jobId: string;
  jobName: string;
  failedAtUtc: string | null;
  attemptsMade: number;
  /** From defaultJobOptions.attempts. May be unknown. */
  maxAttempts: number | null;
  /** Sanitised reason. */
  failureReason: string;
  /** Sanitised stack snippet (≤ 800 chars). */
  stackSnippet: string | null;
  /** Workspace / evidence / matter ref if present in safe payload fields. */
  safeRefs: {
    teamId: string | null;
    evidenceId: string | null;
    matterId: string | null;
  };
};

export type ListFailedJobsResult = {
  jobs: ReadonlyArray<FailedJobItem>;
  /**
   * The queue's ACTUAL failed depth, from Redis.
   *
   * The page could only report how many rows it received, and the request caps
   * at 50 — so a dead-letter queue with 900 jobs and one with exactly 50 both
   * read as "50 failed jobs". For somebody deciding whether a subsystem is
   * degraded or destroyed, those are not the same page.
   *
   * `getFailedCount()` is an O(1) Redis ZCARD, not a scan.
   */
  total: number;
  /** The cap applied, echoed so the caller discloses rather than infers it. */
  limit: number;
};

export async function listFailedJobs(
  queueName: string,
  limit = 50,
): Promise<ListFailedJobsResult> {
  const capped = Math.min(Math.max(limit, 1), 50);
  const q = getQueueHandle(queueName);
  if (!q) return { jobs: [], total: 0, limit: capped };
  // OA-12 — bounded like every other Redis await here. A hung backend makes
  // this REJECT (the caller reports the queue unreadable) instead of never
  // settling, which a `catch` cannot see.
  const [failed, total] = await Promise.all([
    withDeadline(`${queueName}.getFailed`, q.getFailed(0, capped - 1)),
    withDeadline(`${queueName}.getFailedCount`, q.getFailedCount()),
  ]);
  const jobs = failed.map((job) => {
    const data = (job.data ?? {}) as Record<string, unknown>;
    const safeRefs = {
      teamId: typeof data.teamId === "string" ? data.teamId : null,
      evidenceId: typeof data.evidenceId === "string" ? data.evidenceId : null,
      matterId: typeof data.matterId === "string" ? data.matterId : null,
    };
    return {
      jobId: String(job.id ?? ""),
      jobName: String(job.name ?? "unknown"),
      failedAtUtc: job.finishedOn
        ? new Date(job.finishedOn).toISOString()
        : null,
      attemptsMade: Number(job.attemptsMade ?? 0),
      maxAttempts:
        typeof job.opts?.attempts === "number" ? job.opts.attempts : null,
      failureReason: sanitiseReason(job.failedReason ?? null),
      stackSnippet: sanitiseStack(job.stacktrace ?? null),
      safeRefs,
    };
  });
  return { jobs, total, limit: capped };
}

function sanitiseReason(raw: string | null | undefined): string {
  if (!raw) return "unknown_failure";
  // Strip absolute file paths from the reason; cap length.
  return String(raw)
    .replace(/[A-Za-z]:\\[^\s]+/g, "<path>")
    .replace(/\/[^\s:]+/g, "<path>")
    .slice(0, 240);
}

function sanitiseStack(stack: string[] | string | null): string | null {
  if (!stack) return null;
  const text = Array.isArray(stack) ? stack.join("\n") : String(stack);
  // Drop file system prefixes; bound to 800 chars.
  return text
    .replace(/[A-Za-z]:\\[^\s)]+/g, "<path>")
    .replace(/\(\/.*?\)/g, "(<path>)")
    .slice(0, 800);
}

// ---------------------------------------------------------------------------
// Worker health (observability-derived; bounded, no raw Redis state)
// ---------------------------------------------------------------------------

export type WorkerHealthRow = {
  /** Stable label that maps to the worker process; we don't have a
   *  worker ID registry, so this is the queue name today. */
  queueName: string;
  status:
    | "healthy"          // counts are progressing
    | "degraded"         // stalled or backed up
    | "missing"          // we cannot reach the queue at all
    | "unknown";
  lastActivityAtUtc: string | null;
  stalledCount: number;
  recommendedAction: string | null;
};

export async function getWorkerHealth(): Promise<
  ReadonlyArray<WorkerHealthRow>
> {
  /**
   * LIVENESS FIRST, QUEUE DEPTH SECOND.
   *
   * This function used to answer "is the worker alive?" with "is its queue
   * tidy?", so a crashed fleet with drained queues reported healthy on every
   * row. The durable heartbeat is the evidence; the queue is only the work.
   *
   * When the fleet is not confirmed live, no queue row may claim health —
   * whatever its counts say. A quiet queue in front of a dead worker is the
   * exact state the old code called healthy.
   */
  const inventory = await getQueueInventory();
  const fleet = await getWorkerFleetLiveness();

  const fleetBlocksHealth = fleet.state !== "LIVE";
  const fleetStatus: WorkerHealthRow["status"] =
    fleet.state === "STALE" || fleet.state === "NO_HEARTBEAT"
      ? "missing"
      : "unknown";

  return inventory.map((q) => {
    let status: WorkerHealthRow["status"] = "healthy";
    let recommendedAction: string | null = null;

    if (fleetBlocksHealth) {
      status = fleetStatus;
      recommendedAction = fleet.reason;
    } else if (q.health === "outage") {
      status = "missing";
      recommendedAction =
        "Queue read failed. Confirm worker container is running and Redis is reachable.";
    } else if (q.health === "degraded") {
      status = "degraded";
      if (q.role === "DEAD_LETTER") {
        recommendedAction =
          "Dead-letter entries record conditions that are not yet acknowledged or resolved. Review the related incidents in Operations; acknowledging or resolving an incident settles its entry.";
      } else if (q.stalledCount > 0) {
        recommendedAction =
          "Stalled jobs detected. Inspect the failed-jobs view and consider replay for the safe category.";
      } else if (q.counts.failed > 0) {
        recommendedAction =
          "A job failed within the last hour. Triage via the failed-jobs view.";
      } else if (
        q.oldestWaitingAgeMs !== null &&
        q.oldestWaitingAgeMs > 5 * 60_000
      ) {
        recommendedAction = "Oldest waiting job > 5 minutes. Worker may be saturated.";
      }
    }
    /**
     * An UNPROBED queue is not a healthy queue.
     *
     * `getQueueInventory` reports `health: "unknown"` when its probe budget
     * is spent — which happens precisely when Redis is not answering. Those
     * rows fell into the default `healthy` branch, so the moment the probe
     * stopped working every queue started reporting well.
     */
    if (!fleetBlocksHealth && (q.health === "unknown" || q.health === "unconfigured")) {
      status = "unknown";
      recommendedAction =
        recommendedAction ??
        "This queue was not probed in this sample, so its state is unknown rather than healthy.";
    }

    return {
      queueName: q.queueName,
      status,
      // The real heartbeat, at last: the newest observation from the fleet
      // this queue is served by.
      lastActivityAtUtc: fleet.newestHeartbeatAtUtc,
      stalledCount: q.stalledCount,
      recommendedAction,
    };
  });
}
