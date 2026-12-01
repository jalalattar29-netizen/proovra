/**
 * Team review experience (2026-12-01) — which assessment belongs to a
 * recorded decision, and the coding panel's server authority, against a real
 * PostgreSQL 16 and the real routes.
 *
 *   * Coding values belong to the review and are shared by its reviewers. Every
 *     recorded decision (first AND independent second) now freezes the coding
 *     as it stood on its own DECISION_LOGGED event (existing JSON column, no
 *     migration); the decision history exposes it read-only per decision, and
 *     a later reviewer's edits never change what an earlier decision recorded.
 *   * Reload / readback: Arabic, multiline and emoji text round-trip exactly;
 *     a clear removes the value; a stale expectedRevision is a 409 conflict
 *     that names the stored value; an out-of-bounds number or an over-long
 *     text is refused and nothing is written.
 *   * A schema change keeps historical values (otherSchemaValues) and never
 *     touches a recorded decision's snapshot.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";
import { placeInCollaborationTeam } from "./support/place-in-collaboration-team.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let schemaSvc: typeof import("../src/services/reviewer-workspace/coding-schema.service.js");
let requiredLegalVersions: Record<string, unknown>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any; raw: string };
type Actor = { userId: string; token: string };

let T: { teamId: string; owner: Actor; admin: Actor; member: Actor; member2: Actor };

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
  const email = `cds-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "CDS", lastName: label, displayName: `CDS ${label}`, provider: "EMAIL", providerUserId: email },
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

/** A review whose evidence is under an ACTIVE legal hold, so a second review is required. */
async function heldWorkflow(title: string) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: T.teamId }, select: { organizationId: true } });
  const evidenceId = (
    await prisma.evidence.create({
      data: { title, type: "PHOTO", status: "CREATED", teamId: T.teamId, organizationId: t.organizationId, ownerUserId: T.owner.userId },
      select: { id: true },
    })
  ).id;
  const workflowId = (
    await prisma.evidenceReviewWorkflow.create({
      data: { evidenceId, teamId: T.teamId, status: "NOT_STARTED", workspaceType: "TEAM" },
      select: { id: true },
    })
  ).id;
  await prisma.evidenceLegalHold.create({
    data: { scope: "EVIDENCE", evidenceId, teamId: T.teamId, status: "ACTIVE", title: "Hold", placedByUserId: T.owner.userId } as never,
  });
  return workflowId;
}

type Schema = { schemaId: string; verdict: string; notes: string; count: string };
let A: Schema;
let B: Schema;

async function publish(slug: string, label: string): Promise<Schema> {
  const created = await schemaSvc.createSchema({
    teamId: T.teamId,
    authorUserId: T.owner.userId,
    slug: `${slug}-${Date.now()}`,
    label,
    category: "GENERAL_EVIDENCE",
    fields: [
      { slug: "verdict", label: "Verdict", fieldType: "REVIEWER_VERDICT", required: false, orderIndex: 0 },
      { slug: "notes", label: "Notes", fieldType: "TEXT", required: false, orderIndex: 1, options: { maxLength: 200 } },
      { slug: "count", label: "Count", fieldType: "NUMERIC", required: false, orderIndex: 2, options: { min: 0, max: 10 } },
    ],
  });
  if (!created.ok) throw new Error(`createSchema refused: ${created.denial}`);
  expect(await schemaSvc.publishSchema({ teamId: T.teamId, schemaId: created.schemaId })).toMatchObject({ ok: true });
  const rows = await prisma.codingField.findMany({ where: { schemaId: created.schemaId }, orderBy: { orderIndex: "asc" } });
  return { schemaId: created.schemaId, verdict: rows[0]!.id, notes: rows[1]!.id, count: rows[2]!.id };
}

