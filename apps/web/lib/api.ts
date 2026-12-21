import {
  MIN_CLIENT_CONTRACT_HEADER,
  ROUTE_EPOCH_HEADER,
  observeContractHeader,
  observeMinClientHeader,
  observeRouteEpochHeader,
} from "./contract-skew";
import { LEGAL_REACCEPT_REQUIRED_EVENT, SESSION_EXPIRED_EVENT } from "./session-events";
import {
  isPlatformReverificationRequired,
  requestPlatformReverification,
} from "./admin/platform-reverification";

const DEFAULT_API_BASE = "https://api.proovra.com";
const RAW_API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? DEFAULT_API_BASE;
const API_BASE = RAW_API_BASE.replace(/\/+$/, "");

/**
 * THE API ORIGIN — one authority.
 *
 * AUDIT-002/AUDIT-003 (2026-08-15): this used to be module-private, so callers
 * that cannot use `apiFetch` (binary downloads, the unauthenticated citizen
 * capture flow) either re-derived the base inline — duplicating the production
 * default, which then has to be changed in two places — or, worse, issued a
 * RELATIVE `fetch("/v1/…")`.
 *
 * A relative call is not a style preference: the browser resolves it against the WEB
 * origin, and there is no `/v1` rewrite in next.config, so it 404s against Next
 * and never reaches the API at all. Three call sites were doing exactly that.
 *
 * Callers that need the raw origin must read it HERE.
 */
export function apiBaseUrl(): string {
  return API_BASE;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    requestId?: string;
    timestamp: string;
    details?: Record<string, unknown>;
    /**
     * PHASE 13 §2 — NEW-032. Routes attach ACTIONABLE fields beside the code
     * that no fixed shape can enumerate: `methods` on a step-up challenge,
     * `plan` on a billing wall, `blockers` on a refused closure. Dropping
     * them left the component with a code it could not act on — a step-up
     * panel that knows it must re-prompt but not with which factor.
     *
     * Whatever the server sent alongside the code is preserved verbatim; the
     * named fields above stay authoritative where both exist.
     */
    [extra: string]: unknown;
  };
}

export class ApiError extends Error {
  code: string;
  statusCode: number;
  requestId?: string;
  details?: Record<string, unknown>;
  /** Seconds a refusal asked the caller to wait (Retry-After), when it said. */
  retryAfterSec?: number;
  /**
   * The normalized error envelope this error was built from.
   *
   * PHASE 13 §2 — NEW-030. Sixteen call sites across the app branch on
   * `err.body?.error?.code` — the settings privacy panel's
   * `export_request_active`, the workspace-closure card's confirmation-phrase
   * message, the reviewer-ops and workflows consoles, the SIU worklist, and the
   * SHARED `extractStepUp()` that every step-up flow re-drives on. `body` was
   * never assigned, so `err.body` was `undefined` at every one of them: the
   * specific, actionable message was silently replaced by the generic fallback,
   * and a step-up challenge that should have re-prompted simply failed.
   *
   * It is the SAME object the code/message/details fields are read from, so
   * there is no second shape to keep in sync.
   */
  body: ApiErrorResponse;

  constructor(response: ApiErrorResponse, statusCode: number) {
    super(response.error.message);
    this.code = response.error.code;
    this.statusCode = statusCode;
    this.requestId = response.error.requestId;
    this.details = response.error.details;
    this.body = response;
    this.name = "ApiError";
  }
}

