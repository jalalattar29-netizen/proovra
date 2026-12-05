/**
 * Lifecycle Phase 3 (2026-07-17) — Connected accounts / login methods.
 *
 *   GET    /v1/identity/links               — list this account's login methods
 *   POST   /v1/identity/links/google        — link a Google identity (step-up)
 *   POST   /v1/identity/links/apple         — link an Apple identity (step-up)
 *   POST   /v1/identity/password            — add a password to an OAuth-only
 *                                             account (step-up; NOT recovery)
 *   DELETE /v1/identity/links/:id           — unlink a method (step-up +
 *                                             last-usable-method protection)
 *   GET    /v1/identity/links/organization  — B5B-F-302: the pending
 *                                             organization sign-in link
 *   POST   /v1/identity/links/organization  — B5B-F-302: the owner approves
 *                                             it (step-up; membership + link,
 *                                             never a managed conversion)
 *   GET    /v1/identity/links/organization-consents
 *                                           — PRO-A2-02: the owner's own
 *                                             Organization IdP-link consents
 *   POST   /v1/identity/links/organization-consents/:organizationId/withdraw
 *                                           — PRO-A2-02: the owner withdraws
 *                                             that Organization's consent
 *                                             (step-up; history kept)
 *   POST   /v1/auth/oauth/nonce             — PRO-034: the nonce a Google or
 *                                             Apple ceremony signs into its
 *                                             id_token, for ONE sign-in or link
 *                                             attempt (public, rate-limited;
 *                                             no account or tenant yet)
 *
 * Security model:
 *   - PERSONAL methods only (password / Google / Apple). Organization
 *     SAML/SCIM/IdP federation is Organization Administration and is never
 *     represented as a personal link.
 *   - Linking verifies the PROVIDER TOKEN server-side with the exact same
 *     verifiers the login flow uses (verifyGoogleIdToken /
 *     verifyAppleIdToken) — the client can never assert an identity.
 *   - ANTI-TAKEOVER: one provider identity belongs to exactly one account
 *     (DB unique on provider+subject). A conflict — the identity already
 *     linked elsewhere, or a LEGACY user row carrying that
 *     (provider, providerUserId) pair — returns 409
 *     identity_already_linked. Accounts are NEVER merged, and email
 *     equality is NEVER treated as ownership.
 *   - Every mutation requires the canonical account step-up
 *     (password / current MFA code / recent OAuth session).
 *   - LAST-METHOD PROTECTION: an unlink that would leave zero usable
 *     login methods (ACTIVE links + configured password) is rejected with
 *     the stable code last_login_method_protected.
 *   - Unlink REVOKES (status flip + revokedAtUtc); rows are never erased,
 *     so the account's identity history stays auditable.
 *   - All mutations emit identity.* audit events (surfaced on the
 *     Account & Security Activity timeline via the existing identity.
 *     prefix — no new read path).
 *
 * TENANT_SCOPE_EXCEPTION: account_tier_user_scoped
 * Every read/mutation here is bound to getAuthUserId(req) — account-tier
 * identity data with no workspace/tenant dimension; queries are keyed by
 * the caller's userId (and DB-unique provider subject), never by team.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import prismaPkg from "@prisma/client";

import { prisma } from "../db.js";
import { getAuthUserId } from "../auth.js";
import { AppError, ErrorCode } from "../errors.js";
import { requireAuth } from "../middleware/auth.js";
import {
  detachedLegacySubject,
  isDetachedLegacySubject,
  verifyGoogleIdToken,
  verifyAppleIdToken,
} from "../services/auth.service.js";
import {
  hashPassword,
  isPasswordPolicyCompliant,
} from "../services/email-password-auth.service.js";
import {
  verifyAccountStepUp,
  type AccountStepUpProof,
} from "../services/identity-security/account-step-up.service.js";
import { emitPlatformAudit } from "../services/audit/tenant-audit.service.js";
import {
  bindIdTokenToAttempt,
  issueSocialSignInNonce,
  SOCIAL_NONCE_TTL_SECONDS,
} from "../services/auth/social-sign-in-nonce.service.js";
import { trustedClientIpKey } from "../middleware/client-ip.js";
import { parseRegistrationChannel } from "../services/identity/registration-channel.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
import { cancelOutstandingStepUpChallenges } from "../services/identity-security/step-up.service.js";
import {
  approveOrganizationLink,
  clearOrganizationLinkCookie,
  listOrganizationLinkConsents,
  readOrganizationLinkCookie,
  withdrawOrganizationLinkConsent,
} from "../services/identity/organization-link-consent.service.js";

const LinkBody = z.object({
  idToken: z.string().min(16),
  stepUp: z
    .object({
      method: z.enum(["password", "mfa"]).optional(),
      currentPassword: z.string().optional(),
      code: z.string().optional(),
    })
    .optional(),
});

const PasswordBody = z.object({
  newPassword: z.string().min(1).max(200),
  stepUp: LinkBody.shape.stepUp,
});

const LinkIdParams = z.object({ id: z.string().uuid() });

/** A concurrent add-password already set one; the guarded write found none to fill. */
class PasswordAlreadySetError extends Error {}

