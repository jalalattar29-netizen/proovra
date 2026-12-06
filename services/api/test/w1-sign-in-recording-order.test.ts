/**
 * W1 — source contract for PRA-A-04 / PRA-A-14: a sign-in success is recorded
 * only after its session was admitted, and the fixtures that let the
 * integration suite exercise real provider verification have no production
 * seam.
 *
 * Source-text checks (the route modules import the DB client at load); the
 * runtime proof is w1-sign-in-recording.integration.test.ts.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { enclosingSource } from "../../../scripts/source-contract/index.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = resolve(HERE, "../src");
const read = (rel: string) => readFileSync(resolve(SRC_DIR, rel), "utf8");
const AUTH = read("routes/auth.routes.ts");
const SAML = read("routes/saml-auth.routes.ts");
const SSO = read("routes/sso-auth.routes.ts");
const AUTH_SERVICE = read("services/auth.service.ts");

/** Per-handler slices of a route file. */
function handlers(src: string): Array<{ name: string; body: string }> {
  const re = /app\.(post|get)\(\s*"([^"]+)"/g;
  const starts: Array<{ name: string; at: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) starts.push({ name: m[2]!, at: m.index });
  return starts.map((s, i) => ({ name: s.name, body: src.slice(s.at, starts[i + 1]?.at ?? src.length) }));
}

const SIGN_IN_SUCCESS_ACTIONS = [
  "auth.google_login",
  "auth.apple_login",
  "auth.email_login",
  "auth.email_verification_confirm",
  "auth.mfa_verify",
  "auth.mfa_enrollment_completed",
];