const q = () => `teamId=${T.teamId}`;
const ops = {
  assign: (a: Actor, wf: string, to: string) =>
    call(a.token, "POST", `/v1/reviewer-ops/reviews/${wf}/assign`, { teamId: T.teamId, assignedToUserId: to }),
  reassign: (a: Actor, wf: string, to: string) =>
    call(a.token, "POST", `/v1/reviewer-ops/reviews/${wf}/reassign`, { teamId: T.teamId, newAssigneeUserId: to }),
  start: (a: Actor, wf: string) => call(a.token, "POST", `/v1/reviewer-ops/reviews/${wf}/start`, { teamId: T.teamId }),
  decide: (a: Actor, wf: string, decision: string) =>
    call(a.token, "POST", `/v1/reviewer-ops/workspace/${wf}/decisions`, { teamId: T.teamId, decision, rationale: `why ${decision}` }),
  history: (a: Actor, wf: string) => call(a.token, "GET", `/v1/reviewer-ops/workspace/${wf}/decisions?${q()}`),
  bind: (a: Actor, wf: string, schemaId: string) => call(a.token, "POST", `/v1/reviewer/work/${wf}/bind-schema?${q()}`, { schemaId }),
  coding: (a: Actor, wf: string) => call(a.token, "GET", `/v1/reviewer/work/${wf}/coding?${q()}`),
  code: (a: Actor, wf: string, fieldId: string, value: Record<string, unknown>, expectedRevision?: number) =>
    call(a.token, "POST", `/v1/reviewer/work/${wf}/code?${q()}`, {
      fieldId,
      value,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    }),
  clear: (a: Actor, wf: string, fieldId: string, expectedRevision?: number) =>
    call(a.token, "POST", `/v1/reviewer/work/${wf}/code?${q()}`, {
      fieldId,
      clear: true,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    }),
};

type Snapshot = { schemaId: string; values: Array<{ slug: string; value: unknown }> };
const decisionEvents = async (wf: string) =>
  (
    await prisma.evidenceReviewWorkflowEvent.findMany({
      where: { workflowId: wf, eventType: "DECISION_LOGGED" },
      orderBy: { createdAt: "asc" },
    })
  ).map((e) => e.nextValue as { decisionStage: string; codingSnapshot?: Snapshot; codingSnapshotFinal?: boolean });
const valueOf = (snap: Snapshot | null | undefined, slug: string) => snap?.values.find((v) => v.slug === slug)?.value ?? null;

const ARABIC = "مراجعة الأدلة\nسطر ثانٍ 🔍✅ — first reviewer";

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  schemaSvc = await import("../src/services/reviewer-workspace/coding-schema.service.js");
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));

  const owner = await newUser("owner");
  const { ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js");
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  const updated = await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { plan: "TEAM", active: true } });
  if (updated.count === 0) await prisma.entitlement.create({ data: { userId: owner.userId, plan: "TEAM" } });
  const admin = await newUser("admin");
  const member = await newUser("member");
  const member2 = await newUser("member2");
  for (const [u, role] of [
    [admin, "ADMIN"],
    [member, "MEMBER"],
    [member2, "MEMBER"],
  ] as const) {
    await prisma.teamMember.create({ data: { teamId: space.teamId, userId: u.userId, role, status: "ACTIVE" } });
  }
  await placeInCollaborationTeam(prisma, {
    workspaceId: space.teamId,
    createdByUserId: owner.userId,
    userIds: [admin.userId, member.userId, member2.userId],
  });
  T = { teamId: space.teamId, owner, admin, member, member2 };
  A = await publish("cds-a", "Snapshot schema A");
  B = await publish("cds-b", "Snapshot schema B");
}, 900_000);

afterAll(async () => {
  if (harness) await harness.cleanup();
}, 300_000);

