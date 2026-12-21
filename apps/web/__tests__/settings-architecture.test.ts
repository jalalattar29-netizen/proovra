import {caseDisplaySource} from "./case-display-source";
/**
 * Settings IA remediation contracts (2026-07-16).
 *
 * RUNTIME tests execute the canonical settings UI-context resolver across
 * the full persona/plan/role matrix (personal Free/PAYG/Pro, Team org
 * member/admin, Enterprise reviewer/admin/owner). Source contracts pin the
 * wiring that has no executable form (compact overview, MFA flow wiring,
 * light design tokens, route registration).
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  deriveSettingsUiContext,
  type SettingsUiContextInput,
} from "../lib/settings/settingsUiContext";
import { resolveSettingsNavigation } from "../lib/settings/settingsNavigation";
import { getRouteDefinition } from "../lib/navigation/routeRegistry";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => caseDisplaySource(readFileSync(resolve(APP_ROOT, rel), "utf8"));

/** Strip comments — a prose mention of a retired pattern is not a usage. */
const code = (text: string) =>
  text.replace(/[/][*][^]*?[*][/]/g, "").replace(/^[\s]*[/][/].*$/gm, "");

// ---------------------------------------------------------------------------
// Persona fixtures
// ---------------------------------------------------------------------------

// Canonical AI allowances per plan (mirrors PLAN_CAPABILITIES).
const AI_OPS: Record<string, number | null> = {
  FREE: 0,
  PAYG: 50,
  PRO: 100,
  TEAM: 500,
  ENTERPRISE: null,
};

function personal(plan: string): SettingsUiContextInput {
  return {
    activeSpace: { type: "PERSONAL", id: "p-1", displayName: "Personal Space" },
    workspacePlan: plan,
    accountPlan: plan,
    // PHASE 12 POINT 4 STEP 1 — SERVER capability projections. A personal
    // space owner holds both; the enterprise flag is server-derived.
    canManageBilling: true,
    canManageWorkspaceSettings: true,
    isEnterpriseWorkspace: false,
    organizations: [],
    planFeatures: {
      reviewerOperationsIncluded: false,
      aiAssistanceMonthlyOperations: AI_OPS[plan] ?? 0,
    },
  };
}

function orgMember(
  plan: string,
  role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER",
  opts: { reviewer?: boolean } = {},
): SettingsUiContextInput {
  return {
    activeSpace: { type: "ORGANIZATION", id: "o-1", displayName: "Acme Legal" },
    workspacePlan: plan,
    accountPlan: "FREE", // personal entitlement stays FREE — the org plan must win
    // PHASE 12 POINT 4 STEP 1 — the SERVER grants BILLING_MANAGE /
    // SETTINGS_MANAGE to OWNER+ADMIN exactly; mirror that projection here
    // instead of letting the resolver re-derive it from .
    canManageBilling: role === "OWNER" || role === "ADMIN",
    canManageWorkspaceSettings: role === "OWNER" || role === "ADMIN",
    isEnterpriseWorkspace: plan === "ENTERPRISE",
    organizations: [
      {
        id: "o-1",
        name: "Acme Legal",
        membershipStatus: "ACTIVE",
        role,
        plan,
      },
    ],
    planFeatures: {
      reviewerOperationsIncluded: opts.reviewer ?? true,
      aiAssistanceMonthlyOperations: AI_OPS[plan] ?? null,
    },
  };
}

// ---------------------------------------------------------------------------
// RUNTIME — universal account sections are never gated
// ---------------------------------------------------------------------------

test("profile/security/preferences/privacy are universal in every context", () => {
  const contexts = [
    personal("FREE"),
    personal("PAYG"),
    personal("PRO"),
    orgMember("TEAM", "MEMBER"),
    orgMember("TEAM", "ADMIN"),
    orgMember("ENTERPRISE", "MEMBER"),
    orgMember("ENTERPRISE", "ADMIN"),
    orgMember("ENTERPRISE", "OWNER"),
  ];
  for (const c of contexts) {
    const ui = deriveSettingsUiContext(c);
    assert.equal(ui.showProfile, true);
    assert.equal(ui.showSecurity, true);
    assert.equal(ui.showPreferences, true);
    assert.equal(ui.showPrivacy, true);
    assert.equal(ui.showNotifications, true);
  }
});