async function requireStepUp(
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  action: "login_method_link" | "login_method_unlink" | "organization_link_withdraw" | "password_add",
  proof: AccountStepUpProof | undefined,
): Promise<boolean> {
  const verdict = await verifyAccountStepUp({
    req,
    reply,
    userId,
    action,
    proof,
  });
  if (!verdict.ok) {
    reply.code(verdict.denial.status).send(verdict.denial.body);
    return false;
  }
  return true;
}

// PHASE 11 §3 Batch B — account-tier login-method events (see the
// TENANT_SCOPE_EXCEPTION note above: no workspace/tenant dimension) →
// genuinely GLOBAL platform events, routed through `emitPlatformAudit`.
function auditIdentityEvent(
  req: FastifyRequest,
  userId: string,
  action: string,
  metadata: Record<string, unknown>,
): void {
  void emitPlatformAudit({
    action,
    outcome: "success",
    sourceApp: "API",
    actorUserId: userId,
    resourceType: "user",
    resourceId: userId,
    correlationId: req.id,
    metadata,
  }).catch(() => null);
}

/**
 * Anti-takeover conflict check: the verified (provider, subject) identity
 * must not belong to any OTHER account — neither via an ACTIVE link nor
 * via a legacy user row still carrying the pair.
 */
async function identityBelongsElsewhere(
  provider: prismaPkg.AuthProvider,
  subjectId: string,
  userId: string,
): Promise<boolean> {
  const link = await prisma.userIdentityLink.findFirst({
    where: { provider, providerSubjectId: subjectId, status: "ACTIVE" },
    select: { userId: true },
  });
  if (link && link.userId !== userId) return true;
  const legacy = await prisma.user.findUnique({
    where: {
      provider_providerUserId: { provider, providerUserId: subjectId },
    },
    select: { id: true },
  });
  if (legacy && legacy.id !== userId) return true;
  return false;
}

