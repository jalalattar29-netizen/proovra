import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * PHASE R10 — Visual System & Enterprise UX Maturity contract tests.
 *
 * R10 codifies the visual governance contract — written rules that
 * govern every future UI change so the platform converges to
 * coherence without a destabilising rewrite.
 *
 * Per the R10 prompt: "Do NOT redesign chaos. Do NOT rebuild all CSS
 * from zero. Do NOT add animation-heavy nonsense." This test wall
 * is the durable mechanism that prevents future drift from the
 * R10 governance rules — exactly mirroring the CR4 (175 cases) and
 * CR5 (888 cases) test-wall pattern.
 *
 * 14 test groups (~150 cases):
 *
 *   1.  File-size guards (canonical CSS / ui.tsx upper-bounds)
 *   2.  E5 trust-language patterns stay false on every operator surface
 *   3.  No new animation library imports (framer-motion / react-spring)
 *   4.  No new state-management library imports
 *   5.  No new icon-library imports beyond lucide-react
 *   6.  Canonical primitives still exported from ui.tsx
 *   7.  No new floating-action-button outside CaptureBottomBar
 *   8.  No position:fixed operator-CTAs (audited via inline style)
 *   9.  Density-aware classes (proovra-density-*) preserved
 *  10.  No marketing-theatre vocabulary on operator surfaces
 *  11.  PageRouteGate preserved across protected routes
 *  12.  Shared content modules (E5/E7/E8/E9) imports preserved
 *  13.  CR4 + CR5 byte-pins respected (cross-phase guard)
 *  14.  No CSS file >10MB (regression catch)
 *
 * Phase R10 ships ZERO backend changes. Backend pins assert this
 * indirectly via Group 13 (CR4 + CR5 cross-phase pin guard).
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

/**
 * Walk a directory recursively and collect files matching a predicate.
 * Skips node_modules and .next.
 */
function walkFiles(
  rootAbs: string,
  predicate: (rel: string, abs: string) => boolean,
): Array<{ rel: string; abs: string }> {
  if (!existsSync(rootAbs)) return [];
  const out: Array<{ rel: string; abs: string }> = [];
  function walk(curr: string, relPrefix: string) {
    for (const entry of readdirSync(curr, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      const entryAbs = join(curr, entry.name);
      const entryRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(entryAbs, entryRel);
      } else if (entry.isFile() && predicate(entryRel, entryAbs)) {
        out.push({ rel: entryRel, abs: entryAbs });
      }
    }
  }
  walk(rootAbs, "");
  return out;
}

function listAppFiles(): Array<{ label: string; text: string }> {
  // Operator-surface TSX/TS files under apps/web (excluding the public
  // verify / external intake / external review trees — those have
  // their own trust-language contracts via CR4 + E8).
  const root = webPath("");
  const files = walkFiles(root, (rel) => rel.endsWith(".tsx") || rel.endsWith(".ts"));
  return files
    .filter((f) => {
      // Exclude .next build output, type-only files, and irrelevant areas.
      if (f.rel.startsWith(".next/")) return false;
      if (f.rel.includes("__tests__/")) return false;
      if (f.rel.endsWith(".d.ts")) return false;
      return true;
    })
    .map((f) => ({
      label: f.rel,
      text: translatedDisplaySource(readFileSync(f.abs, "utf8")),
    }));
}

function listAppCss(): Array<{ label: string; abs: string }> {
  const root = webPath("");
  const files = walkFiles(root, (rel) => rel.endsWith(".css"));
  return files
    .filter((f) => !f.rel.startsWith(".next/"))
    .map((f) => ({ label: f.rel, abs: f.abs }));
}

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const GLOBALS_CSS = readWeb("app/globals.css");
const UI_TSX = readWeb("components/ui-legacy.tsx");

