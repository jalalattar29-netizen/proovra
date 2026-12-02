/**
 * 2026-12-02 — the PRODUCTION schema drift behind Sentry 165133362 / 165134509,
 * reproduced on an ISOLATED database (proovra_ty_drift: built from the
 * migrations, then services/api/test/fixtures/production-review-insert-drift-2026-12-02.sql),
 * with the real API running on it. Two phases:
 *
 *   TY_DRIFT_PHASE=before  (drift present, repair migration not applied)
 *     D1 the first saved view fails: API 500 DATABASE_ERROR with a request id;
 *        the UI says "Couldn't save this view. Your entries are kept. Reference: …"
 *        and keeps the name; no row; the API log names column "teamId"
 *        (SQLSTATE 23502).
 *     D2 the first policy save fails after "Confirm it's you": the UI says
 *        "Couldn't save these settings. Your changes are kept. …", keeps the
 *        draft; no row; the API log names "metadata_redaction_default".
 *   TY_DRIFT_PHASE=after   (20281202090000_review_insert_drift_repair applied)
 *     A1 the same first view saves; read back after reload; a duplicate name
 *        is refused (unique index present).
 *     A2 the first policy save creates version 1, read back after reload; the
 *        next save makes version 2; metadata_redaction_default stays NULL.
 *
 * Run ONLY through D:\pw\ty-stack\e2e-drift.ps1 with the API from run-api-drift.ps1.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { clearTestRateLimits, createGuestSession, personalWorkspaceId, SESSION_PASSWORD, type GuestSession } from "./helpers/api-client";
import { answerCookieBanner } from "./helpers/consent";

const WEB = process.env.WEB_BASE ?? "http://localhost:3292";
const SHOTS = process.env.TY_SHOTS_DIR ?? "D:\\pw\\ty-evidence\\shots-drift";
const PHASE = process.env.TY_DRIFT_PHASE ?? "";
const API_LOG = process.env.TY_API_LOG ?? "";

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
      process.stdout.write(JSON.stringify(r.rows ?? []));
      await c.end();
    })().catch((e) => { process.stderr.write(String(e)); process.exit(1); });
  `;
  const run = spawnSync(process.execPath, ["-e", script], { cwd: apiDir(), encoding: "utf8" });
  if (run.status !== 0) throw new Error(`sql failed: ${run.stderr}`);
  return JSON.parse(run.stdout || "[]");
}

/** The API's structured log line for one request id (the PowerShell log is UTF-16). */
function apiLogLine(requestId: string): Record<string, unknown> | null {
  if (!API_LOG || !existsSync(API_LOG)) return null;
  const b = readFileSync(API_LOG);
  const text = b[0] === 0xff && b[1] === 0xfe ? b.subarray(2).toString("utf16le") : b.toString("utf8");
  const line = text.split(/\r?\n/).find((l) => l.includes(requestId) && l.includes("request.failed.database_error"));
  return line ? (JSON.parse(line) as Record<string, unknown>) : null;
}

async function signedInPage(browser: Browser, s: GuestSession): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: WEB, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await clearTestRateLimits();
  await answerCookieBanner(page);
  await page.goto("/login");
  await page.locator('input[placeholder="Email"]:visible').first().fill(s.email);
  await page.locator('input[placeholder="Password"]:visible').first().fill(SESSION_PASSWORD);
  await page.locator('[data-auth-email-cta="SIGN_IN"]:visible').first().click();
  await page.waitForURL(/\/home/, { timeout: 60_000 });
  return { ctx, page };
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = join(SHOTS, `drift-${PHASE}`);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

/** Legacy duplicates still NOT NULL (the defect); the repair relaxes them and removes nothing. */
const legacyRequired = () =>
  sql(
    `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'saved_search_views' AND column_name IN ('teamId','createdByUserId','queryJson') AND is_nullable = 'NO'`,
  )[0]!.n as number;
const legacyPresent = () =>
  sql(
    `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'saved_search_views' AND column_name IN ('teamId','createdByUserId','queryJson')`,
  )[0]!.n as number;
const metadataNullable = () =>
  String(
    sql(
      `SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workspace_governance_policies' AND column_name = 'metadata_redaction_default'`,
    )[0]?.is_nullable,
  );
const viewRows = (teamId: string) =>
  sql(`SELECT name, visibility FROM saved_search_views WHERE team_id = $1 ORDER BY created_at`, [teamId]);
