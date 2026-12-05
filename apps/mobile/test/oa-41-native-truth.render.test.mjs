/**
 * OA-41 — native truth gaps (owner-administration audit, 2026-12-05).
 *
 *   A. Settings: platform administration exists only on the web and nothing
 *      said so. A platform administrator (`platform.isPlatformAdmin`, the
 *      server's own field) gets ONE row that opens `/admin` on the web origin
 *      in the browser — no token, no query. Nobody else sees it.
 *   B. Workspace health: a context that was never read is not a permission
 *      refusal. "Permission required" is said only when an envelope arrived
 *      and it lacks WORKSPACE_HEALTH_VIEW.
 *   C. Organization onboarding named a console this app cannot open, as if it
 *      could.
 *
 * Stubs use the server's shapes: /v1/platform/context (platform-context/types.ts),
 * /v1/orgs/:id (organizations.routes.ts, flat), /v1/teams/:id/operations/*
 * (workspace-operations.routes.ts).
 */
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { loadModule, renderComponent, React, act } from "./support/render.mjs";
import { authenticatedRoutes, platformContextEnvelope, signIn, TEST_TEAM_ID } from "./support/authenticated.mjs";

const h = React.createElement;
const STUBS = ["test/support/providers.tsx", "test/support/expo-stub.mjs"];
let SETTINGS;
let HEALTH;
let ORGPAGE;
let OVERVIEW;
let requests = [];
/** path-prefix → () => body | { __status, ...body } */
let routes = {};
const mounted = [];
const ORG = "0a0a0a0a-0000-4000-8000-000000000001";
const WEB_BASE_BEFORE = process.env.EXPO_PUBLIC_WEB_BASE;

before(async () => {
  SETTINGS = await loadModule("app/(tabs)/settings.tsx", STUBS);
  HEALTH = await loadModule("app/(stack)/operations/health.tsx", STUBS);
  ORGPAGE = await loadModule("app/(stack)/organizations/[id].tsx", STUBS);
  OVERVIEW = await loadModule("src/product/settings-overview.ts", []);
});

after(() => {
  if (WEB_BASE_BEFORE === undefined) delete process.env.EXPO_PUBLIC_WEB_BASE;
  else process.env.EXPO_PUBLIC_WEB_BASE = WEB_BASE_BEFORE;
});

beforeEach(async () => {
  while (mounted.length) mounted.pop().unmount?.();
  requests = [];
  process.env.EXPO_PUBLIC_WEB_BASE = "https://www.proovra.com";
  routes = {
    ...authenticatedRoutes(),
    "/v1/users/me": () => ({ user: { id: "user-1", timezone: null } }),
    "/v1/identity/links": () => ({ passwordConfigured: true, usableMethods: 1, legacyProvider: null, links: [] }),
    "/v1/identity/mfa/factors": () => ({ hasMfa: true, factors: [], recoveryCodesRemaining: 8 }),
    "/v1/identity-security/my-sessions": () => ({ sessions: [] }),
  };
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    requests.push({ path, method: init.method ?? "GET" });
    const exact = path.split("?")[0];
    const key = routes[exact] ? exact : Object.keys(routes).filter((p) => path.startsWith(p)).sort((a, b) => b.length - a.length)[0];
    const res = key ? routes[key]() : undefined;
    const status = res === undefined ? 500 : (res.__status ?? 200);
    return new Response(JSON.stringify(res ?? { message: "unstubbed" }), { status, headers: { "content-type": "application/json" } });
  };
  for (const m of [SETTINGS, HEALTH, ORGPAGE]) {
    m.calls.reset();
    await signIn(m);
  }
});

const settle = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await act(async () => { await new Promise((x) => setTimeout(x, 0)); });
};
async function render(M) {
  const r = await renderComponent(h(M.TestProviders, null, h(M.default, {})));
  mounted.push(r);
  await settle();
  return r;
}

/* ------------------------------------------------------------------ A. Settings */

const ADMIN_ROW = "Administration console (web)";

