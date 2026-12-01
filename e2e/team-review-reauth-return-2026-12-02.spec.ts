/**
 * 2026-12-02 — R697-01 / R697-02: the "Sign in again" return journey in a real
 * browser on the ISOLATED stack (real API, real PostgreSQL, synthetic
 * fixtures, recorded e-mail, no live provider).
 *
 * A Team owner without a second factor saves the review policy and chooses
 * "Sign in again instead" (the path for people without a local password; a
 * password account is used here because the isolated stack has no Google or
 * Apple sign-in — the window, cookies and return are the same). Each journey
 * asserts what the person sees AND what the database stored:
 *
 *   R1 same account signs in in the separate window → Continue saves once.
 *   R2 a different account signs in in the window → Continue refuses; nothing
 *      is written; the draft stays.
 *   R3 the starting account cannot be read → no window is offered; Retry →
 *      same account → saved.
 *   R4 the read is slow → "Checking your account…", nothing opens; cancel →
 *      draft kept, nothing written.
 *   R5 the browser blocks the window → the new-tab link → same account →
 *      saved.
 *   R6 the window is closed without signing in → Continue asks to confirm
 *      again (no fresh sign-in), nothing written; cancel keeps the draft.
 *
 * Run ONLY through D:\pw\ty-stack\e2e.ps1 (refuses unless the stack is isolated).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";

import { clearTestRateLimits, createGuestSession, personalWorkspaceId, SESSION_PASSWORD, type GuestSession } from "./helpers/api-client";
import { answerCookieBanner } from "./helpers/consent";

const WEB = process.env.WEB_BASE ?? "http://localhost:3292";
const SHOTS = process.env.TY_SHOTS_DIR ?? "D:\\pw\\ty-evidence\\shots-r697";

test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });
test.setTimeout(600_000);

function apiDir(): string {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return join(dir, "services", "api");
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error("Could not find the workspace root for services/api.");
}

function sql(query: string, params: unknown[] = []): Array<Record<string, unknown>> {
  const script = `
    const { Client } = require("pg");
    (async () => {
      const c = new Client({ connectionString: process.env.DATABASE_URL });
      await c.connect();
      const r = await c.query(${JSON.stringify(query)}, ${JSON.stringify(params)});
      process.stdout.write(JSON.stringify(r.rows));
      await c.end();
    })().catch((e) => { process.stderr.write(String(e)); process.exit(1); });
  `;
  const run = spawnSync(process.execPath, ["-e", script], { cwd: apiDir(), encoding: "utf8" });
  if (run.status !== 0) throw new Error(`sql failed: ${run.stderr}`);
  return JSON.parse(run.stdout || "[]");
}

async function teamOwner(): Promise<{ owner: GuestSession; teamId: string }> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  expect(Number(sql(`SELECT count(*)::int AS n FROM mfa_factors WHERE user_id = $1 AND status = 'ACTIVE'`, [owner.userId])[0]?.n)).toBe(0);
  return { owner, teamId };
}

async function fillSignIn(page: Page, s: GuestSession): Promise<void> {
  await clearTestRateLimits();
  await answerCookieBanner(page);
  await page.locator('input[placeholder="Email"]:visible').first().fill(s.email, { timeout: 45_000 });
  await page.locator('input[placeholder="Password"]:visible').first().fill(SESSION_PASSWORD);
  await page.locator('[data-auth-email-cta="SIGN_IN"]:visible').first().click();
}

async function signedInPage(browser: Browser, s: GuestSession, init?: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: WEB, viewport: { width: 1440, height: 900 } });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  await answerCookieBanner(page);
  await page.goto("/login");
  await fillSignIn(page, s);
  await page.waitForURL(/\/home/, { timeout: 60_000 });
  return { ctx, page };
}

async function shot(page: Page, journey: string, name: string): Promise<void> {
  const dir = join(SHOTS, journey);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

function policyRow(teamId: string): { hours: number | null; version: number | null } {
  const r = sql(`SELECT default_assignment_due_hours AS h, version FROM workspace_governance_policies WHERE team_id = $1`, [teamId])[0];
  return { hours: r ? (r.h as number | null) : null, version: r ? Number(r.version) : null };
}

/** Make the browser's own sign-in older than the 5-minute "recent sign-in" window. */
function ageSessions(userId: string): void {
  sql(`UPDATE authenticated_sessions SET issued_at_utc = now() - interval '20 minutes' WHERE user_id = $1 AND revoked_at_utc IS NULL`, [userId]);
}

