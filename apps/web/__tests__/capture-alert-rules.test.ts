/**
 * UC-LCH-002 — capture monitoring lint.
 *
 *   * every EVIDENCE_ACQUISITION_MODE has a failure-rate rule;
 *   * the three contract-break denial codes each have a rule;
 *   * every rule's counter exists in the bounded registry (COUNTER_NAMES) —
 *     an alert on a counter nothing bumps is a silent alert;
 *   * every rule links a runbook anchor that exists;
 *   * counters have no series until first increment, so NoData must be OK.
 *
 * Lives in the web suite because it is the suite that already imports
 * @proovra/shared; the counter registry is read as text so this test needs no
 * dependency on @proovra/shared-runtime.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { EVIDENCE_ACQUISITION_MODES } from "@proovra/shared";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

const RULES = read("infra/grafana/alerts/proovra-capture-alerts.yaml");
const RUNBOOK = read("docs/operations/capture-runbook.md");
const METRICS = read("packages/shared-runtime/src/ops/metrics.service.ts");

type Rule = { uid: string; block: string };
function rules(): Rule[] {
  const parts = RULES.split(/\n(?= {6}- uid: )/).slice(1);
  return parts.map((block) => ({ uid: /- uid: (\S+)/.exec(block)![1], block }));
}

function counterNames(): Set<string> {
  const start = METRICS.indexOf("export const COUNTER_NAMES = [");
  const end = METRICS.indexOf("] as const;", start);
  assert.ok(start > -1 && end > start, "COUNTER_NAMES catalog not found");
  return new Set([...METRICS.slice(start, end).matchAll(/^\s*"([a-z0-9_]+)",/gm)].map((m) => m[1]));
}

test("the rules file parses into a non-trivial rule list", () => {
  assert.ok(rules().length >= EVIDENCE_ACQUISITION_MODES.length + 3);
});

test("every acquisition mode has exactly one failure-rate rule", () => {
  const all = rules();
  for (const mode of EVIDENCE_ACQUISITION_MODES) {
    const counter = "capture_failed_" + mode.toLowerCase() + "_total";
    const matches = all.filter(({ block }) =>
      new RegExp("\\b" + counter + "\\b").test(block),
    );
    assert.equal(matches.length, 1, mode + ": exactly one failure-rate rule");
    assert.match(matches[0].block, /rate\(/, mode + ": a failure RATE rule");
  }
});

test("capture and operations rule UIDs are valid and globally unique", () => {
  const seen = new Set<string>();
  for (const file of [
    "infra/grafana/alerts/proovra-capture-alerts.yaml",
    "infra/grafana/alerts/proovra-operations-alerts.yaml",
  ]) {
    const uids = [...read(file).matchAll(/^ {6}- uid: (\S+)/gm)]
      .map((match) => match[1]);
    assert.ok(uids.length > 0, file + ": rules must be present");
    for (const uid of uids) {
      assert.match(uid, /^[A-Za-z0-9_-]{1,40}$/, uid + ": invalid Grafana UID");
      assert.ok(!seen.has(uid), uid + ": duplicate rule UID");
      seen.add(uid);
    }
  }
});

test("the contract-break denial codes each have a rule", () => {
  const uids = rules().map((r) => r.uid);
  for (const uid of [
    "pv-capture-continuous-manifest-invalid",
    "proovra-capture-screen-manifest-invalid",
    "proovra-capture-extension-oauth-failed",
  ]) {
    assert.ok(uids.includes(uid), "missing " + uid);
  }
});

test("every rule links an existing runbook anchor and treats NoData as OK", () => {
  for (const { uid, block } of rules()) {
    const anchor = /runbook_url: docs\/operations\/capture-runbook\.md#(\S+)/.exec(block)?.[1];
    assert.ok(anchor, `${uid}: runbook_url missing`);
    assert.ok(RUNBOOK.includes(`## ${anchor}\n`), `${uid}: runbook anchor ## ${anchor} missing`);
    assert.match(block, /noDataState: OK/, `${uid}: counters start empty; NoData must not page`);
  }
});

test("every counter a capture rule reads exists in the bounded registry", () => {
  const registry = counterNames();
  const missing = new Set<string>();
  for (const { block } of rules()) {
    for (const tok of block.match(/[a-z][a-z0-9_]+_total\b/g) ?? []) {
      if (!registry.has(tok)) missing.add(tok);
    }
  }
  assert.deepEqual(
    [...missing],
    [],
    `capture alert counters not in COUNTER_NAMES (nothing bumps them, so the alert is silent): ${[...missing].join(", ")}`,
  );
});
