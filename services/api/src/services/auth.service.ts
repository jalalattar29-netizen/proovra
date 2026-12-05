import { createPublicKey, createVerify } from "node:crypto";
import { importPKCS8, SignJWT } from "jose";
import { prisma } from "../db.js";
import * as prismaPkg from "@prisma/client";
import { log, error } from "../utils/logger.js";
import { ensurePersonalWorkspace } from "./platform-context/workspace-bootstrap.service.js";
import { parseRegistrationChannel, type RegistrationChannel } from "./identity/registration-channel.js";
import {
  ExistingAccountSignInRequiredError,
  findSelfServeAccountHoldingAddress,
  lockAccountAddress,
} from "./identity/account-address-holder.js";

/**
 * Temporary debug tap for the avatar-ingest pipeline. Set
 * `AVATAR_DEBUG=1` in the API environment to log:
 *   1. What the OAuth provider returned (avatarUrl or null)
 *   2. What the DB row looks like after upsert (avatarUrl written or null)
 * Redact for URL only — never logs id_tokens, emails, or PII beyond the
 * user id. Remove or leave disabled in prod once the pipeline is
 * verified end-to-end.
 */
const AVATAR_DEBUG =
  process.env.AVATAR_DEBUG === "1" || process.env.AVATAR_DEBUG === "true";

function debugAvatar(stage: string, payload: Record<string, unknown>): void {
  if (!AVATAR_DEBUG) return;
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (typeof v === "string" && v.length > 200) {
      safe[k] = v.slice(0, 200) + "…";
    } else {
      safe[k] = v;
    }
  }
  log(`[avatar-debug] ${stage}`, safe);
}

type AuthProfile = {
  provider: prismaPkg.AuthProvider;
  providerUserId: string;
  email?: string | null;
  /** IDENT-022 — false when the provider did not vouch for the address. */
  emailVerified?: boolean;
  displayName?: string | null;
  /** Canonical profile picture URL from the identity provider.
      Google exposes it via the `picture` id_token claim. Apple does
      not expose any picture claim. Custom uploads (future) populate the
      same `User.avatarUrl` column. */
  avatarUrl?: string | null;
  /** PRO-034 — set by the verifiers; the routes consume the attempt with it. */
  binding?: { nonce: string | null; iat: number; exp: number };
  /**
   * OA-02 — the registration channel the client reported. Written ONLY when
   * this call inserts the account; an existing account is never re-attributed.
   */
  registrationChannel?: RegistrationChannel;
};

