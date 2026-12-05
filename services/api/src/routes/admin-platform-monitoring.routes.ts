/**
 * PROOVRA Platform Admin — monitoring readiness (OA-11, owner brief 2F).
 *
 * GET /v1/admin/platform/monitoring
 *
 * READ-ONLY and secret-free. Reports the protected `/metrics` endpoint's
 * configuration, the outage watchdog's stored state and the alert-delivery
 * configuration. It changes nothing: `/metrics` stays token-gated, no alert is
 * sent, no detector runs. See monitoring-readiness.service.ts.
 */

import type { FastifyInstance } from "fastify";

import { createErrorResponse, ErrorCode } from "../errors.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { buildMonitoringReadiness } from "../services/operations/monitoring-readiness.service.js";
import { watchdogSharedRedis } from "../services/operations/outage-watchdog.runtime.js";

// TENANT_SCOPE_EXCEPTION: platform_admin_global -- this route is gated by
// requirePlatformAdmin and reads GLOBAL platform monitoring configuration and
// the platform watchdog's state. It is intentionally NOT scoped to a single
// tenant; the platform-admin gate IS the authorization boundary. No per-tenant
// authorizeOrFail applies here.
export async function adminPlatformMonitoringRoutes(app: FastifyInstance) {
  app.get(
    "/v1/admin/platform/monitoring",
    { preHandler: requirePlatformAdmin },
    async (req, reply) => {
      try {
        const monitoring = await buildMonitoringReadiness({
          getRedis: watchdogSharedRedis,
        });
        return reply.code(200).send(monitoring);
      } catch {
        return reply
          .code(500)
          .send(
            createErrorResponse(
              ErrorCode.INTERNAL_SERVER_ERROR,
              req.id,
              undefined,
              "Could not assemble monitoring readiness.",
            ),
          );
      }
    },
  );
}

export default adminPlatformMonitoringRoutes;