test("A: a platform administrator gets one row that opens the web console in the browser, with no token in the URL", async () => {
  routes["/v1/platform/context"] = () => platformContextEnvelope({ platform: { isPlatformAdmin: true } });
  const r = await render(SETTINGS);
  assert.equal(r.byTestId("settings-platform-admin").length, 1, "no platform-administration section for a platform admin");
  const row = r.byLabel(ADMIN_ROW).find((n) => n.props.onPress);
  assert.ok(row, "the console row is missing or not pressable");
  // The same role and hint shape as the rows beside it (ProovraListRow).
  assert.equal(row.props.accessibilityRole, "button");
  assert.ok(String(row.props.accessibilityHint ?? "").includes("browser"));
  // The row says what it is: not in this app, in the browser, sign-in and second factor asked there.
  const said = r.texts().join(" | ");
  assert.ok(said.includes("Platform administration is not available in this app."), said);
  assert.ok(said.includes("opens in your browser") && said.includes("sign in") && said.includes("second-factor verification"), said);

  await r.press(ADMIN_ROW);
  assert.deepEqual(SETTINGS.calls.openURL, ["https://www.proovra.com/admin"]);
  assert.equal(SETTINGS.calls.push.some((p) => String(p).includes("admin")), false, "a native admin route was opened");
});

test("A: an administrator whose session still owes a second factor keeps the row (the server keeps isPlatformAdmin true)", async () => {
  routes["/v1/platform/context"] = () =>
    platformContextEnvelope({ platform: { isPlatformAdmin: true, mfaVerified: false }, capabilities: {} });
  const r = await render(SETTINGS);
  assert.ok(r.byLabel(ADMIN_ROW).length > 0);
});

test("A: nobody else sees it — absent, false, a truthy non-boolean, an owner with every workspace capability", async () => {
  const envelopes = [
    platformContextEnvelope(),
    platformContextEnvelope({ platform: { isPlatformAdmin: false } }),
    platformContextEnvelope({ platform: { isPlatformAdmin: "true" } }),
    platformContextEnvelope({
      activeSpace: { id: TEST_TEAM_ID, type: "ORGANIZATION", plan: "ENTERPRISE", displayName: "Acme", roleLabel: "OWNER", status: "active" },
      capabilities: { SETTINGS_VIEW: true, SETTINGS_MANAGE: true, BILLING_MANAGE: true, REVIEWER_OPS_VIEW: true },
      flags: { isEnterpriseWorkspace: true },
    }),
  ];
  for (const env of envelopes) {
    routes["/v1/platform/context"] = () => env;
    const r = await render(SETTINGS);
    assert.equal(r.byTestId("settings-platform-admin").length, 0, JSON.stringify(env.platform ?? null));
    assert.equal(r.byLabel(ADMIN_ROW).length, 0);
    assert.equal(r.hasText("Platform administration"), false);
    mounted.pop().unmount();
  }
});

test("A: a failed context read shows no admin row (nothing is inferred)", async () => {
  routes["/v1/platform/context"] = () => ({ __status: 503, error: { code: "down" } });
  const r = await render(SETTINGS);
  assert.equal(r.byTestId("settings-platform-admin").length, 0);
});

test("A: a build with no web origin says where the console is instead of offering a dead row", async () => {
  delete process.env.EXPO_PUBLIC_WEB_BASE;
  routes["/v1/platform/context"] = () => platformContextEnvelope({ platform: { isPlatformAdmin: true } });
  const r = await render(SETTINGS);
  assert.equal(r.byLabel(ADMIN_ROW).length, 0);
  assert.equal(r.byTestId("settings-platform-admin-no-origin").length, 1);
  assert.deepEqual(SETTINGS.calls.openURL, []);
});

test("A: the console address is the origin plus /admin and nothing else", () => {
  const url = OVERVIEW.platformAdminConsoleWebUrl;
  assert.equal(url("https://www.proovra.com"), "https://www.proovra.com/admin");
  assert.equal(url("https://www.proovra.com/"), "https://www.proovra.com/admin");
  assert.equal(url("http://localhost:3000"), "http://localhost:3000/admin");
  // Anything that is not a bare http(s) origin is refused rather than repaired.
  for (const bad of [null, "", "www.proovra.com", "javascript:alert(1)", "proovra://admin", "https://www.proovra.com/app", "https://www.proovra.com?token=x", "https://www.proovra.com#t", "https://user:pw@www.proovra.com"]) {
    assert.equal(url(bad), null, String(bad));
  }
  assert.equal(OVERVIEW.projectSettingsOverview({ platform: { isPlatformAdmin: true } }).showPlatformAdminConsole, true);
  assert.equal(OVERVIEW.projectSettingsOverview({ platform: {} }).showPlatformAdminConsole, false);
  assert.equal(OVERVIEW.projectSettingsOverview(null).showPlatformAdminConsole, false);
});

/* ------------------------------------------------------------ B. Workspace health */

const HEALTH_CAPS = { OPERATIONS_VIEW: true, WORKSPACE_HEALTH_VIEW: true };
const healthEnvelope = (capabilities = HEALTH_CAPS) =>
  platformContextEnvelope({
    activeSpace: { id: TEST_TEAM_ID, type: "ORGANIZATION", displayName: "Acme Legal", status: "active" },
    capabilities,
  });
