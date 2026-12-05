/**
 * Phase P2.3 — Queue operations routes.
 *
 *   GET  /v1/operations/queues                          — inventory
 *   GET  /v1/operations/queues/workers                  — health
 *   GET  /v1/operations/queues/replay-safety            — matrix
 *   GET  /v1/operations/queues/:queueName/failed        — failed jobs
 *   POST /v1/operations/queues/:queueName/jobs/:jobId/retry   — retry
 *   POST /v1/operations/queues/:queueName/jobs/:jobId/replay  — step-up
 *   POST /v1/operations/queues/:queueName/jobs/:jobId/cancel  — cancel
 *
 * All endpoints are workspace-scoped (`teamId` query / body) and
 * require an active ops actor (same gate as other `/v1/ops/*` routes).
 * Replay routes additionally consult the bounded safety matrix and
 * route `requires_step_up` jobs through `QUEUE_JOB_REPLAY`.
 *
 * Notes:
 *   * The queues themselves are global (not per-workspace). The
 *     `teamId` is the AUDIT scope — operator actions are recorded
 *     against the workspace they're operating from. We do NOT filter
 *     jobs by team in the listing because failed jobs may originate
 *     from a different workspace than the one the operator is
 *     currently active in. This is documented in the operator
 *     runbook.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { requireAuth } from "../middleware/auth.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { bump } from "../services/ops/metrics.service.js";
import {
  getQueueMeasurement,
  getWorkerHealth,
  listFailedJobs,
} from "../services/operations/queue-inventory.service.js";
import {
  getReplaySafetyMatrix,
  getJobReplayCategory,
  KNOWN_QUEUE_NAMES,
} from "../services/operations/queue-replay-safety.service.js";
import {
  cancelJob,
  replayFailedJob,
  resolveJobKind,
  retryFailedJob,
} from "../services/operations/queue-replay-action.service.js";
import { requirePlatformOpsActor } from "./require-platform-ops-actor.js";

/**
 * ADM-013 — the authority for this family lives in ONE place.
 *
 * This file used to carry its own local actor check, and so did the three
 * sibling families; three of the four copies were byte-identical and the
 * fourth differed only in name. All four authorized on
 * `identity.member.read`, which every authenticated user holds in their own
 * personal workspace — so every authenticated user could reach platform data
 * by passing their own `teamId`.
 *
 * See `require-platform-ops-actor.ts` for what was proven and why the check is
 * now platform authority AND workspace membership, in that order.
 */

/**
 * OPS-024 — one mapping for retry and replay refusals.
 *
 * Every refusal that is about the job's current STATE is a 409 conflict: the
 * job exists, and replaying it now would be wrong or a duplicate. The old
 * mapping sent a completed job to 404 "job_not_found" and a concurrent
 * duplicate to 400.
 */
function replayRefusalStatus(code: string): number {
  switch (code) {
    case "replay_forbidden":
      return 403;
    case "queue_unknown":
    case "job_not_found":
      return 404;
    case "job_completed":
    case "job_not_failed":
    case "job_state_changed":
    case "report_request_settled": // ET-REC-08: the durable request is settled
      return 409;
    case "replay_failed":
      return 502;
    default:
      return 400;
  }
}

const KnownQueueName = z.enum(KNOWN_QUEUE_NAMES as [string, ...string[]]);

/**
 * Whether the replay safety matrix requires step-up for THIS job.
 *
 * The category is derived from the job that is actually about to be
 * replayed — never from anything the caller supplied — so a caller cannot
 * skip the gate by omitting or misstating a hint.
 *
 * This deliberately answers the QUESTION and does not perform the gate.
 * Wrapping `requireStepUpForSensitiveAction` in a helper hid it from the
 * capability analyzer, and the generated authority ledger stopped recording
 * these routes as step-up gated — understating a control is the same class of
 * error as overstating one, so the call itself stays in each handler where
 * the tracer reads it.
 *
 * A `null` job kind means the queue or job could not be resolved; the caller
 * falls through so the action service can answer with its canonical
 * `queue_unknown` / `job_not_found` refusal.
 */
async function replayNeedsStepUp(params: {
  queueName: string;
  jobId: string;
}): Promise<boolean> {
  const actualJobName = await resolveJobKind(params.queueName, params.jobId);
  if (!actualJobName) return false;
  return getJobReplayCategory(params.queueName, actualJobName) === "requires_step_up";
}

