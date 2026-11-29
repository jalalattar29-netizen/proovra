/**
 * Phase 25.5 — Reviewer-ops saved queue views.
 *
 * Reuses the Phase 24 `SavedSearchView` table via the new `scope`
 * discriminator column. No parallel table is created.
 *
 * Hard rules:
 *   - `scope` is always `"REVIEWER_OPS"` on read + write — the service
 *     never touches `"SEARCH"` rows.
 *   - The route layer validates `queryJson` against
 *     `ReviewerOpsSavedViewFilterSchema` before storage; the service
 *     re-validates on read in case rows predate the schema.
 *   - Visibility honours the Phase 24 PRIVATE / TEAM model.
 *   - Anti-cross-team: every query filters on `teamId`.
 */

import type { PrismaClient, SavedSearchView } from "@prisma/client";
import * as prismaPkg from "@prisma/client";
import {
  REVIEWER_OPS_SAVED_VIEW_SCOPE,
  ReviewerOpsSavedViewFilterSchema,
  type ReviewerOpsSavedViewFilter,
  type SavedViewVisibility,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { bump } from "../ops/metrics.service.js";
import { safeEmitSecurityEvent } from "../security/security-event.service.js";
import { emitTenantAudit } from "../audit/tenant-audit.service.js";

/**
 * D52 (2026-09-17) — a saved queue view is recorded in the tenant audit
 * trail, not only as an operational security event. Before this, creating or
 * deleting one (a TEAM view changes every reviewer's queue toolbar) left no
 * adminAuditLog row at all. Awaited so the row exists when the route answers;
 * a failed audit write is swallowed so it cannot fail the saved change. The
 * view's name, description and filter are never copied into the row.
 */
async function auditSavedQueueView(
  input: {
    action: string;
    teamId: string;
    actorUserId: string;
    savedViewId: string;
    previousState?: string | null;
    resultingState?: string | null;
  },
  client: PrismaClient,
): Promise<void> {
  await emitTenantAudit(
    {
      action: input.action,
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      workspaceId: input.teamId,
      resourceType: "reviewer_ops_saved_view",
      resourceId: input.savedViewId,
      previousState: input.previousState ?? null,
      resultingState: input.resultingState ?? null,
      metadata: { savedViewId: input.savedViewId },
    },
    client,
  ).catch(() => {});
}

// -----------------------------------------------------------------------------
// Projection
// -----------------------------------------------------------------------------

export type ReviewerOpsSavedViewProjection = {
  id: string;
  name: string;
  description: string | null;
  visibility: SavedViewVisibility;
  pinned: boolean;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAtUtc: string | null;
  filter: ReviewerOpsSavedViewFilter;
};

function projectView(row: SavedSearchView): ReviewerOpsSavedViewProjection {
  // The route layer validates queryJson before insert; here we
  // re-validate defensively. Invalid rows (legacy / hand-edited) get
  // a minimal shape with just the teamId so the UI can show them but
  // not blow up.
  const parsed = ReviewerOpsSavedViewFilterSchema.safeParse(row.queryJson);
  const filter: ReviewerOpsSavedViewFilter = parsed.success
    ? parsed.data
    : { teamId: row.teamId };
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    visibility: row.visibility as SavedViewVisibility,
    pinned: row.pinned,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastUsedAtUtc: row.lastUsedAtUtc?.toISOString() ?? null,
    filter,
  };
}

// -----------------------------------------------------------------------------
// List
// -----------------------------------------------------------------------------

export async function listReviewerOpsSavedViews(
  input: { teamId: string; userId: string; limit?: number },
  client: PrismaClient = defaultPrisma,
): Promise<ReadonlyArray<ReviewerOpsSavedViewProjection>> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const rows = await client.savedSearchView.findMany({
    where: {
      teamId: input.teamId,
      scope: REVIEWER_OPS_SAVED_VIEW_SCOPE,
      OR: [
        { createdByUserId: input.userId },
        { visibility: "TEAM" },
      ],
    },
    orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
    take: limit,
  });
  return rows.map(projectView);
}