/** Open Review settings → Policy, type a draft, press Save; returns the open dialog. */
async function draftAndSave(page: Page, value: string) {
  await page.goto("/review/settings?section=policy");
  const form = page.locator("[data-review-sla-policy]");
  await expect(form).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
  const field = page.locator('[data-review-sla-policy-field="assignmentHours"]');
  await field.fill(value);
  await page.locator("button[data-review-sla-policy-save]").click();
  const modal = page.locator("[data-step-up-modal]");
  await expect(modal).toBeVisible({ timeout: 30_000 });
  await expect(modal).toContainText("Confirm it's you");
  return { modal, field };
}

/** Policy writes the page sent (the POST the save makes). */
function countPolicyPosts(page: Page): () => number {
  let n = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/v1\/reviewer-ops\/sla-policy(\?|$)/.test(r.url())) n += 1;
  });
  return () => n;
}

async function signInInPopup(page: Page, modal: ReturnType<Page["locator"]>, who: GuestSession): Promise<void> {
  const popupP = page.waitForEvent("popup", { timeout: 30_000 });
  await modal.locator("[data-step-up-reauth-sign-in-instead]").click();
  const popup = await popupP;
  await popup.waitForLoadState("domcontentloaded");
  expect(popup.url()).toContain("/login?reauth=1");
  await fillSignIn(popup, who);
  // The window ends on /auth/reauth-complete and closes itself (opened by the page).
  await Promise.race([
    popup.waitForEvent("close", { timeout: 60_000 }),
    popup.waitForURL(/\/auth\/reauth-complete/, { timeout: 60_000 }),
  ]);
  if (!popup.isClosed()) await popup.close();
}

// =============================================================================
test("R1 — same account signs in again in the separate window → Continue saves once (server readback)", async ({ browser }) => {
  const J = "R1-same-account";
  const { owner, teamId } = await teamOwner();
  const { ctx, page } = await signedInPage(browser, owner);
  ageSessions(owner.userId);
  const posts = countPolicyPosts(page);
  const before = policyRow(teamId);
  const { modal, field } = await draftAndSave(page, "11");
  const instead = modal.locator("[data-step-up-reauth-sign-in-instead]");
  await expect(instead).toBeEnabled({ timeout: 30_000 });
  await expect(instead).toHaveText("Sign in again instead");
  await shot(page, J, "r1-confirm-its-you-sign-in-again-offered");
  await signInInPopup(page, modal, owner);
  await expect(modal.locator("[data-step-up-reauth-continue]")).toBeVisible();
  await shot(page, J, "r1-back-continue");
  const postsBefore = posts();
  await modal.locator("[data-step-up-reauth-continue]").click();
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 45_000 });
  const after = policyRow(teamId);
  expect(after.hours).toBe(11);
  expect(after.version).toBe((before.version ?? 0) + 1);
  expect(posts() - postsBefore).toBe(2); // refused once (needs a challenge), then saved with the approved one
  const ch = sql(
    `SELECT status::text AS s, authn_context AS c FROM step_up_challenges WHERE initiated_by_user_id = $1 AND method = 'PRIMARY_REAUTH' ORDER BY created_at DESC LIMIT 1`,
    [owner.userId],
  )[0];
  test.info().annotations.push({ type: "challenge", description: JSON.stringify(ch) });
  await expect(field).toHaveValue("11");
  await shot(page, J, "r1-saved");
  await page.reload();
  await expect(page.locator('[data-review-sla-policy-field="assignmentHours"]')).toHaveValue("11", { timeout: 45_000 });
  await ctx.close();
});

