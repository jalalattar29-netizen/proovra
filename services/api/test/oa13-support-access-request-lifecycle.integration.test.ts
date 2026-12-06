/**
 * OA-13 — SUPPORT ACCESS: REQUEST → APPROVE / DENY → REVOKE → EXPIRE (live PostgreSQL).
 *
 * The finding: on /admin/support-access the customer "approval" was a user id
 * the operator typed. This suite drives the lifecycle that replaced it through
 * the real routes, with real synthetic tenants:
 *
 *   - a platform operator (second-factor session, step-up) asks for access to
 *     one customer, with a scope, a reason and a duration;
 *   - an owner of THAT customer approves it in their own session; an unrelated
 *     tenant's owner, a plain member and an auditor of the same customer, a
 *     second operator and the requesting operator cannot;
 *   - the approval is of the exact terms requested;
 *   - the customer can deny, and can revoke; the operator can withdraw and
 *     revoke; the clock ends both a request and a grant;
 *   - the endpoint that honours a grant (the staff evidence roster: record
 *     title and owner email) refuses before approval, discloses after, and
 *     refuses again after revocation and after expiry — on the next request;
 *   - every transition is on the platform trail and on the customer's trail,
 *     and neither they, nor the notices, nor the process output carry the
 *     support-context token or a record title.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { clearAllRateLimitBuckets, withLease } from "../src/services/rate-limit.js";
import {
  recordSupportAccessExpiry,
  runPlatformMaintenanceSweep,
} from "../src/jobs/platform-maintenance-reconciliation.job.js";

import type { IntegrationHarness } from "./integration-harness.js";
import { registerSessionForToken } from "./point7/product-fixtures.js";
import { coverageKit, type CoverageKit, type Person } from "./support/coverage-actors.js";
import { createStepUpCeremony } from "./support/step-up-ceremony.js";

type Prisma = import("@prisma/client").PrismaClient;

const REASON = "Customer ticket 9113: export stuck, need record names";

describe("OA-13 support access: request, customer approval, revoke, expiry", () => {
  let h: IntegrationHarness;
  let prisma: Prisma;
  let kit: CoverageKit;
  let stepUp: ReturnType<typeof createStepUpCeremony>;

  let customer: {
    orgId: string;
    w1: string;
    w2: string;
    owner: Person;
    admin: Person;
    member: Person;
    auditor: Person;
    title1: string;
    title2: string;
    record1: string;
    record2: string;
    ownerEmail: string;
  };
  let other: { orgId: string; w3: string; owner: Person };
  let staff: Person;
  let colleague: Person;
  let staffNoMfa: Person;
  let anchor: string;

  /** Everything written to the process streams while the suite runs. */
  const output: string[] = [];
  let restoreStreams: (() => void) | null = null;

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    prisma = (await import("../src/db.js")).prisma as unknown as Prisma;
    kit = await coverageKit(h);
    const { signJwt } = await import("../src/services/jwt.js");
    const fixtures = await import("./point7/product-fixtures.js");
    stepUp = createStepUpCeremony({
      prisma,
      inject: (o) => h.app.inject({ method: o.method, url: o.url, headers: o.headers, payload: o.payload as never }) as never,
    });
    const deps = () => ({
      prisma: prisma as never,
      tag: `oa13-${kit.tag()}`,
      mintToken: (userId: string, email: string) =>
        signJwt(
          { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000), mfaAt: Math.floor(Date.now() / 1000) },
          process.env.AUTH_JWT_SECRET as string,
          3600,
        ),
    });

    const c = await fixtures.seedOrganizationTenant(deps());
    const w2 = await prisma.team.create({
      data: {
        name: `oa13-w2-${kit.tag()}`,
        ownerUserId: c.owner.userId,
        billingOwnerUserId: c.owner.userId,
        isPersonal: false,
        organizationId: c.organizationId,
        workspaceKind: "ORGANIZATION",
        billingPlan: "ENTERPRISE",
        billingStatus: "ACTIVE",
      },
      select: { id: true },
    });
    await prisma.teamMember.create({ data: { teamId: w2.id, userId: c.owner.userId, role: "OWNER", status: "ACTIVE" } });
    const title1 = `oa13-title-one-${kit.tag()}`;
    const title2 = `oa13-title-two-${kit.tag()}`;
    const record = async (title: string, teamId: string) =>
      (
        await prisma.evidence.create({
          data: {
            title,
            type: "PHOTO",
            status: "CREATED",
            verificationStatus: "FAILED",
            teamId,
            organizationId: c.organizationId,
            ownerUserId: c.owner.userId,
          } as never,
          select: { id: true },
        })
      ).id;
    const orgPerson = async (role: string): Promise<Person> => {
      const p = await kit.person(c.workspaceId, "MEMBER");
      await prisma.organizationMembership.create({ data: { organizationId: c.organizationId, userId: p.id, role: role as never } });
      return p;
    };
    customer = {
      orgId: c.organizationId,
      w1: c.workspaceId,
      w2: w2.id,
      owner: { id: c.owner.userId, email: c.owner.email, token: c.owner.token },
      admin: await orgPerson("ORG_ADMIN"),
      member: await orgPerson("ORG_MEMBER"),
      auditor: await orgPerson("ORG_AUDITOR"),
      title1,
      title2,
      record1: await record(title1, c.workspaceId),
      record2: await record(title2, w2.id),
      ownerEmail: c.owner.email,
    };
    const d = await fixtures.seedOrganizationTenant(deps());
    other = {
      orgId: d.organizationId,
      w3: d.workspaceId,
      owner: { id: d.owner.userId, email: d.owner.email, token: d.owner.token },
    };

    anchor = h.fixtures.teamA.teamId;
    const staffDeps = deps();
    async function staffMember(mfaVerified: boolean): Promise<Person> {
      const p = await kit.person(anchor, "ADMIN", { mfaVerified });
      await prisma.user.update({ where: { id: p.id }, data: { platformRole: "admin" } });
      await registerSessionForToken(staffDeps, p.id, p.token);
      return p;
    }
    staff = await staffMember(true);
    colleague = await staffMember(true);
    staffNoMfa = await staffMember(false);

    const out = process.stdout.write.bind(process.stdout);
    const err = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
      output.push(String(chunk));
      return (out as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => {
      output.push(String(chunk));
      return (err as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stderr.write;
    restoreStreams = () => {
      process.stdout.write = out;
      process.stderr.write = err;
    };
  }, 900_000);

  afterAll(async () => {
    restoreStreams?.();
    await h?.cleanup();
  }, 300_000);

  async function ceremony(who: Person, teamId: string) {
    await prisma.stepUpChallenge.updateMany({
      where: { initiatedByUserId: who.id },
      data: { createdAt: new Date(Date.now() - 86_400_000) },
    });
    return stepUp.approvedHeader({ token: who.token, userId: who.id, teamId, purpose: "ORG_SECURITY_POLICY_UPDATE" });
  }
  /** W5 (PRA-C-02) — the emergency start's step-up is bound to that action and that organization. */
  async function startCeremony(who: Person, organizationId: string) {
    await prisma.stepUpChallenge.updateMany({
      where: { initiatedByUserId: who.id },
      data: { createdAt: new Date(Date.now() - 86_400_000) },
    });
    return stepUp.approvedHeader({
      token: who.token,
      userId: who.id,
      teamId: anchor,
      purpose: "ORG_SECURITY_POLICY_UPDATE",
      resourceKind: "support_access_emergency_start",
      resourceId: organizationId,
    });
  }

  async function request(
    input: { who?: Person; organizationId?: string; scopeTeamId?: string | null; durationMinutes?: number; reason?: string } = {},
  ) {
    const who = input.who ?? staff;
    return kit.call(
      "POST",
      "/v1/support-access/requests",
      who,
      {
        teamId: anchor,
        organizationId: input.organizationId ?? customer.orgId,
        reason: input.reason ?? REASON,
        durationMinutes: input.durationMinutes ?? 60,
        ...(input.scopeTeamId !== undefined ? { scopeTeamId: input.scopeTeamId } : {}),
      },
      await ceremony(who, anchor),
    );
  }
  async function requested(input: Parameters<typeof request>[0] = {}): Promise<string> {
    const res = await request(input);
    expect(res.statusCode, res.body).toBe(201);
    return res.json().request.id as string;
  }
  const terms = (over: Record<string, unknown> = {}) => ({
    organizationId: customer.orgId,
    teamId: null,
    accessLevel: "READ_ONLY",
    durationSeconds: 3600,
    ...over,
  });
  // The decision routes share one per-user budget; each test starts with it full.
  beforeEach(async () => {
    await clearAllRateLimitBuckets();
  });

  /** The approval as a caller sends it first: no step-up yet. */
  const approve = (grantId: string, who: Person, body: Record<string, unknown> = terms(), headers?: Record<string, string>) =>
    kit.call("POST", `/v1/support-access/customer/requests/${grantId}/approve`, who, body, headers);
  /** A fresh step-up of `who`, taken in `teamId` and bound to this request. */
  async function approvalStepUp(grantId: string, who: Person, teamId: string) {
    await prisma.stepUpChallenge.updateMany({
      where: { initiatedByUserId: who.id },
      data: { createdAt: new Date(Date.now() - 86_400_000) },
    });
    return stepUp.approvedHeader({
      token: who.token,
      userId: who.id,
      teamId,
      purpose: "ORG_SECURITY_POLICY_UPDATE",
      resourceKind: "support_access_grant",
      resourceId: grantId,
    });
  }
  /** The approval as the page completes it: refused for the step-up, confirmed, retried. */
  async function approveConfirmed(grantId: string, who: Person, body: Record<string, unknown> = terms(), teamId: string = customer.w1) {
    return approve(grantId, who, body, await approvalStepUp(grantId, who, teamId));
  }
  const deny = (grantId: string, who: Person) =>
    kit.call("POST", `/v1/support-access/customer/requests/${grantId}/deny`, who, {});
  const customerRevoke = (grantId: string, who: Person) =>
    kit.call("POST", `/v1/support-access/customer/requests/${grantId}/revoke`, who, {});
  const row = (id: string) => prisma.supportAccessGrant.findUniqueOrThrow({ where: { id } });

  /** The endpoint that honours a grant: the staff evidence roster. */
  async function roster(who: Person, teamId: string) {
    const res = await kit.call("GET", `/v1/admin/evidence-health/records?signal=VERIFICATION_FAILED&teamId=${teamId}&limit=200`, who);
    expect(res.statusCode, res.body).toBe(200);
    return res;
  }
  async function disclosed(who: Person, teamId: string, recordId: string, title: string): Promise<boolean> {
    const res = await roster(who, teamId);
    const item = (res.json().items as Array<{ id: string; title: string | null; ownerEmail: string | null; recordDetailWithheld: boolean }>).find(
      (i) => i.id === recordId,
    );
    expect(item, "the record is on the roster either way").toBeDefined();
    if (item!.recordDetailWithheld) {
      expect(item!.title).toBeNull();
      expect(item!.ownerEmail).toBeNull();
      expect(res.body).not.toContain(title);
      return false;
    }
    expect(item!.title).toBe(title);
    return true;
  }

  const platformActions = async (grantId: string) =>
    (
      await prisma.adminAuditLog.findMany({
        where: { resourceId: grantId, action: { startsWith: "identity.support_access." } },
        select: { action: true, userId: true },
      })
    ).map((r) => r.action);
  const customerEvents = async (grantId: string) =>
    (
      await prisma.organizationAuditEvent.findMany({
        where: { targetId: grantId, organizationId: customer.orgId },
        select: { eventType: true },
      })
    ).map((r) => r.eventType);

  // -------------------------------------------------------------------------

  it("only a platform operator with a verified second factor and a fresh step-up can ask; nothing is granted by asking", async () => {
    const before = await prisma.supportAccessGrant.count();
    const body = { teamId: anchor, organizationId: customer.orgId, reason: REASON, durationMinutes: 60 };

    const anonymous = await kit.call("POST", "/v1/support-access/requests", null, body);
    expect(anonymous.statusCode).toBe(401);
    const asCustomer = await kit.call("POST", "/v1/support-access/requests", customer.owner, { ...body, teamId: customer.w1 });
    expect(asCustomer.statusCode, asCustomer.body).toBe(404);
    const noSecondFactor = await kit.call("POST", "/v1/support-access/requests", staffNoMfa, body, await ceremony(staffNoMfa, anchor));
    expect(noSecondFactor.statusCode, noSecondFactor.body).toBe(404);
    const noStepUp = await kit.call("POST", "/v1/support-access/requests", staff, body);
    expect(noStepUp.statusCode, noStepUp.body).toBe(401);
    expect(noStepUp.body).toContain("STEP_UP");

    // Invalid input, with a real target.
    expect((await request({ reason: "short" })).statusCode).toBe(400);
    expect((await request({ durationMinutes: 5 })).statusCode).toBe(400);
    expect((await request({ durationMinutes: 24 * 60 })).statusCode).toBe(400);
    // Cross-tenant scope: a workspace of another customer named under this one.
    const crossScope = await request({ scopeTeamId: other.w3 });
    expect(crossScope.statusCode, crossScope.body).toBe(400);
    expect(crossScope.body).toContain("SUPPORT_ACCESS_SCOPE_INVALID");
    const noOrg = await request({ organizationId: randomUUID() });
    expect(noOrg.statusCode, noOrg.body).toBe(400);
    expect(await prisma.supportAccessGrant.count()).toBe(before);

    const res = await request();
    expect(res.statusCode, res.body).toBe(201);
    const made = res.json() as { request: { id: string; status: string; effectiveStatus: string; approvalBasis: string | null; approvedByUserId: string | null; requestedDurationSeconds: number }; notification: { approvers: number; enqueued: number; failed: boolean } };
    expect(made.request.status).toBe("PENDING");
    expect(made.request.effectiveStatus).toBe("PENDING");
    expect(made.request.approvedByUserId).toBeNull();
    expect(made.request.approvalBasis).toBeNull();
    expect(made.request.requestedDurationSeconds).toBe(3600);
    // Owner and administrator of the customer; the member and the auditor are not approvers.
    expect(made.notification.approvers).toBe(2);
    expect(made.notification.failed).toBe(false);

    const stored = await row(made.request.id);
    expect(stored.supportUserId).toBe(staff.id);
    expect(stored.organizationId).toBe(customer.orgId);
    expect(stored.accessLevel).toBe("READ_ONLY");

    // The same question twice is refused; the first stands.
    const again = await request();
    expect(again.statusCode, again.body).toBe(409);
    expect(again.body).toContain("SUPPORT_REQUEST_ALREADY_PENDING");

    // The customer's owners and administrators were written to, and nobody else.
    const notices = await prisma.notificationDelivery.findMany({
      where: { eventType: "SUPPORT_ACCESS_REQUESTED", recipientUserId: { in: [customer.owner.id, customer.admin.id, customer.member.id, customer.auditor.id, other.owner.id] } },
      select: { recipientUserId: true, renderedPreview: true, subject: true, templateContextJson: true },
    });
    expect(notices.map((n) => n.recipientUserId).sort()).toEqual([customer.owner.id, customer.admin.id].sort());
    for (const n of notices) {
      const text = JSON.stringify(n);
      expect(text).not.toContain(REASON);
      expect(text).not.toContain(customer.title1);
      expect(text).not.toContain(made.request.id);
    }

    expect(await platformActions(made.request.id)).toEqual(["identity.support_access.requested"]);
    expect(await customerEvents(made.request.id)).toEqual(["ORG_SUPPORT_ACCESS_REQUESTED"]);

    // Asking discloses nothing.
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);

    // Leave no open request behind for the next test.
    const withdrawn = await kit.call("POST", `/v1/support-access/requests/${made.request.id}/withdraw`, staff, {});
    expect(withdrawn.statusCode, withdrawn.body).toBe(200);
    expect((await row(made.request.id)).status).toBe("WITHDRAWN");
    expect(await platformActions(made.request.id)).toContain("identity.support_access.request_withdrawn");
    expect(await customerEvents(made.request.id)).toContain("ORG_SUPPORT_ACCESS_REQUEST_WITHDRAWN");
    const late = await approve(made.request.id, customer.owner);
    expect(late.statusCode, late.body).toBe(409);
    expect((await row(made.request.id)).status).toBe("WITHDRAWN");
  });

  it("the customer sees the request in its own list; another tenant, a member and an auditor do not", async () => {
    const id = await requested();
    const list = async (who: Person, q = "") => {
      const res = await kit.call("GET", `/v1/support-access/customer/requests${q}`, who);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as { items: Array<Record<string, unknown>>; organizations: Array<{ id: string }> };
    };
    const mine = await list(customer.owner);
    const item = mine.items.find((i) => i.id === id)!;
    expect(item).toBeDefined();
    expect(item.status).toBe("PENDING");
    expect(item.organizationId).toBe(customer.orgId);
    expect(item.reason).toBe(REASON);
    expect(item.requestedDurationSeconds).toBe(3600);
    expect(item.workspace).toBeNull();
    expect(item.approvedBy).toBeNull();
    expect(item.expiresAtUtc, "a request has no access window").toBeNull();
    expect(JSON.stringify(item)).not.toContain(staff.id);
    expect(JSON.stringify(item)).not.toContain(staff.email);

    expect((await list(customer.admin)).items.some((i) => i.id === id)).toBe(true);
    for (const who of [other.owner, customer.member, customer.auditor, colleague]) {
      const theirs = await list(who);
      expect(theirs.items.some((i) => i.id === id)).toBe(false);
      // Naming the organization changes nothing.
      const named = await list(who, `?organizationId=${customer.orgId}`);
      expect(named.items).toEqual([]);
      expect(named.organizations).toEqual([]);
    }
    const anonymous = await kit.call("GET", "/v1/support-access/customer/requests", null);
    expect(anonymous.statusCode).toBe(401);
    await kit.call("POST", `/v1/support-access/requests/${id}/withdraw`, staff, {});
  });

  it("approval is the customer's: an unrelated owner, a member, an auditor, another operator and the requester are refused, and the terms must be the ones requested", async () => {
    const id = await requested();

    const unrelated = await approve(id, other.owner);
    expect(unrelated.statusCode, unrelated.body).toBe(404);
    // …also when the unrelated owner states THEIR organization as the terms.
    const unrelatedOwnOrg = await approve(id, other.owner, terms({ organizationId: other.orgId }));
    expect(unrelatedOwnOrg.statusCode, unrelatedOwnOrg.body).toBe(404);
    const member = await approve(id, customer.member);
    expect(member.statusCode, member.body).toBe(403);
    const auditor = await approve(id, customer.auditor);
    expect(auditor.statusCode, auditor.body).toBe(403);
    const otherOperator = await approve(id, colleague);
    expect(otherOperator.statusCode, otherOperator.body).toBe(404);
    const requester = await approve(id, staff);
    expect(requester.statusCode, requester.body).toBe(404);
    const anonymous = await kit.call("POST", `/v1/support-access/customer/requests/${id}/approve`, null, terms());
    expect(anonymous.statusCode).toBe(401);
    for (const who of [other.owner, customer.member, customer.auditor, colleague, staff]) {
      expect((await deny(id, who)).statusCode).toBeGreaterThanOrEqual(403);
    }
    expect((await row(id)).status).toBe("PENDING");

    // The terms the approver states must be the request's.
    for (const wrong of [
      terms({ durationSeconds: 7200 }),
      terms({ teamId: customer.w1 }),
      terms({ accessLevel: "ELEVATED" }),
      terms({ organizationId: other.orgId }),
    ]) {
      const res = await approve(id, customer.owner, wrong);
      expect(res.statusCode, res.body).toBe(409);
      expect(res.body).toContain("SUPPORT_REQUEST_TERMS_MISMATCH");
    }
    const missingTerms = await approve(id, customer.owner, {});
    expect(missingTerms.statusCode, missingTerms.body).toBe(400);
    expect((await row(id)).status).toBe("PENDING");
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);

    const before = Date.now();
    // An authorized approver with the right terms is asked to confirm who they
    // are; until they do, nothing is approved and nothing is disclosed.
    const unconfirmed = await approve(id, customer.owner);
    expect(unconfirmed.statusCode, unconfirmed.body).toBe(401);
    expect(unconfirmed.body).toContain("STEP_UP_REQUIRED");
    expect((await row(id)).status).toBe("PENDING");
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    // A confirmation made for a different request does not carry over.
    const otherRequest = await requested({ scopeTeamId: customer.w2 });
    const borrowed = await approve(id, customer.owner, terms(), await approvalStepUp(otherRequest, customer.owner, customer.w1));
    expect(borrowed.statusCode, borrowed.body).toBeGreaterThanOrEqual(401);
    expect(borrowed.statusCode).toBeLessThan(500);
    expect((await row(id)).status).toBe("PENDING");
    await kit.call("POST", `/v1/support-access/requests/${otherRequest}/withdraw`, staff, {});
    // Nor does a confirmation made for another purpose.
    const otherPurpose = await approve(
      id,
      customer.owner,
      terms(),
      await stepUp.approvedHeader({ token: customer.owner.token, userId: customer.owner.id, teamId: customer.w1, purpose: "ORG_SECURITY_POLICY_UPDATE" }),
    );
    expect(otherPurpose.statusCode, otherPurpose.body).toBeGreaterThanOrEqual(401);
    expect(otherPurpose.statusCode).toBeLessThan(500);
    expect((await row(id)).status).toBe("PENDING");

    const header = await approvalStepUp(id, customer.owner, customer.w1);
    const ok = await approve(id, customer.owner, terms(), header);
    expect(ok.statusCode, ok.body).toBe(200);
    // One confirmation approves once: replayed, it approves nothing further.
    const replayId = await requested({ scopeTeamId: customer.w2 });
    const replay = await approve(replayId, customer.owner, terms({ teamId: customer.w2 }), header);
    expect(replay.statusCode, replay.body).toBeGreaterThanOrEqual(401);
    expect(replay.statusCode).toBeLessThan(500);
    expect((await row(replayId)).status).toBe("PENDING");
    await kit.call("POST", `/v1/support-access/requests/${replayId}/withdraw`, staff, {});
    const granted = await row(id);
    expect(granted.status).toBe("ACTIVE");
    expect(granted.approvedByUserId).toBe(customer.owner.id);
    expect(granted.approvalBasis).toBe("CUSTOMER_APPROVED");
    expect(granted.approvedAtUtc).not.toBeNull();
    // The window is the requested hour, counted from the approval.
    const window = granted.expiresAtUtc.getTime() - granted.startedAtUtc.getTime();
    expect(window).toBe(3600 * 1000);
    expect(granted.startedAtUtc.getTime()).toBeGreaterThanOrEqual(before - 1000);

    // A second approval, and a denial after the fact, change nothing.
    expect((await approve(id, customer.admin)).statusCode).toBe(409);
    expect((await deny(id, customer.admin)).statusCode).toBe(409);
    expect((await row(id)).approvedByUserId).toBe(customer.owner.id);

    expect(await platformActions(id)).toEqual(
      expect.arrayContaining(["identity.support_access.requested", "identity.support_access.approved"]),
    );
    expect(await customerEvents(id)).toEqual(
      expect.arrayContaining(["ORG_SUPPORT_ACCESS_REQUESTED", "ORG_SUPPORT_ACCESS_APPROVED"]),
    );
    const approval = await prisma.adminAuditLog.findFirstOrThrow({
      where: { resourceId: id, action: "identity.support_access.approved" },
      select: { userId: true },
    });
    expect(approval.userId, "the approval is the customer's act on the platform trail").toBe(customer.owner.id);

    // THE ENDPOINT THAT HONOURS THE GRANT: refused before, works now…
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(true);
    const rosterBody = (await roster(staff, customer.w1)).body;
    expect(rosterBody).toContain(customer.ownerEmail);
    // …for the operator it was approved for, and for nobody else on staff.
    expect(await disclosed(colleague, customer.w1, customer.record1, customer.title1)).toBe(false);

    // The customer revokes: refused again on the next request.
    for (const who of [other.owner, customer.member, customer.auditor, colleague]) {
      expect((await customerRevoke(id, who)).statusCode).toBeGreaterThanOrEqual(403);
    }
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(true);
    const revoked = await customerRevoke(id, customer.admin);
    expect(revoked.statusCode, revoked.body).toBe(200);
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    const ended = await row(id);
    expect(ended.status).toBe("REVOKED");
    expect(ended.endedByUserId).toBe(customer.admin.id);
    expect(ended.endedBySide).toBe("CUSTOMER");
    expect((await customerRevoke(id, customer.admin)).statusCode).toBe(409);
    expect(await platformActions(id)).toContain("identity.support_access.revoked");
    expect(await customerEvents(id)).toContain("ORG_SUPPORT_ACCESS_REVOKED");
    // A revoked grant cannot be entered either.
    const enter = await kit.call("POST", "/v1/support-access/enter", staff, { teamId: anchor, grantId: id }, await ceremony(staff, anchor));
    expect(enter.statusCode, enter.body).toBe(403);
  });

  it("a requester who also administers the customer still cannot approve their own request", async () => {
    const insider = await kit.person(anchor, "ADMIN", { mfaVerified: true });
    await prisma.user.update({ where: { id: insider.id }, data: { platformRole: "admin" } });
    await registerSessionForToken({ prisma: prisma as never, tag: `oa13-${kit.tag()}`, mintToken: () => insider.token } as never, insider.id, insider.token);
    await prisma.organizationMembership.create({ data: { organizationId: customer.orgId, userId: insider.id, role: "ORG_ADMIN" } });
    const id = await requested({ who: insider });
    const own = await approve(id, insider);
    expect(own.statusCode, own.body).toBe(403);
    expect(own.body).toContain("SUPPORT_APPROVER_IS_REQUESTER");
    expect((await row(id)).status).toBe("PENDING");
    expect(await disclosed(insider, customer.w1, customer.record1, customer.title1)).toBe(false);
    await kit.call("POST", `/v1/support-access/requests/${id}/withdraw`, insider, {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: customer.orgId, userId: insider.id } });
  });

  it("an approval is bound to its workspace scope and to its operator; the operator can revoke", async () => {
    const id = await requested({ scopeTeamId: customer.w1, durationMinutes: 30 });
    // The organization-wide terms are not this request's.
    const wide = await approve(id, customer.owner, terms({ durationSeconds: 1800 }));
    expect(wide.statusCode, wide.body).toBe(409);
    const ok = await approveConfirmed(id, customer.owner, terms({ teamId: customer.w1, durationSeconds: 1800 }));
    expect(ok.statusCode, ok.body).toBe(200);
    const granted = await row(id);
    expect(granted.teamId).toBe(customer.w1);
    expect(granted.expiresAtUtc.getTime() - granted.startedAtUtc.getTime()).toBe(1800 * 1000);

    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(true);
    // The other workspace of the same customer is outside what was approved.
    expect(await disclosed(staff, customer.w2, customer.record2, customer.title2)).toBe(false);

    // The grants list tells the operator how it came to exist.
    const grants = await kit.call("GET", "/v1/support-access/grants?status=ACTIVE", staff);
    expect(grants.statusCode, grants.body).toBe(200);
    const mine = (grants.json().grants as Array<Record<string, unknown>>).find((g) => g.id === id)!;
    expect(mine.approvalBasis).toBe("CUSTOMER_APPROVED");
    expect(mine.effectiveStatus).toBe("ACTIVE");
    expect(mine.organizationName).toBeTruthy();

    const revoked = await kit.call("POST", "/v1/support-access/revoke", colleague, { grantId: id });
    expect(revoked.statusCode, revoked.body).toBe(200);
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    const ended = await row(id);
    expect(ended.status).toBe("REVOKED");
    expect(ended.endedByUserId).toBe(colleague.id);
    expect(ended.endedBySide).toBe("OPERATOR");
    expect(await platformActions(id)).toContain("identity.support_access.revoked");
    expect(await customerEvents(id)).toContain("ORG_SUPPORT_ACCESS_REVOKED");
  });

  it("the customer can deny; a denied request grants nothing and cannot be approved afterwards", async () => {
    const id = await requested();
    const denied = await deny(id, customer.admin);
    expect(denied.statusCode, denied.body).toBe(200);
    const stored = await row(id);
    expect(stored.status).toBe("DENIED");
    expect(stored.deniedByUserId).toBe(customer.admin.id);
    expect(stored.approvedByUserId).toBeNull();
    expect((await approve(id, customer.owner)).statusCode).toBe(409);
    expect((await row(id)).status).toBe("DENIED");
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    expect(await platformActions(id)).toContain("identity.support_access.denied");
    expect(await customerEvents(id)).toContain("ORG_SUPPORT_ACCESS_DENIED");
    const list = await kit.call("GET", "/v1/support-access/grants?status=DENIED", staff);
    expect((list.json().grants as Array<{ id: string }>).some((g) => g.id === id)).toBe(true);
    // The operator may ask again; that is a new request needing a new approval.
    const next = await requested();
    expect(next).not.toBe(id);
    expect((await row(next)).status).toBe("PENDING");
    await kit.call("POST", `/v1/support-access/requests/${next}/withdraw`, staff, {});
  });

  it("the clock ends a grant on the next request, and ends an unanswered request", async () => {
    const id = await requested();
    expect((await approveConfirmed(id, customer.owner)).statusCode).toBe(200);
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(true);

    // The window closes. Nothing sweeps; the very next read refuses.
    await prisma.supportAccessGrant.update({ where: { id }, data: { expiresAtUtc: new Date(Date.now() - 1000) } });
    expect((await row(id)).status, "no sweep ran").toBe("ACTIVE");
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    const enter = await kit.call("POST", "/v1/support-access/enter", staff, { teamId: anchor, grantId: id }, await ceremony(staff, anchor));
    expect(enter.statusCode, enter.body).toBe(403);
    // The customer cannot "revoke" what the clock already ended…
    // …and reading the list records the lapse on both trails.
    const list = await kit.call("GET", "/v1/support-access/customer/requests", customer.owner);
    const item = (list.json().items as Array<{ id: string; status: string }>).find((i) => i.id === id)!;
    expect(item.status).toBe("EXPIRED");
    expect((await row(id)).status).toBe("EXPIRED");
    expect(await platformActions(id)).toContain("identity.support_access.expired");
    expect(await customerEvents(id)).toContain("ORG_SUPPORT_ACCESS_EXPIRED");
    // Recorded once.
    await kit.call("GET", "/v1/support-access/customer/requests", customer.owner);
    expect((await customerEvents(id)).filter((e) => e === "ORG_SUPPORT_ACCESS_EXPIRED")).toHaveLength(1);

    // An unanswered request lapses: a late approval is refused and grants nothing.
    const stale = await requested();
    await prisma.supportAccessGrant.update({ where: { id: stale }, data: { expiresAtUtc: new Date(Date.now() - 1000) } });
    const late = await approve(stale, customer.owner);
    expect(late.statusCode, late.body).toBe(409);
    expect(late.body).toContain("SUPPORT_REQUEST_EXPIRED");
    const lapsed = await row(stale);
    expect(lapsed.status).toBe("EXPIRED");
    expect(lapsed.approvedByUserId).toBeNull();
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    expect(await platformActions(stale)).toContain("identity.support_access.request_expired");
    expect(await customerEvents(stale)).toContain("ORG_SUPPORT_ACCESS_REQUEST_EXPIRED");
  });

  it("staff cannot state a customer's approval; the emergency start is labelled as one, the customer is told and can revoke it", async () => {
    const before = await prisma.supportAccessGrant.count();
    const stated = await kit.call(
      "POST",
      "/v1/support-access/start",
      staff,
      { teamId: anchor, organizationId: customer.orgId, reason: REASON, approvedByUserId: customer.owner.id },
      await ceremony(staff, anchor),
    );
    expect(stated.statusCode, stated.body).toBe(400);
    expect(stated.body).toContain("SUPPORT_ACCESS_CUSTOMER_APPROVAL_REQUIRED");
    const elevated = await kit.call(
      "POST",
      "/v1/support-access/start",
      staff,
      { teamId: anchor, organizationId: customer.orgId, reason: REASON, accessLevel: "ELEVATED", customerApprovalUnavailableReason: "Customer identity provider outage" },
      await ceremony(staff, anchor),
    );
    expect(elevated.statusCode, elevated.body).toBe(400);
    expect(await prisma.supportAccessGrant.count()).toBe(before);

    // W5 — earlier cases revoked and denied access to this customer, which
    // starts the 24-hour emergency cool-down (w5-support-access-hardening
    // covers it). This case is about labelling, so those answers are moved
    // past the cool-down.
    const past = new Date(Date.now() - 25 * 3_600_000);
    await prisma.supportAccessGrant.updateMany({ where: { organizationId: customer.orgId, endedBySide: "CUSTOMER" }, data: { revokedAtUtc: past } });
    await prisma.supportAccessGrant.updateMany({ where: { organizationId: customer.orgId, status: "DENIED" }, data: { deniedAtUtc: past } });

    const emergency = await kit.call(
      "POST",
      "/v1/support-access/start",
      staff,
      { teamId: anchor, organizationId: customer.orgId, reason: REASON, customerApprovalUnavailableReason: "Customer identity provider outage" },
      await startCeremony(staff, customer.orgId),
    );
    expect(emergency.statusCode, emergency.body).toBe(200);
    const id = emergency.json().grant.id as string;
    expect(emergency.json().grant.approvalBasis).toBe("EMERGENCY_NO_APPROVER");
    const stored = await row(id);
    expect(stored.status).toBe("ACTIVE");
    expect(stored.approvedByUserId).toBeNull();
    expect(stored.approvalBasis).toBe("EMERGENCY_NO_APPROVER");
    expect(stored.emergencyReason).toBe("Customer identity provider outage");
    expect(await customerEvents(id)).toContain("ORG_SUPPORT_ACCESS_STARTED");

    const notices = await prisma.notificationDelivery.count({
      where: { eventType: "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL", recipientUserId: { in: [customer.owner.id, customer.admin.id] } },
    });
    expect(notices).toBe(2);

    const list = await kit.call("GET", "/v1/support-access/customer/requests", customer.owner);
    const item = (list.json().items as Array<Record<string, unknown>>).find((i) => i.id === id)!;
    expect(item.status).toBe("ACTIVE");
    expect(item.approvalBasis).toBe("EMERGENCY_NO_APPROVER");
    expect(item.emergencyReason).toBe("Customer identity provider outage");
    expect(item.approvedBy).toBeNull();

    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(true);
    expect((await customerRevoke(id, customer.owner)).statusCode).toBe(200);
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
  });

  it("a personal account: only the account holder answers, and it cannot be entered by the emergency start", async () => {
    const p = h.fixtures.personal;
    const holder: Person = { id: p.userId, email: "", token: p.token };
    const personalOrg = (await prisma.team.findUniqueOrThrow({ where: { id: p.teamId }, select: { organizationId: true } })).organizationId;
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: personalOrg }, select: { kind: true } })).kind).toBe("SYSTEM");

    // No customer in the loop is not available for one person's own workspace.
    const before = await prisma.supportAccessGrant.count({ where: { organizationId: personalOrg } });
    const emergency = await kit.call(
      "POST",
      "/v1/support-access/start",
      staff,
      { teamId: anchor, organizationId: personalOrg, reason: REASON, customerApprovalUnavailableReason: "Account holder not reachable" },
      await startCeremony(staff, personalOrg),
    );
    expect(emergency.statusCode, emergency.body).toBe(403);
    expect(emergency.body).toContain("SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED");
    expect(await prisma.supportAccessGrant.count({ where: { organizationId: personalOrg } })).toBe(before);

    const id = await requested({ organizationId: personalOrg });
    const personalTerms = terms({ organizationId: personalOrg });
    // An organization owner elsewhere, and another operator, are nobody here.
    expect((await approve(id, customer.owner, personalTerms)).statusCode).toBe(404);
    expect((await approve(id, colleague, personalTerms)).statusCode).toBe(404);
    expect((await row(id)).status).toBe("PENDING");

    const list = await kit.call("GET", "/v1/support-access/customer/requests", holder);
    const item = (list.json().items as Array<Record<string, unknown>>).find((i) => i.id === id)!;
    expect(item).toBeDefined();
    expect(item.organizationKind).toBe("PERSONAL");

    expect((await approve(id, holder, personalTerms)).statusCode, "the account holder approved without confirming").toBe(401);
    const ok = await approveConfirmed(id, holder, personalTerms, p.teamId);
    expect(ok.statusCode, ok.body).toBe(200);
    const granted = await row(id);
    expect(granted.status).toBe("ACTIVE");
    expect(granted.approvedByUserId).toBe(p.userId);
    expect(granted.approvalBasis).toBe("CUSTOMER_APPROVED");
    expect((await customerRevoke(id, holder)).statusCode).toBe(200);
    expect((await row(id)).status).toBe("REVOKED");
  });

  it("the scheduled sweep records each expiry once on both trails, with no list read; authorisation ended at the expiry instant", async () => {
    const expiryRows = async (id: string) => ({
      platform: (await platformActions(id)).filter((a) => a.endsWith("expired")),
      customer: (await customerEvents(id)).filter((e) => e.endsWith("EXPIRED")),
    });
    /** One tick of the platform maintenance sweep, with the real expiry step and lease. */
    const tick = () =>
      runPlatformMaintenanceSweep(
        { trigger: "scheduler" },
        {
          runMasterReconcile: async () => ({}) as never,
          reconcileUploads: async () => ({}) as never,
          recordSupportAccessExpiry: async () => {
            const { sweepExpiredSupportAccess } = await import("../src/services/identity/support-access-request.service.js");
            return recordSupportAccessExpiry(sweepExpiredSupportAccess);
          },
          withLease,
        },
      );

    // An active grant, and an unanswered request.
    const active = await requested();
    expect((await approveConfirmed(active, customer.owner)).statusCode).toBe(200);
    const pending = await requested({ scopeTeamId: customer.w2 });
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(true);

    // The grant's window closes, and the request passes its 72 hours.
    const endedAt = new Date(Date.now() - 1000);
    await prisma.supportAccessGrant.update({ where: { id: active }, data: { expiresAtUtc: endedAt } });
    await prisma.supportAccessGrant.update({
      where: { id: pending },
      data: { expiresAtUtc: new Date(Date.now() - 60_000), requestExpiresAtUtc: new Date(Date.now() - 60_000), requestedAtUtc: new Date(Date.now() - 73 * 3_600_000) },
    });

    // Before any sweep: the stored status is unchanged, yet nothing is authorised.
    expect((await row(active)).status).toBe("ACTIVE");
    expect(await disclosed(staff, customer.w1, customer.record1, customer.title1)).toBe(false);
    expect((await row(pending)).status).toBe("PENDING");
    expect(await expiryRows(pending)).toEqual({ platform: [], customer: [] });
    expect(await expiryRows(active)).toEqual({ platform: [], customer: [] });

    // The scheduler's tick, and nobody reading a list.
    const first = await tick();
    expect(first.supportAccessExpiry).toMatchObject({ status: "completed" });
    expect((first.supportAccessExpiry as { summary: { recorded: number } }).summary.recorded).toBeGreaterThanOrEqual(2);
    expect((await row(active)).status).toBe("EXPIRED");
    expect((await row(pending)).status).toBe("EXPIRED");
    expect(await expiryRows(active)).toEqual({
      platform: ["identity.support_access.expired"],
      customer: ["ORG_SUPPORT_ACCESS_EXPIRED"],
    });
    expect(await expiryRows(pending)).toEqual({
      platform: ["identity.support_access.request_expired"],
      customer: ["ORG_SUPPORT_ACCESS_REQUEST_EXPIRED"],
    });
    // The lapsed request cannot be approved afterwards.
    expect((await approve(pending, customer.owner, terms({ teamId: customer.w2 }))).statusCode).toBe(409);
    const platformRow = await prisma.adminAuditLog.findFirstOrThrow({
      where: { resourceId: active, action: "identity.support_access.expired" },
      select: { organizationId: true, metadata: true },
    });
    expect(platformRow.organizationId).toBe(customer.orgId);
    expect(platformRow.metadata).toMatchObject({ endedBy: "CLOCK", expiredAtUtc: endedAt.toISOString() });

    // Idempotent: a second tick, and then the lists, add nothing.
    const second = await tick();
    expect(second.supportAccessExpiry).toMatchObject({ status: "completed", summary: { recorded: 0 } });
    await kit.call("GET", "/v1/support-access/customer/requests", customer.owner);
    await kit.call("GET", "/v1/support-access/grants", staff);
    expect((await expiryRows(active)).platform).toHaveLength(1);
    expect((await expiryRows(active)).customer).toHaveLength(1);
    expect((await expiryRows(pending)).customer).toHaveLength(1);

    // Concurrent: the sweep, two more recorders and both list reads meet one
    // freshly lapsed grant. Exactly one row on each trail.
    const raced = await requested();
    expect((await approveConfirmed(raced, customer.owner)).statusCode).toBe(200);
    await prisma.supportAccessGrant.update({ where: { id: raced }, data: { expiresAtUtc: new Date(Date.now() - 1000) } });
    const { sweepExpiredSupportAccess } = await import("../src/services/identity/support-access-request.service.js");
    await Promise.all([
      tick(),
      sweepExpiredSupportAccess({}, prisma),
      sweepExpiredSupportAccess({ grantId: raced }, prisma),
      kit.call("GET", "/v1/support-access/customer/requests", customer.owner),
      kit.call("GET", "/v1/support-access/grants", staff),
    ]);
    expect((await row(raced)).status).toBe("EXPIRED");
    expect(await expiryRows(raced)).toEqual({
      platform: ["identity.support_access.expired"],
      customer: ["ORG_SUPPORT_ACCESS_EXPIRED"],
    });
  });

  it("approve, deny and revoke share one per-user budget; past it the caller is refused and nothing changes", async () => {
    const id = await requested();
    // Ten decisions a minute. These ten are refused on their merits (wrong terms) and still count.
    for (let i = 0; i < 10; i += 1) {
      const res = await approve(id, customer.owner, terms({ durationSeconds: 7200 }));
      expect(res.statusCode, res.body).toBe(409);
    }
    for (const attempt of [
      () => approve(id, customer.owner),
      () => deny(id, customer.owner),
      () => customerRevoke(id, customer.owner),
    ]) {
      const limited = await attempt();
      expect(limited.statusCode, limited.body).toBe(429);
      expect(limited.json()).toEqual({ error: { code: "rate_limited" } });
    }
    expect((await row(id)).status).toBe("PENDING");
    // The budget is the caller's own: a colleague is not refused for it.
    const colleagueDeny = await deny(id, customer.admin);
    expect(colleagueDeny.statusCode, colleagueDeny.body).toBe(200);
    expect((await row(id)).status).toBe("DENIED");
    // Reading the list is not a decision and is not limited by it.
    expect((await kit.call("GET", "/v1/support-access/customer/requests", customer.owner)).statusCode).toBe(200);
  });

  it("the customer list names the workspace the approver's step-up is taken in", async () => {
    const id = await requested();
    const list = await kit.call("GET", "/v1/support-access/customer/requests", customer.owner);
    const item = (list.json().items as Array<Record<string, unknown>>).find((i) => i.id === id)!;
    expect(item.stepUpTeamId).toBe(customer.w1);
    await kit.call("POST", `/v1/support-access/requests/${id}/withdraw`, staff, {});
  });

  it("a grant recorded before this lifecycle is never shown as a customer approval", async () => {
    const legacy = await prisma.supportAccessGrant.create({
      data: {
        supportUserId: staff.id,
        organizationId: customer.orgId,
        reason: "Recorded before the request lifecycle",
        status: "ACTIVE",
        approvedByUserId: customer.owner.id,
        expiresAtUtc: new Date(Date.now() + 3_600_000),
      },
      select: { id: true },
    });
    const list = await kit.call("GET", "/v1/support-access/customer/requests", customer.owner);
    const item = (list.json().items as Array<Record<string, unknown>>).find((i) => i.id === legacy.id)!;
    expect(item.approvalBasis).toBeNull();
    expect(item.approvedBy, "an operator-stated approver is not a customer approval").toBeNull();
    const grants = await kit.call("GET", "/v1/support-access/grants?status=ACTIVE", staff);
    const mine = (grants.json().grants as Array<Record<string, unknown>>).find((g) => g.id === legacy.id)!;
    expect(mine.approvalBasis).toBeNull();
    // The customer can end it all the same.
    expect((await customerRevoke(legacy.id, customer.owner)).statusCode).toBe(200);
    expect((await row(legacy.id)).status).toBe("REVOKED");
  });

  it("the support-context token and record titles are in no trail, no notice and no process output", async () => {
    const id = await requested();
    expect((await approveConfirmed(id, customer.owner)).statusCode).toBe(200);
    const enter = await kit.call("POST", "/v1/support-access/enter", staff, { teamId: anchor, grantId: id }, await ceremony(staff, anchor));
    expect(enter.statusCode, enter.body).toBe(200);
    const token = enter.json().supportContextToken as string;
    expect(token.length).toBeGreaterThan(40);
    await roster(staff, customer.w1);
    expect((await customerRevoke(id, customer.owner)).statusCode).toBe(200);

    const grantIds = (await prisma.supportAccessGrant.findMany({ where: { organizationId: customer.orgId }, select: { id: true } })).map((g) => g.id);
    const platform = await prisma.adminAuditLog.findMany({ where: { resourceId: { in: grantIds } } });
    const tenant = await prisma.organizationAuditEvent.findMany({ where: { organizationId: customer.orgId } });
    const notices = await prisma.notificationDelivery.findMany({
      where: { eventType: { in: ["SUPPORT_ACCESS_REQUESTED", "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL"] } },
    });
    expect(platform.length).toBeGreaterThan(10);
    expect(tenant.length).toBeGreaterThan(10);
    const stored = JSON.stringify({ platform, tenant, notices });
    const signature = token.split(".")[1]!;
    for (const secret of [token, signature, customer.title1, customer.title2]) {
      expect(stored).not.toContain(secret);
    }
    const printed = output.join("");
    for (const secret of [token, signature, customer.title1, customer.title2]) {
      expect(printed).not.toContain(secret);
    }
  });
});
