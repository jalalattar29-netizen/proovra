/**
 * ONE DEFINITION OF "HOW IS IT?" — used by the API and by the web console.
 *
 * The owner console grew a vocabulary per page: `healthy / degraded / critical /
 * stale / stopped / unavailable / unknown / not_connected` on System health,
 * `HEALTHY / DEGRADED / CRITICAL / STALE / UNKNOWN` in the snapshot,
 * `healthy / degraded / outage / unconfigured / disabled / unknown` for queues,
 * `VALUE / NOT_MEASURED / UNKNOWN / ERROR / STALE / PARTIAL / NOT_APPLICABLE` for
 * metrics. Each page then chose its own colour for each word, so the same fact
 * could be green on one page and grey on the next (OA-37), and a missing
 * measurement could read as an all-clear (OA-08, OA-09).
 *
 * Every one of those words means exactly one of six things:
 *
 *   healthy       measured, current, and nothing wrong.
 *   degraded      measured and working badly, or working with a known problem.
 *   failed        measured and not working.
 *   unavailable   the measurement was attempted and could not be read.
 *   stale         a measurement exists but is older than its freshness rule.
 *   not_measured  no measurement exists: nothing probes it, it is not
 *                 configured, or it does not apply.
 *
 * Rules that follow from the definitions and that every consumer shares:
 *   - Only `healthy` may be painted green, and `healthy` requires CURRENT
 *     evidence (`currentHealth`). A reading with no observation time, or one
 *     past its freshness rule, is not healthy.
 *   - An unrecognised word is `not_measured`, never `healthy`.
 *   - `unavailable`, `stale` and `not_measured` are never zero and never
 *     "all clear" (`isAllClear`).
 */

export type HealthSemantic =
  | "healthy"
  | "degraded"
  | "failed"
  | "unavailable"
  | "stale"
  | "not_measured";

export const HEALTH_SEMANTICS: ReadonlyArray<HealthSemantic> = [
  "healthy",
  "degraded",
  "failed",
  "unavailable",
  "stale",
  "not_measured",
];

export const HEALTH_SEMANTIC_LABEL: Record<HealthSemantic, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  failed: "Failed",
  unavailable: "Unavailable",
  stale: "Stale",
  not_measured: "Not measured",
};

/** What each state means, in one operator-facing sentence. */
export const HEALTH_SEMANTIC_MEANING: Record<HealthSemantic, string> = {
  healthy: "Measured now and nothing is wrong.",
  degraded: "Measured now and working with a problem.",
  failed: "Measured now and not working.",
  unavailable: "The measurement was attempted and could not be read. This is not a zero.",
  stale: "The last measurement is older than its freshness rule. Treat the value as that old.",
  not_measured: "Nothing measures this, or it is not configured. This is not a statement that it is healthy.",
};

/**
 * The presentation tone. Four tones, because that is what the state carries:
 * good, caution, bad, and "no claim".
 */
export type HealthTone = "positive" | "caution" | "negative" | "neutral";

const TONE: Record<HealthSemantic, HealthTone> = {
  healthy: "positive",
  degraded: "caution",
  failed: "negative",
  // The read itself failed: the operator cannot trust the page for this fact.
  unavailable: "caution",
  stale: "caution",
  not_measured: "neutral",
};

export function healthTone(state: HealthSemantic): HealthTone {
  return TONE[state];
}

/**
 * Worst first. `failed` and `degraded` are facts and outrank the three states
 * that are doubts; no state rounds down to `healthy`.
 */
const RANK: Record<HealthSemantic, number> = {
  failed: 5,
  degraded: 4,
  unavailable: 3,
  stale: 2,
  not_measured: 1,
  healthy: 0,
};

export function worstHealth(states: ReadonlyArray<HealthSemantic>): HealthSemantic {
  // An empty set is no evidence, and no evidence is not healthy.
  if (states.length === 0) return "not_measured";
  let out: HealthSemantic = "healthy";
  for (const s of states) if (RANK[s] > RANK[out]) out = s;
  return out;
}

