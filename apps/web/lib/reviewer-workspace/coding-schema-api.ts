"use client";

/**
 * Coding templates (2026-12-01) — the web client for authoring coding
 * schemas (Review settings → Coding schemas). Every call is workspace
 * anchored by `teamId`; refusals arrive as `ApiError` (nested `error.code`):
 *
 *   POST  /v1/coding/schemas            { definition }      → 201 { schema }  (DRAFT v1)
 *   POST  /v1/coding/schemas            { fromSchemaId }    → 201 { schema }  (DRAFT v+1)
 *   PATCH /v1/coding/schemas/:id        { …, expectedUpdatedAt } → 200 { schema }
 *   POST  /v1/coding/schemas/:id/publish { expectedUpdatedAt } → 200
 *   POST  /v1/coding/schemas/:id/archive                    → 200 { boundOpenReviews }
 *
 * 400 CODING_SCHEMA_INVALID carries `details.issues` [{ path, code, message }].
 * 409 CODING_SCHEMA_DRAFT_CONFLICT carries `details.current.updatedAt`.
 */

import type { CodingSchemaDraftInput, CodingSchemaDraftIssue } from "@proovra/shared";

import { apiFetch } from "../api";

function withTeam(path: string, teamId: string): string {
  return `${path}?teamId=${encodeURIComponent(teamId)}`;
}

export type CodingDraftSummary = { id: string; slug: string; version: number; status: string; updatedAt: string };

export async function createCodingTemplate(
  teamId: string,
  definition: CodingSchemaDraftInput & { slug: string },
): Promise<CodingDraftSummary> {
  const res = await apiFetch(withTeam("/v1/coding/schemas", teamId), {
    method: "POST",
    body: JSON.stringify(definition),
  });
  return res.schema as CodingDraftSummary;
}

export async function createCodingTemplateVersion(teamId: string, fromSchemaId: string): Promise<CodingDraftSummary> {
  const res = await apiFetch(withTeam("/v1/coding/schemas", teamId), {
    method: "POST",
    body: JSON.stringify({ fromSchemaId }),
  });
  return res.schema as CodingDraftSummary;
}

export async function saveCodingDraft(
  teamId: string,
  schemaId: string,
  definition: Omit<CodingSchemaDraftInput, "slug">,
  expectedUpdatedAt: string,
): Promise<CodingDraftSummary> {
  const res = await apiFetch(withTeam(`/v1/coding/schemas/${encodeURIComponent(schemaId)}`, teamId), {
    method: "PATCH",
    body: JSON.stringify({ ...definition, expectedUpdatedAt }),
  });
  return res.schema as CodingDraftSummary;
}

export async function publishCodingTemplate(
  teamId: string,
  schemaId: string,
  expectedUpdatedAt: string,
): Promise<{ schemaId: string; publishedVersion: number; archivedPreviousSchemaId: string | null }> {
  return apiFetch(withTeam(`/v1/coding/schemas/${encodeURIComponent(schemaId)}/publish`, teamId), {
    method: "POST",
    body: JSON.stringify({ expectedUpdatedAt }),
  });
}

/** The field issues a 400 CODING_SCHEMA_INVALID carries (empty for any other error). */
export function codingIssuesFromError(err: unknown): CodingSchemaDraftIssue[] {
  const details = (err as { details?: unknown } | null)?.details as { issues?: unknown } | null | undefined;
  const issues = details && Array.isArray(details.issues) ? details.issues : [];
  return issues.filter(
    (i): i is CodingSchemaDraftIssue =>
      Boolean(i) && typeof (i as CodingSchemaDraftIssue).path === "string" && typeof (i as CodingSchemaDraftIssue).message === "string",
  );
}
