/**
 * 2026-12-02 — the review policy's FIRST create (no row yet; production Sentry
 * 165134509 failed exactly there) against real PostgreSQL:
 *
 *   - two concurrent first creates, both with expectedVersion 0: exactly one row
 *     is created (version 1); the other is refused as a version conflict and
 *     writes nothing;
 *   - a create with a stale expectedVersion against a missing row is a conflict,
 *     not a create;
 *   - a second save with the current version updates (version 2); one with the
 *     old version is refused and changes nothing.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let gov: typeof import("../src/services/governance.service.js");
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  prisma = (await import("../src/db.js")).prisma;
  gov = await import("../src/services/governance.service.js");
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
}, 300_000);
afterAll(async () => {
  if (harness) await harness.cleanup();
});

async function workspace(): Promise<{ teamId: string; userId: string }> {
  const email = `first-create-${randomUUID()}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "First", lastName: "Create", provider: "EMAIL", providerUserId: email },
    select: { id: true },
  });
  const space = await ensurePersonalWorkspace({ userId: user.id });
  return { teamId: space.teamId, userId: user.id };
}

const rows = (teamId: string) =>
  prisma.workspaceGovernancePolicy.findMany({ where: { teamId }, select: { version: true, defaultAssignmentDueHours: true } });

describe("review policy first create", () => {
  it("two concurrent first creates: exactly one row (version 1); the loser is a version conflict and writes nothing", async () => {
    const { teamId, userId } = await workspace();
    expect(await rows(teamId)).toEqual([]);
    const save = (hours: number) =>
      gov.updateWorkspaceGovernancePolicyWithVersion({
        teamId,
        actorUserId: userId,
        expectedVersion: gov.POLICY_VERSION_ABSENT,
        patch: { defaultAssignmentDueHours: hours },
      } as never);
    const results = await Promise.allSettled([save(5), save(9)]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.reason).toBeInstanceOf(gov.GovernancePolicyVersionConflictError);
    const stored = await rows(teamId);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.version).toBe(1);
    const winnerHours = (won[0] as PromiseFulfilledResult<{ row: { defaultAssignmentDueHours: number | null } }>).value.row.defaultAssignmentDueHours;
    expect(stored[0]!.defaultAssignmentDueHours).toBe(winnerHours);
  });

  it("a stale version against a missing row is refused, not created", async () => {
    const { teamId, userId } = await workspace();
    await expect(
      gov.updateWorkspaceGovernancePolicyWithVersion({
        teamId,
        actorUserId: userId,
        expectedVersion: 3,
        patch: { defaultAssignmentDueHours: 7 },
      } as never),
    ).rejects.toBeInstanceOf(gov.GovernancePolicyVersionConflictError);
    expect(await rows(teamId)).toEqual([]);
  });

  it("first create, then an update with the current version (2); the old version is refused and changes nothing", async () => {
    const { teamId, userId } = await workspace();
    const first = await gov.updateWorkspaceGovernancePolicyWithVersion({
      teamId,
      actorUserId: userId,
      expectedVersion: gov.POLICY_VERSION_ABSENT,
      patch: { defaultAssignmentDueHours: 6 },
    } as never);
    expect(first.newVersion).toBe(1);
    const second = await gov.updateWorkspaceGovernancePolicyWithVersion({
      teamId,
      actorUserId: userId,
      expectedVersion: 1,
      patch: { defaultAssignmentDueHours: 8 },
    } as never);
    expect(second.newVersion).toBe(2);
    await expect(
      gov.updateWorkspaceGovernancePolicyWithVersion({
        teamId,
        actorUserId: userId,
        expectedVersion: 1,
        patch: { defaultAssignmentDueHours: 99 },
      } as never),
    ).rejects.toBeInstanceOf(gov.GovernancePolicyVersionConflictError);
    expect(await rows(teamId)).toEqual([{ version: 2, defaultAssignmentDueHours: 8 }]);
  });
});