const WORD_TO_SEMANTIC: Record<string, HealthSemantic> = {
  // healthy
  healthy: "healthy",
  ok: "healthy",
  value: "healthy",
  live: "healthy",
  ready: "healthy",
  // degraded
  degraded: "degraded",
  partial: "degraded",
  warning: "degraded",
  rate_limited: "degraded",
  stopped: "degraded",
  // failed
  failed: "failed",
  failing: "failed",
  critical: "failed",
  outage: "failed",
  down: "failed",
  // unavailable
  unavailable: "unavailable",
  error: "unavailable",
  // stale
  stale: "stale",
  // not measured
  not_measured: "not_measured",
  unknown: "not_measured",
  not_connected: "not_measured",
  not_configured: "not_measured",
  unconfigured: "not_measured",
  disabled: "not_measured",
  not_applicable: "not_measured",
  never_ran: "not_measured",
  no_heartbeat: "not_measured",
  starting: "not_measured",
};

/**
 * Map any status word the platform already emits onto the six states.
 * Case-insensitive. A word this table does not know is `not_measured`:
 * an unknown label must never be coloured as a healthy one.
 */
export function toHealthSemantic(raw: string | null | undefined): HealthSemantic {
  if (typeof raw !== "string") return "not_measured";
  return WORD_TO_SEMANTIC[raw.trim().toLowerCase()] ?? "not_measured";
}

export type CurrentHealthInput = {
  state: HealthSemantic;
  /** When the underlying signal was observed. `null` when nobody recorded it. */
  observedAtUtc: string | null;
  /** Older than this and the reading is not current. */
  maxAgeSeconds: number;
  nowMs: number;
};

/**
 * GREEN REQUIRES CURRENT EVIDENCE.
 *
 * A `healthy` reading with no observation time is `not_measured`; one older
 * than its freshness rule is `stale`. Non-healthy states pass through: an old
 * fault is still reported as the fault it was, with its timestamp beside it.
 */
export function currentHealth(input: CurrentHealthInput): HealthSemantic {
  if (input.state !== "healthy") return input.state;
  if (!input.observedAtUtc) return "not_measured";
  const observedMs = Date.parse(input.observedAtUtc);
  if (!Number.isFinite(observedMs)) return "not_measured";
  return (input.nowMs - observedMs) / 1000 > input.maxAgeSeconds ? "stale" : "healthy";
}

/**
 * May a surface say "all clear" / "nothing firing" / "no active alerts"?
 * Only when every contributing source was measured and current. A list that is
 * empty because a source could not be read is not an all-clear.
 */
export function isAllClear(sources: ReadonlyArray<HealthSemantic>): boolean {
  return sources.length > 0 && sources.every((s) => s === "healthy");
}

// ---------------------------------------------------------------------------
// QUEUES — one measurement, four separate facts (OA-45)
// ---------------------------------------------------------------------------

/**
 * A failure newer than this is a CURRENT processing problem. Older retained
 * failures are history: BullMQ keeps a failed job until somebody removes it, so
 * a queue that last failed in August still holds that job in December.
 *
 * One hour, because that is the window the Operations sweep already uses to
 * keep a "background job failure" incident active (`QUEUE_FAILURE_WINDOW_MS`,
 * which reads this constant): the console and the incident lifecycle agree
 * about when a failure stops being current.
 */
export const QUEUE_RECENT_FAILURE_WINDOW_SECONDS = 60 * 60;

/** A waiting job older than this means the queue is not keeping up. */
export const QUEUE_BACKLOG_AGE_LIMIT_SECONDS = 5 * 60;

