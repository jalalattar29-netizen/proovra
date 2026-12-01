/**
 * Team review closure — two invariant suites against real routes and PostgreSQL.
 *
 * D-15: a non-eligible actor's bulk request is refused by the server and
 *       changes no row, while the envelope the web reads gives that actor no
 *       bulk flag (planFeatures.reviewQueuesIncluded ∧ capabilities.BULK_ACTIONS).
 *       Covers both axes: role (a MEMBER on TEAM) and plan (a PRO owner).
 *
 * X-3:  a legacy evidence row with team_id NULL (legal under the A1
 *       `evidence_team_implies_org_chk` constraint) cannot receive an external
 *       review grant: 400 grant_issue_denied / invalid_scope and zero grant
 *       rows, while the same owner CAN issue one on a record of the workspace
 *       (positive control: the refusal is the scope rule, not the gates). The
 *       schema keeps external_review_grants.team_id NOT NULL.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";
import { createStepUpCeremony } from "./support/step-up-ceremony.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let requiredLegalVersions: Record<string, unknown>;
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;
let stepUp: ReturnType<typeof createStepUpCeremony>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any; raw: string };
type Actor = { userId: string; token: string };

async function call(
  token: string,
  method: "GET" | "POST",
  url: string,
  payload?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<Res> {
  const res = await harness.app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
      ...extraHeaders,
    },
    payload: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  let body: unknown = null;
  try {
    body = JSON.parse(res.body);
  } catch {
    body = res.body;
  }
  return { status: res.statusCode, body, raw: res.body };
}

let seq = 0;
async function newUser(label: string): Promise<Actor> {
  seq += 1;
  const email = `d15x3-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "D15", lastName: label, provider: "EMAIL", providerUserId: email, emailVerifiedAt: new Date() },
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

async function personalOnPlan(label: string, plan: "TEAM" | "PRO"): Promise<{ teamId: string; owner: Actor }> {
  const owner = await newUser(label);
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan, active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan } });
  await prisma.user.update({ where: { id: owner.userId }, data: { currentWorkspaceId: space.teamId } });
  return { teamId: space.teamId, owner };
}

async function evidenceIn(teamId: string | null, ownerUserId: string): Promise<string> {
  const organizationId = teamId
    ? (await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { organizationId: true } })).organizationId
    : null;
  return (
    await prisma.evidence.create({
      data: {
        title: `d15x3 ${randomUUID().slice(0, 6)}`,
        type: "PHOTO",
        status: "CREATED",
        teamId,
        organizationId,
        ownerUserId,
      } as never,
      select: { id: true },
    })
  ).id;
}

async function openReview(teamId: string, ownerUserId: string): Promise<string> {
  const evidenceId = await evidenceIn(teamId, ownerUserId);
  return (
    await prisma.evidenceReviewWorkflow.create({
      data: { evidenceId, teamId, status: "NOT_STARTED" as never, workspaceType: "TEAM" } as never,
    })
  ).id;
}

async function envelope(a: Actor): Promise<{ bulk: boolean; queues: boolean; bulkActions: boolean }> {
  const res = await call(a.token, "GET", "/v1/platform/context");
  expect(res.status, res.raw).toBe(200);
  const queues = res.body.planFeatures?.reviewQueuesIncluded === true;
  const bulkActions = res.body.capabilities?.BULK_ACTIONS === true;
  // ReviewInbox.tsx: bulkEnabled = usePlanFeatureGate("reviewQueuesIncluded") && useCan("BULK_ACTIONS").
  return { bulk: queues && bulkActions, queues, bulkActions };
}

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
  stepUp = createStepUpCeremony({
    prisma: prisma as never,
    inject: (o) => harness.app.inject({ method: o.method, url: o.url, headers: o.headers, payload: o.payload as never }) as never,
  });
}, 900_000);

afterAll(async () => {
  if (harness) await harness.cleanup();
}, 300_000);

describe("D-15 — the web's bulk flag and the server's bulk gate agree for a non-eligible actor", () => {
  it("TEAM owner: flag on, the server runs the rows (positive control)", async () => {
    const s = await personalOnPlan("d15-owner", "TEAM");
    expect(await envelope(s.owner)).toEqual({ bulk: true, queues: true, bulkActions: true });
    const wf = await openReview(s.teamId, s.owner.userId);
    const res = await call(s.owner.token, "POST", "/v1/reviewer-ops/reviews/bulk", {
      teamId: s.teamId,
      workflowIds: [wf],
      action: "PRIORITY_HIGH",
    });
    // Whatever the per-row outcome, the request itself is admitted (200 / 207).
    expect([200, 207], res.raw).toContain(res.status);
  });

  it("MEMBER on TEAM (role axis): no flag; the request is refused and every row is unchanged", async () => {
    const s = await personalOnPlan("d15-team", "TEAM");
    const member = await newUser("d15-member");
    await prisma.teamMember.create({ data: { teamId: s.teamId, userId: member.userId, role: "MEMBER", status: "ACTIVE" } as never });
    await prisma.user.update({ where: { id: member.userId }, data: { currentWorkspaceId: s.teamId } });
    const env = await envelope(member);
    expect(env.bulk).toBe(false);
    expect(env.bulkActions).toBe(false);

    const wfs = [await openReview(s.teamId, s.owner.userId), await openReview(s.teamId, s.owner.userId)];
    const before = await prisma.evidenceReviewWorkflow.findMany({ where: { id: { in: wfs } }, orderBy: { id: "asc" } });
    const res = await call(member.token, "POST", "/v1/reviewer-ops/reviews/bulk", {
      teamId: s.teamId,
      workflowIds: wfs,
      action: "PRIORITY_HIGH",
    });
    expect(res.status, res.raw).toBe(403);
    expect(res.body.error).toMatchObject({ code: "REVIEW_PERMISSION_DENIED", details: { reason: "review_bulk_required" } });
    const after = await prisma.evidenceReviewWorkflow.findMany({ where: { id: { in: wfs } }, orderBy: { id: "asc" } });
    expect(after.map((r) => [r.id, r.priority, r.updatedAt.getTime()])).toEqual(
      before.map((r) => [r.id, r.priority, r.updatedAt.getTime()]),
    );
  });

  it("PRO owner (plan axis): no flag; the request is refused by the commercial gate and every row is unchanged", async () => {
    const s = await personalOnPlan("d15-pro", "PRO");
    const env = await envelope(s.owner);
    expect(env).toEqual({ bulk: false, queues: false, bulkActions: false });
    const wf = await openReview(s.teamId, s.owner.userId);
    const before = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: wf } });
    const res = await call(s.owner.token, "POST", "/v1/reviewer-ops/reviews/bulk", {
      teamId: s.teamId,
      workflowIds: [wf],
      action: "PRIORITY_HIGH",
    });
    expect(res.status, res.raw).toBe(403);
    const after = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: wf } });
    expect([after.priority, after.updatedAt.getTime()]).toEqual([before.priority, before.updatedAt.getTime()]);
  });
});

describe("X-3 — external review on legacy teamless evidence is refused consistently", () => {
  it("schema: external_review_grants.team_id is NOT NULL", async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ is_nullable: string }>>(
      `SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'external_review_grants' AND column_name = 'team_id'`,
    );
    expect(rows).toEqual([{ is_nullable: "NO" }]);
  });

  it("a team_id NULL record: 400 grant_issue_denied / invalid_scope, zero grant rows; a record of the workspace issues (control)", async () => {
    const s = await personalOnPlan("x3", "TEAM");
    const legacy = await evidenceIn(null, s.owner.userId);
    const row = await prisma.evidence.findUniqueOrThrow({ where: { id: legacy }, select: { teamId: true, organizationId: true } });
    expect(row).toEqual({ teamId: null, organizationId: null }); // the valid legacy fixture

    const issue = async (evidenceId: string) =>
      call(
        s.owner.token,
        "POST",
        "/v1/external-review/grants",
        { teamId: s.teamId, scopeKind: "EVIDENCE", evidenceId, reviewerEmail: `x3-${randomUUID().slice(0, 8)}@outside.test` },
        await stepUp.approvedHeader({
          token: s.owner.token,
          userId: s.owner.userId,
          teamId: s.teamId,
          purpose: "EXTERNAL_REVIEW_GRANT_ISSUE",
          resourceKind: "external_review_grant",
          resourceId: evidenceId,
        }),
      );

    const refused = await issue(legacy);
    expect(refused.status, refused.raw).toBe(400);
    expect(refused.body.error).toMatchObject({ code: "grant_issue_denied", reason: "invalid_scope" });
    expect(await prisma.externalReviewGrant.count({ where: { evidenceId: legacy } })).toBe(0);
    expect(await prisma.externalReviewGrant.count({ where: { teamId: s.teamId } })).toBe(0);

    const own = await evidenceIn(s.teamId, s.owner.userId);
    const issued = await issue(own);
    expect(issued.status, issued.raw).toBe(201);
    expect(await prisma.externalReviewGrant.count({ where: { teamId: s.teamId } })).toBe(1);
    expect(await prisma.externalReviewGrant.count({ where: { evidenceId: legacy } })).toBe(0);
  });
});