type GenericApiError = Error & {
  code?: string;
  statusCode?: number;
  requestId?: string;
  details?: Record<string, unknown>;
  /** A flat `{ error: "<reason>" }` body's reason. Control flow, never shown. */
  flatReason?: string;
  /** Seconds a refusal asked the caller to wait (Retry-After), when it said. */
  retryAfterSec?: number;
  /**
   * The same envelope an ApiError carries, so a branch on
   * `err.body?.error?.code` reads a flat refusal too. Twenty components branch
   * that way, and a flat route left all of them on their fallback.
   */
  body?: ApiErrorResponse;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

type ApiFetchOpts = {
  auth?: boolean;
  retryAuthOnce?: boolean;
  /**
   * Return the success body as the exact TEXT the server sent instead of
   * parsed JSON. For downloads whose bytes are the artifact (the account data
   * export, whose SHA-256 is shown to the person): re-serialising parsed JSON
   * is not guaranteed to reproduce those bytes.
   */
  rawText?: boolean;
  /**
   * PRO-NB-08 — THE PUBLIC TRANSPORT. For flows a person performs outside
   * their account (public verification): the request carries no bearer
   * token, no session cookie and no active-workspace header, is never
   * replayed as an authenticated request, and a 401 never ends the session.
   * A signed-in person who opens someone else's verification link sends
   * nothing that says who they are.
   */
  anonymous?: boolean;
  /**
   * Called with the response headers of every answer that arrived (success
   * or refusal), before the body is read. For a caller that paces itself by a
   * server-stated budget (the public intake page reads RateLimit-*); advisory,
   * so a throwing callback never turns a delivered answer into a failure.
   */
  onResponseHeaders?: (headers: Headers, status: number) => void;
};

/**
 * F-18 — THE SESSION ENDED WHILE THE PAGE WAS OPEN.
 *
 * A 401 that the one-time replay did not cure, on an authenticated request,
 * whose code says "no valid session" (`UNAUTHORIZED`, `TOKEN_EXPIRED`) rather
 * than naming a decision (a step-up challenge, a refused factor). It used to be
 * thrown to whichever component asked and rendered as that component's generic
 * error; nothing told the app shell. This announces it once per response; the
 * platform context confirms it against the server before it changes anything
 * on screen (see PlatformContextProvider), so a stray 401 cannot sign anyone
 * out and nothing here redirects or retries.
 */
const SESSION_ENDED_CODES = new Set(["", "UNAUTHORIZED", "TOKEN_EXPIRED", "unauthenticated"]);

function announceLegalReacceptRequired(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(LEGAL_REACCEPT_REQUIRED_EVENT));
  } catch {
    // No shell to tell.
  }
}

function announceSessionEnded(): void {
  if (typeof window === "undefined") return;
  // The in-memory bearer slot is NOT cleared here: it is the post-OAuth and
  // guest-claim credential, and one codeless 401 must not drop it. The
  // platform context clears it only after its own confirming request is
  // also refused (PlatformContextProvider).
  try {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  } catch {
    // An environment without events has no shell to tell.
  }
}

/**
 * In-memory only. The web app authenticates via the HttpOnly `proovra_session`
 * cookie that the backend sets after login/register/OAuth. We retain a short-
 * lived in-memory token slot for two reasons:
 *   1. immediate post-OAuth requests where the cookie may still be in flight,
 *   2. the guest-evidence-claim flow that needs to forward the guest JWT.
 *
 * NEVER persist this value to localStorage / sessionStorage / IndexedDB.
 */
let inMemoryToken: string | null = null;

export function setApiToken(token: string | null): void {
  inMemoryToken = token && token.trim() ? token : null;
}

export function readApiToken(): string | null {
  return inMemoryToken;
}

function readToken(): string | null {
  return inMemoryToken;
}

/**
 * THE ACTIVE WORKSPACE, SENT ON EVERY REQUEST.
 *
 * The client used to send no workspace identity at all — not a header, not a
 * parameter, nothing. Surfaces that needed one passed `?teamId=` by hand, and
 * the ones that forgot (every Collaboration Teams page) reached a server-side
 * resolver that answered "your Personal Space". So the product could show
 * "Northwind Legal — Organization • OWNER" in its header while reading and
 * writing a different tenant.
 *
 * Kept module-level, in memory, exactly like the auth token above: `apiFetch`
 * is a plain function called from hooks, effects, event handlers and route
 * loaders, and threading a workspace id through every one of those call sites
 * is how surfaces come to disagree about which workspace they are in. One
 * writer — `PlatformContextProvider`, when it applies an envelope — and one
 * reader.
 *
 * It is a CANDIDATE, never an authorization. The server revalidates it against
 * membership, status, expiry and organization lifecycle on every request
 * (`authorizeWorkspaceOrFail`), and a workspace the caller cannot act in is
 * refused rather than quietly swapped for one they can.
 */
