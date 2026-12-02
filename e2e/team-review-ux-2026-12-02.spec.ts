/**
 * 2026-12-02 — Review UX on the ISOLATED stack (real API, real PostgreSQL,
 * synthetic fixtures): the template picker's Cancel and Escape, Hide/Show
 * assessment, customer wording, saved versus complete, and the platform's
 * floating support launcher on Review pages.
 *
 *   U1 the picker on a bound review: a visible Cancel; Escape and Cancel close
 *      it, send nothing, keep the binding and return focus to "Change template".
 *   U2 Assessment: "Recommendation"; the header counts required fields still
 *      empty; after a save the state says "Saved · N required fields remaining";
 *      Hide assessment collapses without a request and keeps template and
 *      values (database readback), and is remembered on reload.
 *   U3 wording on Review settings (Review templates) and the review page.
 *   U4 the floating launcher on the review page at 1440, 768 and 390: present,
 *      never over a control (it yields), the chat opens from it; with the chat
 *      open, a Review dialog still opens above it and takes the clicks.
 *
 * Run ONLY through D:\pw\ty-stack\e2e.ps1 (refuses unless the stack is isolated).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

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
      process.stdout.write(JSON.stringify(r.rows ?? []));
      await c.end();
    })().catch((e) => { process.stderr.write(String(e)); process.exit(1); });
  `;
  const run = spawnSync(process.execPath, ["-e", script], { cwd: apiDir(), encoding: "utf8" });
  if (run.status !== 0) throw new Error(`sql failed: ${run.stderr}`);
  return JSON.parse(run.stdout || "[]");
}

async function signedInPage(browser: Browser, s: GuestSession, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: WEB, viewport });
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
  const dir = join(SHOTS, "U-review-ux");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage });
}

async function fixture(): Promise<{ owner: GuestSession; teamId: string; wf: string; schemaId: string }> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  const seeded = await owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId } });
  expect(seeded.status(), await seeded.text()).toBeLessThan(300);
  const list = (await (await owner.api.get(`/v1/coding/schemas?teamId=${teamId}&status=PUBLISHED`)).json()) as {
    schemas: Array<{ id: string; slug: string }>;
  };
  const schemaId = list.schemas.find((s) => s.slug === "insurance-review")!.id;
  const evidenceId = String(
    sql(
      `INSERT INTO evidence (type, owner_user_id, team_id, organization_id, status, title, updated_at)
       SELECT 'PHOTO', $1, t.id, t.organization_id, 'SIGNED', 'U review', now() FROM teams t WHERE t.id = $2 RETURNING id`,
      [owner.userId, teamId],
    )[0]!.id,
  );
  const wf = String(
    sql(
      `INSERT INTO evidence_review_workflows (evidence_id, team_id, workspace_type, status, updated_at)
       VALUES ($1, $2, 'TEAM', 'QUEUED'::"EvidenceReviewWorkflowStatus", now()) RETURNING id`,
      [evidenceId, teamId],
    )[0]!.id,
  );
  for (const [path, body] of [
    [`/v1/reviewer-ops/reviews/${wf}/assign`, { teamId, assignedToUserId: owner.userId }],
    [`/v1/reviewer-ops/reviews/${wf}/start`, { teamId }],
    [`/v1/reviewer/work/${wf}/bind-schema?teamId=${teamId}`, { schemaId }],
  ] as const) {
    const r = await owner.api.post(path, { data: body });
    expect(r.status(), `${path}: ${await r.text()}`).toBeLessThan(300);
  }
  return { owner, teamId, wf, schemaId };
}

const boundSchema = (wf: string) =>
  String(sql(`SELECT coding_schema_id::text AS s FROM evidence_review_workflows WHERE id = $1`, [wf])[0]?.s ?? "");

test("U1–U3 — template picker Cancel/Escape, Hide assessment, Recommendation, saved versus complete, wording", async ({ browser }) => {
  const { owner, wf, schemaId } = await fixture();
  const { ctx, page } = await signedInPage(browser, owner, { width: 1440, height: 900 });
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && /bind-schema|\/code\b|\/coding\b/.test(r.url())) posts.push(`${r.method()} ${r.url()}`);
  });
  await page.goto(`/reviewer-ops/${wf}`);

  // ---- U1 picker.
  const card = page.locator("[data-coding-schema-binding]");
  await expect(card).toContainText("Template", { timeout: 45_000 });
  await expect(card).toContainText("Insurance Review");
  const toggle = card.locator("[data-coding-schema-binding-toggle]");
  await expect(toggle).toHaveText("Change template");
  await toggle.click();
  const cancel = card.locator("[data-coding-schema-binding-cancel]");
  await expect(cancel).toBeVisible();
  await expect(card.locator("[data-coding-schema-binding-submit]")).toHaveText("Use template");
  await card.scrollIntoViewIfNeeded();
  await shot(page, "u1-picker-open-cancel-visible");
  // Escape from the submit button closes it.
  await card.locator("[data-coding-schema-binding-submit]").focus();
  await page.keyboard.press("Escape");
  await expect(cancel).toHaveCount(0);
  await expect(toggle).toBeFocused();
  // Cancel closes it too.
  await toggle.click();
  await card.locator("[data-coding-schema-binding-cancel]").click();
  await expect(card.locator("[data-coding-schema-binding-cancel]")).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(posts, "no binding request").toEqual([]);
  expect(boundSchema(wf)).toBe(schemaId);

  // ---- U2 assessment.
  const panel = page.locator("[data-review-coding-panel]");
  await expect(panel.locator("#review-coding-title")).toHaveText("Assessment");
  await expect(panel).toContainText("Recommendation");
  await expect(panel).not.toContainText("not the decision");
  const completion = panel.locator("[data-coding-completion]");
  await expect(completion).toHaveText(/^\d+ required fields? remaining$/, { timeout: 30_000 });
  const remainingBefore = Number((await completion.textContent())!.match(/\d+/)![0]);
  const notes = panel.locator("textarea").first();
  await notes.fill("Seen the dent and the invoice.");
  await notes.blur();
  const state = panel.locator("[data-coding-panel-state]");
  await expect(state).toHaveAttribute("data-coding-panel-state", "saved", { timeout: 30_000 });
  await expect(state).toHaveText(`Saved · ${remainingBefore} required field${remainingBefore === 1 ? "" : "s"} remaining`);
  await panel.scrollIntoViewIfNeeded();
  await shot(page, "u2-saved-not-complete");
  const valuesBefore = Number(sql(`SELECT count(*)::int AS n FROM coding_values WHERE workflow_id = $1`, [wf])[0]?.n ?? 0);
  const before = posts.length;
  await panel.getByRole("button", { name: "Hide assessment" }).click();
  await expect(page.locator("#review-coding-body")).toBeHidden();
  await expect(panel.getByRole("button", { name: "Show assessment" })).toHaveAttribute("aria-expanded", "false");
  expect(posts.length, "hiding sends nothing").toBe(before);
  expect(boundSchema(wf)).toBe(schemaId);
  expect(Number(sql(`SELECT count(*)::int AS n FROM coding_values WHERE workflow_id = $1`, [wf])[0]?.n ?? 0)).toBe(valuesBefore);
  await shot(page, "u2-assessment-hidden-template-kept");
  await page.reload();
  await expect(page.locator("[data-review-coding-panel]").getByRole("button", { name: "Show assessment" })).toBeVisible({ timeout: 45_000 });
  await page.locator("[data-review-coding-panel]").getByRole("button", { name: "Show assessment" }).click();
  await expect(page.locator("#review-coding-body")).toBeVisible();

  // ---- U3 wording on Review settings.
  await page.goto("/review/settings?section=schemas");
  await expect(page.locator("main")).toContainText("Review templates", { timeout: 45_000 });
  await expect(page.locator("main")).toContainText("Templates in this workspace");
  await expect(page.locator("main")).not.toContainText(/coding schema/i);
  await shot(page, "u3-settings-review-templates");
  await ctx.close();
});

for (const vp of [
  { label: "1440", width: 1440, height: 900 },
  { label: "768", width: 768, height: 1024 },
  { label: "390", width: 390, height: 844 },
]) {
  test(`U4 — the floating support launcher on the review page at ${vp.label}: present, yields over controls, chat opens, dialogs stay above`, async ({ browser }) => {
    const { owner, wf } = await fixture();
    const { ctx, page } = await signedInPage(browser, owner, { width: vp.width, height: vp.height });
    await page.goto(`/reviewer-ops/${wf}`);
    await expect(page.locator("[data-review-coding-panel]")).toBeVisible({ timeout: 45_000 });
    await expect(page.locator("[data-assistant-inline-entry]")).toHaveCount(0);
    const launcher = page.locator(".assistant-launcher");
    await expect(launcher).toHaveCount(1);
    // At every scroll position the launcher either is clear of controls or has yielded.
    const overlaps: string[] = [];
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      await page.evaluate((fr) => window.scrollTo(0, fr * (document.documentElement.scrollHeight - window.innerHeight)), f);
      await page.waitForTimeout(400);
      overlaps.push(
        ...(await page.evaluate(() => {
          const slot = document.querySelector(".assistant-launcher-slot") as HTMLElement | null;
          if (!slot) return ["no launcher slot"];
          const cs = getComputedStyle(slot);
          if (Number(cs.opacity) === 0 || cs.pointerEvents === "none") return [];
          const a = slot.getBoundingClientRect();
          return Array.from(document.querySelectorAll("main a[href], main button, main input, main textarea, main select, main [role=combobox]"))
            .filter((el) => !el.closest(".assistant-dock"))
            .filter((el) => {
              const b = el.getBoundingClientRect();
              return b.width > 0 && b.height > 0 && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
            })
            .map((el) => (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40));
        })),
      );
      if (f === 0 || f === 1) await shot(page, `u4-${vp.label}-launcher-scroll${f * 100}`);
    }
    expect(overlaps, "the launcher never lies visibly over a control").toEqual([]);
    // The chat opens from the launcher (scroll to the top, where the corner is clear).
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    const slotState = await page.locator(".assistant-launcher-slot").getAttribute("data-assistant-yield");
    if (slotState === "true") await launcher.focus();
    await launcher.click({ force: slotState === "true" });
    await expect(page.locator("[data-assistant-panel]")).toBeVisible({ timeout: 15_000 });
    await shot(page, `u4-${vp.label}-chat-open`);
    // A Review dialog opened while the chat is open is above it and takes the clicks.
    const opener = page.locator("[data-review-escalate-open], button:has-text('Escalate')").first();
    if (await opener.isVisible().catch(() => false)) {
      await opener.click();
      const dialog = page.locator("[role='dialog']").filter({ hasNotText: "assistant" }).last();
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      const onTop = await dialog.evaluate((d) => {
        const r = d.getBoundingClientRect();
        const pts = [
          [r.left + r.width / 2, r.top + r.height / 2],
          [r.right - 8, r.bottom - 8],
        ];
        return pts.every(([x, y]) => {
          const hit = document.elementFromPoint(x!, y!);
          return !!hit && d.contains(hit);
        });
      });
      expect(onTop, "the dialog is above the open chat").toBe(true);
      await shot(page, `u4-${vp.label}-dialog-above-chat`);
      await page.keyboard.press("Escape");
    }
    await ctx.close();
  });
}
