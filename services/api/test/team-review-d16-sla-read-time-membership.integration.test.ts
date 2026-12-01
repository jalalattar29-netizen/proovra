/**
 * Team review closure (D-16) — Overdue / Due soon membership and the Monitoring
 * counts read the SAME live reading as the row badge.
 *
 * Before: the Inbox views and the Monitoring cards filtered on the stored
 * `slaStatus` column, which only the sweep refreshes (every few minutes, a
 * bounded number of rows per pass), while each row's badge was computed against
 * the clock. Between two sweeps a review whose deadline had just passed read
 * "Overdue" on its badge and was missing from the Overdue view and count; a
 * review assigned after missing its assignment deadline read "On track" and
 * still sat in Overdue. The badge also fell back to a hard-coded 6 h due-soon
 * window where the sweep used the workspace's.
 *
 * Now membership and counts are evaluated at read time with
 * `storedReviewSlaStatus` over the read-time facts, the workspace's due-soon
 * window and the current time — the function and facts the badge uses. The
 * stored column stays the sweep's latch for the breach event / e-mail /
 * escalation; no GET writes it.
 *
 * Real routes against PostgreSQL; each case in its own Team-on-Personal space.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let requiredLegalVersions: Record<string, unknown>;
let ops: typeof import("../src/services/review-operations/review-operations.service.js");
let workloadSvc: typeof import("../src/services/reviewer-ops/workload.service.js");
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any; raw: string };
type Actor = { userId: string; token: string };
type Space = { teamId: string; owner: Actor };

async function call(token: string, method: "GET" | "POST", url: string, payload?: unknown): Promise<Res> {
  const res = await harness.app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${token}`,
      ...(payload !== undefined ? { "content-type": "application/json" } : {}),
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
  const email = `d16-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "D16", lastName: label, provider: "EMAIL", providerUserId: email, emailVerifiedAt: new Date() },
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

async function teamSpace(label: string): Promise<Space> {
  const owner = await newUser(label);
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan: "TEAM", active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan: "TEAM" } });
  return { teamId: space.teamId, owner };
}

async function workflow(s: Space, extra: Record<string, unknown>, status = "IN_REVIEW"): Promise<string> {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: s.teamId }, select: { organizationId: true } });
  const evidenceId = (
    await prisma.evidence.create({
      data: {
        title: `d16 ${randomUUID().slice(0, 6)}`,
        type: "PHOTO",
        status: "CREATED",
        teamId: s.teamId,
        organizationId: t.organizationId,
        ownerUserId: s.owner.userId,
      } as never,
      select: { id: true },
    })
  ).id;
  const row = await prisma.evidenceReviewWorkflow.create({
    data: { evidenceId, teamId: s.teamId, status: status as never, workspaceType: "TEAM", ...extra } as never,
  });
  return row.id;
}

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ops = await import("../src/services/review-operations/review-operations.service.js");
  workloadSvc = await import("../src/services/reviewer-ops/workload.service.js");
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
}, 900_000);

afterAll(async () => {
  if (harness) await harness.cleanup();
}, 300_000);

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const ahead = (ms: number) => new Date(Date.now() + ms);

type QueueRow = { workflowId: string; slaRollupState: string };

async function queue(s: Space, name: string, limit = 100, cursor?: string): Promise<{ rows: QueueRow[]; nextCursor: string | null }> {
  const url = `/v1/reviewer-ops/queue?teamId=${s.teamId}&queue=${name}&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`;
  const res = await call(s.owner.token, "GET", url);
  expect(res.status, res.raw).toBe(200);
  return res.body;
}

async function dashboardCounts(s: Space): Promise<{ overdue: number; dueSoon: number }> {
  const res = await call(s.owner.token, "GET", `/v1/reviewer-ops/dashboard?teamId=${s.teamId}`);
  expect(res.status, res.raw).toBe(200);
  return res.body.counts;
}

async function badge(s: Space, workflowId: string): Promise<string> {
  const ws = await call(s.owner.token, "GET", `/v1/reviewer-ops/workspace/${workflowId}?teamId=${s.teamId}`);
  expect(ws.status, ws.raw).toBe(200);
  return ws.body.projection.slaRollupState;
}

async function attentionSignal(s: Space, workflowId: string): Promise<string | null> {
  const res = await call(s.owner.token, "POST", "/v1/reviewer-ops/queue-intelligence", { teamId: s.teamId, workflowIds: [workflowId] });
  expect(res.status, res.raw).toBe(200);
  return res.body.projections[0].slaState.signal;
}

const ids = (rows: ReadonlyArray<QueueRow>) => rows.map((r) => r.workflowId).sort();

/**
 * THE identity: the Overdue view is exactly the open rows whose badge reads
 * BREACHED, Due soon exactly those reading DUE_SOON, and the Monitoring counts
 * are their sizes.
 */