describe("W1 — sign-in success is recorded only for an admitted session", () => {
  it("no route writes login_completed directly any more; the one recorder takes the session row id", () => {
    for (const [name, src] of [["auth", AUTH], ["saml", SAML], ["sso", SSO]] as const) {
      expect(src, name).not.toMatch(/fireLoginCompletedAnalytics|noteInteractiveSignIn\(/);
      expect(src, name).not.toContain('eventType: "login_completed"');
    }
    const recorder = read("services/identity/interactive-sign-in-recording.ts");
    expect(recorder).toMatch(/sessionRowId: string;/);
    // Never the hash, sid or token in the event.
    expect(recorder).not.toMatch(/sessionIdHash|\bsid\b:/);
  });

  it("auth.routes: every success follows its admission step in the same handler", () => {
    const withSuccess = handlers(AUTH).filter((h) => h.body.includes("signInSucceeded(req, {"));
    expect(withSuccess.map((h) => h.name).sort()).toEqual(
      [
        "/v1/auth/apple",
        "/v1/auth/email/login",
        "/v1/auth/email/verify",
        "/v1/auth/google",
        "/v1/auth/mfa/enrollment/complete",
        "/v1/auth/mfa/verify",
      ].sort(),
    );
    for (const h of withSuccess) {
      const admitAt = Math.min(
        ...["recordSessionOrRefuse(req,", "recordSsoSessionThroughMfa(req,"]
          .map((k) => h.body.indexOf(k))
          .filter((i) => i >= 0),
      );
      const successAt = h.body.indexOf("signInSucceeded(req, {");
      expect(admitAt, `${h.name} admits a session`).toBeGreaterThanOrEqual(0);
      expect(successAt, `${h.name} records success after admission`).toBeGreaterThan(admitAt);
      // The id comes from the admission result, not from anywhere else.
      expect(enclosingSource(h.body, "signInSucceeded(req, {", "statement", { unique: true })).toMatch(/sessionRowId(: admitted\.sessionId)?,?/);
    }
  });

  it("auth.routes: no sign-in success audit is written outside signInSucceeded", () => {
    for (const action of SIGN_IN_SUCCESS_ACTIONS) {
      const literal = new RegExp(`action: "${action.replace(/\./g, "\\.")}",\\s*outcome: "success"`);
      expect(AUTH, action).not.toMatch(literal);
    }
  });

  it("SAML and SSO routes record the success after completeSsoSession admitted the row, keyed to that row", () => {
    for (const [name, src, count] of [["saml", SAML, 1], ["sso", SSO, 2]] as const) {
      const successHandlers = handlers(src).filter(
        h => h.body.includes("noteAdmittedInteractiveSignIn("),
      );
      expect(successHandlers.length, name).toBe(count);
      expect([...src.matchAll(/noteAdmittedInteractiveSignIn\(/g)].length, name).toBe(count);
      for (const h of successHandlers) {
        const at = h.body.indexOf("noteAdmittedInteractiveSignIn(");
        const before = h.body.slice(0, at);
        expect(before, `${name}: refusal check precedes the success`).toMatch(/if \(!completion\.allowed\)/);
        const call = enclosingSource(
          h.body, "noteAdmittedInteractiveSignIn(", "statement", { unique: true },
        );
        expect(call, name).toContain("sessionRowId: session.id");
      }
    }
  });

  it("PRA-A-14: MFA verify keeps the primary ceremony (MAGIC_LINK, SOCIAL_OAUTH), SSO only with its connection", () => {
    expect(AUTH).toMatch(
      /export function nonSsoPrimaryCeremony\([\s\S]{0,200}authMethod === "MAGIC_LINK" \|\| authMethod === "SOCIAL_OAUTH" \? authMethod : "PASSWORD"/,
    );
    expect(AUTH).toMatch(/ssoProvenance\?\.authMethod \?\? nonSsoPrimaryCeremony\(pendingPayload\.authMethod\)/);
    // The two-valued mapping that downgraded MAGIC_LINK to PASSWORD is gone.
    expect(AUTH).not.toMatch(/pendingPayload\.authMethod === "SOCIAL_OAUTH" \? "SOCIAL_OAUTH" : "PASSWORD"/);
  });
});

describe("W1 — provider fixtures have no production seam", () => {
  it("the Google and Apple verifiers trust only the providers' own JWKS URLs and issuers; nothing in them reads an override", () => {
    const google = AUTH_SERVICE.slice(
      AUTH_SERVICE.indexOf("export async function verifyGoogleIdToken"),
      AUTH_SERVICE.indexOf("export async function exchangeGoogleCodeForIdToken"),
    );
    const apple = AUTH_SERVICE.slice(
      AUTH_SERVICE.indexOf("export async function verifyAppleIdToken"),
      AUTH_SERVICE.indexOf("function normalizeApplePrivateKey"),
    );
    expect(google).toContain('fetchJwks("https://www.googleapis.com/oauth2/v3/certs")');
    expect(google).toContain('assertIssuer(payload.iss, ["https://accounts.google.com", "accounts.google.com"])');
    expect(apple).toContain('fetchJwks("https://appleid.apple.com/auth/keys")');
    expect(apple).toContain('assertIssuer(payload.iss, "https://appleid.apple.com")');
    for (const body of [google, apple]) {
      // The only env read is the audience allow-list (the app's own client ids).
      const envReads = [...body.matchAll(/process\.env\[?\.?["']?([A-Z_]+)/g)].map((m) => m[1]);
      expect(envReads).toEqual([]);
      expect(body).not.toMatch(/JWKS_URL|ISSUER_OVERRIDE|TEST_MODE|NODE_ENV/);
    }
    expect(AUTH_SERVICE).not.toMatch(/process\.env\[?["']?[A-Z_]*(JWKS|ISSUER)[A-Z_]*/);
  });

  it("no source file imports a test fixture", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|mts|js|mjs)$/.test(entry) && /_fixtures|social-idp-fixture|oidc-local-idp/.test(readFileSync(full, "utf8"))) {
          offenders.push(full);
        }
      }
    };
    walk(SRC_DIR);
    expect(offenders).toEqual([]);
  });
});
