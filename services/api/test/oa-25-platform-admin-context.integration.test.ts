/**
 * OA-25 — the platform context tells the shell whether a platform
 * administrator's SESSION currently satisfies the console's second-factor
 * rule, so the "Platform admin" entry can read "verification required"
 * instead of vanishing. Live PostgreSQL 16.
 *
 * The field is presentation only. What it must never do is grant: the
 * `/v1/admin/*` gate still refuses the same session, proven here side by side.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import { bootIntegrationHarness } from "./integration-harness.js";
import { seedUser, type FixtureDeps, type SeededUser } from "./point7/product-fixtures.js";

describe("OA-25 — platform.adminSessionVerification on the context envelope", () => {
  let harness: IntegrationHarness;
  let prisma: typeof import("../src/db.js")["prisma"];
  let admin: SeededUser;
  let ordinary: SeededUser;
  let verifiedToken: string;
  let unverifiedToken: string;

  const get = (url: string, token: string) =>
    harness.app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });

  beforeAll(async () => {
    harness = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    const { signJwt } = await import("../src/services/jwt.js");
    const secret = process.env.AUTH_JWT_SECRET!;
    const mint = (userId: string, email: string, mfa: boolean) =>
      signJwt(
        {
          sub: userId,
          provider: "EMAIL",
          email,
          authMethod: "PASSWORD",
          authAt: Math.floor(Date.now() / 1000),
          ...(mfa ? { mfaAt: Math.floor(Date.now() / 1000) } : {}),
        },
        secret,
        60 * 60,
      );
    const deps: FixtureDeps = {
      prisma: prisma as never,
      tag: `oa25-${Date.now().toString(36)}`,
      // The seeded session is the UNVERIFIED one (no second factor).
      mintToken: (userId, email) => mint(userId, email, false),
    };
    admin = await seedUser(deps, "oa25-admin");
    await prisma.user.update({ where: { id: admin.userId }, data: { platformRole: "admin" } });
    ordinary = await seedUser(deps, "oa25-user");
    unverifiedToken = admin.token;

    // A second, MFA-verified session for the same administrator.
    const verifiedDeps: FixtureDeps = { ...deps, mintToken: (userId, email) => mint(userId, email, true) };
    const again = await seedUser(verifiedDeps, "oa25-admin-verified");
    await prisma.user.update({ where: { id: again.userId }, data: { platformRole: "admin" } });
    verifiedToken = again.token;
  }, 240_000);

  afterAll(async () => {
    await harness?.cleanup();
  });

  it("an administrator whose session verified a second factor reads VERIFIED", async () => {
    const res = await get("/v1/platform/context", verifiedToken);
    expect(res.statusCode).toBe(200);
    const platform = JSON.parse(res.body).platform;
    expect(platform.isPlatformAdmin).toBe(true);
    expect(platform.adminSessionVerification).toBe("VERIFIED");
    expect((await get("/v1/admin/overview", verifiedToken)).statusCode).toBe(200);
  });

  it("an administrator whose session owes the factor is still an administrator, marked REQUIRED — and the admin API still refuses", async () => {
    const res = await get("/v1/platform/context", unverifiedToken);
    expect(res.statusCode).toBe(200);
    const platform = JSON.parse(res.body).platform;
    // Not treated as a non-admin…
    expect(platform.isPlatformAdmin).toBe(true);
    // …and told apart from a verified one.
    expect(platform.adminSessionVerification).toBe("REQUIRED");
    // The label grants nothing.
    const refused = await get("/v1/admin/overview", unverifiedToken);
    expect(refused.statusCode).toBe(403);
    expect(refused.body).toContain("PLATFORM_ADMIN_MFA_REQUIRED");
  });

  it("everybody else gets null — no statement, and no admin", async () => {
    const res = await get("/v1/platform/context", ordinary.token);
    expect(res.statusCode).toBe(200);
    const platform = JSON.parse(res.body).platform;
    expect(platform.isPlatformAdmin).toBe(false);
    expect(platform.adminSessionVerification).toBeNull();
    expect((await get("/v1/admin/overview", ordinary.token)).statusCode).toBe(403);
  });
});
