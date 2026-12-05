/**
 * Phase 26 — Enterprise SSO foundations.
 *
 * Implements:
 *   - SsoConnection CRUD (create / list / update status / revoke)
 *   - OIDC initiate (returns the authorization URL the browser
 *     redirects to)
 *   - OIDC callback (exchanges code, fetches userinfo, validates
 *     against allowed_email_domains, JIT-provisions TeamMember when
 *     configured)
 *   - Auditability + metric integration
 *
 * Hard rules:
 *   - Client secrets are HASHED on insert and the plaintext is
 *     returned ONCE; rotation always re-hashes.
 *   - OIDC discovery doc is fetched on first use and cached in-memory
 *     for the process lifetime (cheap re-fetch on miss).
 *   - JIT provisioning ALWAYS goes through `linkExternalIdentity` so
 *     the Phase 17 ExternalIdentityMapping table is the canonical
 *     subject-to-user pointer.
 *   - We NEVER log the raw `code`, ID-token, or client secret.
 *
 * What is NOT in Phase 26 (deferred to Phase 27):
 *   - SAML protocol wiring (we accept SAML metadata blobs into the
 *     schema but do not parse / consume them).
 *   - Refresh-token handling for ongoing IdP session linkage.
 *   - Hardware-key bound sessions.
 */

import { createHash, randomBytes } from "node:crypto";

// P0 remediation (2026-07-21) — the enterprise OIDC SSO path must
// cryptographically validate the id_token (JWKS signature, issuer,
// audience, expiry, nonce) instead of trusting the userinfo endpoint
// alone. Same library the consumer Google/Apple login already uses.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

