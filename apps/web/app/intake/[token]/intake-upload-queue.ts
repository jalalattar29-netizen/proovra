/**
 * PUBLIC INTAKE — THE UPLOAD QUEUE.
 *
 * WHAT WENT WRONG BEFORE. The page registered selected files one after
 * another, and a file whose registration was refused simply was not added: no
 * row, no retry, one banner that said "Too many requests". The public routes
 * allow 20 requests a minute per link (30 per address), so 25 files selected
 * at once kept 18 and lost 7 without naming them, and Submit stayed enabled.
 *
 * THE RULES THIS MODULE KEEPS.
 *   - Every selected file gets a visible entry BEFORE anything is sent, so no
 *     outcome can make it disappear. A file that is not added at all (over the
 *     submission's limit, wrong type, too large) is named in the selection
 *     result instead — never dropped silently.
 *   - Each entry owns ONE part index for its whole life. Registration is
 *     idempotent per index on the server (the same index and the same file
 *     return the same part with a fresh upload URL), so a retry after a lost
 *     answer can never create a second part.
 *   - Registration and upload are retried separately and boundedly:
 *       429           wait as long as the server said (Retry-After), shared by
 *                     every file of the submission through one gate;
 *       network, 5xx  exponential backoff with jitter;
 *       file refusal  (type, size, count) — the file fails, the rest go on;
 *       link closed   (expired, revoked, submitted, session gone) — the queue
 *                     stops; nothing more is sent.
 *     When retries run out the entry stays, FAILED, with Retry.
 *   - Requests are paced by the budget the server states on every answer
 *     (RateLimit-Remaining / -Reset), keeping a reserve for Remove, step
 *     mapping and Submit. Concurrency is bounded (two files at a time).
 *   - Removing a file cancels it wherever it is. An answer that arrives after
 *     the removal cannot bring it back: every await re-checks, and a part the
 *     server registered meanwhile is deleted there.
 *   - The queue blocks submission while anything is queued, waiting,
 *     uploading, failed or still being removed.
 *
 * No DOM or React here: the page subscribes through `onChange`, and the unit
 * tests drive it with a fake clock and a fake transport.
 */

export type IntakeEntryState =
  | "queued"
  | "registering"
  | "waiting"
  | "uploading"
  | "uploaded"
  | "failed";

export type IntakeEntry = {
  /** Stable for the page's lifetime; two files with the same name are two entries. */
  localId: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  state: IntakeEntryState;
  /** The server's part id, once registered. */
  partId: string | null;
  /** Owned by this entry for good: every retry re-posts it. */
  partIndex: number;
  checklistStepId: string | null;
  /** What to tell the contributor about this file, when something is wrong. */
  error: string | null;
  /** True when Retry is possible (the file is still in this page). */
  retryable: boolean;
  /** While waiting: when the next attempt is due (epoch ms). */
  waitUntilMs: number | null;
  /** Why it is waiting ("rate" = the link's pace, "retry" = after a failure). */
  waitReason: "rate" | "retry" | null;
  /** A file the server already held when the page (re)opened. */
  resumed: boolean;
  /** Set while a Remove is being carried out on the server. */
  removing: boolean;
};

export type RefusedReason = "limit" | "type" | "file_too_large" | "submission_bytes" | "empty";

export type SelectionResult = {
  added: IntakeEntry[];
  refused: Array<{ name: string; reason: RefusedReason }>;
};

export type IntakeQueueCounts = {
  /** Every file in the submission (not removed). */
  selected: number;
  /** Uploaded and ready to submit. */
  ready: number;
  /** Queued, registering or uploading. */
  inProgress: number;
  /** Paused by the link's pace or a retry delay. */
  waiting: number;
  failed: number;
};

export type IntakeFailureKind = "rate_limited" | "transient" | "file_refused" | "link_closed";

/** An error as the transport throws it (apiFetch errors carry these). */
export type IntakeTransportError = {
  code?: string;
  statusCode?: number;
  status?: number;
  retryAfterSec?: number;
  message?: string;
  body?: { error?: { retryAfterSec?: unknown } } | null;
};

