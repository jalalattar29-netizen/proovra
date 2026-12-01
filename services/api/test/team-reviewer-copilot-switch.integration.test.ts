/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies of many shapes. */
/**
 * TEAM REVIEW EXPERIENCE (2026-12-01) — a Team (Personal Workspace) owner or
 * admin turns the Reviewer Copilot on and off; live PostgreSQL + Redis, real
 * routes.
 *
 *   - OWNER / ADMIN may switch it (PUT ai-policy → 200 + audit row);
 *     REVIEWER (stored MEMBER) and VIEWER may not (403, row unchanged).
 *   - The member-safe status says why it is off: copilotStates.reviewer
 *     DISABLED_FOR_WORKSPACE → ENABLED → DISABLED_FOR_WORKSPACE, and
 *     PROVIDER_UNAVAILABLE (copilots.reviewer false) without a platform provider.
 *   - FREE: the switch is refused with 403 ENTITLEMENT_REQUIRED.
 *   - Once the owner turns it off, POST /v1/ai/reviewer/:id/copilot answers
 *     policy_denied with NO provider call and NO plan operation consumed.
 *   - A run never changes the review, the evidence or the criteria.
 *   - A PUT cannot reach another workspace's policy.
 *
 * The provider is the one external boundary substituted (counted stub). The
 * OpenAI key is a fake: the stub replaces the only code that would use it.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { IntegrationHarness } from "./integration-harness.js";
import type { FixtureDeps, PersonalTenant, SeededUser } from "./point7/product-fixtures.js";

const ADVISORY =
  "AI assistance is advisory only and does not determine truth, authenticity, authorship, identity, intent, liability, fraud, or legal admissibility.";

let providerCalls = 0;

vi.mock("../src/services/ai/reviewer-copilot-provider.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    buildReviewerCopilotProvider: () => {
      let outcome: "NOT_SENT" | "ANSWERED" = "NOT_SENT";
      const spend = {
        get outcome() {
          return outcome;
        },
        get actualCostUsdMicros() {
          return null;
        },
      };
      return Object.assign(
        async () => {
          providerCalls += 1;
          outcome = "ANSWERED";
          return {
            reviewBrief: "One record is in scope; its metadata is complete.",
            criteriaObservations: [],
            missingContext: [],
            custodyObservations: [],
            verificationSignalObservations: [],
            unresolvedQuestions: [],
            conflictingMetadata: [],
            suggestedChecklist: [],
            escalationPreparation: [],
            citations: [],
            advisoryBoundary: ADVISORY,
          };
        },
        { spend },
      );
    },
  };
});

type Res = { statusCode: number; body: string };

describe("Team Reviewer Copilot switch (live PostgreSQL)", () => {
  let h: IntegrationHarness;
  let prisma: (typeof import("../src/db.js"))["prisma"];
  let fx: typeof import("./point7/product-fixtures.js");
  let billing: typeof import("../src/services/billing-enforcement.service.js");
  let snapshots: typeof import("../src/services/ai/evidence-analysis-snapshot.service.js");
  let clearRates: () => Promise<unknown>;
  let deps: FixtureDeps;
  let ip = 1;

  let team: PersonalTenant;
  let otherTeam: PersonalTenant;
  let free: PersonalTenant;
  let admin: SeededUser;
  let reviewer: SeededUser;
  let viewer: SeededUser;

  const savedEnv = {
    OPENAI_AI_ENABLED: process.env.OPENAI_AI_ENABLED,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  };

  const call = (method: "GET" | "POST" | "PUT", url: string, user: SeededUser, workspaceId: string, payload?: unknown) =>
    h.app.inject({
      method,
      url,
      remoteAddress: `198.51.100.${(ip++ % 250) + 1}`,
      headers: {
        authorization: `Bearer ${user.token}`,
        "x-proovra-workspace-id": workspaceId,
        ...(payload !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(payload !== undefined ? { payload: payload as never } : {}),
    }) as unknown as Promise<Res>;
  const json = (r: Res) => JSON.parse(r.body) as Record<string, any>;

  const put = (user: SeededUser, teamId: string, patch: Record<string, unknown>, workspaceId = teamId) =>
    call("PUT", "/v1/workspaces/ai-policy", user, workspaceId, { teamId, reason: "test", ...patch });
  const status = async (user: SeededUser, teamId: string) => {
    const r = await call("GET", `/v1/workspaces/ai-assistance-status?teamId=${teamId}`, user, teamId);
    expect(r.statusCode, r.body).toBe(200);
    return json(r) as { copilots: { reviewer: boolean; case: boolean }; copilotStates: { reviewer: string; case: string } };
  };
  const policyRow = (teamId: string) => prisma.workspaceAiPolicy.findUnique({ where: { teamId } });
  const aiConsumed = async (teamId: string) =>
    Number(
      (
        await prisma.entitlementUsage.findUnique({
          where: {
            teamId_key_periodStartUtc: { teamId, key: billing.AI_USAGE_KEY, periodStartUtc: billing.startOfCurrentMonthUtc() },
          },
          select: { consumed: true },
        })
      )?.consumed ?? 0n,
    );

  async function addMember(teamId: string, label: string, role: "ADMIN" | "MEMBER" | "VIEWER") {
    const u = await fx.seedUser(deps, label);
    await prisma.teamMember.create({ data: { teamId, userId: u.userId, role, status: "ACTIVE" } as never });
    await prisma.user.update({ where: { id: u.userId }, data: { currentWorkspaceId: teamId } });
    return u;
  }

  async function reviewIn(t: PersonalTenant) {
    const row = await prisma.team.findUniqueOrThrow({ where: { id: t.personalTeamId }, select: { organizationId: true } });
    const ev = await prisma.evidence.create({
      data: {
        title: `copilot-switch-${randomUUID().slice(0, 6)}`,
        type: "PHOTO",
        status: "REPORTED" as never,
        lifecycleState: "ACTIVE" as never,
        teamId: t.personalTeamId,
        organizationId: row.organizationId,
        ownerUserId: t.owner.userId,
      },
      select: { id: true },
    });
    return prisma.evidenceReviewWorkflow.create({
      data: {
        evidenceId: ev.id,
        teamId: t.personalTeamId,
        workspaceType: "TEAM",
        status: "IN_REVIEW",
        assignedToUserId: t.owner.userId,
        assignedAtUtc: new Date(),
      } as never,
    });
  }

  async function runCopilot(user: SeededUser, wf: { id: string; evidenceId: string; teamId: string | null }, label: string) {
    await clearRates();
    const [snap] = await snapshots.loadEvidenceAnalysisSnapshots({
      ids: [wf.evidenceId],
      teamId: wf.teamId!,
      scope: { scope: "reviewer", scopeId: wf.id },
      viewerUserId: user.userId,
    });
    expect(snap, "the review's record is visible to the runner").toBeTruthy();
    const r = await call("POST", `/v1/ai/reviewer/${wf.id}/copilot`, user, wf.teamId!, {
      selectedEvidenceIds: [wf.evidenceId],
      selectedEvidenceRevisions: { [wf.evidenceId]: snap!.revision },
      // A distinct label per run, so the 20-second dedupe never answers for it.
      criteriaVersion: label,
    });
    return r;
  }

  beforeAll(async () => {
    const { bootIntegrationHarness } = await import("./integration-harness.js");
    h = await bootIntegrationHarness();
    ({ prisma } = await import("../src/db.js"));
    const { registerPrisma } = await import("@proovra/shared-runtime");
    registerPrisma(prisma as never);
    fx = await import("./point7/product-fixtures.js");
    billing = await import("../src/services/billing-enforcement.service.js");
    snapshots = await import("../src/services/ai/evidence-analysis-snapshot.service.js");
    ({ clearAllRateLimitBuckets: clearRates } = await import("../src/services/rate-limit.js"));
    const { signJwt } = await import("../src/services/jwt.js");
    deps = {
      prisma: prisma as never,
      tag: `trcs-${Date.now().toString(36)}`,
      mintToken: (userId, email) =>
        signJwt(
          { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: Math.floor(Date.now() / 1000) } as never,
          process.env.AUTH_JWT_SECRET!,
          3600,
        ),
    };
    team = await fx.seedPersonalTenant(deps, "TEAM");
    otherTeam = await fx.seedPersonalTenant(deps, "TEAM");
    free = await fx.seedPersonalTenant(deps, "FREE");
    admin = await addMember(team.personalTeamId, "admin", "ADMIN");
    reviewer = await addMember(team.personalTeamId, "reviewer", "MEMBER");
    viewer = await addMember(team.personalTeamId, "viewer", "VIEWER");
  }, 300_000);

  afterAll(async () => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await h?.cleanup();
  }, 300_000);

  beforeEach(() => {
    // Platform AI on and keyed (fake key; the provider is the counted stub).
    process.env.OPENAI_AI_ENABLED = "true";
    process.env.OPENAI_API_KEY = "sk-test-not-a-real-key";
    providerCalls = 0;
  });

  it("defaults off: no row, status DISABLED_FOR_WORKSPACE, copilots.reviewer false", async () => {
    expect(await policyRow(team.personalTeamId)).toBeNull();
    const s = await status(team.owner, team.personalTeamId);
    expect(s.copilotStates.reviewer).toBe("DISABLED_FOR_WORKSPACE");
    expect(s.copilots.reviewer).toBe(false);
  });

  it("REVIEWER and VIEWER cannot switch it on (403, nothing written)", async () => {
    for (const who of [reviewer, viewer]) {
      const r = await put(who, team.personalTeamId, { reviewerCopilotEnabled: true });
      expect(r.statusCode, r.body).toBe(403);
    }
    expect(await policyRow(team.personalTeamId)).toBeNull();
    expect(
      await prisma.adminAuditLog.count({ where: { action: "ai.workspace_policy_updated", workspaceId: team.personalTeamId } }),
    ).toBe(0);
  });

  it("FREE: the owner's switch is refused with 403 ENTITLEMENT_REQUIRED", async () => {
    const r = await put(free.owner, free.personalTeamId, { reviewerCopilotEnabled: true });
    expect(r.statusCode, r.body).toBe(403);
    expect(json(r).error.code).toBe("ENTITLEMENT_REQUIRED");
    expect(json(r).error.details.fields).toEqual(["reviewerCopilotEnabled"]);
    expect(await policyRow(free.personalTeamId)).toBeNull();
    expect((await status(free.owner, free.personalTeamId)).copilotStates.reviewer).toBe("NOT_INCLUDED_IN_PLAN");
  });

  it("OWNER turns it on (200 + audit), the status says ENABLED; ADMIN may switch it too", async () => {
    const r = await put(team.owner, team.personalTeamId, { reviewerCopilotEnabled: true, expectedVersion: null });
    expect(r.statusCode, r.body).toBe(200);
    expect(json(r).policy.reviewerCopilotEnabled).toBe(true);
    const audit = await prisma.adminAuditLog.findFirst({
      where: { action: "ai.workspace_policy_updated", workspaceId: team.personalTeamId },
      orderBy: { createdAt: "desc" },
      select: { metadata: true, userId: true },
    });
    expect(audit?.userId).toBe(team.owner.userId);
    expect((audit?.metadata as { changed?: string[] }).changed).toContain("reviewerCopilotEnabled");

    for (const who of [team.owner, reviewer, viewer]) {
      const s = await status(who, team.personalTeamId);
      expect(s.copilotStates.reviewer).toBe("ENABLED");
      expect(s.copilots.reviewer).toBe(true);
    }

    // ADMIN holds intelligence.policy.manage: off and back on.
    const v = (await policyRow(team.personalTeamId))!.policyVersion;
    const off = await put(admin, team.personalTeamId, { reviewerCopilotEnabled: false, expectedVersion: v });
    expect(off.statusCode, off.body).toBe(200);
    const on = await put(admin, team.personalTeamId, { reviewerCopilotEnabled: true, expectedVersion: v + 1 });
    expect(on.statusCode, on.body).toBe(200);
    expect(
      await prisma.adminAuditLog.count({
        where: { action: "ai.workspace_policy_updated", workspaceId: team.personalTeamId, userId: admin.userId },
      }),
    ).toBe(2);
  });

  it("without a platform provider the status says PROVIDER_UNAVAILABLE and never offers the copilot", async () => {
    delete process.env.OPENAI_AI_ENABLED;
    const s = await status(team.owner, team.personalTeamId);
    expect(s.copilotStates.reviewer).toBe("PROVIDER_UNAVAILABLE");
    expect(s.copilots.reviewer).toBe(false);
  });

  it("a PUT cannot reach another workspace's policy", async () => {
    const r = await put(team.owner, otherTeam.personalTeamId, { reviewerCopilotEnabled: true }, team.personalTeamId);
    expect([403, 404]).toContain(r.statusCode);
    expect(await policyRow(otherTeam.personalTeamId)).toBeNull();
    expect((await status(otherTeam.owner, otherTeam.personalTeamId)).copilotStates.reviewer).toBe("DISABLED_FOR_WORKSPACE");
  });

  it("on: a run is advisory and changes nothing it may not; owner turns it off: policy_denied, no provider call, no plan operation", async () => {
    const wf = await reviewIn(team);
    const teamId = team.personalTeamId;
    const criteriaBefore = await prisma.reviewerCriteriaSet.count({ where: { workspaceId: teamId } });
    const wfBefore = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: wf.id } });
    const evBefore = await prisma.evidence.findUniqueOrThrow({ where: { id: wf.evidenceId } });

    // On: the reviewer's run reaches the provider once and takes one operation.
    const consumed0 = await aiConsumed(teamId);
    const ok = await runCopilot(reviewer, wf, "on-1");
    expect(ok.statusCode, ok.body).toBe(200);
    expect(json(ok).data.status).toBe("ok");
    expect(providerCalls).toBe(1);
    expect(await aiConsumed(teamId)).toBe(consumed0 + 1);

    // The owner turns it off.
    const v = (await policyRow(teamId))!.policyVersion;
    const off = await put(team.owner, teamId, { reviewerCopilotEnabled: false, expectedVersion: v });
    expect(off.statusCode, off.body).toBe(200);
    const s = await status(reviewer, teamId);
    expect(s.copilotStates.reviewer).toBe("DISABLED_FOR_WORKSPACE");
    expect(s.copilots.reviewer).toBe(false);

    // The next run is refused server-side before the provider; nothing spent.
    const consumed1 = await aiConsumed(teamId);
    const denied = await runCopilot(reviewer, wf, "off-1");
    expect(denied.statusCode, denied.body).toBe(200);
    expect(json(denied).data.status).toBe("policy_denied");
    expect(json(denied).data.decision).toBe("FEATURE_DISABLED");
    expect(providerCalls).toBe(1);
    expect(await aiConsumed(teamId)).toBe(consumed1);

    // The copilot wrote only its own advisory run records: the review, its
    // decision fields, the evidence and the criteria are untouched.
    const wfAfter = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: wf.id } });
    const evAfter = await prisma.evidence.findUniqueOrThrow({ where: { id: wf.evidenceId } });
    expect(wfAfter).toEqual(wfBefore);
    expect(evAfter).toEqual(evBefore);
    expect(await prisma.reviewerCriteriaSet.count({ where: { workspaceId: teamId } })).toBe(criteriaBefore);
    const runs = await prisma.aiCopilotRun.findMany({ where: { reviewId: wf.id }, select: { status: true } });
    expect(runs.map((r) => r.status).sort()).toEqual(["ok", "policy_denied"]);
  });
});
