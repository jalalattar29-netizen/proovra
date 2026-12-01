/**
 * The updated-report journey's pass count (2026-11-30, hardened 2026-12-01).
 *
 * The guard used to take the last "<n> passed" anywhere in the console log. The JSON
 * reporter wrote to the same stdout, and its metadata embeds the commit message (push)
 * and the PR diff (pull_request). Two runs in which all 65 tests passed were read as
 * "passed=5": once from a register line in the PR diff, once from a commit message.
 * The guard now reads `stats` and the top-level `errors` from the JSON report written to
 * its own file, and every refusal prints a GitHub ::error annotation with its reason.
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
const decide = (file: string, min = "55", title?: string) => {
  const args = [SCRIPT, file, min, ...(title === undefined ? [] : [title])];
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  const out = r.stdout.trim();
  const lines = out.split(/\r?\n/);
  return {
    status: r.status,
    out,
    err: r.stderr.trim(),
    counts: lines[0],
    annotations: lines.filter((l) => l.startsWith("::error ")),
  };
};
// The metadata shapes that broke the old count: the commit body (push) and the PR diff.
const metadata = {
  gitCommit: { subject: "docs(review): keep the register line", body: 'the reworded line put "5 passed" in that diff' },
  gitDiff: "-  19 passed\n+- After: 5 passed.",
};
const report = (stats: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ config: { metadata }, suites: [], stats, ...extra });
const clean = { expected: 65, unexpected: 0, flaky: 0, skipped: 0 };

/** Every refusal: exit 1, `passed=` first on stdout, exactly one ::error annotation with the reason. */
const expectRefused = (d: ReturnType<typeof decide>, reason: RegExp) => {
  expect(d.status).toBe(1);
  expect(d.counts).toMatch(/^passed=\d+/);
  expect(d.annotations).toHaveLength(1);
  expect(d.annotations[0]).toMatch(/^::error title=[^:]+::/);
  expect(d.annotations[0]).toMatch(reason);
  expect(d.err).toMatch(reason);
};

