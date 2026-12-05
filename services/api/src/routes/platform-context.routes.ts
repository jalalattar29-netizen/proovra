/**
 * Phase 32.8 Foundation — Canonical platform-context route.
 *
 * GET /v1/platform/context
 *
 * Single read endpoint returning the canonical PlatformContextEnvelope
 * consumed by the web shell (header, sidebar, workspace switcher, and
 * every operator page). Strictly side-effect free.
 *
 * Hard rules — enforced by source-contract tests:
 *
 *   1. NO mutation. The route is GET only.
 *   2. NO audit emission. The platform-context service is a pure read.
 *   3. NO signed URLs. NO queue enqueue. NO custody events.
 *   4. Returns 401 if unauthenticated; 200 + envelope otherwise.
 *   5. The envelope shape is frozen by AUTHORITY_SCHEMA_VERSION and
 *      bumping it requires bumping that constant.
 */

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { platformSessionVerifiedMfa } from "../middleware/require-platform-admin.js";
import { getAuthUserId } from "../auth.js";
import { isDomainError } from "../errors.js";
import { buildPlatformContext } from "../services/platform-context/platform-context.service.js";
import { readWorkspaceHeader } from "../services/access/request-workspace.js";
import { getTenantRuntimeProjection } from "../runtime/runtime-readiness.js";
// P0 remediation (2026-07-21) — tenant-scoped context-switch audit events.
// NOTE: the GET route remains strictly read-only/no-audit; only the
// switch MUTATION below emits.
import { safeEmitSecurityEvent } from "../services/security/security-event.service.js";
// PHASE 10 §10.2/§10.7 — canonical org security-policy gates + auth provenance.
import {
  evaluateOrgLoginMethod,
  evaluateSessionAgainstPolicy,
} from "../services/identity/org-security-policy.service.js";
import {
  establishOrganizationSessionContext,
  releaseOrganizationSessionContext,
} from "../services/identity/concurrent-session.service.js";
import { provenanceToPolicyAuthMethod } from "../services/jwt.js";
// PHASE 10 §13.2 STEP 6 (2026-07-23) — managed-identity no-personal guard.
import { assertPersonalSpaceAllowed } from "../services/identity/identity-mode.service.js";

const SwitchWorkspaceBody = z.object({
  /**
   * `null` switches the user back to their PERSONAL workspace (clears
   * users.current_workspace_id). A UUID string switches to a team
   * workspace the user is an ACTIVE member of.
   */
  workspaceId: z.string().uuid().nullable(),
});

/**
 * Phase B0 — Read the `x-platform-context-version` request header.
 * Returns `3` when the client opts into the canonical post-B0
 * envelope (legacy `workspace` field deprecated); otherwise `2`
 * (the pre-B0 shape, unchanged). Unknown / malformed values fall
 * back to `2` for safety.
 */
function readRequestedSchemaVersion(req: {
  headers: Record<string, string | string[] | undefined>;
}): 2 | 3 {
  const raw = req.headers["x-platform-context-version"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "3") return 3;
  return 2;
}

