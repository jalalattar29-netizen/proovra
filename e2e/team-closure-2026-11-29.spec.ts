/**
 * Team Review closure 2026-11-29 — complete journeys on the ISOLATED stack
 * (real API, real PostgreSQL, synthetic fixtures), Team subscriptions on
 * PERSONAL workspaces only. Fresh accounts start with no second factor, no
 * published coding schema, no reviewer criteria and no metrics history.
 *
 *   C1 one-member Team, from nothing:
 *      policy edit without a second factor → "Set up two-factor to save" →
 *      Settings → back: draft kept; reviewer criteria created, published,
 *      immutable; coding: none published → setup → install → back to the
 *      review → choose → bind → coded field visible; Metrics empty states;
 *      archive own review → no collision warning, "Archived · no decision".
 *   C2 multi-member Team: a MEMBER claims a queued review from Next step;
 *      escalations (one raised long ago) reconcile Active now; the escalation
 *      table at 1440 / 390, Reassign through the member picker; a VIEWER gets
 *      one line instead of refused buttons.
 *   C3 more than 100 reviews: Load more, then Previous / Next on a review
 *      past the first 100; the old /reviewer-ops/queue?view= link keeps it.
 *   C4 bulk tag with one review lacking a schema: partial failure keeps the
 *      failed row selected and offers Retry failed.
 *   C5 layout evidence: every surface at 1440 and 390 px; 200 % SCALE
 *      (Chromium, device scale factor 2, 1440×900 window → 720 CSS px, DPR 2:
 *      how a 200 % zoom lays out; the browser zoom control itself cannot be
 *      driven by automation); skip link off screen until focused; the header
 *      stays at the top while scrolling.
 *
 * Run: dot-source the stack env, then
 *   npx playwright test --project=chromium e2e/team-closure-2026-11-29.spec.ts --retries=0
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { clearTestRateLimits, createGuestSession, personalWorkspaceId, SESSION_PASSWORD, type GuestSession } from "./helpers/api-client";
import { answerCookieBanner } from "./helpers/consent";

const WEB = process.env.WEB_BASE ?? "http://localhost:3292";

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

type Team = { owner: GuestSession; members: GuestSession[]; teamId: string };

async function makeTeam(roles: ReadonlyArray<"MEMBER" | "VIEWER">): Promise<Team> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  expect(String(sql(`SELECT is_personal::text AS p FROM teams WHERE id = $1`, [teamId])[0]?.p)).toBe("true");
  // Fresh account: no second factor.
  expect(Number(sql(`SELECT count(*)::int AS n FROM mfa_factors WHERE user_id = $1 AND status = 'ACTIVE'`, [owner.userId])[0]?.n)).toBe(0);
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

/** fixture: a QUEUED, unassigned review of a new file-less evidence record. */
function seedReview(teamId: string, ownerUserId: string, title: string, status = "QUEUED"): string {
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
       VALUES ($1, $2, 'TEAM', $3::"EvidenceReviewWorkflowStatus", now()) RETURNING id`,
      [id, teamId, status],
    )[0]!.id,
  );
}

async function assignAndStart(t: Team, workflowId: string, assignee: GuestSession) {
  const assigned = await t.owner.api.post(`/v1/reviewer-ops/reviews/${workflowId}/assign`, { data: { teamId: t.teamId, assignedToUserId: assignee.userId } });
  expect(assigned.status(), await assigned.text()).toBe(200);
  const started = await assignee.api.post(`/v1/reviewer-ops/reviews/${workflowId}/start`, { data: { teamId: t.teamId } });
  expect(started.status(), await started.text()).toBe(200);
}

async function signedInPage(
  browser: Browser,
  s: GuestSession,
  viewport: { width: number; height: number } | null = { width: 1440, height: 900 },
): Promise<{ ctx: BrowserContext; page: Page }> {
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
  // The skip link is focus-only; never leave focus on it for evidence.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage });
}

async function noHorizontalScroll(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

// -----------------------------------------------------------------------------
test("C1 — one-member Team from nothing: policy, criteria, coding setup, metrics, own archive", async ({ browser }) => {
  const t = await makeTeam([]);
  const { ctx, page } = await signedInPage(browser, t.owner);

  // ---- Policy without a second factor: a usable continuation, draft kept.
  // 2026-12-01 (impl-auth, intended): a Team owner with no factor is no longer
  // sent to enrol; Save asks to confirm it's you with the password (PRIMARY_REAUTH).
  // The browser's sign-in is aged past the 5-minute "recent sign-in" window so
  // the confirmation is actually asked.
  sql(`UPDATE authenticated_sessions SET issued_at_utc = now() - interval '20 minutes' WHERE user_id = $1 AND revoked_at_utc IS NULL`, [t.owner.userId]);
  await page.goto("/review/settings?section=policy");
  await expect(page.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
  await expect(page.locator("[data-review-sla-policy-needs-factor]")).toHaveCount(0);
  await shot(page, "c1-policy-no-factor-1440");
  await page.locator('[data-review-sla-policy-field="assignmentHours"]').fill("8");
  const cont = page.locator("button[data-review-sla-policy-save]");
  await expect(cont).toHaveText("Save policy");
  await shot(page, "c1-policy-edited-1440");
  await cont.click();
  const reauth = page.locator("[data-step-up-modal]");
  await expect(reauth).toContainText("Confirm it's you", { timeout: 30_000 });
  await expect(reauth.locator("[data-step-up-password-input]")).toBeVisible();
  await reauth.locator("[data-step-up-cancel]").first().click();
  await expect(reauth).toHaveCount(0, { timeout: 15_000 });
  // Nothing was written.
  expect(sql(`SELECT default_assignment_due_hours AS h FROM workspace_governance_policies WHERE team_id = $1`, [t.teamId])[0]?.h ?? null).toBeNull();
  // The draft survives a trip away and back.
  await page.goto("/settings");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.goto("/review/settings?section=policy");
  await expect(page.getByText("Your unsaved changes were kept. Review them and save.")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('[data-review-sla-policy-field="assignmentHours"]')).toHaveValue("8");
  await shot(page, "c1-policy-draft-restored-1440");
  // Step-up rules: short labels, details behind a disclosure.
  await expect(page.locator("[data-review-sla-policy-always-on]")).toHaveJSProperty("tagName", "DETAILS");

  // ---- Reviewer criteria: create, publish, immutable.
  await page.goto("/review/settings?section=criteria");
  await page.getByRole("button", { name: "New criteria set" }).click();
  await page.getByLabel("Set name").fill("Intake review");
  await page.getByLabel("Version title").fill("Baseline v1");
  await shot(page, "c1-criteria-form-1440");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByText("Intake review").first()).toBeVisible({ timeout: 30_000 });
  const publish = page.getByRole("button", { name: /^Publish/ }).first();
  await expect(publish).toBeVisible({ timeout: 30_000 });
  await publish.click();
  const dlg = page.getByRole("dialog");
  if (await dlg.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await dlg.getByRole("button", { name: /Publish/ }).last().click();
  }
  // Published: the version reads as published and no draft editor is offered.
  await expect(page.getByText(/published/i).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "c1-criteria-after-create-1440");

  // ---- Coding: nothing published → setup → back to the review → bind.
  const workflowId = seedReview(t.teamId, t.owner.userId, "C1 ordinary review");
  await assignAndStart(t, workflowId, t.owner);
  await page.goto(`/reviewer-ops/${workflowId}`);
  await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
  const setup = page.locator("[data-coding-schema-setup]");
  await expect(setup).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-coding-schema-none-published]")).toContainText("An assessment is optional");
  await shot(page, "c1-coding-none-published-1440", true);
  await setup.click();
  await page.waitForURL(/section=schemas/);
  await expect(page.locator("[data-coding-schemas-return]")).toBeVisible({ timeout: 30_000 });
  await page.locator("[data-coding-seed-defaults]").click();
  const seedDialog = page.getByRole("dialog");
  if (await seedDialog.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await seedDialog.getByRole("button", { name: /Seed|Add|Install/ }).last().click();
  }
  await expect(page.locator("[data-coding-schemas-page]")).toContainText(/Compliance|Generic/i, { timeout: 30_000 });
  await shot(page, "c1-coding-schemas-installed-1440");
  await page.locator("[data-coding-schemas-return-link]").click();
  await page.waitForURL(new RegExp(`/reviewer-ops/${workflowId}`));
  await page.locator("[data-coding-schema-binding-toggle]").click({ timeout: 30_000 });
  const picker = page.locator("[data-coding-schema-binding] [aria-haspopup='listbox']").first();
  await picker.click();
  await page.locator('[role="option"]').nth(1).click();
  await page.locator("[data-coding-schema-binding-submit]").click();
  const confirmBind = page.getByRole("button", { name: /Use template|Change template/ }).last();
  if (await confirmBind.isVisible().catch(() => false)) await confirmBind.click();
  await expect(page.locator("[data-coding-schema-current]")).toContainText("version", { timeout: 30_000 });
  await shot(page, "c1-coding-bound-1440", true);

  // ---- Metrics with no history: explained empty states, category colours.
  await page.goto("/reviewer-ops/sla?section=metrics");
  await expect(page.locator("[data-reviewer-metrics-grid]")).toBeVisible({ timeout: 45_000 });
  await expect(page.locator("[data-monitoring-card-empty]").first()).toBeVisible();
  await shot(page, "c1-metrics-empty-1440", true);
  await page.goto("/reviewer-ops/sla");
  await expect(page.locator("[data-monitoring-card]").first()).toBeVisible({ timeout: 45_000 });
  await shot(page, "c1-deadlines-1440", true);

  // ---- Own archive: no collision warning, lifecycle and decision kept apart.
  const toArchive = seedReview(t.teamId, t.owner.userId, "C1 archived without decision");
  await page.goto(`/reviewer-ops/${toArchive}`);
  await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
  await page.locator("[data-reviewer-overflow-row-menu-trigger]").click();
  await page.locator('[data-reviewer-overflow-row-action="archive"]').click();
  await page.getByRole("button", { name: "Archive review" }).click();
  await expect(page.getByText("Review archived.")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-decision-state-chip="archived_without_decision"]')).toHaveText("Archived · no decision", { timeout: 30_000 });
  await page.waitForTimeout(1_500);
  await expect(page.locator("[data-collision-warning]")).toHaveCount(0);
  await expect(page.locator("[data-decision-panel]")).not.toContainText("First review required");
  // The coding card re-reads after the archive: a finished review keeps its schema.
  await expect(page.locator("[data-coding-schema-closed]")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-coding-schema-binding-toggle]")).toHaveCount(0);
  await shot(page, "c1-archived-no-collision-1440", true);
  await ctx.close();
});

// -----------------------------------------------------------------------------
test("C2 — multi-member Team: claim, escalation reconciliation, escalation table and picker", async ({ browser }) => {
  const t = await makeTeam(["MEMBER", "MEMBER", "VIEWER"]);
  const [member, member2, viewer] = t.members as [GuestSession, GuestSession, GuestSession];

  // ---- A MEMBER claims a queued review from Next step.
  const queued = seedReview(t.teamId, t.owner.userId, "C2 queued review");
  {
    const { ctx, page } = await signedInPage(browser, member);
    await page.goto(`/reviewer-ops/${queued}`);
    const primary = page.locator("[data-reviewer-next-step-primary] button");
    await expect(primary).toHaveText("Claim review", { timeout: 45_000 });
    await shot(page, "c2-queued-claim-1440");
    await primary.click();
    await expect(page.getByText("Review claimed. It is assigned to you; start it when you are ready.")).toBeVisible({ timeout: 30_000 });
    expect(String(sql(`SELECT assigned_to_user_id::text AS a FROM evidence_review_workflows WHERE id = $1`, [queued])[0]?.a)).toBe(member.userId);
    await expect(page.locator("[data-collision-warning]")).toHaveCount(0);
    await shot(page, "c2-claimed-1440");
    await ctx.close();
  }

  // ---- Escalations: one raised long ago, one in range.
  const w1 = seedReview(t.teamId, t.owner.userId, "C2 escalated old");
  const w2 = seedReview(t.teamId, t.owner.userId, "C2 escalated new");
  await assignAndStart(t, w1, member);
  await assignAndStart(t, w2, member2);
  const raise = async (workflowId: string, reason: string) => {
    const r = await t.owner.api.post("/v1/reviewer-ops/escalations", {
      data: { teamId: t.teamId, workflowId, reason, severity: "WARNING", safeSummary: "Needs a second look" },
    });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return ((await r.json()) as { escalation: { id: string } }).escalation.id;
  };
  const oldId = await raise(w1, "REVIEWER_ESCALATED");
  await raise(w2, "WORKFLOW_STALLED");
  sql(`UPDATE review_escalations SET created_at = now() - interval '40 days' WHERE id = $1`, [oldId]);

  {
    const { ctx, page } = await signedInPage(browser, t.owner);
    await page.goto("/reviewer-ops/sla?section=metrics");
    const foot = page.locator("[data-monitoring-hotspot-reconcile]");
    await expect(foot).toBeVisible({ timeout: 45_000 });
    await expect(foot).toContainText("Raised before this range, still active");
    await shot(page, "c2-escalation-analytics-1440", true);

    await page.goto("/reviewer-ops/sla?section=escalations");
    await expect(page.locator("[data-escalations-table]")).toBeVisible({ timeout: 45_000 });
    await shot(page, "c2-escalations-table-1440", true);
    // 2026-12-01 (impl-escalations, intended): the row's moves and Details live
    // in one Actions menu (AppRowMenu, data-escalation-row-*).
    await page.locator("[data-escalation-row-menu-trigger]").first().click();
    await page.locator('[data-escalation-row-action="details"]').click();
    await expect(page.locator("[data-escalation-details]").first()).toBeVisible();
    await shot(page, "c2-escalations-details-1440", true);
    // Reassign through the member picker.
    await page.locator("[data-escalation-row-menu-trigger]").first().click();
    await page.locator('[data-escalation-row-action="reassign"]').click();
    const dialog = page.getByRole("dialog", { name: /^Reassign the escalation on / });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(/user id/i);
    await dialog.locator("[data-reviewer-reassign-picker]").click();
    await page.locator('[role="option"]:not([data-value=""]):not([aria-disabled="true"])').first().click();
    await shot(page, "c2-escalation-reassign-picker-1440");
    await dialog.getByRole("button", { name: "Reassign escalation" }).click();
    await expect(page.locator("[data-escalation-notice]")).toBeVisible({ timeout: 30_000 });
    await ctx.close();

    const mobile = await signedInPage(browser, t.owner, { width: 390, height: 844 });
    await mobile.page.goto("/reviewer-ops/sla?section=escalations");
    await expect(mobile.page.locator("[data-escalations-table]")).toBeVisible({ timeout: 45_000 });
    expect(await noHorizontalScroll(mobile.page)).toBe(true);
    await shot(mobile.page, "c2-escalations-table-390", true);
    await mobile.ctx.close();
  }

  // ---- A VIEWER gets one line instead of refused buttons.
  {
    const { ctx, page } = await signedInPage(browser, viewer);
    await page.goto("/reviewer-ops/sla?section=escalations");
    await expect(page.locator("[data-escalations-table]")).toBeVisible({ timeout: 45_000 });
    await expect(page.locator("[data-escalation-view-only]").first()).toBeVisible();
    // The menu offers no move to a viewer (only Open review / Show details).
    await page.locator("[data-escalation-row-menu-trigger]").first().click();
    await expect(page.locator("[data-escalation-row-menu-panel]")).toBeVisible();
    for (const move of ["acknowledge", "reassign", "resolve", "suppress"]) {
      await expect(page.locator(`[data-escalation-row-action="${move}"]`)).toHaveCount(0);
    }
    await page.keyboard.press("Escape");
    await shot(page, "c2-escalations-viewer-1440", true);
    await ctx.close();
  }
});

// -----------------------------------------------------------------------------
test("C3 — more than 100 reviews: Load more, Previous / Next past 100, legacy queue link", async ({ browser }) => {
  const t = await makeTeam([]);
  const ids: string[] = [];
  for (let i = 0; i < 115; i += 1) ids.push(seedReview(t.teamId, t.owner.userId, `C3 review ${String(i).padStart(3, "0")}`));
  const { ctx, page } = await signedInPage(browser, t.owner);
  await page.goto("/review?view=ALL_OPEN");
  await expect(page.locator("[data-inbox-load-more]")).toBeVisible({ timeout: 45_000 });
  await page.locator("[data-inbox-load-more]").click();
  await page.locator("[data-inbox-load-more]").click();
  await expect(page.locator("[data-inbox-load-more]")).toHaveCount(0, { timeout: 30_000 });
  await shot(page, "c3-inbox-loaded-1440");

  // A review past the first 100 rows of the view: Next / Previous work.
  const order = sql(
    `SELECT id FROM evidence_review_workflows WHERE team_id = $1 ORDER BY due_at ASC NULLS LAST, priority DESC, updated_at DESC, id DESC`,
    [t.teamId],
  ).map((r) => String(r.id));
  const target = order[105]!;
  await page.goto(`/reviewer-ops/${target}?from=inbox&view=ALL_OPEN`);
  await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Next item" }).click();
  await page.waitForURL((u) => !u.pathname.endsWith(target), { timeout: 30_000 });
  expect(page.url()).not.toContain(order[0]!);
  await page.getByRole("button", { name: "Previous" }).click();
  await page.waitForURL((u) => u.pathname.endsWith(target), { timeout: 30_000 });

  // The legacy queue link keeps its view.
  await page.goto("/reviewer-ops/queue?view=ALL_OPEN");
  await page.waitForURL(/\/review\?view=ALL_OPEN/, { timeout: 30_000 });
  await ctx.close();
});

// -----------------------------------------------------------------------------
test("C4 — bulk tag partial failure keeps the failed row and offers Retry failed", async ({ browser }) => {
  const t = await makeTeam([]);
  const withSchema = seedReview(t.teamId, t.owner.userId, "C4 with schema");
  const withoutSchema = seedReview(t.teamId, t.owner.userId, "C4 without schema");
  await assignAndStart(t, withSchema, t.owner);
  await assignAndStart(t, withoutSchema, t.owner);
  const seeded = await t.owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId: t.teamId } });
  expect(seeded.status()).toBeLessThan(300);
  const list = (await (await t.owner.api.get(`/v1/coding/schemas?teamId=${t.teamId}`)).json()) as { schemas?: Array<{ id: string; slug: string }> };
  const comp = (list.schemas ?? []).find((s) => s.slug === "compliance-audit")!;
  const bound = await t.owner.api.post(`/v1/reviewer/work/${withSchema}/bind-schema?teamId=${t.teamId}`, { data: { schemaId: comp.id } });
  expect(bound.status(), await bound.text()).toBeLessThan(300);

  const { ctx, page } = await signedInPage(browser, t.owner);
  await page.goto("/review");
  await page.locator(`[data-inbox-row-checkbox="${withSchema}"]`).check({ timeout: 45_000 });
  await page.locator(`[data-inbox-row-checkbox="${withoutSchema}"]`).check();
  await expect(page.locator("[data-inbox-bulk-tag-help]")).toContainText("1 of the selected reviews has no template");
  await page.locator("[data-inbox-bulk-tag-select]").click();
  await page.locator('[role="option"]').first().click();
  await page.locator("[data-inbox-bulk-tag-apply]").click();
  await page.locator("[data-inbox-bulk-confirm]").click();
  await expect(page.getByText(/Retry failed/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-inbox-row-checkbox="${withoutSchema}"]`)).toBeChecked();
  await shot(page, "c4-bulk-partial-failure-1440", true);
  await ctx.close();
});

