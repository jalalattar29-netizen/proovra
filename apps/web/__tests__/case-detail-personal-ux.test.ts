import { caseDisplaySource } from "./case-display-source";
/**
 * Phase CASE-DETAIL-PERSONAL-UX — Case Detail simplified surface contract.
 *
 * Pins:
 *
 *   1. Personal mode renders the SimpleCaseDetail component with ONLY
 *      five tabs (Overview, Evidence, Reports & Packages, Notes,
 *      Settings). The enterprise MatterWorkspace is preserved verbatim
 *      and shown only when `canAccessSurface(ctx, "/investigation")`.
 *
 *   2. SimpleCaseDetail wires every action to an EXISTING backend
 *      route — no new endpoints, no fake destructive paths.
 *
 *   3. The Settings tab status-transition map mirrors the backend
 *      state machine in `services/api/src/services/cases/case-lifecycle.service.ts`
 *      so the user can't initiate a transition the API would reject.
 *
 *   4. Delete-case copy explicitly says preserved evidence is NOT
 *      deleted. Remove-from-case copy explicitly says the evidence
 *      record itself remains preserved.
 *
 *   5. SiuPanel no longer renders raw JSON / backend route paths in
 *      any error or empty state.
 *
 *   6. The backend safety guards the surface depends on are NOT
 *      weakened (cross-team attach, hard-delete legal-hold check,
 *      status transition validation, comment visibility).
 */

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import {
  ALLOWED_STATUS_TRANSITIONS,
  caseStatusLabel,
  deriveNeedsAttention,
  formatRelative,
  summariseDeliverables,
} from "../components/cases-experience/simple-case-detail/helpers";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "../../..");

function src(rel: string): string {
  return caseDisplaySource(readFileSync(resolve(REPO_ROOT, rel), "utf8"));
}

const PAGE = src("apps/web/app/(app)/cases/[id]/page.tsx");
const MATTER = src("apps/web/components/cases-experience/MatterWorkspace.tsx");
const COMPONENT = src(
  "apps/web/components/cases-experience/simple-case-detail/SimpleCaseDetail.tsx",
);
const SIU_PANEL = src("apps/web/app/(app)/cases/components/SiuPanel.tsx");
const CASE_ROUTES = src("services/api/src/routes/cases.routes.ts");
const CASE_LIFECYCLE = src(
  "services/api/src/services/cases/case-lifecycle.service.ts",
);

// ===========================================================================
// Page wrapper — branches on canSeeAdvancedCaseOps
// ===========================================================================

test("page imports both SimpleCaseDetail and MatterWorkspace (preserves enterprise surface)", () => {
  assert.match(PAGE, /import \{ MatterWorkspace \} from/);
  assert.match(PAGE, /import \{ SimpleCaseDetail \} from/);
});

test("page computes canSeeAdvancedCaseOps via canAccessSurface(ctx, '/investigation')", () => {
  assert.match(
    PAGE,
    /const canSeeAdvancedCaseOps = useEnterpriseSurfaceAccess\(\);/,
  );
});