export const WORKSPACE_HEADER = "x-proovra-workspace-id";

/**
 * DID THE SERVER ANSWER, WHATEVER SHAPE IT ANSWERED IN.
 *
 * `ApiError` is raised only for a nested `error.code`. A flat body (`{ message }`,
 * `{ code, billingWall }`) raises a plain Error carrying the same fields, so a
 * branch on `instanceof ApiError` is dead on every flat route: a 403 read as a
 * transport failure, with status 0. Network failures carry status 0 and are not
 * server answers.
 */
export type ApiResponseError = Error & {
  code?: string;
  statusCode?: number;
  requestId?: string;
  details?: Record<string, unknown>;
};

export function isApiResponseError(err: unknown): err is ApiResponseError {
  if (err instanceof ApiError) return true;
  if (!(err instanceof Error)) return false;
  const status = (err as ApiResponseError).statusCode;
  return typeof status === "number" && status > 0;
}

let activeWorkspaceId: string | null = null;

export function setActiveWorkspaceId(workspaceId: string | null): void {
  activeWorkspaceId =
    workspaceId && workspaceId.trim() ? workspaceId.trim() : null;
}

export function readActiveWorkspaceId(): string | null {
  return activeWorkspaceId;
}

/**
 * Does this 401 carry a code the server chose, rather than "no credential"?
 *
 * Read from a CLONE so the caller still owns an unconsumed body. A body that
 * is absent, unparseable or carries the generic `UNAUTHORIZED` code is the
 * credential-in-flight case the retry was written for; anything else is a
 * decision.
 */
async function namesADeliberateDenial(res: Response): Promise<boolean> {
  let text = "";
  try {
    text = await res.clone().text();
  } catch {
    // A body that cannot be read tells us nothing; fall back to the historical
    // behaviour rather than suppressing a retry that may be legitimate.
    return false;
  }
  if (!text.trim()) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  const envelope = parsed as
    | { error?: { code?: unknown }; code?: unknown }
    | null;
  const code =
    typeof envelope?.error?.code === "string"
      ? envelope.error.code
      : typeof envelope?.code === "string"
        ? envelope.code
        : null;
  if (!code) return false;
  return code !== "UNAUTHORIZED";
}

