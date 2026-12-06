/**
 * OA-26 / OA-27 — SECTION NAVIGATION: the links a parent page offers to its
 * own sub-pages and to closely related tools.
 *
 * WHAT WAS WRONG
 * `/operations` linked to none of its sub-pages. Workspace health, Upload
 * reliability, Automation rules and Operational analytics were reachable only
 * by typing their names into the command palette; Quotas and Batch analysis
 * were reachable only by typing their URL. "All Tools" is platform-admin only,
 * so for a tenant there was no list anywhere.
 *
 * THE RULE THIS FILE KEEPS
 * A link is offered only when the destination would LOAD for this actor AND
 * the registry would show it in navigation — the very `resolveRouteAccess`
 * answer the palette and the sidebar use. No link here widens a gate: role,
 * organization-only, enterprise-workspace and plan gates are the registry's,
 * read through the one resolver. Pure: no hooks, no fetches.
 *
 * TWO GROUPS, NOT ONE LONG ROW
 * `primary` are the section's own pages. `related` are neighbouring tools
 * that belong to other sections (messaging, budgets, quality, executive view,
 * service status); the renderer keeps them behind one disclosure so they are
 * discoverable without becoming seven more permanent tabs.
 */

import { ROUTE_REGISTRY, type RouteDefinition } from "./routeRegistry";
import { resolveRouteAccess, type RouteAccessInput } from "./routeAccessResolver";

export type SectionNavEntry = {
  /** Stable key for tests and `data-` attributes. */
  key: string;
  /** Registry route that GATES this link. */
  routeId: string;
  /** Destination. Defaults to the gating route's href. */
  href?: string;
  /**
   * Short label for the row. The scope is in the words where a bare noun
   * would read as global ("Your usage", not "Usage").
   */
  label: string;
  /** One line saying whose data the page shows. */
  description: string;
  /**
   * Offered only inside an ORGANIZATION workspace, even where the gating
   * route would load elsewhere. Used for a page whose audience is an
   * organization although its documentation gate is broader.
   */
  organizationOnly?: boolean;
};

export type SectionNavGroup = "primary" | "related";

export type ResolvedSectionNavItem = {
  key: string;
  routeId: string;
  href: string;
  label: string;
  description: string;
  group: SectionNavGroup;
};

/** Everything `resolveRouteAccess` needs except the route itself. */
export type SectionNavActor = Omit<RouteAccessInput, "route">;

const ROUTE_BY_ID: ReadonlyMap<string, RouteDefinition> = new Map(
  ROUTE_REGISTRY.map((route) => [route.id, route]),
);

/**
 * `/operations` — its own pages.
 *
 * Every one is workspace- or account-scoped; none is a platform view. The
 * descriptions say so, because the section name alone ("Operations") is the
 * same word the platform console uses.
 */
export const OPERATIONS_SECTION_PRIMARY: ReadonlyArray<SectionNavEntry> = [
  {
    key: "overview",
    routeId: "workspace.operations",
    label: "Overview",
    description: "Unresolved work in this workspace.",
  },
  {
    key: "health",
    routeId: "workspace.operations_health",
    label: "Workspace health",
    description: "Conditions recorded against this workspace. No platform runtime.",
  },
  {
    key: "reliability",
    routeId: "operations.reliability",
    label: "Upload reliability",
    description: "Stalled and abandoned uploads in this workspace.",
  },
  {
    key: "automation",
    routeId: "operations.automation",
    label: "Automation rules",
    description: "This workspace's automation rules and their runs.",
  },
  {
    key: "analytics",
    routeId: "operations.analytics",
    label: "Workspace analytics",
    description: "Operational analytics for this workspace.",
  },
  {
    key: "quotas",
    routeId: "dashboard.quotas",
    label: "Workspace usage & quotas",
    description: "This workspace's analysis usage and limits.",
  },
  {
    key: "batch-analysis",
    routeId: "dashboard.batch_analysis",
    label: "Your batch analysis",
    description: "Your own batch analysis jobs.",
  },
];

