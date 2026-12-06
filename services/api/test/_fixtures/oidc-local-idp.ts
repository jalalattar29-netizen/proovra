/**
 * PRA-A-13 — a local stand-in OIDC provider for tests (the same shape as the one
 * in oidc-sign-in-local-idp.integration.test.ts, made reusable).
 *
 * A real HTTP server on loopback that behaves as the OIDC spec says: discovery,
 * JWKS, a token endpoint that checks the client secret and the PKCE proof, and
 * a real RS256 id_token bound to the nonce the API sent. The API reaches it only
 * through the existing test-mode fence for loopback destinations
 * (`isLocalWebhookTestingEnabled`: NODE_ENV === "test" AND
 * AUTOMATION_WEBHOOK_ALLOW_LOOPBACK === "1"), so no production process can be
 * pointed at it. It is not any named IdP.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

export const LOCAL_OIDC_CLIENT_ID = "local-client";
export const LOCAL_OIDC_CLIENT_SECRET = "local-client-secret-value";

export class LocalOidcIdp {
  server!: Server;
  base = "";
  subject = "subject-1";
  email = "person@example.test";
  /** The id_token's `email_verified`; undefined leaves the claim out. */
  emailVerified: boolean | undefined = undefined;
  privateKey!: CryptoKey;
  jwk!: JWK;
  pending: { nonce: string; challenge: string } | null = null;

  async start(): Promise<void> {
    const keys = await generateKeyPair("RS256", { extractable: true });
    this.privateKey = keys.privateKey as CryptoKey;
    this.jwk = { ...(await exportJWK(keys.publicKey)), alg: "RS256", use: "sig", kid: "k1" };
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private json(res: ServerResponse, body: unknown, status = 200) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", this.base);
    if (url.pathname === "/.well-known/openid-configuration") {
      return this.json(res, {
        issuer: this.base,
        authorization_endpoint: `${this.base}/authorize`,
        token_endpoint: `${this.base}/token`,
        userinfo_endpoint: `${this.base}/userinfo`,
        jwks_uri: `${this.base}/jwks`,
      });
    }
    if (url.pathname === "/jwks") return this.json(res, { keys: [this.jwk] });
    if (url.pathname === "/userinfo") return this.json(res, { sub: this.subject, email: this.email, name: "Person" });
    if (url.pathname === "/token") {
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      const form = new URLSearchParams(raw);
      const verifier = form.get("code_verifier");
      const proof = verifier ? createHash("sha256").update(verifier, "ascii").digest("base64url") : null;
      if (form.get("client_secret") !== LOCAL_OIDC_CLIENT_SECRET) return this.json(res, { error: "invalid_client" }, 401);
      if (!this.pending || proof !== this.pending.challenge) return this.json(res, { error: "invalid_grant" }, 400);
      const now = Math.floor(Date.now() / 1000);
      const idToken = await new SignJWT({
        nonce: this.pending.nonce,
        ...(this.emailVerified === undefined ? {} : { email_verified: this.emailVerified }),
      })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(this.base)
        .setAudience(LOCAL_OIDC_CLIENT_ID)
        .setSubject(this.subject)
        .setIssuedAt(now)
        .setExpirationTime(now + 300)
        .sign(this.privateKey);
      return this.json(res, { id_token: idToken, access_token: "access", token_type: "Bearer" });
    }
    return this.json(res, { error: "not_found" }, 404);
  }
}