test("page renders MatterWorkspace only when advanced mode is true; SimpleCaseDetail otherwise", () => {
  // Three independent anchors so JSX whitespace doesn't make the
  // assertion brittle.
  assert.match(PAGE, /\{canSeeAdvancedCaseOps \? \(/);
  assert.match(PAGE, /<MatterWorkspace caseId=\{caseId\} onOpenEvidence=\{onOpenEvidence\} \/>/);
  assert.match(
    PAGE,
    /<SimpleCaseDetail caseId=\{caseId\} onOpenEvidence=\{onOpenEvidence\} \/>/,
  );
  // The MatterWorkspace mount must come BEFORE the SimpleCaseDetail
  // mount in source order, proving the ternary has advanced→Matter
  // and personal→Simple (not the inverse).
  const matterIdx = PAGE.indexOf("<MatterWorkspace caseId");
  const simpleIdx = PAGE.indexOf("<SimpleCaseDetail caseId");
  assert.ok(matterIdx > 0 && simpleIdx > matterIdx);
});

test("View-evidence-in-Search pivot link is gated to advanced (enterprise) mode only", () => {
  // Anti-regression: the pivot must NOT render in personal mode.
  //
  // The gate MOVED during the Case Details harmonization. It used to be an
  // inline hex-styled pill emitted by the route file inside the advanced
  // branch; it is now the canonical `.app-secondary-action` supplied to the
  // SHARED `CaseDetailHeader` by `MatterWorkspace` — which is itself the
  // advanced-only branch. The guarantee is unchanged and strictly stronger:
  // the personal component cannot render it at all.
  const advancedBlockStart = PAGE.indexOf("{canSeeAdvancedCaseOps ? (");
  const personalBlockStart = PAGE.indexOf(") : (", advancedBlockStart);
  assert.ok(advancedBlockStart > 0 && personalBlockStart > advancedBlockStart);
  const advancedBlock = PAGE.slice(advancedBlockStart, personalBlockStart);
  const personalBlock = PAGE.slice(personalBlockStart);
  assert.match(advancedBlock, /<MatterWorkspace/);
  assert.doesNotMatch(personalBlock, /<MatterWorkspace/);
  // The pivot lives in the enterprise component, and nowhere else.
  assert.match(MATTER, /data-cases-detail-search-pivot/);
  assert.match(MATTER, /className="app-secondary-action"/);
  assert.doesNotMatch(COMPONENT, /data-cases-detail-search-pivot/);
  assert.doesNotMatch(PAGE, /data-cases-detail-search-pivot/);
});

// ===========================================================================
// Universal Case Details contract — both branches, one visual system
// ===========================================================================

test("both /cases/[id] branches render the SAME header component", () => {
  // One implementation, not two that happen to look alike.
  assert.match(COMPONENT, /export function CaseDetailHeader\(/);
  // PRO-K1-09 — the Enterprise page also mounts the same Settings panel.
  assert.match(MATTER, /import \{ CaseDetailHeader, SettingsTab \} from "\.\/simple-case-detail\/SimpleCaseDetail";/);
  assert.match(MATTER, /<CaseDetailHeader/);
  assert.match(COMPONENT, /<CaseDetailHeader/);
});

test("both branches use the canonical tab / status / surface authorities", () => {
  for (const src of [COMPONENT, MATTER]) {
    assert.match(src, /className="app-tabs( app-tabs--wrap)?"/);
    assert.match(src, /app-tab is-active/);
  }
  // No parallel Enterprise stylesheet, and no route-activated styling.
  assert.doesNotMatch(MATTER, /MATTER_WORKSPACE_CSS/);
  assert.doesNotMatch(MATTER, /<style>/);
  assert.doesNotMatch(MATTER, /data-pv2-surface/);
  // Every obsolete MatterWorkspace visual selector is gone.
  for (const dead of ["matter-workspace__", ".matter-tab"]) {
    assert.equal(
      MATTER.includes(dead),
      false,
      `obsolete selector ${dead} still emitted`,
    );
  }
});

test("Enterprise keeps its full tab set — harmonization is visual, not a feature cut", () => {
  for (const id of [
    "overview", "evidence", "timeline", "graph", "holds", "decisions", "risk",
    "communications", "assignments", "siu", "audit", "export",
  ]) {
    assert.ok(MATTER.includes(`id: "${id}"`), `enterprise tab ${id} was lost`);
  }
});

// ===========================================================================
// SimpleCaseDetail tab set
// ===========================================================================

test("SimpleCaseDetail exposes EXACTLY five tabs in the canonical order", () => {
  // Source-pin the TAB_ORDER constant.
  assert.match(
    COMPONENT,
    /const TAB_ORDER:\s*ReadonlyArray<\{ id: TabId; label: string \}> = \[\s*\n?\s*\{ id: "overview", label: "Overview" \},\s*\n?\s*\{ id: "evidence", label: "Evidence" \},\s*\n?\s*\{ id: "reports", label: "Reports & Packages" \},\s*\n?\s*\{ id: "notes", label: "Notes" \},\s*\n?\s*\{ id: "settings", label: "Settings" \},\s*\n?\s*\];/,
  );
  // Anti-regression: no enterprise-tab labels.
  for (const banned of [
    "Timeline",
    "Graph",
    "Holds",
    "Decisions",
    "Risk",
    "Discussion & Activity",
    "Assignments",
    "Investigation profile",
    "Audit",
  ]) {
    // The literal tab strings must not appear in the personal
    // component. We look at the canonical TAB_ORDER literal block
    // only — other comments may mention the names by way of
    // explanation but TAB_ORDER is the authority.
    const tabOrderStart = COMPONENT.indexOf("const TAB_ORDER");
    const tabOrderEnd = COMPONENT.indexOf("];", tabOrderStart);
    const tabOrderBlock = COMPONENT.slice(tabOrderStart, tabOrderEnd);
    assert.doesNotMatch(tabOrderBlock, new RegExp(`label:\\s*"${banned}"`));
  }
});

// ===========================================================================
// SimpleCaseDetail wires every action to an existing backend route
// ===========================================================================

test("SimpleCaseDetail uses /v1/cases/:id/matter-workspace as the single envelope source (one round-trip)", () => {
  assert.match(
    COMPONENT,
    /apiFetch\(\s*\n?\s*`\/v1\/cases\/\$\{caseId\}\/matter-workspace`,?\s*\n?\s*\)/,
  );
});

test("Attach flow uses POST /v1/cases/:id/evidence with { evidenceId } body", () => {
  // Phase CASES-ATTACH-PICKER-MULTI — the modal now fires one
  // POST per selected id via Promise.allSettled, using the
  // ES2015 shorthand `{ evidenceId }`. Same single-attach
  // endpoint as before — no batch endpoint introduced.
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}\/evidence`,\s*\{\s*\n?\s*method: "POST",\s*\n?\s*body: JSON\.stringify\(\{ evidenceId \}\),/,
  );
});

test("Add-evidence picker uses GET /v1/cases/:id/available-evidence (same-workspace filter)", () => {
  assert.match(
    COMPONENT,
    /apiFetch\(\s*\n?\s*`\/v1\/cases\/\$\{caseId\}\/available-evidence`,?\s*\n?\s*\)/,
  );
});

test("Remove-from-case uses DELETE /v1/cases/:id/evidence/:evidenceId — and copy says the evidence record itself is preserved", () => {
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}\/evidence\/\$\{evidenceId\}`,\s*\{\s*\n?\s*method: "DELETE",\s*\n?\s*\}\)/,
  );
  // Spec-locked confirmation copy.
  assert.match(
    COMPONENT,
    /This removes the evidence from this case only\. The evidence record itself will remain preserved\./,
  );
});