/**
 * `/operations` — related tools that live in other sections.
 *
 * `/trust-center/status` (OA-27): the page is the in-app SERVICE STATUS
 * article — the platform's dependency components and incidents as recorded
 * for the caller's workspace (`GET /v1/trust/status`, authorized on the
 * current workspace). Its one inbound link is the organization admin Trust
 * tab, so its audience is an organization's people. It is offered here inside
 * an organization workspace only, and is not made a palette or sidebar entry.
 */
export const OPERATIONS_SECTION_RELATED: ReadonlyArray<SectionNavEntry> = [
  {
    key: "communications",
    routeId: "workspace.communications",
    label: "Messaging operations",
    description: "This workspace's message deliveries.",
  },
  {
    key: "budget-center",
    routeId: "workspace.budget_center",
    label: "Budget Center",
    description: "This organization's budgets and spend.",
  },
  {
    key: "intelligence-quality",
    routeId: "workspace.intelligence_quality",
    label: "Intelligence Quality",
    description: "This organization's analysis quality signals.",
  },
  {
    key: "executive",
    routeId: "workspace.executive",
    label: "Executive Dashboard",
    description: "This organization's summary view.",
  },
  {
    key: "service-status",
    routeId: "workspace.trust_center",
    href: "/trust-center/status",
    label: "Service status",
    description: "Status of the services this organization depends on.",
    organizationOnly: true,
  },
];

function resolveGroup(
  entries: ReadonlyArray<SectionNavEntry>,
  group: SectionNavGroup,
  actor: SectionNavActor,
): ResolvedSectionNavItem[] {
  const out: ResolvedSectionNavItem[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const route = ROUTE_BY_ID.get(entry.routeId);
    // Fail closed: an id the registry does not know is not a link.
    if (!route) continue;
    const href = entry.href ?? route.href;
    // A parametric href is not a destination.
    if (/[:[]/.test(href)) continue;
    if (entry.organizationOnly && actor.activeSpaceType !== "ORGANIZATION") continue;
    const access = resolveRouteAccess({ ...actor, route });
    if (!access.canLoad || !access.canSeeNav) continue;
    // One capability, one link.
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({
      key: entry.key,
      routeId: entry.routeId,
      href,
      label: entry.label,
      description: entry.description,
      group,
    });
  }
  return out;
}

export type ResolvedSectionNav = {
  primary: ResolvedSectionNavItem[];
  related: ResolvedSectionNavItem[];
};

/** Resolve a section's links for one actor. */
export function resolveSectionNavigation(
  actor: SectionNavActor,
  primary: ReadonlyArray<SectionNavEntry>,
  related: ReadonlyArray<SectionNavEntry> = [],
): ResolvedSectionNav {
  const primaryItems = resolveGroup(primary, "primary", actor);
  const taken = new Set(primaryItems.map((item) => item.href));
  return {
    primary: primaryItems,
    related: resolveGroup(related, "related", actor).filter((item) => !taken.has(item.href)),
  };
}

/** The Operations section, resolved. */
export function resolveOperationsSectionNavigation(actor: SectionNavActor): ResolvedSectionNav {
  return resolveSectionNavigation(actor, OPERATIONS_SECTION_PRIMARY, OPERATIONS_SECTION_RELATED);
}

/**
 * Which item is the current page. The longest matching href wins, so
 * `/operations/health` marks Workspace health and not Overview.
 */
export function activeSectionNavKey(
  items: ReadonlyArray<ResolvedSectionNavItem>,
  pathname: string | null | undefined,
): string | null {
  if (!pathname) return null;
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  let best: ResolvedSectionNavItem | null = null;
  for (const item of items) {
    if (path === item.href || path.startsWith(`${item.href}/`)) {
      if (!best || item.href.length > best.href.length) best = item;
    }
  }
  return best ? best.key : null;
}
