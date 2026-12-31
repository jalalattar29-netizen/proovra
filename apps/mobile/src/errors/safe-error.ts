/**
 * CANONICAL SAFE-ERROR LAYER (Phase 3). The ONE mapping from any thrown error
 * to a user-safe, classified result. Pure (type-only imports) so it is
 * unit-testable and free of RN. It understands every backend envelope variant
 * the API emits (canonical {error:{code,message,requestId}}, Fastify-flat
 * {error,message,statusCode}, and the MobileApiError thrown by src/api.ts) and
 * never surfaces a raw server string for server/unknown failures.
 *
 * This replaces the mobile anti-pattern of `catch → [] → "No items"` and of
 * rendering `err.message` (incl. requestId / API base) directly in the UI.
 */

// From the package ROOT, not the subpath: Metro does not resolve package
// `exports` by default, and a subpath import here fails to resolve at all.
import {
  SERVER_MESSAGE_ERROR_CODES,
  SERVER_MESSAGE_MAX_LENGTH,
  SYNTHETIC_ERROR_MESSAGE,
  userFacingErrorFor,
} from "@proovra/shared";

export type SafeErrorKind =
  | "auth" // 401 — session expired / invalid
  | "legal" // 428 — legal re-acceptance required
  | "forbidden" // 403
  | "notFound" // 404
  | "input" // 400 — validation
  | "network" // transport failure / offline
  | "server" // 5xx
  | "retired" // 410 — the endpoint was withdrawn, not broken
  | "unknown";

export interface SafeError {
  kind: SafeErrorKind;
  title: string;
  /**
   * True when this copy came from the product's own dictionary rather than
   * from a status bucket.
   *
   * A surface that needs to decide between "explain this" and "offer a retry"
   * has to be able to tell the two apart: a mapped refusal has a next step, a
   * bucket answer usually only has "try again".
   */
  explained?: boolean;
  /** User-safe message — never a raw backend string for server/unknown. */
  message: string;
  /** Machine code when the backend supplied one (for programmatic handling). */
  code?: string;
  /** Correlation id kept for support, shown only through a support affordance. */
  requestId?: string;
  status?: number;
  /** For kind==="legal": the policies needing acceptance. */
  missingPolicies?: string[];
  /**
   * FIELD-LEVEL VALIDATION, for inline rendering beside the input.
   *
   * `INVALID_INPUT` carries a bounded `fields[]` — path, code and a short
   * message per issue (`server.ts:456`) — and it is the only part of a
   * validation refusal that tells somebody WHICH box to fix. The summary
   * sentence is deliberately generic, because the server's own summary reads
   * "Invalid input: <root> — Too big: expected number to be <=100", which is
   * a shape nobody outside this repository should have to parse.
   *
   * A form renders these next to their inputs; a screen without a form
   * ignores them.
   */
  fields?: Array<{ path: string; message: string }>;
  /**
   * THE NEXT STEP the shared dictionary names for this refusal — today only
   * "/billing" (a plan or record limit, a feature the plan does not include).
   * Dropping it left every native limit refusal as a sentence with nowhere to
   * go (Free audit F-04/F-10). A surface shows it as a button and navigates
   * with the native router; `nativeErrorAction` says whether the app has the
   * route.
   */
  actionLabel?: string;
  actionHref?: string;
}

/**
 * Web routes the shared dictionary names that the native app also has, so a
 * refusal's action can navigate in-app. "/pricing" is the web's public price
 * list; the app's Billing screen is where its plans are shown.
 */
const NATIVE_ACTION_ROUTES: Readonly<Record<string, string>> = {
  "/billing": "/billing",
  "/pricing": "/billing",
};

/** PURE — the in-app route and label for a safe error's action, or null. */
export function nativeErrorAction(safe: Pick<SafeError, "actionLabel" | "actionHref">): { label: string; route: string } | null {
  const route = safe.actionHref ? NATIVE_ACTION_ROUTES[safe.actionHref] : undefined;
  if (!route) return null;
  return { label: safe.actionLabel ?? "View plans", route };
}

