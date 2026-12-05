/**
 * PHASE 4 §7.6 (2026-07-22) — organization suspend/resume lifecycle.
 *
 * suspendOrganization (CUSTOMER-only, reversible):
 *   status → SUSPENDED (master halt: authorize + checkOrgAccess +
 *   switcher all key off it); workspace-member sessions revoked; SSO
 *   ACTIVE→SUSPENDED; SCIM tokens ACTIVE→SUSPENDED; open invites
 *   expired; API credentials soft-paused via disabledAtUtc (NEVER
 *   REVOKED — revocation is permanent by contract) with the paused ids
 *   recorded in the ORG_SUSPENDED audit event; switcher pointers
 *   cleared. Memberships, webhooks, Evidence, audit: untouched.
 *
 * resumeOrganization: SUSPENDED → ACTIVE; marker-status SSO/SCIM flips
 *   back; EXACTLY the audit-recorded credential ids re-enabled; invites
 *   and sessions NOT restored (re-issue / re-authenticate).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({
  calls: [] as { model: string; method: string; args: unknown[] }[],
  org: null as Record<string, unknown> | null,
  teams: [{ id: "t1" }, { id: "t2" }] as { id: string }[],
  activeMemberUserIds: ["u1", "u2"] as string[],
  pausableCredentials: [{ id: "cred-1" }, { id: "cred-2" }] as { id: string }[],
  latestSuspendEvent: null as { metadata: unknown } | null,
  sessionsRevoked: [] as unknown[],
}));

function makeTx() {
  return new Proxy(
    {},
    {
      get(_t, model: string) {
        // The termination lock resume serialises on.
        if (model === "$executeRaw") return async () => 0;
        /**
         * ARCH-004 (2026-08-07) — the transaction client now also carries
         * `$queryRawUnsafe`, because Organization suspension/resume moves
         * governance memberships through the ONE lifecycle orchestrator, which
         * uses a single guarded UPDATE ... RETURNING (the generation fence
         * cannot be expressed as a Prisma `updateMany`).
         *
         * Modelled FAITHFULLY rather than stubbed to `undefined`: the calls are
         * recorded like every other, and it answers with the empty result set a
         * fixture whose Organization has no memberships would genuinely
         * produce. The suspend/resume membership behaviour itself is proven
         * against a real database in
         * `phase-12-arch-004-org-membership-lifecycle.integration.test.ts`
         * case 9.
         */
        if (model === "$queryRawUnsafe") {
          return async (...args: unknown[]) => {
            H.calls.push({ model: "$queryRawUnsafe", method: "call", args });
            return [];
          };
        }
        return new Proxy(
          {},
          {
            get(_t2, method: string) {
              return async (...args: unknown[]) => {
                H.calls.push({ model, method, args });
                if (model === "organization" && method === "findUnique")
                  return H.org;
                if (model === "team" && method === "findMany") return H.teams;
                if (model === "teamMember" && method === "findMany")
                  return H.activeMemberUserIds.map((userId) => ({ userId }));
                if (model === "apiCredential" && method === "findMany")
                  return H.pausableCredentials;
                if (
                  model === "organizationAuditEvent" &&
                  method === "findFirst"
                )
                  return H.latestSuspendEvent;
                if (method === "findFirst" || method === "findUnique")
                  return null;
                if (method === "findMany") return [];
                if (method === "updateMany") {
                  // Echo a plausible affected count for effect summaries.
                  return { count: 2 };
                }
                if (method === "create") return { id: "created-1" };
                return {};
              };
            },
          },
        );
      },
    },
  );
}

vi.mock("../src/db.js", () => {
  const base = makeTx();
  return {
    prisma: new Proxy(base as object, {
      get(t, prop: string) {
        if (prop === "$transaction") {
          return async (cb: (tx: unknown) => Promise<unknown>) => cb(makeTx());
        }
        return (t as Record<string, unknown>)[prop];
      },
    }),
  };
});

vi.mock("../src/services/platform-audit-log.service.js", () => ({
  appendPlatformAuditLog: async () => ({}),
}));

vi.mock(
  "../src/services/identity-security/session-revocation.service.js",
  () => ({
    revokeAllSessionsForUser: async (input: unknown) => {
      H.sessionsRevoked.push(input);
    },
    // PRO-T1-05 (DEC-08) — Organization suspension goes through the canonical
    // authority-loss scope (managed: every session; self-serve: org SSO only).
    revokeSessionsForAuthorityLoss: async (input: { userId: string; reason: string }) => {
      H.sessionsRevoked.push({ userId: input.userId, reason: input.reason });
      return { scope: "ACCOUNT", revoked: 1 };
    },
  }),
);

