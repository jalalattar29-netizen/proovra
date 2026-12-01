/**
 * Coding templates (2026-12-01) — the authoring lifecycle of a coding schema
 * on real Team subscriptions over PERSONAL workspaces, live PostgreSQL, the
 * real routes:
 *
 *   create → edit draft → validate → publish → bind to a review → assess →
 *   new version → archive, with the version and binding rules:
 *
 *   - drafts are editable by a schema author (workspace OWNER) only, on a
 *     Team-entitled workspace only; ADMIN / MEMBER / VIEWER, FREE and PRO are
 *     refused and nothing is written;
 *   - publishing validates the complete definition; a published version is
 *     immutable; changing it means a new DRAFT version; a review keeps the
 *     version it is bound to; archived versions stay readable and are never
 *     rewritten or unarchived;
 *   - another workspace's schema cannot be read, edited, published, archived,
 *     copied or bound;
 *   - writes are serialized per (workspace, template): a stale draft edit is a
 *     409, concurrent publishes publish once, concurrent installs install one
 *     version per template, and every response says what really happened.
 *
 * Coding records an assessment; nothing here approves, rejects or
 * establishes authenticity.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootIntegrationHarness, type IntegrationHarness } from "./integration-harness.js";

let harness: IntegrationHarness;
let prisma: typeof import("../src/db.js").prisma;
let requiredLegalVersions: Record<string, unknown>;
let ensurePersonalWorkspace: typeof import("../src/services/platform-context/workspace-bootstrap.service.js").ensurePersonalWorkspace;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route bodies are asserted field by field
type Res = { status: number; body: any };
type Actor = { userId: string; token: string };

async function call(token: string, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown): Promise<Res> {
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
  await harness.handlersSettled();
  return { status: res.statusCode, body };
}

let seq = 0;
async function newUser(label: string): Promise<Actor> {
  seq += 1;
  const email = `cst-${label}-${Date.now()}-${seq}@test.proovra.local`;
  const user = await prisma.user.create({
    data: { email, firstName: "Cst", lastName: label, displayName: `Cst ${label}`, provider: "EMAIL", providerUserId: email },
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

/** A personal workspace on the given plan (its plan is the owner's entitlement). */
async function workspaceOn(owner: Actor, plan: "FREE" | "PRO" | "TEAM"): Promise<string> {
  const space = await ensurePersonalWorkspace({ userId: owner.userId });
  await prisma.entitlement.updateMany({ where: { userId: owner.userId }, data: { active: false } });
  if (plan !== "FREE") await prisma.entitlement.create({ data: { userId: owner.userId, plan, active: true, credits: 0 } });
  await prisma.user.update({ where: { id: owner.userId }, data: { currentWorkspaceId: space.teamId } });
  return space.teamId;
}

async function review(teamId: string, ownerUserId: string) {
  const t = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { organizationId: true } });
  const evidenceId = (
    await prisma.evidence.create({
      data: { title: `cst ${randomUUID().slice(0, 6)}`, type: "PHOTO", status: "CREATED", teamId, organizationId: t.organizationId, ownerUserId },
      select: { id: true },
    })
  ).id;
  return (
    await prisma.evidenceReviewWorkflow.create({
      data: { evidenceId, teamId, status: "IN_REVIEW", workspaceType: "TEAM", assignedToUserId: ownerUserId, assignedAtUtc: new Date() } as never,
      select: { id: true },
    })
  ).id;
}

const tag = () => randomUUID().slice(0, 8);

const definition = (slug: string) => ({
  slug,
  label: "Claims photo coding",
  category: "INSURANCE_REVIEW",
  description: "What every claims photo review records.",
  fields: [
    { slug: "damage-summary", label: "Damage summary", fieldType: "TEXT", required: true, helpText: "One sentence.", options: { maxLength: 500 } },
    { slug: "estimate", label: "Estimate", fieldType: "NUMERIC", required: false, options: { min: 0, max: 100000 } },
    {
      slug: "claim-kind",
      label: "Claim kind",
      fieldType: "SINGLE_SELECT",
      required: true,
      options: { options: [{ value: "auto", label: "Auto" }, { value: "property", label: "Property" }] },
    },
    { slug: "siu", label: "Refer to SIU?", fieldType: "BOOLEAN", required: false },
  ],
});

let A: { teamId: string; owner: Actor; admin: Actor; member: Actor; viewer: Actor };
let B: { teamId: string; owner: Actor };

const url = (teamId: string, path = "") => `/v1/coding/schemas${path}?teamId=${teamId}`;

async function createDraft(slug = `claims-${tag()}`) {
  const res = await call(A.owner.token, "POST", url(A.teamId), definition(slug));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.schema as { id: string; slug: string; version: number; status: string; updatedAt: string };
}

/** Publish naming the revision; without one, the revision stored now (the route requires it). */
async function publish(schemaId: string, expectedUpdatedAt?: string) {
  const revision =
    expectedUpdatedAt ?? (await prisma.codingSchema.findUniqueOrThrow({ where: { id: schemaId }, select: { updatedAt: true } })).updatedAt.toISOString();
  return call(A.owner.token, "POST", url(A.teamId, `/${schemaId}/publish`), { expectedUpdatedAt: revision });
}