// -----------------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------------

export type CreateReviewerOpsSavedViewInput = {
  teamId: string;
  actorUserId: string;
  name: string;
  description?: string | null;
  visibility: SavedViewVisibility;
  pinned?: boolean;
  filter: ReviewerOpsSavedViewFilter;
};

export async function createReviewerOpsSavedView(
  input: CreateReviewerOpsSavedViewInput,
  client: PrismaClient = defaultPrisma,
): Promise<ReviewerOpsSavedViewProjection | null> {
  // Anti-cross-team: filter.teamId must match input.teamId.
  if (input.filter.teamId !== input.teamId) return null;
  // Team experience 2026-11-29 — ONLY the unique (team, creator, name)
  // violation of the INSERT is a duplicate (null → the route answers 409).
  // Every other failure of the insert propagates (the route answers 500)
  // instead of reading as "already exists".
  //
  // Audit contract (D52, unchanged): the tenant-audit row is best effort.
  // It is written after the view exists and a failed audit write is
  // swallowed in auditSavedQueueView, so it never fails or rolls back the
  // saved change. The audit is therefore NOT atomic with the view; the
  // closure suite (team-closure-2026-11-29) asserts both halves.
  let row: Awaited<ReturnType<typeof client.savedSearchView.create>>;
  try {
    row = await client.savedSearchView.create({
      data: {
        teamId: input.teamId,
        createdByUserId: input.actorUserId,
        name: input.name.slice(0, 120),
        description: input.description?.slice(0, 400) ?? null,
        visibility: input.visibility,
        pinned: input.pinned ?? false,
        scope: REVIEWER_OPS_SAVED_VIEW_SCOPE,
        queryJson: input.filter as unknown as prismaPkg.Prisma.InputJsonValue,
      },
    });
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2002") return null;
    throw err;
  }
  {
    bump("reviewer_saved_view_created_total");
    safeEmitSecurityEvent({
      teamId: input.teamId,
      eventType: "reviewer_saved_view_created",
      severity: "INFO",
      details: {
        savedViewId: row.id,
        actorUserId: input.actorUserId,
        visibility: input.visibility,
      },
    });
    await auditSavedQueueView(
      {
        action: "reviewer.saved_view.create",
        teamId: input.teamId,
        actorUserId: input.actorUserId,
        savedViewId: row.id,
        resultingState: input.visibility,
      },
      client,
    );
    return projectView(row);
  }
}

// -----------------------------------------------------------------------------
// Delete
// -----------------------------------------------------------------------------

export async function deleteReviewerOpsSavedView(
  input: {
    teamId: string;
    actorUserId: string;
    id: string;
    /**
     * K4 (2026-09-16) — true when the caller administers the workspace
     * (OWNER / ADMIN). A shared view belongs to the workspace, so only its
     * creator or an administrator may remove it; before this, ANY member —
     * a VIEWER included — could delete a colleague's shared view.
     */
    canManageShared?: boolean;
  },
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  const row = await client.savedSearchView.findFirst({
    where: {
      id: input.id,
      teamId: input.teamId,
      scope: REVIEWER_OPS_SAVED_VIEW_SCOPE,
    },
  });
  if (!row) return false;
  // PRIVATE views are deletable only by the creator; shared views by the
  // creator or a workspace administrator. Anything else reads as not-found.
  if (
    (row.visibility === "PRIVATE" || input.canManageShared !== true) &&
    row.createdByUserId !== input.actorUserId
  ) {
    return false;
  }
  await client.savedSearchView.delete({ where: { id: row.id } });
  bump("reviewer_saved_view_deleted_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "reviewer_saved_view_deleted",
    severity: "INFO",
    details: {
      savedViewId: row.id,
      actorUserId: input.actorUserId,
    },
  });
  await auditSavedQueueView(
    {
      action: "reviewer.saved_view.delete",
      teamId: input.teamId,
      actorUserId: input.actorUserId,
      savedViewId: row.id,
      previousState: row.visibility,
    },
    client,
  );
  return true;
}
