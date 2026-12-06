/**
 * Phase R8.2 — Real SAML Service Provider routes.
 *
 *   GET  /v1/auth/saml/:connectionId/login     — HTTP-Redirect binding initiation
 *   POST /v1/auth/saml/acs                     — HTTP-POST binding ACS handler
 *   GET  /v1/auth/saml/metadata/:connectionId  — SP metadata XML (for IdP config)
 *
 * Hard rules:
 *   - Unsigned assertions are ALWAYS rejected (saml-assertion.service.ts).
 *   - IdP certificate is pinned from SsoConnection.samlCertificate; KeyInfo
 *     in the assertion is IGNORED.
 *   - Replay protection: SsoCallbackAttempt rows via persistSamlCallbackAttempt;
 *     consumeCallbackAttempt atomically flips PENDING → CONSUMED.
 *   - InResponseTo MUST match the stored AuthnRequest ID.
 *   - Audience restriction enforced against the SP entityID.
 *   - MFA enforcement runs AFTER assertion validation via
 *     resolveLoginMfaEnforcement (same path as OIDC).
 *   - The cookie shape MUST match the existing auth route's cookie
 *     (proovra_session, httpOnly, secure, sameSite: lax, 30-day maxAge).
 *   - No raw assertion XML, NameID, SAML attributes, certificates, or
 *     session tokens are ever logged.
 *   - No open redirects — every redirectAfter is validated against
 *     isSafeRedirectAfter before being written to the DB and at consume.
 *   - This file DOES NOT modify sso-auth.routes.ts or auth.routes.ts.
 *     It is an additive surface registered separately in server.ts.
 */

import { createHash } from "node:crypto";
import {
  setMfaEnrollmentCookie,
  signMfaEnrollmentToken,
} from "../services/auth/mfa-enrollment-session.js";

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isProovraProductionRequest, sessionCookieClearDomains } from "../http/cors-origin-policy.js";
import { getSecret } from "../config/runtime-secrets.js";
import { z } from "zod";

import { prisma } from "../db.js";
// FINAL-002 (2026-08-15) — the four operator-facing SAML routes below declared
// their gate as `{ config: { requireAuth: true } }`. Fastify route `config` is
// inert data: NOTHING in this service reads `routeOptions.config.requireAuth`,
// and `req.user` is populated in exactly one place — `requireAuth` itself. So
// the flag authenticated nobody, and every handler's `req.user?.sub` lookup was
// permanently `undefined`, returning 401 to a legitimately signed-in OWNER/ADMIN.
// The effect was not an open door but a sealed one: IdP metadata ingestion,
// connection testing and SAML certificate rotation were unreachable in
// production, including the rotation an operator needs when an IdP certificate
// is about to expire. The real preHandler is the fix; the in-handler ACTIVE
// OWNER/ADMIN check bound to the connection's own teamId stays as the tenant
// authority.
import { requireAuth } from "../middleware/auth.js";
import {
  signJwt,
  signMfaPendingToken,
  MFA_PENDING_TTL_SECONDS,
  mintedSessionClaims,
} from "../services/jwt.js";
import { noteAdmittedInteractiveSignIn } from "../services/identity/interactive-sign-in-recording.js";
import {
  completeSamlIdpStepUp,
  isStepUpIdpState,
} from "../services/identity-security/step-up-idp-flow.js";
import {
  LoginMfaContextUnavailableError,
  resolveLoginMfaEnforcement,
} from "../services/security/login-mfa-enforcement.service.js";
import {
  createMfaPendingChallenge,
  MfaLoginTemporarilyLockedError,
} from "../services/security/mfa.service.js";
import {
  validateSamlResponse,
  SamlAssertionError,
  // PHASE 8 §11.2 — mandatory-issuer remediation predicate.
  samlConnectionRequiresIssuerRemediation,
} from "../services/security/saml-assertion.service.js";
import {
  handleSamlAssertion,
  resolveAssertedEmail,
  SamlMappingError,
} from "../services/security/saml-user-mapping.service.js";
// SAML admin endpoints are Enterprise-only — gate resolver imported
// from a shared service to keep this file within the R8 baseline.
import { resolveSamlConnectionEnterpriseGate } from "../services/enterprise-gate-resolvers.service.js";
import {
  buildSamlAuthnRequest,
} from "../services/security/saml-authn-request.service.js";
import {
  parseSamlMetadata,
  SamlMetadataError,
} from "../services/security/saml-metadata.service.js";
import {
  parseCertExpiry,
  getCertExpiryStatus,
  emitCertExpiryWarningIfNeeded,
} from "../services/security/saml-cert.service.js";
import {
  consumeCallbackAttempt,
  markCallbackFailed,
  noteSsoFailure,
  noteSsoSuccess,
  persistSamlCallbackAttempt,
  recordSamlAssertionUse,
} from "../services/access-control/sso-hardening.service.js";
import {
  recordAuthenticatedSession,
  requestDeviceIdHash,
} from "../services/access-control/session-inventory.service.js";
// 2026-10-28 — SP endpoint identities shared with the IDP_REAUTH step-up round
// trip (byte-identical ACS URL / entityID / signing key resolution).
import {
  samlAcsUrl as buildAcsUrl,
  samlSpEntityId as buildSpEntityId,
  samlSpSigningKey as resolveSpSigningKey,
  signInErrorUrl,
  webPageUrl,
} from "../services/access-control/sso-endpoints.js";
import {
  clearSsoBrowserBinding,
  setSsoBrowserBinding,
  ssoBrowserBindingMatches,
  readSsoAttemptChannel,
  setSsoAttemptChannel,
} from "../services/access-control/sso-browser-binding.js";
import { trustedClientIpKey } from "../middleware/client-ip.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
import { completeSsoSession } from "../services/identity/sso-session-completion.service.js";
import {
  setOrganizationLinkCookie,
  type PendingOrganizationLink,
} from "../services/identity/organization-link-consent.service.js";
import { enforceSsoLoginPolicy } from "../services/access-control/sso-login-policy.service.js";
import {
  evaluateOrganizationIdentityAuthority,
  ORGANIZATION_IDENTITY_ADMIN_REQUIRED,
} from "../services/identity/organization-identity-authority.js";

import { safeEmitSecurityEvent } from "../services/security/security-event.service.js";
import { emitTenantAudit } from "../services/audit/tenant-audit.service.js";
import { bump } from "../services/ops/metrics.service.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { evaluateAccess, loadMemberAccessSnapshot } from "../services/identity/access-policy.service.js";
import {
  isNativeCodeChallenge,
  isNativeSsoState,
  issueNativeSsoCode,
  nativeSsoErrorUrl,
  recordNativeSsoChallenge,
} from "../services/access-control/sso-native-handoff.service.js";
// PHASE 11 — canonical safe-destination helper + internal URL builder.
// Used ONLY to validate/compose the post-login destination string; the
// issuer/audience/nonce/RelayState/signed-state protections above are
// untouched.
import {
  safeIntendedDestination,
  absoluteInternalUrl,
  internalNavPath,
} from "@proovra/shared";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SAML_LOGIN_TTL_SECONDS = 10 * 60; // 10 minutes — matches OIDC TTL
const SAML_LOGIN_RATE_LIMIT_PER_MIN = 30;
const SAML_DEFAULT_NAME_ID_FORMAT =
  "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress";

// ---------------------------------------------------------------------------
// Helpers (mirror sso-auth.routes.ts helpers exactly for session consistency)
// ---------------------------------------------------------------------------

