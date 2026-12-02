/**
 * 2026-12-02 — Monitoring for MEMBER and VIEWER in a real browser on the
 * ISOLATED stack (real API, real PostgreSQL, synthetic fixtures). The owner is
 * the baseline. Each role:
 *
 *   M1 sees only the Monitoring sections its role is offered (Metrics needs
 *      review.assign: owner only); a direct read of the metrics API by a member
 *      or viewer is refused, so the missing tab is not just hidden.
 *   M2 Deadlines: no error state; "Assigned to me" equals the database count of
 *      open reviews this person holds; "Active escalations" equals the active
 *      escalation rows.
 *   M3 Escalations: the member's Actions menu offers only moves the server
 *      accepts from a member (no Reassign, no Suppress); the viewer's row is
 *      "view only" with no move at all.
 *   M4 Workload: loads without an error for each role.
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

async function shot(page: Page, name: string, fullPage = false): Promise<void> {
  const dir = join(SHOTS, "M-monitoring-roles");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage });
}

function seedReview(teamId: string, ownerUserId: string, title: string): string {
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
       VALUES ($1, $2, 'TEAM', 'QUEUED'::"EvidenceReviewWorkflowStatus", now()) RETURNING id`,
      [id, teamId],
    )[0]!.id,
  );
}

const cardValue = async (page: Page, label: string): Promise<number> => {
  const card = page.locator(`[data-monitoring-card="${label}"]`).first();
  await expect(card).toBeVisible({ timeout: 45_000 });
  const text = (await card.locator(".app-metric-card__value, [data-monitoring-card-value]").first().textContent().catch(() => null)) ?? (await card.textContent()) ?? "";
  const m = text.match(/\d+/);
  return m ? Number(m[0]) : NaN;
};

test("M1–M4 — Monitoring as MEMBER and VIEWER (owner baseline): sections offered, deadline counts, escalation moves, workload", async ({ browser }) => {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  const people: Record<"member" | "viewer", GuestSession> = {} as never;
  for (const [role, key] of [["MEMBER", "member"], ["VIEWER", "viewer"]] as const) {
    await clearTestRateLimits();
    const m = await createGuestSession();
    sql(`INSERT INTO team_members (team_id, user_id, role, status) VALUES ($1, $2, $3, 'ACTIVE') ON CONFLICT DO NOTHING`, [teamId, m.userId, role]); // fixture
    const switched = await m.api.post("/v1/platform/context/switch-workspace", { data: { workspaceId: teamId } });
    expect(switched.ok(), await switched.text()).toBe(true);
    people[key] = m;
  }
  // Two reviews held by the member, one unassigned; one active escalation on a member review.
  const w1 = seedReview(teamId, owner.userId, "M review one");
  const w2 = seedReview(teamId, owner.userId, "M review two");
  seedReview(teamId, owner.userId, "M review unassigned");
  for (const w of [w1, w2]) {
    const a = await owner.api.post(`/v1/reviewer-ops/reviews/${w}/assign`, { data: { teamId, assignedToUserId: people.member.userId } });
    expect(a.status(), await a.text()).toBe(200);
  }
  const esc = await owner.api.post("/v1/reviewer-ops/escalations", {
    data: { teamId, workflowId: w1, reason: "WORKFLOW_STALLED", severity: "WARNING", safeSummary: "Waiting on the client" },
  });
  expect(esc.status(), await esc.text()).toBeLessThan(300);
  const escalationId = ((await esc.json()) as { escalation: { id: string } }).escalation.id;

  const observed: Record<string, unknown> = {};
  for (const [label, who] of [["owner", owner], ["member", people.member], ["viewer", people.viewer]] as const) {
    const { ctx, page } = await signedInPage(browser, who);
    await page.goto("/reviewer-ops/sla");
    await expect(page.locator("[data-monitoring-page]")).toBeVisible({ timeout: 45_000 });

    // ---- M1 sections offered.
    const offered = await page.locator("[data-monitoring-section-link]").evaluateAll((els) => els.map((e) => e.getAttribute("data-monitoring-section-link")));
    observed[`${label}-sections`] = offered;
    expect(offered).toContain("deadlines");
    expect(offered).toContain("escalations");
    if (label === "owner") expect(offered).toContain("metrics");
    else {
      expect(offered, `${label} is not offered Metrics`).not.toContain("metrics");
      const metrics = await who.api.get(`/v1/reviewer/metrics?teamId=${teamId}`);
      observed[`${label}-metrics-api`] = metrics.status();
      expect(metrics.status(), `${label} reading metrics directly`).toBe(403);
    }

    // ---- M2 deadlines.
    await expect(page.locator("main [role='alert']")).toHaveCount(0);
    const assignedToMe = await cardValue(page, "Assigned to me");
    const dbAssigned = Number(
      sql(
        `SELECT count(*)::int AS n FROM evidence_review_workflows WHERE team_id = $1 AND assigned_to_user_id = $2
           AND status::text NOT IN ('APPROVED_INTERNAL','REJECTED_INSUFFICIENT','CLOSED')`,
        [teamId, who.userId],
      )[0]?.n,
    );
    observed[`${label}-assignedToMe`] = { ui: assignedToMe, db: dbAssigned };
    expect(assignedToMe, `${label}: Assigned to me`).toBe(dbAssigned);
    const active = await cardValue(page, "Active escalations");
    const dbActive = Number(sql(`SELECT count(*)::int AS n FROM review_escalations WHERE team_id = $1 AND status IN ('OPEN','ACKNOWLEDGED','REASSIGNED')`, [teamId])[0]?.n);
    observed[`${label}-activeEscalations`] = { ui: active, db: dbActive };
    expect(active, `${label}: Active escalations`).toBe(dbActive);
    await shot(page, `m-${label}-deadlines`);

    // ---- M3 escalations.
    await page.goto("/reviewer-ops/sla?section=escalations");
    const row = page.locator(`[data-escalation-row="${escalationId}"]`);
    await expect(row).toBeVisible({ timeout: 45_000 });
    await expect(page.locator("[data-escalations-error]")).toHaveCount(0);
    await row.locator("[data-escalation-row-menu-trigger]").click();
    await expect(page.locator("[data-escalation-row-menu-panel]")).toBeVisible({ timeout: 15_000 });
    const items = await page.locator("[data-escalation-row-menu-panel] [data-escalation-row-action]").evaluateAll((els) =>
      els.map((e) => `${e.getAttribute("data-escalation-row-action")}${e.hasAttribute("disabled") || e.getAttribute("aria-disabled") === "true" ? ":disabled" : ""}`),
    );
    observed[`${label}-escalation-menu`] = items;
    const enabled = items.filter((i) => !i.endsWith(":disabled")).map((i) => i.split(":")[0]);
    if (label === "owner") {
      expect(enabled).toEqual(expect.arrayContaining(["reassign", "resolve"]));
    } else if (label === "member") {
      expect(enabled, "member: no Reassign").not.toContain("reassign");
      expect(enabled, "member: no Suppress").not.toContain("suppress");
    } else {
      await expect(row.locator("[data-escalation-view-only]")).toBeVisible();
      for (const move of ["acknowledge", "reassign", "resolve", "suppress"]) expect(enabled, `viewer: no ${move}`).not.toContain(move);
    }
    await shot(page, `m-${label}-escalations-menu`);
    await page.keyboard.press("Escape");

    // ---- M4 workload.
    if (offered.includes("workload")) {
      await page.goto("/reviewer-ops/sla?section=workload");
      await expect(page.locator("[data-monitoring-page]")).toBeVisible({ timeout: 45_000 });
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect(page.locator("main [role='alert']")).toHaveCount(0);
      await shot(page, `m-${label}-workload`, true);
    }
    await ctx.close();
  }
  test.info().annotations.push({ type: "observed", description: JSON.stringify(observed) });
});
