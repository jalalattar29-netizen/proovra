/**
 * PRA-A-11 — ONE ACCOUNT'S SIGN-INS AND SESSIONS, FOR THE PLATFORM OWNER.
 *
 * Read-only, from `authenticated_sessions` — the inventory row every
 * interactive sign-in writes before its session is handed out (see
 * identity/sign-in-activity.ts, whose predicate decides what a sign-in is).
 *
 * WHAT IS RETURNED, AND WHAT NEVER IS
 * ---------------------------------------------------------------------------
 * Per row: when it was issued and when it expires, the recorded method, what
 * kind of row it is (an interactive sign-in, a browser-extension session
 * derived from one, a session adopted from a legacy token), the RECORDED
 * session state, revocation and quarantine, the last request the session was
 * seen making, the country code, a coarse browser / operating-system family,
 * and the IP preview ONLY when it is already masked.
 *
 * Never: the session id hash, any token, the parent session's hash (only
 * whether there is one), the device hash, the raw user-agent, a raw IP.
 *
 * "RECORDED SESSION STATE" IS NOT PRESENCE
 * ---------------------------------------------------------------------------
 *   ACTIVE   not revoked and not yet expired — the session could still be used;
 *   REVOKED  ended (signed out, revoked, swept) at `revokedAtUtc`;
 *   EXPIRED  past its expiry, never revoked.
 * Nothing here says a person is "online". `lastRequestSeenAtUtc` is the last
 * request the session was seen making (a sampled heartbeat), not a presence.
 */
import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import {
  INTERACTIVE_SIGN_IN_METHODS,
  interactiveSignInSessionWhere,
} from "../identity/sign-in-activity.js";
import { keysetAfter, keysetPage, type KeysetKey } from "../pagination/keyset-cursor.js";
import { isClosedSubject } from "./people-population.js";

export const SIGN_IN_VIEWS = ["all", "interactive"] as const;
export type SignInView = (typeof SIGN_IN_VIEWS)[number];

export type SessionRowKind = "INTERACTIVE_SIGN_IN" | "EXTENSION_DERIVED" | "ADOPTED_LEGACY" | "OTHER";
export type RecordedSessionState = "ACTIVE" | "REVOKED" | "EXPIRED";

export type AccountSessionRow = {
  /** The inventory row's own id (not the session id, not its hash). */
  id: string;
  kind: SessionRowKind;
  issuedAtUtc: string;
  expiresAtUtc: string;
  /** PASSWORD, MAGIC_LINK, SOCIAL_OAUTH, SAML, OIDC, ADOPTED_LEGACY — or null: not recorded (rows before 2026-10-28). */
  authMethod: string | null;
  /** True when an identity provider connection authenticated it. */
  viaSsoConnection: boolean;
  /** Derived from another (web) session — a browser-extension token. Only the fact, never the parent's hash. */
  extensionDerived: boolean;
  state: RecordedSessionState;
  revokedAtUtc: string | null;
  revokedReason: string | null;
  quarantined: boolean;
  quarantinedAtUtc: string | null;
  quarantineReason: string | null;
  /** The last request this session was seen making. NOT presence. */
  lastRequestSeenAtUtc: string | null;
  countryCode: string | null;
  client: { browser: string | null; os: string | null };
  /** Only an already-masked preview (`a.b.c.•••`, a truncated IPv6 `…`); otherwise null. */
  ipPreview: string | null;
};