interface Extracted {
  status?: number;
  code?: string;
  message?: string;
  requestId?: string;
  missingPolicies?: string[];
  fields?: Array<{ path: string; message: string }>;
  isNetwork: boolean;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * What in a thrown error's message a person could read, if anything.
 *
 * `err.message` from the api client carries the request id, which belongs to a
 * support affordance, and a placeholder when the reply had no sentence. Several
 * routes answer a machine reason in the message slot ({ message: "invalid_body" }).
 * None of those is copy.
 */
function serverSentence(raw: string | undefined): string | undefined {
  const text = raw?.replace(/ \(requestId: [^)]*\)$/, "");
  if (!text || SYNTHETIC_ERROR_MESSAGE.test(text) || /^[a-z0-9]+(_[a-z0-9]+)+$/.test(text)) return undefined;
  return text;
}

/** Pull fields from any of the known error/envelope shapes, defensively. */
function extract(err: unknown): Extracted {
  const e = asRecord(err);
  const envelope = asRecord(e.error); // canonical {error:{...}} or Fastify flat {error:"..."}
  const details = asRecord(e.details ?? envelope.details);

  const status =
    num(e.status) ?? num(e.statusCode) ?? num(envelope.statusCode) ?? num(e.httpStatus);

  const code = str(e.code) ?? str(envelope.code);

  const message =
    serverSentence(str(envelope.message)) ??
    serverSentence(str(e.message)) ??
    (typeof e.error === "string" ? serverSentence(str(e.error)) : undefined);

  const requestId = str(e.requestId) ?? str(envelope.requestId) ?? str(e.requestID);

  const rawPolicies = (details.missingPolicies ?? asRecord(envelope.details).missingPolicies) as unknown;
  const missingPolicies = Array.isArray(rawPolicies)
    ? rawPolicies.filter((p): p is string => typeof p === "string")
    : undefined;

  // Fetch/transport failures surface as TypeError("Network request failed") etc.
  const name = str(e.name);
  const isNetwork =
    (name === "TypeError" && /network|fetch|failed/i.test(message ?? "")) ||
    /network request failed|failed to fetch|timeout|timed out/i.test(message ?? "");

  const rawFields = (e.fields ?? envelope.fields) as unknown;
  const fields = Array.isArray(rawFields)
    ? rawFields
        .map((f) => {
          const r = asRecord(f);
          const path = str(r.path) ?? "";
          const fieldMessage = str(r.message);
          return fieldMessage ? { path, message: fieldMessage } : null;
        })
        .filter((f): f is { path: string; message: string } => f !== null)
    : undefined;

  return { status, code, message, requestId, missingPolicies, fields, isNetwork };
}

/**
 * What a CALL SITE knows that the error does not.
 *
 * A thrown value from a native module — screen-capture consent refused, a
 * recorder that would not start — carries no status and no code, and the
 * classifier reads that absence as a transport failure, because for an API
 * call it almost always is. On the capture screens it is not: answering
 * "You appear to be offline" to a consent denial is a confident wrong answer.
 *
 * So a call site may supply the sentence it would have written itself. It is
 * used ONLY when the error is otherwise unclassifiable — never over a mapped
 * code, never over a real transport failure.
 */
export interface SafeErrorFallback {
  title?: string;
  message: string;
}

function classify(x: Extracted): SafeErrorKind {
  if (x.code === "LEGAL_REACCEPT_REQUIRED" || x.status === 428) return "legal";
  if (x.status === 401 || x.code === "UNAUTHENTICATED") return "auth";
  if (x.status === 403) return "forbidden";
  if (x.status === 404) return "notFound";
  // THE SUFFIX IS THE SIGNAL, NOT THE STATUS. Without this a retirement fell
  // to "unknown" and read "Something went wrong / Please try again" about a
  // route deliberately withdrawn. Keyed on the code because 410 also answers
  // an expired intake link, which is a different sentence entirely.
  if (typeof x.code === "string" && x.code.endsWith("_RETIRED")) return "retired";
  if (x.status === 400 || x.code === "INVALID_INPUT") return "input";
  if (x.isNetwork) return "network";
  if (typeof x.status === "number" && x.status >= 500) return "server";
  if (x.status === undefined && !x.code) return "network"; // no status + no code ≈ transport
  return "unknown";
}

