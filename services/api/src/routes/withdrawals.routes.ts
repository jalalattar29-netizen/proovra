import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getAuthUserId } from "../auth.js";
import { prisma } from "../db.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { trustedClientIpKey } from "../middleware/client-ip.js";
import { isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
import { registerDeclaration, deliverWithdrawal, retryWithdrawals } from "../services/consumer-withdrawal.js";

const field = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]|https?:|www\./iu.test(value));
const withdrawal = z.object({
  id: z.string().uuid(), locale: z.enum(["en", "de"]), name: field(120),
  email: z.string().trim().max(254).email(), contract: field(350),
}).strict();

// The public inbox accepts declarations only. Never accept payer IDs or provider commands.
const termination = withdrawal.extend({
  submittedAt: z.string().datetime(),
  requestedEnd: z.union([z.literal("earliest"), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day => {
    const date = new Date(day + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === day;
  })]),
});
const declaration = z.union([
  withdrawal,
  termination.extend({ terminationKind: z.literal("ordinary") }).strict(),
  termination.extend({ terminationKind: z.literal("extraordinary"), terminationReason: field(1500) }).strict(),
]);

export async function withdrawalRoutes(app: FastifyInstance) {
  // A declaration is unverified. No account lookup, provider call or entitlement change.
  app.post("/v1/withdrawals", { bodyLimit: 16384 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsed = declaration.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_DECLARATION" } });
    const data = parsed.data;
    const digest = createHash("sha256").update(data.email.toLowerCase()).digest("hex");
    for (const key of ["ip:" + trustedClientIpKey(req), "recipient:" + digest]) {
      const rl = await enforceRateLimit({ key: "withdrawal:" + key, bound: "global", max: key.startsWith("ip:") ? 20 : 6, windowSec: 60 });
      if (!rl.allowed) {
        if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
        return reply.header("Retry-After", "60").code(429).send({ error: { code: "RATE_LIMITED" } });
      }
    }
    const row = await registerDeclaration(data);
    if (!row) return reply.code(409).send({ error: { code: "DECLARATION_CONFLICT" } });
    // Receipt is durable before dispatch. A mail outage must never reject a declaration.
    void deliverWithdrawal(row.id).catch(() => app.log.error("Withdrawal delivery pending retry"));
    return reply.code(201).send({ id: row.id, receivedAt: row.receivedAt.toISOString() });
  });

  app.get("/v1/admin/withdrawals", { preHandler: requirePlatformAdmin }, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const query = z.object({ after: z.string().uuid().optional(), view: z.enum(["open","closed"]).default("open") }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: { code: "INVALID_QUERY" } });
    const { after, view } = query.data;
    const rows = await prisma.consumerWithdrawal.findMany({
      where: { reviewedAt: view === "open" ? null : { not: null } },
      orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
      take: 21, ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    // Only the admin receives candidate matches. A public reference never proves ownership.
    const page = rows.slice(0,20);
    const refs = page.map(row => {
      if (row.terminationKind) return "";
      const match = /^PROOVRA · ([0-9a-f-]{36})$/i.exec(row.contract);
      return match && z.string().uuid().safeParse(match[1]).success ? match[1]!.toLowerCase() : "";
    });
    const ids = refs.filter(Boolean);
    const payments = ids.length ? await prisma.payment.findMany({
      where: { id: { in: ids } },
      select: { id: true, product: true, provider: true, status: true, createdAt: true },
    }) : [];
    return {
      rows: page.map((row,i) => ({ ...row, candidate: payments.find(payment => payment.id === refs[i]) ?? null })),
      next: rows.length > 20 ? rows[19]?.id : null,
    };
  });

  app.post("/v1/admin/withdrawals/review", { preHandler: requirePlatformAdmin }, async (req, reply) => {
    const p = z.object({ id: z.string().uuid(), caseRef: field(120), terminationHandled: z.literal(true).optional() }).strict().safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: { code: "INVALID_REVIEW" } });
    const { count } = await prisma.consumerWithdrawal.updateMany({
      where: { id: p.data.id, reviewedAt: null, terminationKind: p.data.terminationHandled ? { not:null } : null },
      data: { reviewedAt: new Date(), reviewedBy: getAuthUserId(req), caseRef: p.data.caseRef },
    });
    if (!count) return reply.code(409).send({ error: { code: "REVIEW_CONFLICT" } });
    return { reviewed: true };
  });
  if (process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      void retryWithdrawals().catch(() => app.log.error("Withdrawal receipt retry failed"));
    }, 30000);
    timer.unref();
    app.addHook("onClose", async () => { clearInterval(timer); });
  }
}