/** Refusals that close the whole submission: nothing else should be sent. */
const LINK_CLOSED_CODES = new Set([
  "INVALID_OR_EXPIRED_LINK",
  "LINK_ALREADY_SUBMITTED",
  "LINK_NO_LONGER_AVAILABLE",
  "LINK_EXPIRED",
  "LINK_REVOKED",
  "LINK_EXHAUSTED",
  "LINK_NOT_AVAILABLE_FROM_THIS_NETWORK",
  "SESSION_NOT_FOUND",
  "SESSION_NOT_OPEN_FOR_UPLOAD",
  "SESSION_TERMINAL",
  "SUBMISSION_EXPIRED",
  "FEATURE_DISABLED",
  "INTAKE_NOT_ACCEPTING_EVIDENCE",
  "WORKSPACE_NOT_OPERATING",
  "CONSENT_REQUIRED",
  "CONSENT_INVALID",
  "INTAKE_MODE_MISMATCH",
  "NOT_FOUND",
]);

/** Refusals of THIS file: it fails, the others carry on. */
const FILE_REFUSED_CODES = new Set([
  "MIME_TYPE_NOT_ALLOWED",
  "FILE_VALIDATION_BLOCKED",
  "EVIDENCE_TOO_LARGE",
  "SUBMISSION_TOO_LARGE",
  "MAX_FILES_REACHED",
  "INVALID_INPUT",
  "PART_INDEX_TAKEN",
]);

export function statusOf(err: unknown): number {
  const e = (err ?? {}) as IntakeTransportError;
  if (typeof e.statusCode === "number") return e.statusCode;
  if (typeof e.status === "number") return e.status;
  return 0;
}

export function retryAfterSecOf(err: unknown): number | null {
  const e = (err ?? {}) as IntakeTransportError;
  if (typeof e.retryAfterSec === "number" && Number.isFinite(e.retryAfterSec) && e.retryAfterSec >= 0) {
    return e.retryAfterSec;
  }
  const fromBody = e.body?.error?.retryAfterSec;
  if (typeof fromBody === "number" && Number.isFinite(fromBody) && fromBody >= 0) return fromBody;
  return null;
}

