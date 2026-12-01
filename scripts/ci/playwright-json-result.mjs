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
//
// 2026-12-02 (R697-05) — `--required=<inventory.json>` (any position) also names the
// tests that MUST pass: { "tests": [id…], "allowedSkips": [id…] }, id =
// "<path under e2e> › <describe…> › <title>" with forward slashes. A listed test
// that is missing from the report, skipped (and not in allowedSkips) or failed
// refuses the run, whatever the count; a flaky one (passed on retry) satisfies
// it. A test that ran but is not listed is named in a ::warning, so the inventory
// is kept current. The minimum stays as a second, independent floor.
import { readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const requiredArg = argv.find((a) => a.startsWith("--required="));
const [file, minArg, titleArg] = argv.filter((a) => !a.startsWith("--required="));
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

if (requiredArg) {
  const invPath = requiredArg.slice("--required=".length);
  let inv;
  try {
    inv = JSON.parse(readFileSync(invPath, "utf8"));
  } catch (e) {
    refuse(`cannot read the required-test inventory ${invPath}: ${e instanceof Error ? e.message : String(e)}`, counts);
  }
  const required = Array.isArray(inv?.tests) ? inv.tests.filter((t) => typeof t === "string") : null;
  const allowedSkips = new Set(Array.isArray(inv?.allowedSkips) ? inv.allowedSkips : []);
  if (!required || required.length === 0) refuse(`the required-test inventory ${invPath} lists no tests`, counts);
  // Every test in the report, by id, with its final status.
  const seen = new Map();
  const walk = (suite, path) => {
    if (!suite || typeof suite !== "object") return;
    const p = typeof suite.title === "string" && suite.title ? [...path, suite.title] : path;
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      const id = [...p, spec.title].join(" › ").split("\\").join("/");
      for (const t of Array.isArray(spec.tests) ? spec.tests : []) {
        const prev = seen.get(id);
        // The worst status wins if a title somehow appears twice.
        const rank = { expected: 0, flaky: 1, skipped: 2, unexpected: 3 };
        if (!prev || (rank[t.status] ?? 3) > (rank[prev] ?? 3)) seen.set(id, t.status);
      }
    }
    for (const child of Array.isArray(suite.suites) ? suite.suites : []) walk(child, p);
  };
  for (const s of Array.isArray(report.suites) ? report.suites : []) walk(s, []);
  const missing = [], skippedReq = [], failedReq = [];
  for (const id of required) {
    const st = seen.get(id);
    if (st === undefined) missing.push(id);
    else if (st === "skipped" && !allowedSkips.has(id)) skippedReq.push(id);
    else if (st === "unexpected") failedReq.push(id);
  }
  const unlisted = [...seen.keys()].filter((id) => !required.includes(id));
  if (unlisted.length > 0) {
    console.log(
      `::warning title=${escapeProperty("tests not in the required-test inventory")}::${escapeData(`${unlisted.length} test(s) ran but are not listed in ${invPath}: ${unlisted.slice(0, 10).join(" | ")}`)}`,
    );
  }
  const problems = [
    missing.length ? `${missing.length} required test(s) missing from the report: ${missing.slice(0, 5).join(" | ")}` : "",
    skippedReq.length ? `${skippedReq.length} required test(s) skipped: ${skippedReq.slice(0, 5).join(" | ")}` : "",
    failedReq.length ? `${failedReq.length} required test(s) failed: ${failedReq.slice(0, 5).join(" | ")}` : "",
  ].filter(Boolean);
  if (problems.length > 0) refuse(`${problems.join("; ")} (${counts})`, counts);
}
console.log(counts);
process.exit(0);