import {
  ORG_SUSPENSION_STATUS,
  resumeOrganization,
  suspendOrganization,
} from "../src/services/organization/org-lifecycle.service.js";

beforeEach(() => {
  H.calls = [];
  H.org = { id: "o1", kind: "CUSTOMER", status: "ACTIVE" };
  H.teams = [{ id: "t1" }, { id: "t2" }];
  H.activeMemberUserIds = ["u1", "u2"];
  H.pausableCredentials = [{ id: "cred-1" }, { id: "cred-2" }];
  H.latestSuspendEvent = {
    metadata: { pausedApiCredentialIds: ["cred-1", "cred-2"] },
  };
  H.sessionsRevoked = [];
});

const callsFor = (model: string, method?: string) =>
  H.calls.filter(
    (c) => c.model === model && (method === undefined || c.method === method),
  );

function assertPreservation() {
  expect(H.calls.some((c) => c.model === "evidence")).toBe(false);
  expect(
    H.calls.some((c) => c.method === "delete" || c.method === "deleteMany"),
  ).toBe(false);
  // Org suspension never touches membership rows (§7.6 recorded decision).
  expect(
    callsFor("teamMember").filter((c) => c.method !== "findMany"),
  ).toEqual([]);
  // OA-40 — the lifecycle now READS the owners and administrators it notifies;
  // it still never writes a membership row here.
  expect(
    callsFor("organizationMembership").filter((c) => c.method !== "findMany"),
  ).toEqual([]);
}

describe("Phase 4 §7.6 — suspendOrganization", () => {
  it("full effect matrix on a CUSTOMER ACTIVE org", async () => {
    const result = await suspendOrganization({
      organizationId: "o1",
      actorUserId: "admin-1",
      reason: "OA-40 test fixture reason", reasonCategory: "OTHER",
    });

    // 1. Master halt.
    const orgUpdate = callsFor("organization", "update")[0];
    expect(orgUpdate.args[0]).toMatchObject({ data: { status: "SUSPENDED" } });

    // 3. SSO reversibly halted. Members audit DOM-13 — connections and SCIM
    // tokens are the ORGANIZATION's, so the flip is keyed by organizationId
    // (exact where: no workspace-id scoping survives beside it).
    const sso = callsFor("ssoConnection", "updateMany")[0];
    expect(sso.args[0]).toEqual({
      where: { organizationId: "o1", status: "ACTIVE" },
      data: { status: ORG_SUSPENSION_STATUS },
    });

    // 4. SCIM reversibly halted.
    const scim = callsFor("scimProvisioningToken", "updateMany")[0];
    expect(scim.args[0]).toEqual({
      where: { organizationId: "o1", status: "ACTIVE" },
      data: { status: ORG_SUSPENSION_STATUS },
    });

    // 5. Open invites expired.
    const invites = callsFor("organizationInvite", "updateMany")[0];
    expect(invites.args[0]).toMatchObject({
      where: { organizationId: "o1", acceptedAt: null, revokedAt: null },
    });
    expect(
      (invites.args[0] as { data: { expiresAt: Date } }).data.expiresAt,
    ).toBeInstanceOf(Date);

    // 6. Credentials soft-paused, NEVER revoked.
    const cred = callsFor("apiCredential", "updateMany")[0];
    expect(cred.args[0]).toMatchObject({
      where: { id: { in: ["cred-1", "cred-2"] } },
    });
    const credData = (cred.args[0] as { data: Record<string, unknown> }).data;
    expect(credData.disabledAtUtc).toBeInstanceOf(Date);
    expect(credData.status).toBeUndefined();

    // 7. Switcher pointers cleared.
    const users = callsFor("user", "updateMany")[0];
    expect(users.args[0]).toMatchObject({
      where: { currentWorkspaceId: { in: ["t1", "t2"] } },
      data: { currentWorkspaceId: null },
    });

    // 2. Sessions revoked per distinct workspace member, AFTER commit.
    expect(H.sessionsRevoked).toEqual([
      { userId: "u1", reason: "ORG_SUSPENDED" },
      { userId: "u2", reason: "ORG_SUSPENDED" },
    ]);
    expect(result.sessionsRevokedForUsers).toBe(2);

    // Audit event carries the resume contract.
    const audit = callsFor("organizationAuditEvent", "create")[0];
    const auditData = (audit.args[0] as { data: Record<string, unknown> })
      .data;
    expect(auditData.eventType).toBe("ORG_SUSPENDED");
    expect(auditData.metadata).toMatchObject({
      pausedApiCredentialIds: ["cred-1", "cred-2"],
    });

    // Untouched surfaces.
    expect(callsFor("webhookEndpoint")).toEqual([]);
    assertPreservation();
  });

  it("refuses SYSTEM orgs, ARCHIVED orgs, and double-suspension", async () => {
    H.org = { id: "o1", kind: "SYSTEM", status: "ACTIVE" };
    await expect(
      suspendOrganization({ organizationId: "o1", actorUserId: "a", reason: "OA-40 test fixture reason", reasonCategory: "OTHER" }),
    ).rejects.toMatchObject({ code: "NOT_CUSTOMER_ORGANIZATION" });

    H.org = { id: "o1", kind: "CUSTOMER", status: "ARCHIVED" };
    await expect(
      suspendOrganization({ organizationId: "o1", actorUserId: "a", reason: "OA-40 test fixture reason", reasonCategory: "OTHER" }),
    ).rejects.toMatchObject({ code: "ORG_ARCHIVED_PERMANENT" });

    H.org = { id: "o1", kind: "CUSTOMER", status: "SUSPENDED" };
    await expect(
      suspendOrganization({ organizationId: "o1", actorUserId: "a", reason: "OA-40 test fixture reason", reasonCategory: "OTHER" }),
    ).rejects.toMatchObject({ code: "ORG_ALREADY_SUSPENDED" });

    expect(H.sessionsRevoked).toEqual([]);
    expect(
      H.calls.filter((c) =>
        /^(create|update|updateMany|upsert|delete|deleteMany)$/.test(c.method),
      ),
    ).toEqual([]);
  });
});