import type {
  PrismaClient,
  SsoConnection as DbConnection,
  ExternalIdentityProvider,
} from "@prisma/client";
import * as prismaPkg from "@prisma/client";
import {
  SSO_PROVIDERS,
  SsoConnectionCreateInputSchema,
  emailMatchesAllowedDomains,
  evaluateJitProvisioning,
  isAllowedSsoConnectionTransition,
  ssoProviderProtocol,
  type JitProvisioningDecision,
  type JitProvisioningPolicy,
  type SsoConnectionCreateInput,
  type SsoConnectionStatus,
  type SsoProvider,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { bump } from "../ops/metrics.service.js";
import { safeEmitSecurityEvent } from "../security/security-event.service.js";
import { emitTenantAudit } from "../audit/tenant-audit.service.js";
// Phase 3 — Enterprise Identity: shared SSO login enforcement point
// (enterprise-only + organization-workspace + verified-domain).
import { enforceSsoLoginPolicy } from "./sso-login-policy.service.js";
import { policyRequiresSso } from "../identity/org-security-policy.service.js";
import { isAccountClosed } from "../identity/account-closed.js";
import { openSealedText, sealText } from "../security/sealed-text.js";
import { assertIdpUrlAllowed, oidcRequest, type OidcResponse } from "./oidc-transport.js";
import {
  hashStateToken,
  pkceChallengeForState,
  pkceVerifierForState,
} from "./sso-hardening.service.js";
// P0 remediation (2026-07-21) — canonical guard for linking an IdP-asserted
// email to a PRE-EXISTING User (cross-tenant account-takeover fix).
import {
  evaluateExistingAccountLink,
  evaluateExternalLinkAuthority,
  isSelfServeAccountForOrganization,
} from "../security/enterprise-account-linking.service.js";
import {
  ACCOUNT_LINK_REQUIRES_CONSENT,
  organizationDisplayForLink,
  type PendingOrganizationLink,
} from "../identity/organization-link-consent.service.js";
// PHASE 3 (2026-07-21) — canonical membership orchestrator.
import { provisionMembership } from "../identity/membership-provisioning.service.js";
import { withSeatClaimRetry } from "../billing/workspace-seats.service.js";
import { parseRegistrationChannel, type RegistrationChannel } from "../identity/registration-channel.js";

// -----------------------------------------------------------------------------
// Error
// -----------------------------------------------------------------------------

export class SsoServiceError extends Error {
  constructor(
    public readonly code:
      | "SSO_CONNECTION_NOT_FOUND"
      // A connection for this provider already exists in this state. The
      // database has always enforced it — `@@unique([teamId, provider,
      // status])` — but nothing caught the collision, so an operator adding
      // the same provider twice got a 500 "Request failed." with a request
      // id, and no way to tell a duplicate from an outage.
      | "SSO_CONNECTION_EXISTS"
      | "SSO_CONNECTION_REVOKED"
      | "SSO_INVALID_PROVIDER"
      | "SSO_INVALID_STATE"
      | "SSO_INVALID_TRANSITION"
      // IDENT-008 — this is the connection a mandatory-SSO Organization signs in
      // through. Taking it away would lock everyone out.
      | "SSO_LAST_REQUIRED_CONNECTION"
      | "SSO_DISCOVERY_FAILED"
      | "SSO_CODE_EXCHANGE_FAILED"
      | "SSO_EMAIL_DOMAIN_NOT_ALLOWED"
      | "SSO_JIT_DISABLED"
      // IDENT-005 — the workspace has no free contracted seat for a new subject.
      | "SSO_SEAT_LIMIT_REACHED"
      | "SSO_SEAT_CONTENTION"
      | "SSO_OIDC_USERINFO_INVALID"
      // Phase 3 — Enterprise Identity login-policy denials.
      | "SSO_NOT_ENTERPRISE"
      | "SSO_WORKSPACE_PERSONAL"
      | "SSO_DOMAIN_NOT_VERIFIED"
      // P0 remediation (2026-07-21) — id_token cryptographic validation
      // failures and unsafe existing-account link denials.
      | "SSO_OIDC_TOKEN_INVALID"
      | "SSO_ACCOUNT_LINK_DENIED"
      // B5B-F-302 — the asserted address belongs to a pre-existing self-serve
      // account: only its owner, signed in, may link it.
      | "SSO_ACCOUNT_LINK_REQUIRES_CONSENT"
      // Phase 3 — policy-update guard: cannot enable verified-domain
      // restriction when the owning org has zero verified domains.
      | "SSO_NO_VERIFIED_DOMAINS"
      // Phase 3 — a supplied SP private key was not a plausible PEM.
      | "SSO_INVALID_SP_KEY"
      // Members audit DOM-13 — the owning Organization is suspended or closed
      // (or the provisioning Workspace is closed): identity access is off.
      | "SSO_ORGANIZATION_INACTIVE",
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = "SsoServiceError";
  }
}

// -----------------------------------------------------------------------------
// Hash helpers
// -----------------------------------------------------------------------------

function hashClientSecret(secret: string): string {
  // Server-side HMAC-SHA256 keyed by the API's master secret. Falls
  // back to a plain SHA-256 in dev environments without the key
  // (still one-way; never the raw secret).
  const key = process.env["AUTH_SECRET"] || process.env["JWT_SECRET"] || "";
  if (key) {
    return createHash("sha256")
      .update(key + ":" + secret)
      .digest("hex");
  }
  return createHash("sha256").update(secret).digest("hex");
}

function previewClientSecret(secret: string): string {
  const tail = secret.slice(-4);
  return `ck-***-${tail}`;
}

/**
 * Phase 3 — SHA-256 fingerprint of a SAML SP private key, hex, lowercase,
 * no colons. This is a ONE-WAY digest surfaced to the admin UI so an
 * operator can confirm WHICH key is installed without the key ever leaving
 * the server. It is NOT reversible and is safe to display. Normalises
 * whitespace/newlines so the same PEM produces a stable fingerprint.
 */
function fingerprintSpKey(pem: string): string {
  const normalized = pem.replace(/\r\n/g, "\n").trim();
  return createHash("sha256").update(normalized).digest("hex");
}

// -----------------------------------------------------------------------------
// Projection — operator-safe; never echoes secrets.
// -----------------------------------------------------------------------------

export type SsoConnectionProjection = {
  id: string;
  teamId: string;
  provider: SsoProvider;
  displayName: string;
  status: SsoConnectionStatus;
  issuerUrl: string | null;
  clientId: string | null;
  clientSecretPreview: string | null;
  allowedEmailDomains: ReadonlyArray<string>;
  jitDefaultRole: "MEMBER" | "VIEWER" | null;
  notes: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAtUtc: string | null;
  rotatedAtUtc: string | null;
  revokedAtUtc: string | null;
  revokedByUserId: string | null;
  // -------------------------------------------------------------------------
  // Phase 3 — SAML SP signing + verified-domain policy STATUS.
  //
  // SECURITY: the SP private key is NEVER projected. We expose only:
  //   - whether AuthnRequest signing is enabled,
  //   - whether a per-connection key is installed and its SHA-256 fingerprint,
  //   - whether the platform-wide env key is available as a fallback source,
  //   - the effective signing-key source ("stored" | "env" | "none"),
  //   - whether verified-domain restriction is on.
  // -------------------------------------------------------------------------
  samlSignRequests: boolean;
  restrictToVerifiedDomains: boolean;
  samlSpKeyConfigured: boolean;
  samlSpKeyFingerprint: string | null;
  samlSpEnvKeyAvailable: boolean;
  samlSpSigningKeySource: "stored" | "env" | "none";
  samlSpCertificateConfigured: boolean;
};

function envSpKeyAvailable(): boolean {
  const envKey = process.env["SAML_SP_PRIVATE_KEY"];
  return !!(envKey && envKey.trim().length > 0);
}

function projectConnection(row: DbConnection): SsoConnectionProjection {
  const storedKey =
    typeof row.samlSpPrivateKey === "string" &&
    row.samlSpPrivateKey.trim().length > 0
      ? row.samlSpPrivateKey
      : null;
  const envAvailable = envSpKeyAvailable();
  const signingKeySource: "stored" | "env" | "none" = storedKey
    ? "stored"
    : envAvailable
      ? "env"
      : "none";
  return {
    id: row.id,
    teamId: row.teamId,
    provider: row.provider as SsoProvider,
    displayName: row.displayName,
    status: row.status as SsoConnectionStatus,
    issuerUrl: row.issuerUrl,
    clientId: row.clientId,
    clientSecretPreview: row.clientSecretPreview,
    allowedEmailDomains: row.allowedEmailDomains,
    jitDefaultRole:
      row.jitDefaultRole === "MEMBER" || row.jitDefaultRole === "VIEWER"
        ? row.jitDefaultRole
        : null,
    notes: row.notes,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastUsedAtUtc: row.lastUsedAtUtc?.toISOString() ?? null,
    rotatedAtUtc: row.rotatedAtUtc?.toISOString() ?? null,
    revokedAtUtc: row.revokedAtUtc?.toISOString() ?? null,
    revokedByUserId: row.revokedByUserId,
    // Phase 3 — status only; NEVER the key material.
    samlSignRequests: row.samlSignRequests,
    restrictToVerifiedDomains: row.restrictToVerifiedDomains,
    samlSpKeyConfigured: storedKey !== null,
    samlSpKeyFingerprint: storedKey ? fingerprintSpKey(storedKey) : null,
    samlSpEnvKeyAvailable: envAvailable,
    samlSpSigningKeySource: signingKeySource,
    samlSpCertificateConfigured:
      typeof row.samlSpCertificate === "string" &&
      row.samlSpCertificate.trim().length > 0,
  };
}

// -----------------------------------------------------------------------------
// CRUD
// -----------------------------------------------------------------------------

const PROVIDER_SET = new Set<string>(SSO_PROVIDERS);

// Re-exported from sso-list-bounds so a test that mocks THIS module does not
// also remove the constant the route needs at load time. The separate IMPORT
// is required as well: `export … from` re-publishes a name without binding it
// in this module scope, so the take below would be a ReferenceError without it.
import { SSO_CONNECTION_LIST_CAP } from "./sso-list-bounds.js";
export { SSO_CONNECTION_LIST_CAP } from "./sso-list-bounds.js";

/**
 * Members audit DOM-13 — SSO configuration belongs to the Organization. A
 * workspace id addresses its Organization; every read and write below is keyed
 * by that Organization, so sibling workspaces see and manage ONE configuration.
 */
export async function organizationOfWorkspace(
  teamId: string,
  client: PrismaClient = defaultPrisma,
): Promise<string> {
  const team = await client.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
  if (!team) throw new SsoServiceError("SSO_CONNECTION_NOT_FOUND");
  return team.organizationId;
}

export async function listSsoConnections(
  input: { teamId: string },
  client: PrismaClient = defaultPrisma,
): Promise<ReadonlyArray<SsoConnectionProjection>> {
  const organizationId = await organizationOfWorkspace(input.teamId, client);
  const rows = await client.ssoConnection.findMany({
    where: { organizationId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: SSO_CONNECTION_LIST_CAP,
  });
  return rows.map(projectConnection);
}

export async function getSsoConnection(
  input: { teamId: string; id: string },
  client: PrismaClient = defaultPrisma,
): Promise<SsoConnectionProjection | null> {
  const organizationId = await organizationOfWorkspace(input.teamId, client);
  const row = await client.ssoConnection.findFirst({
    where: { id: input.id, organizationId },
  });
  return row ? projectConnection(row) : null;
}

export type CreateSsoConnectionResult = {
  projection: SsoConnectionProjection;
  /** The raw client secret. Returned ONCE and never persisted in plaintext. */
  clientSecretOnce: string | null;
};

export async function createSsoConnection(
  input: SsoConnectionCreateInput & { actorUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<CreateSsoConnectionResult> {
  /*
   * Re-validate via the shared schema; routes already validate but
   * belt-and-braces.
   *
   * The ACTOR is stripped first. `SsoConnectionCreateInputSchema` is
   * `.strict()`, and this function's own input type requires `actorUserId`
   * alongside it — so re-parsing the whole object rejected the very field the
   * signature demands, with "Unrecognized key: actorUserId". Every SSO
   * connection creation threw `SSO_INVALID_PROVIDER`, which blamed the
   * operator's provider choice for a fault in this line. Route-level tests
   * did not see it because they assert this service was CALLED, with the
   * service itself mocked.
   *
   * The actor is not part of the connection's declared shape; it is who is
   * doing it. Only the declared shape is re-validated.
   */
  const declared = { ...input };
  delete (declared as { actorUserId?: string }).actorUserId;
  const parsed = SsoConnectionCreateInputSchema.safeParse(declared);
  if (!parsed.success) {
    throw new SsoServiceError("SSO_INVALID_PROVIDER", {
      detail: parsed.error.flatten(),
    });
  }
  if (!PROVIDER_SET.has(input.provider)) {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }

  const clientSecretRaw = input.clientSecret ?? null;
  const organizationId = await organizationOfWorkspace(input.teamId, client);
  const data = {
    teamId: input.teamId,
    organizationId,
    provider: input.provider as ExternalIdentityProvider,
    displayName: input.displayName.slice(0, 180),
    status: "PENDING",
    issuerUrl: input.issuerUrl ?? null,
    clientId: input.clientId ?? null,
    clientSecretHash: clientSecretRaw
      ? hashClientSecret(clientSecretRaw)
      : null,
    clientSecretPreview: clientSecretRaw
      ? previewClientSecret(clientSecretRaw)
      : null,
    clientSecretSealed: clientSecretRaw ? sealText(clientSecretRaw) : null,
    ...(input.samlMetadataJson != null
      ? {
          samlMetadataJson:
            input.samlMetadataJson as prismaPkg.Prisma.InputJsonValue,
        }
      : {}),
    allowedEmailDomains: input.allowedEmailDomains ?? [],
    jitDefaultRole: input.jitDefaultRole ?? null,
    notes: input.notes ?? null,
    createdByUserId: input.actorUserId,
  };

  /*
   * Members audit DOM-13 — an Organization holds ONE live (ACTIVE or
   * SUSPENDED) connection per provider (partial unique index
   * sso_connections_org_provider_live_uk). A new connection starts PENDING, so
   * the collision is met on ACTIVATION (transitionSsoConnection) and answered
   * there with SSO_CONNECTION_EXISTS; this catch stays for any key a create
   * can still meet.
   */
  let row;
  try {
    row = await client.ssoConnection.create({ data });
  } catch (err) {
    if (
      err instanceof prismaPkg.Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new SsoServiceError("SSO_CONNECTION_EXISTS", {
        provider: input.provider,
      });
    }
    throw err;
  }

  bump("sso_connection_created_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "sso_connection_created",
    severity: "WARNING",
    details: {
      connectionId: row.id,
      provider: input.provider,
      actorUserId: input.actorUserId,
    },
  });
  await emitTenantAudit({
    action: "sso.connection.create",
    outcome: "success",
    sourceApp: "SSO",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType: "sso_connection",
    resourceId: row.id,
    metadata: { provider: input.provider },
  }, client);

  return {
    projection: projectConnection(row),
    clientSecretOnce: clientSecretRaw,
  };
}

export async function transitionSsoConnection(
  input: {
    teamId: string;
    id: string;
    nextStatus: SsoConnectionStatus;
    actorUserId: string;
    reason?: string | null;
  },
  client: PrismaClient = defaultPrisma,
): Promise<SsoConnectionProjection> {
  const organizationId = await organizationOfWorkspace(input.teamId, client);
  const row = await client.ssoConnection.findFirst({
    where: { id: input.id, organizationId },
  });
  if (!row) throw new SsoServiceError("SSO_CONNECTION_NOT_FOUND");
  const from = row.status as SsoConnectionStatus;
  if (!isAllowedSsoConnectionTransition(from, input.nextStatus)) {
    throw new SsoServiceError("SSO_INVALID_TRANSITION", {
      from,
      to: input.nextStatus,
    });
  }
  if (from === "ACTIVE" && input.nextStatus !== "ACTIVE") {
    const policy = await client.organizationSecurityPolicy.findUnique({
      where: { organizationId },
      select: { ssoRequired: true, allowedAuthMethods: true },
    });
    if (policy && policyRequiresSso(policy)) {
      const remaining = await client.ssoConnection.count({
        where: { organizationId, status: "ACTIVE", id: { not: row.id } },
      });
      if (remaining === 0) throw new SsoServiceError("SSO_LAST_REQUIRED_CONNECTION");
    }
  }
  const now = new Date();
  let updated;
  try {
  updated = await client.ssoConnection.update({
    where: { id: row.id },
    data: {
      status: input.nextStatus,
      revokedAtUtc: input.nextStatus === "REVOKED" ? now : null,
      revokedByUserId:
        input.nextStatus === "REVOKED" ? input.actorUserId : null,
      revokedReason:
        input.nextStatus === "REVOKED" ? input.reason ?? null : null,
      // OPS-13 — a connection taken OUT of sign-in no longer has an outage.
      // The outage marker and its failure run describe a provider people are
      // trying to sign in through; leaving them stamped on a revoked or
      // disabled connection kept identity.idp_outage open for a connection
      // nobody can use, with no success callback ever able to clear it.
      ...(input.nextStatus === "REVOKED" || input.nextStatus === "DISABLED"
        ? { outageDetectedAtUtc: null, consecutiveFailureCount: 0 }
        : {}),
    },
  });
  } catch (err) {
    // DOM-13 — the Organization already has a live connection for this
    // provider: one IdP per provider per Organization.
    if (err instanceof prismaPkg.Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new SsoServiceError("SSO_CONNECTION_EXISTS", { provider: row.provider });
    }
    throw err;
  }
  if (
    (input.nextStatus === "REVOKED" || input.nextStatus === "DISABLED") &&
    row.outageDetectedAtUtc
  ) {
    // The emitter that took the connection out of service closes the
    // condition it can no longer have — through the shared transition
    // authority, compare-and-set, with the SLA cycle closed.
    try {
      const { resolveConditionFromSourceRecovery } = await import(
        "../observability/incident.service.js"
      );
      await resolveConditionFromSourceRecovery(
        {
          teamId: input.teamId,
          fingerprint: `idp-outage:${row.id}`,
          safeMessage:
            input.nextStatus === "REVOKED"
              ? "The SSO connection was revoked, so it is no longer used for sign-in and has no outage."
              : "The SSO connection was disabled, so it is no longer used for sign-in and has no outage.",
        },
        client,
      );
    } catch {
      /* best-effort: the probe answers NOT_APPLICABLE for this connection now */
    }
  }
  if (input.nextStatus === "REVOKED") {
    bump("sso_connection_revoked_total");
    safeEmitSecurityEvent({
      teamId: input.teamId,
      eventType: "sso_connection_revoked",
      severity: "WARNING",
      details: {
        connectionId: row.id,
        provider: row.provider,
        actorUserId: input.actorUserId,
      },
    });
  } else {
    safeEmitSecurityEvent({
      teamId: input.teamId,
      eventType: "sso_connection_updated",
      severity: "INFO",
      details: {
        connectionId: row.id,
        from,
        to: input.nextStatus,
        actorUserId: input.actorUserId,
      },
    });
  }
  await emitTenantAudit({
    action: "sso.connection.transition",
    outcome: "success",
    sourceApp: "SSO",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType: "sso_connection",
    resourceId: row.id,
    metadata: { from, to: input.nextStatus },
  }, client);
  return projectConnection(updated);
}

// -----------------------------------------------------------------------------
// Phase 3 — SAML SP signing + verified-domain policy update.
//
// An enterprise ORG admin can, on an existing connection:
//   - enable/disable AuthnRequest signing (samlSignRequests),
//   - enable/disable verified-domain restriction (restrictToVerifiedDomains),
//   - install/rotate/clear the per-connection SP signing key + certificate.
//
// SECURITY (hard rules enforced here):
//   - The private key is ACCEPTED for storage but NEVER returned; the
//     projection exposes only status + a SHA-256 fingerprint.
//   - The key material is NEVER logged and NEVER placed in the audit payload
//     or the security-event details.
//   - Enabling restrictToVerifiedDomains is REJECTED when the owning org has
//     zero verified OrganizationDomain rows (guard, failure-closed).
// -----------------------------------------------------------------------------

export type UpdateSsoConnectionPolicyInput = {
  teamId: string;
  id: string;
  actorUserId: string;
  /** Enable/disable AuthnRequest signing. Omit to leave unchanged. */
  samlSignRequests?: boolean;
  /** Enable/disable verified-domain restriction. Omit to leave unchanged. */
  restrictToVerifiedDomains?: boolean;
  /**
   * Per-connection SP signing private key (PEM). When a non-empty string is
   * supplied it is stored and rotatedAtUtc is stamped. An explicit empty
   * string CLEARS the stored key (falls back to the env source). Omit
   * (undefined) to leave the current key untouched. NEVER echoed back.
   */
  samlSpPrivateKey?: string | null;
  /**
   * IDENT-002 — a new OIDC client secret. Connections created before the secret
   * could be read back hold only its hash, and this is how they recover. Omit to
   * leave it unchanged. NEVER echoed back.
   */
  clientSecret?: string;
  /**
   * Per-connection SP certificate (base64, no PEM header/footer) advertised
   * in SP metadata. Empty string clears; omit to leave untouched.
   */
  samlSpCertificate?: string | null;
};

function looksLikePrivateKeyPem(pem: string): boolean {
  // Accept PKCS#8 or PKCS#1 PEM. We do not parse the key (no key material in
  // logs); we only sanity-check the envelope so we never store garbage.
  return (
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(pem) &&
    /-----END (?:RSA |EC )?PRIVATE KEY-----/.test(pem)
  );
}

async function countVerifiedDomainsForOrg(
  organizationId: string | null,
  client: PrismaClient,
): Promise<number> {
  if (!organizationId) return 0;
  return client.organizationDomain.count({
    where: { organizationId, verifiedAt: { not: null } },
  });
}

export async function updateSsoConnectionPolicy(
  input: UpdateSsoConnectionPolicyInput,
  client: PrismaClient = defaultPrisma,
): Promise<SsoConnectionProjection> {
  const organizationId = await organizationOfWorkspace(input.teamId, client);
  const row = await client.ssoConnection.findFirst({
    where: { id: input.id, organizationId },
  });
  if (!row) throw new SsoServiceError("SSO_CONNECTION_NOT_FOUND");
  if (row.status === "REVOKED") {
    throw new SsoServiceError("SSO_INVALID_STATE", { reason: "revoked" });
  }

  // Guard: enabling verified-domain restriction requires at least one verified
  // OrganizationDomain on the owning org. Failure-closed.
  if (input.restrictToVerifiedDomains === true) {
    const verifiedCount = await countVerifiedDomainsForOrg(organizationId, client);
    if (verifiedCount === 0) {
      throw new SsoServiceError("SSO_NO_VERIFIED_DOMAINS");
    }
  }

  // Validate + normalise supplied key material (never logged).
  const now = new Date();
  const data: prismaPkg.Prisma.SsoConnectionUpdateInput = {};
  const changed: string[] = [];

  if (typeof input.samlSignRequests === "boolean") {
    data.samlSignRequests = input.samlSignRequests;
    changed.push("samlSignRequests");
  }
  if (typeof input.restrictToVerifiedDomains === "boolean") {
    data.restrictToVerifiedDomains = input.restrictToVerifiedDomains;
    changed.push("restrictToVerifiedDomains");
  }
  if (input.samlSpPrivateKey !== undefined) {
    if (input.samlSpPrivateKey === null || input.samlSpPrivateKey === "") {
      data.samlSpPrivateKey = null;
      changed.push("samlSpPrivateKey:cleared");
    } else {
      const pem = input.samlSpPrivateKey;
      if (!looksLikePrivateKeyPem(pem)) {
        throw new SsoServiceError("SSO_INVALID_SP_KEY");
      }
      // IDENT-021 — sealed at rest. `samlSpSigningKey` opens it for signing.
      data.samlSpPrivateKey = sealText(pem);
      data.rotatedAtUtc = now;
      // NOTE: only the fingerprint is ever surfaced — never the key.
      changed.push("samlSpPrivateKey:rotated");
    }
  }
  if (input.samlSpCertificate !== undefined) {
    data.samlSpCertificate =
      input.samlSpCertificate === null || input.samlSpCertificate === ""
        ? null
        : input.samlSpCertificate.slice(0, 8192);
    changed.push("samlSpCertificate");
  }

  if (input.clientSecret !== undefined) {
    if (ssoProviderProtocol(row.provider as SsoProvider) !== "OIDC" || input.clientSecret.length < 8) {
      throw new SsoServiceError("SSO_INVALID_PROVIDER");
    }
    data.clientSecretHash = hashClientSecret(input.clientSecret);
    data.clientSecretPreview = previewClientSecret(input.clientSecret);
    data.clientSecretSealed = sealText(input.clientSecret);
    data.rotatedAtUtc = now;
    changed.push("clientSecret:rotated");
  }

  if (changed.length === 0) {
    // Nothing to do — return the current projection unchanged.
    return projectConnection(row);
  }

  const updated = await client.ssoConnection.update({
    where: { id: row.id },
    data,
  });

  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "sso_connection_updated",
    severity: "WARNING",
    details: {
      connectionId: row.id,
      provider: row.provider,
      actorUserId: input.actorUserId,
      // Only field NAMES — never values, never key material.
      changed,
    },
  });
  await emitTenantAudit({
    action: "sso.connection.policy_update",
    outcome: "success",
    sourceApp: "SSO",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType: "sso_connection",
    resourceId: row.id,
    // Field names only. The key/cert VALUES never enter the audit payload.
    metadata: { changed },
  }, client);

  return projectConnection(updated);
}

// -----------------------------------------------------------------------------
// OIDC initiate
//
// Returns the authorization URL the browser should redirect to, the state the
// callback must echo back and the nonce. The caller persists both in the callback
// ledger (IDENT-014), so any instance can finish a sign-in another one started.
// -----------------------------------------------------------------------------

export async function buildOidcAuthorizationUrl(
  input: {
    teamId: string;
    connectionId: string;
    redirectUri: string;
    redirectAfter?: string | null;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ authorizationUrl: string; state: string; nonce: string }> {
  const conn = await client.ssoConnection.findFirst({
    where: {
      id: input.connectionId,
      teamId: input.teamId,
      status: "ACTIVE",
    },
  });
  if (!conn) throw new SsoServiceError("SSO_CONNECTION_NOT_FOUND");
  if (ssoProviderProtocol(conn.provider as SsoProvider) !== "OIDC") {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }
  if (!conn.issuerUrl || !conn.clientId) {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }
  const discovery = await fetchOidcDiscovery(conn.issuerUrl);
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(16).toString("base64url");
  bump("sso_login_total");
  safeEmitSecurityEvent({
    teamId: conn.teamId,
    eventType: "sso_login_started",
    severity: "INFO",
    details: { connectionId: conn.id, provider: conn.provider },
  });
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", conn.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", pkceChallengeForState(state));
  url.searchParams.set("code_challenge_method", "S256");
  return { authorizationUrl: url.toString(), state, nonce };
}

/**
 * 2026-10-28 — the authorization URL for an IDP_REAUTH step-up ONLY. Never used
 * by ordinary sign-in. It forces a fresh authentication at the IdP
 * (`prompt=login`, `max_age=0`) and, when the Organization lists accepted
 * contexts, asks for one of them (`acr_values`). The caller generates the
 * state and nonce and persists them (hashed) in the replay ledger; nothing is
 * kept in process memory, so any instance can complete the callback.
 */
export async function buildOidcStepUpAuthorizationUrl(input: {
  conn: { issuerUrl: string | null; clientId: string | null; provider: string };
  redirectUri: string;
  state: string;
  nonce: string;
  acrValues: ReadonlyArray<string>;
}): Promise<string> {
  const { conn } = input;
  if (ssoProviderProtocol(conn.provider as SsoProvider) !== "OIDC") {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }
  if (!conn.issuerUrl || !conn.clientId) {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }
  const discovery = await fetchOidcDiscovery(conn.issuerUrl);
  const url = new URL(discovery.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", conn.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", "openid");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", pkceChallengeForState(input.state));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "login");
  url.searchParams.set("max_age", "0");
  if (input.acrValues.length > 0) {
    url.searchParams.set("acr_values", input.acrValues.join(" "));
  }
  return url.toString();
}

// -----------------------------------------------------------------------------
// OIDC discovery cache
// -----------------------------------------------------------------------------

type OidcDiscovery = {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  // P0 remediation — required for id_token validation. `issuer` is the
  // canonical `iss` value the id_token must carry; `jwks_uri` is where
  // the IdP publishes its signing keys.
  issuer: string;
  jwks_uri: string;
};

const oidcDiscoveryCache = new Map<string, { discovery: OidcDiscovery; fetchedAtMs: number }>();

/** A provider moves its endpoints or keys eventually: discovery is not forever. */
function discoveryCacheMs(): number {
  const minutes = Number(process.env["SSO_DISCOVERY_CACHE_MINUTES"]);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 60) * 60_000;
}

