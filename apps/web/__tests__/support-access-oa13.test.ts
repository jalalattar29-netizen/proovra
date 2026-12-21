import {caseDisplaySource} from "./case-display-source";
/**
 * OA-13 — SUPPORT ACCESS: what the product says a grant does is what it does.
 *
 * Two claims used to be false on /admin/support-access: that the customer had
 * approved a grant (the operator typed the approver's id), and that "Enter
 * support context" scoped later requests (nothing ever sent the token). These
 * are source assertions about the OTHER side of each claim, which no server
 * test can see:
 *
 *   - no client anywhere sends the support-context header or calls /enter, so
 *     no control may claim to enter a context;
 *   - the staff console sends a request and names no approver;
 *   - the copy both surfaces share describes exactly the endpoints that read a
 *     grant. If a third endpoint starts honouring one, this fails and the copy
 *     in lib/support-access/supportAccessCopy.ts has to be brought up to date.
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(HERE, "..");
const REPO = resolve(WEB, "..", "..");

function sources(root: string, skip: (rel: string) => boolean = () => false): Array<{ rel: string; text: string }> {
  const out: Array<{ rel: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next" || name === "dist" || name === "build" || name === "__tests__") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(name)) continue;
      const rel = relative(REPO, full).split(sep).join("/");
      if (skip(rel)) continue;
      out.push({ rel, text: caseDisplaySource(readFileSync(full, "utf8")) });
    }
  };
  walk(root);
  return out;
}

/** Comments describe history; only code makes requests. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const clients = [
  ...sources(join(REPO, "apps", "web")),
  ...sources(join(REPO, "apps", "mobile")),
  ...sources(join(REPO, "apps", "extension")),
];

test("OA-13 — no client sends the support-context header or enters a support context", () => {
  const header = clients.filter((f) => code(f.text).includes("x-proovra-support-context"));
  assert.deepEqual(header.map((f) => f.rel), [], "a client now sends the support-context header: the staff console and the grant copy must say what it does");
  const enter = clients.filter((f) => code(f.text).includes("/v1/support-access/enter"));
  assert.deepEqual(enter.map((f) => f.rel), [], "a client calls /v1/support-access/enter, whose token no request carries");
});

test("OA-13 — the staff console has no Enter control and no context to be in", () => {
  const page = code(caseDisplaySource(readFileSync(join(WEB, "app/(app)/admin/support-access/page.tsx"), "utf8")));
  assert.doesNotMatch(page, /data-support-access-enter/);
  assert.doesNotMatch(page, /supportContextToken/);
  assert.doesNotMatch(page, /Enter support context/);
  assert.doesNotMatch(page, /In context/);
  assert.match(page, /SUPPORT_GRANT_PERMITS/, "the page must state what an active grant permits");
  assert.match(page, /SUPPORT_GRANT_DOES_NOT_PERMIT/);
});

test("OA-13 — the staff console asks the customer and never names their approver", () => {
  const page = code(caseDisplaySource(readFileSync(join(WEB, "app/(app)/admin/support-access/page.tsx"), "utf8")));
  assert.ok(page.includes('"/v1/support-access/requests"'), "the console cannot send a request to the customer");
  // The projection type still carries the stored column; no request body may.
  assert.doesNotMatch(page, /approvedByUserId: (?!string)/, "the console sends an approver the operator typed");
  assert.doesNotMatch(page, /mint-approver-user-id/);
  // The emergency start remains, and is reachable only with its reason.
  assert.ok(page.includes('"/v1/support-access/start"'));
  assert.match(page, /customerApprovalUnavailableReason: mintApprovalException\.trim\(\)/);
});

test("OA-13 — the customer answers in the customer's own pages", () => {
  const org = caseDisplaySource(readFileSync(join(WEB, "app/(app)/organizations/[id]/admin/security/page.tsx"), "utf8"));
  assert.match(org, /<SupportAccessRequestsPanel organizationId=\{orgId\} \/>/);
  const settings = caseDisplaySource(readFileSync(join(WEB, "app/(app)/settings/page.tsx"), "utf8"));
  assert.match(settings, /<SupportAccessRequestsPanel \/>/);
  const panel = code(caseDisplaySource(readFileSync(join(WEB, "components/identity-security/SupportAccessRequestsPanel.tsx"), "utf8")));
  assert.ok(panel.includes("/v1/support-access/customer/requests"));
  // The approval states the terms on screen: organization, workspace, level, duration.
  for (const term of ["organizationId: item.organizationId", "teamId: item.workspace?.id ?? null", "accessLevel: item.accessLevel", "durationSeconds: item.requestedDurationSeconds"]) {
    assert.ok(panel.includes(term), `the approval does not state ${term}`);
  }
  // It never lives under the platform console.
  assert.equal(
    sources(join(WEB, "app/(app)/admin")).some((f) => f.text.includes("SupportAccessRequestsPanel")),
    false,
    "the customer's approval is rendered on a platform-staff page",
  );
});

test("OA-13 — the shared copy describes exactly the endpoints that honour a grant", () => {
  const api = sources(join(REPO, "services", "api", "src"));
  const readers = api
    .filter((f) => /activeSupportDisclosureScopes\(/.test(code(f.text)))
    .map((f) => f.rel)
    .filter((rel) => !rel.endsWith("support-runtime.service.ts"))
    .sort();
  assert.deepEqual(
    readers,
    ["services/api/src/routes/admin-evidence-ops.routes.ts", "services/api/src/routes/admin-search.routes.ts"],
    "another endpoint honours a support grant: update SUPPORT_GRANT_PERMITS to say what it discloses",
  );
  const copy = caseDisplaySource(readFileSync(join(WEB, "lib/support-access/supportAccessCopy.ts"), "utf8"));
  assert.match(copy, /internal search/);
  assert.match(copy, /evidence operations roster/);
  assert.match(copy, /email address of a record's owner/);
});

test("OA-13 — the banner no longer says the operator is acting inside the customer", () => {
  const banner = code(caseDisplaySource(readFileSync(join(WEB, "components/app-shell-v2/SupportAccessBanner.tsx"), "utf8")));
  assert.doesNotMatch(banner, /You are acting as/);
  assert.match(banner, /gives no access to the customer&apos;s workspace/);
});

test("OA-13 — approval is confirmed by a step-up whose dialog is inside no form; deny and revoke are not gated", () => {
  const panel = code(caseDisplaySource(readFileSync(join(WEB, "components/identity-security/SupportAccessRequestsPanel.tsx"), "utf8")));
  assert.doesNotMatch(panel, /<form\b/, "the panel must not wrap its controls or the step-up dialog in a form (OA-01)");
  assert.equal(panel.split("<StepUpModal ").length - 1, 1, "exactly one step-up dialog");
  assert.match(panel, /if \(action === "approve"\) \{[\s\S]{0,400}stepUp\.runStepUpAction\(send, \{\s*teamId: item\.stepUpTeamId \?\? null,\s*title: "Approve PROOVRA support access",\s*\}\)/);
  assert.match(panel, /\} else \{\s*await send\(\);/, "deny and revoke are sent directly");

  const routes = code(caseDisplaySource(readFileSync(join(REPO, "services/api/src/routes/enterprise-security.routes.ts"), "utf8")));
  const handler = (name: string) => {
    const start = routes.indexOf(`"/v1/support-access/customer/requests/:grantId/${name}"`);
    assert.ok(start > 0, `no ${name} route`);
    const next = routes.indexOf("app.post(", start + 10);
    return routes.slice(start, next > 0 ? next : undefined);
  };
  for (const name of ["approve", "deny", "revoke"]) {
    assert.match(handler(name), /supportDecisionLimited\(req, reply\)/, `${name} is not rate limited`);
  }
  const approve = handler("approve");
  assert.match(approve, /requireStepUpForSensitiveAction\(/);
  assert.match(approve, /resourceKind: "support_access_grant"/);
  // Authority and terms are decided before the challenge is asked for, the write after it.
  assert.ok(approve.indexOf("preflightSupportApproval(") < approve.indexOf("requireStepUpForSensitiveAction("));
  assert.ok(approve.indexOf("requireStepUpForSensitiveAction(") < approve.indexOf("approveSupportAccessRequest("));
  assert.doesNotMatch(handler("deny"), /requireStepUpForSensitiveAction/);
  assert.doesNotMatch(handler("revoke"), /requireStepUpForSensitiveAction/);
});
