import {caseDisplaySource} from "./case-display-source";
/**
 * Evidence Detail — Artifacts tab redesign.
 *
 * Artifacts is the tab that hands material to the outside world, so the
 * failure modes that matter are offering a download that cannot succeed, and
 * reporting public activity the platform cannot actually see. Both were real
 * defects in the previous build and both are pinned here:
 *
 *   - "Download latest" used to enable on a NON-EMPTY HISTORY. A record can
 *     carry prior versions while the current artifact is pending, failed,
 *     unavailable or excluded by plan, so the control could offer a download
 *     that would fail. It now derives from `artifactStatus`.
 *
 *   - Public-verification counters were stringified unconditionally, so a
 *     workspace with no analytics read as "0 views" — indistinguishable from
 *     a record nobody had opened. They now honour `analyticsAvailable`.
 *
 * Reports and verification packages are different materials and must never be
 * merged into one list.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), "..", "..", "..");
const WEB = resolve(REPO_ROOT, "apps/web");
const read = (p: string) => caseDisplaySource(readFileSync(resolve(WEB, p), "utf8"));

/** Prose is not code: "must not survive" checks run on comment-free source. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const TAB = read("app/(app)/evidence/[id]/_tabs/EvidenceArtifactsTab.tsx");
const TAB_CODE = code(TAB);
const HISTORY = read("app/(app)/evidence/[id]/components/ArtifactHistorySection.tsx");
const HISTORY_CODE = code(HISTORY);
/*
 * RELIABILITY CLOSURE (2026-09-09) — the state->copy table MOVED to _lib.tsx.
 *
 * Not deleted, and not weakened: the page HEADER renders the two most prominent
 * download controls on the record and was deriving its own reason from the
 * legacy booleans, so a NOT_INCLUDED record read "No report has been generated
 * for this record yet" three lines above an Artifacts tab that said the right
 * thing. One table, two consumers.
 */
const LIB = read("app/(app)/evidence/[id]/_tabs/_lib.tsx");
const RAIL = read("app/(app)/evidence/[id]/_tabs/EvidenceRecordRail.tsx");
const PAGE = read("app/(app)/evidence/[id]/page.tsx");
const CSS = read("app/(app)/evidence/[id]/evidence-detail.css");

// ---------------------------------------------------------------------------
// A) Download gating is data-derived, not list-derived
// ---------------------------------------------------------------------------

test("availability comes from artifactStatus, never from history length", () => {
  assert.match(TAB, /const reportDownloadable = reportStatus\.available === true/);
  assert.match(TAB, /const packageDownloadable = packageStatus\.available === true/);
  // The old bug in one line: enabling on a non-empty array.
  assert.doesNotMatch(HISTORY_CODE, /disabled=\{[^}]*reports\.length === 0/);
  assert.doesNotMatch(HISTORY_CODE, /disabled=\{[^}]*packages\.length === 0/);
});

test("the download control disables and carries the reason", () => {
  assert.match(HISTORY, /const disabled = extraDisabled \|\| !downloadable/);
  assert.match(HISTORY, /disabled=\{disabled\}/);
  assert.match(HISTORY, /aria-disabled=\{disabled\}/);
  assert.match(HISTORY, /aria-describedby=\{disabled && disabledReason \? `\$\{testid\}-reason` : undefined\}/);
  // The reason is rendered as TEXT, not only as a title attribute.
  assert.match(HISTORY, /id=\{`\$\{testid\}-reason`\}/);
  assert.match(HISTORY, /data-evidence-artifact-reason=\{testid\}/);
});

