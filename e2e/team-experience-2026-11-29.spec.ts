/**
 * Team experience 2026-11-29 — realistic journeys on an ISOLATED stack (real
 * API, real PostgreSQL, synthetic fixtures), Team subscriptions on PERSONAL
 * workspaces (never Organization fixtures). Each journey saves screenshots
 * under the test output directory as evidence.
 *
 *   J1 one-member Team: Inbox view control (primary tabs + More views) and
 *      Review tools tiles at 1440 / 768 / 390 px and at 720 CSS px with device
 *      scale factor 2 (a 200 %-zoom-equivalent layout, NOT the browser zoom
 *      control; closure 2026-11-29 IR-E1 corrected this label), no clipped
 *      label, keyboard focus on a tile; the review page with nothing coded
 *      shows no invented Confidence; the only member completes an ordinary
 *      review alone, persisted as closed.
 *   J2 multi-member Team: a member escalates the same reason twice — the
 *      second answer says nothing new was raised; a VIEWER on Monitoring →
 *      Escalations is offered no move it would be refused; SLA and Metrics.
 *   J3 a MEMBER on Challenged decisions sees who resolves challenges instead
 *      of resolve buttons the server refuses.
 *
 * Run: dot-source the stack env, then
 *   npx playwright test --project=chromium e2e/team-experience-2026-11-29.spec.ts --retries=0
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { clearTestRateLimits, createGuestSession, personalWorkspaceId, SESSION_PASSWORD, type GuestSession } from "./helpers/api-client";
import { answerCookieBanner } from "./helpers/consent";

const WEB = process.env.WEB_BASE ?? "http://localhost:3292";

test.use({ actionTimeout: 10_000, navigationTimeout: 45_000 });
test.setTimeout(300_000);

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
const statusOf = (workflowId: string) =>
  String(sql(`SELECT status::text AS s FROM evidence_review_workflows WHERE id = $1`, [workflowId])[0]?.s);

type Team = { owner: GuestSession; members: GuestSession[]; teamId: string };

async function makeTeam(roles: ReadonlyArray<"MEMBER" | "VIEWER">): Promise<Team> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  // The workspace is the owner's PERSONAL workspace with a Team subscription.
  expect(String(sql(`SELECT is_personal::text AS p FROM teams WHERE id = $1`, [teamId])[0]?.p)).toBe("true");
  const members: GuestSession[] = [];
  for (const role of roles) {
    await clearTestRateLimits();
    const m = await createGuestSession();
    sql(`INSERT INTO team_members (team_id, user_id, role, status) VALUES ($1, $2, $3, 'ACTIVE') ON CONFLICT DO NOTHING`, [teamId, m.userId, role]); // fixture
    const switched = await m.api.post("/v1/platform/context/switch-workspace", { data: { workspaceId: teamId } });
    expect(switched.ok(), await switched.text()).toBe(true);
    members.push(m);
  }
  return { owner, members, teamId };
}

/** fixture: a NOT_STARTED, unassigned review of a new file-less evidence record. */
function seedReview(teamId: string, ownerUserId: string, title: string): string {
  const id = String(
    sql(
      `INSERT INTO evidence (type, owner_user_id, team_id, organization_id, status, title, updated_at)
       SELECT 'PHOTO', $1, t.id, t.organization_id, 'SIGNED', $3, now() FROM teams t WHERE t.id = $2 RETURNING id`,
      [ownerUserId, teamId, title],
    )[0]!.id,
  );
  const existing = sql(`SELECT id FROM evidence_review_workflows WHERE evidence_id = $1`, [id]);
  if (existing.length > 0) return String(existing[0]!.id);
  return String(
    sql(
      `INSERT INTO evidence_review_workflows (evidence_id, team_id, workspace_type, status, updated_at)
       VALUES ($1, $2, 'TEAM', 'NOT_STARTED', now()) RETURNING id`,
      [id, teamId],
    )[0]!.id,
  );
}

async function assignAndStart(t: Team, workflowId: string, assignee: GuestSession) {
  const assigned = await t.owner.api.post(`/v1/reviewer-ops/reviews/${workflowId}/assign`, { data: { teamId: t.teamId, assignedToUserId: assignee.userId } });
  expect(assigned.status(), await assigned.text()).toBe(200);
  const started = await assignee.api.post(`/v1/reviewer-ops/reviews/${workflowId}/start`, { data: { teamId: t.teamId } });
  expect(started.status(), await started.text()).toBe(200);
}

async function bindComplianceSchema(t: Team, workflowId: string): Promise<void> {
  const seeded = await t.owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId: t.teamId } });
  expect(seeded.status(), await seeded.text()).toBeLessThan(300);
  const list = (await (await t.owner.api.get(`/v1/coding/schemas?teamId=${t.teamId}`)).json()) as { schemas?: Array<{ id: string; slug: string }>; items?: Array<{ id: string; slug: string }> };
  const comp = (list.schemas ?? list.items ?? []).find((s) => s.slug === "compliance-audit")!;
  const bound = await t.owner.api.post(`/v1/reviewer/work/${workflowId}/bind-schema?teamId=${t.teamId}`, { data: { schemaId: comp.id } });
  expect(bound.status(), await bound.text()).toBeLessThan(300);
}

