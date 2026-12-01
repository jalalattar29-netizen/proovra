/**
 * 2026-12-02 — R697-03: the Reviewer Copilot enable → use → disable journey in
 * a real browser, with a DETERMINISTIC local AI provider
 * (e2e/helpers/openai-responses-stub.ts) instead of a live one.
 *
 * Needs an isolated stack whose API was started with
 *   OPENAI_AI_ENABLED=true, OPENAI_BASE_URL=http://127.0.0.1:<port>/v1,
 *   OPENAI_API_KEY=<any dummy value>          (not live: base is stack-local)
 * and TY_COPILOT_STUB_PORT=<port> for this process. Without that variable it is
 * skipped with that reason (the CI playwright-e2e stack does not configure an
 * AI provider; its J4 journey covers the provider-unavailable state).
 *
 *   C1 owner turns the Copilot on in Settings → AI (database readback).
 *   C2 the assigned MEMBER runs it on the review page → the stub's brief and a
 *      validated citation are shown; exactly one provider call; one recorded
 *      run with status ok.
 *   C3 owner turns it off → the member's card says so; a direct POST answers
 *      policy_denied; the provider receives no further call.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { clearTestRateLimits, createGuestSession, personalWorkspaceId, SESSION_PASSWORD, type GuestSession } from "./helpers/api-client";
import { answerCookieBanner } from "./helpers/consent";
import { startOpenAiResponsesStub, STUB_BRIEF } from "./helpers/openai-responses-stub";

const WEB = process.env.WEB_BASE ?? "http://localhost:3292";
const SHOTS = process.env.TY_SHOTS_DIR ?? "D:\\pw\\ty-evidence\\shots-r697";
const STUB_PORT = Number(process.env.TY_COPILOT_STUB_PORT ?? "");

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

async function shot(page: Page, journey: string, name: string, fullPage = false): Promise<void> {
  const dir = join(SHOTS, journey);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage });
}

/** fixture: a review of a new file-less evidence record. */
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
       VALUES ($1, $2, 'TEAM', 'QUEUED'::"EvidenceReviewWorkflowStatus", now()) RETURNING id`,
      [id, teamId],
    )[0]!.id,
  );
}

async function setCopilot(page: Page, on: boolean): Promise<void> {
  await page.goto("/settings#ai");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const box = page.locator("[data-cc-ai-review-assistance-card] input[type='checkbox']");
  await expect(box).toBeEnabled({ timeout: 45_000 });
  if (on) await box.check();
  else await box.uncheck();
  await page.locator("[data-cc-ai-save]").click();
  await expect(page.getByText("Saved. Changes take effect immediately.")).toBeVisible({ timeout: 30_000 });
}

test("C1–C3 — Reviewer Copilot with a deterministic local provider: enable → member run shows the brief → disable refuses with no provider call", async ({ browser }) => {
  test.skip(!Number.isInteger(STUB_PORT) || STUB_PORT <= 0, "needs TY_COPILOT_STUB_PORT and an API started with OPENAI_BASE_URL at that local stub");
  const J = "C-copilot-stub";
  const stub = await startOpenAiResponsesStub(STUB_PORT);
  try {
    await clearTestRateLimits();
    const owner = await createGuestSession({ plan: "TEAM" });
    const teamId = await personalWorkspaceId(owner.api);
    await clearTestRateLimits();
    const member = await createGuestSession();
    sql(`INSERT INTO team_members (team_id, user_id, role, status) VALUES ($1, $2, 'MEMBER', 'ACTIVE') ON CONFLICT DO NOTHING`, [teamId, member.userId]); // fixture
    const switched = await member.api.post("/v1/platform/context/switch-workspace", { data: { workspaceId: teamId } });
    expect(switched.ok(), await switched.text()).toBe(true);
    const wf = seedReview(teamId, owner.userId, "C review");
    const assigned = await owner.api.post(`/v1/reviewer-ops/reviews/${wf}/assign`, { data: { teamId, assignedToUserId: member.userId } });
    expect(assigned.status(), await assigned.text()).toBe(200);
    const started = await member.api.post(`/v1/reviewer-ops/reviews/${wf}/start`, { data: { teamId } });
    expect(started.status(), await started.text()).toBe(200);

    // ---- C1 owner turns it on.
    const o = await signedInPage(browser, owner);
    await setCopilot(o.page, true);
    expect(sql(`SELECT reviewer_copilot_enabled AS e FROM workspace_ai_policies WHERE team_id = $1`, [teamId])[0]?.e).toBe(true);
    const status = (await (await owner.api.get(`/v1/workspaces/ai-assistance-status?teamId=${teamId}`)).json()) as {
      copilotStates?: { reviewer?: string };
    };
    test.info().annotations.push({ type: "copilot-state-on", description: JSON.stringify(status.copilotStates ?? null) });
    expect(status.copilotStates?.reviewer).not.toBe("PROVIDER_UNAVAILABLE");
    await shot(o.page, J, "c1-owner-turned-on", true);

    // ---- C2 the member runs it.
    const m = await signedInPage(browser, member);
    await m.page.goto(`/reviewer-ops/${wf}`);
    const panel = m.page.locator("section[aria-label='Reviewer Copilot']");
    await expect(panel).toBeVisible({ timeout: 45_000 });
    const toggle = panel.locator("[data-copilot-toggle]");
    if ((await panel.getAttribute("data-copilot-expanded")) !== "true" && (await toggle.count()) > 0) await toggle.click();
    const selectAll = panel.getByRole("button", { name: "Select all" });
    if (await selectAll.isEnabled().catch(() => false)) await selectAll.click();
    const run = panel.locator("[data-copilot-run]");
    await expect(run).toBeEnabled({ timeout: 30_000 });
    await panel.scrollIntoViewIfNeeded();
    await shot(m.page, J, "c2-member-before-run");
    const callsBefore = stub.calls.length;
    await run.click();
    const result = panel.locator("[data-copilot-result]");
    await expect(result).toContainText(STUB_BRIEF, { timeout: 60_000 });
    await expect(panel.locator("[data-copilot-ai-generated]")).toBeVisible();
    expect(stub.calls.length - callsBefore).toBe(1);
    expect(stub.calls[stub.calls.length - 1]!.schema).toBe("proovra_reviewer_copilot");
    const runs = sql(`SELECT status FROM ai_copilot_runs WHERE review_id = $1 ORDER BY created_at`, [wf]);
    test.info().annotations.push({ type: "runs-after-member-run", description: JSON.stringify(runs) });
    expect(runs.map((r) => String(r.status))).toContain("ok");
    await result.scrollIntoViewIfNeeded();
    await shot(m.page, J, "c2-member-brief-shown");

    // ---- C3 owner turns it off; the member is refused, the provider is not called.
    await setCopilot(o.page, false);
    expect(sql(`SELECT reviewer_copilot_enabled AS e FROM workspace_ai_policies WHERE team_id = $1`, [teamId])[0]?.e).toBe(false);
    await m.page.goto(`/reviewer-ops/${wf}`);
    const unavailable = m.page.locator("[data-copilot-unavailable]");
    await expect(unavailable).toContainText("The Reviewer Copilot is turned off for this workspace. Ask a workspace owner or admin.", { timeout: 45_000 });
    await expect(m.page.locator("[data-copilot-run]")).toHaveCount(0);
    await unavailable.scrollIntoViewIfNeeded();
    await shot(m.page, J, "c3-member-off");
    const ws = (await (await member.api.get(`/v1/reviewer-ops/workspace/${wf}?teamId=${teamId}`)).json()) as {
      projection?: { evidenceId?: string };
      analysisRevision?: string | null;
    };
    const evidenceId = ws.projection?.evidenceId;
    const revisions = evidenceId && ws.analysisRevision ? { [evidenceId]: ws.analysisRevision } : undefined;
    const callsBeforeDenied = stub.calls.length;
    const send = () =>
      member.api.post(`/v1/ai/reviewer/${wf}/copilot`, {
        data: { teamId, ...(revisions ? { selectedEvidenceRevisions: revisions } : {}) },
      });
    let post = await send();
    let postText = await post.text();
    // The identical request is deduplicated for 20 s (the guard runs before the
    // policy check, register limitation 22); wait out the server's Retry-After once.
    if (post.status() === 429 && postText.includes("AI_DUPLICATE_REQUEST")) {
      const wait = Math.min(30, Number(post.headers()["retry-after"] ?? "20") + 1);
      test.info().annotations.push({ type: "dedupe-wait-sec", description: String(wait) });
      await m.page.waitForTimeout(wait * 1_000);
      post = await send();
      postText = await post.text();
    }
    test.info().annotations.push({ type: "copilot-post-after-off", description: `${post.status()} ${postText.slice(0, 300)}` });
    expect(postText).toContain("policy_denied");
    expect(stub.calls.length).toBe(callsBeforeDenied);
    await o.ctx.close();
    await m.ctx.close();
  } finally {
    await stub.close();
  }
});
