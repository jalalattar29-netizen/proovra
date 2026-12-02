/**
 * Team review experience 2026-12-01 — real-browser journeys on the ISOLATED
 * stack (real API, real PostgreSQL, synthetic fixtures, recorded e-mail, no
 * live providers). Team = TEAM plan on a PERSONAL workspace. Every journey
 * asserts what the person sees AND what the server/database stored.
 *
 *   J1 policy save without MFA (fresh primary reauthentication), cancel, wrong
 *      password, viewer/member read-only, TOTP owner keeps the factor path,
 *      governance policy page offers no password reauth.
 *   J2 custom coding template authoring → publish → bind → fill (Arabic,
 *      multiline, emoji, out-of-bounds number) → save states → reload →
 *      decision snapshot with option labels → new version leaves the binding.
 *   J3 default recovery: all six archived → install → bind → fill → save;
 *      mixed state Install again; ADMIN sees controls disabled with a reason.
 *   J4 Reviewer Copilot switch: Settings → AI → review card truth, member and
 *      viewer cannot toggle, direct POST after disabling → policy_denied.
 *   J5 Escalations: resolved row, viewer view-only, Actions menu keyboard,
 *      refusal inside the dialog, success notice, HIGH incident closes and
 *      links both ways, deep link beyond the first 100.
 *   J6 Overdue read-time consistency without the sweep.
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
const SHOTS = process.env.TY_SHOTS_DIR ?? "D:\\pw\\ty-evidence\\shots-final";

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

type Role = "ADMIN" | "MEMBER" | "VIEWER";
type Team = { owner: GuestSession; members: GuestSession[]; teamId: string };

async function makeTeam(roles: ReadonlyArray<Role>): Promise<Team> {
  await clearTestRateLimits();
  const owner = await createGuestSession({ plan: "TEAM" });
  const teamId = await personalWorkspaceId(owner.api);
  expect(String(sql(`SELECT is_personal::text AS p FROM teams WHERE id = $1`, [teamId])[0]?.p)).toBe("true");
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

/** fixture: a review of a new file-less evidence record. */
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

async function signIn(page: Page, s: GuestSession): Promise<void> {
  await clearTestRateLimits();
  await answerCookieBanner(page);
  await page.goto("/login");
  await page.locator('input[placeholder="Email"]:visible').first().fill(s.email);
  await page.locator('input[placeholder="Password"]:visible').first().fill(SESSION_PASSWORD);
  await page.locator('[data-auth-email-cta="SIGN_IN"]:visible').first().click();
  await page.waitForURL(/\/home/, { timeout: 60_000 });
}

async function signedInPage(
  browser: Browser,
  s: GuestSession,
  viewport: { width: number; height: number } | null = { width: 1440, height: 900 },
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: WEB, viewport });
  const page = await ctx.newPage();
  await signIn(page, s);
  return { ctx, page };
}

async function shot(page: Page, journey: string, name: string, fullPage = false): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.()).catch(() => undefined);
  const dir = join(SHOTS, journey);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage });
}

