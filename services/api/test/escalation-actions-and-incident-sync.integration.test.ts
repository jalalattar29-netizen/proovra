/**
 * Monitoring → Escalations, and the escalation ↔ operational incident link
 * (2026-12-01), on a real Team subscription over a PERSONAL workspace and live
 * PostgreSQL.
 *
 *  A. The per-move projection separates STATE from PERMISSION from
 *     INDEPENDENCE: permission is evaluated even on a terminal row, so an owner
 *     on a resolved escalation reads "state" (with no permission reason) and a
 *     viewer reads "state" plus the permission reason it would have met.
 *  B. Drifts: suppress projects the route's real gate (`review_bulk_required`,
 *     OWNER/ADMIN + review.escalate), a REASSIGNED row may be acknowledged
 *     (projection and mutation agree), and a route-guard refusal carries its
 *     reason under `details.reason` (top-level `reason` kept).
 *  C. Incident sync: resolving / suppressing the escalation closes its linked
 *     incident in the same request, recording WHY (the review escalation was
 *     closed — never a repaired technical cause); an incident suppress is
 *     refused while its review escalation is active, naming the escalation.
 *  D. The independence rule is still enforced; another workspace's escalation
 *     is refused.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let requiredLegalVersions: Record<string, unknown>;
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;
let incidents: typeof import("../src/services/observability/incident.service.js");

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any };
type Actor = { userId: string; token: string };
type Verdict = { action: string; allowed: boolean; reason?: string; class?: string; permissionReason?: string };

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
  const email = `esc-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "Esc", lastName: label, displayName: `Esc ${label}`, provider: "EMAIL", providerUserId: email },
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

async function teamOnPersonal(owner: Actor): Promise<string> {
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan: "TEAM", active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan: "TEAM" } });
  return space.teamId;
}

async function review(teamId: string, ownerUserId: string, assignee: string | null) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { organizationId: true } });
  const evidenceId = (
    await prisma.evidence.create({
      data: { title: `esc ${randomUUID().slice(0, 6)}`, type: "PHOTO", status: "CREATED", teamId, organizationId: t.organizationId, ownerUserId },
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

let ws: { teamId: string; owner: Actor; admin: Actor; member: Actor; viewer: Actor };

async function raise(
  input: { severity?: string; reason?: string; requireIndependentReview?: boolean; assignee?: string | null } = {},
): Promise<{ escalationId: string; workflowId: string; incidentId: string | null }> {
  const { workflowId } = await review(ws.teamId, ws.owner.userId, input.assignee === undefined ? ws.member.userId : input.assignee);
  const raised = await call(ws.owner.token, "POST", "/v1/reviewer-ops/escalations", {
    teamId: ws.teamId,
    workflowId,
    reason: input.reason ?? "REVIEWER_ESCALATED",
    severity: input.severity ?? "WARNING",
    safeSummary: "escalation projection audit",
    ...(input.requireIndependentReview ? { requireIndependentReview: true } : {}),
  });
  expect([200, 201], JSON.stringify(raised.body)).toContain(raised.status);
  return { escalationId: raised.body.escalation.id, workflowId, incidentId: raised.body.escalation.incidentId ?? null };
}

async function rowAs(actor: Actor, escalationId: string) {
  const res = await call(actor.token, "GET", `/v1/reviewer-ops/escalations?teamId=${ws.teamId}&status=ALL&id=${escalationId}&limit=1`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const row = res.body.escalations.find((e: { id: string }) => e.id === escalationId);
  expect(row, "the row is listed").toBeTruthy();
  return row as { viewerActions: Verdict[]; viewerCanAct: boolean; status: string; [k: string]: unknown };
}

const verdict = (row: { viewerActions: Verdict[] }, action: string) => row.viewerActions.find((a) => a.action === action)!;

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));
  incidents = await import("../src/services/observability/incident.service.js");

  const owner = await newUser("owner");
  const teamId = await teamOnPersonal(owner);
  const admin = await newUser("admin");
  const member = await newUser("member");
  const viewer = await newUser("viewer");
  await prisma.teamMember.create({ data: { teamId, userId: admin.userId, role: "ADMIN", status: "ACTIVE" } });
  await prisma.teamMember.create({ data: { teamId, userId: member.userId, role: "MEMBER", status: "ACTIVE" } });
  await prisma.teamMember.create({ data: { teamId, userId: viewer.userId, role: "VIEWER", status: "ACTIVE" } });
  ws = { teamId, owner, admin, member, viewer };
}, 300_000);

afterAll(async () => {
  await harness?.cleanup();
}, 120_000);

describe("A. per-move classes across the five states", () => {
  it("OPEN: owner/admin may do everything; a member meets PERMISSION on reassign/suppress; a viewer meets PERMISSION everywhere", async () => {
    const { escalationId } = await raise();
    for (const who of [ws.owner, ws.admin]) {
      const row = await rowAs(who, escalationId);
      expect(row.viewerCanAct).toBe(true);
      for (const a of row.viewerActions) expect(a.allowed, a.action).toBe(true);
    }
    const m = await rowAs(ws.member, escalationId);
    expect(m.viewerCanAct).toBe(true);
    expect(verdict(m, "acknowledge").allowed).toBe(true);
    expect(verdict(m, "resolve").allowed).toBe(true);
    expect(verdict(m, "reassign")).toMatchObject({ allowed: false, class: "permission", reason: "review_assign_required" });
    expect(verdict(m, "suppress")).toMatchObject({ allowed: false, class: "permission", reason: "review_bulk_required" });

    const v = await rowAs(ws.viewer, escalationId);
    expect(v.viewerCanAct).toBe(false);
    for (const a of v.viewerActions) expect(a, a.action).toMatchObject({ allowed: false, class: "permission", reason: "reviewer_required" });
  });

  it("ACKNOWLEDGED: acknowledge is STATE (already_acknowledged) for the owner; the rest stay open", async () => {
    const { escalationId } = await raise();
    const ack = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/acknowledge`, { teamId: ws.teamId });
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    const row = await rowAs(ws.owner, escalationId);
    expect(row.status).toBe("ACKNOWLEDGED");
    expect(verdict(row, "acknowledge")).toMatchObject({ allowed: false, class: "state", reason: "already_acknowledged" });
    expect(verdict(row, "resolve").allowed).toBe(true);
    expect(verdict(row, "suppress").allowed).toBe(true);
    expect(row.acknowledgedByName).toBe("Esc owner");
  });

  it("REASSIGNED: acknowledge is ALLOWED in the projection and the mutation accepts it (REASSIGNED → ACKNOWLEDGED)", async () => {
    const { escalationId } = await raise();
    await prisma.reviewEscalation.update({ where: { id: escalationId }, data: { status: "REASSIGNED", assignedToUserId: ws.admin.userId } });
    const row = await rowAs(ws.owner, escalationId);
    expect(verdict(row, "acknowledge")).toMatchObject({ allowed: true });
    expect(row.assignedToName).toBe("Esc admin");
    const ack = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/acknowledge`, { teamId: ws.teamId });
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    expect(ack.body.escalation.status).toBe("ACKNOWLEDGED");
  });

  it("REASSIGN: the picker marks each person with the reassign's own verdict; reassigning an eligible one moves it to REASSIGNED with history", async () => {
    const { escalationId } = await raise();
    const picker = await call(ws.owner.token, "GET", `/v1/reviewer-ops/assignable-reviewers?teamId=${ws.teamId}&limit=200&escalationId=${escalationId}`);
    expect(picker.status, JSON.stringify(picker.body)).toBe(200);
    const people = picker.body.reviewers as Array<{ userId: string; eligible: boolean; ineligibleReason?: string }>;
    expect(people.length).toBeGreaterThan(0);
    for (const p of people) expect(typeof p.eligible, p.userId).toBe("boolean");
    const target = people.find((p) => p.eligible && p.userId === ws.admin.userId) ?? people.find((p) => p.eligible);
    expect(target, "someone is eligible").toBeTruthy();
    const moved = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/reassign`, {
      teamId: ws.teamId,
      newAssigneeUserId: target!.userId,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.escalation.status).toBe("REASSIGNED");
    const row = await rowAs(ws.owner, escalationId);
    const reassigned = (row.history as Array<{ event: string; actorName: string | null; targetName?: string | null }>).find((h) => h.event === "reassigned");
    expect(reassigned?.actorName).toBe("Esc owner");
    expect(reassigned?.targetName).toBeTruthy();
    // 2026-12-02 — the committed reassignment reaches the new assignee in the app (the
    // bell's escalation source, same visibility rules), named as a reassignment; the
    // person who moved it is not notified about their own move.
    const actors = [ws.owner, ws.admin, ws.member, ws.viewer].filter(Boolean) as Actor[];
    const assignee = actors.find((a) => a.userId === target!.userId);
    if (assignee) {
      const inbox = await call(assignee.token, "GET", "/v1/me/inbox");
      expect(inbox.status, JSON.stringify(inbox.body)).toBe(200);
      const item = (inbox.body.items as Array<{ id: string; title: string; message?: { key: string; params: Record<string, unknown> } }>).find(
        (i) => i.id === `review_escalation:${escalationId}`,
      );
      expect(item, "the new assignee's bell lists the reassigned escalation").toBeTruthy();
      expect(item!.title).toMatch(/^Escalation reassigned to you: /);
      expect(item!.message).toMatchObject({ key: "escalation.assigned", params: { reassigned: 1 } });
    }
    if (target!.userId !== ws.owner.userId) {
      const ownerInbox = await call(ws.owner.token, "GET", "/v1/me/inbox");
      expect(ownerInbox.status).toBe(200);
      const own = (ownerInbox.body.items as Array<{ id: string }>).find((i) => i.id === `review_escalation:${escalationId}`);
      expect(own, "the actor's own bell does not list the escalation they handed on").toBeUndefined();
    }
    // An ineligible person (if any) is refused by the move exactly as marked.
    const refusedPerson = people.find((p) => !p.eligible);
    if (refusedPerson) {
      const refused = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/reassign`, {
        teamId: ws.teamId,
        newAssigneeUserId: refusedPerson.userId,
      });
      expect(refused.status).toBe(422);
    }
    // A foreign escalation id is not annotated.
    const foreign = await call(ws.owner.token, "GET", `/v1/reviewer-ops/assignable-reviewers?teamId=${ws.teamId}&escalationId=${randomUUID()}`);
    expect(foreign.status).toBe(404);
  });

  it("RESOLVED: the owner reads STATE (no permission reason, viewerCanAct true); a viewer reads STATE plus the permission reason", async () => {
    const { escalationId } = await raise();
    const res = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/resolve`, {
      teamId: ws.teamId,
      resolutionNote: "handled with the client",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const owner = await rowAs(ws.owner, escalationId);
    expect(owner.viewerCanAct).toBe(true);
    for (const a of owner.viewerActions) {
      expect(a, a.action).toMatchObject({ allowed: false, class: "state", reason: "escalation_not_active" });
      expect(a.permissionReason, a.action).toBeUndefined();
    }
    expect(owner.resolvedByName).toBe("Esc owner");
    expect(owner.resolutionNote).toBe("handled with the client");
    const history = owner.history as Array<{ event: string; actorName: string | null; atUtc: string }>;
    expect(history.map((h) => h.event)).toEqual(expect.arrayContaining(["raised", "resolved"]));
    expect(history.find((h) => h.event === "resolved")!.actorName).toBe("Esc owner");

    const viewer = await rowAs(ws.viewer, escalationId);
    expect(viewer.viewerCanAct).toBe(false);
    for (const a of viewer.viewerActions) {
      expect(a, a.action).toMatchObject({ allowed: false, class: "state", reason: "escalation_not_active", permissionReason: "reviewer_required" });
    }
  });

  it("SUPPRESSED: STATE for owner and admin, with the suppressor named in the history", async () => {
    const { escalationId } = await raise();
    const res = await call(ws.admin.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/suppress`, {
      teamId: ws.teamId,
      suppressionReason: "duplicate of another escalation",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    for (const who of [ws.owner, ws.admin]) {
      const row = await rowAs(who, escalationId);
      expect(row.viewerCanAct).toBe(true);
      for (const a of row.viewerActions) expect(a, a.action).toMatchObject({ allowed: false, class: "state" });
      const history = row.history as Array<{ event: string; actorName: string | null }>;
      expect(history.find((h) => h.event === "suppressed")?.actorName).toBe("Esc admin");
      expect(row.suppressedByName).toBe("Esc admin");
    }
  });
});

describe("B. projection agrees with the routes", () => {
  it("a member's suppress projection reason is the route's own refusal reason, readable under details.reason", async () => {
    const { escalationId } = await raise();
    const projected = verdict(await rowAs(ws.member, escalationId), "suppress");
    const refused = await call(ws.member.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/suppress`, {
      teamId: ws.teamId,
      suppressionReason: "not ours",
    });
    expect(refused.status).toBe(403);
    expect(refused.body.error.details?.reason).toBe(projected.reason);
    expect(refused.body.error.reason, "top-level reason kept for older clients").toBe(projected.reason);
  });

  it("route-guard refusals (reviewer_required, review_assign_required) carry details.reason", async () => {
    const { escalationId } = await raise();
    const asViewer = await call(ws.viewer.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/acknowledge`, { teamId: ws.teamId });
    expect(asViewer.status).toBe(403);
    expect(asViewer.body.error.details?.reason).toBe("reviewer_required");
    const asMember = await call(ws.member.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/reassign`, {
      teamId: ws.teamId,
      newAssigneeUserId: ws.admin.userId,
    });
    expect(asMember.status).toBe(403);
    expect(asMember.body.error.details?.reason).toBe("review_assign_required");
  });
});

describe("C. escalation ↔ incident synchronisation", () => {
  it("resolving a HIGH escalation closes its incident in the same request, saying the review escalation was resolved", async () => {
    const { escalationId, incidentId } = await raise({ severity: "HIGH" });
    expect(incidentId, "a HIGH escalation opens an incident").toBeTruthy();
    const before = await prisma.operationalIncident.findUniqueOrThrow({ where: { id: incidentId! } });
    expect(before.status).not.toBe("RESOLVED");
    const listed = await rowAs(ws.owner, escalationId);
    expect(listed.incident).toMatchObject({ id: incidentId, status: before.status });

    const res = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/resolve`, {
      teamId: ws.teamId,
      resolutionNote: "client answered",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await prisma.operationalIncident.findUniqueOrThrow({ where: { id: incidentId! } });
    expect(after.status).toBe("RESOLVED");
    expect(after.resolvedByUserId, "no human resolver is fabricated").toBeNull();
    expect(after.resolutionNote).toMatch(/review escalation was resolved/i);
    expect(after.resolutionNote).toMatch(/not .*repaired|does not mean/i);
    const ev = await prisma.operationalIncidentEvent.findMany({ where: { incidentId: incidentId! }, orderBy: { createdAt: "desc" }, take: 1 });
    expect(ev[0]!.safeMessage).toMatch(/review escalation was resolved/i);
    // The escalation row itself was not touched by the incident close.
    const esc = await prisma.reviewEscalation.findUniqueOrThrow({ where: { id: escalationId } });
    expect(esc.status).toBe("RESOLVED");
    expect((await rowAs(ws.owner, escalationId)).incident).toMatchObject({ id: incidentId, status: "RESOLVED" });
  });

  it("a review finished inside a transaction closes the incident once that transaction has committed (not on the 15-minute sweep); a rolled-back finish closes nothing", async () => {
    const engine = await import("../src/services/reviewer-ops/escalation-engine.service.js");
    const waitForStatus = async (id: string, want: string, ms: number) => {
      const until = Date.now() + ms;
      for (;;) {
        const s = (await prisma.operationalIncident.findUniqueOrThrow({ where: { id } })).status;
        if (s === want || Date.now() > until) return s;
        await new Promise((r) => setTimeout(r, 250));
      }
    };

    // Committed: the finish resolves the escalation inside the caller's transaction.
    const done = await raise({ severity: "HIGH" });
    expect(done.incidentId).toBeTruthy();
    await prisma.$transaction(async (tx) => {
      await engine.resolveOpenReviewEscalation(
        { workflow: { id: done.workflowId, teamId: ws.teamId }, actorUserId: ws.owner.userId, note: "review finished" },
        tx as never,
      );
    });
    expect((await prisma.reviewEscalation.findUniqueOrThrow({ where: { id: done.escalationId } })).status).toBe("RESOLVED");
    expect(await waitForStatus(done.incidentId!, "RESOLVED", 8_000)).toBe("RESOLVED");
    const closed = await prisma.operationalIncident.findUniqueOrThrow({ where: { id: done.incidentId! } });
    expect(closed.resolvedByUserId, "no human resolver is fabricated").toBeNull();
    expect(closed.resolutionNote).toMatch(/escalated review was finished/i);

    // Rolled back: the escalation stays active, so the incident must stay open.
    const kept = await raise({ severity: "HIGH" });
    await expect(
      prisma.$transaction(async (tx) => {
        await engine.resolveOpenReviewEscalation(
          { workflow: { id: kept.workflowId, teamId: ws.teamId }, actorUserId: ws.owner.userId, note: "review finished" },
          tx as never,
        );
        throw new Error("caller rolled back");
      }),
    ).rejects.toThrow("caller rolled back");
    await new Promise((r) => setTimeout(r, 3_000));
    expect((await prisma.reviewEscalation.findUniqueOrThrow({ where: { id: kept.escalationId } })).status).not.toBe("RESOLVED");
    expect((await prisma.operationalIncident.findUniqueOrThrow({ where: { id: kept.incidentId! } })).status).not.toBe("RESOLVED");
  }, 60_000);

  it("suppressing a HIGH escalation closes its incident in the same request, saying it was suppressed", async () => {
    const { escalationId, incidentId } = await raise({ severity: "HIGH" });
    expect(incidentId).toBeTruthy();
    const res = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/suppress`, {
      teamId: ws.teamId,
      suppressionReason: "known slow client",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = await prisma.operationalIncident.findUniqueOrThrow({ where: { id: incidentId! } });
    expect(after.status).toBe("RESOLVED");
    expect(after.resolutionNote).toMatch(/review escalation was suppressed/i);
  });

  it("an incident suppress is refused while its review escalation is active, naming the escalation; allowed nothing to change", async () => {
    const { escalationId, incidentId } = await raise({ severity: "HIGH" });
    let code: string | null = null;
    let details: Record<string, unknown> | undefined;
    try {
      await incidents.suppressIncident({ incidentId: incidentId!, teamId: ws.teamId, actorUserId: ws.owner.userId, suppressionReason: "noise" });
    } catch (err) {
      code = (err as { code?: string }).code ?? null;
      details = (err as { details?: Record<string, unknown> }).details;
    }
    expect(code).toBe("CONDITION_STILL_ACTIVE");
    expect(details).toMatchObject({ reason: "review_escalation_active", escalationId });
    const inc = await prisma.operationalIncident.findUniqueOrThrow({ where: { id: incidentId! } });
    expect(inc.status).not.toBe("SUPPRESSED");
    // Resolve is refused the same way (it always was), now naming the escalation too.
    let resolveCode: string | null = null;
    try {
      await incidents.resolveIncident({ incidentId: incidentId!, teamId: ws.teamId, actorUserId: ws.owner.userId, resolutionNote: "fine" });
    } catch (err) {
      resolveCode = (err as { code?: string }).code ?? null;
    }
    expect(resolveCode).toBe("CONDITION_STILL_ACTIVE");
    // The incident detail cross-links the escalation with ITS status.
    const detail = await incidents.getIncidentDetail({ incidentId: incidentId!, teamId: ws.teamId, viewerUserId: ws.owner.userId });
    expect(detail?.reviewEscalations).toEqual([expect.objectContaining({ id: escalationId, status: "OPEN" })]);
    // Resolving an incident never touched the review: the workflow is still open.
    const esc = await prisma.reviewEscalation.findUniqueOrThrow({ where: { id: escalationId }, select: { workflowId: true, status: true } });
    expect(esc.status).toBe("OPEN");
    const wf = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: esc.workflowId }, select: { status: true } });
    expect(wf.status).toBe("IN_REVIEW");
  });
});

describe("D. restrictions still hold", () => {
  it("the independence rule: the member is refused (projection and route agree); an assignee admin is refused; the independent owner may resolve", async () => {
    const { escalationId } = await raise({ requireIndependentReview: true, assignee: ws.admin.userId });
    const m = verdict(await rowAs(ws.member, escalationId), "resolve");
    expect(m).toMatchObject({ allowed: false, class: "independence", reason: "independent_resolver_required" });
    const refused = await call(ws.member.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/resolve`, {
      teamId: ws.teamId,
      resolutionNote: "I am the reviewer",
    });
    expect(refused.status).toBe(403);
    expect(refused.body.error.details.reason).toBe("independent_resolver_required");

    const a = verdict(await rowAs(ws.admin, escalationId), "resolve");
    expect(a).toMatchObject({ allowed: false, class: "independence", reason: "resolver_is_assignee" });
    const s = verdict(await rowAs(ws.admin, escalationId), "suppress");
    expect(s).toMatchObject({ allowed: false, class: "independence", reason: "resolver_is_assignee" });

    const o = verdict(await rowAs(ws.owner, escalationId), "resolve");
    expect(o.allowed).toBe(true);
    const ok = await call(ws.owner.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/resolve`, {
      teamId: ws.teamId,
      resolutionNote: "independent owner closed it",
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it("another workspace's escalation is neither listed nor movable", async () => {
    const { escalationId } = await raise();
    const stranger = await newUser("stranger");
    const otherTeam = await teamOnPersonal(stranger);
    const listed = await call(stranger.token, "GET", `/v1/reviewer-ops/escalations?teamId=${ws.teamId}&status=ALL&id=${escalationId}`);
    expect([403, 404]).toContain(listed.status);
    const viaOwnTeam = await call(stranger.token, "GET", `/v1/reviewer-ops/escalations?teamId=${otherTeam}&status=ALL&id=${escalationId}`);
    if (viaOwnTeam.status === 200) expect(viaOwnTeam.body.escalations).toHaveLength(0);
    const moved = await call(stranger.token, "POST", `/v1/reviewer-ops/escalations/${escalationId}/acknowledge`, { teamId: otherTeam });
    expect([403, 404]).toContain(moved.status);
    const row = await prisma.reviewEscalation.findUniqueOrThrow({ where: { id: escalationId } });
    expect(row.status).toBe("OPEN");
  });
});
