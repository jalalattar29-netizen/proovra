"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
/*
 * Only the three glyphs this component draws ITSELF remain. The per-route
 * icons moved to lib/navigation/routeIcons.ts so the command palette could
 * read the same map; the imports they needed stayed behind here and broke
 * `next build`, which fails on an unused binding where `tsc` does not.
 */
import { ArrowUpRight, CircleHelp, LayoutGrid } from "lucide-react";
import { fillCopy } from "@proovra/shared/i18n";

import { useT, type TranslationKey } from "../../app/providers";

import {
  useGlobalRuntimeState,
  type GlobalRuntimeSeverity,
} from "../../lib/useGlobalRuntimeState";
import { hasNoContextYet, usePlatformContext } from "../../lib/platform-context";
import { ROUTE_REGISTRY, type RouteDefinition } from "../../lib/navigation/routeRegistry";
import { routeIconFor } from "../../lib/navigation/routeIcons";
import {
  resolveRouteAccess,
  type RouteAccessResult,
} from "../../lib/navigation/routeAccessResolver";
import {
  resolveNavigationExposure,
  type NavigationExposureItem,
} from "../../lib/navigation/navigationExposureResolver";
import { resolveWorkspaceExperience } from "../../lib/workspace-experience";
// R2 — canonical navigation pipeline. The disclosure resolver folds
// in R1.5B's experience-mode demotion AND adds the bounded primary
// constraint. The grouping resolver is the formal extraction of the
// previously-inline buildSidebarGroups helper.
import { resolveNavigationDisclosure } from "../../lib/navigation/navigationDisclosureResolver";
import { resolveNavigationGroups } from "../../lib/navigation/navigationGroupingResolver";
import { DEGRADATION_CHIP_LABELS } from "../../lib/navigation/canonicalNavigationGroups";
// R5 — disclosure-tier metadata. Pure presentation hint surfaced as
// data attributes; R10 visual work consumes them. Does not change
// what is rendered.
import { getRouteDisclosureTier } from "../../lib/navigation/disclosureModel";
import {
  emit as emitStateEvent,
} from "../../lib/platform-context/state-observability";
// Compact storage widget — its own file so this module never imports
// apiFetch (pinned by the Phase 38.9 no-apiFetch source contract).
import { SidebarStorageWidget } from "./SidebarStorageWidget";

/**
 * PHASE 38.9 — Canonical sidebar.
 *
 * Sole source of truth: ROUTE_REGISTRY + resolveRouteAccess +
 * resolveNavigationExposure. The legacy `envelope.navigation.groups`
 * projection is no longer consumed here — it remains on the envelope
 * for analytics/migration but the sidebar reads exclusively from the
 * canonical registry.
 *
 * Workflow profile changes ORDER / BUCKETING only; capabilities and
 * activeSpace are the only access decision. A denied-but-visible item
 * still renders, linked to its href — the destination PageRouteGate
 * presents the structured recovery panel.
 *
 * Hard rules — pinned by Phase 38.9 source-contract tests:
 *   - imports ROUTE_REGISTRY
 *   - imports resolveRouteAccess
 *   - imports resolveNavigationExposure
 *   - does NOT consume `envelope.navigation` for rendering
 *   - does NOT call apiFetch
 *   - does NOT derive role/persona/platform-admin locally
 */

// =============================================================================
// Static per-registry-id metadata: runtime badge key.
//
// The icon half of this block moved to lib/navigation/routeIcons.ts. It was a
// component-private map, so the command palette — which indexes the same
// registry — had no icons at all and could not get them without copying it.
// Same glyphs, same route ids, now read by both surfaces.
// =============================================================================

const BADGE_KEY_BY_ROUTE_ID: Record<string, string> = {
  // TEAM-SPEC §3 — the escalation badge sits on the ONE Review entry.
  "workspace.review": "escalations_open",
  "workspace.operations": "ops_center_runtime",
  "platform.observability": "observability_runtime",
  "governance.hub": "governance_incidents",
};

// =============================================================================
// Badge view
// =============================================================================

type SidebarBadgeTone = "neutral" | "warning" | "high" | "critical";

type SidebarBadge =
  | { kind: "count"; value: number; tone: SidebarBadgeTone }
  | { kind: "dot"; tone: SidebarBadgeTone; ariaLabel: string }
  | { kind: "label"; value: string; tone: SidebarBadgeTone };

