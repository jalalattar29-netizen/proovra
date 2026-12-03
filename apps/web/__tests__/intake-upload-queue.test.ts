/**
 * The public intake upload queue (app/intake/[token]/intake-upload-queue.ts),
 * against a fake server that enforces the real public limits: a fixed
 * one-minute window of 20 requests per link, part registration idempotent per
 * index, and an upload URL per registration. Time is a fake clock that jumps,
 * so a ten-minute run of 200 files takes milliseconds.
 *
 * What these pin, in the words of the defect they replace: no selected file
 * may disappear; a refused registration leaves a visible, retryable entry; a
 * retry never makes a second part; Submit stays blocked while anything is not
 * uploaded.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";

import {
  IntakeRequestGate,
  IntakeUploadQueue,
  classifyIntakeFailure,
  describeRefusedSelection,
  type IntakeClock,
  type IntakeQueueTransport,
} from "../app/intake/[token]/intake-upload-queue";

// ---------------------------------------------------------------------------
// fakes
// ---------------------------------------------------------------------------

function jumpingClock(): IntakeClock & { t: number } {
  const c = {
    t: 1_000_000,
    now: () => c.t,
    sleep: async (ms: number, signal?: AbortSignal) => {
      if (signal?.aborted) return;
      c.t += Math.max(0, ms);
      await Promise.resolve();
    },
    random: () => 0.5,
  };
  return c;
}

type ServerPart = { partId: string; index: number; name: string; size: number; sha: string; stored: boolean };

function fakeServer(clock: IntakeClock, gate: IntakeRequestGate, opts: { perMinute?: number; sendHeaders?: boolean } = {}) {
  const perMinute = opts.perMinute ?? 20;
  let windowStart = -1;
  let used = 0;
  const parts = new Map<number, ServerPart>();
  const stats = { registerCalls: 0, refused429: 0, putCalls: 0, removeCalls: 0, created: 0 };
  let seq = 0;
  // Hooks a test can set to make one call misbehave.
  const hooks: {
    registerFails?: (index: number, call: number) => unknown | null;
    loseRegisterAnswer?: (index: number, call: number) => boolean;
    putFails?: (index: number, call: number) => unknown | null;
    loseUploadAnswer?: (index: number, call: number) => boolean;
  } = {};
  const callsByIndex = new Map<number, number>();
  const putsByIndex = new Map<number, number>();

  function admit(): void {
    const now = clock.now();
    if (windowStart < 0 || now - windowStart >= 60_000) {
      windowStart = now;
      used = 0;
    }
    if (used >= perMinute) {
      stats.refused429 += 1;
      const retryAfterSec = Math.max(1, Math.ceil((windowStart + 60_000 - now) / 1000));
      throw { code: "RATE_LIMITED", statusCode: 429, retryAfterSec };
    }
    used += 1;
    if (opts.sendHeaders !== false) {
      const remaining = perMinute - used;
      const reset = Math.ceil((windowStart + 60_000 - now) / 1000);
      gate.observe({
        get: (n: string) => (n === "ratelimit-remaining" ? String(remaining) : n === "ratelimit-reset" ? String(reset) : null),
      });
    }
  }

  const transport: IntakeQueueTransport = {
    hash: async (file) => `sha:${file.name}:${file.size}`,
    register: async ({ partIndex, file, checksumSha256Base64 }) => {
      stats.registerCalls += 1;
      const call = (callsByIndex.get(partIndex) ?? 0) + 1;
      callsByIndex.set(partIndex, call);
      admit();
      const injected = hooks.registerFails?.(partIndex, call);
      if (injected) throw injected;
      let p = parts.get(partIndex);
      if (p) {
        // RETURN_EXISTING: the same file at the same index is the same part.
        if (p.name !== file.name || p.sha !== checksumSha256Base64) throw { code: "PART_INDEX_TAKEN", statusCode: 409 };
      } else {
        seq += 1;
        stats.created += 1;
        p = { partId: `part-${seq}`, index: partIndex, name: file.name, size: file.size, sha: checksumSha256Base64, stored: false };
        parts.set(partIndex, p);
      }
      if (hooks.loseRegisterAnswer?.(partIndex, call)) throw { code: "NETWORK_ERROR", statusCode: 0 };
      return { partId: p.partId, putUrl: `put://${p.partId}/${call}` };
    },
    put: async ({ putUrl }) => {
      stats.putCalls += 1;
      const partId = putUrl.split("/")[2];
      const p = [...parts.values()].find((x) => x.partId === partId);
      if (!p) throw { status: 404 };
      const call = (putsByIndex.get(p.index) ?? 0) + 1;
      putsByIndex.set(p.index, call);
      const injected = hooks.putFails?.(p.index, call);
      if (injected) throw injected;
      p.stored = true;
      if (hooks.loseUploadAnswer?.(p.index, call)) throw { code: "NETWORK_ERROR", status: 0 };
    },
    remove: async (partId) => {
      stats.removeCalls += 1;
      admit();
      for (const [i, p] of parts) if (p.partId === partId) parts.delete(i);
    },
  };
  return { transport, parts, stats, hooks };
}

function files(n: number, prefix = "f", size = 100): File[] {
  return Array.from({ length: n }, (_, i) => new File([new Uint8Array(size)], `${prefix}-${i + 1}.png`, { type: "image/png" }));
}

function makeQueue(o: {
  maxFiles?: number;
  maxFileBytes?: number;
  maxSubmissionBytes?: number;
  perMinute?: number;
  sendHeaders?: boolean;
  allowedKinds?: string[];
  maxRateLimitWaits?: number;
} = {}) {
  const clock = jumpingClock();
  const gate = new IntakeRequestGate(clock, { reserve: 2, unknownBudgetPerMinute: 16, jitterMs: 0 });
  const server = fakeServer(clock, gate, { perMinute: o.perMinute, sendHeaders: o.sendHeaders });
  let closedWith: unknown = null;
  const queue = new IntakeUploadQueue({
    transport: server.transport,
    gate,
    clock,
    limits: {
      maxFiles: o.maxFiles ?? 50,
      maxFileBytes: o.maxFileBytes ?? 1024 ** 3,
      maxSubmissionBytes: o.maxSubmissionBytes ?? 1024 ** 3,
      allowedKinds: o.allowedKinds ?? [],
    },
    maxRateLimitWaits: o.maxRateLimitWaits,
    describe: (err) => String((err as { code?: string })?.code ?? "error"),
    onLinkClosed: (err) => {
      closedWith = err;
    },
    onChange: () => {},
  });
  return { queue, server, clock, gate, closed: () => closedWith };
}

async function settle(queue: IntakeUploadQueue, rounds = 50_000): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    const busy = queue.entries().some((e) => ["queued", "registering", "waiting", "uploading"].includes(e.state));
    if (!busy) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("queue did not settle");
}

function assertNoDuplicateIndexes(queue: IntakeUploadQueue): void {
  const idx = queue.entries().map((e) => e.partIndex);
  assert.equal(new Set(idx).size, idx.length, "two entries share a part index");
}

// ---------------------------------------------------------------------------
// the failures this replaces
// ---------------------------------------------------------------------------

test("25 files at once under a 20/min limit: every file uploads, none is lost", async () => {
  const { queue, server } = makeQueue({ maxFiles: 50 });
  const r = queue.add(files(25));
  assert.equal(r.added.length, 25);
  assert.equal(r.refused.length, 0);
  await settle(queue);
  const c = queue.counts();
  assert.deepEqual(c, { selected: 25, ready: 25, inProgress: 0, waiting: 0, failed: 0 });
  assert.equal(server.parts.size, 25);
  assert.equal(server.stats.created, 25, "exactly one part per file");
  assert.equal(server.stats.refused429, 0, "the stated budget was obeyed, not discovered");
  assert.equal(queue.blocksSubmit(), false);
  assertNoDuplicateIndexes(queue);
});

test("200 files on a 200-file link: all 200 upload, at the server's pace", async () => {
  const { queue, server, clock } = makeQueue({ maxFiles: 200 });
  const t0 = clock.now();
  queue.add(files(200));
  await settle(queue);
  assert.equal(queue.counts().ready, 200);
  assert.equal(server.stats.created, 200);
  assert.equal(new Set([...server.parts.values()].map((p) => p.name)).size, 200, "200 distinct files");
  // 200 registrations at <=18 a minute (2 kept in reserve) take ten minutes or more.
  assert.ok(clock.now() - t0 >= 10 * 60_000, `took ${(clock.now() - t0) / 1000}s`);
});

test("without budget headers the queue still delivers everything (429 + Retry-After)", async () => {
  const { queue, server } = makeQueue({ maxFiles: 50, sendHeaders: false });
  queue.add(files(30));
  await settle(queue);
  assert.equal(queue.counts().ready, 30);
  assert.equal(server.stats.created, 30);
});

test("retry exhaustion leaves a visible failed entry with Retry, and Retry finishes it", async () => {
  const { queue, server } = makeQueue({ maxFiles: 10, maxRateLimitWaits: 2 });
  // Every registration of index 0 is refused as rate limited, three times.
  server.hooks.registerFails = (i, call) => (i === 0 && call <= 3 ? { code: "RATE_LIMITED", statusCode: 429, retryAfterSec: 5 } : null);
  queue.add(files(3));
  await settle(queue);
  const first = queue.entries()[0]!;
  assert.equal(first.state, "failed");
  assert.equal(first.retryable, true);
  assert.equal(queue.counts().ready, 2, "the other files were not held up");
  assert.equal(queue.blocksSubmit(), true, "a failed file blocks Submit");
  queue.retry(first.localId);
  await settle(queue);
  assert.equal(queue.counts().ready, 3);
  assert.equal(server.stats.created, 3, "the retry reused its part — no duplicate");
});

test("a lost registration answer is retried with the same index: one part, not two", async () => {
  const { queue, server } = makeQueue();
  server.hooks.loseRegisterAnswer = (i, call) => i === 0 && call === 1;
  queue.add(files(2));
  await settle(queue);
  assert.equal(queue.counts().ready, 2);
  assert.equal(server.stats.created, 2);
  assert.equal(server.parts.get(0)!.stored, true);
});

test("a lost upload answer is re-sent to the same part (no second registration)", async () => {
  const { queue, server } = makeQueue();
  server.hooks.loseUploadAnswer = (i, call) => i === 1 && call === 1;
  queue.add(files(2));
  await settle(queue);
  assert.equal(queue.counts().ready, 2);
  assert.equal(server.stats.created, 2);
  assert.equal(server.stats.registerCalls, 2, "the upload was retried without registering again");
});

test("an upload that keeps failing is failed with Retry; Retry re-sends without a new part", async () => {
  const { queue, server } = makeQueue();
  server.hooks.putFails = (i, call) => (i === 0 && call <= 5 ? { status: 500, code: "UPLOAD_FAILED" } : null);
  queue.add(files(1));
  await settle(queue);
  const e = queue.entries()[0]!;
  assert.equal(e.state, "failed");
  assert.equal(e.retryable, true);
  queue.retry(e.localId);
  await settle(queue);
  assert.equal(queue.entries()[0]!.state, "uploaded");
  assert.equal(server.stats.created, 1);
});

test("an expired upload URL (403) is renewed by registering the SAME index", async () => {
  const { queue, server } = makeQueue();
  server.hooks.putFails = (i, call) => (i === 0 && call === 1 ? { status: 403, code: "UPLOAD_URL_REFUSED" } : null);
  queue.add(files(1));
  await settle(queue);
  assert.equal(queue.entries()[0]!.state, "uploaded");
  assert.equal(server.stats.created, 1);
  assert.equal(server.stats.registerCalls, 2);
});

test("the cap is per submission and cumulative across selections; extra files are named", () => {
  const { queue } = makeQueue({ maxFiles: 10 });
  const first = queue.add(files(6, "a"));
  assert.equal(first.added.length, 6);
  const second = queue.add(files(6, "b"));
  assert.equal(second.added.length, 4);
  assert.deepEqual(second.refused.map((r) => r.name), ["b-5.png", "b-6.png"]);
  assert.ok(second.refused.every((r) => r.reason === "limit"));
  const lines = describeRefusedSelection(second.refused, { maxFiles: 10, maxFileBytesText: "1 GiB", remainingBytesText: "1 GiB" });
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /limited to 10 files: "b-5\.png", "b-6\.png"/);
});

test("11 at once on a 10-file link: ten added, the eleventh named", () => {
  const { queue } = makeQueue({ maxFiles: 10 });
  const r = queue.add(files(11));
  assert.equal(r.added.length, 10);
  assert.deepEqual(r.refused, [{ name: "f-11.png", reason: "limit" }]);
});

test("files with the same name are separate entries with separate indexes", async () => {
  const { queue, server } = makeQueue();
  const same = [new File([new Uint8Array(10)], "IMG.jpg", { type: "image/jpeg" }), new File([new Uint8Array(20)], "IMG.jpg", { type: "image/jpeg" })];
  queue.add(same);
  await settle(queue);
  assert.equal(queue.counts().ready, 2);
  assertNoDuplicateIndexes(queue);
  assert.equal(server.stats.created, 2);
});

test("byte limits: a file over the per-file limit and a file over what is left are not added", () => {
  const { queue } = makeQueue({ maxFileBytes: 1000, maxSubmissionBytes: 1500 });
  const r = queue.add([...files(1, "big", 1001), ...files(1, "a", 900), ...files(1, "b", 700)]);
  assert.deepEqual(
    r.refused.map((x) => [x.name, x.reason]),
    [
      ["big-1.png", "file_too_large"],
      ["b-1.png", "submission_bytes"],
    ],
  );
  assert.equal(r.added.length, 1);
});

test("a wrong type is refused at selection; a file refused by the server fails alone", async () => {
  const { queue, server } = makeQueue({ allowedKinds: ["PHOTO"] });
  const r = queue.add([new File([new Uint8Array(5)], "notes.pdf", { type: "application/pdf" }), ...files(2)]);
  assert.deepEqual(r.refused, [{ name: "notes.pdf", reason: "type" }]);
  server.hooks.registerFails = (i) => (i === 0 ? { code: "FILE_VALIDATION_BLOCKED", statusCode: 415 } : null);
  await settle(queue);
  const [a, b] = queue.entries();
  assert.equal(a!.state, "failed");
  assert.equal(a!.retryable, false, "a refusal of the file is not retried");
  assert.equal(b!.state, "uploaded");
});

test("a closed link stops the queue: nothing more is sent, nothing is left 'uploading'", async () => {
  const { queue, server, closed } = makeQueue({ maxFiles: 10 });
  server.hooks.registerFails = (i) => (i === 2 ? { code: "LINK_REVOKED", statusCode: 410 } : null);
  queue.add(files(6));
  await settle(queue);
  assert.ok(closed(), "the page was told the link closed");
  assert.equal(queue.isClosed(), true);
  const states = queue.entries().map((e) => e.state);
  assert.ok(states.every((s) => s === "uploaded" || s === "failed"), states.join(","));
  assert.ok(queue.entries().filter((e) => e.state === "failed").every((e) => !e.retryable));
  const calls = server.stats.registerCalls;
  queue.add(files(1, "late"));
  await settle(queue);
  assert.equal(server.stats.registerCalls, calls, "nothing was sent after the close");
});

test("removing a queued file releases its slot; removing one mid-registration deletes its part", async () => {
  const { queue, server } = makeQueue({ maxFiles: 3 });
  // Hold index 0's registration until the test lets it go.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const original = server.transport.register;
  // Both workers are held on indexes 0 and 1, so index 2 stays queued.
  server.transport.register = async (input) => {
    if (input.partIndex <= 1) await held;
    return original(input);
  };
  queue.add(files(3));
  await new Promise((r) => setImmediate(r));
  const [first, , third] = queue.entries();
  // The third is still queued (concurrency 2): removing it frees a slot at once.
  assert.equal(third!.state, "queued");
  assert.equal(await queue.remove(third!.localId), true);
  assert.equal(queue.remainingSlots(), 1);
  // The first is mid-registration: remove it, then let its answer arrive late.
  const removing = queue.remove(first!.localId);
  release();
  assert.equal(await removing, true);
  await settle(queue);
  assert.equal(queue.entries().length, 1, "the late answer did not bring the file back");
  assert.equal(server.parts.has(0), false, "its registered part was deleted on the server");
  assert.ok(server.stats.removeCalls >= 1);
  assert.equal(queue.counts().ready, 1);
});

test("Submit is blocked while anything is queued, waiting, uploading or failed", async () => {
  const { queue } = makeQueue();
  assert.equal(queue.blocksSubmit(), false);
  queue.add(files(2));
  assert.equal(queue.blocksSubmit(), true);
  await settle(queue);
  assert.equal(queue.blocksSubmit(), false);
});

test("classification: 429 waits, network/5xx retries, file refusals fail one file, closed links stop", () => {
  assert.equal(classifyIntakeFailure({ code: "RATE_LIMITED", statusCode: 429 }), "rate_limited");
  assert.equal(classifyIntakeFailure({ statusCode: 429 }), "rate_limited");
  assert.equal(classifyIntakeFailure({ code: "NETWORK_ERROR", statusCode: 0 }), "transient");
  assert.equal(classifyIntakeFailure({ code: "SERVER_BUSY", statusCode: 503 }), "transient");
  assert.equal(classifyIntakeFailure({ code: "INTERNAL_ERROR", statusCode: 500 }), "transient");
  assert.equal(classifyIntakeFailure({ code: "MAX_FILES_REACHED", statusCode: 409 }), "file_refused");
  assert.equal(classifyIntakeFailure({ code: "EVIDENCE_TOO_LARGE", statusCode: 413 }), "file_refused");
  assert.equal(classifyIntakeFailure({ code: "LINK_REVOKED", statusCode: 410 }), "link_closed");
  assert.equal(classifyIntakeFailure({ code: "INVALID_OR_EXPIRED_LINK", statusCode: 410 }), "link_closed");
  assert.equal(classifyIntakeFailure({ code: "SUBMISSION_EXPIRED", statusCode: 409 }), "link_closed");
});

test("the gate holds every request through a Retry-After, then lets them go", async () => {
  const clock = jumpingClock();
  const gate = new IntakeRequestGate(clock, { reserve: 0, unknownBudgetPerMinute: 1000, jitterMs: 0 });
  gate.blockFor(30);
  assert.equal(gate.waitMs(), 30_000);
  const t0 = clock.now();
  assert.equal(await gate.acquire(undefined), true);
  assert.ok(clock.now() - t0 >= 30_000);
});
