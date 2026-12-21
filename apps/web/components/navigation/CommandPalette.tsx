"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * PHASE 38.8 — Enterprise command palette.
 *
 * Cmd+K / Ctrl+K opens. Indexes the canonical `routeRegistry`. Uses
 * `resolveRouteAccess()` to label each result (Available / Requires
 * organization / Requires permission / Advanced). Workflow profile
 * changes RANKING only — never access.
 *
 * Hard rules:
 *
 *   1. The palette NEVER bypasses access. Capability-gated routes
 *      show their structured reason + a "Request access" CTA, never
 *      open the route directly when denied.
 *   2. The palette NEVER auto-changes the workflow profile.
 *   3. Bounded vocabulary. Status badges come from the access
 *      resolver's bounded `accessState`.
 *   4. Keyboard-first: arrow keys, Enter to open, Escape to close,
 *      Cmd+K / Ctrl+K toggles.
 *   5. Focus management: opening focuses the search input; closing
 *      restores focus to the trigger.
 *   6. Accessible: dialog semantics, labeled input, aria-current on
 *      the highlighted result.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { fillCopy } from "@proovra/shared/i18n";

import { useT, type TranslationKey } from "../../app/providers";

import {
  usePersonalSpaceFragment,
  usePlatformContext,
  useWorkspaceFragment,
} from "../../lib/platform-context";
import {
  ROUTE_REGISTRY,
  type RouteDefinition,
} from "../../lib/navigation/routeRegistry";
import {
  dedupeByDestination,
  orderPaletteCandidates,
  paletteGroupFor,
  paletteTitleFor,
} from "../../lib/navigation/paletteModel";
import { operationalGroupDescriptor } from "../../lib/navigation/phaseBOperationalGroups";
import {
  resolveRouteAccess,
  type RouteAccessResult,
} from "../../lib/navigation/routeAccessResolver";
import { routeIconFor } from "../../lib/navigation/routeIcons";

type IndexedItem = {
  route: RouteDefinition;
  access: RouteAccessResult;
  /** Static ranking score; higher = earlier in the result list. */
  rank: number;
};

const MAX_RESULTS = 20;

/**
 * B2A-F-12 — the palette in the reader's language. Titles and groups are
 * English registry data; they are translated at render by route id / group
 * name and keep their English source where no dictionary entry exists.
 * Matching still scores the English registry label (lib/navigation/paletteModel).
 */
type PaletteT = (key: TranslationKey) => string;

const PALETTE_GROUP_KEY: Record<string, TranslationKey> = {
  Settings: "shellPaletteGroupSettings",
  Governance: "shellPaletteGroupGovernance",
  Tools: "shellPaletteGroupTools",
  Pages: "shellPaletteGroupPages",
};

function translatedRouteLabel(t: PaletteT, route: RouteDefinition): string {
  return t(`shellRoute.${route.id}` as TranslationKey) || route.label;
}

function translatedPaletteGroup(t: PaletteT, route: RouteDefinition): string {
  const group = paletteGroupFor(route);
  const key = PALETTE_GROUP_KEY[group];
  return (key && t(key)) || group;
}

/** `paletteTitleFor`, in the reader's language (same Settings rule). */
function translatedPaletteTitle(t: PaletteT, route: RouteDefinition): string {
  if (paletteGroupFor(route) !== "Settings") return translatedRouteLabel(t, route);
  if (route.href === "/settings") return t("shellPaletteSettingsOverview") || paletteTitleFor(route);
  if (/^settings\b/i.test(route.label)) return translatedRouteLabel(t, route);
  return fillCopy(t("shellPaletteSettingsPrefix"), { label: translatedRouteLabel(t, route) });
}


