/**
 * Team Review closure 2026-11-29 — the server halves of the closure register,
 * on real Team subscriptions over PERSONAL workspaces (never Organization
 * fixtures), live PostgreSQL, through the real routes.
 *
 *  1. RP-2  — a finished round keeps its outcome when a requirement appears
 *             later; the new requirement is reported for the next round.
 *  2. RP-10 — a finished review's coding schema cannot be rebound.
 *  3. RP-11 — one open challenge per decision (sequential and concurrent);
 *             the challenge projection follows the write route's conditions.
 *  4. UX-06 — an unassigned queued review offers Claim, and the claim works.
 *  5. UX-09 — Active now reconciles with the reason rows.
 *  6. UX-08 — metrics carry the counts behind each figure.
 *  7. RP-12 — notes page with a true total; viewerMayAdd follows the POST rule.
 *  8. E-3   — one escalation by id (a deep link beyond the first page).
 *  9. S-1/UX-01 — the SLA policy POST round-trip with step-up and readback:
 *             set, clear one override (others kept), stale version, missing
 *             step-up, and an owner without a factor.
 * 10. D-05  — a saved-view insert failure that is not the unique name
 *             propagates; a real duplicate reads as a duplicate.
 * 11. UX-12 — an empty pointer resolves to the ONE entitled Team workspace;
 *             two candidates or an own Team plan resolve to the own space.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let requiredLegalVersions: Record<string, unknown>;
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;
let sealSecret: typeof import("../src/services/security/mfa-secret-storage.js").sealSecret;
let totp: typeof import("../src/services/security/mfa-totp.js");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any };
type Actor = { userId: string; token: string; email: string; factorId: string | null };

async function call(
  token: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
): Promise<Res> {
  const res = await harness.app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    payload: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  let body: unknown = null;
  try {
    body = JSON.parse(res.body);
  } catch {
    body = res.body;
  }
  await harness.handlersSettled();
  return { status: res.statusCode, body };
}

let seq = 0;
async function newUser(label: string, mfa = false): Promise<Actor> {
  seq += 1;
  const email = `tz-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "Tz", lastName: label, displayName: `Tz ${label}`, provider: "EMAIL", providerUserId: email },
    select: { id: true },
  });
  await prisma.userLegalAcceptance.createMany({
    data: Object.entries(requiredLegalVersions).map(([policyKey, policyVersion]) => ({
      userId: user.id,
      policyKey,
      policyVersion: policyVersion as string,
      source: "integration-harness",
    })),
  });
  let factorId: string | null = null;
  if (mfa) {
    const sealed = sealSecret(totp.generateTotpSecretBytes());
    const now = new Date();
    factorId = (
      await prisma.mfaFactor.create({
        data: {
          userId: user.id,
          kind: "TOTP",
          status: "ACTIVE",
          label: "Authenticator",
          secretCiphertext: Buffer.from(sealed.ciphertext),
          secretIv: Buffer.from(sealed.iv),
          secretAuthTag: Buffer.from(sealed.authTag),
          secretKekId: sealed.kekId,
          verifiedAtUtc: now,
          enrolledAt: now,
        },
        select: { id: true },
      })
    ).id;
  }
  return { userId: user.id, email, token: await harness.mintSessionToken(user.id, email), factorId };
}

/** A Team subscription on the owner's PERSONAL workspace. */
async function teamOnPersonal(owner: Actor): Promise<string> {
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan: "TEAM", active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan: "TEAM" } });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: space.teamId }, select: { isPersonal: true } });
  expect(team.isPersonal).toBe(true);
  await prisma.user.update({ where: { id: owner.userId }, data: { currentWorkspaceId: space.teamId } });
  return space.teamId;
}

async function review(teamId: string, ownerUserId: string, assignee: string | null) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { organizationId: true } });
  const evidenceId = (
    await prisma.evidence.create({
      data: { title: `tz ${randomUUID().slice(0, 6)}`, type: "PHOTO", status: "CREATED", teamId, organizationId: t.organizationId, ownerUserId },
      select: { id: true },
    })
  ).id;
  const workflowId = (
    await prisma.evidenceReviewWorkflow.create({
      data: {
        evidenceId,
        teamId,
        status: assignee ? "IN_REVIEW" : "QUEUED",
        workspaceType: "TEAM",
        assignedToUserId: assignee,
        assignedAtUtc: assignee ? new Date() : null,
      } as never,
      select: { id: true },
    })
  ).id;
  return { evidenceId, workflowId };
}

async function decide(actor: Actor, teamId: string, workflowId: string, decision: "APPROVE" | "REJECT" = "APPROVE"): Promise<Res> {
  return call(actor.token, "POST", `/v1/reviewer-ops/workspace/${workflowId}/decisions`, {
    teamId,
    decision,
    rationale: "Closure suite decision.",
  });
}

