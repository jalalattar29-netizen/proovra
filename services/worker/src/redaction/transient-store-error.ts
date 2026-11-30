/**
 * Whether a redaction render's error message is a transient storage or
 * connectivity failure, which is thrown for a BullMQ retry (after the claim is
 * given back). Anything else fails closed against the row.
 *
 * A 5xx counts only as a standalone status code ("503 Service Unavailable",
 * "status 502"). Digits inside an identifier (a constraint name, a key, an id)
 * are not a server error. The earlier bare /5\d\d/ turned a database refusal
 * into a retry whenever such a name held "5" and two digits: a check constraint
 * named "c3pv_no_ready_508ec712" made the READY refusal look like an S3 5xx
 * (schema-reproducibility on 4bad90433, 2026-11-30).
 */
export function isTransientStoreErrorMessage(message: string): boolean {
  return /ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|SlowDown|InternalError|(?<![\w-])5\d\d(?![\w-])/i.test(message);
}
