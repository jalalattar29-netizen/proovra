/**
 * 2026-12-02 — what a failed SAVE of a settings-like form says.
 *
 * `toSafeUserError` answers a server or connection failure with a generic
 * sentence about evidence data ("Your evidence data has not been changed"),
 * which is beside the point when the thing that failed was a saved view or a
 * policy. A save failure names the task and says the entries are kept; the
 * request id (when the API sent one) is kept as a support reference so the
 * failure can be correlated with the server's record. Known business refusals
 * (permission, plan, validation, conflicts) keep their own sentences.
 */
import { toSafeUserError } from "./toSafeUserError";

export type SaveTask = "view" | "settings";

const TASK_SENTENCE: Record<SaveTask, string> = {
  view: "Couldn't save this view. Your entries are kept.",
  settings: "Couldn't save these settings. Your changes are kept.",
};

function statusOf(err: unknown): number | undefined {
  const e = (err && typeof err === "object" ? err : {}) as { statusCode?: unknown; status?: unknown };
  const s = typeof e.statusCode === "number" ? e.statusCode : typeof e.status === "number" ? e.status : undefined;
  return s;
}

function codeOf(err: unknown): string | undefined {
  const c = (err && typeof err === "object" ? (err as { code?: unknown }).code : undefined);
  return typeof c === "string" ? c : undefined;
}

/** True for a failure that is not the caller's input or permission: server, connection, unknown. */
export function isPersistenceFailure(err: unknown): boolean {
  const status = statusOf(err);
  const code = codeOf(err)?.toUpperCase();
  if (code === "NETWORK_ERROR") return true;
  if (typeof status === "number") return status >= 500 || status === 0 || status === 408;
  return true; // no status at all: a thrown error, never an authored refusal
}

export function saveFailureMessage(err: unknown, task: SaveTask): string {
  const safe = toSafeUserError(err);
  if (!isPersistenceFailure(err)) return safe.message;
  const ref = safe.supportReference;
  return ref ? `${TASK_SENTENCE[task]} Reference: ${ref}` : TASK_SENTENCE[task];
}