const TITLES_DE: Record<SafeErrorKind, string> = {
  auth: "Sitzung beendet",
  legal: "Bitte prüfen Sie die aktualisierten Bedingungen",
  forbidden: "Nicht verfügbar",
  notFound: "Nicht gefunden",
  input: "Angaben prüfen",
  network: "Sie scheinen offline zu sein",
  server: "Ein Fehler ist aufgetreten",
  retired: "Diese Funktion ist nicht mehr verfügbar",
  unknown: "Ein Fehler ist aufgetreten",
};
const SAFE_MESSAGES_DE: Record<SafeErrorKind, string> = {
  auth: "Bitte melden Sie sich erneut an.",
  legal: "Akzeptieren Sie die aktualisierten Bedingungen, um fortzufahren.",
  forbidden: "Sie haben hierauf keinen Zugriff.",
  notFound: "Dieses Element ist nicht mehr verfügbar.",
  input: "Einige Angaben scheinen fehlerhaft zu sein. Bitte prüfen Sie sie und versuchen Sie es erneut.",
  network: "Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.",
  server: "Auf unserer Seite ist ein Fehler aufgetreten. Bitte versuchen Sie es erneut.",
  retired: "Diese Funktion wurde ersetzt. Es wurde nichts geändert. Aktualisieren Sie die App.",
  unknown: "Bitte versuchen Sie es erneut.",
};

const TITLES: Record<SafeErrorKind, string> = {
  auth: "Session ended",
  legal: "Please review the updated terms",
  forbidden: "Not available",
  notFound: "Not found",
  input: "Check the details",
  network: "You appear to be offline",
  server: "Something went wrong",
  retired: "This feature is no longer available",
  unknown: "Something went wrong",
};

/** The web 4xx bucket (toSafeUserError.ts fromStatus, status >= 400). */
const REFUSED_TITLE = "We couldn’t complete that action";
const REFUSED_MESSAGE = "Please review your input and try again.";

const SAFE_MESSAGES: Record<SafeErrorKind, string> = {
  auth: "Please sign in again to continue.",
  legal: "Accept the updated terms to continue.",
  forbidden: "You don't have access to this.",
  notFound: "This item is no longer available.",
  input: "Some information looks incorrect. Please review and try again.",
  network: "Check your connection and try again.",
  server: "We hit a problem on our side. Please try again.",
  retired:
    "It has been retired and replaced. Nothing was changed. Update the app to the current version.",
  unknown: "Please try again.",
};

/**
 * THE CAPTURE PIPELINE'S OWN REFUSALS, each with the next step.
 *
 * These are 409/422 answers from the direct-capture session routes. Unmapped,
 * every one of them read "We couldn't complete that action — please review
 * your input", which names nothing the person can review: the session state
 * that refused them is not on screen.
 */
