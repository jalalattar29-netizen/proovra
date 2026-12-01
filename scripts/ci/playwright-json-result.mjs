#!/usr/bin/env node
// Reads a Playwright JSON report FILE and decides whether a run passed enough tests.
//
// Usage: node scripts/ci/playwright-json-result.mjs <report.json> <minimum-passed> [annotation-title]
//
// Why a file and not the log: the updated-report journey used to count the last
// "<n> passed" anywhere in its console log. The JSON reporter was writing to the same
// stdout, and its metadata embeds the commit message (push) and the PR diff
// (pull_request). Any "<n> passed" text in either was read as the result. On
// 2026-11-29/30 that failed two runs in which every test had passed (65 of 65): the
// count came from a register line and then from a commit message.
//
// This reads only `stats` (expected / unexpected / flaky / skipped), which Playwright
// computes from the test results, and the top-level `errors` array. It never looks at
// metadata.
//
// Prints `passed=<n> failed=<n> flaky=<n> skipped=<n>` on stdout and exits:
//   0  when unexpected == 0, the report carries no error outside a test, and
//      expected >= minimum. A flaky test (passed only on retry) is reported but not
//      counted, exactly as the line reporter's "passed" excludes it.
//   1  otherwise, including a missing, unreadable or malformed report.
// Every refusal ALSO prints a GitHub `::error` annotation with its reason on stdout:
// anonymous viewers can read annotations but not step logs, so a refusal must never
// be silent (a missing report used to leave the job red with no visible reason).
import { readFileSync } from "node:fs";

const [file, minArg, titleArg] = process.argv.slice(2);
const title = titleArg || "Playwright JSON result refused";
const minimum = Number(minArg);

// GitHub workflow-command escaping (actions/toolkit command.ts).
const escapeData = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

const refuse = (why, counts = "passed=0") => {
  console.log(counts);
  console.log(`::error title=${escapeProperty(title)}::${escapeData(why)}`);
  console.error(`playwright-json-result: ${why}`);
  process.exit(1);
};
if (!file || !Number.isInteger(minimum) || minimum < 1) {
  refuse("usage: <report.json> <minimum-passed (integer >= 1)> [annotation-title]");
}

let report;
try {
  report = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  const code = e && typeof e === "object" && "code" in e ? e.code : null;
  refuse(
    code === "ENOENT"
      ? `no JSON report at ${file}: Playwright wrote none (it did not start, crashed, or the reporter was not configured)`
      : `cannot read the JSON report ${file}: ${e instanceof Error ? e.message : String(e)}`,
  );
}
const isObj = report !== null && typeof report === "object" && !Array.isArray(report);
const s = isObj && report.stats && typeof report.stats === "object" ? report.stats : null;
const n = (k) => (s && Number.isInteger(s[k]) && s[k] >= 0 ? s[k] : null);
const expected = n("expected"), unexpected = n("unexpected"), flaky = n("flaky"), skipped = n("skipped");
if (expected === null || unexpected === null || flaky === null || skipped === null) {
  refuse("the report has no valid stats.{expected,unexpected,flaky,skipped}");
}
const passed = expected;
const counts = `passed=${passed} failed=${unexpected} flaky=${flaky} skipped=${skipped}`;

// Errors outside any test (globalSetup/teardown, config, a crashed worker) are in the
// top-level `errors` array, not in stats. A run with such an error is not a pass, even
// when its stats look clean.
const globalErrors = isObj && Array.isArray(report.errors) ? report.errors : [];
if (isObj && report.errors !== undefined && !Array.isArray(report.errors)) {
  refuse("the report's top-level `errors` is not an array", counts);
}
if (globalErrors.length > 0) {
  const first = globalErrors[0];
  const msg = first && typeof first === "object" && typeof first.message === "string" ? first.message : JSON.stringify(first);
  refuse(`the report carries ${globalErrors.length} error(s) outside any test; first: ${String(msg).slice(0, 500)}`, counts);
}
if (unexpected !== 0) refuse(`${unexpected} test(s) failed (${counts})`, counts);
if (passed < minimum) refuse(`${passed} passed, fewer than the required ${minimum} (${counts})`, counts);
console.log(counts);
process.exit(0);
