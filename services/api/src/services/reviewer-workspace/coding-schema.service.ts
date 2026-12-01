/**
 * PROOVRA Phase 2A — Coding Schema service.
 *
 * Workspace-anchored coding template registry. Provides:
 *
 *   - createTemplate   — a new custom template: DRAFT version 1
 *   - createVersionFrom — a new DRAFT version copied from a published or
 *                        archived version (how a published template changes)
 *   - updateDraft      — edit a DRAFT (optimistic: expected updatedAt)
 *   - publishSchema    — DRAFT → PUBLISHED after validating the complete
 *                        definition; the previous published version of the
 *                        template is archived (one live version per template)
 *   - archiveSchema    — → ARCHIVED (never deleted, never unarchived;
 *                        workflows already bound keep their version)
 *   - createSchema     — low-level DRAFT insert (tests and older callers)
 *   - listSchemas / getSchema / bindSchemaToWorkflow / getWorkflowSchemaBinding
 *   - seedDefaultSchemas — install the 6 pre-built templates
 *
 * Hard rules:
 *   * Workspace anchoring: every read filters on teamId.
 *   * Versioning: each version is its own row sharing the template `slug`.
 *     A published version is immutable; changing it means a new DRAFT row
 *     with version + 1. A review binds a version row and keeps it.
 *   * Serialization (coding templates, 2026-12-01; no migration): every write
 *     to a template takes `pg_advisory_xact_lock` on (teamId, slug) inside ONE
 *     transaction and re-reads under it. That keeps at most one DRAFT and one
 *     PUBLISHED version per template, makes create + publish of a default
 *     atomic, and lets a concurrent second request see the first's result.
 *   * Bounded validation: the shared `validateCodingSchemaDraft` (the web
 *     editor runs the same check).
 *   * Coding records an assessment; it never approves, rejects or
 *     establishes authenticity.
 */