/** PRO-T1-16 — a header value that can be a workspace id at all. */
const NAMED_WORKSPACE_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function platformContextRoutes(app: FastifyInstance) {
  app.get(
    "/v1/platform/context",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const userId = getAuthUserId(req);
      const jwtRole =
        typeof req.user?.role === "string" ? (req.user.role as string) : null;

      // PRO-T1-16 — the workspace THIS client names (validated by the builder;
      // the switch route below never passes it: a switch answers its target).
      const named = readWorkspaceHeader(req);
      const result = await buildPlatformContext({
        userId,
        requestId: req.id,
        jwtRole,
        session: {
          mfaAtSec: typeof req.user?.mfaAt === "number" ? req.user.mfaAt : null,
          sessionIdHash: req.user?.sessionIdHash ?? null,
        },
        requestedSchemaVersion: readRequestedSchemaVersion(req),
        // OA-25 — the admin gate's own second-factor predicate, for the label only.
        adminSessionSecondFactorVerified: platformSessionVerifiedMfa(req),
        requestedWorkspaceId: named && NAMED_WORKSPACE_SHAPE.test(named) ? named : null,
      });

      if (!result.ok) {
        return reply.code(404).send({
          message: "User not found",
          code: "user_not_found",
          requestId: req.id,
        });
      }

      return reply.code(200).send(result.envelope);
    },
  );


  /**
   * GET /v1/runtime/status — THE TENANT-SAFE PROJECTION.
   *
   * =========================================================================
   * WHY THIS EXISTS AND WHY IT IS SO SMALL
   * =========================================================================
   * The application shell colours an operational severity pill, and it used to
   * do that by reading `/admin/runtime/readiness` — the full platform
   * aggregator, authorised by tenant membership plus `audit.read`. That is
   * ADM-P1-003: fourteen subsystems with reason codes and remediation detail,
   * the migration inventory beside it, readable by a free personal-plan owner.
   *
   * OWN-1 makes the full payload platform-admin only. The pill still needs to
   * know whether the platform is serving, so this answers that question — in
   * terms of what the caller can DO — and refuses to answer any other:
   *
   *     {
   *       "status": "HEALTHY" | "DEGRADED" | "UNAVAILABLE",   // legacy rollup
   *       "capabilities": {
   *         "uploads" | "artifactGeneration" | "downloads" | "search"
   *           | "reviewAutomation":
   *           "HEALTHY" | "DEGRADED" | "UNAVAILABLE" | "UNKNOWN"
   *       },
   *       "checkedAt": ISO-8601
   *     }
   *
   * `status` is now the rollup of the CAPABILITIES, not of the platform
   * report, so observability, configuration posture and operator plumbing can
   * no longer turn it DEGRADED (see `TENANT_CAPABILITY_DEPENDENCIES`).
   *
   * It deliberately does NOT carry — and no future edit should add — migration
   * names or counts, unapplied migrations, missing tables/columns/enums/
   * indexes, worker identities or heartbeats, global queue depths,
   * platform-wide incidents, storage configuration, Object Lock state,
   * secret or configuration names, remediation instructions, or any part of
   * the internal service topology. A caller who needs those is a platform
   * administrator and has `/v1/admin/runtime/*`.
   *
   * CRITICAL COLLAPSES TO DEGRADED on purpose. A tenant cannot act on platform
   * criticality, and the distinction is the kind of operational detail this
   * projection exists to withhold. The shell's CRITICAL pill still comes from
   * the tenant's OWN incidents, which are genuinely theirs.
   *
   * A probe that throws answers UNAVAILABLE rather than 500, because "we could
   * not measure" is a state the pill must be able to show — and an error body
   * is one more place platform detail could leak.
   *
   * Authenticated, and nothing more: the answer is identical for every caller,
   * so there is nothing for a membership check to protect and no `teamId` to
   * accept. A caller-supplied workspace next to an authorization decision is
   * the shape this whole finding is about.
   */
  app.get(
    "/v1/runtime/status",
    { preHandler: requireAuth },
    async (_req: FastifyRequest, reply) => {
      // Capabilities, not subsystems: what the caller can DO (upload,
      // generate, download, search), each derived from the checks that
      // decide it. Caller-independent and cached (see
      // `getTenantRuntimeProjection`); never throws — an unmeasured platform
      // answers UNKNOWN capabilities, never HEALTHY.
      const { status, capabilities, checkedAt } = await getTenantRuntimeProjection();
      return reply.code(200).send({ status, capabilities, checkedAt });
    },
  );

  /**
   * Atomic workspace-switch endpoint. Verifies the user is a member
   * of the target team (or returns 403), persists currentWorkspaceId,
   * then returns the freshly-built PlatformContextEnvelope. The
   * frontend state machine consumes the response in one render —
   * never mixes old/new authority states.
   */
  app.post(
    "/v1/platform/context/switch-workspace",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const userId = getAuthUserId(req);
      const jwtRole =
        typeof req.user?.role === "string" ? (req.user.role as string) : null;
      const body = SwitchWorkspaceBody.parse(req.body);

      // P0 remediation (2026-07-21) — capture the previous pointer for the
      // tenant-scoped context-switch audit trail.
      const prevRow = await prisma.user.findUnique({
        where: { id: userId },
        select: { currentWorkspaceId: true },
      });
      const previousWorkspaceId = prevRow?.currentWorkspaceId ?? null;

      // OPS-13 — WHOSE security log a switch is written to.
      //
      // An ALLOWED switch belongs to the workspace entered. A DENIED switch
      // belongs to the ACTOR: before membership is proven the requested id is
      // nothing but a caller-supplied string, and binding the refusal to it
      // let any signed-in outsider write into another workspace's security
      // log — and, through the bridge's old default, open an unclosable
      // condition in that workspace's Operations queue. Once ACTIVE membership
      // is proven (the later organisation-policy gates), the refusal is that
      // workspace's own policy acting on its own member, and is bound to it.
      let targetMembershipProven = false;
      const auditSwitch = (result: "allowed" | "denied", reason?: string) => {
        const deniedOwnContext =
          previousWorkspaceId && previousWorkspaceId !== body.workspaceId
            ? previousWorkspaceId
            : null;
        safeEmitSecurityEvent({
          teamId:
            result === "allowed" || targetMembershipProven
              ? (body.workspaceId ?? previousWorkspaceId)
              : deniedOwnContext,
          eventType: "workspace_context_switched",
          severity: result === "denied" ? "WARNING" : "INFO",
          details: {
            actorUserId: userId,
            previousWorkspaceId,
            targetWorkspaceId: body.workspaceId,
            result,
            ...(reason ? { reason } : {}),
            requestId: req.id,
          },
        });
      };

      // PHASE 10 §13.2 STEP 6 (2026-07-23) — NO-PERSONAL enforcement on CONTEXT
      // ESTABLISHMENT. `workspaceId: null` switches into the PERSONAL workspace
      // (clears currentWorkspaceId). A managed enterprise identity has no
      // personal space, so deny the personal switch and perform ZERO mutation —
      // there is NO silent denied-org→Personal fallback. Fails closed for
      // MANAGED + MANAGED_UNRESOLVED. Switching INTO a team workspace is
      // unaffected (governed by the membership + org-policy gates below).
      if (body.workspaceId === null) {
        try {
          await assertPersonalSpaceAllowed(userId);
        } catch (err) {
          const e = err as { statusCode?: number; code?: string; message?: string };
          auditSwitch("denied", e.code ?? "MANAGED_IDENTITY_NO_PERSONAL_SPACE");
          return reply.code(e.statusCode ?? 403).send({
            message:
              e.message ??
              "Managed enterprise identities do not have a personal workspace.",
            code: e.code ?? "MANAGED_IDENTITY_NO_PERSONAL_SPACE",
            requestId: req.id,
          });
        }
      }

      if (body.workspaceId) {
        const membership = await prisma.teamMember.findUnique({
          where: {
            teamId_userId: {
              teamId: body.workspaceId,
              userId,
            },
          },
          select: { status: true, accessExpiresAtUtc: true },
        });
        // F-11 — the same expiry the canonical chain applies
        // (`member_access_expired`, access-policy.service.ts): a time-boxed
        // membership that has lapsed is refused here too, instead of being
        // switched into and then answered 404 on every request.
        const accessLapsed =
          membership?.accessExpiresAtUtc != null &&
          membership.accessExpiresAtUtc.getTime() <= Date.now();
        if (!membership || membership.status !== "ACTIVE" || accessLapsed) {
          auditSwitch("denied", "workspace_membership_required");
          return reply.code(403).send({
            message: "Not a member of this workspace",
            code: "workspace_membership_required",
            requestId: req.id,
          });
        }

        // P0 remediation (2026-07-21) — lifecycle gate: an ACTIVE membership
        // in an ARCHIVED/SUSPENDED organization's workspace must not be
        // switchable. Personal teams are exempt (their bootstrap container
        // org is not lifecycle-managed).
        const targetTeam = await prisma.team.findUnique({
          where: { id: body.workspaceId },
          select: {
            isPersonal: true,
            organizationId: true,
            organization: { select: { status: true } },
          },
        });
        if (!targetTeam) {
          auditSwitch("denied", "workspace_not_found");
          return reply.code(403).send({
            message: "Not a member of this workspace",
            code: "workspace_membership_required",
            requestId: req.id,
          });
        }
        targetMembershipProven = true;
        // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05): switching into a
        // PERSONAL workspace BY ITS ID is the same act as switching with
        // `workspaceId: null`, and must meet the same gate.
        //
        // Only the null form was guarded. A member of an Organization with
        // `noPersonalSpace` could still switch into their grandfathered
        // Personal Space by naming its UUID — an id their own client had
        // cached from before the policy was switched on, or that anyone could
        // read out of local storage. The policy blocked the front door and
        // left the id-shaped one open, which is case 7 of the Point-7
        // context-safety matrix: a stored workspace id must not bypass an
        // Organization policy.
        if (targetTeam.isPersonal) {
          try {
            await assertPersonalSpaceAllowed(userId);
          } catch (err) {
            const e = err as { statusCode?: number; code?: string; message?: string };
            auditSwitch("denied", e.code ?? "personal_space_not_permitted");
            return reply.code(e.statusCode ?? 403).send({
              message: e.message ?? "A personal workspace is not available for this identity.",
              code: e.code ?? "ORG_POLICY_NO_PERSONAL_SPACE",
              requestId: req.id,
            });
          }
        }

        if (
          !targetTeam.isPersonal &&
          targetTeam.organization &&
          targetTeam.organization.status !== "ACTIVE"
        ) {
          auditSwitch("denied", "organization_unavailable");
          return reply.code(403).send({
            message: "This organization is not currently active",
            code: "organization_unavailable",
            requestId: req.id,
          });
        }

        // PHASE 10 §10.2/§10.7 — org security-policy gate at org-context
        // ESTABLISHMENT. Applies ONLY to ORGANIZATION workspaces (personal
        // scope is exempt). Method comes from the session's SERVER-VERIFIED
        // provenance (never a client field). Denials perform ZERO mutation and
        // reuse the existing membership_required shape (no org-existence leak).
        if (!targetTeam.isPersonal) {
          // Provenance is guaranteed SUPPORTED by requireAuth (unsupported /
          // missing / legacy-GUEST tokens are rejected at the door). `method`
          // is therefore non-null here; the `null` guard is defence-in-depth —
          // an unproven provenance can NEVER establish org context.
          const method = provenanceToPolicyAuthMethod(req.user?.authMethod);
          if (method === null) {
            auditSwitch("denied", "reauthentication_required");
            return reply.code(401).send({
              message: "Session no longer satisfies the organization security policy",
              code: "session_policy_reauth_required",
              reason: "reauthentication_required",
              requestId: req.id,
            });
          }
          const ssoConnId = req.user?.ssoConnId ?? null;
          // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05). The
          // organization-policy gates are wrapped from HERE, not from the
          // session-context call further down.
          //
          // The first attempt at this fix wrapped only
          // `establishOrganizationSessionContext`, and the reproduction showed
          // why that was not enough: `evaluateOrgLoginMethod` resolves the same
          // policy and throws FIRST, so an unprovisioned Organization never
          // reached the narrower guard. Every gate that consults the policy is
          // inside one boundary now, and they all answer with the same bounded
          // shape as the route's other denials.
          let loginGate: Awaited<ReturnType<typeof evaluateOrgLoginMethod>>;
          try {
            loginGate = await evaluateOrgLoginMethod({
              teamId: body.workspaceId,
              userId,
              method,
              ssoConnId,
            });
          } catch (err) {
            if (isDomainError(err) && err.publicCode === "POLICY_NOT_PROVISIONED") {
              auditSwitch("denied", "organization_security_policy_unavailable");
              return reply.code(err.httpStatus).send({
                message: err.publicMessage,
                code: err.publicCode,
                requestId: req.id,
              });
            }
            throw err;
          }
          if (!loginGate.allowed) {
            auditSwitch("denied", loginGate.reason);
            // Membership was proven above, so naming the rule tells a member why
            // and tells nobody else anything.
            return reply.code(403).send({
              message: "Not a member of this workspace",
              code: "workspace_membership_required",
              reason: loginGate.reason,
              requestId: req.id,
            });
          }
          // §10.7 correction — session AGE keys off the PRIMARY authentication
          // time (`authAt`), which is preserved across any future token
          // reissue, NOT the token `iat`. Idle uses server-side activity;
          // this seam IS an active request, so "now" is the activity time.
          const authAt = Number(req.user?.authAt ?? 0);
          if (authAt > 0) {
            // Same boundary as the login gate above — this reads the same
            // policy and can raise the same unprovisioned condition.
            let sessionGate: Awaited<
              ReturnType<typeof evaluateSessionAgainstPolicy>
            >;
            try {
              sessionGate = await evaluateSessionAgainstPolicy({
                teamId: body.workspaceId,
                issuedAtMs: authAt * 1000,
                lastSeenAtMs: Date.now(),
                sessionPolicyVersion: null, // global session — live policy is authoritative
              });
            } catch (err) {
              if (isDomainError(err) && err.publicCode === "POLICY_NOT_PROVISIONED") {
                auditSwitch("denied", "organization_security_policy_unavailable");
                return reply.code(err.httpStatus).send({
                  message: err.publicMessage,
                  code: err.publicCode,
                  requestId: req.id,
                });
              }
              throw err;
            }
            if (!sessionGate.allowed) {
              auditSwitch("denied", sessionGate.reason);
              return reply.code(401).send({
                message: "Session no longer satisfies the organization security policy",
                code: "session_policy_reauth_required",
                reason: sessionGate.reason,
                requestId: req.id,
              });
            }
          }

          // PHASE 10 §2 — CONCURRENT ORGANIZATION-SESSION LIMIT. Switching into
          // an ORGANIZATION workspace ESTABLISHES this global session's Org
          // context. The canonical authority counts DISTINCT active sessionIds
          // per (user, Organization) under a per-(user,org) advisory lock and
          // fails closed (DENY) beyond the limit — a new context never evicts a
          // legitimate session. Idempotent: re-switching within the same Org (or
          // between its workspaces) with the same sessionId counts ONCE. Runs
          // AFTER lifecycle + login-method + session-policy gates (max-age/idle
          // failures occur before any allowance is created). Denial performs
          // ZERO mutation (no currentWorkspaceId change).
          if (targetTeam.organizationId && req.user?.sessionIdHash) {
            let seat: Awaited<
              ReturnType<typeof establishOrganizationSessionContext>
            >;
            try {
              seat = await establishOrganizationSessionContext({
                userId,
                organizationId: targetTeam.organizationId,
                sessionIdHash: req.user.sessionIdHash,
              });
            } catch (err) {
              // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05). A CUSTOMER
              // Organization with no provisioned security policy FAILS CLOSED
              // here, at the route boundary, instead of escaping as an
              // unhandled exception.
              //
              // It used to propagate out of the transaction, past a handler
              // that recognised neither its shape nor its intent, and arrive
              // as a 500 plus an error-level Sentry issue whose message
              // carried the Organization UUID. Fail-closed was right; being
              // unhandled meant the tenant saw a crash and an operator saw a
              // page, for a condition that is simply "an administrator has
              // not finished setting this organization up".
              //
              // Everything that must NOT happen still does not: the throw
              // aborts the transaction before any session row is written, and
              // this arm returns BEFORE the `currentWorkspaceId` update below,
              // so the caller's previously-authorized context is untouched.
              if (isDomainError(err) && err.publicCode === "POLICY_NOT_PROVISIONED") {
                auditSwitch("denied", "organization_security_policy_unavailable");
                return reply.code(err.httpStatus).send({
                  message: err.publicMessage,
                  code: err.publicCode,
                  requestId: req.id,
                });
              }
              throw err;
            }
            if (!seat.allowed) {
              auditSwitch("denied", seat.reason);
              const status = seat.reason === "concurrent_session_limit_reached" ? 429 : 403;
              return reply.code(status).send({
                message:
                  seat.reason === "concurrent_session_limit_reached"
                    ? "The organization's concurrent session limit has been reached."
                    : "Not a member of this workspace",
                code: seat.reason,
                requestId: req.id,
              });
            }
            // PHASE 12 — POINT 7. The target's container is a SYSTEM
            // organization (a self-service OWNED workspace), so there is no
            // Organization context to establish. The session must still LEAVE
            // whichever Customer Organization it was in, or it keeps counting
            // against that Organization's concurrent-session limit from
            // outside it.
            if (seat.notApplicable) {
              await releaseOrganizationSessionContext({
                userId,
                sessionIdHash: req.user.sessionIdHash,
              });
            }
          }
        }

        // PHASE 10 §2 — switching into a Personal/OWNED (non-Organization)
        // workspace RELEASES any Organization context this session held, so it
        // stops counting against that Organization's concurrent-session limit.
        if ((targetTeam.isPersonal || !targetTeam.organizationId) && req.user?.sessionIdHash) {
          await releaseOrganizationSessionContext({ userId, sessionIdHash: req.user.sessionIdHash });
        }
      }

      await prisma.user.update({
        where: { id: userId },
        data: { currentWorkspaceId: body.workspaceId },
      });
      auditSwitch("allowed");

      const result = await buildPlatformContext({
        userId,
        requestId: req.id,
        jwtRole,
        session: {
          mfaAtSec: typeof req.user?.mfaAt === "number" ? req.user.mfaAt : null,
          sessionIdHash: req.user?.sessionIdHash ?? null,
        },
        requestedSchemaVersion: readRequestedSchemaVersion(req),
        // OA-25 — the admin gate's own second-factor predicate, for the label only.
        adminSessionSecondFactorVerified: platformSessionVerifiedMfa(req),
      });

      if (!result.ok) {
        return reply.code(404).send({
          message: "User not found",
          code: "user_not_found",
          requestId: req.id,
        });
      }

      return reply.code(200).send(result.envelope);
    },
  );
}
