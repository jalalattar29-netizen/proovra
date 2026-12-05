/**
 * OA-41 — Home › Workspace health (src/product/home-operations.ts).
 *
 * Two causes, both in `buildWorkspaceHealth`:
 *
 *   1. The command centre answers section by section
 *      (apps/web/components/command-center/types.ts: `pipelineDetail:
 *      { status, data: PipelineDetail | null }`). The request can succeed while
 *      the pipeline section is unavailable. Native keyed "was it read?" on the
 *      REQUEST, so an unread pipeline rendered "Need a report 0" in green and
 *      the card could say Healthy.
 *
 *   2. "Records with delivery issues" left out failed and blocked packages,
 *      which the web counts (home-view-model.ts buildWorkspaceHealth:
 *      signedWithoutReport + reportedWithoutPackage + reportsFailed +
 *      packagesFailed, where packagesFailed = packages.failed + packages.blocked).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import ts from "typescript";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(resolve(HERE, "../src/product/home-operations.ts"), "utf8");
const js = ts.transpileModule(SRC.replace(/^import type .*$/m, ""), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const H = await import(`data:text/javascript,${encodeURIComponent(js)}`);

const CLEAN_TRUST = { needingAttention: 0, signedWithoutReport: 0, reportedWithoutPackage: 0 };
const base = (over = {}) =>
  H.buildWorkspaceHealth({
    commandCenter: {
      sections: {
        pipelineDetail: {
          status: "ok",
          data: { evidence: { reported: 4, signed: 4 }, reports: { missingFromSigned: 0, ready: 4, failed: 0 }, packages: { ready: 4, failed: 0, blocked: 0 } },
        },
      },
    },
    trustSummary: CLEAN_TRUST,
    reports: { items: [] },
    inbox: { items: [] },
    activeCases: 1,
    storageLabel: "1 GB of 100 GB",
    storagePercent: 1,
    ...over,
  });
const row = (rows, key) => rows.find((r) => r.key === key);

/** The command centre answered, but its pipeline section did not. */
const PIPELINE_UNAVAILABLE = { sections: { pipelineDetail: { status: "unavailable", data: null } } };

test("an unavailable pipeline section is unknown, not a green 0", () => {
  const rows = base({ commandCenter: PIPELINE_UNAVAILABLE });
  for (const key of ["complete", "need_report"]) {
    const r = row(rows, key);
    assert.equal(r.value, "—", `${key} stated a number for a pipeline nobody read`);
    assert.equal(r.tone, "neutral", `${key} carried a verdict tone for a pipeline nobody read`);
    assert.equal(r.known, false);
  }
  // The claim "Healthy" covers every row, so it is not made.
  assert.equal(H.workspaceHealthOverall(rows), "unknown");
});

test("a command centre with no pipeline section at all reads the same way", () => {
  const rows = base({ commandCenter: { sections: {} } });
  assert.equal(row(rows, "need_report").value, "—");
  assert.equal(row(rows, "need_report").known, false);
});

test("a pipeline that WAS read keeps its real zeroes: 0 needing a report is ok", () => {
  const rows = base();
  assert.equal(row(rows, "need_report").value, "0");
  assert.equal(row(rows, "need_report").tone, "ok");
  assert.equal(row(rows, "complete").value, "4");
  assert.equal(H.workspaceHealthOverall(rows), "healthy");
});

test("delivery issues count failed and blocked packages, as the web does", () => {
  const rows = base({
    commandCenter: {
      sections: {
        pipelineDetail: {
          status: "ok",
          data: { evidence: { reported: 4, signed: 4 }, reports: { missingFromSigned: 0, ready: 4, failed: 1 }, packages: { ready: 1, failed: 2, blocked: 1 } },
        },
      },
    },
    trustSummary: { needingAttention: 0, signedWithoutReport: 1, reportedWithoutPackage: 1 },
  });
  // 1 signed-without-report + 1 reported-without-package + 1 failed report + 2 failed packages + 1 blocked package.
  assert.equal(row(rows, "operational").value, "6");
  assert.equal(row(rows, "operational").tone, "danger");
});

test("failed packages alone are a delivery issue", () => {
  const rows = base({
    commandCenter: {
      sections: { pipelineDetail: { status: "ok", data: { evidence: { reported: 4, signed: 4 }, reports: { ready: 4, failed: 0 }, packages: { failed: 3 } } } },
    },
  });
  assert.equal(row(rows, "operational").value, "3");
  assert.equal(row(rows, "operational").tone, "danger");
  assert.equal(H.workspaceHealthOverall(rows), "action_required");
});

test("with the pipeline unread, a clean delivery count is unknown — the packages were never looked at", () => {
  const rows = base({ commandCenter: PIPELINE_UNAVAILABLE });
  const r = row(rows, "operational");
  assert.equal(r.value, "—");
  assert.equal(r.known, false);
  assert.notEqual(r.tone, "ok");
});

test("with the pipeline unread, a delivery problem already found is still reported", () => {
  const rows = base({
    commandCenter: PIPELINE_UNAVAILABLE,
    trustSummary: { needingAttention: 0, signedWithoutReport: 2, reportedWithoutPackage: 0 },
  });
  const r = row(rows, "operational");
  assert.equal(r.value, "2");
  assert.equal(r.tone, "danger");
  assert.equal(H.workspaceHealthOverall(rows), "action_required");
});
