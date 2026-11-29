/**
 * Closure 2026-11-29 (CTX-3) — a direct link to a review that lives in another
 * workspace the viewer belongs to.
 *
 * The server's `GET /v1/reviewer-ops/reviews/:id/location` names the workspace
 * that holds the review, and only to a caller who could open it there. This
 * helper turns that id into an offer ONLY when the workspace is one of the
 * viewer's own server-authorized context options (the same list the account
 * menu switcher shows). It never invents a choice: an id that is not among
 * them, or the workspace already active, gives no offer.
 */
import type { PlatformContextContextOptions } from "../platform-context/types";

export type ReviewLocationOffer = { workspaceId: string; name: string };

export function reviewLocationOffer(
  options: PlatformContextContextOptions | null | undefined,
  locatedWorkspaceId: string | null | undefined,
  activeWorkspaceId: string | null | undefined,
): ReviewLocationOffer | null {
  if (!options || !locatedWorkspaceId) return null;
  const id = locatedWorkspaceId.toLowerCase();
  if (activeWorkspaceId && activeWorkspaceId.toLowerCase() === id) return null;
  if (options.personalSpace?.workspaceId.toLowerCase() === id) {
    return { workspaceId: options.personalSpace.workspaceId, name: "your Personal Space" };
  }
  for (const w of options.sharedWorkspaces ?? []) {
    if (w.workspaceId.toLowerCase() === id) return { workspaceId: w.workspaceId, name: w.name };
  }
  for (const w of options.ownedWorkspaces ?? []) {
    if (w.workspaceId.toLowerCase() === id) return { workspaceId: w.workspaceId, name: w.name ?? "your workspace" };
  }
  for (const org of options.organizations ?? []) {
    for (const w of org.workspaces) {
      if (w.workspaceId.toLowerCase() === id) {
        return { workspaceId: w.workspaceId, name: w.workspaceName ?? org.organizationName ?? "the organization workspace" };
      }
    }
  }
  return null;
}