/** A screenshot that keeps focus where it is (for focus / draft-state evidence). */
async function shotKeepFocus(page: Page, journey: string, name: string): Promise<void> {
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

// =============================================================================
test("J1 — policy save without MFA: Confirm it's you with the password; cancel; wrong password; read-only roles; TOTP owner; governance page", async ({ browser }) => {
  const J = "J1-policy-reauth";
  const t = await makeTeam(["MEMBER", "VIEWER"]);
  const [member, viewer] = t.members as [GuestSession, GuestSession];
  const { ctx, page } = await signedInPage(browser, t.owner);
  ageSessions(t.owner.userId);

  await page.goto("/review/settings?section=policy");
  const form = page.locator("[data-review-sla-policy]");
  await expect(form).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
  // No second factor, yet the form does NOT send the owner to enrol.
  await expect(page.locator("[data-review-sla-policy-needs-factor]")).toHaveCount(0);
  await expect(page.locator("[data-review-sla-policy-save-needs-factor]")).toHaveCount(0);
  const before = policyRow(t.teamId);
  const field = page.locator('[data-review-sla-policy-field="assignmentHours"]');
  const save = page.locator("button[data-review-sla-policy-save]");

  // ---- Cancel: nothing written, the draft is still shown.
  await field.fill("9");
  await expect(page.locator("[data-review-sla-policy-draft-state]")).toHaveAttribute("data-review-sla-policy-draft-state", "unsaved");
  await save.click();
  const modal = page.locator("[data-step-up-modal]");
  await expect(modal).toBeVisible({ timeout: 30_000 });
  await expect(modal).toContainText("Confirm it's you");
  await expect(modal.locator("[data-step-up-password-input]")).toBeVisible();
  await expect(modal.locator("[data-step-up-password-input]")).toHaveAttribute("autocomplete", "current-password");
  await expect(modal.locator("[data-step-up-code-input]")).toHaveCount(0);
  await shot(page, J, "j1-confirm-its-you-1440");
  await modal.locator("[data-step-up-cancel]").first().click();
  await expect(modal).toHaveCount(0, { timeout: 15_000 });
  await expect(field).toHaveValue("9");
  await expect(page.locator("[data-review-sla-policy-draft-state]")).toHaveAttribute("data-review-sla-policy-draft-state", "unsaved");
  expect(policyRow(t.teamId)).toEqual(before);
  await shot(page, J, "j1-after-cancel-draft-kept-1440");

  // ---- Wrong password: refused, nothing written, draft kept.
  await save.click();
  await expect(modal.locator("[data-step-up-password-input]")).toBeVisible({ timeout: 30_000 });
  await modal.locator("[data-step-up-password-input]").fill("not-the-password-1");
  await modal.locator("[data-step-up-password-confirm]").click();
  await expect(modal).toContainText("That password was not accepted.", { timeout: 30_000 });
  await shot(page, J, "j1-wrong-password-1440");
  expect(policyRow(t.teamId)).toEqual(before);
  const denied = sql(
    `SELECT status::text AS s FROM step_up_challenges WHERE initiated_by_user_id = $1 AND method = 'PRIMARY_REAUTH' ORDER BY created_at DESC LIMIT 1`,
    [t.owner.userId],
  )[0];
  expect(denied?.s).toBe("DENIED");
  await modal.locator("[data-step-up-cancel]").first().click().catch(() => undefined);
  await page.keyboard.press("Escape").catch(() => undefined);
  await expect(modal).toHaveCount(0, { timeout: 15_000 });
  await expect(field).toHaveValue("9");

  // ---- Correct password: saved, server readback, DB, reload.
  await save.click();
  await expect(modal.locator("[data-step-up-password-input]")).toBeVisible({ timeout: 30_000 });
  await modal.locator("[data-step-up-password-input]").fill(SESSION_PASSWORD);
  await modal.locator("[data-step-up-password-confirm]").click();
  await expect(page.getByText("Review settings saved.")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-review-sla-policy-draft-state]")).toHaveAttribute("data-review-sla-policy-draft-state", "saved");
  const after = policyRow(t.teamId);
  expect(after.hours).toBe(9);
  expect(after.version).toBe((before.version ?? 0) + 1);
  const approved = sql(
    `SELECT status::text AS s, authn_context AS c FROM step_up_challenges WHERE initiated_by_user_id = $1 AND method = 'PRIMARY_REAUTH' ORDER BY created_at DESC LIMIT 1`,
    [t.owner.userId],
  )[0];
  expect(approved?.s).toBe("CANCELLED"); // consumed (APPROVED → CANCELLED, single use)
  expect(approved?.c).toBe("password");
  await shot(page, J, "j1-saved-1440");
  await page.reload();
  await expect(page.locator('[data-review-sla-policy-field="assignmentHours"]')).toHaveValue("9", { timeout: 45_000 });
  await expect(page.locator("[data-review-sla-policy-draft-state]")).toHaveAttribute("data-review-sla-policy-draft-state", "saved");
  await shot(page, J, "j1-reloaded-persisted-1440");

  // ---- Governance policy page (Enterprise surface): never a password reauth.
  const govResp = await page.goto("/governance/policy");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(1_500);
  await shot(page, J, "j1-governance-policy-team-1440", true);
  const govUrl = page.url();
  const govText = (await page.locator("main").innerText().catch(() => "")).slice(0, 600);
  test.info().annotations.push({ type: "governance-policy", description: JSON.stringify({ status: govResp?.status(), url: govUrl, text: govText.slice(0, 300) }) });
  expect(await page.locator("[data-step-up-password-input]").count()).toBe(0);
  // Server side: the governance kind never mints a PRIMARY_REAUTH challenge.
  const govStart = await t.owner.api.post("/v1/identity-security/step-up/start", {
    data: { teamId: t.teamId, purpose: "GOVERNANCE_POLICY_UPDATE", resourceKind: "workspace_governance_policy", resourceId: t.teamId },
  });
  expect(govStart.status(), await govStart.text()).toBe(403);
  expect(((await govStart.json()) as { error?: { code?: string } }).error?.code).toBe("STEP_UP_ENROLLMENT_REQUIRED");
  await ctx.close();

  // ---- Member and viewer: read-only with the reason; the POST is refused.
  for (const [who, s] of [["member", member], ["viewer", viewer]] as const) {
    const p = await signedInPage(browser, s);
    await p.page.goto("/review/settings?section=policy");
    await expect(p.page.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "read", { timeout: 45_000 }).catch(async () => {
      // A role that cannot open Review settings at all is also read-only; record it.
      await shot(p.page, J, `j1-${who}-policy-unexpected-1440`, true);
      throw new Error(`${who}: policy panel not in read mode`);
    });
    await expect(p.page.locator("[data-review-sla-policy-read-only]")).toBeVisible();
    const reason = await p.page.locator("[data-review-sla-policy-read-only]").innerText();
    expect(reason.length).toBeGreaterThan(20);
    await expect(p.page.locator("button[data-review-sla-policy-save]")).toHaveCount(0);
    await expect(p.page.locator("[data-review-sla-policy-field]")).toHaveCount(0);
    await shot(p.page, J, `j1-${who}-read-only-1440`);
    const r = await s.api.post("/v1/reviewer-ops/sla-policy", { data: { teamId: t.teamId, expectedVersion: after.version, overrides: { assignmentHours: 3 } } });
    expect(r.status()).toBe(403);
    await p.ctx.close();
  }
  expect(policyRow(t.teamId).hours).toBe(9);

  // ---- An owner WITH a TOTP factor still gets the factor path.
  const t2 = await makeTeam([]);
  const enrol = await t2.owner.api.post("/v1/identity/mfa/enroll/start", { data: { label: "E2E authenticator" } });
  expect(enrol.ok(), await enrol.text()).toBe(true);
  const { factorId, secretBase32 } = (await enrol.json()) as { factorId: string; secretBase32: string };
  const { createHmac } = await import("node:crypto");
  const b32 = (input: string) => {
    const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0, value = 0;
    const out: number[] = [];
    for (const ch of input.replace(/=+$/, "").toUpperCase()) {
      value = (value << 5) | a.indexOf(ch);
      bits += 5;
      if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
    }
    return Buffer.from(out);
  };
  const totp = (secret: Buffer, step: number) => {
    const c = Buffer.alloc(8);
    c.writeUInt32BE(Math.floor(step / 0x1_0000_0000), 0);
    c.writeUInt32BE(step >>> 0, 4);
    const h = createHmac("sha1", secret).update(c).digest();
    const o = h[h.length - 1]! & 0x0f;
    const bin = ((h[o]! & 0x7f) << 24) | ((h[o + 1]! & 0xff) << 16) | ((h[o + 2]! & 0xff) << 8) | (h[o + 3]! & 0xff);
    return (bin % 1_000_000).toString().padStart(6, "0");
  };
  const ver = await t2.owner.api.post("/v1/identity/mfa/enroll/verify", { data: { factorId, code: totp(b32(secretBase32), Math.floor(Date.now() / 30_000)) } });
  expect(ver.ok(), await ver.text()).toBe(true);
  {
    const ctx2 = await browser.newContext({ baseURL: WEB, viewport: { width: 1440, height: 900 } });
    const p2 = await ctx2.newPage();
    // A TOTP owner signs in with the second factor.
    await clearTestRateLimits();
    await answerCookieBanner(p2);
    await p2.goto("/login");
    await p2.locator('input[placeholder="Email"]:visible').first().fill(t2.owner.email);
    await p2.locator('input[placeholder="Password"]:visible').first().fill(SESSION_PASSWORD);
    await p2.locator('[data-auth-email-cta="SIGN_IN"]:visible').first().click();
    await p2.waitForURL(/\/(home|auth\/mfa|login)/, { timeout: 60_000 });
    if (!/\/home/.test(p2.url())) {
      // Second factor at sign-in: wait for the next step, then answer it.
      await p2.waitForTimeout(31_000);
      const codeInput = p2.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first();
      await codeInput.fill(totp(b32(secretBase32), Math.floor(Date.now() / 30_000)));
      await p2.keyboard.press("Enter");
      await p2.waitForURL(/\/home/, { timeout: 60_000 });
    }
    await p2.goto("/review/settings?section=policy");
    await expect(p2.locator("[data-review-sla-policy]")).toHaveAttribute("data-review-sla-policy-mode", "edit", { timeout: 45_000 });
    await p2.locator('[data-review-sla-policy-field="assignmentHours"]').fill("11");
    await p2.locator("button[data-review-sla-policy-save]").click();
    const m2 = p2.locator("[data-step-up-modal]");
    await expect(m2).toBeVisible({ timeout: 30_000 });
    await expect(m2.locator("[data-step-up-code-input]")).toBeVisible({ timeout: 30_000 });
    await expect(m2.locator("[data-step-up-password-input]")).toHaveCount(0);
    await shot(p2, J, "j1-totp-owner-factor-path-1440");
    const ch = sql(`SELECT method FROM step_up_challenges WHERE initiated_by_user_id = $1 ORDER BY created_at DESC LIMIT 1`, [t2.owner.userId])[0];
    expect(ch?.method).not.toBe("PRIMARY_REAUTH");
    await m2.locator("[data-step-up-cancel]").first().click();
    expect(policyRow(t2.teamId).hours).toBeNull();
    await ctx2.close();
  }
});

// =============================================================================
test("J2 — custom template: author, publish, bind, fill (Arabic/multiline/emoji, bounds), save states, reload, decision snapshot labels, new version", async ({ browser }) => {
  const J = "J2-custom-template";
  const t = await makeTeam([]);
  const { ctx, page } = await signedInPage(browser, t.owner);
  await page.goto("/review/settings?section=schemas");
  await page.locator("[data-coding-template-new]").click({ timeout: 45_000 });
  const ed = page.locator("[data-coding-template-editor]");
  await expect(ed).toBeVisible();
  const label = `J2 Intake coding ${Date.now() % 100000}`;
  await ed.locator('[data-template-input="label"]').fill(label);
  const slug = await ed.locator('[data-template-input="slug"]').inputValue();
  expect(slug.length).toBeGreaterThan(3);
  await ed.locator('button[aria-haspopup="listbox"]').first().click();
  await page.getByRole("option").first().click();

  const chooseType = async (i: number, typeLabel: string) => {
    await ed.locator(`[data-template-field="${i}"] button[aria-haspopup="listbox"]`).first().click();
    await page.getByRole("option", { name: typeLabel, exact: true }).click();
  };
  // Field 0 — text, required.
  await ed.locator('[data-template-input="fields.0.label"]').fill("Summary");
  await ed.locator('[data-template-required="0"]').check();
  // Field 1 — number 0..10.
  await ed.locator("[data-template-field-add]").click();
  await ed.locator('[data-template-input="fields.1.label"]').fill("Count");
  await chooseType(1, "Number");
  await ed.locator('[data-template-input="fields.1.min"]').fill("0");
  await ed.locator('[data-template-input="fields.1.max"]').fill("10");
  // Field 2 — one choice with explicit values different from the labels.
  await ed.locator("[data-template-field-add]").click();
  await ed.locator('[data-template-input="fields.2.label"]').fill("Outcome");
  await chooseType(2, "One choice");
  await ed.locator('[data-template-input="fields.2.options.0.label"]').fill("Confirmed by source");
  await ed.locator('[data-template-input="fields.2.options.0.value"]').fill("opt_a");
  await ed.locator('[data-template-choice-add="2"]').click();
  await ed.locator('[data-template-input="fields.2.options.1.label"]').fill("Disputed by source");
  await ed.locator('[data-template-input="fields.2.options.1.value"]').fill("opt_b");
  // Field 3 — duplicate identifier first.
  await ed.locator("[data-template-field-add]").click();
  await ed.locator('[data-template-input="fields.3.label"]').fill("Summary");
  await ed.locator("[data-coding-template-validate]").click();
  await expect(ed.locator('[data-template-error="fields.3.slug"]')).toHaveText("Another field already uses this identifier.");
  await expect(ed.locator('[data-template-input="fields.3.slug"]')).toHaveAttribute("aria-invalid", "true");
  await shot(page, J, "j2-duplicate-identifier-1440", true);
  await ed.locator('[data-template-input="fields.3.label"]').fill("Notes");
  await ed.locator("[data-coding-template-validate]").click();
  await expect(ed.locator("[data-coding-template-valid]")).toBeVisible();
  await ed.locator("[data-coding-template-save]").click();
  await expect(ed.locator("[data-coding-template-notice]")).toContainText("Draft saved", { timeout: 30_000 });
  const draft = sql(`SELECT id, status, version FROM coding_schemas WHERE team_id = $1 AND slug = $2`, [t.teamId, slug]);
  expect(draft).toHaveLength(1);
  expect(draft[0]!.status).toBe("DRAFT");
  await ed.locator("[data-coding-template-publish]").click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText(`Publish "${label}" version 1?`);
  await confirm.getByRole("button", { name: "Publish" }).click();
  await expect(page.locator("[data-coding-template-editor]")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(`"${label}" version 1 is published`)).toBeVisible({ timeout: 30_000 });
  await shot(page, J, "j2-published-1440", true);
  const pub = sql(`SELECT id, status, version FROM coding_schemas WHERE team_id = $1 AND slug = $2`, [t.teamId, slug]);
  expect(pub).toEqual([{ id: draft[0]!.id, status: "PUBLISHED", version: 1 }]);
  const fieldsDb = sql(`SELECT slug, field_type, required, options FROM coding_fields WHERE schema_id = $1 ORDER BY order_index`, [pub[0]!.id]);
  expect(fieldsDb.map((f) => f.slug)).toEqual(["summary", "count", "outcome", "notes"]);
  const schemaId = String(pub[0]!.id);

  // ---- A review; bind the published template.
  const wf = seedReview(t.teamId, t.owner.userId, "J2 review to code");
  await assignAndStart(t, wf, t.owner);
  await page.goto(`/reviewer-ops/${wf}`);
  await page.locator("[data-coding-schema-binding-toggle]").click({ timeout: 45_000 });
  await page.locator("[data-coding-schema-binding] [aria-haspopup='listbox']").first().click();
  await page.getByRole("option", { name: new RegExp(label) }).click();
  await page.locator("[data-coding-schema-binding-submit]").click();
  const confirmBind = page.getByRole("button", { name: /Use template|Change template/ }).last();
  if (await confirmBind.isVisible().catch(() => false)) await confirmBind.click();
  await expect(page.locator("[data-coding-schema-current]")).toContainText(label, { timeout: 30_000 });
  expect(String(sql(`SELECT coding_schema_id::text AS s FROM evidence_review_workflows WHERE id = $1`, [wf])[0]?.s)).toBe(schemaId);

  const rows = page.locator("[data-coding-fields] [data-coding-field-row]");
  await expect(rows).toHaveCount(4, { timeout: 30_000 });
  const panelState = page.locator("[data-coding-panel-state]");
  const row = (name: string) => rows.filter({ has: page.locator("label", { hasText: new RegExp(`^${name}`) }) });

  // Arabic + multiline + emoji, focused (unblurred): never "All changes saved".
  const arabic = "مراجعة الأدلة — السطر الأول\nسطر ثانٍ مع رمز 🔍✅";
  const summary = row("Summary").locator("textarea");
  await summary.click();
  await summary.fill(arabic);
  await expect(summary).toBeFocused();
  await expect(panelState).toHaveAttribute("data-coding-panel-state", "unsaved");
  await expect(panelState).not.toHaveAttribute("data-coding-panel-state", "saved");
  await expect(row("Summary").locator('[data-coding-field-status="unsaved"]')).toBeVisible();
  await shotKeepFocus(page, J, "j2-unsaved-while-typing-1440");

  // Out-of-bounds number: inline error, nothing sent.
  const valueWrites: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && /coding|\/values/.test(r.url())) valueWrites.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`);
  });
  await summary.blur();
  await expect(panelState).toHaveAttribute("data-coding-panel-state", "saved", { timeout: 30_000 });
  await expect(panelState).toHaveAttribute("data-coding-panel-state", "saved");
  const writesAfterSummary = valueWrites.length;
  const count = row("Count").locator("input");
  await count.fill("42");
  await count.blur();
  await expect(row("Count").locator("[data-coding-field-error]")).toHaveText("Enter a number from 0 to 10.");
  await expect(count).toHaveAttribute("aria-invalid", "true");
  await page.waitForTimeout(1_500);
  expect(valueWrites.slice(writesAfterSummary).filter((w) => w.includes("42")), "an out-of-bounds number must not be sent").toEqual([]);
  await expect(panelState).not.toHaveAttribute("data-coding-panel-state", "saved");
  await shot(page, J, "j2-number-out-of-bounds-1440", true);
  await count.fill("7");
  await count.blur();
  await expect(row("Count").locator("[data-coding-field-error]")).toHaveCount(0);

  // One choice.
  await row("Outcome").locator('[aria-haspopup="listbox"]').first().click();
  await page.getByRole("option", { name: "Disputed by source" }).click();

  // Notes: typed, still focused → not "All changes saved"; then Save now.
  const notes = row("Notes").locator("textarea");
  await notes.click();
  await notes.fill("Line one\nLine two 👍");
  await expect(panelState).not.toHaveAttribute("data-coding-panel-state", "saved");
  await expect(page.locator("[data-coding-save-now]")).toBeEnabled();
  await page.locator("[data-coding-save-now]").click();
  await expect(panelState).toHaveAttribute("data-coding-panel-state", "saved", { timeout: 30_000 });
  await shot(page, J, "j2-all-changes-saved-1440", true);

  // Reload: values persisted (UI + DB).
  await page.reload();
  await expect(row("Summary").locator("textarea")).toHaveValue(arabic, { timeout: 45_000 });
  await expect(row("Count").locator("input")).toHaveValue("7");
  await expect(row("Notes").locator("textarea")).toHaveValue("Line one\nLine two 👍");
  await expect(row("Outcome")).toContainText("Disputed by source");
  const stored = sql(
    `SELECT f.slug, v.value FROM coding_values v JOIN coding_fields f ON f.id = v.field_id WHERE v.workflow_id = $1 ORDER BY f.order_index`,
    [wf],
  );
  const bySlug = Object.fromEntries(stored.map((r) => [String(r.slug), r.value as Record<string, unknown>]));
  expect(bySlug.summary).toEqual({ text: arabic });
  expect(bySlug.count).toEqual({ number: 7 });
  expect(bySlug.outcome).toEqual({ single: "opt_b" });
  expect(bySlug.notes).toEqual({ text: "Line one\nLine two 👍" });
  await shot(page, J, "j2-reloaded-persisted-1440", true);

  // Record a decision through the panel; lineage shows the snapshot with option labels.
  await page.locator('[data-decision-choice="APPROVE"]').first().click({ timeout: 30_000 });
  await page.locator("[data-decision-form-rationale]").fill("J2 decision with coded values.");
  await page.locator("[data-decision-form-submit]").click();
  const confirmDecision = page.getByRole("dialog").getByRole("button", { name: /Approve|Record|Confirm/ }).last();
  if (await confirmDecision.isVisible({ timeout: 2_000 }).catch(() => false)) await confirmDecision.click();
  await expect(page.locator("[data-decision-row]").first()).toBeVisible({ timeout: 30_000 });
  const snap = page.locator("[data-decision-coding-snapshot]").first();
  await expect(snap).toBeVisible({ timeout: 30_000 });
  await snap.locator("summary").click();
  await expect(snap.locator('[data-decision-coding-snapshot-value="outcome"]')).toContainText("Disputed by source");
  await expect(snap.locator('[data-decision-coding-snapshot-value="outcome"]')).not.toContainText("opt_b");
  await expect(snap.locator('[data-decision-coding-snapshot-value="summary"]')).toContainText("مراجعة الأدلة");
  await snap.scrollIntoViewIfNeeded();
  await shot(page, J, "j2-decision-snapshot-labels-1440");
  const ev = sql(
    `SELECT next_value FROM evidence_review_workflow_events WHERE workflow_id = $1 AND event_type = 'DECISION_LOGGED' ORDER BY created_at DESC LIMIT 1`,
    [wf],
  )[0];
  expect(JSON.stringify(ev?.next_value)).toContain("opt_b");

  // New version of the published template: a draft; the review binding stays.
  await page.goto("/review/settings?section=schemas");
  await expect(page.locator(`[data-coding-schema-row="${schemaId}"]`)).toContainText(label, { timeout: 45_000 });
  await page.locator(`[data-coding-schema-new-version="${schemaId}"]`).click({ timeout: 45_000 });
  await page.waitForTimeout(1_500);
  await shot(page, J, "j2-new-version-draft-1440", true);
  const versions = sql(`SELECT version, status FROM coding_schemas WHERE team_id = $1 AND slug = $2 ORDER BY version`, [t.teamId, slug]);
  expect(versions).toEqual([
    { version: 1, status: "PUBLISHED" },
    { version: 2, status: "DRAFT" },
  ]);
  expect(String(sql(`SELECT coding_schema_id::text AS s FROM evidence_review_workflows WHERE id = $1`, [wf])[0]?.s)).toBe(schemaId);
  await ctx.close();
});

// =============================================================================
test("J3 — default recovery: all six archived → install → bind → fill → save; Install again on one row; ADMIN disabled with reason", async ({ browser }) => {
  const J = "J3-default-recovery";
  const t = await makeTeam(["ADMIN"]);
  const [admin] = t.members as [GuestSession];
  const seeded = await t.owner.api.post("/v1/coding/schemas/seed-defaults", { data: { teamId: t.teamId } });
  expect(seeded.status()).toBeLessThan(300);
  const list = (await (await t.owner.api.get(`/v1/coding/schemas?teamId=${t.teamId}`)).json()) as { schemas?: Array<{ id: string }> };
  for (const s of list.schemas ?? []) {
    const r = await t.owner.api.post(`/v1/coding/schemas/${s.id}/archive?teamId=${t.teamId}`, { data: {} });
    expect(r.status()).toBeLessThan(300);
  }
  const archivedBefore = sql(`SELECT id, archived_at::text AS a, updated_at::text AS u, version FROM coding_schemas WHERE team_id = $1 ORDER BY id`, [t.teamId]);
  expect(archivedBefore).toHaveLength(6);

  // ---- ADMIN: controls disabled with a reason.
  {
    const a = await signedInPage(browser, admin);
    await a.page.goto("/review/settings?section=schemas");
    const seed = a.page.locator("[data-coding-seed-defaults]");
    await expect(seed).toBeVisible({ timeout: 45_000 });
    await expect(seed).toBeDisabled();
    await expect(a.page.locator("[data-coding-schemas-author-note]")).toContainText("Only a workspace owner");
    await expect(a.page.locator("[data-coding-template-new]")).toBeDisabled();
    const againBtns = a.page.locator("[data-coding-schema-install-again]");
    for (let i = 0; i < (await againBtns.count()); i += 1) await expect(againBtns.nth(i)).toBeDisabled();
    await shot(a.page, J, "j3-admin-disabled-1440", true);
    await a.ctx.close();
  }

  const { ctx, page } = await signedInPage(browser, t.owner);
  const wf = seedReview(t.teamId, t.owner.userId, "J3 review to code");
  await assignAndStart(t, wf, t.owner);
  await page.goto(`/reviewer-ops/${wf}`);
  await expect(page.locator("[data-coding-schema-none-published]")).toBeVisible({ timeout: 45_000 });
  await page.locator("[data-coding-schema-setup]").click();
  await page.waitForURL(/section=schemas/);
  const seed = page.locator("[data-coding-seed-defaults]");
  await expect(seed).toHaveText("Install default templates", { timeout: 30_000 });
  await expect(seed).toBeEnabled();
  await shot(page, J, "j3-all-archived-install-offered-1440", true);
  await seed.click();
  const dialog = page.getByRole("dialog");
  if (await dialog.isVisible({ timeout: 2_000 }).catch(() => false)) await dialog.getByRole("button", { name: /Install/ }).last().click();
  await expect(page.locator("[data-coding-seed-banner]")).toContainText("6", { timeout: 30_000 });
  await shot(page, J, "j3-installed-1440", true);
  const rowsNow = sql(`SELECT status, count(*)::int AS n FROM coding_schemas WHERE team_id = $1 GROUP BY status ORDER BY status`, [t.teamId]);
  expect(rowsNow).toEqual([{ status: "ARCHIVED", n: 6 }, { status: "PUBLISHED", n: 6 }]);
  const archivedAfter = sql(`SELECT id, archived_at::text AS a, updated_at::text AS u, version FROM coding_schemas WHERE team_id = $1 AND status = 'ARCHIVED' ORDER BY id`, [t.teamId]);
  expect(archivedAfter).toEqual(archivedBefore);

  await page.locator("[data-coding-schemas-return-link]").click();
  await page.waitForURL(new RegExp(`/reviewer-ops/${wf}`));
  await page.locator("[data-coding-schema-binding-toggle]").click({ timeout: 45_000 });
  await page.locator("[data-coding-schema-binding] [aria-haspopup='listbox']").first().click();
  await page.getByRole("option", { name: /General Evidence Review/ }).click();
  await page.locator("[data-coding-schema-binding-submit]").click();
  const confirmBind = page.getByRole("button", { name: /Use template|Change template/ }).last();
  if (await confirmBind.isVisible().catch(() => false)) await confirmBind.click();
  await expect(page.locator("[data-coding-schema-current]")).toHaveText("General Evidence Review (version 2)", { timeout: 30_000 });
  const notesRow = page.locator("[data-coding-fields] [data-coding-field-row]").filter({ hasText: "Reviewer notes" });
  const text = `J3 note ${Date.now()}`;
  await notesRow.locator("textarea").fill(text);
  await page.locator("[data-coding-save-now]").click();
  await expect(page.locator("[data-coding-panel-state]")).toHaveAttribute("data-coding-panel-state", "saved", { timeout: 30_000 });
  await page.reload();
  await expect(page.locator("[data-coding-fields] [data-coding-field-row]").filter({ hasText: "Reviewer notes" }).locator("textarea")).toHaveValue(text, { timeout: 45_000 });
  const stored = sql(
    `SELECT v.value, s.version FROM coding_values v JOIN coding_fields f ON f.id = v.field_id JOIN coding_schemas s ON s.id = f.schema_id WHERE v.workflow_id = $1 AND f.slug = 'notes'`,
    [wf],
  );
  expect(stored).toHaveLength(1);
  expect(stored[0]!.version).toBe(2);
  await shot(page, J, "j3-bound-filled-saved-1440", true);

  // ---- Mixed: archive the published General Evidence v2 → Install again on its row.
  const v2 = sql(`SELECT id FROM coding_schemas WHERE team_id = $1 AND slug = 'general-evidence' AND status = 'PUBLISHED'`, [t.teamId])[0]!;
  const arch = await t.owner.api.post(`/v1/coding/schemas/${v2.id}/archive?teamId=${t.teamId}`, { data: {} });
  expect(arch.status(), await arch.text()).toBeLessThan(300);
  await page.goto("/review/settings?section=schemas");
  const again = page.locator('[data-coding-schema-install-again="general-evidence"]');
  await expect(again).toHaveText("Install again", { timeout: 45_000 });
  await expect(page.locator("[data-coding-seed-defaults]")).toBeDisabled();
  await shot(page, J, "j3-mixed-install-again-1440", true);
  await again.click();
  await page.getByRole("dialog").getByRole("button", { name: "Install again" }).click();
  await expect(page.locator("[data-coding-seed-banner]")).toHaveText("\"General Evidence Review\" is published as version 3 and can be chosen on a review.", { timeout: 30_000 });
  expect(sql(`SELECT version, status FROM coding_schemas WHERE team_id = $1 AND slug = 'general-evidence' ORDER BY version`, [t.teamId])).toEqual([
    { version: 1, status: "ARCHIVED" },
    { version: 2, status: "ARCHIVED" },
    { version: 3, status: "PUBLISHED" },
  ]);
  // The review stays on version 2 (archived version marker on the card).
  expect(Number(sql(`SELECT s.version FROM evidence_review_workflows w JOIN coding_schemas s ON s.id = w.coding_schema_id WHERE w.id = $1`, [wf])[0]?.version)).toBe(2);
  await page.goto(`/reviewer-ops/${wf}`);
  await expect(page.locator("[data-coding-schema-archived-version]")).toBeVisible({ timeout: 45_000 });
  await shot(page, J, "j3-review-on-archived-version-1440", true);
  await ctx.close();
});

// =============================================================================
test("J4 — Reviewer Copilot: owner switch persists, review card truth, owner/member copy, member/viewer cannot toggle, POST after disabling is policy_denied", async ({ browser }) => {
  const J = "J4-copilot";
  const t = await makeTeam(["MEMBER", "VIEWER"]);
  const [member, viewer] = t.members as [GuestSession, GuestSession];
  const wf = seedReview(t.teamId, t.owner.userId, "J4 review");
  await assignAndStart(t, wf, member);
  const { ctx, page } = await signedInPage(browser, t.owner);

  const openAi = async (p: Page) => {
    // Settings selects its pane from the hash (resolvePaneFromHash).
    await p.goto("/settings#ai");
    await p.waitForLoadState("networkidle").catch(() => undefined);
  };
  await openAi(page);
  const card = page.locator("[data-cc-ai-review-assistance-card]");
  await expect(card).toBeVisible({ timeout: 45_000 });
  const box = card.locator('input[type="checkbox"]');
  await expect(box).not.toBeChecked();
  await expect(box).toBeEnabled();
  await box.check();
  await page.locator("[data-cc-ai-save]").click();
  await expect(page.getByText("Saved. Changes take effect immediately.")).toBeVisible({ timeout: 30_000 });
  expect(sql(`SELECT reviewer_copilot_enabled AS e FROM workspace_ai_policies WHERE team_id = $1`, [t.teamId])[0]?.e).toBe(true);
  await page.reload();
  await expect(page.locator("[data-cc-ai-review-assistance-card] input[type='checkbox']")).toBeChecked({ timeout: 45_000 });
  await shot(page, J, "j4-settings-ai-on-1440", true);

  // Server truth: enabled by policy, provider not configured on this stack.
  const status = (await (await t.owner.api.get(`/v1/workspaces/ai-assistance-status?teamId=${t.teamId}`)).json()) as {
    copilotStates?: { reviewer?: string };
    copilots?: { reviewer?: boolean };
  };
  expect(status.copilotStates?.reviewer).toBe("PROVIDER_UNAVAILABLE");
  expect(status.copilots?.reviewer).toBe(false);

  await page.goto(`/reviewer-ops/${wf}`);
  const unavailable = page.locator("[data-copilot-unavailable]");
  await expect(unavailable).toContainText("The AI service for the Reviewer Copilot is not available right now. Try again later.", { timeout: 45_000 });
  await expect(page.locator("[data-copilot-run]")).toHaveCount(0);
  await unavailable.scrollIntoViewIfNeeded();
  await shot(page, J, "j4-review-card-provider-unavailable-1440");

  // Owner disables.
  await openAi(page);
  await page.locator("[data-cc-ai-review-assistance-card] input[type='checkbox']").uncheck({ timeout: 45_000 });
  await page.locator("[data-cc-ai-save]").click();
  await expect(page.getByText("Saved. Changes take effect immediately.")).toBeVisible({ timeout: 30_000 });
  expect(sql(`SELECT reviewer_copilot_enabled AS e FROM workspace_ai_policies WHERE team_id = $1`, [t.teamId])[0]?.e).toBe(false);
  await page.goto(`/reviewer-ops/${wf}`);
  await expect(unavailable).toContainText("The Reviewer Copilot is turned off for this workspace.", { timeout: 45_000 });
  await expect(unavailable.locator("[data-copilot-settings-link]")).toHaveText("Settings → AI");
  await unavailable.scrollIntoViewIfNeeded();
  await shot(page, J, "j4-review-card-off-owner-1440");
  await ctx.close();

  // Member: off copy without the link; Settings → AI read-only, no switch.
  for (const [who, s] of [["member", member], ["viewer", viewer]] as const) {
    const p = await signedInPage(browser, s);
    await p.page.goto(`/reviewer-ops/${wf}`);
    const u = p.page.locator("[data-copilot-unavailable]");
    if (who === "member") {
      await expect(u).toContainText("The Reviewer Copilot is turned off for this workspace. Ask a workspace owner or admin.", { timeout: 45_000 });
      await expect(u.locator("[data-copilot-settings-link]")).toHaveCount(0);
      await u.scrollIntoViewIfNeeded();
      await shot(p.page, J, "j4-review-card-off-member-1440");
    } else {
      await p.page.waitForLoadState("networkidle").catch(() => undefined);
      await shot(p.page, J, "j4-review-viewer-1440", true);
    }
    await openAi(p.page);
    await p.page.waitForTimeout(1_500);
    if (who === "member") {
      // The member sees the state, read-only, with who decides it.
      await expect(p.page.locator("[data-cc-ai-review-assistance-readonly]")).toContainText("A workspace owner or admin decides this setting.", { timeout: 45_000 });
      await expect(p.page.locator("[data-cc-ai-reviewer-copilot-state]")).toHaveText(/^Off/);
    }
    await expect(p.page.locator("[data-cc-ai-review-assistance-card]")).toHaveCount(0);
    await expect(p.page.locator('[data-cc-ai-feature="reviewerCopilotEnabled"] input')).toHaveCount(0);
    await shot(p.page, J, `j4-settings-ai-${who}-1440`, true);
    const put = await s.api.put(`/v1/teams/ai-policy`, { data: { teamId: t.teamId, reviewerCopilotEnabled: true } });
    expect(put.status(), `${who} PUT ai policy: ${await put.text()}`).toBe(403);
    await p.ctx.close();
  }
  expect(sql(`SELECT reviewer_copilot_enabled AS e FROM workspace_ai_policies WHERE team_id = $1`, [t.teamId])[0]?.e).toBe(false);

  // Direct POST after disabling → policy_denied, no provider call.
  const ws = (await (await member.api.get(`/v1/reviewer-ops/workspace/${wf}?teamId=${t.teamId}`)).json()) as {
    projection?: { evidenceId?: string };
    analysisRevision?: string | null;
  };
  const evidenceId = ws.projection?.evidenceId;
  const revisions = evidenceId && ws.analysisRevision ? { [evidenceId]: ws.analysisRevision } : undefined;
  const runsBefore = Number(sql(`SELECT count(*)::int AS n FROM ai_copilot_runs WHERE review_id = $1`, [wf])[0]?.n);
  const post = await member.api.post(`/v1/ai/reviewer/${wf}/copilot`, {
    data: { teamId: t.teamId, ...(revisions ? { selectedEvidenceRevisions: revisions } : {}) },
  });
  const postText = await post.text();
  test.info().annotations.push({ type: "copilot-post", description: `${post.status()} ${postText.slice(0, 300)}` });
  expect(postText).toContain("policy_denied");
  const runs = sql(`SELECT status FROM ai_copilot_runs WHERE review_id = $1 ORDER BY created_at`, [wf]);
  expect(runs.length).toBeGreaterThanOrEqual(runsBefore);
  for (const r of runs) expect(r.status).not.toBe("ok");
});

// =============================================================================
test("J5 — escalations: resolved row, viewer, Actions keyboard, refusal in dialog, success, HIGH incident closes and links both ways, deep link beyond 100", async ({ browser }) => {
  const J = "J5-escalations";
  const t = await makeTeam(["MEMBER", "VIEWER"]);
  const [member, viewer] = t.members as [GuestSession, GuestSession];
  const w1 = seedReview(t.teamId, t.owner.userId, "J5 resolved one");
  const w2 = seedReview(t.teamId, t.owner.userId, "J5 race one");
  const w3 = seedReview(t.teamId, t.owner.userId, "J5 high one");
  for (const w of [w1, w2, w3]) await assignAndStart(t, w, member);
  const raise = async (workflowId: string, severity: string, reason = "REVIEWER_ESCALATED") => {
    const r = await t.owner.api.post("/v1/reviewer-ops/escalations", {
      data: { teamId: t.teamId, workflowId, reason, severity, safeSummary: "Needs a second look" },
    });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return ((await r.json()) as { escalation: { id: string } }).escalation.id;
  };
  const eResolved = await raise(w1, "WARNING");
  const eRace = await raise(w2, "WARNING");
  const eHigh = await raise(w3, "HIGH");
  const res = await t.owner.api.post(`/v1/reviewer-ops/escalations/${eResolved}/resolve`, { data: { teamId: t.teamId, resolutionNote: "Handled in J5 setup" } });
  expect(res.status(), await res.text()).toBeLessThan(300);
  const incidentId = String(sql(`SELECT incident_id::text AS i FROM review_escalations WHERE id = $1`, [eHigh])[0]?.i ?? "");
  expect(incidentId, "a HIGH escalation opens an operational incident").toMatch(/^[0-9a-f-]{36}$/);
  expect(sql(`SELECT status::text AS s FROM operational_incidents WHERE id = $1`, [incidentId])[0]?.s).not.toBe("RESOLVED");

  const { ctx, page } = await signedInPage(browser, t.owner);
  // ---- Owner on a RESOLVED escalation.
  await page.goto(`/reviewer-ops/sla?section=escalations&escalationId=${eResolved}`);
  const resolvedRow = page.locator(`[data-escalation-row="${eResolved}"]`);
  await expect(resolvedRow).toBeVisible({ timeout: 45_000 });
  await expect(resolvedRow.locator("[data-escalation-terminal]")).toHaveText("Resolved — no further actions");
  await expect(page.locator("main")).not.toContainText(/role can view .*but not act/i);
  await expect(resolvedRow.locator("[data-escalation-view-only]")).toHaveCount(0);
  await expect(page.locator(`[data-escalation-details="${eResolved}"]`)).toBeVisible();
  await resolvedRow.locator("[data-escalation-row-menu-trigger]").click();
  const menuItems = page.locator("[data-escalation-row-menu-panel] [role='menuitem']");
  await expect(menuItems).toHaveCount(2);
  await expect(page.locator('[data-escalation-row-action="resolve"]')).toHaveCount(0);
  await shot(page, J, "j5-owner-resolved-row-menu-1440", true);
  await page.keyboard.press("Escape");

  // ---- Actions menu keyboard on an active row.
  await page.goto("/reviewer-ops/sla?section=escalations");
  const raceRow = page.locator(`[data-escalation-row="${eRace}"]`);
  await expect(raceRow).toBeVisible({ timeout: 45_000 });
  const trigger = raceRow.locator("[data-escalation-row-menu-trigger]");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const panel = page.locator("[data-escalation-row-menu-panel]");
  await expect(panel).toBeVisible();
  const focusedAction = async () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-escalation-row-action") ?? null);
  await expect.poll(focusedAction).not.toBeNull();
  const first = await focusedAction();
  await page.keyboard.press("ArrowDown");
  await expect.poll(focusedAction).not.toBe(first);
  const second = await focusedAction();
  await page.keyboard.press("ArrowUp");
  await expect.poll(focusedAction).toBe(first);
  // (The visibility of the focus indicator is asserted separately in J5b.)
  await shotKeepFocus(page, J, "j5-actions-menu-keyboard-1440");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
  test.info().annotations.push({ type: "menu-order", description: `${first} → ${second}` });

  // ---- Refusal INSIDE the dialog, typed text kept (the escalation is resolved elsewhere meanwhile).
  await trigger.click();
  await page.locator('[data-escalation-row-action="resolve"]').click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  const typed = "Resolved after the J5 review call.";
  await dlg.locator("textarea").fill(typed);
  const elsewhere = await member.api.post(`/v1/reviewer-ops/escalations/${eRace}/resolve`, { data: { teamId: t.teamId, resolutionNote: "Resolved by the member first" } });
  test.info().annotations.push({ type: "member-resolve", description: `${elsewhere.status()} ${(await elsewhere.text()).slice(0, 200)}` });
  if (elsewhere.status() >= 300) {
    // The member may not resolve: use the owner's API session for the concurrent resolve.
    const o = await t.owner.api.post(`/v1/reviewer-ops/escalations/${eRace}/resolve`, { data: { teamId: t.teamId, resolutionNote: "Resolved elsewhere first" } });
    expect(o.status(), await o.text()).toBeLessThan(300);
  }
  await dlg.getByRole("button", { name: /Resolve/ }).last().click();
  await expect(dlg.locator('[role="alert"], .app-field-error, .app-alert').first()).toBeVisible({ timeout: 30_000 });
  await expect(dlg.locator("textarea")).toHaveValue(typed);
  await shot(page, J, "j5-refusal-inside-dialog-1440");
  await dlg.getByRole("button", { name: "Cancel" }).click();

  // ---- Resolve the HIGH escalation via the dialog: success names it; incident closes.
  await page.reload();
  const highRow = page.locator(`[data-escalation-row="${eHigh}"]`);
  await expect(highRow).toBeVisible({ timeout: 45_000 });
  await highRow.locator("[data-escalation-row-menu-trigger]").click();
  await page.locator('[data-escalation-row-action="details"]').click();
  const details = page.locator(`[data-escalation-details="${eHigh}"]`);
  await expect(details.locator("[data-escalation-incident-link]")).toHaveAttribute("href", `/operations?incident=${incidentId}`);
  await highRow.locator("[data-escalation-row-menu-trigger]").click();
  await page.locator('[data-escalation-row-action="resolve"]').click();
  const dlg2 = page.getByRole("dialog");
  await expect(dlg2.locator("[data-escalation-dialog-subject]")).toContainText("Its operational incident closes with it.");
  await shot(page, J, "j5-resolve-dialog-high-1440");
  await dlg2.locator("textarea").fill("Closed after J5 verification.");
  await dlg2.getByRole("button", { name: /Resolve/ }).last().click();
  const notice = page.locator("[data-escalation-notice]");
  await expect(notice).toContainText(/^Escalation on .+ resolved\./, { timeout: 30_000 });
  await expect(notice).toBeFocused();
  await shot(page, J, "j5-resolve-success-1440");
  expect(sql(`SELECT status FROM review_escalations WHERE id = $1`, [eHigh])[0]?.status).toBe("RESOLVED");
  expect(sql(`SELECT status::text AS s FROM operational_incidents WHERE id = $1`, [incidentId])[0]?.s).toBe("RESOLVED");
  // Incident → escalation link (Operations drawer).
  await page.goto(`/operations?incident=${incidentId}`);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const back = page.locator(`a[href*="escalationId=${eHigh}"]`);
  await expect(back.first()).toBeVisible({ timeout: 45_000 });
  await shot(page, J, "j5-operations-incident-links-back-1440");
  await ctx.close();

  // ---- Viewer: view-only on an active row.
  const eActive = await raise(w2, "WARNING", "WORKFLOW_STALLED");
  {
    const v = await signedInPage(browser, viewer);
    await v.page.goto("/reviewer-ops/sla?section=escalations");
    const vr = v.page.locator(`[data-escalation-row="${eActive}"]`);
    await expect(vr).toBeVisible({ timeout: 45_000 });
    await expect(vr.locator("[data-escalation-view-only]")).toBeVisible();
    await vr.locator("[data-escalation-row-menu-trigger]").click();
    await expect(v.page.locator('[data-escalation-row-action="resolve"]')).toHaveCount(0);
    await shot(v.page, J, "j5-viewer-view-only-1440");
    await v.ctx.close();
  }

  // ---- Deep link to an escalation beyond the first 100.
  const many: string[] = [];
  for (let i = 0; i < 105; i += 1) {
    const id = String(
      sql(
        `INSERT INTO review_escalations (team_id, workflow_id, reason, severity, status, safe_summary, fingerprint, created_at, updated_at)
         VALUES ($1, $2, 'WORKFLOW_STALLED', 'INFO', 'OPEN', 'Bulk fixture', $3, now() - ($4 || ' minutes')::interval, now()) RETURNING id`,
        [t.teamId, w1, `j5-bulk-${Date.now()}-${i}`, String(60 + i)],
      )[0]!.id,
    );
    many.push(id);
  }
  const target = many[many.length - 1]!; // the oldest INFO row: last in the listing order
  {
    const { ctx: c2, page: p2 } = await signedInPage(browser, t.owner);
    const first100 = (await (await t.owner.api.get(`/v1/reviewer-ops/escalations?teamId=${t.teamId}&status=ALL&limit=100`)).json()) as { escalations: Array<{ id: string }>; total?: number };
    expect(first100.escalations.some((e) => e.id === target)).toBe(false);
    await p2.goto(`/reviewer-ops/sla?section=escalations&escalationId=${target}`);
    const tr = p2.locator(`[data-escalation-row="${target}"]`);
    await expect(tr).toBeVisible({ timeout: 45_000 });
    await expect(tr).toHaveAttribute("data-escalation-highlighted", "true");
    await expect(p2.locator("[data-escalations-count]")).toContainText("The linked escalation is shown first.");
    await expect(p2.locator(`[data-escalation-details="${target}"]`)).toBeVisible();
    await expect.poll(() => p2.evaluate((id) => !!document.activeElement?.closest(`[data-escalation-row="${id}"]`), target)).toBe(true);
    const inView = await tr.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= window.innerHeight;
    });
    expect(inView).toBe(true);
    await shotKeepFocus(p2, J, "j5-deep-link-beyond-100-1440");
    await c2.close();
  }
});

// =============================================================================
test("J6 — overdue without the sweep: row badge, Overdue view and Monitoring/Inbox counts agree", async ({ browser }) => {
  const J = "J6-overdue";
  const t = await makeTeam([]);
  const wf = seedReview(t.teamId, t.owner.userId, "J6 overdue review");
  const control = seedReview(t.teamId, t.owner.userId, "J6 on-time review");
  await assignAndStart(t, wf, t.owner);
  await assignAndStart(t, control, t.owner);
  sql(`UPDATE evidence_review_workflows SET due_at = now() - interval '3 hours', completion_due_at_utc = now() - interval '3 hours' WHERE id = $1`, [wf]);
  sql(`UPDATE evidence_review_workflows SET due_at = now() + interval '10 days', completion_due_at_utc = now() + interval '10 days' WHERE id = $1`, [control]);
  const stored = sql(`SELECT sla_status::text AS s FROM evidence_review_workflows WHERE id = $1`, [wf])[0]?.s;
  expect(stored === null || stored === undefined || stored === "ON_TRACK" || stored === "DUE_SOON").toBe(true);

  const { ctx, page } = await signedInPage(browser, t.owner);
  await page.goto("/review?view=ALL_OPEN");
  const row = page.locator(`[data-inbox-row="${wf}"]`);
  await expect(row).toBeVisible({ timeout: 45_000 });
  // The row's attention line (the badge reading): "Needs attention because overdue 3 h".
  await expect(row).toContainText(/overdue \d+ h/i);
  await expect(page.locator(`[data-inbox-row="${control}"]`)).not.toContainText(/overdue/i);
  await shot(page, J, "j6-inbox-all-open-1440", true);

  await page.goto("/review?view=OVERDUE");
  await expect(page.locator(`[data-inbox-row="${wf}"]`)).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(`[data-inbox-row="${control}"]`)).toHaveCount(0);
  await shot(page, J, "j6-overdue-view-1440", true);

  const counts = (await (await t.owner.api.get(`/v1/review-operations/queue-counts?teamId=${t.teamId}`)).json()) as Record<string, unknown>;
  test.info().annotations.push({ type: "counts", description: JSON.stringify(counts).slice(0, 400) });
  console.log("J6 counts", JSON.stringify(counts).slice(0, 600));
  const c = (counts.counts ?? counts) as Record<string, unknown>;
  expect(c.overdue, "API overdue count reads the badge").toBe(1);
  await page.goto("/reviewer-ops/sla");
  const overdueCard = page.locator("[data-monitoring-card]").filter({ hasText: /Overdue/ }).first();
  await expect(overdueCard).toBeVisible({ timeout: 45_000 });
  await expect(overdueCard).toContainText("1");
  await shot(page, J, "j6-monitoring-deadlines-1440", true);
  // The stored latch is untouched by the reads.
  expect(sql(`SELECT sla_status::text AS s FROM evidence_review_workflows WHERE id = $1`, [wf])[0]?.s).toBe(stored);
  await ctx.close();
});

// =============================================================================
test("J5b — the keyboard-focused item of the escalation Actions menu shows a visible focus indicator", async ({ browser }) => {
  const J = "J5-escalations";
  const t = await makeTeam(["MEMBER"]);
  const [member] = t.members as [GuestSession];
  const w = seedReview(t.teamId, t.owner.userId, "J5b menu focus");
  await assignAndStart(t, w, member);
  const r = await t.owner.api.post("/v1/reviewer-ops/escalations", {
    data: { teamId: t.teamId, workflowId: w, reason: "REVIEWER_ESCALATED", severity: "WARNING", safeSummary: "Needs a second look" },
  });
  expect(r.status(), await r.text()).toBeLessThan(300);
  const { ctx, page } = await signedInPage(browser, t.owner);
  await page.goto("/reviewer-ops/sla?section=escalations");
  const trigger = page.locator("[data-escalation-row-menu-trigger]").first();
  await expect(trigger).toBeVisible({ timeout: 45_000 });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-escalation-row-menu-panel]")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(400);
  const probe = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const cs = getComputedStyle(el);
    const rules: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList | null = null;
      try { list = sheet.cssRules; } catch { continue; }
      for (const rule of Array.from(list)) {
        const sr = rule as CSSStyleRule;
        if (!sr.selectorText || !/box-shadow|outline/.test(sr.cssText)) continue;
        try { if (el.matches(sr.selectorText)) rules.push(sr.cssText.slice(0, 200)); } catch { /* selector not matchable */ }
      }
    }
    return {
      action: el.getAttribute("data-escalation-row-action"),
      focusVisible: el.matches(":focus-visible"),
      boxShadow: cs.boxShadow,
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      background: cs.backgroundColor,
      matchingRules: rules,
    };
  });
  console.log("J5b focus probe", JSON.stringify(probe));
  test.info().annotations.push({ type: "menu-focus-probe", description: JSON.stringify(probe) });
  await shotKeepFocus(page, J, "j5b-menu-focused-item-1440");
  const visibleShadow = probe.boxShadow !== "none" && !/^rgba\(0, 0, 0, 0\) 0px 0px 0px 0px$/.test(probe.boxShadow);
  const visibleOutline = probe.outlineStyle !== "none" && probe.outlineWidth !== "0px";
  const tinted = probe.background !== "rgba(0, 0, 0, 0)";
  expect(probe.focusVisible).toBe(true);
  expect(visibleShadow || visibleOutline || tinted, `no visible focus indicator: ${JSON.stringify(probe)}`).toBe(true);
  await ctx.close();
});