describe("a coding snapshot for EVERY recorded decision", () => {
  it("first and independent second decisions each keep their own coding; a later edit never changes an earlier one", async () => {
    const wf = await heldWorkflow("cds-first-second");
    expect((await ops.bind(T.admin, wf, A.schemaId)).status).toBe(200);
    expect((await ops.assign(T.owner, wf, T.member.userId)).status).toBe(200);
    expect((await ops.start(T.member, wf)).status).toBe(200);

    // First reviewer codes; reload reads back exactly.
    expect((await ops.code(T.member, wf, A.verdict, { verdict: "APPROVE" })).status).toBe(200);
    expect((await ops.code(T.member, wf, A.notes, { text: ARABIC })).status).toBe(200);
    const read1 = await ops.coding(T.member, wf);
    expect(read1.status, read1.raw).toBe(200);
    const notes1 = read1.body.values.find((v: { fieldId: string }) => v.fieldId === A.notes);
    expect(notes1.value).toEqual({ text: ARABIC });

    const first = await ops.decide(T.member, wf, "APPROVE");
    expect([200, 201], first.raw).toContain(first.status);
    expect(first.body.outcome).toMatchObject({ reviewState: "second_required" });

    // The independent second reviewer sees the SAME (shared) values and edits them.
    expect((await ops.reassign(T.admin, wf, T.member2.userId)).status).toBe(200);
    const shared = await ops.coding(T.member2, wf);
    expect(shared.body.values.find((v: { fieldId: string }) => v.fieldId === A.notes).value).toEqual({ text: ARABIC });
    expect((await ops.code(T.member2, wf, A.verdict, { verdict: "REJECT" })).status).toBe(200);
    expect((await ops.code(T.member2, wf, A.notes, { text: "second reviewer notes" })).status).toBe(200);

    // Before the second decision: the first decision's snapshot is still the first reviewer's coding.
    const [e1Before] = await decisionEvents(wf);
    expect(e1Before!.decisionStage).toBe("FIRST");
    expect(valueOf(e1Before!.codingSnapshot, "verdict")).toEqual({ verdict: "APPROVE" });
    expect(valueOf(e1Before!.codingSnapshot, "notes")).toEqual({ text: ARABIC });
    expect(e1Before!.codingSnapshotFinal).toBe(false);

    const second = await ops.decide(T.member2, wf, "APPROVE");
    expect([200, 201], second.raw).toContain(second.status);
    const [e1, e2] = await decisionEvents(wf);
    expect(e1!.codingSnapshot).toEqual(e1Before!.codingSnapshot);
    expect(e2!.decisionStage).toBe("SECOND");
    expect(valueOf(e2!.codingSnapshot, "verdict")).toEqual({ verdict: "REJECT" });
    expect(valueOf(e2!.codingSnapshot, "notes")).toEqual({ text: "second reviewer notes" });
    expect(e2!.codingSnapshotFinal).toBe(true);

    // The decision history exposes each decision's own snapshot, read-only.
    const hist = await ops.history(T.owner, wf);
    expect(hist.status, hist.raw).toBe(200);
    const rows = (hist.body.rounds as Array<{ decisions: Array<{ stage: string; codingSnapshot: Snapshot | null }> }>).flatMap(
      (r) => r.decisions,
    );
    const firstRow = rows.find((d) => d.stage === "FIRST")!;
    const secondRow = rows.find((d) => d.stage === "SECOND")!;
    expect(valueOf(firstRow.codingSnapshot, "notes")).toEqual({ text: ARABIC });
    expect(valueOf(firstRow.codingSnapshot, "verdict")).toEqual({ verdict: "APPROVE" });
    expect(valueOf(secondRow.codingSnapshot, "verdict")).toEqual({ verdict: "REJECT" });
  });

  it("an escalated (conflicting) round: both decisions keep their own snapshot, neither is final", async () => {
    const wf = await heldWorkflow("cds-conflict");
    expect((await ops.bind(T.admin, wf, A.schemaId)).status).toBe(200);
    expect((await ops.assign(T.owner, wf, T.member.userId)).status).toBe(200);
    expect((await ops.start(T.member, wf)).status).toBe(200);
    expect((await ops.code(T.member, wf, A.count, { number: 3 })).status).toBe(200);
    expect([200, 201]).toContain((await ops.decide(T.member, wf, "APPROVE")).status);
    expect((await ops.reassign(T.admin, wf, T.member2.userId)).status).toBe(200);
    expect((await ops.code(T.member2, wf, A.count, { number: 9 })).status).toBe(200);
    const second = await ops.decide(T.member2, wf, "REJECT");
    expect([200, 201], second.raw).toContain(second.status);
    expect(second.body.outcome).toMatchObject({ reviewState: "conflict_detected" });
    const [e1, e2] = await decisionEvents(wf);
    expect(valueOf(e1!.codingSnapshot, "count")).toEqual({ number: 3 });
    expect(valueOf(e2!.codingSnapshot, "count")).toEqual({ number: 9 });
    expect(e1!.codingSnapshotFinal).toBe(false);
    expect(e2!.codingSnapshotFinal).toBe(false);
  });
});