export type QueueFacts = {
  /** Did the queue backend answer this probe? `null` = the probe did not run. */
  reachable: boolean | null;
  waiting: number;
  active: number;
  delayed: number;
  stalled: number;
  /** Failed jobs the queue still retains. */
  failed: number;
  oldestWaitingAgeSeconds: number | null;
  /** Failure time of the oldest / newest retained failed job, when readable. */
  oldestFailureAtUtc: string | null;
  newestFailureAtUtc: string | null;
};

export type QueueProcessingState =
  /** Reachable, nothing stalled, nothing waiting too long, no recent failure. */
  | "normal"
  | "backed_up"
  | "stalled"
  | "failing_now"
  /** Not reachable or not probed: processing state is not known. */
  | "unknown";

export type QueueRetainedFailures = {
  count: number;
  oldestFailureAtUtc: string | null;
  newestFailureAtUtc: string | null;
  /** Seconds since the newest failure; `null` when its time is not readable. */
  newestFailureAgeSeconds: number | null;
  /**
   * `recent`     the newest failure is inside the recent-failure window.
   * `historical` every retained failure is older than the window.
   * `age_unknown` failures exist and their time could not be read.
   * `none`       nothing retained.
   */
  recency: "none" | "recent" | "historical" | "age_unknown";
};

export type QueueClassification = {
  state: HealthSemantic;
  reachability: "reachable" | "unreachable" | "not_probed";
  processing: QueueProcessingState;
  /** waiting + active + delayed. `null` when the queue did not answer. */
  backlog: number | null;
  retainedFailures: QueueRetainedFailures | null;
  /** One sentence stating the four facts. Never empty. */
  summary: string;
};

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Classify ONE queue from its measured facts. System health, Observability,
 * Queues and Alerts all call this, so they cannot reach different verdicts
 * about the same queue.
 *
 *   - Not reachable → `failed`; not probed → `not_measured`. Neither carries
 *     counts: a queue that did not answer has no known backlog, not a zero one.
 *   - Stalled jobs, an old waiting job, or a failure inside the recent window →
 *     `degraded`.
 *   - Retained failures that are all older than the window do NOT degrade the
 *     queue: it is processing normally and holds N historical failures, which
 *     are reported with their oldest and newest failure time.
 *   - Retained failures whose time cannot be read are `degraded`: an unknown
 *     age may not be assumed old.
 */