export type AccountSignInsPage = {
  account: {
    id: string;
    /** Account creation — a separate fact from any sign-in. */
    createdAtUtc: string;
    population: "registered" | "guest" | "closed";
  };
  view: SignInView;
  items: AccountSessionRow[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Plain-language definitions the panel shows; the API owns the wording. */
  definitions: {
    signIn: string;
    recordedState: string;
    lastRequestSeen: string;
    notAccounts: string;
    clientChannel: string;
    coverage: string;
  };
};

export class AccountNotFoundError extends Error {
  constructor() {
    super("account_not_found");
  }
}

const INTERACTIVE = new Set<string>(INTERACTIVE_SIGN_IN_METHODS);

export function classifySessionRow(row: {
  parentSessionIdHash: string | null;
  authMethod: string | null;
}): SessionRowKind {
  if (row.parentSessionIdHash !== null) return "EXTENSION_DERIVED";
  if (row.authMethod === "ADOPTED_LEGACY") return "ADOPTED_LEGACY";
  // The same predicate as interactiveSignInSessionWhere(): a null method is a
  // sign-in written before the method was recorded.
  if (row.authMethod === null || INTERACTIVE.has(row.authMethod)) return "INTERACTIVE_SIGN_IN";
  return "OTHER";
}

export function recordedSessionState(
  row: { revokedAtUtc: Date | null; expiresAtUtc: Date },
  now: Date,
): RecordedSessionState {
  if (row.revokedAtUtc) return "REVOKED";
  if (row.expiresAtUtc.getTime() <= now.getTime()) return "EXPIRED";
  return "ACTIVE";
}

/** Only a preview that is already masked; anything else is withheld. */
export function maskedIpPreviewOrNull(value: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  if (/^(?:::ffff:)?\d{1,3}\.\d{1,3}\.\d{1,3}\.•••$/i.test(v)) return v;
  // A truncated IPv6 preview: at most the first 10 characters, then "…", and
  // never a whole short address such as "::1…".
  if (/^[0-9a-f:]{10}…$/i.test(v) && v.split(":").length - 1 <= 3) return v;
  return null;
}

/**
 * A coarse browser and OS family from the stored user-agent preview. The
 * preview itself never leaves the API.
 */
export function coarseClientFamily(ua: string | null): { browser: string | null; os: string | null } {
  if (!ua) return { browser: null, os: null };
  const s = ua;
  let browser: string | null = null;
  if (/okhttp/i.test(s)) browser = "Android app";
  else if (/CFNetwork|Darwin\//i.test(s)) browser = "iOS app";
  else if (/Edg(?:e|A|iOS)?\//.test(s)) browser = "Edge";
  else if (/OPR\/|Opera/.test(s)) browser = "Opera";
  else if (/SamsungBrowser\//.test(s)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//.test(s)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//.test(s)) browser = "Chrome";
  else if (/Safari\//.test(s) && /Version\//.test(s)) browser = "Safari";
  else if (/curl|wget|python|node-fetch|axios|undici/i.test(s)) browser = "Script or tool";
  else browser = "Other";
  let os: string | null = null;
  if (/Windows NT/.test(s)) os = "Windows";
  else if (/iPhone|iPad|iPod|iOS/.test(s)) os = "iOS";
  else if (/Android/.test(s)) os = "Android";
  else if (/CrOS/.test(s)) os = "ChromeOS";
  else if (/Mac OS X|Macintosh/.test(s)) os = "macOS";
  else if (/Linux/.test(s)) os = "Linux";
  else if (/CFNetwork|Darwin\//i.test(s)) os = "iOS";
  else if (/okhttp/i.test(s)) os = "Android";
  return { browser, os };
}

export const SIGN_IN_DEFINITIONS: AccountSignInsPage["definitions"] = {
  signIn:
    "A sign-in is a session issued after the person proved who they are: password, the email-verification link, Google or Apple, OIDC or SAML, including any finished with a second factor. Browser-extension sessions are derived from a web session that was already signed in, and adopted legacy sessions were recorded on a later request: neither is a sign-in.",
  recordedState:
    "Recorded session state: Active = not revoked and not yet expired (the session could still be used). Revoked = ended at the time shown. Expired = past its expiry. This is not whether the person is online.",
  lastRequestSeen:
    "Last request seen is the last request this session was seen making (sampled, at most every few minutes). It is not presence.",
  notAccounts:
    "Guest identities and sales or demo leads are not accounts; account creation is shown separately from sign-ins.",
  clientChannel:
    "Whether a session came from the web app or the mobile app is not recorded per session; the browser and system family come from the request's user agent.",
  coverage:
    "Sessions are listed from the session inventory. Rows written before 28 Oct 2026 have no recorded method; earlier sign-ins exist only as login events and are not listed here.",
};

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

export async function listAccountSignIns(
  input: { userId: string; view: SignInView; limit?: number; after?: KeysetKey | null; now?: Date },
  client: PrismaClient = defaultPrisma,
): Promise<AccountSignInsPage> {
  const user = await client.user.findUnique({
    where: { id: input.userId },
    select: { id: true, createdAt: true, provider: true, providerUserId: true },
  });
  if (!user) throw new AccountNotFoundError();
  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const now = input.now ?? new Date();

  const where: Prisma.AuthenticatedSessionWhereInput = {
    AND: [
      { userId: user.id },
      ...(input.view === "interactive" ? [interactiveSignInSessionWhere()] : []),
      ...(input.after ? [keysetAfter("issuedAtUtc", input.after) as Prisma.AuthenticatedSessionWhereInput] : []),
    ],
  };
  const fetched = await client.authenticatedSession.findMany({
    where,
    orderBy: [{ issuedAtUtc: "desc" }, { id: "desc" }],
    take: limit + 1,
    // An explicit allow-list: sessionIdHash, parentSessionIdHash's VALUE,
    // deviceIdHash and the raw user-agent preview never leave this function.
    select: {
      id: true,
      issuedAtUtc: true,
      expiresAtUtc: true,
      authMethod: true,
      ssoConnectionId: true,
      parentSessionIdHash: true,
      revokedAtUtc: true,
      revokedReason: true,
      quarantinedAtUtc: true,
      quarantineReason: true,
      quarantineReleaseAtUtc: true,
      lastSeenAtUtc: true,
      lastHeartbeatAtUtc: true,
      countryCode: true,
      uaPreview: true,
      ipPreview: true,
    },
  });
  const page = keysetPage(fetched, limit, (r) => ({ at: r.issuedAtUtc, id: r.id }));

  const items: AccountSessionRow[] = page.rows.map((r) => {
    const quarantineReleased =
      r.quarantineReleaseAtUtc !== null && r.quarantineReleaseAtUtc.getTime() <= now.getTime();
    const lastSeen = [r.lastSeenAtUtc, r.lastHeartbeatAtUtc]
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      id: r.id,
      kind: classifySessionRow(r),
      issuedAtUtc: r.issuedAtUtc.toISOString(),
      expiresAtUtc: r.expiresAtUtc.toISOString(),
      authMethod: r.authMethod,
      viaSsoConnection: r.ssoConnectionId !== null,
      extensionDerived: r.parentSessionIdHash !== null,
      state: recordedSessionState(r, now),
      revokedAtUtc: r.revokedAtUtc ? r.revokedAtUtc.toISOString() : null,
      revokedReason: r.revokedReason,
      quarantined: r.quarantinedAtUtc !== null && !quarantineReleased,
      quarantinedAtUtc: r.quarantinedAtUtc ? r.quarantinedAtUtc.toISOString() : null,
      quarantineReason: r.quarantinedAtUtc ? r.quarantineReason : null,
      lastRequestSeenAtUtc: lastSeen ? lastSeen.toISOString() : null,
      countryCode: r.countryCode,
      client: coarseClientFamily(r.uaPreview),
      ipPreview: maskedIpPreviewOrNull(r.ipPreview),
    };
  });

  return {
    account: {
      id: user.id,
      createdAtUtc: user.createdAt.toISOString(),
      population: isClosedSubject(user.providerUserId)
        ? "closed"
        : user.provider === "GUEST"
          ? "guest"
          : "registered",
    },
    view: input.view,
    items,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    definitions: SIGN_IN_DEFINITIONS,
  };
}