async function publishedTemplate(slug = `claims-${tag()}`) {
  const draft = await createDraft(slug);
  const res = await publish(draft.id, draft.updatedAt);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return draft;
}

beforeAll(async () => {
  harness = await bootIntegrationHarness();
  ({ prisma } = await import("../src/db.js"));
  ({ REQUIRED_LEGAL_VERSIONS: requiredLegalVersions } = await import("../src/legal/legal-versioning.js"));
  ({ ensurePersonalWorkspace } = await import("../src/services/platform-context/workspace-bootstrap.service.js"));

  const owner = await newUser("owner");
  const teamId = await workspaceOn(owner, "TEAM");
  const admin = await newUser("admin");
  const member = await newUser("member");
  const viewer = await newUser("viewer");
  for (const [u, role] of [
    [admin, "ADMIN"],
    [member, "MEMBER"],
    [viewer, "VIEWER"],
  ] as const) {
    await prisma.teamMember.create({ data: { teamId, userId: u.userId, role, status: "ACTIVE" } });
  }
  A = { teamId, owner, admin, member, viewer };
  const ownerB = await newUser("owner-b");
  B = { teamId: await workspaceOn(ownerB, "TEAM"), owner: ownerB };
}, 300_000);

afterAll(async () => {
  await harness?.cleanup();
}, 120_000);

// -----------------------------------------------------------------------------
describe("1. Authoring is for schema authors (workspace OWNER) on a Team plan", () => {
  it("the OWNER creates a DRAFT version 1 with its fields; the creation is audited with the actor", async () => {
    const draft = await createDraft();
    expect(draft).toMatchObject({ version: 1, status: "DRAFT" });
    const row = await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id }, include: { fields: { orderBy: { orderIndex: "asc" } } } });
    expect(row.teamId).toBe(A.teamId);
    expect(row.fields.map((f) => [f.slug, f.fieldType, f.required, f.orderIndex])).toEqual([
      ["damage-summary", "TEXT", true, 0],
      ["estimate", "NUMERIC", false, 1],
      ["claim-kind", "SINGLE_SELECT", true, 2],
      ["siu", "BOOLEAN", false, 3],
    ]);
    const audit = await prisma.adminAuditLog.findFirst({ where: { action: "reviewer.coding_schema.created", workspaceId: A.teamId, resourceId: draft.id } });
    expect(audit?.userId).toBe(A.owner.userId);
  });

  it("ADMIN, MEMBER and VIEWER are refused every authoring act; nothing is written", async () => {
    const draft = await createDraft();
    const slug = `refused-${tag()}`;
    for (const actor of [A.admin, A.member, A.viewer]) {
      const create = await call(actor.token, "POST", url(A.teamId), definition(slug));
      expect(create.status).toBe(403);
      expect(create.body).toEqual({ denial: "NOT_PERMITTED" });
      const copy = await call(actor.token, "POST", url(A.teamId), { fromSchemaId: draft.id });
      expect(copy.status).toBe(403);
      const edit = await call(actor.token, "PATCH", url(A.teamId, `/${draft.id}`), { ...definition(slug), expectedUpdatedAt: draft.updatedAt });
      expect(edit.status).toBe(403);
      const pub = await call(actor.token, "POST", url(A.teamId, `/${draft.id}/publish`), {});
      expect(pub.status).toBe(403);
      const arch = await call(actor.token, "POST", url(A.teamId, `/${draft.id}/archive`), {});
      expect(arch.status).toBe(403);
      const seed = await call(actor.token, "POST", url(A.teamId, "/seed-defaults"), {});
      expect(seed.status).toBe(403);
    }
    expect(await prisma.codingSchema.count({ where: { slug } })).toBe(0);
    const row = await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id } });
    expect(row).toMatchObject({ status: "DRAFT", label: "Claims photo coding" });
    expect(row.updatedAt.toISOString()).toBe(draft.updatedAt);
  });

  it("FREE and PRO workspaces are refused with the plan answer; nothing is written", async () => {
    for (const plan of ["FREE", "PRO"] as const) {
      const owner = await newUser(`plan-${plan.toLowerCase()}`);
      const teamId = await workspaceOn(owner, plan);
      const slug = `plan-${tag()}`;
      const create = await call(owner.token, "POST", url(teamId), definition(slug));
      expect(create.status, plan).toBe(403);
      expect(create.body).toMatchObject({ denial: "ENTITLEMENT_REQUIRED", entitlement: "REVIEWER_OPERATIONS" });
      const seed = await call(owner.token, "POST", url(teamId, "/seed-defaults"), {});
      expect(seed.status, plan).toBe(403);
      expect(seed.body).toMatchObject({ denial: "ENTITLEMENT_REQUIRED" });
      // A schema left from an earlier Team period is kept, but not editable.
      const kept = await prisma.codingSchema.create({
        data: { teamId, name: "Kept", label: "Kept", slug: `kept-${tag()}`, category: "GENERAL_EVIDENCE", version: 1, status: "DRAFT", createdByUserId: owner.userId },
      });
      const edit = await call(owner.token, "PATCH", url(teamId, `/${kept.id}`), { ...definition(slug), expectedUpdatedAt: kept.updatedAt.toISOString() });
      expect(edit.status, plan).toBe(403);
      const pub = await call(owner.token, "POST", url(teamId, `/${kept.id}/publish`), {});
      expect(pub.status, plan).toBe(403);
      const arch = await call(owner.token, "POST", url(teamId, `/${kept.id}/archive`), {});
      expect(arch.status, plan).toBe(403);
      expect(await prisma.codingSchema.count({ where: { teamId } })).toBe(1);
      expect((await prisma.codingSchema.findUniqueOrThrow({ where: { id: kept.id } })).status).toBe("DRAFT");
    }
  });
});