export function classifyQueue(facts: QueueFacts, nowMs: number): QueueClassification {
  if (facts.reachable === null) {
    return {
      state: "not_measured",
      reachability: "not_probed",
      processing: "unknown",
      backlog: null,
      retainedFailures: null,
      summary: "Not probed in this measurement, so its state is not known.",
    };
  }
  if (facts.reachable === false) {
    return {
      state: "failed",
      reachability: "unreachable",
      processing: "unknown",
      backlog: null,
      retainedFailures: null,
      summary: "The queue backend did not answer. Backlog and failures are not known; they are not zero.",
    };
  }

  const backlog = facts.waiting + facts.active + facts.delayed;
  const newestMs = facts.newestFailureAtUtc ? Date.parse(facts.newestFailureAtUtc) : NaN;
  const newestAge = Number.isFinite(newestMs) ? Math.max(0, Math.round((nowMs - newestMs) / 1000)) : null;
  const recency: QueueRetainedFailures["recency"] =
    facts.failed === 0
      ? "none"
      : newestAge === null
        ? "age_unknown"
        : newestAge <= QUEUE_RECENT_FAILURE_WINDOW_SECONDS
          ? "recent"
          : "historical";
  const retainedFailures: QueueRetainedFailures = {
    count: facts.failed,
    oldestFailureAtUtc: facts.failed > 0 ? facts.oldestFailureAtUtc : null,
    newestFailureAtUtc: facts.failed > 0 ? facts.newestFailureAtUtc : null,
    newestFailureAgeSeconds: facts.failed > 0 ? newestAge : null,
    recency,
  };

  const processing: QueueProcessingState =
    facts.stalled > 0
      ? "stalled"
      : facts.oldestWaitingAgeSeconds !== null &&
          facts.oldestWaitingAgeSeconds > QUEUE_BACKLOG_AGE_LIMIT_SECONDS
        ? "backed_up"
        : recency === "recent"
          ? "failing_now"
          : "normal";

  const state: HealthSemantic =
    processing !== "normal" || recency === "age_unknown" ? "degraded" : "healthy";

  const processingText =
    processing === "stalled"
      ? `${plural(facts.stalled, "job is", "jobs are")} stalled`
      : processing === "backed_up"
        ? `the oldest waiting job is ${Math.round((facts.oldestWaitingAgeSeconds ?? 0) / 60)} min old`
        : processing === "failing_now"
          ? "a job failed within the last hour"
          : "processing normally";
  const backlogText = backlog === 0 ? "no backlog" : `${plural(backlog, "job", "jobs")} in backlog`;
  const failureText =
    recency === "none"
      ? "no retained failures"
      : recency === "age_unknown"
        ? `${plural(facts.failed, "retained failure", "retained failures")} whose failure time could not be read`
        : `${plural(facts.failed, "retained failure", "retained failures")}, newest ${retainedFailures.newestFailureAtUtc}` +
          (retainedFailures.oldestFailureAtUtc &&
          retainedFailures.oldestFailureAtUtc !== retainedFailures.newestFailureAtUtc
            ? `, oldest ${retainedFailures.oldestFailureAtUtc}`
            : "") +
          (recency === "historical" ? " (historical; not a current outage)" : "");

  return {
    state,
    reachability: "reachable",
    processing,
    backlog,
    retainedFailures,
    summary: `Reachable; ${processingText}; ${backlogText}; ${failureText}.`,
  };
}

export type QueueFleetClassification = {
  state: HealthSemantic;
  queueCount: number;
  reachable: number;
  unreachable: number;
  notProbed: number;
  /** Queues with a current processing problem (stalled, backed up, failing now). */
  processingProblems: number;
  /** Sum of backlog over the queues that answered. `null` when none answered. */
  backlog: number | null;
  /** True when at least one queue did not answer, so `backlog` is a floor. */
  backlogIsPartial: boolean;
  retainedFailures: {
    /** Over the queues that answered. `null` when none answered. */
    count: number | null;
    queuesWithFailures: number;
    recentQueues: number;
    oldestFailureAtUtc: string | null;
    newestFailureAtUtc: string | null;
  };
  summary: string;
};

/**
 * HOW MANY QUEUES ANSWERED — ONE SENTENCE, ONE FORMATTER.
 *
 * With the queue backend paused, three surfaces described one measurement in
 * three ways at the same instant: "2 queues of 13 did not answer" (the System
 * health row), "13 of 13 queues did not answer" (the Jobs pending tile and the
 * alert-rule reason) and "0 of 13 queues answered · 2 did not answer · 11 not
 * probed" (the queue facts). All three were arithmetic on the same three
 * numbers — 2 probed and failed, 11 not probed once the backend was found
 * down — and none of them was wrong; they simply were not the same sentence.
 *
 * Every surface now prints THIS, from the fleet's own counts:
 *
 *   13 of 13 queues answered
 *   None of 13 queues answered (2 probed and did not answer, 11 not probed after that)
 *   11 of 13 queues answered (2 probed and did not answer)
 *   12 of 13 queues answered (1 not probed)
 *   No queue was measured
 */
export function describeQueueReachability(counts: {
  queueCount: number;
  reachable: number;
  unreachable: number;
  notProbed: number;
}): string {
  const { queueCount, reachable, unreachable, notProbed } = counts;
  if (queueCount === 0) return "No queue was measured";
  const head =
    reachable === 0
      ? `None of ${queueCount} ${queueCount === 1 ? "queue" : "queues"} answered`
      : `${reachable} of ${queueCount} queues answered`;
  if (unreachable === 0 && notProbed === 0) return head;
  const parts: string[] = [];
  if (unreachable > 0) parts.push(`${unreachable} probed and did not answer`);
  if (notProbed > 0) parts.push(unreachable > 0 ? `${notProbed} not probed after that` : `${notProbed} not probed`);
  return `${head} (${parts.join(", ")})`;
}

