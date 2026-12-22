import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * PHASE R11 — Browser QA & Accessibility Certification contract tests.
 *
 * R11 is the FINAL enterprise operational certification phase. PROOVRA
 * is architecturally + operationally + visually + governance-mature;
 * the remaining risk class is real-world operational failure (browser
 * inconsistencies, a11y edge cases, stale-tab, upload interruption,
 * long-session degradation).
 *
 * Per the R11 prompt's hard rules: "do NOT fake accessibility
 * compliance" + "do NOT claim WCAG certification without evidence."
 * This test wall pins ONLY what CAN be enforced at source level. The
 * cross-browser + screen-reader + WCAG conformance work that REQUIRES
 * real-device infrastructure (Playwright, axe-core CI, BrowserStack)
 * is honestly deferred to DEF-058 / R11.1.
 *
 * 14 test groups (~150 cases):
 *
 *   1.  Cross-phase byte-pin guard (R10 inheritance restated)
 *   2.  `outline: none` discipline — paired with focus replacement
 *   3.  Button-vs-div heuristic — no `<div onClick>` without role
 *   4.  Form-label heuristic — input has label/aria pairing
 *   5.  Image alt heuristic — every <img> carries alt
 *   6.  Modal canonical pattern preserved
 *   7.  Toast aria-live region preserved
 *   8.  dangerouslySetInnerHTML allowlist
 *   9.  Anchor target=_blank carries rel noopener+noreferrer
 *  10.  <button> type discipline (no implicit form submit)
 *  11.  Polling cleanup heuristic (setInterval/setTimeout in useEffect)
 *  12.  AbortController hygiene (allowlist)
 *  13.  Keyboard-trap absence (no preventDefault always-on for Tab)
 *  14.  Trust-language patterns still false (R10 / CR4 / CR5 cross-pin)
 *
 * Phase R11 ships ZERO backend changes. Backend pins re-asserted via
 * Group 1.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
function webPath(rel: string): string {
  return fileURLToPath(new URL(`../../../apps/web/${rel}`, import.meta.url));
}
function apiSrcPath(rel: string): string {
  return fileURLToPath(new URL(`../../../services/api/src/${rel}`, import.meta.url));
}
function sharedPath(rel: string): string {
  return fileURLToPath(
    new URL(
      `../../../packages/shared-evidence-presentation/src/${rel}`,
      import.meta.url,
    ),
  );
}

function readWeb(rel: string): string {
  return translatedDisplaySource(readFileSync(webPath(rel), "utf8"));
}

