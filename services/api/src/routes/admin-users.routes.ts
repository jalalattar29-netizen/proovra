import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { createErrorResponse, ErrorCode } from "../errors.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { emitPlatformAudit } from "../services/audit/tenant-audit.service.js";
import { getAuthUserId } from "../auth.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { platformRecoverFactors } from "../services/security/mfa-recovery-request.service.js";
import {
  getAdminPersonDetail,
  listAdminPeople,
  PersonNotFoundError,
} from "../services/admin/people.service.js";
import { PEOPLE_POPULATIONS } from "../services/admin/people-population.js";
import { REGISTRATION_CHANNELS } from "../services/identity/registration-channel.js";
import {
  LIFECYCLE_REQUEST_KINDS,
  LIFECYCLE_REQUEST_VIEWS,
  LifecycleWindowTooLargeError,
  listLifecycleRequests,
} from "../services/admin/lifecycle-requests.service.js";
import { auditRosterSearch } from "../services/admin/roster-search-audit.js";
import { platformAuthoritySources } from "../services/platform-admin.service.js";
import {
  AccountNotFoundError,
  listAccountSignIns,
  SIGN_IN_VIEWS,
} from "../services/admin/account-sign-ins.service.js";
import {
  addressShapedTerm,
  findNonAccountAddressMatches,
} from "../services/admin/non-account-address.service.js";
import { decodeKeysetCursor } from "../services/pagination/keyset-cursor.js";

/**
 * PLATFORM ADMIN — People directory (ADM-028, ADM-016, ADM-031).
 *
 *   GET /v1/admin/users            — roster with commercial filters
 *   GET /v1/admin/users/:id        — per-person detail
 *   GET /v1/admin/users/:id/sign-ins — one account's sign-ins and sessions (PRA-A-11)
 *   GET /v1/admin/lifecycle-requests — account closure / data-export queue
 *
 * The roster's security posture is UNCHANGED and deliberately so: an explicit
 * column allow-list, no `passwordHash`, no MFA secret material, no tokens, and
 * `riskStatus: null` because no per-user risk model exists. What it gained is
 * the commercial dimension it never had — the tier, the provider subscription,
 * pending cancellation, the personal workspace, and a `:id` route to open.
 *
 * "Which of our users are PRO?" is now `?tier=PRO`.
 *
 * TENANT_SCOPE_EXCEPTION: platform_admin_global — cross-tenant reads gated by
 * `requirePlatformAdmin`, which IS the authorization boundary here.
 */

const ListQuery = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
  search: z.string().trim().max(200).optional(),
  // OA-05 — which population to list. Default: non-closed registered accounts.
  population: z.enum(PEOPLE_POPULATIONS).optional(),
  verification: z.enum(["verified", "unverified"]).optional(),
  management: z.enum(["managed", "self"]).optional(),
  mfa: z.enum(["enrolled", "none"]).optional(),
  // OA-02 — where the account was created (client-reported attribution).
  registrationChannel: z.enum(REGISTRATION_CHANNELS).optional(),
  platformRole: z.enum(["admin"]).optional(),
  provider: z.enum(["GOOGLE", "APPLE", "GUEST", "EMAIL"]).optional(),
  tier: z.enum(["FREE", "PAYG", "PRO", "TEAM", "ENTERPRISE"]).optional(),
  subscriptionStatus: z
    .enum(["ACTIVE", "TRIALING", "PAST_DUE", "CANCELED"])
    .optional(),
  pendingCancellation: z
    .union([z.literal("true"), z.literal("false")])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  organizationId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
});

const UuidParam = z.string().uuid();

