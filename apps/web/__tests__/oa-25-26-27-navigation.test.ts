import {caseDisplaySource} from "./case-display-source";
/**
 * OA-25 / OA-26 / OA-27 — entry points and section navigation.
 *
 *   OA-25  One clear "Platform admin" entry (account menu + palette + All
 *          Tools) for effective platform administrators only; an
 *          administrator whose session still owes its second factor is shown
 *          "verification required", never treated as a non-administrator.
 *   OA-26  /operations/quotas and /operations/batch-analysis are KEPT and
 *          CONNECTED (palette, All Tools, Billing, Operations sub-navigation)
 *          with their role and plan gates intact; "platform" wording on a
 *          per-account page is corrected; compatibility redirects stay.
 *   OA-27  /operations links to its sub-pages through one gated row;
 *          related enterprise tools sit behind one disclosure;
 *          /trust-center/status is offered inside an organization only.
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveAccountMenu, type AccountMenuInput } from "../lib/navigation/accountMenu";
import { ROUTE_REGISTRY } from "../lib/navigation/routeRegistry";
import { resolveRouteAccess } from "../lib/navigation/routeAccessResolver";
import {
  OPERATIONS_SECTION_PRIMARY,
  OPERATIONS_SECTION_RELATED,
  activeSectionNavKey,
  resolveOperationsSectionNavigation,
  type SectionNavActor,
} from "../lib/navigation/sectionNavigation";
import { orderPaletteCandidates, dedupeByDestination } from "../lib/navigation/paletteModel";
import type { CapabilityKey } from "../lib/platform-context/types";
import { APP_SHELL_COPY } from "@proovra/shared/i18n";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => caseDisplaySource(readFileSync(resolve(APP_ROOT, rel), "utf8"));
const route = (id: string) => {
  const r = ROUTE_REGISTRY.find((x) => x.id === id);
  assert.ok(r, `registry entry ${id}`);
  return r!;
};

function menuInput(overrides: Partial<AccountMenuInput> = {}): AccountMenuInput {
  return {
    capabilities: { ACCOUNT_SETTINGS_VIEW: true, ACCOUNT_BILLING_VIEW: true },
    isPlatformAdmin: false,
    activeSpace: { type: "PERSONAL", id: "personal-1" },
    personalSpace: { id: "personal-1", status: "active" },
    organizations: [],
    accountPlan: "FREE",
    contextOptions: null,
    ...overrides,
  };
}

function actor(overrides: Partial<SectionNavActor> = {}): SectionNavActor {
  return {
    activeSpaceType: "PERSONAL",
    isPlatformAdmin: false,
    capabilities: {},
    accountPlan: "PRO",
    isEnterpriseWorkspace: false,
    planFeatures: {},
    workspace: { id: "ws-1", status: "active" },
    personalSpace: { id: "ws-1", status: "active" },
    ...overrides,
  };
}

const caps = (...keys: CapabilityKey[]): Partial<Record<CapabilityKey, boolean>> =>
  Object.fromEntries(keys.map((k) => [k, true]));

/** What the palette would list for a query, for one actor (CommandPalette's own filter). */
function paletteHrefs(a: SectionNavActor, query: string): string[] {
  const candidates = ROUTE_REGISTRY.flatMap((r) => {
    const access = resolveRouteAccess({ ...a, route: r });
    if (!access.canSeeNav || !r.commandPaletteVisible || /[:[]/.test(r.href)) return [];
    if (!access.canLoad && access.accessState !== "NEEDS_ORGANIZATION") return [];
    return [{ route: r, canLoad: access.canLoad, item: { route: r } }];
  });
  return dedupeByDestination(orderPaletteCandidates(candidates, query).map((c) => c.item)).map(
    (i) => i.route.href,
  );
}

// ---------------------------------------------------------------------------
// OA-25
// ---------------------------------------------------------------------------

test("OA-25 — a platform administrator gets ONE Platform admin item, in its own section", () => {
  const menu = resolveAccountMenu(menuInput({ isPlatformAdmin: true }));
  assert.deepEqual(
    menu.platform.map((i) => [i.id, i.href, i.label]),
    [["platform.admin", "/admin", "Platform admin"]],
  );
  // Tenant and platform administration are distinct: the item is not in the
  // account or organization sections.
  for (const section of [menu.account, menu.organization, menu.support]) {
    assert.ok(!section.some((i) => i.href === "/admin" || i.id === "platform.admin"));
  }
  assert.equal(menu.platform[0].state, undefined, "no statement about verification → plain item");
});

test("OA-25 — nobody else gets the item, whatever else they hold", () => {
  const org = { id: "org-ws", name: "Org", displayName: "Org", role: "OWNER" as const, membershipStatus: "ACTIVE" as const };
  const variants: Array<Partial<AccountMenuInput>> = [
    {},
    { accountPlan: "ENTERPRISE", organizations: [org], activeSpace: { type: "ORGANIZATION", id: "org-ws" } },
    // A capability map claiming PLATFORM_ADMIN without the server's flag does not grant it.
    { capabilities: { PLATFORM_ADMIN: true, ACCOUNT_SETTINGS_VIEW: true } as Partial<Record<CapabilityKey, boolean>> },
    // A verification statement alone does not grant it either.
    { platformAdminVerification: "VERIFIED" },
    { platformAdminVerification: "REQUIRED" },
  ];
  for (const v of variants) {
    assert.deepEqual(resolveAccountMenu(menuInput(v)).platform, [], JSON.stringify(v));
  }
});

test("OA-25 — an administrator who still owes the second factor keeps the item, marked verification required", () => {
  const menu = resolveAccountMenu(
    menuInput({ isPlatformAdmin: true, platformAdminVerification: "REQUIRED" }),
  );
  assert.equal(menu.platform.length, 1, "still an administrator: the item stays");
  assert.equal(menu.platform[0].state, "VERIFICATION_REQUIRED");
  assert.equal(menu.platform[0].note, "Verification required");
  const verified = resolveAccountMenu(
    menuInput({ isPlatformAdmin: true, platformAdminVerification: "VERIFIED" }),
  );
  assert.equal(verified.platform[0].state, undefined);
});

test("OA-25 — the registry offers /admin in the palette and All Tools, to administrators only", () => {
  const r = route("platform.admin");
  assert.equal(r.commandPaletteVisible, true);
  assert.equal(r.allToolsVisible, true);
  assert.equal(r.sidebarEligible, false, "an account-menu item, not a sidebar item");
  assert.equal(r.requiredActiveSpace, "PLATFORM_ADMIN");

  const admin = actor({ isPlatformAdmin: true });
  assert.equal(paletteHrefs(admin, "platform admin")[0], "/admin", "typing its name finds it first");
  assert.ok(paletteHrefs(admin, "control center").includes("/admin"));

  for (const a of [
    actor(),
    actor({ activeSpaceType: "ORGANIZATION", isEnterpriseWorkspace: true, capabilities: caps("GOVERNANCE_VIEW", "OPERATIONS_VIEW") }),
  ]) {
    for (const q of ["platform admin", "control center", "admin"]) {
      assert.ok(!paletteHrefs(a, q).some((h) => h === "/admin" || h.startsWith("/admin/")), q);
    }
  }
});

test("OA-25 — the toolbar renders the platform section as a labelled group of menu items and reads the context fields", () => {
  const src = read("components/app-shell-v2/AppAccountToolbar.tsx");
  assert.match(src, /data-account-menu-section="platform"[\s\S]{0,200}role="group"[\s\S]{0,200}aria-label=\{t\("shellMenuPlatformSection"\)/);
  const block = src.slice(src.indexOf('data-account-menu-section="platform"'));
  assert.match(block.slice(0, 2500), /role="menuitem"/, "reachable by the menu's arrow-key handling");
  assert.match(block.slice(0, 2500), /aria-label=\{note \? `\$\{label\}, \$\{note\}` : undefined\}/, "the state is in the accessible name");
  // Visibility comes from the envelope's platform.isPlatformAdmin; the label state from the optional field.
  assert.match(src, /isPlatformAdmin: envelope\?\.platform\.isPlatformAdmin === true/);
  assert.match(src, /platformAdminVerification: envelope\?\.platform\.adminSessionVerification \?\? null/);
  assert.match(src, /"platform\.admin": "shellMenuPlatformAdmin"/);

  const palette = read("components/navigation/CommandPalette.tsx");
  assert.match(palette, /item\.route\.id === "platform\.admin" &&\s*envelope\?\.platform\?\.adminSessionVerification === "REQUIRED"/);
});

test("OA-25 — every locale names the entry, its section and the state", () => {
  const copy = APP_SHELL_COPY as Record<string, Record<string, string>>;
  for (const [locale, dict] of Object.entries(copy)) {
    for (const key of ["shellMenuPlatformAdmin", "shellMenuPlatformSection", "shellMenuVerificationRequired"]) {
      assert.ok(typeof dict[key] === "string" && dict[key].length > 0, `${locale}.${key}`);
    }
  }
});

test("OA-25 — the API derives the label from the admin gate's own verification state, for administrators only", () => {
  const root = resolve(APP_ROOT, "..", "..");
  const routes = caseDisplaySource(readFileSync(resolve(root, "services/api/src/routes/platform-context.routes.ts"), "utf8"));
  // One authority: the routes hand the builder the session facts the admin
  // gate itself judges (second-factor instant, session id) — on both the
  // context read and the switch answer — and no second predicate.
  assert.equal((routes.match(/session: \{\s*mfaAtSec:/g) ?? []).length, 2, "both the context read and the switch answer state it");
  assert.doesNotMatch(routes, /adminSessionSecondFactorVerified/);
  const service = caseDisplaySource(readFileSync(
    resolve(root, "services/api/src/services/platform-context/platform-context.service.ts"),
    "utf8",
  ));
  assert.doesNotMatch(service, /adminSessionSecondFactorVerified/);
  assert.match(
    service,
    /adminSessionVerification:\s*adminVerification == null \? null : adminVerification === "verified" \? "VERIFIED" : "REQUIRED"/,
  );
});

// ---------------------------------------------------------------------------
// OA-26
// ---------------------------------------------------------------------------

const PRO = actor({ capabilities: caps("DASHBOARD_VIEW"), planFeatures: { professionalSurfacesIncluded: true } });
const FREE = actor({ accountPlan: "FREE", capabilities: caps("DASHBOARD_VIEW"), planFeatures: { professionalSurfacesIncluded: false } });

test("OA-26 — Quotas and Batch analysis are kept, palette- and All-Tools-visible, with role and plan gates", () => {
  for (const id of ["dashboard.quotas", "dashboard.batch_analysis"]) {
    const r = route(id);
    assert.equal(r.commandPaletteVisible, true, id);
    assert.equal(r.allToolsVisible, true, id);
    assert.equal(r.sidebarEligible, false, id);
    assert.deepEqual([...r.requiredCapabilities], ["DASHBOARD_VIEW"], `${id} role gate unchanged`);
    assert.equal(r.requiredPlanFeature, "professionalSurfacesIncluded", `${id} plan gate (the tier rule's boolean)`);
  }
  assert.equal(route("dashboard.quotas").href, "/operations/quotas");
  assert.equal(route("dashboard.batch_analysis").href, "/operations/batch-analysis");
});

test("OA-26 — the palette finds them for an entitled user and not for a Free or capability-less one", () => {
  assert.ok(paletteHrefs(PRO, "quota").includes("/operations/quotas"));
  assert.ok(paletteHrefs(PRO, "batch").includes("/operations/batch-analysis"));
  for (const a of [FREE, actor({ planFeatures: { professionalSurfacesIncluded: true } })]) {
    assert.ok(!paletteHrefs(a, "quota").includes("/operations/quotas"));
    assert.ok(!paletteHrefs(a, "batch").includes("/operations/batch-analysis"));
  }
  // One row per destination.
  assert.equal(paletteHrefs(PRO, "quota").filter((h) => h === "/operations/quotas").length, 1);
});

test("OA-26 — the tier rule still decides a direct visit, and the legacy URLs still redirect", () => {
  const tiers = read("lib/surface/tiers.ts");
  assert.match(tiers, /pathPrefix: "\/operations\/quotas", tier: "PROFESSIONAL", directAccessPolicy: "forbidden"/);
  // PRA-B-14 — batch analysis tells a Free deep link why, as quotas does.
  assert.match(tiers, /pathPrefix: "\/operations\/batch-analysis", tier: "PROFESSIONAL", directAccessPolicy: "forbidden"/);
  const next = read("next.config.js");
  assert.match(next, /source:\s*["']\/dashboard\/quotas["'][\s\S]{0,200}destination:\s*["']\/operations\/quotas["']/);
  assert.match(next, /source:\s*["']\/dashboard\/batch-analysis["'][\s\S]{0,200}destination:\s*["']\/operations\/batch-analysis["']/);
});

test("OA-26 / PRA-B-13 — the quota page is neither a platform view nor a per-account one: it is the workspace's", () => {
  const src = read("app/(app)/operations/quotas/page.tsx");
  assert.doesNotMatch(src, /title="Monitor platform usage/);
  assert.match(src, /title="Monitor this workspace's usage and"/);
  assert.match(src, /It is not a platform-wide view\./);
  // PRA-B-13 — the API answers for the proven workspace (everyone's activity
  // in it); only the batch-job figures are the caller's own.
  assert.doesNotMatch(src, /does not show other people/);
  assert.match(src, /Batch job figures are your own/);
  assert.match(src, /apiFetch\("\/v1\/quotas"\)/);
  for (const id of ["dashboard.quotas", "dashboard.batch_analysis"]) {
    assert.doesNotMatch(route(id).description, /platform(?!-wide view)/i);
  }
});

test("OA-26 — Billing links to the caller's usage through the gated renderer", () => {
  const src = read("app/(app)/billing/page.tsx");
  assert.match(src, /<RelatedToolLinks\s+label="Usage"\s+testId="billing-usage"\s+entries=\{BILLING_USAGE_LINKS\}/);
  assert.match(src, /routeId: "dashboard\.quotas"/);
});

// ---------------------------------------------------------------------------
// OA-27
// ---------------------------------------------------------------------------

test("OA-27 — every Operations sub-navigation entry names a real registry route", () => {
  for (const e of [...OPERATIONS_SECTION_PRIMARY, ...OPERATIONS_SECTION_RELATED]) {
    route(e.routeId);
  }
  assert.deepEqual(
    OPERATIONS_SECTION_PRIMARY.map((e) => e.routeId),
    [
      "workspace.operations",
      "workspace.operations_health",
      "operations.reliability",
      "operations.automation",
      "operations.analytics",
      "dashboard.quotas",
      "dashboard.batch_analysis",
    ],
  );
});

test("OA-27 — the row offers exactly what the actor's role and plan load", () => {
  // A Personal Pro operator: operations + health + their own usage pages; no
  // organization-only consoles, no related enterprise tools.
  const pro = resolveOperationsSectionNavigation(
    actor({
      capabilities: caps("OPERATIONS_VIEW", "WORKSPACE_HEALTH_VIEW", "DASHBOARD_VIEW"),
      planFeatures: { professionalSurfacesIncluded: true },
    }),
  );
  const proHrefs = pro.primary.map((i) => i.href);
  assert.ok(proHrefs.includes("/operations/health"));
  assert.ok(proHrefs.includes("/operations/quotas"));
  assert.ok(proHrefs.includes("/operations/batch-analysis"));
  for (const h of ["/operations/reliability", "/operations/automation", "/operations/analytics"]) {
    assert.ok(!proHrefs.includes(h), `${h} is organization-only`);
  }
  assert.ok(!pro.related.some((i) => i.href === "/trust-center/status"), "status is for organizations");
  assert.ok(!pro.related.some((i) => ["/budget-center", "/executive", "/intelligence-quality"].includes(i.href)));

  // Every offered link is one the resolver loads and shows — nothing wider.
  const everyActor = [
    actor(),
    actor({ accountPlan: "FREE", capabilities: caps("DASHBOARD_VIEW"), planFeatures: { professionalSurfacesIncluded: false } }),
    actor({
      activeSpaceType: "ORGANIZATION",
      isEnterpriseWorkspace: true,
      capabilities: caps("OPERATIONS_VIEW", "OPERATIONS_SUPPRESS", "WORKSPACE_HEALTH_VIEW", "AUTOMATION_VIEW", "ANALYTICS_VIEW", "GOVERNANCE_VIEW", "DASHBOARD_VIEW"),
      planFeatures: { professionalSurfacesIncluded: true },
    }),
    actor({ activeSpaceType: "ORGANIZATION", isEnterpriseWorkspace: true, capabilities: caps("OPERATIONS_VIEW") }),
  ];
  for (const a of everyActor) {
    const nav = resolveOperationsSectionNavigation(a);
    const all = [...nav.primary, ...nav.related];
    assert.equal(new Set(all.map((i) => i.href)).size, all.length, "no destination twice");
    for (const item of all) {
      const access = resolveRouteAccess({ ...a, route: route(item.routeId) });
      assert.ok(access.canLoad && access.canSeeNav, `${item.href} offered but not loadable`);
    }
  }

  // Free with no operations capability: nothing to navigate between.
  const free = resolveOperationsSectionNavigation(everyActor[1]);
  assert.ok(!free.primary.some((i) => i.href.startsWith("/operations/quotas") || i.href.startsWith("/operations/batch")));
});

test("OA-27 — an Enterprise organization operator reaches the consoles; related tools stay in the second group", () => {
  const nav = resolveOperationsSectionNavigation(
    actor({
      activeSpaceType: "ORGANIZATION",
      isEnterpriseWorkspace: true,
      capabilities: caps("OPERATIONS_VIEW", "OPERATIONS_SUPPRESS", "WORKSPACE_HEALTH_VIEW", "AUTOMATION_VIEW", "ANALYTICS_VIEW", "GOVERNANCE_VIEW"),
      planFeatures: {},
    }),
  );
  const primary = nav.primary.map((i) => i.href);
  for (const h of ["/operations", "/operations/health", "/operations/reliability", "/operations/automation", "/operations/analytics"]) {
    assert.ok(primary.includes(h), h);
  }
  assert.ok(nav.related.some((i) => i.href === "/trust-center/status"), "status offered inside an organization");
  for (const item of nav.related) assert.ok(!primary.includes(item.href));
  // No label in the section claims the platform.
  for (const item of [...nav.primary, ...nav.related]) {
    assert.doesNotMatch(item.label, /platform/i, item.label);
  }
  assert.equal(activeSectionNavKey(nav.primary, "/operations/health"), "health");
  assert.equal(activeSectionNavKey(nav.primary, "/operations"), "overview");
  assert.equal(activeSectionNavKey(nav.primary, "/operations/"), "overview");
});

test("OA-27 — the row is mounted once for the section, as a named landmark of real links", () => {
  const layout = read("app/(app)/operations/layout.tsx");
  assert.match(layout, /<OperationsSubNav \/>\s*\{children\}/);
  assert.doesNotMatch(layout, /<PageRouteGate/, "the layout gates nothing; each page keeps its own gate");
  const view = read("components/navigation/SectionSubNav.tsx");
  assert.match(view, /<nav\s+aria-label=\{label\}/);
  assert.match(view, /label="Operations sections"/);
  assert.match(view, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(view, /<details data-section-subnav-related/);
  assert.match(view, /<summary/);
});

test("OA-27 — /trust-center/status keeps its documentation gate and its organization link", () => {
  assert.match(read("app/(app)/trust-center/status/page.tsx"), /<PageRouteGate routeId="workspace\.trust_center">/);
  const r = route("workspace.trust_center");
  assert.equal(r.commandPaletteVisible, false);
  assert.equal(r.sidebarEligible, false);
  assert.match(read("app/(app)/organizations/[id]/admin/trust/page.tsx"), /href="\/trust-center\/status"/);
  const entry = OPERATIONS_SECTION_RELATED.find((e) => e.href === "/trust-center/status");
  assert.equal(entry?.organizationOnly, true);
});
