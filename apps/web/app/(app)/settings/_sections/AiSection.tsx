"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../lib/business-copy/use-business-copy";

/**
 * Settings → AI (2026-07-17 Settings remediation, §9).
 *
 * ONE route, FOUR context-correct views resolved by the canonical
 * user-visible AI capability resolver (`deriveAiSettingsMode`):
 *
 *   personal-assistance   — concise USER-FACING "AI assistance" page:
 *                           usage against the plan's monthly allowance,
 *                           master control, the LAUNCHED personal features
 *                           only (support assistant, capture assistance,
 *                           evidence categorization), a data-use summary,
 *                           and a transparency link. NO internal stubs,
 *                           NO provider diagnostics, NO dollar costs, NO
 *                           enterprise data-class governance.
 *   personal-not-included — honest FREE-plan surface: no editable
 *                           controls, a plain statement + billing link.
 *   org-governance        — ORGANIZATION Admin/Owner governance view:
 *                           the full canonical policy (capabilities +
 *                           data-class controls), usage & cost, and the
 *                           runtime capability disclosure. Same backend
 *                           policy row + evaluator — never a second model.
 *   org-readonly          — ORGANIZATION Member/Reviewer: concise
 *                           read-only policy summary. No editing.
 *
 * Enforcement stays server-side in every mode: the AI policy evaluator
 * gates every provider call and the PUT policy route requires workspace
 * OWNER/ADMIN regardless of what renders here.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiFetch, isApiResponseError } from "../../../../lib/api";
import { formatUtcDate, formatUserDateTime } from "../../../../lib/date";
import {
  useActiveWorkspaceId,
  usePlatformContext,
  WorkspaceContextBanner,
  useWorkspaceContextSafety,
} from "../../../../lib/platform-context";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import { AiCapabilityStatusTable } from "../../../../components/ai-copilot/AiCapabilityStatusTable";
import {
  AI_SWITCH_NOT_INCLUDED_COPY,
  LAUNCHED_PERSONAL_AI_FEATURES,
  TEAM_REVIEWER_COPILOT_FEATURE,
  aiPolicyEntitlementRefusal,
  deriveAiSettingsMode,
  isCopilotState,
  planLockedAiSwitches,
  reviewerCopilotSettingLabel,
  showPersonalReviewerCopilotSwitch,
} from "../../../../lib/ai/aiAssistanceView";
import type { AiAssistanceStatus } from "../../../../lib/ai/assistanceStatus";
import { AiStatusRow } from "./AiStatusRow";
import {
  AiReadOnlyView,
  type AiAssistanceSettings,
} from "./AiReadOnlyView";

/**
 * The API's resolved answer to "would an AI request succeed right now".
 *
 * Bounded and user-safe: never a decision code, never a variable name. It is
 * produced by the same evaluator that gates every provider call, so this page
 * cannot disagree with enforcement. Optional because an older API build will
 * not send it — absent means "say nothing" rather than "claim available".
 */
type Assistance = {
  status: AiAssistanceStatus;
  available: boolean;
  enabled: boolean;
  /** PRO-AI1Z-04 — additive; a newer API says why it is unavailable. */
  reason?: "ALLOWANCE_EXHAUSTED";
  allowanceResetsAtUtc?: string;
};

type Policy = {
  aiEnabled: boolean;
  supportChatEnabled: boolean;
  captureAssistanceEnabled: boolean;
  evidenceCategorizationEnabled: boolean;
  semanticSearchEnabled: boolean;
  contentIntelligenceEnabled: boolean;
  reviewerCopilotEnabled: boolean;
  caseCopilotEnabled: boolean;
  rawContentProcessingAllowed: boolean;
  ocrAllowed: boolean;
  transcriptionAllowed: boolean;
  embeddingsAllowed: boolean;
};

type PolicyEnvelope = {
  policy: Policy;
  version: number;
  hasExplicitPolicy: boolean;
  assistance?: Assistance;
  lastModifiedByUserId: string | null;
  lastModifiedAtUtc: string | null;
};

type Usage = {
  dayUtc: string;
  monthUtc: string;
  allowance?: {
    plan: string;
    monthlyOperations: number | null;
    consumed: number;
    remaining: number | null;
  } | null;
  daily: { operations: number; costUsdMicros: string };
  monthly: { operations: number; costUsdMicros: string };
  copilotRuns: number;
  blockedProhibitedClaims: number;
  ledgerAvailable?: boolean;
};

const muted: React.CSSProperties = {
  margin: 0,
  fontSize: 13,
  color: "var(--ink-secondary, #475569)",
};

/** "Resets on 1 August 2026" from the usage month key ("2026-07"). */
function resetDateLabel(monthUtc: string): string | null {
  const m = monthUtc.match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1));
  const label = formatUtcDate(next);
  return label === "Not available" ? null : label;
}