/**
 * The platform-level queue verdict, from the per-queue classifications.
 * No queue measured → `not_measured`; any unreachable → `failed`; any current
 * processing problem → `degraded`; some queues not probed → `unavailable`
 * (a partial measurement is not a healthy one); otherwise `healthy`, with the
 * retained historical failures still counted and dated.
 */
export function classifyQueueFleet(
  queues: ReadonlyArray<QueueClassification>,
): QueueFleetClassification {
  const reachable = queues.filter((q) => q.reachability === "reachable");
  const unreachable = queues.filter((q) => q.reachability === "unreachable").length;
  const notProbed = queues.filter((q) => q.reachability === "not_probed").length;
  const processingProblems = reachable.filter((q) => q.state === "degraded").length;

  let oldest: string | null = null;
  let newest: string | null = null;
  let failures = 0;
  let queuesWithFailures = 0;
  let recentQueues = 0;
  for (const q of reachable) {
    const r = q.retainedFailures;
    if (!r || r.count === 0) continue;
    failures += r.count;
    queuesWithFailures += 1;
    if (r.recency === "recent") recentQueues += 1;
    if (r.oldestFailureAtUtc && (oldest === null || r.oldestFailureAtUtc < oldest)) oldest = r.oldestFailureAtUtc;
    if (r.newestFailureAtUtc && (newest === null || r.newestFailureAtUtc > newest)) newest = r.newestFailureAtUtc;
  }
  const backlog = reachable.length === 0 ? null : reachable.reduce((n, q) => n + (q.backlog ?? 0), 0);

  const state: HealthSemantic =
    queues.length === 0
      ? "not_measured"
      : unreachable > 0
        ? "failed"
        : processingProblems > 0
          ? "degraded"
          : notProbed > 0
            ? reachable.length === 0
              ? "not_measured"
              : "unavailable"
            : "healthy";

  const failureText =
    reachable.length === 0
      ? "retained failures not known"
      : failures === 0
        ? "no retained failures"
        : `${plural(failures, "retained failure", "retained failures")} on ${plural(queuesWithFailures, "queue", "queues")}` +
          (newest ? `, newest ${newest}` : "") +
          (oldest && oldest !== newest ? `, oldest ${oldest}` : "") +
          (recentQueues === 0 && newest ? " (historical; not a current outage)" : "");

  // The reachability clause is the shared sentence — never re-derived here.
  const reachability = describeQueueReachability({
    queueCount: queues.length,
    reachable: reachable.length,
    unreachable,
    notProbed,
  });
  const summary =
    queues.length === 0
      ? "No queue was measured."
      : unreachable > 0
        ? `${reachability}; ${failureText}.`
        : `${reachability}; ` +
          (processingProblems > 0
            ? `${plural(processingProblems, "queue has", "queues have")} a current processing problem; `
            : reachable.length > 0
              ? "processing normally; "
              : "") +
          (backlog === null ? "backlog not known; " : backlog === 0 ? "no backlog; " : `${plural(backlog, "job", "jobs")} in backlog; `) +
          `${failureText}.`;

  return {
    state,
    queueCount: queues.length,
    reachable: reachable.length,
    unreachable,
    notProbed,
    processingProblems,
    backlog,
    backlogIsPartial: reachable.length !== queues.length,
    retainedFailures: {
      count: reachable.length === 0 ? null : failures,
      queuesWithFailures,
      recentQueues,
      oldestFailureAtUtc: oldest,
      newestFailureAtUtc: newest,
    },
    summary,
  };
}