async function fetchWithAuthRetry(
  url: string,
  init: RequestInit,
  opts: Required<Pick<ApiFetchOpts, "auth" | "retryAuthOnce">> & { anonymous?: boolean }
) {
  const makeHeaders = () => {
    const headers = new Headers(init.headers);
    if (!headers.has("accept-language") && typeof document !== "undefined") {
      headers.set("accept-language", document.documentElement.lang === "de" ? "de" : "en");
    }

    if (!headers.has("content-type") && init.body) {
      headers.set("content-type", "application/json");
    }

    if (typeof window !== "undefined") {
      headers.set("x-web-client", "1");
    }

    // The workspace the operator is looking at. Never overrides an explicit
    // per-request binding a caller has already set.
    if (opts.anonymous) {
      headers.delete(WORKSPACE_HEADER);
    } else if (!headers.has(WORKSPACE_HEADER)) {
      const workspaceId = readActiveWorkspaceId();
      if (workspaceId) headers.set(WORKSPACE_HEADER, workspaceId);
    }

    const token = readToken();
    if (opts.auth && !opts.anonymous && token) {
      headers.set("authorization", `Bearer ${token}`);
    } else {
      headers.delete("authorization");
    }

    return headers;
  };

  const credentials: RequestCredentials = opts.anonymous ? "omit" : "include";
  const first = await fetch(url, {
    ...init,
    headers: makeHeaders(),
    credentials,
    cache: "no-store",
  });

  if (first.status !== 401 || !opts.retryAuthOnce || opts.anonymous) {
    return first;
  }

  /**
   * PHASE 13 (NEW-035) — a 401 that NAMES a decision is not replayed.
   *
   * This retry exists for exactly one situation: the credential had not
   * arrived yet (the post-OAuth window where the `proovra_session` cookie is
   * still in flight), which the server answers with the generic `UNAUTHORIZED`
   * envelope. Re-issuing then is harmless, because the first request was
   * refused before it did anything.
   *
   * It was replaying EVERY 401, and step-up denials are 401s. So every
   * sensitive mutation the step-up gate challenged — workspace closure,
   * ownership transfer, publication — was SENT TWICE with no user intent: two
   * of the five-per-minute step-up attempts consumed, two `step_up_denied`
   * audit events for one click, and a second POST at a boundary where the
   * server had already stated its decision.
   *
   * A code other than `UNAUTHORIZED` means the server evaluated the request
   * and refused it deliberately. Repeating it cannot change the answer, so the
   * only thing a replay can produce is a duplicate side effect.
   */
  if (await namesADeliberateDenial(first)) {
    return first;
  }

  const second = await fetch(url, {
    ...init,
    headers: makeHeaders(),
    credentials,
    cache: "no-store",
  });

  return second;
}

/**
 * ONE READ IN FLIGHT PER URL.
 *
 * A single page mount can ask several independent components the same
 * question at the same instant. Measured on /home in an organization
 * workspace: 17 distinct endpoints, but `/v1/billing/overview` requested by
 * three components, and `/v1/ops/incidents` and
 * `/v1/reviewer-ops/escalations` by two each — all within a few milliseconds
 * of one another, because none of them knows the others exist. Each extra
 * copy costs a full round trip and a repeat of the same server work, and on
 * a slow connection those are paid in series with everything else the page
 * is waiting for.
 *
 * So identical GETs that OVERLAP IN TIME share one request. The narrowness
 * is the point:
 *
 *   - It is not a cache. The entry is dropped the moment the request
 *     settles, so a later read always goes to the server and nothing here
 *     can ever serve a stale answer. Two sequential reads still make two
 *     requests, which is what a caller re-reading after a write expects.
 *   - GET only, and only without a body. A POST/PATCH/DELETE is a side
 *     effect; two of them are two intentions and must never be merged.
 *   - Not when the caller passed an `AbortSignal`. A shared request aborted
 *     by whichever caller unmounted first would fail the others, and the
 *     bug that produces is invisible and intermittent.
 *   - The key includes the auth options, so an authenticated read and an
 *     anonymous one of the same path stay separate requests.
 *
 * Every caller after the first gets a structured clone, so no two
 * components end up holding the same mutable object.
 */
const inFlightReads = new Map<string, Promise<unknown>>();

/**
 * A read that starts after a write must not join a read that started before it.
 *
 * Sharing an overlapping GET is safe only while nothing changed in between. The
 * setup wizard saved "MFA for all members" and re-read the policy at once; that
 * re-read could join a read still in flight from before the save, and so showed
 * the old answer: "Saved", with no word that the session it came from is now
 * refused. Every write moves the generation, and the generation is in the key.
 */
let writeGeneration = 0;

function readKeyFor(
  url: string,
  init: RequestInit,
  opts: ApiFetchOpts | undefined,
): string | null {
  /* Browser only. This module is already a per-browser singleton (it holds
     the in-memory token in a module variable), but a shared map keyed without
     the caller identity would be a cross-request leak in any server runtime,
     so the sharing is switched off where there is no single user to share
     between rather than left to depend on where the module happens to load. */
  if (typeof window === "undefined") return null;

  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET") return null;
  if (init.body != null) return null;
  if (init.signal) return null;
  return `${url}|auth:${opts?.auth !== false}|retry:${opts?.retryAuthOnce !== false}|raw:${opts?.rawText === true}|anon:${opts?.anonymous === true}|gen:${writeGeneration}`;
}

