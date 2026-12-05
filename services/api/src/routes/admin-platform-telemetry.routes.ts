/**
 * PLATFORM RUNTIME TELEMETRY — the platform-admin-only projection.
 *
 * THE DEFECT THIS FILE CLOSES
 * ---------------------------------------------------------------------------
 * `GET /v1/ops/metrics` and `GET /v1/ops/alerts` authorized the caller with
 * `requireOpsActor(req, reply, teamId)` — which correctly proves ACTIVE
 * membership of the named workspace and `identity.member.read` — and then
 * returned `snapshotMetrics()`, the entire PROCESS-GLOBAL counter and gauge
 * registry, with no tenant filtering of any kind.
 *
 * The workspace id was an authorization TICKET, never a FILTER. So any member
 * of any workspace — a FREE personal-space user included — could read the whole
 * platform's runtime telemetry: `operational_incidents_open` across every
 * tenant, `secrets_fallback_total`, `authorize_allowed_total`, queue and worker
 * state. The observability screenshot proves the values were global: the page
 * rendered `operational_incidents_open 76` while the workspace it claimed to
 * describe had two.
 *
 * `/v1/ops/alerts` was worse than a read: it called `setGauge` and `bump` on
 * the shared registry, so any tenant could perturb the numbers every other
 * tenant and the platform dashboards were reading.
 *
 * WHY A SEPARATE ROUTE RATHER THAN A FLAG
 * ---------------------------------------------------------------------------
 * A query parameter that widens scope is the same defect with a different
 * spelling — the next caller finds it and the boundary is gone again. Global
 * telemetry gets its own path under the admin namespace, gated by the canonical
 * platform-admin middleware, and the workspace surface gets a projection that
 * physically cannot reach the process registry
 * (`workspace-operations.routes.ts`).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { prisma } from "../db.js";
import { runReadinessCheck } from "../runtime/runtime-readiness.js";
import { buildPlatformHealthSnapshot } from "../services/operations/platform-health-snapshot.service.js";
import {
  bump,
  setGauge,
  snapshotMetrics,
} from "@proovra/shared-runtime";
import { evaluatePlatformAlertRules } from "../services/observability/alert-rule-evaluation.service.js";

/**
 * THE canonical platform metrics handler.
 *
 * Hoisted to module scope and exported because `GET /v1/ops/metrics` is a
 * deprecated alias of this route and must run THIS function, not a second
 * implementation that agrees with it today. See `deprecated-alias.ts`.
 */
export const platformMetricsHandler = async (
  _req: FastifyRequest,
  reply: FastifyReply,
) => {
  const snap = snapshotMetrics();
  return reply.code(200).send({
    scope: "PLATFORM",
    metrics: snap,
    // Counters are monotonic SINCE PROCESS START and reset on restart.
    // Saying so here means a reader never has to infer it from a small
    // number, which is how "7m uptime, all counters low" got read as
    // "quiet platform" instead of "recently deployed".
    uptimeSeconds: snap.uptimeSeconds,
    countersResetOnRestart: true,
    sampledAtUtc: new Date().toISOString(),
  });
};

/**
 * THE canonical platform alerts handler. Exported for the same reason as
 * `platformMetricsHandler`: `GET /v1/ops/alerts` is a deprecated alias and
 * runs this exact function.
 *
 * This is the ONLY writer of the alert gauges. Reaching it requires the
 * platform gate, on both of its registered paths.
 */
export const platformAlertsHandler = async (
  _req: FastifyRequest,
  reply: FastifyReply,
) => {
  /*
   * OA-09 — every rule is evaluated from a real measurement taken now, or
   * reported "not evaluated" with its reason. This handler used to feed the
   * in-process registry to `evaluateAlerts`; the registry reports a metric
   * nobody wrote as 0, so rules with no writer read "not firing" and the
   * ribbon said "No alerts firing" with nothing measured.
   */
  const { rules, summary, evaluatedAtUtc } = await evaluatePlatformAlertRules();
  const firing = rules.filter((r) => r.firing);
  setGauge("observability_alerts_firing", summary.firing);
  setGauge("observability_alerts_firing_critical", summary.critical);
  bump("observability_alert_evaluations_total");
  return reply.code(200).send({
    scope: "PLATFORM",
    // Unchanged for existing readers: the rules that fire, with the value seen.
    firing,
    counts: {
      total: summary.firing,
      critical: summary.critical,
      high: summary.high,
      warning: summary.warning,
      // New: how much of the catalog these counts actually cover.
      rules: summary.total,
      evaluated: summary.evaluated,
      notEvaluated: summary.notEvaluated,
    },
    /** Every rule in the catalog: evaluated or not, source, time, reason. */
    rules,
    /**
     * True only when every rule was evaluated and none fires. With any rule
     * not evaluated, "none firing" covers only the evaluated ones — and in
     * either case it is a statement about these threshold rules, not an
     * overall all-clear: open incidents and queue state are reported by the
     * health snapshot.
     */
    allEvaluatedAndQuiet: summary.allEvaluatedAndQuiet,
    evaluatedAtUtc,
  });
};

