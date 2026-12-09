/** Stable continuation for sign-ins, including sessions issued in the same millisecond. */
export type SignInTimelineCursor = { at: string; id: string };
const PREFIX = "si1.";

export function encodeSignInTimelineCursor(cursor: SignInTimelineCursor): string {
  return PREFIX + Buffer.from(JSON.stringify([cursor.at, cursor.id])).toString("base64url");
}

export function decodeSignInTimelineCursor(value: string): SignInTimelineCursor | null {
  if (!value.startsWith(PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value.slice(PREFIX.length), "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [at, id] = parsed;
    if (typeof at !== "string" || !Number.isFinite(Date.parse(at)) ||
        new Date(at).toISOString() !== at || typeof id !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
    return { at, id };
  } catch { return null; }
}

export function validTimelineCursor(value: string): boolean {
  return value.startsWith(PREFIX)
    ? decodeSignInTimelineCursor(value) !== null
    : /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