/**
 * B2A-F-12 — the shell speaks the reader's language. Registry labels, group
 * titles and degradation chips are English data in lib/navigation; they are
 * translated HERE, at render, by route id / group id / access state, and keep
 * their English source wherever no dictionary entry exists.
 */
type ShellT = (key: TranslationKey) => string;

function translatedRouteLabel(t: ShellT, route: RouteDefinition): string {
  return t(`shellRoute.${route.id}` as TranslationKey) || route.label;
}

const GROUP_TITLE_KEY: Record<string, TranslationKey> = {
  "sidebar.primary-workflows": "shellGroupWorkspace",
  "sidebar.workspace": "shellGroupWorkspace",
  "sidebar.operations": "shellGroupWorkspace",
  "sidebar.governance": "shellGroupGovernance",
  "sidebar.outputs": "shellGroupOutputs",
  "sidebar.system": "shellGroupSystem",
};

function translatedGroupTitle(t: ShellT, group: SidebarGroup): string {
  const key = GROUP_TITLE_KEY[group.id];
  return (key && t(key)) || group.title;
}

const RUNTIME_SEVERITY_KEY: Partial<Record<GlobalRuntimeSeverity, TranslationKey>> = {
  CRITICAL: "shellRuntimeCritical",
  INCIDENT_ACTIVE: "shellRuntimeIncidentActive",
  DEGRADED: "shellRuntimeDegraded",
  UNKNOWN: "shellRuntimeUnknown",
};

function severityToTone(
  severity: GlobalRuntimeSeverity,
): SidebarBadgeTone | null {
  switch (severity) {
    case "CRITICAL":
      return "critical";
    case "INCIDENT_ACTIVE":
      return "high";
    case "DEGRADED":
    case "UNKNOWN":
      return "warning";
    default:
      return null;
  }
}

const BADGE_PALETTE: Record<
  SidebarBadgeTone,
  { bg: string; ink: string; border: string; dot: string }
> = {
  // Light-surface palette — the sidebar is now a light branded artwork, so
  // badge inks are enterprise-dark (never pale/white) for readable contrast.
  neutral: {
    bg: "rgba(20, 26, 34, 0.06)",
    ink: "#4B5565",
    border: "rgba(20, 26, 34, 0.12)",
    dot: "#7A8597",
  },
  warning: {
    bg: "rgba(245, 158, 11, 0.16)",
    ink: "#92580A",
    border: "rgba(245, 158, 11, 0.4)",
    dot: "#D97706",
  },
  high: {
    bg: "rgba(239, 68, 68, 0.14)",
    ink: "#B42318",
    border: "rgba(239, 68, 68, 0.4)",
    dot: "#DC2626",
  },
  critical: {
    bg: "rgba(239, 68, 68, 0.20)",
    ink: "#912018",
    border: "rgba(239, 68, 68, 0.55)",
    dot: "#B42318",
  },
};

function BadgeView({ badge }: { badge: SidebarBadge }) {
  const expansionCopy = useExpansionCopy();
  const palette = BADGE_PALETTE[badge.tone];
  if (badge.kind === "dot") {
    return (
      <span
        data-sidebar-badge="dot"
        data-tone={badge.tone}
        aria-label={badge.ariaLabel}
        title={badge.ariaLabel}
        style={{
          display: "inline-block",
          width: 8,
          height: 8,
          borderRadius: 8,
          background: palette.dot,
          marginInlineStart: "auto",
        }}
      />
    );
  }
  return (
    <span data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-sidebar-badge={badge.kind}
      data-tone={badge.tone}
      style={{
        marginInlineStart: "auto",
        minWidth: 22,
        padding: "0 7px",
        borderRadius: 999,
        background: palette.bg,
        border: `1px solid ${palette.border}`,
        color: palette.ink,
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: 0.3,
        textAlign: "center",
        lineHeight: "16px",
      }}
    >
      {badge.value}
    </span>
  );
}