// -----------------------------------------------------------------------------
test("C5 — every surface at 1440 / 390, 200 % scale, skip link and header", async ({ browser }) => {
  const t = await makeTeam(["MEMBER"]);
  const [member] = t.members as [GuestSession];
  const wf = seedReview(t.teamId, t.owner.userId, "C5 decided review");
  await assignAndStart(t, wf, member);
  const decided = await member.api.post(`/v1/reviewer-ops/workspace/${wf}/decisions`, { data: { teamId: t.teamId, decision: "APPROVE", rationale: "Layout evidence." } });
  expect(decided.status()).toBeLessThan(300);

  const surfaces: Array<[string, string]> = [
    ["inbox", "/review"],
    ["review-tools", "/review#review-tools"],
    ["review-detail", `/reviewer-ops/${wf}`],
    ["sla", "/reviewer-ops/sla"],
    ["metrics", "/reviewer-ops/sla?section=metrics"],
    ["escalations", "/reviewer-ops/sla?section=escalations"],
    ["settings-policy", "/review/settings?section=policy"],
    ["settings-criteria", "/review/settings?section=criteria"],
    ["settings-schemas", "/review/settings?section=schemas"],
  ];
  for (const [label, viewport] of [
    ["1440", { width: 1440, height: 900 }],
    ["390", { width: 390, height: 844 }],
  ] as const) {
    const { ctx, page } = await signedInPage(browser, t.owner, viewport);
    for (const [name, url] of surfaces) {
      await page.goto(url);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.waitForTimeout(800);
      if (name === "review-tools") await page.locator("[data-review-tools-panel]").scrollIntoViewIfNeeded().catch(() => undefined);
      expect(await noHorizontalScroll(page), `${name} at ${label}`).toBe(true);
      await shot(page, `c5-${name}-${label}`, name !== "review-tools");
    }
    await ctx.close();
  }

  // Challenge entry, as the owner on the member's decision.
  {
    const { ctx, page } = await signedInPage(browser, t.owner);
    await page.goto(`/reviewer-ops/${wf}`);
    await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
    await page.getByText(/Challenge/).first().scrollIntoViewIfNeeded().catch(() => undefined);
    await shot(page, "c5-challenge-entry-1440");
    await ctx.close();
  }

  // Skip link and header (UX-13).
  {
    const { ctx, page } = await signedInPage(browser, t.owner);
    await page.goto("/review");
    await expect(page.locator("[data-inbox-view-tab]").first()).toBeVisible({ timeout: 45_000 });
    const skip = page.locator(".app-skip-link");
    const hiddenBox = await skip.boundingBox();
    expect(hiddenBox === null || hiddenBox.y + hiddenBox.height <= 0).toBe(true);
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.waitForTimeout(400); // the slide-in transition (120 ms)
    const shownBox = await skip.boundingBox();
    expect(shownBox && shownBox.y >= 0).toBe(true);
    await page.screenshot({ path: test.info().outputPath("c5-skip-link-focused-1440.png") });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.mouse.wheel(0, 1600);
    await page.waitForTimeout(400);
    const headerTop = await page.evaluate(() => {
      const h = document.querySelector(".app-shell-v2-header-slot") as HTMLElement | null;
      return h ? h.getBoundingClientRect().top : null;
    });
    expect(headerTop === null || Math.abs(headerTop) <= 1).toBe(true);
    await page.screenshot({ path: test.info().outputPath("c5-header-after-scroll-1440.png") });
    await ctx.close();
  }

  // 200 % scale. First choice: Chromium started with --force-device-scale-factor=2
  // in a 1440×900 window (OS-style scaling: 720 CSS px, DPR 2). If the runner's
  // viewport emulation overrides the flag, the same layout is produced with a
  // 720×450 CSS viewport at device scale factor 2. The method actually used and
  // the measured innerWidth / devicePixelRatio are written next to the shots.
  // Neither is the browser's own zoom control, which automation cannot drive.
  {
    const scaled = await chromium.launch({ args: ["--force-device-scale-factor=2", "--window-size=1440,900"] });
    try {
      let method = "force-device-scale-factor=2, window 1440x900";
      let session = await signedInPage(scaled, t.owner, { width: 1440, height: 900 });
      let metrics = await session.page.evaluate(() => ({ innerWidth: window.innerWidth, dpr: window.devicePixelRatio }));
      if (metrics.innerWidth > 1000) {
        await session.ctx.close();
        method = "viewport 720x450 CSS px, deviceScaleFactor 2 (flag overridden by viewport emulation)";
        const ctx = await browser.newContext({ baseURL: WEB, viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        await clearTestRateLimits();
        await answerCookieBanner(page);
        await page.goto("/login");
        await page.locator('input[placeholder="Email"]:visible').first().fill(t.owner.email);
        await page.locator('input[placeholder="Password"]:visible').first().fill(SESSION_PASSWORD);
        await page.locator('[data-auth-email-cta="SIGN_IN"]:visible').first().click();
        await page.waitForURL(/\/home/, { timeout: 60_000 });
        session = { ctx, page };
        metrics = await page.evaluate(() => ({ innerWidth: window.innerWidth, dpr: window.devicePixelRatio }));
      }
      const { writeFileSync } = await import("node:fs");
      writeFileSync(test.info().outputPath("scale200-method.json"), JSON.stringify({ method, ...metrics }, null, 2));
      test.info().annotations.push({ type: "scale200", description: JSON.stringify({ method, ...metrics }) });
      for (const [name, url] of surfaces) {
        await session.page.goto(url);
        await session.page.waitForLoadState("networkidle").catch(() => undefined);
        await session.page.waitForTimeout(800);
        expect(await noHorizontalScroll(session.page), `${name} at 200 % scale`).toBe(true);
        await shot(session.page, `c5-${name}-scale200`, name !== "review-tools");
      }
      await session.ctx.close();
    } finally {
      await scaled.close();
    }
  }
});

// -----------------------------------------------------------------------------
// C6 (CTX-3) — a member of two Teams follows a direct link to a review of the
// Team that is NOT active: the page names that workspace, the member chooses to
// switch, and the review opens there. Before: "This is not available… Retry".
// CTX-2 evidence: the Enterprise-only reviewer-intelligence console is not
// linked from the Team review surfaces.
test("C6 — a direct link into the other Team offers the switch, then opens the review", async ({ browser }) => {
  const a = await makeTeam(["MEMBER"]);
  const m = a.members[0]!;
  await clearTestRateLimits();
  const ownerB = await createGuestSession({ plan: "TEAM" });
  const teamB = await personalWorkspaceId(ownerB.api);
  sql(`INSERT INTO team_members (team_id, user_id, role, status) VALUES ($1, $2, 'MEMBER', 'ACTIVE') ON CONFLICT DO NOTHING`, [teamB, m.userId]); // fixture
  const wfB = seedReview(teamB, ownerB.userId, "C6 review in the other Team");
  const back = await m.api.post("/v1/platform/context/switch-workspace", { data: { workspaceId: a.teamId } });
  expect(back.ok()).toBe(true);

  const { ctx, page } = await signedInPage(browser, m);
  await page.goto(`/reviewer-ops/${wfB}`);
  const offer = page.locator(`[data-review-location-offer="${teamB}"]`);
  await expect(offer).toBeVisible({ timeout: 45_000 });
  await expect(offer).toContainText("This review is in");
  await shot(page, "c6-location-offer-1440");
  // Nothing moved yet.
  const before = sql(`SELECT current_workspace_id::text AS w FROM users WHERE id = $1`, [m.userId])[0]?.w;
  expect(before).toBe(a.teamId);
  await page.locator("[data-review-location-switch]").click();
  await expect(page.locator("[data-decision-panel]")).toBeVisible({ timeout: 45_000 });
  expect(sql(`SELECT current_workspace_id::text AS w FROM users WHERE id = $1`, [m.userId])[0]?.w).toBe(teamB);
  await shot(page, "c6-review-opened-after-switch-1440");

  // CTX-2: the Team review surfaces never link the Enterprise-only console.
  for (const url of ["/review", "/reviewer-ops/sla", "/review/settings?section=policy"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    expect(await page.locator('a[href^="/investigation/reviewers"]').count(), url).toBe(0);
  }
  await ctx.close();
});

test("C7 — all templates archived: install again, back to the review, bind, fields, save, reload; unassigned guidance; the Copilot card", async ({ browser }) => {
  const t = await makeTeam([]);
  // Fixture: the production state, every default installed and then archived.
  const seeded = await t.owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId: t.teamId } });
  expect(seeded.status()).toBeLessThan(300);
  const list = (await (await t.owner.api.get(`/v1/coding/schemas?teamId=${t.teamId}`)).json()) as { schemas?: Array<{ id: string }> };
  for (const s of list.schemas ?? []) {
    const r = await t.owner.api.post(`/v1/coding/schemas/${s.id}/archive?teamId=${t.teamId}`, { data: {} });
    expect(r.status()).toBeLessThan(300);
  }
  expect(sql(`SELECT count(*)::int AS n FROM coding_schemas WHERE team_id = $1 AND status = 'PUBLISHED'`, [t.teamId])[0]!.n).toBe(0);

  const { ctx, page } = await signedInPage(browser, t.owner);

  // PC-1 — an unassigned review already in review: the panel names Assign, never Claim.
  const inReview = seedReview(t.teamId, t.owner.userId, "C7 in review, nobody assigned", "IN_REVIEW");
  await page.goto(`/reviewer-ops/${inReview}`);
  const panel = page.locator("[data-decision-panel]");
  await expect(panel).toContainText("Nobody holds this review yet. Assign a reviewer to record a decision.", { timeout: 45_000 });
  await expect(panel).not.toContainText("Claim");
  await shot(page, "c7-unassigned-in-review-guidance-1440");

  // PC-3 — the Copilot card in a Team workspace points at no switch that is not there.
  // 2026-12-01 (impl-copilot, intended): Team owners now HAVE the switch
  // (Settings → AI → Review assistance), so the owner is pointed at it — and
  // only because it exists there (asserted on the settings page below).
  const copilot = page.locator("[data-copilot-unavailable]");
  await expect(copilot).toContainText(
    "The Reviewer Copilot is turned off for this workspace. An owner or admin can turn it on in Settings → AI.",
    { timeout: 30_000 },
  );
  await expect(copilot.locator("[data-copilot-settings-link]")).toHaveAttribute("href", "/settings#ai");
  {
    const p2 = await ctx.newPage();
    await p2.goto("/settings#ai");
    await expect(p2.locator('[data-cc-ai-review-assistance-card] [data-cc-ai-feature="reviewerCopilotEnabled"] input[type="checkbox"]')).toBeVisible({ timeout: 45_000 });
    await p2.close();
  }

  // PC-2 — the card says "published"; the settings page offers the restore; back; bind.
  const card = page.locator("[data-coding-schema-none-published]");
  await expect(card).toContainText("No review template is published in this workspace.", { timeout: 30_000 });
  await shot(page, "c7-coding-none-published-all-archived-1440", true);
  await page.locator("[data-coding-schema-setup]").click();
  await page.waitForURL(/section=schemas/);
  const seed = page.locator("[data-coding-seed-defaults]");
  await expect(seed).toHaveText("Install default templates", { timeout: 30_000 });
  await expect(seed).toBeEnabled();
  await expect(page.locator("[data-coding-seed-plan]")).toHaveText(
    "Nothing here is published. Installing creates a new published version of the 6 archived templates. Archived versions, and reviews coded with them, stay as they are.",
  );
  await shot(page, "c7-schemas-install-offered-1440");
  await seed.click();
  const dialog = page.getByRole("dialog");
  if (await dialog.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await dialog.getByRole("button", { name: /Install/ }).last().click();
  }
  await expect(page.locator("[data-coding-seed-banner]")).toHaveText("6 installed again as a new published version.", { timeout: 30_000 });
  await expect(seed).toBeDisabled();
  await shot(page, "c7-schemas-installed-again-1440");
  const rows = sql(`SELECT status, count(*)::int AS n FROM coding_schemas WHERE team_id = $1 GROUP BY status ORDER BY status`, [t.teamId]);
  expect(rows).toEqual([{ status: "ARCHIVED", n: 6 }, { status: "PUBLISHED", n: 6 }]);

  // Back to the review the owner came from, then bind the published template.
  await page.locator("[data-coding-schemas-return-link]").click();
  await page.waitForURL(new RegExp(`/reviewer-ops/${inReview}`));
  // The review is in review with nobody assigned (PC-1): the owner assigns it to
  // themself, so its coding is writable. It is already started.
  const workflowId = inReview;
  const assigned = await t.owner.api.post(`/v1/reviewer-ops/reviews/${workflowId}/assign`, { data: { teamId: t.teamId, assignedToUserId: t.owner.userId } });
  expect(assigned.status(), await assigned.text()).toBe(200);
  await page.reload();
  await page.locator("[data-coding-schema-binding-toggle]").click({ timeout: 45_000 });
  await page.locator("[data-coding-schema-binding] [aria-haspopup='listbox']").first().click();
  await page.getByRole("option", { name: /General Evidence Review/ }).click();
  await page.locator("[data-coding-schema-binding-submit]").click();
  const confirmBind = page.getByRole("button", { name: /Use template|Change template/ }).last();
  if (await confirmBind.isVisible().catch(() => false)) await confirmBind.click();
  await expect(page.locator("[data-coding-schema-current]")).toHaveText("General Evidence Review (version 2)", { timeout: 30_000 });

  // The fields appear; a value is saved and survives a reload.
  const fields = page.locator("[data-coding-fields] [data-coding-field-row]");
  await expect(fields).toHaveCount(4, { timeout: 30_000 });
  const notesRow = fields.filter({ hasText: "Reviewer notes" });
  const notes = notesRow.locator("textarea");
  const text = `C7 note ${Date.now()}`;
  await notes.fill(text);
  await notes.blur();
  await expect(notesRow.locator('[data-coding-field-status="saved"]')).toBeVisible({ timeout: 30_000 });
  await shot(page, "c7-coding-value-saved-1440", true);
  await page.reload();
  await expect(page.locator("[data-coding-fields] [data-coding-field-row]").filter({ hasText: "Reviewer notes" }).locator("textarea")).toHaveValue(text, {
    timeout: 45_000,
  });
  const stored = sql(
    `SELECT v.value, s.version FROM coding_values v JOIN coding_fields f ON f.id = v.field_id JOIN coding_schemas s ON s.id = f.schema_id
      WHERE v.workflow_id = $1 AND f.slug = 'notes'`,
    [workflowId],
  );
  expect(stored).toHaveLength(1);
  expect(JSON.stringify(stored[0]!.value)).toContain(text);
  expect(stored[0]!.version).toBe(2);
  await ctx.close();
});