function cloneResult(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  try {
    return structuredClone(value);
  } catch {
    /* A payload that cannot be cloned is returned as-is rather than
       dropped — sharing a reference is a far smaller problem than failing
       the read. */
    return value;
  }
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  opts?: ApiFetchOpts
) {
  const key = readKeyFor(
    `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`,
    init,
    opts,
  );

  if (!key) {
    if ((init.method ?? "GET").toUpperCase() !== "GET") writeGeneration += 1;
    return runWithPlatformReverification(path, init, opts);
  }

  const existing = inFlightReads.get(key);
  if (existing) return cloneResult(await existing);

  const pending = runWithPlatformReverification(path, init, opts);
  inFlightReads.set(key, pending);
  try {
    return await pending;
  } finally {
    inFlightReads.delete(key);
  }
}

/**
 * OA-23 — a platform admin call refused because the 30-minute second-factor
 * window lapsed waits for the admin shell's verification dialog and is sent
 * again ONCE when it is answered. The refusal is issued by the gate before any
 * handler runs, so the repeat cannot double a write. Everything else — and the
 * same refusal when nobody can answer it — is thrown unchanged.
 * (lib/admin/platform-reverification.ts)
 */
async function runWithPlatformReverification(
  path: string,
  init: RequestInit = {},
  opts?: ApiFetchOpts,
) {
  try {
    return await runApiFetch(path, init, opts);
  } catch (err) {
    if (!isPlatformReverificationRequired(err)) throw err;
    if (!(await requestPlatformReverification())) throw err;
    return runApiFetch(path, init, opts);
  }
}

/**
 * PRO-S1-05 — a READ that hears nothing for this long is a lost answer
 * (NETWORK_ERROR), not an endless spinner. Above the API's own read deadline
 * (45 s, answered 503 SERVER_BUSY), so a slow server normally answers first.
 * Writes are never timed out here (a retry could repeat a committed write), a
 * caller's own signal wins, and raw-text downloads keep their own pace.
 */
export const API_READ_TIMEOUT_MS = 60_000;

function withDefaultReadTimeout(init: RequestInit, opts?: ApiFetchOpts): RequestInit {
  if ((init.method ?? "GET").toUpperCase() !== "GET" || init.signal || opts?.rawText) return init;
  const timeout = (globalThis.AbortSignal as { timeout?: (ms: number) => AbortSignal } | undefined)?.timeout;
  if (typeof timeout !== "function") return init;
  return { ...init, signal: timeout.call(globalThis.AbortSignal, API_READ_TIMEOUT_MS) };
}