async function policyChallenge(u: Actor, teamId: string): Promise<string> {
  const factor = await prisma.mfaFactor.findUniqueOrThrow({ where: { id: u.factorId! } });
  return (
    await prisma.stepUpChallenge.create({
      data: {
        teamId,
        initiatedByUserId: u.userId,
        purpose: "GOVERNANCE_POLICY_UPDATE",
        resourceKind: "workspace_reviewer_ops_policy",
        resourceId: teamId,
        status: "APPROVED" as never,
        factorId: factor.id,
        factorGeneration: factor.generation,
        approvedAtUtc: new Date(),
        expiresAtUtc: new Date(Date.now() + 10 * 60_000),
      } as never,
    })
  ).id;
}

let solo: { teamId: string; owner: Actor };
let multi: { teamId: string; owner: Actor; member: Actor; member2: Actor; viewer: Actor };

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
  ({ sealSecret } = await import("../src/services/security/mfa-secret-storage.js"));
  totp = await import("../src/services/security/mfa-totp.js");

  const soloOwner = await newUser("solo");
  solo = { teamId: await teamOnPersonal(soloOwner), owner: soloOwner };

  const owner = await newUser("owner");
  const teamId = await teamOnPersonal(owner);
  const member = await newUser("member");
  const member2 = await newUser("member2");
  const viewer = await newUser("viewer");
  for (const [u, role] of [
    [member, "MEMBER"],
    [member2, "MEMBER"],
    [viewer, "VIEWER"],
  ] as const) {
    await prisma.teamMember.create({ data: { teamId, userId: u.userId, role, status: "ACTIVE" } });
  }
  multi = { teamId, owner, member, member2, viewer };
}, 300_000);

afterAll(async () => {
  await harness?.cleanup();
}, 120_000);

