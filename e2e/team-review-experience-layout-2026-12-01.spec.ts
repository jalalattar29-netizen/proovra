/**
 * Team review experience 2026-12-01 — LAYOUT CAPTURES on the ISOLATED stack
 * (synthetic data). Surfaces × viewports 1440×900, 768×1024, 390×844 and a
 * REAL 200 % browser zoom.
 *
 * Real zoom: the installed Chrome (channel "chrome", new headless) is started
 * with chromium.launchPersistentContext on a throwaway user-data dir whose
 * Default/Preferences sets partition.default_zoom_level.x = log_1.2(2) =
 * 3.8017840169239308 — the browser's own per-profile default zoom (what
 * Settings → Appearance → Page zoom writes), in a 1440×900 window, with NO
 * viewport emulation and NO deviceScaleFactor. The run records
 * devicePixelRatio, innerWidth and the preference read back from disk, plus
 * the same measures from an identical profile without the preference.
 * (Playwright's bundled full Chromium does not start on this machine:
 * "side-by-side configuration is incorrect"; the headless shell ignores
 * profile zoom. Hence the installed Chrome.)
 *
 * Images: D:\pw\ty-evidence\shots-final\layout\<surface>-<viewport>.png
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";

import { clearTestRateLimits, createGuestSession, personalWorkspaceId, SESSION_PASSWORD, type GuestSession } from "./helpers/api-client";
import { answerCookieBanner } from "./helpers/consent";

const WEB = process.env.WEB_BASE ?? "http://localhost:3292";
const OUT = join(process.env.TY_SHOTS_DIR ?? "D:\\pw\\ty-evidence\\shots-final", "layout");
const ZOOM_LEVEL = Math.log(2) / Math.log(1.2); // 3.8017840169239308

test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });
test.setTimeout(1_800_000);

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

function seedReview(teamId: string, ownerUserId: string, title: string, status = "QUEUED"): string {
  const id = String(
    sql(
      `INSERT INTO evidence (type, owner_user_id, team_id, organization_id, status, title, updated_at)
       SELECT 'PHOTO', $1, t.id, t.organization_id, 'SIGNED', $3, now() FROM teams t WHERE t.id = $2 RETURNING id`,
      [ownerUserId, teamId, title],
    )[0]!.id,
  );
  return String(
    sql(
      `INSERT INTO evidence_review_workflows (evidence_id, team_id, workspace_type, status, updated_at)
       VALUES ($1, $2, 'TEAM', $3::"EvidenceReviewWorkflowStatus", now()) RETURNING id`,
      [id, teamId, status],
    )[0]!.id,
  );
}

async function signIn(page: Page, s: GuestSession): Promise<void> {
  await clearTestRateLimits();
  await answerCookieBanner(page);
  await page.goto(`${WEB}/login`);
  await page.locator('input[placeholder="Email"]:visible').first().fill(s.email);
  await page.locator('input[placeholder="Password"]:visible').first().fill(SESSION_PASSWORD);
  await page.locator('[data-auth-email-cta="SIGN_IN"]:visible').first().click();
  await page.waitForURL(/\/home/, { timeout: 60_000 });
}

type Measure = { surface: string; viewport: string; hOverflow: boolean; scrollWidth: number; innerWidth: number; note?: string };
const measures: Measure[] = [];

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(900);
}

async function capture(page: Page, surface: string, viewport: string, fullPage = true, note?: string): Promise<void> {
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  measures.push({ surface, viewport, hOverflow: m.sw > m.iw + 1, scrollWidth: m.sw, innerWidth: m.iw, note });
  mkdirSync(OUT, { recursive: true });
  if (viewport === "zoom200") {
    // Under real browser zoom Playwright's own screenshot mis-sizes the image
    // (it assumes CSS px = device px: viewport shots came back blank, full-page
    // shots cropped to the left half). Chrome's own capture is used instead;
    // the clip is in DEVICE pixels (contentSize), so the whole page is kept.
    const cdp = await page.context().newCDPSession(page);
    const lm = (await cdp.send("Page.getLayoutMetrics")) as { contentSize: { width: number; height: number } };
    const shotData = (await cdp.send(
      "Page.captureScreenshot",
      fullPage
        ? { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: lm.contentSize.width, height: lm.contentSize.height, scale: 1 } }
        : { format: "png" },
    )) as { data: string };
    writeFileSync(join(OUT, `${surface}-${viewport}.png`), Buffer.from(shotData.data, "base64"));
    await cdp.detach();
    return;
  }
  await page.screenshot({ path: join(OUT, `${surface}-${viewport}.png`), fullPage });
}

type Fixture = { owner: GuestSession; teamId: string; wf: string; escalationIds: string[] };

async function buildFixture(): Promise<Fixture> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  await clearTestRateLimits();
  const member = await createGuestSession();
  sql(`INSERT INTO team_members (team_id, user_id, role, status) VALUES ($1, $2, 'MEMBER', 'ACTIVE') ON CONFLICT DO NOTHING`, [teamId, member.userId]); // fixture
  await member.api.post("/v1/platform/context/switch-workspace", { data: { workspaceId: teamId } });

  const seeded = await owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId } });
  expect(seeded.status()).toBeLessThan(300);
  const list = (await (await owner.api.get(`/v1/coding/schemas?teamId=${teamId}`)).json()) as { schemas?: Array<{ id: string; slug: string }> };
  const gen = (list.schemas ?? []).find((s) => s.slug === "general-evidence")!;
  // Copilot switched on (the provider is not configured on this stack).
  const ai = await owner.api.put("/v1/teams/ai-policy", { data: { teamId, reviewerCopilotEnabled: true } });
  expect(ai.status(), await ai.text()).toBeLessThan(300);

  const reviews: string[] = [];
  for (let i = 0; i < 6; i += 1) reviews.push(seedReview(teamId, owner.userId, `Layout review ${i + 1} — a deliberately long evidence title to test wrapping`));
  for (const [i, w] of reviews.entries()) {
    const assignee = i % 2 === 0 ? owner : member;
    await owner.api.post(`/v1/reviewer-ops/reviews/${w}/assign`, { data: { teamId, assignedToUserId: assignee.userId } });
    await assignee.api.post(`/v1/reviewer-ops/reviews/${w}/start`, { data: { teamId } });
  }
  const wf = reviews[0]!;
  const bound = await owner.api.post(`/v1/reviewer/work/${wf}/bind-schema?teamId=${teamId}`, { data: { schemaId: gen.id } });
  expect(bound.status(), await bound.text()).toBeLessThan(300);
  sql(`UPDATE evidence_review_workflows SET due_at = now() - interval '5 hours', completion_due_at_utc = now() - interval '5 hours' WHERE id = $1`, [reviews[1]]);
  sql(`UPDATE evidence_review_workflows SET due_at = now() + interval '2 hours', completion_due_at_utc = now() + interval '2 hours' WHERE id = $1`, [reviews[2]]);
  const escalationIds: string[] = [];
  for (const [w, sev, reason] of [
    [reviews[3], "HIGH", "REVIEWER_ESCALATED"],
    [reviews[4], "WARNING", "WORKFLOW_STALLED"],
    [reviews[5], "INFO", "REVIEWER_ESCALATED"],
  ] as const) {
    const r = await owner.api.post("/v1/reviewer-ops/escalations", {
      data: { teamId, workflowId: w, reason, severity: sev, safeSummary: "Needs a second look from another reviewer before the deadline" },
    });
    expect(r.status(), await r.text()).toBeLessThan(300);
    escalationIds.push(((await r.json()) as { escalation: { id: string } }).escalation.id);
  }
  await owner.api.post(`/v1/reviewer-ops/escalations/${escalationIds[2]}/resolve`, { data: { teamId, resolutionNote: "Handled" } });
  return { owner, teamId, wf, escalationIds };
}

async function captureAll(page: Page, f: Fixture, vp: string): Promise<void> {
  // Review detail with coding panel (values filled) and the Copilot card.
  await page.goto(`${WEB}/reviewer-ops/${f.wf}`);
  await expect(page.locator("[data-coding-panel]")).toBeVisible({ timeout: 45_000 });
  const notes = page.locator("[data-coding-fields] [data-coding-field-row]").filter({ hasText: "Reviewer notes" }).locator("textarea");
  if ((await notes.inputValue()) === "") {
    await notes.fill("Layout capture note — مراجعة 🔍\nsecond line");
    await page.locator("[data-coding-save-now]").click();
    await expect(page.locator("[data-coding-panel-state]")).toHaveAttribute("data-coding-panel-state", "saved", { timeout: 30_000 });
  }
  await settle(page);
  await capture(page, "review-detail", vp);
  // Layout fix 7 (2026-12-01): scroll the panel's START into view the way an
  // in-page link or scrollIntoView() does; the document's scroll-padding must
  // keep it (and its save bar) below the sticky header.
  await page.locator("[data-coding-panel]").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
  const obscured = await page.evaluate(() => {
    const header = document.querySelector(".app-shell-v2-header-slot")?.getBoundingClientRect();
    const bar = document.querySelector("[data-coding-save-bar]")?.getBoundingClientRect();
    return { headerBottom: header?.bottom ?? 0, saveBarTop: bar?.top ?? null };
  });
  await capture(page, "review-detail-coding-panel", vp, false, JSON.stringify(obscured));
  expect(obscured.saveBarTop, "the Coding save bar is not under the sticky header").not.toBeNull();
  expect(obscured.saveBarTop!).toBeGreaterThanOrEqual(obscured.headerBottom);
  await page.locator("[data-copilot-unavailable]").scrollIntoViewIfNeeded().catch(() => undefined);
  await capture(page, "review-detail-copilot-card", vp, false);

  // Settings → Coding schemas: list and editor.
  await page.goto(`${WEB}/review/settings?section=schemas`);
  await expect(page.locator("[data-coding-schemas-page]")).toBeVisible({ timeout: 45_000 });
  await settle(page);
  await capture(page, "coding-schemas-list", vp);
  await page.locator("[data-coding-template-new]").click();
  const ed = page.locator("[data-coding-template-editor]");
  await ed.locator('[data-template-input="label"]').fill("Layout template with a fairly long name");
  await ed.locator('[data-template-input="fields.0.label"]').fill("Summary of the source");
  await ed.locator("[data-template-field-add]").click();
  await ed.locator('[data-template-field="1"] button[aria-haspopup="listbox"]').first().click();
  await page.getByRole("option", { name: "One choice", exact: true }).click();
  await ed.locator('[data-template-input="fields.1.label"]').fill("Outcome");
  await ed.locator('[data-template-input="fields.1.options.0.label"]').fill("Confirmed by source");
  await settle(page);
  await capture(page, "coding-schemas-editor", vp);

  // Review settings policy panel with the reauth dialog.
  sql(`UPDATE authenticated_sessions SET issued_at_utc = now() - interval '20 minutes' WHERE user_id = $1 AND revoked_at_utc IS NULL`, [f.owner.userId]);
  await page.goto(`${WEB}/review/settings?section=policy`);
  await expect(page.locator("[data-review-sla-policy]")).toBeVisible({ timeout: 45_000 });
  await settle(page);
  await capture(page, "policy-panel", vp);
  await page.locator('[data-review-sla-policy-field="assignmentHours"]').fill("7");
  await page.locator("button[data-review-sla-policy-save]").click();
  await expect(page.locator("[data-step-up-password-input]")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(400);
  await capture(page, "policy-reauth-dialog", vp, false);
  await page.locator("[data-step-up-modal] [data-step-up-cancel]").first().click();

  // Settings → AI, Review assistance.
  await page.goto(`${WEB}/settings#ai`);
  const card = page.locator("[data-cc-ai-review-assistance-card]");
  await expect(card).toBeVisible({ timeout: 45_000 });
  await settle(page);
  await card.scrollIntoViewIfNeeded();
  await capture(page, "settings-ai-review-assistance", vp, false);
  await capture(page, "settings-ai-full", vp);

  // Monitoring → Escalations: rows, open menu, details.
  await page.goto(`${WEB}/reviewer-ops/sla?section=escalations`);
  await expect(page.locator("[data-escalations-table]")).toBeVisible({ timeout: 45_000 });
  await settle(page);
  await capture(page, "escalations-rows", vp);
  const firstRow = page.locator(`[data-escalation-row="${f.escalationIds[0]}"]`);
  await firstRow.locator("[data-escalation-row-menu-trigger]").click();
  await expect(page.locator("[data-escalation-row-menu-panel]")).toBeVisible();
  await page.waitForTimeout(300);
  // Layout fix 6 (2026-12-01): the first menu item is fully visible, below the header.
  const menuGeom = await page.evaluate(() => {
    const header = document.querySelector(".app-shell-v2-header-slot")?.getBoundingClientRect();
    const items = Array.from(document.querySelectorAll("[data-escalation-row-menu-panel] [role=menuitem]")).map((e) => e.getBoundingClientRect());
    return { headerBottom: header?.bottom ?? 0, firstTop: items[0]?.top ?? null, innerHeight: window.innerHeight };
  });
  await capture(page, "escalations-menu-open", vp, false, JSON.stringify(menuGeom));
  expect(menuGeom.firstTop!, "the first menu item is not under the sticky header").toBeGreaterThanOrEqual(menuGeom.headerBottom);
  expect(menuGeom.firstTop!).toBeLessThan(menuGeom.innerHeight);
  await page.locator('[data-escalation-row-action="details"]').click();
  await expect(page.locator(`[data-escalation-details="${f.escalationIds[0]}"]`)).toBeVisible();
  await page.locator(`[data-escalation-details="${f.escalationIds[0]}"]`).scrollIntoViewIfNeeded();
  await capture(page, "escalations-details", vp, false);

  // Monitoring Deadlines and Workload, Inbox.
  await page.goto(`${WEB}/reviewer-ops/sla`);
  await expect(page.locator("[data-monitoring-card]").first()).toBeVisible({ timeout: 45_000 });
  await settle(page);
  await capture(page, "monitoring-deadlines", vp);
  await page.goto(`${WEB}/reviewer-ops/sla?section=workload`);
  await settle(page);
  await page.waitForTimeout(1_000);
  await capture(page, "monitoring-workload", vp);
  await page.goto(`${WEB}/review`);
  await expect(page.locator("[data-inbox-view-tab]").first()).toBeVisible({ timeout: 45_000 });
  await settle(page);
  await capture(page, "inbox", vp);
}

test("L — layout captures at 1440×900, 768×1024, 390×844 and real 200 % browser zoom", async ({ browser }) => {
  const f = await buildFixture();

  // ONE browser sign-in for the three widths (the viewport is resized): several
  // sign-ins of one account within minutes raise the session risk score and the
  // server then (by design) refuses the password reauth ("unusual sign-in
  // activity") — observed on the first run, recorded in e2e-final.md.
  if (!process.env.TY_LAYOUT_ZOOM_ONLY) {
    const ctx: BrowserContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await signIn(page, f.owner);
    for (const [vp, size] of [
      ["1440x900", { width: 1440, height: 900 }],
      ["768x1024", { width: 768, height: 1024 }],
      ["390x844", { width: 390, height: 844 }],
    ] as const) {
      await page.setViewportSize(size);
      await captureAll(page, f, vp);
    }
    await ctx.close();
  }

  // ---- REAL 200 % browser zoom (profile default zoom, installed Chrome).
  const launch = async (zoom: boolean) => {
    const dir = mkdtempSync(join(tmpdir(), zoom ? "ty-zoom200-" : "ty-zoom100-"));
    mkdirSync(join(dir, "Default"), { recursive: true });
    if (zoom) writeFileSync(join(dir, "Default", "Preferences"), JSON.stringify({ partition: { default_zoom_level: { x: ZOOM_LEVEL } } }));
    // The runner copies the project device options into any context whose options
    // lack the key; naming them (undefined) keeps a real window with no emulation.
    const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", headless: true, viewport: null, deviceScaleFactor: undefined, isMobile: undefined, hasTouch: undefined, userAgent: undefined, args: ["--window-size=1440,900"] });
    return { ctx, dir };
  };
  const evidence: Record<string, unknown> = { method: "chromium.launchPersistentContext, channel chrome (installed Google Chrome, new headless), --window-size=1440,900, viewport:null, no deviceScaleFactor; Default/Preferences partition.default_zoom_level.x", zoomLevelWritten: ZOOM_LEVEL };
  {
    const { ctx, dir } = await launch(false);
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    await answerCookieBanner(p);
    await p.goto(`${WEB}/login`);
    evidence.baseline100 = await p.evaluate(() => ({ devicePixelRatio: window.devicePixelRatio, innerWidth: window.innerWidth, innerHeight: window.innerHeight, outerWidth: window.outerWidth, screenWidth: screen.width, visualViewportScale: window.visualViewport?.scale ?? null }));
    await ctx.close();
    evidence.baselineProfile = dir;
  }
  const { ctx: zctx, dir: zdir } = await launch(true);
  const zp = zctx.pages()[0] ?? (await zctx.newPage());
  await signIn(zp, f.owner);
  evidence.zoomed200 = await zp.evaluate(() => ({ devicePixelRatio: window.devicePixelRatio, innerWidth: window.innerWidth, innerHeight: window.innerHeight, outerWidth: window.outerWidth, screenWidth: screen.width, visualViewportScale: window.visualViewport?.scale ?? null }));
  const z = evidence.zoomed200 as { devicePixelRatio: number; innerWidth: number };
  expect(z.devicePixelRatio, "real zoom doubles devicePixelRatio").toBe(2);
  expect(z.innerWidth).toBeLessThan(760);
  await captureAll(zp, f, "zoom200");
  await zctx.close();
  const prefs = JSON.parse(readFileSync(join(zdir, "Default", "Preferences"), "utf8")) as { partition?: { default_zoom_level?: unknown } };
  evidence.preferenceReadBack = prefs.partition?.default_zoom_level ?? null;
  evidence.zoomProfile = zdir;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "zoom200-evidence.json"), JSON.stringify(evidence, null, 2));
  writeFileSync(join(OUT, process.env.TY_LAYOUT_ZOOM_ONLY ? "measures-zoom200.json" : "measures.json"), JSON.stringify({ teamId: f.teamId, reviewId: f.wf, measures }, null, 2));
  test.info().annotations.push({ type: "zoom", description: JSON.stringify(evidence) });
});