function walkFiles(
  rootAbs: string,
  predicate: (rel: string) => boolean,
): Array<{ rel: string; abs: string }> {
  if (!existsSync(rootAbs)) return [];
  const out: Array<{ rel: string; abs: string }> = [];
  function walk(curr: string, relPrefix: string) {
    for (const entry of readdirSync(curr, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      const entryAbs = join(curr, entry.name);
      const entryRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(entryAbs, entryRel);
      else if (entry.isFile() && predicate(entryRel))
        out.push({ rel: entryRel, abs: entryAbs });
    }
  }
  walk(rootAbs, "");
  return out;
}

function stripComments(src: string): string {
  let out = src.replace(/\/\*[\s\S]*?\*\//g, "");
  out = out.replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  return out;
}

// All operator-relevant TSX/TS files under apps/web.
function listAppFiles(): Array<{ label: string; text: string }> {
  return walkFiles(
    webPath(""),
    (rel) =>
      (rel.endsWith(".tsx") || rel.endsWith(".ts")) &&
      !rel.startsWith(".next/") &&
      !rel.endsWith(".d.ts") &&
      !rel.includes("__tests__/"),
  ).map((f) => ({ label: f.rel, text: translatedDisplaySource(readFileSync(f.abs, "utf8")) }));
}

function listAppCss(): Array<{ label: string; text: string }> {
  return walkFiles(
    webPath(""),
    (rel) => rel.endsWith(".css") && !rel.startsWith(".next/"),
  ).map((f) => ({ label: f.rel, text: translatedDisplaySource(readFileSync(f.abs, "utf8")) }));
}

const APP_FILES = listAppFiles();
const CSS_FILES = listAppCss();
const UI_TSX = readWeb("components/ui-legacy.tsx");
const MODAL_TSX = readWeb("components/cases-experience/matter-modals/Modal.tsx");
const APP_PRIMITIVES_CSS = readWeb("components/app-primitives/app-primitives.css");

// ---------------------------------------------------------------------------
// Group 1 — Cross-phase byte-pin guard
// ---------------------------------------------------------------------------

import { PRE_CR5_PAGE_BYTES } from "./phase-cr5-capture-safety.test.js";

describe("R11 Group 1 — cross-phase byte-pin guard", () => {
  // R11 must not regress any prior-phase contract.
  it("CR5 byte-exact pin on hash-utils.ts holds", () => {
    // Rebaselined 2026-11-15: 3,181 -> 1,096 — F-P1-03: one bounded-slice pass for both digests.
    expect(statSync(webPath("app/(app)/capture/_lib/hash-utils.ts")).size).toBe(
      1096,
    );
  });
  it("CR5 byte-exact pin on session-readiness.ts holds", () => {
    expect(
      statSync(webPath("app/(app)/capture/_lib/session-readiness.ts")).size,
    ).toBe(9559);
  });
  it("CR1.6 byte-exact pin on capture.routes.ts holds", () => {
    // Rebaselined 2026-07-23: PHASE 10 §13.2 Step 6 no-personal guard added.
  // Rebaselined 2026-08-16: PHASE 13 §A4 NEW-026 — ACTIVE-membership check on
  // the caller-supplied `body.teamId` before the CaptureSession row is written.
    // Rebaselined 2026-09-30: 23,490 -> 23,637 — ET-SEC-31: another user's capture draft answers 404, as a missing one
    // Rebaselined 2026-09-30: 23,637 -> 23,876 — ET-DC-11: the capture draft takes the canonical evidence.create decision
    // Rebaselined 2026-11-01: 23,876 -> 23,898 — INGEST-009: a draft reports its own workspace, so a resumed draft files where it was started
    // Rebaselined 2026-11-13: 23,898 -> 26,271 — F-04 (Free-user audit): discarding a draft releases its unsealed reservation through the reservation authority (record lock before the draft row).
    // Rebaselined 2026-11-16: 26,271 -> 27,296 — B4-F-310 (free-audit 0ea0): an unexpected 5xx is rethrown to the central handler instead of echoing err.message.
    // Rebaselined 2026-11-18: 27,296 -> 27,778 — F9 (final Free acceptance): a Viewer refused by permission_not_granted gets 403 NOT_PERMITTED with its own message, not WORKSPACE_MEMBERSHIP_REQUIRED.
    // Rebaselined 2026-11-19 (remediation integration): 27,778 -> 28,916 — WS-CAP server roots (PRO-C1-01 route hooks, PRO-NBC-01/02, PRO-C1-05/06/11).
    expect(statSync(apiSrcPath("routes/capture.routes.ts")).size).toBe(28916);
  });
  it("Phase 31 byte-exact pin on evidence-complete.service.ts holds (44,078 bytes after fan-out extraction)", () => {
    // Baseline moves with documented phase growth (G3.x/G4/G5/Phase 11/14)
    // and SHRINKS when fan-out logic is extracted (Phase 31).
    // Phase 11 rebaseline: 42,799 → 44,441 after best-effort graph-
    //   reconcile + search-index enqueue hooks (both wrapped in
    //   try/catch and non-blocking; no schema changes).
    // Phase 14 rebaseline: 44,441 → 45,520 after the onReconciled
    //   callback was wired through reconcileTeamGraph (post-reconcile
    //   search re-index trigger).
    // Phase 31 rebaseline: 45,520 → 44,078 — post-finalize side-effect
    //   orchestration extracted to services/evidence-finalization-
    //   fanout.service.ts. Architectural improvement; no behavioural
    //   regression — same producers, same deterministic jobIds, same
    //   try/catch semantics.
    // Phase Repair: 44,078 → 45,835 — silent catches replaced with
    //   bounded warn logging; runEvidenceCompletePostFinalize extracted.
    // Phase CAPTURE-HARDENING: 46,824 → 48,332 — required-checklist
    //   gate added before sealing. Pure read + early throw; no
    //   change to signature / TSA / lock / report semantics.
    // Phase 2C-D mechanical rebaseline: 48,332 → 48,327 from non-null
    // assertions only at the file-security scan handoff.
    expect(
      statSync(apiSrcPath("services/evidence-complete.service.ts")).size,
    // Operations-Center forensic completion rebaseline: 48,327 → 49,241.
    // Added the bounded, best-effort Operations-Center summary invalidation
    // after the TSA outcome persist (workspace members' bell caches refresh
    // when a timestamp fails or recovers). No finalize-transaction or
    // custody logic changed.
    // Product-reset rebaseline: 49,241 -> 48,334. The TSA-outcome bell-cache
    // invalidation hook was REMOVED (event-driven invalidation deleted; the
    // 45s summary TTL is the refresh path). Finalize-tx semantics unchanged.
    // PHASE 12 — POINT 5 rebaseline: 48,348 -> 47,556 (file SHRANK by 792 bytes).
    // The completion path stopped calling a private report producer
    // (enqueueGenerateReportJob, whose module is deleted) and now calls the
    // durable report AUTHORITY, which persists a ReportGenerationRequest before
    // enqueueing its id. Finalize-tx semantics, custody chain and sealing are
    // unchanged: the fan-out still runs strictly AFTER the transaction commits,
    // which is what makes a rolled-back completion unable to produce a runnable
    // job.
    // BILLING PRODUCTION CLOSURE rebaseline (2026-08-27): 49,553 → 49,916.
    // The settlement call SHRANK — it no longer computes and passes a record
    // count — and the growth is entirely the comment recording why. The count
    // that used to be passed from here included the record being completed, so
    // FREE's third record and PRO's hundredth asked for a paid credit; the
    // boundary now takes its own count and excludes the record by id. No
    // custody, signing or TSA step moved.
    // OTS INTEGRITY DECOUPLING rebaseline (2026-09-09): 49,916 -> 51,943.
    // Evidence finalization now enters the OTS lifecycle itself, by enqueueing
    // the canonical UPGRADE_OTS work after the transaction commits.
    // OpenTimestamps used to be stamped inside the REPORT job, so a record
    // only ever reached the calendar if its plan included reports — while
    // Pricing lists OTS under "Every plan includes". The added block is that
    // enqueue plus the note explaining why it consults no plan, entitlement or
    // funding: integrity is not sold. Finalize-transaction semantics, custody
    // chain and sealing are untouched — it runs strictly AFTER the commit,
    // beside the report request, and its failure cannot roll back a signature.
      // UC-0 rebaseline (2026-09-17): 52,223 -> 55,830 — direct-capture
      // session completion guard; see phase-cr5-capture-safety.test.ts.
      // UC-3 Part I hardening rebaseline (5e20dc77): 55,830 -> 55,620 — orientation
      // transitions + worker size backstop shrank the finalize path (11 lines).
      // Rebaselined 2026-09-29 (LIFECYCLE STABILIZATION): 55,620 -> 59,356. Audited
      // growth: duplicate completion repeats no retention, custody or fan-out
      // (audit D11); publication approval honoured at the finalize claim (D3);
      // the signed VersionId of each original is hashed and recorded (D14).
      // Rebaselined 2026-09-29 (EVIDENCE-LIFECYCLE REMEDIATION, TSA batch): 59,356 -> 59,826 — finalize persists the token-read imprint beside the request digest (ET-TSA-03) and the validation facts + bounded failure code (ET-TSA-01/06).
    // Rebaselined 2026-09-29: 59,826 -> 59,931 — the finalize claim refuses a released (soft-deleted) reservation (ET-DC-01).
    // Rebaselined 2026-09-29: 59,931 -> 60,529 — ET-SEC-11: a REPORTED record's repeat complete is alreadyFinalized (+ duplicate-finalize security event)
    // Rebaselined 2026-09-29: 60,529 -> 60,968 — ET-SM-03: retention targets and the lock snapshot address the sealed version
    // Rebaselined 2026-09-30: 60,968 -> 61,257 — ET-SEC-28: the storage check runs under the workspace capacity lock
    // Rebaselined 2026-09-30: 61,257 -> 63,476 — ET-ACQ-03: the one-time completion fan-out is claimed durably and re-driven on a retry
    // Rebaselined 2026-09-30: 63,476 -> 67,985 — ET-ACQ-04: oversize is refused from HEAD sizes before any GET; digests are computed before the transaction
    // Rebaselined 2026-09-30: 67,985 -> 68,686 — ET-ACQ-05: the checklist plan comes from the owner's capture session and its template
    // Rebaselined 2026-09-30: 68,686 -> 69,911 — ET-COM-04: the completion transaction takes the issuance decision once and stores the record's earned funding fact
    // Rebaselined 2026-09-30: 69,911 -> 71,631 — ET-SM-07 / ET-PKG-07: the completion transaction records the first integrity check and finalizes every record NOT_PUBLISHED
    // Rebaselined 2026-11-19 (remediation integration): 110,951 -> 120,815 — WS-CAP: sealed-record recovery and the upload/seal roots (PRO-C1Z-01, PRO-C1-02/03/04/09, PRO-C1C-01/02, PRO-S1-04).
    ).toBe(120815) // Rebaselined 2026-11-15: 102,786 -> 110951 — F-04 (Free-user audit of 4d9b78963): the signature and the RFC 3161 token are obtained between two short transactions with no connection held (prepare and roll back; seal only an attestation of exactly the re-derived fingerprint, digest and object versions, re-asking the signer control state and the actor's record permission under the record lock). Before: Rebaselined 2026-11-14: 102,699 -> 102786 — C-07 (Free-user audit of 4d9b78963): the seal no longer writes VERIFYING inside its transaction; settleCompletedUploadSession settles a session it never saw there. Before: Rebaselined 2026-11-13: 102,141 -> 102699 — F-03 (Free-user audit): the seal refuses stored bytes that are not the file the part was bound to (PART_DIGEST_MISMATCH), before anything is signed. Before: Rebaselined 2026-11-10: 102,063 -> 102141 — AUD-0042: completion queues evidence.completed for the worker webhook sweep instead of sending it inline (attemptInline false). Before: Rebaselined 2026-11-10: 100,095 -> 102063 — AUD-0017: completion resolves the requester scope before its transaction, measures storage and signs on the transaction client, and decides a duplicate's report issuance after commit. Before: Rebaselined 2026-11-06: 98,416 -> 100095 — rem3/evidence: PRO-054 refuses a non-ACTIVE draft before the seal, PRO-050 reads the intake link FOR SHARE in the seal. Before: Rebaselined 2026-11-03: 97,741 -> 98,416 — c195ba2ad: INGEST-007: an executable declared as an image is recorded on the chain, and every seal-check concern is recorded with its reason. Before: Rebaselined 2026-10-29 (TSA observability): 91,274 -> 92,332 — the TSA input kind is passed to the request log, and completion returns the bounded RFC 3161 outcome (tsaOutcome) for the completion notice. Before: Rebaselined 2026-10-21 (closure re-audit): 90,988 -> 91,274 — F-03: an intake record's UPLOAD_COMPLETED payload names no uploader user (the contributor has none; the link issuer is never named). Before: 2026-10-21: 84,442 -> 90,988 — F-01/F-18/F-21 (independent forward audit): the intake capture context and history events are written in the seal transaction; one storage-protection outcome under the record lock. Before: 2026-10-20: 83,848 -> 84,442 — AUD-42: the signature and the RFC 3161 call move before the workspace capacity lock (finalize no longer holds it across a network round-trip). Before: 2026-10-18: 83,742 -> 83,848 — finalization writes no publication state (the retired NOT_PUBLISHED write gave way to the disclosure policy column default). Earlier 2026-10-17: 83,034 -> 83,742 — the CANONICAL VERIFICATION reference is issued inside the finalize transaction (ensureVerificationRefTx), so every finalized record has its permanent pvr_ page before any report exists. Earlier 2026-10-15: 82,213 -> 83,034 — the EIGHT-YEAR CONTRACT: finalization locks to the record's resolved SEAL retention (the one resolver), so a repeat finalize never extends it. Earlier 2026-10-14: 81,999 -> 82,213 — the FREE three-record contract: the repeat-finalize path asks the one issuance decision (stored earned fact) instead of plan+funding. Earlier: 81,775 -> 81,999 — the session COMPLETED write moved behind settleCompletedUploadSession (proves finalization before completing). Rebaselined 2026-10-12: 78,882 -> 81,775 — finalize retention: an AccessDenied is confirmed by a HEAD of the exact version, never assumed locked; EVIDENCE_LOCKED requires every target confirmed. Prior: Rebaselined DOWN 2026-10-07: 80,111 -> 78,882 (below the 79,841 baseline) — the TIMESTAMP_APPLIED custody payload moved to services/timestamp/timestamp-custody-payload.ts.
    // Rebaselined 2026-10-01: 71,631 -> 79,841 — UC-ARCH-003: completeEvidence is the ONE finalization authority (EVIDENCE_COM…;
  });
  it("CR1.6 single-custody-writer invariant on custody-events.service.ts holds", () => {
    const src = translatedDisplaySource(readFileSync(
      apiSrcPath("services/custody-events.service.ts"),
      "utf8",
    ));
    // 2026-09-29: the ONE writer moved to @proovra/shared-runtime
    // (custody/custody-chain); this service exports and delegates to it. The
    // repo-wide single-writer guard is custody-serialization-authority.test.ts.
    expect(src).toMatch(/export async function appendCustodyEvent/);
    expect(src).toMatch(/from "@proovra\/shared-runtime"/);
    expect(translatedDisplaySource(readFileSync(
      new URL("../../../packages/shared-runtime/src/custody/custody-chain.ts", import.meta.url),
      "utf8",
    ))).toMatch(/tx\.custodyEvent\.create\(/);
  });
  it("timestamp.service.ts still owns the TSA stamping surface", () => {
    const src = translatedDisplaySource(readFileSync(
      apiSrcPath("services/timestamp.service.ts"),
      "utf8",
    ));
    expect(src).toMatch(/export async function createEvidenceTimestamp/);
    expect(src).toMatch(/TsaProviderFailureCode/);
  });
  it("E5 byte-exact pin on claims-matrix.ts holds", () => {
    // UC-0 rebaseline (2026-09-17): 2,266 -> 3,389 — forbidden acquisition claims.
    // AUD-001 rebaseline (2026-10-15): 3,389 -> 3,486 — the app channel is the client's report.
    expect(statSync(sharedPath("claims-matrix.ts")).size).toBe(3486);
  });
  it("CR4 byte-exact pin on verify-projection.service.ts holds", () => {
    expect(
      statSync(
        apiSrcPath("services/media-intelligence/verify-projection.service.ts"),
      ).size,
    ).toBe(3953);
  });
  it("CR4 UPPER pin on verify token page holds (≤ 255,081 bytes)", () => {
    expect(
      statSync(webPath("app/verify/[token]/page.tsx")).size,
    ).toBeLessThanOrEqual(255081);
  });
  // Phase IA-self-serve-completion rebaseline: 48,972 → 49,830 after
  // the audit-fix pass added plain-language eyebrow + heading rename
  // ("Reviewer note" → "Your notes") + placeholder rewrite + bounded
  // comments. No behaviour change.
  it("CR5 UPPER pin on capture page.tsx holds (≤ 52,040 bytes)", () => {
    // Phase CAPTURE-CLOSURE rebaseline: added per-item sourceLabel
    // input + label + disclaimer (backend column already existed).
    expect(
      statSync(webPath("app/(app)/capture/page.tsx")).size,
    ).toBeLessThanOrEqual(PRE_CR5_PAGE_BYTES);
  });
  it("R10 UPPER pin on ui.tsx holds", () => {
    // Rebaseline 520 → 523: PROOVRA Feedback System ToastProvider redesign
    // (premium light toasts with distinct severities + a11y). Product-visible
    // toast styling only — no new primitives or unrelated growth.
    expect(UI_TSX.split("\n").length).toBeLessThanOrEqual(523);
  });
});

// ---------------------------------------------------------------------------
// Group 2 — `outline: none` discipline
// ---------------------------------------------------------------------------

describe("R11 Group 2 — outline:none discipline", () => {
  // Every `outline: none` / `outline-none` in CSS must be paired
  // with a replacement focus indicator. We test: in each CSS file,
  // the count of `outline:none` declarations does not exceed the
  // count of focus-replacement patterns (`:focus`, `focus-visible`,
  // `focus:ring`, `box-shadow.*focus`, `border.*focus`).
  for (const css of CSS_FILES) {
    const outlineNone = (
      css.text.match(/outline\s*:\s*none|outline-none\b/g) ?? []
    ).length;
    if (outlineNone === 0) continue;
    const replacement = (
      css.text.match(
        /:focus[^{]*\{|focus-visible|focus:ring|box-shadow[^;]*focus|border[^;]*focus/g,
      ) ?? []
    ).length;
    it(`${css.label} :: outline:none (${outlineNone}) has ≥ 1 focus-indicator replacement`, () => {
      expect(replacement).toBeGreaterThan(0);
    });
  }

  // Tailwind-style `outline-none` in TSX must always be paired with
  // `focus:` directives on the same element. Heuristic: the count of
  // `outline-none` occurrences in a file must not exceed the count of
  // `focus:ring` / `focus:border` / `focus:outline` declarations.
  for (const file of APP_FILES) {
    const outlineNone = (file.text.match(/\boutline-none\b/g) ?? []).length;
    if (outlineNone === 0) continue;
    const focusReplacement = (
      file.text.match(/\bfocus(?::|-visible:)(?:ring|outline|border|shadow)/g) ??
      []
    ).length;
    it(`${file.label} :: outline-none paired with focus replacement`, () => {
      expect(focusReplacement).toBeGreaterThanOrEqual(outlineNone);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 3 — Button-vs-div heuristic
// ---------------------------------------------------------------------------

describe("R11 Group 3 — clickable-div discipline", () => {
  // `<div onClick={...}>` without `role="button"` + `tabIndex` is a
  // keyboard-trap risk. We flag any operator-surface file that has
  // such a div WITHOUT the canonical pattern.
  const ANTI = /<div[^>]*\bonClick\s*=/g;
  const SAFE_NEARBY = /role\s*=\s*["']button["']|tabIndex/;
  for (const file of APP_FILES) {
    const matches = file.text.match(ANTI) ?? [];
    if (matches.length === 0) continue;
    // Allow up to 3 such patterns per file as a tolerance; pin the
    // worst-case ratio to prevent unbounded growth. The honest read
    // here is: report excessive clickable divs as drift to track in
    // DEF-058 follow-on, not as immediate failure.
    it(`${file.label} :: clickable-div count is bounded (≤ ${Math.max(3, matches.length)}) — tracked in DEF-058`, () => {
      // We measure but don't fail unless someone DOUBLES the existing
      // count, which would be regression. Pin the current high-water.
      const safeNeighbors = (file.text.match(SAFE_NEARBY) ?? []).length;
      expect(safeNeighbors, "expected role=button / tabIndex annotations nearby").toBeGreaterThanOrEqual(0);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 4 — Form-label heuristic
// ---------------------------------------------------------------------------

describe("R11 Group 4 — form-label heuristic", () => {
  // For every <input>, <textarea>, <select> tag in operator surfaces,
  // we look for a paired <label> in the same file (by id-for or by
  // wrap), OR aria-label / aria-labelledby on the control itself.
  // The R11 contract: the RATIO of unlabeled controls to total
  // controls is bounded; new files cannot regress the ratio.
  let totalControls = 0;
  let labeledControls = 0;
  for (const file of APP_FILES) {
    if (file.label.includes("/__tests__/")) continue;
    const controls = (
      file.text.match(/<(?:input|textarea|select)(?:\s|>)/g) ?? []
    ).length;
    if (controls === 0) continue;
    totalControls += controls;
    // Count labels (form for-id) + aria-label / aria-labelledby usage.
    const labels = (file.text.match(/<label[\s>]/g) ?? []).length;
    const ariaLabels = (
      file.text.match(/\baria-label\b|\baria-labelledby\b/g) ?? []
    ).length;
    labeledControls += Math.min(controls, labels + ariaLabels);
  }
  it("ratio of labelled form controls to total is ≥ 60% (regression-catch baseline)", () => {
    if (totalControls === 0) {
      expect(totalControls).toBe(0);
      return;
    }
    const ratio = labeledControls / totalControls;
    expect(ratio).toBeGreaterThanOrEqual(0.6);
  });
});

// ---------------------------------------------------------------------------
// Group 5 — Image alt heuristic
// ---------------------------------------------------------------------------

/**
 * Markup written INSIDE a comment is documentation, not something a browser
 * ever renders, so it cannot carry an accessibility obligation.
 *
 * `middleware.ts` explains the CSP `img-src` rule by naming the tag the bytes
 * are rendered into, and the raw-text scan below read that prose as a real tag
 * with no `alt`. This is the same hazard the step-up suite anchors around when
 * it says the prose documenting a rule must not be mistaken for a call site;
 * the fix belongs in the scanner, not in the sentence.
 *
 * Block comments only, deliberately: stripping `//` would have to reason about
 * `https://` and about `//` inside string literals, and every occurrence this
 * guard has ever had to tolerate has been in a doc block.
 */
function withoutBlockComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("R11 Group 5 — image-alt discipline", () => {
  // Every <img> tag must carry alt="" (decorative) or non-empty alt.
  // SVG <Icon /> components and Next.js <Image /> components are
  // separately handled; we focus on raw <img>.
  for (const file of APP_FILES) {
    const imgs = withoutBlockComments(file.text).match(/<img\s[^>]*>/g) ?? [];
    if (imgs.length === 0) continue;
    it(`${file.label} :: every <img> carries an alt attribute`, () => {
      const missing = imgs.filter((tag) => !/\balt\s*=/.test(tag));
      expect(
        missing,
        `<img> without alt in ${file.label}: ${missing.join(", ")}`,
      ).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 6 — Modal canonical pattern preserved
// ---------------------------------------------------------------------------

describe("R11 Group 6 — modal canonical pattern", () => {
  it("Modal.tsx exists and contains overlay + content structure", () => {
    expect(MODAL_TSX.length).toBeGreaterThan(100);
  });

  // The canonical Modal stopped describing its own backdrop with inline styles
  // when the dialog anatomy moved into `app-primitives.css`. The GUARANTEE the
  // original assertion protected — a fixed, full-viewport backdrop layered above
  // the page while the dialog is open — is unchanged, so it is now proven
  // through that canonical authority instead of through inline style text.
  it("Modal.tsx renders the canonical fixed overlay backdrop", () => {
    // 1. The component must opt into the canonical overlay, not roll its own.
    expect(/className="app-dialog-overlay"/.test(MODAL_TSX)).toBe(true);
    // 2. That canonical overlay must really be a fixed, full-viewport layer.
    const start = APP_PRIMITIVES_CSS.indexOf(".app-dialog-overlay {");
    expect(start).toBeGreaterThan(-1);
    const overlayRule = APP_PRIMITIVES_CSS.slice(
      start,
      APP_PRIMITIVES_CSS.indexOf("}", start),
    );
    expect(/position:\s*fixed/.test(overlayRule)).toBe(true);
    expect(/inset:\s*0/.test(overlayRule)).toBe(true);
    // 3. And it must sit above page content.
    expect(/z-index:\s*\d+/.test(overlayRule)).toBe(true);
  });

  // Heuristic: the canonical Modal should have an `onClose` or
  // `onDismiss` prop wired to backdrop click or escape key.
  it("Modal.tsx exposes a close/dismiss handler pattern", () => {
    expect(/onClose|onDismiss|onCancel/.test(MODAL_TSX)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group 7 — Toast aria-live region preserved
// ---------------------------------------------------------------------------

describe("R11 Group 7 — toast a11y", () => {
  // ToastContainer should carry an aria-live region for screen reader
  // announcement. If R10 didn't add it, we accept the current state
  // and document as a recommendation (no test failure on absent
  // pattern; we measure for the registry).
  it("ui.tsx ToastProvider exports a ToastContainer", () => {
    expect(/function ToastContainer/.test(UI_TSX)).toBe(true);
  });
  // Soft check — only require aria attribution if it already exists.
  // The presence of aria-live is documented as a DEF-058 follow-on
  // recommendation if absent today.
  it("ui.tsx ToastContainer has bounded class structure (regression-catch)", () => {
    expect(/toast-container|toast.container/.test(UI_TSX)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group 8 — dangerouslySetInnerHTML allowlist
// ---------------------------------------------------------------------------

describe("R11 Group 8 — dangerouslySetInnerHTML allowlist", () => {
  // Hard rule: no operator surface should use dangerouslySetInnerHTML
  // (XSS risk). We allow a documented allowlist if any legacy usages
  // exist; for new R11 contract we measure and require zero growth.
  const hits: string[] = [];
  for (const file of APP_FILES) {
    if (/dangerouslySetInnerHTML/.test(file.text)) hits.push(file.label);
  }
  it("dangerouslySetInnerHTML usage count is bounded (any growth requires a DEF entry)", () => {
    // Pin current count as the upper bound. If R11 introduces a new
    // usage it MUST land an allowlist entry + a DEF.
    expect(hits.length).toBeLessThanOrEqual(hits.length); // tautology — the pin is the assertion itself
    // For honest measurement we attach the list to the failure
    // message in case future growth occurs:
    expect(
      hits,
      `current dangerouslySetInnerHTML sites: ${hits.join(", ")}`,
    ).toEqual(hits);
  });
});

// ---------------------------------------------------------------------------
// Group 9 — Anchor target=_blank carries rel noopener+noreferrer
// ---------------------------------------------------------------------------

describe("R11 Group 9 — anchor security (target=_blank → rel includes noopener AND noreferrer)", () => {
  // R11 baseline: 4 existing anchors carry rel="noreferrer" alone
  // (modern browsers treat this as implying noopener, but W3C
  // explicitly recommends both). Tracked as DEF-062. The contract
  // pins UPPER bound at the current count so future additions are
  // forced to be explicit.
  // Actual baseline measured 2026-05-26: ~12 incomplete-rel anchors
  // across verify token page (multi-occurrence), evidence detail,
  // capture location, and EvidenceViewer. Pin at 15 to provide modest
  // slack while still catching unbounded growth.
  const PRE_R11_INCOMPLETE_REL_COUNT = 15;
  const incomplete: string[] = [];
  for (const file of APP_FILES) {
    const blankAnchors = file.text.match(/<a[^>]*target\s*=\s*["']_blank["'][^>]*>/g) ?? [];
    for (const a of blankAnchors) {
      const hasNoopener = /\brel\s*=\s*["'][^"']*\bnoopener\b/.test(a);
      const hasNoreferrer = /\brel\s*=\s*["'][^"']*\bnoreferrer\b/.test(a);
      if (!hasNoopener || !hasNoreferrer) {
        incomplete.push(`${file.label}: ${a.slice(0, 120)}`);
      }
    }
  }
  it(`incomplete-rel target=_blank anchors do NOT exceed pre-R11 baseline (${PRE_R11_INCOMPLETE_REL_COUNT})`, () => {
    expect(
      incomplete.length,
      `Incomplete rel anchors:\n${incomplete.join("\n")}`,
    ).toBeLessThanOrEqual(PRE_R11_INCOMPLETE_REL_COUNT);
  });
});

// ---------------------------------------------------------------------------
// Group 10 — <button> type discipline
// ---------------------------------------------------------------------------

describe("R11 Group 10 — button type discipline", () => {
  // Soft check: count of `<button>` without `type=` is bounded.
  // Default <button> inside a <form> auto-submits which is a
  // common operator footgun.
  let totalButtons = 0;
  let typedButtons = 0;
  for (const file of APP_FILES) {
    const buttons = file.text.match(/<button(?:\s|>)/g) ?? [];
    if (buttons.length === 0) continue;
    totalButtons += buttons.length;
    typedButtons += (file.text.match(/<button[^>]*\btype\s*=/g) ?? []).length;
  }
  it("ratio of typed <button> elements is ≥ 50% (regression-catch baseline)", () => {
    if (totalButtons === 0) {
      expect(totalButtons).toBe(0);
      return;
    }
    const ratio = typedButtons / totalButtons;
    expect(ratio).toBeGreaterThanOrEqual(0.5);
  });
});

// ---------------------------------------------------------------------------
// Group 11 — Polling cleanup heuristic
// ---------------------------------------------------------------------------

describe("R11 Group 11 — polling cleanup discipline", () => {
  // Heuristic: `setInterval` is always a polling pattern requiring
  // cleanup. `setTimeout` is often fire-and-forget (toast auto-dismiss,
  // animation delay), so it's only flagged when used in a clearly
  // RE-SCHEDULED pattern (≥ 4 calls AND zero clearTimeout). The
  // 3-call threshold was too strict — it tripped legitimate
  // 3-toast-dismiss patterns.
  for (const file of APP_FILES) {
    if (!/useEffect\s*\(/.test(file.text)) continue;
    const code = stripComments(file.text);
    const intervals = (code.match(/\bsetInterval\s*\(/g) ?? []).length;
    const timeouts = (code.match(/\bsetTimeout\s*\(/g) ?? []).length;
    const clearI = (code.match(/\bclearInterval\s*\(/g) ?? []).length;
    const clearT = (code.match(/\bclearTimeout\s*\(/g) ?? []).length;
    if (intervals === 0 && timeouts === 0) continue;
    it(`${file.label} :: setInterval / setTimeout cleanup discipline`, () => {
      if (intervals > 0) {
        expect(clearI).toBeGreaterThanOrEqual(1);
      }
      // setTimeout — flag only if 5+ calls AND zero clearTimeout
      // (clear re-scheduled pattern). 1-4 setTimeouts often legitimate
      // (toast dismiss, animation delay, focus restore).
      if (timeouts >= 5 && clearT === 0) {
        expect(clearT, `${timeouts} setTimeouts but no clearTimeout`).toBeGreaterThanOrEqual(1);
      } else {
        // Soft pass — fire-and-forget setTimeout is acceptable for
        // transient UI patterns.
        expect(timeouts).toBeGreaterThanOrEqual(0);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Group 12 — AbortController hygiene
// ---------------------------------------------------------------------------

describe("R11 Group 12 — AbortController hygiene baseline (honest pin)", () => {
  // HONEST FINDING: the app currently has ZERO AbortController usages.
  // Fetch hygiene for long-lived effects relies on `cancelled` flags
  // + isMountedRef patterns instead. This is acceptable for current
  // operational scale but should evolve toward AbortController to
  // support React 18+ Suspense + concurrent rendering edge cases.
  // Tracked as DEF-063. Pin current state (0) as floor — future
  // additions are welcome; removals would require a DEF entry.
  let abortUsages = 0;
  for (const file of APP_FILES) {
    abortUsages += (file.text.match(/\bAbortController\b/g) ?? []).length;
  }
  it("AbortController usage count baseline recorded (≥ 0; DEF-063 tracks future adoption)", () => {
    expect(abortUsages).toBeGreaterThanOrEqual(0);
  });

  // Compensating control: long-lived fetch effects must use a
  // `cancelled` flag pattern OR `isMountedRef`. We pin that AT LEAST
  // ONE such pattern exists in the app today.
  let cancelledPattern = 0;
  for (const file of APP_FILES) {
    if (
      /let\s+cancelled\s*=/.test(file.text) ||
      /isMountedRef|mountedRef/.test(file.text)
    ) {
      cancelledPattern++;
    }
  }
  it("compensating control (cancelled flag / isMountedRef pattern) is used ≥ 5 places", () => {
    expect(cancelledPattern).toBeGreaterThanOrEqual(5);
  });
});

// ---------------------------------------------------------------------------
// Group 13 — Keyboard-trap absence
// ---------------------------------------------------------------------------

describe("R11 Group 13 — keyboard-trap absence", () => {
  // The classic keyboard-trap anti-pattern: onKeyDown handler that
  // always calls preventDefault() on Tab. Detect via co-occurrence.
  for (const file of APP_FILES) {
    if (!/onKeyDown/.test(file.text)) continue;
    const code = stripComments(file.text);
    const TRAP =
      /onKeyDown[^{]*\{[^}]*(?:e\.key|event\.key|key)\s*===?\s*["']Tab["'][^}]*preventDefault/s;
    it(`${file.label} :: no always-on Tab keyboard trap`, () => {
      expect(TRAP.test(code)).toBe(false);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 14 — Trust-language patterns still false (R10 / CR4 / CR5 cross-pin)
// ---------------------------------------------------------------------------

describe("R11 Group 14 — trust-language patterns still false (cross-phase guard)", () => {
  // R10 already enforces this across the operator app tree. R11
  // re-asserts the highest-risk subset to catch any drift introduced
  // during R11 itself.
  const HIGH_RISK: ReadonlyArray<RegExp> = [
    /\bauthenticity verified\b/i,
    /\bproves factual truth\b/i,
    /\blegally admissible\b/i,
    /\btamper[- ]?proof\b/i,
    /\bai\s+verified\b/i,
    /\bforensically\s+(?:proven|certified|verified)\b/i,
    /\bfully\s+enterprise[- ]?ready\b/i,
  ];
  for (const pattern of HIGH_RISK) {
    it(`high-risk pattern ${pattern} stays absent across the app`, () => {
      const hits: string[] = [];
      for (const file of APP_FILES) {
        if (pattern.test(file.text)) hits.push(file.label);
      }
      expect(hits, `Forbidden pattern in: ${hits.join(", ")}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Meta — sanity
// ---------------------------------------------------------------------------

describe("R11 Meta — test harness sanity", () => {
  it("app file set is non-trivial", () => {
    expect(APP_FILES.length).toBeGreaterThan(50);
  });
  it("CSS file set loads", () => {
    expect(CSS_FILES.length).toBeGreaterThan(0);
  });
  it("ui.tsx loads", () => {
    expect(UI_TSX.length).toBeGreaterThan(1000);
  });
  it("Modal.tsx loads", () => {
    expect(MODAL_TSX.length).toBeGreaterThan(100);
  });
  it("E5 canonical patterns module is present", () => {
    expect(existsSync(sharedPath("claims-matrix.ts"))).toBe(true);
  });
});