describe("server authority behind the coding panel", () => {
  it("revisions, a stale-revision conflict naming the stored value, a clear, and refused invalid values", async () => {
    const wf = await heldWorkflow("cds-authority");
    expect((await ops.bind(T.admin, wf, A.schemaId)).status).toBe(200);
    expect((await ops.assign(T.owner, wf, T.member.userId)).status).toBe(200);
    expect((await ops.start(T.member, wf)).status).toBe(200);

    const w1 = await ops.code(T.member, wf, A.notes, { text: "mine" }, 0);
    expect(w1.status, w1.raw).toBe(200);
    expect(w1.body.revision).toBe(1);
    // Another session writes on revision 1 …
    expect((await ops.code(T.member2, wf, A.notes, { text: "theirs" }, 1)).status).toBe(200);
    // … so this session's change on revision 1 is a conflict naming the stored value.
    const stale = await ops.code(T.member, wf, A.notes, { text: "mine again" }, 1);
    expect(stale.status, stale.raw).toBe(409);
    expect(stale.body).toMatchObject({ denial: "CODING_VALUE_CONFLICT", current: { revision: 2, value: { text: "theirs" } } });
    // Keep mine: on the current revision.
    expect((await ops.code(T.member, wf, A.notes, { text: "mine again" }, 2)).status).toBe(200);

    // Out of bounds / too long: refused, nothing written.
    const big = await ops.code(T.member, wf, A.count, { number: 11 });
    expect(big.status, big.raw).toBe(409);
    expect(big.body.denial).not.toBe("CODING_VALUE_CONFLICT");
    const long = await ops.code(T.member, wf, A.notes, { text: "x".repeat(201) });
    expect(long.status, long.raw).toBe(409);
    const afterInvalid = await ops.coding(T.member, wf);
    expect(afterInvalid.body.values.find((v: { fieldId: string }) => v.fieldId === A.count)).toBeUndefined();
    expect(afterInvalid.body.values.find((v: { fieldId: string }) => v.fieldId === A.notes).value).toEqual({ text: "mine again" });

    // Clearing a stored value.
    const cleared = await ops.clear(T.member, wf, A.notes, 3);
    expect(cleared.status, cleared.raw).toBe(200);
    expect(cleared.body).toMatchObject({ cleared: true, revision: 4 });
    const afterClear = await ops.coding(T.member, wf);
    expect(afterClear.body.values.find((v: { fieldId: string }) => v.fieldId === A.notes)).toBeUndefined();
    expect(afterClear.body.revisions[A.notes]).toBe(4);
  });

  it("a schema change keeps historical values and never changes a recorded decision's snapshot", async () => {
    const wf = await heldWorkflow("cds-schema-change");
    expect((await ops.bind(T.admin, wf, A.schemaId)).status).toBe(200);
    expect((await ops.assign(T.owner, wf, T.member.userId)).status).toBe(200);
    expect((await ops.start(T.member, wf)).status).toBe(200);
    expect((await ops.code(T.member, wf, A.notes, { text: "coded on A" })).status).toBe(200);
    expect([200, 201]).toContain((await ops.decide(T.member, wf, "APPROVE")).status);
    const [before] = await decisionEvents(wf);

    // Rebind the open review to B (allowed while open): A's value is history, not current.
    const rebind = await ops.bind(T.admin, wf, B.schemaId);
    expect(rebind.status, rebind.raw).toBe(200);
    const read = await ops.coding(T.member, wf);
    expect(read.body.schemaBinding.id).toBe(B.schemaId);
    expect(read.body.values).toEqual([]);
    const hist = (read.body.otherSchemaValues as Array<{ fieldId: string; value: unknown }>).find((o) => o.fieldId === A.notes);
    expect(hist?.value).toEqual({ text: "coded on A" });
    // A write to the old schema's field is refused (the panel shows it as not saved).
    const oldWrite = await ops.code(T.member, wf, A.notes, { text: "late edit" });
    expect(oldWrite.status).toBe(409);

    const [after] = await decisionEvents(wf);
    expect(after!.codingSnapshot).toEqual(before!.codingSnapshot);
    expect(valueOf(after!.codingSnapshot, "notes")).toEqual({ text: "coded on A" });
  });
});
