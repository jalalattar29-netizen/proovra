/**
 * W5 — SUPPORT ACCESS HARDENING (post-release audit PRA-C-02..05), live PostgreSQL.
 *
 * Driven through the real routes with synthetic tenants, and with REAL fault
 * injection: a row trigger that raises on the audit tables for one test
 * organization (or one staff actor) only, so the other suites sharing the CI
 * database are untouched. Every trigger is dropped in a `finally`.
 *
 *   - the emergency start's step-up is bound to the action and the target
 *     organization: another organization, another action, an unbound or a
 *     stale (> 5 min) approval and a reuse are refused;
 *   - a failing audit sink (customer trail or platform trail) leaves NO grant,
 *     no notice, and nothing disclosed;
 *   - a revocation (staff or customer), a denial and an expiry with a failing
 *     audit sink still end access; the owed rows are appended later, once;
 *   - the emergency policy: one live grant per customer, two per operator,
 *     three starts per 24 hours (durable), the cool-down after a customer
 *     revocation or denial, and the second administrator's co-signature;
 *   - who may start or co-sign at all, and personal accounts never;
 *   - what an emergency grant discloses on the roster (titles, never owner
 *     emails) against a customer-approved one, and the disclosure audit that
 *     refuses the page when it cannot be written.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { recordSupportAccessExpiry } from "../src/jobs/platform-maintenance-reconciliation.job.js";
import { clearAllRateLimitBuckets } from "../src/services/rate-limit.js";

import type { IntegrationHarness } from "./integration-harness.js";
import { registerSessionForToken } from "./point7/product-fixtures.js";
import { coverageKit, type CoverageKit, type Person } from "./support/coverage-actors.js";
import { createStepUpCeremony } from "./support/step-up-ceremony.js";

type Prisma = import("@prisma/client").PrismaClient;
type Service = typeof import("../src/services/identity/support-access.service.js");
type RequestService = typeof import("../src/services/identity/support-access-request.service.js");

const REASON = "Customer ticket 7731: export stuck, need record names";
const OUTAGE = "Customer identity provider outage, no administrator reachable";
const START_KIND = "support_access_emergency_start";
const COSIGN_KIND = "support_access_emergency_escalation";

type Customer = {
  orgId: string;
  w1: string;
  owner: Person;
  admin: Person;
  member: Person;
  record: string;
  title: string;
  ownerEmail: string;
};

describe("W5 support access: audited grants, bound step-up, emergency policy, minimal disclosure", () => {
  let h: IntegrationHarness;
  let prisma: Prisma;
  let kit: CoverageKit;
  let service: Service;
  let requests: RequestService;
  let stepUp: ReturnType<typeof createStepUpCeremony>;
  let fixtures: typeof import("./point7/product-fixtures.js");
  let deps: () => Parameters<typeof import("./point7/product-fixtures.js")["seedOrganizationTenant"]>[0];
  let anchor: string;
  let staffNoMfa: Person;

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    prisma = (await import("../src/db.js")).prisma as unknown as Prisma;
    kit = await coverageKit(h);
    service = await import("../src/services/identity/support-access.service.js");
    requests = await import("../src/services/identity/support-access-request.service.js");
    fixtures = await import("./point7/product-fixtures.js");
    const { signJwt } = await import("../src/services/jwt.js");
    stepUp = createStepUpCeremony({
      prisma,
      inject: (o) => h.app.inject({ method: o.method, url: o.url, headers: o.headers, payload: o.payload as never }) as never,
    });
    deps = () => ({
      prisma: prisma as never,
      tag: `w5-${kit.tag()}`,
      mintToken: (userId: string, email: string) =>
        signJwt(
          { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000), mfaAt: Math.floor(Date.now() / 1000) },
          process.env.AUTH_JWT_SECRET as string,
          3600,
        ),
    });
    anchor = h.fixtures.teamA.teamId;
    staffNoMfa = await staffMember(false);
  }, 900_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 300_000);

  beforeEach(async () => {
    await clearAllRateLimitBuckets();
  });

  // ---------------------------------------------------------------------------
  // Actors and helpers
  // ---------------------------------------------------------------------------

  async function staffMember(mfaVerified = true): Promise<Person> {
    const p = await kit.person(anchor, "ADMIN", { mfaVerified });
    await prisma.user.update({ where: { id: p.id }, data: { platformRole: "admin" } });
    await registerSessionForToken(deps(), p.id, p.token);
    return p;
  }

  /** A fresh ORGANIZATION customer with an owner, an administrator, a member and one record. */
  async function freshCustomer(): Promise<Customer> {
    const c = await fixtures.seedOrganizationTenant(deps());
    const orgPerson = async (role: string): Promise<Person> => {
      const p = await kit.person(c.workspaceId, "MEMBER");
      await prisma.organizationMembership.create({ data: { organizationId: c.organizationId, userId: p.id, role: role as never } });
      return p;
    };
    const title = `w5-title-${kit.tag()}`;
    const record = (
      await prisma.evidence.create({
        data: {
          title,
          type: "PHOTO",
          status: "CREATED",
          verificationStatus: "FAILED",
          teamId: c.workspaceId,
          organizationId: c.organizationId,
          ownerUserId: c.owner.userId,
        } as never,
        select: { id: true },
      })
    ).id;
    return {
      orgId: c.organizationId,
      w1: c.workspaceId,
      owner: { id: c.owner.userId, email: c.owner.email, token: c.owner.token },
      admin: await orgPerson("ORG_ADMIN"),
      member: await orgPerson("ORG_MEMBER"),
      record,
      title,
      ownerEmail: c.owner.email,
    };
  }

  async function freshChallenge(who: Person, teamId: string, purpose: string, resourceKind?: string, resourceId?: string) {
    // The step-up start limiter counts recent challenges; age the old ones out.
    await prisma.stepUpChallenge.updateMany({
      where: { initiatedByUserId: who.id },
      data: { createdAt: new Date(Date.now() - 86_400_000) },
    });
    return stepUp.approvedHeader({
      token: who.token,
      userId: who.id,
      teamId,
      purpose,
      ...(resourceKind ? { resourceKind } : {}),
      ...(resourceId ? { resourceId } : {}),
    });
  }
  /** The step-up the emergency start spends: this action, this organization. */
  const startStepUp = (who: Person, orgId: string) =>
    freshChallenge(who, anchor, "ORG_SECURITY_POLICY_UPDATE", START_KIND, orgId);
  const cosignStepUp = (who: Person, orgId: string) =>
    freshChallenge(who, anchor, "ORG_SECURITY_POLICY_UPDATE", COSIGN_KIND, orgId);

  async function start(
    who: Person,
    orgId: string,
    extra: Record<string, unknown> = {},
    headers?: Record<string, string>,
  ) {
    return kit.call(
      "POST",
      "/v1/support-access/start",
      who,
      { teamId: anchor, organizationId: orgId, reason: REASON, customerApprovalUnavailableReason: OUTAGE, ...extra },
      headers ?? (await startStepUp(who, orgId)),
    );
  }
  async function started(who: Person, orgId: string, extra: Record<string, unknown> = {}): Promise<string> {
    const res = await start(who, orgId, extra);
    expect(res.statusCode, res.body).toBe(200);
    return res.json().grant.id as string;
  }
  async function cosign(approver: Person, orgId: string, operatorUserId: string, reason = "Production incident 88, customer admins unreachable by phone") {
    return kit.call(
      "POST",
      "/v1/support-access/emergency/escalations",
      approver,
      { teamId: anchor, organizationId: orgId, operatorUserId, reason },
      await cosignStepUp(approver, orgId),
    );
  }

  const row = (id: string) => prisma.supportAccessGrant.findUniqueOrThrow({ where: { id } });
  const grantsOf = (orgId: string) => prisma.supportAccessGrant.findMany({ where: { organizationId: orgId } });
  const platformActions = async (grantId: string) =>
    (
      await prisma.adminAuditLog.findMany({
        where: { action: { startsWith: "identity.support_access." }, OR: [{ resourceId: grantId }, { metadata: { path: ["grantId"], equals: grantId } }] },
        select: { action: true },
      })
    ).map((r) => r.action);
  const customerEvents = async (orgId: string, grantId: string) =>
    (
      await prisma.organizationAuditEvent.findMany({
        where: { organizationId: orgId, targetId: grantId },
        select: { eventType: true },
      })
    ).map((r) => r.eventType);

  type RosterItem = { id: string; title: string | null; ownerEmail: string | null; recordDetailWithheld: boolean; ownerEmailWithheld?: boolean };
  async function rosterItem(who: Person, c: Customer): Promise<RosterItem> {
    const res = await kit.call("GET", `/v1/admin/evidence-health/records?signal=VERIFICATION_FAILED&teamId=${c.w1}&limit=200`, who);
    expect(res.statusCode, res.body).toBe(200);
    const item = (res.json().items as RosterItem[]).find((i) => i.id === c.record);
    expect(item, "the record is on the roster either way").toBeDefined();
    return item!;
  }
  const disclosed = async (who: Person, c: Customer) => !(await rosterItem(who, c)).recordDetailWithheld;

  /**
   * REAL FAULT INJECTION: a BEFORE INSERT trigger that raises on `table` for
   * rows matching `condition` (always narrowed to this test's own ids). Returns
   * the remover; callers drop it in `finally`.
   */
  async function failInserts(table: "organization_audit_events" | "admin_audit_logs", condition: string): Promise<() => Promise<void>> {
    const name = `w5_fault_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'w5 injected audit failure'; END $f$`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE INSERT ON "${table}" FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION ${name}()`,
    );
    return async () => {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "${table}"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}()`);
    };
  }
  const forOrg = (orgId: string) => `NEW.organization_id = '${orgId}'::uuid`;

  // ---------------------------------------------------------------------------
  // PRA-C-02 — the step-up is bound to the action and the organization
  // ---------------------------------------------------------------------------

  it("the emergency start spends only a fresh step-up for THIS action on THIS organization, once", async () => {
    const staff = await staffMember();
    const a = await freshCustomer();
    const b = await freshCustomer();

    const forOther = await start(staff, a.orgId, {}, await startStepUp(staff, b.orgId));
    expect(forOther.statusCode, forOther.body).toBe(401);
    expect(forOther.json().error.code).toBe("STEP_UP_REQUIRED");
    // The refusal names the binding the client must mint.
    expect(forOther.json().error.details).toMatchObject({ resourceKind: START_KIND, resourceId: a.orgId });

    const unbound = await start(staff, a.orgId, {}, await freshChallenge(staff, anchor, "ORG_SECURITY_POLICY_UPDATE"));
    expect(unbound.statusCode, unbound.body).toBe(401);

    const otherAction = await start(staff, a.orgId, {}, await cosignStepUp(staff, a.orgId));
    expect(otherAction.statusCode, otherAction.body).toBe(401);

    const stale = await startStepUp(staff, a.orgId);
    await prisma.stepUpChallenge.update({
      where: { id: stale["x-proovra-step-up-challenge-id"]! },
      data: { approvedAtUtc: new Date(Date.now() - 6 * 60_000) },
    });
    const expired = await start(staff, a.orgId, {}, stale);
    expect(expired.statusCode, expired.body).toBe(401);
    expect(await grantsOf(a.orgId)).toHaveLength(0);

    const good = await startStepUp(staff, a.orgId);
    const ok = await start(staff, a.orgId, {}, good);
    expect(ok.statusCode, ok.body).toBe(200);
    // Spent: the same approval does not start a second grant, here or elsewhere.
    await kit.call("POST", "/v1/support-access/revoke", staff, { grantId: ok.json().grant.id });
    const reuse = await start(staff, a.orgId, {}, good);
    expect(reuse.statusCode, reuse.body).toBe(401);
    expect(await grantsOf(a.orgId)).toHaveLength(1);
    expect(await grantsOf(b.orgId)).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // PRA-C-03 — no trail, no grant; containment never waits on a trail
  // ---------------------------------------------------------------------------

  it("a failing customer-trail or platform-trail write leaves no grant, no notice and nothing disclosed", async () => {
    const staff = await staffMember();
    const c = await freshCustomer();
    for (const table of ["organization_audit_events", "admin_audit_logs"] as const) {
      const header = await startStepUp(staff, c.orgId);
      const drop = await failInserts(table, forOrg(c.orgId));
      try {
        const res = await start(staff, c.orgId, {}, header);
        expect(res.statusCode, `${table}: ${res.body}`).toBe(503);
        expect(res.json().error.code).toBe("SUPPORT_ACCESS_FAILED");
        expect(res.body).not.toContain("w5 injected");
      } finally {
        await drop();
      }
      expect(await grantsOf(c.orgId), `a grant survived a failing ${table}`).toHaveLength(0);
      expect(
        await prisma.notificationDelivery.count({
          where: { eventType: "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL", recipientUserId: { in: [c.owner.id, c.admin.id] } },
        }),
      ).toBe(0);
      expect(await disclosed(staff, c)).toBe(false);
    }
    // With the sinks healthy the same start succeeds, with both trails.
    const id = await started(staff, c.orgId);
    expect(await customerEvents(c.orgId, id)).toContain("ORG_SUPPORT_ACCESS_STARTED");
    expect(await platformActions(id)).toContain("identity.support_access.started");
  });

  it("revocation by staff and by the customer ends access even when the audit sinks fail; the owed rows are appended once, later", async () => {
    const staff = await staffMember();
    const c1 = await freshCustomer();
    const g1 = await started(staff, c1.orgId);
    expect(await disclosed(staff, c1)).toBe(true);
    let drop = await failInserts("organization_audit_events", forOrg(c1.orgId));
    try {
      const res = await kit.call("POST", "/v1/support-access/revoke", staff, { grantId: g1 });
      expect(res.statusCode, res.body).toBe(200);
    } finally {
      await drop();
    }
    const revoked = await row(g1);
    expect(revoked.status).toBe("REVOKED");
    expect(revoked.auditOwedSinceUtc).not.toBeNull();
    expect(await disclosed(staff, c1)).toBe(false);
    expect(await customerEvents(c1.orgId, g1)).not.toContain("ORG_SUPPORT_ACCESS_REVOKED");

    const c2 = await freshCustomer();
    const g2 = await started(staff, c2.orgId);
    drop = await failInserts("admin_audit_logs", forOrg(c2.orgId));
    try {
      const res = await kit.call("POST", `/v1/support-access/customer/requests/${g2}/revoke`, c2.owner, {});
      expect(res.statusCode, res.body).toBe(200);
    } finally {
      await drop();
    }
    expect((await row(g2)).status).toBe("REVOKED");
    expect((await row(g2)).endedBySide).toBe("CUSTOMER");
    expect(await disclosed(staff, c2)).toBe(false);

    // The sweep's step appends what is owed: both trails, exactly once.
    for (const g of [g1, g2]) {
      const settled = await service.settleOwedSupportAccessAudits({ grantId: g, strict: true }, prisma);
      expect(settled).toEqual({ settled: 1, failed: 0 });
      const again = await service.settleOwedSupportAccessAudits({ grantId: g, strict: true }, prisma);
      expect(again.settled).toBe(0);
      expect((await row(g)).auditOwedSinceUtc).toBeNull();
    }
    expect((await customerEvents(c1.orgId, g1)).filter((e) => e === "ORG_SUPPORT_ACCESS_REVOKED")).toHaveLength(1);
    expect((await platformActions(g1)).filter((a) => a === "identity.support_access.revoked")).toHaveLength(1);
    expect((await customerEvents(c2.orgId, g2)).filter((e) => e === "ORG_SUPPORT_ACCESS_REVOKED")).toHaveLength(1);
    expect((await platformActions(g2)).filter((a) => a === "identity.support_access.revoked")).toHaveLength(1);
  });

  it("expiry ends access at the instant; a failing sink defers the trail rows, never the status", async () => {
    const staff = await staffMember();
    const c = await freshCustomer();
    const g = await started(staff, c.orgId);
    await prisma.supportAccessGrant.update({ where: { id: g }, data: { expiresAtUtc: new Date(Date.now() - 1000) } });
    // Enforcement is the clock: nothing is disclosed before any sweep runs.
    expect((await row(g)).status).toBe("ACTIVE");
    expect(await disclosed(staff, c)).toBe(false);
    const drop = await failInserts("organization_audit_events", forOrg(c.orgId));
    try {
      await expect(requests.sweepExpiredSupportAccess({ grantId: g, strict: true }, prisma)).rejects.toMatchObject({
        code: "SUPPORT_ACCESS_AUDIT_DEFERRED",
      });
    } finally {
      await drop();
    }
    expect((await row(g)).status).toBe("EXPIRED");
    expect((await row(g)).auditOwedSinceUtc).not.toBeNull();
    const summary = await recordSupportAccessExpiry(
      () => Promise.resolve(0),
      (i) => service.settleOwedSupportAccessAudits({ ...i, grantId: g }, prisma),
    );
    expect(summary).toEqual({ recorded: 0, owedAuditsSettled: 1 });
    expect(await customerEvents(c.orgId, g)).toContain("ORG_SUPPORT_ACCESS_EXPIRED");
    expect(await platformActions(g)).toContain("identity.support_access.expired");
  });

  it("a customer denial stands when the audit sink fails", async () => {
    const staff = await staffMember();
    const c = await freshCustomer();
    const asked = await kit.call(
      "POST",
      "/v1/support-access/requests",
      staff,
      { teamId: anchor, organizationId: c.orgId, reason: REASON, durationMinutes: 60 },
      await freshChallenge(staff, anchor, "ORG_SECURITY_POLICY_UPDATE"),
    );
    expect(asked.statusCode, asked.body).toBe(201);
    const id = asked.json().request.id as string;
    const drop = await failInserts("organization_audit_events", forOrg(c.orgId));
    try {
      const denied = await kit.call("POST", `/v1/support-access/customer/requests/${id}/deny`, c.owner, {});
      expect(denied.statusCode, denied.body).toBe(200);
    } finally {
      await drop();
    }
    expect((await row(id)).status).toBe("DENIED");
    expect((await row(id)).auditOwedSinceUtc).not.toBeNull();
    expect((await service.settleOwedSupportAccessAudits({ grantId: id, strict: true }, prisma)).settled).toBe(1);
    expect(await customerEvents(c.orgId, id)).toContain("ORG_SUPPORT_ACCESS_DENIED");
  });

  // ---------------------------------------------------------------------------
  // PRA-C-02 — the emergency policy
  // ---------------------------------------------------------------------------

  it("duration: 2 hours by default, never more than 4; read-only only", async () => {
    const staff = await staffMember();
    const c = await freshCustomer();
    const before = Date.now();
    const g = await started(staff, c.orgId);
    const stored = await row(g);
    expect(stored.accessLevel).toBe("READ_ONLY");
    expect(stored.expiresAtUtc.getTime() - before).toBeGreaterThan(2 * 3_600_000 - 60_000);
    expect(stored.expiresAtUtc.getTime() - before).toBeLessThanOrEqual(2 * 3_600_000 + 60_000);
    await kit.call("POST", "/v1/support-access/revoke", staff, { grantId: g });

    const tooLong = await start(staff, c.orgId, { durationMinutes: 300 });
    expect(tooLong.statusCode, tooLong.body).toBe(400);
    const elevated = await start(staff, c.orgId, { accessLevel: "ELEVATED" });
    expect(elevated.statusCode, elevated.body).toBe(400);
    expect(elevated.json().error.code).toBe("SUPPORT_ACCESS_LEVEL_UNSUPPORTED");
    const short = await started(staff, c.orgId, { durationMinutes: 30 });
    expect((await row(short)).expiresAtUtc.getTime() - Date.now()).toBeLessThanOrEqual(30 * 60_000);
  });

  it("concurrent starts: one live emergency grant per customer, two per operator", async () => {
    const one = await staffMember();
    const two = await staffMember();
    const c = await freshCustomer();
    const [h1, h2] = [await startStepUp(one, c.orgId), await startStepUp(two, c.orgId)];
    const raced = await Promise.all([start(one, c.orgId, {}, h1), start(two, c.orgId, {}, h2)]);
    const codes = raced.map((r) => r.statusCode).sort();
    expect(codes, raced.map((r) => r.body).join(" | ")).toEqual([200, 409]);
    const refused = raced.find((r) => r.statusCode === 409)!;
    expect(refused.json().error.code).toBe("SUPPORT_ACCESS_EMERGENCY_ORGANIZATION_LIMIT");
    expect((await grantsOf(c.orgId)).filter((g) => g.status === "ACTIVE")).toHaveLength(1);

    const operator = await staffMember();
    const [x, y, z] = [await freshCustomer(), await freshCustomer(), await freshCustomer()];
    await started(operator, x.orgId);
    await started(operator, y.orgId);
    const third = await start(operator, z.orgId);
    expect(third.statusCode, third.body).toBe(409);
    expect(third.json().error.code).toBe("SUPPORT_ACCESS_EMERGENCY_OPERATOR_LIMIT");
  });

  it("three emergency starts per operator and per customer in 24 hours, counted from the stored rows", async () => {
    const operator = await staffMember();
    const c = await freshCustomer();
    // Three ended emergency grants by this operator in the window (another
    // replica, a restart: the count is the rows, not a process counter).
    for (let i = 0; i < 3; i += 1) {
      await prisma.supportAccessGrant.create({
        data: {
          supportUserId: operator.id,
          organizationId: (await freshCustomer()).orgId,
          reason: REASON,
          status: "REVOKED",
          revokedAtUtc: new Date(),
          startedAtUtc: new Date(Date.now() - 3_600_000),
          expiresAtUtc: new Date(Date.now() + 3_600_000),
          approvalBasis: "EMERGENCY_NO_APPROVER",
          endedBySide: "OPERATOR",
        },
      });
    }
    const limited = await start(operator, c.orgId);
    expect(limited.statusCode, limited.body).toBe(429);
    expect(limited.json().error.code).toBe("SUPPORT_ACCESS_EMERGENCY_RATE_LIMITED");
    // The customer's own budget: three starts by others in the window.
    const d = await freshCustomer();
    for (let i = 0; i < 3; i += 1) {
      await prisma.supportAccessGrant.create({
        data: {
          supportUserId: (await staffMember()).id,
          organizationId: d.orgId,
          reason: REASON,
          status: "EXPIRED",
          startedAtUtc: new Date(Date.now() - 7_200_000),
          expiresAtUtc: new Date(Date.now() - 3_600_000),
          approvalBasis: "EMERGENCY_NO_APPROVER",
        },
      });
    }
    const orgLimited = await start(await staffMember(), d.orgId);
    expect(orgLimited.statusCode, orgLimited.body).toBe(429);
  });

  it("after the customer revokes, no immediate restart; a second administrator's co-signature, used once, lifts the cool-down", async () => {
    const operator = await staffMember();
    const second = await staffMember();
    const c = await freshCustomer();
    const g = await started(operator, c.orgId);
    expect((await kit.call("POST", `/v1/support-access/customer/requests/${g}/revoke`, c.owner, {})).statusCode).toBe(200);

    const again = await start(operator, c.orgId);
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json().error.code).toBe("SUPPORT_ACCESS_EMERGENCY_COOLDOWN");
    // A colleague without co-signature is refused the same way.
    expect((await start(second, c.orgId)).statusCode).toBe(409);

    // Nobody co-signs their own start; the co-signature needs its own bound step-up.
    const self = await cosign(operator, c.orgId, operator.id);
    expect(self.statusCode, self.body).toBe(403);
    expect(self.json().error.code).toBe("SUPPORT_ACCESS_ESCALATION_SELF");
    const unboundCosign = await kit.call(
      "POST",
      "/v1/support-access/emergency/escalations",
      second,
      { teamId: anchor, organizationId: c.orgId, operatorUserId: operator.id, reason: "Production incident 88, customer admins unreachable" },
      await startStepUp(second, c.orgId),
    );
    expect(unboundCosign.statusCode, unboundCosign.body).toBe(401);
    const shortReason = await cosign(second, c.orgId, operator.id, "too short");
    expect(shortReason.statusCode).toBe(400);

    const co = await cosign(second, c.orgId, operator.id);
    expect(co.statusCode, co.body).toBe(201);
    const escalationId = co.json().escalation.id as string;
    expect(await prisma.adminAuditLog.count({ where: { action: "identity.support_access.emergency_escalation_cosigned", resourceId: escalationId } })).toBe(1);

    // Only the named operator can spend it.
    const stolen = await start(second, c.orgId, { escalationId });
    expect(stolen.statusCode, stolen.body).toBe(403);
    expect(stolen.json().error.code).toBe("SUPPORT_ACCESS_ESCALATION_INVALID");

    const ok = await start(operator, c.orgId, { escalationId });
    expect(ok.statusCode, ok.body).toBe(200);
    const id = ok.json().grant.id as string;
    expect(ok.json().grant.escalationId).toBe(escalationId);
    expect((await row(id)).escalationId).toBe(escalationId);
    const customerRow = await prisma.organizationAuditEvent.findFirstOrThrow({
      where: { organizationId: c.orgId, targetId: id, eventType: "ORG_SUPPORT_ACCESS_STARTED" },
      select: { metadata: true },
    });
    expect(customerRow.metadata).toMatchObject({ escalationId, escalationApprovedByUserId: second.id });
    const used = await prisma.supportAccessEscalation.findUniqueOrThrow({ where: { id: escalationId } });
    expect(used.consumedGrantId).toBe(id);

    // Spent: after this grant ends, the same co-signature opens nothing.
    await kit.call("POST", "/v1/support-access/revoke", operator, { grantId: id });
    const reuse = await start(operator, c.orgId, { escalationId });
    expect(reuse.statusCode, reuse.body).toBe(403);
    expect(reuse.json().error.code).toBe("SUPPORT_ACCESS_ESCALATION_INVALID");
  });

  it("a customer denial starts the same cool-down", async () => {
    const operator = await staffMember();
    const c = await freshCustomer();
    const asked = await kit.call(
      "POST",
      "/v1/support-access/requests",
      operator,
      { teamId: anchor, organizationId: c.orgId, reason: REASON, durationMinutes: 60 },
      await freshChallenge(operator, anchor, "ORG_SECURITY_POLICY_UPDATE"),
    );
    expect(asked.statusCode, asked.body).toBe(201);
    expect((await kit.call("POST", `/v1/support-access/customer/requests/${asked.json().request.id}/deny`, c.admin, {})).statusCode).toBe(200);
    const res = await start(operator, c.orgId);
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json().error.code).toBe("SUPPORT_ACCESS_EMERGENCY_COOLDOWN");
  });

  // ---------------------------------------------------------------------------
  // Who, and never a personal account
  // ---------------------------------------------------------------------------

  it("only verified platform staff start or co-sign; customer roles and an unverified session are concealed-denied with nothing written", async () => {
    const staff = await staffMember();
    const c = await freshCustomer();
    const body = { teamId: anchor, organizationId: c.orgId, reason: REASON, customerApprovalUnavailableReason: OUTAGE };
    const cosignBody = { teamId: anchor, organizationId: c.orgId, operatorUserId: staff.id, reason: "Production incident 88, customer admins unreachable" };
    for (const who of [c.owner, c.admin, c.member, staffNoMfa]) {
      const s = await kit.call("POST", "/v1/support-access/start", who, body);
      expect(s.statusCode, s.body).toBe(404);
      const e = await kit.call("POST", "/v1/support-access/emergency/escalations", who, cosignBody);
      expect(e.statusCode, e.body).toBe(404);
    }
    expect((await kit.call("POST", "/v1/support-access/start", null, body)).statusCode).toBe(401);
    expect(await grantsOf(c.orgId)).toHaveLength(0);
    expect(await prisma.supportAccessEscalation.count({ where: { organizationId: c.orgId } })).toBe(0);
  });

  it("a personal (SYSTEM) account is refused by the emergency start and by the co-signature", async () => {
    const staff = await staffMember();
    const second = await staffMember();
    const p = h.fixtures.personal;
    const personalOrg = (await prisma.team.findUniqueOrThrow({ where: { id: p.teamId }, select: { organizationId: true } })).organizationId!;
    const before = await prisma.supportAccessGrant.count({ where: { organizationId: personalOrg } });
    const res = await start(staff, personalOrg);
    expect(res.statusCode, res.body).toBe(403);
    expect(res.json().error.code).toBe("SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED");
    const co = await kit.call(
      "POST",
      "/v1/support-access/emergency/escalations",
      second,
      { teamId: anchor, organizationId: personalOrg, operatorUserId: staff.id, reason: "Production incident 88, customer admins unreachable" },
    );
    expect(co.statusCode, co.body).toBe(403);
    expect(await prisma.supportAccessGrant.count({ where: { organizationId: personalOrg } })).toBe(before);
  });

  // ---------------------------------------------------------------------------
  // PRA-C-05 / PRA-C-04 — disclosure and notices
  // ---------------------------------------------------------------------------

  it("an emergency grant shows titles but never an owner's email; a customer-approved grant shows both; the notices are queued with the grant", async () => {
    const staff = await staffMember();
    const c = await freshCustomer();
    const before = await rosterItem(staff, c);
    expect(before).toMatchObject({ recordDetailWithheld: true, title: null, ownerEmail: null });

    const res = await start(staff, c.orgId);
    expect(res.statusCode, res.body).toBe(200);
    const g = res.json().grant.id as string;
    const notification = res.json().notification as { approvers: number; enqueued: number; failed: boolean; sent: number; retrying: number; undeliverable: number; switchedOff: number };
    expect(notification).toMatchObject({ approvers: 2, failed: false });
    // Every approver is accounted for: queued (then sent, retrying or refused),
    // or recorded as not sent because this deployment switches email off.
    expect(notification.enqueued + notification.switchedOff).toBe(2);
    expect(notification.sent + notification.retrying + notification.undeliverable).toBe(notification.enqueued);
    expect(
      await prisma.notificationDelivery.count({
        where: { eventType: "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL", recipientUserId: { in: [c.owner.id, c.admin.id] } },
      }),
    ).toBe(2);

    const emergency = await rosterItem(staff, c);
    expect(emergency).toMatchObject({ recordDetailWithheld: false, title: c.title, ownerEmail: null, ownerEmailWithheld: true });
    const search = await kit.call("GET", `/v1/admin/search?q=${encodeURIComponent(c.title)}&types=evidence`, staff);
    expect(search.statusCode, search.body).toBe(200);
    expect(search.body).toContain(c.title);
    expect(search.body).not.toContain(c.ownerEmail);
    await kit.call("POST", "/v1/support-access/revoke", staff, { grantId: g });

    // The same record under the customer's approval.
    const asked = await kit.call(
      "POST",
      "/v1/support-access/requests",
      staff,
      { teamId: anchor, organizationId: c.orgId, reason: REASON, durationMinutes: 60 },
      await freshChallenge(staff, anchor, "ORG_SECURITY_POLICY_UPDATE"),
    );
    const id = asked.json().request.id as string;
    const approved = await kit.call(
      "POST",
      `/v1/support-access/customer/requests/${id}/approve`,
      c.owner,
      { organizationId: c.orgId, teamId: null, accessLevel: "READ_ONLY", durationSeconds: 3600 },
      await freshChallenge(c.owner, c.w1, "ORG_SECURITY_POLICY_UPDATE", "support_access_grant", id),
    );
    expect(approved.statusCode, approved.body).toBe(200);
    expect(await rosterItem(staff, c)).toMatchObject({ title: c.title, ownerEmail: c.ownerEmail, ownerEmailWithheld: false });

    // A disclosure that cannot be audited is not shown.
    const drop = await failInserts("admin_audit_logs", `NEW.user_id = '${staff.id}' AND NEW.action = 'admin.evidence_records_listed'`);
    try {
      const refused = await kit.call("GET", `/v1/admin/evidence-health/records?signal=VERIFICATION_FAILED&teamId=${c.w1}&limit=200`, staff);
      expect(refused.statusCode, refused.body).toBe(503);
      expect(refused.body).not.toContain(c.title);
      expect(refused.body).not.toContain(c.ownerEmail);
    } finally {
      await drop();
    }
  });
});