export async function adminPlatformTelemetryRoutes(
  app: FastifyInstance,
): Promise<void> {
  /**
   * GET /v1/admin/platform/metrics — the process-global registry.
   *
   * TENANT_SCOPE_EXCEPTION: platform_admin_global. This is deliberately not
   * workspace-scoped; it is the runtime of the API process itself, and the
   * platform gate IS the authorization boundary.
   */
  app.get(
    "/v1/admin/platform/metrics",
    { preHandler: requirePlatformAdmin },
    platformMetricsHandler,
  );

  /**
   * GET /v1/admin/platform/alerts — alert evaluation over the global registry.
   *
   * TENANT_SCOPE_EXCEPTION: platform_admin_global.
   *
   * This is the ONLY caller permitted to write the alert gauges. When any
   * workspace member could reach the old endpoint, every tenant poll rewrote
   * `observability_alerts_firing` for everyone.
   */
  app.get(
    "/v1/admin/platform/alerts",
    { preHandler: requirePlatformAdmin },
    platformAlertsHandler,
  );

  /**
   * GET /v1/admin/platform/readiness — the runtime readiness aggregator,
   * reachable WITHOUT naming a workspace.
   *
   * ADM-013 PHASE 1. `/admin/runtime/readiness` answers the same question but
   * takes `?teamId=` and proves membership plus `audit.read` against it. That
   * gate is right for the tenant diagnostics surfaces that call it — and wrong
   * for the platform observability page, which must not vary with, or depend on
   * the existence of, the operator's currently selected workspace. Passing the
   * operator's own personal space to satisfy a parameter the payload ignores is
   * how a workspace id becomes a decorative ticket, which is the exact defect
   * 1afd5e0f closed one endpoint earlier.
   *
   * The report itself is unchanged and is already global: `runReadinessCheck`
   * probes the process, its dependencies and the live schema, and takes no
   * tenant argument.
   *
   * TENANT_SCOPE_EXCEPTION: platform_admin_global.
   */
  app.get(
    "/v1/admin/platform/readiness",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const report = await runReadinessCheck(prisma, req.id ?? null);
        return reply.code(200).send({ scope: "PLATFORM", ...report });
      } catch (err) {
        // A readiness run that THREW is UNKNOWN, never HEALTHY and never a
        // zeroed report — a caller that cannot tell those apart will render
        // green over a failed read. See platform-health-snapshot.service.ts.
        req.log.error({ err }, "admin.platform.readiness_failed");
        return reply.code(200).send({
          scope: "PLATFORM",
          status: "UNKNOWN",
          ranAtUtc: new Date().toISOString(),
          durationMs: 0,
          requestId: req.id ?? null,
          subsystems: [],
          degraded: true,
          reason: "READINESS_EVALUATION_FAILED",
        });
      }
    },
  );

  /**
   * GET /v1/admin/platform/health-snapshot — THE platform health authority.
   *
   * ADM-013 PHASE 3. Five surfaces answered "is the platform healthy?" from
   * five independent computations and disagreed with each other in production:
   * 72 incidents on the overview, 76 on the observability gauge, 0 and
   * "healthy" in the runtime popover, green readiness beside two missing
   * schema objects, and "Status pending" in the header. Each was internally
   * defensible; none owned the question.
   *
   * This is the one projection every global surface reads. The rules it
   * enforces — a failed collector is UNKNOWN and never zero, stale cannot
   * claim healthy, a restart cannot erase durable incidents, and summary
   * counts equal drill-down counts — are documented and tested in
   * platform-health-snapshot.service.ts.
   *
   * TENANT_SCOPE_EXCEPTION: platform_admin_global.
   */
  app.get(
    "/v1/admin/platform/health-snapshot",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const snapshot = await buildPlatformHealthSnapshot();
        return reply.code(200).send(snapshot);
      } catch (err) {
        // The builder degrades each SOURCE on its own and is not expected to
        // throw. If it does, the answer is still not a zeroed body: a caller
        // that receives 200 with empty counts renders a calm platform, which
        // is the exact failure this authority exists to remove.
        req.log.error({ err }, "admin.platform.health_snapshot_failed");
        return reply.code(503).send({
          error: {
            code: "HEALTH_SNAPSHOT_UNAVAILABLE",
            message:
              "Platform health could not be evaluated. This is not a statement that the platform is healthy.",
            requestId: req.id,
          },
        });
      }
    },
  );
}

export default adminPlatformTelemetryRoutes;