test("every artifact state produces its own reason", () => {
  /*
   * COMMERCIAL + OUTPUT LIFECYCLE CLOSURE (2026-09-08) — the PROPERTY is
   * unchanged: no state may fall through to a shared or empty sentence. What
   * changed is that the states are now the server's canonical ones rather than
   * a locally-derived chain, and the chain was the defect.
   *
   * The old chain asked `pending` FIRST and the plan flag second, and `pending`
   * meant "no artifact row exists" — so a record on a plan without reports
   * rendered "Reports are not included in this plan" as a banner and "The
   * report is still being generated" as the control's reason, at the same
   * time, from the same absence.
   *
   * Asserted over the TOTAL copy table, which the type system already forces to
   * cover every `EvidenceOutputState`, so a new state cannot be added without a
   * sentence.
   */
  const table = LIB.match(/OUTPUT_STATE_COPY[\s\S]*?\n\};/);
  assert.ok(table, "the state->copy table must exist");
  for (const state of [
    "READY",
    "NOT_INCLUDED",
    "ELIGIBLE_NOT_GENERATED",
    "QUEUED",
    "GENERATING",
    "RETRYABLE_FAILURE",
    "TERMINAL_FAILURE",
    "BLOCKED",
  ]) {
    assert.match(table[0], new RegExp(`${state}:\\s*\\{`), `no copy for ${state}`);
  }
  // Every terminal reason CLASS explains itself rather than showing a code.
  for (const cls of ["COMMERCIAL", "INTEGRITY", "POLICY", "TECHNICAL"]) {
    assert.match(TAB, new RegExp(`case "${cls}":`), `no terminal copy for ${cls}`);
  }
  // A server-supplied governance reason still wins over our fallback.
  assert.match(TAB, /packageStatus\.blockedReason \?\?/);
});

test("the export-governance preflight still wraps both downloads", () => {
  assert.match(HISTORY, /<GovernedExportAction/);
  /*
   * The two labels are now references to the shared canonical constants rather
   * than literals, so one operation cannot be spelled four ways across four
   * surfaces again. The STRINGS are unchanged — "Download Report PDF" and
   * "Download Verification Package ZIP" are the existing vocabulary contract
   * (phase A2 / G5.2), adopted rather than replaced — and they are pinned at
   * their definition below.
   */
  assert.ok(HISTORY.includes('actionLabel={artifactDownloadLabel("report", locale)}'), "report action uses the localized canonical download name");
  assert.ok(HISTORY.includes('actionLabel={artifactDownloadLabel("verificationPackage", locale)}'), "package action uses the localized canonical download name");
  const LABELS = read("lib/evidence/generation-labels.ts");
  assert.match(LABELS, /DOWNLOAD_REPORT_LABEL = "Download Report PDF"/);
  assert.match(
    LABELS,
    /DOWNLOAD_PACKAGE_LABEL = "Download Verification Package ZIP"/,
  );
  // A governance block composes WITH the availability gate, never replaces it.
  assert.match(HISTORY, /renderAction=\{\(\{ disabled, onClick \}\) => downloadButton\(disabled, onClick\)\}/);
});

// ---------------------------------------------------------------------------
// B) The two artifact families stay separate
// ---------------------------------------------------------------------------

test("reports and packages render as two independent families", () => {
  const families = HISTORY.match(/<ArtifactFamilyCard/g) ?? [];
  assert.equal(families.length, 2, `expected 2 families, got ${families.length}`);
  assert.match(HISTORY, /testid="report"/);
  assert.match(HISTORY, /testid="package"/);
  assert.match(HISTORY, /versions=\{reports\}/);
  assert.match(HISTORY, /versions=\{packages\}/);
});

