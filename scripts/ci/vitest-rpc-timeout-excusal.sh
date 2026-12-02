#!/usr/bin/env bash
# AUD-50 (2026-10-20) — may a non-zero vitest exit be excused as the known
# birpc `onTaskUpdate` RPC timeout?
# Usage: vitest-rpc-timeout-excusal.sh <log> [json-report]
# Exit 0 = EXCUSED (every test passed and every unhandled error is that
# timeout), exit 1 = NOT excused. Prints the decision and its counts.
#
# The rule it replaces compared LINE counts: it excused when the signature
# appeared on at least as many lines as vitest caught errors. One timeout
# whose text appeared twice (message + a retry note) beside a real TypeError
# was excused. Now each unhandled error is one BLOCK (its header), and the
# excusal holds only when the number of blocks equals what vitest caught AND
# every block's first line is the signature.
#
# 2026-12-02 — STRUCTURED RESULT. With the second argument (vitest's JSON
# report: --reporter=json --outputFile.json=<file>), "every test passed" is read
# from the report's counts, never from summary text: numTotalTests > 0,
# numFailedTests = 0, numFailedTestSuites = 0 and every test file "passed",
# "skipped" or "pending". A missing, unreadable or malformed report is NOT
# excused. Unhandled errors are not in the JSON report, so the block rule below
# still reads them from the log. Without the second argument the old text rule
# applies (kept for local use).
set -u
LOG="${1:?usage: vitest-rpc-timeout-excusal.sh <log> [json-report]}"
JSON="${2:-}"
clean=$(sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g' "$LOG")
if [ -n "$JSON" ]; then
  source="json"
  structured=$(node -e '
    const fs = require("fs");
    let r;
    try { r = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { console.log("unreadable"); process.exit(0); }
    const n = (k) => (r && Number.isInteger(r[k]) ? r[k] : null);
    const total = n("numTotalTests"), failed = n("numFailedTests"), failedFiles = n("numFailedTestSuites");
    if (total === null || failed === null || failedFiles === null) { console.log("malformed"); process.exit(0); }
    const files = Array.isArray(r.testResults) ? r.testResults : [];
    const badFiles = files.filter((f) => !["passed", "skipped", "pending"].includes(String(f && f.status))).length;
    console.log(total > 0 && failed === 0 && failedFiles === 0 && badFiles === 0
      ? "clean"
      : "failed:total=" + total + ",failed=" + failed + ",failedFiles=" + failedFiles + ",badFiles=" + badFiles);
  ' "$JSON" 2>/dev/null)
  if [ "$structured" = "clean" ]; then
    files_clean=1
    summary_failed=0
  else
    files_clean=0
    summary_failed="${structured:-none}"
  fi
else
  source="log"
  files_clean=$(printf '%s\n' "$clean" | grep -acE "Test Files.*passed" || true)
  summary_failed=$(printf '%s\n' "$clean" | grep -aE "Test Files|Tests " | grep -ac "failed" || true)
fi
caught=$(printf '%s\n' "$clean" | grep -aoE "caught [0-9]+ unhandled" | grep -oE "[0-9]+" | head -1)
caught=${caught:-0}
firsts=$(printf '%s\n' "$clean" | awk '/Unhandled (Error|Rejection) ⎯/{h=1;next} h&&NF{print;h=0}')
blocks=$(printf '%s\n' "$firsts" | grep -ac . || true)
known=$(printf '%s\n' "$firsts" | grep -ac 'Timeout calling "onTaskUpdate"' || true)
if [ "$files_clean" -ge 1 ] && [ "$summary_failed" = "0" ] \
   && [ "$caught" -ge 1 ] && [ "$blocks" = "$caught" ] && [ "$known" = "$blocks" ]; then
  echo "EXCUSED source=$source caught=$caught blocks=$blocks known=$known"
  exit 0
fi
echo "NOT_EXCUSED source=$source files_clean=$files_clean summary_failed=$summary_failed caught=$caught blocks=$blocks known=$known"
exit 1
