/**
 * Owner-administration remediation, agent R1 — real routes on a real PostgreSQL,
 * with synthetic targets: two platform administrators, an administrator whose
 * session lost (or never had) a current second-factor verification, two
 * unrelated customer organizations, and ordinary customer accounts.
 *
 *   OA-23/34  the platform admin context: 30-minute window, in-place
 *             re-verification bound to the session, the 5-minute step-up bound
 *   OA-15/42  the audit export is the filtered log; the platform_admin scope
 *   OA-17     entitlement exceptions: list, revoke, customer binding, expiry
 *   OA-30     a roster search is audited without its term
 *   OA-31     backup validation takes the gate restore validation takes
 *   OA-39     media-intelligence dismiss under platform authority; retry audited
 *   OA-40     suspend / resume: reason, both trails, notice, no leaked note
 *
 * A 400 for a missing parameter or a 404 for an absent target proves nothing
 * about authorization, so every refusal here is asked with a VALID request
 * against a REAL target, next to the same request succeeding for the right actor.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import type { Operator } from "./helpers/operator-step-up.js";
import type { OrganizationTenant, SeededUser } from "./point7/product-fixtures.js";

type Prisma = import("@prisma/client").PrismaClient;

describe("OA R1 — owner administration: authority, audit, entitlements, suspension (live PostgreSQL)", () => {
  let h: IntegrationHarness;
  let prisma: Prisma;
  let fixtures: typeof import("./point7/product-fixtures.js");
  let signJwt: typeof import("../src/services/jwt.js").signJwt;
  let entitlements: typeof import("../src/services/packaging/entitlement.service.js");
  let stepUp: typeof import("./helpers/operator-step-up.js");
  let audit: typeof import("../src/services/audit/tenant-audit.service.js");

  let adminA: Operator;
  let adminB: Operator;
  let customerA: OrganizationTenant;
  let customerB: OrganizationTenant;
  let outsider: SeededUser;

  const tag = () => randomUUID().slice(0, 8);
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const deps = () => ({
    prisma: prisma as never,
    tag: `oa-${tag()}`,
    mintToken: (userId: string, email: string) =>
      signJwt(
        { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000) },
        process.env.AUTH_JWT_SECRET as string,
        3600,
      ),
  });

  /** Another session of an existing operator, with a chosen second-factor age (null: never verified). */
  async function sessionFor(operator: Operator, mfaAgeSeconds: number | null): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt(
      {
        sub: operator.userId,
        provider: "EMAIL",
        email: operator.email,
        authMethod: "PASSWORD",
        authAt: now - (mfaAgeSeconds ?? 0),
        ...(mfaAgeSeconds === null ? {} : { mfaAt: now - mfaAgeSeconds }),
        role: "admin" as const,
      },
      process.env.AUTH_JWT_SECRET as string,
      3600,
    );
    await fixtures.registerSessionForToken(deps(), operator.userId, token);
    return token;
  }

  /**
   * The replay guard accepts each authenticator step once, so an operator has
   * about three codes per 30 seconds. Sections seed their own administrators;
   * this waits for the next step when one has spent its window.
   */
  async function unspentCode(operator: Operator): Promise<string> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return operator.nextCode();
      } catch (err) {
        if (attempt >= 9) throw err;
        await new Promise((resolve) => setTimeout(resolve, 5_000));
      }
    }
  }
  /** A further platform administrator (database role, verified session, authenticator). */
  const admin = (label: string) => stepUp.seedOperator(h, deps(), prisma, label);

  /** Start and approve a step-up for a specific session token of an operator. */
  async function approve(
    operator: Operator,
    token: string,
    purpose: string,
    resourceKind?: string,
    resourceId?: string | null,
  ): Promise<string> {
    const started = await h.app.inject({
      method: "POST",
      url: "/v1/identity-security/step-up/start",
      headers: bearer(token),
      payload: {
        teamId: operator.stepUpTeamId,
        purpose,
        ...(resourceKind ? { resourceKind } : {}),
        ...(resourceId ? { resourceId } : {}),
      },
    });
    expect(started.statusCode, started.body).toBe(200);
    const challengeId = (started.json() as { challenge: { id: string } }).challenge.id;
    const checked = await h.app.inject({
      method: "POST",
      url: "/v1/identity-security/step-up/check",
      headers: bearer(token),
      payload: { teamId: operator.stepUpTeamId, challengeId, code: await unspentCode(operator) },
    });
    expect(checked.statusCode, checked.body).toBe(200);
    return challengeId;
  }

  const probe = (token: string) =>
    h.app.inject({ method: "GET", url: "/v1/admin/audit-log?limit=1", headers: bearer(token) });
  const context = async (token: string) => {
    const res = await h.app.inject({ method: "GET", url: "/v1/platform/context", headers: bearer(token) });
    expect(res.statusCode, res.body).toBe(200);
    return (res.json() as { platform: Record<string, unknown> }).platform;
  };
  const refusalReason = (res: { json: () => unknown }) =>
    (res.json() as { error?: { details?: { reason?: string }; reason?: string } }).error?.details?.reason ??
    (res.json() as { error?: { reason?: string } }).error?.reason ??
    null;

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    prisma = (await import("../src/db.js")).prisma as unknown as Prisma;
    fixtures = await import("./point7/product-fixtures.js");
    ({ signJwt } = await import("../src/services/jwt.js"));
    entitlements = await import("../src/services/packaging/entitlement.service.js");
    stepUp = await import("./helpers/operator-step-up.js");
    audit = await import("../src/services/audit/tenant-audit.service.js");

    adminA = await stepUp.seedOperator(h, deps(), prisma, "oa-admin-a");
    adminB = await stepUp.seedOperator(h, deps(), prisma, "oa-admin-b");
    customerA = await fixtures.seedOrganizationTenant(deps());
    customerB = await fixtures.seedOrganizationTenant(deps());
    outsider = await fixtures.seedUser(deps(), "oa-outsider");
  }, 900_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 300_000);

  // ---------------------------------------------------------------------------
  describe("OA-23 / OA-34 — the platform admin context", () => {
    it("a second factor older than 30 minutes is refused with its own reason; the session itself is untouched", async () => {
      const stale = await sessionFor(adminA, 31 * 60);
      const refused = await probe(stale);
      expect(refused.statusCode, refused.body).toBe(403);
      expect(refusalReason(refused)).toBe("PLATFORM_ADMIN_REVERIFICATION_REQUIRED");
      expect((refused.json() as { error: { details: { purpose: string } } }).error.details.purpose).toBe(
        "PLATFORM_ADMIN_REVERIFY",
      );
      // Not signed out: an ordinary authenticated read still answers, and the
      // envelope says what the shell must show.
      const platform = await context(stale);
      expect(platform.isPlatformAdmin).toBe(true);
      expect(platform.adminVerification).toBe("reverification_required");
      expect(platform.adminAuthoritySources).toEqual(["database"]);
      // The control: the same administrator's FRESH session is admitted.
      const fresh = await probe(adminA.token);
      expect(fresh.statusCode, fresh.body).toBe(200);
      expect((await context(adminA.token)).adminVerification).toBe("verified");
    });

    it("re-verifying in place renews THIS session only, and lapses again after 30 minutes", async () => {
      const stale = await sessionFor(adminA, 45 * 60);
      const otherStale = await sessionFor(adminA, 45 * 60);
      expect((await probe(stale)).statusCode).toBe(403);

      const challengeId = await approve(adminA, stale, "PLATFORM_ADMIN_REVERIFY");
      const renewed = await probe(stale);
      expect(renewed.statusCode, renewed.body).toBe(200);
      const platform = await context(stale);
      expect(platform.adminVerification).toBe("verified");
      expect(typeof platform.adminVerificationExpiresAt).toBe("string");

      // Bound to the session that answered: another stale session of the same
      // administrator gains nothing from it.
      const other = await probe(otherStale);
      expect(other.statusCode, other.body).toBe(403);
      expect(refusalReason(other)).toBe("PLATFORM_ADMIN_REVERIFICATION_REQUIRED");

      // Expiry takes effect: the same approval, 31 minutes old, no longer counts.
      await prisma.stepUpChallenge.update({
        where: { id: challengeId },
        data: { approvedAtUtc: new Date(Date.now() - 31 * 60 * 1000) },
      });
      const lapsed = await probe(stale);
      expect(lapsed.statusCode, lapsed.body).toBe(403);
      expect(refusalReason(lapsed)).toBe("PLATFORM_ADMIN_REVERIFICATION_REQUIRED");
    });

    it("a session that never verified a second factor is refused even after answering a challenge", async () => {
      const never = await sessionFor(adminB, null);
      const refused = await probe(never);
      expect(refused.statusCode, refused.body).toBe(403);
      expect(refusalReason(refused)).toBe("PLATFORM_ADMIN_MFA_REQUIRED");
      expect((await context(never)).adminVerification).toBe("mfa_sign_in_required");
      await approve(adminB, never, "PLATFORM_ADMIN_REVERIFY");
      const still = await probe(never);
      expect(still.statusCode, still.body).toBe(403);
      expect(refusalReason(still)).toBe("PLATFORM_ADMIN_MFA_REQUIRED");
    });

    it("an account without platform authority gets no admin context, verified or not", async () => {
      const refused = await probe(customerA.owner.token);
      expect(refused.statusCode, refused.body).toBe(403);
      expect(refusalReason(refused)).toBeNull();
      const platform = await context(customerA.owner.token);
      expect(platform.isPlatformAdmin).toBe(false);
      expect(platform.adminVerification ?? null).toBeNull();
      expect(platform.adminAuthoritySources ?? []).toEqual([]);
    });

    it("an environment-listed administrator is admitted and the envelope names that source; removing the entry ends it at once", async () => {
      const envAdmin = await stepUp.seedOperator(h, deps(), prisma, "oa-admin-env");
      await prisma.user.update({ where: { id: envAdmin.userId }, data: { platformRole: null } });
      const saved = process.env.PLATFORM_ADMIN_USER_IDS;
      try {
        expect((await probe(envAdmin.token)).statusCode).toBe(403);
        process.env.PLATFORM_ADMIN_USER_IDS = [saved, envAdmin.userId].filter(Boolean).join(",");
        expect((await probe(envAdmin.token)).statusCode).toBe(200);
        const platform = await context(envAdmin.token);
        expect(platform.isPlatformAdmin).toBe(true);
        expect(platform.adminAuthoritySources).toEqual(["environment"]);
      } finally {
        if (saved === undefined) delete process.env.PLATFORM_ADMIN_USER_IDS;
        else process.env.PLATFORM_ADMIN_USER_IDS = saved;
      }
      expect((await probe(envAdmin.token)).statusCode).toBe(403);
    });

    it("a step-up spent on a platform mutation must be at most 5 minutes old", async () => {
      const target = customerA.workspaceId;
      const payload = {
        teamId: adminA.stepUpTeamId,
        targetWorkspaceId: target,
        organizationId: customerA.organizationId,
        key: "FEATURE_WEBHOOKS",
        kind: "FEATURE",
        value: true,
        source: "CUSTOM",
        reason: "five minute bound",
        expiresAtUtc: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      };
      const old = await approve(adminA, adminA.token, "CAPABILITY_GRANT", "workspace", target);
      await prisma.stepUpChallenge.update({
        where: { id: old },
        data: { approvedAtUtc: new Date(Date.now() - 6 * 60 * 1000) },
      });
      const refused = await h.app.inject({
        method: "POST",
        url: "/v1/packaging/entitlements/grant",
        headers: { ...bearer(adminA.token), "x-proovra-step-up-challenge-id": old },
        payload,
      });
      expect(refused.statusCode, refused.body).toBe(401);
      expect((refused.json() as { error: { code: string } }).error.code).toBe("STEP_UP_REQUIRED");
      expect(await prisma.entitlementGrant.count({ where: { teamId: target, key: "FEATURE_WEBHOOKS" } })).toBe(0);

      const fresh = await approve(adminA, adminA.token, "CAPABILITY_GRANT", "workspace", target);
      const granted = await h.app.inject({
        method: "POST",
        url: "/v1/packaging/entitlements/grant",
        headers: { ...bearer(adminA.token), "x-proovra-step-up-challenge-id": fresh },
        payload,
      });
      expect(granted.statusCode, granted.body).toBe(201);
      await prisma.entitlementGrant.deleteMany({ where: { teamId: target } });
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-15 / OA-42 — the audit export and the platform scope", () => {
    const marker = `oa15.export.${tag()}`;
    const ROWS = 230;

    beforeAll(async () => {
      for (let i = 0; i < ROWS; i += 1) {
        await audit.emitPlatformAudit({
          action: marker,
          outcome: "success",
          sourceApp: "API",
          actorUserId: i % 2 === 0 ? adminA.userId : adminB.userId,
          resourceType: "oa15_fixture",
          resourceId: i === 7 ? '=HYPERLINK("http://evil.test","x")' : i === 8 ? "@SUM(1)" : `row-${i}`,
        });
      }
    }, 600_000);

    const exportCsv = (query: string, token = adminA.token) =>
      h.app.inject({ method: "GET", url: `/v1/admin/audit-log/export?${query}`, headers: bearer(token) });
    const dataLines = (body: string) => body.split("\r\n").slice(1).filter((l) => l.length > 0);

    it("exports every matching row once (not the first 100), newest first, and says how many", async () => {
      const res = await exportCsv(`action=${encodeURIComponent(marker)}`);
      expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
      expect(res.headers["x-proovra-export-rows"]).toBe(String(ROWS));
      expect(res.headers["x-proovra-export-truncated"]).toBe("false");
      const header = res.body.split("\r\n")[0]!.split(",");
      const lines = dataLines(res.body);
      expect(lines).toHaveLength(ROWS);
      const idCol = header.indexOf("id");
      const atCol = header.indexOf("createdAt");
      const ids = lines.map((l) => l.split(",")[idCol]!);
      expect(new Set(ids).size).toBe(ROWS);
      const stamps = lines.map((l) => l.split(",")[atCol]!);
      expect([...stamps].sort().reverse()).toEqual(stamps);
      // The list, paged to the end with the same filter, is the same population.
      const listed: string[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page = await h.app.inject({
          method: "GET",
          url: `/v1/admin/audit-log?limit=100&action=${encodeURIComponent(marker)}${cursor ? `&cursor=${cursor}` : ""}`,
          headers: bearer(adminA.token),
        });
        const json = page.json() as { items: Array<{ id: string }>; nextCursor: string | null };
        listed.push(...json.items.map((r) => r.id));
        if (!json.nextCursor) break;
        cursor = json.nextCursor;
      }
      expect(listed).toEqual(ids);
    });

    it("applies the filters the list applies (actor, time window) and continues from a cursor", async () => {
      const byActor = await exportCsv(`action=${encodeURIComponent(marker)}&actorUserId=${adminB.userId}`);
      expect(dataLines(byActor.body)).toHaveLength(ROWS / 2);
      const future = await exportCsv(
        `action=${encodeURIComponent(marker)}&from=${encodeURIComponent(new Date(Date.now() + 3_600_000).toISOString())}`,
      );
      expect(future.statusCode).toBe(200);
      expect(dataLines(future.body)).toHaveLength(0);
      expect(future.headers["x-proovra-export-rows"]).toBe("0");

      const all = await exportCsv(`action=${encodeURIComponent(marker)}`);
      const header = all.body.split("\r\n")[0]!.split(",");
      const ids = dataLines(all.body).map((l) => l.split(",")[header.indexOf("id")]!);
      const tail = await exportCsv(`action=${encodeURIComponent(marker)}&cursor=${ids[99]}`);
      expect(dataLines(tail.body).map((l) => l.split(",")[header.indexOf("id")]!)).toEqual(ids.slice(100));
      const bad = await exportCsv(`action=${encodeURIComponent(marker)}&actorUserId=not-a-uuid`);
      expect(bad.statusCode).toBe(400);
    });

    it("neutralises formula-leading values and never exports free-form metadata", async () => {
      const res = await exportCsv(`action=${encodeURIComponent(marker)}`);
      expect(res.body).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
      expect(res.body).toContain(`"'@SUM(1)"`);
      expect(res.body).not.toMatch(/(^|,)=HYPERLINK/m);
      expect(res.body.split("\r\n")[0]).not.toContain("metadata");
      expect(res.body.split("\r\n")[0]).not.toContain("userAgent");
    });

    it("records the export itself: who, the filters and the count — and no row content", async () => {
      const before = new Date();
      const res = await exportCsv(`action=${encodeURIComponent(marker)}&actorUserId=${adminA.userId}`, adminB.token);
      expect(res.statusCode).toBe(200);
      const rows = await prisma.adminAuditLog.findMany({
        where: { action: "admin.audit_log_export", userId: adminB.userId, createdAt: { gte: before } },
      });
      expect(rows).toHaveLength(1);
      const meta = rows[0]!.metadata as Record<string, unknown>;
      expect(meta).toMatchObject({
        action: marker,
        actorUserId: adminA.userId,
        resultCount: ROWS / 2,
        truncated: false,
        scope: "all",
      });
      expect(JSON.stringify(meta)).not.toContain("HYPERLINK");
    });

    it("is refused for a customer owner and for an administrator whose verification lapsed", async () => {
      const owner = await exportCsv(`action=${encodeURIComponent(marker)}`, customerA.owner.token);
      expect(owner.statusCode).toBe(403);
      expect(owner.body).not.toContain(marker);
      const stale = await exportCsv(`action=${encodeURIComponent(marker)}`, await sessionFor(adminA, 40 * 60));
      expect(stale.statusCode).toBe(403);
      expect(refusalReason(stale)).toBe("PLATFORM_ADMIN_REVERIFICATION_REQUIRED");
    });

    it("OA-42 — scope=platform_admin keeps administrative events and leaves a customer's own events out; scope=all has both", async () => {
      const tenantAction = `oa42.customer.${tag()}`;
      await audit.emitTenantAudit({
        action: tenantAction,
        outcome: "success",
        sourceApp: "WEB",
        actorUserId: customerA.owner.userId,
        organizationId: customerA.organizationId,
        workspaceId: customerA.workspaceId,
        resourceType: "billing",
        resourceId: "list",
      });
      const list = async (query: string) =>
        (
          (
            await h.app.inject({ method: "GET", url: `/v1/admin/audit-log?limit=100&${query}`, headers: bearer(adminA.token) })
          ).json() as { items: Array<{ action: string; userId: string | null }> }
        ).items;
      // The customer's own event: present under "all", absent from the platform scope.
      expect((await list(`action=${encodeURIComponent(tenantAction)}&scope=all`)).length).toBe(1);
      expect((await list(`action=${encodeURIComponent(tenantAction)}`)).length).toBe(1);
      expect((await list(`action=${encodeURIComponent(tenantAction)}&scope=platform_admin`)).length).toBe(0);
      // An administrator's event: present under both.
      expect((await list(`action=${encodeURIComponent(marker)}&scope=platform_admin`)).length).toBe(100);
      // And the export honours the same scope.
      const scoped = await exportCsv(`action=${encodeURIComponent(tenantAction)}&scope=platform_admin`);
      expect(dataLines(scoped.body)).toHaveLength(0);
      const unscoped = await exportCsv(`action=${encodeURIComponent(tenantAction)}&scope=all`);
      expect(dataLines(unscoped.body)).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-17 — entitlement exceptions: list, revoke, customer binding, expiry", () => {
    const KEY = "FEATURE_WEBHOOKS";
    const grantPayload = (operator: Operator, tenant: OrganizationTenant, organizationId: string | null) => ({
      teamId: operator.stepUpTeamId,
      targetWorkspaceId: tenant.workspaceId,
      organizationId,
      key: KEY,
      kind: "FEATURE",
      value: true,
      source: "CUSTOM",
      reason: "Pilot of outbound webhooks agreed with the account team",
      expiresAtUtc: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    const grant = async (operator: Operator, tenant: OrganizationTenant, organizationId: string | null) => {
      const challenge = await approve(operator, operator.token, "CAPABILITY_GRANT", "workspace", tenant.workspaceId);
      return h.app.inject({
        method: "POST",
        url: "/v1/packaging/entitlements/grant",
        headers: { ...bearer(operator.token), "x-proovra-step-up-challenge-id": challenge },
        payload: grantPayload(operator, tenant, organizationId),
      });
    };
    const list = (token: string, organizationId: string) =>
      h.app.inject({
        method: "GET",
        url: `/v1/packaging/entitlements/grants?organizationId=${organizationId}`,
        headers: bearer(token),
      });
    const revoke = (
      operator: { token: string; stepUpTeamId: string },
      body: Record<string, unknown>,
      challenge?: string,
    ) =>
      h.app.inject({
        method: "POST",
        url: "/v1/packaging/entitlements/revoke",
        headers: { ...bearer(operator.token), ...(challenge ? { "x-proovra-step-up-challenge-id": challenge } : {}) },
        payload: { teamId: operator.stepUpTeamId, ...body },
      });

    it("a workspace of another customer is refused, and nothing is written", async () => {
      const wrong = await grant(await admin("oa17-x"), customerA, customerB.organizationId);
      expect(wrong.statusCode, wrong.body).toBe(409);
      expect((wrong.json() as { error: { code: string } }).error.code).toBe("WORKSPACE_NOT_IN_CUSTOMER");
      expect(await prisma.entitlementGrant.count({ where: { teamId: customerA.workspaceId } })).toBe(0);
    });

    it("grant → listed with scope, actor, reason and expiry → revoked by a second administrator → gone, audited, and no longer honoured", async () => {
      const before = await entitlements.resolveEntitlement({ prisma, teamId: customerA.workspaceId, key: KEY });
      // Two administrators of this section: one grants, the other revokes.
      const adminA = await admin("oa17-a");
      const adminB = await admin("oa17-b");
      const adminB2 = await admin("oa17-b2");
      const granted = await grant(adminA, customerA, customerA.organizationId);
      expect(granted.statusCode, granted.body).toBe(201);
      const grantId = (granted.json() as { grantId: string }).grantId;
      // An unrelated customer holds one too: it must survive everything below.
      const other = await grant(adminA, customerB, customerB.organizationId);
      expect(other.statusCode, other.body).toBe(201);
      const otherGrantId = (other.json() as { grantId: string }).grantId;

      expect(
        await entitlements.resolveEntitlement({ prisma, teamId: customerA.workspaceId, key: KEY }),
      ).toMatchObject({ value: true, source: "CUSTOM" });

      const listed = await list(adminB.token, customerA.organizationId);
      expect(listed.statusCode, listed.body).toBe(200);
      const grants = (listed.json() as { grants: Array<Record<string, unknown>> }).grants;
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({
        id: grantId,
        workspaceId: customerA.workspaceId,
        key: KEY,
        value: true,
        source: "CUSTOM",
        expired: false,
        reason: "Pilot of outbound webhooks agreed with the account team",
        grantedByUserId: adminA.userId,
      });
      expect(typeof grants[0]!.expiresAtUtc).toBe("string");
      expect((grants[0]!.grantedBy as { userId: string }).userId).toBe(adminA.userId);
      // Scoped to the named customer: B's grant is not in A's list.
      expect(grants.some((g) => g.id === otherGrantId)).toBe(false);

      // Denied: the customer's own owner can neither list nor revoke.
      expect((await list(customerA.owner.token, customerA.organizationId)).statusCode).toBe(403);
      const ownerRevoke = await revoke(
        { token: customerA.owner.token, stepUpTeamId: customerA.workspaceId },
        { targetWorkspaceId: customerA.workspaceId, organizationId: customerA.organizationId, grantId, reason: "self service" },
      );
      expect(ownerRevoke.statusCode, ownerRevoke.body).toBe(403);

      const body = {
        targetWorkspaceId: customerA.workspaceId,
        organizationId: customerA.organizationId,
        grantId,
        reason: "Pilot ended early at the customer's request",
      };
      // No step-up: refused.
      const noStepUp = await revoke(adminB, body);
      expect(noStepUp.statusCode, noStepUp.body).toBe(401);
      // A step-up for the right workspace cannot revoke through the wrong customer.
      const c1 = await approve(adminB, adminB.token, "CAPABILITY_REVOKE", "workspace", customerA.workspaceId);
      const wrongCustomer = await revoke(adminB, { ...body, organizationId: customerB.organizationId }, c1);
      expect(wrongCustomer.statusCode, wrongCustomer.body).toBe(409);
      // Nor can B's grant be revoked by naming A's workspace.
      const c2 = await approve(adminB, adminB.token, "CAPABILITY_REVOKE", "workspace", customerA.workspaceId);
      const crossGrant = await revoke(adminB, { ...body, grantId: otherGrantId }, c2);
      expect(crossGrant.statusCode, crossGrant.body).toBe(404);
      expect(await prisma.entitlementGrant.count({ where: { id: { in: [grantId, otherGrantId] } } })).toBe(2);

      const c3 = await approve(adminB, adminB.token, "CAPABILITY_REVOKE", "workspace", customerA.workspaceId);
      const revoked = await revoke(adminB, body, c3);
      expect(revoked.statusCode, revoked.body).toBe(200);

      // Readback: gone from the list, gone from storage, B's untouched.
      const after = (await list(adminA.token, customerA.organizationId)).json() as { grants: unknown[] };
      expect(after.grants).toHaveLength(0);
      expect(await prisma.entitlementGrant.count({ where: { id: grantId } })).toBe(0);
      expect(await prisma.entitlementGrant.count({ where: { id: otherGrantId } })).toBe(1);
      // No longer honoured: the resolver answers what it answered before the grant.
      expect(await entitlements.resolveEntitlement({ prisma, teamId: customerA.workspaceId, key: KEY })).toEqual(before);
      // Audited, with who and why and what it was.
      const rows = await prisma.adminAuditLog.findMany({
        where: { action: "billing.entitlement_revoked", resourceId: grantId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.userId).toBe(adminB.userId);
      expect(rows[0]!.workspaceId).toBe(customerA.workspaceId);
      expect(rows[0]!.metadata).toMatchObject({
        key: KEY,
        reason: "Pilot ended early at the customer's request",
        grantedByUserId: adminA.userId,
      });
      // Revoking again: nothing to revoke.
      const c4 = await approve(adminB2, adminB2.token, "CAPABILITY_REVOKE", "workspace", customerA.workspaceId);
      expect((await revoke(adminB2, body, c4)).statusCode).toBe(404);
    });

    it("an expired exception is listed as expired and no longer honoured", async () => {
      const baseline = await entitlements.resolveEntitlement({ prisma, teamId: customerA.workspaceId, key: KEY });
      const adminA = await admin("oa17-exp");
      const granted = await grant(adminA, customerA, customerA.organizationId);
      expect(granted.statusCode, granted.body).toBe(201);
      const grantId = (granted.json() as { grantId: string }).grantId;
      expect(
        await entitlements.resolveEntitlement({ prisma, teamId: customerA.workspaceId, key: KEY }),
      ).toMatchObject({ source: "CUSTOM" });
      await prisma.entitlementGrant.update({ where: { id: grantId }, data: { expiresAtUtc: new Date(Date.now() - 60_000) } });
      expect(await entitlements.resolveEntitlement({ prisma, teamId: customerA.workspaceId, key: KEY })).toEqual(baseline);
      const listed = (await list(adminA.token, customerA.organizationId)).json() as {
        grants: Array<{ id: string; expired: boolean }>;
      };
      expect(listed.grants.find((g) => g.id === grantId)?.expired).toBe(true);
      await prisma.entitlementGrant.deleteMany({ where: { id: grantId } });
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-30 — a roster search is audited without its term", () => {
    it("records who searched, the term's class and hash, the filters and the count; never the address", async () => {
      const before = new Date();
      const term = customerA.owner.email;
      const res = await h.app.inject({
        method: "GET",
        url: `/v1/admin/users?search=${encodeURIComponent(term)}&pageSize=10`,
        headers: bearer(adminA.token),
      });
      expect(res.statusCode, res.body).toBe(200);
      const found = res.json() as { items: Array<{ id: string }>; total: number };
      expect(found.items.some((u) => u.id === customerA.owner.userId)).toBe(true);
      const rows = await prisma.adminAuditLog.findMany({
        where: { action: "admin.roster_search", userId: adminA.userId, createdAt: { gte: before } },
      });
      expect(rows).toHaveLength(1);
      const meta = rows[0]!.metadata as Record<string, unknown>;
      expect(meta).toMatchObject({
        surface: "users",
        termClass: "email_like",
        termLength: term.length,
        resultCount: found.items.length,
        totalCount: found.total,
      });
      expect(String(meta.termHash)).toMatch(/^[0-9a-f]{32}$/);
      expect((meta.filters as Record<string, unknown>).pageSize).toBe(10);
      const stored = JSON.stringify(rows[0]);
      expect(stored).not.toContain(term);
      expect(stored).not.toContain(term.split("@")[0]!);
    });

    it("a roster page with no search term writes no search record; a workspace search writes one", async () => {
      const before = new Date();
      const plain = await h.app.inject({ method: "GET", url: "/v1/admin/users?pageSize=5", headers: bearer(adminB.token) });
      expect(plain.statusCode).toBe(200);
      expect(
        await prisma.adminAuditLog.count({
          where: { action: "admin.roster_search", userId: adminB.userId, createdAt: { gte: before } },
        }),
      ).toBe(0);
      const ws = await h.app.inject({
        method: "GET",
        url: "/v1/admin/workspaces?search=Point7&limit=5",
        headers: bearer(adminB.token),
      });
      expect(ws.statusCode, ws.body).toBe(200);
      const rows = await prisma.adminAuditLog.findMany({
        where: { action: "admin.roster_search", userId: adminB.userId, createdAt: { gte: before } },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.metadata).toMatchObject({ surface: "workspaces", termClass: "name_like" });
      expect(JSON.stringify(rows[0])).not.toContain("Point7");
    });

    it("a customer owner cannot search the roster, and no record claims they did", async () => {
      const before = new Date();
      const res = await h.app.inject({
        method: "GET",
        url: `/v1/admin/users?search=${encodeURIComponent(customerB.owner.email)}`,
        headers: bearer(customerA.owner.token),
      });
      expect(res.statusCode).toBe(403);
      expect(res.body).not.toContain(customerB.owner.userId);
      expect(
        await prisma.adminAuditLog.count({
          where: { action: "admin.roster_search", userId: customerA.owner.userId, createdAt: { gte: before } },
        }),
      ).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-31 — backup validation takes the gate restore validation takes", () => {
    const run = (leg: "backup" | "restore", token: string, teamId: string, challenge?: string) =>
      h.app.inject({
        method: "POST",
        url: `/v1/operations/recovery/validate-${leg}`,
        headers: { ...bearer(token), ...(challenge ? { "x-proovra-step-up-challenge-id": challenge } : {}) },
        payload: { teamId },
      });
    const reports = (teamId: string, since: Date) =>
      prisma.securityEvent.count({
        where: {
          teamId,
          eventType: { in: ["backup_validation_started", "restore_validation_started"] },
          createdAt: { gte: since },
        },
      });

    it("without a step-up both are refused and no report is written; with one, backup validation runs and records its report", async () => {
      const adminA = await admin("oa31-a");
      const since = new Date();
      for (const leg of ["backup", "restore"] as const) {
        const refused = await run(leg, adminA.token, adminA.stepUpTeamId);
        expect(refused.statusCode, `${leg}: ${refused.body}`).toBe(401);
        expect((refused.json() as { error: { code: string } }).error.code).toBe("STEP_UP_REQUIRED");
      }
      await h.handlersSettled();
      expect(await reports(adminA.stepUpTeamId, since)).toBe(0);

      // A step-up minted for the RESTORE resource does not run the BACKUP action.
      const restoreChallenge = await approve(
        adminA,
        adminA.token,
        "RESTORE_VALIDATION_EXECUTE",
        "recovery_validation",
        "restore",
      );
      expect((await run("backup", adminA.token, adminA.stepUpTeamId, restoreChallenge)).statusCode).toBe(401);

      const challenge = await approve(adminA, adminA.token, "RESTORE_VALIDATION_EXECUTE", "recovery_validation", "backup");
      const ok = await run("backup", adminA.token, adminA.stepUpTeamId, challenge);
      expect(ok.statusCode, ok.body).toBe(200);
      expect((ok.json() as { report: { kind: string } }).report.kind).toBe("backup_validation_report");
      // Single use.
      expect((await run("backup", adminA.token, adminA.stepUpTeamId, challenge)).statusCode).toBe(401);
    });

    it("an owner of the same workspace without platform authority is refused before any step-up question", async () => {
      const res = await run("backup", h.fixtures.teamA.ownerToken, h.fixtures.teamA.teamId);
      expect(res.statusCode, res.body).toBe(403);
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-39 — media-intelligence dismiss and retry", () => {
    const seedRun = (teamId: string) =>
      prisma.mediaIntelligenceRun.create({
        data: { teamId, evidenceId: randomUUID(), kind: "analyze_metadata", status: "FAILED", lastError: "synthetic" },
        select: { id: true },
      });
    const dismiss = (token: string, runId: string, teamId: string) =>
      h.app.inject({
        method: "POST",
        url: `/v1/ops/media-intelligence/runs/${runId}/dismiss`,
        headers: bearer(token),
        payload: { teamId, reason: "stuck after provider outage" },
      });
    const statusOf = async (id: string) =>
      (await prisma.mediaIntelligenceRun.findUnique({ where: { id }, select: { status: true } }))?.status;

    it("a platform administrator dismisses a run of a workspace they are not a member of; it is audited under platform authority", async () => {
      const run = await seedRun(customerA.workspaceId);
      expect(
        await prisma.teamMember.count({ where: { teamId: customerA.workspaceId, userId: adminA.userId } }),
      ).toBe(0);
      const res = await dismiss(adminA.token, run.id, customerA.workspaceId);
      expect(res.statusCode, res.body).toBe(200);
      expect(await statusOf(run.id)).toBe("DISMISSED");
      const rows = await prisma.adminAuditLog.findMany({
        where: { action: "operations.media_intelligence_run.dismissed", resourceId: run.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        userId: adminA.userId,
        workspaceId: customerA.workspaceId,
        actorAuthority: "PLATFORM_OPS",
      });
      expect(rows[0]!.metadata).toMatchObject({ reason: "stuck after provider outage" });
    });

    it("the named workspace must really own the run; an outsider, another customer's owner and a lapsed administrator change nothing", async () => {
      const run = await seedRun(customerA.workspaceId);
      // Platform authority, wrong workspace named.
      const wrong = await dismiss(adminA.token, run.id, customerB.workspaceId);
      expect(wrong.statusCode, wrong.body).toBe(409);
      // No authority at all.
      const out = await dismiss(outsider.token, run.id, customerA.workspaceId);
      expect([403, 404]).toContain(out.statusCode);
      // Another customer's owner: not a member of A's workspace.
      const cross = await dismiss(customerB.owner.token, run.id, customerA.workspaceId);
      expect([403, 404]).toContain(cross.statusCode);
      // An administrator whose verification lapsed: the distinct refusal.
      const stale = await dismiss(await sessionFor(adminA, 50 * 60), run.id, customerA.workspaceId);
      expect(stale.statusCode, stale.body).toBe(403);
      expect(refusalReason(stale)).toBe("PLATFORM_ADMIN_REVERIFICATION_REQUIRED");
      expect(await statusOf(run.id)).toBe("FAILED");
      expect(
        await prisma.adminAuditLog.count({
          where: { action: "operations.media_intelligence_run.dismissed", resourceId: run.id },
        }),
      ).toBe(0);
    });

    it("a retry is recorded before it is attempted", async () => {
      const jobId = `mi-run-${randomUUID()}`;
      const res = await h.app.inject({
        method: "POST",
        url: `/v1/ops/media-intelligence/runs/${jobId}/retry`,
        headers: bearer(adminA.token),
        payload: { teamId: adminA.stepUpTeamId },
      });
      // The job does not exist (or the queue is not reachable here): refused —
      expect([404, 503]).toContain(res.statusCode);
      await h.handlersSettled();
      // — and the request is on the record all the same, attributed.
      const requested = await prisma.adminAuditLog.findMany({
        where: { action: "operations.media_intelligence_job.retry_requested", resourceId: jobId },
      });
      expect(requested).toHaveLength(1);
      expect(requested[0]).toMatchObject({ userId: adminA.userId, actorAuthority: "PLATFORM_OPS" });
      // A customer owner is refused before any record is written.
      const otherJob = `mi-run-${randomUUID()}`;
      const denied = await h.app.inject({
        method: "POST",
        url: `/v1/ops/media-intelligence/runs/${otherJob}/retry`,
        headers: bearer(h.fixtures.teamA.ownerToken),
        payload: { teamId: h.fixtures.teamA.teamId },
      });
      expect(denied.statusCode).toBe(403);
      expect(await prisma.adminAuditLog.count({ where: { resourceId: otherJob } })).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe("OA-40 — customer suspension and resume", () => {
    const NOTE = "Internal: suspected credential stuffing from ASN 64500, ticket SEC-4412";
    const act = (
      leg: "suspend" | "resume",
      operator: { token: string; stepUpTeamId: string },
      organizationId: string,
      body: Record<string, unknown>,
      challenge?: string,
    ) =>
      h.app.inject({
        method: "POST",
        url: `/v1/admin/orgs/${organizationId}/${leg}`,
        headers: { ...bearer(operator.token), ...(challenge ? { "x-proovra-step-up-challenge-id": challenge } : {}) },
        payload: { teamId: operator.stepUpTeamId, ...body },
      });
    const orgStatus = async (id: string) =>
      (await prisma.organization.findUnique({ where: { id }, select: { status: true } }))?.status;

    it("a reason and a category are required, and the customer's own owner cannot suspend", async () => {
      const noReason = await act("suspend", adminA, customerB.organizationId, {});
      expect(noReason.statusCode, noReason.body).toBe(400);
      const noCategory = await act("suspend", adminA, customerB.organizationId, { reason: NOTE });
      expect(noCategory.statusCode, noCategory.body).toBe(400);
      const short = await act("suspend", adminA, customerB.organizationId, { reason: "short", reasonCategory: "SECURITY" });
      expect(short.statusCode, short.body).toBe(400);
      const owner = await act(
        "suspend",
        { token: customerB.owner.token, stepUpTeamId: customerB.workspaceId },
        customerB.organizationId,
        { reason: NOTE, reasonCategory: "SECURITY" },
      );
      expect(owner.statusCode, owner.body).toBe(403);
      // A valid request with no step-up is refused too.
      const noStepUp = await act("suspend", adminA, customerB.organizationId, { reason: NOTE, reasonCategory: "SECURITY" });
      expect(noStepUp.statusCode, noStepUp.body).toBe(401);
      expect(await orgStatus(customerB.organizationId)).toBe("ACTIVE");
    });

    it("suspend → both trails, a redacted notice and a truthful outcome → resume by the second administrator", async () => {
      const adminA = await admin("oa40-a");
      const adminB = await admin("oa40-b");
      const since = new Date();
      const c1 = await approve(adminA, adminA.token, "CAPABILITY_GRANT", "organization", customerB.organizationId);
      const suspended = await act(
        "suspend",
        adminA,
        customerB.organizationId,
        { reason: NOTE, reasonCategory: "SECURITY" },
        c1,
      );
      expect(suspended.statusCode, suspended.body).toBe(200);
      // Readback: this customer is suspended, the other is not.
      expect(await orgStatus(customerB.organizationId)).toBe("SUSPENDED");
      expect(await orgStatus(customerA.organizationId)).toBe("ACTIVE");

      // PLATFORM trail: actor, target, reason, category, outcome.
      const platformRows = await prisma.adminAuditLog.findMany({
        where: { action: "admin.organization_suspended", resourceId: customerB.organizationId },
      });
      expect(platformRows).toHaveLength(1);
      expect(platformRows[0]).toMatchObject({
        userId: adminA.userId,
        outcome: "success",
        actorAuthority: "PLATFORM_ADMIN",
        reasonCode: "SECURITY",
        resultingState: "SUSPENDED",
        organizationId: null,
        workspaceId: null,
      });
      expect((platformRows[0]!.metadata as { reason: string }).reason).toBe(NOTE);

      // CUSTOMER trail: the category, never the note.
      const orgEvents = await prisma.organizationAuditEvent.findMany({
        where: { organizationId: customerB.organizationId, eventType: "ORG_SUSPENDED" },
      });
      expect(orgEvents).toHaveLength(1);
      expect(orgEvents[0]!.metadata).toMatchObject({ reasonCategory: "SECURITY" });
      expect(JSON.stringify(orgEvents)).not.toContain("SEC-4412");
      await h.handlersSettled();
      const tenantRows = await prisma.adminAuditLog.findMany({
        where: { organizationId: customerB.organizationId, createdAt: { gte: since } },
      });
      expect(tenantRows.some((r) => r.action === "identity.organization_suspended")).toBe(true);
      expect(JSON.stringify(tenantRows)).not.toContain("SEC-4412");
      expect(JSON.stringify(tenantRows)).not.toContain("credential stuffing");

      // NOTICE: addressed to the organization's owner, redacted, and the
      // response says exactly what the delivery rows say.
      const notification = (
        suspended.json() as {
          customerNotification: { state: string; recipients: number; sent: number; queued: number; failed: number };
        }
      ).customerNotification;
      expect(notification.recipients).toBeGreaterThanOrEqual(1);
      const deliveries = await prisma.notificationDelivery.findMany({
        where: { eventType: "ORGANIZATION_SUSPENDED", recipientUserId: customerB.owner.userId },
      });
      expect(deliveries).toHaveLength(1);
      const delivered = JSON.stringify(deliveries);
      expect(delivered).not.toContain("SEC-4412");
      expect(delivered).not.toContain("credential stuffing");
      const all = await prisma.notificationDelivery.findMany({
        where: { eventType: "ORGANIZATION_SUSPENDED", createdAt: { gte: since } },
        select: { status: true, renderedPreview: true },
      });
      const sentRows = all.filter((d) => d.status === "SENT" || d.status === "DELIVERED").length;
      const queuedRows = all.filter((d) => d.status === "RETRY_SCHEDULED" || d.status === "PENDING").length;
      const failedRows = all.filter((d) => d.status === "FAILED" || d.status === "CANCELLED").length;
      expect(notification.sent).toBe(sentRows);
      expect(notification.queued).toBe(queuedRows);
      expect(notification.failed).toBe(failedRows);
      if (failedRows > 0 && sentRows === 0 && queuedRows === 0) expect(notification.state).toBe("failed");
      if (sentRows > 0 && failedRows === 0 && queuedRows === 0) expect(notification.state).toBe("sent");
      for (const d of all) {
        if (d.renderedPreview) {
          expect(d.renderedPreview).toContain("a security review");
          expect(d.renderedPreview).not.toContain("SEC-4412");
        }
      }
      // The notice's outcome is on the platform trail as well.
      expect(
        await prisma.adminAuditLog.count({
          where: { action: "admin.organization_suspension_notice", resourceId: customerB.organizationId },
        }),
      ).toBe(1);

      // Suspending again is refused and writes no second platform record.
      const c2 = await approve(adminA, adminA.token, "CAPABILITY_GRANT", "organization", customerB.organizationId);
      const again = await act(
        "suspend",
        adminA,
        customerB.organizationId,
        { reason: NOTE, reasonCategory: "SECURITY" },
        c2,
      );
      expect(again.statusCode, again.body).toBe(409);
      expect(
        await prisma.adminAuditLog.count({
          where: { action: "admin.organization_suspended", resourceId: customerB.organizationId },
        }),
      ).toBe(1);

      // RESUME — by the second administrator, reason required.
      const noReason = await act("resume", adminB, customerB.organizationId, {});
      expect(noReason.statusCode, noReason.body).toBe(400);
      const c3 = await approve(adminB, adminB.token, "CAPABILITY_GRANT", "organization", customerB.organizationId);
      const RESUME_NOTE = "Internal: review closed, no compromise found, ticket SEC-4412";
      const resumed = await act(
        "resume",
        adminB,
        customerB.organizationId,
        { reason: RESUME_NOTE, reasonCategory: "SECURITY" },
        c3,
      );
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect(await orgStatus(customerB.organizationId)).toBe("ACTIVE");
      const resumeRows = await prisma.adminAuditLog.findMany({
        where: { action: "admin.organization_resumed", resourceId: customerB.organizationId },
      });
      expect(resumeRows).toHaveLength(1);
      expect(resumeRows[0]).toMatchObject({ userId: adminB.userId, reasonCode: "SECURITY", resultingState: "ACTIVE" });
      expect((resumeRows[0]!.metadata as { reason: string }).reason).toBe(RESUME_NOTE);
      expect((resumed.json() as { customerNotification: { state: string } }).customerNotification.state).toMatch(
        /^(sent|queued|partial|failed|skipped|no_recipients)$/,
      );
      const resumeNotices = await prisma.notificationDelivery.findMany({
        where: { eventType: "ORGANIZATION_RESUMED", recipientUserId: customerB.owner.userId },
      });
      expect(resumeNotices).toHaveLength(1);
      expect(JSON.stringify(resumeNotices)).not.toContain("SEC-4412");
    });
  });
});
