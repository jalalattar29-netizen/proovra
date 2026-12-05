/**
 * OA-37 — tone comes from the state, through the shared semantics.
 *
 * The health surfaces each carried their own word → colour table, so one fact
 * could be green on one page and grey on the next, and two tables had already
 * drifted on a subscription's CANCELED status (red on Billing, neutral on
 * Overview). These pin the rule at its sources: the shared mapping is the only
 * place a health state becomes a colour, and the two status tables agree.
 */

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HEALTH_SEMANTICS,
  healthTone,
  toHealthSemantic,
} from "@proovra/shared";

import { admSeverityForHealth, badgeToneForHealth } from "../lib/healthTone";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => readFileSync(resolve(APP_ROOT, rel), "utf8");

test("only a healthy state maps to the green badge tone", () => {
  for (const state of HEALTH_SEMANTICS) {
    const tone = badgeToneForHealth(state);
    if (state === "healthy") {
      assert.equal(tone, "verified");
      assert.equal(admSeverityForHealth(state), "healthy");
    } else {
      assert.notEqual(tone, "verified", `${state} must not be green`);
      assert.notEqual(admSeverityForHealth(state), "healthy", `${state} must not read healthy`);
    }
  }
  assert.equal(badgeToneForHealth("failed"), "risk");
  assert.equal(badgeToneForHealth("not_measured"), "neutral");
  // One shared scale underneath: the badge tone is a function of healthTone.
  assert.equal(healthTone("stale"), healthTone("degraded"));
});

test("an unknown status word can never be coloured as healthy", () => {
  for (const word of ["operational", "Pro", "limit reached", "", "OK-ish"]) {
    assert.equal(badgeToneForHealth(toHealthSemantic(word)), "neutral", word);
  }
});

test("the health surfaces take their tone from the shared mapping, not a local table", () => {
  const surfaces = [
    "app/(app)/admin/platform-health/page.tsx",
    "app/(app)/admin/platform/queues/page.tsx",
    "app/(app)/admin/platform/observability/page.tsx",
    "app/(app)/admin/alerts/page.tsx",
    "app/(app)/admin/platform/readiness/page.tsx",
    "components/admin/MonitoringReadiness.tsx",
  ];
  for (const rel of surfaces) {
    const src = read(rel);
    assert.match(src, /badgeToneForHealth\(/, `${rel} must colour health through badgeToneForHealth`);
  }
  // The two word → colour tables that used to live on these pages are gone.
  const health = read("app/(app)/admin/platform-health/page.tsx");
  assert.doesNotMatch(health, /case "healthy":\s*return \{ tone: "verified"/);
  const queues = read("app/(app)/admin/platform/queues/page.tsx");
  assert.doesNotMatch(queues, /function healthBadge\(/);
  assert.doesNotMatch(queues, /if \(h === "healthy"\)\s*return "verified"/);
});

test("System health groups rows by their shared state, and a failed read needs attention", () => {
  const src = read("app/(app)/admin/platform-health/page.tsx");
  assert.match(src, /switch \(rowSemantic\(row\)\)/);
  const attention = /case "failed":[\s\S]*?case "unavailable":\s*return "attention";/.exec(src);
  assert.ok(attention, "unavailable must be grouped under attention");
});

test("a CANCELED subscription has the same tone on Billing and on Overview", () => {
  const toneOf = (rel: string, table: string, key: string): string => {
    const src = read(rel);
    const block = new RegExp(`const ${table}: Record<string, BadgeTone> = \\{([\\s\\S]*?)\\};`).exec(src);
    assert.ok(block, `${table} not found in ${rel}`);
    const entry = new RegExp(`\\b${key}:\\s*"([a-z]+)"`).exec(block![1]!);
    assert.ok(entry, `${key} not found in ${table}`);
    return entry![1]!;
  };
  const billing = toneOf("app/(app)/admin/billing/page.tsx", "STATUS_TONE", "CANCELED");
  const overview = toneOf("app/(app)/admin/page.tsx", "SUBSCRIPTION_STATUS_TONE", "CANCELED");
  assert.equal(billing, overview);
  // Ended is not failed.
  assert.equal(billing, "neutral");
  assert.equal(
    toneOf("app/(app)/admin/billing/page.tsx", "STATUS_TONE", "PAST_DUE"),
    toneOf("app/(app)/admin/page.tsx", "SUBSCRIPTION_STATUS_TONE", "PAST_DUE"),
  );
});

test("Traffic: an unknown severity is not green, and a zero count is not an alarm", () => {
  const src = read("app/(app)/admin/dashboard/page.tsx");
  const fn = /function eventSeverityTone\([\s\S]*?\n\}/.exec(src);
  assert.ok(fn, "eventSeverityTone not found");
  assert.doesNotMatch(fn![0], /return "verified"/, "no severity word is 'verified'");
  assert.match(fn![0], /return "neutral";\s*\}$/);
  // The stat rows earn their tone from the value.
  assert.match(src, /<Badge tone=\{value > 0 \? tone : "neutral"\}>/);
  // A plan or an evidence type is a category, not a verified state.
  assert.doesNotMatch(src, /label: "Pro", value: b\.pro, tone: "verified"/);
  assert.doesNotMatch(src, /label: "Photos", value: e\.photos, tone: "verified"/);
});