function hydrateBadge(
  badgeKey: string,
  runtime: ReturnType<typeof useGlobalRuntimeState>,
  runtimeTone: SidebarBadgeTone | null,
  governanceIncidents: number,
  t: ShellT,
): SidebarBadge | null {
  if (badgeKey === "escalations_open" && runtime.counts.escalations > 0) {
    const tone: SidebarBadgeTone = runtime.escalations.some(
      (e) => e.severity === "CRITICAL",
    )
      ? "critical"
      : runtime.escalations.some((e) => e.severity === "HIGH")
        ? "high"
        : "warning";
    return { kind: "count", value: runtime.counts.escalations, tone };
  }
  if (
    (badgeKey === "ops_center_runtime" ||
      badgeKey === "observability_runtime") &&
    runtimeTone
  ) {
    return {
      kind: "dot",
      tone: runtimeTone,
      ariaLabel: RUNTIME_SEVERITY_KEY[runtime.severity]
        ? t(RUNTIME_SEVERITY_KEY[runtime.severity] as TranslationKey)
        : `Runtime ${runtime.severity.toLowerCase()}`,
    };
  }
  if (badgeKey === "governance_incidents" && governanceIncidents > 0) {
    const tone: SidebarBadgeTone = runtime.incidents.some(
      (i) =>
        i.severity === "CRITICAL" &&
        i.category.toLowerCase().includes("governance"),
    )
      ? "critical"
      : "high";
    return { kind: "count", value: governanceIncidents, tone };
  }
  return null;
}

function isActiveRoute(pathname: string | null, href: string) {
  if (!pathname) return false;
  const route = href.split("#")[0]!.split("?")[0]!;
  return (
    pathname === route ||
    (route !== "/billing" && route !== "/" && pathname.startsWith(`${route}/`))
  );
}

// =============================================================================
// Group construction from resolver output.
// =============================================================================

// R2 — the previously-inline buildSidebarGroups helper has been
// extracted to `lib/navigation/navigationGroupingResolver.ts` as the
// canonical pipeline step. `SidebarGroup` is the consumer-facing
// type re-exported from that resolver.
import type { SidebarGroup } from "../../lib/navigation/navigationGroupingResolver";

// =============================================================================
// Per-item link with degradation badge for denied-but-visible routes.
// =============================================================================

function SidebarLink({
  item,
  badge,
  active,
  inMore,
  disclosureTier,
}: {
  item: NavigationExposureItem;
  badge: SidebarBadge | null;
  active: boolean;
  inMore?: boolean;
  /** R5 — disclosure-tier hint (beginner / advanced / contextual / all-tools-only). */
  disclosureTier?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const route = item.route;
  const access = item.access;
  const Icon = routeIconFor(route.id);
  const label = translatedRouteLabel(t, route);

  // Denied-but-visible items render with a structured degradation
  // chip. The link still points at the route — the destination
  // PageRouteGate renders the recovery panel canonically.
  const degraded = !access.canLoad;
  const degradationLabel = degraded ? degradationChip(access, t) : null;

  return (
    <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
      href={route.href}
      className={`app-sidebar-v2-link ${active ? "is-active" : ""}`}
      // `title` is the collapsed-rail tooltip: when the icon rail is
      // collapsed the label span is hidden, so the native tooltip keeps
      // every destination identifiable on hover.
      title={expansionCopy.text(label)}
      // aria-current pins the active route for assistive tech + is the
      // canonical hook tests assert on.
      aria-current={active ? "page" : undefined}
      data-sidebar-link-key={BADGE_KEY_BY_ROUTE_ID[route.id] ?? route.href}
      data-sidebar-nav-id={route.id}
      data-sidebar-nav-domain={route.domain}
      data-sidebar-nav-more={inMore ? "true" : undefined}
      data-sidebar-degraded={degraded ? "true" : undefined}
      data-sidebar-access-state={access.accessState}
      data-disclosure-tier={disclosureTier}
      // B2A-F-18 — the degraded link is ENABLED (it opens the page, which
      // explains its state); aria-disabled="false" said nothing and some
      // readers announced it. The degraded state is in the badge/data attr.
    >
      <span className="app-sidebar-v2-link-icon" aria-hidden="true">
        <Icon size={20} strokeWidth={1.75} />
      </span>
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ flex: 1 }}>{expansionCopy.text(label)}</span>
      {expansionCopy.text(badge ? <BadgeView badge={badge} /> : null)}
      {expansionCopy.text(degradationLabel ? (
        <span
          data-sidebar-degradation-chip
          data-tone="neutral"
          style={{
            /* Logical, so the chip trails the label in both directions. */
            marginInlineStart: "auto",
            /* 11px — the console text floor, which the workspace-scope chip
               beside it already documents and holds. This was 10px, and the
               responsive sweep found it as the only sub-floor text in the
               whole shell: twenty instances at 768px, on a chip whose job is
               to tell somebody a nav entry needs setup before they click it.
               A chip nobody can read is a chip that reads as decoration. */
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: 0.4,
            textTransform: "uppercase",
            padding: "1px 6px",
            borderRadius: 999,
            background: "rgba(20, 26, 34, 0.06)",
            border: "1px solid rgba(20, 26, 34, 0.14)",
            color: "#5A6576",
          }}
        >
          {degradationLabel}
        </span>
      ) : null)}
    </Link>
  );
}