async function signedInPage(browser: Browser, s: GuestSession, viewport = { width: 1440, height: 900 }, deviceScaleFactor = 1): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: WEB, viewport, deviceScaleFactor });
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

async function shot(page: Page, name: string, fullPage = false): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage });
}

/** Labels of the view control and the tool tiles that are clipped or overflow. */
async function clippedLabels(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const els = document.querySelectorAll("[data-inbox-view-tab], [data-inbox-more-views], .review-tool-tile__title, .review-tool-tile__action");
    for (const el of Array.from(els) as HTMLElement[]) {
      if (el.scrollWidth > el.clientWidth + 1) out.push(el.textContent ?? "");
    }
    if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push("PAGE-HORIZONTAL-SCROLL");
    return out;
  });
}

test("J1 — one-member Team on Personal: view control, Review tools, no invented coding, ordinary completion", async ({ browser }) => {
  const t = await makeTeam([]);
  const workflowId = seedReview(t.teamId, t.owner.userId, "J1 ordinary review");
  await assignAndStart(t, workflowId, t.owner);
  await bindComplianceSchema(t, workflowId);

  for (const [label, viewport, dpr] of [
    ["1440", { width: 1440, height: 900 }, 1],
    ["768", { width: 768, height: 1024 }, 1],
    ["390", { width: 390, height: 844 }, 1],
    ["zoom200", { width: 720, height: 450 }, 2],
  ] as const) {
    const { ctx, page } = await signedInPage(browser, t.owner, viewport, dpr);
    await page.goto("/review");
    const tabs = page.locator("[data-inbox-view-tab]");
    await expect(tabs.first()).toBeVisible({ timeout: 45_000 });
    expect(await tabs.allTextContents()).toEqual(["Assigned to me", "Unassigned", "All open reviews"]);
    await expect(page.locator('[data-inbox-view-tab="MY_REVIEWS"]')).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".review-tool-tile").first()).toBeVisible();
    expect(await clippedLabels(page), `clipped at ${label}`).toEqual([]);
    await shot(page, `j1-inbox-${label}`);
    await page.locator("[data-review-tools-panel]").scrollIntoViewIfNeeded();
    await shot(page, `j1-review-tools-${label}`);
    await ctx.close();
  }

  const { ctx, page } = await signedInPage(browser, t.owner);
  // More views: every secondary view, explained; choosing one is a URL.
  await page.goto("/review");
  await page.locator("[data-inbox-more-views]").click();
  await expect(page.locator('[role="option"][data-value="OVERDUE"]')).toContainText("Past a review deadline.");
  await shot(page, "j1-more-views-open");
  await page.locator('[role="option"][data-value="OVERDUE"]').click();
  await page.waitForURL(/view=OVERDUE/);
  await expect(page.locator("[data-inbox-more-views]")).toHaveAttribute("data-inbox-more-views-active", "true");
  await expect(page.locator("[data-inbox-more-views]")).toContainText("Overdue");
  await page.goBack();
  await page.waitForURL((u) => !u.search.includes("view=OVERDUE"));
  await expect(page.locator('[data-inbox-view-tab="MY_REVIEWS"]')).toHaveAttribute("aria-current", "page");

  // Keyboard: Tab reaches a tool tile with a visible focus ring.
  const tile = page.locator(".review-tool-tile").first();
  // Keyboard focus (focus-visible needs a key press, not programmatic focus).
  await tile.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(tile).toBeFocused();
  const ring = await tile.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(ring).toBe("solid");
  await shot(page, "j1-review-tool-focus");

  // The review page: nothing coded yet → no slider, no invented midpoint.
  await page.goto(`/reviewer-ops/${workflowId}`);
  await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
  const conf = page.locator("[data-coding-confidence]");
  await expect(conf).toBeVisible({ timeout: 30_000 });
  await expect(conf.locator('input[type="range"]')).toHaveCount(0);
  await expect(conf.locator("[data-coding-confidence-display]")).toHaveText("Not set — type a value from 0 to 100");
  await shot(page, "j1-review-page", true);

  // The only member completes an ordinary review alone.
  const form = page.locator("[data-decision-form]");
  await form.locator('[data-decision-choice="APPROVE"]').click();
  await form.locator("[data-decision-form-rationale]").fill("Ordinary review, one reviewer.");
  await form.locator("[data-decision-form-submit]").click();
  await expect.poll(() => statusOf(workflowId), { timeout: 30_000 }).toMatch(/APPROVED|CLOSED|COMPLETED/);
  await shot(page, "j1-after-approve");
  await ctx.close();
});