import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import {
  CODING_FIELD_TYPES,
  CODING_SCHEMA_CATEGORIES,
  normalizeCodingFieldOptions,
  validateCodingSchemaDraft,
  type CodingFieldDraftInput,
  type CodingFieldType,
  type CodingSchemaCategory,
  type CodingSchemaDraftInput,
  type CodingSchemaDraftIssue,
  type ReviewerDenialReason,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { lockReviewWorkflowRow, TERMINAL_WORKFLOW_STATES } from "./coding-value.service.js";
// Phase 4 — wire audit emission via the canonical tenant-audit facade.
// `.catch(() => {})` keeps emission best-effort so audit failure cannot
// roll back the primary schema mutation. Bounded metadata only — field
// definitions are intentionally NOT included (could leak sensitive
// template structure into the platform audit chain).
import { emitTenantAudit } from "../audit/tenant-audit.service.js";

// =============================================================================
// Public input/output types
// =============================================================================

export type CodingFieldDraft = {
  slug: string;
  label: string;
  fieldType: CodingFieldType;
  required: boolean;
  orderIndex: number;
  helpText?: string;
  options?: Record<string, unknown>;
};

export type CreateSchemaInput = {
  prisma?: PrismaClient;
  teamId: string;
  authorUserId: string;
  slug: string;
  label: string;
  category: CodingSchemaCategory;
  description?: string;
  fields: ReadonlyArray<CodingFieldDraft>;
};

/** Why a template write was refused, beyond the bounded denial. */
export type CodingSchemaErrorCode =
  | "CODING_SCHEMA_INVALID"
  | "CODING_SCHEMA_SLUG_TAKEN"
  | "CODING_SCHEMA_DRAFT_EXISTS"
  | "CODING_SCHEMA_NOT_DRAFT"
  | "CODING_SCHEMA_DRAFT_CONFLICT"
  | "CODING_SCHEMA_ALREADY_ARCHIVED";

export type CodingSchemaRefusal = {
  ok: false;
  denial: ReviewerDenialReason;
  code?: CodingSchemaErrorCode;
  issues?: CodingSchemaDraftIssue[];
  details?: Record<string, unknown>;
};

export type CreateSchemaResult =
  | { ok: true; schemaId: string; version: number }
  | CodingSchemaRefusal;

export type PublishSchemaResult =
  | { ok: true; schemaId: string; publishedVersion: number; archivedPreviousSchemaId: string | null }
  | CodingSchemaRefusal;

export type DraftSummary = { id: string; slug: string; version: number; status: string; updatedAt: string };

export type DraftWriteResult = { ok: true; schema: DraftSummary } | CodingSchemaRefusal;

/**
 * Issue codes a DRAFT may still carry when saved: a draft can be incomplete
 * (no fields yet, a choice field without its choices). Everything else is
 * refused on save; publishing refuses every issue.
 */
const DRAFT_INCOMPLETE_CODES: ReadonlySet<string> = new Set(["TOO_FEW_FIELDS", "OPTIONS_REQUIRED"]);

// =============================================================================
// Serialization
// =============================================================================

/**
 * Run `fn` under the template lock: one transaction holding
 * `pg_advisory_xact_lock` on (teamId, slug). A client without
 * `$transaction` (unit-test doubles) runs `fn` directly.
 */
async function underTemplateLock<T>(
  prisma: PrismaClient,
  teamId: string,
  slug: string,
  fn: (db: PrismaClient) => Promise<T>,
): Promise<T> {
  if (typeof (prisma as { $transaction?: unknown }).$transaction !== "function") return fn(prisma);
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`coding-schema:${teamId}:${slug}`}, 0))`;
      return fn(tx as unknown as PrismaClient);
    },
    { maxWait: 20_000, timeout: 30_000 },
  );
}

/** A strictly later revision stamp than `prev` (two edits in one millisecond still differ). */
function nextRevision(prev: Date): Date {
  return new Date(Math.max(Date.now(), prev.getTime() + 1));
}

function sameInstant(a: Date, expected: string): boolean {
  const t = Date.parse(expected);
  return Number.isFinite(t) && a.getTime() === t;
}

function summary(row: { id: string; slug: string; version: number; status: string | null; updatedAt: Date }): DraftSummary {
  return { id: row.id, slug: row.slug, version: row.version, status: row.status ?? "DRAFT", updatedAt: row.updatedAt.toISOString() };
}

function refuse(
  code: CodingSchemaErrorCode,
  extra: { issues?: CodingSchemaDraftIssue[]; details?: Record<string, unknown> } = {},
): CodingSchemaRefusal {
  const denial: ReviewerDenialReason =
    code === "CODING_SCHEMA_INVALID" ? "FIELD_VALIDATION_FAILED" : "SCHEMA_VERSION_MISMATCH";
  return { ok: false, denial, code, ...extra };
}

type StoredField = {
  slug: string;
  label: string;
  fieldType: string;
  required: boolean;
  helpText: string | null;
  options: unknown;
};

function asDraftInput(row: {
  label: string | null;
  name?: string | null;
  category: string | null;
  description: string | null;
  fields: ReadonlyArray<StoredField>;
}): CodingSchemaDraftInput {
  return {
    label: row.label ?? row.name ?? "",
    category: row.category ?? "",
    description: row.description,
    fields: row.fields.map((f) => ({
      slug: f.slug,
      label: f.label,
      fieldType: f.fieldType,
      required: f.required,
      helpText: f.helpText,
      options: f.options && typeof f.options === "object" ? (f.options as Record<string, unknown>) : null,
    })),
  };
}

/** Fields of a definition in the order given, with canonical options. */
function fieldRows(teamId: string, fields: ReadonlyArray<CodingFieldDraftInput>) {
  return fields.map((f, i) => {
    const options = normalizeCodingFieldOptions(f);
    return {
      teamId,
      slug: f.slug,
      label: f.label.trim(),
      fieldType: f.fieldType,
      required: Boolean(f.required),
      orderIndex: i,
      helpText: f.helpText && f.helpText.trim() ? f.helpText.trim() : null,
      options: (options ?? Prisma.JsonNull) as Prisma.InputJsonValue,
    };
  });
}

/**
 * Insert a DRAFT version (max(version) + 1 of the slug) with its fields. The
 * caller holds the template lock when there is one.
 */
async function insertDraftVersion(
  db: PrismaClient,
  input: Omit<CreateSchemaInput, "prisma">,
): Promise<{ id: string; version: number; updatedAt: Date }> {
  const latest = await db.codingSchema.findFirst({
    where: { teamId: input.teamId, slug: input.slug },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const version = (latest?.version ?? 0) + 1;
  const schema = await db.codingSchema.create({
    data: {
      teamId: input.teamId,
      // R7-reviewer-workspace: CodingSchema.name is the legacy required column; CodingSchema.label is the
      // R7-additive user-facing display name. Service inputs only carry `label` (the user types it once
      // and we treat name=label for new schemas; legacy rows keep their original name unchanged on read).
      name: input.label,
      slug: input.slug,
      label: input.label,
      category: input.category,
      version,
      status: "DRAFT",
      description: input.description ?? null,
      createdByUserId: input.authorUserId,
      fields: {
        create: input.fields.map((f) => ({
          // R7-reviewer-workspace: CodingField.teamId is workspace-anchored (required) — inherited from
          // the parent CodingSchema's teamId so nested-create matches the parent's workspace.
          teamId: input.teamId,
          slug: f.slug,
          label: f.label,
          fieldType: f.fieldType,
          required: f.required,
          orderIndex: f.orderIndex,
          helpText: f.helpText ?? null,
          // R7-reviewer-workspace: Json field; null is encoded via Prisma.JsonNull (Prisma's nullable Json sentinel).
          options: (f.options ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        })),
      },
    },
    select: { id: true, version: true, updatedAt: true },
  });
  return schema;
}

async function auditCreated(input: {
  actorUserId: string | null;
  teamId: string;
  schemaId: string;
  slug: string;
  category: string;
  version: number;
  fromSchemaId?: string;
}): Promise<void> {
  // Bounded metadata: IDs, slug, version and category enum. Field
  // definitions are intentionally NOT included.
  await emitTenantAudit({
    action: "reviewer.coding_schema.created",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType: "coding_schema",
    resourceId: input.schemaId,
    metadata: {
      schemaId: input.schemaId,
      slug: input.slug,
      category: input.category,
      version: input.version,
      ...(input.fromSchemaId ? { fromSchemaId: input.fromSchemaId } : {}),
    },
  }).catch(() => {});
}

async function auditPublished(input: {
  actorUserId: string | null;
  teamId: string;
  schemaId: string;
  slug: string;
  version: number;
  archivedPreviousSchemaId: string | null;
}): Promise<void> {
  await emitTenantAudit({
    action: "reviewer.coding_schema.published",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType: "coding_schema",
    resourceId: input.schemaId,
    metadata: {
      schemaId: input.schemaId,
      slug: input.slug,
      version: input.version,
      archivedPreviousSchemaId: input.archivedPreviousSchemaId,
    },
  }).catch(() => {});
}

// =============================================================================
// Public API — authoring
// =============================================================================

/**
 * Low-level: insert a DRAFT version of `slug` (version + 1 when the slug has
 * rows). Kept for tests and older callers; product authoring goes through
 * `createTemplate` / `createVersionFrom`.
 */
export async function createSchema(input: CreateSchemaInput): Promise<CreateSchemaResult> {
  const prisma = input.prisma ?? defaultPrisma;
  if (!isBoundedSlug(input.slug)) return deny("SCHEMA_NOT_FOUND");
  if (!(CODING_SCHEMA_CATEGORIES as ReadonlyArray<string>).includes(input.category)) {
    return deny("SCHEMA_NOT_FOUND");
  }
  if (!input.fields || input.fields.length === 0) {
    return deny("FIELD_VALIDATION_FAILED");
  }
  for (const f of input.fields) {
    const verr = validateFieldDraft(f);
    if (verr) return deny(verr);
  }
  if (new Set(input.fields.map((f) => f.slug)).size !== input.fields.length) {
    return deny("FIELD_VALIDATION_FAILED");
  }
  const { prisma: _p, ...rest } = input;
  void _p;
  const schema = await underTemplateLock(prisma, input.teamId, input.slug, (db) => insertDraftVersion(db, rest));
  await auditCreated({
    actorUserId: input.authorUserId,
    teamId: input.teamId,
    schemaId: schema.id,
    slug: input.slug,
    category: input.category,
    version: schema.version,
  });
  return { ok: true, schemaId: schema.id, version: schema.version };
}

function draftIssues(definition: CodingSchemaDraftInput, opts: { checkSlug: boolean }): CodingSchemaDraftIssue[] {
  return validateCodingSchemaDraft(definition, { checkSlug: opts.checkSlug }).filter(
    (i) => !DRAFT_INCOMPLETE_CODES.has(i.code),
  );
}

/** A new custom template: DRAFT version 1. The identifier must be new in the workspace. */
export async function createTemplate(input: {
  prisma?: PrismaClient;
  teamId: string;
  actorUserId: string;
  definition: CodingSchemaDraftInput & { slug: string };
}): Promise<DraftWriteResult> {
  const prisma = input.prisma ?? defaultPrisma;
  const def = input.definition;
  const issues = draftIssues(def, { checkSlug: true });
  if (issues.length > 0) return refuse("CODING_SCHEMA_INVALID", { issues });
  const res = await underTemplateLock(prisma, input.teamId, def.slug, async (db) => {
    const taken = await db.codingSchema.findFirst({
      where: { teamId: input.teamId, slug: def.slug },
      select: { id: true },
    });
    if (taken) return null;
    const label = def.label.trim();
    return db.codingSchema.create({
      data: {
        teamId: input.teamId,
        name: label,
        slug: def.slug,
        label,
        category: def.category,
        version: 1,
        status: "DRAFT",
        description: def.description?.trim() ? def.description.trim() : null,
        createdByUserId: input.actorUserId,
        fields: { create: fieldRows(input.teamId, def.fields) },
      },
      select: { id: true, slug: true, version: true, status: true, updatedAt: true, category: true },
    });
  });
  if (!res) return refuse("CODING_SCHEMA_SLUG_TAKEN", { details: { slug: def.slug } });
  await auditCreated({
    actorUserId: input.actorUserId,
    teamId: input.teamId,
    schemaId: res.id,
    slug: res.slug,
    category: res.category ?? def.category,
    version: res.version,
  });
  return { ok: true, schema: summary(res) };
}

/**
 * A new DRAFT version of a template, copied from one of its published or
 * archived versions. The source is untouched. One DRAFT per template at a
 * time: a second request is told which draft already exists.
 */
export async function createVersionFrom(input: {
  prisma?: PrismaClient;
  teamId: string;
  actorUserId: string;
  fromSchemaId: string;
}): Promise<DraftWriteResult> {
  const prisma = input.prisma ?? defaultPrisma;
  const source = await prisma.codingSchema.findFirst({
    where: { id: input.fromSchemaId, teamId: input.teamId },
    select: { slug: true },
  });
  if (!source) return deny("SCHEMA_NOT_FOUND");
  const res = await underTemplateLock(prisma, input.teamId, source.slug, async (db) => {
    const from = await db.codingSchema.findFirst({
      where: { id: input.fromSchemaId, teamId: input.teamId },
      include: { fields: { orderBy: { orderIndex: "asc" } } },
    });
    if (!from) return { kind: "missing" as const };
    const draft = await db.codingSchema.findFirst({
      where: { teamId: input.teamId, slug: from.slug, status: "DRAFT" },
      select: { id: true, version: true },
    });
    if (draft) return { kind: "draft" as const, draft };
    const created = await insertDraftVersion(db, {
      teamId: input.teamId,
      authorUserId: input.actorUserId,
      slug: from.slug,
      label: from.label ?? from.name,
      category: (from.category ?? "GENERAL_EVIDENCE") as CodingSchemaCategory,
      description: from.description ?? undefined,
      fields: from.fields.map((f) => ({
        slug: f.slug,
        label: f.label,
        fieldType: f.fieldType as CodingFieldType,
        required: f.required,
        orderIndex: f.orderIndex,
        helpText: f.helpText ?? undefined,
        options: f.options && typeof f.options === "object" ? (f.options as Record<string, unknown>) : undefined,
      })),
    });
    return { kind: "created" as const, created, from };
  });
  if (res.kind === "missing") return deny("SCHEMA_NOT_FOUND");
  if (res.kind === "draft") {
    return refuse("CODING_SCHEMA_DRAFT_EXISTS", {
      details: { draftSchemaId: res.draft.id, draftVersion: res.draft.version },
    });
  }
  await auditCreated({
    actorUserId: input.actorUserId,
    teamId: input.teamId,
    schemaId: res.created.id,
    slug: res.from.slug,
    category: res.from.category ?? "GENERAL_EVIDENCE",
    version: res.created.version,
    fromSchemaId: res.from.id,
  });
  return {
    ok: true,
    schema: summary({ id: res.created.id, slug: res.from.slug, version: res.created.version, status: "DRAFT", updatedAt: res.created.updatedAt }),
  };
}

/**
 * Edit a DRAFT: name, category, description, and its fields replaced as a
 * whole. `expectedUpdatedAt` is the revision the editor started from; a draft
 * changed since (another tab, another author, a publish) is a conflict and
 * nothing is written. The identifier (slug) never changes.
 */
export async function updateDraft(input: {
  prisma?: PrismaClient;
  teamId: string;
  actorUserId: string;
  schemaId: string;
  expectedUpdatedAt: string;
  definition: Omit<CodingSchemaDraftInput, "slug">;
}): Promise<DraftWriteResult> {
  const prisma = input.prisma ?? defaultPrisma;
  const def = input.definition;
  const found = await prisma.codingSchema.findFirst({
    where: { id: input.schemaId, teamId: input.teamId },
    select: { slug: true },
  });
  if (!found) return deny("SCHEMA_NOT_FOUND");
  const issues = draftIssues(def, { checkSlug: false });
  const res = await underTemplateLock(prisma, input.teamId, found.slug, async (db) => {
    const row = await db.codingSchema.findFirst({
      where: { id: input.schemaId, teamId: input.teamId },
      select: { id: true, slug: true, version: true, status: true, updatedAt: true },
    });
    if (!row) return { kind: "missing" as const };
    if (row.status !== "DRAFT") return { kind: "not_draft" as const, status: row.status };
    if (!sameInstant(row.updatedAt, input.expectedUpdatedAt)) return { kind: "conflict" as const, row };
    if (issues.length > 0) return { kind: "invalid" as const };
    const label = def.label.trim();
    await db.codingField.deleteMany({ where: { schemaId: row.id } });
    const updated = await db.codingSchema.update({
      where: { id: row.id },
      data: {
        name: label,
        label,
        category: def.category,
        description: def.description?.trim() ? def.description.trim() : null,
        updatedAt: nextRevision(row.updatedAt),
        fields: { create: fieldRows(input.teamId, def.fields) },
      },
      select: { id: true, slug: true, version: true, status: true, updatedAt: true },
    });
    return { kind: "updated" as const, row: updated };
  });
  if (res.kind === "missing") return deny("SCHEMA_NOT_FOUND");
  if (res.kind === "not_draft") return refuse("CODING_SCHEMA_NOT_DRAFT", { details: { status: res.status } });
  if (res.kind === "conflict") {
    return refuse("CODING_SCHEMA_DRAFT_CONFLICT", { details: { current: { updatedAt: res.row.updatedAt.toISOString() } } });
  }
  if (res.kind === "invalid") return refuse("CODING_SCHEMA_INVALID", { issues });
  await emitTenantAudit({
    action: "reviewer.coding_schema.draft_updated",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType: "coding_schema",
    resourceId: res.row.id,
    metadata: { schemaId: res.row.id, slug: res.row.slug, version: res.row.version },
  }).catch(() => {});
  return { ok: true, schema: summary(res.row) };
}

/**
 * Publish under the template lock (the caller holds it): the complete
 * definition must validate; the template's previous PUBLISHED version, if
 * any, is archived so one version per template is offered for new bindings.
 * Reviews bound to it keep it.
 */
async function publishLocked(
  db: PrismaClient,
  input: { teamId: string; schemaId: string; expectedUpdatedAt?: string },
): Promise<
  | { kind: "missing" }
  | { kind: "not_draft"; status: string | null }
  | { kind: "conflict"; updatedAt: Date }
  | { kind: "invalid"; issues: CodingSchemaDraftIssue[] }
  | { kind: "published"; id: string; slug: string; version: number; archivedPreviousSchemaId: string | null }
> {
  const row = await db.codingSchema.findFirst({
    where: { id: input.schemaId, teamId: input.teamId },
    include: { fields: { orderBy: { orderIndex: "asc" } } },
  });
  if (!row) return { kind: "missing" };
  if (row.status !== "DRAFT") return { kind: "not_draft", status: row.status };
  if (input.expectedUpdatedAt !== undefined && !sameInstant(row.updatedAt, input.expectedUpdatedAt)) {
    return { kind: "conflict", updatedAt: row.updatedAt };
  }
  const issues = validateCodingSchemaDraft(asDraftInput({ ...row, fields: row.fields ?? [] }));
  if (issues.length > 0) return { kind: "invalid", issues };
  const previous = await db.codingSchema.findFirst({
    where: { teamId: input.teamId, slug: row.slug, status: "PUBLISHED", NOT: { id: row.id } },
    select: { id: true },
  });
  const now = new Date();
  if (previous) {
    await db.codingSchema.update({
      where: { id: previous.id },
      data: { status: "ARCHIVED", archivedAt: now },
    });
  }
  await db.codingSchema.update({
    where: { id: row.id },
    data: { status: "PUBLISHED", publishedAt: now },
  });
  return { kind: "published", id: row.id, slug: row.slug, version: row.version, archivedPreviousSchemaId: previous?.id ?? null };
}

export async function publishSchema(input: {
  prisma?: PrismaClient;
  teamId: string;
  schemaId: string;
  /** The operator who published it (audited). */
  actorUserId?: string | null;
  /** The draft revision the publisher saw; a later change is a conflict. */
  expectedUpdatedAt?: string;
}): Promise<PublishSchemaResult> {
  const prisma = input.prisma ?? defaultPrisma;
  const found = await prisma.codingSchema.findFirst({
    where: { id: input.schemaId, teamId: input.teamId },
    select: { slug: true },
  });
  if (!found) return deny("SCHEMA_NOT_FOUND");
  const res = await underTemplateLock(prisma, input.teamId, found.slug, (db) =>
    publishLocked(db, { teamId: input.teamId, schemaId: input.schemaId, expectedUpdatedAt: input.expectedUpdatedAt }),
  );
  if (res.kind === "missing") return deny("SCHEMA_NOT_FOUND");
  if (res.kind === "not_draft") return refuse("CODING_SCHEMA_NOT_DRAFT", { details: { status: res.status } });
  if (res.kind === "conflict") {
    return refuse("CODING_SCHEMA_DRAFT_CONFLICT", { details: { current: { updatedAt: res.updatedAt.toISOString() } } });
  }
  if (res.kind === "invalid") return refuse("CODING_SCHEMA_INVALID", { issues: res.issues });
  await auditPublished({
    actorUserId: input.actorUserId ?? null,
    teamId: input.teamId,
    schemaId: res.id,
    slug: res.slug,
    version: res.version,
    archivedPreviousSchemaId: res.archivedPreviousSchemaId,
  });
  return { ok: true, schemaId: res.id, publishedVersion: res.version, archivedPreviousSchemaId: res.archivedPreviousSchemaId };
}

export async function archiveSchema(
  input: {
    prisma?: PrismaClient;
    teamId: string;
    schemaId: string;
    /** The operator who archived it. Optional for older callers. */
    actorUserId?: string | null;
  },
): Promise<{ ok: true; boundOpenReviews: number } | CodingSchemaRefusal> {
  const prisma = input.prisma ?? defaultPrisma;
  const found = await prisma.codingSchema.findFirst({
    where: { id: input.schemaId, teamId: input.teamId },
    select: { id: true, status: true, slug: true },
  });
  if (!found) return deny("SCHEMA_NOT_FOUND");
  const res = await underTemplateLock(prisma, input.teamId, found.slug, async (db) => {
    const schema = await db.codingSchema.findFirst({
      where: { id: input.schemaId, teamId: input.teamId },
      select: { id: true, status: true, slug: true },
    });
    if (!schema) return { kind: "missing" as const };
    // An archived version is final: re-archiving would rewrite its archivedAt.
    if (schema.status === "ARCHIVED") return { kind: "archived" as const };
    await db.codingSchema.update({
      where: { id: schema.id },
      data: { status: "ARCHIVED", archivedAt: new Date() },
    });
    return { kind: "done" as const, schema };
  });
  if (res.kind === "missing") return deny("SCHEMA_NOT_FOUND");
  if (res.kind === "archived") return refuse("CODING_SCHEMA_ALREADY_ARCHIVED");
  // Open reviews bound to it keep it (and can still be coded); new
  // bindings are refused. Reported so the author knows who still uses it.
  const boundOpenReviews =
    typeof (prisma.evidenceReviewWorkflow as { count?: unknown } | undefined)?.count === "function"
      ? await prisma.evidenceReviewWorkflow.count({
          where: {
            teamId: input.teamId,
            codingSchemaId: res.schema.id,
            status: { notIn: [...TERMINAL_WORKFLOW_STATES] as never },
          },
        })
      : 0;
  // Phase 4 — best-effort audit emission. Bounded metadata: IDs and
  // slug. The actor is attributed when the route supplies one.
  await emitTenantAudit({
    action: "reviewer.coding_schema.archived",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.actorUserId ?? null,
    workspaceId: input.teamId,
    resourceType: "coding_schema",
    resourceId: res.schema.id,
    metadata: {
      schemaId: res.schema.id,
      slug: res.schema.slug,
      previousStatus: res.schema.status,
      boundOpenReviews,
    },
  }).catch(() => {});
  return { ok: true, boundOpenReviews };
}

export async function listSchemas(
  input: { prisma?: PrismaClient; teamId: string; status?: string | null; category?: CodingSchemaCategory | null },
) {
  const prisma = input.prisma ?? defaultPrisma;
  const rows = await prisma.codingSchema.findMany({
    where: {
      teamId: input.teamId,
      ...(input.status ? { status: input.status } : {}),
      ...(input.category ? { category: input.category } : {}),
    },
    orderBy: [{ category: "asc" }, { slug: "asc" }, { version: "desc" }],
    select: {
      id: true,
      slug: true,
      label: true,
      category: true,
      version: true,
      status: true,
      description: true,
      publishedAt: true,
      archivedAt: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { fields: true } },
    },
    take: 500,
  });
  // Review L-1 — which drafts "Install" / "Complete install" may publish:
  // only one an interrupted install left behind, never an author's draft.
  const interrupted = await interruptedInstallDraftIds(prisma, input.teamId, rows);
  return rows.map((r) => ({ ...r, interruptedInstall: interrupted.has(r.id) }));
}

export async function getSchema(
  input: { prisma?: PrismaClient; teamId: string; schemaId: string },
) {
  const prisma = input.prisma ?? defaultPrisma;
  return prisma.codingSchema.findFirst({
    where: { id: input.schemaId, teamId: input.teamId },
    include: {
      fields: { orderBy: { orderIndex: "asc" } },
    },
  });
}

export async function bindSchemaToWorkflow(input: {
  prisma?: PrismaClient;
  teamId: string;
  workflowId: string;
  schemaId: string;
  /** The operator who bound it. Optional for older callers. */
  actorUserId?: string | null;
}): Promise<{ ok: true } | { ok: false; denial: ReviewerDenialReason }> {
  const prisma = input.prisma ?? defaultPrisma;
  const schema = await prisma.codingSchema.findFirst({
    where: { id: input.schemaId, teamId: input.teamId, status: "PUBLISHED" },
    select: { id: true, version: true, slug: true },
  });
  if (!schema) return deny("SCHEMA_NOT_FOUND");
  /*
   * Review remediation C (2026-11-27) — the rebind takes the SAME workflow row
   * lock as a coding write/clear and the final decision (see
   * `lockReviewWorkflowRow`), so a write that checked the old binding cannot
   * commit after the rebind, and a snapshot never straddles one.
   */
  const rebind = async (tx: PrismaClient) => {
    if (!(await lockReviewWorkflowRow(tx, { workflowId: input.workflowId, teamId: input.teamId }))) {
      return null;
    }
    const wf = await tx.evidenceReviewWorkflow.findFirst({
      where: { id: input.workflowId, teamId: input.teamId },
      select: { id: true, codingSchemaId: true, status: true },
    });
    if (!wf) return null;
    // Closure 2026-11-29 (RP-10) — a FINISHED review's coding schema is part
    // of its record: binding is refused on CLOSED / APPROVED_INTERNAL /
    // REJECTED_INSUFFICIENT (the coding write rule). To code under another
    // schema, reopen the review (a new, audited round) first. Decided under the
    // workflow row lock, so a bind racing a final decision either commits
    // before it (and the decision snapshots the new binding) or sees the
    // terminal status and is refused.
    if (TERMINAL_WORKFLOW_STATES.has(String(wf.status))) return "closed" as const;
    // Review L-2 — the version read above was PUBLISHED, but a publish of a
    // newer version (which archives it) or an archive may have committed
    // since. Re-read it under a share lock: a writer still in flight blocks
    // us until it commits, and an archived version is refused. Lock order is
    // workflow row → schema row; publish/archive never take a workflow lock.
    if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
      const live = await tx.$queryRaw<Array<{ status: string | null }>>`
        SELECT status FROM coding_schemas
        WHERE id = ${schema.id}::uuid AND team_id = ${input.teamId}::uuid
        FOR SHARE`;
      if (live[0]?.status !== "PUBLISHED") return "not_published" as const;
    }
    await tx.evidenceReviewWorkflow.update({
      where: { id: wf.id },
      data: { codingSchemaId: schema.id, codingSchemaVersion: schema.version },
    });
    return wf;
  };
  const workflow =
    typeof (prisma as { $transaction?: unknown }).$transaction === "function"
      ? await prisma.$transaction((tx) => rebind(tx as unknown as PrismaClient))
      : await rebind(prisma);
  if (!workflow) return deny("WORKFLOW_NOT_FOUND");
  if (workflow === "closed") return deny("WORKFLOW_CLOSED");
  // Archived (or otherwise no longer published) since the first read: the
  // same answer as a bind of an archived version.
  if (workflow === "not_published") return deny("SCHEMA_NOT_FOUND");
  // Binding decides which coded fields a review collects, so it is a
  // material change to the review record and is audited like the schema
  // lifecycle above. Bounded metadata: IDs, slug and version only.
  await emitTenantAudit({
    action: "reviewer.coding_schema.bound",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.actorUserId ?? null,
    workspaceId: input.teamId,
    resourceType: "evidence_review_workflow",
    resourceId: workflow.id,
    metadata: {
      workflowId: workflow.id,
      schemaId: schema.id,
      slug: schema.slug,
      version: schema.version,
      previousSchemaId: workflow.codingSchemaId ?? null,
    },
  }).catch(() => {});
  return { ok: true };
}

/**
 * The coding schema a review workflow is bound to — the authoritative
 * reread after a bind. Returns null when the workflow does not exist in
 * this workspace, and `schema: null` when nothing is bound.
 */
export async function getWorkflowSchemaBinding(input: {
  prisma?: PrismaClient;
  teamId: string;
  workflowId: string;
}): Promise<{
  workflowId: string;
  schema: { id: string; label: string | null; version: number; status: string | null } | null;
} | null> {
  const prisma = input.prisma ?? defaultPrisma;
  const workflow = await prisma.evidenceReviewWorkflow.findFirst({
    where: { id: input.workflowId, teamId: input.teamId },
    select: { id: true, codingSchemaId: true, codingSchemaVersion: true },
  });
  if (!workflow) return null;
  if (!workflow.codingSchemaId) return { workflowId: workflow.id, schema: null };
  const schema = await prisma.codingSchema.findFirst({
    where: { id: workflow.codingSchemaId, teamId: input.teamId },
    select: { id: true, label: true, version: true, status: true },
  });
  return {
    workflowId: workflow.id,
    schema: schema
      ? {
          id: schema.id,
          label: schema.label,
          version: workflow.codingSchemaVersion ?? schema.version,
          status: schema.status,
        }
      : null,
  };
}

// =============================================================================
// Seed defaults — 6 pre-built schemas
// =============================================================================

import { DEFAULT_SCHEMAS, type DefaultSchemaSpec } from "./coding-schema-defaults.js";

/** Key-sorted JSON, so two equal option objects compare equal whatever their key order. */
function stableJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

type DraftShape = {
  version: number;
  label: string | null;
  category: string | null;
  fields: ReadonlyArray<{
    slug: string;
    label: string;
    fieldType: string;
    required: boolean;
    orderIndex: number;
    options: unknown;
  }>;
};

/**
 * Review L-1 (2026-12-01) — is this DRAFT the one an install left behind
 * (an install interrupted between create and publish, before the two were
 * made one transaction)? No schema column records who created a row, so the
 * discriminator is structural, and every condition must hold:
 *
 *   - the slug is a default template's;
 *   - the draft is version 1 and the ONLY row of that slug. An author's
 *     draft of a default is always "New version" of a published or archived
 *     version (version ≥ 2 with a sibling); custom templates cannot use a
 *     default slug;
 *   - its definition is still exactly the catalog's (label, category, and
 *     each field's identifier, label, type, required flag, order and
 *     options; help text is excluded because seeded legacy help text is
 *     corrected at read time). An install draft somebody has since edited is
 *     the author's work and is left to them.
 *
 * Anything else is an author's draft: install never publishes it; the author
 * publishes it from the editor. A false "no" only means the author publishes
 * an untouched install draft themselves; a false "yes" is impossible without
 * the draft matching the catalog exactly.
 */
export function isInterruptedDefaultInstall(
  draft: DraftShape,
  siblingCount: number,
  spec: DefaultSchemaSpec | undefined,
): boolean {
  if (!spec) return false;
  if (draft.version !== 1 || siblingCount !== 1) return false;
  if ((draft.label ?? "") !== spec.label || (draft.category ?? "") !== spec.category) return false;
  const stored = [...draft.fields].sort((a, b) => a.orderIndex - b.orderIndex);
  const wanted = [...spec.fields].sort((a, b) => a.orderIndex - b.orderIndex);
  if (stored.length !== wanted.length) return false;
  return stored.every((f, i) => {
    const w = wanted[i]!;
    return (
      f.slug === w.slug &&
      f.label === w.label &&
      f.fieldType === w.fieldType &&
      f.required === w.required &&
      f.orderIndex === w.orderIndex &&
      stableJson(f.options) === stableJson(w.options ?? null)
    );
  });
}

function defaultSpecOf(slug: string): DefaultSchemaSpec | undefined {
  return DEFAULT_SCHEMAS.find((s) => s.slug === slug);
}

/**
 * The ids of the DRAFT rows among `rows` that an interrupted install left
 * behind (see `isInterruptedDefaultInstall`). One read, only when a
 * candidate exists (a version-1 DRAFT of a default slug); siblings are
 * counted from the stored rows, not from `rows` (which may be filtered).
 */
export async function interruptedInstallDraftIds(
  prisma: PrismaClient,
  teamId: string,
  rows: ReadonlyArray<{ id: string; slug: string; status: string | null; version: number }>,
): Promise<Set<string>> {
  const candidates = rows.filter((r) => r.status === "DRAFT" && r.version === 1 && defaultSpecOf(r.slug));
  const out = new Set<string>();
  if (candidates.length === 0) return out;
  const all = await prisma.codingSchema.findMany({
    where: { teamId, slug: { in: [...new Set(candidates.map((c) => c.slug))] } },
    include: { fields: true },
  });
  const perSlug = new Map<string, number>();
  for (const r of all) perSlug.set(r.slug, (perSlug.get(r.slug) ?? 0) + 1);
  const ids = new Set(candidates.map((c) => c.id));
  for (const d of all) {
    if (!ids.has(d.id)) continue;
    if (isInterruptedDefaultInstall(d, perSlug.get(d.slug) ?? 0, defaultSpecOf(d.slug))) out.add(d.id);
  }
  return out;
}

/**
 * Phase O — Sentry NODE-1P repair, coding templates 2026-12-01 serialization.
 *
 * Per default template, ONE transaction under the template lock
 * (pg_advisory_xact_lock on teamId + slug) re-reads the template's versions
 * and then:
 *
 *   - a PUBLISHED version exists → no-op (counted in `updated`; the legacy
 *     `existing` alias carries the same value for the web client). A request
 *     that waited for a concurrent install sees its result here and says
 *     so truthfully: nothing was installed by THIS request;
 *   - a DRAFT exists and nothing is published:
 *       - the draft an interrupted install left behind (before create and
 *         publish became one transaction; `isInterruptedDefaultInstall`) →
 *         published (`completed`) when it validates, otherwise left for the
 *         editor (`incomplete`);
 *       - any other draft is an author's (review L-1) → left untouched and
 *         nothing installed beside it (`authorDrafts`);
 *   - no row → create + publish v1 in the same transaction (`created`);
 *   - only ARCHIVED rows → a NEW published version v+1 (`restored`) when asked
 *     for by slug ("Install again") or when nothing in the workspace is
 *     published; otherwise a no-op (T-134). Archived rows are never touched.
 *
 * A per-spec try/catch keeps a single bad row from breaking the whole seed
 * pass; failed rows are counted in `failed`. Idempotent under concurrency.
 */
export async function seedDefaultSchemas(input: {
  prisma?: PrismaClient;
  teamId: string;
  authorUserId: string;
  /**
   * Closure follow-up (2026-11-30): install only these default templates
   * ("Install again" on one archived default). Omitted: every default.
   */
  slugs?: ReadonlyArray<string>;
}): Promise<{
  created: number;
  /** Defaults installed again as a NEW published version (the archived versions are kept). */
  restored: number;
  /** Unfinished DRAFT defaults published. */
  completed: number;
  /** Unfinished DRAFT defaults that do not validate: left for the editor. */
  incomplete: number;
  /**
   * Review L-1 — defaults with an author's DRAFT and nothing published: left
   * to the author, who publishes it from the editor. Nothing was installed.
   */
  authorDrafts: number;
  updated: number;
  // Legacy alias retained for the web client. Same value as `updated`.
  existing: number;
  failed: number;
}> {
  const prisma = input.prisma ?? defaultPrisma;
  let created = 0;
  let restored = 0;
  let completed = 0;
  let incomplete = 0;
  let authorDrafts = 0;
  let updated = 0;
  let failed = 0;
  const explicit = input.slugs !== undefined;
  const wanted = explicit ? new Set(input.slugs) : null;
  const publishedInWorkspace = await prisma.codingSchema.count({
    where: { teamId: input.teamId, status: "PUBLISHED" },
  });
  for (const spec of DEFAULT_SCHEMAS) {
    try {
      if (wanted && !wanted.has(spec.slug)) continue;
      const outcome = await underTemplateLock(prisma, input.teamId, spec.slug, async (db) => {
        // The natural key (teamId, slug), re-read under the lock.
        const rows = await db.codingSchema.findMany({
          where: { teamId: input.teamId, slug: spec.slug },
          include: { fields: true },
          orderBy: { version: "desc" },
        });
        if (rows.some((r) => r.status === "PUBLISHED")) return { kind: "existing" as const };
        const draft = rows.find((r) => r.status === "DRAFT");
        if (draft) {
          // Review L-1 — only a draft an interrupted install left behind is
          // completed here. An author's draft (a "New version" of this
          // default, or an install draft since edited) is theirs: install
          // never publishes it, and creates nothing beside it.
          if (!isInterruptedDefaultInstall({ ...draft, fields: draft.fields ?? [] }, rows.length, spec)) {
            return { kind: "author_draft" as const };
          }
          const pub = await publishLocked(db, { teamId: input.teamId, schemaId: draft.id });
          return pub.kind === "published"
            ? { kind: "completed" as const, schemaId: draft.id, version: draft.version }
            : { kind: "incomplete" as const };
        }
        const installAgain = rows.length > 0 && (explicit || publishedInWorkspace === 0);
        if (rows.length > 0 && !installAgain) return { kind: "existing" as const };
        // insertDraftVersion writes version + 1 when the slug already has rows.
        const schema = await insertDraftVersion(db, {
          teamId: input.teamId,
          authorUserId: input.authorUserId,
          slug: spec.slug,
          label: spec.label,
          category: spec.category,
          description: spec.description,
          fields: spec.fields,
        });
        const pub = await publishLocked(db, { teamId: input.teamId, schemaId: schema.id });
        // A catalog definition that does not validate is a catalog bug:
        // throwing rolls the insert back, and the spec counts as failed.
        if (pub.kind !== "published") throw new Error(`default template ${spec.slug} did not publish (${pub.kind})`);
        return { kind: installAgain ? ("restored" as const) : ("created" as const), schemaId: schema.id, version: schema.version };
      });
      if (outcome.kind === "existing") {
        // No-op: counted as `updated` (legacy `existing`) so totals stay honest.
        updated += 1;
        continue;
      }
      if (outcome.kind === "incomplete") {
        incomplete += 1;
        continue;
      }
      if (outcome.kind === "author_draft") {
        authorDrafts += 1;
        continue;
      }
      if (outcome.kind === "created") {
        created += 1;
        await auditCreated({
          actorUserId: input.authorUserId,
          teamId: input.teamId,
          schemaId: outcome.schemaId,
          slug: spec.slug,
          category: spec.category,
          version: outcome.version,
        });
      } else if (outcome.kind === "restored") {
        restored += 1;
        await auditCreated({
          actorUserId: input.authorUserId,
          teamId: input.teamId,
          schemaId: outcome.schemaId,
          slug: spec.slug,
          category: spec.category,
          version: outcome.version,
        });
      } else {
        completed += 1;
      }
      await auditPublished({
        actorUserId: input.authorUserId,
        teamId: input.teamId,
        schemaId: outcome.schemaId,
        slug: spec.slug,
        version: outcome.version,
        archivedPreviousSchemaId: null,
      });
    } catch {
      // A single bad row never poisons the rest of the pass; safe to retry.
      failed += 1;
    }
  }
  return { created, restored, completed, incomplete, authorDrafts, updated, existing: updated, failed };
}

// =============================================================================
// Helpers
// =============================================================================

function deny<T extends ReviewerDenialReason>(
  reason: T,
): { ok: false; denial: T } {
  return { ok: false, denial: reason };
}

function isBoundedSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-_]{0,78}[a-z0-9]$/.test(slug);
}

function validateFieldDraft(f: CodingFieldDraft): ReviewerDenialReason | null {
  if (!isBoundedSlug(f.slug)) return "FIELD_VALIDATION_FAILED";
  if (!f.label || f.label.length === 0 || f.label.length > 180) {
    return "FIELD_VALIDATION_FAILED";
  }
  if (!(CODING_FIELD_TYPES as ReadonlyArray<string>).includes(f.fieldType)) {
    return "FIELD_VALIDATION_FAILED";
  }
  if (!Number.isInteger(f.orderIndex) || f.orderIndex < 0) {
    return "FIELD_VALIDATION_FAILED";
  }
  // Type-specific option-blob sanity.
  if (f.fieldType === "SINGLE_SELECT" || f.fieldType === "MULTI_SELECT") {
    const opts = (f.options ?? {}) as { options?: unknown };
    if (!Array.isArray(opts.options) || opts.options.length === 0) {
      return "FIELD_VALIDATION_FAILED";
    }
  }
  return null;
}