export function CommandPalette() {
  const expansionCopy = useExpansionCopy();
  const { envelope } = usePlatformContext();
  // PERSONAL-FIRST RESCUE fragments come from the centralized
  // platform-context hooks — direct envelope reads for the workspace
  // fragment are forbidden outside lib/platform-context (see
  // phase-g4-tenancy-cleanup.test.ts).
  const workspaceFragment = useWorkspaceFragment();
  const personalSpaceFragment = usePersonalSpaceFragment();
  const router = useRouter();
  const t = useT();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const indexed = useMemo<IndexedItem[]>(() => {
    const items: IndexedItem[] = [];
    for (const route of ROUTE_REGISTRY) {
      // Track 1A (surface-tier removal) — the ONE resolver decides.
      // Enterprise + commercial gating come from the SERVER-projected
      // flags/planFeatures booleans passed below (canSeeNav: false
      // excludes those routes from the cmd-K corpus).
      const access = resolveRouteAccess({
        route,
        activeSpaceType: envelope?.activeSpace?.type ?? null,
        isPlatformAdmin: envelope?.platform?.isPlatformAdmin === true,
        capabilities: envelope?.capabilities ?? {},
        accountPlan: envelope?.account?.accountPlan ?? null,
        isEnterpriseWorkspace: envelope?.flags?.isEnterpriseWorkspace === true,
        planFeatures: envelope?.planFeatures ?? null,
        // PERSONAL-FIRST RESCUE — pass envelope fragments so the gate
        // can fall back to workspace.id / personalSpace.id when
        // activeSpace.type is missing from the backend projection.
        // Required so personal-only users are NEVER blocked from core
        // product routes (capture / evidence / reports / verify / etc.)
        // even when the backend returns a partial envelope.
        workspace: workspaceFragment,
        personalSpace: personalSpaceFragment,
      });
      // Hidden routes (e.g. platform-admin-only) are excluded from
      // command-palette search even before query filtering.
      if (!access.canSeeNav) continue;
      if (!route.commandPaletteVisible) continue;
      // PRO-N1-07 (WS-ENT) — a parametric href (`/organizations/:id/admin/…`,
      // `[id]`) is not a destination: the palette pushed it verbatim and
      // landed on not-found. Settings resolves these pages with the caller's
      // organization id; the palette does not, so it does not list them.
      if (/[:[]/.test(route.href)) continue;
      // F-21 — the same suppression the sidebar applies (AppSidebarV2): an
      // organization-only destination is not offered outside an organization
      // workspace. Its page answers NEEDS_ORGANIZATION and its data routes
      // refuse a personal workspace, so the row only ever led to a dead end.
      if (
        access.accessState === "NEEDS_ORGANIZATION" &&
        envelope?.activeSpace?.type !== "ORGANIZATION" &&
        envelope?.platform?.isPlatformAdmin !== true
      ) {
        continue;
      }
      // TEAM-SPEC §3 — a row this actor cannot open is not offered. A DENIED
      // row (role, plan or setup refusal) used to stay in the list and, on
      // Enter, silently sent the user to /home. Only the organization-gated
      // state survives (for the actors the rule above lets through), and it
      // opens the page's own explanation.
      if (!access.canLoad && access.accessState !== "NEEDS_ORGANIZATION") {
        continue;
      }
      /*
       * No pre-ranking here any more.
       *
       * The old score was `canLoad ? 2 : 0` plus `advancedByDefault ? 0 : 1`,
       * so every route landed on one of four values and the list was then cut
       * at twenty. A user entitled to MORE routes had more 3s, which pushed
       * every 2 — `/tools` among them — off the visible list entirely. That is
       * why FREE saw All Tools and PRO did not.
       *
       * Ordering is now a function of the QUERY, in `paletteModel`.
       */
      items.push({ route, access, rank: 0 });
    }
    return items;
  }, [envelope, workspaceFragment, personalSpaceFragment]);

  // Filter + rank for the current query.
  const results = useMemo<IndexedItem[]>(() => {
    /*
     * Relevance first, then destination-dedup, then the cap.
     *
     * Deduping AFTER ordering keeps the best-matching label for a destination
     * that several registry entries point at, and deduping BEFORE the cap means
     * a duplicate can no longer consume one of the twenty slots.
     */
    const ordered = orderPaletteCandidates(
      indexed.map((item) => ({ route: item.route, canLoad: item.access.canLoad, item })),
      query,
    );
    return dedupeByDestination(ordered.map((c) => c.item)).slice(0, MAX_RESULTS);
  }, [indexed, query]);

  /**
   * Open a result. Every listed row loads, except an organization-gated one,
   * which opens the page itself so its gate explains what is needed — never a
   * silent redirect to /home (TEAM-SPEC §3).
   */
  const openPaletteResult = (item: IndexedItem) => {
    router.push(item.route.href);
  };

  // Reset highlight when the result set changes.
  useEffect(() => {
    setHighlight(0);
  }, [results.length, query]);

  // Open / close handlers.
  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setHighlight(0);
    // Restore focus to the trigger if it remembered one.
    const trigger = triggerRef.current;
    if (trigger && typeof trigger.focus === "function") {
      trigger.focus();
    }
  }, []);

  const openPalette = useCallback(() => {
    triggerRef.current =
      (typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null) ?? null;
    setOpen(true);
    // Defer focus to the input element after the next render.
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  // Global Cmd+K / Ctrl+K listener.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const isOpenShortcut =
        (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
      if (isOpenShortcut) {
        e.preventDefault();
        setOpen((prev) => {
          if (prev) {
            close();
            return false;
          }
          openPalette();
          return true;
        });
      }
      if (open && e.key === "Escape") {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close, openPalette]);

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = results[highlight];
      if (!target) return;
      openPaletteResult(target);
      close();
    }
  };

  if (!open) return null;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={expansionCopy.text(t("shellPaletteDialog"))}
      data-command-palette
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.4)",
        zIndex: 1000,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: "10vh",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        style={{
          width: "min(640px, 92vw)",
          maxHeight: "70vh",
          display: "flex",
          flexDirection: "column",
          background: "#fff",
          border: "1px solid #cbd5e1",
          borderRadius: 10,
          boxShadow: "0 24px 64px rgba(15, 23, 42, 0.25)",
          overflow: "hidden",
        }}
      >
        <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          htmlFor="command-palette-input"
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            padding: 0,
            margin: -1,
            overflow: "hidden",
            clip: "rect(0,0,0,0)",
            border: 0,
          }}
        >
          {expansionCopy.text(t("shellPaletteSearchLabel"))}
        </label>
        <input
          id="command-palette-input"
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKey}
          placeholder={expansionCopy.text(t("shellPalettePlaceholder"))}
          aria-label={expansionCopy.text(t("shellPaletteSearchLabel"))}
          data-command-palette-input
          style={{
            border: "none",
            borderBottom: "1px solid #e2e8f0",
            outline: "none",
            padding: "14px 16px",
            fontSize: 15,
          }}
        />
        <ul
          role="listbox"
          aria-label={expansionCopy.text(t("shellPaletteResults"))}
          data-command-palette-results
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            overflowY: "auto",
            flex: 1,
          }}
        >
          {results.length === 0 ? (
            <li
              style={{ padding: "16px", color: "#64748b", fontSize: 13 }}
              data-command-palette-empty
            >
              {expansionCopy.text(t("shellPaletteEmpty"))}
            </li>
          ) : (
            results.map((item, idx) => {
              const isHighlighted = idx === highlight;
              // Phase G2 (B.6) — Phase B operational group attribution.
              // Renders a small group chip beside each result so
              // operators see Workspace · Governance · Outputs ·
              // System grouping at a glance.
              const opGroup = operationalGroupDescriptor(item.route.id);
              const ResultIcon = routeIconFor(item.route.id);
              return (
                <li
                  key={item.route.id}
                  role="option"
                  aria-current={isHighlighted ? "true" : undefined}
                  aria-selected={isHighlighted}
                  data-command-palette-result-id={item.route.id}
                  data-command-palette-result-state={item.access.accessState}
                  data-command-palette-operational-group={opGroup?.id ?? ""}
                  onMouseEnter={() => setHighlight(idx)}
                  onClick={() => {
                    openPaletteResult(item);
                    close();
                  }}
                  style={{
                    padding: "10px 16px",
                    background: isHighlighted ? "#eef2ff" : "transparent",
                    cursor: "pointer",
                    borderBottom: "1px solid #f1f5f9",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                  }}
                >
                  {/*
                    EVERY ROW LEADS WITH ITS DESTINATION'S OWN GLYPH.

                    Twenty rows of title-over-description read as an
                    undifferentiated wall: Cases, Reports and Retention all
                    looked identical until you read them. The glyph is the
                    thing the eye can sort on before the words are read, and
                    it is the SAME glyph the sidebar puts on that destination,
                    so a route found by search looks like the route found by
                    navigating — see lib/navigation/routeIcons.ts.

                    Decorative: the title beside it already names the
                    destination, so it is hidden from assistive technology
                    rather than announced twice. Fixed 18px box and
                    `flex: 0 0 auto` so a two-line row does not stretch it and
                    every title starts on the same x.
                  */}
                  <span
                    aria-hidden="true"
                    data-command-palette-result-icon={item.route.id}
                    style={{
                      flex: "0 0 auto",
                      width: 18,
                      height: 18,
                      display: "grid",
                      placeItems: "center",
                      marginTop: 1,
                      color: isHighlighted ? "#4338ca" : "#64748b",
                    }}
                  >
                    <ResultIcon size={17} strokeWidth={1.75} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      {/*
                        ONE title and, below, one quiet metadata line.

                        A row could previously carry three capsules at once — an
                        operational-group chip, an "Advanced" chip and a status
                        chip — so a list of twenty rows rendered up to sixty
                        pills and read like a diagnostic table rather than a way
                        to get somewhere. The same facts are still here; they
                        are just no longer shouted.
                      */}
                      <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontSize: 13, color: "#0f172a" }}>
                        {expansionCopy.text(translatedPaletteTitle(t, item.route))}
                      </strong>
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "#475569",
                        marginTop: 2,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {expansionCopy.text(item.route.description)}
                    </div>
                    {/*
                      ONE metadata line, in words rather than capsules.

                      Group tells the reader what KIND of destination this is —
                      the distinction the screenshots lost, where seven Settings
                      subpages read as unrelated product tools. Availability is
                      appended only when it is not simply "you can open this".
                    */}
                    <div
                      data-command-palette-meta
                      data-command-palette-group={paletteGroupFor(item.route)}
                      style={{
                        fontSize: 11,
                        color: "var(--app-ink-secondary, #667085)",
                        marginTop: 3,
                      }}
                    >
                      {expansionCopy.text(translatedPaletteGroup(t, item.route))}
                      {item.access.canLoad ? null : (
                        <>
                          {expansionCopy.text(" · ")}
                          {/*
                            Slate, not red. Needing an organization is a normal
                            entitlement boundary, not a fault — this line used
                            `--status-risk-fg` (#991b1b), so every enterprise
                            surface a personal user could see was painted like
                            an error they had caused.
                          */}
                          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                            data-command-palette-availability={item.access.accessState}
                            style={{ color: "var(--app-ink-secondary, #667085)" }}
                          >
                            {expansionCopy.text(item.access.accessState === "NEEDS_ORGANIZATION"
                              ? t("shellChipRequiresOrganization")
                              : t("shellPaletteNotAvailableHere"))}
                          </span>
                        </>
                      )}
                      {/*
                        OA-25 — the Platform admin row of an administrator whose
                        session still owes its second factor. The row stays (the
                        account is an administrator); it says what the console
                        will ask for. Text inside the option, so it is part of
                        the option's accessible name.
                      */}
                      {expansionCopy.text(item.route.id === "platform.admin" &&
                      envelope?.platform?.adminSessionVerification === "REQUIRED" ? (
                        <>
                          {expansionCopy.text(" · ")}
                          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-command-palette-admin-verification="REQUIRED">
                            {expansionCopy.text(t("shellMenuVerificationRequired") || "Verification required")}
                          </span>
                        </>
                      ) : null)}
                    </div>
                  </div>
                  <kbd
                    aria-hidden="true"
                    style={{
                      fontSize: 10,
                      color: "#64748b",
                      whiteSpace: "nowrap",
                    }}
                  >{expansionCopy.text("↵")}</kbd>
                </li>
              );
            })
          )}
        </ul>
        <footer
          data-command-palette-footer
          style={{
            borderTop: "1px solid #e2e8f0",
            padding: "8px 16px",
            fontSize: 11,
            color: "#64748b",
            display: "flex",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
            <kbd>{expansionCopy.text("↑↓")}</kbd> {expansionCopy.text(t("shellPaletteNavigate"))}{expansionCopy.text(" · ")}<kbd>{expansionCopy.text("↵")}</kbd> {expansionCopy.text(t("shellPaletteOpen"))}{expansionCopy.text(" ·")}{expansionCopy.text(" ")}
            <kbd>{expansionCopy.text("esc")}</kbd> {expansionCopy.text(t("shellPaletteClose"))}
          </span>
          <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(t("shellPaletteToggle"))}</span>
        </footer>
      </div>
    </div>
  );
}