test("the two histories are never concatenated", () => {
  assert.doesNotMatch(HISTORY_CODE, /reports\s*\.concat\(/);
  assert.doesNotMatch(HISTORY_CODE, /\[\s*\.\.\.reports\s*,\s*\.\.\.packages\s*\]/);
  assert.doesNotMatch(HISTORY_CODE, /\[\s*\.\.\.packages\s*,\s*\.\.\.reports\s*\]/);
});

test("each family gets its own accessible download name", () => {
  /*
   * RELIABILITY CLOSURE (2026-09-09) — the name is now the VISIBLE label, and
   * the aria-label that used to supply it is gone because it would only have
   * duplicated it.
   *
   * Both buttons used to read "Download latest", with the accessible name
   * carrying the only distinction. Two different artifacts sharing one visible
   * label is ambiguous for everyone, not only for assistive technology — in a
   * screenshot, in a bug report, and in a linear read of the page.
   */
  assert.match(HISTORY, /\{actionLabel\}/);
  assert.doesNotMatch(HISTORY, /Download latest</);
  // And each per-version control names its version, so a list of them is not a
  // column of identical buttons.
  assert.match(HISTORY, /\{sharedCopy\.downloadVersion\}\{item\.version\}/);
  assert.ok(read("lib/shared-ui-copy.ts").includes('downloadVersion: "Download v"'), "English version label is preserved");
});

// ---------------------------------------------------------------------------
// C) Version metadata is truthful
// ---------------------------------------------------------------------------

test("version rows render the real fields, from the real formatters", () => {
  assert.match(HISTORY, /v\{item\.version\}/);
  assert.match(HISTORY, /\{formatDateTime\(item\.generatedAtUtc\)\}/);
  assert.match(HISTORY, /\{formatBytes\(item\.sizeBytes\)\}/);
  // 2026-09-29: a package row names the report version it certifies.
  assert.ok(HISTORY.includes('${sharedCopy.certifiesReport}${certifies}'), "localized label still names the actual certified version");
  assert.ok(read("lib/shared-ui-copy.ts").includes('certifiesReport: "Certifies report v"'), "English certified-version label is preserved");
});

test("immutable-recorded renders ONLY when the backend recorded it", () => {
  assert.match(HISTORY, /\{item\.immutableRecorded \? \(/);
  // Never asserted by default, and never negated into a claim.
  assert.doesNotMatch(HISTORY_CODE, /immutableRecorded \?\?\s*true/);
  assert.doesNotMatch(HISTORY_CODE, /Not immutable/);
});

test("the latest marker comes from the record, not from list position", () => {
  assert.match(HISTORY, /\{item\.latest \? \(/);
  assert.match(HISTORY, /data-evidence-artifact-latest=\{item\.latest \? "true" : "false"\}/);
  assert.doesNotMatch(HISTORY_CODE, /index === 0 \? "Latest"/);
});

test("no version marker relies on colour alone", () => {
  // "Latest" and "Immutable recorded" are text on the meta line; if a future
  // change makes them chips, the text must still be present.
  assert.match(HISTORY, />\{sharedCopy\.latest\}<\/span>/);
  assert.match(HISTORY, />\{sharedCopy\.immutableRecorded\}<\/span>/);
  const COPY = read("lib/shared-ui-copy.ts");
  assert.ok(COPY.includes('latest: "Latest"'), "English latest marker is preserved");
  assert.ok(COPY.includes('immutableRecorded: "Immutable recorded"'), "English immutable marker is preserved");
});

// ---------------------------------------------------------------------------
// D) Public-verification metrics: zero is not unavailable
// ---------------------------------------------------------------------------

test("counters honour analyticsAvailable", () => {
  assert.match(
    TAB,
    /const counter = \(value: number\): string =>\s*\n?\s*summary\.analyticsAvailable \? String\(value\) : "Not available"/,
  );
  for (const field of [
    "publicViewCount",
    "reportDownloadCount",
    "verificationPackageDownloadCount",
  ]) {
    assert.match(TAB, new RegExp(`counter\\(summary\\.${field}\\)`));
  }
  // The old unconditional stringification must not survive.
  assert.doesNotMatch(TAB_CODE, /String\(workspace\.publicVerificationSummary\.\w+Count\)/);
});

test("a real zero still renders as 0", () => {
  // String(0) === "0" — the branch is taken on analyticsAvailable, not on the
  // value, so a genuine zero can never be swallowed by a falsy check.
  assert.doesNotMatch(TAB_CODE, /summary\.publicViewCount \|\|/);
  assert.doesNotMatch(TAB_CODE, /summary\.reportDownloadCount \?\?\s*"/);
});

test("an absent last-view timestamp is 'Not recorded', not a fabricated date", () => {
  assert.match(TAB, /formatValue\(formatUserDateTime\(summary\.lastPublicViewAt\)\)/);
});

// ---------------------------------------------------------------------------
// E) The verification link is real, or absent
// ---------------------------------------------------------------------------

// MANAGE VERIFICATION PAGE (2026-10-18) — the verify card IS the one control
// for the record's permanent page: its reference from the server, its access
// and what it discloses.
const ACCESS_PANEL = read("components/evidence-outputs/ManageVerificationPagePanel.tsx");
const ACCESS_PANEL_CODE = code(ACCESS_PANEL);

test("the link renders only from the server's canonical verifyPath", () => {
  assert.match(TAB, /<ManageVerificationPagePanel\b[\s\S]{0,120}evidenceId=\{evidenceId\}/);
  assert.match(ACCESS_PANEL, /access\?\.verifyPath \? absoluteVerifyUrl\(access\.verifyPath\) : null/);
  assert.match(ACCESS_PANEL, /href=\{url\}/);
  // No synthesised path, no guessed origin, and never the record id.
  assert.doesNotMatch(TAB_CODE, /href="\/verify/);
  assert.doesNotMatch(ACCESS_PANEL_CODE, /href="\/verify/);
  assert.doesNotMatch(ACCESS_PANEL_CODE, /\/verify\/\$\{evidenceId\}/);
});

test("an external link is opened safely", () => {
  assert.match(ACCESS_PANEL, /target="_blank"/);
  assert.match(ACCESS_PANEL, /rel="noreferrer noopener"/);
});

test("without a link the card shows the state and its reason", () => {
  assert.match(ACCESS_PANEL, /data-verification-access-status=\{access\.status\}/);
  assert.match(ACCESS_PANEL, /\{STATUS_DETAIL\[access\.status\]\}/);
  assert.match(ACCESS_PANEL, /NOT_ISSUED: "Issued at finalization"/);
  assert.match(ACCESS_PANEL, /it never offers the\s+original files\./);
});

test("the reviewer shares sit directly below the page control, not behind a publication step", () => {
  assert.match(TAB, /<ManageVerificationPagePanel[\s\S]*?<ReviewerSharesPanel/);
  assert.doesNotMatch(TAB_CODE, /PublicVerificationLinksPanel|VerificationAccessPanel|advanced-sharing/);
  // The tenant for the step-up is the record's own workspace.
  assert.match(TAB, /teamId=\{workspace\.evidence\.teamId \?\? workspace\.reviewWorkflow\?\.teamId \?\? null\}/);
});

// ---------------------------------------------------------------------------
// F) Tab and rail cannot contradict each other
// ---------------------------------------------------------------------------

test("both surfaces read the same verification-page projection", () => {
  // One describer (access · disclosure) from the server summary; the tab
  // prints its label, the rail its label, detail and tone.
  assert.match(PAGE, /describeVerificationPageState\(workspace\.publicVerificationSummary\)/);
  assert.match(TAB, /verificationPageState\?\.label/);
  assert.match(PAGE, /verificationPage=\{verificationPageState\}/);
  assert.match(RAIL, /tone=\{verificationPage\?\.tone \?\? "slate"\}/);
  // Neither surface derives a publication state from anything.
  assert.doesNotMatch(TAB_CODE, /artifactStatus[\s\S]{0,40}published/i);
  assert.doesNotMatch(TAB_CODE + RAIL, /PUBLISHED|publicVerifyState/);
});

test("the rail is reused once and Artifacts does not fork it", () => {
  const mounts = PAGE.match(/<EvidenceRecordRail\b/g) ?? [];
  assert.equal(mounts.length, 1);
  assert.doesNotMatch(TAB, /evidence-detail-sidebar|EvidenceRecordRail/);
  const headings = [...RAIL.matchAll(/className="evidence-detail-rail-heading">([^<]+)</g)].map(
    (m) => m[1],
  );
  assert.deepEqual(headings, [
    "Risk Signals",
    "Review Workflow",
    "Attributes",
    "Verification page",
  ]);
});

// ---------------------------------------------------------------------------
// G) One implementation, no leftovers
// ---------------------------------------------------------------------------

test("Personal and Enterprise render the same Artifacts component", () => {
  assert.doesNotMatch(TAB_CODE, /workspaceKind|isPersonal|orgKind/i);
  assert.match(PAGE, /activeTab === "artifacts" \? <EvidenceArtifactsTab ctx=\{ctx\} \/> : null/);
  /*
   * Commercial differences are expressed as truthful reasons, not a second
   * layout — the property this test protects, unchanged.
   *
   * The SOURCE moved (2026-09-08): `workspaceCaps.reportsIncluded` was the
   * workspace PLAN's flag, and eligibility is a per-RECORD question. Reading
   * the plan refused an evidence-credit buyer the report their credit paid
   * for, and refused a downgraded customer artifacts the platform had
   * preserved. The tab now renders `outputs.*.state`, which is resolved from
   * the plan AND the record's funding.
   */
  assert.match(TAB, /workspace\.artifactStatus\.outputs\.report/);
  assert.match(TAB, /workspace\.artifactStatus\.outputs\.verificationPackage/);
  // And no plan-shaped branch came back in its place.
  assert.doesNotMatch(TAB_CODE, /workspaceCaps\?\.reportsIncluded/);
  assert.doesNotMatch(TAB_CODE, /workspaceCaps\?\.verificationPackageIncluded/);
});

test("no legacy primitive, inline palette or italic survives in the Artifacts surfaces", () => {
  for (const [label, src] of [
    ["Artifacts tab", TAB_CODE],
    ["Artifact history", HISTORY_CODE],
  ] as const) {
    assert.doesNotMatch(src, /from "[^"]*components\/ui"/, `${label}: legacy ui import`);
    assert.doesNotMatch(src, /<Button\b/, `${label}: legacy Button`);
    assert.doesNotMatch(src, /style=\{\{/, `${label}: inline style object`);
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `${label}: inline hex`);
    assert.doesNotMatch(src, /teal/i, `${label}: legacy teal`);
    assert.doesNotMatch(src, /<em>|<i>|font-style:\s*italic/, `${label}: italic`);
  }
});

test("the superseded artifact markup is gone", () => {
  for (const legacy of [
    "evidence-detail-card-header",
    "evidence-detail-data-grid",
    "evidence-detail-data-cell",
    "evidence-detail-related-card",
    "evidence-detail-related-list",
    "evidence-detail-item-row",
    "KeyValueGrid",
    "SectionHeading",
  ]) {
    for (const [label, src] of [
      ["Artifacts tab", TAB_CODE],
      ["Artifact history", HISTORY_CODE],
    ] as const) {
      assert.doesNotMatch(
        src,
        new RegExp(legacy.replace(/-/g, "\\-")),
        `${legacy} must not survive in ${label}`,
      );
    }
  }
});

test("the artifact card anatomy is one definition shared by both families", () => {
  // Both cards come from the SAME component, so their anatomy cannot drift.
  assert.match(HISTORY, /function ArtifactFamilyCard\(/);
  const definitions = HISTORY.match(/className="evidence-detail-artifact-card__head"/g) ?? [];
  assert.equal(definitions.length, 1, "the head must be defined once");
});

test("the tab uses logical layout so it mirrors in RTL", () => {
  const artifactsCss = CSS.slice(CSS.indexOf(".evidence-detail-verify-card"));
  assert.doesNotMatch(artifactsCss, /margin-left:|margin-right:|float:/);
  assert.doesNotMatch(artifactsCss, /\btext-align:\s*(left|right)\b/);
  // The bidi scope sits on the VALUE, not on the box that also draws the
  // separator — otherwise the separator lands on the wrong side in Arabic.
  assert.match(
    CSS,
    /\.evidence-detail-artifact-version__text\s*\{[\s\S]{0,80}unicode-bidi:\s*plaintext/,
  );
});