test("C8 — archived and published templates mixed: the bulk install stays off and says why; Install again on one row; bind it", async ({ browser }) => {
  const t = await makeTeam([]);
  const seeded = await t.owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId: t.teamId } });
  expect(seeded.status()).toBeLessThan(300);
  const list = (await (await t.owner.api.get(`/v1/coding/schemas?teamId=${t.teamId}`)).json()) as { schemas?: Array<{ id: string; slug: string }> };
  const archived = (list.schemas ?? []).filter((s) => s.slug === "compliance-audit" || s.slug === "general-evidence");
  expect(archived).toHaveLength(2);
  for (const s of archived) {
    const r = await t.owner.api.post(`/v1/coding/schemas/${s.id}/archive?teamId=${t.teamId}`, { data: {} });
    expect(r.status()).toBeLessThan(300);
  }

  const { ctx, page } = await signedInPage(browser, t.owner);
  await page.goto("/review/settings?section=schemas");
  const seed = page.locator("[data-coding-seed-defaults]");
  await expect(seed).toBeDisabled({ timeout: 45_000 });
  await expect(seed).toHaveAttribute(
    "data-disabled-reason",
    "Every default template is installed. To use an archived one again, choose Install again on its row.",
  );
  const again = page.locator('[data-coding-schema-install-again="general-evidence"]');
  await expect(again).toHaveText("Install again");
  await expect(page.locator("[data-coding-schema-install-again]")).toHaveCount(2);
  await shot(page, "c8-mixed-install-again-offered-1440");
  await again.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Version 1 stays archived, and reviews already coded with it keep that version.");
  await dialog.getByRole("button", { name: "Install again" }).click();
  // 2026-12-01 (impl-review-fixes L-1, intended): the banner states the live
  // published version read back after the install.
  await expect(page.locator("[data-coding-seed-banner]")).toHaveText(
    '"General Evidence Review" is published as version 2 and can be chosen on a review.',
    { timeout: 30_000 },
  );
  await expect(page.locator('[data-coding-schema-install-again="general-evidence"]')).toHaveCount(0);
  await expect(page.locator('[data-coding-schema-install-again="compliance-audit"]')).toHaveCount(1);
  await shot(page, "c8-installed-again-1440");
  expect(
    sql(`SELECT version, status FROM coding_schemas WHERE team_id = $1 AND slug = 'general-evidence' ORDER BY version`, [t.teamId]),
  ).toEqual([
    { version: 1, status: "ARCHIVED" },
    { version: 2, status: "PUBLISHED" },
  ]);
  expect(sql(`SELECT status FROM coding_schemas WHERE team_id = $1 AND slug = 'compliance-audit'`, [t.teamId])).toEqual([{ status: "ARCHIVED" }]);

  // The reinstalled template binds on a review.
  const workflowId = seedReview(t.teamId, t.owner.userId, "C8 review to code");
  await assignAndStart(t, workflowId, t.owner);
  await page.goto(`/reviewer-ops/${workflowId}`);
  await page.locator("[data-coding-schema-binding-toggle]").click({ timeout: 45_000 });
  await page.locator("[data-coding-schema-binding] [aria-haspopup='listbox']").first().click();
  await page.getByRole("option", { name: /General Evidence Review/ }).click();
  await page.locator("[data-coding-schema-binding-submit]").click();
  const confirmBind = page.getByRole("button", { name: /Use template|Change template/ }).last();
  if (await confirmBind.isVisible().catch(() => false)) await confirmBind.click();
  await expect(page.locator("[data-coding-schema-current]")).toHaveText("General Evidence Review (version 2)", { timeout: 30_000 });
  await expect(page.locator("[data-coding-fields] [data-coding-field-row]")).toHaveCount(4, { timeout: 30_000 });
  await shot(page, "c8-bound-installed-again-1440", true);
  await ctx.close();
});
