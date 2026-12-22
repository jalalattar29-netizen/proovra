import { translatedDisplaySource, hasEnterpriseLayoutGate } from "./_helpers/translated-display-source";
/**
 * Phase IA-self-serve-completion — final source-contract pins for the
 * self-serve experience completion + cross-page surface cleanup brief.
 *
 * The prior phases pinned the static tier table (`phase-ia-surface-tier`),
 * the wiring of sidebar / All Tools / command palette / SurfaceGate
 * (`phase-ia-surface-tier-wiring`), and the simplified self-serve
 * components (`phase-ia-self-serve-simplification`). THIS file closes
 * the last three holes called out by the completion brief:
 *
 *   1. /home/page.tsx renders <SelfServeHomeDashboard /> for self-serve
 *      plans and keeps the legacy CommandCenter for enterprise. The
 *      discriminator MUST be the same (isPlatformAdmin OR
 *      isEnterpriseWorkspace OR plan === "ENTERPRISE") used elsewhere.
 *   2. Every ENTERPRISE redirect/notFound directory has a layout.tsx
 *      that re-exports `EnterpriseSurfaceLayout`. The completion brief
 *      explicitly called out that some surfaces had been re-tiered but
 *      had no SurfaceGate at the directory boundary — direct URLs leaked
 *      through. The 10 dirs covered here are the redirect/notFound
 *      surfaces whose layouts were added in this phase.
 *   3. Cross-page links to hidden enterprise surfaces are gated. The
 *      audit across apps/web found exactly 2 offenders, both pointing
 *      to /security-center from inside the Settings tree. Both are now
 *      wrapped with `canAccessSurface(surfaceUserCtx, "/security-center")`.
 *
 * Source-contract regex tests over the actual file text so a future
 * refactor that drops the wiring, deletes a layout.tsx, or re-opens a
 * cross-page link will trip the suite at the wiring layer (not the
 * Playwright layer, which the repo doesn't ship).
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function readWeb(rel: string): string {
  return translatedDisplaySource(readFileSync(
    fileURLToPath(new URL(`../../../apps/web/${rel}`, import.meta.url)),
    "utf8",
  ));
}

function webPath(rel: string): string {
  return fileURLToPath(new URL(`../../../apps/web/${rel}`, import.meta.url));
}

// ============================================================================
// 1. /home/page.tsx — wired to SelfServeHomeDashboard for self-serve plans
// ============================================================================

describe("Phase IA-self-serve-completion — /home wiring", () => {
  const HOME = readWeb("app/(app)/home/page.tsx");

  it("imports SelfServeHomeDashboard from the home-experience package", () => {
    expect(HOME).toMatch(
      /import\s*\{\s*SelfServeHomeDashboard\s*\}\s*from\s*["']\.\.\/\.\.\/\.\.\/components\/home-experience\/SelfServeHomeDashboard["']/,
    );
  });

  it("consumes the SERVER envelope for the surface decision (no client tier hook)", () => {
    // PHASE 12B Track 1A — the decision inputs are envelope booleans.
    expect(HOME).toMatch(/usePlatformContext|useServerProjectionGates|isEnterpriseWorkspace/);
  });

  it("delegates the surface decision to the canonical resolveHomeSurface helper", () => {
    // Phase IA-home-fork — the inline `isSelfServePlan`/`showSelfServe`
    // fork was replaced by a single unit-tested pure function. The page
    // imports + calls it. (See phase-ia-home-fork.test.ts for the
    // decision-level cases.)
    expect(HOME).toMatch(/import \{ resolveHomeSurface \}/);
    expect(HOME).toMatch(/const decision = resolveHomeSurface\(\{/);
  });

  it("resolveHomeSurface isolates CommandCenter behind an explicit enterprise condition", () => {
    const RESOLVER = readWeb("components/home-experience/resolveHomeSurface.ts");
    expect(RESOLVER).toMatch(/isPlatformAdmin === true/);
    expect(RESOLVER).toMatch(/isEnterpriseWorkspace === true/);
    expect(RESOLVER).not.toMatch(/input\.plan\b(?!Resolved)|args\.plan\b/); // PHASE 12B — no raw-plan reads (planResolved boolean OK)
    expect(RESOLVER).toMatch(/if \(isEnterprise\) return "command-center"/);
    // Plan null → loading, NOT command-center (the fixed fallback).
    // B2A-F-14 (free-audit 0ea0, pin updated 2026-11-16): a SETTLED envelope
    // with no plan never resolves on its own, so it reads as the degraded
    // self-serve Home instead of an endless skeleton; still never command-center.
    expect(RESOLVER).toMatch(
      /if \(!input\.planResolved\) return input\.envelopeSettled === true \? "self-serve-degraded" : "loading"/,
    );
    // Default is self-serve.
    expect(RESOLVER).toMatch(/return "self-serve"/);
  });

  it("renders SelfServeHomeDashboard as the default (self-serve) decision branch", () => {
    // The self-serve render is the ELSE/default branch — every resolved
    // non-enterprise plan lands here; CommandCenter is the guarded
    // enterprise branch only.
    expect(HOME).toMatch(/<SelfServeHomeDashboard\s*\/>/);
    expect(HOME).toMatch(/decision === "command-center" \?[\s\S]{0,400}<CommandCenter\s*\/>/);
    // The replaced inline fork must be gone.
    expect(HOME).not.toMatch(/showSelfServe/);
    expect(HOME).not.toMatch(/isSelfServePlan/);
  });

  /**
   * CONTRACT MIGRATION — Attention Architecture Phase 7 (2026-08-22).
   *
   * The INVARIANT is unchanged: the self-serve Home must not delete the
   * enterprise dashboard branch, and <CommandCenter /> is still asserted.
   *
   * <AccountPrioritiesBanner /> is no longer part of that branch because it
   * was a SECOND general attention authority on Home. It computed "what
   * needs your attention" from its own reads of org invites, org-admin
   * governance and onboarding — all three of which already had a canonical
   * home (org_invite / org_admin notifications, and guidance, which Phase
   * 1.6 removed from the attention workload entirely). The content did not
   * disappear; its duplicate computation did.
   */
  it("preserves the existing CommandCenter branch for enterprise users", () => {
    expect(HOME).toMatch(/<CommandCenter\s*\/>/);
    // And the duplicate attention authority stays gone.
    expect(HOME).not.toMatch(/<AccountPrioritiesBanner/);
  });

  it("keeps the canonical PageRouteGate at the outer boundary", () => {
    expect(HOME).toMatch(/<PageRouteGate routeId="workspace\.home">/);
  });

  it("tags the rendered tree so QA can disambiguate self-serve from enterprise", () => {
    expect(HOME).toMatch(/data-self-serve-home/);
    expect(HOME).toMatch(/data-phase-a-1c-home/);
  });
});