async function linkProviderIdentity(
  req: FastifyRequest,
  reply: FastifyReply,
  provider: prismaPkg.AuthProvider,
  verify: (idToken: string) => Promise<{
    provider: prismaPkg.AuthProvider;
    providerUserId: string;
    email?: string | null;
    emailVerified?: boolean;
    binding?: { nonce: string | null; iat: number; exp: number };
  }>,
) {
  const userId = getAuthUserId(req);
  if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
  const body = LinkBody.parse(req.body ?? {});

  if (!(await requireStepUp(req, reply, userId, "login_method_link", body.stepUp))) {
    return reply;
  }

  // Provider token verified server-side — the same trust anchor as login.
  let profile;
  try {
    profile = await verify(body.idToken);
  } catch {
    return reply.code(400).send({ error: { code: "invalid_id_token" } });
  }

  const conflict = () =>
    // No merge, no hint about the owning account.
    reply.code(409).send({
      error: {
        code: "identity_already_linked",
        message:
          "This identity is already connected to a different PROOVRA account.",
      },
    });

  if (await identityBelongsElsewhere(provider, profile.providerUserId, userId)) {
    return conflict();
  }

  // PRO-034 (AUTH-28) — a link answers one attempt this API started, once,
  // exactly as a sign-in does.
  const bound = profile.binding
    ? await bindIdTokenToAttempt(req, {
        provider: provider === prismaPkg.AuthProvider.GOOGLE ? "GOOGLE" : "APPLE",
        idToken: body.idToken,
        claims: profile.binding,
      })
    : ({ ok: false, reason: "nonce_required" } as const);
  if (!bound.ok) {
    return reply.code(400).send({ error: { code: "invalid_id_token", reason: bound.reason } });
  }

  const fields = {
    normalizedEmail: profile.email?.toLowerCase() ?? null,
    providerEmailVerified: profile.emailVerified === true,
  };
  /*
   * PRO-009 (AUTH-03) — THE LINK BELONGS TO THE ACCOUNT THAT LINKS IT.
   *
   * The row is unique per provider identity and outlives an unlink as a
   * REVOKED record. Re-linking used to flip that row back to ACTIVE without
   * touching its owner, so after A unlinked Google, B "linking" it re-activated
   * A's row and Google sign-in landed in A. The claim is now one guarded write:
   * the row is taken only while it is this caller's own or REVOKED, and it is
   * re-owned by the caller. An ACTIVE row of another account is never touched,
   * even when it went ACTIVE after the check above (it answers 409).
   */
  const now = new Date();
  const claimed = await prisma.userIdentityLink.updateMany({
    where: {
      provider,
      providerSubjectId: profile.providerUserId,
      OR: [{ userId }, { status: "REVOKED" }],
    },
    data: {
      userId,
      status: "ACTIVE",
      revokedAtUtc: null,
      linkedAtUtc: now,
      ...fields,
    },
  });
  if (claimed.count === 0) {
    try {
      await prisma.userIdentityLink.create({
        data: {
          userId,
          provider,
          providerSubjectId: profile.providerUserId,
          status: "ACTIVE",
          ...fields,
        },
      });
    } catch (err) {
      // The DB unique: another account holds this identity ACTIVE.
      if ((err as { code?: unknown })?.code === "P2002") return conflict();
      throw err;
    }
  }
  const link = await prisma.userIdentityLink.findFirst({
    where: { provider, providerSubjectId: profile.providerUserId, userId, status: "ACTIVE" },
    select: { id: true, provider: true, linkedAtUtc: true },
  });
  if (!link) return conflict();

  auditIdentityEvent(req, userId, "identity.login_method_linked", {
    provider,
    linkId: link.id,
  });

  return reply.code(200).send({ linked: true, link });
}