export function AiSection() {
  const expansionCopy = useExpansionCopy();
  const teamId = useActiveWorkspaceId();
  const { envelope } = usePlatformContext();

  // PHASE 2 (2026-07-21) — canonical workspace-kind classification. The
  // active workspace's kind comes from the envelope's canonical
  // contextOptions (PERSONAL / OWNED / ORGANIZATION), not from the legacy
  // activeSpace.type binary. OWNED workspaces are SELF-SERVICE (managed by
  // the workspace owner/admins, not an Enterprise org policy), so they take
  // the self-managed branch alongside PERSONAL.
  const activeContext = envelope?.contextOptions?.activeContext;
  const canonicalKind =
    activeContext && activeContext.workspaceId === teamId
      ? activeContext.kind
      : envelope?.activeSpace?.type === "ORGANIZATION"
        ? "ORGANIZATION"
        : "PERSONAL";
  const isOrg = canonicalKind === "ORGANIZATION";
  // PHASE 12 POINT 4 STEP 1 — the editable-governance decision is the SERVER
  // capability projection for the ACTIVE workspace, not a client role read.
  // Absent capabilities (envelope loading/degraded) resolve to `null` and the
  // view falls back to the read-only summary.
  const canManageWorkspaceAiPolicy =
    typeof envelope?.capabilities?.SETTINGS_MANAGE === "boolean"
      ? envelope.capabilities.SETTINGS_MANAGE
      : null;
  // Team review assistance (2026-12-01) — the Reviewer Copilot switch shows
  // only where the review card can appear (server-projected reviewer ops).
  const showReviewerCopilot =
    !isOrg &&
    showPersonalReviewerCopilotSwitch({
      reviewerOpsView: envelope?.capabilities?.REVIEWER_OPS_VIEW,
    });
  const mode = deriveAiSettingsMode({
    workspaceKind: isOrg ? "ORGANIZATION" : "PERSONAL",
    monthlyAllowance: envelope?.planFeatures?.aiAssistanceMonthlyOperations,
    canManageWorkspaceAiPolicy,
  });

  const [envelopeState, setEnvelopeState] = useState<PolicyEnvelope | null>(null);
  const [draft, setDraft] = useState<Policy | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  /*
   * The member-safe projection, used when the privileged read is refused.
   *
   * A VIEWER holds `governance.policy.read` but not `intelligence.read`, so
   * the admin envelope 403s for them while the narrow status read succeeds.
   * Keyed off the actual refusal rather than a role check in the browser: the
   * server decides what this user may see, and the page renders whichever
   * answer it was given.
   */
  const [readOnly, setReadOnly] = useState<AiAssistanceSettings | null>(null);
  const [status, setStatus] = useState<
    "idle" | "loading" | "saving" | "saved" | "conflict" | "denied" | "error"
  >("loading");
  const [message, setMessage] = useState<string | null>(null);
  /*
   * Free audit B6-F-22 / B6-F-46 — the paid switches a refused save named
   * (403 ENTITLEMENT_REQUIRED `details.fields`), kept so they render as
   * plan-locked even when the usage read did not resolve the plan.
   */
  const [refusedFields, setRefusedFields] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!teamId) return;
    setStatus("loading");
    setRefusedFields([]);
    // B6-F-27 — a member who cannot manage this personal workspace's AI policy
    // reads the member-safe status only; the editable envelope is never shown.
    if (mode === "personal-readonly") {
      try {
        const safe = (await apiFetch(
          `/v1/workspaces/ai-assistance-status?teamId=${teamId}`,
        )) as AiAssistanceSettings;
        setReadOnly(safe);
        setStatus("idle");
        setMessage(null);
      } catch {
        setStatus("error");
        setMessage("Could not load the AI settings for this workspace.");
      }
      return;
    }
    try {
      const res = (await apiFetch(
        `/v1/workspaces/ai-policy?teamId=${teamId}`,
      )) as PolicyEnvelope;
      setEnvelopeState(res);
      setDraft(res.policy);
      setReadOnly(null);
      setStatus("idle");
      setMessage(null);
    } catch (err) {
      /*
       * A 403 here is not an error to show the user — it is the answer that
       * this member may read the status but not the policy. Anything else is a
       * genuine failure.
       */
      if (isApiResponseError(err) && err.statusCode === 403) {
        try {
          const safe = (await apiFetch(
            `/v1/workspaces/ai-assistance-status?teamId=${teamId}`,
          )) as AiAssistanceSettings;
          setReadOnly(safe);
          setStatus("idle");
          setMessage(null);
        } catch {
          setStatus("error");
          setMessage("Could not load the AI settings for this workspace.");
        }
      } else {
        setStatus("error");
        setMessage("Could not load the AI settings for this workspace.");
      }
    }
    try {
      const u = (await apiFetch(
        `/v1/workspaces/ai-usage?teamId=${teamId}`,
      )) as Usage;
      setUsage(u);
    } catch {
      /* usage is optional */
    }
  }, [teamId, mode]);

  useEffect(() => {
    /*
     * Clear FIRST, then load. Without this a member switching from a workspace
     * they can administer to one they cannot would keep rendering the previous
     * workspace's editable policy until the new fetch resolved — stale admin
     * controls for a workspace where they have none.
     */
    setEnvelopeState(null);
    setDraft(null);
    setReadOnly(null);
    setUsage(null);
    if (mode !== "personal-not-included") void load();
  }, [load, mode]);

  const planLocked = useMemo(
    () => planLockedAiSwitches({ workspacePlan: usage?.allowance?.plan ?? null, refusedFields }),
    [usage, refusedFields],
  );

  const dirty = useMemo(() => {
    if (!draft || !envelopeState) return false;
    return (Object.keys(draft) as Array<keyof Policy>).some(
      (k) => draft[k] !== envelopeState.policy[k],
    );
  }, [draft, envelopeState]);

  // PHASE 7 §10.1/§10.3 — register the unsaved AI-policy edit as dirty
  // work (blocks silent workspace switch) + guard the save against a
  // mid-flight tenant change.
  const { runGuarded } = useWorkspaceContextSafety({
    isDirty: dirty,
    dirtyLabel: "Unsaved AI settings",
  });

  const save = useCallback(async () => {
    if (!teamId || !draft || !envelopeState || !dirty) return;
    setStatus("saving");
    setMessage(null);
    try {
      await runGuarded(
        () =>
          apiFetch(`/v1/workspaces/ai-policy`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              teamId,
              expectedVersion: envelopeState.hasExplicitPolicy
                ? envelopeState.version
                : null,
              reason: "Settings → AI update",
              ...draft,
            }),
          }) as Promise<PolicyEnvelope>,
        (res) => {
          setEnvelopeState(res);
          setDraft(res.policy);
          setStatus("saved");
          setMessage("Saved. Changes take effect immediately.");
        },
      );
    } catch (err) {
      const refused = aiPolicyEntitlementRefusal(err);
      if (refused) {
        // B6-F-22 / B6-F-46 — the plan does not include these capabilities.
        // Put the refused switches back to what the row holds and say why;
        // this is a plan answer, not a missing-role answer.
        setRefusedFields(refused);
        setDraft({
          ...draft,
          ...Object.fromEntries(
            refused
              .filter((f) => f in envelopeState.policy)
              .map((f) => [f, envelopeState.policy[f as keyof Policy]]),
          ),
        } as Policy);
        setStatus("denied");
        setMessage(
          `${AI_SWITCH_NOT_INCLUDED_COPY}: some AI capabilities you turned on are not part of this workspace's plan. Nothing was changed.`,
        );
        return;
      }
      if (isApiResponseError(err) && err.statusCode === 409) {
        setStatus("conflict");
        setMessage(
          "These settings were changed elsewhere. Reload to see the latest, then re-apply your changes.",
        );
      } else if (isApiResponseError(err) && err.statusCode === 403) {
        setStatus("denied");
        setMessage("Only workspace owners or admins can change AI settings.");
      } else {
        setStatus("error");
        setMessage("The settings could not be saved. Please try again.");
      }
    }
  }, [teamId, draft, envelopeState, dirty, runGuarded]);

  if (!teamId) {
    return <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Select a workspace to manage its AI settings.")}</p>;
  }

  // Transparency without authority: the member-safe four-card view.
  if (readOnly) {
    const copilotState = (readOnly as { copilotStates?: { reviewer?: unknown } }).copilotStates
      ?.reviewer;
    return (
      <>
        <AiReadOnlyView
          data={readOnly}
          workspaceKind={isOrg ? "ORGANIZATION" : "PERSONAL"}
          canManage={canManageWorkspaceAiPolicy}
        />
        {expansionCopy.text(showReviewerCopilot && isCopilotState(copilotState) ? (
          <section className="set-card" data-cc-ai-review-assistance-readonly>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Review assistance")}</h3>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>
              {expansionCopy.text(TEAM_REVIEWER_COPILOT_FEATURE.label)}{expansionCopy.text(":")}{expansionCopy.text(" ")}
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} data-cc-ai-reviewer-copilot-state>
                {expansionCopy.text(reviewerCopilotSettingLabel(copilotState))}
              </strong>{expansionCopy.text(". A workspace owner or admin decides this setting.")}</p>
          </section>
        ) : null)}
      </>
    );
  }

  // ---------------------------------------------------------------------
  // PERSONAL — AI not included (FREE): honest, control-free surface.
  // ---------------------------------------------------------------------
  if (mode === "personal-not-included") {
    return (
      <>
      <AiStatusRow
        status="NOT_INCLUDED_IN_PLAN"
        enabled={false}
        workspaceKind={isOrg ? "ORGANIZATION" : "PERSONAL"}
        canManage={false}
      />
      <section className="set-card" data-cc-ai-not-included>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("AI assistance is not included in your plan. Plans with AI assistance include a monthly operation allowance for advisory features like the support assistant and capture assistance.")}</p>
        <div className="mt-4">
          <Link href="/billing">
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} variant="secondary" size="sm">{expansionCopy.text("See plans")}</Button>
          </Link>
        </div>
      </section>
      </>
    );
  }

  // ---------------------------------------------------------------------
  // ORGANIZATION — governance (Admin/Owner) and read-only (Member).
  // ---------------------------------------------------------------------
  if (mode === "org-governance" || mode === "org-readonly") {
    return (
      <OrgAiView
        mode={mode}
        draft={draft}
        setDraft={setDraft}
        envelopeState={envelopeState}
        usage={usage}
        planLocked={planLocked}
        status={status}
        message={message}
        dirty={dirty}
        onSave={save}
        onReload={load}
      />
    );
  }

  // B6-F-27 — the member-safe view is the only one this member gets; until it
  // has loaded (or if it failed) there are no switches to show.
  if (mode === "personal-readonly") {
    return <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text(message ?? "Loading AI settings…")}</p>;
  }

  // ---------------------------------------------------------------------
  // PERSONAL — AI assistance (PAYG / PRO / TEAM).
  // ---------------------------------------------------------------------
  const allowance = usage?.allowance ?? null;
  const reset = usage ? resetDateLabel(usage.monthUtc) : null;

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined} className="set-stack" data-cc-ai-personal>
        {/* PHASE 7 §10.5 — AI policy is workspace-scoped; show the owning
            workspace/org so a policy change lands in the intended context. */}
        <WorkspaceContextBanner action="AI settings for" />
        {/* The effective answer, before any switch. The toggles below say what
            is SET; this says whether it would work. */}
        {expansionCopy.text(envelopeState?.assistance ? (
          <AiStatusRow
            status={envelopeState.assistance.status}
            enabled={envelopeState.assistance.enabled}
            reason={envelopeState.assistance.reason ?? null}
            allowanceResetsAtUtc={envelopeState.assistance.allowanceResetsAtUtc ?? null}
            workspaceKind={isOrg ? "ORGANIZATION" : "PERSONAL"}
            canManage
          />
        ) : null)}
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, maxWidth: 680 }}>{expansionCopy.text("Control the AI-assisted features available in your Personal Space. AI provides advisory support only and never determines truth, authenticity, or admissibility.")}</p>
        {expansionCopy.text(message ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border px-3 py-2 text-[12px]"
            style={
              status === "conflict" || status === "denied" || status === "error"
                ? {
                    borderColor: "rgba(179,38,30,0.35)",
                    background: "rgba(179,38,30,0.06)",
                    color: "#8f1d16",
                  }
                : {
                    borderColor: "rgba(47,125,91,0.35)",
                    background: "rgba(47,125,91,0.07)",
                    color: "#215e44",
                  }
            }
          >
            {expansionCopy.text(message)}
            {expansionCopy.text(status === "conflict" ? (
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                variant="ghost"
                size="sm"
                onClick={() => void load()}
                style={{ marginLeft: 8 }}
              >{expansionCopy.text("Reload latest")}</Button>
            ) : null)}
          </div>
        ) : null)}

        {/* USAGE — plan allowance from the enforcement ledger. No internal
            dollar costs, no copilot counters. */}
        <section className="set-card" data-cc-ai-usage-card>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Monthly usage")}</h3>
          {expansionCopy.text(allowance ? (
            <>
              <div className="grid gap-1.5 text-[13px]">
                <div className="flex items-center justify-between gap-3">
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Current plan")}</span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "var(--ink-primary, #0f172a)", fontWeight: 600 }}>
                    {expansionCopy.text(allowance.plan === "PAYG"
                      ? "Pay per evidence"
                      : allowance.plan.charAt(0) +
                        allowance.plan.slice(1).toLowerCase())}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Monthly allowance")}</span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ color: "var(--ink-primary, #0f172a)", fontWeight: 600 }}>
                    {expansionCopy.text(allowance.monthlyOperations === null
                      ? "Custom"
                      : `${allowance.monthlyOperations} operations`)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Used")}</span>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    style={{ color: "var(--ink-primary, #0f172a)", fontWeight: 600 }}
                    data-cc-ai-usage-consumed
                  >
                    {expansionCopy.text(allowance.monthlyOperations === null
                      ? `${allowance.consumed} operations`
                      : `${allowance.consumed} of ${allowance.monthlyOperations}`)}
                  </span>
                </div>
                {expansionCopy.text(allowance.remaining !== null ? (
                  <div className="flex items-center justify-between gap-3">
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Remaining")}</span>
                    <span style={{ color: "var(--ink-primary, #0f172a)" }}>
                      {allowance.remaining}
                    </span>
                  </div>
                ) : null)}
                {expansionCopy.text(reset ? (
                  <div className="flex items-center justify-between gap-3">
                    <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Resets on")}</span>
                    <span style={{ color: "var(--ink-primary, #0f172a)" }}>{reset}</span>
                  </div>
                ) : null)}
              </div>
              {expansionCopy.text(allowance.monthlyOperations !== null &&
              allowance.monthlyOperations > 0 ? (
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={allowance.monthlyOperations}
                  aria-valuenow={Math.min(
                    allowance.consumed,
                    allowance.monthlyOperations,
                  )}
                  aria-label={expansionCopy.text("Monthly AI operations used")}
                  style={{
                    marginTop: 12,
                    height: 8,
                    borderRadius: 999,
                    background: "rgba(15,23,42,0.08)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: `${Math.min(
                        100,
                        (allowance.consumed / allowance.monthlyOperations) * 100,
                      )}%`,
                      borderRadius: 999,
                      background: "#6D28D9",
                    }}
                  />
                </div>
              ) : null)}
            </>
          ) : (
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Usage is unavailable right now.")}</p>
          ))}
        </section>

        {/* MASTER CONTROL */}
        <section className="set-card" data-cc-ai-master-card>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("AI assistance")}</h3>
          <label
            style={{
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
              fontSize: 13,
              color: "var(--ink-primary, #0f172a)",
            }}
          >
            <input
              type="checkbox"
              checked={draft?.aiEnabled ?? false}
              disabled={!draft || status === "saving"}
              title={expansionCopy.text(!draft ? "Your AI settings are still loading." : undefined)}
              onChange={(e) =>
                draft && setDraft({ ...draft, aiEnabled: e.target.checked })
              }
              data-cc-ai-master-toggle
            />
            <span>
              <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Enable AI assistance in this workspace")}</strong>
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, display: "block", marginTop: 2 }}>{expansionCopy.text("Turning this off stops every AI-assisted feature immediately — enforcement is server-side on each request, not just in this page.")}</span>
            </span>
          </label>
        </section>

        {/* AVAILABLE FEATURES — launched personal features only. */}
        <section className="set-card" data-cc-ai-features-card>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Available features")}</h3>
          <div style={{ display: "grid", gap: 10 }}>
            {expansionCopy.text(LAUNCHED_PERSONAL_AI_FEATURES.map((f) => (
              <label
                key={f.key}
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  fontSize: 13,
                  color: "var(--ink-primary, #0f172a)",
                  opacity: draft?.aiEnabled ? 1 : 0.55,
                }}
                data-cc-ai-feature={f.key}
              >
                <input
                  type="checkbox"
                  checked={Boolean(draft?.[f.key])}
                  disabled={!draft || !draft.aiEnabled || status === "saving"}
                  title={
                    expansionCopy.text(draft && !draft.aiEnabled
                      ? "Turn on AI assistance above to choose features."
                      : undefined)
                  }
                  onChange={(e) =>
                    draft && setDraft({ ...draft, [f.key]: e.target.checked })
                  }
                  aria-describedby={`ai-feature-${f.key}`}
                />
                <span>
                  <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(f.label)}</strong>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    id={`ai-feature-${f.key}`}
                    style={{ ...muted, display: "block", marginTop: 2 }}
                  >
                    {expansionCopy.text(f.description)}
                  </span>
                </span>
              </label>
            )))}
          </div>
        </section>

        {/* REVIEW ASSISTANCE — Team reviewer operations only. Advisory: the
            copilot never records a decision, changes evidence or creates
            criteria; the PUT route still enforces OWNER/ADMIN and the plan. */}
        {expansionCopy.text(showReviewerCopilot ? (
          <section className="set-card" data-cc-ai-review-assistance-card>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Review assistance")}</h3>
            <label
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                fontSize: 13,
                color: "var(--ink-primary, #0f172a)",
                opacity: draft?.aiEnabled ? 1 : 0.55,
              }}
              data-cc-ai-feature={TEAM_REVIEWER_COPILOT_FEATURE.key}
            >
              <input
                type="checkbox"
                checked={Boolean(draft?.reviewerCopilotEnabled)}
                disabled={
                  !draft ||
                  !draft.aiEnabled ||
                  status === "saving" ||
                  planLocked.has(TEAM_REVIEWER_COPILOT_FEATURE.key)
                }
                title={
                  expansionCopy.text(planLocked.has(TEAM_REVIEWER_COPILOT_FEATURE.key)
                    ? AI_SWITCH_NOT_INCLUDED_COPY
                    : draft && !draft.aiEnabled
                      ? "Turn on AI assistance above to choose features."
                      : undefined)
                }
                onChange={(e) =>
                  draft && setDraft({ ...draft, reviewerCopilotEnabled: e.target.checked })
                }
                aria-describedby="ai-feature-reviewerCopilotEnabled"
              />
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(TEAM_REVIEWER_COPILOT_FEATURE.label)}</strong>
                {expansionCopy.text(planLocked.has(TEAM_REVIEWER_COPILOT_FEATURE.key) ? (
                  <>
                    {expansionCopy.text(" ")}
                    <Badge tone="neutral" data-cc-ai-plan-locked>
                      {expansionCopy.text(AI_SWITCH_NOT_INCLUDED_COPY)}
                    </Badge>
                  </>
                ) : null)}
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  id="ai-feature-reviewerCopilotEnabled"
                  style={{ ...muted, display: "block", marginTop: 2 }}
                >
                  {expansionCopy.text(TEAM_REVIEWER_COPILOT_FEATURE.description)}{expansionCopy.text(" ")}
                  {expansionCopy.text(TEAM_REVIEWER_COPILOT_FEATURE.disclosure)}
                </span>
              </span>
            </label>
          </section>
        ) : null)}

        {/* DATA USE SUMMARY */}
        <section className="set-card" data-cc-ai-data-use-card>
          <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("How AI uses your data")}</h3>
          <ul style={{ ...muted, margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            <li>{expansionCopy.text("These features use metadata only — never your evidence files.")}</li>
            <li>{expansionCopy.text("AI output is advisory only. It never determines authenticity, truth, or admissibility, and never blocks capture, reports, or verification.")}</li>
            <li>{expansionCopy.text("Each feature runs only when you have it enabled here.")}</li>
          </ul>
          <div className="mt-3">
            <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              href="/trust-center/ai-disclosure"
              style={{
                fontSize: 13,
                color: "var(--ink-primary, #0f172a)",
                fontWeight: 600,
                textDecoration: "underline",
              }}
              data-cc-ai-transparency-link
            >{expansionCopy.text("Review AI transparency and subprocessors →")}</Link>
          </div>
        </section>

        <div>
          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            variant="secondary"
            onClick={() => void save()}
            loading={status === "saving"}
            disabled={status === "saving" || !dirty}
            disabledReason={!dirty ? "There are no changes to save." : undefined}
            data-cc-ai-save
          >{expansionCopy.text("Save changes")}</Button>
        </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ORGANIZATION views — governance (edit) and member (read-only summary).
// ---------------------------------------------------------------------------

const GOVERNANCE_TOGGLES: Array<{ key: keyof Policy; label: string; hint: string }> = [
  { key: "supportChatEnabled", label: "Support assistant", hint: "Product + evidence-operations assistant (metadata only)." },
  { key: "captureAssistanceEnabled", label: "Capture assistance", hint: "Advisory completeness review during capture." },
  { key: "evidenceCategorizationEnabled", label: "Evidence categorization", hint: "Metadata-based advisory categorization." },
  { key: "semanticSearchEnabled", label: "Semantic search", hint: "Embeddings-based retrieval (derived text; opt-in)." },
  { key: "contentIntelligenceEnabled", label: "Content intelligence", hint: "Derived-text processing (OCR/transcripts) by AI." },
  { key: "caseCopilotEnabled", label: "Case Copilot", hint: "Case preparation assistance with validated citations." },
  { key: "reviewerCopilotEnabled", label: "Reviewer Copilot", hint: "Review preparation; never makes the decision." },
  { key: "rawContentProcessingAllowed", label: "Raw content processing", hint: "Allow raw bytes to purpose-specific extractors." },
  { key: "ocrAllowed", label: "OCR", hint: "Document text extraction." },
  { key: "transcriptionAllowed", label: "Transcription", hint: "Audio/video transcription." },
  { key: "embeddingsAllowed", label: "Embeddings", hint: "Vector embeddings of derived text." },
];

function OrgAiView({
  mode,
  draft,
  setDraft,
  envelopeState,
  usage,
  planLocked,
  status,
  message,
  dirty,
  onSave,
  onReload,
}: {
  mode: "org-governance" | "org-readonly";
  draft: Policy | null;
  setDraft: (p: Policy) => void;
  envelopeState: PolicyEnvelope | null;
  usage: Usage | null;
  /** B6-F-22 / B6-F-46 — paid switches the workspace plan does not include. */
  planLocked: ReadonlySet<string>;
  status: string;
  message: string | null;
  dirty: boolean;
  onSave: () => Promise<void>;
  onReload: () => Promise<void>;
}) {
  const expansionCopy = useExpansionCopy();
  const canEdit = mode === "org-governance";
  const usd = (micros: string) => `$${(Number(micros) / 1_000_000).toFixed(2)}`;

  return (
      <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
        /*
         * `minmax(0, 1fr)` rather than the default implicit `auto` track.
         *
         * An `auto` track sizes to the largest MIN-CONTENT among its items, and
         * one item here — the live capability status table — has a min-content
         * of 808px. At 390px that stretched the single track to 808px and every
         * sibling card with it: measured, the container was 298px wide while
         * its track was 807px, so all seven cards rendered at 808px and clipped.
         *
         * The page did not scroll horizontally, which is what made this read as
         * missing text rather than as an overflow.
         *
         * `minmax(0, …)` lets the track shrink below its content; the table then
         * scrolls inside its own box (below) instead of widening the page.
         */
        style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, maxWidth: 860 }}
        data-cc-ai-org={mode}
      >
        {expansionCopy.text(envelopeState?.assistance ? (
          <AiStatusRow
            status={envelopeState.assistance.status}
            enabled={envelopeState.assistance.enabled}
            reason={envelopeState.assistance.reason ?? null}
            allowanceResetsAtUtc={envelopeState.assistance.allowanceResetsAtUtc ?? null}
            workspaceKind="ORGANIZATION"
            canManage={canEdit}
          />
        ) : null)}
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, maxWidth: 720 }}>
          {expansionCopy.text(canEdit
            ? "Organization-level AI policy for this workspace. Disabling a capability immediately prevents backend provider calls — enforcement is server-side. AI stays advisory: it never determines truth, authenticity, or admissibility."
            : "Your organization's AI policy for this workspace. These settings are managed by your organization's workspace admins.")}
        </p>
        {expansionCopy.text(message ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border px-3 py-2 text-[12px]"
            style={{
              borderColor: "rgba(15,23,42,0.15)",
              background: "var(--surface-card, #ffffff)",
              color: "var(--ink-primary, #0f172a)",
            }}
          >
            {expansionCopy.text(message)}
            {expansionCopy.text(status === "conflict" ? (
              <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                variant="ghost"
                size="sm"
                onClick={() => void onReload()}
                style={{ marginLeft: 8 }}
              >{expansionCopy.text("Reload latest")}</Button>
            ) : null)}
          </div>
        ) : null)}

        {expansionCopy.text(draft ? (
          <>
            <section className="set-card" data-cc-ai-org-master>
              <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Master AI policy")}</h3>
              {expansionCopy.text(canEdit ? (
                <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  style={{
                    display: "flex",
                    gap: 10,
                    alignItems: "center",
                    fontSize: 13,
                    fontWeight: 600,
                    color: "var(--ink-primary, #0f172a)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={draft.aiEnabled}
                    disabled={status === "saving"}
                    onChange={(e) =>
                      setDraft({ ...draft, aiEnabled: e.target.checked })
                    }
                  />{expansionCopy.text("AI capabilities may run in this workspace (per the policy below)")}</label>
              ) : (
                <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, display: "flex", alignItems: "center", gap: 8 }}>{expansionCopy.text("AI in this workspace is")}{expansionCopy.text(" ")}
                  <Badge tone={draft.aiEnabled ? "verified" : "neutral"} subtle>
                    {expansionCopy.text(draft.aiEnabled ? "Enabled" : "Disabled")}
                  </Badge>
                  <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("— managed by your organization.")}</span>
                </p>
              ))}
            </section>

            <section className="set-card" data-cc-ai-org-capabilities>
              <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Capabilities & data classes")}</h3>
              <div style={{ display: "grid", gap: 8, opacity: draft.aiEnabled ? 1 : 0.55 }}>
                {expansionCopy.text(GOVERNANCE_TOGGLES.map(({ key, label, hint }) => {
                  /*
                   * B6-F-22 / B6-F-46 — a paid switch the plan does not include
                   * cannot be switched ON (the server refuses with
                   * ENTITLEMENT_REQUIRED). One the row already holds stays
                   * operable so it can be turned off.
                   */
                  const locked = planLocked.has(key) && envelopeState?.policy[key] !== true;
                  return canEdit ? (
                    <label
                      key={key}
                      data-cc-ai-plan-locked={locked ? key : undefined}
                      style={{
                        display: "flex",
                        gap: 10,
                        alignItems: "flex-start",
                        fontSize: 13,
                        color: "var(--ink-primary, #0f172a)",
                      }}
                    >
                      <input
                        type="checkbox"
                        disabled={locked || !draft.aiEnabled || status === "saving"}
                        title={
                          expansionCopy.text(locked
                            ? AI_SWITCH_NOT_INCLUDED_COPY
                            : !draft.aiEnabled
                              ? "Turn on AI assistance above to choose this."
                              : undefined)
                        }
                        checked={locked ? false : Boolean(draft[key])}
                        onChange={(e) =>
                          setDraft({ ...draft, [key]: e.target.checked })
                        }
                      />
                      <span>
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ fontWeight: 600 }}>{expansionCopy.text(label)}</span>
                        <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, display: "block" }}>
                          {expansionCopy.text(locked ? AI_SWITCH_NOT_INCLUDED_COPY : hint)}
                        </span>
                      </span>
                    </label>
                  ) : (
                    <div
                      key={key}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 10,
                        fontSize: 13,
                        color: "var(--ink-primary, #0f172a)",
                      }}
                    >
                      <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text(label)}</span>
                      <Badge tone={draft[key] && !locked ? "verified" : "neutral"} subtle>
                        {expansionCopy.text(locked ? AI_SWITCH_NOT_INCLUDED_COPY : draft[key] ? "Enabled" : "Disabled")}
                      </Badge>
                    </div>
                  );
                }))}
              </div>
            </section>

            {expansionCopy.text(canEdit ? (
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                  variant="secondary"
                  onClick={() => void onSave()}
                  loading={status === "saving"}
                  disabled={status === "saving" || !dirty}
                  disabledReason={!dirty ? "There are no changes to save." : undefined}
                  data-cc-ai-org-save
                >{expansionCopy.text("Save AI policy")}</Button>
                <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("Policy version ")}{expansionCopy.text(envelopeState?.version ?? 1)}
                  {expansionCopy.text(envelopeState?.lastModifiedAtUtc
                    ? ` · last changed ${formatUserDateTime(envelopeState.lastModifiedAtUtc)}`
                    : "")}
                </span>
              </div>
            ) : null)}
          </>
        ) : (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted} aria-live="polite">{expansionCopy.text("Loading policy…")}</p>
        ))}

        {/* Usage & governance counters — an ORGANIZATION admin surface
            (cost visibility is a governance duty here, unlike the personal
            assistance page). */}
        {/* CONTEXT AUTHORITY (2026-09-03) — the members are guarded too.
            `usage` being present did not mean `usage.monthly` was: a 200 whose
            body lacked the counters read `undefined.operations` and took the
            whole Enterprise pane down to the 500 boundary. A missing counter is
            a missing number, not a broken page. */}
        {expansionCopy.text(canEdit && usage?.monthly && usage?.daily ? (
          <section className="set-card" data-cc-ai-org-usage>
            <h3 data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Usage & governance")}</h3>
            {expansionCopy.text(usage.ledgerAvailable === false ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={muted}>{expansionCopy.text("The durable usage ledger is not active in this environment yet.")}</p>
            ) : null)}
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 13 }}>
              <div>
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("This month (")}{usage.monthUtc}{expansionCopy.text(")")}</strong>
                <div style={muted}>
                  {usage.monthly.operations}{expansionCopy.text(" operations · ")}{expansionCopy.text(usd(usage.monthly.costUsdMicros))}
                </div>
              </div>
              <div>
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Today (")}{usage.dayUtc}{expansionCopy.text(")")}</strong>
                <div style={muted}>
                  {usage.daily.operations}{expansionCopy.text(" operations · ")}{expansionCopy.text(usd(usage.daily.costUsdMicros))}
                </div>
              </div>
              <div>
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Copilot runs")}</strong>
                <div style={muted}>{usage.copilotRuns}</div>
              </div>
              <div>
                <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Blocked claims")}</strong>
                <div style={muted}>{usage.blockedProhibitedClaims}</div>
              </div>
            </div>
            <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ ...muted, marginTop: 8 }}>{expansionCopy.text("No prompts or evidence content are stored or shown here.")}</p>
          </section>
        ) : null)}

        {/* Runtime capability disclosure — governance/audit surface for
            org admins only. Personal users never see this table. */}
        {expansionCopy.text(canEdit ? (
          <div
            data-cc-ai-org-disclosure
            /*
             * A wide table scrolls inside its own container rather than making
             * the page wide. It is a governance/audit grid with a fixed set of
             * columns that do not usefully collapse, so letting it scroll is
             * the honest answer — the alternative is either clipping it or
             * reflowing an audit table into something harder to read.
             */
            style={{ minInlineSize: 0, overflowX: "auto" }}
          >
            <AiCapabilityStatusTable />
          </div>
        ) : null)}

        <div>
          <Link data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            href="/trust-center/ai-disclosure"
            style={{
              fontSize: 13,
              color: "var(--ink-primary, #0f172a)",
              fontWeight: 600,
              textDecoration: "underline",
            }}
            data-cc-ai-transparency-link
          >{expansionCopy.text("Review AI transparency and subprocessors →")}</Link>
        </div>
      </div>
  );
}