describe("Phase 4 §7.6 — resumeOrganization", () => {
  beforeEach(() => {
    H.org = { id: "o1", kind: "CUSTOMER", status: "SUSPENDED" };
  });

  it("restores status + marker-matched SSO/SCIM/credentials; invites/sessions stay dark", async () => {
    const result = await resumeOrganization({
      organizationId: "o1",
      actorUserId: "admin-1",
      reason: "OA-40 test fixture reason", reasonCategory: "OTHER",
    });

    const orgUpdate = callsFor("organization", "update")[0];
    expect(orgUpdate.args[0]).toMatchObject({ data: { status: "ACTIVE" } });

    // DOM-13 — marker-matched restore, keyed by the owning Organization.
    const sso = callsFor("ssoConnection", "updateMany")[0];
    expect(sso.args[0]).toEqual({
      where: { organizationId: "o1", status: ORG_SUSPENSION_STATUS },
      data: { status: "ACTIVE" },
    });
    const scim = callsFor("scimProvisioningToken", "updateMany")[0];
    expect(scim.args[0]).toEqual({
      where: { organizationId: "o1", status: ORG_SUSPENSION_STATUS },
      data: { status: "ACTIVE" },
    });

    // EXACTLY the audit-recorded ids, still-disabled guard included.
    const cred = callsFor("apiCredential", "updateMany")[0];
    expect(cred.args[0]).toMatchObject({
      where: {
        id: { in: ["cred-1", "cred-2"] },
        disabledAtUtc: { not: null },
      },
      data: { disabledAtUtc: null, disabledByUserId: null },
    });

    // NOT restored on resume.
    expect(callsFor("organizationInvite")).toEqual([]);
    expect(H.sessionsRevoked).toEqual([]);

    const audit = callsFor("organizationAuditEvent", "create")[0];
    expect(
      (audit.args[0] as { data: { eventType: string } }).data.eventType,
    ).toBe("ORG_RESUMED");

    expect(result.organizationId).toBe("o1");
    assertPreservation();
  });

  it("only a SUSPENDED org resumes (ACTIVE and ARCHIVED refuse)", async () => {
    H.org = { id: "o1", kind: "CUSTOMER", status: "ACTIVE" };
    await expect(
      resumeOrganization({ organizationId: "o1", actorUserId: "a", reason: "OA-40 test fixture reason", reasonCategory: "OTHER" }),
    ).rejects.toMatchObject({ code: "ORG_NOT_SUSPENDED" });

    H.org = { id: "o1", kind: "CUSTOMER", status: "ARCHIVED" };
    await expect(
      resumeOrganization({ organizationId: "o1", actorUserId: "a", reason: "OA-40 test fixture reason", reasonCategory: "OTHER" }),
    ).rejects.toMatchObject({ code: "ORG_NOT_SUSPENDED" });
  });

  it("resume with no recorded suspend event re-enables nothing", async () => {
    H.latestSuspendEvent = null;
    const result = await resumeOrganization({
      organizationId: "o1",
      actorUserId: "admin-1",
      reason: "OA-40 test fixture reason", reasonCategory: "OTHER",
    });
    expect(result.apiCredentialsRestored).toBe(0);
    expect(callsFor("apiCredential", "updateMany")).toEqual([]);
  });
});

