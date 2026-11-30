#!/usr/bin/env node
// Reads a Playwright JSON report FILE and decides whether a run passed enough tests.
//
// Usage: node scripts/ci/playwright-json-result.mjs <report.json> <minimum-passed>
//
// Why a file and not the log: the updated-report journey used to count the last
// "<n> passed" anywhere in its console log. The JSON reporter was writing to the same
// stdout, and its metadata embeds the commit message (push) and the PR diff
// (pull_request). Any "<n> passed" text in either was read as the result. On
// 2026-11-29/30 that failed two runs in which every test had passed (65 of 65): the
// count came from a register line and then from a commit message.
//
// This reads only `stats` (expected / unexpected / flaky / skipped), which Playwright
// computes from the test results, and never looks at metadata.
//
// Prints `passed=<n> failed=<n> flaky=<n> skipped=<n>` and exits:
//   0  when unexpected == 0 and expected >= minimum. A flaky test (passed only on retry)
//      is reported but not counted, exactly as the line reporter's "passed" excludes it.
//   1  otherwise, including an unreadable or malformed report.
import { readFileSync } from "node:fs";

const [file, minArg] = process.argv.slice(2);
const minimum = Number(minArg);
const refuse = (why) => {
  console.log("passed=0");
  console.error(`playwright-json-result: ${why}`);
  process.exit(1);
};
if (!file || !Number.isInteger(minimum) || minimum < 1) refuse("usage: <report.json> <minimum-passed (integer >= 1)>");

let report;
try {
  report = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  refuse(`cannot read the JSON report ${file}: ${e instanceof Error ? e.message : String(e)}`);
}
const s = report && typeof report === "object" ? report.stats : null;
const n = (k) => (s && Number.isInteger(s[k]) && s[k] >= 0 ? s[k] : null);
const expected = n("expected"), unexpected = n("unexpected"), flaky = n("flaky"), skipped = n("skipped");
if (expected === null || unexpected === null || flaky === null || skipped === null) {
  refuse("the report has no valid stats.{expected,unexpected,flaky,skipped}");
}
const passed = expected;
console.log(`passed=${passed} failed=${unexpected} flaky=${flaky} skipped=${skipped}`);
if (unexpected !== 0) {
  console.error(`playwright-json-result: ${unexpected} test(s) failed`);
  process.exit(1);
}
if (passed < minimum) {
  console.error(`playwright-json-result: ${passed} passed, fewer than the required ${minimum}`);
  process.exit(1);
}
process.exit(0);
