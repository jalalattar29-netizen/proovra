/**
 * OA-24 — the operator command's service on a real PostgreSQL: a grant and a
 * revoke through `changePlatformAdmin`, with the role read back from storage,
 * the audit rows in the real hash chain, the platform gate following the change
 * on the very next request, and the user-detail read stating effective
 * authority and its source.
 *
 * Synthetic accounts only. The last-administrator rule and the bootstrap path
 * need a database with no other administrator, which this shared database is
 * not; they are proven against an in-memory table in
 * oa-r1-platform-admin-authority.test.ts.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import type { Operator } from "./helpers/operator-step-up.js";
import type { SeededUser } from "./point7/product-fixtures.js";

type Prisma = import("@prisma/client").PrismaClient;

describe("OA-24 — platform administration grant and revoke (live PostgreSQL)", () => {
  let h: IntegrationHarness;
  let prisma: Prisma;
  let fixtures: typeof import("./point7/product-fixtures.js");
  let signJwt: typeof import("../src/services/jwt.js").signJwt;
  let stepUp: typeof import("./helpers/operator-step-up.js");
  let authority: typeof import("../src/services/platform-admin-authority.service.js");

  let actor: Operator;
  let candidate: SeededUser;
  let bystander: SeededUser;
  let candidateToken: string;

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const deps = () => ({
    prisma: prisma as never,
    tag: `oa24-${randomUUID().slice(0, 8)}`,
    mintToken: (userId: string, email: string) =>
      signJwt(
        { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000) },
        process.env.AUTH_JWT_SECRET as string,
        3600,
      ),
  });
  const role = async (userId: string) =>
    (await prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } }))?.platformRole ?? null;
  const probe = (token: string) =>
    h.app.inject({ method: "GET", url: "/v1/admin/audit-log?limit=1", headers: bearer(token) });
  const REASON = "Joining the platform on-call rota, ticket OPS-118";

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    prisma = (await import("../src/db.js")).prisma as unknown as Prisma;
    fixtures = await import("./point7/product-fixtures.js");
    ({ signJwt } = await import("../src/services/jwt.js"));
    stepUp = await import("./helpers/operator-step-up.js");
    authority = await import("../src/services/platform-admin-authority.service.js");

    actor = await stepUp.seedOperator(h, deps(), prisma, "oa24-actor");
    candidate = await fixtures.seedUser(deps(), "oa24-candidate");
    bystander = await fixtures.seedUser(deps(), "oa24-bystander");
    // The candidate's own session, already verified with a second factor: what
    // decides admission below is the ROLE, read on each request.
    const now = Math.floor(Date.now() / 1000);
    candidateToken = signJwt(
      { sub: candidate.userId, provider: "EMAIL", email: candidate.email, authMethod: "PASSWORD", authAt: now, mfaAt: now },
      process.env.AUTH_JWT_SECRET as string,
      3600,
    );
    await fixtures.registerSessionForToken(deps(), candidate.userId, candidateToken);
  }, 900_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 300_000);

  it("the inventory names the actor as a database administrator and does not list ordinary accounts", async () => {
    const inventory = await authority.listPlatformAdministrators(prisma);
    const me = inventory.administrators.find((a) => a.userId === actor.userId);
    expect(me).toMatchObject({ email: actor.email, sources: ["database"] });
    expect(inventory.administrators.some((a) => a.userId === candidate.userId)).toBe(false);
  });

  it("an ordinary account cannot grant, a reason is required, and neither refusal writes anything", async () => {
    const byOutsider = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: candidate.userId, actorUserId: bystander.userId, reason: REASON, apply: true },
      prisma,
    );
    expect(byOutsider).toMatchObject({ ok: false, code: "ACTOR_NOT_AUTHORIZED", applied: false });
    const noReason = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: candidate.userId, actorUserId: actor.userId, reason: "", apply: true },
      prisma,
    );
    expect(noReason.code).toBe("REASON_REQUIRED");
    // The candidate cannot grant themselves either.
    const self = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: candidate.userId, actorUserId: candidate.userId, reason: REASON, apply: true },
      prisma,
    );
    expect(self.code).toBe("ACTOR_NOT_AUTHORIZED");
    expect(await role(candidate.userId)).toBeNull();
    expect(
      await prisma.adminAuditLog.count({ where: { action: "admin.platform_admin_granted", resourceId: candidate.userId } }),
    ).toBe(0);
    expect((await probe(candidateToken)).statusCode).toBe(403);
  });

  it("a dry run writes nothing; --apply grants, is audited, and the gate admits the account on its next request", async () => {
    const plan = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: candidate.userId, actorUserId: actor.userId, reason: REASON, apply: false },
      prisma,
    );
    expect(plan).toMatchObject({ ok: true, code: "WOULD_GRANT", applied: false, sourcesAfter: ["database"] });
    expect(plan.effectiveAdministrators.after).toBe(plan.effectiveAdministrators.before + 1);
    expect(await role(candidate.userId)).toBeNull();
    expect((await probe(candidateToken)).statusCode).toBe(403);

    const done = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: candidate.userId, actorUserId: actor.userId, reason: REASON, apply: true },
      prisma,
    );
    expect(done).toMatchObject({ ok: true, code: "GRANTED", applied: true });
    // Readback: the target changed, the bystander did not.
    expect(await role(candidate.userId)).toBe("admin");
    expect(await role(bystander.userId)).toBeNull();
    const rows = await prisma.adminAuditLog.findMany({
      where: { action: "admin.platform_admin_granted", resourceId: candidate.userId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: actor.userId,
      actorAuthority: "PLATFORM_ADMIN",
      resourceType: "user",
      resultingState: "ADMIN",
      reasonCode: "OPERATOR_GRANT",
    });
    expect(rows[0]!.metadata).toMatchObject({ reason: REASON, via: "operator_command", sourcesAfter: ["database"] });
    // Effective at once, with the token the account already held.
    expect((await probe(candidateToken)).statusCode).toBe(200);

    // The console's user detail states the authority and where it comes from.
    const detail = await h.app.inject({
      method: "GET",
      url: `/v1/admin/users/${candidate.userId}`,
      headers: bearer(actor.token),
    });
    expect(detail.statusCode, detail.body).toBe(200);
    expect((detail.json() as { platformAuthority: unknown }).platformAuthority).toEqual({
      effective: true,
      sources: ["database"],
    });
    const plain = await h.app.inject({
      method: "GET",
      url: `/v1/admin/users/${bystander.userId}`,
      headers: bearer(actor.token),
    });
    expect((plain.json() as { platformAuthority: unknown }).platformAuthority).toEqual({ effective: false, sources: [] });

    // Granting again changes nothing and records nothing.
    const again = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: candidate.userId, actorUserId: actor.userId, reason: REASON, apply: true },
      prisma,
    );
    expect(again).toMatchObject({ ok: true, code: "NO_CHANGE_ALREADY_ADMIN", applied: false });
    expect(
      await prisma.adminAuditLog.count({ where: { action: "admin.platform_admin_granted", resourceId: candidate.userId } }),
    ).toBe(1);
  });

  it("an environment-listed account is shown with that source, and revoking its database role says it remains an administrator", async () => {
    const saved = process.env.PLATFORM_ADMIN_USER_IDS;
    // Another entry on the allow-list, naming no account: it must be counted,
    // never shown.
    const otherEntry = randomUUID();
    try {
      process.env.PLATFORM_ADMIN_USER_IDS = [saved, candidate.userId, otherEntry].filter(Boolean).join(",");
      const detail = await h.app.inject({
        method: "GET",
        url: `/v1/admin/users/${candidate.userId}`,
        headers: bearer(actor.token),
      });
      expect((detail.json() as { platformAuthority: unknown }).platformAuthority).toEqual({
        effective: true,
        sources: ["database", "environment"],
      });
      const plan = await authority.changePlatformAdmin(
        { action: "revoke", targetUserId: candidate.userId, actorUserId: actor.userId, reason: REASON, apply: false },
        prisma,
      );
      expect(plan).toMatchObject({ ok: true, code: "WOULD_REVOKE", sourcesAfter: ["environment"] });
      expect(plan.effectiveAdministrators.after).toBe(plan.effectiveAdministrators.before);
      expect(plan.warnings.join(" ")).toMatch(/REMAINS an administrator/);
      // The answer speaks about the target only: no other allow-list entry
      // appears in it, just the count of entries that name no usable account.
      expect(JSON.stringify(plan)).not.toContain(otherEntry);
      expect(plan.warnings.join(" ")).toMatch(/on the deployment allow-list name no usable account/);
    } finally {
      if (saved === undefined) delete process.env.PLATFORM_ADMIN_USER_IDS;
      else process.env.PLATFORM_ADMIN_USER_IDS = saved;
    }
  });

  it("revoke is audited and the gate refuses the same token on its next request", async () => {
    expect((await probe(candidateToken)).statusCode).toBe(200);
    const done = await authority.changePlatformAdmin(
      { action: "revoke", targetUserId: candidate.userId, actorUserId: actor.userId, reason: "Left the on-call rota, ticket OPS-140", apply: true },
      prisma,
    );
    expect(done).toMatchObject({ ok: true, code: "REVOKED", applied: true, sourcesAfter: [] });
    expect(done.effectiveAdministrators.after).toBe(done.effectiveAdministrators.before - 1);
    expect(await role(candidate.userId)).toBeNull();
    expect(await role(actor.userId)).toBe("admin");
    const rows = await prisma.adminAuditLog.findMany({
      where: { action: "admin.platform_admin_revoked", resourceId: candidate.userId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: actor.userId, resultingState: "NOT_ADMIN", reasonCode: "OPERATOR_REVOKE" });
    expect((await probe(candidateToken)).statusCode).toBe(403);
    // And the revoked account can no longer act as the actor of a grant.
    const byRevoked = await authority.changePlatformAdmin(
      { action: "grant", targetUserId: bystander.userId, actorUserId: candidate.userId, reason: REASON, apply: true },
      prisma,
    );
    expect(byRevoked.code).toBe("ACTOR_NOT_AUTHORIZED");
    expect(await role(bystander.userId)).toBeNull();
  });
});