// ---------------------------------------------------------------------------
// RUNTIME — billing context matrix (§11)
// ---------------------------------------------------------------------------

test("personal Free/PAYG/Pro users see a clearly-labeled personal plan", () => {
  for (const plan of ["FREE", "PAYG", "PRO"]) {
    const ui = deriveSettingsUiContext(personal(plan));
    assert.equal(ui.billing.contextType, "personal");
    assert.equal(ui.billing.displayPlan, plan);
    assert.equal(ui.billing.scopeLabel, "Personal plan");
    assert.equal(ui.billing.canManageBilling, true);
    assert.equal(ui.billing.billingHref, "/billing");
  }
});

test("a TEAM org MEMBER sees the ORG plan as managed — never their personal FREE", () => {
  const ui = deriveSettingsUiContext(orgMember("TEAM", "MEMBER"));
  assert.equal(ui.billing.contextType, "organization");
  assert.equal(ui.billing.displayPlan, "TEAM", "org plan, not personal FREE");
  assert.equal(ui.billing.canManageBilling, false);
  assert.equal(ui.billing.billingHref, null, "no billing action for members");
  assert.equal(ui.billing.managedByOrgName, "Acme Legal");
});

test("a TEAM org ADMIN gets the billing action for the organization", () => {
  const ui = deriveSettingsUiContext(orgMember("TEAM", "ADMIN"));
  assert.equal(ui.billing.canManageBilling, true);
  assert.equal(ui.billing.billingHref, "/billing");
});

test("ENTERPRISE reads as a managed contract with NO self-service upgrade CTA", () => {
  for (const role of ["MEMBER", "ADMIN", "OWNER"] as const) {
    const ui = deriveSettingsUiContext(orgMember("ENTERPRISE", role));
    assert.equal(ui.billing.contextType, "enterprise-contract");
    assert.equal(ui.billing.displayPlan, "ENTERPRISE");
    assert.equal(ui.billing.billingHref, null, `${role}: contract-managed, no CTA`);
  }
});

// ---------------------------------------------------------------------------
// RUNTIME — org admin boundary (§13)
// ---------------------------------------------------------------------------

test("org admin links show only for ACTIVE org OWNER/ADMIN of the active org", () => {
  assert.equal(deriveSettingsUiContext(personal("PRO")).showOrgAdminLinks, false);
  assert.equal(
    deriveSettingsUiContext(orgMember("TEAM", "MEMBER")).showOrgAdminLinks,
    false,
  );
  assert.equal(
    deriveSettingsUiContext(orgMember("TEAM", "VIEWER")).showOrgAdminLinks,
    false,
  );
  const admin = deriveSettingsUiContext(orgMember("ENTERPRISE", "ADMIN"));
  assert.equal(admin.showOrgAdminLinks, true);
  assert.equal(admin.orgAdminOrgId, "o-1");
  const owner = deriveSettingsUiContext(orgMember("TEAM", "OWNER"));
  assert.equal(owner.showOrgAdminLinks, true);
});

test("reviewer-criteria card is entitlement-gated; AI card follows the plan allowance", () => {
  // 2026-07-17 remediation §10 — a personal FREE plan includes NO AI
  // assistance (allowance 0), so no AI card renders. Included plans and
  // every organization workspace keep the surface.
  const free = deriveSettingsUiContext(personal("FREE"));
  assert.equal(free.showReviewerCriteria, false);
  assert.equal(free.showAiSettings, false);
  assert.equal(deriveSettingsUiContext(personal("PAYG")).showAiSettings, true);
  assert.equal(deriveSettingsUiContext(personal("PRO")).showAiSettings, true);
  const team = deriveSettingsUiContext(orgMember("TEAM", "MEMBER", { reviewer: true }));
  assert.equal(team.showReviewerCriteria, true);
  assert.equal(team.showAiSettings, true);
  assert.equal(
    deriveSettingsUiContext(orgMember("ENTERPRISE", "MEMBER")).showAiSettings,
    true,
  );
});

