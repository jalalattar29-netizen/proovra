/**
 * Team experience 2026-11-29 — the server halves of the fresh audit's repairs,
 * on a real Team subscription over a PERSONAL workspace (never an
 * Organization fixture), live PostgreSQL.
 *
 *  1. "Who else could confirm it" excludes the viewer on an unassigned first
 *     round: a one-member workspace was told "1 reviewer is eligible".
 *  2. Escalation viewer actions agree with the action routes: a VIEWER who may
 *     read Monitoring is not offered Acknowledge/Resolve/Reassign/Suppress
 *     (each route refuses `reviewer_required`).
 *  3. Challenged decisions carry `viewerMayAdjudicate`: a MEMBER is not
 *     offered a resolve the transition route refuses (review.adjudicate).
 *  4. A saved view whose save fails for any reason but the unique name is not
 *     reported as a duplicate; a real duplicate still is (409).
 *  5. A blanked SLA hour field resets its stored override (NULL = default).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let requiredLegalVersions: Record<string, unknown>;
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;
let slaClearsToPolicyPatch: typeof import("../src/services/reviewer-ops/sla-policy.service.js").slaClearsToPolicyPatch;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any };
type Actor = { userId: string; token: string };

async function call(token: string, method: "GET" | "POST", url: string, payload?: unknown): Promise<Res> {
  const res = await harness.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}`, ...(payload !== undefined ? { "content-type": "application/json" } : {}) },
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
async function newUser(label: string): Promise<Actor> {
  seq += 1;
  const email = `tx-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "Tx", lastName: label, displayName: `Tx ${label}`, provider: "EMAIL", providerUserId: email },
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
  return { userId: user.id, token: await harness.mintSessionToken(user.id, email) };
}

/** A Team subscription on the owner's PERSONAL workspace. */
async function teamOnPersonal(owner: Actor): Promise<string> {
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan: "TEAM", active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan: "TEAM" } });
  const team = await prisma.team.findUniqueOrThrow({ where: { id: space.teamId }, select: { isPersonal: true, organizationId: true } });
  expect(team.isPersonal).toBe(true);
  return space.teamId;
}

async function review(teamId: string, ownerUserId: string, assignee: string | null) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { organizationId: true } });
  const evidenceId = (
    await prisma.evidence.create({
      data: { title: `tx ${randomUUID().slice(0, 6)}`, type: "PHOTO", status: "CREATED", teamId, organizationId: t.organizationId, ownerUserId },
      select: { id: true },
    })
  ).id;
  const workflowId = (
    await prisma.evidenceReviewWorkflow.create({
      data: {
        evidenceId,
        teamId,
        status: assignee ? "IN_REVIEW" : "NOT_STARTED",
        workspaceType: "TEAM",
        assignedToUserId: assignee,
        assignedAtUtc: assignee ? new Date() : null,
      } as never,
      select: { id: true },
    })
  ).id;
  return { evidenceId, workflowId };
}

let solo: { teamId: string; owner: Actor };
let multi: { teamId: string; owner: Actor; member: Actor; viewer: Actor };

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
  ({ slaClearsToPolicyPatch } = await import("../src/services/reviewer-ops/sla-policy.service.js"));

  const soloOwner = await newUser("solo");
  solo = { teamId: await teamOnPersonal(soloOwner), owner: soloOwner };

  const owner = await newUser("owner");
  const teamId = await teamOnPersonal(owner);
  const member = await newUser("member");
  const viewer = await newUser("viewer");
  await prisma.teamMember.create({ data: { teamId, userId: member.userId, role: "MEMBER", status: "ACTIVE" } });
  await prisma.teamMember.create({ data: { teamId, userId: viewer.userId, role: "VIEWER", status: "ACTIVE" } });
  multi = { teamId, owner, member, viewer };
}, 300_000);

afterAll(async () => {
  await harness?.cleanup();
}, 120_000);

describe("1. who else could confirm a first decision (one-member Team on Personal)", () => {
  it("an UNASSIGNED first round in a one-member workspace counts nobody else (the viewer is excluded)", async () => {
    const { workflowId } = await review(solo.teamId, solo.owner.userId, null);
    const res = await call(solo.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}/decisions?teamId=${solo.teamId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.state).toBe("first_required");
    expect(res.body.independentReviewerCount).toBe(0);
  });

  it("in a multi-member workspace the same unassigned round still counts the other reviewers", async () => {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, null);
    const res = await call(multi.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}/decisions?teamId=${multi.teamId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.independentReviewerCount).toBeGreaterThanOrEqual(1);
  });
});