test("J2 — multi-member Team on Personal: repeat escalation is reported honestly; a viewer gets no refused move", async ({ browser }) => {
  const t = await makeTeam(["MEMBER", "VIEWER"]);
  const [member, viewer] = t.members as [GuestSession, GuestSession];
  const workflowId = seedReview(t.teamId, t.owner.userId, "J2 escalated review");
  await assignAndStart(t, workflowId, member);

  const { ctx, page } = await signedInPage(browser, member);
  await page.goto(`/reviewer-ops/${workflowId}`);
  await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
  for (const attempt of [1, 2]) {
    await page.locator('[data-reviewer-action="escalate"]').click();
    const formEl = page.locator("[data-reviewer-escalate-form]");
    await expect(formEl).toBeVisible();
    await formEl.locator("[data-reviewer-escalate-summary]").fill(`Needs a second look (${attempt})`);
    await page.locator('button[type="submit"][form]').click();
    const notice = page.locator("[data-reviewer-action-notice]");
    await expect(notice).toBeVisible({ timeout: 20_000 });
    if (attempt === 1) await expect(notice).toHaveText("Escalation raised.");
    else await expect(notice).toContainText("already has an open escalation for that reason, so nothing new was raised");
  }
  await shot(page, "j2-repeat-escalation-notice");
  await ctx.close();

  const asViewer = await signedInPage(browser, viewer);
  await asViewer.page.goto("/reviewer-ops/sla?section=escalations");
  await asViewer.page.waitForLoadState("networkidle");
  // No enabled Acknowledge / Resolve for a role the routes refuse.
  // One plain line per row instead of four disabled buttons.
  const viewOnly = asViewer.page.locator("[data-escalation-view-only]").first();
  await expect(viewOnly).toBeVisible({ timeout: 45_000 });
  await expect(viewOnly).toHaveText(/can view escalations but not act on them/);
  // 2026-12-01 (impl-escalations, intended): the moves live in one Actions
  // menu; `data-escalation-action-allowed` no longer exists, so the old count
  // of 0 proved nothing. The viewer's menu offers no move at all.
  await asViewer.page.locator("[data-escalation-row-menu-trigger]").first().click();
  await expect(asViewer.page.locator("[data-escalation-row-menu-panel]")).toBeVisible();
  await expect(asViewer.page.locator("[data-escalation-row-menu-panel] [role='menuitem']").first()).toBeVisible();
  for (const move of ["acknowledge", "reassign", "resolve", "suppress"]) {
    await expect(asViewer.page.locator(`[data-escalation-row-action="${move}"]`)).toHaveCount(0);
  }
  await asViewer.page.keyboard.press("Escape");
  await shot(asViewer.page, "j2-viewer-escalations", true);
  await asViewer.ctx.close();

  const asOwner = await signedInPage(browser, t.owner);
  await asOwner.page.goto("/reviewer-ops/sla");
  await expect(asOwner.page.locator(".review-metric-grid .app-metric-card").first()).toBeVisible({ timeout: 45_000 });
  await shot(asOwner.page, "j2-sla", true);
  await asOwner.page.goto("/reviewer-ops/sla?section=metrics");
  await expect(asOwner.page.locator("[data-reviewer-metrics-grid] .app-metric-card").first()).toBeVisible({ timeout: 45_000 });
  await shot(asOwner.page, "j2-metrics", true);
  await asOwner.page.setViewportSize({ width: 390, height: 844 });
  await asOwner.page.goto("/reviewer-ops/sla");
  await expect(asOwner.page.locator(".review-metric-grid .app-metric-card").first()).toBeVisible({ timeout: 45_000 });
  await shot(asOwner.page, "j2-sla-390", true);
  await asOwner.ctx.close();
});

test("J3 — a MEMBER on Challenged decisions sees who resolves challenges, not refused buttons", async ({ browser }) => {
  const t = await makeTeam(["MEMBER", "MEMBER"]);
  const [challenger, other] = t.members as [GuestSession, GuestSession];
  const workflowId = seedReview(t.teamId, t.owner.userId, "J3 challenged review");
  sql(
    `INSERT INTO reviewer_disagreements (workflow_id, team_id, state, challenger_user_id, filed_by_user_id, reason)
     VALUES ($1, $2, 'FILED', $3, $3, 'J3 synthetic challenge')`,
    [workflowId, t.teamId, challenger.userId],
  ); // fixture
  const { ctx, page } = await signedInPage(browser, other);
  await page.goto("/review/disagreements");
  const hint = page.locator("[data-disagreement-not-adjudicator]").first();
  await expect(hint).toBeVisible({ timeout: 45_000 });
  await expect(hint).toHaveText("A workspace owner or admin reviews and resolves challenges. Your role can see them.");
  await expect(page.locator("[data-disagreement-transition-btn]")).toHaveCount(0);
  await shot(page, "j3-member-challenged-decisions", true);
  await ctx.close();
});
