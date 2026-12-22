import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * Phase IA-self-serve-regression-fix — pin the three concrete UI
 * regressions the operator brief called out.
 *
 *   BUG 1 — `All Tools` was rendered in the production sidebar for every
 *           plan even though `/tools` is INTERNAL (notFound). Pin the
 *           `isPlatformAdmin` gate around the sidebar block AND the
 *           command-palette fallback target.
 *
 *   BUG 2 — `Invite teammate` on the self-serve Home opened a blank
 *           page because /teams/page.tsx wrapped content in
 *           `<PageRouteGate routeId="admin.teams">`. That routeId maps
 *           to /workspaces in the registry (requiredCapabilities:
 *           ["TEAM_VIEW"]) — a solo PRO user without a team has no
 *           TEAM_VIEW capability and saw the resolver denial panel.
 *           Pin that PageRouteGate is no longer used at /teams AND
 *           that FREE/PAYG never see the Invite teammate CTA.
 *
 *   BUG 3 — Reports page used the workspace-scoped /v1/reports/artifacts
 *           which 404s when the caller is not an ACTIVE TeamMember of
 *           the supplied teamId. Self-serve PERSONAL workspace
 *           bootstrap sometimes misses that membership row. Pin
 *           (a) the new user-scoped GET /v1/reports endpoint exists
 *           with proper safety filters and (b) the Reports page falls
 *           back to it on empty / 404.
 */

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function readWeb(rel: string): string {
  return translatedDisplaySource(readFileSync(
    fileURLToPath(new URL(`../../../apps/web/${rel}`, import.meta.url)),
    "utf8",
  ));
}
function readApi(rel: string): string {
  return translatedDisplaySource(readFileSync(
    fileURLToPath(new URL(`../${rel}`, import.meta.url)),
    "utf8",
  ));
}

// ============================================================================
// BUG 1 — All Tools gated to platform admins
// ============================================================================

describe("Phase IA-self-serve-regression-fix — BUG 1: All Tools visibility", () => {
  const SIDEBAR = readWeb("components/app-shell-v2/AppSidebarV2.tsx");
  const PALETTE = readWeb("components/navigation/CommandPalette.tsx");

  it("the All Tools sidebar group renders only for platform admins", () => {
    // `isPlatformAdmin ? (<div … data-sidebar-group="All Tools" …>…</div>) : null`
    expect(SIDEBAR).toMatch(
      /isPlatformAdmin \? \([\s\S]{0,500}data-sidebar-group="All Tools"/,
    );
    // The closing ternary right after the inline All Tools block
    // must be present — otherwise the group renders unconditionally.
    expect(SIDEBAR).toMatch(
      /data-sidebar-group="All Tools"[\s\S]{0,2000}\) : null\}/,
    );
  });

  it("`/tools` stays classified as INTERNAL with notFound direct-access policy", () => {
    const TIERS = readWeb("lib/surface/tiers.ts");
    expect(TIERS).toMatch(
      /pathPrefix:\s*"\/tools",\s*tier:\s*"INTERNAL",\s*directAccessPolicy:\s*"notFound"/,
    );
  });

  it("the command-palette fallback no longer pushes non-admins to /tools", () => {
    expect(PALETTE).not.toMatch(/router\.push\("\/tools"\)/);
    // TEAM-SPEC §3 (2026-11-23) — there is no fallback any more: a row the
    // actor cannot open is not listed, and an organization-gated row opens the
    // page's own explanation. The silent push to /home is gone.
    expect(PALETTE).not.toMatch(/router\.push\("\/home"\)/);
    expect(PALETTE).toMatch(/!access\.canLoad && access\.accessState !== "NEEDS_ORGANIZATION"/);
  });
});

// ============================================================================
// BUG 2 — Invite teammate + /teams render
// ============================================================================