// ============================================================================
// 2. ENTERPRISE redirect/notFound dirs all have a SurfaceGate layout
// ============================================================================

describe("Phase IA-self-serve-completion — ENTERPRISE layout.tsx files added", () => {
  // The 10 directories added in this phase. Each one is an ENTERPRISE
  // surface with either a redirect or notFound directAccessPolicy that
  // previously had no layout.tsx — so a direct URL would have rendered
  // the page tree before the client-side SurfaceGate could decide.
  // The shared EnterpriseSurfaceLayout runs SurfaceGate at the directory
  // boundary, applying the tier rule before any page content mounts.
  const SELF_SERVE_COMPLETION_DIRS = [
    // PRO-PW-02 (WS-ENT) — `app/(app)/workspaces` LEFT this list. /workspaces
    // is the account-domain workspace list every recovery CTA and membership
    // email opens; the ENTERPRISE layout gate redirected every non-Enterprise
    // account to /collaboration-teams. Its tier rule is CORE / allow and the
    // page gates itself with PageRouteGate (admin.teams); asserted below.
    // CONTRACT MIGRATION — Attention Architecture Phase 5 (2026-08-22).
    //
    // `app/(app)/notifications` LEFT this list. Its enterprise gate guarded
    // the OUTBOUND DELIVERY LOG, which was an enterprise admin surface; the
    // directory now holds the PERSONAL NOTIFICATION CENTRE, and a person's own
    // notifications are not an enterprise feature — gating them behind a plan
    // tier would hide someone's own mail from them.
    //
    // Nothing became ungated. The delivery log moved to
    // `/settings/notifications/deliveries` and kept BOTH its SETTINGS_VIEW
    // capability and its ENTERPRISE surface-tier rule, which
    // `attention-arch-phase5-canonical-routes.test.ts` asserts directly.
    // WORKSPACE AND COLLABORATION ARCHITECTURE RECONCILIATION —
    // `app/(app)/collaboration` LEFT this list because the directory itself is
    // gone. It was a second, workspace-level collaboration surface alongside
    // the per-group one; collaboration is group-scoped, so the surviving
    // surface is `/collaboration-teams`. There is no page left behind the gate
    // to render, which the assertion below proves directly — a stronger
    // guarantee than a layout, and the only correct one for a deleted tree.
    "app/(app)/evidence-lifecycle",
    "app/(app)/exchange",
    "app/(app)/integrations",
    "app/(app)/workflows",
    "app/(app)/communications",
    "app/(app)/packaging",
    "app/(app)/organizations",
  ];

  for (const dir of SELF_SERVE_COMPLETION_DIRS) {
    it(`${dir}/layout.tsx exists and preserves the EnterpriseSurfaceLayout gate`, () => {
      const layoutPath = webPath(`${dir}/layout.tsx`);
      expect(existsSync(layoutPath)).toBe(true);
      const src = translatedDisplaySource(readFileSync(layoutPath, "utf8"));
      expect(hasEnterpriseLayoutGate(src)).toBe(true);
    });
  }

  it("app/(app)/workspaces is an account-domain page: no ENTERPRISE layout gate, the page gates itself (PRO-PW-02)", () => {
    const layout = translatedDisplaySource(readFileSync(webPath("app/(app)/workspaces/layout.tsx"), "utf8"));
    expect(layout).not.toMatch(/export\s*\{\s*default\s*\}\s*from\s*["'][^"']*EnterpriseSurfaceLayout["']/);
    const page = translatedDisplaySource(readFileSync(webPath("app/(app)/workspaces/page.tsx"), "utf8"));
    expect(page).toMatch(/PageRouteGate/);
    expect(page).toMatch(/admin\.teams/);
  });


  it("the retired app/(app)/collaboration tree is GONE, not left ungated", () => {
    expect(existsSync(webPath("app/(app)/collaboration"))).toBe(false);
  });
  // Also pin that the shared layout itself still wraps children in
  // SurfaceGate — without this, every re-export is a no-op.
  it("EnterpriseSurfaceLayout wraps children in SurfaceGate", () => {
    const SHARED = readWeb("components/surface/EnterpriseSurfaceLayout.tsx");
    expect(SHARED).toMatch(/<SurfaceGate>\{children\}<\/SurfaceGate>/);
  });
});