// -----------------------------------------------------------------------------
describe("2. Another workspace's schema is out of reach", () => {
  it("cannot be read, edited, published, archived, copied or bound from another workspace", async () => {
    const draft = await createDraft();
    const published = await publishedTemplate();
    // Naming A's workspace: B is not a member.
    for (const path of [`/${draft.id}`]) {
      const read = await call(B.owner.token, "GET", url(A.teamId, path));
      expect(read.status).toBe(403);
    }
    // From B's own workspace: A's ids do not exist there.
    expect((await call(B.owner.token, "GET", url(B.teamId, `/${draft.id}`))).status).toBe(404);
    const edit = await call(B.owner.token, "PATCH", url(B.teamId, `/${draft.id}`), { ...definition(draft.slug), label: "Hijacked", expectedUpdatedAt: draft.updatedAt });
    expect(edit.status).toBe(404);
    expect(edit.body).toEqual({ denial: "SCHEMA_NOT_FOUND" });
    expect((await call(B.owner.token, "POST", url(B.teamId, `/${draft.id}/publish`), { expectedUpdatedAt: draft.updatedAt })).status).toBe(404);
    const arch = await call(B.owner.token, "POST", url(B.teamId, `/${published.id}/archive`), {});
    expect(arch.status).toBe(409);
    expect(arch.body).toEqual({ denial: "SCHEMA_NOT_FOUND" });
    const copy = await call(B.owner.token, "POST", url(B.teamId), { fromSchemaId: published.id });
    expect(copy.status).toBe(404);
    const workflowB = await review(B.teamId, B.owner.userId);
    const bind = await call(B.owner.token, "POST", `/v1/reviewer/work/${workflowB}/bind-schema?teamId=${B.teamId}`, { schemaId: published.id });
    expect(bind.status).toBe(409);
    expect(bind.body).toEqual({ denial: "SCHEMA_NOT_FOUND" });

    expect(await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "DRAFT", label: "Claims photo coding" });
    expect((await prisma.codingSchema.findUniqueOrThrow({ where: { id: published.id } })).status).toBe("PUBLISHED");
    expect(await prisma.codingSchema.count({ where: { teamId: B.teamId } })).toBe(0);
    expect((await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: workflowB } })).codingSchemaId).toBeNull();
  });
});

// -----------------------------------------------------------------------------
describe("3. Invalid definitions are refused with the field they are about", () => {
  const issuesOf = (res: Res) => (res.body?.error?.details?.issues ?? []) as Array<{ path: string; code: string }>;

  it("save refuses duplicate identifiers, bad choices, options on a fixed type, bad bounds and lengths; nothing is written", async () => {
    const slug = `bad-${tag()}`;
    const bad = {
      ...definition(slug),
      fields: [
        { slug: "same", label: "One", fieldType: "TEXT", required: false, options: { maxLength: 5000 } },
        { slug: "same", label: "Two", fieldType: "BOOLEAN", required: false, options: { options: [{ value: "x", label: "X" }] } },
        { slug: "n", label: "Number", fieldType: "NUMERIC", required: false, options: { min: 10, max: 1 } },
        {
          slug: "pick",
          label: "Pick",
          fieldType: "SINGLE_SELECT",
          required: false,
          options: { options: [{ value: "a", label: "A" }, { value: "a", label: "" }] },
        },
        { slug: "Bad Slug", label: "", fieldType: "NOT_A_TYPE", required: false },
      ],
    };
    const res = await call(A.owner.token, "POST", url(A.teamId), bad);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.code).toBe("CODING_SCHEMA_INVALID");
    const got = issuesOf(res).map((i) => `${i.path}:${i.code}`);
    expect(got).toEqual(
      expect.arrayContaining([
        "fields.0.maxLength:INVALID_MAX_LENGTH",
        "fields.1.slug:DUPLICATE_IDENTIFIER",
        "fields.1.options:OPTIONS_NOT_ALLOWED",
        "fields.2.slug:INVALID_IDENTIFIER",
        "fields.2.max:BOUNDS_REVERSED",
        "fields.3.options.1.value:DUPLICATE_OPTION",
        "fields.3.options.1.label:OPTION_LABEL_REQUIRED",
        "fields.4.slug:INVALID_IDENTIFIER",
        "fields.4.label:REQUIRED",
        "fields.4.fieldType:INVALID_TYPE",
      ]),
    );
    expect(await prisma.codingSchema.count({ where: { slug } })).toBe(0);
  });

  it("a default template's identifier and an identifier already used in the workspace are refused", async () => {
    const reserved = await call(A.owner.token, "POST", url(A.teamId), definition("general-evidence"));
    expect(reserved.status).toBe(400);
    expect(issuesOf(reserved).map((i) => i.code)).toContain("RESERVED_IDENTIFIER");
    const draft = await createDraft();
    const taken = await call(A.owner.token, "POST", url(A.teamId), definition(draft.slug));
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe("CODING_SCHEMA_SLUG_TAKEN");
    expect(await prisma.codingSchema.count({ where: { teamId: A.teamId, slug: draft.slug } })).toBe(1);
  });

  it("an incomplete draft can be saved but not published: publishing validates the complete definition", async () => {
    const slug = `wip-${tag()}`;
    const wip = await call(A.owner.token, "POST", url(A.teamId), {
      ...definition(slug),
      fields: [{ slug: "pick", label: "Pick", fieldType: "MULTI_SELECT", required: false, options: { options: [] } }],
    });
    expect(wip.status, JSON.stringify(wip.body)).toBe(201);
    const pub = await publish(wip.body.schema.id);
    expect(pub.status).toBe(400);
    expect(pub.body.error.code).toBe("CODING_SCHEMA_INVALID");
    expect(issuesOf(pub).map((i) => `${i.path}:${i.code}`)).toEqual(["fields.0.options:OPTIONS_REQUIRED"]);
    const empty = await call(A.owner.token, "PATCH", url(A.teamId, `/${wip.body.schema.id}`), {
      ...definition(slug),
      fields: [],
      expectedUpdatedAt: wip.body.schema.updatedAt,
    });
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    const pub2 = await publish(wip.body.schema.id);
    expect(pub2.status).toBe(400);
    expect(issuesOf(pub2).map((i) => i.code)).toEqual(["TOO_FEW_FIELDS"]);
    expect((await prisma.codingSchema.findUniqueOrThrow({ where: { id: wip.body.schema.id } })).status).toBe("DRAFT");
  });
});