function degradationChip(access: RouteAccessResult, t: ShellT): string | null {
  // R2 Part 7 — replaced raw architecture chips with operational
  // language. Old chips ("Org", "Access") were architecture leakage;
  // the canonical labels come from `canonicalNavigationGroups.ts`
  // so a future copy update touches one place.
  switch (access.accessState) {
    case "NEEDS_ORGANIZATION":
      return t("shellChipRequiresOrganization") || DEGRADATION_CHIP_LABELS.NEEDS_ORGANIZATION;
    case "NEEDS_PERSONAL_OR_ORG":
      return t("shellChipSetupNeeded") || DEGRADATION_CHIP_LABELS.NEEDS_PERSONAL_OR_ORG;
    case "DENIED_NO_CAPABILITY":
      return t("shellChipRequiresPermission") || DEGRADATION_CHIP_LABELS.DENIED_NO_CAPABILITY;
    case "NEEDS_UPGRADE":
      return t("shellChipUpgradeRequired") || DEGRADATION_CHIP_LABELS.NEEDS_UPGRADE;
    default:
      return null;
  }
}

// =============================================================================
// Group view
// =============================================================================

function SidebarGroupView({
  group,
  pathname,
  hydratedBadges,
  disclosureTierByRouteId,
  toolingTier,
}: {
  group: SidebarGroup;
  pathname: string | null;
  hydratedBadges: Map<string, SidebarBadge>;
  /** R5 — disclosure-tier per route id, pre-computed by the parent. */
  disclosureTierByRouteId: Map<string, string>;
  /** R5 — tooling tier for the entire group (CSS / R10 hook). */
  toolingTier: string;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const title = translatedGroupTitle(t, group);
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-sidebar-v2-group"
      data-sidebar-group={group.title}
      data-sidebar-group-id={group.id}
      data-sidebar-group-domain={group.domain}
      data-tooling-tier={toolingTier}
    >
      <div className="app-sidebar-v2-group-title">{expansionCopy.text(title)}</div>
      <nav className="app-sidebar-v2-nav" aria-label={expansionCopy.text(title)}>
        {expansionCopy.text(group.items.map((item) => (
          <SidebarLink
            key={item.route.id}
            item={item}
            badge={hydratedBadges.get(item.route.id) ?? null}
            active={isActiveRoute(pathname, item.route.href)}
            disclosureTier={disclosureTierByRouteId.get(item.route.id)}
          />
        )))}
      </nav>
    </div>
  );
}

function SidebarMoreView({
  items,
  pathname,
  hydratedBadges,
  disclosureTierByRouteId,
}: {
  items: ReadonlyArray<NavigationExposureItem>;
  pathname: string | null;
  hydratedBadges: Map<string, SidebarBadge>;
  disclosureTierByRouteId: Map<string, string>;
}) {
  const expansionCopy = useExpansionCopy();
  const t = useT();
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      className="app-sidebar-v2-group"
      data-sidebar-group="More / Advanced"
      data-sidebar-group-id="sidebar.more-advanced"
      data-sidebar-group-domain="MORE"
      data-tooling-tier="advanced"
    >
      <div
        className="app-sidebar-v2-more"
        data-sidebar-more-open={open ? "true" : "false"}
        data-sidebar-more-count={items.length}
      >
        <button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          className="app-sidebar-v2-link"
          data-sidebar-more-toggle
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          title={expansionCopy.text(open ? t("shellHideAdvanced") : t("shellMoreAdvanced"))}
          style={{
            width: "100%",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            /* `textAlign: "start"`, not "left": under RTL this label belongs
               on the right, and a physical value pins it to the left in both
               directions. */
            textAlign: "start",
            /* 11px, not 10 — the console text floor. This is the control that
               reveals the rest of the navigation, so it is one of the few
               things in the rail somebody actively looks for. */
            fontSize: 11,
            fontWeight: 700,
            color: "var(--nav-ink-muted)",
            textTransform: "uppercase",
            letterSpacing: "0.14em",
            padding: "8px 18px",
          }}
        >
          {expansionCopy.text(open
            ? t("shellHideAdvancedToggle")
            : fillCopy(t("shellMoreAdvancedToggle"), { count: items.length }))}
        </button>
        {expansionCopy.text(open
          ? items.map((item) => (
              <SidebarLink
                key={item.route.id}
                item={item}
                badge={hydratedBadges.get(item.route.id) ?? null}
                active={isActiveRoute(pathname, item.route.href)}
                disclosureTier={
                  disclosureTierByRouteId.get(item.route.id) ?? "advanced"
                }
                inMore
              />
            ))
          : null)}
      </div>
    </div>
  );
}