describe("Phase 4 §7.6 — access/switcher gates key off SUSPENDED", () => {
  it("checkOrgAccess denies members of a SUSPENDED org", async () => {
    const { checkOrgAccess } = await import(
      "../src/services/organization/org-access.js"
    );
    // An ACTIVE member — the premise of this case. (The fixture used to carry
    // no status at all, so it was never an active member; it passed only
    // because the suspended check ran before the membership read.)
    const fakePrisma = {
      organization: {
        findUnique: async () => ({ id: "o1", status: "SUSPENDED" }),
      },
      organizationMembership: {
        findFirst: async () => ({
          role: "ORG_OWNER",
          status: "ACTIVE",
          validUntilUtc: null,
        }),
      },
    } as never;
    const outcome = await checkOrgAccess(fakePrisma, {
      orgId: "o1",
      userId: "u1",
    });
    expect(outcome).toEqual({ kind: "forbidden" });
  });

  it("checkOrgAccess conceals a SUSPENDED org from a non-member (PV-ORG-001)", async () => {
    const { checkOrgAccess } = await import(
      "../src/services/organization/org-access.js"
    );
    const fakePrisma = {
      organization: {
        findUnique: async () => ({ id: "o1", status: "SUSPENDED" }),
      },
      organizationMembership: { findFirst: async () => null },
    } as never;
    // A non-member learns nothing — not even that the organization is
    // suspended: the same answer as an organization that does not exist.
    expect(
      await checkOrgAccess(fakePrisma, { orgId: "o1", userId: "u1" }),
    ).toEqual({ kind: "not_found" });
  });

  const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

  it("switcher already excludes non-ACTIVE orgs (source contract)", () => {
    const src = readFileSync(
      join(
        ROOT,
        "services",
        "platform-context",
        "platform-context.service.ts",
      ),
      "utf8",
    );
    expect(src).toContain('organization.status !== "ACTIVE"');
  });

  it("authorize denies ORGANIZATION-workspace context when org not ACTIVE (source contract)", () => {
    const src = readFileSync(
      join(ROOT, "services", "identity", "access-policy.service.ts"),
      "utf8",
    );
    // ET-SEC-25 — the rule is ONE function shared by the member decision and
    // the API-key path; evaluateAccess delegates to it. NEW-RG-07-1 — that one
    // function and the member decision now live in @proovra/shared-runtime
    // (the Worker's creator-authority check asks the same rule); the engine
    // delegates to them.
    const shared = readFileSync(
      join(ROOT, "..", "..", "..", "packages", "shared-runtime", "src", "standing-creator-authority.ts"),
      "utf8",
    );
    expect(src).toMatch(/export function workspaceLifecycleDenial\(/);
    expect(src).toMatch(/return memberWorkspaceLifecycleDenial\(state\);/);
    expect(src).toMatch(/return decideMemberPermission\(actor, permission, now\);/);
    expect(shared).toContain('state.organizationStatus !== "ACTIVE"');
    expect(shared).toMatch(/const lifecycleDenial = memberWorkspaceLifecycleDenial\(member\);\s*if \(lifecycleDenial\) return lifecycleDenial;/);
  });

  it("admin routes register suspend + resume behind platform admin + step-up", () => {
    const src = readFileSync(
      join(ROOT, "routes", "admin-provisioning.routes.ts"),
      "utf8",
    );
    expect(src).toContain("/v1/admin/orgs/:id/${leg}");
    expect(src).toContain("suspendOrganization");
    expect(src).toContain("resumeOrganization");
    expect(src).toContain("requirePlatformAdmin");
  });
});