export async function operationsQueuesRoutes(app: FastifyInstance) {
  // -------------------------------------------------------------------
  // Inventory
  // -------------------------------------------------------------------
  app.get(
    "/v1/operations/queues",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, q.teamId);
      if (!ctx) return;
      // OA-45 — the ONE measurement System health, Observability and Alerts
      // read. `fresh`: this page must show the effect of an action the
      // operator just took; an outage result is still held (see the service).
      const measurement = await getQueueMeasurement({ fresh: true });
      const items = measurement.queues;
      // Aggregate counters for the dashboard summary card. Queues
      // marked "disabled" (no producer in this build) are excluded
      // from degradation totals — they are honestly off, not broken.
      let totalFailed = 0;
      let totalStalled = 0;
      let degradedCount = 0;
      for (const it of items) {
        totalFailed += it.counts.failed;
        totalStalled += it.stalledCount;
        // `health` is derived from the shared classification: "degraded" is a
        // CURRENT processing problem, never merely a retained old failure.
        if (it.health === "degraded" || it.health === "outage")
          degradedCount++;
      }
      if (totalStalled > 0) bump("worker_stalled_total");
      return reply.code(200).send({
        queues: items,
        summary: {
          queueCount: items.length,
          totalFailed,
          totalStalled,
          degradedCount,
        },
        // The four facts, kept apart, with the time they were measured.
        measurement: {
          measuredAtUtc: measurement.measuredAtUtc,
          heldFromEarlierProbe: measurement.heldFromEarlierProbe,
          fleet: measurement.fleet,
          lastKnown: measurement.lastKnown
            ? {
                measuredAtUtc: measurement.lastKnown.measuredAtUtc,
                fleet: measurement.lastKnown.fleet,
              }
            : null,
        },
      });
    },
  );

  // -------------------------------------------------------------------
  // Worker health
  // -------------------------------------------------------------------
  app.get(
    "/v1/operations/queues/workers",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, q.teamId);
      if (!ctx) return;
      const workers = await getWorkerHealth();
      const missingCount = workers.filter((w) => w.status === "missing").length;
      if (missingCount > 0) bump("worker_heartbeat_missing_total");
      return reply.code(200).send({ workers });
    },
  );

  // -------------------------------------------------------------------
  // Replay safety matrix
  // -------------------------------------------------------------------
  app.get(
    "/v1/operations/queues/replay-safety",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, q.teamId);
      if (!ctx) return;
      return reply.code(200).send({ matrix: getReplaySafetyMatrix() });
    },
  );

  // -------------------------------------------------------------------
  // Failed jobs in a queue
  // -------------------------------------------------------------------
  app.get(
    "/v1/operations/queues/:queueName/failed",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const params = z
        .object({ queueName: KnownQueueName })
        .parse(req.params);
      const q = z
        .object({
          teamId: z.string().uuid(),
          limit: z.coerce.number().int().min(1).max(50).optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, q.teamId);
      if (!ctx) return;
      const result = await listFailedJobs(params.queueName, q.limit);
      if (result.jobs.length > 0) bump("dlq_job_total");
      // total and limit travel with the rows: the page must never infer the
      // queue's depth from how many jobs one request happened to return.
      return reply.code(200).send(result);
    },
  );

  // -------------------------------------------------------------------
  // Retry
  // -------------------------------------------------------------------
  app.post(
    "/v1/operations/queues/:queueName/jobs/:jobId/retry",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const params = z
        .object({ queueName: KnownQueueName, jobId: z.string().min(1).max(200) })
        .parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          reason: z.string().min(1).max(240),
        })
        .parse(req.body ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, body.teamId);
      if (!ctx) return;
      /*
       * Retry is allowed for `safe` and `requires_step_up` jobs, but a
       * `requires_step_up` kind must still pass step-up.
       *
       * This used to read "the category gate runs INSIDE the action service".
       * It does not: the service only bumps a metric for that category, so
       * retrying a signing-bearing job asked for no second factor at all.
       * Retry and replay call the same BullMQ `job.retry()`, so they carry
       * the same risk and take the same gate.
       */
      if (await replayNeedsStepUp(params)) {
        const stepUp = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId: body.teamId,
          userId: ctx.userId,
          purpose: "QUEUE_JOB_REPLAY",
          resourceKind: "queue_job",
          resourceId: `${params.queueName}:${params.jobId}`,
        });
        if (stepUp.sent) return;
      }
      const result = await retryFailedJob({
        queueName: params.queueName,
        jobId: params.jobId,
        actorUserId: ctx.userId,
        teamId: body.teamId,
        reason: body.reason,
      });
      if (!result.ok) {
        const status = replayRefusalStatus(result.code);
        return reply
          .code(status)
          .send({ error: { code: result.code, message: result.message } });
      }
      return reply.code(200).send({ result });
    },
  );

  // -------------------------------------------------------------------
  // Replay (step-up gated when matrix says so)
  // -------------------------------------------------------------------
  app.post(
    "/v1/operations/queues/:queueName/jobs/:jobId/replay",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const params = z
        .object({ queueName: KnownQueueName, jobId: z.string().min(1).max(200) })
        .parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          reason: z.string().min(1).max(240),
          /**
           * Caller-provided hint, accepted for compatibility and used for
           * nothing security-bearing: the step-up category is derived from
           * the real job below. Disagreement between this and the actual
           * job kind cannot weaken the gate.
           */
          expectedJobName: z.string().max(100).optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, body.teamId);
      if (!ctx) return;

      /*
       * The step-up category is derived from the REAL job, never from
       * `expectedJobName`.
       *
       * That hint used to be the only trigger for the gate, so a caller who
       * simply omitted it replayed a signing-bearing job with no step-up at
       * all — and the action service, which the comment here claimed would
       * "do the gate after pulling the job", only bumps a metric for that
       * category. The browser always sends the hint, so the bypass was
       * invisible from the UI and reachable by any direct API call.
       *
       * `resolveJobKind` returning null means the queue or job could not be
       * resolved; we fall through so the action service can answer with its
       * canonical `queue_unknown` / `job_not_found` refusal rather than
       * duplicating that logic here.
       */
      if (await replayNeedsStepUp(params)) {
        const stepUp = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId: body.teamId,
          userId: ctx.userId,
          purpose: "QUEUE_JOB_REPLAY",
          resourceKind: "queue_job",
          resourceId: `${params.queueName}:${params.jobId}`,
        });
        if (stepUp.sent) return;
      }

      const result = await replayFailedJob({
        queueName: params.queueName,
        jobId: params.jobId,
        actorUserId: ctx.userId,
        teamId: body.teamId,
        reason: body.reason,
      });
      if (!result.ok) {
        const status = replayRefusalStatus(result.code);
        return reply
          .code(status)
          .send({ error: { code: result.code, message: result.message } });
      }
      return reply.code(200).send({ result });
    },
  );

  // -------------------------------------------------------------------
  // Cancel
  // -------------------------------------------------------------------
  app.post(
    "/v1/operations/queues/:queueName/jobs/:jobId/cancel",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const params = z
        .object({ queueName: KnownQueueName, jobId: z.string().min(1).max(200) })
        .parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          reason: z.string().min(1).max(240),
        })
        .parse(req.body ?? {});
      const ctx = await requirePlatformOpsActor(req, reply, body.teamId);
      if (!ctx) return;
      // OA-31 — cancelling removes queued work, so it carries at least the
      // risk of retrying it: a job kind the replay matrix marks
      // `requires_step_up` (signing- or destruction-bearing) takes the same
      // gate on cancel as on retry and replay. Derived from the REAL job.
      if (await replayNeedsStepUp(params)) {
        const stepUp = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId: body.teamId,
          userId: ctx.userId,
          purpose: "QUEUE_JOB_REPLAY",
          resourceKind: "queue_job",
          resourceId: `${params.queueName}:${params.jobId}`,
        });
        if (stepUp.sent) return;
      }
      const result = await cancelJob({
        queueName: params.queueName,
        jobId: params.jobId,
        actorUserId: ctx.userId,
        teamId: body.teamId,
        reason: body.reason,
      });
      if (!result.ok) {
        const status =
          result.code === "job_not_found"
            ? 404
            : 400;
        return reply
          .code(status)
          .send({ error: { code: result.code, message: result.message } });
      }
      return reply.code(200).send({ result });
    },
  );
}