// =============================================================================
// Main sidebar
// =============================================================================

export function AppSidebarV2() {
  const expansionCopy = useExpansionCopy();
  const { envelope, state } = usePlatformContext();
  const pathname = usePathname();
  const t = useT();

  const activeSpaceType = envelope?.activeSpace?.type ?? null;
  const isPlatformAdmin = envelope?.platform?.isPlatformAdmin === true;
  const capabilities = envelope?.capabilities ?? {};
  const accountPlan = envelope?.account?.accountPlan ?? null;

  // TEAM-SPEC R1 — a Team-entitled Personal Workspace runs reviewer
  // operations too, so its Review entry carries the escalation badge. Each
  // source inside the hook is still gated on its own capability.
  const teamId =
    envelope?.workspace?.status === "active" &&
    (envelope.workspace.scope === "TEAM" ||
      envelope.planFeatures?.reviewerOperationsIncluded === true)
      ? envelope.workspace.id
      : null;
  // Canonical runtime integration point — the sidebar loads all
  // navigation/runtime state through this hook, never via a direct fetch.
  const runtime = useGlobalRuntimeState(teamId);
  const runtimeTone = severityToTone(runtime.severity);
  const governanceIncidents = runtime.incidents.filter(
    (i) => i.category && i.category.toLowerCase().includes("governance"),
  ).length;

  // Track 1A (surface-tier removal) — the sidebar consumes ONE resolver:
  // `resolveRouteAccess` over the full canonical registry. Enterprise and
  // commercial gating flow through the SERVER-projected
  // `flags.isEnterpriseWorkspace` + `planFeatures.*` booleans passed
  // below — no client-side plan/tier synthesis.
  //
  // Nothing is listed until the context has decided: with no envelope yet the
  // resolver reads an unknown workspace as one that needs setting up, keeps
  // those entries visible, and a Personal user briefly saw Review.
  // F-18 — the same holds when the first load FAILED with nothing to fall
  // back on (network, sign-in needed): the missing envelope read as
  // "Requires permission" on Billing and "Setup needed" everywhere. The page
  // gate says what happened; the rail lists nothing until the context does.
  const contextResolving =
    hasNoContextYet(state) || (state.name === "FAILED" && !state.previous);
  const resolved = (contextResolving ? [] : ROUTE_REGISTRY).map((route: RouteDefinition) => {
    const access = resolveRouteAccess({
      route,
      activeSpaceType,
      isPlatformAdmin,
      capabilities,
      accountPlan,
      isEnterpriseWorkspace: envelope?.flags?.isEnterpriseWorkspace === true,
      planFeatures: envelope?.planFeatures ?? null,
      // PERSONAL-FIRST RESCUE — pass envelope fragments so the gate
      // can fall back to `workspace.id` / `personalSpace.id` when
      // `activeSpace.type` is missing from the backend projection.
      // Required so personal-only users are NEVER blocked from core
      // product routes (capture / evidence / reports / verify / etc.)
      // even when the backend returns a partial envelope.
      workspace: envelope?.workspace
        ? {
            id: envelope.workspace.id ?? null,
            status: envelope.workspace.status ?? null,
          }
        : null,
      personalSpace: envelope?.personalSpace
        ? {
            id: envelope.personalSpace.id ?? null,
            status: envelope.personalSpace.status ?? null,
          }
        : null,
    });

    // PHASE 4 — Sidebar-only suppression of org-only routes for
    // personal users. The constitutional rule (rule 13 in the Phase 4
    // brief) is: "Hidden is better than showing 'Requires Permission'
    // for irrelevant enterprise features." When a user's active space
    // is PERSONAL (and they're not a platform admin), org-only routes
    // like Governance / Reviewer Ops should NOT clutter their sidebar
    // with "Activate in an organization" CTAs.
    //
    // The routes remain reachable from the Tools page and Command
    // Palette (those surfaces compute their own resolved[] array — this
    // mutation here is sidebar-local and does NOT affect them). When a
    // personal user does navigate to an org-only URL directly, the
    // PageRouteGate still renders the canonical NEEDS_ORGANIZATION
    // panel with a "Create or switch organization" CTA.
    //
    // canLoad is left untouched — only the sidebar-visibility hint
    // (canSeeNav) is suppressed.
    if (
      access.canSeeNav &&
      access.accessState === "NEEDS_ORGANIZATION" &&
      activeSpaceType !== "ORGANIZATION" &&
      !isPlatformAdmin
    ) {
      return {
        route,
        access: { ...access, canSeeNav: false },
      };
    }

    return { route, access };
  });

  // Bucket by workflow priority. Workflow only re-orders; capabilities
  // already decided canSeeNav/canLoad above.
  // Deterministic navigation exposure (persona/workflow personalization
  // removed 2026-07-20). Buckets are decided purely by registry flags;
  // capabilities already decided canSeeNav/canLoad above.
  const exposure = resolveNavigationExposure({ routes: resolved });

  // R1.5B — workspace experience segmentation. Read the canonical
  // mode for the current context.
  const experience = resolveWorkspaceExperience({
    activeSpaceType,
    capabilities,
  });

  // R2 — canonical navigation pipeline. The disclosure resolver
  // applies BOTH the bounded primary constraint (R2 Part 1) AND the
  // experience-mode demotion (R1.5B). The grouping resolver then
  // builds the bounded sidebar groups from the refined exposure.
  // Authorization is upstream; All Tools / Cmd+K / direct links are
  // unaffected.
  const disclosure = resolveNavigationDisclosure({
    exposure,
    demotionRouteIds: experience.demotionRouteIds,
  });
  emitStateEvent("workspace-experience:resolved", "AppSidebarV2", {
    mode: experience.mode,
    demotedCount: disclosure.stats.experienceDemotedCount,
  });
  emitStateEvent("navigation-mode:resolved", "AppSidebarV2", {
    mode: experience.mode,
    primaryCount: disclosure.primaryItems.length,
    secondaryCount: disclosure.secondaryItems.length,
    moreAdvancedCount: disclosure.moreAdvancedItems.length,
    primaryOverflow: disclosure.stats.primaryOverflowCount,
  });
  if (
    disclosure.stats.experienceDemotedCount > 0 ||
    disclosure.stats.primaryOverflowCount > 0
  ) {
    emitStateEvent("advanced-tooling:disclosed", "AppSidebarV2", {
      mode: experience.mode,
      demotedCount: disclosure.stats.experienceDemotedCount,
      primaryOverflow: disclosure.stats.primaryOverflowCount,
    });
  }

  // Deterministic grouping by canonical Phase B order — capability/plan/
  // role/active-space have already decided visibility upstream.
  const { groups } = resolveNavigationGroups({
    primaryItems: disclosure.primaryItems,
    secondaryItems: disclosure.secondaryItems,
  });

  // R5 — compute the disclosure tier per visible route. Pure
  // presentation hint; drives `data-disclosure-tier` so CSS / R10
  // visual work can target. No access decisions taken here.
  const disclosureTierByRouteId = new Map<string, string>();
  for (const item of [
    ...disclosure.primaryItems,
    ...disclosure.secondaryItems,
    ...disclosure.moreAdvancedItems,
  ]) {
    disclosureTierByRouteId.set(
      item.route.id,
      getRouteDisclosureTier({
        route: item.route,
        mode: experience.mode,
        capabilities,
      }),
    );
  }

  // R5 — map group id → bounded tooling-tier label.
  function toolingTierFor(groupId: string): string {
    if (groupId === "sidebar.primary-workflows") return "beginner";
    if (groupId === "sidebar.governance") return "advanced";
    if (groupId === "sidebar.operations") return "advanced";
    return "beginner";
  }

  // Hydrate runtime badges per route id.
  const hydratedBadges = new Map<string, SidebarBadge>();
  for (const item of [
    ...disclosure.primaryItems,
    ...disclosure.secondaryItems,
    ...disclosure.moreAdvancedItems,
  ]) {
    const badgeKey = BADGE_KEY_BY_ROUTE_ID[item.route.id];
    if (!badgeKey) continue;
    const badge = hydrateBadge(
      badgeKey,
      runtime,
      runtimeTone,
      governanceIncidents,
      t,
    );
    if (badge) hydratedBadges.set(item.route.id, badge);
  }

  return (
<aside data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
  className="app-sidebar-v2"
  data-workspace-experience-mode={experience.mode}
>
  <div className="app-sidebar-v2-bg" />

  <div className="app-sidebar-v2-inner">
    <div className="app-sidebar-v2-brand">
      <img
        src="/assets/branding/proovra-mark.png"
        alt={expansionCopy.text("PROOVRA")}
        className="app-sidebar-v2-brand-mark"
      />
      <img
        src="/assets/branding/logo-dark.png"
        alt={expansionCopy.text("")}
        aria-hidden="true"
        className="app-sidebar-v2-brand-logo"
      />
    </div>
            <div className="app-sidebar-v2-scroll">
          {expansionCopy.text(groups.map((group) => (
            <SidebarGroupView
              key={group.id}
              group={group}
              pathname={pathname}
              hydratedBadges={hydratedBadges}
              disclosureTierByRouteId={disclosureTierByRouteId}
              toolingTier={toolingTierFor(group.id)}
            />
          )))}

          <SidebarMoreView
            items={disclosure.moreAdvancedItems}
            pathname={pathname}
            hydratedBadges={hydratedBadges}
            disclosureTierByRouteId={disclosureTierByRouteId}
          />

          {/* Phase IA-self-serve-regression-fix — `/tools` is INTERNAL
              (tier rule: `directAccessPolicy: "notFound"`). The
              All Tools group must NEVER appear in the sidebar for a
              non-platform-admin user. Direct URL navigation is already
              blocked by middleware; this hides the affordance so a
              FREE / PAYG / PRO / TEAM user doesn't even see the link.
              The platform-admin signal is taken from the canonical
              envelope (`envelope.platform.isPlatformAdmin`) — never
              re-derived. */}
          {expansionCopy.text(isPlatformAdmin ? (
            <div
              className="app-sidebar-v2-group"
              data-sidebar-group="All Tools"
              data-sidebar-group-id="sidebar.all-tools"
              data-sidebar-group-domain="ALL_TOOLS"
            >
              <nav className="app-sidebar-v2-nav" aria-label={expansionCopy.text(t("shellAllTools"))}>
                <Link
                  href="/tools"
                  className={`app-sidebar-v2-link ${isActiveRoute(pathname, "/tools") ? "is-active" : ""}`}
                  title={expansionCopy.text(t("shellAllTools"))}
                  aria-current={
                    isActiveRoute(pathname, "/tools") ? "page" : undefined
                  }
                  data-sidebar-link-key="all-tools"
                  data-sidebar-nav-id="workspace.tools"
                >
                  <span className="app-sidebar-v2-link-icon" aria-hidden="true">
                    <LayoutGrid size={20} strokeWidth={1.75} />
                  </span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ flex: 1 }}>{expansionCopy.text(t("shellAllTools"))}</span>
                </Link>
              </nav>
            </div>
          ) : null)}
        </div>

        <SidebarStorageWidget />

        {/* /support is intentionally public (Marketing Header/Footer). Open
            it in a NEW tab so the authenticated App Shell stays put in the
            current tab; the ↗ cue marks it as an external/public page. */}
        {/* Privacy preferences dock here in the app, in the sidebar's flow. */}
        <span data-privacy-preferences-slot="" className="app-sidebar-v2-privacy-slot" />
        <Link
          href="/support"
          target="_blank"
          rel="noopener noreferrer"
          className="app-sidebar-v2-help"
          aria-label={expansionCopy.text(t("shellContactSupportAria"))}
        >
          <CircleHelp size={20} strokeWidth={1.75} />
          <span>
            <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(t("shellNeedHelp"))}</strong>
            <small data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
              {expansionCopy.text(t("shellContactSupport"))}
              <ArrowUpRight
                aria-hidden="true"
                strokeWidth={2}
                style={{
                  width: 12,
                  height: 12,
                  marginInlineStart: 4,
                  display: "inline",
                  verticalAlign: "-1px",
                  flex: "none",
                  color: "currentColor",
                }}
              />
            </small>
          </span>
        </Link>
      </div>
    </aside>
  );
}