// One remote JWKS resolver per jwks_uri (jose caches + re-fetches keys
// internally, honouring cache headers and kid rotation).
const oidcJwksCache = new Map<string, JWTVerifyGetKey>();

function jwksForUri(jwksUri: string): JWTVerifyGetKey {
  const cached = oidcJwksCache.get(jwksUri);
  if (cached) return cached;
  const resolver = createRemoteJWKSet(new URL(jwksUri), {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
  });
  oidcJwksCache.set(jwksUri, resolver);
  return resolver;
}

async function fetchOidcDiscovery(issuerUrl: string): Promise<OidcDiscovery> {
  const cached = oidcDiscoveryCache.get(issuerUrl);
  if (cached && Date.now() - cached.fetchedAtMs < discoveryCacheMs()) {
    return cached.discovery;
  }
  let res: OidcResponse;
  try {
    res = await oidcRequest(issuerUrl);
  } catch {
    throw new SsoServiceError("SSO_DISCOVERY_FAILED");
  }
  if (!res.ok) {
    throw new SsoServiceError("SSO_DISCOVERY_FAILED", { status: res.status });
  }
  const json = (res.body ?? {}) as Partial<OidcDiscovery>;
  if (
    !json.authorization_endpoint ||
    !json.token_endpoint ||
    !json.userinfo_endpoint ||
    // P0 remediation — a discovery document without issuer + jwks_uri
    // cannot support id_token validation; fail closed at discovery.
    !json.issuer ||
    !json.jwks_uri
  ) {
    throw new SsoServiceError("SSO_DISCOVERY_FAILED", {
      reason: "missing_endpoint",
    });
  }
  const discovery: OidcDiscovery = {
    authorization_endpoint: json.authorization_endpoint,
    token_endpoint: json.token_endpoint,
    userinfo_endpoint: json.userinfo_endpoint,
    issuer: json.issuer,
    jwks_uri: json.jwks_uri,
  };
  oidcDiscoveryCache.set(issuerUrl, { discovery, fetchedAtMs: Date.now() });
  return discovery;
}