async function runApiFetch(
  path: string,
  init: RequestInit = {},
  opts?: ApiFetchOpts
) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${API_BASE}${normalizedPath}`;

  const anonymous = opts?.anonymous === true;
  const finalOpts = {
    auth: !anonymous && opts?.auth !== false,
    retryAuthOnce: !anonymous && opts?.retryAuthOnce !== false,
    anonymous,
  };

  let res: Response;
  try {
    res = await fetchWithAuthRetry(url, withDefaultReadTimeout(init, opts), finalOpts);
    // AUD-32 — a response from a newer API contract than this build.
    observeContractHeader(res.headers?.get?.("x-proovra-contract") ?? null);
    // PRO-PW-08 — the minimum client contract: below it, a blocking reload.
    try {
      observeMinClientHeader(res.headers?.get?.(MIN_CLIENT_CONTRACT_HEADER) ?? null);
    } catch {
      /* advisory */
    }
    // B8-F-402 — a page ahead of the API's route table. Advisory only: it
    // must never turn a delivered response into a network error.
    try {
      observeRouteEpochHeader(res.headers?.get?.(ROUTE_EPOCH_HEADER) ?? null);
    } catch {
      /* advisory */
    }
  } catch (err: unknown) {
    const e: GenericApiError = new Error(
      err instanceof Error ? err.message : "Network error while calling API"
    );
    e.code = "NETWORK_ERROR";
    e.statusCode = 0;
    throw e;
  }

  if (opts?.onResponseHeaders) {
    try {
      opts.onResponseHeaders(res.headers, res.status);
    } catch {
      /* advisory */
    }
  }

  if (!res.ok) {
    const headerReqId = res.headers.get("x-request-id") ?? undefined;
    const retryAfterRaw = res.headers.get("retry-after")?.trim() ?? "";

    let raw = "";
    try {
      raw = await res.text();
    } catch {
      raw = "";
    }

    let parsed: unknown = null;
    try {
      parsed = raw ? (JSON.parse(raw) as unknown) : null;
    } catch {
      parsed = null;
    }

    const obj = asObject(parsed);
    const errObj = obj ? asObject(obj["error"]) : null;

    if (res.status === 401 && finalOpts.auth) {
      const serverCode =
        errObj && typeof errObj["code"] === "string"
          ? (errObj["code"] as string)
          : obj && typeof obj["code"] === "string"
            ? (obj["code"] as string)
            : "";
      if (SESSION_ENDED_CODES.has(serverCode)) announceSessionEnded();
    }

    // A1-06 — a write the server refused for outstanding terms: tell the
    // acceptance step, which re-reads the status and shows the prompt.
    // COMPAT — writes only: an API older than this build also refuses some
    // READS with this 428 (billing, teams), and a page that polls one of them
    // must not re-open the step every few seconds after "Not now".
    const method = (init.method ?? "GET").toUpperCase();
    if (
      res.status === 428 &&
      method !== "GET" &&
      method !== "HEAD" &&
      errObj &&
      errObj["code"] === "LEGAL_REACCEPT_REQUIRED"
    ) {
      announceLegalReacceptRequired();
    }

    /**
     * A NESTED CODE IS THE STANDARD SHAPE, message or not.
     *
     * PHASE 13 §2 — NEW-032. This required BOTH `code` and `message` to be
     * strings, so `{ error: { code: "STEP_UP_REQUIRED", methods: ["totp"] } }`
     * — a real response from the step-up gate — failed the test and fell to the
     * generic branch below, which throws a plain Error carrying NO `body` and
     * a code of "API_ERROR". Every `err.body?.error?.code` branch therefore
     * missed it, the step-up panel never reopened, and `methods` never reached
     * the component. NEW-030 gave `ApiError` a `body`; this is the other half
     * — making sure the error becomes an `ApiError` in the first place.
     *
     * The message is now optional and falls back to a bounded, user-safe
     * sentence rather than to a raw response body.
     */
    const hasNestedCode = !!errObj && typeof errObj["code"] === "string";

    if (hasNestedCode) {
      const requestIdFromBody =
        typeof errObj["requestId"] === "string"
          ? (errObj["requestId"] as string)
          : undefined;

      const timestampFromBody =
        typeof errObj["timestamp"] === "string"
          ? (errObj["timestamp"] as string)
          : undefined;

      const detailsFromBodyRaw = errObj["details"];
      const detailsFromBody =
        detailsFromBodyRaw && typeof detailsFromBodyRaw === "object"
          ? (detailsFromBodyRaw as Record<string, unknown>)
          : undefined;

      const nestedMessage =
        typeof errObj["message"] === "string" && errObj["message"].trim().length > 0
          ? (errObj["message"] as string)
          : `HTTP ${res.status}: API error`;

      const normalized: ApiErrorResponse = {
        error: {
          // Everything the server sent beside the code survives — `methods`,
          // `blockers`, `plan` — then the normalized fields win.
          ...(errObj as Record<string, unknown>),
          code: String(errObj["code"]),
          message: nestedMessage,
          requestId: requestIdFromBody ?? headerReqId,
          timestamp: timestampFromBody ?? new Date().toISOString(),
          details: detailsFromBody,
        },
      };

      const apiError = new ApiError(normalized, res.status);
      if (/^\d{1,6}$/.test(retryAfterRaw)) apiError.retryAfterSec = Number(retryAfterRaw);
      throw apiError;
    }

    const messageFromBody =
      obj && typeof obj["message"] === "string"
        ? (obj["message"] as string)
        : "";

    const codeFromBody =
      obj && typeof obj["code"] === "string" ? (obj["code"] as string) : "";

    const detailsFromBody =
      obj && typeof obj["details"] === "object" && obj["details"] !== null
        ? (obj["details"] as Record<string, unknown>)
        : undefined;

    const billingWall =
      obj && typeof obj["billingWall"] === "object" && obj["billingWall"] !== null
        ? (obj["billingWall"] as Record<string, unknown>)
        : undefined;

    // Evidence Lifecycle REAL FIX — some legacy routes return denial info at
    // TOP LEVEL of the error body (e.g. `{denial: "ENTITLEMENT_REQUIRED",
    // entitlement: "FEATURE_X"}`) instead of nesting it under `details`.
    // Pre-fix, `error.details` was undefined for these responses, so the
    // frontend's denial mapper never matched and rendered a generic error
    // instead of the entitlement panel. We now treat the whole body as
    // `details` when no explicit `details` field is present AND the body
    // contains canonical denial fields. This is additive — routes already
    // sending `details` are unaffected.
    const topLevelDenialFields = ["denial", "entitlement", "permission", "requiredEntitlement"];
    const bodyHasTopLevelDenial =
      obj &&
      !detailsFromBody &&
      topLevelDenialFields.some((k) => typeof obj[k] === "string");
    const promotedDetails = bodyHasTopLevelDenial
      ? (obj as Record<string, unknown>)
      : undefined;

    // A JSON body with no message is data, not a sentence for a person.
    const message =
      messageFromBody ||
      (!obj && raw && raw.trim()) ||
      `HTTP ${res.status}: API error`;

    const requestIdFromBody =
      obj && typeof obj["requestId"] === "string"
        ? (obj["requestId"] as string)
        : undefined;

    const requestId = requestIdFromBody ?? headerReqId;

    // Do NOT inline the requestId into the message (it read like a stack
    // trace). It stays on `error.requestId` for `toSafeUserError` to
    // surface as a copyable support reference.
    const error: GenericApiError = new Error(message);

    error.code =
      codeFromBody ||
      (typeof obj?.["denial"] === "string" ? (obj["denial"] as string) : "") ||
      (res.status === 401 ? "UNAUTHORIZED" : "API_ERROR");
    error.statusCode = res.status;
    error.requestId = requestId;
    if (/^\d{1,6}$/.test(retryAfterRaw)) error.retryAfterSec = Number(retryAfterRaw);
    error.details = detailsFromBody ?? promotedDetails ?? billingWall;
    if (typeof obj?.["error"] === "string") error.flatReason = obj["error"] as string;
    // Only a code the server sent: a body that named none stays code-less.
    if (codeFromBody || typeof obj?.["denial"] === "string") {
      error.body = {
        error: {
          ...(obj ?? {}),
          code: error.code ?? "API_ERROR",
          message,
          requestId,
          timestamp: new Date().toISOString(),
          details: error.details,
        },
      };
    }

    throw error;
  }

  if (opts?.rawText) {
    return await res.text();
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return null;
  }

  try {
    return await res.json();
  } catch {
    const error: GenericApiError = new Error("Invalid response format");
    error.code = "PARSE_ERROR";
    error.statusCode = res.status;
    throw error;
  }
}