// ---------------------------------------------------------------------------
// Source contracts — overview is compact + honest
// ---------------------------------------------------------------------------

const OVERVIEW = read("app/(app)/settings/page.tsx");
const SECURITY = read("app/(app)/security-center/components/PersonalSecuritySections.tsx");
const REGISTRY = read("lib/navigation/routeRegistry.ts");

// 2026-07-17 IA refactor — /settings is now the SINGLE unified settings
// workspace: the former child pages are in-page SECTIONS reached by
// anchors + a scrollspy sidebar; the old summary/link cards are gone.

test("the shell renders ONE pane at a time, from a resolved map", () => {
  // The scroll is gone. It mounted every domain for everyone on every visit —
  // profile, security, preferences, notifications, AI, privacy, billing and
  // seven capability matrices — and anchored between them with a scrollspy.
  assert.doesNotMatch(OVERVIEW, /IntersectionObserver/);
  assert.doesNotMatch(OVERVIEW, /scrollIntoView\(\{ behavior: "smooth"/);
  assert.doesNotMatch(OVERVIEW, /data-cc-settings-quick-actions/);

  // What replaced it: a map resolved once, and a pane chosen from it.
  assert.match(OVERVIEW, /resolveSettingsNavigation/);
  assert.match(OVERVIEW, /resolvePaneFromHash/);
  assert.match(OVERVIEW, /<SettingsNav model=\{model\}/);

  // Every section component the scroll mounted is still mounted — by a pane.
  for (const section of [
    "OverviewSection",
    "PreferencesSection",
    "PersonalSecuritySections",
    "NotificationsSection",
    "AiSection",
    "PrivacySection",
    "BillingSection",
    "RolesSection",
  ]) {
    assert.match(OVERVIEW, new RegExp(section), `${section} lost its home`);
  }

  // Still one route. The child routes were not resurrected.
  assert.doesNotMatch(OVERVIEW, /href="\/settings\/profile"/);
  assert.doesNotMatch(OVERVIEW, /href="\/settings\/security"/);
});

test("the navigation model is the canonical resolver's answer, not the page's", () => {
  const NAV = read("lib/settings/settingsNavigation.ts");
  // Every real destination is gated by the same resolver the sidebar and the
  // account menu use, reading the same server-projected capabilities.
  assert.match(NAV, /resolveRouteAccess/);
  assert.match(NAV, /\.canLoad/);
  // No role-name comparison and no plan-string comparison anywhere — those are
  // exactly the two shortcuts that drift away from what the backend enforces.
  assert.doesNotMatch(code(NAV), /role === "|=== "OWNER"|=== "ADMIN"/);
  assert.doesNotMatch(code(NAV), /plan === "|"ENTERPRISE"/);
  // Enterprise surfaces read the server-projected flag, not a plan name.
  assert.match(NAV, /isEnterpriseWorkspace/);
  // Fails closed: an absent capability is not a granted one.
  assert.match(NAV, /capabilities\?\.\[capability\] === true/);
});

test("the capability matrix is NOT on the landing pane", () => {
  // §47, and the single most important content constraint of the redesign.
  const ROLES = read("app/(app)/settings/_sections/RolesSection.tsx");
  // The matrix renders only when its disclosure is open.
  assert.match(ROLES, /const \[matrixOpen, setMatrixOpen\] = useState\(false\)/);
  assert.match(ROLES, /aria-expanded=\{matrixOpen\}/);
  assert.match(ROLES, /\{matrixOpen \? \(/);
  assert.match(ROLES, /data-cc-roles-matrix-toggle/);
  // And the summaries above it are COUNTED from the server's own catalog
  // rather than described by hand — a hand-written role description drifts.
  assert.match(ROLES, /data-cc-roles-summary-role/);
  assert.match(ROLES, /cap\.roles\.includes\(role\.id\)/);

  // Roles is a pane of its own; the landing pane does not mount it.
  // Roles is a pane of its own; the landing branch does not mount it.
  const landing = OVERVIEW.slice(
    OVERVIEW.indexOf('pane === "overview"'),
    OVERVIEW.indexOf('pane === "security"'),
  );
  assert.ok(landing.length > 0, "the landing branch must be findable");
  assert.doesNotMatch(landing, /RolesSection/);
});

test("workspace has no legal-document dump and no fake session status", () => {
  assert.doesNotMatch(OVERVIEW, /LEGAL_LINKS/);
  assert.doesNotMatch(OVERVIEW, /data-retention/);
  assert.doesNotMatch(OVERVIEW, /Abuse reporting/i);
  assert.doesNotMatch(OVERVIEW, />Active</);
});

test("billing summary is context-aware (resolver-driven), not a hardcoded personal plan", () => {
  const BILLING_SECTION = read("app/(app)/settings/_sections/BillingSection.tsx");
  assert.match(OVERVIEW, /deriveSettingsUiContext/);
  assert.match(BILLING_SECTION, /data-cc-billing-context=\{ui\.billing\.contextType\}/);
  assert.doesNotMatch(BILLING_SECTION, /\/v1\/billing\/status/);
  // Managing billing stays on /billing via the explicit action.
  assert.match(BILLING_SECTION, /data-cc-open-billing/);
});

// ---------------------------------------------------------------------------
// Source contracts — MFA management wiring (§2)
// ---------------------------------------------------------------------------

test("MFA management is wired to the canonical /v1/identity/mfa API family", () => {
  assert.match(SECURITY, /\/v1\/identity\/mfa\/factors/);
  assert.match(SECURITY, /\/v1\/identity\/mfa\/enroll\/start/);
  assert.match(SECURITY, /\/v1\/identity\/mfa\/enroll\/verify/);
  assert.match(SECURITY, /\/v1\/identity\/mfa\/recovery-codes\/regenerate/);
});

test("MFA enrollment shows a QR code AND an accessible manual secret", () => {
  assert.match(SECURITY, /QRCodeSVG/);
  assert.match(SECURITY, /data-cc-mfa-manual-secret/);
});

test("recovery codes are one-time with explicit acknowledgement before dismissal", () => {
  assert.match(SECURITY, /never be shown again/);
  assert.match(SECURITY, /data-cc-mfa-codes-acknowledge/);
  // Done button is disabled until the user acknowledges saving the codes.
  assert.match(SECURITY, /disabled=\{!codesAcknowledged\}/);
});

test("factor removal and code regeneration require confirmation", () => {
  assert.match(SECURITY, /Remove two-factor authentication\?/);
  assert.match(SECURITY, /Regenerate recovery codes\?/);
});

test("the dead 'Account → Two-factor' instruction is gone repo-wide", () => {
  const securityCenter = read("app/(app)/security-center/page.tsx");
  assert.doesNotMatch(securityCenter, /Account →\s*\n?\s*Two-factor\)/);
  // 2026-07-17 IA refactor — personal security is the Security section
  // of the unified Settings workspace.
  assert.match(securityCenter, /Settings → Security/);
});

// ---------------------------------------------------------------------------
// Source contracts — visual system remediation (§3)
// ---------------------------------------------------------------------------

test("no dark-theme constants remain in the personal security sections", () => {
  assert.doesNotMatch(SECURITY, /rgba\(0,0,0,0\.30\)/);
  assert.doesNotMatch(SECURITY, /#dce1de/);
  assert.doesNotMatch(SECURITY, /rgba\(220,225,222/);
  // Canonical light tokens are in use.
  assert.match(SECURITY, /var\(--ink-primary/);
  assert.match(SECURITY, /var\(--ink-secondary/);
});

test("sessions UX: revoke-others only renders when other sessions exist; empty state is honest", () => {
  assert.match(SECURITY, /others\.length > 0 \? \(/);
  assert.doesNotMatch(SECURITY, /No active sessions found/);
  assert.match(SECURITY, /data-cc-no-other-sessions/);
  assert.match(SECURITY, /Current session/);
});

// ---------------------------------------------------------------------------
// Source contracts — routes registered
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Step-up re-authentication wiring (2026-07-16 final pass)
// ---------------------------------------------------------------------------

test("sensitive actions retry with backend step-up proof — never a frontend boolean", () => {
  // The shared prompt exists and collects password / current MFA code.
  assert.match(SECURITY, /function StepUpVerify/);
  assert.match(SECURITY, /data-cc-step-up-verify/);
  // Denials are recognized by the backend contract codes.
  assert.match(SECURITY, /STEP_UP_REQUIRED/);
  assert.match(SECURITY, /STEP_UP_INVALID/);
  // All three sensitive actions send the proof in the mutation body.
  assert.match(SECURITY, /JSON\.stringify\(proof \? \{ stepUp: proof \} : \{\}\)/);
  // No frontend `confirmed: true` style bypass.
  assert.doesNotMatch(SECURITY, /confirmed:\s*true/);
});

test("OAuth-only step-up path instructs re-sign-in (no unusable password prompt)", () => {
  assert.match(SECURITY, /sign out and sign back in with your/);
});

// ---------------------------------------------------------------------------
// Notification card contract — Option B (navigation-only), documented
// ---------------------------------------------------------------------------

test("notifications render as a full in-page section (Option-B nav card superseded)", () => {
  // 2026-07-17 IA refactor — the navigation-only Option-B card is gone;
  // the REAL preference matrix + schedule mount inside the workspace.
  const SECTION = read("app/(app)/settings/_sections/NotificationsSection.tsx");
  assert.match(SECTION, /NotificationPreferencesPanel/);
  assert.match(SECTION, /NotificationScheduleCard/);
  assert.match(OVERVIEW, /NotificationsSection/);
});

// ---------------------------------------------------------------------------
// FULL persona/workspace/plan matrix (12 scenarios) — executable artifact
// ---------------------------------------------------------------------------

test("full persona matrix — 12 scenarios resolve to the pinned expectations", () => {
  type Row = {
    name: string;
    input: SettingsUiContextInput;
    expect: {
      billing: string;
      plan: string;
      canManageBilling: boolean;
      orgAdmin: boolean;
      reviewerCriteria: boolean;
    };
  };
  const payg = personal("PAYG");
  const rows: Row[] = [
    { name: "Personal Free", input: personal("FREE"), expect: { billing: "personal", plan: "FREE", canManageBilling: true, orgAdmin: false, reviewerCriteria: false } },
    { name: "Personal PAYG", input: payg, expect: { billing: "personal", plan: "PAYG", canManageBilling: true, orgAdmin: false, reviewerCriteria: false } },
    { name: "Personal Pro", input: personal("PRO"), expect: { billing: "personal", plan: "PRO", canManageBilling: true, orgAdmin: false, reviewerCriteria: false } },
    { name: "Team member", input: orgMember("TEAM", "MEMBER"), expect: { billing: "organization", plan: "TEAM", canManageBilling: false, orgAdmin: false, reviewerCriteria: true } },
    { name: "Team reviewer(viewer)", input: orgMember("TEAM", "VIEWER"), expect: { billing: "organization", plan: "TEAM", canManageBilling: false, orgAdmin: false, reviewerCriteria: true } },
    { name: "Team admin", input: orgMember("TEAM", "ADMIN"), expect: { billing: "organization", plan: "TEAM", canManageBilling: true, orgAdmin: true, reviewerCriteria: true } },
    { name: "Team owner", input: orgMember("TEAM", "OWNER"), expect: { billing: "organization", plan: "TEAM", canManageBilling: true, orgAdmin: true, reviewerCriteria: true } },
    { name: "Ent member", input: orgMember("ENTERPRISE", "MEMBER"), expect: { billing: "enterprise-contract", plan: "ENTERPRISE", canManageBilling: false, orgAdmin: false, reviewerCriteria: true } },
    { name: "Ent reviewer(viewer)", input: orgMember("ENTERPRISE", "VIEWER"), expect: { billing: "enterprise-contract", plan: "ENTERPRISE", canManageBilling: false, orgAdmin: false, reviewerCriteria: true } },
    { name: "Ent admin", input: orgMember("ENTERPRISE", "ADMIN"), expect: { billing: "enterprise-contract", plan: "ENTERPRISE", canManageBilling: true, orgAdmin: true, reviewerCriteria: true } },
    { name: "Ent owner", input: orgMember("ENTERPRISE", "OWNER"), expect: { billing: "enterprise-contract", plan: "ENTERPRISE", canManageBilling: true, orgAdmin: true, reviewerCriteria: true } },
    // Billing owner is not modeled as a distinct envelope role today —
    // OWNER carries billing authority; pinned identical to owner.
    { name: "Billing owner (=owner)", input: orgMember("TEAM", "OWNER"), expect: { billing: "organization", plan: "TEAM", canManageBilling: true, orgAdmin: true, reviewerCriteria: true } },
  ];

  const lines: string[] = [
    "persona | billing-ctx | plan | manageBilling | orgAdmin | reviewerCrit | universal",
  ];
  for (const r of rows) {
    const ui = deriveSettingsUiContext(r.input);
    // Universal account sections — NEVER gated in any scenario.
    assert.equal(ui.showProfile && ui.showSecurity && ui.showPreferences && ui.showPrivacy, true, `${r.name}: universal sections`);
    assert.equal(ui.billing.contextType, r.expect.billing, `${r.name}: billing ctx`);
    assert.equal(ui.billing.displayPlan, r.expect.plan, `${r.name}: plan`);
    assert.equal(ui.billing.canManageBilling, r.expect.canManageBilling, `${r.name}: manage billing`);
    assert.equal(ui.showOrgAdminLinks, r.expect.orgAdmin, `${r.name}: org admin links`);
    assert.equal(ui.showReviewerCriteria, r.expect.reviewerCriteria, `${r.name}: reviewer criteria`);
    // Enterprise never exposes a self-service billing CTA.
    if (r.expect.billing === "enterprise-contract") {
      assert.equal(ui.billing.billingHref, null, `${r.name}: no self-service CTA`);
    }
    lines.push(
      `${r.name} | ${ui.billing.contextType} | ${ui.billing.displayPlan} | ${ui.billing.canManageBilling} | ${ui.showOrgAdminLinks} | ${ui.showReviewerCriteria} | yes`,
    );
  }
  // Matrix artifact — printed so the runner output carries the full table.
  console.log("\nSETTINGS PERSONA MATRIX\n" + lines.join("\n"));
});

test("profile/preferences/privacy routes are registered as universal ACCOUNT routes", () => {
  for (const id of ["account.profile", "account.preferences", "account.privacy"]) {
    const at = REGISTRY.indexOf(`id: "${id}"`);
    assert.ok(at > -1, `${id} must be registered`);
    const entry = REGISTRY.slice(at, REGISTRY.indexOf("\n  },", at));
    assert.match(entry, /requiredCapabilities: \[\]/, `${id} must be capability-free`);
    assert.match(entry, /requiredActiveSpace: "NONE"/, `${id} must load without a workspace`);
    assert.match(entry, /sidebarEligible: false/, `${id} is not a sidebar pillar`);
  }
});

// ===========================================================================
// AI & ASSISTANCE — reachable from a personal workspace
// ===========================================================================
test("Settings offers AI & assistance to a personal workspace, not only an org", () => {
  /*
   * The entry was gated `isOrg && SETTINGS_MANAGE`, so a personal FREE or PRO
   * account had no way to open it at all — while `AiSection` resolves two
   * modes written specifically for personal accounts, `personal-assistance`
   * and `personal-not-included`. Both were unreachable code behind an org-only
   * nav entry, which is why the surface was reported as shipped and could not
   * be found in the product.
   */
  for (const plan of ["FREE", "PRO"]) {
    const nav = resolveSettingsNavigation({
      activeSpace: { type: "PERSONAL", id: "p-1", displayName: "Personal Space" },
      isPlatformAdmin: false,
      capabilities: {},
      accountPlan: plan,
      personalSpace: { id: "p-1" },
      orgAdminOrgId: null,
      isEnterpriseWorkspace: false,
    } as never);
    const labels = nav.groups.flatMap((g) => g.items.map((i) => i.label));
    assert.ok(
      labels.includes("AI & assistance"),
      `${plan} personal workspace must reach AI & assistance; got ${labels.join(", ") || "(none)"}`,
    );
  }
});

test("an organization MEMBER can see AI & assistance, read-only", () => {
  /*
   * The gate required SETTINGS_MANAGE, so members were excluded — while
   * `AiSection` falls back to `AiReadOnlyView` (four cards, no controls)
   * precisely for a member who may see the policy but not change it, and the
   * API grew `GET /v1/workspaces/ai-assistance-status` behind
   * `governance.policy.read` (every membership role holds it) so that view had
   * something safe to read. All of it was unreachable for its own audience.
   *
   * Whether they may CHANGE it is still SETTINGS_MANAGE inside the pane, and
   * still `intelligence.policy.manage` server-side.
   */
  const member = resolveSettingsNavigation({
    activeSpace: { type: "ORGANIZATION", id: "o-1", displayName: "Acme" },
    isPlatformAdmin: false,
    capabilities: { ACCOUNT_SETTINGS_VIEW: true, SETTINGS_VIEW: true, TEAM_VIEW: true },
    accountPlan: null,
    personalSpace: { id: "p-1" },
    orgAdminOrgId: null,
    isEnterpriseWorkspace: false,
  } as never);
  const labels = member.groups.flatMap((g) => g.items.map((i) => i.label));
  assert.ok(
    labels.includes("AI & assistance"),
    `an org member must reach it read-only; got ${labels.join(", ") || "(none)"}`,
  );
});

// ===========================================================================
// THE WORKSPACE CARD'S DESTINATION (2026-09-10)
// ===========================================================================
//
// The Settings Overview "Workspace" card carried a control labelled "Open
// workspace settings" whose handler was `onOpen("workspace")`. The `workspace`
// PANE renders `<AiSection />` — its rail label was renamed to "AI &
// assistance" on 2026-09-03 precisely because Settings hosts no
// workspace-defaults domain, and this CTA was never renamed with it.
//
// So the only control on the page promising workspace settings opened AI
// assistance, duplicating a rail entry that already opens the same pane under
// its true name. It was NOT fixed by relabelling it "AI settings": that keeps a
// wrong route and hides the contradiction again.
//
// It now resolves the destination that genuinely IS workspace administration
// through the canonical route registry, and renders NOTHING when that route
// would refuse the actor. These are the behavioural assertions for that: the
// resolver is called, not described.

const WORKSPACE_ADMIN_HREF = "/people";

test("an organization admin gets a real workspace-administration destination", () => {
  const nav = resolveSettingsNavigation({
    activeSpace: { type: "ORGANIZATION", id: "o-1", displayName: "Acme" },
    isPlatformAdmin: false,
    capabilities: {
      ACCOUNT_SETTINGS_VIEW: true,
      SETTINGS_VIEW: true,
      TEAM_VIEW: true,
      TEAM_MANAGE_MEMBERS: true,
    },
    accountPlan: "TEAM",
    personalSpace: { id: "p-1" },
    orgAdminOrgId: "o-1",
    isEnterpriseWorkspace: false,
    planFeatures: { teamCollaborationIncluded: true },
  } as never);

  assert.equal(
    nav.workspaceAdminHref,
    WORKSPACE_ADMIN_HREF,
    "the card must point at members & access, the canonical workspace-admin surface",
  );
});

test("the destination is NEVER the AI pane", () => {
  // The regression this exists to catch: any future edit that points the card
  // back at AI, by href or by pane id.
  for (const space of [
    { type: "ORGANIZATION" as const, id: "o-1" },
    { type: "PERSONAL" as const, id: "p-1" },
  ]) {
    const nav = resolveSettingsNavigation({
      activeSpace: { ...space, displayName: "X" },
      isPlatformAdmin: false,
      capabilities: {
        ACCOUNT_SETTINGS_VIEW: true,
        SETTINGS_VIEW: true,
        TEAM_VIEW: true,
        TEAM_MANAGE_MEMBERS: true,
      },
      accountPlan: "PRO",
      personalSpace: { id: "p-1" },
      orgAdminOrgId: space.type === "ORGANIZATION" ? "o-1" : null,
      isEnterpriseWorkspace: false,
      planFeatures: { teamCollaborationIncluded: true },
    } as never);
    const href = nav.workspaceAdminHref;
    if (href === null) continue;
    assert.ok(
      !/ai|assist/i.test(href),
      `${space.type}: the workspace card must not route to AI (got ${href})`,
    );
  }
});

test("AI & assistance keeps its own rail entry, under its own name", () => {
  // Removing a mislabelled shortcut must not remove the destination.
  const nav = resolveSettingsNavigation({
    activeSpace: { type: "ORGANIZATION", id: "o-1", displayName: "Acme" },
    isPlatformAdmin: false,
    capabilities: {
      ACCOUNT_SETTINGS_VIEW: true,
      SETTINGS_VIEW: true,
      TEAM_VIEW: true,
      TEAM_MANAGE_MEMBERS: true,
    },
    accountPlan: "TEAM",
    personalSpace: { id: "p-1" },
    orgAdminOrgId: "o-1",
    isEnterpriseWorkspace: false,
    planFeatures: { teamCollaborationIncluded: true },
  } as never);
  const labels = nav.groups.flatMap((g) => g.items.map((i) => i.label));
  assert.ok(
    labels.includes("AI & assistance"),
    `the AI pane must stay reachable by name; got ${labels.join(", ") || "(none)"}`,
  );
  // And the pane is still in the allowed set — the card's CTA was the only
  // thing removed.
  assert.ok(
    nav.allowed.has("workspace"),
    "the AI pane must remain openable",
  );
});

test("a destination the actor cannot reach is not offered at all", () => {
  // Decision rules (C)/(D): no canonical destination for this actor means NO
  // control, rather than one that opens the wrong thing. A capability-less
  // actor cannot administer members.
  const nav = resolveSettingsNavigation({
    activeSpace: { type: "ORGANIZATION", id: "o-1", displayName: "Acme" },
    isPlatformAdmin: false,
    capabilities: {},
    accountPlan: null,
    personalSpace: { id: "p-1" },
    orgAdminOrgId: null,
    isEnterpriseWorkspace: false,
    // The plan DOES include collaboration, so the nav gate is open. What is
    // missing is TEAM_VIEW — which is the point: the refusal has to come from
    // the capability, not from a plan flag that happens to be off.
    planFeatures: { teamCollaborationIncluded: true },
  } as never);
  assert.equal(
    nav.workspaceAdminHref,
    null,
    "an unresolvable destination must be null, so the card renders no action",
  );
});

test("the href is the registry's, not a literal spelled out twice", () => {
  // If `workspace.people` is ever re-routed, this test must follow it rather
  // than pin the old path — that is the whole reason the resolver is used.
  const route = getRouteDefinition("workspace.people");
  assert.ok(route, "workspace.people must exist in the canonical registry");
  assert.equal(
    route.href,
    WORKSPACE_ADMIN_HREF,
    "this test's expectation is the registry's own href",
  );
});