// -----------------------------------------------------------------------------
// OIDC callback
//
// Verifies state, exchanges code for ID-token + access-token, fetches
// userinfo, applies the allowed-email-domains gate, JIT-provisions
// when configured, and returns the linked user + minted session
// metadata so the route layer can issue the cookie.
// -----------------------------------------------------------------------------

/**
 * 2026-10-28 — THE ONE code exchange + id_token verification. Shared by the
 * sign-in callback and the IDP_REAUTH step-up callback so the two can never
 * verify differently: signature against the issuer's JWKS, `iss`, `aud`,
 * exp/nbf with bounded tolerance, a non-empty `sub`, and the nonce bound to
 * this attempt (the caller supplies the comparison — the in-process record for
 * sign-in, the persisted HMAC for step-up).
 *
 * Returns the verified subject plus the assurance claims a step-up judges:
 * `acr` (the authentication context class) and `auth_time` (when the person
 * actually authenticated at the IdP). No token is returned or logged.
 */
export async function exchangeCodeForVerifiedIdToken(input: {
  conn: prismaPkg.SsoConnection;
  code: string;
  redirectUri: string;
  nonceMatches: (nonce: unknown) => boolean;
  /** The state this code answers. The PKCE verifier is derived from it. */
  state: string;
}): Promise<{
  sub: string;
  acr: string | null;
  authTime: Date | null;
  /** PRO-025 — the id_token's `email_verified`, or null when it does not say. */
  emailVerified: boolean | null;
  accessToken: string;
  discovery: OidcDiscovery;
}> {
  const { conn } = input;
  if (!conn.issuerUrl || !conn.clientId) {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }
  const discovery = await fetchOidcDiscovery(conn.issuerUrl);

  const clientSecret = resolveClientSecretForExchange(conn);
  if (!clientSecret) {
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_CODE_EXCHANGE_FAILED", {
      reason: "client_secret_unavailable",
    });
  }

  // ---- Code exchange ----
  let exchangeBody: URLSearchParams;
  try {
    exchangeBody = new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: conn.clientId,
      client_secret: clientSecret,
      code_verifier: pkceVerifierForState(input.state),
    });
  } catch {
    throw new SsoServiceError("SSO_CODE_EXCHANGE_FAILED");
  }

  let tokenJson: { id_token?: string; access_token?: string };
  try {
    const tokenRes = await oidcRequest(discovery.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: exchangeBody.toString(),
    });
    if (!tokenRes.ok) {
      bump("sso_login_failure_total");
      throw new SsoServiceError("SSO_CODE_EXCHANGE_FAILED", {
        status: tokenRes.status,
      });
    }
    tokenJson = (tokenRes.body ?? {}) as {
      id_token?: string;
      access_token?: string;
    };
  } catch (err) {
    if (err instanceof SsoServiceError) throw err;
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_CODE_EXCHANGE_FAILED");
  }

  if (!tokenJson.access_token) {
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_CODE_EXCHANGE_FAILED", {
      reason: "no_access_token",
    });
  }

  // ---- id_token validation (P0 remediation, 2026-07-21) ----
  // The id_token is the cryptographic proof of identity for this login.
  // Signature is validated against the issuer's JWKS; `iss` must equal the
  // discovery document's issuer, `aud` must include our client_id, and the
  // `nonce` must echo the value we bound to this state record — closing
  // token-substitution / mix-up / replay paths the userinfo-only flow left
  // open. jwtVerify enforces exp/nbf with a bounded clock tolerance.
  if (!tokenJson.id_token) {
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_OIDC_TOKEN_INVALID", {
      reason: "no_id_token",
    });
  }
  let idTokenSub: string;
  let acr: string | null = null;
  let authTime: Date | null = null;
  let emailVerified: boolean | null = null;
  try {
    await assertIdpUrlAllowed(discovery.jwks_uri);
    const { payload } = await jwtVerify(
      tokenJson.id_token,
      jwksForUri(discovery.jwks_uri),
      {
        issuer: discovery.issuer,
        audience: conn.clientId,
        clockTolerance: 60,
      },
    );
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      throw new Error("missing_sub");
    }
    if (!input.nonceMatches(payload.nonce)) {
      throw new Error("nonce_mismatch");
    }
    idTokenSub = payload.sub;
    emailVerified = emailVerifiedClaim(payload["email_verified"]);
    const rawAcr = payload["acr"];
    acr = typeof rawAcr === "string" && rawAcr.length > 0 ? rawAcr.slice(0, 256) : null;
    const rawAuthTime = payload["auth_time"];
    authTime =
      typeof rawAuthTime === "number" && Number.isFinite(rawAuthTime) && rawAuthTime > 0
        ? new Date(rawAuthTime * 1000)
        : null;
  } catch {
    bump("sso_login_failure_total");
    safeEmitSecurityEvent({
      teamId: conn.teamId,
      eventType: "sso_login_failed",
      severity: "WARNING",
      details: {
        connectionId: conn.id,
        reason: "id_token_invalid",
        provider: conn.provider,
      },
    });
    throw new SsoServiceError("SSO_OIDC_TOKEN_INVALID");
  }

  return {
    sub: idTokenSub,
    acr,
    authTime,
    emailVerified,
    accessToken: tokenJson.access_token,
    discovery,
  };
}

