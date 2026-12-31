/**
 * Phase 3 — canonical safe-error layer (pure). Covers every backend envelope
 * variant + the classification/redaction contract. Transpile-and-import.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import ts from "typescript";

const HERE = dirname(fileURLToPath(import.meta.url));

/*
 * THE SHARED DICTIONARY, INLINED — because a data URL cannot resolve a bare
 * specifier.
 *
 * This module imports `@proovra/shared` — the ROOT, because Metro does not
 * transpile-and-import idiom these pure tests use loads the result as a data
 * URL, from which "@proovra/..." is not resolvable at all. Inlining the REAL
 * built module as a nested data URL keeps one authority: the codes asserted
 * below are the ones the product ships, not a fixture written to match.
 */
const dictionarySrc = readFileSync(
  resolve(HERE, "../../../packages/shared/dist/user-facing-errors.js"),
  "utf8",
);
const dictionaryUrl = `data:text/javascript,${encodeURIComponent(dictionarySrc)}`;

const src = readFileSync(resolve(HERE, "../src/errors/safe-error.ts"), "utf8").replace(
  '"@proovra/shared"',
  JSON.stringify(dictionaryUrl),
);
const js = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { toSafeUserError, isAuthError, isLegalGate } = await import(
  `data:text/javascript,${encodeURIComponent(js)}`
);

test("401 → auth (session ended), no raw backend string leaked", () => {
  const e = toSafeUserError({ status: 401, error: { code: "UNAUTHENTICATED", message: "jwt expired at ...", requestId: "req_1" } });
  assert.equal(e.kind, "auth");
  assert.equal(e.requestId, "req_1");
  assert.ok(!/jwt expired/.test(e.message), "must not surface the raw server string");
  assert.ok(isAuthError({ statusCode: 401 }));
});

test("428 / LEGAL_REACCEPT_REQUIRED → legal with missingPolicies", () => {
  const e = toSafeUserError({
    status: 428,
    code: "LEGAL_REACCEPT_REQUIRED",
    details: { missingPolicies: ["terms", "privacy"] },
  });
  assert.equal(e.kind, "legal");
  assert.deepEqual(e.missingPolicies, ["terms", "privacy"]);
  assert.ok(isLegalGate({ error: { code: "LEGAL_REACCEPT_REQUIRED" } }));
});

test("Fastify-flat envelope {error,message,statusCode} is understood", () => {
  const e = toSafeUserError({ error: "Forbidden", message: "no access to team", statusCode: 403 });
  assert.equal(e.kind, "forbidden");
  // 403 message is safe/useful → surfaced
  assert.equal(e.status, 403);
});

test("400 INVALID_INPUT answers with the product's sentence, and the FIELDS", () => {
  // CHANGED DELIBERATELY. This used to render the server's own summary, and
  // that summary is not written for a person: `server.ts` composes it as
  // "Invalid input: <root> — Too big: expected number to be <=100". The
  // product's sentence is the summary now, and `fields[]` — which the same
  // handler bounds to five entries of path + message — is what a form renders
  // beside the input that is actually wrong.
  const e = toSafeUserError({
    status: 400,
    error: {
      code: "INVALID_INPUT",
      message: "Invalid input: email — Required",
      fields: [{ path: "email", code: "invalid_type", message: "Required" }],
    },
  });
  assert.equal(e.kind, "input");
  assert.equal(e.explained, true, "INVALID_INPUT is in the shared dictionary");
  assert.ok(!/<root>|expected number/.test(e.message), "no zod shape reaches a person");
  assert.deepEqual(e.fields, [{ path: "email", message: "Required" }]);
});

test("a code the dictionary knows is answered by the PRODUCT, not by its status", () => {
  // THE DEFECT THIS CLOSES. Native classified by status alone, so every 409
  // — evidence locked, already finalized, a session already reserved — read
  // "Something went wrong. Please try again." about something retrying can
  // never fix, and every 403 read as a permission problem even when it was a
  // plan limit.
  const locked = toSafeUserError({ status: 409, error: { code: "EVIDENCE_LOCKED" } });
  assert.equal(locked.explained, true);
  assert.ok(!/Please try again/i.test(locked.message), locked.message);

  const plan = toSafeUserError({ status: 403, error: { code: "STORAGE_LIMIT_REACHED" } });
  assert.equal(plan.explained, true);
  assert.notEqual(plan.message, "You don't have access to this.");
});

test("an UNMAPPED code still gets safe copy, never a raw server string", () => {
  const e = toSafeUserError({
    status: 409,
    error: { code: "SOME_NEW_CODE_NOBODY_MAPPED", message: "constraint violation on evidence_pkey" },
  });
  assert.equal(e.explained, false);
  assert.ok(!/constraint violation/.test(e.message));
});