async function expectViewsMatchBadges(s: Space): Promise<{ overdue: string[]; dueSoon: string[] }> {
  const all = await queue(s, "ALL_OPEN");
  const breached = ids(all.rows.filter((r) => r.slaRollupState === "BREACHED"));
  const dueSoon = ids(all.rows.filter((r) => r.slaRollupState === "DUE_SOON"));
  const overdueView = await queue(s, "OVERDUE");
  const dueSoonView = await queue(s, "DUE_SOON");
  expect(ids(overdueView.rows)).toEqual(breached);
  expect(ids(dueSoonView.rows)).toEqual(dueSoon);
  const counts = await dashboardCounts(s);
  expect(counts.overdue).toBe(breached.length);
  expect(counts.dueSoon).toBe(dueSoon.length);
  return { overdue: breached, dueSoon };
}

const breachEvents = (workflowId: string) =>
  prisma.evidenceReviewWorkflowEvent.findMany({ where: { workflowId, eventType: "SLA_BREACHED" } });

describe("D-16 — Overdue / Due soon views and Monitoring counts agree with the badge before any sweep", () => {
  it("forward drift: a deadline passed since the last sweep is Overdue everywhere at once; the sweep still latches one breach", async () => {
    const s = await teamSpace("forward");
    // The row exactly as the last sweep (run before the deadline) left it.
    const w = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignedAtUtc: ago(30 * HOUR),
      lastReviewedAt: ago(29 * HOUR),
      firstResponseDueAtUtc: ago(2 * HOUR),
      completionDueAtUtc: ahead(40 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "ON_TRACK",
    });
    expect(await badge(s, w)).toBe("BREACHED");
    expect(await attentionSignal(s, w)).toBe("OVERDUE");
    const before = await expectViewsMatchBadges(s);
    expect(before.overdue).toEqual([w]);
    // Reading never writes the latch.
    expect((await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: w } })).slaStatus).toBe("ON_TRACK");
    expect(await breachEvents(w)).toHaveLength(0);

    await prisma.workerSweepCursor.upsert({
      where: { key: `sla_presented_rollout:${s.teamId}` },
      create: { key: `sla_presented_rollout:${s.teamId}`, cursorAt: ago(3 * HOUR) },
      update: { cursorAt: ago(3 * HOUR) },
    });
    const swept = await ops.reconcileReviewSlas({ teamId: s.teamId }, prisma as never);
    expect(swept.breachedWorkflowIds).toEqual([w]);
    await ops.reconcileReviewSlas({ teamId: s.teamId }, prisma as never);
    expect(await breachEvents(w)).toHaveLength(1);
    const after = await expectViewsMatchBadges(s);
    expect(after.overdue).toEqual([w]);
  });

  it("reverse drift: assigned after missing the assignment deadline leaves Overdue at once, though the stored latch still says BREACHED", async () => {
    const s = await teamSpace("reverse");
    const w = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignmentDueAtUtc: ago(5 * HOUR),
      assignedAtUtc: ago(1 * HOUR),
      firstResponseDueAtUtc: ahead(30 * HOUR),
      completionDueAtUtc: ahead(60 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "BREACHED",
    }, "ASSIGNED");
    expect(await badge(s, w)).toBe("HEALTHY");
    expect(await attentionSignal(s, w)).toBeNull();
    const v = await expectViewsMatchBadges(s);
    expect(v.overdue).toEqual([]);
    expect(v.dueSoon).toEqual([]);
    expect((await queue(s, "ALL_OPEN")).rows.map((r) => r.workflowId)).toEqual([w]);
  });

  it("a paused review is in neither view and in no count, whatever its deadlines or stored status", async () => {
    const s = await teamSpace("paused");
    const a = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignedAtUtc: ago(30 * HOUR),
      firstResponseDueAtUtc: ago(2 * HOUR),
      completionDueAtUtc: ahead(2 * HOUR),
      slaPausedAtUtc: ago(3 * HOUR),
      pausedReason: "waiting",
      slaStatus: "PAUSED",
    });
    const b = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignedAtUtc: ago(30 * HOUR),
      firstResponseDueAtUtc: ago(2 * HOUR),
      slaPausedAtUtc: ago(1 * HOUR),
      pausedReason: "waiting",
      slaStatus: "BREACHED", // breached, then paused before a sweep re-read it
    });
    expect(await badge(s, a)).toBe("PAUSED");
    expect(await badge(s, b)).toBe("PAUSED");
    const v = await expectViewsMatchBadges(s);
    expect(v.overdue).toEqual([]);
    expect(v.dueSoon).toEqual([]);
  });

  it("the due-soon window is the workspace's policy (not a hard-coded 6 h); a row's stamped window wins", async () => {
    const s = await teamSpace("window");
    await prisma.workspaceGovernancePolicy.upsert({
      where: { teamId: s.teamId },
      create: { teamId: s.teamId, defaultDueSoonHours: 24 } as never,
      update: { defaultDueSoonHours: 24 },
    });
    // Not stamped yet: the workspace's 24 h window applies (12 h left → due soon).
    const unstamped = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignedAtUtc: ago(1 * HOUR),
      completionDueAtUtc: ahead(12 * HOUR),
      slaStatus: "ON_TRACK",
    });
    // Stamped with a 2 h window: 12 h left is on track.
    const stamped = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignedAtUtc: ago(1 * HOUR),
      completionDueAtUtc: ahead(12 * HOUR),
      slaDueSoonHours: 2,
      slaStatus: "ON_TRACK",
    });
    // Stored DUE_SOON, but the deadline moved out of every window.
    const movedOut = await workflow(s, {
      assignedToUserId: s.owner.userId,
      assignedAtUtc: ago(1 * HOUR),
      dueAt: ahead(48 * HOUR),
      slaDueSoonHours: 24,
      slaStatus: "DUE_SOON",
    });
    expect(await badge(s, unstamped)).toBe("DUE_SOON");
    expect(await attentionSignal(s, unstamped)).toBe("DUE_SOON");
    expect(await badge(s, stamped)).toBe("HEALTHY");
    expect(await badge(s, movedOut)).toBe("HEALTHY");
    const v = await expectViewsMatchBadges(s);
    expect(v.dueSoon).toEqual([unstamped]);
    expect(v.overdue).toEqual([]);
  });

  it("paging walks every member once and the count equals the walk, with non-members interleaved in the order", async () => {
    const s = await teamSpace("paging");
    const members: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      members.push(
        // Member: first-review deadline missed, no decision, not swept yet.
        await workflow(s, {
          assignedToUserId: s.owner.userId,
          assignedAtUtc: ago(30 * HOUR),
          firstResponseDueAtUtc: ago(2 * HOUR),
          slaDueSoonHours: 6,
          slaStatus: "ON_TRACK",
        }),
      );
      // Non-member in the same SQL candidate set: its first decision predates
      // the first_decided_at_utc column (a read-time fact), so the deadline was
      // met; the stored latch still says BREACHED.
      const met = await workflow(s, {
        assignedToUserId: s.owner.userId,
        assignedAtUtc: ago(30 * HOUR),
        firstResponseDueAtUtc: ago(2 * HOUR),
        slaDueSoonHours: 6,
        slaStatus: "BREACHED",
      });
      await prisma.workflowReviewDecision.create({
        data: {
          workflowId: met,
          teamId: s.teamId,
          stage: "FIRST",
          round: 0,
          reviewerUserId: s.owner.userId,
          decision: "REQUEST_INFO",
          rationale: "decided in time",
          decidedAt: ago(3 * HOUR),
        },
      });
    }
    const order = (await queue(s, "ALL_OPEN")).rows.filter((r) => r.slaRollupState === "BREACHED").map((r) => r.workflowId);
    expect([...order].sort()).toEqual([...members].sort());
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const res = await queue(s, "OVERDUE", 2, cursor);
      expect(res.rows.length).toBeLessThanOrEqual(2);
      seen.push(...res.rows.map((r) => r.workflowId));
      expect(res.rows.every((r) => r.slaRollupState === "BREACHED")).toBe(true);
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    expect(seen).toEqual(order); // the Inbox order, each member once
    const intel = await call(s.owner.token, "POST", "/v1/reviewer-ops/queue-intelligence", { teamId: s.teamId, workflowIds: order });
    expect(intel.status, intel.raw).toBe(200);
    for (const p of intel.body.projections) expect(p.slaState.signal).toBe("OVERDUE");
    expect((await dashboardCounts(s)).overdue).toBe(5);
    await expectViewsMatchBadges(s);
  });
});