function ipPreview(req: FastifyRequest): string | null {
  const ip = req.ip ?? "";
  if (!ip) return null;
  if (ip.includes(".")) {
    const parts = ip.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.•••`;
  }
  return ip.slice(0, 10) + "…";
}

function uaPreview(req: FastifyRequest): string | null {
  const raw = req.headers["user-agent"];
  if (typeof raw !== "string") return null;
  return raw.trim().slice(0, 120);
}

function deviceIdHash(req: FastifyRequest): string | null {
  return requestDeviceIdHash(req.headers);
}

function sanitiseRedirectAfter(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 400) return null;
  return trimmed;
}

/**
 * Bounce the user to /auth?saml_error=… with a sanitised reason code.
 * No raw assertion content, NameID, or IdP error text is passed through.
 *
 * PHASE 11 — `redirectAfter` (sourced from the persisted SsoCallbackAttempt
 * row) is re-validated through the canonical `safeIntendedDestination`
 * helper before it is ever written into the bounce URL's query string, so a
 * tampered/replayed value can never carry an open-redirect target. This is
 * defense-in-depth: the hardening service already validates on persist.
 */
function bounceToSamlError(
  reply: FastifyReply,
  reason: string,
  redirectAfter?: string | null,
): void {
  const destination = redirectAfter ? safeIntendedDestination(redirectAfter) : "/";
  reply.code(302).redirect(signInErrorUrl("saml_error", reason, destination));
}

/**
 * PHASE 11 — resolve the post-login destination for a successful SAML
 * session. An explicit `redirectAfter` is validated through the canonical
 * `safeIntendedDestination` helper (never an open redirect); absent a
 * destination we default to the workspace home, unchanged from prior
 * behaviour.
 */
function resolvePostLoginDestination(
  redirectAfter: string | null | undefined,
): string {
  return redirectAfter ? safeIntendedDestination(redirectAfter) : "/home";
}

/**
 * Sets the proovra_session cookie with the same options as sso-auth.routes.ts
 * and auth.routes.ts so the auth middleware accepts the session.
 */
function setSessionCookie(
  req: FastifyRequest,
  reply: FastifyReply,
  token: string,
): void {
  const host = req.headers["host"] ?? "";
  const origin = req.headers["origin"] ?? "";
  const productionDomain =
    process.env["SSO_COOKIE_DOMAIN"] ||
    (isProovraProductionRequest(host, origin)
      ? ".proovra.com"
      : undefined);
  const secure =
    process.env["SSO_COOKIE_SECURE"] === "true" || !!productionDomain;
  const opts = {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
    domain: productionDomain,
    maxAge: 60 * 60 * 24 * 30, // 30 days
  };
  // B8-F-007 — only the domains this process owns (never production from staging).
  for (const domain of sessionCookieClearDomains(host, origin)) {
    reply.clearCookie("proovra_session", { path: "/", domain });
  }
  reply.setCookie("proovra_session", token, opts);
}

/**
 * PHASE 13 §1.2 — the ONE authorization decision for the four operator-facing
 * SAML routes (ingest-metadata, test-connection, PUT/DELETE certificate-next).
 *
 * WHY IT EXISTS
 * ---------------------------------------------------------------------------
 * Driving those four routes at runtime (FINAL-002's proof suite) showed that
 * each had written the same decision itself, and that all four ordered it the
 * same wrong way. Two consequences, both observed as real responses:
 *
 *   1. EXISTENCE DISCLOSURE. An authenticated caller from an unrelated
 *      workspace received 403 for a connection that exists and 404 for one
 *      that does not. The status code therefore answered "does this SSO
 *      connection exist?" for somebody with no right to ask — a cross-tenant
 *      record-existence leak.
 *
 *   2. CHECKS AHEAD OF AUTHORIZATION. `resolveSamlConnectionEnterpriseGate`
 *      ran FIRST, so an outsider also learned whether the owning workspace
 *      holds an enterprise plan (402 vs 404). And DELETE certificate-next
 *      answered 409 `no_next_certificate` BEFORE looking at membership at all,
 *      so an outsider — including a SUSPENDED or REVOKED member — could read
 *      whether a certificate rotation was pending on another tenant's
 *      connection.
 *
 * THE ORDER THIS ENFORCES, AND WHY IT IS THIS ORDER
 * ---------------------------------------------------------------------------
 *   connection exists?  →  caller is an ACTIVE member of ITS team?  →  role?
 *   →  commercial entitlement  →  route-specific state
 *
 * Everything that can disclose something about the connection now happens
 * AFTER the caller has proven they belong to the workspace that owns it. The
 * first two steps collapse into ONE outcome — 404 `not_found` — so "no such
 * connection" and "not yours" are indistinguishable on the wire.
 *
 * A caller who IS an ACTIVE member but holds the wrong role still gets 403.
 * That is deliberate and is not a leak: they already know the connection
 * exists, because they are in the workspace that owns it, and collapsing their
 * case into 404 would only make a legitimate permissions problem unreadable.
 */
type SamlOperatorAuthz =
  | { ok: true; teamId: string }
  | { ok: false; statusCode: number; body: Record<string, unknown> };

async function authorizeSamlOperator(
  req: FastifyRequest,
  connectionId: string,
): Promise<SamlOperatorAuthz> {
  /** The single refusal that covers "absent" and "not yours" alike. */
  const indistinguishable = {
    ok: false as const,
    statusCode: 404,
    body: { error: { code: "not_found" } },
  };

  const actorUserId = (req as FastifyRequest & { user?: { sub?: string } }).user
    ?.sub;
  if (!actorUserId) {
    return {
      ok: false,
      statusCode: 401,
      body: { error: { code: "unauthorized" } },
    };
  }

  const conn = await prisma.ssoConnection.findUnique({
    where: { id: connectionId },
    select: { id: true, teamId: true, organizationId: true },
  });
  if (!conn) return indistinguishable;

  // Members audit DOM-13 — the connection is the ORGANIZATION's: tenancy is an
  // ACTIVE membership of any workspace of that Organization.
  // ACTIVE membership of ANY role first. This is the tenancy question, and it
  // is what separates "not yours" (indistinguishable from absent) from "yours
  // but insufficient" (a readable 403). SUSPENDED and REVOKED members are not
  // ACTIVE members, so they take the indistinguishable branch.
  const memberships = await prisma.teamMember.findMany({
    where: { userId: actorUserId, status: "ACTIVE", team: { organizationId: conn.organizationId } },
    select: { role: true, teamId: true },
  });
  if (memberships.length === 0) return indistinguishable;
  // PRO-A2C-01 — the operator is decided by the CANONICAL access evaluation,
  // not the raw ACTIVE row: an OWNER/ADMIN whose access window expired
  // (A2-26), or whose workspace/Organization is not active, does not replace
  // the Organization's IdP trust anchor.
  const operatorRows = memberships.filter((m) => m.role === "OWNER" || m.role === "ADMIN");
  let canonicalOperator: { role: string; teamId: string } | null = null;
  const ordered = [
    ...operatorRows.filter((m) => m.role === "OWNER"),
    ...operatorRows.filter((m) => m.role !== "OWNER"),
  ];
  for (const m of ordered) {
    const snapshot = await loadMemberAccessSnapshot({ teamId: m.teamId, userId: actorUserId });
    if (
      snapshot &&
      evaluateAccess({ kind: "MEMBER", member: snapshot }, { permission: "identity.external_mapping.manage" }).allowed
    ) {
      canonicalOperator = m;
      break;
    }
  }
  const membership = canonicalOperator ?? memberships[0]!;

  if (!canonicalOperator) {
    return {
      ok: false,
      statusCode: 403,
      body: { error: { code: "forbidden" } },
    };
  }

  // An operator changes configuration every workspace of the Organization
  // shares, so the Organization identity role is required too (DOM-13).
  const orgAuthority = await evaluateOrganizationIdentityAuthority({
    teamId: membership.teamId,
    userId: actorUserId,
  });
  if (!orgAuthority.ok) {
    return {
      ok: false,
      statusCode: 403,
      body: { error: { code: ORGANIZATION_IDENTITY_ADMIN_REQUIRED } },
    };
  }

  // Commercial entitlement is consulted only now — an outsider must never be
  // able to read another workspace's plan from a status code.
  const gate = await resolveSamlConnectionEnterpriseGate(connectionId);
  if (!gate.ok) {
    return {
      ok: false,
      statusCode: gate.statusCode,
      body: { error: { code: gate.reason, upgradeCta: "/contact-sales" } },
    };
  }

  return { ok: true, teamId: conn.teamId };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export async function samlAuthRoutes(app: FastifyInstance): Promise<void> {
  // The canonical accessor (secrets cache, then env) — the same key
  // requireAuth verifies with; a direct env read could diverge from it.
  const jwtSecret = getSecret("AUTH_JWT_SECRET");
  if (!jwtSecret) {
    throw new Error("AUTH_JWT_SECRET is not set");
  }
  const samlEnabled = process.env["SAML_ENABLED"] !== "false";

  // -------------------------------------------------------------------------
  // GET /v1/auth/saml/:connectionId/login
  //
  // HTTP-Redirect binding initiation. Builds an AuthnRequest, persists the
  // state (RelayState) in SsoCallbackAttempt for replay protection, and
  // redirects the user's browser to the IdP SSO URL.
  // -------------------------------------------------------------------------
  app.get(
    "/v1/auth/saml/:connectionId/login",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply
          .code(503)
          .send({ error: { code: "saml_disabled" } });
      }

      const { connectionId } = z
        .object({ connectionId: z.string().uuid() })
        .parse(req.params);

      const q = z
        .object({
          redirectAfter: z.string().max(400).optional(),
          // OA-02 — where the client says this attempt started (web |
          // extension). Attribution of an account the attempt may create;
          // typed loosely so a malformed value is "unknown", never a refusal.
          clientChannel: z.unknown().optional(),
          // MOBILE-002 — the native app's sign-in: its PKCE challenge (S256).
          native: z.literal("1").optional(),
          codeChallenge: z.string().max(64).optional(),
        })
        .parse(req.query ?? {});
      if (q.native && !isNativeCodeChallenge(q.codeChallenge)) {
        return reply.code(400).send({ error: { code: "INVALID_INPUT", message: "codeChallenge must be an S256 challenge." } });
      }
      // MOBILE-002 — a native attempt's refusal before the IdP leg goes back to
      // the waiting app (the fixed proovra://sso/complete), not to the web
      // sign-in page in its system browser (sso-auth.routes.ts initiate).
      const refuse = (reason: string) =>
        q.native
          ? reply.code(302).redirect(nativeSsoErrorUrl(reason))
          : bounceToSamlError(reply, reason);

      // IDENT-014 — public, and each call writes a ledger row.
      const rl = await enforceRateLimit({
        // PRO-S1-07 — anonymous sign-in entry: one bound across replicas, refused when the store cannot decide.
        bound: "global",
        key: `saml:login:ip:${trustedClientIpKey(req).slice(0, 200)}`,
        max: SAML_LOGIN_RATE_LIMIT_PER_MIN,
        windowSec: 60,
      });
      if (!rl.allowed) {
        if (isLimiterUnavailable(rl) && !q.native) return replyLimiterUnavailable(reply, rl);
        if (q.native) return refuse("rate_limited");
        return reply.code(429).send({ error: { code: "RATE_LIMITED" } });
      }

      // Look up the SAML connection — must be ACTIVE with cert configured
      const conn = await prisma.ssoConnection.findUnique({
        where: { id: connectionId },
        select: {
          id: true,
          teamId: true,
          status: true,
          provider: true,
          samlSsoUrl: true,
          samlCertificate: true,
          samlNameIdFormat: true,
          samlEntityId: true,
          // Phase 3 — SP AuthnRequest signing material.
          samlSignRequests: true,
          samlSpPrivateKey: true,
        },
      });

      if (!conn || conn.status !== "ACTIVE") {
        return refuse("saml_connection_unavailable");
      }
      if (
        !conn.samlSsoUrl ||
        !conn.samlCertificate
      ) {
        return refuse("saml_not_configured");
      }

      const spEntityId =
        conn.samlEntityId || buildSpEntityId(conn.id);
      const acsUrl = buildAcsUrl(req);
      const nameIdFormat = conn.samlNameIdFormat ?? SAML_DEFAULT_NAME_ID_FORMAT;

      // Phase 3 — resolve the SP signing key ONLY when the connection is
      // configured to sign requests. Prefer the per-connection key; fall back
      // to the platform-wide SAML_SP_PRIVATE_KEY env. When neither is present
      // the request is left unsigned (unchanged legacy behaviour).
      const spPrivateKeyPem = conn.samlSignRequests
        ? resolveSpSigningKey(conn.samlSpPrivateKey)
        : null;

      try {
        // Build AuthnRequest
        const { requestId, redirectUrl, relayState, signed } =
          buildSamlAuthnRequest({
            connectionId: conn.id,
            spEntityId,
            acsUrl,
            idpSsoUrl: conn.samlSsoUrl,
            nameIdFormat,
            forceAuthn: false,
            spPrivateKeyPem,
          });

        // Persist state for replay protection
        const persist = await persistSamlCallbackAttempt(
          {
            teamId: conn.teamId,
            ssoConnectionId: conn.id,
            relayStateRaw: relayState,
            samlAuthnRequestId: requestId,
            redirectAfter: sanitiseRedirectAfter(q.redirectAfter),
            ipPreview: ipPreview(req),
            uaPreview: uaPreview(req),
            ttlSeconds: SAML_LOGIN_TTL_SECONDS,
          },
          prisma,
        );

        if (!persist.ok) {
          return refuse("saml_state_persist_failed");
        }
        if (q.native && q.codeChallenge) {
          await recordNativeSsoChallenge(prisma, { stateRaw: relayState, codeChallenge: q.codeChallenge });
        }
        setSsoBrowserBinding(req, reply, relayState);
        setSsoAttemptChannel(req, reply, relayState, q.clientChannel);

        bump("saml_login_initiated_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "saml_login_started",
          severity: "INFO",
          details: {
            connectionId: conn.id,
            provider: conn.provider,
            // Phase 3 — record whether the AuthnRequest was signed so
            // operators can confirm signing is active without inspecting URLs.
            authnRequestSigned: signed,
          },
        });

        // HTTP-Redirect binding: 302 to IdP with SAMLRequest + RelayState
        return reply.code(302).redirect(redirectUrl);
      } catch (err) {
        // Bounded diagnostic — the failure category the health surface reads
        // stays "saml_initiate_failed"; the error class is logged separately
        // so operators can tell a config error from a transport error.
        req.log.warn(
          {
            connectionId: conn.id,
            errorCode: err instanceof Error ? err.name.slice(0, 64) : "unknown_error",
          },
          "saml.initiate_failed",
        );
        await noteSsoFailure(
          { connectionId: conn.id, reason: "saml_initiate_failed" },
          prisma,
        );
        return refuse("saml_initiate_failed");
      }
    },
  );

  // -------------------------------------------------------------------------
  // POST /v1/auth/saml/acs
  //
  // HTTP-POST binding Assertion Consumer Service. The IdP POSTs the
  // base64-encoded SAMLResponse and the RelayState here.
  //
  // Body: application/x-www-form-urlencoded
  //   SAMLResponse = <base64-encoded XML>
  //   RelayState   = <opaque string from initiation>
  //
  // Flow:
  //   1. Parse + validate body.
  //   2. Consume SsoCallbackAttempt by RelayState (replay protection).
  //   3. Look up SsoConnection via attempt.ssoConnectionId.
  //   4. Validate SAMLResponse XML + signature.
  //   5. Verify InResponseTo matches stored samlAuthnRequestId.
  //   6. Map assertion to internal user (JIT provision if needed).
  //   7. Resolve MFA enforcement.
  //   8. Mint JWT + set proovra_session cookie + redirect.
  // -------------------------------------------------------------------------
  app.post(
    "/v1/auth/saml/acs",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply
          .code(503)
          .send({ error: { code: "saml_disabled" } });
      }

      // Parse form body — set by the global x-www-form-urlencoded parser
      const body = req.body as Record<string, string> | undefined;
      const samlResponseRaw = body?.["SAMLResponse"];
      const relayStateRaw = body?.["RelayState"];

      if (!samlResponseRaw || typeof samlResponseRaw !== "string") {
        return reply
          .code(400)
          .send({ error: { code: "saml_missing_response" } });
      }

      // -----------------------------------------------------------------------
      // Step 2: Consume SsoCallbackAttempt by RelayState
      // -----------------------------------------------------------------------
      if (!relayStateRaw || typeof relayStateRaw !== "string") {
        // No RelayState — we can't correlate to an AuthnRequest.
        // Reject: we require InResponseTo correlation.
        return bounceToSamlError(reply, "saml_missing_relay_state");
      }

      // 2026-10-28 — IDP_REAUTH STEP-UP BRANCH. A RelayState minted by the
      // step-up round trip carries a marker no sign-in can (the sign-in
      // persist refuses it as an unsafe redirect). That response is verified
      // exactly like a sign-in — same consume, same validator — but it can
      // only APPROVE the one challenge it was bound to. It never mints a
      // session, never sets a cookie and never provisions anyone.
      if (await isStepUpIdpState(prisma, relayStateRaw)) {
        const target = await completeSamlIdpStepUp(prisma, {
          samlResponseBase64: samlResponseRaw,
          relayStateRaw,
          acsUrl: buildAcsUrl(req),
        });
        return reply.code(302).redirect(target);
      }

      // MOBILE-002 — an attempt the native app started reports every outcome
      // back to the app (proovra://sso/complete), never to the web sign-in page.
      const native = await isNativeSsoState(prisma, relayStateRaw);
      const samlFail = (reason: string, redirectAfter?: string | null) =>
        native
          ? reply.code(302).redirect(nativeSsoErrorUrl(reason))
          : bounceToSamlError(reply, reason, redirectAfter);

      // IDENT-014 — an assertion in a browser that did not start this sign-in is
      // login CSRF. Refused before the RelayState is spent.
      if (!ssoBrowserBindingMatches(req, relayStateRaw)) {
        return samlFail("saml_browser_mismatch");
      }

      const consume = await consumeCallbackAttempt(
        { stateRaw: relayStateRaw },
        prisma,
      );
      if (!consume.ok) {
        // Expired or replayed — security event already emitted by hardening service
        bump("saml_relay_state_invalid_total");
        return samlFail(`saml_${consume.reason.toLowerCase()}`);
      }
      // TypeScript narrows consume to { ok: true; attempt: DbAttempt } here
      const attempt = consume.attempt;

      // -----------------------------------------------------------------------
      // Step 3: Look up SsoConnection
      // -----------------------------------------------------------------------
      const conn = await prisma.ssoConnection.findUnique({
        where: { id: attempt.ssoConnectionId },
        select: {
          id: true,
          teamId: true,
          status: true,
          provider: true,
          samlSsoUrl: true,
          samlCertificate: true,
          // R8.2.1 — include rotation cert so both are tried during rotation window
          samlCertificateNext: true,
          samlNameIdFormat: true,
          samlEntityId: true,
          // P0 remediation (2026-07-21) — pinned IdP entityID for issuer
          // validation inside validateSamlResponse.
          samlIdpEntityId: true,
          samlAttributeMapping: true,
          allowedEmailDomains: true,
          jitDefaultRole: true,
          // R8.2.1 — SCIM-managed JIT gate
          samlScimManaged: true,
          // Phase 3 — verified-domain enforcement flag.
          restrictToVerifiedDomains: true,
        },
      });

      if (!conn || conn.status !== "ACTIVE") {
        await markCallbackFailed(
          { attemptId: attempt.id, reason: "connection_unavailable" },
          prisma,
        );
        return samlFail("saml_connection_unavailable",
          attempt.redirectAfter,
        );
      }

      if (!conn.samlCertificate) {
        await markCallbackFailed(
          { attemptId: attempt.id, reason: "cert_not_configured" },
          prisma,
        );
        return samlFail("saml_not_configured",
          attempt.redirectAfter,
        );
      }

      const spEntityId =
        conn.samlEntityId || buildSpEntityId(conn.id);

      try {
        // ---------------------------------------------------------------
        // Step 4: Validate SAMLResponse (XML signature + conditions)
        // ---------------------------------------------------------------
        // PHASE 8 §11.2 (2026-07-22) — MANDATORY issuer. A connection
        // without a pinned IdP entityID can no longer authenticate: the
        // login FAILS CLOSED and the connection enters a remediation
        // state (an operator must ingest IdP metadata to pin the
        // entityID). Previously this branch logged a warning and let the
        // login proceed WITHOUT issuer validation — an unauthenticated-
        // issuer acceptance the mandate requires closed.
        if (samlConnectionRequiresIssuerRemediation(conn)) {
          safeEmitSecurityEvent({
            teamId: conn.teamId,
            eventType: "saml_login_failed",
            severity: "WARNING",
            details: {
              connectionId: conn.id,
              reason: "issuer_unpinned_requires_remediation",
              note: "Login DENIED — the connection has no pinned IdP entityID. Ingest IdP metadata to pin the issuer before logins can succeed.",
            },
          });
          // Enter remediation state: mark the connection so admins see it
          // needs metadata ingestion (best-effort; never blocks the deny).
          await prisma.ssoConnection
            .update({
              where: { id: conn.id },
              data: { status: "PENDING" },
            })
            .catch(() => null);
          throw new SamlAssertionError(
            "SAML_ISSUER_UNPINNED",
            "This SSO connection requires IdP metadata (issuer entityID) to be ingested before logins can be verified.",
          );
        }

        const assertion = validateSamlResponse({
          samlResponseBase64: samlResponseRaw,
          idpCertificate: conn.samlCertificate,
          // R8.2.1 — rotation cert (null if not set)
          idpCertificateNext: conn.samlCertificateNext ?? null,
          spEntityId,
          expectedInResponseTo: attempt.samlAuthnRequestId ?? undefined,
          allowedClockSkewSeconds: 60,
          expectedIdpEntityId: conn.samlIdpEntityId ?? null,
          // PHASE 8 §11.2 — mandatory audience: an assertion with no
          // AudienceRestriction is rejected, not accepted.
          requireAudience: true,
          // PHASE 8 §11.2 — Destination + Recipient must bind to THIS SP's
          // ACS URL, so a token minted for another SP/tenant's ACS cannot
          // be replayed here. Fail closed when absent.
          expectedAcsUrl: buildAcsUrl(req),
          requireRecipientDestination: true,
        });

        // ---------------------------------------------------------------
        // Step 5: InResponseTo correlation already validated inside
        // validateSamlResponse when expectedInResponseTo is provided.
        // Double-check here for defense in depth.
        // ---------------------------------------------------------------
        if (
          attempt.samlAuthnRequestId &&
          assertion.inResponseTo !== attempt.samlAuthnRequestId
        ) {
          throw new SamlAssertionError(
            "SAML_IN_RESPONSE_TO_MISMATCH",
            "InResponseTo does not match stored AuthnRequest ID.",
          );
        }

        // PRO-A2-08 — an assertion-only signature leaves the Response (and its
        // InResponseTo) unsigned: the assertion ID is accepted once.
        if (
          (await recordSamlAssertionUse(
            {
              teamId: conn.teamId,
              ssoConnectionId: conn.id,
              assertionId: assertion.replayGuardAssertionId,
              notOnOrAfter: assertion.notOnOrAfter,
            },
            prisma,
          )) === "REPLAYED"
        ) {
          throw new SamlAssertionError(
            "SAML_ASSERTION_REPLAYED",
            "This assertion was already used.",
          );
        }

        // ---------------------------------------------------------------
        // Step 6: Map assertion to internal user
        // ---------------------------------------------------------------
        const attributeMapping = conn.samlAttributeMapping as
          | { email?: string; name?: string; externalId?: string }
          | null;

        // Phase 3 — SSO login enforcement point, in full, before anything is
        // provisioned (IDENT-006): the policy says "BEFORE minting a session or
        // (for JIT) creating any membership", and a refused sign-in used to
        // leave its User, mapping and ACTIVE membership behind. With no usable
        // email there is no domain to judge; the mapping below refuses that.
        const assertedEmail = resolveAssertedEmail(assertion, attributeMapping ?? null);
        const preGate = await enforceSsoLoginPolicy(
          {
            teamId: conn.teamId,
            email: assertedEmail ?? "",
            restrictToVerifiedDomains: conn.restrictToVerifiedDomains && assertedEmail !== null,
          },
          prisma,
        );
        if (!preGate.ok) {
          if (preGate.reason === "sso_domain_not_verified") {
            throw new SamlMappingError("SAML_EMAIL_DOMAIN_NOT_ALLOWED", {
              connectionId: conn.id,
              reason: "domain_not_verified",
            });
          }
          throw new SamlMappingError("SAML_CONNECTION_INACTIVE", {
            connectionId: conn.id,
            reason: preGate.reason,
          });
        }

        const result = await handleSamlAssertion(
          {
            teamId: conn.teamId,
            connectionId: conn.id,
            provider: conn.provider,
            assertion,
            allowedEmailDomains: conn.allowedEmailDomains,
            jitDefaultRole: conn.jitDefaultRole,
            attributeMapping,
            // R8.2.1 — SCIM-managed JIT gate
            scimManaged: conn.samlScimManaged,
            // OA-02 — what the attempt itself says: the app's hand-off row
            // (native), else the channel the client reported when it started
            // this attempt (web | extension), else unknown. Never a guess.
            registrationChannel: native ? "native" : readSsoAttemptChannel(req, relayStateRaw),
          },
          prisma,
        );

        // Mark connection used
        await prisma.ssoConnection.update({
          where: { id: conn.id },
          data: { lastUsedAtUtc: new Date() },
        });
        await noteSsoSuccess(conn.id, prisma);

        // MOBILE-002 — the assertion is verified and mapped. A native attempt
        // hands the verified identity to the app under a single-use code; the
        // app's exchange (POST /v1/auth/sso/native/exchange) runs the MFA gate,
        // the session record and completeSsoSession. No cookie is set here.
        if (native) {
          const target = await issueNativeSsoCode(prisma, {
            stateRaw: relayStateRaw,
            identity: {
              userId: result.userId,
              email: result.email ?? null,
              teamId: conn.teamId,
              ssoConnectionId: conn.id,
              authMethod: "SAML",
              idpContext: assertion.authnContextClassRef ?? null,
              idpAuthAt: assertion.authnInstant ?? null,
            },
          });
          clearSsoBrowserBinding(reply);
          return reply.code(302).redirect(target ?? nativeSsoErrorUrl("sso_native_handoff_invalid"));
        }

        // ---------------------------------------------------------------
        // Step 7: Resolve MFA enforcement (same path as OIDC).
        // resolveLoginMfaEnforcement reads the user's MFA status and all
        // applicable org policies internally — no pre-fetching needed.
        // ---------------------------------------------------------------
        const decision = await resolveLoginMfaEnforcement({
          userId: result.userId,
        });

        if (decision.outcome === "ENROLLMENT_REQUIRED") {
          setMfaEnrollmentCookie(
            req,
            reply,
            signMfaEnrollmentToken(
              {
                sub: result.userId,
                provider: "EMAIL",
                email: result.email,
                authMethod: "SAML",
                authAt: Math.floor(Date.now() / 1000),
                ssoConnId: conn.id,
              },
              jwtSecret,
            ),
          );
          safeEmitSecurityEvent({
            teamId: decision.policyTeamId,
            eventType: "mfa_enrollment_required",
            severity: "WARNING",
            details: {
              actorUserId: result.userId,
              loginMethod: "sso_saml",
              policyLevel: decision.policyLevel,
            },
          });
          const enrollUrl = new URL(
            absoluteInternalUrl(
              process.env["WEB_BASE_URL"] || "https://www.proovra.com",
              internalNavPath("/auth/mfa-challenge"),
            ),
          );
          enrollUrl.searchParams.set("enroll", "1");
          enrollUrl.searchParams.set("next", resolvePostLoginDestination(attempt.redirectAfter));
          return reply.code(302).redirect(enrollUrl.toString());
        }

        if (decision.outcome === "MFA_REQUIRED") {
          // Issue pending-MFA token + cookie; redirect to challenge page
          const challenge = await createMfaPendingChallenge({
            userId: result.userId,
            purpose: "LOGIN",
            ipAddress: req.ip ?? null,
            userAgent: uaPreview(req),
            metadata: { loginMethod: "sso_saml" },
          });
          const pendingToken = signMfaPendingToken(
            {
              sub: result.userId,
              provider: "EMAIL",
              email: result.email,
              // 2026-10-28 — carry the VERIFIED SSO provenance through the
              // MFA step so the session minted at /v1/auth/mfa/verify keeps
              // it (it used to collapse to PASSWORD and drop the connection).
              authMethod: "SAML" as const,
              authAt: Math.floor(Date.now() / 1000),
              ssoConnId: conn.id,
              ...(assertion.authnContextClassRef
                ? { idpCtx: assertion.authnContextClassRef.slice(0, 256) }
                : {}),
              ...(assertion.authnInstant
                ? { idpAuthAt: Math.floor(assertion.authnInstant.getTime() / 1000) }
                : {}),
            },
            jwtSecret,
            challenge.jti,
          );

          const host = req.headers["host"] ?? "";
          const origin = req.headers["origin"] ?? "";
          const productionDomain =
            process.env["SSO_COOKIE_DOMAIN"] ||
            (isProovraProductionRequest(host, origin)
              ? ".proovra.com"
              : undefined);
          const secure =
            process.env["SSO_COOKIE_SECURE"] === "true" || !!productionDomain;

          reply.setCookie("proovra_mfa_pending", pendingToken, {
            httpOnly: true,
            secure,
            sameSite: "lax",
            path: "/",
            domain: productionDomain,
            maxAge: MFA_PENDING_TTL_SECONDS,
          });

          if (decision.policyLevel && decision.policyTeamId) {
            safeEmitSecurityEvent({
              teamId: decision.policyTeamId,
              eventType: "org_mfa_policy_enforced",
              severity: "INFO",
              details: {
                actorUserId: result.userId,
                loginMethod: "sso_saml",
                policyLevel: decision.policyLevel,
              },
            });
          }

          void emitTenantAudit({
            action: "auth.mfa_challenge_issued",
            outcome: "success",
            sourceApp: "SSO",
            actorUserId: result.userId,
            workspaceId: conn.teamId,
            resourceType: "user_auth",
            resourceId: result.userId,
            correlationId: req.id,
            metadata: {
              loginMethod: "sso_saml",
              policyLevel: decision.policyLevel ?? null,
              ipAddress: req.ip,
              userAgent: uaPreview(req),
            },
          }).catch(() => null);

          // PHASE 11 — canonical destination validation + absolute-internal-URL
          // builder (the MFA challenge/session logic above is untouched).
          const next = resolvePostLoginDestination(attempt.redirectAfter);
          const url = new URL(
            absoluteInternalUrl(
              process.env["WEB_BASE_URL"] || "https://www.proovra.com",
              internalNavPath("/auth/mfa-challenge"),
            ),
          );
          url.searchParams.set("next", next);
          return reply.code(302).redirect(url.toString());
        }

        // ---------------------------------------------------------------
        // Step 8: Mint JWT + session + cookie + redirect
        // ---------------------------------------------------------------
        const ttlSeconds = 60 * 60 * 24 * 30; // 30 days
        const issuedAt = Math.floor(Date.now() / 1000);
        const payload = {
          sub: result.userId,
          provider: "EMAIL", // SAML-provisioned users use EMAIL provider; IdP link is in ExternalIdentityMapping
          // PHASE 10 §10.2 — server-verified SAML provenance (set only AFTER
          // signature/issuer/audience/mapping validation above). This is what
          // satisfies a mandatory-SSO Organization; `provider:"EMAIL"` never
          // implies SSO.
          authMethod: "SAML" as const,
          authAt: issuedAt,
          // §10.2 — ORG-BOUND SSO satisfaction: the exact verified connection.
          ssoConnId: conn.id,
          email: result.email,
        };
        const token = signJwt(payload, jwtSecret, ttlSeconds);
        // 2026-10-28 — the inventory row and the Organization session context
        // are keyed by the sid the token ACTUALLY carries. `signJwt` assigns
        // its own sid; a value generated before signing never reached the
        // token, so the row it keyed could not be found from the session.
        const { sid, exp } = mintedSessionClaims(token);

        const session = await recordAuthenticatedSession(
          {
            userId: result.userId,
            teamId: conn.teamId,
            sid,
            iat: issuedAt,
            exp,
            ssoConnectionId: conn.id,
            ipPreview: ipPreview(req),
            uaPreview: uaPreview(req),
            deviceIdHash: deviceIdHash(req),
            // 2026-10-28 — the assurance this IdP sign-in proved: the asserted
            // context identifier and the IdP's AuthnInstant (never the
            // assertion). A recent, accepted context can answer IDP_REAUTH.
            authMethod: "SAML",
            authnContext: assertion.authnContextClassRef,
            idpAuthAtUtc: assertion.authnInstant,
          },
          prisma,
        );

        // IDENT-011 — the same completion the MFA routes run: scored, managed
        // provisioning, and the Organization context under its session limit,
        // before any cookie. A refusal leaves no session.
        const completion = await completeSsoSession(
          {
            userId: result.userId,
            teamId: conn.teamId,
            ssoConnectionId: conn.id,
            source: "SAML",
            sessionId: session.id,
            sid,
          },
          prisma,
        );
        if (!completion.allowed) {
          return samlFail(completion.reason, attempt.redirectAfter);
        }

        // OA-04 — a SAML sign-in is a sign-in: the funnel's logins stage counts it.
        // PRA-A-04 — after completeSsoSession admitted it, keyed to its row.
        noteAdmittedInteractiveSignIn(
          req,
          { userId: result.userId, sessionRowId: session.id, authMethod: "SAML", method: "saml", client: "web" },
          prisma,
        );
        bump("saml_login_succeeded_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "saml_login_succeeded",
          severity: "INFO",
          details: {
            connectionId: conn.id,
            userId: result.userId,
            provider: conn.provider,
            nameIdHash: assertion.nameIdHash,
            isNewlyProvisioned: result.isNewlyProvisioned,
          },
        });

        void emitTenantAudit({
          action: "auth.saml_login_succeeded",
          outcome: "success",
          sourceApp: "SSO",
          actorUserId: result.userId,
          organizationId: preGate.organizationId ?? null,
          workspaceId: conn.teamId,
          resourceType: "user_auth",
          resourceId: result.userId,
          correlationId: req.id,
          metadata: {
            loginMethod: "sso_saml",
            connectionId: conn.id,
            provider: conn.provider,
            isNewlyProvisioned: result.isNewlyProvisioned,
            ipAddress: req.ip,
            userAgent: uaPreview(req),
          },
        }).catch(() => null);

        setSessionCookie(req, reply, token);
        // PHASE 11 — canonical safe-destination validation before redirect.
        clearSsoBrowserBinding(reply);
        const redirectTarget = resolvePostLoginDestination(attempt.redirectAfter);
        return reply.code(302).redirect(webPageUrl(redirectTarget));
      } catch (err) {
        const reason =
          err instanceof SamlAssertionError
            ? err.code.toLowerCase()
            : err instanceof SamlMappingError
              ? err.code === "SAML_SEAT_LIMIT_REACHED"
                ? "seat_limit_reached"
                : err.code === "SAML_SEAT_CONTENTION"
                  ? "seat_contention"
                  : err.code.toLowerCase()
              : err instanceof LoginMfaContextUnavailableError
                ? // PRO-A1-01 — the account's second-factor state is unknown:
                  // no session, no enrolment cookie, a retryable refusal.
                  "security_context_unavailable"
                : err instanceof MfaLoginTemporarilyLockedError
                  ? "mfa_temporarily_locked"
                  : "saml_acs_failed";

        await markCallbackFailed(
          { attemptId: attempt.id, reason: reason.slice(0, 64) },
          prisma,
        );
        // An internal security-context fault is not the IdP's failure; it must
        // not count toward the connection's failure circuit.
        if (!(err instanceof LoginMfaContextUnavailableError) && !(err instanceof MfaLoginTemporarilyLockedError)) {
          await noteSsoFailure(
            { connectionId: conn.id, reason },
            prisma,
          );
        }

        // B5B-F-302 — the asserted address belongs to a pre-existing
        // self-serve account: no session; the browser carries the signed
        // pending link to the owner's own signed-in approval. A native attempt
        // reports the coded refusal; the approval is made on the web.
        if (
          err instanceof SamlMappingError &&
          err.code === "SAML_ACCOUNT_LINK_REQUIRES_CONSENT" &&
          !native &&
          err.details?.["pendingLink"]
        ) {
          setOrganizationLinkCookie(
            req,
            reply,
            err.details["pendingLink"] as PendingOrganizationLink,
          );
        }

        bump("saml_login_failure_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: err instanceof SamlAssertionError
            ? "saml_assertion_rejected"
            : "saml_login_failed",
          severity: err instanceof SamlAssertionError ? "HIGH" : "WARNING",
          details: {
            connectionId: conn.id,
            reason,
          },
        });

        return samlFail(reason, attempt.redirectAfter);
      }
    },
  );

  // -------------------------------------------------------------------------
  // GET /v1/auth/saml/metadata/:connectionId
  //
  // Returns the SP metadata XML for this connection so IdP administrators
  // can configure the connection on their IdP side. This is a public,
  // unauthenticated endpoint — it only exposes the SP's entityID and ACS URL.
  //
  // Does NOT expose the IdP certificate or any private material.
  // -------------------------------------------------------------------------
  app.get(
    "/v1/auth/saml/metadata/:connectionId",
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply
          .code(503)
          .send({ error: { code: "saml_disabled" } });
      }

      const { connectionId } = z
        .object({ connectionId: z.string().uuid() })
        .parse(req.params);

      const conn = await prisma.ssoConnection.findUnique({
        where: { id: connectionId },
        select: {
          id: true,
          status: true,
          samlEntityId: true,
          samlNameIdFormat: true,
          // R8.2.2 — reflect signing status honestly in metadata
          samlSignRequests: true,
          // Phase 3 — SP signing material drives an HONEST AuthnRequestsSigned
          // flag + optional KeyDescriptor advertisement.
          samlSpPrivateKey: true,
          samlSpCertificate: true,
        },
      });

      if (!conn || conn.status === "REVOKED") {
        return reply.code(404).send({ error: { code: "not_found" } });
      }

      const spEntityId =
        conn.samlEntityId || buildSpEntityId(conn.id);
      const acsUrl = buildAcsUrl(req);
      const nameIdFormat =
        conn.samlNameIdFormat ?? SAML_DEFAULT_NAME_ID_FORMAT;

      // Phase 3 — HONEST AuthnRequestsSigned. SP AuthnRequest signing is now
      // implemented (HTTP-Redirect query-string signature in
      // saml-authn-request.service.ts). We advertise `true` ONLY when the
      // connection is configured to sign AND signing key material is actually
      // resolvable (per-connection key or the platform SAML_SP_PRIVATE_KEY
      // env) — never a bare flag that promises signing we cannot perform.
      const signingKeyAvailable =
        resolveSpSigningKey(conn.samlSpPrivateKey) !== null;
      const authnRequestsSigned =
        conn.samlSignRequests && signingKeyAvailable ? "true" : "false";

      // Phase 3 — advertise the SP signing certificate in a KeyDescriptor when
      // one is configured, so the IdP can verify our AuthnRequest signature.
      const keyDescriptor =
        authnRequestsSigned === "true" && conn.samlSpCertificate
          ? [
              `    <md:KeyDescriptor use="signing">`,
              `      <ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">`,
              `        <ds:X509Data>`,
              `          <ds:X509Certificate>${conn.samlSpCertificate}</ds:X509Certificate>`,
              `        </ds:X509Data>`,
              `      </ds:KeyInfo>`,
              `    </md:KeyDescriptor>`,
            ]
          : [];

      // SP metadata fields per SAML 2.0 metadata spec:
      //   - entityID: the SP's unique identifier
      //   - WantAssertionsSigned: always true (we REQUIRE signed assertions)
      //   - AuthnRequestsSigned: honest — true iff signing is active + keyed
      //   - KeyDescriptor(signing): SP cert, present when signing + cert set
      //   - NameIDFormat: the preferred NameID format
      //   - AssertionConsumerService: HTTP-POST binding ACS URL
      //   No private key material is included.
      const xml = [
        `<?xml version="1.0" encoding="UTF-8"?>`,
        `<md:EntityDescriptor`,
        `  xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata"`,
        `  entityID="${spEntityId}">`,
        `  <md:SPSSODescriptor`,
        `    AuthnRequestsSigned="${authnRequestsSigned}"`,
        `    WantAssertionsSigned="true"`,
        `    protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">`,
        ...keyDescriptor,
        `    <md:NameIDFormat>${nameIdFormat}</md:NameIDFormat>`,
        `    <md:AssertionConsumerService`,
        `      Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"`,
        `      Location="${acsUrl}"`,
        `      index="0"`,
        `      isDefault="true"/>`,
        `  </md:SPSSODescriptor>`,
        `</md:EntityDescriptor>`,
      ].join("\n");

      return reply
        .code(200)
        .header("Content-Type", "application/xml; charset=UTF-8")
        .header("Cache-Control", "public, max-age=3600")
        .send(xml);
    },
  );

  // -------------------------------------------------------------------------
  // POST /v1/auth/saml/:connectionId/ingest-metadata
  //
  // Operator-facing: parses IdP metadata XML (raw body) and updates the
  // SsoConnection with the extracted fields. Requires ACTIVE OWNER/ADMIN.
  //
  // This is a convenience endpoint for the admin UI workflow. The operator
  // can paste the IdP metadata XML and we extract ssoUrl, certificate,
  // entityId, nameIdFormat automatically.
  // -------------------------------------------------------------------------
  app.post(
    "/v1/auth/saml/:connectionId/ingest-metadata",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply
          .code(503)
          .send({ error: { code: "saml_disabled" } });
      }

      const { connectionId } = z
        .object({ connectionId: z.string().uuid() })
        .parse(req.params);

      // PHASE 13 §1.2 — authorization BEFORE anything that can disclose the
      // connection, its workspace's plan, or its state. See
      // `authorizeSamlOperator`.
      const authz = await authorizeSamlOperator(req, connectionId);
      if (!authz.ok) {
        return reply.code(authz.statusCode).send(authz.body);
      }

      // Accept raw XML body or JSON with { metadataXml, metadataUrl }
      let metadataXml: string | null = null;
      const body = req.body as
        | { metadataXml?: string; metadataUrl?: string }
        | string
        | undefined;

      if (typeof body === "string") {
        metadataXml = body;
      } else if (body && typeof body === "object") {
        if (typeof body.metadataXml === "string") {
          metadataXml = body.metadataXml;
        }
      }

      if (!metadataXml || metadataXml.trim().length === 0) {
        return reply
          .code(400)
          .send({ error: { code: "metadata_xml_required" } });
      }
      if (metadataXml.length > 256 * 1024) {
        return reply
          .code(400)
          .send({ error: { code: "metadata_xml_too_large" } });
      }

      // Authorization already settled above by `authorizeSamlOperator`, which
      // also established that this connection exists and belongs to a team the
      // caller ACTIVELY administers.
      const actorUserId = (req as FastifyRequest & { user?: { sub?: string } })
        .user?.sub as string;
      /*
       * PRO-017 (AUTH-11) — ingesting metadata REPLACES the primary IdP signing
       * certificate, which decides whose signatures mint sessions for every
       * user of this connection. That is the same identity trust change as
       * PUT/DELETE certificate-next (D10), and it was the one writer of the
       * trust anchor left without the step-up: a stolen operator session could
       * swap in its own certificate and then sign in as anyone in the org. The
       * same purpose, the same binding to this connection.
       */
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: authz.teamId,
        userId: actorUserId,
        purpose: "EXTERNAL_IDENTITY_LINK",
        resourceKind: "sso_connection",
        resourceId: connectionId,
      });
      if (stepUp.sent) return;
      const conn = { id: connectionId, teamId: authz.teamId };

      let parsed;
      try {
        parsed = parseSamlMetadata(metadataXml);
      } catch (err) {
        if (err instanceof SamlMetadataError) {
          return reply
            .code(422)
            .send({ error: { code: err.code.toLowerCase() } });
        }
        return reply
          .code(422)
          .send({ error: { code: "metadata_parse_failed" } });
      }

      // R8.2.2 — parse cert expiry (X.509 NotAfter) from the extracted cert.
      // This allows the admin UI and test-connection to surface expiry warnings.
      const certNotAfter = parseCertExpiry(parsed.certificate);
      const previous = await prisma.ssoConnection.findUnique({
        where: { id: conn.id },
        select: { samlCertFingerprint: true },
      });

      await prisma.ssoConnection.update({
        where: { id: conn.id },
        data: {
          samlSsoUrl: parsed.ssoUrl,
          samlCertificate: parsed.certificate,
          samlCertFingerprint: parsed.certFingerprint,
          samlNameIdFormat: parsed.nameIdFormat,
          // R8.2.2 — store the IdP's entityID (distinct from the SP entityID).
          // samlEntityId is the SP's entityID and is NOT overwritten here.
          samlIdpEntityId: parsed.entityId,
          // R8.2.2 — store parsed cert expiry (null if not parseable).
          samlCertNotAfter: certNotAfter,
        },
      });

      // R8.2.2 — check cert expiry and emit warning if needed.
      emitCertExpiryWarningIfNeeded({
        teamId: conn.teamId,
        connectionId: conn.id,
        certFingerprint: parsed.certFingerprint,
        certNotAfter,
      });

      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "saml_metadata_ingested",
        severity: "INFO",
        details: {
          connectionId: conn.id,
          certFingerprint: parsed.certFingerprint,
          // R8.2.2 — include IdP entityID and cert expiry in the event.
          idpEntityId: parsed.entityId,
          certNotAfter: certNotAfter?.toISOString() ?? null,
          actorUserId,
        },
      });
      // A changed primary certificate is a trust-anchor rotation, recorded as
      // one exactly as the certificate-next promotion records it.
      if (previous?.samlCertFingerprint !== parsed.certFingerprint) {
        bump("saml_certificate_rotation_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "saml_certificate_rotated",
          severity: "INFO",
          details: {
            connectionId: conn.id,
            actorUserId,
            previousCertFingerprint: previous?.samlCertFingerprint ?? null,
            certFingerprint: parsed.certFingerprint,
            action: "primary_cert_replaced_by_metadata",
          },
        });
      }

      return reply.code(200).send({
        ok: true,
        extracted: {
          ssoUrl: parsed.ssoUrl,
          certFingerprint: parsed.certFingerprint,
          nameIdFormat: parsed.nameIdFormat,
          // R8.2.2 — return both IdP entityID and cert expiry to the admin UI.
          entityId: parsed.entityId,
          certNotAfter: certNotAfter?.toISOString() ?? null,
        },
      });
    },
  );

  // -------------------------------------------------------------------------
  // POST /v1/auth/saml/:connectionId/test-connection
  //
  // R8.2.1 — Admin test-connection flow.
  //
  // Validates the current SAML configuration by performing a dry-run parse
  // of the stored IdP metadata fields (ssoUrl, entityId, certificate) and
  // confirming they are internally consistent. Does NOT issue a real session,
  // does NOT redirect the user to the IdP (that would require a browser round
  // trip), and does NOT create an ExternalIdentityMapping.
  //
  // Records the outcome (PASSED/FAILED) and sanitised error code in the
  // SsoConnection row so the admin UI can show health status without polling
  // security events.
  //
  // Requires: authenticated OWNER or ADMIN of the connection's team.
  // -------------------------------------------------------------------------
  app.post(
    "/v1/auth/saml/:connectionId/test-connection",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply.code(503).send({ error: { code: "saml_disabled" } });
      }

      const { connectionId } = z
        .object({ connectionId: z.string().uuid() })
        .parse(req.params);

      // PHASE 13 §1.2 — authorization first; see `authorizeSamlOperator`.
      const authz = await authorizeSamlOperator(req, connectionId);
      if (!authz.ok) {
        return reply.code(authz.statusCode).send(authz.body);
      }
      const actorUserId = (req as FastifyRequest & { user?: { sub?: string } })
        .user?.sub as string;

      // Load connection
      const conn = await prisma.ssoConnection.findUnique({
        where: { id: connectionId },
        select: {
          id: true,
          teamId: true,
          status: true,
          provider: true,
          samlSsoUrl: true,
          samlCertificate: true,
          samlCertificateNext: true,
          samlCertFingerprint: true,
          samlCertNextFingerprint: true,
          samlEntityId: true,
          samlNameIdFormat: true,
          // R8.2.2 — include expiry and IdP entity ID
          samlCertNotAfter: true,
          samlCertNextNotAfter: true,
          samlIdpEntityId: true,
        },
      });

      // `authorizeSamlOperator` already proved this row exists and is the
      // caller's to administer; the reload above is for its columns, not for
      // an access decision.
      if (!conn) {
        return reply.code(404).send({ error: { code: "not_found" } });
      }

      bump("saml_connection_test_total");
      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "saml_connection_test_started",
        severity: "INFO",
        details: {
          connectionId: conn.id,
          actorUserId,
        },
      });

      // Run preflight checks (entirely local — no IdP round trip needed)
      const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];

      // Check 1: SSO URL configured and plausible
      checks.push({
        name: "sso_url_configured",
        ok: !!conn.samlSsoUrl && conn.samlSsoUrl.startsWith("https://"),
        detail: conn.samlSsoUrl
          ? undefined
          : "samlSsoUrl is not set",
      });

      // Check 2: Primary certificate configured
      checks.push({
        name: "certificate_configured",
        ok: !!conn.samlCertificate && conn.samlCertificate.length > 100,
        detail: conn.samlCertificate
          ? undefined
          : "samlCertificate is not set",
      });

      // Check 3: SP entityID configured
      const spEntityId = conn.samlEntityId || buildSpEntityId(conn.id);
      checks.push({
        name: "entity_id_configured",
        ok: spEntityId.startsWith("https://"),
        detail: undefined,
      });

      // Check 4: Certificate fingerprint is present (indicates cert was parsed)
      checks.push({
        name: "certificate_fingerprint_present",
        ok: !!conn.samlCertFingerprint,
        detail: conn.samlCertFingerprint
          ? undefined
          : "Ingest IdP metadata to populate the certificate fingerprint",
      });

      // Check 5: Cert expiry — warn if expired or expiring within 90 days.
      // R8.2.2: This is a warning check (ok=true) unless already expired.
      const certExpiryStatus = getCertExpiryStatus(
        conn.samlCertNotAfter ? new Date(conn.samlCertNotAfter) : null,
      );
      const certIsExpired = certExpiryStatus === "expired";
      checks.push({
        name: "certificate_not_expired",
        ok: !certIsExpired,
        detail: certIsExpired
          ? `IdP certificate expired on ${conn.samlCertNotAfter?.toISOString() ?? "unknown date"}. Rotate immediately.`
          : certExpiryStatus !== "ok"
            ? `Certificate expires soon (${certExpiryStatus}): ${conn.samlCertNotAfter?.toISOString() ?? "unknown"}`
            : undefined,
      });

      // Emit cert expiry warning if needed (idempotent)
      emitCertExpiryWarningIfNeeded({
        teamId: conn.teamId,
        connectionId: conn.id,
        certFingerprint: conn.samlCertFingerprint,
        certNotAfter: conn.samlCertNotAfter ? new Date(conn.samlCertNotAfter) : null,
      });

      const allPassed = checks.every((c) => c.ok);
      const failedCheck = checks.find((c) => !c.ok);
      const errorCode = failedCheck
        ? failedCheck.name.toUpperCase()
        : null;

      // Record test result in the connection row
      await prisma.ssoConnection.update({
        where: { id: conn.id },
        data: {
          samlLastTestedAt: new Date(),
          samlLastTestStatus: allPassed ? "PASSED" : "FAILED",
          samlLastTestError: errorCode
            ? errorCode.slice(0, 128)
            : null,
        },
      });

      if (allPassed) {
        bump("saml_connection_test_total"); // already bumped above; this tracks success separately via event
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "saml_connection_test_succeeded",
          severity: "INFO",
          details: {
            connectionId: conn.id,
            actorUserId,
          },
        });

        return reply.code(200).send({
          ok: true,
          status: "PASSED",
          checks,
          certFingerprint: conn.samlCertFingerprint ?? null,
          certNextFingerprint: conn.samlCertNextFingerprint ?? null,
        });
      } else {
        bump("saml_connection_test_failure_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "saml_connection_test_failed",
          severity: "WARNING",
          details: {
            connectionId: conn.id,
            actorUserId,
            errorCode,
          },
        });

        return reply.code(200).send({
          ok: false,
          status: "FAILED",
          checks,
          errorCode,
          certFingerprint: conn.samlCertFingerprint ?? null,
          certNextFingerprint: conn.samlCertNextFingerprint ?? null,
        });
      }
    },
  );

  // -------------------------------------------------------------------------
  // PUT /v1/auth/saml/:connectionId/certificate-next
  //
  // R8.2.1 — Certificate rotation: set the secondary (next) IdP certificate.
  //
  // After setting, both the primary cert and the next cert are accepted during
  // signature verification on the ACS endpoint, enabling zero-downtime rotation.
  //
  // Body (JSON): { certificate: string (base64-only, no PEM headers) }
  //
  // Requires: authenticated OWNER or ADMIN.
  // -------------------------------------------------------------------------
  app.put(
    "/v1/auth/saml/:connectionId/certificate-next",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply.code(503).send({ error: { code: "saml_disabled" } });
      }

      const { connectionId } = z
        .object({ connectionId: z.string().uuid() })
        .parse(req.params);

      // PHASE 13 §1.2 — authorization first; see `authorizeSamlOperator`.
      const authz = await authorizeSamlOperator(req, connectionId);
      if (!authz.ok) {
        return reply.code(authz.statusCode).send(authz.body);
      }
      const actorUserId = (req as FastifyRequest & { user?: { sub?: string } })
        .user?.sub as string;
      // D10 — a certificate slot decides which IdP signatures this connection
      // accepts (both slots verify from the moment they are set). Changing it
      // is an identity trust change, stepped up like creating the connection.
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: authz.teamId,
        userId: actorUserId,
        purpose: "EXTERNAL_IDENTITY_LINK",
        resourceKind: "sso_connection",
        resourceId: connectionId,
      });
      if (stepUp.sent) return;
      const conn = { id: connectionId, teamId: authz.teamId };

      const body = z
        .object({
          // Base64-only certificate (no PEM header/footer lines)
          certificate: z.string().min(100).max(8192),
        })
        .parse(req.body);

      // Compute fingerprint for the next cert
      const cleanedNextCert = body.certificate.replace(/\s+/g, "");
      const certDer = Buffer.from(cleanedNextCert, "base64");
      const fingerprint = createHash("sha256")
        .update(certDer)
        .digest("hex");

      // R8.2.2 — parse expiry from the new next cert so expiry warnings work
      const nextCertNotAfter = parseCertExpiry(cleanedNextCert);

      await prisma.ssoConnection.update({
        where: { id: conn.id },
        data: {
          samlCertificateNext: cleanedNextCert,
          samlCertNextFingerprint: fingerprint,
          // R8.2.2 — store next cert expiry for expiry warnings
          samlCertNextNotAfter: nextCertNotAfter,
        },
      });

      // R8.2.2 — emit expiry warning for the next cert if it is already near expiry
      emitCertExpiryWarningIfNeeded({
        teamId: conn.teamId,
        connectionId: conn.id,
        certFingerprint: fingerprint,
        certNotAfter: nextCertNotAfter,
        isNextCert: true,
      });

      bump("saml_certificate_rotation_total");
      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "saml_certificate_rotated",
        severity: "INFO",
        details: {
          connectionId: conn.id,
          actorUserId,
          certNextFingerprint: fingerprint,
          action: "next_cert_added",
        },
      });

      return reply.code(200).send({
        ok: true,
        certNextFingerprint: fingerprint,
      });
    },
  );

  // -------------------------------------------------------------------------
  // DELETE /v1/auth/saml/:connectionId/certificate-next
  //
  // R8.2.1 — Certificate rotation: promote next cert to primary, clear next.
  //
  // Called AFTER the IdP has fully switched to the new certificate. Moves
  // samlCertificateNext → samlCertificate and clears the "next" slot so
  // only the new cert is accepted from that point forward.
  //
  // Requires: authenticated OWNER or ADMIN.
  // -------------------------------------------------------------------------
  app.delete(
    "/v1/auth/saml/:connectionId/certificate-next",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      if (!samlEnabled) {
        return reply.code(503).send({ error: { code: "saml_disabled" } });
      }

      const { connectionId } = z
        .object({ connectionId: z.string().uuid() })
        .parse(req.params);

      // PHASE 13 §1.2 — authorization first; see `authorizeSamlOperator`.
      //
      // This route is where the ordering defect was most visible: the
      // `no_next_certificate` 409 below used to run BEFORE the membership
      // lookup, so an outsider could read whether a certificate rotation was
      // pending on another tenant's connection. The state check now happens
      // only after the caller has proven the connection is theirs.
      const authz = await authorizeSamlOperator(req, connectionId);
      if (!authz.ok) {
        return reply.code(authz.statusCode).send(authz.body);
      }
      const actorUserId = (req as FastifyRequest & { user?: { sub?: string } })
        .user?.sub as string;
      // D10 — promotion replaces the certificate a live connection trusts.
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: authz.teamId,
        userId: actorUserId,
        purpose: "EXTERNAL_IDENTITY_LINK",
        resourceKind: "sso_connection",
        resourceId: connectionId,
      });
      if (stepUp.sent) return;

      const conn = await prisma.ssoConnection.findUnique({
        where: { id: connectionId },
        select: {
          id: true,
          teamId: true,
          samlCertificateNext: true,
          samlCertNextFingerprint: true,
          // R8.2.2 — carry over expiry when promoting
          samlCertNextNotAfter: true,
        },
      });
      if (!conn) {
        return reply.code(404).send({ error: { code: "not_found" } });
      }
      if (!conn.samlCertificateNext) {
        return reply.code(409).send({ error: { code: "no_next_certificate" } });
      }

      // Promote: next → primary, compute new primary fingerprint
      const newCertFingerprint = conn.samlCertNextFingerprint;

      await prisma.ssoConnection.update({
        where: { id: conn.id },
        data: {
          samlCertificate: conn.samlCertificateNext,
          samlCertFingerprint: newCertFingerprint,
          // R8.2.2 — carry over the next cert's parsed expiry to the primary slot
          samlCertNotAfter: conn.samlCertNextNotAfter,
          samlCertificateNext: null,
          samlCertNextFingerprint: null,
          // R8.2.2 — clear the next cert's expiry slot
          samlCertNextNotAfter: null,
          rotatedAtUtc: new Date(),
        },
      });

      bump("saml_certificate_rotation_total");
      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "saml_certificate_rotated",
        severity: "INFO",
        details: {
          connectionId: conn.id,
          actorUserId,
          certFingerprint: newCertFingerprint,
          action: "next_cert_promoted",
        },
      });

      return reply.code(200).send({
        ok: true,
        certFingerprint: newCertFingerprint,
      });
    },
  );
}
