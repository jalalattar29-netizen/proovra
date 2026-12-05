/**
 * OA-13 — WHAT A SUPPORT GRANT IS, STATED ONCE.
 *
 * The staff console and the customer's approval page say the same thing about
 * a grant, because they import it from here. It describes what the API does
 * today (services/api: `activeSupportDisclosureScopes` → the staff evidence
 * roster and the staff global search) and nothing else: a grant widens what
 * two internal staff tools DISPLAY about a customer's records. It is not a
 * membership, a session, or a way into the workspace.
 *
 * If a new endpoint starts honouring a grant, this is the text to change, and
 * `support-access-copy.test.ts` pins it to the two endpoints that do.
 */

/** What an active grant lets the named staff member see. */
export const SUPPORT_GRANT_PERMITS: readonly string[] = [
  "See the titles of this customer's records in PROOVRA's internal search and in the internal evidence operations roster, and find a record there by its title.",
  "See the email address of a record's owner on that roster.",
];

/** What it never does. */
export const SUPPORT_GRANT_DOES_NOT_PERMIT: readonly string[] = [
  "Open, download, change, share or delete a record, a file, a report or a package.",
  "Sign in as a customer user, join a workspace, or act with anyone's permissions.",
  "Change members, settings, billing, retention or legal holds.",
  "Reach anything outside the customer or the single workspace named in the request.",
];

/** The durations an operator can ask for. The server accepts 15 minutes to 8 hours. */
export const SUPPORT_ACCESS_DURATION_OPTIONS: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 120, label: "2 hours" },
  { minutes: 240, label: "4 hours" },
  { minutes: 480, label: "8 hours" },
];

/** "1 hour", "30 minutes", "1 hour 30 minutes". */
export function formatSupportDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} hour${h === 1 ? "" : "s"}`);
  if (m > 0 || h === 0) parts.push(`${m} minute${m === 1 ? "" : "s"}`);
  return parts.join(" ");
}