test("transport failure (TypeError) → network, not invalid credentials", () => {
  const e = toSafeUserError(new TypeError("Network request failed"));
  assert.equal(e.kind, "network");
});

test("5xx → server, generic safe copy only", () => {
  const e = toSafeUserError({ status: 500, error: { message: "stacktrace: at db.query", requestId: "r9" } });
  assert.equal(e.kind, "server");
  assert.ok(!/stacktrace/.test(e.message));
  assert.equal(e.requestId, "r9");
});

test("bare unknown object with no status/code ≈ network (offline), never a crash", () => {
  const e = toSafeUserError({});
  assert.equal(e.kind, "network");
  assert.equal(typeof e.message, "string");
});

test("an unmapped refusal (409/422) is the web 4xx bucket, not 'Please try again'", () => {
  for (const status of [409, 422]) {
    const s = toSafeUserError({ status, error: { code: "SOMETHING_UNMAPPED", message: "internal detail" } });
    assert.equal(s.title, "We couldn’t complete that action");
    assert.equal(s.message, "Please review your input and try again.");
  }
  // 5xx keeps its own bucket.
  assert.equal(toSafeUserError({ status: 503 }).message, "We hit a problem on our side. Please try again.");
});

test("a bare 429 is the rate-limit answer (web fromStatus(429)), never the 4xx review sentence", () => {
  const e = toSafeUserError({ status: 429 });
  assert.equal(e.message, "Please wait a moment and try again.");
});

test("a declined output request shows the server's own reason (a trusted server-message code)", () => {
  const e = toSafeUserError({
    status: 409,
    code: "OUTPUT_ACTION_UNAVAILABLE",
    message: "The stored report could not be verified, so it will not be reused.",
  });
  assert.equal(e.message, "The stored report could not be verified, so it will not be reused.");
  assert.equal(e.title, "This action isn't available");
  // A code NOT on the trusted list never leaks its message.
  const other = toSafeUserError({ status: 409, code: "SOMETHING_ELSE", message: "internal detail at db.ts:42" });
  assert.ok(!/db\.ts/.test(other.message));
  // The transport placeholder is never shown as a reason.
  const synthetic = toSafeUserError({ status: 409, code: "OUTPUT_ACTION_UNAVAILABLE", message: "HTTP 409: API error" });
  assert.notEqual(synthetic.message, "HTTP 409: API error");
});

/* ------------------------------------------- what reaches the screen */

test("a flat { error } reason is a code, and a 429 still reads as the rate limit", () => {
  const safe = toSafeUserError({ statusCode: 429, code: "rate_limited", body: { error: "rate_limited" } });
  assert.equal(safe.explained, true);
  assert.match(safe.title + safe.message, /too many|wait|moment|try again/i);
  assert.equal(safe.code, "rate_limited");
});

test("the request id stays out of the sentence and in its own field", () => {
  const safe = toSafeUserError({ statusCode: 403, code: "FORBIDDEN_THING", requestId: "req_9", message: "You cannot do that here. (requestId: req_9)" });
  assert.equal(safe.message, "You cannot do that here.");
  assert.equal(safe.requestId, "req_9");
});

test("the transport's placeholder is not a sentence", () => {
  const safe = toSafeUserError({ statusCode: 403, requestId: "r", message: "HTTP 403: API error (requestId: r)" });
  assert.equal(safe.message, "You don't have access to this.");
});

test("a machine reason in the message slot is not shown", () => {
  assert.equal(toSafeUserError({ statusCode: 400, message: "invalid_body" }).message, "Some information looks incorrect. Please review and try again.");
  assert.equal(toSafeUserError({ statusCode: 404, error: "factor_not_found" }).message, "This item is no longer available.");
  assert.equal(toSafeUserError({ statusCode: 403, message: "Not a member of this workspace" }).message, "Not a member of this workspace");
});

test("German generic errors preserve classification and request identity", () => {
  const prior = globalThis.__PROOVRA_LOCALE;
  try {
    globalThis.__PROOVRA_LOCALE = "de";
    const result = toSafeUserError({status: 401, error: {requestId: "req_locale"}});
    assert.equal(result.kind, "auth");
    assert.equal(result.title, "Sitzung beendet");
    assert.equal(result.requestId, "req_locale");
    assert.equal(toSafeUserError({status: 500}).title, "Ein Fehler ist aufgetreten");
  } finally {
    if (prior === undefined) delete globalThis.__PROOVRA_LOCALE;
    else globalThis.__PROOVRA_LOCALE = prior;
  }
});
