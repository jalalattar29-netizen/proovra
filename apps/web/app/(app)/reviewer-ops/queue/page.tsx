/**
 * INTENTIONAL COMPATIBILITY ROUTE (Phase 2B classification) — KEEP.
 * Not dead code: the deliberate 404-preventing fallback for the canonical
 * `review.queue_detail` registry href (`/reviewer-ops/queue`, pinned by
 * phase-38-12-enterprise-depth.test.ts). A direct hit resolves to the
 * operator reviewer console at `/review` instead of 404ing.
 *
 * PHASE 38.12 — `/reviewer-ops/queue` canonical queue-anchored entry.
 *
 * `review.queue_detail` is the per-review workspace surface (lifecycle,
 * SLA, escalation, action surface). The runtime page lives at the
 * dynamic `[reviewId]` path; this index acts as the queue-anchored
 * landing that operators reach via the canonical reviewer console.
 * It redirects to the canonical reviewer console at `/review` so a
 * direct URL hit always resolves to the operator-facing queue rather
 * than a 404.
 *
 * Closure 2026-11-29 (D-18) — the Inbox view a link names (`?view=` or the
 * older `?queue=`) survives the redirect, so an old link opens the same view.
 * Only known Inbox view names are carried; anything else opens the default.
 */
import { redirect } from "next/navigation";

import { inboxHref, isInboxView } from "../../../../lib/reviewer-workspace/inbox-views";

export default async function ReviewerOpsQueueIndex({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}): Promise<never> {
  const params = (await searchParams) ?? {};
  const raw = params.view ?? params.queue;
  const named = typeof raw === "string" ? raw.toUpperCase() : null;
  redirect(named && isInboxView(named) ? inboxHref(named) : "/review");
}