test("R2 — a different account signs in in the window → Continue refuses, nothing is written, the draft stays", async ({ browser }) => {
  const J = "R2-different-account";
  const { owner, teamId } = await teamOwner();
  await clearTestRateLimits();
  const other = await createGuestSession({ plan: "TEAM" });
  const { ctx, page } = await signedInPage(browser, owner);
  ageSessions(owner.userId);
  const posts = countPolicyPosts(page);
  const before = policyRow(teamId);
  const { modal, field } = await draftAndSave(page, "13");
  await expect(modal.locator("[data-step-up-reauth-sign-in-instead]")).toBeEnabled({ timeout: 30_000 });
  await signInInPopup(page, modal, other);
  const postsBefore = posts();
  await modal.locator("[data-step-up-reauth-continue]").click();
  await expect(modal.locator("[data-step-up-reauth-notice]")).toContainText("A different account signed in, so nothing was run.", { timeout: 30_000 });
  expect(posts()).toBe(postsBefore);
  expect(policyRow(teamId)).toEqual(before);
  await expect(field).toHaveValue("13");
  await shot(page, J, "r2-different-account-refused");
  // Closing keeps the draft; still nothing written.
  await modal.locator("[data-step-up-cancel]").first().click();
  await expect(modal).toHaveCount(0, { timeout: 15_000 });
  await expect(field).toHaveValue("13");
  expect(policyRow(teamId)).toEqual(before);
  await shot(page, J, "r2-after-close-draft-kept");
  await ctx.close();
});

test("R3 — the starting account cannot be read → no window; Retry → same account → saved", async ({ browser }) => {
  const J = "R3-identity-read-fails";
  const { owner, teamId } = await teamOwner();
  const { ctx, page } = await signedInPage(browser, owner);
  ageSessions(owner.userId);
  const before = policyRow(teamId);
  let failMe = true;
  await page.route("**/v1/auth/me", (route: Route) =>
    failMe ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable" } }) }) : route.continue(),
  );
  let popups = 0;
  page.on("popup", () => {
    popups += 1;
  });
  const { modal, field } = await draftAndSave(page, "15");
  const failed = modal.locator("[data-step-up-reauth-identity-failed]");
  await expect(failed).toContainText("We couldn't confirm which account you're signed in as", { timeout: 30_000 });
  await expect(modal.locator("[data-step-up-reauth-sign-in-instead]")).toHaveCount(0);
  await expect(modal.locator("[data-step-up-reauth-continue]")).toHaveCount(0);
  // The password path stays available (the server checks this session's own password).
  await expect(modal.locator("[data-step-up-password-input]")).toBeVisible();
  expect(popups).toBe(0);
  expect(policyRow(teamId)).toEqual(before);
  await shot(page, J, "r3-identity-unknown-no-window");
  failMe = false;
  await modal.locator("[data-step-up-reauth-identity-retry]").click();
  await expect(modal.locator("[data-step-up-reauth-sign-in-instead]")).toBeEnabled({ timeout: 30_000 });
  await signInInPopup(page, modal, owner);
  await modal.locator("[data-step-up-reauth-continue]").click();
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 45_000 });
  expect(policyRow(teamId).hours).toBe(15);
  await expect(field).toHaveValue("15");
  await shot(page, J, "r3-retry-then-saved");
  await ctx.close();
});

test("R4 — the read is slow → 'Checking your account…' opens nothing; Cancel keeps the draft, nothing written", async ({ browser }) => {
  const J = "R4-identity-read-slow";
  const { owner, teamId } = await teamOwner();
  const { ctx, page } = await signedInPage(browser, owner);
  ageSessions(owner.userId);
  const before = policyRow(teamId);
  let release: (() => void) | null = null;
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/v1/auth/me", async (route: Route) => {
    await held;
    await route.continue();
  });
  let popups = 0;
  page.on("popup", () => {
    popups += 1;
  });
  const { modal, field } = await draftAndSave(page, "17");
  const instead = modal.locator("[data-step-up-reauth-sign-in-instead]");
  await expect(instead).toBeDisabled({ timeout: 30_000 });
  await expect(instead).toHaveText("Checking your account…");
  await instead.click({ force: true }).catch(() => undefined);
  await page.waitForTimeout(1_000);
  expect(popups).toBe(0);
  await shot(page, J, "r4-checking-account");
  (release as unknown as () => void)();
  await expect(instead).toBeEnabled({ timeout: 30_000 });
  await expect(instead).toHaveText("Sign in again instead");
  // Cancellation: nothing written, draft kept, no navigation away.
  await modal.locator("[data-step-up-cancel]").first().click();
  await expect(modal).toHaveCount(0, { timeout: 15_000 });
  await expect(field).toHaveValue("17");
  await expect(page.locator("[data-review-sla-policy-draft-state]")).toHaveAttribute("data-review-sla-policy-draft-state", "unsaved");
  expect(policyRow(teamId)).toEqual(before);
  expect(page.url()).toContain("/review/settings");
  await shot(page, J, "r4-cancelled-draft-kept");
  await ctx.close();
});

