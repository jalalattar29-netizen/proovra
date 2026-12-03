/**
 * INTAKE SUBMISSION LIMITS — the one contract the API, the web creator, the
 * public contributor page and the native app read.
 *
 * WHAT A LIMIT IS COUNTED AGAINST. Every limit here is per SUBMISSION: one
 * contributor session that becomes one evidence record. It is not per file
 * selection (a contributor may add files in several batches) and not the
 * lifetime total of a reusable link (each submission starts again at zero).
 *
 * FILES PER SUBMISSION.
 *   - A new link gets INTAKE_FILES_PER_SUBMISSION_DEFAULT unless its creator
 *     picks another number in [MIN, MAX]. Creators send the number explicitly.
 *   - MAX is the record bound (MAX_EVIDENCE_PARTS): one record holds at most
 *     that many files, so no link can promise more.
 *   - A link stored with NO limit (null — links made before limits were
 *     explicit, or an API caller that sent null) accepts MAX. That is a real
 *     number; it is never "unlimited" and is never described as such.
 *   - A stored limit is never rewritten: a link made with 10 keeps 10.
 *
 * BYTES. One file and the whole submission are both bounded by the record
 * ceiling (DEFAULT_MAX_EVIDENCE_SIZE_BYTES, 1 GiB, which the API reads from
 * its environment). A link may set a stricter per-submission byte limit; the
 * effective limit is the lower of the two.
 *
 * UNITS. Byte limits are binary (1 GiB = 1024^3 bytes), so they are shown in
 * binary units — "1 GiB", not "1.0 GB" — and a value that is a whole binary
 * unit prints without decimals.
 */
import { MAX_EVIDENCE_PARTS } from "./capture-limits.js";
import { DEFAULT_MAX_EVIDENCE_SIZE_BYTES } from "./reliability.js";

export const INTAKE_FILES_PER_SUBMISSION_MIN = 1 as const;
export const INTAKE_FILES_PER_SUBMISSION_MAX = MAX_EVIDENCE_PARTS;
export const INTAKE_FILES_PER_SUBMISSION_DEFAULT = 50 as const;

/** The default record ceiling for one file and for one submission's total. */
export const INTAKE_DEFAULT_MAX_SUBMISSION_BYTES = DEFAULT_MAX_EVIDENCE_SIZE_BYTES;

/** True when `n` is a limit a creator may store on a link. */
export function isValidIntakeFileLimit(n: unknown): n is number {
  return (
    typeof n === "number" &&
    Number.isInteger(n) &&
    n >= INTAKE_FILES_PER_SUBMISSION_MIN &&
    n <= INTAKE_FILES_PER_SUBMISSION_MAX
  );
}

/**
 * The number of files a submission on this link may hold.
 * A stored limit is honoured as stored (bounded by the record); null/unset or
 * anything unusable is the record bound, never "no limit".
 */
export function effectiveIntakeFileLimit(stored: number | null | undefined): number {
  if (typeof stored === "number" && Number.isInteger(stored) && stored > 0) {
    return Math.min(stored, INTAKE_FILES_PER_SUBMISSION_MAX);
  }
  return INTAKE_FILES_PER_SUBMISSION_MAX;
}

/**
 * The bytes a whole submission may hold: the record ceiling, or a link's own
 * stricter limit. `linkLimit` may be a decimal string (a BigInt column).
 */
export function effectiveIntakeSubmissionBytes(
  linkLimit: number | string | bigint | null | undefined,
  recordCeiling: number = INTAKE_DEFAULT_MAX_SUBMISSION_BYTES,
): number {
  let own: number | null = null;
  if (typeof linkLimit === "number" && Number.isFinite(linkLimit) && linkLimit > 0) own = Math.floor(linkLimit);
  else if (typeof linkLimit === "bigint" && linkLimit > 0n) own = Number(linkLimit);
  else if (typeof linkLimit === "string" && /^\d{1,20}$/.test(linkLimit) && Number(linkLimit) > 0) own = Number(linkLimit);
  return own === null ? recordCeiling : Math.min(own, recordCeiling);
}

const BINARY_UNITS = ["KiB", "MiB", "GiB", "TiB"] as const;

/**
 * A byte count in binary units: 1073741824 → "1 GiB", 1572864 → "1.5 MiB",
 * 900 → "900 bytes". Whole units print without decimals; anything else gets
 * one decimal place (two below 10 of a unit would only add noise here).
 */
export function formatBinaryBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 bytes";
  if (bytes < 1024) return `${Math.floor(bytes)} byte${Math.floor(bytes) === 1 ? "" : "s"}`;
  let value = bytes;
  let unit: (typeof BINARY_UNITS)[number] = "KiB";
  for (const u of BINARY_UNITS) {
    value /= 1024;
    unit = u;
    // Decide on the ROUNDED value, so 1023.96 MiB reads "1 GiB", not "1024 MiB".
    if (Math.round(value * 10) / 10 < 1024) break;
  }
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text} ${unit}`;
}

/** "Up to 50 files per submission." — never "unlimited". */
export function intakeFileLimitSentence(limit: number): string {
  return `Up to ${limit} file${limit === 1 ? "" : "s"} per submission.`;
}