describe("2. escalation actions agree with the action routes", () => {
  it("a VIEWER sees every move closed as reviewer_required, and the route refuses the same way; the owner may acknowledge", async () => {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, multi.member.userId);
    const raised = await call(multi.owner.token, "POST", "/v1/reviewer-ops/escalations", {
      teamId: multi.teamId,
      workflowId,
      reason: "REVIEWER_ESCALATED",
      severity: "WARNING",
      safeSummary: "tx audit",
    });
    expect([200, 201], JSON.stringify(raised.body)).toContain(raised.status);
    const escalationId = raised.body.escalation.id as string;

    const asViewer = await call(multi.viewer.token, "GET", `/v1/reviewer-ops/escalations?teamId=${multi.teamId}&status=ACTIVE&limit=200`);
    if (asViewer.status === 200) {
      const row = asViewer.body.escalations.find((e: { id: string }) => e.id === escalationId);
      expect(row, "the viewer lists the escalation").toBeTruthy();
      for (const a of row.viewerActions) {
        expect(a.allowed, a.action).toBe(false);
        expect(a.reason, a.action).toBe("reviewer_required");
      }
      const ack = await call(multi.viewer.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/acknowledge`, { teamId: multi.teamId });
      expect(ack.status).toBe(403);
    } else {
      // A viewer who cannot read the list is never offered a move at all.
      expect(asViewer.status).toBe(403);
    }

    const asOwner = await call(multi.owner.token, "GET", `/v1/reviewer-ops/escalations?teamId=${multi.teamId}&status=ACTIVE&limit=200`);
    expect(asOwner.status).toBe(200);
    const ownerRow = asOwner.body.escalations.find((e: { id: string }) => e.id === escalationId);
    expect(ownerRow.viewerActions.find((a: { action: string }) => a.action === "acknowledge").allowed).toBe(true);
  });
});

describe("3. challenged decisions say who may resolve them", () => {
  it("rows carry viewerMayAdjudicate: true for the owner, false for a MEMBER (whose transition is refused)", async () => {
    const { workflowId } = await review(multi.teamId, multi.owner.userId, multi.member.userId);
    const d = await prisma.reviewerDisagreement.create({
      data: {
        workflowId,
        teamId: multi.teamId,
        state: "FILED",
        challengerUserId: multi.member.userId,
        filedByUserId: multi.member.userId,
        reason: "tx audit challenge",
      } as never,
      select: { id: true },
    });
    const asOwner = await call(multi.owner.token, "GET", `/v1/reviewer/disagreements?teamId=${multi.teamId}`);
    expect(asOwner.status, JSON.stringify(asOwner.body)).toBe(200);
    expect(asOwner.body.disagreements.find((r: { id: string }) => r.id === d.id)?.viewerMayAdjudicate).toBe(true);

    const other = await newUser("member2");
    await prisma.teamMember.create({ data: { teamId: multi.teamId, userId: other.userId, role: "MEMBER", status: "ACTIVE" } });
    const asMember = await call(other.token, "GET", `/v1/reviewer/disagreements?teamId=${multi.teamId}`);
    expect(asMember.status, JSON.stringify(asMember.body)).toBe(200);
    const row = asMember.body.disagreements.find((r: { id: string }) => r.id === d.id);
    expect(row?.viewerMayAdjudicate).toBe(false);
    const refused = await call(other.token, "POST", `/v1/reviewer/disagreements/${d.id}/transition?teamId=${multi.teamId}`, {
      to: "UNDER_SECOND_REVIEW",
    });
    expect(refused.status).toBe(403);
  });
});

describe("4. saved views: only a real duplicate is a duplicate", () => {
  it("the same name twice is 409; a fresh name saves", async () => {
    const body = (name: string) => ({
      teamId: solo.teamId,
      name,
      visibility: "PRIVATE",
      filter: { teamId: solo.teamId, queue: "MY_REVIEWS" },
    });
    const name = `Morning ${randomUUID().slice(0, 6)}`;
    const first = await call(solo.owner.token, "POST", "/v1/reviewer-ops/saved-views", body(name));
    expect([200, 201], JSON.stringify(first.body)).toContain(first.status);
    const again = await call(solo.owner.token, "POST", "/v1/reviewer-ops/saved-views", body(name));
    expect(again.status, JSON.stringify(again.body)).toBe(409);
  });
});

describe("5. a blanked SLA hour field resets its override", () => {
  it("maps each cleared key to its policy column set to NULL, and nothing else", () => {
    expect(slaClearsToPolicyPatch(["assignmentHours", "dueSoonHours"])).toEqual({
      defaultAssignmentDueHours: null,
      defaultDueSoonHours: null,
    });
    expect(slaClearsToPolicyPatch([])).toEqual({});
  });
});