/** Which of the four outcomes an error is. Codes first; status only when no code says. */
export function classifyIntakeFailure(err: unknown): IntakeFailureKind {
  const e = (err ?? {}) as IntakeTransportError;
  const code = typeof e.code === "string" ? e.code : "";
  const status = statusOf(err);
  if (code === "RATE_LIMITED" || status === 429) return "rate_limited";
  if (LINK_CLOSED_CODES.has(code)) return "link_closed";
  if (FILE_REFUSED_CODES.has(code)) return "file_refused";
  if (code === "NETWORK_ERROR" || code === "SERVER_BUSY" || status === 0 || status === 408 || status >= 500) {
    return "transient";
  }
  if (status === 410) return "link_closed";
  return "file_refused";
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

export type IntakeClock = {
  now(): number;
  /** Resolves after `ms`, or early (without throwing) when `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  random(): number;
};

export const realClock: IntakeClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted) return resolve();
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, Math.max(0, ms));
      const onAbort = () => {
        clearTimeout(t);
        resolve();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
  random: () => Math.random(),
};

// ---------------------------------------------------------------------------
// The request gate — one per submission, shared by every file
// ---------------------------------------------------------------------------

export type HeaderReader = { get(name: string): string | null };

/**
 * Paces requests by the budget the server states, and holds every request
 * back while a Retry-After is in force. When the budget is unknown (before
 * the first answer, or an API that does not state it) the gate keeps its own
 * rolling minute: up to `unknownBudgetPerMinute` requests go at once, then
 * each waits until the oldest leaves the minute — fewer than the public
 * per-link limit, so a small submission is never slowed and a large one is.
 */
export class IntakeRequestGate {
  private remaining: number | null = null;
  private resetAtMs = 0;
  private blockedUntilMs = 0;
  /** When each request of the last minute started (used only while the budget is unknown). */
  private recentStarts: number[] = [];

  constructor(
    private readonly clock: IntakeClock,
    private readonly opts: { reserve: number; unknownBudgetPerMinute: number; jitterMs: number },
  ) {}

  /** Read RateLimit-Remaining / -Reset from an answer. Missing headers change nothing. */
  observe(headers: HeaderReader): void {
    const remaining = headers.get("ratelimit-remaining");
    const reset = headers.get("ratelimit-reset");
    if (remaining !== null && /^\d+$/.test(remaining.trim())) {
      this.remaining = Number(remaining.trim());
      const resetSec = reset !== null && /^\d+$/.test(reset.trim()) ? Number(reset.trim()) : 60;
      this.resetAtMs = this.clock.now() + resetSec * 1000;
    }
  }

  /** A refusal said to come back in `sec` seconds: every request waits. */
  blockFor(sec: number): void {
    const until = this.clock.now() + Math.max(1, sec) * 1000;
    if (until > this.blockedUntilMs) this.blockedUntilMs = until;
    this.remaining = 0;
    this.resetAtMs = Math.max(this.resetAtMs, until);
  }

  /** How long the next request must wait (0 = now). */
  waitMs(reserve: number = this.opts.reserve): number {
    const now = this.clock.now();
    if (now < this.blockedUntilMs) return this.blockedUntilMs - now;
    if (this.remaining !== null) {
      if (now >= this.resetAtMs) {
        this.remaining = null;
      } else if (this.remaining <= reserve) {
        return this.resetAtMs - now;
      } else {
        return 0;
      }
    }
    this.recentStarts = this.recentStarts.filter((t) => now - t < 60_000);
    if (this.recentStarts.length < this.opts.unknownBudgetPerMinute) return 0;
    return this.recentStarts[0]! + 60_000 - now;
  }

  /**
   * Wait for a slot, then take it. `onWait` is told when the wait will end so
   * the page can say so. Returns false if aborted while waiting.
   */
  async acquire(
    signal: AbortSignal | undefined,
    opts: { reserve?: number; onWait?: (untilMs: number) => void } = {},
  ): Promise<boolean> {
    for (;;) {
      if (signal?.aborted) return false;
      const w = this.waitMs(opts.reserve ?? this.opts.reserve);
      if (w <= 0) {
        if (this.remaining !== null) this.remaining -= 1;
        this.recentStarts.push(this.clock.now());
        return true;
      }
      const jitter = Math.floor(this.clock.random() * this.opts.jitterMs);
      opts.onWait?.(this.clock.now() + w + jitter);
      await this.clock.sleep(w + jitter, signal);
    }
  }
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

export type IntakeQueueTransport = {
  hash(file: File): Promise<string>;
  register(input: {
    partIndex: number;
    file: File;
    checksumSha256Base64: string;
    checklistStepId: string | null;
  }): Promise<{ partId: string; putUrl: string }>;
  put(input: { putUrl: string; file: File; checksumSha256Base64: string; signal: AbortSignal }): Promise<void>;
  remove(partId: string): Promise<void>;
};

export type IntakeQueueLimits = {
  /** Files per submission (the link's effective limit). */
  maxFiles: number;
  /** Largest single file. */
  maxFileBytes: number;
  /** The whole submission's bytes. */
  maxSubmissionBytes: number;
  /** Accepted kinds; empty = any. */
  allowedKinds: ReadonlyArray<string>;
};

export type IntakeQueueOptions = {
  transport: IntakeQueueTransport;
  gate: IntakeRequestGate;
  clock?: IntakeClock;
  limits: IntakeQueueLimits;
  /** Files worked on at the same time. */
  concurrency?: number;
  /** How many Retry-After waits one request may sit through before failing. */
  maxRateLimitWaits?: number;
  /** Network / 5xx retries per request before failing. */
  maxTransientRetries?: number;
  /** The contributor-facing sentence for an error. */
  describe: (err: unknown) => string;
  /** The queue stopped because the link/session closed. */
  onLinkClosed?: (err: unknown) => void;
  onChange: () => void;
};

const ACTIVE: ReadonlySet<IntakeEntryState> = new Set(["queued", "registering", "waiting", "uploading"]);

function kindOfMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.startsWith("image/")) return "PHOTO";
  if (m.startsWith("video/")) return "VIDEO";
  if (m.startsWith("audio/")) return "AUDIO";
  return "DOCUMENT";
}

let localSeq = 0;
function newLocalId(): string {
  localSeq += 1;
  return `f${Date.now().toString(36)}-${localSeq}`;
}

/** The highest index the record bound allows (MAX_EVIDENCE_PARTS - 1). */
const MAX_PART_INDEX = 199;

export class IntakeUploadQueue {
  private list: IntakeEntry[] = [];
  private readonly files = new Map<string, File>();
  private readonly checksums = new Map<string, string>();
  private readonly putUrls = new Map<string, string>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly cancelled = new Set<string>();
  /** Every index this page has ever given out (a removed one is not reused while others are free). */
  private readonly issuedIndexes = new Set<number>();
  private running = 0;
  private closed: unknown = null;
  private readonly clock: IntakeClock;
  private readonly concurrency: number;
  private readonly maxRateLimitWaits: number;
  private readonly maxTransientRetries: number;

  constructor(private readonly o: IntakeQueueOptions) {
    this.clock = o.clock ?? realClock;
    this.concurrency = Math.max(1, o.concurrency ?? 2);
    this.maxRateLimitWaits = Math.max(1, o.maxRateLimitWaits ?? 12);
    this.maxTransientRetries = Math.max(0, o.maxTransientRetries ?? 4);
  }

  // ---- reading -----------------------------------------------------------

  entries(): ReadonlyArray<IntakeEntry> {
    return this.list;
  }

  counts(): IntakeQueueCounts {
    const c: IntakeQueueCounts = { selected: 0, ready: 0, inProgress: 0, waiting: 0, failed: 0 };
    for (const e of this.list) {
      c.selected += 1;
      if (e.state === "uploaded") c.ready += 1;
      else if (e.state === "waiting") c.waiting += 1;
      else if (e.state === "failed") c.failed += 1;
      else c.inProgress += 1;
    }
    return c;
  }

  /** Nothing may be submitted while this is true. */
  blocksSubmit(): boolean {
    return this.list.some((e) => e.state !== "uploaded" || e.removing);
  }

  /** The bytes the submission already holds (every entry, any state). */
  usedBytes(): number {
    return this.list.reduce((sum, e) => sum + (e.sizeBytes > 0 ? e.sizeBytes : 0), 0);
  }

  remainingBytes(): number {
    return Math.max(0, this.o.limits.maxSubmissionBytes - this.usedBytes());
  }

  remainingSlots(): number {
    return Math.max(0, this.o.limits.maxFiles - this.list.length);
  }

  isClosed(): boolean {
    return this.closed !== null;
  }

  // ---- seeding a resumed session ----------------------------------------

  seed(
    parts: ReadonlyArray<{
      id: string;
      partIndex: number;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      checklistStepId: string | null;
      stored: boolean;
    }>,
    unfinishedMessage: string,
  ): void {
    for (const p of parts) {
      this.issuedIndexes.add(p.partIndex);
      this.list.push({
        localId: newLocalId(),
        name: p.fileName,
        sizeBytes: p.sizeBytes,
        mimeType: p.mimeType,
        state: p.stored ? "uploaded" : "failed",
        partId: p.id,
        partIndex: p.partIndex,
        checklistStepId: p.checklistStepId,
        error: p.stored ? null : unfinishedMessage,
        retryable: false,
        waitUntilMs: null,
        waitReason: null,
        resumed: true,
        removing: false,
      });
    }
    this.o.onChange();
  }

  // ---- adding ------------------------------------------------------------

  private allocateIndex(): number | null {
    const held = new Set(this.list.map((e) => e.partIndex));
    let max = -1;
    for (const i of this.issuedIndexes) if (i > max) max = i;
    if (max + 1 <= MAX_PART_INDEX) return max + 1;
    for (let i = 0; i <= MAX_PART_INDEX; i += 1) if (!held.has(i)) return i;
    return null;
  }

  /**
   * Add a selection. Files are taken in order until the submission's file or
   * byte limit is reached; every file not added is returned with its reason.
   */
  add(files: ReadonlyArray<File>): SelectionResult {
    const result: SelectionResult = { added: [], refused: [] };
    if (this.closed !== null) {
      for (const f of files) result.refused.push({ name: f.name, reason: "limit" });
      return result;
    }
    const { limits } = this.o;
    let bytesLeft = this.remainingBytes();
    for (const f of files) {
      if (limits.allowedKinds.length > 0 && !limits.allowedKinds.includes(kindOfMime(f.type || ""))) {
        result.refused.push({ name: f.name, reason: "type" });
        continue;
      }
      if (f.size === 0) {
        result.refused.push({ name: f.name, reason: "empty" });
        continue;
      }
      if (f.size > limits.maxFileBytes) {
        result.refused.push({ name: f.name, reason: "file_too_large" });
        continue;
      }
      if (this.list.length >= limits.maxFiles) {
        result.refused.push({ name: f.name, reason: "limit" });
        continue;
      }
      if (f.size > bytesLeft) {
        result.refused.push({ name: f.name, reason: "submission_bytes" });
        continue;
      }
      const index = this.allocateIndex();
      if (index === null) {
        result.refused.push({ name: f.name, reason: "limit" });
        continue;
      }
      this.issuedIndexes.add(index);
      const entry: IntakeEntry = {
        localId: newLocalId(),
        name: f.name,
        sizeBytes: f.size,
        mimeType: f.type || "application/octet-stream",
        state: "queued",
        partId: null,
        partIndex: index,
        checklistStepId: null,
        error: null,
        retryable: false,
        waitUntilMs: null,
        waitReason: null,
        resumed: false,
        removing: false,
      };
      this.files.set(entry.localId, f);
      this.list.push(entry);
      bytesLeft -= f.size;
      result.added.push(entry);
    }
    this.o.onChange();
    this.pump();
    return result;
  }

  // ---- retry / remove / step --------------------------------------------

  retry(localId: string): void {
    const e = this.find(localId);
    if (!e || e.state !== "failed" || !e.retryable || this.closed !== null) return;
    this.patch(e, { state: "queued", error: null, retryable: false, waitUntilMs: null, waitReason: null });
    this.pump();
  }

  /**
   * Take a file out of the submission, wherever it is. Resolves true when it
   * is gone (locally and, if it was registered, on the server).
   */
  async remove(localId: string): Promise<boolean> {
    const e = this.find(localId);
    if (!e || e.removing) return false;
    this.cancelled.add(localId);
    this.controllers.get(localId)?.abort();
    this.patch(e, { removing: true, error: null });
    // A registration in flight may still answer with a part id; wait until
    // this entry's own work has let go before deciding what to delete.
    await this.waitUntilIdle(localId);
    const partId = this.find(localId)?.partId ?? e.partId;
    if (partId) {
      const { outcome, err } = await this.deleteOnServer(partId);
      if (outcome !== "gone") {
        const still = this.find(localId);
        if (still) {
          this.cancelled.delete(localId);
          this.patch(still, {
            removing: false,
            state: still.state === "uploaded" ? "uploaded" : "failed",
            retryable: false,
            // An API without the removal route: the page withdraws Remove and
            // says the file will be sent; the row itself shows no error.
            // A refusal says the server's own reason (e.g. the submission was
            // already completed); a lost answer says to try again.
            error:
              outcome === "unavailable"
                ? still.error
                : err !== null && classifyIntakeFailure(err) !== "transient" && classifyIntakeFailure(err) !== "rate_limited"
                  ? this.o.describe(err)
                  : "This file could not be removed. Try Remove again.",
          });
        }
        return false;
      }
    }
    this.drop(localId);
    this.pump();
    return true;
  }

  setStep(localId: string, stepId: string | null): void {
    const e = this.find(localId);
    if (e) this.patch(e, { checklistStepId: stepId });
  }

  /** The link closed: stop sending; queued files become failed (no Retry). */
  close(err: unknown): void {
    if (this.closed !== null) return;
    this.closed = err ?? true;
    const message = this.o.describe(err);
    for (const e of this.list) {
      if (ACTIVE.has(e.state)) {
        this.patch(e, { state: "failed", retryable: false, error: message, waitUntilMs: null, waitReason: null }, false);
      }
    }
    for (const c of this.controllers.values()) c.abort();
    this.o.onChange();
    this.o.onLinkClosed?.(err);
  }

  /** Drop everything (the server released the session's files). */
  reset(): void {
    for (const c of this.controllers.values()) c.abort();
    for (const e of this.list) this.cancelled.add(e.localId);
    this.list = [];
    this.o.onChange();
  }

  // ---- internals ---------------------------------------------------------

  private find(localId: string): IntakeEntry | undefined {
    return this.list.find((e) => e.localId === localId);
  }

  private patch(e: IntakeEntry, changes: Partial<IntakeEntry>, notify = true): void {
    const i = this.list.findIndex((x) => x.localId === e.localId);
    if (i < 0) return;
    this.list = [...this.list.slice(0, i), { ...this.list[i]!, ...changes }, ...this.list.slice(i + 1)];
    if (notify) this.o.onChange();
  }

  private drop(localId: string): void {
    this.list = this.list.filter((e) => e.localId !== localId);
    this.files.delete(localId);
    this.checksums.delete(localId);
    this.putUrls.delete(localId);
    this.controllers.delete(localId);
    this.o.onChange();
  }

  private readonly busy = new Set<string>();
  private readonly idleWaiters = new Map<string, Array<() => void>>();

  private waitUntilIdle(localId: string): Promise<void> {
    if (!this.busy.has(localId)) return Promise.resolve();
    return new Promise((resolve) => {
      const list = this.idleWaiters.get(localId) ?? [];
      list.push(resolve);
      this.idleWaiters.set(localId, list);
    });
  }

  private markIdle(localId: string): void {
    this.busy.delete(localId);
    const waiters = this.idleWaiters.get(localId) ?? [];
    this.idleWaiters.delete(localId);
    for (const w of waiters) w();
  }

  private pump(): void {
    if (this.closed !== null) return;
    while (this.running < this.concurrency) {
      const next = this.list.find((e) => e.state === "queued" && !e.removing && !this.busy.has(e.localId));
      if (!next) return;
      this.running += 1;
      this.busy.add(next.localId);
      void this.work(next.localId).finally(() => {
        this.running -= 1;
        this.markIdle(next.localId);
        this.pump();
      });
    }
  }

  private gone(localId: string): boolean {
    return this.cancelled.has(localId) || !this.find(localId) || this.closed !== null;
  }

  private fail(localId: string, err: unknown, retryable: boolean): void {
    const e = this.find(localId);
    if (!e || this.cancelled.has(localId)) return;
    this.patch(e, {
      state: "failed",
      retryable: retryable && this.files.has(localId),
      error: this.o.describe(err),
      waitUntilMs: null,
      waitReason: null,
    });
  }

  private backoffMs(attempt: number): number {
    const base = 1000 * 2 ** Math.min(attempt, 5);
    return Math.min(30_000, Math.round(base * (0.8 + this.clock.random() * 0.4)));
  }

  /**
   * One request through the gate with the bounded retry rules. Returns the
   * value, or { failed } with the last error and whether Retry makes sense.
   */
  private async request<T>(
    localId: string,
    signal: AbortSignal,
    call: () => Promise<T>,
    reserve: number,
  ): Promise<{ ok: true; value: T } | { ok: false; err: unknown; retryable: boolean; closed: boolean }> {
    let rateWaits = 0;
    let transient = 0;
    for (;;) {
      const admitted = await this.o.gate.acquire(signal, {
        reserve,
        onWait: (untilMs) => {
          const e = this.find(localId);
          if (e && !this.cancelled.has(localId) && untilMs - this.clock.now() > 750) {
            this.patch(e, { state: "waiting", waitUntilMs: untilMs, waitReason: "rate" });
          }
        },
      });
      if (!admitted || this.gone(localId)) return { ok: false, err: null, retryable: false, closed: false };
      try {
        const value = await call();
        return { ok: true, value };
      } catch (err) {
        if (this.gone(localId)) return { ok: false, err, retryable: false, closed: false };
        const kind = classifyIntakeFailure(err);
        if (kind === "rate_limited") {
          rateWaits += 1;
          const sec = retryAfterSecOf(err) ?? 10;
          this.o.gate.blockFor(sec);
          if (rateWaits > this.maxRateLimitWaits) return { ok: false, err, retryable: true, closed: false };
          continue;
        }
        if (kind === "transient") {
          if (transient >= this.maxTransientRetries) return { ok: false, err, retryable: true, closed: false };
          const wait = Math.max(this.backoffMs(transient), (retryAfterSecOf(err) ?? 0) * 1000);
          transient += 1;
          const e = this.find(localId);
          if (e) this.patch(e, { state: "waiting", waitUntilMs: this.clock.now() + wait, waitReason: "retry" });
          await this.clock.sleep(wait, signal);
          if (this.gone(localId)) return { ok: false, err, retryable: false, closed: false };
          continue;
        }
        return { ok: false, err, retryable: false, closed: kind === "link_closed" };
      }
    }
  }

  private async work(localId: string): Promise<void> {
    const file = this.files.get(localId);
    const start = this.find(localId);
    if (!file || !start) return;
    const controller = new AbortController();
    this.controllers.set(localId, controller);
    const { signal } = controller;
    const { transport } = this.o;

    // 1. The digest, once per file.
    let checksum = this.checksums.get(localId);
    if (!checksum) {
      this.patch(start, { state: "registering", error: null, waitUntilMs: null, waitReason: null });
      try {
        checksum = await transport.hash(file);
      } catch (err) {
        this.fail(localId, err, true);
        return;
      }
      if (this.gone(localId)) return;
      this.checksums.set(localId, checksum);
    }

    // 2. Registration, then upload; an upload URL that storage refuses
    //    (expired) is renewed by registering the same index again.
    for (let renewals = 0; renewals < 3; renewals += 1) {
      let putUrl = this.putUrls.get(localId);
      if (!putUrl) {
        const e = this.find(localId);
        if (!e) return;
        this.patch(e, { state: "registering", waitUntilMs: null, waitReason: null });
        const reg = await this.request(
          localId,
          signal,
          () =>
            transport.register({
              partIndex: e.partIndex,
              file,
              checksumSha256Base64: checksum!,
              checklistStepId: e.checklistStepId,
            }),
          2,
        );
        if (!reg.ok) {
          if (reg.closed) {
            this.fail(localId, reg.err, false);
            this.close(reg.err);
          } else if (reg.err !== null) {
            this.fail(localId, reg.err, reg.retryable);
          }
          return;
        }
        const now = this.find(localId);
        if (now) this.patch(now, { partId: reg.value.partId });
        if (this.gone(localId)) return;
        putUrl = reg.value.putUrl;
        this.putUrls.set(localId, putUrl);
      }

      const e = this.find(localId);
      if (!e) return;
      this.patch(e, { state: "uploading", waitUntilMs: null, waitReason: null });
      let transient = 0;
      for (;;) {
        try {
          await transport.put({ putUrl, file, checksumSha256Base64: checksum, signal });
          if (this.gone(localId)) return;
          const done = this.find(localId);
          if (done) this.patch(done, { state: "uploaded", error: null, retryable: false });
          return;
        } catch (err) {
          if (this.gone(localId)) return;
          const status = statusOf(err);
          if (status === 403) {
            // The presigned URL expired or was refused: get a fresh one for
            // the SAME index (the server returns the same part).
            this.putUrls.delete(localId);
            break;
          }
          const retryableStatus = status === 0 || status === 408 || status === 429 || status >= 500;
          if (retryableStatus && transient < this.maxTransientRetries) {
            const wait = this.backoffMs(transient);
            transient += 1;
            const w = this.find(localId);
            if (w) this.patch(w, { state: "waiting", waitUntilMs: this.clock.now() + wait, waitReason: "retry" });
            await this.clock.sleep(wait, signal);
            if (this.gone(localId)) return;
            const u = this.find(localId);
            if (u) this.patch(u, { state: "uploading", waitUntilMs: null, waitReason: null });
            continue;
          }
          // A refused or corrupted transfer: the bytes are re-read on Retry.
          if (!retryableStatus) this.checksums.delete(localId);
          this.putUrls.delete(localId);
          this.fail(localId, err, true);
          return;
        }
      }
    }
    this.fail(localId, { code: "UPLOAD_URL_REFUSED" }, true);
  }

  private async deleteOnServer(
    partId: string,
  ): Promise<{ outcome: "gone" | "failed" | "unavailable"; err: unknown }> {
    let transient = 0;
    let rateWaits = 0;
    for (;;) {
      await this.o.gate.acquire(undefined, { reserve: 0 });
      try {
        await this.o.transport.remove(partId);
        return { outcome: "gone", err: null };
      } catch (err) {
        const kind = classifyIntakeFailure(err);
        const status = statusOf(err);
        const code = (err as { code?: string } | null)?.code;
        // The API has no removal route at all: the file is NOT removed.
        if (code === "REMOVE_UNAVAILABLE" || code === "ROUTE_NOT_FOUND" || status === 405) return { outcome: "unavailable", err };
        // The part itself is already gone on the server.
        if (status === 404) return { outcome: "gone", err: null };
        if (kind === "rate_limited" && rateWaits < this.maxRateLimitWaits) {
          rateWaits += 1;
          this.o.gate.blockFor(retryAfterSecOf(err) ?? 10);
          continue;
        }
        if (kind === "transient" && transient < this.maxTransientRetries) {
          await this.clock.sleep(this.backoffMs(transient));
          transient += 1;
          continue;
        }
        return { outcome: "failed", err };
      }
    }
  }
}

/** One line per refusal reason, naming the files (at most `show` names, then "and N more"). */
export function describeRefusedSelection(
  refused: SelectionResult["refused"],
  ctx: { maxFiles: number; maxFileBytesText: string; remainingBytesText: string; show?: number },
): string[] {
  const show = ctx.show ?? 5;
  const by = new Map<RefusedReason, string[]>();
  for (const r of refused) {
    const list = by.get(r.reason) ?? [];
    list.push(r.name);
    by.set(r.reason, list);
  }
  const names = (list: string[]) =>
    list.length <= show
      ? list.map((n) => `"${n}"`).join(", ")
      : `${list.slice(0, show).map((n) => `"${n}"`).join(", ")} and ${list.length - show} more`;
  const lines: string[] = [];
  const limit = by.get("limit");
  if (limit) {
    lines.push(
      `Not added — this submission is limited to ${ctx.maxFiles} file${ctx.maxFiles === 1 ? "" : "s"}: ${names(limit)}.`,
    );
  }
  const type = by.get("type");
  if (type) lines.push(`Not added — this link does not accept files of this type: ${names(type)}.`);
  const big = by.get("file_too_large");
  if (big) lines.push(`Not added — larger than the ${ctx.maxFileBytesText} each file may be: ${names(big)}.`);
  const bytes = by.get("submission_bytes");
  if (bytes) {
    lines.push(
      `Not added — larger than what is left for this submission (${ctx.remainingBytesText}): ${names(bytes)}.`,
    );
  }
  const empty = by.get("empty");
  if (empty) lines.push(`Not added — the file is empty: ${names(empty)}.`);
  return lines;
}