const policyRow = (teamId: string) =>
  sql(`SELECT version, default_assignment_due_hours AS h, metadata_redaction_default AS m FROM workspace_governance_policies WHERE team_id = $1`, [teamId])[0] ?? null;
function ageSessions(userId: string): void {
  sql(`UPDATE authenticated_sessions SET issued_at_utc = now() - interval '20 minutes' WHERE user_id = $1 AND revoked_at_utc IS NULL`, [userId]);
}

async function owner(): Promise<{ s: GuestSession; teamId: string }> {
  await clearTestRateLimits();
  const s = await createGuestSession({ plan: "TEAM" });
  return { s, teamId: await personalWorkspaceId(s.api) };
}

async function confirmPassword(page: Page): Promise<void> {
  const modal = page.locator("[data-step-up-modal]");
  await modal.locator("[data-step-up-password-input]").waitFor({ state: "visible", timeout: 30_000 });
  await modal.locator("[data-step-up-password-input]").fill(SESSION_PASSWORD);
  await modal.locator("[data-step-up-password-confirm]").click();
}

test.describe("production drift — before the repair", () => {
  test.skip(PHASE !== "before", "TY_DRIFT_PHASE=before only");

  test("D1 — the first saved view fails as in production; the log names teamId; the entries are kept", async ({ browser }) => {
    expect(legacyPresent(), "the drift is present").toBe(3);
    expect(legacyRequired(), "the legacy duplicates are NOT NULL").toBe(3);
    const { s, teamId } = await owner();
    // The API directly: 500 DATABASE_ERROR with a request id.
    const res = await s.api.post("/v1/reviewer-ops/saved-views", {
      data: { teamId, name: "API first view", visibility: "PRIVATE", filter: { teamId, queue: "OVERDUE" } },
    });
    const body = (await res.json()) as { error?: { code?: string; requestId?: string } };
    test.info().annotations.push({ type: "api-first-view", description: `${res.status()} ${JSON.stringify(body)}` });
    expect(res.status()).toBe(500);
    expect(body.error?.code).toBe("DATABASE_ERROR");
    expect(viewRows(teamId)).toEqual([]);
    const line = body.error?.requestId ? apiLogLine(body.error.requestId) : null;
    test.info().annotations.push({ type: "api-log-view", description: JSON.stringify(line && { prismaCode: line.prismaCode, db: line.db }) });
    expect(line?.prismaCode).toBe("P2011");
    expect(line?.db).toMatchObject({ sqlState: "23502", column: "teamId", relation: "saved_search_views" });
    // The UI.
    const { ctx, page } = await signedInPage(browser, s);
    await page.goto("/review?view=OVERDUE");
    await page.locator("[data-reviewer-saved-view-create]").click({ timeout: 45_000 });
    const form = page.locator("[data-reviewer-saved-view-form]");
    await form.locator("[data-reviewer-saved-view-name]").fill("Overdue — mine");
    await form.locator("[data-reviewer-saved-view-submit]").click();
    const err = page.locator("[data-reviewer-saved-view-error]");
    await expect(err).toContainText("Couldn't save this view. Your entries are kept. Reference: ", { timeout: 30_000 });
    await expect(form.locator("[data-reviewer-saved-view-name]")).toHaveValue("Overdue — mine");
    expect(viewRows(teamId)).toEqual([]);
    await shot(page, "d1-first-view-fails-entries-kept");
    await ctx.close();
  });

  test("D2 — the first policy save fails after Confirm it's you; the log names metadata_redaction_default; the draft is kept", async ({ browser }) => {
    expect(metadataNullable(), "the drift is present").toBe("NO");
    const { s, teamId } = await owner();
    expect(policyRow(teamId)).toBeNull();
    const { ctx, page } = await signedInPage(browser, s);
    ageSessions(s.userId);
    const failures: string[] = [];
    page.on("response", async (r) => {
      if (r.request().method() === "POST" && /\/v1\/reviewer-ops\/sla-policy$/.test(r.url()) && r.status() >= 500) {
        const j = (await r.json().catch(() => null)) as { error?: { requestId?: string } } | null;
        if (j?.error?.requestId) failures.push(j.error.requestId);
      }
    });
    await page.goto("/review/settings?section=policy");
    await expect(page.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
    const field = page.locator('[data-review-sla-policy-field="assignmentHours"]');
    await field.fill("7");
    await page.locator("button[data-review-sla-policy-save]").click();
    await confirmPassword(page);
    await expect(page.locator("[data-review-sla-policy]")).toContainText("Couldn't save these settings. Your changes are kept. Reference: ", { timeout: 30_000 });
    await expect(page.getByText("Review settings saved.")).toHaveCount(0);
    await shot(page, "d2-dialog-after-failure");
    await page.keyboard.press("Escape");
    await expect(field).toHaveValue("7");
    expect(policyRow(teamId)).toBeNull();
    expect(failures.length).toBeGreaterThan(0);
    const line = apiLogLine(failures[0]!);
    test.info().annotations.push({ type: "api-log-policy", description: JSON.stringify(line && { prismaCode: line.prismaCode, db: line.db }) });
    expect(line?.prismaCode).toBe("P2011");
    expect(line?.db).toMatchObject({ sqlState: "23502", column: "metadata_redaction_default", relation: "workspace_governance_policies" });
    await shot(page, "d2-first-policy-fails-draft-kept");
    await ctx.close();
  });
});

test.describe("production drift — after the repair", () => {
  test.skip(PHASE !== "after", "TY_DRIFT_PHASE=after only");

  test("A1 — the first saved view saves, reads back after reload, applies, and a duplicate is refused", async ({ browser }) => {
    expect(legacyPresent(), "the repair removes nothing").toBe(3);
    expect(legacyRequired(), "the legacy duplicates are no longer NOT NULL").toBe(0);
    const { s, teamId } = await owner();
    const { ctx, page } = await signedInPage(browser, s);
    await page.goto("/review?view=OVERDUE");
    await page.locator("[data-reviewer-saved-view-create]").click({ timeout: 45_000 });
    const form = page.locator("[data-reviewer-saved-view-form]");
    await form.locator("[data-reviewer-saved-view-name]").fill("Overdue — mine");
    await form.locator("[data-reviewer-saved-view-submit]").click();
    await expect(page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Overdue — mine" })).toBeVisible({ timeout: 30_000 });
    expect(viewRows(teamId)).toEqual([{ name: "Overdue — mine", visibility: "PRIVATE" }]);
    await page.goto("/review");
    const row = page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Overdue — mine" });
    await expect(row).toBeVisible({ timeout: 45_000 });
    await row.locator("[data-reviewer-saved-view-apply]").click();
    await expect(page).toHaveURL(/view=OVERDUE/, { timeout: 15_000 });
    await page.locator("[data-reviewer-saved-view-create]").click();
    await form.locator("[data-reviewer-saved-view-name]").fill("Overdue — mine");
    await form.locator("[data-reviewer-saved-view-submit]").click();
    await expect(page.locator("[data-reviewer-saved-view-error]")).toContainText("Overdue — mine", { timeout: 30_000 });
    expect(viewRows(teamId)).toHaveLength(1);
    await shot(page, "a1-view-saved-duplicate-refused");
    await ctx.close();
  });

  test("A2 — the first policy save creates version 1 (read back), the next makes version 2; no redaction override is invented", async ({ browser }) => {
    expect(metadataNullable()).toBe("YES");
    const { s, teamId } = await owner();
    expect(policyRow(teamId)).toBeNull();
    const { ctx, page } = await signedInPage(browser, s);
    ageSessions(s.userId);
    await page.goto("/review/settings?section=policy");
    await expect(page.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
    const field = page.locator('[data-review-sla-policy-field="assignmentHours"]');
    await field.fill("7");
    await page.locator("button[data-review-sla-policy-save]").click();
    await confirmPassword(page);
    await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 30_000 });
    expect(policyRow(teamId)).toEqual({ version: 1, h: 7, m: null });
    await page.reload();
    await expect(page.locator('[data-review-sla-policy-field="assignmentHours"]')).toHaveValue("7", { timeout: 45_000 });
    await page.locator('[data-review-sla-policy-field="assignmentHours"]').fill("8");
    await page.locator("button[data-review-sla-policy-save]").click();
    if (await page.locator("[data-step-up-password-input]").waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) {
      await confirmPassword(page);
    }
    await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 30_000 });
    expect(policyRow(teamId)).toEqual({ version: 2, h: 8, m: null });
    await shot(page, "a2-policy-created-and-updated");
    await ctx.close();
  });
});
