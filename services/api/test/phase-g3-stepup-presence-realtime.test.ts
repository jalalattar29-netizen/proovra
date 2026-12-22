import { translatedDisplaySource } from "./_helpers/translated-display-source";
/**
 * Phase G3 — Step-up Closure + Presence / Realtime / Collision
 * (Wave 4 + G2.x closure) — source-contract suite.
 *
 * Asserts:
 *
 *   1. Step-up modal infrastructure exists and never bypasses the
 *      backend gate. Detects STEP_UP_REQUIRED via the existing
 *      apiFetch error shape; supports exactly one retry per challenge.
 *   2. GovernanceSummary mounted on Evidence detail Overview tab.
 *   3. GovernedExportAction wires Report PDF + Verification Package
 *      ZIP downloads on ArtifactHistorySection (A2 vocabulary preserved).
 *   4. Presence routes registered with bounded resource-kind
 *      vocabulary + workspace gate.
 *   5. In-process presence service has bounded TTL + per-key cap.
 *   6. Thread subscription endpoints stay registered but, since the
 *      2026-09-16 owner decision, are typed 410 tombstones (the WATCHER
 *      rows they wrote had no reader).
 *   7. (retired with 6) neither verb writes a participant row.
 *   8. Vocabulary discipline — no Slack / DM / emoji / reaction / AI
 *      summarization drift across new G3 surfaces.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function readSource(rel: string): string {
  const url = new URL(rel, import.meta.url);
  return translatedDisplaySource(readFileSync(fileURLToPath(url), "utf8"));
}

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\n/)
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");
}

const STEP_UP_MODAL = readSource(
  "../../../apps/web/components/identity-security/StepUpModal.tsx",
);
// Phase EVIDENCE-IA-DECOMPOSE — page.tsx was split into _tabs/*;
// concatenate the orchestrator + every tab body so source-shape
// assertions still find the relevant snippets.
const EVIDENCE_PAGE = [
  "../../../apps/web/app/(app)/evidence/[id]/page.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/_lib.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceOverviewTab.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceIntegrityTab.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceCustodyTab.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceReviewTab.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceArtifactsTab.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceDiscussionTab.tsx",
  "../../../apps/web/app/(app)/evidence/[id]/_tabs/EvidenceTechnicalAppendixTab.tsx",
].map(readSource).join("\n\n");
const ARTIFACT_HISTORY = readSource(
  "../../../apps/web/app/(app)/evidence/[id]/components/ArtifactHistorySection.tsx",
);
const PRESENCE_ROUTES = readSource("../src/routes/presence.routes.ts");
const PRESENCE_SERVICE = readSource(
  "../src/services/presence/presence.service.ts",
);
const COLLAB_ROUTES = readSource("../src/routes/collaboration.routes.ts");
const SERVER_SRC = readSource("../src/server.ts");

// ===========================================================================
// 1. Step-up modal infrastructure
// ===========================================================================

describe("Phase G3 — step-up modal infrastructure", () => {
  it("exports useStepUpAction hook + StepUpModal component", () => {
    expect(STEP_UP_MODAL).toMatch(/export function useStepUpAction/);
    expect(STEP_UP_MODAL).toMatch(/export function StepUpModal/);
    expect(STEP_UP_MODAL).toMatch(/export function StepUpModalProvider/);
  });

  it("detects STEP_UP_REQUIRED via the existing apiFetch error shape", () => {
    expect(STEP_UP_MODAL).toMatch(
      /code\s*===\s*"STEP_UP_REQUIRED"\s*&&\s*e\.statusCode\s*===\s*401/,
    );
  });

  it("forwards the x-proovra-step-up-challenge-id header on retry", () => {
    expect(STEP_UP_MODAL).toMatch(
      /"x-proovra-step-up-challenge-id":\s*challengeId/,
    );
  });

  it("never auto-retries more than once per challenge", () => {
    // The hook clears the pendingActionRef immediately after a single
    // retry, so a subsequent failure cannot trigger another retry
    // loop. We assert the single-shot pattern.
    expect(STEP_UP_MODAL).toMatch(
      /pendingActionRef\.current\s*=\s*null;\s*\n\s*onSuccessRef\.current\s*=\s*null;\s*\n\s*onFailureRef\.current\s*=\s*null;[\s\S]*?if \(onSuccess\) onSuccess\(value\)/,
    );
  });

  it("cancel propagates a STEP_UP_CANCEL error to the caller (never silent)", () => {
    expect(STEP_UP_MODAL).toMatch(/code\s*=\s*"STEP_UP_CANCEL"/);
    expect(STEP_UP_MODAL).toMatch(/if \(onFail\) \{[\s\S]*?onFail\(cancelErr\)/);
  });

  it("uses the existing step-up backend endpoints (no new endpoints)", () => {
    expect(STEP_UP_MODAL).toContain("/v1/identity-security/step-up/start");
    expect(STEP_UP_MODAL).toContain("/v1/identity-security/step-up/check");
  });

  it("Escape key cancels the modal", () => {
    expect(STEP_UP_MODAL).toMatch(/e\.key\s*===\s*"Escape"[\s\S]*?cancel\(\)/);
  });
});

// ===========================================================================
// 2. GovernanceSummary mount on Evidence detail
// ===========================================================================

describe("Phase G3 — GovernanceSummary on Evidence detail", () => {
  it("imports GovernanceSummary from the Phase G1 governance components", () => {
    expect(EVIDENCE_PAGE).toMatch(
      /import\s*\{\s*GovernanceSummary\s*\}\s*from\s+".*\/components\/governance\/GovernanceSummary"/,
    );
  });

  it("mounts GovernanceSummary in the Overview tab with evidence variant", () => {
    expect(EVIDENCE_PAGE).toMatch(
      /<GovernanceSummary\s+variant="evidence"\s*\/>/,
    );
  });
});

// ===========================================================================
// 3. GovernedExportAction wiring on ArtifactHistorySection
// ===========================================================================

describe("Phase G3 — GovernedExportAction wired on ArtifactHistorySection", () => {
  it("imports GovernedExportAction", () => {
    expect(ARTIFACT_HISTORY).toMatch(
      /import\s*\{\s*GovernedExportAction\s*\}/,
    );
  });

  it("wraps both Report PDF and Verification Package ZIP downloads", () => {
    /*
     * RELIABILITY CLOSURE (2026-09-09) — the two labels are supplied by the two
     * FAMILY call sites and threaded through one wrapper, so the assertion is
     * in two parts rather than one: the governance wrapper passes the family's
     * label through, and the two families supply the two canonical names.
     *
     * The strings themselves are unchanged and are pinned at their definition;
     * what changed is that four surfaces stopped each spelling them.
     */
    expect(ARTIFACT_HISTORY).toMatch(
      /<GovernedExportAction[\s\S]*?actionLabel=\{actionLabel\}/,
    );
    expect(ARTIFACT_HISTORY).toMatch(/actionLabel=\{artifactDownloadLabel\("report", locale\)\}/);
    expect(ARTIFACT_HISTORY).toMatch(/actionLabel=\{artifactDownloadLabel\("verificationPackage", locale\)\}/);
  });

  it("preserves Phase A2 vocabulary — Report PDF vs Verification Package ZIP are never collapsed", () => {
      /*
       * RELIABILITY CLOSURE (2026-09-09) — the label is a REFERENCE now, not a
       * literal. The STRING is unchanged: "Download Report PDF" and "Download
       * Verification Package ZIP" are the phase A2 / G5.2 vocabulary contract,
       * adopted as canonical rather than replaced, and pinned at their
       * definition in lib/evidence/generation-labels.ts. What changed is that
       * four surfaces stopped each spelling them their own way.
       */
    expect(ARTIFACT_HISTORY).toContain('artifactDownloadLabel("report", locale)');
    expect(ARTIFACT_HISTORY).toContain('artifactDownloadLabel("verificationPackage", locale)');
    // Both names are references now; the strings are pinned where they are
    // defined, so four surfaces cannot spell one operation four ways again.
    expect(ARTIFACT_HISTORY).toContain('artifactDownloadLabel("verificationPackage", locale)');
  });

  it("degrades to the plain disabled-when-unavailable buttons when evidenceId/teamId are absent", () => {
    // The governed branch is taken ONLY when both ids are present; the
    // else-branch renders the ungoverned buttons (server authorization is
    // unchanged either way).
    expect(ARTIFACT_HISTORY).toMatch(
      /const\s+governed\s*=\s*Boolean\(\s*evidenceId\s*&&\s*teamId\s*\)/,
    );
    expect(ARTIFACT_HISTORY).toMatch(
      /governed\s*\?\s*\([\s\S]*?<GovernedExportAction/,
    );
  });
});