/** `email_verified` as the IdP stated it: true, false, or not stated (null). */
function emailVerifiedClaim(claim: unknown): boolean | null {
  if (claim === true || claim === "true") return true;
  if (claim === false || claim === "false") return false;
  return null;
}

export type OidcCallbackResult = {
  connectionId: string;
  teamId: string;
  user: {
    id: string;
    email: string;
    displayName: string | null;
    isNewlyProvisioned: boolean;
    role: "MEMBER" | "VIEWER";
  };
  redirectAfter: string | null;
  /**
   * 2026-10-28 — the assurance the IdP asserted in the verified id_token:
   * `acr` and `auth_time` (null when the IdP did not send them). Recorded on
   * the session so a recent, sufficient sign-in can answer an IDP_REAUTH
   * step-up. Never the token itself.
   */
  idp: { acr: string | null; authTime: Date | null };
};

export async function handleOidcCallback(
  input: {
    /** IDENT-014 — the ledger row already claimed for this state, single use. */
    attempt: {
      ssoConnectionId: string;
      teamId: string;
      nonceHash: string | null;
      redirectAfter: string | null;
    };
    state: string;
    code: string;
    redirectUri: string;
    /**
     * OA-02 — where this attempt was started, from the attempt's own state.
     * Written only on an account this callback CREATES (JIT); attribution only.
     */
    registrationChannel?: RegistrationChannel;
  },
  client: PrismaClient = defaultPrisma,
): Promise<OidcCallbackResult> {
  const { attempt } = input;
  const conn = await client.ssoConnection.findFirst({
    where: { id: attempt.ssoConnectionId, teamId: attempt.teamId },
  });
  if (!conn) {
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_CONNECTION_NOT_FOUND");
  }
  if (conn.status !== "ACTIVE") {
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_CONNECTION_REVOKED");
  }
  if (!conn.issuerUrl || !conn.clientId || !conn.clientSecretHash) {
    throw new SsoServiceError("SSO_INVALID_PROVIDER");
  }

  const verified = await exchangeCodeForVerifiedIdToken({
    conn,
    code: input.code,
    redirectUri: input.redirectUri,
    state: input.state,
    nonceMatches: (nonce) =>
      typeof nonce === "string" &&
      nonce.length > 0 &&
      attempt.nonceHash !== null &&
      hashStateToken(nonce) === attempt.nonceHash,
  });
  const idTokenSub = verified.sub;
  const tokenJson = { access_token: verified.accessToken };
  // PRO-025 — the IdP's own word on the address, id_token first, then userinfo.
  let emailVerified: boolean | null = verified.emailVerified;
  const discovery = verified.discovery;

  // ---- Userinfo ----
  let userinfo: { sub?: string; email?: string; name?: string };
  try {
    const uiRes = await oidcRequest(discovery.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!uiRes.ok) {
      bump("sso_login_failure_total");
      throw new SsoServiceError("SSO_OIDC_USERINFO_INVALID");
    }
    userinfo = (uiRes.body ?? {}) as {
      sub?: string;
      email?: string;
      name?: string;
    };
    if (emailVerified === null) {
      emailVerified = emailVerifiedClaim((uiRes.body as { email_verified?: unknown } | null)?.email_verified);
    }
  } catch (err) {
    if (err instanceof SsoServiceError) throw err;
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_OIDC_USERINFO_INVALID");
  }

  if (!userinfo.sub || !userinfo.email) {
    bump("sso_login_failure_total");
    throw new SsoServiceError("SSO_OIDC_USERINFO_INVALID");
  }

  // The userinfo response must describe the SAME subject the validated
  // id_token proved. A mismatch means the access token belongs to a
  // different principal than the authenticated one — reject.
  if (userinfo.sub !== idTokenSub) {
    bump("sso_login_failure_total");
    safeEmitSecurityEvent({
      teamId: conn.teamId,
      eventType: "sso_login_failed",
      severity: "WARNING",
      details: {
        connectionId: conn.id,
        reason: "userinfo_subject_mismatch",
        provider: conn.provider,
      },
    });
    throw new SsoServiceError("SSO_OIDC_TOKEN_INVALID", {
      reason: "userinfo_subject_mismatch",
    });
  }

  // ---- Allowed-email-domains gate ----
  if (
    !emailMatchesAllowedDomains(userinfo.email, conn.allowedEmailDomains)
  ) {
    bump("sso_login_failure_total");
    safeEmitSecurityEvent({
      teamId: conn.teamId,
      eventType: "sso_login_failed",
      severity: "WARNING",
      details: {
        connectionId: conn.id,
        reason: "email_domain_not_allowed",
        provider: conn.provider,
      },
    });
    throw new SsoServiceError("SSO_EMAIL_DOMAIN_NOT_ALLOWED");
  }

  // ---- Phase 3 — SSO login enforcement point ----
  // Enterprise-only + organization-workspace (never PERSONAL) + verified-domain
  // (when the connection restricts to verified OrganizationDomain rows). Runs
  // BEFORE any find-or-JIT so denied logins create no membership side-effects.
  const policy = await enforceSsoLoginPolicy(
    {
      teamId: conn.teamId,
      email: userinfo.email,
      restrictToVerifiedDomains: conn.restrictToVerifiedDomains,
    },
    client,
  );
  if (!policy.ok) {
    bump("sso_login_failure_total");
    safeEmitSecurityEvent({
      teamId: conn.teamId,
      eventType: "sso_login_failed",
      severity: "WARNING",
      details: {
        connectionId: conn.id,
        reason: policy.reason,
        provider: conn.provider,
      },
    });
    if (policy.reason === "sso_not_enterprise") {
      throw new SsoServiceError("SSO_NOT_ENTERPRISE");
    }
    if (policy.reason === "sso_workspace_personal") {
      throw new SsoServiceError("SSO_WORKSPACE_PERSONAL");
    }
    if (policy.reason === "sso_organization_inactive") {
      throw new SsoServiceError("SSO_ORGANIZATION_INACTIVE");
    }
    throw new SsoServiceError("SSO_DOMAIN_NOT_VERIFIED");
  }

  // ---- Find or JIT-provision the user ----
  // Members audit DOM-13 — an external subject is identified WITHIN the
  // connection's Organization: the same subject in another Organization is a
  // different identity and means nothing here.
  const externalMapping = await client.externalIdentityMapping.findUnique({
    where: {
      organizationId_provider_externalSubjectId: {
        organizationId: conn.organizationId,
        provider: conn.provider,
        externalSubjectId: userinfo.sub,
      },
    },
  });

  let userId: string;
  let isNewlyProvisioned = false;
  let role: "MEMBER" | "VIEWER" = "MEMBER";

  if (externalMapping) {
    // A repeat login does not bypass the link: an UNLINKED (quarantined or
    // operator-unlinked) mapping authorizes nothing until it is re-linked —
    // the same rule the SAML ACS applies.
    if (externalMapping.unlinkedAtUtc !== null) {
      bump("sso_login_failure_total");
      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "sso_login_failed",
        severity: "WARNING",
        details: { connectionId: conn.id, reason: "mapping_unlinked", provider: conn.provider },
      });
      throw new SsoServiceError("SSO_ACCOUNT_LINK_DENIED", { reason: "mapping_unlinked" });
    }
    // IDENT-010 — a closed account stays closed, whatever an IdP still says.
    if (await isAccountClosed(externalMapping.userId, client)) {
      bump("sso_login_failure_total");
      throw new SsoServiceError("SSO_ACCOUNT_LINK_DENIED", { reason: "account_closed" });
    }
    // PRO-A2-02 — a stored link on a pre-existing self-serve account is
    // honoured only with the owner's consent (never an administrator's manual
    // link). No session is minted otherwise; when the IdP asserted the
    // account's own verified address, the owner can approve the link signed in
    // to their own account (the same consent ticket the JIT path issues).
    const linkAuthority = await evaluateExternalLinkAuthority(
      {
        userId: externalMapping.userId,
        organizationId: conn.organizationId,
        provider: String(conn.provider),
        externalSubjectId: externalMapping.externalSubjectId,
        linkSource: (externalMapping as { linkSource?: string | null }).linkSource,
        // Owner consent is bound to the connection the owner approved.
        connectionId: conn.id,
      },
      client,
    );
    if (!linkAuthority.honoured) {
      bump("sso_login_failure_total");
      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "sso_login_failed",
        severity: "HIGH",
        details: { connectionId: conn.id, reason: linkAuthority.reason, provider: conn.provider },
      });
      const owner = await client.user.findUnique({
        where: { id: externalMapping.userId },
        select: { email: true, emailVerifiedAt: true },
      });
      // A membership that ended is not repaired by approving again (approval
      // never revives one): no ticket, the person is invited back first.
      if (
        linkAuthority.reason === "self_serve_link_without_owner_consent" &&
        owner?.email &&
        owner.emailVerifiedAt &&
        owner.email.trim().toLowerCase() === userinfo.email.trim().toLowerCase()
      ) {
        const pendingLink: PendingOrganizationLink = {
          connectionId: conn.id,
          organizationId: conn.organizationId,
          teamId: conn.teamId,
          provider: String(conn.provider),
          protocol: "OIDC",
          subject: userinfo.sub,
          email: userinfo.email.toLowerCase(),
          displayName: userinfo.name ?? null,
          userId: externalMapping.userId,
          role: conn.jitDefaultRole === "VIEWER" ? "VIEWER" : "MEMBER",
          ...(await organizationDisplayForLink(conn.organizationId, client)),
        };
        throw new SsoServiceError(ACCOUNT_LINK_REQUIRES_CONSENT, {
          reason: "existing_self_serve_account",
          pendingLink,
        });
      }
      throw new SsoServiceError("SSO_ACCOUNT_LINK_DENIED", { reason: linkAuthority.reason });
    }
    userId = externalMapping.userId;
  } else {
    // JIT path
    const jitPolicy: JitProvisioningPolicy = {
      enabled: !!conn.jitDefaultRole,
      defaultRole:
        conn.jitDefaultRole === "MEMBER" || conn.jitDefaultRole === "VIEWER"
          ? conn.jitDefaultRole
          : null,
      allowedEmailDomains: conn.allowedEmailDomains,
    };
    const jitDecision: JitProvisioningDecision = evaluateJitProvisioning(
      jitPolicy,
      userinfo.email,
    );
    if (!jitDecision.ok) {
      bump("sso_jit_denied_total");
      safeEmitSecurityEvent({
        teamId: conn.teamId,
        eventType: "sso_jit_denied",
        severity: "WARNING",
        details: {
          connectionId: conn.id,
          reason: jitDecision.reason,
        },
      });
      throw new SsoServiceError("SSO_JIT_DISABLED", { reason: jitDecision.reason });
    }
    role = jitDecision.role;

    // Find or create the User by email. If found, link; if not, create.
    const existingUser = await client.user.findFirst({
      where: { email: userinfo.email.toLowerCase() },
      select: { id: true },
    });
    if (existingUser) {
      // P0 remediation (2026-07-21) — linking to a PRE-EXISTING account is
      // only safe when the email's domain is DNS-verified by exactly this
      // connection's own organization (globally-unique claim). Without
      // this, an attacker-controlled IdP could assert any existing user's
      // email and receive a session as that user. Fail closed; JIT does
      // NOT fall through to creating a duplicate account.
      const link = await evaluateExistingAccountLink(
        { teamId: conn.teamId, email: userinfo.email },
        client,
      );
      if (!link.ok) {
        bump("sso_login_failure_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "sso_login_failed",
          severity: "HIGH",
          details: {
            connectionId: conn.id,
            reason: `unsafe_account_link:${link.reason}`,
            provider: conn.provider,
          },
        });
        throw new SsoServiceError("SSO_ACCOUNT_LINK_DENIED", {
          reason: link.reason,
        });
      }
      if (await isAccountClosed(existingUser.id, client)) {
        throw new SsoServiceError("SSO_ACCOUNT_LINK_DENIED", { reason: "account_closed" });
      }
      /*
       * B5B-F-302 — A VERIFIED DOMAIN IS NOT THE OWNER'S CONSENT.
       *
       * The domain gate above proves the Organization controls the ADDRESS. A
       * pre-existing SELF-SERVE account at that address (its owner opened it;
       * this Organization's directory or IdP did not) holds a Personal Space
       * and personal data. Linking it here minted a session AS that account for
       * whoever the IdP asserted, and the managed-provisioning step converted
       * it. No link, no session, nothing written: the sign-in is refused with
       * a coded outcome and the verified facts travel to the owner's own
       * approval (organization-link-consent.service.ts), which they give signed
       * in to their own account. An account this Organization's directory or
       * IdP created (an IdP-first or directory-first user) links as before.
       */
      if (
        await isSelfServeAccountForOrganization(
          { userId: existingUser.id, organizationId: conn.organizationId },
          client,
        )
      ) {
        bump("sso_login_failure_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "sso_login_failed",
          severity: "WARNING",
          details: {
            connectionId: conn.id,
            reason: "existing_self_serve_account_requires_consent",
            provider: conn.provider,
          },
        });
        const pendingLink: PendingOrganizationLink = {
          connectionId: conn.id,
          organizationId: conn.organizationId,
          teamId: conn.teamId,
          provider: String(conn.provider),
          protocol: "OIDC",
          subject: userinfo.sub,
          email: userinfo.email.toLowerCase(),
          displayName: userinfo.name ?? null,
          userId: existingUser.id,
          role,
          ...(await organizationDisplayForLink(conn.organizationId, client)),
        };
        throw new SsoServiceError(ACCOUNT_LINK_REQUIRES_CONSENT, {
          reason: "existing_self_serve_account",
          pendingLink,
        });
      }
    } else {
      /*
       * IDENT-013 / PRO-025 (AUTH-19) — A NEW ACCOUNT ONLY FOR A PROVEN ADDRESS.
       *
       * Creating a user is now held to the rule linking one already was: the
       * address's domain is DNS-verified by this connection's Organization and
       * claimed by no other. An IdP that may assert any address — including one
       * it marks `email_verified: false` — used to create a row for it and keep
       * signing in to it, ahead of the address's real owner. Within a proved
       * domain the Organization is the authority over its addresses; an IdP
       * that still says the address is unverified is refused all the same.
       */
      if (emailVerified === false) {
        bump("sso_jit_denied_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "sso_jit_denied",
          severity: "WARNING",
          details: { connectionId: conn.id, reason: "email_not_verified_by_idp" },
        });
        throw new SsoServiceError("SSO_JIT_DISABLED", { reason: "email_not_verified_by_idp" });
      }
      const creation = await evaluateExistingAccountLink(
        { teamId: conn.teamId, email: userinfo.email },
        client,
      );
      if (!creation.ok) {
        bump("sso_jit_denied_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "sso_jit_denied",
          severity: "WARNING",
          details: { connectionId: conn.id, reason: `unproven_domain:${creation.reason}` },
        });
        throw new SsoServiceError("SSO_DOMAIN_NOT_VERIFIED", { reason: creation.reason });
      }
    }

    const jitEmail = userinfo.email;
    const jitSubject = userinfo.sub;
    /**
     * ONE OUTCOME (IDENT-005). The user, the identity mapping and the membership
     * were three separate writes with no seat check, so a full workspace gained
     * an ACTIVE member and a failure left a half-built identity. They now share
     * one transaction under the seat authority: a refused seat leaves nothing,
     * and the JIT retry cannot take a second seat.
     */
    try {
      const provisioned = await withSeatClaimRetry(() =>
        client.$transaction(async (tx) => {
          // SSO-provisioned users are tagged as EMAIL provider; their IdP
          // linkage is captured by the ExternalIdentityMapping row below.
          const jitUserId =
            existingUser?.id ??
            (
              await tx.user.create({
                data: {
                  email: jitEmail.toLowerCase(),
                  provider: "EMAIL",
                  // Members audit DOM-13 — a subject is unique within its
                  // Organization, so the synthetic provider id carries the
                  // Organization (two Organizations may push the same subject
                  // without colliding).
                  providerUserId: `sso-${conn.organizationId}:${jitSubject}`,
                  registrationChannel: parseRegistrationChannel(input.registrationChannel),
                },
                select: { id: true },
              })
            ).id;

          // Link the external identity mapping.
          await tx.externalIdentityMapping.create({
            data: {
              teamId: conn.teamId,
              organizationId: conn.organizationId,
              userId: jitUserId,
              provider: conn.provider,
              externalSubjectId: jitSubject,
              displayName: userinfo.name ?? null,
              externalEmail: jitEmail,
              linkSource: "OIDC_JIT",
            },
          });

          // PHASE 3 (2026-07-21) — canonical orchestrator: SSO_JIT intent.
          // `preserveExistingStatus` keeps the pre-existing behavior that a login
          // NEVER silently reactivates a SUSPENDED/REVOKED member; the JIT grant
          // is recorded as an SSO_JIT-source provenance row either way.
          await provisionMembership(tx as never, {
            intent: "SSO_JIT",
            source: "SSO_JIT",
            userId: jitUserId,
            workspace: {
              teamId: conn.teamId,
              role: role === "VIEWER" ? "VIEWER" : "MEMBER",
            },
            actorUserId: conn.createdByUserId ?? null,
            externalRef: `sso:${conn.provider}:${conn.id}`,
            accessReason: `SSO JIT (${conn.provider})`,
            preserveExistingStatus: true,
          });
          return jitUserId;
        }),
      );
      userId = provisioned;
      isNewlyProvisioned = !existingUser;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "MANAGED_SEAT_LIMIT_REACHED" || code === "WORKSPACE_SEAT_CONTENTION") {
        const reason = code === "MANAGED_SEAT_LIMIT_REACHED" ? "seat_limit_reached" : "seat_contention";
        bump("sso_jit_denied_total");
        safeEmitSecurityEvent({
          teamId: conn.teamId,
          eventType: "sso_jit_denied",
          severity: "WARNING",
          details: { connectionId: conn.id, reason },
        });
        throw new SsoServiceError(
          code === "MANAGED_SEAT_LIMIT_REACHED" ? "SSO_SEAT_LIMIT_REACHED" : "SSO_SEAT_CONTENTION",
          { reason },
        );
      }
      throw err;
    }

    bump("sso_jit_provisioned_total");
    safeEmitSecurityEvent({
      teamId: conn.teamId,
      eventType: "sso_jit_provisioned",
      severity: "INFO",
      details: {
        connectionId: conn.id,
        userId,
        role,
      },
    });
  }

  // Mark the connection used.
  await client.ssoConnection.update({
    where: { id: conn.id },
    data: { lastUsedAtUtc: new Date() },
  });

  safeEmitSecurityEvent({
    teamId: conn.teamId,
    eventType: "sso_login_succeeded",
    severity: "INFO",
    details: { connectionId: conn.id, userId, provider: conn.provider },
  });

  // PRO-A2-10 — the session names the ACCOUNT's stored address, never the
  // IdP-asserted one (a mapped account's address can differ from it).
  const accountEmail = (
    await client.user.findUnique({ where: { id: userId }, select: { email: true } })
  )?.email;

  return {
    connectionId: conn.id,
    teamId: conn.teamId,
    user: {
      id: userId,
      email: (accountEmail ?? userinfo.email).toLowerCase(),
      displayName: userinfo.name ?? null,
      isNewlyProvisioned,
      role,
    },
    redirectAfter: attempt.redirectAfter,
    idp: { acr: verified.acr, authTime: verified.authTime },
  };
}

