/**
 * THE CUSTODY GUARD FOR DIRECT CAPTURE.
 *
 * Sealing a direct-capture session reserves an Evidence record BEFORE the
 * first part is uploaded and completes it LAST. A failure anywhere between the
 * two leaves a reserved, custody-logged record with nothing in it —
 * `discardDirectCaptureSession`'s own docstring calls it "a custody-logged,
 * empty record in the owner's library".
 *
 * `/capture` has always released it on failure (capture.tsx:697, :744). The
 * two screen-capture surfaces did not, so every failed screen capture left one
 * and nothing in the product ever removed it. That is the F-08 defect with
 * teeth: not a second domain model — `openDirectCaptureSession` writes to the
 * same CaptureSession table and the status enum spans both flows
 * (schema.prisma:3583) — but one lifecycle that two surfaces only half
 * implemented.
 *
 * These tests drive the real `sealDirectCapture` against a stubbed transport,
 * and assert on the REQUESTS. A seal that fails must release; a seal that
 * succeeds must not.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const HERE = dirname(fileURLToPath(import.meta.url));

/** Requests the real module made through apiFetch, in order. */
let requests = [];
/** Path fragments that should answer with a failure. */
let failing = new Set();

const compile = (file) =>
  ts.transpileModule(readFileSync(resolve(HERE, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;

/*
 * `./api` is replaced by a RECORDING apiFetch rather than the whole HTTP
 * stack. What is under test is which request the rule makes and whether the
 * original error survives — not how a response is parsed, which api.ts has its
 * own tests for. The path itself is still built by the real
 * `discardDirectCaptureSession`.
 */
globalThis.__record = (path, init) => {
  requests.push({ path, method: init?.method ?? "GET" });
  if ([...failing].some((f) => path.includes(f))) throw new Error("transport refused");
  return { result: { discarded: true, releasedEvidenceId: "ev-1" } };
};

const API_STUB =
  "data:text/javascript," +
  encodeURIComponent(
    "export const apiFetch = async (path, init) => globalThis.__record(path, init);",
  );

// `./upload-utils` drives expo-file-system and cannot load under node; nothing
// in this file reaches it, so it is stubbed rather than compiled.
const UPLOAD_STUB =
  "data:text/javascript," +
  encodeURIComponent(
    "export const computeFileIntegrityBase64 = async () => ({});\nexport const uploadWithPut = async () => {};",
  );

const ACQUISITION_URL =
  "data:text/javascript," + encodeURIComponent(compile("../src/capture/screen-acquisition.ts"));

// AUD-005 — the real request deadlines and retry rule (no imports of their own).
const RETRY_URL = "data:text/javascript," + encodeURIComponent(compile("../src/capture/capture-retry.ts"));

const src = compile("../src/direct-capture.ts")
  .replace('from "./capture/capture-retry"', `from "${RETRY_URL}"`)
  .replace('from "./capture/screen-acquisition"', `from "${ACQUISITION_URL}"`)
  .replace(/from ["']\.\/api["']/g, `from "${API_STUB}"`)
  .replace(/from ["']\.\/upload-utils["']/g, `from "${UPLOAD_STUB}"`);
const mod = await import(`data:text/javascript,${encodeURIComponent(src)}`);

const SESSION = { captureSessionId: "cs-1", nonce: "n", expiresAtUtc: null, deviceBound: false };

beforeEach(() => {
  requests = [];
  failing = new Set();
});

const discards = () =>
  requests.filter(
    (r) => r.method === "POST" && r.path === "/v1/capture/direct-sessions/cs-1/discard",
  );

test("a seal that succeeds releases nothing", () => {
  return mod.sealDirectCapture(SESSION, async () => "sealed").then((out) => {
    assert.equal(out, "sealed");
    assert.deepEqual(discards(), [], "a successful seal must not discard its own session");
  });
});

test("a seal that FAILS releases the reservation", async () => {
  // THE REGRESSION. Without this the failure leaves a reserved, custody-logged
  // Evidence record that nothing in the product ever removes.
  await assert.rejects(
    () =>
      mod.sealDirectCapture(SESSION, async () => {
        throw new Error("upload failed");
      }),
    /upload failed/,
  );
  assert.equal(discards().length, 1, "a failed seal must release its reservation");
});

test("the original error survives — the caller is told the capture failed", async () => {
  // Not that the cleanup failed. A caller that learned only about the discard
  // would report the wrong thing to the person who was standing there.
  await assert.rejects(
    () =>
      mod.sealDirectCapture(SESSION, async () => {
        throw new Error("the distinctive original reason");
      }),
    /the distinctive original reason/,
  );
});

test("a release that itself fails does not mask the capture failure", async () => {
  failing.add("/discard");
  await assert.rejects(
    () =>
      mod.sealDirectCapture(SESSION, async () => {
        throw new Error("the distinctive original reason");
      }),
    /the distinctive original reason/,
  );
  assert.equal(discards().length, 1, "the release is still attempted");
});

test("the discard is addressed to the session's own route", async () => {
  await assert.rejects(
    () => mod.sealDirectCapture(SESSION, async () => { throw new Error("x"); }),
    /x/,
  );
  assert.equal(discards()[0].path, "/v1/capture/direct-sessions/cs-1/discard");
});

/* ------------------------------- every direct surface obeys the rule ----- */

test("every surface that seals a direct capture goes through the rule", () => {
  // A rule that works proves nothing if a surface does not use it. These are
  // the three places a direct-capture session is sealed; /capture has always
  // released on failure, and the other two are why this file exists.
  const read = (rel) => readFileSync(resolve(HERE, rel), "utf8");

  // UC-2 (AUD-005, 2026-10-15): a screen staging KEEPS its session on a
  // RETRYABLE failure (network, timeout, 5xx) so the only copy of the frames is
  // not destroyed by one dropped connection, and RELEASES it through the
  // primitive on a terminal refusal — the rule, split by the one classifier.
  const screen = read("../src/screen-capture.ts");
  // C-03 (2026-11-14): an ended sign-in or a plan/storage refusal (HELD) keeps it too; only TERMINAL releases.
  assert.match(screen, /if \(classifyCaptureError\(err\) !== "TERMINAL"\) \{\s*(?:\/\/[^\n]*\n\s*)+throw new ScreenStagingError\(err, true, state\);/);
  assert.match(screen, /if \(state\.session\) await discardDirectCaptureSession\(state\.session\)\.catch\(\(\) => undefined\);\s*await discardScreenCaptureFiles\(state\.result\);\s*throw new ScreenStagingError\(err, false, null\);/);
  // UC-3/UC-5 (UC-STR-001 / UC-STR-004, 2026-09-30): a continuous recording's
  // segments are uploaded and verified WHILE it records, so a staging failure
  // KEEPS the session (retry) instead of releasing every verified segment —
  // and every other exit from an opened session (Discard, Try Again, a start
  // failure) releases it through the primitive.
  const continuous = read("../app/(stack)/continuous-capture.tsx");
  // PRO-NB-03: the primitive is reached through the release-or-keep rule.
  assert.match(continuous, /const releaseSession = useCallback\(async \(\) => \{[\s\S]*?releaseDirectSessionOrKeep\(active\.session, active\.evidenceId, \{ discard: discardDirectCaptureSession/);
  assert.match(continuous, /const reset = useCallback\(async \(\) => \{[\s\S]*?await releaseSession\(\)/);

  // /capture releases through the primitive directly, in its own failure and
  // discard paths. Either route to the release is fine; having none is not.
  assert.match(read("../app/(stack)/capture.tsx"), /discardDirectCaptureSession\(/);
});

test("only the canonical surface finalizes — the screens stage", () => {
  /*
   * F-08. This used to assert that all three surfaces said "Finish & Sign",
   * which was the best available guard while all three FINISHED. The screens
   * no longer do: they acquire, upload and stage, and the one finalization is
   * Capture's.
   *
   * So the invariant is stronger now, and this asserts the stronger one —
   * a screen that called a completion route would be the second ending
   * growing back.
   */
  const read = (rel) => readFileSync(resolve(HERE, rel), "utf8");
  // Comments DISCUSS the completion routes — that is what they are for. The
  // question is whether the code calls one, so the prose is stripped first.
  const code = (rel) =>
    read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

  for (const file of [
    "../app/(stack)/screen-capture.tsx",
    "../app/(stack)/continuous-capture.tsx",
    "../src/screen-capture.ts",
    "../src/continuous-capture.ts",
  ]) {
    const src = code(file);
    assert.ok(
      !/screen-complete|continuous-complete|completeDirectCapture\s*\(/.test(src),
      `${file} completes a session itself — finalization belongs to Capture`,
    );
    assert.ok(!/Finalize Evidence/.test(src), `${file} still calls it "Finalize Evidence"`);
    assert.ok(!/"Evidence saved\./.test(src), `${file} still says "Evidence saved."`);
  }

  // The canonical surface is the only one that completes, and it does so
  // through the one function that picks the route by acquisition.
  const capture = read("../app/(stack)/capture.tsx");
  assert.match(capture, /completeAcquisition\(activeSession, acquisitionRef\.current\)/);

  // And the screens say what they actually did — and stay on a review state
  // (decision 3) instead of redirecting at once.
  for (const file of [
    "../app/(stack)/screen-capture.tsx",
    "../app/(stack)/continuous-capture.tsx",
  ]) {
    assert.match(read(file), /review and finish it in Capture/);
    assert.match(read(file), /label=\{mobileCopy\("Review in Capture"\)\}/);
    assert.match(read(file), /label=\{mobileCopy\("Capture another"\)\}/);
  }
});

// PRO-NB-04 — the seal request is time-bounded and retried: a lost answer is
// asked again (the server answers a bound session idempotently), and a terminal
// refusal is not repeated.
test("PRO-NB-04: a seal whose first answer is lost is retried and returns the sealed record", async () => {
  let lost = 1;
  const prev = globalThis.__record;
  globalThis.__record = (path, init) => {
    requests.push({ path, method: init?.method ?? "GET" });
    if (path.endsWith("/complete") && lost > 0) {
      lost -= 1;
      throw new Error("the connection dropped");
    }
    return { result: { evidenceId: "ev-sealed", alreadyBound: true } };
  };
  try {
    const out = await mod.completeAcquisition(SESSION, null);
    assert.equal(out.evidenceId, "ev-sealed");
    assert.equal(requests.filter((r) => r.path === "/v1/capture/direct-sessions/cs-1/complete").length, 2);
  } finally {
    globalThis.__record = prev;
  }
});

test("PRO-NB-04: a terminal seal refusal is not repeated", async () => {
  const prev = globalThis.__record;
  globalThis.__record = (path, init) => {
    requests.push({ path, method: init?.method ?? "GET" });
    throw Object.assign(new Error("refused"), { statusCode: 409, code: "CAPTURE_DIGEST_MISMATCH" });
  };
  try {
    await assert.rejects(() => mod.sealRequest("/v1/capture/direct-sessions/cs-1/complete", {}, { attempts: 4, baseDelayMs: 1, maxDelayMs: 1, maxRetryAfterMs: 1, sleep: async () => {} }));
    assert.equal(requests.length, 1);
  } finally {
    globalThis.__record = prev;
  }
});

// PRO-NB-09 — the draft is bound at reservation; an API that does not know the
// field (strict body → 400) still reserves, unbound.
test("PRO-NB-09: the reservation names the draft; an older API's 400 falls back to an unbound reservation", async () => {
  const bodies = [];
  const bound = await mod.reserveDirectCaptureEvidenceForDraft(SESSION, { type: "PHOTO", mimeType: "image/jpeg", deviceTimeIso: "x" }, "draft-1", async (path, init) => {
    bodies.push(JSON.parse(init.body));
    return { evidence: { evidenceId: "ev-1", draftBound: true } };
  });
  assert.deepEqual(bound, { evidenceId: "ev-1", draftBound: true });
  assert.equal(bodies[0].captureDraftId, "draft-1");

  bodies.length = 0;
  const old = await mod.reserveDirectCaptureEvidenceForDraft(SESSION, { type: "PHOTO", mimeType: "image/jpeg", deviceTimeIso: "x" }, "draft-1", async (path, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.captureDraftId) throw Object.assign(new Error("Validation failed"), { statusCode: 400 });
    return { evidence: { evidenceId: "ev-2" } };
  });
  assert.deepEqual(old, { evidenceId: "ev-2", draftBound: false });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].captureDraftId, undefined);
});

// PRO-NBC-02 — the keep-alive adopts the server's slid expiry and is never fatal.
test("PRO-NBC-02: the heartbeat adopts the server expiry; an API without the route is not an error", async () => {
  const session = { ...SESSION, expiresAtUtc: "2026-01-01T00:00:00.000Z" };
  const ok = await mod.touchDirectCaptureSession(session, async () => ({ session: { expiresAtUtc: "2026-01-01T01:00:00.000Z" } }));
  assert.equal(ok, true);
  assert.equal(session.expiresAtUtc, "2026-01-01T01:00:00.000Z");
  const missing = await mod.touchDirectCaptureSession(session, async () => {
    throw Object.assign(new Error("not found"), { statusCode: 404 });
  });
  assert.equal(missing, false);
});
