/**
 * OA-24 — the operator command's rules, against a small in-memory user table.
 * (The same service against a real PostgreSQL, with its audit rows, is in
 * oa-r1-platform-admin-authority.integration.test.ts.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auditRows: Array<Record<string, unknown>> = [];
let failAudit = false;
vi.mock("../src/services/audit/tenant-audit.service.js", () => ({
  emitPlatformAudit: async (env: Record<string, unknown>) => {
    if (failAudit) throw new Error("audit unavailable");
    auditRows.push(env);
  },
}));
vi.mock("../src/db.js", () => ({ prisma: {} }));

import {
  changePlatformAdmin,
  listPlatformAdministrators,
} from "../src/services/platform-admin-authority.service.js";

type Row = { id: string; email: string | null; platformRole: string | null; providerUserId: string | null; createdAt: Date };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(1);
const B = id(2);
const C = id(3);
const ENV_ONLY = id(4);
const GUEST = id(5);
const CLOSED = id(6);

let users: Row[] = [];
function fakeClient() {
  const matches = (row: Row, where: Record<string, unknown>): boolean => {
    if (Array.isArray(where.OR)) return (where.OR as Array<Record<string, unknown>>).some((w) => matches(row, w));
    if (where.platformRole !== undefined && row.platformRole !== where.platformRole) return false;
    if (where.id !== undefined) {
      const cond = where.id as string | { in: string[] };
      if (typeof cond === "string" ? row.id !== cond : !cond.in.includes(row.id)) return false;
    }
    return true;
  };
  const client = {
    user: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => users.filter((u) => matches(u, where)).map((u) => ({ ...u })),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = users.find((u) => u.id === where.id);
        return row ? { ...row } : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = users.find((u) => u.id === where.id)!;
        Object.assign(row, data);
        return { ...row };
      },
    },
    $executeRaw: async () => 1,
    // A transaction that rolls the table back when its body throws.
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const snapshot = users.map((u) => ({ ...u }));
      try {
        return await fn(client);
      } catch (err) {
        users = snapshot;
        throw err;
      }
    },
  };
  return client as never;
}
const role = (userId: string) => users.find((u) => u.id === userId)!.platformRole;

const savedEnv = process.env.PLATFORM_ADMIN_USER_IDS;
beforeEach(() => {
  auditRows.length = 0;
  failAudit = false;
  process.env.PLATFORM_ADMIN_USER_IDS = "";
  const at = new Date(0);
  users = [
    { id: A, email: "a@test.local", platformRole: "admin", providerUserId: "a", createdAt: at },
    { id: B, email: "b@test.local", platformRole: null, providerUserId: "b", createdAt: at },
    { id: C, email: "c@test.local", platformRole: null, providerUserId: "c", createdAt: at },
    { id: ENV_ONLY, email: "env@test.local", platformRole: null, providerUserId: "env", createdAt: at },
    { id: GUEST, email: null, platformRole: null, providerUserId: "guest", createdAt: at },
    { id: CLOSED, email: "closed@test.local", platformRole: "admin", providerUserId: `closed:${CLOSED}`, createdAt: at },
  ];
});
afterEach(() => {
  if (savedEnv === undefined) delete process.env.PLATFORM_ADMIN_USER_IDS;
  else process.env.PLATFORM_ADMIN_USER_IDS = savedEnv;
});

const REASON = "Joining the on-call rota, ticket OPS-118";

describe("OA-24 — the inventory accounts for both authorities", () => {
  it("lists database and environment administrators with their source; a closed role holder cannot act", async () => {
    process.env.PLATFORM_ADMIN_USER_IDS = `${ENV_ONLY}, ${A}, ${id(99)}, not-a-uuid`;
    const inventory = await listPlatformAdministrators(fakeClient());
    expect(inventory.administrators).toEqual([
      { userId: A, email: "a@test.local", sources: ["database", "environment"] },
      { userId: ENV_ONLY, email: "env@test.local", sources: ["environment"] },
    ]);
    expect(inventory.closedRoleHolders).toBe(1);
    // One unknown id and one malformed entry: counted, never listed.
    expect(inventory.envEntriesWithoutAccount).toBe(2);
  });
});

describe("OA-24 — grant", () => {
  it("a dry run plans and writes nothing; --apply writes the role and its audit record", async () => {
    const plan = await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: A, reason: REASON, apply: false }, fakeClient());
    expect(plan).toMatchObject({ ok: true, code: "WOULD_GRANT", applied: false, sourcesBefore: [], sourcesAfter: ["database"] });
    expect(plan.effectiveAdministrators).toEqual({ before: 1, after: 2 });
    expect(role(B)).toBeNull();
    expect(auditRows).toHaveLength(0);

    const done = await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: A, reason: REASON, apply: true }, fakeClient());
    expect(done).toMatchObject({ ok: true, code: "GRANTED", applied: true });
    expect(role(B)).toBe("admin");
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      action: "admin.platform_admin_granted",
      actorUserId: A,
      actorAuthority: "PLATFORM_ADMIN",
      resourceType: "user",
      resourceId: B,
      resultingState: "ADMIN",
    });
    expect((auditRows[0]!.metadata as { reason: string }).reason).toBe(REASON);
  });

  it("needs a reason, a named actor, and an actor who is an effective administrator", async () => {
    const c = fakeClient();
    expect((await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: A, reason: "short", apply: true }, c)).code).toBe("REASON_REQUIRED");
    expect((await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: null, reason: REASON, apply: true }, c)).code).toBe("ACTOR_REQUIRED");
    // An ordinary account, the target itself, and a CLOSED former administrator.
    for (const actor of [C, B, CLOSED]) {
      const res = await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: actor, reason: REASON, apply: true }, c);
      expect(res.code, actor).toBe("ACTOR_NOT_AUTHORIZED");
    }
    expect(role(B)).toBeNull();
    expect(auditRows).toHaveLength(0);
  });

  it("an environment-listed administrator is an authorized actor", async () => {
    process.env.PLATFORM_ADMIN_USER_IDS = ENV_ONLY;
    const res = await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: ENV_ONLY, reason: REASON, apply: true }, fakeClient());
    expect(res.code).toBe("GRANTED");
    expect(res.effectiveAdministrators).toEqual({ before: 2, after: 3 });
  });

  it("refuses a guest identity, a closed account and an unknown id; an existing administrator is a no-op", async () => {
    const c = fakeClient();
    expect((await changePlatformAdmin({ action: "grant", targetUserId: GUEST, actorUserId: A, reason: REASON, apply: true }, c)).code).toBe("TARGET_NOT_A_REGISTERED_ACCOUNT");
    expect((await changePlatformAdmin({ action: "grant", targetUserId: CLOSED, actorUserId: A, reason: REASON, apply: true }, c)).code).toBe("TARGET_ACCOUNT_CLOSED");
    expect((await changePlatformAdmin({ action: "grant", targetUserId: id(77), actorUserId: A, reason: REASON, apply: true }, c)).code).toBe("TARGET_NOT_FOUND");
    expect((await changePlatformAdmin({ action: "grant", targetUserId: "nope", actorUserId: A, reason: REASON, apply: true }, c)).code).toBe("INVALID_TARGET");
    const same = await changePlatformAdmin({ action: "grant", targetUserId: A, actorUserId: A, reason: REASON, apply: true }, c);
    expect(same).toMatchObject({ ok: true, code: "NO_CHANGE_ALREADY_ADMIN", applied: false });
    expect(auditRows).toHaveLength(0);
  });

  it("if the audit record cannot be written, the role does not change", async () => {
    failAudit = true;
    await expect(
      changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: A, reason: REASON, apply: true }, fakeClient()),
    ).rejects.toThrow("audit unavailable");
    expect(role(B)).toBeNull();
  });
});

describe("OA-24 — revoke", () => {
  it("never removes the last effective administrator, by self-revoke or otherwise", async () => {
    const res = await changePlatformAdmin({ action: "revoke", targetUserId: A, actorUserId: A, reason: REASON, apply: true }, fakeClient());
    expect(res).toMatchObject({ ok: false, code: "LAST_EFFECTIVE_ADMINISTRATOR", applied: false });
    expect(res.effectiveAdministrators).toEqual({ before: 1, after: 0 });
    expect(role(A)).toBe("admin");
    expect(auditRows).toHaveLength(0);
  });

  it("revokes when another administrator remains, and records it", async () => {
    users.find((u) => u.id === B)!.platformRole = "admin";
    const plan = await changePlatformAdmin({ action: "revoke", targetUserId: B, actorUserId: A, reason: REASON, apply: false }, fakeClient());
    expect(plan).toMatchObject({ ok: true, code: "WOULD_REVOKE", applied: false });
    expect(role(B)).toBe("admin");
    const done = await changePlatformAdmin({ action: "revoke", targetUserId: B, actorUserId: A, reason: REASON, apply: true }, fakeClient());
    expect(done).toMatchObject({ ok: true, code: "REVOKED", applied: true, sourcesAfter: [] });
    expect(done.effectiveAdministrators).toEqual({ before: 2, after: 1 });
    expect(role(B)).toBeNull();
    expect(auditRows[0]).toMatchObject({ action: "admin.platform_admin_revoked", actorUserId: A, resourceId: B, resultingState: "NOT_ADMIN" });
  });

  it("an environment-listed administrator counts as remaining: the database-only one may then be revoked", async () => {
    process.env.PLATFORM_ADMIN_USER_IDS = ENV_ONLY;
    const res = await changePlatformAdmin({ action: "revoke", targetUserId: A, actorUserId: ENV_ONLY, reason: REASON, apply: true }, fakeClient());
    expect(res).toMatchObject({ ok: true, code: "REVOKED" });
    expect(res.effectiveAdministrators).toEqual({ before: 2, after: 1 });
  });

  it("revoking the database role of an account also on the allow-list says it REMAINS an administrator", async () => {
    process.env.PLATFORM_ADMIN_USER_IDS = A;
    const res = await changePlatformAdmin({ action: "revoke", targetUserId: A, actorUserId: A, reason: REASON, apply: true }, fakeClient());
    expect(res).toMatchObject({ ok: true, code: "REVOKED", sourcesBefore: ["database", "environment"], sourcesAfter: ["environment"] });
    expect(res.effectiveAdministrators).toEqual({ before: 1, after: 1 });
    expect(res.warnings.join(" ")).toMatch(/REMAINS an administrator.*PLATFORM_ADMIN_USER_IDS/);
    expect(auditRows[0]).toMatchObject({ resultingState: "ADMIN" });
    // The allow-list value itself is never part of the result.
    expect(JSON.stringify(res)).not.toContain(A.slice(0, 8) + "-0000-4000-8000-000000000001,");
  });

  it("an environment-only administrator has no database role to revoke, and the answer says how to end it", async () => {
    process.env.PLATFORM_ADMIN_USER_IDS = ENV_ONLY;
    const res = await changePlatformAdmin({ action: "revoke", targetUserId: ENV_ONLY, actorUserId: A, reason: REASON, apply: true }, fakeClient());
    expect(res).toMatchObject({ ok: false, code: "NO_CHANGE_NOT_DATABASE_ADMIN", applied: false });
    expect(res.warnings.join(" ")).toMatch(/PLATFORM_ADMIN_USER_IDS/);
    expect(auditRows).toHaveLength(0);
  });

  it("clearing a CLOSED account's role removes nobody and is allowed", async () => {
    const res = await changePlatformAdmin({ action: "revoke", targetUserId: CLOSED, actorUserId: A, reason: REASON, apply: true }, fakeClient());
    expect(res).toMatchObject({ ok: true, code: "REVOKED" });
    expect(res.effectiveAdministrators).toEqual({ before: 1, after: 1 });
    expect(role(CLOSED)).toBeNull();
  });
});

describe("OA-24 — emergency bootstrap", () => {
  it("grants the first administrator only when none exists, with no actor, recorded as BOOTSTRAP", async () => {
    const refused = await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: null, reason: REASON, apply: true, bootstrap: true }, fakeClient());
    expect(refused.code).toBe("BOOTSTRAP_REFUSED_ADMINISTRATORS_EXIST");
    expect(role(B)).toBeNull();

    users.find((u) => u.id === A)!.platformRole = null; // nobody effective (CLOSED cannot act)
    const done = await changePlatformAdmin({ action: "grant", targetUserId: B, actorUserId: null, reason: REASON, apply: true, bootstrap: true }, fakeClient());
    expect(done).toMatchObject({ ok: true, code: "GRANTED", applied: true });
    expect(done.effectiveAdministrators).toEqual({ before: 0, after: 1 });
    expect(auditRows[0]).toMatchObject({ actorUserId: null, actorAuthority: "BOOTSTRAP", reasonCode: "BOOTSTRAP_FIRST_ADMINISTRATOR" });
    const revoke = await changePlatformAdmin({ action: "revoke", targetUserId: B, actorUserId: null, reason: REASON, apply: true, bootstrap: true }, fakeClient());
    expect(revoke.code).toBe("BOOTSTRAP_IS_GRANT_ONLY");
  });
});