describe("Phase IA-self-serve-regression-fix — BUG 2: Invite teammate + /teams", () => {
  const HOME = readWeb("components/home-experience/SelfServeHomeDashboard.tsx");
  // Phase 3 consolidation: the bare /teams landing page was deleted.
  // The workspace-admin landing content now lives in the shared
  // WorkspaceAdministrationHome component (rendered by /workspaces).
  const TEAMS = readWeb(
    "components/workspace-admin/WorkspaceAdministrationHome.tsx",
  );

  it("the onboarding checklist no longer carries an Invite-teammate step at all (Phase HOME-POLISH)", () => {
    // Phase HOME-POLISH retired intake/invite from onboarding entirely:
    // Getting Started is the four core workflow steps only (capture →
    // case → report → share verification). The historic blank-page CTA
    // cannot regress if the step does not exist.
    const VM = readWeb("components/home-experience/home-view-model.ts");
    expect(VM).not.toMatch(/invite_first_teammate/);
  });

  it("intake surfaces remain entitlement-gated on the SERVER projection (excluded plans never see them)", () => {
    // PHASE 12B Track 1A — the create-intake-link Workspace Priority and the
    // intake pipeline lock are gated by the SERVER-projected
    // features.intakeIncluded boolean, never a client plan-name check.
    const VM = readWeb("components/home-experience/home-view-model.ts");
    expect(VM).toMatch(/args\.intakeIncluded[\s\S]{0,200}create_intake_link/);
    expect(HOME).toMatch(/locked=\{!intakeIncluded\}/);
  });

  it("/teams/page.tsx no longer wraps content in JSX `<PageRouteGate routeId=\"admin.teams\">`", () => {
    // `admin.teams` maps to /workspaces and requires TEAM_VIEW.
    // A solo PRO user has no team → no TEAM_VIEW → denial panel.
    // The new landing relies on the surface-tier middleware
    // (PROFESSIONAL with redirect) instead, and renders an
    // explicit empty state for users with no teams.
    //
    // Strip JS comments before pattern matching so explanatory
    // comments that mention `<PageRouteGate>` (to document the
    // removal) don't trip the assertion. We only care about live
    // JSX usage + live imports.
    const stripped = TEAMS
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(stripped).not.toMatch(/<\s*PageRouteGate\b/);
    expect(stripped).not.toMatch(/import\s*\{[^}]*\bPageRouteGate\b[^}]*\}/);
  });

  it("the landing renders an explicit empty state for users with no orgs", () => {
    // Successor content: WorkspaceAdministrationHome renders a marked
    // empty-state block with guidance + a billing-reachable CTA path.
    expect(TEAMS).toMatch(/data-organizations-empty/);
    // TEAM-SPEC (2026-11-23) — the copy now explains that Team members are
    // invited into the owner's Personal Workspace (no "yet": organizations
    // come only with an Enterprise agreement).
    expect(TEAMS).toMatch(/You(?:'|&apos;)re not in any organizations\./);
    expect(TEAMS).toMatch(/href="\/billing"/);
  });

  it("the landing renders the org list when `useOrganizations()` returns entries", () => {
    expect(TEAMS).toMatch(/organizations\.map\(/);
    // PRO-T1C-05 (WS-ENT) — the governance link names the ORGANIZATION id,
    // not the workspace id the row carries.
    expect(TEAMS).toMatch(/href=\{`\/organizations\/\$\{organizationIdByWorkspace\.get\(org\.id\)\}`\}/);
  });
});

// ============================================================================
// BUG 3 — Reports list endpoint + page fallback
// ============================================================================

describe("Phase IA-self-serve-regression-fix — BUG 3: user-scoped reports", () => {
  it("the new reports.routes.ts file exists", () => {
    const path = fileURLToPath(
      new URL("../src/routes/reports.routes.ts", import.meta.url),
    );
    expect(existsSync(path)).toBe(true);
  });

  const ROUTE = readApi("src/routes/reports.routes.ts");

  it("declares GET /v1/reports gated by requireAuth", () => {
    expect(ROUTE).toMatch(/app\.get\(\s*"\/v1\/reports",\s*\{\s*preHandler:\s*requireAuth\s*\}/);
  });

  // ET-SEC-18 — each workspace is admitted by THE authorization decision
  // (not a bare ACTIVE row); the owner arm is bounded to legacy NULL-team
  // rows; there is no filter-dropping fallback query.
  it("scopes the evidence query to authorized workspaces + legacy caller-owned NULL-team rows (strict safety)", () => {
    expect(ROUTE).toMatch(/const LEGACY_OWNED = \{ AND: \[\{ ownerUserId: userId \}, \{ teamId: null \}\] \};/);
    expect(ROUTE).toMatch(/teamId:\s*\{\s*in:\s*readableTeamIds\s*\}/);
    expect(ROUTE).toMatch(/evaluateAuthorize\(req, \{\s*teamId: m\.teamId,\s*permission: "evidence\.read",/);
    expect(ROUTE).toMatch(/authorizeOrFail\(req, reply, \{\s*teamId: scopedTeamId,\s*permission: "evidence\.read",\s*antiEnumeration: true,/);
    // No unbounded owner arm, and exactly one evidence query.
    expect(ROUTE).not.toMatch(/OR:\s*\[\s*\{\s*ownerUserId:\s*userId\s*\}/);
    expect(ROUTE.match(/prisma\.evidence\.findMany\(/g)?.length).toBe(1);
    expect(ROUTE).not.toMatch(/fallbackWhere/);
  });

  it("applies the existing SIGNED/REPORTED status filter (no visibility widening)", () => {
    expect(ROUTE).toMatch(
      /status:\s*\{\s*in:\s*\[\s*"SIGNED",\s*"REPORTED"\s*\]\s*\}/,
    );
  });

  it("excludes soft-deleted evidence when the schema carries `deletedAt`", () => {
    expect(ROUTE).toMatch(/deletedAt:\s*null/);
  });

  it("never mints download URLs — page still routes downloads through the per-evidence endpoints", () => {
    // The new endpoint MUST NOT call any presign / download helper.
    expect(ROUTE).not.toMatch(/presignGetObject/);
    expect(ROUTE).not.toMatch(/headObject/);
    // It MUST NOT touch the workspace-scoped requireWorkspaceMember
    // (that function is the source of the 404 bug it's working around).
    expect(ROUTE).not.toMatch(/requireWorkspaceMember/);
  });

  it("is registered in server.ts so Fastify mounts the handler", () => {
    const SERVER = readApi("src/server.ts");
    expect(SERVER).toMatch(/import\s+registerReportsRoutes\s+from\s+["']\.\/routes\/reports\.routes\.js["']/);
    expect(SERVER).toMatch(/app\.register\(registerReportsRoutes\)/);
  });

  it("the Reports page falls back to /v1/reports when the workspace endpoint returns empty or 404", () => {
    const INDEX = readWeb("components/reports-experience/ReportsIndex.tsx");
    // The fallback helper is wired:
    expect(INDEX).toMatch(/tryUserScopedReports/);
    // Trigger 1: empty workspace result → recover via user-scoped.
    //
    // e9efd55 (2026-09-28) scoped the fallback to the SELECTED workspace: it
    // used to call `/v1/reports` with no workspace at all, which returned the
    // caller's reports from EVERY workspace under the one they had selected.
    // Both triggers must now pass the workspace, and the adapter must send it.
    expect(INDEX).toMatch(
      /envelope\.sections\.artifacts\.status === "ok"[\s\S]{0,200}items\.length === 0[\s\S]{0,400}tryUserScopedReports\(workspaceId\)/,
    );
    // Trigger 2: 404 from workspace endpoint → recover.
    expect(INDEX).toMatch(
      /e\.statusCode === 404[\s\S]{0,200}tryUserScopedReports\(workspaceId\)/,
    );
    // The fallback adapter calls GET /v1/reports, scoped to that workspace.
    // T-146 (stage F) — the adapter also carries the user-scoped list's own
    // page cursor when "Next" was pressed on that list; the workspace scope is
    // always first and always sent.
    expect(INDEX).toMatch(
      /apiFetch\(\s*`\/v1\/reports\?teamId=\$\{encodeURIComponent\(workspaceId\)\}(?:`|\$\{cursor \? `&cursor=\$\{encodeURIComponent\(cursor\)\}` : ""\}`)/,
    );
  });
});