// -----------------------------------------------------------------------------
describe("1. RP-2 — a finished round keeps its outcome", () => {
  it("a single-reviewer approval stays resolved after the workspace starts requiring a second decision", async () => {
    const { workflowId } = await review(solo.teamId, solo.owner.userId, solo.owner.userId);
    const d = await decide(solo.owner, solo.teamId, workflowId);
    expect([200, 201], JSON.stringify(d.body)).toContain(d.status);

    const before = await call(solo.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}/decisions?teamId=${solo.teamId}`);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body.state).toBe("resolved");
    expect(before.body.requirementSinceResolution ?? null).toBeNull();

    // A requirement that appears AFTER the round finished.
    await prisma.workspaceGovernancePolicy.upsert({
      where: { teamId: solo.teamId },
      create: { teamId: solo.teamId, reviewRequiresIndependentApproval: true } as never,
      update: { reviewRequiresIndependentApproval: true },
    });

    const after = await call(solo.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}/decisions?teamId=${solo.teamId}`);
    expect(after.status).toBe(200);
    expect(after.body.state, "the finished round is not re-read as needing a second decision").toBe("resolved");
    expect(after.body.requirementSinceResolution, "the new requirement is reported for the next round").toBeTruthy();

    const ws = await call(solo.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${solo.teamId}`);
    expect(ws.status).toBe(200);
    const approve = ws.body.viewer.actions.find((a: { action: string }) => a.action === "approve");
    expect(approve.allowed).toBe(false);
    expect(approve.reason).toBe("review_already_resolved");

    // Put the policy back for the rest of the suite.
    await prisma.workspaceGovernancePolicy.update({ where: { teamId: solo.teamId }, data: { reviewRequiresIndependentApproval: false } });
  });
});

// -----------------------------------------------------------------------------
describe("2. RP-10 — a finished review's coding schema is part of its record", () => {
  it("binding is refused once the review is finished, and allowed while it is open", async () => {
    const seeded = await call(solo.owner.token, "POST", `/v1/coding/schemas/seed-defaults?teamId=${solo.teamId}`, { teamId: solo.teamId });
    expect([200, 201], JSON.stringify(seeded.body)).toContain(seeded.status);
    const list = await call(solo.owner.token, "GET", `/v1/coding/schemas?teamId=${solo.teamId}&status=PUBLISHED`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const schemaId = list.body.schemas[0].id as string;

    const open = await review(solo.teamId, solo.owner.userId, solo.owner.userId);
    const bindOpen = await call(solo.owner.token, "POST", `/v1/reviewer/work/${open.workflowId}/bind-schema?teamId=${solo.teamId}`, { schemaId });
    expect(bindOpen.status, JSON.stringify(bindOpen.body)).toBe(200);

    const done = await review(solo.teamId, solo.owner.userId, solo.owner.userId);
    expect([200, 201]).toContain((await decide(solo.owner, solo.teamId, done.workflowId)).status);
    const finished = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: done.workflowId }, select: { status: true, codingSchemaId: true } });
    expect(["APPROVED_INTERNAL", "CLOSED", "REJECTED_INSUFFICIENT"]).toContain(String(finished.status));
    const bindDone = await call(solo.owner.token, "POST", `/v1/reviewer/work/${done.workflowId}/bind-schema?teamId=${solo.teamId}`, { schemaId });
    expect(bindDone.status, JSON.stringify(bindDone.body)).toBe(409);
    expect(JSON.stringify(bindDone.body)).toContain("WORKFLOW_CLOSED");
    const unchanged = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: done.workflowId }, select: { codingSchemaId: true } });
    expect(unchanged.codingSchemaId).toBe(finished.codingSchemaId);
  });

  it("a bind racing the final decision either lands before it or is refused — never after", async () => {
    const list = await call(solo.owner.token, "GET", `/v1/coding/schemas?teamId=${solo.teamId}&status=PUBLISHED`);
    const schemaId = list.body.schemas[0].id as string;
    const { workflowId } = await review(solo.teamId, solo.owner.userId, solo.owner.userId);
    const [bind, decision] = await Promise.all([
      call(solo.owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${solo.teamId}`, { schemaId }),
      decide(solo.owner, solo.teamId, workflowId),
    ]);
    expect([200, 201]).toContain(decision.status);
    expect([200, 409]).toContain(bind.status);
    const row = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: workflowId }, select: { codingSchemaId: true, status: true } });
    // Both took the workflow row lock: a bind that succeeded committed BEFORE
    // the decision (the finished status refuses any later bind), so the
    // finished review carries the schema it was decided under.
    expect(["APPROVED_INTERNAL", "CLOSED", "REJECTED_INSUFFICIENT"]).toContain(String(row.status));
    if (bind.status === 200) {
      expect(row.codingSchemaId).toBe(schemaId);
      const again = await call(solo.owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${solo.teamId}`, { schemaId });
      expect(again.status).toBe(409);
    } else {
      expect(JSON.stringify(bind.body)).toContain("WORKFLOW_CLOSED");
      expect(row.codingSchemaId).toBeNull();
    }
  });
});

// -----------------------------------------------------------------------------
describe("3. RP-11 — one open challenge per decision; projection = write rule", () => {
  async function decidedByMember() {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, multi.member.userId);
    expect([200, 201]).toContain((await decide(multi.member, multi.teamId, workflowId)).status);
    const decision = await prisma.workflowReviewDecision.findFirstOrThrow({ where: { workflowId }, select: { id: true } });
    return { workflowId, decisionId: decision.id };
  }

  it("a second challenge on the same decision is refused while the first is open", async () => {
    const { workflowId, decisionId } = await decidedByMember();
    const ws0 = await call(multi.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${multi.teamId}`);
    expect(ws0.body.viewer.actions.find((a: { action: string }) => a.action === "challenge").allowed).toBe(true);

    const first = await call(multi.owner.token, "POST", `/v1/reviewer/work/${workflowId}/disagree?teamId=${multi.teamId}`, {
      originalDecisionId: decisionId,
      rationale: "Owner challenge.",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await call(multi.member2.token, "POST", `/v1/reviewer/work/${workflowId}/disagree?teamId=${multi.teamId}`, {
      originalDecisionId: decisionId,
      rationale: "Second challenge.",
    });
    expect(second.status, JSON.stringify(second.body)).toBe(409);
    expect(JSON.stringify(second.body)).toContain("DISAGREEMENT_ALREADY_OPEN");

    const ws1 = await call(multi.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${multi.teamId}`);
    const challenge = ws1.body.viewer.actions.find((a: { action: string }) => a.action === "challenge");
    expect(challenge.allowed).toBe(false);
    expect(challenge.reason).toBe("challenge_already_open");
    expect(await prisma.reviewerDisagreement.count({ where: { originalDecisionId: decisionId } })).toBe(1);
  });

  it("two concurrent challenges on one decision: exactly one is recorded", async () => {
    const { workflowId, decisionId } = await decidedByMember();
    const results = await Promise.all(
      [multi.owner, multi.member2].map((u) =>
        call(u.token, "POST", `/v1/reviewer/work/${workflowId}/disagree?teamId=${multi.teamId}`, {
          originalDecisionId: decisionId,
          rationale: "Concurrent challenge.",
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.reviewerDisagreement.count({ where: { originalDecisionId: decisionId } })).toBe(1);
  });

  it("a VIEWER is not offered a challenge (the route refuses them too)", async () => {
    const { workflowId, decisionId } = await decidedByMember();
    const ws = await call(multi.viewer.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${multi.teamId}`);
    if (ws.status === 200) {
      const c = ws.body.viewer.actions.find((a: { action: string }) => a.action === "challenge");
      expect(c.allowed).toBe(false);
    }
    const res = await call(multi.viewer.token, "POST", `/v1/reviewer/work/${workflowId}/disagree?teamId=${multi.teamId}`, {
      originalDecisionId: decisionId,
      rationale: "Viewer challenge.",
    });
    expect(res.status).toBe(403);
  });
});

