/**
 * PRA-A-12 — local Google and Apple identity providers for tests.
 *
 * Each provider has its own RSA signing key generated in this process, and
 * mints RS256 id_tokens with the real issuer and the audience the test sets in
 * GOOGLE_CLIENT_ID / APPLE_CLIENT_ID. The API's own verifiers
 * (`verifyGoogleIdToken`, `verifyAppleIdToken`) check them unchanged:
 * signature against the JWKS, audience, issuer, expiry, issued-at window, and
 * the route binds the nonce to an attempt the API started.
 *
 * NO PRODUCTION SEAM. The keys reach the verifier through the one dependency
 * the verifier already has, `fetch` of the provider's JWKS URL, replaced by
 * `installSocialJwksTransport` inside the test process only (vitest's
 * `vi.stubGlobal`). Nothing in `src/` reads an override, so there is nothing
 * a production, staging or misconfigured process could switch on. Every other
 * URL is refused, so a test can never reach a real provider.
 */
import { createSign, generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";

import { vi } from "vitest";

export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys";

type Json = Record<string, unknown>;

export class LocalSocialIdp {
  readonly kid = `local-${randomUUID().slice(0, 8)}`;
  private readonly privateKey: KeyObject;
  readonly publicJwk: Json;

  constructor(
    readonly provider: "google" | "apple",
    readonly audience: string,
  ) {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    this.privateKey = pair.privateKey;
    this.publicJwk = { ...(pair.publicKey.export({ format: "jwk" }) as Json), kid: this.kid, alg: "RS256", use: "sig" };
  }

  get issuer(): string {
    return this.provider === "google" ? "https://accounts.google.com" : "https://appleid.apple.com";
  }

  get jwksUrl(): string {
    return this.provider === "google" ? GOOGLE_JWKS_URL : APPLE_JWKS_URL;
  }

  /** An RS256 id_token. `claims` override the defaults (iss, aud, iat, exp …). */
  idToken(claims: { sub: string; email?: string } & Json, opts: { kid?: string; signWith?: KeyObject } = {}): string {
    const b = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const head = b({ alg: "RS256", kid: opts.kid ?? this.kid, typ: "JWT" });
    const body = b({
      iss: this.issuer,
      aud: this.audience,
      email_verified: this.provider === "apple" ? "true" : true,
      iat: now,
      exp: now + 600,
      ...claims,
    });
    const s = createSign("RSA-SHA256");
    s.update(`${head}.${body}`);
    s.end();
    return `${head}.${body}.${s.sign(opts.signWith ?? this.privateKey).toString("base64url")}`;
  }
}

/**
 * Answer the providers' JWKS URLs from the local keys; refuse everything else.
 * Returns the restore function.
 */
export function installSocialJwksTransport(
  idps: LocalSocialIdp[],
  opts: { passThroughLoopback?: boolean } = {},
): () => void {
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const idp = idps.find((i) => i.jwksUrl === url);
    if (idp) return new Response(JSON.stringify({ keys: [idp.publicJwk] }), { status: 200 });
    // A local stand-in OIDC provider on loopback (test/_fixtures/oidc-local-idp.ts).
    if (opts.passThroughLoopback && new URL(url).hostname === "127.0.0.1") {
      return original(input as never, init);
    }
    throw new Error(`local social IdP transport refuses ${url}`);
  }) as typeof fetch);
  return () => vi.unstubAllGlobals();
}
