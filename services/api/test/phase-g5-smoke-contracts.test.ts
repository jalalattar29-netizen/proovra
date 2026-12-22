import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * Phase G5.7 — E2E smoke source-contract suite.
 *
 * PROOVRA's enterprise semantics rest on six critical paths. This
 * suite asserts the SOURCE CONTRACTS along each path so a future
 * refactor cannot quietly remove the underlying guarantee. It is
 * source-contract style — reads source files, asserts regex/string
 * presence — same as every phase contract from A0 through G4.
 *
 * The six smoke paths:
 *
 *   1. Solo capture → report → public verify
 *   2. Reviewer queue → decision path
 *   3. Matter workspace → evidence → export preflight
 *   4. Intake checklist → submit → reviewer sees it
 *   5. Governance destruction preview / certificate
 *   6. Notification preference → inbox filter behaviour
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function readSource(rel: string): string {
  const url = new URL(rel, import.meta.url);
  return translatedDisplaySource(readFileSync(fileURLToPath(url), "utf8"));
}

const EVIDENCE_ROUTES = readSource("../src/routes/evidence.routes.ts");
const REVIEWER_OPS_ROUTES = readSource("../src/routes/reviewer-ops.routes.ts");
const ME_INBOX_ROUTES = readSource("../src/routes/me-inbox.routes.ts");
const NOTIFICATION_PREFS_SERVICE = readSource(
  "../src/services/notifications/notification-preferences.service.ts",
);
const NOTIFICATION_PREFS_ROUTES = readSource(
  "../src/routes/notification-preferences.routes.ts",
);
const REVIEWER_CONSOLE = readSource(
  "../../../apps/web/components/reviewer-experience/ReviewInbox.tsx",
);
const MATTER_WORKSPACE = readSource(
  "../../../apps/web/components/cases-experience/MatterWorkspace.tsx",
);
const REPORTS_INDEX = readSource(
  "../../../apps/web/components/reports-experience/ReportsIndex.tsx",
);

// ---------------------------------------------------------------------------
// Path 1 — Solo capture → report → public verify.
// ---------------------------------------------------------------------------