export const CAPTURE_REFUSAL_COPY: Readonly<Record<string, { title: string; message: string }>> = {
  PART_ALREADY_DECLARED: {
    title: "This item was already added",
    message:
      "The capture session already holds a file at this position. PROOVRA re-reads the session and retries; if this keeps happening, tap Finish & Sign again — nothing staged is lost.",
  },
  PART_LOST: {
    title: "A file did not reach PROOVRA",
    message:
      "One file of this capture was recorded as lost before it uploaded. The record seals with that loss stated. Finish to keep what arrived, or discard and capture again.",
  },
  MANIFEST_SEAL_ROUTE_REQUIRED: {
    title: "This screen recording must be finished from Capture",
    message:
      "A screen recording seals together with its capture record. Open Capture, resume the recording from your pending records, then tap Finish & Sign.",
  },
  CONTINUOUS_MANIFEST_ARTIFACT_MISMATCH: {
    title: "The recording does not match its capture record",
    message:
      "The files PROOVRA holds for this recording differ from what its capture record lists, so it cannot be sealed as is. Discard this recording and record it again.",
  },
  // Native recorder refusals (wire contract B) — nothing was started.
  MICROPHONE_PERMISSION_REQUIRED: {
    title: "Microphone permission is needed",
    message:
      "Nothing was recorded. Allow the microphone for PROOVRA in Settings, or turn microphone audio off to record the screen without it.",
  },
  STORAGE_LOW: {
    title: "Not enough storage to record",
    message:
      "Nothing was recorded: this device does not have enough free space for a screen recording. Free up some space and start again.",
  },
  PENDING_RECORDING: {
    title: "An earlier recording is still on this device",
    message: "Discard the earlier recording before starting a new one.",
  },
  SESSION_ALREADY_RESERVED: {
    title: "This capture already has a record",
    message:
      "The capture session already reserved its evidence record. Resume it from your pending records in Capture, or discard it to start a new one.",
  },
  // Free audit F-11 — local upload outcomes (capture-retry.ts, upload-utils.ts),
  // which read as "Please try again" or "You appear to be offline" before.
  TIMEOUT: {
    title: "The connection was too slow",
    message:
      "PROOVRA did not get an answer in time, even after retrying. What you captured is still on this device — try again when the connection is better; files that already uploaded are not sent again.",
  },
  STORAGE_URL_REJECTED: {
    title: "The upload could not be authorised",
    message:
      "Storage refused the upload link, even after a fresh one was requested. What you captured is still on this device — try again; files that already uploaded are not sent again.",
  },
  STORAGE_UPLOAD_REFUSED: {
    title: "This file was not accepted",
    message:
      "Storage did not accept this file as sent, so nothing of it was stored. Remove the item and add it again; if it keeps happening, contact support.",
  },
};

/** Denials whose server `message` is actionable (capture-trust.routes.ts). */
const CAPTURE_SERVER_MESSAGE_CODES: ReadonlySet<string> = new Set([
  "PART_ALREADY_DECLARED",
  "PART_LOST",
  "MANIFEST_SEAL_ROUTE_REQUIRED",
  "CONTINUOUS_MANIFEST_ARTIFACT_MISMATCH",
]);

/**
 * Convert any thrown value to a classified, user-safe error.
 *
 * ORDER MATTERS, and it is the same order the web resolves in:
 *
 *   1. THE PRODUCT'S OWN ANSWER for this code, if it has one. A plan limit is
 *      not a permission problem and a legal hold is not a server fault; the
 *      dictionary is where the difference is written down.
 *   2. The backend's own message, for the kinds where it is safe and more
 *      specific than anything generic — a validation complaint, a refusal
 *      that names what is missing.
 *   3. The status bucket. Always present, so an unmapped code still produces
 *      safe copy rather than a raw string.
 *
 * Before step 1 existed, every 409 on a phone read "Something went wrong.
 * Please try again." — for refusals that retrying can never resolve.
 */