test("Rename uses PATCH /v1/cases/:id with { name }", () => {
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}`,\s*\{\s*\n?\s*method: "PATCH",\s*\n?\s*body: JSON\.stringify\(\{ name: next \}\),/,
  );
});

test("Status change uses POST /v1/cases/:id/status with { toStatus }", () => {
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}\/status`,\s*\{\s*\n?\s*method: "POST",\s*\n?\s*body: JSON\.stringify\(\{ toStatus \}\),/,
  );
});

test("Delete uses DELETE /v1/cases/:id — and copy says preserved evidence is NOT deleted", () => {
  // Members audit SEC-03 — the DELETE is sent through the step-up action, so
  // the challenge header rides along when the server asks for one.
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}`,\s*\{\s*method: "DELETE",\s*\.\.\.\(headers \? \{ headers \} : \{\}\)\s*\}\)/,
  );
  assert.match(COMPONENT, /stepUp\.runStepUpAction\(/);
  assert.match(
    COMPONENT,
    /Deleting this case will not delete preserved evidence records\. Evidence remains available in the Evidence Library unless separately archived or restricted\./,
  );
});

test("Notes use POST /v1/cases/:id/comments and POST /v1/cases/:id/comments/:commentId/resolve", () => {
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}\/comments`,\s*\{\s*\n?\s*method: "POST",\s*\n?\s*body: JSON\.stringify\(\{ body, visibility: "INTERNAL" \}\),/,
  );
  assert.match(
    COMPONENT,
    /apiFetch\(`\/v1\/cases\/\$\{caseId\}\/comments\/\$\{commentId\}\/resolve`,\s*\{/,
  );
});

// ===========================================================================
// Status-transition map mirrors the backend state machine
// ===========================================================================

test("Frontend ALLOWED_STATUS_TRANSITIONS map matches the backend (any → any) transition set", () => {
  // Phase CASES-STATUS-MANUAL — case status is plain organizational
  // metadata for personal users. Every status can transition to
  // every other status; the map is derived from the canonical
  // CASE_STATUS_OPTIONS list. Self-transitions are excluded.
  const ALL = ["OPEN", "INVESTIGATING", "ON_HOLD", "RESOLVED", "CLOSED", "ARCHIVED"];
  for (const from of ALL) {
    const expected = ALL.filter((to) => to !== from);
    assert.deepEqual(
      [...(ALLOWED_STATUS_TRANSITIONS[from] ?? [])].sort(),
      [...expected].sort(),
      `transition map mismatch for ${from}`,
    );
  }
});

test("Backend lifecycle service derives the transition table from STATUS_VALUES (any → any)", () => {
  // The hardcoded ladder rows are gone; the table is one
  // Object.fromEntries call over the canonical STATUS_VALUES list.
  assert.match(
    CASE_LIFECYCLE,
    /const STATUS_VALUES = \[\s*\n?\s*"OPEN",\s*\n?\s*"INVESTIGATING",\s*\n?\s*"ON_HOLD",\s*\n?\s*"RESOLVED",\s*\n?\s*"CLOSED",\s*\n?\s*"ARCHIVED",\s*\n?\s*\] as const;/,
  );
  assert.match(
    CASE_LIFECYCLE,
    /const ALLOWED_TRANSITIONS: Record<string, string\[\]> = Object\.fromEntries\(/,
  );
});

// ===========================================================================
// SIU JSON-leak fix
// ===========================================================================

test("SiuPanel no longer surfaces raw backend route paths in the empty state", () => {
  // Anti-regression: the developer-leak `PUT /v1/cases/.../siu-profile`
  // is gone from the empty-state copy.
  assert.doesNotMatch(SIU_PANEL, /PUT \/v1\/cases\/\$\{caseId\}\/siu-profile/);
  // Spec-locked empty-state copy.
  assert.match(
    SIU_PANEL,
    /No investigation profile has been created for this case\./,
  );
});

test("SiuPanel sanitizes every catch path — never dumps `e.message` into the error box", () => {
  // The four catch blocks all set bounded copy. None of them assign
  // `e.message` straight to `setErr` anymore. We assert by absence
  // of the previous pattern AND by presence of the new bounded
  // sentences.
  assert.doesNotMatch(SIU_PANEL, /setErr\(e instanceof Error \? e\.message :/);
  // At least one of the new bounded copy strings is present.
  for (const expected of [
    /Couldn't load the investigation profile right now\./,
    /PII reveal failed\. This action needs an additional security step\./,
    /Couldn't run the export preflight check right now\./,
  ]) {
    assert.match(SIU_PANEL, expected);
  }
});

test("SiuPanel non-200 export path no longer renders the raw response body slice", () => {
  // The previous code did `setErr(\`Export refused: ${res.status} ${text.slice(0,240)}\`)`
  // which leaked whatever the server returned. The new path uses
  // status-coded bounded copy + no text.
  assert.doesNotMatch(SIU_PANEL, /text\.slice\(0,\s*240\)/);
  assert.match(SIU_PANEL, /Export refused — you don't have permission/);
});

// ===========================================================================
// Helper unit tests
// ===========================================================================

test("caseStatusLabel humanises every backend enum value", () => {
  assert.equal(caseStatusLabel("OPEN"), "Open");
  assert.equal(caseStatusLabel("INVESTIGATING"), "Investigating");
  assert.equal(caseStatusLabel("ON_HOLD"), "On hold");
  assert.equal(caseStatusLabel("RESOLVED"), "Resolved");
  assert.equal(caseStatusLabel("CLOSED"), "Closed");
  assert.equal(caseStatusLabel("ARCHIVED"), "Archived");
  // Defensive fallback for an unrecognised value.
  assert.equal(caseStatusLabel(null), "Unknown");
  assert.equal(caseStatusLabel("WHATEVER"), "WHATEVER");
});

test("formatRelative produces a stable short-month date string", () => {
  assert.equal(formatRelative("2026-06-15T12:00:00.000Z"), "Jun 15, 2026");
  assert.equal(formatRelative(null), "—");
  assert.equal(formatRelative("not-a-date"), "—");
});

/**
 * P2-4 (2026-09-10) — the fixture now carries the CANONICAL OUTPUT STATE,
 * because that is what the product sends and what the helper reads.
 *
 * It used to carry only the two artifact-presence booleans, and the helper
 * counted "either one absent" as case work outstanding. That is the defect
 * this closure removed: it reports a commercial exclusion, an unfinalized
 * record and a generation running at that instant as three instances of one
 * deficiency.
 *
 * The assertions are STRENGTHENED rather than relaxed — row 4 is the case the
 * old shape could not express at all.
 */
test("summariseDeliverables counts readiness from presence and attention from the canonical state", () => {
  const outputs = (report: string, pkg: string) =>
    ({
      report: { state: report },
      verificationPackage: { state: pkg },
    }) as never;
  const fakeEnvelope = {
    sections: {
      evidence: {
        status: "ok",
        items: [
          // Both artifacts exist. Nothing outstanding.
          {
            id: "1",
            reportReady: true,
            packageReady: true,
            outputs: outputs("READY", "READY"),
          },
          // Report done, package still building. IN PROGRESS is not attention:
          // the system owes the answer and is producing it.
          {
            id: "2",
            reportReady: true,
            packageReady: false,
            outputs: outputs("READY", "GENERATING"),
          },
          // Entitled, nothing generated. This IS outstanding work: it has an
          // action behind it and someone can clear it.
          {
            id: "3",
            reportReady: false,
            packageReady: false,
            outputs: outputs("ELIGIBLE_NOT_GENERATED", "ELIGIBLE_NOT_GENERATED"),
          },
          // The row the OLD shape could not express: the plan does not include
          // these outputs. Counting it was the defect.
          {
            id: "4",
            reportReady: false,
            packageReady: false,
            outputs: outputs("NOT_INCLUDED", "NOT_INCLUDED"),
          },
        ],
      },
    },
  } as unknown as Parameters<typeof summariseDeliverables>[0];
  const r = summariseDeliverables(fakeEnvelope);
  // Presence counts are unchanged — they are honest axis-3 facts.
  assert.equal(r.reportsReady, 2);
  assert.equal(r.packagesReady, 1);
  // ONLY row 3. Not row 2 (in flight) and not row 4 (not included).
  assert.equal(r.needsAttention, 1);
});

test("deriveNeedsAttention surfaces the no-evidence empty branch first", () => {
  const empty = {
    sections: { evidence: { status: "ok", items: [] } },
  } as unknown as Parameters<typeof deriveNeedsAttention>[0];
  const r = deriveNeedsAttention(empty);
  assert.equal(r.length, 1);
  assert.equal(r[0].key, "no-evidence");
});

test("deriveNeedsAttention itemises missing-report / missing-package / integrity in order", () => {
  /*
   * P2-4 (2026-09-10) — the ORDER contract is unchanged and still asserted;
   * what changed is WHICH rows qualify, and the fixture now says so.
   *
   * Row 1 is entitled with nothing generated — real outstanding work, and the
   * row that produces both output items. The integrity item is independent of
   * the output state and rides on `verificationStatus`, exactly as before.
   */
  const outputs = (report: string, pkg: string) =>
    ({
      report: { state: report },
      verificationPackage: { state: pkg },
    }) as never;
  const fake = {
    sections: {
      evidence: {
        status: "ok",
        items: [
          {
            id: "1",
            reportReady: false,
            packageReady: false,
            verificationStatus: "FAILED",
            outputs: outputs(
              "ELIGIBLE_NOT_GENERATED",
              "ELIGIBLE_NOT_GENERATED",
            ),
          },
          {
            id: "2",
            reportReady: true,
            packageReady: true,
            verificationStatus: "RECORDED_INTEGRITY_VERIFIED",
            outputs: outputs("READY", "READY"),
          },
        ],
      },
    },
  } as unknown as Parameters<typeof deriveNeedsAttention>[0];
  const r = deriveNeedsAttention(fake);
  const keys = r.map((i) => i.key);
  assert.deepEqual(keys, ["missing-report", "missing-package", "integrity"]);
});

test("deriveNeedsAttention does NOT report an excluded output as case work", () => {
  /*
   * THE DEFECT THIS CLOSES, as its own named case.
   *
   * A record whose plan does not include reports produced "1 evidence record is
   * missing a report" in the customer's own case file — permanently, with no
   * action behind it. On a downgraded workspace every record in every case
   * counted, and the number could never be reduced.
   *
   * The integrity item still fires, which is what proves the fixture is live
   * and the assertion is not passing on an empty list.
   */
  const fake = {
    sections: {
      evidence: {
        status: "ok",
        items: [
          {
            id: "1",
            reportReady: false,
            packageReady: false,
            verificationStatus: "FAILED",
            outputs: {
              report: { state: "NOT_INCLUDED" },
              verificationPackage: { state: "NOT_INCLUDED" },
            },
          },
          {
            id: "2",
            reportReady: false,
            packageReady: false,
            verificationStatus: "RECORDED_INTEGRITY_VERIFIED",
            outputs: {
              report: { state: "NOT_APPLICABLE" },
              verificationPackage: { state: "NOT_APPLICABLE" },
            },
          },
        ],
      },
    },
  } as unknown as Parameters<typeof deriveNeedsAttention>[0];
  const keys = deriveNeedsAttention(fake).map((i) => i.key);
  assert.deepEqual(keys, ["integrity"]);
});

// ===========================================================================
// Backend safety guards — NOT weakened
// ===========================================================================

test("Backend attach gate (evaluateCrossTeamAttach) still enforces strict same-workspace equality", () => {
  assert.match(
    CASE_ROUTES,
    /evaluateCrossTeamAttach\(\{\s*\n?\s*caseTeamId: caseItem\.teamId,\s*\n?\s*evidenceTeamId: evidence\.teamId,/,
  );
});

test("Backend remove-from-case route detaches via the canonical link authority (never deletes evidence)", () => {
  // PHASE 12B Track 1B — the route delegates to detachEvidenceFromCase
  // (the CaseEvidenceLink authority; it syncs the legacy caseId mirror inside
  // the ONE canonical service) and never deletes the evidence row.
  const start = CASE_ROUTES.indexOf('"/v1/cases/:id/evidence/:evidenceId"');
  assert.ok(start > 0, "unlink route anchor missing");
  const end = CASE_ROUTES.indexOf("app.", start + 1);
  const block = CASE_ROUTES.slice(start, end > 0 ? end : start + 6000);
  assert.match(block, /detachEvidenceFromCase\(/);
  assert.doesNotMatch(block, /prisma\.evidence\.delete/);
});

test("Backend delete-case route still has the legal-hold gate AND only unlinks evidence (never deletes evidence)", () => {
  // The DELETE handler doesn't have a single-line anchor we can
  // grab; scope assertions to the whole file but anchor them on
  // the unique guard call sites + the unlink update shape.
  // ET-SEC-17 — the hold decision is the legal-hold authority's
  // evaluateCaseDeletionHold (clear | held | unavailable -> 503), fail closed.
  assert.match(CASE_ROUTES, /const holdDecision = await evaluateCaseDeletionHold\(\{ caseId: id, teamId: item\.teamId \}\);/);
  assert.match(CASE_ROUTES, /holdDecision\.kind === "unavailable"[\s\S]{0,600}reply\.code\(503\)/);
  assert.match(
    CASE_ROUTES,
    /const deleteGate = await resolveCaseDestructiveGate\(\{[\s\S]{0,200}?mutation: "DELETE",/,
  );
  // PHASE 12B Track 1B — the DELETE flow's bulk unlink now runs through the
  // canonical link authority (detachAllEvidenceFromCase), which detaches every
  // CaseEvidenceLink and syncs the legacy caseId mirror atomically. It never
  // deletes evidence rows.
  // Members audit ACC-06 — the unlink, the access lists and the case now go
  // together in ONE transaction (deleteCaseAtomically), with the hold re-read
  // under a row lock; it still never deletes an evidence row.
  assert.match(CASE_ROUTES, /deleteCaseAtomically\(/);
  // Anti-regression: the DELETE handler must not call
  // `prisma.evidence.deleteMany`.
  assert.doesNotMatch(CASE_ROUTES, /prisma\.evidence\.deleteMany/);
});

// ===========================================================================
// AUD-0053 — Pro/Team case pages can restrict a case (inside Settings)
// ===========================================================================

test("AUD-0053: Settings mounts the same case-access panel as the Enterprise page, for a workspace case", () => {
  const start = COMPONENT.indexOf("function SettingsTab(");
  assert.ok(start > 0, "SettingsTab not found");
  const settings = COMPONENT.slice(start);
  assert.match(COMPONENT, /import \{ MatterAccessTab \} from "\.\.\/MatterAccessTab";/);
  assert.match(
    settings,
    // PRO-K1-09 — the Enterprise page passes showAccess={false} (it has its own
    // Access tab); the simple page keeps the panel here (default true).
    /\{caseTeamId && showAccess \? \(\s*<div className="cases-panel" data-simple-case-settings-access[^>]*>\s*<MatterAccessTab\s+caseId=\{caseId\}\s+teamId=\{caseTeamId\}\s+caseOwnerUserId=\{caseDetail\.ownerUserId\}\s+viewer=\{viewer\}\s*\/>/,
  );
  assert.match(settings, /showAccess = true,/);
});