// ===========================================================================
// 4. Presence routes
// ===========================================================================

describe("Phase G3 — presence routes registered", () => {
  it("server.ts registers presenceRoutes alongside meInboxRoutes", () => {
    expect(SERVER_SRC).toContain("presenceRoutes");
    expect(SERVER_SRC).toMatch(/app\.register\(presenceRoutes\)/);
  });

  it("declares POST /v1/me/presence/heartbeat + GET /v1/me/presence/here", () => {
    expect(PRESENCE_ROUTES).toMatch(
      /app\.post\(\s*"\/v1\/me\/presence\/heartbeat"/,
    );
    expect(PRESENCE_ROUTES).toMatch(
      /app\.get\(\s*"\/v1\/me\/presence\/here"/,
    );
  });

  it("resource kind is a bounded enum (no free-form resource ids)", () => {
    expect(PRESENCE_ROUTES).toMatch(
      /resourceKind:\s*z\.enum\(\s*\[\s*\n?\s*"evidence"[\s\S]*?"matter"[\s\S]*?"discussion_thread"[\s\S]*?"reviewer_workflow"[\s\S]*?"evidence_request"/,
    );
  });

  it("workspace-membership gate on both endpoints (canonical primitive, 404 for non-members)", () => {
    // PHASE 1 (2026-07-21): presence routes through the canonical primitive
    // (authorizeOrFail with antiEnumeration), which enforces ACTIVE membership
    // + org lifecycle and returns 404 for non-members / cross-tenant probes.
    const heartbeatHandler = PRESENCE_ROUTES.match(
      /presence\/heartbeat[\s\S]*?\}\s*,\s*\)\s*;/,
    );
    expect(heartbeatHandler).toBeTruthy();
    expect(heartbeatHandler![0]).toMatch(/authorizeOrFail\(/);
    expect(heartbeatHandler![0]).toMatch(/antiEnumeration:\s*true/);
  });

  it("excludes the caller from the returned viewer list", () => {
    expect(PRESENCE_ROUTES).toMatch(/excludeUserId:\s*userId/);
  });

  it("emits NO audit (presence pings are not custody events)", () => {
    expect(PRESENCE_ROUTES).not.toMatch(
      /appendCustodyEvent|appendPlatformAuditLog|writeAnalyticsEvent|appendReviewerAuditEvent/,
    );
  });
});

// ===========================================================================
// 5. In-process presence service
// ===========================================================================

describe("Phase G3 — presence service bounds", () => {
  it("declares the bounded TTL + per-key cap constants", () => {
    expect(PRESENCE_SERVICE).toMatch(/HEARTBEAT_TTL_MS\s*=\s*90\s*\*\s*1000/);
    expect(PRESENCE_SERVICE).toMatch(
      /MAX_VIEWERS_PER_KEY\s*=\s*25/,
    );
  });

  it("evicts stale entries at read time (no zombie viewers)", () => {
    expect(PRESENCE_SERVICE).toMatch(
      /now\s*-\s*entry\.lastSeenAtUtc\.getTime\(\)\s*>\s*HEARTBEAT_TTL_MS[\s\S]*?bucket\.delete\(userId\)/,
    );
  });

  it("workspace-scoped storage key (teamId | resourceKind | resourceId)", () => {
    expect(PRESENCE_SERVICE).toMatch(
      /function key\([\s\S]*?\)\s*:\s*Key\s*\{\s*\n\s*return `\$\{teamId\}\|\$\{resourceKind\}\|\$\{resourceId\}`/,
    );
  });

  it("entries carry only userId + displayName + lastSeenAtUtc (no IP / device / route history)", () => {
    expect(PRESENCE_SERVICE).toMatch(
      /type Entry\s*=\s*\{[\s\S]*?userId[\s\S]*?displayName[\s\S]*?lastSeenAtUtc[\s\S]*?\};/,
    );
    const code = stripComments(PRESENCE_SERVICE);
    expect(code).not.toMatch(/\bip\b/i);
    expect(code).not.toMatch(/userAgent/i);
    expect(code).not.toMatch(/deviceId/i);
  });

  it("exports the test reset helper for clean per-test isolation", () => {
    expect(PRESENCE_SERVICE).toMatch(
      /export function _resetPresenceStoreForTests/,
    );
  });
});

// ===========================================================================
// 6. Thread subscriptions on existing DiscussionParticipant model
// ===========================================================================

describe("Phase G3 — thread subscription endpoints", () => {
  it("registers POST + DELETE /v1/collaboration/threads/:id/subscribe", () => {
    expect(COLLAB_ROUTES).toMatch(
      /app\.post\(\s*"\/v1\/collaboration\/threads\/:id\/subscribe"/,
    );
    expect(COLLAB_ROUTES).toMatch(
      /app\.delete\(\s*"\/v1\/collaboration\/threads\/:id\/subscribe"/,
    );
  });

  // RETIRED 2026-09-16 (owner decision). The WATCHER row these routes wrote
  // had no reader — no inbox source, notification fan-out or worker consulted
  // it — so subscribing changed nothing. The four assertions that pinned the
  // write path (WATCHER create, cross-workspace check, idempotent upsert,
  // RESOLVER guard) now pin its absence: both verbs are typed 410 tombstones
  // that touch no participant row. Runtime proof:
  // retired-routes-2026-09-16.test.ts.
  it("both verbs answer a typed 410 naming the Inbox", () => {
    expect(COLLAB_ROUTES).toMatch(
      /app\.post\(\s*"\/v1\/collaboration\/threads\/:id\/subscribe",\s*\{ preHandler: requireAuth \},\s*async \(_req, reply\) => subscriptionsRetired\(reply\)/,
    );
    expect(COLLAB_ROUTES).toMatch(
      /app\.delete\(\s*"\/v1\/collaboration\/threads\/:id\/subscribe",\s*\{ preHandler: requireAuth \},\s*async \(_req, reply\) => subscriptionsRetired\(reply\)/,
    );
    const helper = COLLAB_ROUTES.slice(
      COLLAB_ROUTES.indexOf("const subscriptionsRetired"),
    );
    expect(helper).toMatch(/^const subscriptionsRetired[\s\S]{0,120}reply\.code\(410\)/);
    expect(helper).toContain('code: "COLLABORATION_THREAD_SUBSCRIPTIONS_RETIRED"');
    expect(helper).toContain('canonical: "/v1/me/inbox"');
  });

  it("no WATCHER participant is written, and the old write path is gone", () => {
    const code = stripComments(COLLAB_ROUTES);
    expect(code).not.toMatch(/role:\s*"WATCHER"/);
    expect(code).not.toMatch(/discussionParticipant\.(create|update|upsert)\(/);
    expect(code).not.toMatch(/resolver_cannot_unsubscribe/);
    expect(code).not.toMatch(/subscribed:\s*true/);
  });
});

// ===========================================================================
// 7. Vocabulary discipline across G3 surfaces
// ===========================================================================

describe("Phase G3 — vocabulary discipline", () => {
  const surfaces: Array<{ name: string; src: string }> = [
    { name: "StepUpModal", src: STEP_UP_MODAL },
    { name: "PresenceRoutes", src: PRESENCE_ROUTES },
    { name: "PresenceService", src: PRESENCE_SERVICE },
  ];

  const banned: Array<{ name: string; re: RegExp }> = [
    { name: "Slack", re: /\bSlack\b/i },
    { name: "DMs", re: /\bdirect messages?\b/i },
    { name: "emoji", re: /\bemoji\b/i },
    { name: "reaction", re: /\breaction\b/i },
    { name: "social feed", re: /\bsocial\s+feed\b/i },
    { name: "AI summarization", re: /\bAI\s+summariz/i },
    { name: "tampered", re: /\btampered?\b/i },
    { name: "authentic", re: /\bauthentic\b/i },
    { name: "admissible", re: /\badmissible\b/i },
    { name: "court-ready", re: /\bcourt-?ready\b/i },
    { name: "compliance attestation", re: /\bcompliance attestation\b/i },
  ];

  for (const { name, src } of surfaces) {
    for (const { name: bn, re } of banned) {
      it(`${name} contains no '${bn}' (after stripping doc comments)`, () => {
        expect(stripComments(src)).not.toMatch(re);
      });
    }
  }
});