// -----------------------------------------------------------------------------
describe("4. Drafts, publishing, immutability and versions", () => {
  it("edit draft → publish → the published version cannot be edited or published again", async () => {
    const draft = await createDraft();
    const edited = await call(A.owner.token, "PATCH", url(A.teamId, `/${draft.id}`), {
      ...definition(draft.slug),
      label: "Claims photo coding (edited)",
      fields: [...definition(draft.slug).fields, { slug: "risk", label: "Risk", fieldType: "RISK_LEVEL", required: true }],
      expectedUpdatedAt: draft.updatedAt,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.schema.updatedAt).not.toBe(draft.updatedAt);
    const pub = await publish(draft.id, edited.body.schema.updatedAt);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(pub.body).toMatchObject({ schemaId: draft.id, publishedVersion: 1, archivedPreviousSchemaId: null });
    const read = await call(A.owner.token, "GET", url(A.teamId, `/${draft.id}`));
    expect(read.body.schema).toMatchObject({ status: "PUBLISHED", label: "Claims photo coding (edited)" });
    expect(read.body.schema.fields).toHaveLength(5);
    const audit = await prisma.adminAuditLog.findFirst({ where: { action: "reviewer.coding_schema.published", resourceId: draft.id } });
    expect(audit?.userId).toBe(A.owner.userId);

    const editPublished = await call(A.owner.token, "PATCH", url(A.teamId, `/${draft.id}`), {
      ...definition(draft.slug),
      label: "Changed after publishing",
      expectedUpdatedAt: read.body.schema.updatedAt,
    });
    expect(editPublished.status).toBe(409);
    expect(editPublished.body.error).toMatchObject({ code: "CODING_SCHEMA_NOT_DRAFT", details: { status: "PUBLISHED" } });
    const again = await publish(draft.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("CODING_SCHEMA_NOT_DRAFT");
    const row = await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id }, include: { fields: true } });
    expect(row.label).toBe("Claims photo coding (edited)");
    expect(row.fields).toHaveLength(5);
  });

  it("a new version is a DRAFT copy; publishing it archives the previous version, and a review bound to v1 keeps v1 and its values", async () => {
    const v1 = await publishedTemplate();
    const workflowId = await review(A.teamId, A.owner.userId);
    expect((await call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${A.teamId}`, { schemaId: v1.id })).status).toBe(200);
    const v1Fields = await prisma.codingField.findMany({ where: { schemaId: v1.id } });
    const summary = v1Fields.find((f) => f.slug === "damage-summary")!;
    const coded = await call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/code?teamId=${A.teamId}`, {
      fieldId: summary.id,
      value: { text: "Dent on the rear door." },
    });
    expect(coded.status, JSON.stringify(coded.body)).toBe(200);

    const copy = await call(A.owner.token, "POST", url(A.teamId), { fromSchemaId: v1.id });
    expect(copy.status, JSON.stringify(copy.body)).toBe(201);
    expect(copy.body.schema).toMatchObject({ slug: v1.slug, version: 2, status: "DRAFT" });
    const v2 = copy.body.schema;
    const v2Fields = await prisma.codingField.findMany({ where: { schemaId: v2.id }, orderBy: { orderIndex: "asc" } });
    expect(v2Fields.map((f) => f.slug)).toEqual(["damage-summary", "estimate", "claim-kind", "siu"]);
    expect(v2Fields.every((f) => !v1Fields.some((o) => o.id === f.id))).toBe(true);

    // One draft per template at a time.
    const second = await call(A.owner.token, "POST", url(A.teamId), { fromSchemaId: v1.id });
    expect(second.status).toBe(409);
    expect(second.body.error).toMatchObject({ code: "CODING_SCHEMA_DRAFT_EXISTS", details: { draftSchemaId: v2.id } });

    const pub = await publish(v2.id, v2.updatedAt);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(pub.body).toMatchObject({ publishedVersion: 2, archivedPreviousSchemaId: v1.id });
    const rows = await prisma.codingSchema.findMany({ where: { teamId: A.teamId, slug: v1.slug }, orderBy: { version: "asc" } });
    expect(rows.map((r) => [r.version, r.status])).toEqual([
      [1, "ARCHIVED"],
      [2, "PUBLISHED"],
    ]);

    // The review keeps its pinned v1 and its coded value.
    const wf = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: workflowId }, select: { codingSchemaId: true, codingSchemaVersion: true } });
    expect(wf).toEqual({ codingSchemaId: v1.id, codingSchemaVersion: 1 });
    const coding = await call(A.owner.token, "GET", `/v1/reviewer/work/${workflowId}/coding?teamId=${A.teamId}`);
    expect(coding.status).toBe(200);
    expect(coding.body.schemaBinding).toMatchObject({ id: v1.id, version: 1, status: "ARCHIVED" });
    expect(coding.body.values.map((v: { fieldId: string; value: unknown }) => [v.fieldId, v.value])).toEqual([[summary.id, { text: "Dent on the rear door." }]]);
    // The archived v1 definition stays readable.
    const readV1 = await call(A.owner.token, "GET", url(A.teamId, `/${v1.id}`));
    expect(readV1.body.schema).toMatchObject({ status: "ARCHIVED", version: 1 });
    expect(readV1.body.schema.fields).toHaveLength(4);
  });
});

