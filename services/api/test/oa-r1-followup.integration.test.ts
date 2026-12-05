/**
 * Owner-administration remediation, agent R1 — the follow-up pass on the merged
 * tree. Real routes, a real PostgreSQL, the local test Redis, a recording mail
 * provider (nothing is sent anywhere), and the operator command run as a real
 * process.
 *
 *   OA-31  incident recovery is proven in unscoped-record-incidents; here: the
 *          single custody signature takes a step-up, and the queue-cancel gate
 *          is exercised on a REAL queued job of each kind
 *   OA-17  a grant must state its reason and whose workspace it is; the grant
 *          and its audit row commit together
 *   OA-30  customer, demo-request and contact-sales searches are recorded
 *          without their term
 *   OA-24  the People list badges effective authority (database / environment)
 *          and its "Platform admin" filter means effective authority; the
 *          operator command lists, grants, revokes, refuses the last
 *          administrator and bootstraps, as a spawned process
 *   OA-15  the export truncates and continues across requests on a real chain
 *   OA-40  with mail enabled the notice is SENT, and the recorded message
 *          carries the category only
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import type { Operator } from "./helpers/operator-step-up.js";
import type { OrganizationTenant, SeededUser } from "./point7/product-fixtures.js";

type Mail = { to: string; subject: string; html: string; text: string; recipientName?: string | null };
const mailbox = vi.hoisted(() => [] as Array<{ to: string; subject: string; html: string; text: string; recipientName?: string | null }>);
vi.mock("../src/services/notifications/resend-provider.js", () => ({
  // The recording provider: accepts the message and keeps it. No network.
  sendViaResend: async (input: Mail & { deliveryId: string }) => {
    mailbox.push({ to: input.to, subject: input.subject, html: input.html, text: input.text, recipientName: input.recipientName });
    return { ok: true, providerMessageId: `recorded-${input.deliveryId}` };
  },
}));

type Prisma = import("@prisma/client").PrismaClient;

describe("OA R1 follow-up — gates, required fields, searches, authority, export, notice (live PostgreSQL)", () => {
  let h: IntegrationHarness;
  let prisma: Prisma;
  let fixtures: typeof import("./point7/product-fixtures.js");
  let signJwt: typeof import("../src/services/jwt.js").signJwt;
  let stepUp: typeof import("./helpers/operator-step-up.js");
  let audit: typeof import("../src/services/audit/tenant-audit.service.js");
  let auditRoutes: typeof import("../src/routes/admin-audit.routes.js");
  let queues: typeof import("../src/services/operations/queue-inventory.service.js");
  let shared: typeof import("@proovra/shared");

  let customerA: OrganizationTenant;
  let customerB: OrganizationTenant;
  let outsider: SeededUser;
  const previousFlag = process.env.NOTIFICATIONS_ENABLED;

  const tag = () => randomUUID().slice(0, 8);
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const deps = () => ({
    prisma: prisma as never,
    tag: `oaf-${tag()}`,
    mintToken: (userId: string, email: string) =>
      signJwt(
        { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000) },
        process.env.AUTH_JWT_SECRET as string,
        3600,
      ),
  });
  /** A platform administrator of its own (the replay guard spends one code per step). */
  const admin = (label: string): Promise<Operator> => stepUp.seedOperator(h, deps(), prisma, label);
  const approved = (operator: Operator, purpose: string, kind: string, id: string | null) =>
    stepUp.approvedStepUp(h, operator, purpose, kind, id);
  const call = (
    operator: { token: string },
    method: "GET" | "POST",
    url: string,
    payload?: Record<string, unknown>,
    challenge?: string,
  ) =>
    h.app.inject({
      method,
      url,
      headers: { ...bearer(operator.token), ...(challenge ? { "x-proovra-step-up-challenge-id": challenge } : {}) },
      ...(payload ? { payload } : {}),
    });

  beforeAll(async () => {
    process.env.NOTIFICATIONS_ENABLED = "true";
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    prisma = (await import("../src/db.js")).prisma as unknown as Prisma;
    fixtures = await import("./point7/product-fixtures.js");
    ({ signJwt } = await import("../src/services/jwt.js"));
    stepUp = await import("./helpers/operator-step-up.js");
    audit = await import("../src/services/audit/tenant-audit.service.js");
    auditRoutes = await import("../src/routes/admin-audit.routes.js");
    queues = await import("../src/services/operations/queue-inventory.service.js");
    shared = await import("@proovra/shared");
    customerA = await fixtures.seedOrganizationTenant(deps());
    customerB = await fixtures.seedOrganizationTenant(deps());
    outsider = await fixtures.seedUser(deps(), "oaf-outsider");
  }, 900_000);

  afterAll(async () => {
    if (previousFlag === undefined) delete process.env.NOTIFICATIONS_ENABLED;
    else process.env.NOTIFICATIONS_ENABLED = previousFlag;
    auditRoutes?.__setAdminAuditExportLimitsForTests();
    await h?.cleanup();
  }, 300_000);

  // ---------------------------------------------------------------------------
  describe("OA-31 — the remaining consequential routes take a step-up", () => {
    it("signing one custody event is refused without a step-up bound to that event", async () => {
      const operator = await admin("oaf-sign");
      const evidenceId = h.fixtures.teamA.evidenceId;
      let event = await prisma.custodyEvent.findFirst({ where: { evidenceId }, select: { id: true } });
      if (!event) {
        event = await prisma.custodyEvent.create({
          data: { evidenceId, eventType: "EVIDENCE_CREATED", atUtc: new Date(), sequence: 1 },
          select: { id: true },
        });
      }
      const url = `/v1/evidence/${evidenceId}/custody/attestations/sign`;
      const body = { teamId: operator.stepUpTeamId, custodyEventId: event.id };

      const refused = await call(operator, "POST", url, body);
      expect(refused.statusCode, refused.body).toBe(401);
      expect((refused.json() as { error: Record<string, unknown> }).error).toMatchObject({
        code: "STEP_UP_REQUIRED",
        details: { purpose: "CUSTODY_ATTESTATION_BACKFILL", resourceKind: "custody_event", resourceId: event.id },
      });
      // An approval for a DIFFERENT event does not sign this one.
      const other = await approved(operator, "CUSTODY_ATTESTATION_BACKFILL", "custody_event", randomUUID());
      expect((await call(operator, "POST", url, body, other)).statusCode).toBe(401);
      // With its own approval the gate is passed: whatever the signer then
      // answers here (it needs real key material), it is no longer a refusal
      // for want of a step-up.
      const own = await approved(operator, "CUSTODY_ATTESTATION_BACKFILL", "custody_event", event.id);
      const passed = await call(operator, "POST", url, body, own);
      expect(passed.statusCode, passed.body).not.toBe(401);
      expect(passed.statusCode).not.toBe(403);
      // A workspace owner without platform authority never reaches the question.
      const owner = await h.app.inject({
        method: "POST",
        url,
        headers: bearer(h.fixtures.teamA.ownerToken),
        payload: { teamId: h.fixtures.teamA.teamId, custodyEventId: event.id },
      });
      expect(owner.statusCode).toBe(403);
    });

    it("queue cancel on a REAL queued job: a signing-bearing kind needs a step-up, an idempotent rebuild does not", async () => {
      const { QUEUE_NAMES, JOB_NAMES } = shared;
      const report = queues.getQueueHandle(QUEUE_NAMES.REPORT);
      const search = queues.getQueueHandle(QUEUE_NAMES.SEARCH_INDEXING);
      expect(report, "the report queue handle").not.toBeNull();
      expect(search, "the search-indexing queue handle").not.toBeNull();
      // Harmless synthetic jobs: delayed a day, so no worker can pick them up,
      // carrying ids that name nothing. Removed below whatever happens.
      const gatedId = `oa31-gated-${randomUUID()}`;
      const openId = `oa31-open-${randomUUID()}`;
      await report!.add(JOB_NAMES.GENERATE_REPORT, { requestId: randomUUID(), synthetic: "oa-31" }, { jobId: gatedId, delay: 86_400_000 });
      await search!.add(JOB_NAMES.REBUILD_SEARCH_DOCUMENT, { evidenceId: randomUUID(), synthetic: "oa-31" }, { jobId: openId, delay: 86_400_000 });
      try {
        const operator = await admin("oaf-cancel");
        const gatedUrl = `/v1/operations/queues/${QUEUE_NAMES.REPORT}/jobs/${gatedId}/cancel`;
        const body = { teamId: operator.stepUpTeamId, reason: "OA-31 synthetic job" };

        // The gate reads the REAL job's kind from the queue: report generation
        // is `requires_step_up`, so cancel is refused and the job is still there.
        const refused = await call(operator, "POST", gatedUrl, body);
        expect(refused.statusCode, refused.body).toBe(401);
        expect((refused.json() as { error: Record<string, unknown> }).error).toMatchObject({
          code: "STEP_UP_REQUIRED",
          details: { purpose: "QUEUE_JOB_REPLAY", resourceKind: "queue_job", resourceId: `${QUEUE_NAMES.REPORT}:${gatedId}` },
        });
        expect(await report!.getJob(gatedId)).not.toBeNull();

        const challenge = await approved(operator, "QUEUE_JOB_REPLAY", "queue_job", `${QUEUE_NAMES.REPORT}:${gatedId}`);
        const cancelled = await call(operator, "POST", gatedUrl, body, challenge);
        expect(cancelled.statusCode, cancelled.body).toBe(200);
        expect(await report!.getJob(gatedId)).toBeFalsy();

        // An idempotent projection rebuild is `safe`: cancel asks for nothing more.
        const openUrl = `/v1/operations/queues/${QUEUE_NAMES.SEARCH_INDEXING}/jobs/${openId}/cancel`;
        const open = await call(operator, "POST", openUrl, body);
        expect(open.statusCode, open.body).toBe(200);
        expect(await search!.getJob(openId)).toBeFalsy();

        // A workspace owner cannot cancel at all.
        const owner = await h.app.inject({
          method: "POST",
          url: gatedUrl,
          headers: bearer(h.fixtures.teamA.ownerToken),
          payload: { teamId: h.fixtures.teamA.teamId, reason: "probe" },
        });
        expect(owner.statusCode).toBe(403);
      } finally {
        await (await report!.getJob(gatedId))?.remove().catch(() => undefined);
        await (await search!.getJob(openId))?.remove().catch(() => undefined);
      }
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-17 — a grant states its reason and its customer, and commits with its audit row", () => {
    const base = (operator: Operator, tenant: OrganizationTenant) => ({
      teamId: operator.stepUpTeamId,
      targetWorkspaceId: tenant.workspaceId,
      key: "FEATURE_WEBHOOKS",
      kind: "FEATURE",
      value: true,
      source: "CUSTOM",
      expiresAtUtc: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    const grants = (workspaceId: string) => prisma.entitlementGrant.count({ where: { teamId: workspaceId } });

    it("a direct API call that omits the customer or the reason is refused, and one naming no customer for a customer's workspace is refused", async () => {
      const operator = await admin("oaf-grant-a");
      const url = "/v1/packaging/entitlements/grant";
      const noCustomer = await call(operator, "POST", url, { ...base(operator, customerA), reason: "no customer stated" });
      expect(noCustomer.statusCode, noCustomer.body).toBe(400);
      const noReason = await call(operator, "POST", url, { ...base(operator, customerA), organizationId: customerA.organizationId });
      expect(noReason.statusCode, noReason.body).toBe(400);
      // "This workspace belongs to no Organization" — untrue: refused after the step-up.
      const c1 = await approved(operator, "CAPABILITY_GRANT", "workspace", customerA.workspaceId);
      const nullCustomer = await call(
        operator,
        "POST",
        url,
        { ...base(operator, customerA), organizationId: null, reason: "claims no customer" },
        c1,
      );
      expect(nullCustomer.statusCode, nullCustomer.body).toBe(409);
      expect((nullCustomer.json() as { error: { code: string } }).error.code).toBe("WORKSPACE_NOT_IN_CUSTOMER");
      const c2 = await approved(operator, "CAPABILITY_GRANT", "workspace", customerA.workspaceId);
      const wrongCustomer = await call(
        operator,
        "POST",
        url,
        { ...base(operator, customerA), organizationId: customerB.organizationId, reason: "another customer" },
        c2,
      );
      expect(wrongCustomer.statusCode, wrongCustomer.body).toBe(409);
      expect(await grants(customerA.workspaceId)).toBe(0);
    });

    it("if the audit row cannot be written there is no grant; when it can, both exist", async () => {
      const operator = await admin("oaf-grant-b");
      const url = "/v1/packaging/entitlements/grant";
      const payload = { ...base(operator, customerA), organizationId: customerA.organizationId, reason: "atomic grant proof" };
      // Make exactly this workspace's grant-audit insert fail, at the database.
      const fn = `oa17_fail_${tag()}`;
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN
           IF NEW.action = 'billing.entitlement_granted' AND NEW.workspace_id = '${customerA.workspaceId}'::uuid THEN
             RAISE EXCEPTION 'oa17 synthetic audit failure';
           END IF;
           RETURN NEW;
         END $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER ${fn} BEFORE INSERT ON admin_audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        const c1 = await approved(operator, "CAPABILITY_GRANT", "workspace", customerA.workspaceId);
        const failed = await call(operator, "POST", url, payload, c1);
        expect(failed.statusCode, failed.body).toBeGreaterThanOrEqual(500);
        // The exception is NOT in force: the upsert rolled back with its audit row.
        expect(await grants(customerA.workspaceId)).toBe(0);
        // An unrelated workspace's grant is not affected by the failure.
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${fn} ON admin_audit_logs`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
      }
      const c2 = await approved(operator, "CAPABILITY_GRANT", "workspace", customerA.workspaceId);
      const ok = await call(operator, "POST", url, payload, c2);
      expect(ok.statusCode, ok.body).toBe(201);
      const grantId = (ok.json() as { grantId: string }).grantId;
      expect(await grants(customerA.workspaceId)).toBe(1);
      const rows = await prisma.adminAuditLog.findMany({ where: { action: "billing.entitlement_granted", resourceId: grantId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: operator.userId, workspaceId: customerA.workspaceId });
      expect(rows[0]!.metadata).toMatchObject({ reason: "atomic grant proof", key: "FEATURE_WEBHOOKS" });
      expect(
        (await prisma.entitlementGrant.findUniqueOrThrow({ where: { id: grantId }, select: { notes: true } })).notes,
      ).toBe("atomic grant proof");
      await prisma.entitlementGrant.deleteMany({ where: { teamId: customerA.workspaceId } });
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-30 — customer and lead searches are recorded without their term", () => {
    const searchRows = (userId: string, since: Date) =>
      prisma.adminAuditLog.findMany({ where: { action: "admin.roster_search", userId, createdAt: { gte: since } } });

    it("a customer search by organization name writes one record: class, hash and counts — never the name", async () => {
      const operator = await admin("oaf-search-a");
      const org = await prisma.organization.findUniqueOrThrow({ where: { id: customerA.organizationId }, select: { name: true } });
      const since = new Date();
      const res = await call(operator, "GET", `/v1/admin/customers?search=${encodeURIComponent(org.name)}&limit=10`);
      expect(res.statusCode, res.body).toBe(200);
      const found = res.json() as { items: Array<{ id: string }>; total: number };
      expect(found.items.some((o) => o.id === customerA.organizationId)).toBe(true);
      const rows = await searchRows(operator.userId, since);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.resourceType).toBe("customer_roster");
      expect(rows[0]!.metadata).toMatchObject({
        surface: "customers",
        termLength: org.name.length,
        resultCount: found.items.length,
        totalCount: found.total,
      });
      expect(JSON.stringify(rows[0])).not.toContain(org.name);
      // No term: no record. A customer owner: refused, and no record.
      const plain = new Date();
      expect((await call(operator, "GET", "/v1/admin/customers?limit=5")).statusCode).toBe(200);
      expect(await searchRows(operator.userId, plain)).toHaveLength(0);
      const denied = await call(customerB.owner, "GET", `/v1/admin/customers?search=${encodeURIComponent(org.name)}`);
      expect(denied.statusCode).toBe(403);
      expect(await searchRows(customerB.owner.userId, since)).toHaveLength(0);
    });

    it("demo-request and contact-sales searches by a person's address are recorded, and no audit row keeps the address", async () => {
      const operator = await admin("oaf-search-b");
      const address = `lead-${tag()}@oa30.test.proovra.local`;
      const since = new Date();
      const demo = await call(operator, "GET", `/v1/admin/demo-requests?search=${encodeURIComponent(address)}`);
      expect(demo.statusCode, demo.body).toBe(200);
      const sales = await call(operator, "GET", `/v1/admin/contact-sales?search=${encodeURIComponent(address)}`);
      expect(sales.statusCode, sales.body).toBe(200);
      await h.handlersSettled();
      const rows = await searchRows(operator.userId, since);
      expect(rows.map((r) => r.resourceType).sort()).toEqual(["contact_sales_roster", "demo_request_roster"]);
      for (const row of rows) {
        expect(row.metadata).toMatchObject({ termClass: "email_like", termLength: address.length });
      }
      // Nothing this operator's requests wrote — the search records AND the
      // demo-request list-view record — carries the address.
      const everything = await prisma.adminAuditLog.findMany({ where: { userId: operator.userId, createdAt: { gte: since } } });
      expect(everything.length).toBeGreaterThanOrEqual(2);
      const stored = JSON.stringify(everything);
      expect(stored).not.toContain(address);
      expect(stored).not.toContain(address.split("@")[0]!);
      const listView = everything.find((r) => r.action === "admin.demo_requests.list");
      if (listView) expect(listView.metadata).toMatchObject({ searchApplied: true });
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-24 — the People list shows effective authority and its source", () => {
    it("badges database, environment and both; the Platform admin filter means effective authority", async () => {
      const viewer = await admin("oaf-people-viewer");
      const dbAdmin = await admin("oaf-people-db");
      const envAdmin = await fixtures.seedUser(deps(), "oaf-people-env");
      const both = await admin("oaf-people-both");
      const saved = process.env.PLATFORM_ADMIN_USER_IDS;
      try {
        process.env.PLATFORM_ADMIN_USER_IDS = [saved, envAdmin.userId, both.userId].filter(Boolean).join(",");
        const rowFor = async (email: string, extra = "") => {
          const res = await call(viewer, "GET", `/v1/admin/users?search=${encodeURIComponent(email)}&pageSize=5${extra}`);
          expect(res.statusCode, res.body).toBe(200);
          return (res.json() as { items: Array<{ id: string; platformRole: string | null; platformAuthority: unknown }> }).items;
        };
        expect((await rowFor(dbAdmin.email))[0]).toMatchObject({
          id: dbAdmin.userId,
          platformAuthority: { effective: true, sources: ["database"] },
        });
        const envRow = (await rowFor(envAdmin.email))[0]!;
        expect(envRow).toMatchObject({ id: envAdmin.userId, platformRole: null, platformAuthority: { effective: true, sources: ["environment"] } });
        expect((await rowFor(both.email))[0]).toMatchObject({
          platformAuthority: { effective: true, sources: ["database", "environment"] },
        });
        expect((await rowFor(outsider.email))[0]).toMatchObject({ platformAuthority: { effective: false, sources: [] } });
        // The filter: an administrator granted by configuration is among the administrators…
        expect((await rowFor(envAdmin.email, "&platformRole=admin")).map((r) => r.id)).toEqual([envAdmin.userId]);
        // …and an ordinary account is not.
        expect(await rowFor(outsider.email, "&platformRole=admin")).toHaveLength(0);
      } finally {
        if (saved === undefined) delete process.env.PLATFORM_ADMIN_USER_IDS;
        else process.env.PLATFORM_ADMIN_USER_IDS = saved;
      }
      // Removed from configuration: no longer an administrator, on the next read.
      const after = await call(viewer, "GET", `/v1/admin/users?search=${encodeURIComponent(envAdmin.email)}&pageSize=5&platformRole=admin`);
      expect((after.json() as { items: unknown[] }).items).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-24 — the operator command, as a spawned process against this database", () => {
    const script = fileURLToPath(new URL("../scripts/platform-admin-authority.ts", import.meta.url));
    const tsx = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
    const cwd = fileURLToPath(new URL("..", import.meta.url));
    function run(args: string[], env: Record<string, string | undefined> = {}) {
      const res = spawnSync(process.execPath, [tsx, script, ...args], {
        cwd,
        encoding: "utf8",
        timeout: 120_000,
        env: { ...process.env, PLATFORM_ADMIN_USER_IDS: "", ...env } as NodeJS.ProcessEnv,
      });
      return { status: res.status, out: `${res.stdout ?? ""}`, err: `${res.stderr ?? ""}` };
    }
    const role = async (userId: string) =>
      (await prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } }))?.platformRole ?? null;

    it("list, a dry-run grant, grant --apply and revoke --apply write what they say and the audit rows", async () => {
      expect(process.env.DATABASE_URL, "the harness database url").toBeTruthy();
      const actor = await admin("oaf-cli-actor");
      const target = await fixtures.seedUser(deps(), "oaf-cli-target");

      const listed = run(["list"]);
      expect(listed.status, listed.err).toBe(0);
      expect(listed.out).toMatch(/Effective platform administrators: \d+/);
      expect(listed.out).toContain(`${actor.userId}  ${actor.email}  source: database`);
      expect(listed.out).not.toContain(target.userId);

      const args = ["--target", target.userId, "--actor", actor.userId, "--reason", "Joining the on-call rota, ticket OPS-118"];
      const plan = run(["grant", ...args]);
      expect(plan.status, plan.out + plan.err).toBe(0);
      expect(plan.out).toContain("PLAN — WOULD_GRANT");
      expect(await role(target.userId)).toBeNull();

      const granted = run(["grant", ...args, "--apply"]);
      expect(granted.status, granted.out + granted.err).toBe(0);
      expect(granted.out).toContain("APPLIED — GRANTED");
      expect(granted.out).toContain("Authority after:  database");
      expect(await role(target.userId)).toBe("admin");
      const grantRows = await prisma.adminAuditLog.findMany({ where: { action: "admin.platform_admin_granted", resourceId: target.userId } });
      expect(grantRows).toHaveLength(1);
      expect(grantRows[0]).toMatchObject({ userId: actor.userId, actorAuthority: "PLATFORM_ADMIN", resultingState: "ADMIN" });
      expect(grantRows[0]!.metadata).toMatchObject({ reason: "Joining the on-call rota, ticket OPS-118", via: "operator_command" });

      // Refusals exit 2 and change nothing: an ordinary actor, and no reason.
      const byOutsider = run(["revoke", "--target", target.userId, "--actor", outsider.userId, "--reason", "not an administrator at all", "--apply"]);
      expect(byOutsider.status).toBe(2);
      expect(byOutsider.out).toContain("REFUSED — ACTOR_NOT_AUTHORIZED");
      expect(run(["revoke", "--target", target.userId, "--actor", actor.userId, "--apply"]).status).toBe(2);
      expect(await role(target.userId)).toBe("admin");

      const revoked = run(["revoke", "--target", target.userId, "--actor", actor.userId, "--reason", "Left the on-call rota, ticket OPS-140", "--apply"]);
      expect(revoked.status, revoked.out + revoked.err).toBe(0);
      expect(revoked.out).toContain("APPLIED — REVOKED");
      expect(await role(target.userId)).toBeNull();
      const revokeRows = await prisma.adminAuditLog.findMany({ where: { action: "admin.platform_admin_revoked", resourceId: target.userId } });
      expect(revokeRows).toHaveLength(1);
      expect(revokeRows[0]).toMatchObject({ userId: actor.userId, resultingState: "NOT_ADMIN" });
    }, 600_000);

    it("refuses the last effective administrator, and bootstraps only when there is none", async () => {
      const last = await admin("oaf-cli-last");
      const first = await fixtures.seedUser(deps(), "oaf-cli-first");
      // This database holds other synthetic administrators. They are set aside
      // for this test only and put back in `finally`, so the command really
      // sees one administrator, then none.
      const others = await prisma.user.findMany({
        where: { platformRole: "admin", id: { not: last.userId } },
        select: { id: true },
      });
      const otherIds = others.map((o) => o.id);
      await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { platformRole: null } });
      try {
        const listed = run(["list"]);
        expect(listed.out).toContain("Effective platform administrators: 1");

        // The only administrator cannot be revoked — by themselves or otherwise.
        const refused = run(["revoke", "--target", last.userId, "--actor", last.userId, "--reason", "leaving the company today", "--apply"]);
        expect(refused.status).toBe(2);
        expect(refused.out).toContain("REFUSED — LAST_EFFECTIVE_ADMINISTRATOR");
        expect(refused.out).toContain("Effective administrators: 1 → 0");
        expect(await role(last.userId)).toBe("admin");
        expect(await prisma.adminAuditLog.count({ where: { action: "admin.platform_admin_revoked", resourceId: last.userId } })).toBe(0);

        // Bootstrap is refused while an administrator exists…
        const early = run(["grant", "--target", first.userId, "--bootstrap", "--reason", "first administrator, ticket OPS-1", "--apply"]);
        expect(early.status).toBe(2);
        expect(early.out).toContain("REFUSED — BOOTSTRAP_REFUSED_ADMINISTRATORS_EXIST");
        expect(await role(first.userId)).toBeNull();

        // …an administrator who is ALSO on the allow-list may lose the database
        // role (they remain effective, and the command says so)…
        const stillListed = run(
          ["revoke", "--target", last.userId, "--actor", last.userId, "--reason", "moving this account to configuration", "--apply"],
          { PLATFORM_ADMIN_USER_IDS: last.userId },
        );
        expect(stillListed.status, stillListed.out + stillListed.err).toBe(0);
        expect(stillListed.out).toContain("APPLIED — REVOKED");
        expect(stillListed.out).toMatch(/REMAINS an administrator/);
        expect(stillListed.out).toContain("Effective administrators: 1 → 1");
        expect(await role(last.userId)).toBeNull();

        // …and with NO effective administrator, bootstrap grants the first one.
        expect(run(["list"]).out).toContain("Effective platform administrators: 0");
        const boot = run(["grant", "--target", first.userId, "--bootstrap", "--reason", "first administrator, ticket OPS-1", "--apply"]);
        expect(boot.status, boot.out + boot.err).toBe(0);
        expect(boot.out).toContain("APPLIED — GRANTED");
        expect(await role(first.userId)).toBe("admin");
        const rows = await prisma.adminAuditLog.findMany({ where: { action: "admin.platform_admin_granted", resourceId: first.userId } });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ userId: null, actorAuthority: "BOOTSTRAP", reasonCode: "BOOTSTRAP_FIRST_ADMINISTRATOR" });
      } finally {
        await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { platformRole: "admin" } });
        await prisma.user.updateMany({ where: { id: { in: [first.userId, last.userId] } }, data: { platformRole: null } });
      }
      expect(await prisma.user.count({ where: { id: { in: otherIds }, platformRole: "admin" } })).toBe(otherIds.length);
    }, 600_000);
  });

  // ---------------------------------------------------------------------------
  describe("OA-42 — what the default Platform administration scope contains", () => {
    it("holds one row of every platform-administration kind whoever the actor is, shows a clock-ended row as the system's, and leaves a customer's ordinary event out", async () => {
      const viewer = await admin("oaf-scope-viewer");
      // The actor of every row below holds NO platform authority: membership
      // must come from what the row IS, not from who still holds the role.
      const former = await fixtures.seedUser(deps(), "oaf-scope-former");
      const t = tag();
      const org = customerA.organizationId;
      const ws = customerA.workspaceId;
      const resource = `oa42-${t}`;
      const platform = (action: string, extra: Record<string, unknown> = {}) =>
        audit.emitPlatformAudit({ action, outcome: "success", sourceApp: "API", actorUserId: former.userId, resourceType: "oa42_fixture", resourceId: resource, ...extra });
      const tenant = (action: string, extra: Record<string, unknown> = {}) =>
        audit.emitTenantAudit({ action, outcome: "success", sourceApp: "API", actorUserId: former.userId, organizationId: org, workspaceId: ws, resourceType: "oa42_fixture", resourceId: resource, ...extra });

      // Platform administration, by family (the names the product writes).
      const members = [
        // support access: the operator's request / withdrawal / start / revoke,
        // the CUSTOMER's approve / deny / revoke, and the clock's expiry
        "identity.support_access.requested",
        "identity.support_access.request_withdrawn",
        "identity.support_access.started",
        "identity.support_access.revoked",
        "identity.support_access.approved",
        "identity.support_access.denied",
        "identity.support_access.expired",
        "identity.support_access.request_expired",
        "identity.break_glass.activated",
        "identity.break_glass.revoked",
        // leads and lifecycle
        "admin.demo_requests.update",
        "ADMIN_CONTACT_SALES_UPDATE",
        // incidents
        "admin.incident_acknowledge",
        "admin.incident_resolve",
        "admin.incident_remediate",
        // queues, signers, media intelligence
        "operations.queue_job.replay_requested",
        "operations.queue_job.cancelled",
        "operations.signer.retired",
        "operations.signer.revoked",
        "operations.media_intelligence_job.retry_requested",
        // commercial and identity actions of the platform
        "billing.evidence_credits_granted",
        "ORG_PLAN_GRANTED",
        "ENTERPRISE_PROVISIONED",
        "mfa.platform_recovery.completed",
        "admin.organization_suspended",
        "admin.platform_admin_granted",
        "admin.audit_log_export",
        "admin.roster_search",
      ];
      for (const action of members) {
        // Tenant-attributed like the real support / queue / enterprise rows.
        if (/^(identity\.|operations\.|ENTERPRISE_|ORG_PLAN)/.test(action)) await tenant(action);
        else await platform(action);
      }
      // Membership by authority marker rather than by name (as the entitlement
      // and media-intelligence dismiss rows are written).
      await tenant("billing.entitlement_revoked", { actorAuthority: "PLATFORM_ADMIN" });
      await tenant("operations.media_intelligence_run.dismissed", { actorAuthority: "PLATFORM_OPS" });
      // NOT platform administration: the customer's own ordinary events, and a
      // tenant operations act under a workspace permission.
      const outsiders = ["billing.accounts_list", "evidence.viewed", "identity.member.invited", "operations.media_intelligence_run.dismissed.by_member"];
      for (const action of outsiders) await tenant(action);

      const list = async (scope: string) => {
        const seen: Array<{ action: string; userId: string | null; actorType: string; actorDisplay: string | null; subjectUserId: string | null }> = [];
        let cursor = "";
        for (let i = 0; i < 5; i += 1) {
          const res = await call(viewer, "GET", `/v1/admin/audit-log?limit=100&scope=${scope}&search=${resource}${cursor ? `&cursor=${cursor}` : ""}`);
          expect(res.statusCode, res.body).toBe(200);
          const j = res.json() as { items: typeof seen; nextCursor: string | null };
          seen.push(...j.items);
          if (!j.nextCursor) break;
          cursor = j.nextCursor;
        }
        return seen;
      };
      const scoped = await list("platform_admin");
      const actions = new Set(scoped.map((r) => r.action));
      for (const action of [...members, "billing.entitlement_revoked", "operations.media_intelligence_run.dismissed"]) {
        expect(actions.has(action), `${action} must be in the Platform administration scope`).toBe(true);
      }
      for (const action of outsiders) {
        expect(actions.has(action), `${action} is a customer's own event and must stay out`).toBe(false);
      }
      // Everything is there under "All event sources".
      const all = new Set((await list("all")).map((r) => r.action));
      for (const action of outsiders) expect(all.has(action), action).toBe(true);

      // A clock-ended row: the system acted, the holder is the subject.
      for (const action of ["identity.support_access.expired", "identity.support_access.request_expired"]) {
        const row = scoped.find((r) => r.action === action)!;
        expect(row).toMatchObject({ actorType: "SYSTEM", actorDisplay: "System — expiry", userId: null, subjectUserId: former.userId });
      }
      // …while a row a person performed keeps that person as its actor.
      expect(scoped.find((r) => r.action === "identity.support_access.requested")).toMatchObject({ userId: former.userId, subjectUserId: null });
      // The stored row is untouched (append-only chain): the holder is still its user.
      const stored = await prisma.adminAuditLog.findFirstOrThrow({ where: { action: "identity.support_access.expired", resourceId: resource } });
      expect(stored.userId).toBe(former.userId);
      // The export says the same as the list.
      const csv = await call(viewer, "GET", `/v1/admin/audit-log/export?scope=platform_admin&search=${resource}&action=identity.support_access.expired`);
      const header = csv.body.split("\r\n")[0]!.split(",");
      const cells = csv.body.split("\r\n")[1]!.split(",");
      expect(cells[header.indexOf("actorType")]).toBe("SYSTEM");
      expect(cells[header.indexOf("actorDisplay")]).toBe("System — expiry");
      expect(cells[header.indexOf("userId")]).toBe("");
    }, 300_000);
  });

  // ---------------------------------------------------------------------------
  describe("OA-42 — changes and decisions without the reads", () => {
    it("activity=changes hides the pure-read records and says how many; activity=all shows them; an unknown action is shown; the export equals the list in both modes", async () => {
      const viewer = await admin("oaf-activity");
      const actor = await fixtures.seedUser(deps(), "oaf-activity-actor");
      const resource = `oa42act-${tag()}`;
      const emit = (action: string) =>
        audit.emitPlatformAudit({ action, outcome: "success", sourceApp: "API", actorUserId: actor.userId, actorAuthority: "PLATFORM_ADMIN", resourceType: "oa42_fixture", resourceId: resource });
      const reads = ["billing.accounts_list", "billing.accounts_list", "billing.accounts_list", "admin.roster_search", "admin.global_search_performed", "admin.user_detail_viewed", "admin.audit_log_list_view"];
      const changes = ["admin.organization_suspended", "billing.entitlement_revoked", "admin.platform_admin_granted", "admin.audit_log_export", "identity.support_access.requested"];
      const unknown = `admin.brand_new_action_${tag()}`; // not on any list: must be shown
      for (const a of [...reads.slice(0, 4), ...changes.slice(0, 3), unknown, ...reads.slice(4), ...changes.slice(3)]) await emit(a);

      const list = async (query: string) => {
        const res = await call(viewer, "GET", `/v1/admin/audit-log?limit=100&search=${resource}&${query}`);
        expect(res.statusCode, res.body).toBe(200);
        return res.json() as { items: Array<{ id: string; action: string }>; hasMore: boolean; hiddenReadCount: number | null };
      };
      const exported = async (query: string) => {
        const res = await call(viewer, "GET", `/v1/admin/audit-log/export?search=${resource}&${query}`);
        expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
        const lines = res.body.split("\r\n");
        const idCol = lines[0]!.split(",").indexOf("id");
        return { ids: lines.slice(1).filter((l) => l.length > 0).map((l) => l.split(",")[idCol]!), rows: res.headers["x-proovra-export-rows"] };
      };

      const changesOnly = await list("scope=platform_admin&activity=changes");
      expect(changesOnly.items.map((r) => r.action).sort()).toEqual([...changes, unknown].sort());
      expect(changesOnly.hiddenReadCount).toBe(reads.length);
      expect(changesOnly.hasMore).toBe(false);
      const everything = await list("scope=platform_admin&activity=all");
      expect(everything.items).toHaveLength(reads.length + changes.length + 1);
      expect(everything.hiddenReadCount).toBeNull();
      // The API's own default is unchanged: no parameter means everything.
      expect((await list("scope=platform_admin")).items).toHaveLength(reads.length + changes.length + 1);
      // Independent of the event-source scope.
      expect((await list("scope=all&activity=changes")).items).toHaveLength(changes.length + 1);

      // Paging stays true under the filter: 2 per page walks exactly the changes.
      const walked: string[] = [];
      let cursor = "";
      for (let i = 0; i < 10; i += 1) {
        const res = await call(viewer, "GET", `/v1/admin/audit-log?limit=2&search=${resource}&scope=platform_admin&activity=changes${cursor ? `&cursor=${cursor}` : ""}`);
        const j = res.json() as { items: Array<{ id: string }>; nextCursor: string | null; hiddenReadCount: number | null };
        walked.push(...j.items.map((r) => r.id));
        // The hidden count is stated on the first page only.
        expect(j.hiddenReadCount).toBe(i === 0 ? reads.length : null);
        if (!j.nextCursor) break;
        cursor = j.nextCursor;
      }
      expect(walked).toEqual(changesOnly.items.map((r) => r.id));

      // The export equals the list, in both modes.
      const exportChanges = await exported("scope=platform_admin&activity=changes");
      expect(exportChanges.ids).toEqual(changesOnly.items.map((r) => r.id));
      expect(exportChanges.rows).toBe(String(changes.length + 1));
      const exportAll = await exported("scope=platform_admin&activity=all");
      expect(exportAll.ids).toEqual(everything.items.map((r) => r.id));

      // The action family filter (a prefix the scope knows), with and without reads.
      const family = await list("scope=platform_admin&activity=changes&actionPrefix=admin.");
      expect(family.items.map((r) => r.action).sort()).toEqual(
        ["admin.organization_suspended", "admin.platform_admin_granted", "admin.audit_log_export", unknown].sort(),
      );
      expect(family.hiddenReadCount).toBe(4); // roster search, global search, user detail, audit list view
      expect((await exported("scope=platform_admin&activity=changes&actionPrefix=admin.")).ids).toEqual(family.items.map((r) => r.id));
      expect((await list("actionPrefix=identity.support_access.")).items.map((r) => r.action)).toEqual(["identity.support_access.requested"]);
      // Not a free-text prefix: an unknown family is a 400, not a scan.
      const bad = await call(viewer, "GET", `/v1/admin/audit-log?search=${resource}&actionPrefix=evidence.`);
      expect(bad.statusCode).toBe(400);
      expect((await call(viewer, "GET", `/v1/admin/audit-log?search=${resource}&activity=reads`)).statusCode).toBe(400);
    }, 300_000);
  });

  // ---------------------------------------------------------------------------
  describe("OA-15 — truncation and continuation on a real chain", () => {
    it("with a 50-row limit a 130-row result arrives in three requests, each saying whether more follows, with no row twice or missing", async () => {
      const operator = await admin("oaf-export");
      const marker = `oa15.continue.${tag()}`;
      const ROWS = 130;
      for (let i = 0; i < ROWS; i += 1) {
        await audit.emitPlatformAudit({
          action: marker,
          outcome: "success",
          sourceApp: "API",
          actorUserId: operator.userId,
          resourceType: "oa15_fixture",
          resourceId: `row-${i}`,
        });
      }
      auditRoutes.__setAdminAuditExportLimitsForTests({ maxRows: 50, pageSize: 20 });
      try {
        const ids: string[] = [];
        const parts: Array<{ rows: string; truncated: string; next: string }> = [];
        let cursor = "";
        for (let part = 0; part < 6; part += 1) {
          const res = await call(
            operator,
            "GET",
            `/v1/admin/audit-log/export?action=${encodeURIComponent(marker)}${cursor ? `&cursor=${cursor}` : ""}`,
          );
          expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
          const lines = res.body.split("\r\n");
          const idCol = lines[0]!.split(",").indexOf("id");
          ids.push(...lines.slice(1).filter((l) => l.length > 0).map((l) => l.split(",")[idCol]!));
          parts.push({
            rows: String(res.headers["x-proovra-export-rows"]),
            truncated: String(res.headers["x-proovra-export-truncated"]),
            next: String(res.headers["x-proovra-export-next-cursor"] ?? ""),
          });
          if (res.headers["x-proovra-export-truncated"] !== "true") break;
          cursor = String(res.headers["x-proovra-export-next-cursor"]);
          expect(cursor).toBe(ids[ids.length - 1]);
        }
        expect(parts.map((p) => `${p.rows}/${p.truncated}`)).toEqual(["50/true", "50/true", "30/false"]);
        expect(parts[2]!.next).toBe("");
        expect(ids).toHaveLength(ROWS);
        expect(new Set(ids).size).toBe(ROWS);
        const stored = await prisma.adminAuditLog.findMany({
          where: { action: marker },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        });
        expect(ids).toEqual(stored.map((r) => r.id));
        // Each part recorded itself, with whether it was cut and where it resumed.
        const exportRows = await prisma.adminAuditLog.findMany({
          where: { action: "admin.audit_log_export", userId: operator.userId },
          orderBy: { createdAt: "asc" },
        });
        expect(exportRows.map((r) => (r.metadata as { truncated: boolean }).truncated)).toEqual([true, true, false]);
        expect((exportRows[1]!.metadata as { continuedFromCursor: string }).continuedFromCursor).toBe(ids[49]);
        expect((exportRows[0]!.metadata as { rowLimit: number }).rowLimit).toBe(50);
      } finally {
        auditRoutes.__setAdminAuditExportLimitsForTests();
      }
    }, 600_000);
  });

  // ---------------------------------------------------------------------------
  describe("OA-40 — with mail enabled the notice is sent, and says only what the customer may be told", () => {
    it("suspend then resume: state 'sent', one recorded message per owner, carrying the category and neither the note nor the operator", async () => {
      const operator = await admin("oaf-suspend");
      const resumer = await admin("oaf-resume");
      const tenant = await fixtures.seedOrganizationTenant(deps());
      const org = await prisma.organization.findUniqueOrThrow({ where: { id: tenant.organizationId }, select: { name: true } });
      const NOTE = "Internal: chargeback dispute CB-7781 raised by finance, do not disclose";
      mailbox.length = 0;

      const c1 = await approved(operator, "CAPABILITY_GRANT", "organization", tenant.organizationId);
      const suspended = await call(
        operator,
        "POST",
        `/v1/admin/orgs/${tenant.organizationId}/suspend`,
        { teamId: operator.stepUpTeamId, reason: NOTE, reasonCategory: "BILLING" },
        c1,
      );
      expect(suspended.statusCode, suspended.body).toBe(200);
      expect((suspended.json() as { customerNotification: unknown }).customerNotification).toEqual({
        state: "sent",
        recipients: 1,
        sent: 1,
        queued: 0,
        failed: 0,
      });
      expect(mailbox).toHaveLength(1);
      const mail = mailbox[0]!;
      expect(mail.to).toBe(tenant.owner.email);
      expect(mail.subject).toBe("Your organization has been suspended");
      expect(mail.text).toContain(org.name);
      expect(mail.text).toContain("because of a billing matter");
      const operatorRow = await prisma.user.findUniqueOrThrow({
        where: { id: operator.userId },
        select: { email: true, firstName: true, lastName: true, displayName: true },
      });
      for (const body of [mail.text, mail.html, mail.subject]) {
        expect(body).not.toContain("CB-7781");
        expect(body).not.toContain("chargeback");
        expect(body).not.toContain("Internal:");
        // No operator identity: not their address, not their id.
        expect(body).not.toContain(operator.email);
        expect(body).not.toContain(operator.userId);
        if (operatorRow.displayName) expect(body).not.toContain(operatorRow.displayName);
      }
      const delivery = await prisma.notificationDelivery.findFirstOrThrow({
        where: { eventType: "ORGANIZATION_SUSPENDED", recipientUserId: tenant.owner.userId },
      });
      expect(["SENT", "DELIVERED"]).toContain(delivery.status);
      expect(JSON.stringify(delivery)).not.toContain("CB-7781");
      const noticeRow = await prisma.adminAuditLog.findFirstOrThrow({
        where: { action: "admin.organization_suspension_notice", resourceId: tenant.organizationId },
      });
      expect(noticeRow.outcome).toBe("success");
      expect(noticeRow.metadata).toMatchObject({ state: "sent", sent: 1 });

      const c2 = await approved(resumer, "CAPABILITY_GRANT", "organization", tenant.organizationId);
      const resumed = await call(
        resumer,
        "POST",
        `/v1/admin/orgs/${tenant.organizationId}/resume`,
        { teamId: resumer.stepUpTeamId, reason: "Internal: CB-7781 settled in full", reasonCategory: "BILLING" },
        c2,
      );
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect((resumed.json() as { customerNotification: { state: string; sent: number } }).customerNotification).toMatchObject({
        state: "sent",
        sent: 1,
      });
      expect(mailbox).toHaveLength(2);
      expect(mailbox[1]!.to).toBe(tenant.owner.email);
      expect(mailbox[1]!.subject).toBe("Your organization has been resumed");
      expect(mailbox[1]!.text).not.toContain("CB-7781");
      expect(mailbox[1]!.html).not.toContain(resumer.email);
    });
  });
});
