/**
 * Batch J — the two reviewer-workspace mutations the product now drives
 * (QC sample assignment, coding-schema binding) are audited, attributed to
 * the operator, and read back authoritatively.
 *
 *   - assignSample refuses an assignee who is not an ACTIVE member of the
 *     workspace (the body carried a bare uuid, so any user id — including
 *     another tenant's — used to be written as the QC reviewer).
 *   - assignSample emits `reviewer.qc.assigned` with the actor.
 *   - bindSchemaToWorkflow emits `reviewer.coding_schema.bound` with the
 *     actor and the previous binding.
 *   - archiveSchema attributes the actor when the route supplies one.
 *   - getWorkflowSchemaBinding distinguishes "no workflow" from "unbound".
 *   - The routes pass the authenticated actor, and GET .../coding returns
 *     the binding as `schemaBinding`.
 *   - The portal decisions read is scoped to the session grant.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it, vi } from "vitest";

const emitTenantAuditMock = vi.fn(async () => undefined);
vi.mock("../src/services/audit/tenant-audit.service.js", () => ({
  emitTenantAudit: emitTenantAuditMock,
}));

type AnyFn = ReturnType<typeof vi.fn>;
const prismaStub = {
  qcSample: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  workflowReviewDecision: { findFirst: vi.fn(), count: vi.fn() },
  teamMember: { findFirst: vi.fn() },
  codingSchema: { findFirst: vi.fn(), update: vi.fn() },
  evidenceReviewWorkflow: { findFirst: vi.fn(), update: vi.fn() },
  externalReviewDecision: { findMany: vi.fn() },
};
// Review remediation C (2026-11-27) — a bind runs in a transaction that takes
// the workflow row lock first. Non-enumerable, so the per-test reset loop over
// the model stubs leaves them alone.
const lockQueries: string[] = [];
Object.defineProperty(prismaStub, "$queryRaw", {
  enumerable: false,
  value: async (strings: TemplateStringsArray) => {
    const sql = strings.join("?");
    lockQueries.push(sql);
    // Review L-2 — the bind re-reads the schema row FOR SHARE under the lock.
    if (sql.includes("coding_schemas")) return [{ status: "PUBLISHED" }];
    return [{ id: "locked" }];
  },
});
// Coding templates (2026-12-01) — template writes take the (team, slug)
// advisory lock inside their transaction.
Object.defineProperty(prismaStub, "$executeRaw", {
  enumerable: false,
  value: async (strings: TemplateStringsArray) => {
    lockQueries.push(strings.join("?"));
    return 1;
  },
});
Object.defineProperty(prismaStub, "$transaction", {
  enumerable: false,
  value: async <T,>(fn: (tx: typeof prismaStub) => Promise<T>): Promise<T> => fn(prismaStub),
});
vi.mock("../src/db.js", () => ({ prisma: prismaStub }));

// THE ONE ASSIGNEE AUTHORITY (`assertWorkAssigneeEligible`: capability, reach
// to the sampled evidence, placement) is proven against PostgreSQL in
// members-unassigned-rule.integration.test.ts and
// members-assignment-surfaces.integration.test.ts. Here it is a seam with a
// verdict, so this suite tests its own subject: what assignSample asks it, and
// that a refusal writes and audits nothing while an acceptance audits the
// actor and the previous assignee. A refusal throws the REAL error class, so
// the service's own mapping to its typed denial is what is under test.
const authority = vi.hoisted(() => ({ verdict: null as null | "NOT_ELIGIBLE" | "NOT_PLACED" }));
const assertWorkAssigneeEligibleMock = vi.fn();
vi.mock("../src/services/assignment/assignee-eligibility.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/assignment/assignee-eligibility.js")>();
  return {
    ...actual,
    assertWorkAssigneeEligible: (...args: unknown[]) => {
      assertWorkAssigneeEligibleMock(...args);
      if (authority.verdict) throw new actual.AssigneeEligibilityError(authority.verdict);
      return Promise.resolve();
    },
  };
});

const qc = await import("../src/services/reviewer-workspace/qc-sample.service.js");
const coding = await import("../src/services/reviewer-workspace/coding-schema.service.js");
const portalDecisions = await import(
  "../src/services/external-review/portal-decisions.service.js"
);

const TEAM = "00000000-0000-4000-8000-000000000001";
const SAMPLE = "00000000-0000-4000-8000-000000000002";
const WORKFLOW = "00000000-0000-4000-8000-000000000003";
const REVIEWER = "00000000-0000-4000-8000-000000000004";
const ACTOR = "00000000-0000-4000-8000-000000000005";
const SCHEMA = "00000000-0000-4000-8000-000000000006";
const OLD_SCHEMA = "00000000-0000-4000-8000-000000000007";
const GRANT = "00000000-0000-4000-8000-000000000008";
const EVIDENCE = "00000000-0000-4000-8000-000000000009";

type AuditCall = {
  action: string;
  actorUserId: string | null;
  workspaceId: string;
  resourceId: string;
  metadata: Record<string, unknown>;
};
function audit(action: string): AuditCall | undefined {
  return (emitTenantAuditMock.mock.calls as unknown as Array<[AuditCall]>)
    .map((c) => c[0])
    .find((c) => c.action === action);
}

beforeEach(() => {
  authority.verdict = null;
  assertWorkAssigneeEligibleMock.mockReset();
  emitTenantAuditMock.mockReset();
  emitTenantAuditMock.mockResolvedValue(undefined);
  for (const model of Object.values(prismaStub)) {
    for (const fn of Object.values(model)) (fn as AnyFn).mockReset();
  }
  // PRO-R2-08 — the assignee must be able to render the QC verdict; these
  // cases assign an administrator (a SUPERVISOR in the reviewer-role map).
  prismaStub.teamMember.findFirst.mockResolvedValue({ role: "ADMIN" });
});

describe("assignSample", () => {
  it("PRO-R2-08: refuses an assignee who could not render the QC verdict (MEMBER), writing nothing", async () => {
    prismaStub.qcSample.findFirst.mockResolvedValueOnce({
      id: SAMPLE, state: "SAMPLED", workflowId: WORKFLOW, qcReviewerUserId: null,
    });
    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ evidenceId: EVIDENCE });
    prismaStub.teamMember.findFirst.mockResolvedValue({ role: "MEMBER" });
    const res = await qc.assignSample({
      teamId: TEAM, sampleId: SAMPLE, qcReviewerUserId: REVIEWER, actorUserId: ACTOR,
    });
    expect(res).toEqual({ ok: false, denial: "NOT_PERMITTED", code: "REVIEW_ASSIGNEE_NOT_ELIGIBLE" });
    expect(prismaStub.qcSample.updateMany).not.toHaveBeenCalled();
    expect(emitTenantAuditMock).not.toHaveBeenCalled();
  });

  it("refuses an assignee who is not an ACTIVE member of the workspace, writing nothing", async () => {
    prismaStub.qcSample.findFirst.mockResolvedValueOnce({
      id: SAMPLE, state: "SAMPLED", workflowId: WORKFLOW, qcReviewerUserId: null,
    });
    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ evidenceId: EVIDENCE });
    authority.verdict = "NOT_ELIGIBLE";
    const res = await qc.assignSample({
      teamId: TEAM, sampleId: SAMPLE, qcReviewerUserId: REVIEWER, actorUserId: ACTOR,
    });
    expect(res).toEqual({ ok: false, denial: "NOT_PERMITTED", code: "REVIEW_ASSIGNEE_NOT_ELIGIBLE" });
    // The one assignee authority decided, with the reviewer permission, reach
    // to the sampled review's evidence, inside the write.
    expect(assertWorkAssigneeEligibleMock).toHaveBeenCalledTimes(1);
    expect(assertWorkAssigneeEligibleMock).toHaveBeenCalledWith(
      {
        workspaceId: TEAM,
        assigneeUserId: REVIEWER,
        permission: "evidence_request.review",
        evidenceId: EVIDENCE,
      },
      prismaStub,
      { inTransaction: true, placementRule: "review" },
    );
    expect(prismaStub.evidenceReviewWorkflow.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: WORKFLOW, teamId: TEAM } }),
    );
    expect(prismaStub.qcSample.updateMany).not.toHaveBeenCalled();
    expect(emitTenantAuditMock).not.toHaveBeenCalled();
  });

  it("assigns an active member and audits the actor and the previous assignee", async () => {
    prismaStub.qcSample.findFirst.mockResolvedValueOnce({
      id: SAMPLE, state: "ASSIGNED", workflowId: WORKFLOW, qcReviewerUserId: "prev-user",
    });
    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ evidenceId: EVIDENCE });
    // PRO-091: the assignment is a compare-and-swap on a pending state.
    prismaStub.qcSample.updateMany.mockResolvedValueOnce({ count: 1 });
    const res = await qc.assignSample({
      teamId: TEAM, sampleId: SAMPLE, qcReviewerUserId: REVIEWER, actorUserId: ACTOR,
    });
    expect(res).toEqual({ ok: true });
    expect(assertWorkAssigneeEligibleMock).toHaveBeenCalledTimes(1);
    expect(prismaStub.qcSample.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ qcReviewerUserId: REVIEWER, state: "ASSIGNED" }),
      }),
    );
    const a = audit("reviewer.qc.assigned");
    expect(a).toBeDefined();
    expect(a!.actorUserId).toBe(ACTOR);
    expect(a!.workspaceId).toBe(TEAM);
    expect(a!.resourceId).toBe(SAMPLE);
    expect(a!.metadata).toEqual({
      sampleId: SAMPLE,
      workflowId: WORKFLOW,
      qcReviewerUserId: REVIEWER,
      previousQcReviewerUserId: "prev-user",
    });
  });

  it("refuses a sample that already has a verdict without checking membership", async () => {
    prismaStub.qcSample.findFirst.mockResolvedValueOnce({
      id: SAMPLE, state: "VERDICT_RENDERED", workflowId: WORKFLOW, qcReviewerUserId: REVIEWER,
    });
    const res = await qc.assignSample({ teamId: TEAM, sampleId: SAMPLE, qcReviewerUserId: REVIEWER });
    expect(res).toEqual({ ok: false, denial: "QC_VERDICT_INVALID" });
    expect(assertWorkAssigneeEligibleMock).not.toHaveBeenCalled();
    expect(prismaStub.qcSample.updateMany).not.toHaveBeenCalled();
  });

  it("A-FEAT-7: refuses the reviewer who decided the sampled round, and writes nothing", async () => {
    prismaStub.qcSample.findFirst.mockResolvedValueOnce({
      id: SAMPLE, state: "SAMPLED", workflowId: WORKFLOW, qcReviewerUserId: null,
    });
    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ evidenceId: EVIDENCE });
    prismaStub.workflowReviewDecision.findFirst.mockResolvedValueOnce({ round: 2 });
    prismaStub.workflowReviewDecision.count.mockResolvedValueOnce(1);
    const res = await qc.assignSample({ teamId: TEAM, sampleId: SAMPLE, qcReviewerUserId: REVIEWER, actorUserId: ACTOR });
    expect(res).toEqual({ ok: false, denial: "QC_REVIEWER_NOT_INDEPENDENT" });
    // The latest round is the one asked about, for this reviewer.
    expect(prismaStub.workflowReviewDecision.count).toHaveBeenCalledWith({
      where: { workflowId: WORKFLOW, teamId: TEAM, round: 2, reviewerUserId: REVIEWER },
    });
    expect(prismaStub.qcSample.updateMany).not.toHaveBeenCalled();
    expect(emitTenantAuditMock).not.toHaveBeenCalled();
  });
});

describe("bindSchemaToWorkflow + getWorkflowSchemaBinding", () => {
  it("binds a published schema and audits the actor and the previous binding", async () => {
    prismaStub.codingSchema.findFirst.mockResolvedValueOnce({ id: SCHEMA, version: 3, slug: "privilege" });
    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ id: WORKFLOW, codingSchemaId: OLD_SCHEMA });
    prismaStub.evidenceReviewWorkflow.update.mockResolvedValueOnce({});
    const res = await coding.bindSchemaToWorkflow({
      teamId: TEAM, workflowId: WORKFLOW, schemaId: SCHEMA, actorUserId: ACTOR,
    });
    expect(res).toEqual({ ok: true });
    // Workflow row lock first, then (review L-2) the schema row re-read FOR SHARE.
    expect(lockQueries.at(-2)).toMatch(/FROM "evidence_review_workflows".*FOR UPDATE/s);
    expect(lockQueries.at(-1)).toMatch(/FROM coding_schemas.*FOR SHARE/s);
    const a = audit("reviewer.coding_schema.bound");
    expect(a).toBeDefined();
    expect(a!.actorUserId).toBe(ACTOR);
    expect(a!.resourceId).toBe(WORKFLOW);
    expect(a!.metadata).toEqual({
      workflowId: WORKFLOW, schemaId: SCHEMA, slug: "privilege", version: 3, previousSchemaId: OLD_SCHEMA,
    });
  });

  it("does not audit a refused bind", async () => {
    prismaStub.codingSchema.findFirst.mockResolvedValueOnce(null);
    const res = await coding.bindSchemaToWorkflow({ teamId: TEAM, workflowId: WORKFLOW, schemaId: SCHEMA, actorUserId: ACTOR });
    expect(res).toEqual({ ok: false, denial: "SCHEMA_NOT_FOUND" });
    expect(emitTenantAuditMock).not.toHaveBeenCalled();
  });

  it("archiveSchema attributes the actor the route supplies", async () => {
    // Read once to find the template, and again under its lock.
    prismaStub.codingSchema.findFirst
      .mockResolvedValueOnce({ id: SCHEMA, status: "PUBLISHED", slug: "privilege" })
      .mockResolvedValueOnce({ id: SCHEMA, status: "PUBLISHED", slug: "privilege" });
    prismaStub.codingSchema.update.mockResolvedValueOnce({});
    lockQueries.length = 0;
    expect(await coding.archiveSchema({ teamId: TEAM, schemaId: SCHEMA, actorUserId: ACTOR })).toMatchObject({ ok: true });
    expect(lockQueries.some((q) => q.includes("pg_advisory_xact_lock"))).toBe(true);
    expect(audit("reviewer.coding_schema.archived")!.actorUserId).toBe(ACTOR);
  });

  it("reads the binding back: missing workflow, unbound, and bound are distinct", async () => {
    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce(null);
    expect(await coding.getWorkflowSchemaBinding({ teamId: TEAM, workflowId: WORKFLOW })).toBeNull();

    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ id: WORKFLOW, codingSchemaId: null, codingSchemaVersion: null });
    expect(await coding.getWorkflowSchemaBinding({ teamId: TEAM, workflowId: WORKFLOW })).toEqual({ workflowId: WORKFLOW, schema: null });

    prismaStub.evidenceReviewWorkflow.findFirst.mockResolvedValueOnce({ id: WORKFLOW, codingSchemaId: SCHEMA, codingSchemaVersion: 2 });
    prismaStub.codingSchema.findFirst.mockResolvedValueOnce({ id: SCHEMA, label: "Privilege review", version: 3, status: "PUBLISHED" });
    expect(await coding.getWorkflowSchemaBinding({ teamId: TEAM, workflowId: WORKFLOW })).toEqual({
      workflowId: WORKFLOW,
      schema: { id: SCHEMA, label: "Privilege review", version: 2, status: "PUBLISHED" },
    });
    expect(prismaStub.codingSchema.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: SCHEMA, teamId: TEAM } }),
    );
  });
});

describe("portal decisions are scoped to the caller's grant", () => {
  it("filters by grantId when one is supplied", async () => {
    prismaStub.externalReviewDecision.findMany.mockResolvedValueOnce([]);
    await portalDecisions.listExternalDecisionsForWorkflow({ teamId: TEAM, workflowId: WORKFLOW, grantId: GRANT });
    expect(prismaStub.externalReviewDecision.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: TEAM, workflowId: WORKFLOW, grantId: GRANT } }),
    );
  });
});

describe("route wiring", () => {
  const read = (rel: string) =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const REVIEWER = read("../src/routes/reviewer-workspace.routes.ts");
  const PORTAL = read("../src/routes/external-portal.routes.ts");

  it("assign, bind and archive pass the authenticated actor", () => {
    // `[^}]*` keeps each match inside that one call's argument object.
    expect(REVIEWER).toMatch(/assignSample\(\{[^}]*actorUserId: ctx\.userId,[^}]*\}\)/);
    expect(REVIEWER).toMatch(/bindSchemaToWorkflow\(\{[^}]*actorUserId: ctx\.userId,[^}]*\}\)/);
    expect(REVIEWER).toMatch(/archiveSchema\(\{[^}]*actorUserId: ctx\.userId,[^}]*\}\)/);
  });

  it("GET coding returns the authoritative schema binding", () => {
    expect(REVIEWER).toMatch(/getWorkflowSchemaBinding\(\{ teamId: ctx\.teamId, workflowId \}\)/);
    // 2026-11-27 — the projection names the bound schema (or null) as \`schemaBinding\`.
    expect(REVIEWER).toMatch(/const schemaBinding = binding\?\.schema \?\? null/);
  });

  it("the portal decisions read passes the session grant and never projects reviewer emails", () => {
    const start = PORTAL.indexOf('"/v1/portal/work/:workflowId/decisions"');
    const body = PORTAL.slice(start, PORTAL.indexOf("app.post(", start));
    expect(body).toMatch(/grantId: s\.grantId/);
    expect(body).not.toMatch(/reviewerEmail/);
    expect(body).not.toMatch(/send\(\{ decisions: rows \}\)/);
  });
});