export async function identityLinksRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------
  // POST /v1/auth/oauth/nonce — PRO-034 (AUTH-28). Issued before the
  // provider prompt; the sign-in (/v1/auth/google|apple) or the link below
  // that presents the resulting id_token consumes it once. Public, so
  // rate-limited per trusted client address like the other public auth routes.
  // ---------------------------------------------------------------------
  app.post("/v1/auth/oauth/nonce", async (req: FastifyRequest, reply: FastifyReply) => {
    const rl = await enforceRateLimit({
      key: `auth:oauth-nonce:ip:${trustedClientIpKey(req).slice(0, 200)}`,
      bound: "global",
      max: 30,
      windowSec: 60,
    });
    if (!rl.allowed) {
      if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
      return reply
        .code(429)
        .header("Retry-After", String(Math.max(1, Math.ceil((rl.resetAtMs - Date.now()) / 1000))))
        .send({ error: { code: "RATE_LIMITED", message: "Too many requests. Try again shortly." } });
    }
    // OA-02 — `clientChannel` is optional attribution; a malformed value is
    // read as "unknown" and never refuses the request.
    const parsed = z
      .object({ provider: z.enum(["google", "apple"]), clientChannel: z.unknown().optional() })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: { code: "INVALID_REQUEST", message: "provider must be google or apple." } });
    }
    const issued = await issueSocialSignInNonce(
      req,
      reply,
      parsed.data.provider === "google" ? "GOOGLE" : "APPLE",
      undefined,
      undefined,
      parseRegistrationChannel(parsed.data.clientChannel),
    );
    return reply.code(200).send({ nonce: issued.nonce, expiresInSeconds: SOCIAL_NONCE_TTL_SECONDS });
  });

  // ---------------------------------------------------------------------
  // GET /v1/identity/links — the account's login methods.
  // ---------------------------------------------------------------------
  app.get(
    "/v1/identity/links",
    { preHandler: requireAuth },
    async (req: FastifyRequest) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      const me = await prisma.user.findUnique({
        where: { id: userId },
        select: { passwordHash: true, provider: true, providerUserId: true },
      });
      const links = await prisma.userIdentityLink.findMany({
        where: { userId, status: "ACTIVE" },
        select: {
          id: true,
          provider: true,
          normalizedEmail: true,
          linkedAtUtc: true,
          lastUsedAtUtc: true,
        },
        orderBy: { linkedAtUtc: "asc" },
      });
      // Legacy compatibility: an OAuth account created before the link
      // model whose link row is missing (backfill covers this, but fail
      // safe) is still surfaced read-only from the legacy pair.
      // A pair detached by an unlink is no longer a way in, and a pair whose
      // link row exists in any state is represented by that row.
      const legacyPairLinkRow =
        me && (me.provider === "GOOGLE" || me.provider === "APPLE")
          ? await prisma.userIdentityLink.findUnique({
              where: {
                user_identity_links_provider_subject_uniq: {
                  provider: me.provider,
                  providerSubjectId: me.providerUserId,
                },
              },
              select: { id: true },
            })
          : null;
      const hasLegacyOnly =
        (me?.provider === "GOOGLE" || me?.provider === "APPLE") &&
        !isDetachedLegacySubject(me.providerUserId) &&
        !legacyPairLinkRow;
      const passwordConfigured = Boolean(me?.passwordHash);
      const usableMethods =
        links.length + (passwordConfigured ? 1 : 0) + (hasLegacyOnly ? 1 : 0);
      return {
        passwordConfigured,
        links,
        legacyProvider: hasLegacyOnly ? me?.provider : null,
        usableMethods,
      };
    },
  );

  // ---------------------------------------------------------------------
  // POST /v1/identity/links/google | /apple — link (step-up enforced).
  // ---------------------------------------------------------------------
  app.post(
    "/v1/identity/links/google",
    { preHandler: requireAuth },
    async (req, reply) =>
      linkProviderIdentity(
        req,
        reply,
        prismaPkg.AuthProvider.GOOGLE,
        verifyGoogleIdToken,
      ),
  );
  app.post(
    "/v1/identity/links/apple",
    { preHandler: requireAuth },
    async (req, reply) =>
      linkProviderIdentity(
        req,
        reply,
        prismaPkg.AuthProvider.APPLE,
        verifyAppleIdToken,
      ),
  );

  // ---------------------------------------------------------------------
  // B5B-F-302 — the OWNER links their own account to an Organization.
  //
  // An enterprise sign-in whose verified address belongs to this pre-existing
  // self-serve account was refused (SSO_ACCOUNT_LINK_REQUIRES_CONSENT) and left
  // a signed, httpOnly pending-link ticket. Signed in to their own account,
  // the owner reviews it (GET) and approves it (POST, account step-up). The
  // approval links the IdP subject to this account and grants an ordinary
  // membership; it NEVER converts the account to a managed identity, so the
  // Personal Space and personal data export stay the owner's. The link is the
  // Organization's federation record (ExternalIdentityMapping), not a personal
  // login-method row: the owner consents to it here, the Organization's
  // directory may later end it.
  // ---------------------------------------------------------------------
  app.get(
    "/v1/identity/links/organization",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      const pending = readOrganizationLinkCookie(req);
      if (!pending || pending.userId !== userId) {
        // A ticket for another account says nothing about it.
        return reply.code(200).send({ pending: null });
      }
      // The display facts were captured by the IdP flow and signed into the
      // ticket: this read touches no Organization row on a cookie's say-so.
      return reply.code(200).send({
        pending: {
          organizationId: pending.organizationId,
          organizationName: pending.organizationName ?? null,
          protocol: pending.protocol,
          email: pending.email,
          // What approval does and does not do, stated by the server.
          grantsMembership: true,
          convertsToManagedIdentity: false,
          // The account stays STANDARD, but an Organization policy that
          // withholds a Personal Space from its members applies while the
          // membership is active (and ends with it) — said before approval.
          organizationRestrictsPersonalSpace: pending.organizationRestrictsPersonalSpace === true,
        },
      });
    },
  );

  app.post(
    "/v1/identity/links/organization",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      const body = z.object({ stepUp: LinkBody.shape.stepUp }).parse(req.body ?? {});
      const pending = readOrganizationLinkCookie(req);
      if (!pending) {
        return reply.code(404).send({
          error: {
            code: "organization_link_not_found",
            message: "There is no pending organization link. Sign in with your organization again.",
          },
        });
      }
      if (pending.userId !== userId) {
        return reply.code(403).send({
          error: {
            code: "organization_link_account_mismatch",
            message: "This organization sign-in belongs to a different PROOVRA account.",
          },
        });
      }
      if (!(await requireStepUp(req, reply, userId, "login_method_link", body.stepUp))) {
        return reply;
      }
      const outcome = await approveOrganizationLink({ userId, pending });
      if (outcome.kind !== "ok") {
        const status =
          outcome.kind === "identity_linked_elsewhere" ||
          outcome.kind === "seat_limit_reached" ||
          outcome.kind === "membership_inactive"
            ? 409
            : outcome.kind === "seat_contention"
              ? 503
              : outcome.kind === "connection_unavailable"
                ? 410
                : 403;
        return reply.code(status).send({ error: { code: `organization_link_${outcome.kind}` } });
      }
      clearOrganizationLinkCookie(req, reply);
      auditIdentityEvent(req, userId, "identity.organization_link_approved", {
        organizationId: outcome.organizationId,
        workspaceId: outcome.teamId,
        protocol: pending.protocol,
        connectionId: pending.connectionId,
        alreadyLinked: outcome.alreadyLinked,
      });
      return reply.code(200).send({
        linked: true,
        organizationId: outcome.organizationId,
        workspaceId: outcome.teamId,
        managedIdentity: false,
      });
    },
  );

  // ---------------------------------------------------------------------
  // PRO-A2-02 (owner decision A) — the self-serve owner's consents.
  //
  // Bound to the signed-in caller only: no parameter names another person, so
  // an Organization administrator can neither list nor withdraw a member's
  // consent here (they are refused with 404 — they hold no consent of their
  // own to that Organization). Withdrawal requires the canonical account
  // step-up, ends the live consent rows (history kept), and from then on the
  // Organization's IdP cannot sign in as, step up for, or reach this account
  // through that link until the owner approves again. Nothing is unlinked,
  // the membership is untouched and no session is ended (DEC-08).
  // ---------------------------------------------------------------------
  app.get(
    "/v1/identity/links/organization-consents",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      return reply.code(200).send({ consents: await listOrganizationLinkConsents(userId) });
    },
  );

  app.post(
    "/v1/identity/links/organization-consents/:organizationId/withdraw",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      const { organizationId } = z
        .object({ organizationId: z.string().uuid() })
        .parse(req.params ?? {});
      const body = z.object({ stepUp: LinkBody.shape.stepUp }).parse(req.body ?? {});
      if (!(await requireStepUp(req, reply, userId, "organization_link_withdraw", body.stepUp))) {
        return reply;
      }
      const { withdrawn } = await withdrawOrganizationLinkConsent({ userId, organizationId });
      if (withdrawn === 0) {
        return reply.code(404).send({
          error: {
            code: "organization_link_consent_not_found",
            message: "You have no active organization sign-in link to withdraw for this organization.",
          },
        });
      }
      auditIdentityEvent(req, userId, "identity.organization_link_consent_withdrawn", {
        organizationId,
        withdrawn,
      });
      return reply.code(200).send({ withdrawn: true, organizationId, count: withdrawn });
    },
  );

  // ---------------------------------------------------------------------
  // POST /v1/identity/password — add a password to an OAuth-only account.
  // NOT password recovery (the account must be signed in + step-up); NOT
  // password change (that stays on /v1/identity-security/password with
  // its current-password gate).
  // ---------------------------------------------------------------------
  app.post(
    "/v1/identity/password",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      const body = PasswordBody.parse(req.body ?? {});

      if (!(await requireStepUp(req, reply, userId, "password_add", body.stepUp))) {
        return reply;
      }

      const me = await prisma.user.findUnique({
        where: { id: userId },
        select: { passwordHash: true, provider: true, providerUserId: true, email: true },
      });
      if (me?.passwordHash) {
        return reply.code(409).send({
          error: {
            code: "password_already_set",
            message:
              "A password already exists. Use Change password instead.",
          },
        });
      }
      if (!isPasswordPolicyCompliant(body.newPassword)) {
        return reply.code(400).send({
          error: {
            code: "weak_new_password",
            message:
              "Use at least 12 characters with upper- and lower-case letters and a number.",
          },
        });
      }
      /*
       * PRO-010 (AUTH-04) — A PASSWORD ADDED HERE MUST SIGN IN.
       *
       * Email sign-in resolves the account by its (EMAIL, address) pair. An
       * account Google or Apple created carries that provider's pair instead,
       * so the hash was stored on a row email sign-in can never reach (401).
       * Adding the password now makes the account an email account: the pair
       * becomes (EMAIL, address), and the provider identity that created it is
       * kept as an ACTIVE login-method link, so that provider still signs in
       * here (and an unlink of it now actually ends that). This is the same
       * conversion a password reset already performs. Refused when the account
       * has no address to sign in with, or another account already owns the
       * address as an email account — never a silent second owner.
       */
      const legacyOAuth =
        me && (me.provider === "GOOGLE" || me.provider === "APPLE")
          ? { provider: me.provider, subject: me.providerUserId }
          : null;
      const address = me?.email ? me.email.trim().toLowerCase() : null;
      if (legacyOAuth && !address) {
        return reply.code(409).send({
          error: {
            code: "password_requires_email",
            message: "This account has no email address to sign in with a password.",
          },
        });
      }
      if (legacyOAuth && address) {
        const holder = await prisma.user.findFirst({
          where: { provider: "EMAIL", providerUserId: address, id: { not: userId } },
          select: { id: true },
        });
        if (holder) {
          return reply.code(409).send({
            error: {
              code: "email_account_exists",
              message:
                "Another PROOVRA account already signs in with this email address.",
            },
          });
        }
      }
      // F-21 — derived off the event loop, before the transaction opens.
      const newPasswordHash = await hashPassword(body.newPassword);
      try {
        await prisma.$transaction(async (tx) => {
          if (legacyOAuth && address && !isDetachedLegacySubject(legacyOAuth.subject)) {
            await tx.userIdentityLink.upsert({
              where: {
                user_identity_links_provider_subject_uniq: {
                  provider: legacyOAuth.provider,
                  providerSubjectId: legacyOAuth.subject,
                },
              },
              // An existing row of this account keeps its status: an unlinked
              // identity stays unlinked.
              update: {},
              create: {
                userId,
                provider: legacyOAuth.provider,
                providerSubjectId: legacyOAuth.subject,
                normalizedEmail: address,
                providerEmailVerified: true,
                status: "ACTIVE",
              },
            });
          }
          const written = await tx.user.updateMany({
            where: { id: userId, passwordHash: null },
            data: {
              passwordHash: newPasswordHash,
              ...(legacyOAuth && address
                ? { provider: "EMAIL", providerUserId: address }
                : {}),
            },
          });
          if (written.count === 0) throw new PasswordAlreadySetError();
        });
      } catch (err) {
        if (err instanceof PasswordAlreadySetError) {
          return reply.code(409).send({
            error: {
              code: "password_already_set",
              message: "A password already exists. Use Change password instead.",
            },
          });
        }
        if ((err as { code?: unknown })?.code === "P2002") {
          return reply.code(409).send({
            error: {
              code: "email_account_exists",
              message:
                "Another PROOVRA account already signs in with this email address.",
            },
          });
        }
        throw err;
      }
      // Closure reconciliation (N-6) — a new password is a security change
      // like a changed one: no approval granted before it is spent after it.
      await cancelOutstandingStepUpChallenges(userId);
      auditIdentityEvent(req, userId, "identity.password_added", {});
      return reply.code(200).send({ passwordConfigured: true });
    },
  );

  // ---------------------------------------------------------------------
  // DELETE /v1/identity/links/:id — unlink (step-up + last-method guard).
  // ---------------------------------------------------------------------
  app.delete<{ Params: { id: string } }>(
    "/v1/identity/links/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      if (!userId) throw new AppError(ErrorCode.UNAUTHORIZED, "Sign in.");
      const params = LinkIdParams.parse(req.params);
      const body = (req.body ?? {}) as { stepUp?: AccountStepUpProof };

      if (
        !(await requireStepUp(req, reply, userId, "login_method_unlink", body.stepUp))
      ) {
        return reply;
      }

      // Own links only — a link id belonging to another user is a 404,
      // never an authorization oracle.
      const target = await prisma.userIdentityLink.findFirst({
        where: { id: params.id, userId, status: "ACTIVE" },
        select: { id: true, provider: true, providerSubjectId: true },
      });
      if (!target) {
        return reply.code(404).send({ error: { code: "link_not_found" } });
      }

      // LAST-METHOD PROTECTION: after this unlink at least one usable
      // method (another ACTIVE link or a configured password) must remain.
      const [activeLinks, me] = await Promise.all([
        prisma.userIdentityLink.count({ where: { userId, status: "ACTIVE" } }),
        prisma.user.findUnique({
          where: { id: userId },
          select: { passwordHash: true },
        }),
      ]);
      const usableAfter = activeLinks - 1 + (me?.passwordHash ? 1 : 0);
      if (usableAfter < 1) {
        return reply.code(409).send({
          error: {
            code: "last_login_method_protected",
            message:
              "This is your only way to sign in. Add a password or connect another login method first.",
          },
        });
      }

      /*
       * PRO-010 (AUTH-04) — AN UNLINK ENDS THE IDENTITY'S WAY IN.
       *
       * Sign-in resolves an account by its own (provider, subject) pair before
       * it looks at links, so revoking the link of an account that provider
       * CREATED changed nothing: the next sign-in found the row by its pair and
       * re-activated the link. The pair is now detached in the same transaction
       * (`detachedLegacySubject`): it can never equal a provider subject again,
       * so the identity resolves to this account only if it is linked again.
       */
      const revokedAt = new Date();
      const outcome = await prisma.$transaction(async (tx) => {
        // PRO-A1-14 — the last-method rule is re-decided INSIDE the write,
        // under a per-account advisory lock: two concurrent unlinks serialise,
        // and the second sees the first's revocation.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`identity-link-unlink:${userId}`}))`;
        const [lockedLinks, lockedMe] = await Promise.all([
          tx.userIdentityLink.count({ where: { userId, status: "ACTIVE" } }),
          tx.user.findUnique({ where: { id: userId }, select: { passwordHash: true } }),
        ]);
        const stillActive = await tx.userIdentityLink.count({ where: { id: target.id, status: "ACTIVE" } });
        if (stillActive === 0) return "gone" as const;
        if (lockedLinks - 1 + (lockedMe?.passwordHash ? 1 : 0) < 1) return "last" as const;
        await tx.userIdentityLink.update({
          where: { id: target.id },
          data: { status: "REVOKED", revokedAtUtc: revokedAt },
        });
        await tx.user.updateMany({
          where: {
            id: userId,
            provider: target.provider,
            providerUserId: target.providerSubjectId,
          },
          data: { providerUserId: detachedLegacySubject(target.id) },
        });
        return "ok" as const;
      });
      if (outcome === "gone") {
        return reply.code(404).send({ error: { code: "link_not_found" } });
      }
      if (outcome === "last") {
        return reply.code(409).send({
          error: {
            code: "last_login_method_protected",
            message:
              "This is your only way to sign in. Add a password or connect another login method first.",
          },
        });
      }
      auditIdentityEvent(req, userId, "identity.login_method_unlinked", {
        provider: target.provider,
        linkId: target.id,
      });
      return reply.code(200).send({ unlinked: true });
    },
  );
}