describe("Monitoring → Workload: per-reviewer Overdue / Due soon and On time read the badge, not the latch", () => {
  it("live workload, the snapshot and reviewer performance count active work as the badge reads it; On time is computed from the deadlines", async () => {
    const s = await teamSpace("workload");
    const me = s.owner.userId;
    // Overdue now, never swept.
    const overdueNow = await workflow(s, {
      assignedToUserId: me,
      assignedAtUtc: ago(30 * HOUR),
      firstResponseDueAtUtc: ago(2 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "ON_TRACK",
    });
    // Stored BREACHED, met since (assigned after the assignment deadline).
    await workflow(s, {
      assignedToUserId: me,
      assignmentDueAtUtc: ago(5 * HOUR),
      assignedAtUtc: ago(1 * HOUR),
      completionDueAtUtc: ahead(60 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "BREACHED",
    }, "ASSIGNED");
    // Due soon now, never swept.
    await workflow(s, {
      assignedToUserId: me,
      assignedAtUtc: ago(1 * HOUR),
      completionDueAtUtc: ahead(2 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "ON_TRACK",
    });
    // Completed in range AFTER its deadline; the sweep never saw it breached.
    await workflow(s, {
      assignedToUserId: me,
      assignedAtUtc: ago(20 * HOUR),
      dueAt: ago(5 * HOUR),
      completedAtUtc: ago(1 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "ON_TRACK",
    }, "APPROVED_INTERNAL");
    // Completed in range BEFORE its deadline; a stale latch says BREACHED.
    await workflow(s, {
      assignedToUserId: me,
      assignedAtUtc: ago(20 * HOUR),
      dueAt: ahead(5 * HOUR),
      completedAtUtc: ago(1 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "BREACHED",
    }, "APPROVED_INTERNAL");
    // Completed in range with no deadline at all: neither on time nor late.
    await workflow(s, { assignedToUserId: me, assignedAtUtc: ago(20 * HOUR), completedAtUtc: ago(1 * HOUR) }, "CLOSED");

    const live = await call(s.owner.token, "GET", `/v1/reviewer-ops/workload?teamId=${s.teamId}&reviewerUserId=${me}`);
    expect(live.status, live.raw).toBe(200);
    expect(live.body.counts).toMatchObject({ activeReviewCount: 3, overdueReviewCount: 1, dueSoonReviewCount: 1 });

    await workloadSvc.snapshotWorkspaceWorkload({ teamId: s.teamId }, prisma as never);
    const snap = await prisma.reviewerWorkloadSnapshot.findFirstOrThrow({
      where: { teamId: s.teamId, reviewerUserId: me },
      orderBy: { computedAtUtc: "desc" },
    });
    expect({ overdue: snap.overdueReviewCount, dueSoon: snap.dueSoonReviewCount }).toEqual({ overdue: 1, dueSoon: 1 });

    const perf = await call(s.owner.token, "GET", `/v1/reviewer-ops/analytics/reviewers?teamId=${s.teamId}&rangeDays=7&limit=20`);
    expect(perf.status, perf.raw).toBe(200);
    const row = perf.body.rows.find((r: { reviewerUserId: string }) => r.reviewerUserId === me);
    expect(row).toMatchObject({ active: 3, completedInRange: 3, overdue: 1 });
    // Two completed reviews had a deadline; one met it.
    expect(row.slaComplianceRate).toBe(0.5);

    // The Deadlines cards agree with the per-reviewer figures (one reviewer).
    expect(await dashboardCounts(s)).toMatchObject({ overdue: 1, dueSoon: 1 });
    expect((await queue(s, "OVERDUE")).rows.map((r) => r.workflowId)).toEqual([overdueNow]);
  });
});

describe("Review L-3 — paging the Overdue view when the cursor row leaves it between pages", () => {
  it("page 2 starts at the next member in order; nothing is skipped when the cursor row is paused, then finished", async () => {
    const s = await teamSpace("cursor-leaves");
    // Five members, ordered by their own (distinct, passed) due dates.
    const members: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      members.push(
        await workflow(s, {
          assignedToUserId: s.owner.userId,
          assignedAtUtc: ago(30 * HOUR),
          dueAt: ago((10 - i) * HOUR),
          slaDueSoonHours: 6,
          slaStatus: "ON_TRACK",
        }),
      );
    }
    expect((await queue(s, "OVERDUE")).rows.map((r) => r.workflowId)).toEqual(members);

    const p1 = await queue(s, "OVERDUE", 2);
    expect(p1.rows.map((r) => r.workflowId)).toEqual([members[0], members[1]]);
    expect(p1.nextCursor).toBe(members[1]);
    // The cursor row leaves the view: paused (no read-time fact brings it back).
    await prisma.evidenceReviewWorkflow.update({
      where: { id: members[1]! },
      data: { slaPausedAtUtc: new Date(), pausedReason: "waiting for the requester" },
    });
    const p2 = await queue(s, "OVERDUE", 2, p1.nextCursor!);
    // Before the fix `skip: 1` dropped members[2] here.
    expect(p2.rows.map((r) => r.workflowId)).toEqual([members[2], members[3]]);
    expect(p2.nextCursor).toBe(members[3]);
    // The next cursor row leaves too: finished.
    await prisma.evidenceReviewWorkflow.update({
      where: { id: members[3]! },
      data: { status: "CLOSED", completedAtUtc: new Date() },
    });
    const p3 = await queue(s, "OVERDUE", 2, p2.nextCursor!);
    expect(p3.rows.map((r) => r.workflowId)).toEqual([members[4]]);
    expect(p3.nextCursor).toBeNull();
    // A cursor row still in the view is not repeated.
    const again = await queue(s, "OVERDUE", 1, members[0]);
    expect(again.rows.map((r) => r.workflowId)).toEqual([members[2]]);
  });
});

describe("Review follow-up — every other surface that shows a review's SLA reads the badge, not the latch", () => {
  it("Command Center (tiles + per-reviewer chips), workspace admin, governance snapshot, the legacy queue filter and collaboration tasks agree before any sweep; nothing is written", async () => {
    // An owned (organization) Team workspace: the Command Center's reviewer
    // section is shown for a shared, non-personal workspace only.
    const owner = await newUser("surfaces");
    const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan: "TEAM", active: true } });
    if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan: "TEAM" } });
    const { seedOwnedWorkspace } = await import("./point7/product-fixtures.js");
    const ws = await seedOwnedWorkspace(
      { prisma: prisma as never, tag: `d16-${Date.now().toString(36)}`, mintToken: () => "" },
      { ownerUserId: owner.userId, billingPlan: "TEAM", billingStatus: "ACTIVE" },
    );
    const s: Space = { teamId: ws.teamId, owner };
    const me = s.owner.userId;
    // A second member: the reviewer sections are shown for a shared workspace only.
    const colleague = await newUser("surfaces-colleague");
    await prisma.teamMember.create({ data: { teamId: s.teamId, userId: colleague.userId, role: "MEMBER", status: "ACTIVE" } });
    // Overdue now, never swept (stored ON_TRACK).
    const overdueNow = await workflow(s, {
      assignedToUserId: me,
      assignedAtUtc: ago(30 * HOUR),
      firstResponseDueAtUtc: ago(2 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "ON_TRACK",
    });
    // Stored BREACHED, but met since (assigned after the assignment deadline).
    const metSince = await workflow(s, {
      assignedToUserId: me,
      assignmentDueAtUtc: ago(5 * HOUR),
      assignedAtUtc: ago(1 * HOUR),
      completionDueAtUtc: ahead(60 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "BREACHED",
    }, "ASSIGNED");
    // Due soon now, never swept.
    const dueSoonNow = await workflow(s, {
      assignedToUserId: me,
      assignedAtUtc: ago(1 * HOUR),
      completionDueAtUtc: ahead(2 * HOUR),
      slaDueSoonHours: 6,
      slaStatus: "ON_TRACK",
    });
    expect(await badge(s, overdueNow)).toBe("BREACHED");
    expect(await badge(s, metSince)).toBe("HEALTHY");
    expect(await badge(s, dueSoonNow)).toBe("DUE_SOON");
    await expectViewsMatchBadges(s);

    // Command Center: tiles and the per-reviewer chips.
    const cc = await call(s.owner.token, "GET", `/v1/dashboard/command-center?teamId=${s.teamId}`);
    expect(cc.status, cc.raw).toBe(200);
    const orch = cc.body.sections.reviewerOrchestration;
    expect(orch.status).toBe("ok");
    expect(orch.data).toMatchObject({ overdueCount: 1, dueSoonCount: 1 });
    expect(orch.data.slaCountsCapped).toBeUndefined();
    const mine = orch.data.topReviewers.find((r: { userId: string }) => r.userId === me);
    expect(mine).toMatchObject({ assignedCount: 3, overdueCount: 1, dueSoonCount: 1 });
    expect(cc.body.sections.reviewerWorkload.data).toMatchObject({ overdueCount: 1 });

    // Workspace administration → reviewer workload tiles.
    const admin = await call(s.owner.token, "GET", `/v1/teams/workspace-admin?teamId=${s.teamId}`);
    expect(admin.status, admin.raw).toBe(200);
    expect(admin.body.sections.operationalAccountability.reviewerWorkload).toMatchObject({ overdueCount: 1 });

    // Governance snapshot of each review's record.
    const evidenceOf = async (id: string) =>
      (await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id }, select: { evidenceId: true } })).evidenceId;
    const snap = async (id: string) => {
      const res = await call(s.owner.token, "GET", `/v1/evidence/${await evidenceOf(id)}/governance-snapshot?teamId=${s.teamId}`);
      expect(res.status, res.raw).toBe(200);
      return res.body.snapshot ?? res.body;
    };
    const gOver = await snap(overdueNow);
    expect(gOver.review.slaStatus).toBe("BREACHED");
    expect(gOver.warnings.map((w: { code: string }) => w.code)).toContain("SLA_BREACHED");
    const gMet = await snap(metSince);
    expect(gMet.review.slaStatus).toBe("ON_TRACK");
    expect(gMet.warnings.map((w: { code: string }) => w.code)).not.toContain("SLA_BREACHED");
    expect((await snap(dueSoonNow)).review.slaStatus).toBe("DUE_SOON");

    // The legacy queue's slaStatus filter and each row's status.
    const legacy = async (slaStatus: string) => {
      const res = await call(s.owner.token, "GET", `/v1/review-operations/queue?teamId=${s.teamId}&slaStatus=${slaStatus}`);
      expect(res.status, res.raw).toBe(200);
      return (res.body.workflows as Array<{ id: string; slaStatus: string | null }>).map((w) => [w.id, w.slaStatus]);
    };
    expect(await legacy("OVERDUE")).toEqual([[overdueNow, "BREACHED"]]);
    expect(await legacy("BREACHED")).toEqual([[overdueNow, "BREACHED"]]);
    expect(await legacy("DUE_SOON")).toEqual([[dueSoonNow, "DUE_SOON"]]);
    expect(await legacy("ON_TRACK")).toEqual([[metSince, "ON_TRACK"]]);
    expect(await legacy("PAUSED")).toEqual([]);

    // Collaboration-team tasks on the three reviews.
    const { placeInCollaborationTeam } = await import("./support/place-in-collaboration-team.js");
    const groupId = await placeInCollaborationTeam(prisma, { workspaceId: s.teamId, createdByUserId: me, userIds: [] });
    await prisma.collaborationTeamMember.create({ data: { teamId: groupId, userId: me, role: "LEAD", status: "ACTIVE" } as never });
    for (const targetId of [overdueNow, metSince, dueSoonNow]) {
      await prisma.collaborationTeamAssignment.create({
        data: { teamId: groupId, workspaceId: s.teamId, assignedByUserId: me, targetType: "REVIEW", targetId },
      });
    }
    const { listAssignments } = await import("../src/services/collaboration-team/collaboration-team.service.js");
    const tasks = await listAssignments({ teamId: groupId, actorUserId: me, targetType: "REVIEW" });
    const slaOf = (id: string) =>
      (tasks.items as Array<{ targetId: string | null; target: { review: { slaStatus: string | null } | null } }>).find((t) => t.targetId === id)
        ?.target.review?.slaStatus;
    expect(slaOf(overdueNow)).toBe("BREACHED");
    expect(slaOf(metSince)).toBe("ON_TRACK");
    expect(slaOf(dueSoonNow)).toBe("DUE_SOON");

    // No read wrote the stored latch.
    const stored = await prisma.evidenceReviewWorkflow.findMany({
      where: { id: { in: [overdueNow, metSince, dueSoonNow] } },
      select: { id: true, slaStatus: true },
    });
    expect(Object.fromEntries(stored.map((r) => [r.id, r.slaStatus]))).toEqual({
      [overdueNow]: "ON_TRACK",
      [metSince]: "BREACHED",
      [dueSoonNow]: "ON_TRACK",
    });
  });
});