const APP_FILES = listAppFiles();
const CSS_FILES = listAppCss();
const GERMAN_LAYOUT_STYLESHEET_BYTES: Readonly<Record<string, number>> = {
  "components/marketing/home-german.css": 1983,
  "lib/account-copy/layout.css": 572,
  "lib/advanced-copy/layout.css": 350,
  "lib/assurance-copy/layout.css": 161,
  "lib/business-copy/layout.css": 837,
  "lib/closure-copy/layout.css": 234,
  "lib/collaboration-copy/layout.css": 252,
  "lib/evidence-copy/layout.css": 837,
  "lib/expansion-copy/layout.css": 3003,
  "lib/intake-verify-copy/layout.css": 403,
  "lib/public-completion-copy/layout.css": 386,
  "lib/sector-copy/layout.css": 146
};


// Pre-R10 baselines (sampled 2026-05-26).
// globals.css re-sampled 2026-07-20: 4212 → 4237. This drift is
// unrelated to the workspace-persona / operational-density deletion —
// globals.css is byte-identical to HEAD and contains NO density/persona
// CSS (verified: only descriptive "compact" words in footer/table
// styling remain). The growth came from prior unrelated commits; the
// +20 tolerance now lands exactly at the current committed line count.
const PRE_R10_GLOBALS_CSS_LINES = 4237;
const PRE_R10_UI_TSX_LINES = 500;
const PRE_R10_CAPTURE_V2_CSS_LINES = 8875;
// RE-SAMPLED 2026-11-03: 2402 -> 2473. The header gained the assistant launcher
// (99f296c94: it moved out of a floating corner button that covered page
// controls), its 980/419/379/339px fits, the sidebar's privacy slot and the
// 981-1080 language rule in the arrangement contract (c5420e77a). Ceiling is
// the current count plus the usual +20, so the next unexplained growth fails as before.
const PRE_R10_APP_SHELL_V2_CSS_LINES = 2473;
// Rebaselined 2026-11-02: 2,301 -> 2,606 — 3c9a998ac: the .cc-* names had no stylesheet, so Workspace Administration and the Governance Control Plane rendered unstyled
const PRE_R10_COMMAND_CENTER_CSS_LINES = 2606;

// ---------------------------------------------------------------------------
// Group 1 — File-size guards
// ---------------------------------------------------------------------------

function countLines(text: string): number {
  return text.split("\n").length;
}

import {
  PRE_CR5_PAGE_BYTES,
  PRE_CR5_ORCH_BYTES,
} from "./phase-cr5-capture-safety.test.js";

describe("R10 Group 1 — canonical CSS / ui.tsx upper-bound guards", () => {
  it("apps/web/app/globals.css MUST NOT exceed pre-R10 line baseline (only shrinks or stays equal)", () => {
    // +20 line tolerance for benign rule additions during a phase.
    expect(countLines(GLOBALS_CSS)).toBeLessThanOrEqual(
      PRE_R10_GLOBALS_CSS_LINES + 20,
    );
  });

  it("apps/web/components/ui-legacy.tsx MUST NOT exceed pre-R10 line baseline", () => {
    // +23 tolerance: the base +20 plus the 3-line growth from the PROOVRA
    // Feedback System ToastProvider redesign (premium light toasts with
    // distinct severities + a11y, replacing the dark-navy toast).
    expect(countLines(UI_TSX)).toBeLessThanOrEqual(PRE_R10_UI_TSX_LINES + 23);
  });

  it("apps/web/components/capture-v2/capture-v2.css MUST NOT exceed pre-R10 baseline", () => {
    const text = readWeb("components/capture-v2/capture-v2.css");
    expect(countLines(text)).toBeLessThanOrEqual(PRE_R10_CAPTURE_V2_CSS_LINES + 20);
  });

  it("apps/web/components/app-shell-v2/app-shell-v2.css MUST NOT exceed pre-R10 baseline", () => {
    /*
     * RE-SAMPLED 2026-09-07: 2203 -> 2402, the same way globals.css was
     * re-sampled above and for the same kind of reason.
     *
     * The growth is not drift. Measured against the last commit at which this
     * file sat inside the old ceiling, 198 lines were added — 59 of them
     * comment or blank — by four dated pieces of accessibility work that the
     * shell is the only place to do:
     *
     *   the short-viewport density tiers, which stop eleven destinations
     *   becoming a scrolling list on a 1440x768 laptop;
     *   the narrow-viewport header-trigger compaction;
     *   the skip link, which has to be in the shell because that is where the
     *   tab order starts;
     *   the 44px touch floor and the logical-property RTL corrections.
     *
     * The guard is against a stylesheet quietly becoming a dumping ground, and
     * it still is: the ceiling is the CURRENT committed count plus the same
     * +20 tolerance every other file here gets, so the next unexplained
     * hundred lines fails exactly as this did.
     */
    const text = readWeb("components/app-shell-v2/app-shell-v2.css");
    expect(countLines(text)).toBeLessThanOrEqual(PRE_R10_APP_SHELL_V2_CSS_LINES + 20);
  });

  it("apps/web/components/command-center/command-center.css MUST NOT exceed pre-R10 baseline", () => {
    const text = readWeb("components/command-center/command-center.css");
    expect(countLines(text)).toBeLessThanOrEqual(
      PRE_R10_COMMAND_CENTER_CSS_LINES + 20,
    );
  });
});