// -----------------------------------------------------------------------------
describe("5. Archive keeps history readable and never rewrites it", () => {
  it("archive answers how many open reviews still use it; values and history stay readable; a second archive and a bind are refused", async () => {
    const t = await publishedTemplate();
    const workflowId = await review(A.teamId, A.owner.userId);
    expect((await call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${A.teamId}`, { schemaId: t.id })).status).toBe(200);
    const field = (await prisma.codingField.findMany({ where: { schemaId: t.id } })).find((f) => f.slug === "estimate")!;
    expect(
      (await call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/code?teamId=${A.teamId}`, { fieldId: field.id, value: { number: 1200 } })).status,
    ).toBe(200);

    const arch = await call(A.owner.token, "POST", url(A.teamId, `/${t.id}/archive`), {});
    expect(arch.status, JSON.stringify(arch.body)).toBe(200);
    expect(arch.body).toEqual({ ok: true, boundOpenReviews: 1 });
    const archivedRow = await prisma.codingSchema.findUniqueOrThrow({ where: { id: t.id }, include: { fields: true } });
    expect(archivedRow.status).toBe("ARCHIVED");

    const twice = await call(A.owner.token, "POST", url(A.teamId, `/${t.id}/archive`), {});
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("CODING_SCHEMA_ALREADY_ARCHIVED");
    const after = await prisma.codingSchema.findUniqueOrThrow({ where: { id: t.id }, include: { fields: true } });
    expect(after.archivedAt?.toISOString()).toBe(archivedRow.archivedAt?.toISOString());
    expect(after.updatedAt.toISOString()).toBe(archivedRow.updatedAt.toISOString());

    // Publishing or editing an archived version is refused: it is never unarchived.
    expect((await publish(t.id)).status).toBe(409);
    const edit = await call(A.owner.token, "PATCH", url(A.teamId, `/${t.id}`), { ...definition(t.slug), expectedUpdatedAt: after.updatedAt.toISOString() });
    expect(edit.status).toBe(409);
    expect((await prisma.codingSchema.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ARCHIVED");

    const other = await review(A.teamId, A.owner.userId);
    const bind = await call(A.owner.token, "POST", `/v1/reviewer/work/${other}/bind-schema?teamId=${A.teamId}`, { schemaId: t.id });
    expect(bind.status).toBe(409);
    expect(bind.body).toEqual({ denial: "SCHEMA_NOT_FOUND" });

    const coding = await call(A.owner.token, "GET", `/v1/reviewer/work/${workflowId}/coding?teamId=${A.teamId}`);
    expect(coding.body.schemaBinding).toMatchObject({ id: t.id, status: "ARCHIVED" });
    expect(coding.body.values.map((v: { value: unknown }) => v.value)).toEqual([{ number: 1200 }]);
    expect(coding.body.history.length).toBeGreaterThanOrEqual(1);
    // Kept server behaviour (documented): an OPEN review bound to an archived
    // version can still be coded; the archive only stops new bindings.
    const write = await call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/code?teamId=${A.teamId}`, { fieldId: field.id, value: { number: 1300 } });
    expect(write.status, JSON.stringify(write.body)).toBe(200);
  });
});

// -----------------------------------------------------------------------------
describe("6. Concurrency: serialized per workspace and template", () => {
  it("a stale draft edit is refused with 409 and the stored draft is unchanged", async () => {
    const draft = await createDraft();
    const first = await call(A.owner.token, "PATCH", url(A.teamId, `/${draft.id}`), {
      ...definition(draft.slug),
      label: "First edit",
      expectedUpdatedAt: draft.updatedAt,
    });
    expect(first.status).toBe(200);
    const stale = await call(A.owner.token, "PATCH", url(A.teamId, `/${draft.id}`), {
      ...definition(draft.slug),
      label: "Stale edit",
      expectedUpdatedAt: draft.updatedAt,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ code: "CODING_SCHEMA_DRAFT_CONFLICT", details: { current: { updatedAt: first.body.schema.updatedAt } } });
    expect((await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id } })).label).toBe("First edit");
    // A publish based on the superseded draft is refused too.
    const stalePublish = await publish(draft.id, draft.updatedAt);
    expect(stalePublish.status).toBe(409);
    expect(stalePublish.body.error.code).toBe("CODING_SCHEMA_DRAFT_CONFLICT");
  });

  it("concurrent edits of one draft from the same base: exactly one is saved, the others are told", async () => {
    const draft = await createDraft();
    const results = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        call(A.owner.token, "PATCH", url(A.teamId, `/${draft.id}`), { ...definition(draft.slug), label: `Edit ${n}`, expectedUpdatedAt: draft.updatedAt }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409]);
    const winner = results.find((r) => r.status === 200)!;
    const row = await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id }, include: { fields: true } });
    expect(["Edit 1", "Edit 2", "Edit 3", "Edit 4"]).toContain(row.label);
    expect(row.updatedAt.toISOString()).toBe(winner.body.schema.updatedAt);
    expect(row.fields).toHaveLength(4);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(r.body.error).toMatchObject({ code: "CODING_SCHEMA_DRAFT_CONFLICT", details: { current: { updatedAt: winner.body.schema.updatedAt } } });
    }
  });

  it("concurrent publishes of one draft publish it once", async () => {
    const draft = await createDraft();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => publish(draft.id)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.error.code).toBe("CODING_SCHEMA_NOT_DRAFT");
    expect(await prisma.codingSchema.count({ where: { teamId: A.teamId, slug: draft.slug, status: "PUBLISHED" } })).toBe(1);
    expect(await prisma.adminAuditLog.count({ where: { action: "reviewer.coding_schema.published", resourceId: draft.id } })).toBe(1);
  });

  it("concurrent new-version requests create one draft", async () => {
    const v1 = await publishedTemplate();
    const results = await Promise.all([1, 2, 3, 4].map(() => call(A.owner.token, "POST", url(A.teamId), { fromSchemaId: v1.id })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await prisma.codingSchema.count({ where: { teamId: A.teamId, slug: v1.slug } })).toBe(2);
  });

  it("concurrent 'Install default templates' on an empty workspace install each default once, and every answer is true", async () => {
    const owner = await newUser("seed-race");
    const teamId = await workspaceOn(owner, "TEAM");
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => call(owner.token, "POST", url(teamId, "/seed-defaults"), {})));
    for (const r of results) expect(r.status, JSON.stringify(r.body)).toBe(200);
    const created = results.reduce((n, r) => n + r.body.created, 0);
    const existing = results.reduce((n, r) => n + r.body.existing, 0);
    expect(created).toBe(6);
    expect(existing).toBe(24);
    expect(results.every((r) => r.body.failed === 0 && r.body.restored === 0)).toBe(true);
    const rows = await prisma.codingSchema.findMany({ where: { teamId }, select: { slug: true, version: true, status: true } });
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.version === 1 && r.status === "PUBLISHED")).toBe(true);
    expect(new Set(rows.map((r) => r.slug)).size).toBe(6);
  });

  it("concurrent 'Install again' of one archived default creates exactly one new published version", async () => {
    const owner = await newUser("again-race");
    const teamId = await workspaceOn(owner, "TEAM");
    expect((await call(owner.token, "POST", url(teamId, "/seed-defaults"), {})).status).toBe(200);
    const target = await prisma.codingSchema.findFirstOrThrow({ where: { teamId, slug: "compliance-audit" } });
    expect((await call(owner.token, "POST", url(teamId, `/${target.id}/archive`), {})).status).toBe(200);
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map(() => call(owner.token, "POST", url(teamId, "/seed-defaults"), { slugs: ["compliance-audit"] })),
    );
    for (const r of results) expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(results.filter((r) => r.body.restored === 1)).toHaveLength(1);
    expect(results.filter((r) => r.body.restored === 0 && r.body.existing === 1)).toHaveLength(4);
    const rows = await prisma.codingSchema.findMany({ where: { teamId, slug: "compliance-audit" }, orderBy: { version: "asc" } });
    expect(rows.map((r) => [r.version, r.status])).toEqual([
      [1, "ARCHIVED"],
      [2, "PUBLISHED"],
    ]);
  });

  it("concurrent bulk installs on a workspace whose defaults are all archived restore each default once", async () => {
    const owner = await newUser("restore-race");
    const teamId = await workspaceOn(owner, "TEAM");
    expect((await call(owner.token, "POST", url(teamId, "/seed-defaults"), {})).status).toBe(200);
    for (const r of await prisma.codingSchema.findMany({ where: { teamId } })) {
      expect((await call(owner.token, "POST", url(teamId, `/${r.id}/archive`), {})).status).toBe(200);
    }
    const results = await Promise.all([1, 2, 3, 4].map(() => call(owner.token, "POST", url(teamId, "/seed-defaults"), {})));
    for (const r of results) expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(results.reduce((n, r) => n + r.body.restored, 0)).toBe(6);
    const rows = await prisma.codingSchema.findMany({ where: { teamId } });
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.status === "PUBLISHED").every((r) => r.version === 2)).toBe(true);
    expect(rows.filter((r) => r.status === "PUBLISHED")).toHaveLength(6);
  });
});

// -----------------------------------------------------------------------------
describe("7. A default left as a DRAFT by an interrupted install is completed", () => {
  it("installing publishes the unfinished draft instead of skipping it or adding a second version", async () => {
    const owner = await newUser("stranded");
    const teamId = await workspaceOn(owner, "TEAM");
    expect((await call(owner.token, "POST", url(teamId, "/seed-defaults"), {})).status).toBe(200);
    // Simulate the pre-fix partial failure: general-evidence exists only as a DRAFT.
    await prisma.codingSchema.deleteMany({ where: { teamId, slug: "general-evidence" } });
    const { DEFAULT_SCHEMAS } = await import("../src/services/reviewer-workspace/coding-schema-defaults.js");
    const spec = DEFAULT_SCHEMAS.find((s) => s.slug === "general-evidence")!;
    const stranded = await prisma.codingSchema.create({
      data: {
        teamId,
        name: spec.label,
        label: spec.label,
        slug: spec.slug,
        category: spec.category,
        version: 1,
        status: "DRAFT",
        createdByUserId: owner.userId,
        fields: {
          create: spec.fields.map((f) => ({
            teamId,
            slug: f.slug,
            label: f.label,
            fieldType: f.fieldType,
            required: f.required,
            orderIndex: f.orderIndex,
            options: (f.options ?? undefined) as never,
          })),
        },
      },
    });
    const res = await call(owner.token, "POST", url(teamId, "/seed-defaults"), {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ created: 0, restored: 0, completed: 1, existing: 5, failed: 0 });
    const rows = await prisma.codingSchema.findMany({ where: { teamId, slug: "general-evidence" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: stranded.id, status: "PUBLISHED", version: 1 });
  });
});

// -----------------------------------------------------------------------------
describe("8. Review L-1: install completes only an install's own draft; publish names the revision", () => {
  it("a publish that names no draft revision is refused 400 CODING_SCHEMA_REVISION_REQUIRED and nothing is published", async () => {
    const draft = await createDraft();
    for (const payload of [{}, { expectedUpdatedAt: "" }]) {
      const res = await call(A.owner.token, "POST", url(A.teamId, `/${draft.id}/publish`), payload);
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.error.code).toBe("CODING_SCHEMA_REVISION_REQUIRED");
    }
    const row = await prisma.codingSchema.findUniqueOrThrow({ where: { id: draft.id } });
    expect(row.status).toBe("DRAFT");
    expect(row.updatedAt.toISOString()).toBe(draft.updatedAt);
    expect(await prisma.adminAuditLog.count({ where: { action: "reviewer.coding_schema.published", resourceId: draft.id } })).toBe(0);
  });

  it("an author's 'New version' draft of a default is never published by install, and the list does not call it an unfinished install", async () => {
    const owner = await newUser("author-draft");
    const teamId = await workspaceOn(owner, "TEAM");
    expect((await call(owner.token, "POST", url(teamId, "/seed-defaults"), {})).status).toBe(200);
    const v1 = await prisma.codingSchema.findFirstOrThrow({ where: { teamId, slug: "general-evidence", status: "PUBLISHED" } });
    const copy = await call(owner.token, "POST", url(teamId), { fromSchemaId: v1.id });
    expect(copy.status, JSON.stringify(copy.body)).toBe(201);
    const v2 = copy.body.schema as { id: string; version: number; updatedAt: string };
    expect(v2.version).toBe(2);
    // Someone archives v1 while the author is still working on v2.
    expect((await call(owner.token, "POST", url(teamId, `/${v1.id}/archive`), {})).status).toBe(200);

    const list = await call(owner.token, "GET", url(teamId));
    expect(list.status).toBe(200);
    const v2Row = list.body.schemas.find((s: { id: string }) => s.id === v2.id);
    expect(v2Row).toMatchObject({ status: "DRAFT", interruptedInstall: false });
    expect(list.body.schemas.every((s: { interruptedInstall: boolean }) => s.interruptedInstall === false)).toBe(true);

    // Neither the catalog install nor the per-template install touches it.
    const bulk = await call(owner.token, "POST", url(teamId, "/seed-defaults"), {});
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
    expect(bulk.body).toMatchObject({ completed: 0, authorDrafts: 1, created: 0, restored: 0, failed: 0 });
    const one = await call(owner.token, "POST", url(teamId, "/seed-defaults"), { slugs: ["general-evidence"] });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body).toMatchObject({ completed: 0, authorDrafts: 1, restored: 0, created: 0 });
    const rows = await prisma.codingSchema.findMany({ where: { teamId, slug: "general-evidence" }, orderBy: { version: "asc" } });
    expect(rows.map((r) => [r.version, r.status])).toEqual([
      [1, "ARCHIVED"],
      [2, "DRAFT"],
    ]);
    expect(rows[1]!.updatedAt.toISOString()).toBe(v2.updatedAt);

    // The author publishes it from the editor, naming the revision they saw.
    const pub = await call(owner.token, "POST", url(teamId, `/${v2.id}/publish`), { expectedUpdatedAt: v2.updatedAt });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(pub.body).toMatchObject({ publishedVersion: 2 });
  });

  it("an install draft that was edited since is the author's; an untouched one is listed as an interrupted install and completed", async () => {
    const owner = await newUser("edited-install");
    const teamId = await workspaceOn(owner, "TEAM");
    const { DEFAULT_SCHEMAS } = await import("../src/services/reviewer-workspace/coding-schema-defaults.js");
    const strand = async (slug: string, label?: string) => {
      const spec = DEFAULT_SCHEMAS.find((s) => s.slug === slug)!;
      return prisma.codingSchema.create({
        data: {
          teamId,
          name: label ?? spec.label,
          label: label ?? spec.label,
          slug: spec.slug,
          category: spec.category,
          version: 1,
          status: "DRAFT",
          createdByUserId: owner.userId,
          fields: {
            create: spec.fields.map((f) => ({
              teamId,
              slug: f.slug,
              label: f.label,
              fieldType: f.fieldType,
              required: f.required,
              orderIndex: f.orderIndex,
              options: (f.options ?? undefined) as never,
            })),
          },
        },
      });
    };
    const untouched = await strand("general-evidence");
    const edited = await strand("compliance-audit", "Compliance audit (our wording)");
    const list = await call(owner.token, "GET", url(teamId));
    const flag = (id: string) => list.body.schemas.find((s: { id: string }) => s.id === id)?.interruptedInstall;
    expect(flag(untouched.id)).toBe(true);
    expect(flag(edited.id)).toBe(false);

    const res = await call(owner.token, "POST", url(teamId, "/seed-defaults"), {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ completed: 1, authorDrafts: 1, created: 4, failed: 0 });
    expect((await prisma.codingSchema.findUniqueOrThrow({ where: { id: untouched.id } })).status).toBe("PUBLISHED");
    const editedAfter = await prisma.codingSchema.findUniqueOrThrow({ where: { id: edited.id } });
    expect(editedAfter).toMatchObject({ status: "DRAFT", label: "Compliance audit (our wording)" });
    expect(await prisma.codingSchema.count({ where: { teamId, slug: "compliance-audit" } })).toBe(1);
  });
});

// -----------------------------------------------------------------------------
describe("9. Review L-2: a bind never pins a version a concurrent publish archived", () => {
  it("a bind that starts while a publish's archive of v1 is uncommitted waits for it and is refused", async () => {
    const v1 = await publishedTemplate();
    const workflowId = await review(A.teamId, A.owner.userId);
    let bindSettled = false;
    let bindPromise: Promise<Res> | null = null;
    await prisma.$transaction(
      async (tx) => {
        // What publishLocked does to the previous version, held uncommitted.
        await tx.$executeRaw`UPDATE coding_schemas SET status = 'ARCHIVED', archived_at = now() WHERE id = ${v1.id}::uuid`;
        bindPromise = call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${A.teamId}`, { schemaId: v1.id }).then((r) => {
          bindSettled = true;
          return r;
        });
        await new Promise((r) => setTimeout(r, 1_500));
        // Before the fix the bind read v1 as PUBLISHED and committed here.
        expect(bindSettled).toBe(false);
      },
      { timeout: 20_000 },
    );
    const bind = await bindPromise!;
    expect(bind.status, JSON.stringify(bind.body)).toBe(409);
    expect(bind.body).toEqual({ denial: "SCHEMA_NOT_FOUND" });
    const wf = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({ where: { id: workflowId }, select: { codingSchemaId: true } });
    expect(wf.codingSchemaId).toBeNull();
  });

  it("publish of v2 racing a bind of v1 (many rounds): the bind lands before the archive or is refused", async () => {
    for (let round = 0; round < 12; round += 1) {
      const v1 = await publishedTemplate();
      const copy = await call(A.owner.token, "POST", url(A.teamId), { fromSchemaId: v1.id });
      expect(copy.status).toBe(201);
      const v2 = copy.body.schema as { id: string; updatedAt: string };
      const workflowId = await review(A.teamId, A.owner.userId);
      const [bind, pub] = await Promise.all([
        call(A.owner.token, "POST", `/v1/reviewer/work/${workflowId}/bind-schema?teamId=${A.teamId}`, { schemaId: v1.id }),
        publish(v2.id, v2.updatedAt),
      ]);
      expect(pub.status, JSON.stringify(pub.body)).toBe(200);
      expect([200, 409]).toContain(bind.status);
      const wf = await prisma.evidenceReviewWorkflow.findUniqueOrThrow({
        where: { id: workflowId },
        select: { codingSchemaId: true, codingSchemaVersion: true },
      });
      if (bind.status === 200) {
        // Bound while v1 was still published: the bind's commit precedes the
        // archive (the archive's UPDATE waited for the bind's share lock).
        expect(wf).toEqual({ codingSchemaId: v1.id, codingSchemaVersion: 1 });
        const bound = await prisma.adminAuditLog.findFirst({ where: { action: "reviewer.coding_schema.bound", resourceId: workflowId } });
        const archived = await prisma.codingSchema.findUniqueOrThrow({ where: { id: v1.id }, select: { archivedAt: true, status: true } });
        expect(archived.status).toBe("ARCHIVED");
        expect(bound).not.toBeNull();
      } else {
        expect(bind.body).toEqual({ denial: "SCHEMA_NOT_FOUND" });
        expect(wf.codingSchemaId).toBeNull();
      }
    }
  }, 120_000);
});