export async function adminUsersRoutes(app: FastifyInstance) {
  app.get(
    "/v1/admin/users",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const parsed = ListQuery.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send(
          createErrorResponse(
            ErrorCode.VALIDATION_ERROR,
            req.id,
            { reason: parsed.error.message },
            "Invalid users query",
          ),
        );
      }
      const q = parsed.data;
      const result = await listAdminPeople({
        page: q.page,
        pageSize: q.pageSize,
        search: q.search,
        population: q.population,
        verification: q.verification,
        management: q.management,
        mfa: q.mfa,
        registrationChannel: q.registrationChannel,
        platformRole: q.platformRole,
        provider: q.provider,
        tier: q.tier,
        subscriptionStatus: q.subscriptionStatus,
        pendingCancellation: q.pendingCancellation,
        organizationId: q.organizationId,
        teamId: q.teamId,
      });
      // OA-30 — a search by a person's name, address or id is recorded (never
      // the term itself); a lookup that cannot be recorded is not served.
      if (
        !(await auditRosterSearch(req, {
          surface: "users",
          search: q.search,
          filters: { ...q, search: undefined },
          resultCount: result.items.length,
          totalCount: result.total,
        }))
      ) {
        return reply.code(503).send(
          createErrorResponse(
            ErrorCode.INTERNAL_SERVER_ERROR,
            req.id,
            { reason: "AUDIT_RECORD_UNAVAILABLE" },
            "The search was not served because its audit record could not be written. Try again.",
          ),
        );
      }
      // PRA-D-02 — a search for an ADDRESS that matched no account says
      // whether that address is a lead or an invitation instead (booleans
      // only; nothing is merged or reclassified). Only on an empty result.
      const address = result.total === 0 ? addressShapedTerm(q.search) : null;
      const nonAccountMatches = address ? await findNonAccountAddressMatches(address).catch(() => null) : null;
      return reply.code(200).send(nonAccountMatches ? { ...result, nonAccountMatches } : result);
    },
  );

  // ---------------------------------------------------------------------------
  // GET /v1/admin/users/:id/sign-ins — PRA-A-11.
  //
  // One account's sign-ins and sessions, read-only, from the session
  // inventory. Same gate as the detail route above (requirePlatformAdmin: a
  // platform administrator on a session whose second factor was verified in
  // the last 30 minutes) and, like it, a targeted read of one named person, so
  // every read is recorded in the platform audit trail.
  // ---------------------------------------------------------------------------
  const SignInsQuery = z.object({
    view: z.enum(SIGN_IN_VIEWS).optional().default("all"),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
    cursor: z.string().trim().min(1).max(512).optional(),
  });

  app.get(
    "/v1/admin/users/:id/sign-ins",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const idParse = UuidParam.safeParse((req.params as { id?: unknown }).id);
      const q = SignInsQuery.safeParse(req.query ?? {});
      if (!idParse.success || !q.success) {
        return reply.code(400).send(
          createErrorResponse(ErrorCode.VALIDATION_ERROR, req.id, undefined, "Invalid sign-ins query"),
        );
      }
      const after = decodeKeysetCursor(q.data.cursor);
      if (after === null) {
        return reply.code(400).send(
          createErrorResponse(ErrorCode.VALIDATION_ERROR, req.id, { reason: "invalid_cursor" }, "Invalid cursor"),
        );
      }
      const userId = idParse.data;
      let page;
      try {
        page = await listAccountSignIns({ userId, view: q.data.view, limit: q.data.limit, after });
      } catch (err) {
        if (err instanceof AccountNotFoundError) {
          return reply
            .code(404)
            .send({ error: { code: "user_not_found", message: "User not found" } });
        }
        throw err;
      }
      await emitPlatformAudit({
        action: "admin.user_sign_ins_viewed",
        outcome: "success",
        sourceApp: "API",
        actorUserId: req.user?.sub ?? null,
        resourceType: "user",
        resourceId: userId,
        correlationId: req.id,
        metadata: { view: q.data.view, page: after ? "next" : "first", rows: page.items.length },
      }).catch(() => null);
      return reply.code(200).send(page);
    },
  );

  app.get(
    "/v1/admin/users/:id",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const idParse = UuidParam.safeParse((req.params as { id?: unknown }).id);
      if (!idParse.success) {
        return reply.code(400).send(
          createErrorResponse(
            ErrorCode.VALIDATION_ERROR,
            req.id,
            { reason: "invalid user id" },
            "Invalid user id",
          ),
        );
      }
      const userId = idParse.data;

      let detail;
      try {
        detail = await getAdminPersonDetail(userId);
      } catch (err) {
        if (err instanceof PersonNotFoundError) {
          return reply
            .code(404)
            .send({ error: { code: "user_not_found", message: "User not found" } });
        }
        throw err;
      }

      // ADM-022 — reading ONE named person's commercial and workspace footprint
      // is a targeted cross-tenant read and is audited, matching the policy the
      // customer-detail route already follows. The paged roster is not: it has
      // no single subject, and auditing every page render buries the reads that
      // matter under noise.
      await emitPlatformAudit({
        action: "admin.user_detail_viewed",
        outcome: "success",
        sourceApp: "API",
        actorUserId: req.user?.sub ?? null,
        resourceType: "user",
        resourceId: userId,
        correlationId: req.id,
        metadata: { accountTier: detail.accountTier },
      }).catch(() => null);

      // OA-24 — EFFECTIVE platform authority and where it comes from. The
      // database role alone under-reports: an account listed in the deployment
      // allow-list is an administrator with no role on its row, and the
      // console showed it as an ordinary user. Additive; `platformRole` stays.
      const authoritySources = platformAuthoritySources(userId, detail.platformRole ?? null);
      return reply.code(200).send({
        ...detail,
        platformAuthority: { effective: authoritySources.length > 0, sources: authoritySources },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // GET /v1/admin/lifecycle-requests — ADM-031.
  //
  // `AccountClosureRequest` and `AccountDataExportRequest` are both real, both
  // driven by existing state machines, and both were invisible to Platform
  // Admin: an operator could not see who had asked for erasure or for their
  // data, which is a compliance-relevant blind spot rather than a convenience
  // gap.
  //
  // READ-ONLY, and deliberately so. Both machines are owned by their own
  // services with cooling-off windows, blocker preflights and cron execution;
  // an admin button that wrote a status directly would be exactly the "direct DB
  // state hacking from UI" this remediation forbids.
  // ---------------------------------------------------------------------------
  // OA-06 — the default view is the OUTSTANDING requests, OLDEST FIRST, with
  // totals and pages. It used to return the newest `limit` rows of each kind
  // and nothing else, so the request that had waited longest was the first one
  // a cap hid.
  const LifecycleQuery = z.object({
    kind: z.enum(LIFECYCLE_REQUEST_KINDS).optional().default("ALL"),
    view: z.enum(LIFECYCLE_REQUEST_VIEWS).optional().default("outstanding"),
    status: z.string().trim().max(32).optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(200).optional(),
    /** The older name for `pageSize`; still accepted. */
    limit: z.coerce.number().int().min(1).max(200).optional(),
  });

  app.get(
    "/v1/admin/lifecycle-requests",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const parsed = LifecycleQuery.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send(
          createErrorResponse(
            ErrorCode.VALIDATION_ERROR,
            req.id,
            { reason: parsed.error.message },
            "Invalid lifecycle-requests query",
          ),
        );
      }
      const { kind, view, status, page } = parsed.data;
      const pageSize = parsed.data.pageSize ?? parsed.data.limit ?? 50;

      let result;
      try {
        result = await listLifecycleRequests({ kind, view, status, page, pageSize });
      } catch (err) {
        if (err instanceof LifecycleWindowTooLargeError) {
          return reply.code(400).send(
            createErrorResponse(
              ErrorCode.VALIDATION_ERROR,
              req.id,
              { reason: "page_out_of_range" },
              "That page is past the supported range. Narrow the view by request type or status.",
            ),
          );
        }
        throw err;
      }

      return reply.code(200).send({
        ...result,
        // The shape older console builds read: the same page, split by kind.
        closure: result.items
          .filter((r) => r.kind === "CLOSURE")
          .map((c) => ({
            id: c.id,
            userId: c.userId,
            userEmail: c.userEmail,
            status: c.status,
            reason: c.reason,
            requestedAtUtc: c.requestedAtUtc,
            coolingOffEndsAtUtc: c.coolingOffEndsAtUtc,
            completedAtUtc: c.completedAtUtc,
            cancelledAtUtc: c.cancelledAtUtc,
            failureCode: c.failureCode,
            blockers: c.blockers,
          })),
        dataExport: result.items
          .filter((r) => r.kind === "DATA_EXPORT")
          .map((e) => ({
            id: e.id,
            userId: e.userId,
            userEmail: e.userEmail,
            status: e.status,
            requestedAtUtc: e.requestedAtUtc,
            startedAtUtc: e.startedAtUtc,
            completedAtUtc: e.completedAtUtc,
            expiresAtUtc: e.expiresAtUtc,
            failureCode: e.failureCode,
            downloadCount: e.downloadCount ?? 0,
          })),
      });
    },
  );
  /*
   * AUD-0039 — PLATFORM-CONTROLLED second-factor recovery for a platform
   * administrator. Customer workspace recovery refuses platform accounts (a
   * workspace administrator must never strip a platform administrator's
   * factor); this is the path that replaces it, so a legitimate operator who
   * lost their factor is not locked out:
   *   - another platform administrator, on a second-factor-verified session
   *     (requirePlatformAdmin), never the account itself;
   *   - a fresh, single-use MFA_FACTOR_REVOKE step-up bound to the target;
   *   - a stated reason, recorded in the platform audit trail;
   *   - the target's sessions end and they enrol again at next sign-in.
   *
   * TENANT_SCOPE_EXCEPTION: platform_admin_global -- gated by
   * requirePlatformAdmin, which IS the authorization boundary here.
   */
  app.post(
    "/v1/admin/users/:id/mfa/platform-recovery",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
      const body = z
        .object({
          /** The operator's own workspace: step-up challenges are team-bound. */
          teamId: z.string().uuid(),
          reason: z.string().trim().min(10).max(400),
        })
        .safeParse(req.body ?? {});
      if (!params.success || !body.success) {
        return reply.code(400).send(
          createErrorResponse(ErrorCode.VALIDATION_ERROR, req.id, undefined, "Invalid platform recovery request"),
        );
      }
      const actorUserId = getAuthUserId(req);
      const targetId = params.data.id;
      if (actorUserId === targetId) {
        return reply.code(403).send(
          createErrorResponse(
            ErrorCode.FORBIDDEN,
            req.id,
            { reason: "self_recovery_forbidden" },
            "Another platform administrator must recover your second factor.",
          ),
        );
      }
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: body.data.teamId,
        userId: actorUserId,
        purpose: "MFA_FACTOR_REVOKE",
        resourceKind: "user",
        resourceId: targetId,
      });
      if (gate.sent) return;
      const result = await platformRecoverFactors({
        operatorUserId: actorUserId,
        targetUserId: targetId,
        reason: body.data.reason,
      });
      if (!result.ok) {
        if (result.reason === "target_not_found") {
          return reply.code(404).send(createErrorResponse(ErrorCode.USER_NOT_FOUND, req.id, undefined, "No such account"));
        }
        return reply.code(409).send(
          createErrorResponse(
            ErrorCode.CONFLICT,
            req.id,
            { reason: result.reason },
            result.reason === "target_not_platform_authority"
              ? "This account does not hold platform authority; use its workspace's recovery process."
              : "Another platform administrator must recover your second factor.",
          ),
        );
      }
      return reply.code(200).send({ recovered: true, revokedFactors: result.revokedFactors });
    },
  );
}