function must(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

type Jwk = { kid: string; kty: string; n: string; e: string; alg?: string };

let googleJwksCache: Jwk[] | null = null;
let appleJwksCache: Jwk[] | null = null;

/**
 * Every call to Google / Apple (JWKS, token exchange) is bounded, the same way
 * the email transport bounds its provider call (AbortSignal.timeout). Without
 * it a stalled provider held the sign-in request — and its socket — open
 * indefinitely. A timeout throws like any other transport failure, and the
 * routes already answer that as a failed sign-in.
 */
const OAUTH_PROVIDER_FETCH_TIMEOUT_MS = 10_000;

async function fetchJwks(url: string): Promise<Jwk[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(OAUTH_PROVIDER_FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Failed to fetch JWKS: ${url}`);
  const data = (await res.json()) as { keys: Jwk[] };
  return data.keys;
}

function decodeBase64Url(input: string): Buffer {
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");
  return Buffer.from(padded, "base64");
}

function parseJwt(token: string) {
  const [headerB64, payloadB64, signatureB64] = token.split(".");
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new Error("Invalid JWT format");
  }
  const header = JSON.parse(decodeBase64Url(headerB64).toString("utf8")) as {
    kid?: string;
    alg?: string;
  };
  if (header.alg !== "RS256") {
    throw new Error("Unsupported JWT alg");
  }
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString("utf8")) as {
    sub?: string;
    aud?: string | string[];
    iss?: string;
    exp?: number;
    iat?: number;
    nonce?: string;
    email?: string;
    name?: string;
    /** Google-only OIDC claim carrying the user's profile picture URL. */
    picture?: string; email_verified?: boolean | string;
  };
  return { header, payload, signatureB64, signingInput: `${headerB64}.${payloadB64}` };
}

function verifyJwtSignature(jwk: Jwk, signingInput: string, signatureB64: string) {
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(signingInput);
  verifier.end();
  const signature = decodeBase64Url(signatureB64);
  return verifier.verify(key, signature);
}

function assertAudience(payloadAud: string | string[] | undefined, expected: string | string[]) {
  if (!payloadAud) throw new Error("Missing aud");
  const values = Array.isArray(payloadAud) ? payloadAud : [payloadAud];
  const allowed = Array.isArray(expected) ? expected : [expected];
  if (!values.some((v) => allowed.includes(v))) throw new Error("Invalid aud");
}

/**
 * The set of accepted OIDC audiences for a provider. Web + native clients have
 * DIFFERENT audiences (web Service ID / web client id vs the iOS bundle id /
 * native client ids), so a single-audience check rejected every native token.
 * This reads an explicit comma-separated allowlist (`<PRIMARY>S`) and always
 * includes the existing single `<PRIMARY>` value — so existing deployments keep
 * working unchanged, and native audiences are added by setting the list env.
 * Still a strict, explicit allowlist — never a wildcard.
 */
export function allowedAudiences(primaryEnv: string, listEnv: string): string[] {
  const all = new Set<string>();
  for (const raw of (process.env[listEnv] ?? "").split(",")) {
    const v = raw.trim();
    if (v) all.add(v);
  }
  const primary = process.env[primaryEnv];
  if (primary) all.add(primary);
  if (all.size === 0) throw new Error(`${primaryEnv} is not set`);
  return [...all];
}

function assertIssuer(payloadIss: string | undefined, expected: string | string[]) {
  const issuers = Array.isArray(expected) ? expected : [expected];
  if (!payloadIss || !issuers.includes(payloadIss)) throw new Error("Invalid iss");
}

function assertNotExpired(payloadExp: number | undefined) {
  if (!payloadExp) throw new Error("Missing exp");
  if (Date.now() / 1000 >= payloadExp) throw new Error("Token expired");
}

/**
 * PRO-034 (AUTH-28) — how old an id_token may be when it is presented. A sign-in
 * presents its token within seconds; the window is the nonce's own life. A token
 * from the future beyond a minute of clock skew is refused as well.
 */
export const ID_TOKEN_MAX_AGE_SECONDS = 10 * 60;
const ID_TOKEN_CLOCK_SKEW_SECONDS = 60;

function assertIssuedRecently(payloadIat: number | undefined) {
  if (typeof payloadIat !== "number" || !Number.isFinite(payloadIat)) throw new Error("Missing iat");
  const now = Date.now() / 1000;
  if (payloadIat > now + ID_TOKEN_CLOCK_SKEW_SECONDS) throw new Error("iat in the future");
  if (now - payloadIat > ID_TOKEN_MAX_AGE_SECONDS) throw new Error("Token too old");
}

/** The claims that bind an accepted id_token to one attempt (PRO-034). */
function bindingClaims(payload: { nonce?: unknown; iat?: number; exp?: number }) {
  return {
    nonce: typeof payload.nonce === "string" && payload.nonce.length > 0 ? payload.nonce : null,
    iat: payload.iat as number,
    exp: payload.exp as number,
  };
}

/**
 * IDENT-022 — whether the provider vouches for the address. Apple sends the
 * string "true". Anything else is not a voucher, so the address gets no verified
 * stamp and no claim on a historical guest row.
 */
function emailVerifiedClaim(claim: unknown): boolean {
  return claim === true || claim === "true";
}

export async function verifyGoogleIdToken(idToken: string): Promise<AuthProfile> {
  if (!googleJwksCache) {
    googleJwksCache = await fetchJwks("https://www.googleapis.com/oauth2/v3/certs");
  }
  const { header, payload, signatureB64, signingInput } = parseJwt(idToken);
  let jwk = googleJwksCache.find((key) => key.kid === header.kid);
  if (!jwk) {
    googleJwksCache = await fetchJwks("https://www.googleapis.com/oauth2/v3/certs");
    jwk = googleJwksCache.find((key) => key.kid === header.kid);
  }
  if (!jwk) throw new Error("Unknown key id");
  if (!verifyJwtSignature(jwk, signingInput, signatureB64)) {
    throw new Error("Invalid signature");
  }
  assertAudience(payload.aud, allowedAudiences("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_IDS"));
  assertIssuer(payload.iss, ["https://accounts.google.com", "accounts.google.com"]);
  assertNotExpired(payload.exp);
  assertIssuedRecently(payload.iat);
  const profile = {
    provider: prismaPkg.AuthProvider.GOOGLE,
    providerUserId: String(payload.sub),
    email: payload.email ? String(payload.email) : null,
    emailVerified: emailVerifiedClaim(payload.email_verified),
    displayName: payload.name ? String(payload.name) : null,
    avatarUrl: payload.picture ? String(payload.picture) : null,
    binding: bindingClaims(payload),
  };
  debugAvatar("google.verifyIdToken", {
    providerUserId: profile.providerUserId,
    hasPictureClaim: Boolean(payload.picture),
    avatarUrl: profile.avatarUrl,
  });
  return profile;
}

export async function exchangeGoogleCodeForIdToken(code: string): Promise<string> {
  const clientId = must("GOOGLE_CLIENT_ID");
  const clientSecret = must("GOOGLE_CLIENT_SECRET");
  const redirectUri = must("GOOGLE_REDIRECT_URI");

  // ✅ safe logs (no secrets, no code)
  log("[Google Token Exchange] Request", {
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code_length: code?.length ?? 0,
  });

  const body = new URLSearchParams();
  body.set("code", code);
  body.set("client_id", clientId);
  body.set("client_secret", clientSecret);
  body.set("redirect_uri", redirectUri);
  body.set("grant_type", "authorization_code");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(OAUTH_PROVIDER_FETCH_TIMEOUT_MS),
  });

  const json = (await res.json()) as {
    id_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok) {
    // ✅ no raw body dump
    error("[Google Token Exchange] Failed:", {
      status: res.status,
      error: json.error,
      error_description: json.error_description,
    });

    if (json.error === "invalid_grant") throw new Error("invalid_code");
    if (
      json.error === "redirect_uri_mismatch" ||
      json.error_description?.toLowerCase().includes("redirect")
    ) {
      throw new Error("redirect_uri_mismatch");
    }
    throw new Error("token_exchange_failed");
  }

  if (!json.id_token) throw new Error("token_exchange_failed");
  return json.id_token;
}

export async function verifyAppleIdToken(idToken: string): Promise<AuthProfile> {
  if (!appleJwksCache) {
    try {
      appleJwksCache = await fetchJwks("https://appleid.apple.com/auth/keys");
    } catch {
      throw new Error("apple_jwks_fetch_failed");
    }
  }
  const { header, payload, signatureB64, signingInput } = parseJwt(idToken);
  let jwk = appleJwksCache.find((key) => key.kid === header.kid);
  if (!jwk) {
    try {
      appleJwksCache = await fetchJwks("https://appleid.apple.com/auth/keys");
    } catch {
      throw new Error("apple_jwks_fetch_failed");
    }
    jwk = appleJwksCache.find((key) => key.kid === header.kid);
  }
  if (!jwk) throw new Error("Unknown key id");
  if (!verifyJwtSignature(jwk, signingInput, signatureB64)) {
    throw new Error("invalid_id_token");
  }
  try {
    assertAudience(payload.aud, allowedAudiences("APPLE_CLIENT_ID", "APPLE_CLIENT_IDS"));
    assertIssuer(payload.iss, "https://appleid.apple.com");
    assertNotExpired(payload.exp);
    assertIssuedRecently(payload.iat);
  } catch {
    throw new Error("invalid_id_token");
  }
  return {
    provider: prismaPkg.AuthProvider.APPLE,
    providerUserId: String(payload.sub),
    email: payload.email ? String(payload.email) : null,
    emailVerified: emailVerifiedClaim(payload.email_verified),
    displayName: payload.name ? String(payload.name) : null,
    // Apple id_token does not include a picture claim. Users can upload
    // a custom avatar later (populates the same User.avatarUrl column).
    avatarUrl: null,
    binding: bindingClaims(payload),
  };
}

function normalizeApplePrivateKey(raw: string) {
  if (raw.includes("\\n")) {
    return raw.replace(/\\n/g, "\n");
  }
  return raw;
}

export async function createAppleClientSecret(): Promise<string> {
  const teamId = must("APPLE_TEAM_ID");
  const keyId = must("APPLE_KEY_ID");
  const clientId = must("APPLE_CLIENT_ID");
  const privateKey = normalizeApplePrivateKey(must("APPLE_PRIVATE_KEY"));

  const now = Math.floor(Date.now() / 1000);
  const exp = now + 60 * 60 * 24 * 180;
  const key = await importPKCS8(privateKey, "ES256");

  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .setAudience("https://appleid.apple.com")
    .setIssuer(teamId)
    .setSubject(clientId)
    .sign(key);
}

export async function exchangeAppleCodeForIdToken(code: string): Promise<string> {
  const clientId = must("APPLE_CLIENT_ID");
  const redirectUri = must("APPLE_REDIRECT_URI");
  const clientSecret = await createAppleClientSecret();

  // ✅ safe logs (no secrets, no code)
  log("[Apple Token Exchange] Start", { clientId, redirectUri });

  const body = new URLSearchParams();
  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("client_id", clientId);
  body.set("client_secret", clientSecret);
  body.set("redirect_uri", redirectUri);

  log("[Apple Token Exchange] Calling token endpoint...");

  const res = await fetch("https://appleid.apple.com/auth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(OAUTH_PROVIDER_FETCH_TIMEOUT_MS),
  });

  const json = (await res.json()) as {
    id_token?: string;
    error?: string;
    error_description?: string;
  };

  // ✅ never log body / id_token
  log("[Apple Token Exchange] Response", {
    status: res.status,
    has_id_token: Boolean(json.id_token),
    error: json.error,
  });

  if (!res.ok) {
    if (json.error === "invalid_grant") {
      error(
        "[Apple Token Exchange] Invalid grant (code may be invalid/expired):",
        json.error_description
      );
      throw new Error("invalid_code");
    }
    if (
      json.error === "invalid_client" ||
      json.error_description?.toLowerCase().includes("redirect")
    ) {
      error("[Apple Token Exchange] Redirect URI mismatch:", json.error_description);
      throw new Error("redirect_uri_mismatch");
    }
    error("[Apple Token Exchange] Token exchange failed:", json.error, json.error_description);
    throw new Error("token_exchange_failed");
  }

  if (!json.id_token) {
    error("[Apple Token Exchange] No id_token in response");
    throw new Error("token_exchange_failed");
  }

  log("[Apple Token Exchange] Success");
  return json.id_token;
}

// PHASE 10 (2026-07-23) — Guest Login was physically REMOVED. The guest login
// bootstrap and the guest evidence-custody helper no longer live in the
// authentication service; guest is no longer an authentication concept.
// Historical guest-owned Evidence custody now lives in the evidence domain as a
// non-interactive helper: evidence-legacy-custody.ts.

/**
 * PRO-010 (AUTH-04) — the legacy (provider, subject) pair of an account whose
 * identity was unlinked. It keeps the users unique pair satisfied and can never
 * equal a provider subject, so that identity no longer resolves to the account.
 */
const DETACHED_SUBJECT_PREFIX = "unlinked:";

export function detachedLegacySubject(linkId: string): string {
  return `${DETACHED_SUBJECT_PREFIX}${linkId}`;
}

export function isDetachedLegacySubject(providerUserId: string | null | undefined): boolean {
  return typeof providerUserId === "string" && providerUserId.startsWith(DETACHED_SUBJECT_PREFIX);
}

export async function upsertUser(profile: AuthProfile) {
  return upsertUserWithEmailLink(profile);
}

/**
 * The account a provider subject signs in to, by subject only: its own legacy
 * (provider, providerUserId) pair, else an ACTIVE identity link. Null when the
 * subject has no account yet.
 */
async function resolveAccountForSubject(profile: AuthProfile) {
  let user = await prisma.user.findUnique({
    where: {
      provider_providerUserId: {
        provider: profile.provider,
        providerUserId: profile.providerUserId,
      },
    },
  });

  // PRO-010 (AUTH-04) — an identity its account UNLINKED does not sign in
  // there through the account's own pair. Unlink now detaches the pair; an
  // account unlinked before that still carries it next to a REVOKED link, and
  // is detached here, the first time the identity is presented again.
  if (user) {
    const pairLink = await prisma.userIdentityLink.findUnique({
      where: {
        user_identity_links_provider_subject_uniq: {
          provider: profile.provider,
          providerSubjectId: profile.providerUserId,
        },
      },
      select: { id: true, status: true },
    });
    if (pairLink && pairLink.status !== "ACTIVE") {
      await prisma.user.updateMany({
        where: {
          id: user.id,
          provider: profile.provider,
          providerUserId: profile.providerUserId,
        },
        data: { providerUserId: detachedLegacySubject(pairLink.id) },
      });
      user = null;
    }
  }

  // Lifecycle Phase 3 — linked login methods. When the legacy
  // (provider, providerUserId) pair resolves no native account, an ACTIVE
  // identity link is authoritative: a password account that linked Google
  // signs into THAT account even though its legacy provider column says
  // EMAIL. Resolution is by the provider-verified subject id — NEVER by
  // email equality.
  if (!user) {
    const activeLink = await prisma.userIdentityLink.findFirst({
      where: {
        provider: profile.provider,
        providerSubjectId: profile.providerUserId,
        status: "ACTIVE",
      },
      select: { userId: true },
    });
    if (activeLink) {
      user = await prisma.user.findUnique({
        where: { id: activeLink.userId },
      });
    }
  }
  return user;
}

function isUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { code?: unknown }).code === "P2002");
}

/**
 * B1-F-004 — the creation half of a first sign-in (see the call site). Returns
 * the new account, or null when a concurrent writer took this subject first
 * (its pair or its ACTIVE link): the caller resolves again by subject. Throws
 * ExistingAccountSignInRequiredError when a verified self-serve account holds
 * the provider-verified address.
 */
async function createAccountForFirstSignIn(
  profile: AuthProfile,
  ctx: { providerVouchesForEmail: boolean; isOAuthProvider: boolean; now: Date },
) {
  try {
    return await prisma.$transaction(async (tx) => {
      if (profile.email && ctx.providerVouchesForEmail) {
        await lockAccountAddress(tx, profile.email);
        // A concurrent first sign-in of THIS subject committed while we waited
        // for the lock: it is this person's account, not someone else's
        // address — resolve to it by subject.
        const subjectTaken =
          (await tx.user.findUnique({
            where: {
              provider_providerUserId: { provider: profile.provider, providerUserId: profile.providerUserId },
            },
            select: { id: true },
          })) ??
          (await tx.userIdentityLink.findFirst({
            where: { provider: profile.provider, providerSubjectId: profile.providerUserId, status: "ACTIVE" },
            select: { id: true },
          }));
        if (subjectTaken) return null;
        if (await findSelfServeAccountHoldingAddress(tx, profile.email)) {
          throw new ExistingAccountSignInRequiredError();
        }
      }
      const user = await tx.user.create({
        data: {
          provider: profile.provider,
          providerUserId: profile.providerUserId,
          email: profile.email ?? null,
          displayName: profile.displayName ?? null,
          // Provider-supplied avatar (Google `picture` claim, Apple none).
          // Custom uploads (future) overwrite this on the profile page.
          avatarUrl: profile.avatarUrl ?? null,
          ...(ctx.providerVouchesForEmail ? { emailVerifiedAt: ctx.now } : {}),
          // OA-02 — attribution, written once, here, with the row.
          registrationChannel: parseRegistrationChannel(profile.registrationChannel),
        },
      });
      if (ctx.isOAuthProvider) {
        // A REVOKED row of this subject is re-owned (PRO-009); an ACTIVE row of
        // another account is never touched — the create below then violates
        // the subject's unique index and the whole creation rolls back.
        const reclaimed = await tx.userIdentityLink.updateMany({
          where: {
            provider: profile.provider,
            providerSubjectId: profile.providerUserId,
            status: "REVOKED",
          },
          data: { userId: user.id, status: "ACTIVE", revokedAtUtc: null, lastUsedAtUtc: ctx.now },
        });
        if (reclaimed.count === 0) {
          await tx.userIdentityLink.create({
            data: {
              userId: user.id,
              provider: profile.provider,
              providerSubjectId: profile.providerUserId,
              normalizedEmail: profile.email?.toLowerCase() ?? null,
              providerEmailVerified: ctx.providerVouchesForEmail,
              status: "ACTIVE",
              lastUsedAtUtc: ctx.now,
            },
          });
        }
      }
      return user;
    });
  } catch (err) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

export async function upsertUserWithEmailLink(profile: AuthProfile) {
  return (await upsertUserWithEmailLinkOutcome(profile)).user;
}

/**
 * OA-02 — the same sign-in, also saying whether THIS call inserted the
 * account. `created` is true only for a brand-new `User` row: a repeat
 * sign-in, a sign-in through a linked method and the in-place retirement of a
 * historical guest row are all `false`, so a caller counting registrations
 * counts each account once.
 */
export async function upsertUserWithEmailLinkOutcome(profile: AuthProfile) {
  debugAvatar("upsertUser.in", {
    provider: profile.provider,
    providerUserId: profile.providerUserId,
    incomingAvatarUrl: profile.avatarUrl ?? null,
  });
  let user = await resolveAccountForSubject(profile);

  // EV3 — OAuth providers (Google, Apple) have already verified the
  // email address before issuing the id_token we accepted here.
  // Stamp emailVerifiedAt on the user record so the email-verification
  // login guard treats OAuth users as already-verified and never asks
  // them to click a link.
  const isOAuthProvider =
    profile.provider === prismaPkg.AuthProvider.GOOGLE ||
    profile.provider === prismaPkg.AuthProvider.APPLE;
  const providerVouchesForEmail = isOAuthProvider && profile.emailVerified !== false;
  const now = new Date();

  // HISTORICAL DATA MIGRATION (§7-permitted, non-interactive): Guest Login is
  // removed and no new provider=GUEST rows are created. But a HISTORICAL guest
  // row that carried an email may match a first-time OAuth sign-in; when it
  // does we RETIRE the legacy guest by upgrading it in place to the real OAuth
  // identity, preserving its Evidence ownership/custody. This never
  // authenticates a guest — the resulting session is OAuth. When no historical
  // guest row exists (the common case) this is a no-op.
  if (!user && profile.email && providerVouchesForEmail) {
    const legacyGuestRow = await prisma.user.findFirst({
      where: { email: profile.email, provider: prismaPkg.AuthProvider.GUEST },
    });
    if (legacyGuestRow) {
      user = await prisma.user.update({
        where: { id: legacyGuestRow.id },
        data: {
          provider: profile.provider,
          providerUserId: profile.providerUserId,
          displayName: profile.displayName ?? legacyGuestRow.displayName,
          email: profile.email ?? legacyGuestRow.email,
          // Take the provider's avatar iff we have one and the legacy row has
          // none — historical guest rows never uploaded custom avatars, so this
          // can never clobber user-chosen imagery.
          ...(profile.avatarUrl && !legacyGuestRow.avatarUrl
            ? { avatarUrl: profile.avatarUrl }
            : {}),
          ...(providerVouchesForEmail && !legacyGuestRow.emailVerifiedAt
            ? { emailVerifiedAt: now }
            : {}),
        },
      });
    }
  }

  let createdNow = false;
  if (!user) {
    /*
     * B1-F-004 (free-audit 0ea0) — A FIRST-TIME SUBJECT OPENS AN ACCOUNT ONLY
     * WHEN NOBODY ELSE HOLDS ITS VERIFIED ADDRESS, AND IT OPENS IT WHOLE.
     *
     * One transaction: the per-address lock a password registration also takes,
     * the holder check (account-address-holder.ts — a verified, self-serve, open
     * account), the User row and its ACTIVE identity link. A holder means the
     * person already has an account: refuse with a guidance code (sign in there,
     * connect this provider through the step-up linking flow) — nothing is
     * created, merged or linked. An unverified provider address neither checks
     * nor reveals anything; it opens an account as before.
     *
     * The link is written WITH the row, not best-effort after it: a concurrent
     * link of this subject to another account (identity-links.routes.ts) or a
     * concurrent first sign-in of the same subject hits a unique index and rolls
     * the whole creation back, and the sign-in resolves again to whichever
     * account won — one subject never ends up split across two accounts.
     */
    const created = await createAccountForFirstSignIn(profile, {
      providerVouchesForEmail,
      isOAuthProvider,
      now,
    });
    if (created) {
      user = created;
      createdNow = true;
    } else {
      user = await resolveAccountForSubject(profile);
      if (!user) throw new Error("first_sign_in_conflict_unresolved");
    }
  }
  if (!createdNow) {
    // B-04 — the address this sign-in writes. When it differs from the held
    // one, the old verification stamp proves nothing about it: the account is
    // verified now if the provider vouches for the new address, otherwise not
    // at all (invitation acceptance and reset trust `emailVerifiedAt`).
    const normalizedAddress = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
    /*
     * PRO-A1-04 — A LINKED SIGN-IN METHOD NEVER REWRITES THE ACCOUNT'S ADDRESS.
     *
     * Only an account the provider itself created (its own provider pair is
     * this subject) follows the provider's address. An account reached through
     * a UserIdentityLink (a password account that linked Google/Apple) keeps
     * its own address and verification stamp: the password login id, reset
     * lookup, notifications and invitation matching stay on the address the
     * owner chose. And even a provider-created account does not take an
     * address another self-serve account already holds verified (B1-F-004:
     * one verified self-serve account per address).
     */
    const ownsProviderPair =
      user.provider === profile.provider && user.providerUserId === profile.providerUserId;
    let addressMayChange =
      isOAuthProvider &&
      ownsProviderPair &&
      Boolean(profile.email) &&
      normalizedAddress(profile.email) !== normalizedAddress(user.email);
    if (addressMayChange && profile.email) {
      const holder = await findSelfServeAccountHoldingAddress(prisma, profile.email);
      if (holder && holder.id !== user.id) addressMayChange = false;
    }
    const emailChanged = addressMayChange;
    const sameAddress = normalizedAddress(profile.email ?? user.email) === normalizedAddress(user.email);
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        email: emailChanged ? (profile.email ?? user.email) : user.email,
        displayName: profile.displayName ?? user.displayName,
        // OAuth email-verification guard FIRST: for GOOGLE / APPLE
        // sign-ins, stamp emailVerifiedAt when the existing row has none
        // yet — never overwrite an existing verification timestamp (keeps
        // the original audit point), and never applied for non-OAuth
        // providers. Kept ahead of the avatar backfill so the OAuth
        // verification guard is the first conditional in the payload.
        // A changed address re-decides it (B-04, above).
        ...(emailChanged
          ? { emailVerifiedAt: providerVouchesForEmail ? now : null }
          : providerVouchesForEmail && !user.emailVerifiedAt && sameAddress
            ? { emailVerifiedAt: now }
            : {}),
        // Backfill avatarUrl on repeat sign-in ONLY when the row has
        // no avatar yet — this rescues existing accounts created before
        // this fix, but never overwrites a custom uploaded avatar. Also
        // never null-out on a subsequent sign-in that lacks a picture
        // (e.g. Google user removes their photo).
        ...(profile.avatarUrl && !user.avatarUrl
          ? { avatarUrl: profile.avatarUrl }
          : {}),
      },
    });
  }

  // Lifecycle Phase 3 — keep the identity-link inventory fresh: every
  // successful OAuth sign-in upserts its ACTIVE link + lastUsedAtUtc
  // (this also creates links going forward for accounts predating the
  // link model). Binding follows the just-verified provider subject —
  // the authenticated possessor of the identity is its rightful owner,
  // so a previously revoked link re-binds to the account that just
  // signed in with it. Best-effort: an inventory write never blocks
  // authentication.
  //
  // PRO-009 (AUTH-03) — the write never takes an ACTIVE link of ANOTHER
  // account: it re-binds only this account's own row or a REVOKED one.
  if (isOAuthProvider && user) {
    const signedInUserId = user.id;
    await (async () => {
      const freshened = await prisma.userIdentityLink.updateMany({
        where: {
          provider: profile.provider,
          providerSubjectId: profile.providerUserId,
          OR: [{ userId: signedInUserId }, { status: "REVOKED" }],
        },
        data: {
          userId: signedInUserId,
          status: "ACTIVE",
          revokedAtUtc: null,
          lastUsedAtUtc: now,
        },
      });
      if (freshened.count > 0) return;
      await prisma.userIdentityLink.create({
        data: {
          userId: signedInUserId,
          provider: profile.provider,
          providerSubjectId: profile.providerUserId,
          normalizedEmail: profile.email?.toLowerCase() ?? null,
          providerEmailVerified: providerVouchesForEmail,
          status: "ACTIVE",
          lastUsedAtUtc: now,
        },
      });
    })().catch(() => null);
  }

  // UC-COM-004 — the ONE initial-entitlement writer (serialised per user).
  {
    const { ensureEntitlement } = await import("./billing.service.js");
    await ensureEntitlement(user.id);
  }

  // PERSONAL-FIRST RESCUE — eagerly bootstrap the personal workspace
  // and set users.current_workspace_id on every OAuth / email-link
  // sign-in so the actor can immediately use the core product without
  // depending on the first /v1/platform/context request to succeed.
  //
  // Idempotent (`ensurePersonalWorkspace` returns the existing
  // personal team on re-runs — see workspace-bootstrap.service.ts).
  // We only set `currentWorkspaceId` when it is NULL so we never
  // clobber a guest-conversion or operator-chosen workspace.
  //
  // Non-fatal: bootstrap failures fall through (lazy bootstrap inside
  // buildPlatformContext is the secondary safety net) so authentication
  // itself is never blocked by a degraded workspace section.
  debugAvatar("upsertUser.out", {
    userId: user.id,
    provider: user.provider,
    finalAvatarUrl: user.avatarUrl ?? null,
  });

  try {
    const personal = await ensurePersonalWorkspace({ userId: user.id });
    if (!user.currentWorkspaceId && personal.teamId) {
      await prisma.user.update({
        where: { id: user.id },
        data: { currentWorkspaceId: personal.teamId },
      });
    }
  } catch (err) {
    error("[upsertUserWithEmailLink] eager bootstrap failed (non-fatal)", {
      userId: user.id,
      error: (err as Error)?.message ?? String(err),
    });
  }

  return { user, created: createdNow };
}