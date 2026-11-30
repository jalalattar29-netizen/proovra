/**
 * The updated-report journey's pass count (2026-11-30).
 *
 * The guard used to take the last "<n> passed" anywhere in the console log. The JSON
 * reporter wrote to the same stdout, and its metadata embeds the commit message (push)
 * and the PR diff (pull_request). Two runs in which all 65 tests passed were read as
 * "passed=5": once from a register line in the PR diff, once from a commit message.
 * The guard now reads `stats` from the JSON report written to its own file.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../../scripts/ci/playwright-json-result.mjs", import.meta.url));
const WORKFLOW = fileURLToPath(new URL("../../../.github/workflows/updated-report-journey.yml", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "pw-json-result-"));

const write = (content: string) => {
  const f = join(dir, `${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(f, content);
  return f;
};
const decide = (file: string, min = "55") => {
  const r = spawnSync(process.execPath, [SCRIPT, file, min], { encoding: "utf8" });
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
// The metadata shapes that broke the old count: the commit body (push) and the PR diff.
const metadata = {
  gitCommit: { subject: "docs(review): keep the register line", body: 'the reworded line put "5 passed" in that diff' },
  gitDiff: "-  19 passed\n+- After: 5 passed.",
};
const report = (stats: Record<string, unknown>) => JSON.stringify({ config: { metadata }, suites: [], stats });

describe("updated-report journey pass count", () => {
  it("reads the real result although the metadata says '5 passed' (the two false failures)", () => {
    const d = decide(write(report({ expected: 65, unexpected: 0, flaky: 0, skipped: 0 })));
    expect(d.status).toBe(0);
    expect(d.out).toBe("passed=65 failed=0 flaky=0 skipped=0");
    // The rule it replaced, for the record: the last "<n> passed" in this text is 5.
    const text = `  65 passed (14.0m)\n${JSON.stringify({ config: { metadata } }, null, 2)}`;
    const last = [...text.matchAll(/(\d+) passed/g)].at(-1)?.[1];
    expect(last).toBe("5");
  });

  it("fails when any test failed, even with enough passes", () => {
    const d = decide(write(report({ expected: 64, unexpected: 1, flaky: 0, skipped: 0 })));
    expect(d.status).toBe(1);
    expect(d.err).toMatch(/1 test\(s\) failed/);
  });

  it("fails when fewer than the minimum ran, and a metadata '65 passed' cannot lift it", () => {
    const lifted = JSON.stringify({ config: { metadata: { gitDiff: "+  65 passed" } }, stats: { expected: 12, unexpected: 0, flaky: 0, skipped: 53 } });
    const d = decide(write(lifted));
    expect(d.status).toBe(1);
    expect(d.out).toBe("passed=12 failed=0 flaky=0 skipped=53");
  });

  it("does not count a flaky test toward the minimum (as the line reporter's 'passed' did not)", () => {
    expect(decide(write(report({ expected: 54, unexpected: 0, flaky: 1, skipped: 0 }))).status).toBe(1);
    expect(decide(write(report({ expected: 55, unexpected: 0, flaky: 1, skipped: 0 }))).status).toBe(0);
  });

  it("refuses a missing, unreadable or stat-less report, and a bad minimum", () => {
    expect(decide(join(dir, "absent.json")).status).toBe(1);
    expect(decide(write("{ not json")).status).toBe(1);
    expect(decide(write(JSON.stringify({ suites: [] }))).status).toBe(1);
    expect(decide(write(report({ expected: "65", unexpected: 0, flaky: 0, skipped: 0 }))).status).toBe(1);
    expect(decide(write(report({ expected: 65, unexpected: 0, flaky: 0, skipped: 0 })), "0").status).toBe(1);
    expect(decide(write(report({ expected: 65, unexpected: 0, flaky: 0, skipped: 0 })), "abc").status).toBe(1);
  });

  it("the workflow writes the JSON report to a file and counts from it, never from the log", () => {
    const yml = readFileSync(WORKFLOW, "utf8");
    expect(yml).toMatch(/PLAYWRIGHT_JSON_OUTPUT_NAME=\/tmp\/journey-results\.json/);
    expect(yml).toMatch(/node scripts\/ci\/playwright-json-result\.mjs \/tmp\/journey-results\.json 55/);
    expect(yml).not.toMatch(/grep -Eo '\[0-9\]\+ passed'/);
  });
});