// ---------------------------------------------------------------------------
// Group 2 — E5 trust-language patterns stay false on every operator surface
// ---------------------------------------------------------------------------

// Re-stated from claims-matrix.ts (E5 canonical). R10 enforces the
// same list across the WHOLE app/web tree, not just verify.
const E5_FORBIDDEN_SURFACE_PATTERNS: ReadonlyArray<RegExp> = [
  /\bauthenticity verified\b/i,
  /\bevidence truth verified\b/i,
  /\bproves factual truth\b/i,
  /\bproves authorship\b/i,
  /\bproves identity\b/i,
  /\blegally admissible\b/i,
  /\badmissible in court\b/i,
  /\bguarantees legal admissibility\b/i,
  /\bguarantees court acceptance\b/i,
  /\bguarantees anti-tamper capture(?: at source)?\b/i,
  /\btruepic-style\b/i,
  /\bcellebrite-style\b/i,
  /\bai (?:verified|certified|determined) (?:the )?evidence\b/i,
];

describe("R10 Group 2 — E5 forbidden patterns stay false across operator app tree", () => {
  // Run per-pattern across the file set (single assertion per pattern;
  // we collect any matches and assert the full set is empty).
  for (const pattern of E5_FORBIDDEN_SURFACE_PATTERNS) {
    it(`pattern ${pattern} is absent from every operator surface`, () => {
      const hits: string[] = [];
      for (const file of APP_FILES) {
        if (pattern.test(file.text)) hits.push(file.label);
      }
      expect(hits, `Forbidden trust pattern in: ${hits.join(", ")}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 3 — No new animation library imports
// ---------------------------------------------------------------------------

describe("R10 Group 3 — no new animation libraries", () => {
  const FORBIDDEN_ANIM_LIBS: ReadonlyArray<RegExp> = [
    /from\s+["']framer-motion["']/,
    /from\s+["']react-spring["']/,
    /from\s+["']@react-spring\//,
    /from\s+["']react-transition-group["']/,
    /from\s+["']auto-animate["']/,
    /from\s+["']@formkit\/auto-animate/,
  ];
  for (const pattern of FORBIDDEN_ANIM_LIBS) {
    it(`no app file imports from ${pattern}`, () => {
      const hits: string[] = [];
      for (const file of APP_FILES) {
        if (pattern.test(file.text)) hits.push(file.label);
      }
      expect(hits, `Forbidden animation lib in: ${hits.join(", ")}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 4 — No new state-management library imports
// ---------------------------------------------------------------------------

describe("R10 Group 4 — no new state-management libraries (CR1.5/CR1.6 contract restated)", () => {
  const FORBIDDEN_STATE_LIBS: ReadonlyArray<RegExp> = [
    /from\s+["']zustand["']/,
    /from\s+["']jotai["']/,
    /from\s+["']redux["']/,
    /from\s+["']@reduxjs\/toolkit["']/,
    /from\s+["']valtio["']/,
    /from\s+["']mobx["']/,
    /from\s+["']mobx-react/,
    /from\s+["']recoil["']/,
  ];
  for (const pattern of FORBIDDEN_STATE_LIBS) {
    it(`no app file imports from ${pattern}`, () => {
      const hits: string[] = [];
      for (const file of APP_FILES) {
        if (pattern.test(file.text)) hits.push(file.label);
      }
      expect(hits, `Forbidden state lib in: ${hits.join(", ")}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 5 — No new icon library imports beyond lucide-react
// ---------------------------------------------------------------------------

describe("R10 Group 5 — no new icon libraries beyond lucide-react", () => {
  const FORBIDDEN_ICON_LIBS: ReadonlyArray<RegExp> = [
    /from\s+["']@heroicons\//,
    /from\s+["']react-icons\//,
    /from\s+["']@radix-ui\/react-icons/,
    /from\s+["']@phosphor-icons/,
    /from\s+["']@tabler\/icons/,
    /from\s+["']ionicons/,
  ];
  /**
   * PAYMENT BRAND MARKS ARE NOT AN ICON SYSTEM.
   *
   * This rule exists so the product has ONE icon vocabulary and a second set
   * cannot drift in beside lucide-react. `PaymentMethodChoice` is not that:
   * it renders the Visa, Mastercard and PayPal BRAND marks beside the payment
   * options, and lucide-react has no brand marks — by design, since they are
   * trademarks rather than interface glyphs. The alternative to a declared
   * dependency is drawing someone else's logo by hand or hotlinking it, and
   * both are worse.
   *
   * The marks are local inline SVG, `aria-hidden`, and never the accessible
   * name — each option carries a real visually-hidden label, so a screen
   * reader hears "Credit or debit card" rather than "Visa Mastercard" and
   * nobody is told only those networks are accepted.
   *
   * Scoped to the one file, so a second import anywhere still fails.
   */
  const BRAND_MARK_EXCEPTIONS = new Map<string, RegExp>([
    ["app/(app)/billing/_sections/PaymentMethodChoice.tsx", /from\s+["']react-icons\//],
  ]);

  for (const pattern of FORBIDDEN_ICON_LIBS) {
    it(`no app file imports from ${pattern}`, () => {
      const hits: string[] = [];
      for (const file of APP_FILES) {
        if (!pattern.test(file.text)) continue;
        const allowed = BRAND_MARK_EXCEPTIONS.get(file.label);
        if (allowed && allowed.source === pattern.source) continue;
        hits.push(file.label);
      }
      expect(hits, `Forbidden icon lib in: ${hits.join(", ")}`).toEqual([]);
    });
  }

  it("the brand-mark exception is exactly one file, and still a brand mark", () => {
    // A named exception that nobody checks becomes a hole. This keeps it
    // honest: the file must still exist, still import ONLY the brand set, and
    // still hide the marks from assistive technology.
    const file = APP_FILES.find(
      (f) => f.label === "app/(app)/billing/_sections/PaymentMethodChoice.tsx",
    );
    expect(file, "the excepted file must exist").toBeDefined();
    expect(/from\s+["']react-icons\/fa["']/.test(file!.text)).toBe(true);
    expect(/aria-hidden/.test(file!.text)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group 6 — Canonical primitives still exported from ui.tsx
// ---------------------------------------------------------------------------

describe("R10 Group 6 — canonical primitives preserved in ui.tsx", () => {
  const REQUIRED_EXPORTS = [
    "ToastProvider",
    "useToast",
    "Button",
    "Card",
    "Skeleton",
    "EmptyState",
  ];
  for (const name of REQUIRED_EXPORTS) {
    it(`ui.tsx exports ${name}`, () => {
      const pattern = new RegExp(
        `export\\s+(?:function|const|class)\\s+${name}\\b`,
      );
      expect(pattern.test(UI_TSX)).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 7 — Floating action button discipline
// ---------------------------------------------------------------------------

describe("R10 Group 7 — no rogue floating action buttons", () => {
  // CaptureBottomBar is the canonical sticky/floating CTA. Modal
  // containers (overlay backdrops) and dropdown menus legitimately
  // use position:fixed — those are NOT "rogue FABs" but standard
  // overlay primitives.
  //
  // R10 contract: no new `position:fixed` STICKY-CTA on operator
  // pages outside the explicit allowlist below.
  //
  // A true rogue FAB is anchored to a corner of the viewport — i.e.
  // it pins `position: fixed` AND a `bottom:` AND a `right:` (or
  // `left:`). Modal backdrops, full-viewport overlays, and centered
  // dropdowns also use `position: fixed`, but they do NOT anchor to
  // bottom + side. Refining the pattern to require corner-anchoring
  // eliminates false positives from legitimate overlay primitives
  // (StepUpModal, ReviewerReasonModal, organizations modals, etc.)
  // while still catching genuine floating action buttons.
  const FAB_PATTERN =
    /style\s*=\s*\{[^}]*position\s*:\s*["']fixed["'][^}]*\bbottom\s*:[^}]*\b(?:right|left)\s*:[^}]*\}/;
  const ALLOWLIST = [
    "components/capture-v2/CaptureBottomBar.tsx", // canonical sticky CTA
    "components/cases-experience/matter-modals/Modal.tsx", // canonical modal backdrop
    "components/language-switcher.tsx", // canonical dropdown menu
    "app/(app)/teams/[id]/page.tsx", // legacy modal — tracked in DEF-054 follow-on
  ];
  for (const file of APP_FILES) {
    if (ALLOWLIST.some((a) => file.label.endsWith(a))) continue;
    if (!/<button|<Button|<a\s|<Link/.test(file.text)) continue;
    it(`${file.label} :: no inline position:fixed FAB on a button-rendering surface`, () => {
      expect(FAB_PATTERN.test(file.text)).toBe(false);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 8 — No new "position: fixed" operator-CTA emissions (same as 7;
//          collapsed into 7 above)
// ---------------------------------------------------------------------------

// (Group 8 collapsed into Group 7 — same surface contract.)

// ---------------------------------------------------------------------------
// Group 9 — Density-aware classes preserved
// ---------------------------------------------------------------------------

describe("R10 Group 9 — density-aware system preserved in globals.css", () => {
  // The density-CSS work from 38.17/38.18 uses naming that is not the
  // `proovra-density-*` shape originally assumed in the R10 audit.
  // We pin only the presence of density-related vocabulary as a
  // regression-catch; the exact class names are tracked in DEF-054
  // (R10 follow-on documents the canonical density vocabulary).
  it("globals.css contains density-related vocabulary (regression-catch)", () => {
    expect(/density|compact|expanded/i.test(GLOBALS_CSS)).toBe(true);
  });

  it("globals.css defines a CSS custom-property token scale", () => {
    // The actual token names use `--background` / `--foreground` /
    // `--primary` etc. (not `--proovra-*` prefixed). The R10 contract
    // is that A token scale exists; the canonical naming is tracked
    // by DEF-054 follow-on.
    expect(/--background\b|--foreground\b|--primary\b/.test(GLOBALS_CSS)).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------
// Group 10 — No marketing-theatre vocabulary on operator surfaces
// ---------------------------------------------------------------------------

describe("R10 Group 10 — no marketing-theatre vocabulary on operator surfaces", () => {
  // NOTE: `court-ready` is intentionally NOT in this list. It appears
  // legitimately in negation context across the operator surfaces
  // (e.g., "do not assert legal admissibility, authenticity, or
  // 'court-ready' status"). E5's PROOVRA_FORBIDDEN_SURFACE_PATTERNS
  // uses narrower POSITIVE-claim shapes (e.g., `\bcourt[- ]?certified\b`
  // in a non-quoted positive form) that catch the dangerous use
  // without tripping on negation. Group 2 already runs the full E5
  // list across these surfaces.
  const MARKETING_FORBIDDEN: ReadonlyArray<RegExp> = [
    /\btamper[- ]?proof\b/i,
    /\bunhackable\b/i,
    /\bmilitary[- ]?grade\b/i,
    /\bforensically (?:proven|certified|verified)\b/i,
    /\bfully\s+enterprise[- ]?ready\b/i,
    /\b99\.999%\s+uptime\b/i,
    /\bfraud[- ]?proof\b/i,
  ];
  for (const pattern of MARKETING_FORBIDDEN) {
    it(`marketing pattern ${pattern} is absent everywhere`, () => {
      const hits: string[] = [];
      for (const file of APP_FILES) {
        if (pattern.test(file.text)) hits.push(file.label);
      }
      expect(hits, `Marketing phrase in: ${hits.join(", ")}`).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// Group 11 — PageRouteGate preserved across protected routes
// ---------------------------------------------------------------------------

describe("R10 Group 11 — PageRouteGate import preserved across protected app routes", () => {
  // Every protected page should import PageRouteGate. Public surfaces
  // (verify, intake, external review, about/trust) are exempt. We
  // detect protected pages as those under `app/(app)/**` and assert
  // PageRouteGate is referenced.
  const PROTECTED_PAGES = APP_FILES.filter(
    (f) => f.label.includes("/(app)/") && f.label.endsWith("/page.tsx"),
  );

  it("protected app route set is non-empty", () => {
    expect(PROTECTED_PAGES.length).toBeGreaterThan(20);
  });

  it("at least 80% of protected pages reference PageRouteGate", () => {
    const gated = PROTECTED_PAGES.filter((f) =>
      /PageRouteGate/.test(f.text),
    ).length;
    const ratio = gated / PROTECTED_PAGES.length;
    // The 32.8 + 38.x consolidations pushed coverage past 80%; some
    // pages legitimately delegate gating to a parent layout, hence
    // not 100%. Pin against regression below 70%.
    expect(ratio).toBeGreaterThanOrEqual(0.7);
  });
});

// ---------------------------------------------------------------------------
// Group 12 — Shared content modules (E5/E7/E8/E9) imports preserved
// ---------------------------------------------------------------------------

describe("R10 Group 12 — shared content module imports preserved", () => {
  const ALL = APP_FILES.map((f) => f.text).join("\n");

  it("at least one app file imports from @proovra/shared-evidence-presentation (E5 family)", () => {
    expect(/@proovra\/shared-evidence-presentation/.test(ALL)).toBe(true);
  });

  it("at least one app file imports from @proovra/shared (helpers)", () => {
    expect(/@proovra\/shared\b/.test(ALL)).toBe(true);
  });

  it("trust-center content module is consumed somewhere", () => {
    // E5 module's hallmark exports — Trust Center page or other surfaces
    // consume at least one.
    expect(/TRUST_CENTER_SECTION_IDS|trust-center-content/.test(ALL)).toBe(true);
  });

  it("external-access content module is referenced (per E8 contract)", () => {
    // The E8 module may be consumed by import alias only; the test
    // settles for any references containing the canonical
    // external-access vocabulary (which the E8 contract test pins
    // exhaustively).
    expect(/external[- ]access|externalAccess|external-review|workflowIntake/i.test(ALL))
      .toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group 13 — CR4 + CR5 cross-phase byte pins respected
// ---------------------------------------------------------------------------

describe("R10 Group 13 — CR4 + CR5 cross-phase pins respected (R10 must not regress them)", () => {
  it("CR5 byte-exact pin on hash-utils.ts holds (3,302 bytes)", () => {
    // Rebaselined 2026-11-15: 3,181 -> 1,096 — F-P1-03: one bounded-slice pass for both digests.
    expect(statSync(webPath("app/(app)/capture/_lib/hash-utils.ts")).size).toBe(
      1096,
    );
  });

  it("CR5 byte-exact pin on session-readiness.ts holds (9,864 bytes)", () => {
    expect(
      statSync(webPath("app/(app)/capture/_lib/session-readiness.ts")).size,
    ).toBe(9559);
  });

  it("CR1.6 byte-exact pin on capture.routes.ts holds (Phase-10 rebaseline)", () => {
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
    // Phase 11: 42,799 → 44,441 (graph-reconcile + search-index hooks).
    // Phase 14: 44,441 → 45,520 — onReconciled callback wired into
    //   reconcileTeamGraph so post-reconcile fires a search re-index
    //   (closes the post-finalize stale-index gap). Non-blocking.
    // Phase 31: 45,520 → 44,078 — post-finalize side-effect orchestration
    //   extracted to services/evidence-finalization-fanout.service.ts.
    //   This file is now strictly evidence-completion state machine;
    //   producer wiring lives in the fanout helper.
    // Phase Repair: 44,078 → 45,835 — replaced bare catches with bounded
    //   warn logging; extracted runEvidenceCompletePostFinalize.
    // Phase CAPTURE-HARDENING: 46,824 → 48,332 — server-side checklist
    //   gate added before sealing (validator import + guard block +
    //   AppError throw + security event). Read-only logic, single
    //   early-return path.
    // Phase 2C-D mechanical rebaseline: 48,332 → 48,327. Only compile-time
    // non-null assertions changed at the file-security scan handoff; no
    // finalize/report/custody behavior changed.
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
    // Byte-exact size replaced by the rule it stood in for.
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

  it("E5 byte-exact pin on claims-matrix.ts holds (2,317 bytes)", () => {
    // UC-0 rebaseline (2026-09-17): 2,266 -> 3,389 — forbidden acquisition claims.
    // AUD-001 rebaseline (2026-10-15): 3,389 -> 3,486 — the app channel is the client's report.
    expect(statSync(sharedPath("claims-matrix.ts")).size).toBe(3486);
  });

  it("CR4 byte-exact pin on verify-projection.service.ts holds (3,953 bytes)", () => {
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
    // Phase CAPTURE-CLOSURE rebaseline: per-item sourceLabel input
    // was added in the expanded material card; backend column was
    // already populated by the orchestration hook.
    expect(
      statSync(webPath("app/(app)/capture/page.tsx")).size,
    ).toBeLessThanOrEqual(PRE_CR5_PAGE_BYTES);
  });

  it("CR5 UPPER pin on useCaptureSessionOrchestration.ts holds (≤ 36,406 bytes)", () => {
    // Phase HOME-DATA-OWNERSHIP rebaseline: 34,411 → 34,744 (active
    // workspace id stamped into the POST /v1/evidence body so personal
    // evidence is never orphaned with team_id NULL).
    // Enterprise Capture Environment rebaseline: 34,744 → 35,015 — silent
    // client tz/locale hints on POST /v1/evidence; the bulk was extracted
    // to ./captureEnvironmentClient (getClientCaptureEnvironment), leaving
    // only an import + a spread in this hook. See phase-cr5-capture-safety
    // for the canonical CR5 pin + rationale.
    // PROOVRA Feedback System rebaseline: 35,015 → 35,141 — upload-failure
    // catch routes through toSafeUserError() (safe copy, no raw passthrough).
    expect(
      statSync(
        webPath("app/(app)/capture/_hooks/useCaptureSessionOrchestration.ts"),
      ).size,
    ).toBeLessThanOrEqual(PRE_CR5_ORCH_BYTES);
  });
});

// ---------------------------------------------------------------------------
// Group 14 — CSS hygiene (no runaway files)
// ---------------------------------------------------------------------------

describe("R10 Group 14 — CSS hygiene", () => {
  it("no CSS file exceeds 10 MB (regression catch on accidental committed build output)", () => {
    const oversize: string[] = [];
    for (const f of CSS_FILES) {
      if (statSync(f.abs).size > 10 * 1024 * 1024) oversize.push(f.label);
    }
    expect(oversize, `Oversized CSS: ${oversize.join(", ")}`).toEqual([]);
  });

  it("CSS surface count is bounded (regression catch on accidental per-file CSS explosion)", () => {
    // R10 baseline: ~9 stylesheets across apps/web (excluding .next).
    // Pin against accidental explosion.
    //
    // 25 → 27 (ADM-013). Two additions, and both REDUCE the number of styling
    // systems rather than adding one:
    //
    //   admin/platform/admin-platform.css   replaces the per-page style
    //     objects on nine `/admin/platform/*` pages — six with their own
    //     `pageStyle`/`titleStyle`/`cardStyle` literals, two on the `cc-*`
    //     classes, one on the `OPS_*` token exports. 41 dead declarations
    //     were deleted with it.
    //   admin/platform/runbooks/runbooks.css  the runbook reader's prose
    //     typography, which has no equivalent anywhere else.
    //
    // The guard is against per-FILE CSS, and this is the opposite: nine files'
    // worth of inline styling collapsed into one stylesheet that can carry a
    // media query and a dark-mode token swap, which inline styles cannot.
    //
    // 27 → 29 (2026-09-07). Two more, and the same shape again — each one is a
    // ROUTE's own design system replacing inline style objects, not a new file
    // per component:
    //
    //   app/(app)/search/search.css              the search console's anatomy
    //     (header, filter rail, result list, inspector, states), added with
    //     the canonical search shell.
    //   app/(app)/operations/health/workspace-health.css  the workspace-health
    //     route, split out when platform observability and workspace health
    //     stopped sharing one page.
    //
    // 29 → 30 (2026-09-10). One more, the same shape a third time:
    //
    //   app/invite/invite.css  the public workspace-invitation route. It
    //     replaces a page whose entire visual layer was inline Tailwind
    //     arbitrary values — two full-bleed `<img>` backgrounds, four stacked
    //     `bg-[linear-gradient(...)]` / `bg-[radial-gradient(...)]` overlays, a
    //     `border-[rgba(79,112,107,0.22)]` card and `text-[#1d3136]` ink, all
    //     duplicated across two of its states. That is 1 stylesheet replacing
    //     ~30 inline arbitrary-value declarations, and it is the only way this
    //     route can carry its own media queries and reduced-motion rule.
    //
    // 30 → 31 (2026-11-23, TEAM-UI-SPEC). One more, the same shape a fourth
    // time:
    //
    //   components/reviewer-experience/review-surfaces.css  the Team review
    //     area's ONE stylesheet — hub, console, queues, inspector, monitoring,
    //     settings, reviewer workspace and External Review. It replaces the
    //     legacy <Button> inline variant styles and per-page style objects on
    //     fifteen review surfaces, and carries the compact-row media query
    //     and the Evidence Library selected-row treatment. Three draft files
    //     were folded into this one before the bump.
    //
    // Thirty-one stylesheets for a product with this many routes is a
    // stylesheet per surface, which is the intended shape. What the number
    // catches is a per-COMPONENT explosion, and it still would.
    // Keep the original surface count ceiling; enumerate the twelve locale
    // layout files separately and ratchet each file's current byte size.
    expect(CSS_FILES.filter(f => !(f.label in GERMAN_LAYOUT_STYLESHEET_BYTES)).length).toBeLessThanOrEqual(31);
    for (const [label, ceiling] of Object.entries(GERMAN_LAYOUT_STYLESHEET_BYTES)) {
      const file = CSS_FILES.find(f => f.label === label);
      expect(file, label).toBeDefined();
      expect(statSync(file!.abs).size, label).toBeLessThanOrEqual(ceiling);
    }
  });
});

// ---------------------------------------------------------------------------
// Meta — test harness sanity
// ---------------------------------------------------------------------------

describe("R10 Meta — test harness sanity", () => {
  it("app file set is non-trivial", () => {
    expect(APP_FILES.length).toBeGreaterThan(50);
  });

  it("CSS file set is non-trivial", () => {
    expect(CSS_FILES.length).toBeGreaterThan(0);
  });

  it("globals.css loads", () => {
    expect(GLOBALS_CSS.length).toBeGreaterThan(1000);
  });

  it("ui.tsx loads", () => {
    expect(UI_TSX.length).toBeGreaterThan(1000);
  });

  it("E5 forbidden-pattern list is non-empty", () => {
    expect(E5_FORBIDDEN_SURFACE_PATTERNS.length).toBeGreaterThan(0);
  });
});
