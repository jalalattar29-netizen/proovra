/**
 * OA-32 / OA-18 — /admin/customers (web side).
 *
 *   - The page is labelled "Enterprise customers" and says where paying
 *     self-serve workspaces are, so its total is not read as "everyone who pays".
 *   - The Health filter no longer offers "Unknown" (no customer can be).
 *   - `?onboarding=true` (the Overview tile's link) seeds a filter that is sent
 *     to the API; "Clear" clears every filter, including Enterprise.
 *   - A non-customer id says where a self-serve account lives.
 *
 * The API half (one predicate, UNKNOWN narrows, SYSTEM container → 404, tile
 * total equals list total) is proven against PostgreSQL in
 * services/api/test/oa-18-19-32-admin-commerce.integration.test.ts.
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(APP_ROOT, "..", "..");
const page = readFileSync(resolve(APP_ROOT, "app/(app)/admin/customers/page.tsx"), "utf8");
const detail = readFileSync(resolve(APP_ROOT, "app/(app)/admin/customers/[id]/page.tsx"), "utf8");
const service = readFileSync(
  resolve(REPO, "services/api/src/services/organization/admin-organizations.service.ts"),
  "utf8",
);
const overview = readFileSync(resolve(REPO, "services/api/src/services/admin/overview.service.ts"), "utf8");

test("OA-32 — the roster is labelled enterprise customers and names where self-serve payers are", () => {
  assert.match(page, /title="Enterprise customers"/);
  assert.match(page, /data-testid="admin-customers-scope"/);
  assert.match(page, /Paying self-serve Pro and\s+Team workspaces are not organizations and are listed under/);
  assert.match(page, /<Link href="\/admin\/workspaces\?lifecycle=LIVE">Workspaces<\/Link>/);
});

test("OA-32 — the Health filter offers only outcomes a customer can have", () => {
  const health = page.slice(page.indexOf('label="Health"'), page.indexOf('label="Onboarding"'));
  assert.match(health, /value: "HEALTHY"/);
  assert.match(health, /value: "ATTENTION"/);
  assert.match(health, /value: "BLOCKED"/);
  assert.doesNotMatch(health, /value: "UNKNOWN"/);
});

test("OA-18 — ?onboarding=true seeds a filter that reaches the API, and Clear clears everything", () => {
  assert.match(page, /params\.get\("onboarding"\) === "true" \? "true" : ""/);
  assert.match(page, /if \(onboardingFilter === "true"\) qs\.set\("onboarding", "true"\)/);
  assert.match(page, /\}, \[planFilter, statusFilter, healthFilter, enterpriseFilter, onboardingFilter\]\);/);
  const clear = page.slice(page.indexOf("const clearFilters"), page.indexOf("return (", page.indexOf("const clearFilters")));
  for (const setter of ["setSearch", "setPlanFilter", "setStatusFilter", "setHealthFilter", "setEnterpriseFilter", "setOnboardingFilter"]) {
    assert.ok(clear.includes(`${setter}("")`), setter);
  }
});

test("OA-18 — the Overview tile and the roster filter share one predicate", () => {
  assert.match(overview, /onboarding: figure\(onboardingCustomers, "\/admin\/customers\?onboarding=true"\)/);
  assert.doesNotMatch(overview, /onboarding: figure\(onboardingCustomers, "\/admin\/customers\?health=BLOCKED"\)/);
  // Tile: pendingEnterpriseSeats > 0 over customers. Filter: the same.
  assert.match(overview, /customerOrganizationWhere\(\),\s*pendingEnterpriseSeats: \{ gt: 0 \}/);
  assert.match(service, /export function onboardingCustomerWhere\(\)[^{]*\{\s*return \{ pendingEnterpriseSeats: \{ gt: 0 \} \};/);
  assert.match(service, /if \(filters\.onboarding === true\) and\.push\(onboardingCustomerWhere\(\)\);/);
});

test("OA-32 — list, filters and detail read workspaces through one predicate", () => {
  assert.match(service, /export function customerWorkspaceWhere\(\)[^{]*\{\s*return \{ workspaceKind: "ORGANIZATION", \.\.\.liveWorkspaceWhere\(\) \};/);
  // Enrichment, the plan filter, the health filter and the detail read.
  assert.equal((service.match(/customerWorkspaceWhere\(\)/g) ?? []).length >= 5, true);
  assert.match(service, /where: \{ organizationId: \{ in: orgIds \}, \.\.\.customerWorkspaceWhere\(\) \}/);
  assert.match(service, /where: \{ organizationId: org\.id, \.\.\.customerWorkspaceWhere\(\) \}/);
  // The detail read is over the customer predicate.
  assert.match(service, /client\.organization\.findFirst\(\{\s*where: \{ id: orgId, \.\.\.customerOrganizationWhere\(\) \}/);
  assert.doesNotMatch(service, /client\.organization\.findUnique\(\{\s*where: \{ id: orgId \}/);
});

test("OA-32 — a roster emptied by a filter does not say there are no customers", () => {
  // Found in the browser: /admin/customers?health=UNKNOWN printed "No customers yet".
  assert.ok(page.includes("search.trim() || planFilter || statusFilter || healthFilter || enterpriseFilter || onboardingFilter,"));
  assert.ok(page.includes('title={filtersApplied ? "No customers match these filters" : ADMIN_EMPTY_COPY["/admin/customers"].title}'));
});

test("OA-33 — the customer record refreshes in place, so the reissued owner link stays on screen", () => {
  // Found in the browser: the panel's refresh swapped the page for its loading
  // state, unmounting the panel and the once-only link it had just been given.
  assert.ok(detail.includes("const load = useCallback(async (opts?: { silent?: boolean }) => {"));
  assert.ok(detail.includes("if (!opts?.silent) setLoading(true);"));
  assert.ok(detail.includes("onChanged={() => load({ silent: true })}"));
});

test("OA-32 — a non-customer id is explained, with the place to look", () => {
  assert.match(detail, /No enterprise customer organization has this id\./);
  assert.match(detail, /<Link href="\/admin\/workspaces">Workspaces<\/Link>/);
});