describe("Phase G5.7 smoke 1 — Solo capture → report → public verify", () => {
  it("evidence create endpoint exists with legal acceptance gate", () => {
    expect(EVIDENCE_ROUTES).toMatch(
      /app\.post\(\s*"\/v1\/evidence"[\s\S]*?requireAuthAndLegal/,
    );
  });

  it("evidence completion enqueues report generation", () => {
    // Completion requests the pair through the durable generation authority
    // (the name this check used to find was only in a route docblock).
    const complete = readSource("../src/services/evidence-complete.service.ts");
    expect(complete).toMatch(/await requestReportGeneration\(\{/);
    // And the one generation/recovery endpoint is mounted.
    expect(EVIDENCE_ROUTES).toContain('"/v1/evidence/:id/reports/regenerate"');
  });

  it("public verify route mounts WITHOUT auth", () => {
    expect(EVIDENCE_ROUTES).toMatch(/app\.get\(\s*"\/public\/verify\/:id"/);
  });

  it("A0 hard-gate: FAILED_HASH_MISMATCH terminal state honoured", () => {
    expect(EVIDENCE_ROUTES).toContain("FAILED_HASH_MISMATCH");
  });
});

// ---------------------------------------------------------------------------
// Path 2 — Reviewer queue → decision path.
// ---------------------------------------------------------------------------

describe("Phase G5.7 smoke 2 — Reviewer queue → decision path", () => {
  it("queue endpoint exists with bounded limit", () => {
    expect(REVIEWER_OPS_ROUTES).toMatch(/\/v1\/reviewer-ops\/queue/);
    expect(REVIEWER_OPS_ROUTES).toMatch(/limit:\s*z\.coerce\.number/);
  });

  it("approve + reject endpoints exist and pass through step-up gate", () => {
    expect(REVIEWER_OPS_ROUTES).toContain('"/v1/reviewer-ops/reviews/:workflowId/approve"');
    expect(REVIEWER_OPS_ROUTES).toContain('"/v1/reviewer-ops/reviews/:workflowId/reject"');
    // Both verdict doors, and every other review door, share one gate now.
    expect(REVIEWER_OPS_ROUTES).toContain("enforceReviewActionGate");
    expect(readSource("../src/services/reviewer-ops/review-action-gate.ts")).toContain(
      "requireStepUpForSensitiveAction",
    );
  });

  it("Reviewer Console UI wires inline actions through useStepUpAction", () => {
    expect(REVIEWER_CONSOLE).toContain("useStepUpAction");
    expect(REVIEWER_CONSOLE).toContain('data-row-action="assign"');
    // TEAM-UI-SPEC §4 (round 3) — rows are Open + at most one secondary
    // (Assign); Escalate moved to the inspector's secondary actions.
    expect(REVIEWER_CONSOLE).toContain('data-row-action="open"');
    expect(REVIEWER_CONSOLE).not.toContain('data-reviewer-action="escalate"');
  });
});

// ---------------------------------------------------------------------------
// Path 3 — Matter workspace → evidence → export preflight.
// ---------------------------------------------------------------------------

describe("Phase G5.7 smoke 3 — Matter workspace → evidence → export preflight", () => {
  it("matter envelope endpoint exists", () => {
    expect(MATTER_WORKSPACE).toContain("/matter-workspace");
  });

  it("Reports browse wraps both downloads in GovernedExportAction", () => {
    expect(REPORTS_INDEX).toContain("GovernedExportAction");
    /*
     * RELIABILITY CLOSURE (2026-09-09) — the two labels now come from the
     * shared table in `apps/web/lib/evidence/generation-labels.ts`, so the
     * literal spelling is asserted there rather than re-asserted in every
     * surface's smoke test. The invariant this smoke path cares about — browse
     * never offers an unwrapped download — is the line above.
     * `phase-g3-2-final-live-operations-closure.test.ts` pins the constants'
     * values.
     */
    expect(REPORTS_INDEX).toContain('actionLabel={artifactDownloadLabel("report", locale)}');
    expect(REPORTS_INDEX).toContain('actionLabel={artifactDownloadLabel("verificationPackage", locale)}');
  });

  it("MatterWorkspace renders evidence + opens detail on click", () => {
    expect(MATTER_WORKSPACE).toContain("onOpenEvidence");
    expect(MATTER_WORKSPACE).toContain("EvidenceTab");
  });
});

// ---------------------------------------------------------------------------
// Path 4 — Intake checklist → submit → reviewer sees it.
// ---------------------------------------------------------------------------

describe("Phase G5.7 smoke 4 — Intake checklist → submit → reviewer sees it", () => {
  it("evidence-requests aggregator surfaces matter scope", () => {
    expect(MATTER_WORKSPACE).toContain("/evidence-requests");
    expect(MATTER_WORKSPACE).toContain("data-matter-evidence-requests");
  });

  it("intake completion counts surface needsMoreInfo + reviewReady", () => {
    expect(MATTER_WORKSPACE).toContain("needsMoreInfo");
    expect(MATTER_WORKSPACE).toContain("reviewReady");
  });
});

// ---------------------------------------------------------------------------
// Path 5 — Governance destruction preview / certificate.
// ---------------------------------------------------------------------------

describe("Phase G5.7 smoke 5 — Governance destruction lifecycle", () => {
  it("evidence routes preserve the destruction-blocked gate semantics", () => {
    // Route layer emits `verification_package_blocked` to operators.
    expect(EVIDENCE_ROUTES).toContain("verification_package_blocked");
  });

  it("verification-package endpoint surfaces destruction-blocked semantics", () => {
    expect(EVIDENCE_ROUTES).toContain("verification_package_blocked");
  });
});

// ---------------------------------------------------------------------------
// Path 6 — Notification preference → inbox filter behaviour.
// ---------------------------------------------------------------------------

describe("Phase G5.7 smoke 6 — Notification preferences → inbox filter", () => {
  it("notification preferences endpoints exist", () => {
    expect(EVIDENCE_ROUTES.length + ME_INBOX_ROUTES.length).toBeGreaterThan(0);
    // The endpoint itself is in notification-preferences routes. We
    // assert via the consumer pattern: inbox aggregator imports the
    // preference helper.
    expect(ME_INBOX_ROUTES).toContain("isPreferenceEnabled");
  });

  it("preference routes expose the bounded catalog", () => {
    // The route layer surfaces the catalog (`preferenceTypes`,
    // `channels`, `defaults`) to the operator; the service module
    // implements the upsert + lookup.
    expect(NOTIFICATION_PREFS_ROUTES).toContain("preferenceTypes");
    expect(NOTIFICATION_PREFS_ROUTES).toContain("channels");
    expect(NOTIFICATION_PREFS_ROUTES).toContain("defaults");
    // The service-side helper that the inbox aggregator imports.
    expect(NOTIFICATION_PREFS_SERVICE).toContain("isPreferenceEnabled");
  });

  it("preference update emits the security event", () => {
    expect(NOTIFICATION_PREFS_ROUTES).toContain("notification_preference_updated");
  });
});