test("R5 — the browser blocks the window → the new-tab link → same account → Continue saves", async ({ browser }) => {
  const J = "R5-popup-blocked";
  const { owner, teamId } = await teamOwner();
  // A popup blocker: window.open for the sign-in window returns null.
  const block = `(() => { const o = window.open; window.open = function (u, n, f) { if (n === "proovra-reauth") return null; return o.apply(this, arguments); }; })();`;
  const { ctx, page } = await signedInPage(browser, owner, block);
  ageSessions(owner.userId);
  const { modal, field } = await draftAndSave(page, "19");
  await expect(modal.locator("[data-step-up-reauth-sign-in-instead]")).toBeEnabled({ timeout: 30_000 });
  await modal.locator("[data-step-up-reauth-sign-in-instead]").click();
  await expect(modal.locator("[data-step-up-reauth-notice]")).toContainText("Your browser blocked the sign-in window.", { timeout: 15_000 });
  const link = modal.locator("[data-step-up-reauth-link]");
  await expect(link).toBeVisible();
  await shot(page, J, "r5-blocked-link-offered");
  const tabP = ctx.waitForEvent("page", { timeout: 30_000 });
  await link.click();
  const tab = await tabP;
  await tab.waitForLoadState("domcontentloaded");
  expect(tab.url()).toContain("/login?reauth=1");
  await fillSignIn(tab, owner);
  await tab.waitForURL(/\/auth\/reauth-complete/, { timeout: 60_000 });
  await expect(tab.locator("[data-reauth-complete]")).toContainText("You're signed in again");
  await shot(tab, J, "r5-new-tab-signed-in");
  await tab.close();
  await page.bringToFront();
  await modal.locator("[data-step-up-reauth-continue]").click();
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 45_000 });
  expect(policyRow(teamId).hours).toBe(19);
  await expect(field).toHaveValue("19");
  await shot(page, J, "r5-saved");
  await ctx.close();
});

test("R6 — the window is closed without signing in → Continue does not save; it asks to confirm again; Cancel keeps the draft", async ({ browser }) => {
  const J = "R6-window-closed";
  const { owner, teamId } = await teamOwner();
  const { ctx, page } = await signedInPage(browser, owner);
  ageSessions(owner.userId);
  const before = policyRow(teamId);
  const { modal, field } = await draftAndSave(page, "21");
  await expect(modal.locator("[data-step-up-reauth-sign-in-instead]")).toBeEnabled({ timeout: 30_000 });
  const popupP = page.waitForEvent("popup", { timeout: 30_000 });
  await modal.locator("[data-step-up-reauth-sign-in-instead]").click();
  const popup = await popupP;
  await popup.waitForLoadState("domcontentloaded");
  await popup.close();
  await modal.locator("[data-step-up-reauth-continue]").click();
  // No fresh sign-in: the server asks again; the dialog is back at "Confirm it's you".
  await expect(modal.locator("[data-step-up-password-input]")).toBeVisible({ timeout: 45_000 });
  expect(policyRow(teamId)).toEqual(before);
  await shot(page, J, "r6-asked-again-nothing-saved");
  await modal.locator("[data-step-up-cancel]").first().click();
  await expect(modal).toHaveCount(0, { timeout: 15_000 });
  await expect(field).toHaveValue("21");
  expect(policyRow(teamId)).toEqual(before);
  await shot(page, J, "r6-cancelled-draft-kept");
  await ctx.close();
});
