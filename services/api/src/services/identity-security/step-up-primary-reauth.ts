/**
 * 2026-12-01 — PRIMARY REAUTHENTICATION as a step-up answer (Team policy
 * managers without an enrolled second factor).
 *
 * Owner decision (authoritative): an authorized Team policy manager can save
 * Review settings after FRESH, SERVER-VERIFIED reauthentication; lacking an
 * enrolled factor must not by itself block ordinary Team policy management.
 *
 * This module holds the ONE eligibility rule and the proof verifiers. The
 * proof container is the existing `StepUpChallenge` row (user, workspace,
 * Organization, session, purpose, resource, expiry, single use); only the
 * answer differs (`method = "PRIMARY_REAUTH"`). See step-up.service.ts for
 * the start / check / consume branches.
 *
 * Eligibility (evaluated at START and again when the approval is SPENT):
 *   1. the (purpose, resource kind) PAIR is on the explicit allow-list:
 *      GOVERNANCE_POLICY_UPDATE on `workspace_reviewer_ops_policy` (saving
 *      Review settings) only — never the workspace governance policy page
 *      (`workspace_governance_policy`, review finding M-1), never a review
 *      action, never an external-review grant;
 *   2. the workspace is not a CUSTOMER (Enterprise) Organization — Enterprise
 *      keeps its factor step-up, assurance level and IdP rules unchanged;
 *   3. no MFA policy covers the workspace (defence in depth: outside a
 *      CUSTOMER Organization the level is always OFF today);
 *   4. the person holds NO factor this purpose accepts under the current
 *      policy — someone who holds one must use it, so a stolen password never
 *      out-ranks an enrolled factor;
 *   5. the request's own session has an inventory row that is live, not
 *      quarantined, and whose adaptive decision is ALLOW — any elevated risk
 *      keeps the factor requirement.
 *
 * Not proof (never accepted): a refreshed access token, `/v1/auth/me`, a client
 * timestamp, an adopted legacy session's issue time, the sign-in enrolment
 * token. The permission check (`governance.policy.manage`) always runs first
 * at the route; this never replaces it.
 */

