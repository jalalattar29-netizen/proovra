"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * OA-26 / OA-27 — the row of links a section offers to its own pages, and the
 * one disclosure that holds its related tools.
 *
 * A pure renderer over `lib/navigation/sectionNavigation`: which links exist
 * for this actor is decided there, by the canonical route resolver. This file
 * holds no visibility rule of its own.
 *
 * ACCESSIBILITY
 *   - A `<nav>` landmark with its own name, so it is distinguishable from the
 *     sidebar and the breadcrumb.
 *   - Real links, in document order: reachable with Tab, activated with Enter.
 *   - The current page carries `aria-current="page"`.
 *   - "Related tools" is a native `<details>`: its summary is focusable and
 *     toggles with Enter/Space without script; its links are in the tab order
 *     only while it is open.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, type CSSProperties } from "react";

import {
  usePersonalSpaceFragment,
  usePlatformContext,
  useWorkspaceFragment,
} from "../../lib/platform-context";
import {
  activeSectionNavKey,
  resolveOperationsSectionNavigation,
  resolveSectionNavigation,
  type ResolvedSectionNav,
  type ResolvedSectionNavItem,
  type SectionNavActor,
  type SectionNavEntry,
} from "../../lib/navigation/sectionNavigation";

/** The resolver inputs, from the canonical envelope — as the palette builds them. */
export function useSectionNavActor(): SectionNavActor {
  const { envelope } = usePlatformContext();
  const workspace = useWorkspaceFragment();
  const personalSpace = usePersonalSpaceFragment();
  return useMemo<SectionNavActor>(
    () => ({
      activeSpaceType: envelope?.activeSpace?.type ?? null,
      isPlatformAdmin: envelope?.platform?.isPlatformAdmin === true,
      capabilities: envelope?.capabilities ?? {},
      accountPlan: envelope?.account?.accountPlan ?? null,
      isEnterpriseWorkspace: envelope?.flags?.isEnterpriseWorkspace === true,
      planFeatures: envelope?.planFeatures ?? null,
      workspace,
      personalSpace,
    }),
    [envelope, workspace, personalSpace],
  );
}

const linkStyle = (active: boolean): CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  minHeight: 32,
  padding: "4px 12px",
  borderRadius: 999,
  fontSize: 13,
  fontWeight: active ? 600 : 500,
  textDecoration: "none",
  whiteSpace: "nowrap",
  color: active ? "var(--app-ink-primary, #0f172a)" : "var(--app-ink-secondary, #475569)",
  background: active ? "var(--app-surface-muted, #eef2f7)" : "transparent",
  border: `1px solid ${active ? "var(--app-border-strong, #cbd5e1)" : "var(--app-border, #e2e8f0)"}`,
});

function Item({ item, active }: { item: ResolvedSectionNavItem; active: boolean }) {
  const expansionCopy = useExpansionCopy();
  return (
    <li data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} style={{ listStyle: "none" }}>
      <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
        href={item.href}
        aria-current={active ? "page" : undefined}
        title={item.description}
        data-section-subnav-item={item.key}
        data-section-subnav-group={item.group}
        style={linkStyle(active)}
      >
        {expansionCopy.text(item.label)}
      </Link>
    </li>
  );
}

export function SectionSubNavView({
  nav,
  pathname,
  label,
  relatedLabel = "Related tools",
  testId,
}: {
  nav: ResolvedSectionNav;
  pathname: string | null;
  /** Accessible name of the landmark, e.g. "Operations sections". */
  label: string;
  relatedLabel?: string;
  testId?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const all = [...nav.primary, ...nav.related];
  const activeKey = activeSectionNavKey(all, pathname);
  // A section with one page (or none) has nothing to navigate between.
  if (all.length < 2) return null;
  const relatedActive = nav.related.some((item) => item.key === activeKey);
  return (
    <nav data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      aria-label={expansionCopy.text(label)}
      data-section-subnav={testId ?? "section"}
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        // The same measure as PageShell's contained width, so the row lines up
        // with the page header below it.
        width: "100%",
        maxWidth: "var(--page-max-w, 1360px)",
        marginInline: "auto",
        paddingInline: "var(--page-pad-x, 32px)",
        paddingBlock: "14px 0",
        boxSizing: "border-box",
      }}
    >
      <ul
        data-section-subnav-list="primary"
        style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: 0, padding: 0 }}
      >
        {expansionCopy.text(nav.primary.map((item) => (
          <Item key={item.key} item={item} active={item.key === activeKey} />
        )))}
      </ul>
      {expansionCopy.text(nav.related.length > 0 ? (
        <details data-section-subnav-related open={relatedActive || undefined} style={{ position: "relative" }}>
          <summary
            style={{
              ...linkStyle(false),
              cursor: "pointer",
              listStyle: "none",
            }}
          >
            {relatedLabel}{expansionCopy.text(" (")}{nav.related.length}{expansionCopy.text(")")}</summary>
          <ul
            data-section-subnav-list="related"
            style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "8px 0 0", padding: 0 }}
          >
            {expansionCopy.text(nav.related.map((item) => (
              <Item key={item.key} item={item} active={item.key === activeKey} />
            )))}
          </ul>
        </details>
      ) : null)}
    </nav>
  );
}

/** The Operations section's sub-navigation (OA-27). */
export function OperationsSubNav() {
  const expansionCopy = useExpansionCopy();
  const actor = useSectionNavActor();
  const pathname = usePathname();
  const nav = useMemo(() => resolveOperationsSectionNavigation(actor), [actor]);
  return (
    <SectionSubNavView
      nav={nav}
      pathname={pathname}
      label={expansionCopy.text("Operations sections")}
      testId="operations"
    />
  );
}

/**
 * A short list of links to tools related to the page that renders it — e.g.
 * Billing's link to the caller's own usage and quotas (OA-26). Renders nothing
 * when none of them would load for this actor.
 */
export function RelatedToolLinks({
  entries,
  label,
  testId,
}: {
  entries: ReadonlyArray<SectionNavEntry>;
  label: string;
  testId?: string;
}) {
  const expansionCopy = useExpansionCopy();
  const actor = useSectionNavActor();
  const items = useMemo(() => resolveSectionNavigation(actor, entries).primary, [actor, entries]);
  if (items.length === 0) return null;
  return (
    <nav data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      aria-label={expansionCopy.text(label)}
      data-related-tool-links={testId ?? "related"}
      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}
    >
      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13, color: "var(--app-ink-secondary, #475569)" }}>{expansionCopy.text(label)}{expansionCopy.text(":")}</span>
      <ul style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: 0, padding: 0 }}>
        {expansionCopy.text(items.map((item) => (
          <Item key={item.key} item={item} active={false} />
        )))}
      </ul>
    </nav>
  );
}
