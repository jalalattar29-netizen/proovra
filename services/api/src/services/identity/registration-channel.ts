/**
 * REGISTRATION CHANNEL (OA-02) — where an account was CREATED.
 *
 * One of `web`, `native`, `extension`, `unknown`. It is what the creating
 * client said about itself, kept for the owner's reporting. It is:
 *
 *   - CLIENT-REPORTED ATTRIBUTION. Nothing may authorize, rate, gate or trust a
 *     request because of it; a client can say anything here.
 *   - WRITTEN ONCE, by the path that actually inserts the `User` row. A later
 *     sign-in, a repeated registration of the same address and an account link
 *     never write it.
 *   - `unknown` WHEN NOT STATED. An absent or unrecognised value, an older
 *     client and every account created before the column existed are
 *     `unknown`. Nothing is inferred from a user-agent or from later sessions.
 *
 * The authentication provider (`User.provider`, the identity links) is a
 * different fact and stays separate: "registered in the native app with
 * Google" is channel `native`, provider `GOOGLE`.
 */
export const REGISTRATION_CHANNELS = ["web", "native", "extension", "unknown"] as const;

export type RegistrationChannel = (typeof REGISTRATION_CHANNELS)[number];

/** The channels a client may report. `unknown` is the absence of a report. */
const REPORTABLE = new Set<string>(["web", "native", "extension"]);

/** The request body field every account-creating endpoint reads. */
export const REGISTRATION_CHANNEL_FIELD = "clientChannel";

/**
 * Normalise whatever a client sent. Never throws and never rejects the
 * request: a sign-up is not refused because its attribution is malformed.
 */
export function parseRegistrationChannel(raw: unknown): RegistrationChannel {
  if (typeof raw !== "string") return "unknown";
  const value = raw.trim().toLowerCase();
  return REPORTABLE.has(value) ? (value as RegistrationChannel) : "unknown";
}

/** Read the channel from a parsed-or-raw JSON body (`clientChannel`). */
export function registrationChannelFromBody(body: unknown): RegistrationChannel {
  if (!body || typeof body !== "object") return "unknown";
  return parseRegistrationChannel((body as Record<string, unknown>)[REGISTRATION_CHANNEL_FIELD]);
}

export function isRegistrationChannel(value: unknown): value is RegistrationChannel {
  return typeof value === "string" && (REGISTRATION_CHANNELS as readonly string[]).includes(value);
}
