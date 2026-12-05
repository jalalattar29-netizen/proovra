/**
 * OA-31 — both recovery validations take a fresh step-up, and both buttons say
 * so. Before: "Run backup validation" beside "Run restore validation
 * (step-up)", which read as if only one of them asked for a second factor.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(resolve(APP_ROOT, "app/(app)/admin/platform/recovery/page.tsx"), "utf8");

test("OA-31 — the two validation buttons are labelled alike: each names its step-up", () => {
  const labels = [...page.matchAll(/\? "Running…" : "(Run (backup|restore) validation[^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(labels, ["Run backup validation (step-up)", "Run restore validation (step-up)"]);
});

test("OA-31 — and each of them really runs through the step-up dialog", () => {
  for (const route of ["validate-backup", "validate-restore"]) {
    const at = page.indexOf(`apiFetch("/v1/operations/recovery/${route}"`);
    assert.ok(at > 0, route);
    const before = page.slice(Math.max(0, at - 260), at);
    assert.match(before, /stepUp\.runStepUpAction\(/, `${route} is sent inside runStepUpAction`);
  }
});

test("OA-42 — a clock-ended audit row reads as the system's act in the Actor column", async () => {
  const { presentActor } = await import("../lib/audit/auditPresentation");
  // What the API sends for identity.support_access.expired / request_expired:
  // no acting user, a SYSTEM actor, and the display snapshot.
  const actor = presentActor({ actorType: "SYSTEM", actorDisplay: "System — expiry", userId: null, actorAuthority: null } as never);
  assert.equal(actor.name, "System — expiry");
  assert.equal(actor.unknown, false);
  assert.equal(actor.referenceFull, null);
});