// -----------------------------------------------------------------------------
describe("4. UX-06 — an unassigned queued review can be claimed", () => {
  it("a MEMBER is offered Claim, claims it, and then holds it", async () => {
    const { workflowId, evidenceId } = await review(multi.teamId, multi.owner.userId, null);
    const ws = await call(multi.member.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${multi.teamId}`);
    expect(ws.status, JSON.stringify(ws.body)).toBe(200);
    const claim = ws.body.viewer.actions.find((a: { action: string }) => a.action === "claim");
    expect(claim.allowed, JSON.stringify(claim)).toBe(true);
    const res = await call(multi.member.token, "POST", `/v1/review-operations/evidence/${evidenceId}/claim`, { teamId: multi.teamId });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: workflowId }, select: { assignedToUserId: true } });
    expect(row.assignedToUserId).toBe(multi.member.userId);
    const after = await call(multi.member.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${multi.teamId}`);
    const claimAfter = after.body.viewer.actions.find((a: { action: string }) => a.action === "claim");
    expect(claimAfter).toEqual({ action: "claim", allowed: false, reason: "already_assigned_to_you" });
  });

  it("a VIEWER is not offered Claim", async () => {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, null);
    const ws = await call(multi.viewer.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${multi.teamId}`);
    if (ws.status === 200) {
      expect(ws.body.viewer.actions.find((a: { action: string }) => a.action === "claim").allowed).toBe(false);
    }
  });
});

// -----------------------------------------------------------------------------
describe("5. UX-09 — Active now reconciles with the reason rows", () => {
  it("hotspot active + raised before the range + other reasons = Active now", async () => {
    const raise = async (reason: string) => {
      const { workflowId } = await review(multi.teamId, multi.owner.userId, multi.member.userId);
      const r = await call(multi.owner.token, "POST", "/v1/reviewer-ops/escalations", {
        teamId: multi.teamId,
        workflowId,
        reason,
        severity: "WARNING",
        safeSummary: "closure suite",
      });
      expect([200, 201], JSON.stringify(r.body)).toContain(r.status);
      return r.body.escalation.id as string;
    };
    const old = await raise("REVIEWER_ESCALATED");
    await raise("WORKFLOW_STALLED");
    // One active escalation raised long before the range.
    await prisma.reviewEscalation.update({ where: { id: old }, data: { createdAt: new Date(Date.now() - 40 * 86400_000) } });

    const res = await call(multi.owner.token, "GET", `/v1/reviewer-ops/analytics/escalations?teamId=${multi.teamId}&rangeDays=14`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const a = res.body;
    const hotspotActive = a.hotspots.reduce((n: number, h: { openCount: number }) => n + h.openCount, 0);
    expect(a.activeRaisedBeforeRange).toBeGreaterThanOrEqual(1);
    expect(hotspotActive + a.activeRaisedBeforeRange + a.activeOtherReasonInRange).toBe(a.totalOpen);
  });
});

// -----------------------------------------------------------------------------
describe("6. UX-08 — metrics carry the counts behind each figure", () => {
  it("samples match the figures; a rate with no denominator is null, not 0", async () => {
    const res = await call(multi.owner.token, "GET", `/v1/reviewer/metrics?teamId=${multi.teamId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const m = res.body.metrics;
    expect(m.windowDays).toBe(7);
    expect(m.samples.reviewsDecided).toBe(m.throughput7d);
    if (m.samples.qcSamples === 0) expect(m.qcFailureRate7dPct).toBeNull();
    if (m.samples.reviewsDecided === 0) expect(m.approvalRate7dPct).toBeNull();
  });
});

// -----------------------------------------------------------------------------
describe("7. RP-12 — notes page with a true total", () => {
  it("total counts every note, the next page continues, and viewerMayAdd follows the POST rule", async () => {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, multi.member.userId);
    for (let i = 0; i < 3; i += 1) {
      const r = await call(multi.member.token, "POST", `/v1/reviewer-ops/workspace/${workflowId}/notes`, {
        teamId: multi.teamId,
        type: "observation",
        body: `Note ${i + 1}`,
      });
      expect([200, 201], JSON.stringify(r.body)).toContain(r.status);
    }
    const page1 = await call(multi.member.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}/notes?teamId=${multi.teamId}&limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.summary.total).toBe(3);
    expect(page1.body.nextCursor).toBeTruthy();
    expect(page1.body.viewerMayAdd).toBe(true);
    const page2 = await call(
      multi.member.token,
      "GET",
      `/v1/reviewer-ops/workspace/${workflowId}/notes?teamId=${multi.teamId}&limit=2&cursor=${page1.body.nextCursor}`,
    );
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
    const ids = [...page1.body.items, ...page2.body.items].map((n: { id: string }) => n.id);
    expect(new Set(ids).size).toBe(3);

    const asViewer = await call(multi.viewer.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}/notes?teamId=${multi.teamId}`);
    if (asViewer.status === 200) {
      expect(asViewer.body.viewerMayAdd).toBe(false);
      const post = await call(multi.viewer.token, "POST", `/v1/reviewer-ops/workspace/${workflowId}/notes`, {
        teamId: multi.teamId,
        type: "observation",
        body: "Viewer note",
      });
      expect(post.status).toBe(403);
    }
  });
});

// -----------------------------------------------------------------------------
describe("8. E-3 — one escalation by id", () => {
  it("the id filter returns exactly that escalation with its viewer actions", async () => {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, multi.member.userId);
    const r = await call(multi.owner.token, "POST", "/v1/reviewer-ops/escalations", {
      teamId: multi.teamId,
      workflowId,
      reason: "REVIEWER_ESCALATED",
      severity: "INFO",
      safeSummary: "deep link",
    });
    const id = r.body.escalation.id as string;
    const res = await call(multi.owner.token, "GET", `/v1/reviewer-ops/escalations?teamId=${multi.teamId}&status=ALL&id=${id}&limit=1`);
    expect(res.status).toBe(200);
    expect(res.body.escalations.map((e: { id: string }) => e.id)).toEqual([id]);
    expect(Array.isArray(res.body.escalations[0].viewerActions)).toBe(true);
  });
});

// -----------------------------------------------------------------------------
describe("9. S-1 / UX-01 — the SLA policy round-trip", () => {
  it("sets, clears one override (keeping the others and the flags), refuses a stale version and a missing step-up", async () => {
    const owner = await newUser("policy", true);
    const teamId = await teamOnPersonal(owner);
    const read0 = await call(owner.token, "GET", `/v1/reviewer-ops/sla-policy?teamId=${teamId}`);
    expect(read0.status, JSON.stringify(read0.body)).toBe(200);

    const set = await call(
      owner.token,
      "POST",
      "/v1/reviewer-ops/sla-policy",
      {
        teamId,
        expectedVersion: read0.body.version,
        overrides: { assignmentHours: 10, firstReviewHours: 30 },
        flags: { reviewerInactivityHours: 12 },
      },
      { "x-proovra-workspace-id": teamId, "x-proovra-step-up-challenge-id": await policyChallenge(owner, teamId) },
    );
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const row1 = await prisma.workspaceGovernancePolicy.findUniqueOrThrow({ where: { teamId } });
    expect((row1 as unknown as { defaultAssignmentDueHours: number }).defaultAssignmentDueHours).toBe(10);
    expect((row1 as unknown as { defaultFirstResponseDueHours: number }).defaultFirstResponseDueHours).toBe(30);

    // Clear ONE override; the other override and the flag are kept.
    const clear = await call(
      owner.token,
      "POST",
      "/v1/reviewer-ops/sla-policy",
      { teamId, expectedVersion: set.body.version, overrides: { firstReviewHours: 30 }, clearOverrides: ["assignmentHours"] },
      { "x-proovra-workspace-id": teamId, "x-proovra-step-up-challenge-id": await policyChallenge(owner, teamId) },
    );
    expect(clear.status, JSON.stringify(clear.body)).toBe(200);
    const row2 = await prisma.workspaceGovernancePolicy.findUniqueOrThrow({ where: { teamId } });
    expect((row2 as unknown as { defaultAssignmentDueHours: number | null }).defaultAssignmentDueHours).toBeNull();
    expect((row2 as unknown as { defaultFirstResponseDueHours: number }).defaultFirstResponseDueHours).toBe(30);
    expect((row2 as unknown as { reviewerInactivityHours: number | null }).reviewerInactivityHours ?? 12).toBe(12);
    const read2 = await call(owner.token, "GET", `/v1/reviewer-ops/sla-policy?teamId=${teamId}`);
    expect(read2.body.policy.sources.workspace?.assignmentHours ?? null).toBeNull();
    expect(read2.body.policy.sources.workspace?.firstReviewHours).toBe(30);

    // A stale version is refused and changes nothing.
    const stale = await call(
      owner.token,
      "POST",
      "/v1/reviewer-ops/sla-policy",
      { teamId, expectedVersion: read0.body.version, overrides: { firstReviewHours: 99 } },
      { "x-proovra-workspace-id": teamId, "x-proovra-step-up-challenge-id": await policyChallenge(owner, teamId) },
    );
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(JSON.stringify(stale.body)).toContain("POLICY_VERSION_CONFLICT");
    expect(
      ((await prisma.workspaceGovernancePolicy.findUniqueOrThrow({ where: { teamId } })) as unknown as { defaultFirstResponseDueHours: number })
        .defaultFirstResponseDueHours,
    ).toBe(30);

    // No step-up (a cancelled confirmation sends none): refused, nothing saved.
    const noStepUp = await call(
      owner.token,
      "POST",
      "/v1/reviewer-ops/sla-policy",
      { teamId, expectedVersion: clear.body.version, overrides: { firstReviewHours: 5 } },
      { "x-proovra-workspace-id": teamId },
    );
    expect(noStepUp.status, JSON.stringify(noStepUp.body)).toBe(401);
    expect(JSON.stringify(noStepUp.body)).toContain("STEP_UP_REQUIRED");
  });

  it("an owner without a second factor is asked to confirm it's them (server step-up kept)", async () => {
    const owner = await newUser("nofactor", false);
    const teamId = await teamOnPersonal(owner);
    const factors = await call(owner.token, "GET", "/v1/identity/mfa/factors");
    expect(factors.status).toBe(200);
    expect(factors.body.hasMfa).toBe(false);
    const read = await call(owner.token, "GET", `/v1/reviewer-ops/sla-policy?teamId=${teamId}`);
    const res = await call(
      owner.token,
      "POST",
      "/v1/reviewer-ops/sla-policy",
      { teamId, expectedVersion: read.body.version, overrides: { firstReviewHours: 5 } },
      { "x-proovra-workspace-id": teamId },
    );
    // 2026-12-01 (owner decision) — no factor no longer means "enrol first":
    // the server still requires a step-up, answered by a fresh primary
    // reauthentication (team-policy-primary-reauth.integration.test.ts).
    expect(res.status).toBe(401);
    expect(res.body.error.details.reason).toBe("save_policy_requires_reauth");
    const start = await call(owner.token, "POST", "/v1/identity-security/step-up/start", {
      teamId,
      purpose: "GOVERNANCE_POLICY_UPDATE",
      resourceKind: "workspace_reviewer_ops_policy",
      resourceId: teamId,
    });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body.method).toBe("PRIMARY_REAUTH");
    expect(start.body.challenge.status).toBe("PENDING");
  });
});

// -----------------------------------------------------------------------------
describe("10. D-05 — saved-view failures are not reported as duplicates", () => {
  it("an insert failure other than the unique name propagates; a real duplicate returns null (409 at the route)", async () => {
    const { createReviewerOpsSavedView } = await import("../src/services/reviewer-ops/saved-queue-views.service.js");
    const base = {
      teamId: multi.teamId,
      actorUserId: multi.owner.userId,
      name: `tz view ${randomUUID().slice(0, 6)}`,
      visibility: "PRIVATE" as const,
      filter: { teamId: multi.teamId, queue: "MY_REVIEWS" } as never,
    };
    // Fault injection: the insert fails for a reason that is not P2002.
    const failing = new Proxy(prisma, {
      get(target, prop, recv) {
        if (prop === "savedSearchView") {
          return {
            ...target.savedSearchView,
            create: async () => {
              throw Object.assign(new Error("connection reset"), { code: "P1017" });
            },
          };
        }
        return Reflect.get(target, prop, recv);
      },
    });
    await expect(createReviewerOpsSavedView(base, failing as typeof prisma)).rejects.toThrow("connection reset");

    const first = await createReviewerOpsSavedView(base, prisma);
    expect(first).not.toBeNull();
    const dup = await createReviewerOpsSavedView(base, prisma);
    expect(dup).toBeNull();
    const route = await call(multi.owner.token, "POST", "/v1/reviewer-ops/saved-views", {
      teamId: multi.teamId,
      name: base.name,
      visibility: "PRIVATE",
      filter: { teamId: multi.teamId, queue: "MY_REVIEWS" },
    });
    expect(route.status, JSON.stringify(route.body)).toBe(409);
  });
});

// -----------------------------------------------------------------------------
describe("11. UX-12 — the one Team workspace is selected automatically", () => {
  async function context(u: Actor): Promise<Res> {
    return call(u.token, "GET", "/v1/platform/context");
  }
  const activeId = (body: { workspace?: { id?: string }; activeSpace?: { id?: string } }) => body.activeSpace?.id ?? body.workspace?.id ?? null;

  it("a FREE member with an empty pointer lands in the single Team workspace they belong to", async () => {
    const owner = await newUser("ctx-owner");
    const teamId = await teamOnPersonal(owner);
    const member = await newUser("ctx-member");
    await prisma.teamMember.create({ data: { teamId, userId: member.userId, role: "MEMBER", status: "ACTIVE" } });
    await prisma.user.update({ where: { id: member.userId }, data: { currentWorkspaceId: null } });
    const res = await context(member);
    expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(200);
    expect(activeId(res.body)).toBe(teamId);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.userId }, select: { currentWorkspaceId: true } })).currentWorkspaceId).toBe(teamId);
  });

  it("with two Team workspaces nothing is guessed: the member's own space is used", async () => {
    const a = await newUser("ctx-a");
    const b = await newUser("ctx-b");
    const ta = await teamOnPersonal(a);
    const tb = await teamOnPersonal(b);
    const member = await newUser("ctx-two");
    for (const t of [ta, tb]) await prisma.teamMember.create({ data: { teamId: t, userId: member.userId, role: "MEMBER", status: "ACTIVE" } });
    await prisma.user.update({ where: { id: member.userId }, data: { currentWorkspaceId: null } });
    const res = await context(member);
    expect(res.status).toBe(200);
    expect([ta, tb]).not.toContain(activeId(res.body));
  });

  it("someone with their own Team plan keeps their own space", async () => {
    const owner = await newUser("ctx-owner2");
    const teamId = await teamOnPersonal(owner);
    const other = await newUser("ctx-own-team");
    const own = await teamOnPersonal(other);
    await prisma.teamMember.create({ data: { teamId, userId: other.userId, role: "MEMBER", status: "ACTIVE" } });
    await prisma.user.update({ where: { id: other.userId }, data: { currentWorkspaceId: null } });
    const res = await context(other);
    expect(res.status).toBe(200);
    expect(activeId(res.body)).toBe(own);
  });

  it("an explicit choice of the own space is respected (the pointer is valid, so nothing moves)", async () => {
    const owner = await newUser("ctx-owner3");
    const teamId = await teamOnPersonal(owner);
    const member = await newUser("ctx-chose-own");
    await prisma.teamMember.create({ data: { teamId, userId: member.userId, role: "MEMBER", status: "ACTIVE" } });
    const own = await ensurePersonalWorkspace({ userId: member.userId });
    await prisma.user.update({ where: { id: member.userId }, data: { currentWorkspaceId: own.teamId } });
    const res = await context(member);
    expect(activeId(res.body)).toBe(own.teamId);
  });
});

describe("12. CTX-3 — a direct link names the review's workspace, only to someone who could open it", () => {
  const loc = (u: Actor, id: string, active?: string) =>
    call(u.token, "GET", `/v1/reviewer-ops/reviews/${id}/location`, undefined, active ? { "x-proovra-workspace-id": active } : {});

  it("a member of two Teams, with the other one active, learns where the review is; nothing moves", async () => {
    const a = await newUser("loc-a");
    const b = await newUser("loc-b");
    const ta = await teamOnPersonal(a);
    const tb = await teamOnPersonal(b);
    const member = await newUser("loc-member");
    for (const t of [ta, tb]) await prisma.teamMember.create({ data: { teamId: t, userId: member.userId, role: "MEMBER", status: "ACTIVE" } });
    await prisma.user.update({ where: { id: member.userId }, data: { currentWorkspaceId: ta } });
    const { workflowId } = await review(tb, b.userId, null);
    const res = await loc(member, workflowId, ta);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ workspaceId: tb });
    // The answer moves nothing: the member's active workspace is unchanged.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.userId }, select: { currentWorkspaceId: true } })).currentWorkspaceId).toBe(ta);
  });

  it("a non-member, an unknown id and a member whose plan lacks review all get the same 404", async () => {
    const b = await newUser("loc-owner");
    const tb = await teamOnPersonal(b);
    const { workflowId } = await review(tb, b.userId, null);
    const stranger = await newUser("loc-stranger");
    await ensurePersonalWorkspace({ userId: stranger.userId });
    const outsider = await loc(stranger, workflowId);
    const unknown = await loc(stranger, randomUUID());
    expect(outsider.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(outsider.body).toEqual(unknown.body);

    // A FREE owner's own (personal) workspace has no record review: 404 too.
    const free = await newUser("loc-free");
    const fs = await ensurePersonalWorkspace({ userId: free.userId });
    const own = await review(fs.teamId, free.userId, null);
    const freeRes = await loc(free, own.workflowId);
    expect(freeRes.status).toBe(404);
    expect(freeRes.body).toEqual(unknown.body);

    // A removed member is refused like a stranger.
    const gone = await newUser("loc-gone");
    await prisma.teamMember.create({ data: { teamId: tb, userId: gone.userId, role: "MEMBER", status: "REVOKED" } });
    const goneRes = await loc(gone, workflowId);
    expect(goneRes.status).toBe(404);
    expect(goneRes.body).toEqual(unknown.body);
  });
});

describe("13. Coding setup — a workspace whose schemas are all archived can set coding up again (production, 2026-11-30)", () => {
  const seed = (u: Actor, teamId: string) => call(u.token, "POST", `/v1/coding/schemas/seed-defaults?teamId=${teamId}`, {});
  const archive = (u: Actor, teamId: string, id: string) => call(u.token, "POST", `/v1/coding/schemas/${id}/archive?teamId=${teamId}`, {});
  const rowsOf = (teamId: string) =>
    prisma.codingSchema.findMany({ where: { teamId }, select: { id: true, slug: true, version: true, status: true }, orderBy: [{ slug: "asc" }, { version: "asc" }] });

  it("with every default archived, seeding restores each as a new published version and keeps the archived rows", async () => {
    const owner = await newUser("cs-owner");
    const teamId = await teamOnPersonal(owner);
    const first = await seed(owner, teamId);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ created: 6, restored: 0, failed: 0 });
    const installed = await rowsOf(teamId);
    for (const r of installed) expect((await archive(owner, teamId, r.id)).status).toBe(200);
    const archived = await rowsOf(teamId);
    expect(archived.every((r) => r.status === "ARCHIVED")).toBe(true);

    // The dead end: before the fix this answered created 0, updated 6, nothing to bind.
    const again = await seed(owner, teamId);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ created: 0, restored: 6, failed: 0 });

    const after = await rowsOf(teamId);
    expect(after).toHaveLength(12);
    for (const r of archived) {
      // The archived history is untouched.
      expect(after.find((x) => x.id === r.id)).toEqual(r);
      expect(after.some((x) => x.slug === r.slug && x.version === r.version + 1 && x.status === "PUBLISHED")).toBe(true);
    }

    // Now something is published: seeding is a no-op again (T-134 unchanged).
    const third = await seed(owner, teamId);
    expect(third.body).toMatchObject({ created: 0, restored: 0, failed: 0 });
    expect(await rowsOf(teamId)).toHaveLength(12);
  });

  it("with any default still published, archived ones stay archived (T-134 unchanged)", async () => {
    const owner = await newUser("cs-keep");
    const teamId = await teamOnPersonal(owner);
    expect((await seed(owner, teamId)).status).toBe(200);
    const installed = await rowsOf(teamId);
    for (const r of installed.slice(1)) expect((await archive(owner, teamId, r.id)).status).toBe(200);
    const res = await seed(owner, teamId);
    expect(res.body).toMatchObject({ created: 0, restored: 0, updated: 6, failed: 0 });
    const after = await rowsOf(teamId);
    expect(after).toHaveLength(6);
    expect(after.filter((r) => r.status === "PUBLISHED")).toHaveLength(1);
  });

  it("a mixture: one archived default is installed again by name as v2; its v1 and a coded review's pin are untouched", async () => {
    const owner = await newUser("cs-mix");
    const teamId = await teamOnPersonal(owner);
    expect((await seed(owner, teamId)).status).toBe(200);
    const installed = await rowsOf(teamId);
    const target = installed.find((r) => r.slug === "compliance-audit")!;
    const other = installed.find((r) => r.slug === "general-evidence")!;
    // A review bound to v1 of the target before it is archived.
    const { workflowId } = await review(teamId, owner.userId, owner.userId);
    const bound = await call(owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${teamId}`, { schemaId: target.id });
    expect(bound.status, JSON.stringify(bound.body)).toBe(200);
    for (const r of [target, other]) expect((await archive(owner, teamId, r.id)).status).toBe(200);

    // The whole catalog leaves the mixture alone (T-134).
    expect((await seed(owner, teamId)).body).toMatchObject({ created: 0, restored: 0, updated: 6, failed: 0 });

    // By name: only that template, as a new published version.
    const again = await call(owner.token, "POST", `/v1/coding/schemas/seed-defaults?teamId=${teamId}`, { slugs: ["compliance-audit"] });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ created: 0, restored: 1, failed: 0 });
    const after = await rowsOf(teamId);
    expect(after.filter((r) => r.slug === "compliance-audit")).toEqual([
      { ...target, status: "ARCHIVED" },
      expect.objectContaining({ slug: "compliance-audit", version: target.version + 1, status: "PUBLISHED" }),
    ]);
    expect(after.filter((r) => r.slug === "general-evidence").map((r) => r.status)).toEqual(["ARCHIVED"]);
    // The review keeps its v1 pin.
    const wf = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({
      where: { id: workflowId },
      select: { codingSchemaId: true, codingSchemaVersion: true },
    });
    expect(wf).toEqual({ codingSchemaId: target.id, codingSchemaVersion: target.version });

    // Asking again for a template that is now published changes nothing.
    const twice = await call(owner.token, "POST", `/v1/coding/schemas/seed-defaults?teamId=${teamId}`, { slugs: ["compliance-audit"] });
    expect(twice.body).toMatchObject({ created: 0, restored: 0, updated: 1 });
    expect(await rowsOf(teamId)).toHaveLength(7);
  });

  it("only catalog template names are accepted", async () => {
    const owner = await newUser("cs-bad");
    const teamId = await teamOnPersonal(owner);
    for (const body of [{ slugs: ["my-custom"] }, { slugs: [] }, { slugs: "compliance-audit" }]) {
      const res = await call(owner.token, "POST", `/v1/coding/schemas/seed-defaults?teamId=${teamId}`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: { code: "CODING_SCHEMA_SLUG_INVALID", details: null } });
    }
    expect(await rowsOf(teamId)).toHaveLength(0);
  });

  it("a member without schema-author rights cannot restore", async () => {
    const owner = await newUser("cs-owner2");
    const teamId = await teamOnPersonal(owner);
    expect((await seed(owner, teamId)).status).toBe(200);
    for (const r of await rowsOf(teamId)) await archive(owner, teamId, r.id);
    const viewer = await newUser("cs-viewer");
    await prisma.teamMember.create({ data: { teamId, userId: viewer.userId, role: "VIEWER", status: "ACTIVE" } });
    const res = await seed(viewer, teamId);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await rowsOf(teamId)).every((r) => r.status === "ARCHIVED")).toBe(true);
  });
});