describe("updated-report journey pass count", () => {
  it("reads the real result although the commit message says '5 passed' (push false failure)", () => {
    const commitOnly = JSON.stringify({
      config: { metadata: { gitCommit: { subject: "fix: x", body: "Result: 5 passed (14.0m)\n  3 passed" } } },
      stats: clean,
    });
    const d = decide(write(commitOnly));
    expect(d.status).toBe(0);
    expect(d.out).toBe("passed=65 failed=0 flaky=0 skipped=0");
    expect(d.annotations).toHaveLength(0);
  });

  it("reads the real result although the PR diff says '5 passed' (pull_request false failure)", () => {
    const d = decide(write(report(clean)));
    expect(d.status).toBe(0);
    expect(d.out).toBe("passed=65 failed=0 flaky=0 skipped=0");
    // The rule it replaced, for the record: the last "<n> passed" in this text is 5.
    const text = `  65 passed (14.0m)\n${JSON.stringify({ config: { metadata } }, null, 2)}`;
    const last = [...text.matchAll(/(\d+) passed/g)].at(-1)?.[1];
    expect(last).toBe("5");
  });

  it("a diff that says '65 passed' cannot lift a run below the minimum", () => {
    const lifted = JSON.stringify({ config: { metadata: { gitDiff: "+  65 passed" } }, stats: { expected: 12, unexpected: 0, flaky: 0, skipped: 53 } });
    const d = decide(write(lifted));
    expectRefused(d, /12 passed, fewer than the required 55/);
    expect(d.counts).toBe("passed=12 failed=0 flaky=0 skipped=53");
  });

  it("fails when any test failed, even with enough passes", () => {
    const d = decide(write(report({ expected: 64, unexpected: 1, flaky: 0, skipped: 0 })));
    expectRefused(d, /1 test\(s\) failed/);
    expect(d.counts).toBe("passed=64 failed=1 flaky=0 skipped=0");
  });

  it("does not count a flaky test toward the minimum (as the line reporter's 'passed' did not)", () => {
    expectRefused(decide(write(report({ expected: 54, unexpected: 0, flaky: 1, skipped: 0 }))), /54 passed, fewer than the required 55/);
    expectRefused(decide(write(report({ expected: 0, unexpected: 0, flaky: 65, skipped: 0 }))), /0 passed, fewer than/);
    const ok = decide(write(report({ expected: 55, unexpected: 0, flaky: 1, skipped: 0 })));
    expect(ok.status).toBe(0);
    expect(ok.out).toBe("passed=55 failed=0 flaky=1 skipped=0");
  });

  it("boundary: exactly the minimum passes, one below fails", () => {
    expect(decide(write(report({ expected: 55, unexpected: 0, flaky: 0, skipped: 0 }))).status).toBe(0);
    expectRefused(decide(write(report({ expected: 54, unexpected: 0, flaky: 0, skipped: 0 }))), /54 passed/);
  });

  it("refuses a missing report with a readable annotation", () => {
    expectRefused(decide(join(dir, "absent.json"), "55", "journey refused (playwright exit 1)"), /no JSON report at .*absent\.json/);
    const d = decide(join(dir, "absent.json"), "55", "journey refused (playwright exit 1)");
    expect(d.counts).toBe("passed=0");
    expect(d.annotations[0].startsWith("::error title=journey refused (playwright exit 1)::")).toBe(true);
  });

  it("refuses malformed JSON", () => {
    expectRefused(decide(write("{ not json")), /cannot read the JSON report/);
    expectRefused(decide(write("")), /cannot read the JSON report/);
    expectRefused(decide(write("[]")), /no valid stats/);
    expectRefused(decide(write("null")), /no valid stats/);
  });

  it("refuses missing or invalid stats", () => {
    expectRefused(decide(write(JSON.stringify({ suites: [] }))), /no valid stats/);
    expectRefused(decide(write(report({ expected: 65, unexpected: 0, flaky: 0 }))), /no valid stats/);
    expectRefused(decide(write(report({ expected: "65", unexpected: 0, flaky: 0, skipped: 0 }))), /no valid stats/);
    expectRefused(decide(write(report({ expected: -1, unexpected: 0, flaky: 0, skipped: 0 }))), /no valid stats/);
    expectRefused(decide(write(report({ expected: 65.5, unexpected: 0, flaky: 0, skipped: 0 }))), /no valid stats/);
  });

  it("refuses zero tests", () => {
    const d = decide(write(report({ expected: 0, unexpected: 0, flaky: 0, skipped: 0 })));
    expectRefused(d, /0 passed, fewer than the required 55/);
    expectRefused(decide(write(report({ expected: 0, unexpected: 0, flaky: 0, skipped: 65 }))), /0 passed/);
  });

  it("refuses a report with errors outside any test, even with clean stats", () => {
    const d = decide(write(report(clean, { errors: [{ message: "Error: globalSetup failed\n  at setup.ts:3" }] })));
    expectRefused(d, /1 error\(s\) outside any test; first: Error: globalSetup failed/);
    expect(d.counts).toBe("passed=65 failed=0 flaky=0 skipped=0");
    // Multi-line reasons are escaped so the annotation stays one workflow command.
    expect(d.annotations[0]).toContain("%0A");
    expectRefused(decide(write(report(clean, { errors: "boom" }))), /`errors` is not an array/);
    // An empty errors array is the normal shape of a clean run.
    expect(decide(write(report(clean, { errors: [] }))).status).toBe(0);
  });

  it("refuses a bad minimum", () => {
    expectRefused(decide(write(report(clean)), "0"), /usage/);
    expectRefused(decide(write(report(clean)), "abc"), /usage/);
    expectRefused(decide(write(report(clean)), "55.5"), /usage/);
  });

  it("escapes the annotation title so a ':' or ',' cannot end it early", () => {
    const d = decide(join(dir, "absent.json"), "55", "a: b, c");
    expect(d.annotations[0].startsWith("::error title=a%3A b%2C c::")).toBe(true);
  });

  it("the workflow writes a fresh JSON report to its own file, counts from it, and never goes silent", () => {
    const yml = readFileSync(WORKFLOW, "utf8");
    const step = yml.slice(yml.indexOf("- name: Run the journey and the failure matrix"), yml.indexOf("- name: Stack logs on failure"));
    // G3: a stale report is removed before the run that should write it.
    const rm = step.indexOf("rm -f /tmp/journey-results.json");
    expect(rm).toBeGreaterThan(-1);
    expect(rm).toBeLessThan(step.indexOf("pnpm exec playwright test"));
    // The env var sits on the same command as the json reporter (it can never fall back to stdout).
    expect(step).toMatch(/PLAYWRIGHT_JSON_OUTPUT_NAME=\/tmp\/journey-results\.json \\\n\s+pnpm exec playwright test [^\n]*--reporter=line,json/);
    expect(step).toMatch(/node scripts\/ci\/playwright-json-result\.mjs \/tmp\/journey-results\.json 55 "/);
    // Playwright's own exit code still gates.
    expect(step).toMatch(/if \[ "\$status" -ne 0 \] \|\| \[ "\$counted" -ne 0 \]; then/);
    // G2: the failure annotation is never skipped on empty input.
    expect(step).not.toMatch(/xargs -0 -I\{\}/);
    expect(step).toMatch(/if \[ -z "\$details" \]; then/);
    expect(yml).not.toMatch(/grep -Eo '\[0-9\]\+ passed'/);
  });
});