const healthRoutes = () => {
  routes[`/v1/teams/${TEST_TEAM_ID}/operations/health`] = () => ({
    scope: "WORKSPACE", workspaceId: TEST_TEAM_ID, state: "DEGRADED", openIncidents: { total: 1, bySeverity: { HIGH: 1 } }, unresolvedIncidents: 1, lastIncidentActivityUtc: null, evaluatedAtUtc: "2026-09-24T10:00:00.000Z",
  });
  routes[`/v1/teams/${TEST_TEAM_ID}/operations/alerts`] = () => ({
    scope: "WORKSPACE", workspaceId: TEST_TEAM_ID, items: [], counts: { total: 0, critical: 0, high: 0 }, evaluatedAtUtc: "2026-09-24T10:00:00.000Z",
  });
};

test("B: a context that could not be read is 'unavailable', never 'Permission required'", async () => {
  routes["/v1/platform/context"] = () => ({ __status: 503, error: { code: "down" } });
  healthRoutes();
  const r = await render(HEALTH);
  assert.equal(r.hasText("Permission required"), false, "a failed context read was reported as a permission refusal");
  assert.equal(r.hasText("An admin can grant access"), false);
  assert.equal(r.byTestId("workspace-health-context-unavailable").length, 1);
  assert.ok(r.hasText("Workspace health is unavailable right now"));
  assert.ok(r.hasText("This is not a permission decision."));
  assert.equal(requests.filter((q) => q.path.includes("/operations/")).length, 0, "workspace health was read without a known workspace");
});

test("B: Retry re-reads the context, and the page then reads the workspace", async () => {
  routes["/v1/platform/context"] = () => ({ __status: 503, error: { code: "down" } });
  healthRoutes();
  const r = await render(HEALTH);
  assert.equal(r.byTestId("workspace-health-context-unavailable").length, 1);
  routes["/v1/platform/context"] = () => healthEnvelope();
  await r.press("Retry");
  await settle();
  assert.equal(r.byTestId("workspace-health-context-unavailable").length, 0);
  assert.ok(r.hasText("Degraded"), r.texts().join(" | "));
  assert.ok(requests.some((q) => q.path === `/v1/teams/${TEST_TEAM_ID}/operations/health`));
});

test("B: a real refusal still says 'Permission required' — the envelope arrived without the capability", async () => {
  routes["/v1/platform/context"] = () => healthEnvelope({ OPERATIONS_VIEW: true });
  healthRoutes();
  const r = await render(HEALTH);
  assert.ok(r.hasText("Permission required"));
  assert.equal(r.byTestId("workspace-health-context-unavailable").length, 0);
  assert.equal(requests.filter((q) => q.path.includes("/operations/")).length, 0);
});

/* -------------------------------------------------------- C. Organization onboarding */

test("C: owner onboarding says the admin console is on the web and this app cannot open it", async () => {
  globalThis.__EXPO_PARAMS__ = { id: ORG };
  const org = { organizationId: ORG, name: "Acme Legal", legalName: null, legalEmail: null, status: "ACTIVE", timezone: "Europe/London", address: null, logoUrl: null, createdAt: "2026-01-01T00:00:00.000Z" };
  routes[`/v1/orgs/${ORG}/workspaces`] = () => ({ organizationId: ORG, summary: { totalWorkspaces: 0 }, callerCanSeeBilling: true, workspaces: [] });
  routes[`/v1/orgs/${ORG}/members`] = () => ({ members: [] });
  routes[`/v1/orgs/${ORG}/audit-events`] = () => ({ events: [] });
  routes[`/v1/orgs/${ORG}/closure`] = () => ({ closure: null });
  routes[`/v1/orgs/${ORG}`] = () => ({ ...org, callerRole: "ORG_OWNER", summary: { memberCount: 1, workspaceCount: 0, pendingInviteCount: 0 } });
  const r = await render(ORGPAGE);
  assert.equal(r.byTestId("org-onboarding").length, 1);
  const step = r.texts().find((t) => t.includes("1. Invite the first member."));
  assert.ok(step, "the first onboarding step is missing");
  assert.equal(step.includes("Open Members in the organization admin console"), false, "the step still tells the owner to open a console this app does not have");
  assert.ok(step.includes("PROOVRA web app") && step.includes("this app cannot open"), step);
  // Every mention of the console on this screen places it on the web.
  for (const t of r.texts().filter((x) => x.includes("admin console"))) {
    assert.ok(t.includes("web app"), `the console is named without saying it is on the web: ${t}`);
  }
});