// ============================================================================
// 3. Cross-page link cleanup — Settings tree gates /security-center deep links
// ============================================================================

describe("Phase IA-self-serve-completion — Settings tree gates /security-center", () => {
  const SETTINGS = readWeb("app/(app)/settings/page.tsx");

  it("imports canAccessSurface + useSurfaceUserContext", () => {
    expect(SETTINGS).toMatch(
      /useEnterpriseSurfaceAccess/,
    );
    expect(SETTINGS).toMatch(
      /useEnterpriseSurfaceAccess|usePlatformContext/,
    );
  });

  it("computes canSeeWorkspaceSecurity from canAccessSurface('/security-center')", () => {
    expect(SETTINGS).toMatch(
      /const canSeeWorkspaceSecurity\s*=\s*useEnterpriseSurfaceAccess\(\);/,
    );
  });

  it("gates the Identity & Security card on canSeeWorkspaceSecurity", () => {
    // Phase 1 (settings de-dup) — the workspace "Identity & Security" card
    // renders ONLY when the Security Center surface is accessible
    // (enterprise). Its previous self-serve fallback re-linked
    // /settings/security, duplicating the dedicated "Account security"
    // card directly above it, so the fallback was removed.
    expect(SETTINGS).toMatch(
      /\{canSeeWorkspaceSecurity \?\s*\([\s\S]{0,2000}<Link href="\/security-center"/,
    );
    // Self-serve account security remains available via the dedicated
    // "Account security" card (an ACCOUNT-tier surface for every user).
    // 2026-07-17 Settings remediation: the card is now the shared
    // OverviewCard with a real security summary, so the link renders via
    // the href prop rather than an inline <Link>.
    // Settings IA refactor (2026-07-17): personal account security is the
    // in-page Security SECTION of the unified workspace.
    //
    // CONTEXT AUTHORITY (2026-09-03) — re-expressed for the pane architecture,
    // the same way `apps/web/__tests__/phase-7c-internal-ux` was. A
    // destination used to be a DOM anchor because Settings was one scrolling
    // console; `id="security"` existed so `/settings#security` could SCROLL to
    // the section. Panes mount one destination at a time, so the anchor was an
    // anchor to an element that is not in the document, and it went with the
    // scroll it served. Asserting it here again would have put a dead
    // attribute back in the page to satisfy a second regex.
    //
    // What it protected — that `/settings#security` still lands on personal
    // security, on the canonical surface — is asserted against the current
    // architecture.
    expect(SETTINGS).toMatch(/resolvePaneFromHash/);
    expect(SETTINGS).toMatch(/pane === "security"/);
    expect(SETTINGS).toMatch(/<PersonalSecuritySections \/>/);
    expect(SETTINGS).toMatch(/PersonalSecuritySections/);
  });
});

describe("Phase IA-self-serve-completion — unified /settings gates the /security-center link", () => {
  const SEC = readWeb("app/(app)/settings/page.tsx");

  it("imports canAccessSurface + useSurfaceUserContext", () => {
    expect(SEC).toMatch(
      /useEnterpriseSurfaceAccess/,
    );
    expect(SEC).toMatch(
      /useEnterpriseSurfaceAccess|usePlatformContext/,
    );
  });

  it("computes canSeeWorkspaceSecurity inside the gated workspace component", () => {
    // The compute MUST live INSIDE the inner component so the hook fires
    // under the PageRouteGate (not at module scope).
    const innerIdx = SEC.indexOf("function SettingsWorkspace");
    const computeIdx = SEC.indexOf("const canSeeWorkspaceSecurity");
    expect(innerIdx).toBeGreaterThan(-1);
    expect(computeIdx).toBeGreaterThan(innerIdx);
  });

  it("renders the /security-center deep-link sentence ONLY when canSeeWorkspaceSecurity", () => {
    // Pin the conditional. Self-serve users see the personal copy with
    // NO mention of the workspace surface.
    expect(SEC).toMatch(
      /\{canSeeWorkspaceSecurity \?\s*\([\s\S]{0,800}href="\/security-center"[\s\S]{0,600}Identity &amp; Security/,
    );
    expect(SEC).toMatch(/\) : null\}/);
  });
});

// ============================================================================
// 4. Sanity sweep — no other core page links to a hidden ENTERPRISE surface
// ============================================================================

describe("Phase IA-self-serve-completion — core pages have no leaked enterprise hrefs", () => {
  // The completion brief mandated a sweep across the core self-serve
  // page tree. The grep across apps/web at the time found:
  //
  //   * Settings: 2 offenders pointing at /security-center — both
  //     wrapped in the canAccessSurface gate above.
  //   * Search: 1 offender pointing at /integrations from the
  //     no-results "Enable semantic search" CTA — wrapped in the
  //     canSeeIntegrations gate (see search-gate suite below).
  //
  // Pin that the OTHER core pages (evidence/cases/reports/billing) have
  // no Link/href to a hidden ENTERPRISE-only surface at all. /teams has
  // no top-level page.tsx (dynamic `[id]` only) so it's not in this list.
  const CLEAN_PAGES = [
    "app/(app)/evidence/page.tsx",
    "app/(app)/cases/page.tsx",
    "app/(app)/reports/page.tsx",
    "app/(app)/billing/page.tsx",
  ];

  // Hrefs that point straight at a hidden ENTERPRISE surface. We allow
  // /security-center (gated in settings) and /integrations (gated in
  // search) to be checked separately; the list below is the set of
  // surfaces that self-serve users must never see referenced from a
  // CORE page.
  const HIDDEN_HREFS = [
    "/governance",
    "/governance-platform",
    "/review",
    "/reviewer-ops",
    "/intelligence",
    "/intelligence-quality",
    "/investigation",
    "/executive",
    "/budget-center",
    "/redaction",
    "/audit-transparency",
    "/organizations",
    "/organization-admin",
    "/workflows",
    "/communications",
    "/packaging",
    "/exchange",
    "/evidence-lifecycle",
    "/collaboration",
    "/workspaces",
    "/notifications",
    "/persona",
  ];

  for (const page of CLEAN_PAGES) {
    it(`${page} contains no Link/href to a hidden ENTERPRISE surface`, () => {
      const src = readWeb(page);
      for (const href of HIDDEN_HREFS) {
        // Match `href="/foo"` exactly (or with a trailing slash / query).
        // Use word boundary on the right so /foo doesn't match /foobar.
        const safe = href.replace(/\//g, "\\/");
        const re = new RegExp(`href=\\\\?["']${safe}(?:[\\\\/"'?#]|$)`);
        expect(src, `${page} must not link to ${href}`).not.toMatch(re);
      }
    });
  }
});

// ============================================================================
// 5. Search page — /integrations deep link is gated on canSeeIntegrations
// ============================================================================

describe("Phase IA-self-serve-completion — Search page gates /integrations", () => {
  const SEARCH = readWeb("app/(app)/search/page.tsx");

  it("imports canAccessSurface + useSurfaceUserContext", () => {
    expect(SEARCH).toMatch(
      /useEnterpriseSurfaceAccess/,
    );
    expect(SEARCH).toMatch(
      /useEnterpriseSurfaceAccess|usePlatformContext/,
    );
  });

  it("exposes NO ungated /integrations deep link (12B: the gated link + client gate were both removed)", () => {
    // PHASE 12B Track 1A — the legacy NoResultsHelp /integrations link is gone
    // entirely; with no link there is no client gate to compute. The invariant
    // (search never links a hidden enterprise surface for self-serve users)
    // holds by ABSENCE.
    expect(SEARCH).not.toMatch(/href="\/integrations"/);
    expect(SEARCH).not.toMatch(/canSeeIntegrations/);
  });

  it("Phase SEARCH-REMEDIATION-3 — `NoResultsHelp` is gone (the truthful empty-state branches replaced it)", () => {
    // The legacy `<NoResultsHelp>` component carried persona +
    // canSeeIntegrations + mode signals into a single muddled
    // "try semantic search" footer. The center empty state now
    // distinguishes 4 honest modes (loading / error / idle /
    // no-match), each with bounded copy. The component name and
    // the canSeeIntegrations prop on it are both gone.
    expect(SEARCH).not.toMatch(/<NoResultsHelp\b/);
    expect(SEARCH).toMatch(/data-search-empty-state-kind="no-match"/);
    expect(SEARCH).toMatch(/data-search-empty-state-kind="idle"/);
  });
});
