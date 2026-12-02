/**
 * 2026-12-02 — FIRST CREATES on the ISOLATED stack: a new Team workspace with no
 * saved views and no workspace governance policy row (the state in which both
 * production inserts failed, Sentry 165133362 / 165134509).
 *
 *   F1 private view: create → reload → listed → apply opens its view.
 *   F2 shared view: the member sees it (and not the owner's private one).
 *   F3 duplicate name and invalid input: refused with the reason; entries kept.
 *   F4 cancel: no request, no row.
 *   F5 storage failure (a NOT NULL violation on insert, the production error
 *      class, injected for this workspace only): "Couldn't save this view. Your
 *      entries are kept." with a reference, no success, no row; retry after the
 *      fault is cleared saves.
 *   P1 first policy save (no row): read version → confirm it's you → created →
 *      read back; P1b a second save updates (version + 1).
 *   P2 storage failure on the first policy create: "Couldn't save these
 *      settings. Your changes are kept.", draft kept, no row; retry after the
 *      fault — records whether identity is asked again — saves.
 *   P3 stale version: a second tab saving after the first is refused; nothing
 *      written.
 *
 * The fault is a BEFORE INSERT trigger scoped to the test workspace's team_id,
 * raising SQLSTATE 23502 (not_null_violation) — what Prisma reports as P2011
 * "Null constraint violation on the (not available)". It is dropped in finally.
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

/** Inject the production error class (23502 on INSERT) for ONE workspace only. */
function injectInsertFault(table: "saved_search_views" | "workspace_governance_policies", teamId: string): () => void {
  const name = `e2e_fault_${table}_${teamId.replace(/-/g, "").slice(0, 12)}`;
  sql(`CREATE OR REPLACE FUNCTION e2e_fail_insert_for_team() RETURNS trigger AS $f$
       BEGIN
         IF NEW.team_id = TG_ARGV[0]::uuid THEN
           RAISE EXCEPTION USING ERRCODE = 'not_null_violation',
             MESSAGE = 'null value in column "e2e_fault" of relation "' || TG_TABLE_NAME || '" violates not-null constraint',
             DETAIL = 'Failing row contains (injected).';
         END IF;
         RETURN NEW;
       END $f$ LANGUAGE plpgsql`);
  sql(`CREATE TRIGGER ${name} BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION e2e_fail_insert_for_team('${teamId}')`);
  return () => sql(`DROP TRIGGER IF EXISTS ${name} ON "${table}"`);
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

async function shot(page: Page, journey: string, name: string): Promise<void> {
  const dir = join(SHOTS, journey);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

const viewRows = (teamId: string) =>
  sql(`SELECT name, visibility FROM saved_search_views WHERE team_id = $1 AND scope = 'REVIEWER_OPS' ORDER BY created_at`, [teamId]);
const policyRow = (teamId: string) => {
  const r = sql(`SELECT default_assignment_due_hours AS h, version FROM workspace_governance_policies WHERE team_id = $1`, [teamId])[0];
  return r ? { hours: (r.h as number | null) ?? null, version: Number(r.version) } : null;
};
function ageSessions(userId: string): void {
  sql(`UPDATE authenticated_sessions SET issued_at_utc = now() - interval '20 minutes' WHERE user_id = $1 AND revoked_at_utc IS NULL`, [userId]);
}

async function teamWithMember(): Promise<{ owner: GuestSession; member: GuestSession; teamId: string }> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  await clearTestRateLimits();
  const member = await createGuestSession();
  sql(`INSERT INTO team_members (team_id, user_id, role, status) VALUES ($1, $2, 'MEMBER', 'ACTIVE') ON CONFLICT DO NOTHING`, [teamId, member.userId]); // fixture
  const switched = await member.api.post("/v1/platform/context/switch-workspace", { data: { workspaceId: teamId } });
  expect(switched.ok(), await switched.text()).toBe(true);
  return { owner, member, teamId };
}

// =============================================================================
test("F1–F5 — saved Review views from nothing: private, shared, duplicate, invalid, cancel, storage failure and retry", async ({ browser }) => {
  const J = "F-saved-views";
  const { owner, member, teamId } = await teamWithMember();
  expect(viewRows(teamId)).toEqual([]);
  const { ctx, page } = await signedInPage(browser, owner);
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/v1/reviewer-ops/saved-views")) posts.push(r.url());
  });

  // ---- F4 cancel: no request, no row.
  await page.goto("/review?view=OVERDUE");
  await page.locator("[data-reviewer-saved-view-create]").click({ timeout: 45_000 });
  const form = page.locator("[data-reviewer-saved-view-form]");
  await form.locator("[data-reviewer-saved-view-name]").fill("Cancelled view");
  await form.locator("[data-reviewer-saved-view-cancel]").click();
  await expect(form).toHaveCount(0);
  expect(posts).toHaveLength(0);
  expect(viewRows(teamId)).toEqual([]);

  // ---- F3 invalid input: an empty name cannot be submitted.
  await page.locator("[data-reviewer-saved-view-create]").click();
  await form.locator("[data-reviewer-saved-view-name]").fill("   ");
  const submit = form.locator("[data-reviewer-saved-view-submit]");
  if (await submit.isEnabled()) {
    await submit.click();
    await page.waitForTimeout(500);
  }
  expect(posts, "a blank name is never sent").toHaveLength(0);
  const maxLen = await form.locator("[data-reviewer-saved-view-name]").getAttribute("maxlength");
  expect(maxLen).toBe("120");

  // ---- F5 storage failure on the FIRST create (production error class), then retry.
  const clear = injectInsertFault("saved_search_views", teamId);
  try {
    await form.locator("[data-reviewer-saved-view-name]").fill("Overdue — mine");
    await submit.click();
    const err = page.locator("[data-reviewer-saved-view-error]");
    await expect(err).toContainText("Couldn't save this view. Your entries are kept.", { timeout: 30_000 });
    await expect(err).not.toContainText("evidence data");
    await expect(form.locator("[data-reviewer-saved-view-name]")).toHaveValue("Overdue — mine");
    await expect(page.locator("[data-reviewer-saved-view-row]")).toHaveCount(0);
    expect(viewRows(teamId)).toEqual([]);
    test.info().annotations.push({ type: "view-failure-message", description: (await err.textContent()) ?? "" });
    await shot(page, J, "f5-storage-failure-entries-kept");
  } finally {
    clear();
  }
  await submit.click();
  await expect(page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Overdue — mine" })).toBeVisible({ timeout: 30_000 });
  expect(viewRows(teamId)).toEqual([{ name: "Overdue — mine", visibility: "PRIVATE" }]);

  // ---- F1 reload → listed → apply.
  await page.goto("/review");
  const mine = page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Overdue — mine" });
  await expect(mine).toBeVisible({ timeout: 45_000 });
  await mine.locator("[data-reviewer-saved-view-apply]").click();
  await expect(page).toHaveURL(/view=OVERDUE/, { timeout: 15_000 });
  await shot(page, J, "f1-private-view-applied");

  // ---- F3 duplicate name: refused with the reason, the typed name kept.
  await page.locator("[data-reviewer-saved-view-create]").click();
  await form.locator("[data-reviewer-saved-view-name]").fill("Overdue — mine");
  await submit.click();
  await expect(page.locator("[data-reviewer-saved-view-error]")).toContainText("Overdue — mine", { timeout: 30_000 });
  await expect(form.locator("[data-reviewer-saved-view-name]")).toHaveValue("Overdue — mine");
  expect(viewRows(teamId)).toHaveLength(1);
  await form.locator("[data-reviewer-saved-view-cancel]").click();

  // ---- F2 shared view: created as Workspace; the member sees it, not the private one.
  await page.goto("/review?view=ALL_OPEN");
  await page.locator("[data-reviewer-saved-view-create]").click({ timeout: 45_000 });
  await form.locator("[data-reviewer-saved-view-name]").fill("Team — all open");
  await page.locator("[data-reviewer-saved-view-visibility]").click();
  await page.getByRole("option", { name: "Workspace — everyone in this workspace" }).click();
  await submit.click();
  await expect(page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Team — all open" })).toBeVisible({ timeout: 30_000 });
  expect(viewRows(teamId)).toEqual([
    { name: "Overdue — mine", visibility: "PRIVATE" },
    { name: "Team — all open", visibility: "TEAM" },
  ]);
  await ctx.close();
  const m = await signedInPage(browser, member);
  await m.page.goto("/review");
  await expect(m.page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Team — all open" })).toBeVisible({ timeout: 45_000 });
  await expect(m.page.locator("[data-reviewer-saved-view-row]").filter({ hasText: "Overdue — mine" })).toHaveCount(0);
  await shot(m.page, J, "f2-member-sees-shared-only");
  await m.ctx.close();
});

// =============================================================================
test("P1–P3 — the first policy save with no row, a second save, a storage failure with retry, and a stale second tab", async ({ browser }) => {
  const J = "P-policy-first-create";
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  expect(policyRow(teamId), "no policy row yet").toBeNull();
  const initial = (await (await owner.api.get(`/v1/reviewer-ops/sla-policy?teamId=${teamId}`)).json()) as { version: number };
  expect(initial.version).toBe(0);

  const { ctx, page } = await signedInPage(browser, owner);
  ageSessions(owner.userId);
  const field = page.locator('[data-review-sla-policy-field="assignmentHours"]');
  const save = page.locator("button[data-review-sla-policy-save]");
  const modal = page.locator("[data-step-up-modal]");
  const confirmPassword = async () => {
    await expect(modal.locator("[data-step-up-password-input]")).toBeVisible({ timeout: 30_000 });
    await modal.locator("[data-step-up-password-input]").fill(SESSION_PASSWORD);
    await modal.locator("[data-step-up-password-confirm]").click();
  };
  await page.goto("/review/settings?section=policy");
  await expect(page.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });

  // ---- P2 storage failure on the FIRST create.
  const clear = injectInsertFault("workspace_governance_policies", teamId);
  let askedAgain = false;
  try {
    await field.fill("7");
    await save.click();
    await confirmPassword();
    const failure = page.locator("[data-review-sla-policy] [role='alert']").filter({ hasText: "Couldn't save these settings" });
    await expect(failure).toContainText("Couldn't save these settings. Your changes are kept.", { timeout: 30_000 });
    await expect(page.getByText("Review settings saved.")).toHaveCount(0);
    await expect(page.locator("[data-review-sla-policy]")).not.toContainText("evidence data");
    await expect(field).toHaveValue("7");
    await expect(page.locator("[data-review-sla-policy-draft-state]")).toHaveAttribute("data-review-sla-policy-draft-state", "unsaved");
    expect(policyRow(teamId)).toBeNull();
    test.info().annotations.push({ type: "policy-failure-message", description: (await failure.textContent()) ?? "" });
    // The dialog that confirmed the identity says so neutrally (no "evidence data" sentence).
    await expect(modal).toHaveAttribute("data-step-up-state", "failed");
    await expect(modal).toContainText("The action did not complete. Close this to return to the page; what you entered there is kept.");
    await expect(modal).not.toContainText("evidence data");
    test.info().annotations.push({ type: "dialog-failure-message", description: ((await modal.textContent()) ?? "").slice(0, 300) });
    await shot(page, J, "p2-dialog-after-storage-failure");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0, { timeout: 15_000 });
    await expect(field).toHaveValue("7");
    await shot(page, J, "p2-storage-failure-changes-kept");
  } finally {
    clear();
  }
  // Retry after the fault: the spent confirmation cannot be reused.
  await save.click();
  if (await modal.locator("[data-step-up-password-input]").waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) {
    askedAgain = true;
    await confirmPassword();
  }
  test.info().annotations.push({ type: "retry-asks-identity-again", description: String(askedAgain) });
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 30_000 });
  // ---- P1 created → read back.
  expect(policyRow(teamId)).toEqual({ hours: 7, version: 1 });
  await page.reload();
  await expect(page.locator('[data-review-sla-policy-field="assignmentHours"]')).toHaveValue("7", { timeout: 45_000 });
  await shot(page, J, "p1-first-create-read-back");

  // ---- P1b a second save updates.
  await page.locator('[data-review-sla-policy-field="assignmentHours"]').fill("8");
  await save.click();
  if (await modal.locator("[data-step-up-password-input]").waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) await confirmPassword();
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 30_000 });
  expect(policyRow(teamId)).toEqual({ hours: 8, version: 2 });

  // ---- P3 a stale second tab is refused; nothing written.
  const stale = await ctx.newPage();
  await stale.goto("/review/settings?section=policy");
  await expect(stale.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
  await page.locator('[data-review-sla-policy-field="assignmentHours"]').fill("9");
  await save.click();
  if (await modal.locator("[data-step-up-password-input]").waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) await confirmPassword();
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 30_000 });
  expect(policyRow(teamId)).toEqual({ hours: 9, version: 3 });
  await stale.locator('[data-review-sla-policy-field="assignmentHours"]').fill("12");
  await stale.locator("button[data-review-sla-policy-save]").click();
  const staleModal = stale.locator("[data-step-up-modal]");
  if (await staleModal.locator("[data-step-up-password-input]").waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) {
    await staleModal.locator("[data-step-up-password-input]").fill(SESSION_PASSWORD);
    await staleModal.locator("[data-step-up-password-confirm]").click();
  }
  await expect(stale.locator("[data-review-sla-policy]")).toContainText("Someone changed this policy since you opened it, so nothing was saved.", { timeout: 30_000 });
  expect(policyRow(teamId)).toEqual({ hours: 9, version: 3 });
  await shot(stale, J, "p3-stale-tab-refused");
  await ctx.close();
});