import type { PrismaClient } from "@prisma/client";
import {
  PRIMARY_REAUTH_RECENT_SIGN_IN_SECONDS,
  REVIEW_GATE_TABLE,
  REVIEW_STEP_UP_FLAG_KEYS,
  REVIEW_STEP_UP_FLAG_PERMISSION,
  evaluateAdaptiveAuth,
  isPrimaryReauthPurpose,
  roleHasPermission,
  stepUpFactorKindsAllowed,
  type PolicyViewerVerification,
  type PrimaryReauthProof,
  type ReviewStepUpFlagKey,
  type StepUpFactorKind,
  type StepUpPurpose,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { assertLimiterAvailable } from "../../http/limiter-unavailable.js";
import { verifyPassword } from "../email-password-auth.service.js";
import { organizationIdForPolicy } from "../identity/org-security-policy.service.js";
import { enforceRateLimit } from "../rate-limit.js";
import { getMfaPolicy } from "./mfa-policy.service.js";
import { ADOPTED_LEGACY_AUTH_METHOD } from "./session-adoption.service.js";
import {
  resolveAvailableStepUpKinds,
  resolveStepUpOrganizationPolicy,
} from "./step-up.service.js";

export type PrimaryReauthIneligibleReason =
  | "purpose_not_allowed"
  | "enterprise_organization"
  | "mfa_policy"
  | "factor_held"
  | "no_session"
  | "elevated_session_risk";

export type PrimaryReauthEligibility =
  | { eligible: true; acceptedFactors: ReadonlyArray<StepUpFactorKind> }
  | {
      eligible: false;
      reason: PrimaryReauthIneligibleReason;
      acceptedFactors: ReadonlyArray<StepUpFactorKind>;
      /** The factor kinds the person holds that this purpose accepts. */
      heldFactors: ReadonlyArray<StepUpFactorKind>;
    };

/**
 * Review finding M-1 — the allow-list is on (purpose, resource kind), not on
 * the purpose alone: GOVERNANCE_POLICY_UPDATE is also the purpose of
 * `PUT /v1/governance/policy` (resource kind `workspace_governance_policy`),
 * which keeps requiring a second factor exactly as before. Enforced at start
 * (the client-supplied resource kind), at check (the row's) and at spend (the
 * row's AND the route's).
 */
export const PRIMARY_REAUTH_SCOPES: Readonly<Record<string, ReadonlyArray<string>>> = Object.freeze({
  GOVERNANCE_POLICY_UPDATE: Object.freeze(["workspace_reviewer_ops_policy"]),
});

export function isPrimaryReauthScope(
  purpose: string | null | undefined,
  resourceKind: string | null | undefined,
): boolean {
  if (typeof purpose !== "string" || !isPrimaryReauthPurpose(purpose)) return false;
  if (typeof resourceKind !== "string") return false;
  const kinds = Object.prototype.hasOwnProperty.call(PRIMARY_REAUTH_SCOPES, purpose)
    ? PRIMARY_REAUTH_SCOPES[purpose]
    : undefined;
  return kinds !== undefined && kinds.includes(resourceKind);
}

/** Sign-in ceremonies whose server-recorded time can answer a primary reauth. */
const PRIMARY_SIGN_IN_METHODS = new Set(["PASSWORD", "MAGIC_LINK", "SOCIAL_OAUTH", "SAML", "OIDC", "SSO"]);

export async function evaluatePrimaryReauthEligibility(
  input: {
    teamId: string;
    userId: string;
    purpose: StepUpPurpose | string;
    /** The resource kind the proof is for (M-1): the pair must be allowed. */
    resourceKind: string | null | undefined;
    sessionIdHash: string | null | undefined;
  },
  client: PrismaClient = defaultPrisma,
): Promise<PrimaryReauthEligibility> {
  const purpose = input.purpose as StepUpPurpose;
  const policy = await resolveStepUpOrganizationPolicy(input.teamId, client);
  const acceptedFactors = stepUpFactorKindsAllowed(purpose, policy);
  const held = await resolveAvailableStepUpKinds(
    { userId: input.userId, teamId: input.teamId, allowedKinds: acceptedFactors },
    client,
  );
  const refuse = (reason: PrimaryReauthIneligibleReason): PrimaryReauthEligibility => ({
    eligible: false,
    reason,
    acceptedFactors,
    heldFactors: held.kinds,
  });

  if (!isPrimaryReauthScope(purpose, input.resourceKind)) return refuse("purpose_not_allowed");
  // Enterprise: a CUSTOMER Organization keeps factor step-up whatever it holds.
  if ((await organizationIdForPolicy(input.teamId, client)) !== null) {
    return refuse("enterprise_organization");
  }
  const mfa = await getMfaPolicy(input.teamId, client);
  if (mfa.level !== "OFF" || mfa.mfaRequiredFlag) return refuse("mfa_policy");
  if (held.kinds.length > 0) return refuse("factor_held");

  const sessionIdHash = input.sessionIdHash ?? null;
  if (!sessionIdHash) return refuse("no_session");
  const session = await client.authenticatedSession.findFirst({
    where: { userId: input.userId, sessionIdHash, revokedAtUtc: null },
    select: { riskScore: true, quarantinedAtUtc: true, quarantineReleaseAtUtc: true, expiresAtUtc: true },
  });
  if (!session || session.expiresAtUtc.getTime() <= Date.now()) return refuse("no_session");
  const quarantined =
    session.quarantinedAtUtc != null &&
    (session.quarantineReleaseAtUtc == null || session.quarantineReleaseAtUtc.getTime() > Date.now());
  if (quarantined) return refuse("elevated_session_risk");
  // The session's adaptive decision on risk alone (the reauthentication itself
  // answers the session's age). MEDIUM / HIGH / CRITICAL are not ALLOW.
  const decision = evaluateAdaptiveAuth({
    riskScore: session.riskScore ?? 0,
    trustedDevice: false,
    highPrivilegeAction: false,
    workspaceRequiresStepUp: false,
  });
  if (decision.decision !== "ALLOW") return refuse("elevated_session_risk");
  return { eligible: true, acceptedFactors };
}

/**
 * True when THIS session was minted by a primary sign-in ceremony within the
 * last five minutes (server-recorded `issuedAtUtc`; adopted legacy rows and
 * rows of unknown provenance never count). A token refresh writes no row.
 */
export async function sessionHasRecentPrimarySignIn(
  input: { userId: string; sessionIdHash: string | null | undefined },
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  if (!input.sessionIdHash) return false;
  const row = await client.authenticatedSession.findFirst({
    where: {
      userId: input.userId,
      sessionIdHash: input.sessionIdHash,
      revokedAtUtc: null,
      authMethod: { not: ADOPTED_LEGACY_AUTH_METHOD },
    },
    select: { issuedAtUtc: true, authMethod: true },
  });
  if (!row || !row.authMethod || !PRIMARY_SIGN_IN_METHODS.has(row.authMethod)) return false;
  const age = Date.now() - row.issuedAtUtc.getTime();
  return age >= 0 && age <= PRIMARY_REAUTH_RECENT_SIGN_IN_SECONDS * 1000;
}

/** The proofs this account can give: its password (if it has one), or a fresh sign-in. */
export async function primaryReauthProofsFor(
  userId: string,
  client: PrismaClient = defaultPrisma,
): Promise<PrimaryReauthProof[]> {
  const user = await client.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  return user?.passwordHash ? ["password", "sign_in_again"] : ["sign_in_again"];
}

/**
 * The account's current password, through the SAME per-user limiter as the
 * account step-up (`account-stepup:<userId>`, 5 / 60 s, cross-instance, a store
 * outage is a 503 — never an unmetered fallback) and the existing verifier.
 */
export async function verifyPrimaryReauthPassword(
  input: { userId: string; password: string },
  client: PrismaClient = defaultPrisma,
): Promise<"ok" | "wrong" | "rate_limited"> {
  const verdict = await enforceRateLimit({
    key: `account-stepup:${input.userId}`,
    max: 5,
    windowSec: 60,
    bound: "global",
  });
  assertLimiterAvailable(verdict);
  if (!verdict.allowed) return "rate_limited";
  const user = await client.user.findUnique({ where: { id: input.userId }, select: { passwordHash: true } });
  if (!user?.passwordHash || input.password.length === 0) return "wrong";
  return (await verifyPassword(input.password, user.passwordHash)) ? "ok" : "wrong";
}

// -----------------------------------------------------------------------------
// Projections for GET /v1/reviewer-ops/sla-policy
// -----------------------------------------------------------------------------

export type PolicyViewerProjection = {
  canManage: boolean;
  /** Why the viewer cannot manage (only when canManage is false). */
  reason: string | null;
  verification: PolicyViewerVerification;
  /** Exactly the factor kinds this save accepts (policy-narrowed). */
  acceptedFactors: StepUpFactorKind[];
  /** For `reauth`: how this account can confirm it's them. */
  reauthMethods: PrimaryReauthProof[];
  /** For `enroll_required`: why a factor is needed here. */
  enrollReason: string | null;
};

export async function projectPolicyViewer(
  input: {
    teamId: string;
    userId: string;
    sessionIdHash: string | null | undefined;
    canManage: boolean;
    purpose: StepUpPurpose;
    resourceKind: string;
  },
  client: PrismaClient = defaultPrisma,
): Promise<PolicyViewerProjection> {
  const eligibility = await evaluatePrimaryReauthEligibility(input, client);
  const acceptedFactors = [...eligibility.acceptedFactors];
  if (!input.canManage) {
    return {
      canManage: false,
      reason: "governance_policy_manage_required",
      verification: "refused",
      acceptedFactors,
      reauthMethods: [],
      enrollReason: null,
    };
  }
  if (eligibility.eligible) {
    return {
      canManage: true,
      reason: null,
      verification: "reauth",
      acceptedFactors,
      reauthMethods: await primaryReauthProofsFor(input.userId, client),
      enrollReason: null,
    };
  }
  if (eligibility.heldFactors.length > 0) {
    return { canManage: true, reason: null, verification: "factor", acceptedFactors, reauthMethods: [], enrollReason: null };
  }
  return {
    canManage: true,
    reason: null,
    verification: "enroll_required",
    acceptedFactors,
    reauthMethods: [],
    enrollReason: primaryReauthRefusalReason(eligibility.reason),
  };
}

/** The StepUpRefusalReason a refusal of primary reauth is reported with. */
export function primaryReauthRefusalReason(reason: PrimaryReauthIneligibleReason): string | null {
  if (reason === "elevated_session_risk") return "elevated_session_risk";
  if (reason === "no_session") return "legacy_session";
  return null;
}

export type ReviewStepUpReadiness = Record<
  ReviewStepUpFlagKey,
  { affectedMembers: number; withoutAcceptedFactor: number; acceptedFactors: StepUpFactorKind[] }
>;

const READINESS_MEMBER_CAP = 2000;

/**
 * For each Review step-up checkbox: how many ACTIVE members hold the
 * permission the governed actions need (by role) and how many of them hold no
 * factor the action's purpose accepts. Primary reauthentication never answers
 * a review action, so those members cannot perform the action while the
 * checkbox is on. Counts only — no names.
 */
export async function computeReviewStepUpReadiness(
  teamId: string,
  client: PrismaClient = defaultPrisma,
): Promise<ReviewStepUpReadiness> {
  const members = await client.teamMember.findMany({
    where: { teamId, status: "ACTIVE" },
    select: { userId: true, role: true },
    take: READINESS_MEMBER_CAP,
  });
  const policy = await resolveStepUpOrganizationPolicy(teamId, client);
  const userIds = members.map((m) => m.userId);
  const held = userIds.length
    ? await client.mfaFactor.findMany({
        where: {
          userId: { in: userIds },
          status: "ACTIVE",
          revokedAt: null,
          verifiedAtUtc: { not: null },
        },
        select: { userId: true, kind: true },
      })
    : [];
  const kindsByUser = new Map<string, Set<string>>();
  for (const f of held) {
    const set = kindsByUser.get(f.userId) ?? new Set<string>();
    set.add(String(f.kind));
    kindsByUser.set(f.userId, set);
  }
  const out = {} as ReviewStepUpReadiness;
  for (const flag of REVIEW_STEP_UP_FLAG_KEYS) {
    const purpose = (Object.values(REVIEW_GATE_TABLE).find((row) => row.flag === flag) ?? REVIEW_GATE_TABLE.approve)
      .purpose;
    const accepted = [...stepUpFactorKindsAllowed(purpose, policy)];
    const permission = REVIEW_STEP_UP_FLAG_PERMISSION[flag];
    let affected = 0;
    let without = 0;
    for (const m of members) {
      if (!roleHasPermission(m.role as never, permission as never)) continue;
      affected += 1;
      const kinds = kindsByUser.get(m.userId);
      // Review purposes accept code factors only (TOTP / SMS / WhatsApp); a
      // passkey or IdP kind counts only where the purpose's policy names it.
      const ok = accepted.some((k) => kinds?.has(k));
      if (!ok) without += 1;
    }
    out[flag] = { affectedMembers: affected, withoutAcceptedFactor: without, acceptedFactors: accepted };
  }
  return out;
}