export function toSafeUserError(err: unknown, fallback?: SafeErrorFallback): SafeError {
  const x = extract(err);
  const kind = classify(x);
  const de = globalThis.__PROOVRA_LOCALE === "de";

  // A bare 429 is the rate-limit answer, as the web's fromStatus(429) reads it.
  // "API_ERROR" is the transport's placeholder for "the body carried no code".
  const realCode = x.code && x.code !== "API_ERROR" ? x.code : null;
  const captureCopy = realCode ? CAPTURE_REFUSAL_COPY[realCode.toUpperCase()] : undefined;
  // The capture routes send an ACTIONABLE `message` beside these denials; it
  // names the specific part or check, so it is preferred over the generic copy.
  const serverActionable =
    captureCopy && realCode && CAPTURE_SERVER_MESSAGE_CODES.has(realCode.toUpperCase())
      ? str(asRecord(asRecord(err).body).message)
      : undefined;
  const explained =
    (captureCopy
      ? {
          title: captureCopy.title,
          message:
            serverActionable && !SYNTHETIC_ERROR_MESSAGE.test(serverActionable)
              ? serverActionable.slice(0, SERVER_MESSAGE_MAX_LENGTH)
              : captureCopy.message,
        }
      : undefined) ??
    userFacingErrorFor(realCode) ??
    (x.status === 429 ? userFacingErrorFor("RATE_LIMITED") : null);
  if (explained) {
    const action = explained as { actionLabel?: string; actionHref?: string };
    return {
      kind,
      title: explained.title,
      message: explained.message,
      explained: true,
      code: x.code,
      requestId: x.requestId,
      status: x.status,
      missingPolicies: kind === "legal" ? x.missingPolicies : undefined,
      fields: x.fields,
      ...(action.actionHref ? { actionHref: action.actionHref, actionLabel: action.actionLabel } : {}),
    };
  }

  /*
   * A SERVER SENTENCE THE SHARED TABLE TRUSTS — the web's
   * `trustedServerMessage`. Only codes on SERVER_MESSAGE_ERROR_CODES, whose
   * messages the server chooses from a closed table (a declined output
   * request says WHY: escalated to operators, integrity review, a legal hold).
   */
  const trusted = realCode ? SERVER_MESSAGE_ERROR_CODES[realCode.toUpperCase()] : undefined;
  if (trusted && x.message && !SYNTHETIC_ERROR_MESSAGE.test(x.message)) {
    return {
      kind,
      title: trusted.title,
      message: x.message.slice(0, SERVER_MESSAGE_MAX_LENGTH),
      explained: true,
      code: x.code,
      requestId: x.requestId,
      status: x.status,
      fields: x.fields,
    };
  }

  /*
   * A LOCAL FAILURE, NOT A TRANSPORT ONE.
   *
   * `classify` reads "no status and no code" as network, which is right for
   * an API call and wrong for a native module that threw. When the call site
   * supplied its own sentence and nothing about the error says transport, its
   * sentence is the honest answer.
   */
  if (fallback && kind === "network" && !x.isNetwork && x.status === undefined && !x.code) {
    return {
      kind: "unknown",
      title: fallback.title ?? (de ? TITLES_DE : TITLES).unknown,
      message: fallback.message,
      explained: false,
      requestId: x.requestId,
    };
  }

  // For input/forbidden/notFound the backend message is safe & useful; for
  // auth/legal/network/server/unknown we use the canonical safe copy.
  const useBackendMessage = (kind === "input" || kind === "forbidden" || kind === "notFound") && !!x.message;
  // An unmapped refusal (409, 422, …) is the web 4xx bucket, in its words
  // (apps/web/lib/feedback/toSafeUserError.ts fromStatus): "Please try again"
  // told the user to repeat something the server had refused on its merits.
  const refused = kind === "unknown" && typeof x.status === "number" && x.status >= 400 && x.status < 500;
  return {
    kind,
    title: refused ? (de ? "Die Aktion konnte nicht abgeschlossen werden" : REFUSED_TITLE) : (de ? TITLES_DE : TITLES)[kind],
    message: useBackendMessage ? (x.message as string) : refused ? (de ? "Bitte prüfen Sie Ihre Eingabe und versuchen Sie es erneut." : REFUSED_MESSAGE) : (de ? SAFE_MESSAGES_DE : SAFE_MESSAGES)[kind],
    explained: false,
    code: x.code,
    requestId: x.requestId,
    status: x.status,
    missingPolicies: kind === "legal" ? x.missingPolicies : undefined,
    fields: x.fields,
  };
}

/**
 * Does the product have deliberate copy for this failure?
 *
 * The question a surface asks before offering "Try again": a mapped refusal
 * names a next step, and retrying an evidence lock or a plan limit is not it.
 */
export function hasExplanationFor(err: unknown): boolean {
  return toSafeUserError(err).explained === true;
}

/** True when the error means the session is no longer valid (drives re-auth). */
export function isAuthError(err: unknown): boolean {
  return toSafeUserError(err).kind === "auth";
}

/** True when the error is a legal re-acceptance gate (428). */
export function isLegalGate(err: unknown): boolean {
  return toSafeUserError(err).kind === "legal";
}