// -----------------------------------------------------------------------------
// Client secret for the code exchange (IDENT-002)
//
// The sealed column is the authority. The resolver is the override for a secret
// held outside the database (an operator's secret manager), and reads the
// per-connection environment variable by default.
// -----------------------------------------------------------------------------

let clientSecretResolver: (connectionId: string) => string | null = (id) => {
  const env = process.env[`SSO_CLIENT_SECRET_${id.toUpperCase().replace(/-/g, "_")}`];
  return env ?? null;
};

export function setClientSecretResolver(
  fn: (connectionId: string) => string | null,
): void {
  clientSecretResolver = fn;
}

function resolveClientSecretForExchange(
  conn: Pick<prismaPkg.SsoConnection, "id" | "clientSecretSealed">,
): string | null {
  if (conn.clientSecretSealed) {
    try {
      return openSealedText(conn.clientSecretSealed);
    } catch {
      return null;
    }
  }
  return clientSecretResolver(conn.id);
}

/** Can this connection complete a code exchange at all? Read by readiness. */
export function oidcClientSecretAvailable(
  conn: Pick<prismaPkg.SsoConnection, "id" | "clientSecretSealed">,
): boolean {
  return resolveClientSecretForExchange(conn) !== null;
}

// -----------------------------------------------------------------------------
// Test helper — clear the in-process OIDC discovery cache between tests.
// -----------------------------------------------------------------------------

export function __resetSsoServiceStateForTests(): void {
  oidcDiscoveryCache.clear();
}
