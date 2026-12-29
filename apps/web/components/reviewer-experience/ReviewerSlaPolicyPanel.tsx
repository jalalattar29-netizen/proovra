"use client";
import { monitoringLabel } from "../../lib/monitoring-option-copy";
import {useClosureCopy} from "../../lib/closure-copy/use-closure-copy";
import { AppStatusText } from "../app-primitives/AppStatusText";

/**
 * TEAM-SPEC §2 item 9 / §3 — the reviewer SLA policy, as a shared panel.
 *
 * The only UI for `/v1/reviewer-ops/sla-policy` lived on the Enterprise-only
 * `/governance/policy` page, which 404'd for every Team workspace while the
 * API served the policy (read: REVIEW_TASKS_AND_QUEUES; write: the same plus
 * `governance.policy.manage` and a step-up) to any entitled workspace. This
 * panel is the reviewer half of that page, mounted in Review settings
 * (`/review/settings`); the Governance page is unchanged.
 *
 * Who sees what:
 *   - every member who can open Review settings reads the effective policy;
 *   - the edit form (and Save) is offered only when the viewer's role holds
 *     `governance.policy.manage` — the permission the API enforces. The API
 *     refuses everyone else regardless; this only avoids offering a control
 *     that would always be refused.
 *
 * Same contract as the Governance page: POST with `overrides` / `flags`,
 * step-up via `useStepUpAction`.
 *
 * TEAM-UI-SPEC §1 (round 3) — three app-panel cards inside ONE form; the
 * form footer carries the only primary (Save policy) beside a secondary Reset
 * that discards unsaved edits. Fields are app-field-label + app-input.
 */

import { germanFactors, germanSaveHint } from "../../lib/reviewer-workspace/german-policy-copy";
import { useCallback, useEffect, useState } from "react";
import {
  REVIEW_ACTIONS_WITHOUT_STEP_UP,
  reviewStepUpAlwaysOn,
  reviewStepUpFlagGoverns,
  stepUpAcceptedFactorPhrase,
  stepUpFactorKindsFor,
} from "@proovra/shared";

import { apiFetch } from "../../lib/api";
import { formatUserDateTime } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";
import { saveFailureMessage } from "../../lib/feedback/save-failure";
import "./review-surfaces.css";
import {
  StepUpModal,
  isStepUpCancelled,
  stepUpCancelMessage,
  stepUpEnrollmentHref,
  useStepUpAction,
} from "../identity-security/StepUpModal";

type PolicyHours = {
  assignmentHours: number;
  firstReviewHours: number;
  completionHours: number;
  escalationHours: number;
  dueSoonHours: number;
};

type PolicyEnvelope = {
  policy: PolicyHours;
  sources: {
    template: Partial<PolicyHours>;
    workspace: Partial<PolicyHours>;
    env: Partial<PolicyHours>;
  };
};

type Flags = {
  requireStepUpForApprove: boolean;
  requireStepUpForReject: boolean;
  requireStepUpForEscalationResolve: boolean;
  requireStepUpForBulk: boolean;
  reviewerInactivityHours: number | null;
  // Review remediation 2026-11-27 — explicit Review policies (BEHAVIOUR-SPEC §2, §3, §6).
  reviewRequiresIndependentApproval?: boolean;
  reviewRequiresTeamPlacement?: boolean;
  reviewRequiresCompleteCoding?: boolean;
  /** Read-only: when complete-coding enforcement was turned on (reviews started after it are enforced). */
  reviewRequiresCompleteCodingSince?: string | null;
};

type StepUpFlagKey = "requireStepUpForApprove" | "requireStepUpForReject" | "requireStepUpForEscalationResolve" | "requireStepUpForBulk";

type ReviewPolicyKey = "reviewRequiresIndependentApproval" | "reviewRequiresTeamPlacement" | "reviewRequiresCompleteCoding";

/** The three Review policies, each with what it does in plain words. */
const REVIEW_POLICY_FIELDS: ReadonlyArray<{ key: ReviewPolicyKey; label: string; help: string }> = [
  {
    key: "reviewRequiresIndependentApproval",
    label: "Every review needs an independent second decision",
    help: "When on, a reviewer's approval or rejection is recorded as the first decision and stays pending until a different reviewer confirms it. When off, one reviewer's decision finalizes the review unless an escalation, a legal hold or a redaction requires a second decision.",
  },
  {
    key: "reviewRequiresTeamPlacement",
    label: "Reviewers must be placed in a Collaboration Team",
    help: "When on, only members placed in a Collaboration Team can be assigned, claim or give a second decision on reviews; members who leave their last team release the reviews they hold. When off, every active member with review permission and access to the evidence can review.",
  },
  {
    key: "reviewRequiresCompleteCoding",
    label: "Approving or rejecting requires a complete assessment (applies to reviews started after you turn it on)",
    help: "When on, approve and reject are refused until the required assessment fields are filled. Requesting information is never blocked. Reviews already started before you turn it on are not affected.",
  },
];

/**
 * `version` / `teamId` (T-041, additive): the policy version the panel read,
 * sent back as `expectedVersion` so a save over a newer policy is refused, and
 * the workspace the answer belongs to.
 */
type ApiResponse = {
  policy: PolicyEnvelope;
  flags: Flags;
  version?: number;
  teamId?: string;
  /**
   * 2026-12-01 (§2.1, additive) — what THIS viewer may do and what saving asks
   * of them, computed by the server from the proven (grant-aware) capability
   * set and the same step-up eligibility rule the save enforces.
   */
  viewer?: PolicyViewer;
  /** 2026-12-01 (§2.2, managers only) — members each checkbox would affect. */
  stepUpReadiness?: Partial<Record<StepUpFlagKey, FlagReadiness>> | null;
};

type PolicyViewer = {
  canManage: boolean;
  reason: string | null;
  verification: "factor" | "reauth" | "enroll_required" | "refused";
  acceptedFactors: string[];
  reauthMethods: string[];
  enrollReason: string | null;
};

type FlagReadiness = { affectedMembers: number; withoutAcceptedFactor: number; acceptedFactors: string[] };

/** What the panel holds, always bound to the workspace it was loaded for (T-041). */
type Loaded = {
  teamId: string;
  data: ApiResponse;
  overrides: Partial<PolicyHours>;
  flagDraft: Partial<Flags>;
};

const HOUR_FIELDS: ReadonlyArray<{ key: keyof PolicyHours; label: string; help: string }> = [
  { key: "assignmentHours", label: "Assignment", help: "Time for a new review to get an owner." },
  { key: "firstReviewHours", label: "First review", help: "Time for the first decision once assigned." },
  { key: "completionHours", label: "Completion", help: "Time for the review to finish." },
  { key: "escalationHours", label: "Escalation", help: "Overdue time before an escalation is raised." },
  { key: "dueSoonHours", label: "Due-soon window", help: "How early a review is marked due soon." },
];

/**
 * T-031 / T-035 — each checkbox names exactly what it governs, generated from
 * the same shared table the server gate reads (`reviewStepUpFlagGoverns`), so
 * the copy cannot drift from enforcement.
 */
// Closure 2026-11-29 (UX-02) — short labels under one lead sentence ("Ask for
// a second factor when someone is …"); the exact governed actions stay one
// click away in a disclosure, generated from the same shared table.
// 2026-12-01 (§2.2) — "Approving" also governs upholding ANY decision when
// adjudicating a disagreement (including upholding a rejection); the label
// says so. `action` completes "They will not be able to … until they add one."
const FLAG_FIELDS: ReadonlyArray<{ key: StepUpFlagKey; label: string; action: string; who: string }> = [
  {
    key: "requireStepUpForApprove",
    label: "Approving, or upholding a decision when adjudicating",
    action: "approve reviews or uphold decisions",
    who: "can approve",
  },
  {
    key: "requireStepUpForReject",
    label: "Rejecting, closing, reopening or archiving",
    action: "reject, close, reopen or archive reviews",
    who: "can reject",
  },
  {
    key: "requireStepUpForEscalationResolve",
    label: "Resolving or suppressing an escalation",
    action: "resolve or suppress escalations",
    who: "can resolve escalations",
  },
  { key: "requireStepUpForBulk", label: "Bulk actions", action: "use bulk actions", who: "can use bulk actions" },
];

/** The factors review actions accept (the shared policy; never hand-written). */
const REVIEW_ACCEPTED_FACTORS = stepUpFactorKindsFor("REVIEW_APPROVAL_HIGH_RISK");

const SAVE_NEEDS_FACTOR_REASON = (accepted: ReadonlyArray<string>, reason: string | null) =>
  `${reason === "elevated_session_risk" ? "We noticed unusual sign-in activity, so saving needs a second factor this time. " : "Saving review settings here needs a second factor. "}It accepts ${stepUpAcceptedFactorPhrase(accepted)}. Your changes are kept while you set one up.`;

/** What saving will ask of this viewer, as the server said. */
function saveAsksSentence(viewer: PolicyViewer | undefined): string {
  if (!viewer) return "Saving asks you to confirm it's you.";
  if (viewer.verification === "reauth") {
    return viewer.reauthMethods.includes("password")
      ? "Saving asks you to confirm it's you with your password or a fresh sign-in."
      : "Saving asks you to confirm it's you with a fresh sign-in.";
  }
  if (viewer.verification === "factor") {
    return `Saving asks for a second factor: ${stepUpAcceptedFactorPhrase(viewer.acceptedFactors)}.`;
  }
  return "Saving needs a second factor here.";
}

const READ_ONLY_REASON =
  "You can view these settings. Changing them needs permission to manage this workspace's policy (owners and admins).";

/** Closure 2026-11-29 (S-2) — the server accepts whole hours from 1 to 720. */
const HOURS_MIN = 1;
const HOURS_MAX = 720;
const hoursInvalid = (v: unknown): boolean =>
  v !== undefined && v !== null && !(typeof v === "number" && Number.isInteger(v) && v >= HOURS_MIN && v <= HOURS_MAX);

/**
 * Closure 2026-11-29 (UX-01) — an unsaved policy draft survives the trip to
 * Settings → Security and back (same tab): kept in sessionStorage per
 * workspace, with the policy version it was made against. It is restored only
 * onto that same version; a policy changed meanwhile is never overwritten.
 */
type PolicyDraft = { version: number | null; overrides: Partial<PolicyHours>; flagDraft: Partial<Flags> };
const draftKey = (teamId: string) => `proovra:review-policy-draft:${teamId}`;
function readDraft(teamId: string): PolicyDraft | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(teamId));
    return raw ? (JSON.parse(raw) as PolicyDraft) : null;
  } catch {
    return null;
  }
}
function writeDraft(teamId: string, draft: PolicyDraft | null) {
  try {
    if (draft) window.sessionStorage.setItem(draftKey(teamId), JSON.stringify(draft));
    else window.sessionStorage.removeItem(draftKey(teamId));
  } catch {
    // Storage unavailable: the draft simply is not kept across navigation.
  }
}

export function ReviewerSlaPolicyPanel({
  teamId,
  canEdit: canEditByRole,
}: {
  teamId: string;
  /**
   * The viewer's ROLE holds `governance.policy.manage` in this workspace —
   * only a fallback while the policy loads or for an older API. Once loaded,
   * the server's `viewer.canManage` (grant-aware) decides (§2.1).
   */
  canEdit: boolean;
}) {
  const closureCopy = useClosureCopy();
  /*
   * T-041 (stage B) — EVERYTHING THE PANEL SHOWS AND SAVES IS BOUND TO THE
   * WORKSPACE IT WAS LOADED FOR. After a workspace switch the previous
   * workspace's values are never shown (the binding no longer matches, so the
   * panel reads as loading), a late answer for the old workspace is dropped,
   * and Save is impossible until the new workspace's policy has arrived. A
   * failed load shows the error only, never the previous values.
   */
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ teamId: string; text: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [stale, setStale] = useState(false);
  /** 2026-12-01 — the version the last successful save stored (server readback). */
  const [savedVersion, setSavedVersion] = useState<{ teamId: string; version: number | null } | null>(null);
  const stepUp = useStepUpAction({ teamId });

  const current = loaded && loaded.teamId === teamId ? loaded : null;
  const data = current?.data ?? null;
  // §2.1 — the server's answer wins; the role is a fallback while loading.
  const viewer = data?.viewer;
  const canEdit = viewer ? viewer.canManage : canEditByRole;
  const overrides = current?.overrides ?? {};
  const flagDraft = current?.flagDraft ?? {};
  const errorText = error && error.teamId === teamId ? error.text : null;

  const setOverrides = useCallback(
    (fn: (p: Partial<PolicyHours>) => Partial<PolicyHours>) =>
      setLoaded((l) => (l && l.teamId === teamId ? { ...l, overrides: fn(l.overrides) } : l)),
    [teamId],
  );
  const setFlagDraft = useCallback(
    (fn: (p: Partial<Flags>) => Partial<Flags>) =>
      setLoaded((l) => (l && l.teamId === teamId ? { ...l, flagDraft: fn(l.flagDraft) } : l)),
    [teamId],
  );

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setNotice(null);
    setStale(false);
    apiFetch(`/v1/reviewer-ops/sla-policy?teamId=${encodeURIComponent(teamId)}`, { method: "GET" })
      .then((r: ApiResponse) => {
        if (cancelled) return;
        const kept = readDraft(teamId);
        const version = typeof r.version === "number" ? r.version : null;
        if (kept && kept.version === version) {
          setLoaded({ teamId, data: r, overrides: kept.overrides ?? {}, flagDraft: kept.flagDraft ?? {} });
          setNotice("Your unsaved changes were kept. Review them and save.");
        } else {
          if (kept) {
            writeDraft(teamId, null);
            setNotice("The policy changed while you were away, so your unsaved changes were not applied.");
          }
          setLoaded({ teamId, data: r, overrides: r.policy.sources.workspace ?? {}, flagDraft: {} });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // 2026-12-01 (§2.1) — a suspended or expired membership, or a plan
        // without Review, is refused by the server; say why instead of a
        // generic failure (nothing here can be changed until that is fixed).
        const code = (err as { code?: string } | null)?.code;
        const text =
          code === "REVIEW_ACTOR_BLOCKED"
            ? "You can't open Review settings in this workspace right now: your membership here isn't active. Ask a workspace owner."
            : toSafeUserError(err, { message: "Could not load the review SLA policy." }).message;
        setError({ teamId, text });
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, attempt]);

  /*
   * 2026-12-01 — WHAT SAVING ASKS IS THE SERVER'S ANSWER. The client used to
   * read `hasMfa` (any active factor, passkeys included), which disagreed with
   * the save: a passkey-only owner was offered a Save the server refused, and
   * an owner without a factor was sent to enrol although a fresh
   * reauthentication is accepted. `viewer.verification` is computed by the
   * same rule the step-up start and spend apply. Only `enroll_required` turns
   * Save into the enrolment continuation; a viewer the server did not describe
   * (older API) gets an ordinary Save and the server decides.
   */
  const needsFactor = canEdit && viewer?.verification === "enroll_required";

  // A factor set up in another tab (or on the way back from Settings) is
  // noticed when this page is shown again: re-read the server's answer.
  useEffect(() => {
    if (!needsFactor) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        apiFetch(`/v1/reviewer-ops/sla-policy?teamId=${encodeURIComponent(teamId)}`, { method: "GET" })
          .then((r: ApiResponse) => {
            setLoaded((l) => (l && l.teamId === teamId && r.viewer ? { ...l, data: { ...l.data, viewer: r.viewer } } : l));
          })
          .catch(() => undefined);
      }
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [needsFactor, teamId]);

  const save = useCallback(async () => {
    if (!canEdit || !current || needsFactor) return;
    if (HOUR_FIELDS.some((f) => hoursInvalid((current.overrides as Record<string, unknown>)[f.key]))) return;
    const boundTeamId = current.teamId;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const clean: Record<string, number> = {};
      // Team experience 2026-11-29 — a blank field goes back to the default:
      // it is named in clearOverrides so a stored override is removed (it used
      // to be dropped, and the saved value came back after "saved").
      const cleared: string[] = [];
      for (const f of HOUR_FIELDS) {
        const v = (current.overrides as Record<string, unknown>)[f.key];
        if (typeof v === "number" && Number.isFinite(v) && v > 0) clean[f.key] = Math.floor(v);
        else cleared.push(f.key);
      }
      const res = (await stepUp.runStepUpAction((stepUpHeaders) =>
        apiFetch("/v1/reviewer-ops/sla-policy", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            // The workspace this panel was loaded for, named explicitly: the
            // server refuses a mismatch with the active workspace (T-042).
            "x-proovra-workspace-id": boundTeamId,
            ...(stepUpHeaders ?? {}),
          },
          body: JSON.stringify({
            teamId: boundTeamId,
            // Required by the server (2026-12-01): a save is always made
            // against the version this page read, never last-writer-wins.
            expectedVersion: typeof current.data.version === "number" ? current.data.version : 0,
            overrides: Object.keys(clean).length > 0 ? clean : undefined,
            clearOverrides: cleared.length > 0 ? cleared : undefined,
            flags: Object.keys(current.flagDraft).length > 0 ? current.flagDraft : undefined,
          }),
        }),
      )) as ApiResponse;
      // 2026-12-01 — show what the SERVER now stores: read it back (the
      // save's own answer is the fallback), so saved values are never the
      // draft echoed back.
      let readback: ApiResponse = res;
      try {
        const r = (await apiFetch(`/v1/reviewer-ops/sla-policy?teamId=${encodeURIComponent(boundTeamId)}`, {
          method: "GET",
        })) as ApiResponse;
        if (r && r.policy) readback = r;
      } catch {
        readback = { ...res, viewer: current.data.viewer, stepUpReadiness: current.data.stepUpReadiness };
      }
      setLoaded((l) =>
        l && l.teamId === boundTeamId
          ? { teamId: boundTeamId, data: readback, overrides: readback.policy.sources.workspace ?? {}, flagDraft: {} }
          : l,
      );
      writeDraft(boundTeamId, null);
      setSavedVersion({ teamId: boundTeamId, version: typeof readback.version === "number" ? readback.version : null });
      setNotice("Review settings saved.");
    } catch (err) {
      if (isStepUpCancelled(err)) {
        const text = stepUpCancelMessage(err, "");
        if (text) setError({ teamId: boundTeamId, text });
        return;
      }
      const code = (err as { code?: string }).code;
      if (
        code === "POLICY_VERSION_CONFLICT" ||
        code === "WORKSPACE_MISMATCH" ||
        code === "POLICY_EXPECTED_VERSION_REQUIRED"
      ) {
        setStale(true);
        setError({
          teamId: boundTeamId,
          text:
            code === "WORKSPACE_MISMATCH"
              ? "This page was showing a different workspace than the one you're working in, so nothing was saved. Reload to see this workspace's policy."
              : code === "POLICY_EXPECTED_VERSION_REQUIRED"
                ? "Nothing was saved because this page didn't know which version of the policy it was changing. Reload, then make your change again."
                : "Someone changed this policy since you opened it, so nothing was saved. Reload to see the current values, then make your change again.",
        });
        return;
      }
      setError({ teamId: boundTeamId, text: saveFailureMessage(err, "settings") });
    } finally {
      setBusy(false);
    }
  }, [canEdit, current, needsFactor, stepUp]);

  const reset = useCallback(() => {
    if (!data) return;
    setOverrides(() => data.policy.sources.workspace ?? {});
    setFlagDraft(() => ({}));
    writeDraft(teamId, null);
    setError(null);
    setNotice(null);
  }, [data, setFlagDraft, setOverrides, teamId]);

  // Closure 2026-11-29 (UX-01) — keep the unsaved draft for the trip to
  // Settings → Security; nothing is kept when there is nothing unsaved.
  useEffect(() => {
    if (!current || !canEdit) return;
    const changed =
      Object.keys(current.flagDraft).length > 0 ||
      JSON.stringify(current.overrides) !== JSON.stringify(current.data.policy.sources.workspace ?? {});
    writeDraft(
      current.teamId,
      changed
        ? { version: typeof current.data.version === "number" ? current.data.version : null, overrides: current.overrides, flagDraft: current.flagDraft }
        : null,
    );
  }, [current, canEdit]);

  if (!data) {
    return (
      <section data-closure-ui={closureCopy.locale} className="app-panel" aria-labelledby="review-sla-policy-title">
        <div className="app-panel__head">
          <h2 className="app-panel__title" id="review-sla-policy-title">{closureCopy.text("Review SLA policy")}</h2>
        </div>
        <div className="app-panel__body">
          {errorText ? (
            <div className="app-alert app-alert--danger" role="alert" data-review-sla-policy-error>
              {closureCopy.text(errorText)}{" "}
              <button
                type="button"
                className="app-secondary-action"
                onClick={() => setAttempt((n) => n + 1)}
              >{closureCopy.text("Retry")}</button>
            </div>
          ) : (
            <p className="app-field-help" data-review-sla-policy-loading>{closureCopy.text("Loading the review SLA policy…")}</p>
          )}
        </div>
      </section>
    );
  }

  const eff = data.policy.policy;
  const flags = data.flags;
  const dirty = Object.keys(flagDraft).length > 0 ||
    JSON.stringify(overrides) !== JSON.stringify(data.policy.sources.workspace ?? {});
  const invalidHours = HOUR_FIELDS.filter((f) => hoursInvalid(overrides[f.key])).map((f) => f.key as string);
  const inactivityInvalid = hoursInvalid(flagDraft.reviewerInactivityHours);
  const enrollHref = stepUpEnrollmentHref("/review/settings?section=policy");
  // Layout fix 3 (2026-12-01): while the "Confirm it's you" dialog is open
  // nothing is being saved yet, so Save must not claim "Saving…".
  const awaitingConfirmation = busy && stepUp.state.kind !== "idle" && stepUp.state.kind !== "retrying";
  // Closure 2026-11-29 (S-3, S-2, UX-01) — Save says why it cannot run now.
  const saveBlockedReason = busy
    ? null
    : !dirty
      ? monitoringLabel("No changes to save.", closureCopy.locale)
      : invalidHours.length > 0 || inactivityInvalid
        ? `Hours must be whole numbers from ${HOURS_MIN} to ${HOURS_MAX}.`
        : null;

  return (
    <>
    <form
      className="review-panel-stack"
      data-review-sla-policy
      data-review-sla-policy-mode={canEdit ? "edit" : "read"}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {errorText ? (
        <div className="app-alert app-alert--danger" role="alert" data-review-sla-policy-save-error>
          {closureCopy.text(errorText)}
          {stale ? (
            <>
              {" "}
              <button type="button" className="app-secondary-action" onClick={() => setAttempt((n) => n + 1)}>{closureCopy.text("Reload")}</button>
            </>
          ) : null}
        </div>
      ) : null}
      {!canEdit && viewer ? (
        <div className="app-alert app-alert--info" role="status" data-review-sla-policy-read-only>
          {closureCopy.locale === "de" ? "Sie können diese Einstellungen ansehen. Änderungen erfordern die Berechtigung zur Verwaltung der Arbeitsbereichsrichtlinie (Inhaber und Administratoren)." : READ_ONLY_REASON}
        </div>
      ) : null}
      {needsFactor ? (
        <div className="app-alert app-alert--warning" role="status" data-review-sla-policy-needs-factor id="review-sla-needs-factor">
          <span>{closureCopy.locale === "de"
            ? (viewer?.enrollReason === "elevated_session_risk"
                ? "Wegen ungewöhnlicher Anmeldeaktivitäten ist diesmal zum Speichern ein zweiter Faktor erforderlich. "
                : "Zum Speichern der Prüfeinstellungen ist ein zweiter Faktor erforderlich. ") +
              "Akzeptiert wird: " + germanFactors(stepUpAcceptedFactorPhrase(viewer?.acceptedFactors ?? [])) +
              ". Ihre Änderungen bleiben während der Einrichtung erhalten."
            : SAVE_NEEDS_FACTOR_REASON(viewer?.acceptedFactors ?? [], viewer?.enrollReason ?? null)}</span>{" "}
          <a href={enrollHref} className="app-secondary-action" data-review-sla-policy-enroll-link>{closureCopy.text("Set up two-factor")}</a>
        </div>
      ) : null}
      {notice ? (
        <div className="app-alert app-alert--ok" role="status">
          {notice}
        </div>
      ) : null}

      <section className="app-panel" aria-labelledby="review-sla-policy-title">
        <div className="app-panel__head">
          <h2 className="app-panel__title" id="review-sla-policy-title">{closureCopy.text("Review SLA policy")}</h2>
        </div>
        <div className="app-panel__body review-panel-stack">
          <p className="app-field-help">
            {canEdit
              ? closureCopy.locale === "de" ? germanSaveHint(saveAsksSentence(viewer)) : closureCopy.text(`Deadlines for reviews in this workspace. Leave a field blank to keep the default. ${saveAsksSentence(viewer)}`)
              : closureCopy.text("Deadlines for reviews in this workspace. Only members who manage the workspace policy can change them.")}
          </p>
          <div className="review-field-grid">
            {HOUR_FIELDS.map((f) =>
              canEdit ? (
                <div key={f.key}>
                  <label className="app-field-label" htmlFor={`review-sla-${f.key}`}>
                    {closureCopy.text(f.label)}{closureCopy.text(" (hours)")}</label>
                  <input
                    id={`review-sla-${f.key}`}
                    type="number"
                    min={1}
                    max={720}
                    className="app-input"
                    value={typeof overrides[f.key] === "number" ? overrides[f.key] : ""}
                    placeholder={String(eff[f.key])}
                    data-review-sla-policy-field={f.key}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === "") {
                        setOverrides((p) => ({ ...p, [f.key]: undefined }));
                        return;
                      }
                      const n = Number(raw);
                      if (Number.isFinite(n)) setOverrides((p) => ({ ...p, [f.key]: n }));
                    }}
                    aria-invalid={invalidHours.includes(f.key) || undefined}
                    aria-describedby={invalidHours.includes(f.key) ? `review-sla-${f.key}-error` : undefined}
                  />
                  {invalidHours.includes(f.key) ? (
                    <p className="app-field-error" id={`review-sla-${f.key}-error`} data-review-sla-policy-field-error={f.key}>{closureCopy.text("Enter whole hours from ")}{HOURS_MIN}{closureCopy.text(" to ")}{HOURS_MAX}{closureCopy.text(", or leave it blank for the default.")}</p>
                  ) : null}
                  <p className="app-field-help" data-review-sla-policy-saved-value={f.key}>
                    {closureCopy.text(f.help)}{closureCopy.text(" Saved: ")}{eff[f.key]}{closureCopy.text(" h.")}</p>
                </div>
              ) : (
                <div key={f.key} data-review-sla-policy-value={f.key}>
                  <span className="app-field-label">{closureCopy.text(f.label)}</span>
                  <span className="app-fact-value">{eff[f.key]}{closureCopy.text(" h")}</span>
                  <p className="app-field-help">{closureCopy.text(f.help)}</p>
                </div>
              ),
            )}
          </div>
        </div>
      </section>

      <section className="app-panel" aria-labelledby="review-sla-stepup-title">
        <div className="app-panel__head">
          <h2 className="app-panel__title" id="review-sla-stepup-title">{closureCopy.text("Step-up rules")}</h2>
        </div>
        <div className="app-panel__body">
          <p className="app-field-help">{closureCopy.text("Ask for a second factor when someone is:")}</p>
          {FLAG_FIELDS.map((f) => {
            const value = flagDraft[f.key] ?? flags[f.key];
            const saved = flags[f.key];
            const changed = flagDraft[f.key] !== undefined && flagDraft[f.key] !== saved;
            // §2.2 — turning a checkbox ON shows who it would stop: primary
            // reauthentication never answers a review action.
            const readiness = data.stepUpReadiness?.[f.key] ?? null;
            const turningOn = changed && value === true;
            const governs = reviewStepUpFlagGoverns(f.key);
            const governsList = (
              <details className="review-disclosure" style={{ margin: "2px 0 8px 1.75rem" }}>
                <summary className="app-field-help">{closureCopy.text("Exactly which actions")}</summary>
                <ul className="app-field-help" data-review-sla-policy-governs={f.key} style={{ margin: "4px 0 0 1.25rem" }}>
                  {governs.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
              </details>
            );
            return canEdit ? (
              <div key={f.key}>
                <label className="review-check-row">
                  <input
                    type="checkbox"
                    className="app-checkbox"
                    checked={value}
                    // Closure 2026-11-29 (UX-01) — editable without a factor:
                    // saving asks for one, and the draft is kept while the
                    // person sets it up (the server still requires step-up).
                    data-review-sla-policy-flag-input={f.key}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFlagDraft((p) => ({ ...p, [f.key]: checked }));
                    }}
                  />
                  <span>{closureCopy.text(f.label)}</span>
                  {changed ? (
                    <span className="app-field-help" data-review-sla-policy-flag-saved={f.key} style={{ margin: "0 0 0 6px" }}>{closureCopy.text("(unsaved; saved: ")}{saved ? closureCopy.text("On") : closureCopy.text("Off")}{closureCopy.text(")")}</span>
                  ) : null}
                </label>
                {turningOn && readiness && readiness.withoutAcceptedFactor > 0 ? (
                  <p
                    className="app-field-help"
                    role="status"
                    data-review-sla-policy-readiness={f.key}
                    style={{ margin: "2px 0 4px 1.75rem", color: "var(--app-warning-text, #92400e)" }}
                  >
                    {closureCopy.locale === "de"
                      ? `${readiness.withoutAcceptedFactor} von ${readiness.affectedMembers} berechtigten Mitgliedern können diese Aktionen erst ausführen, wenn sie einen zugelassenen zweiten Faktor eingerichtet haben (${germanFactors(stepUpAcceptedFactorPhrase(readiness.acceptedFactors))}). Sie können die Einstellungen trotzdem speichern.`
                      : closureCopy.text(`${readiness.withoutAcceptedFactor} of ${readiness.affectedMembers} members who ${f.who} ${
                      readiness.withoutAcceptedFactor === 1 ? "has" : "have"
                    } no accepted second factor (${stepUpAcceptedFactorPhrase(readiness.acceptedFactors)}). They will not be able to ${f.action} until they add one. Saving is not blocked.`)}
                  </p>
                ) : null}
                {governsList}
              </div>
            ) : (
              <div key={f.key}>
                <div className="review-check-row" data-review-sla-policy-flag={f.key}>
                  <span>{closureCopy.text(f.label)}{closureCopy.text(":")}</span>
                  <AppStatusText tone={value ? "green" : "slate"}>{value ? closureCopy.text("On") : closureCopy.text("Off")}</AppStatusText>
                </div>
                {governsList}
              </div>
            );
          })}
          <p className="app-field-help" style={{ margin: "8px 0 4px" }} data-review-sla-policy-accepted-factors>{closureCopy.locale === "de"
              ? "Für diese Aktionen wird als zweiter Faktor akzeptiert: " + germanFactors(stepUpAcceptedFactorPhrase(
                  data.stepUpReadiness?.requireStepUpForApprove?.acceptedFactors ?? REVIEW_ACCEPTED_FACTORS,
                )) + ". Ein Passwort oder eine erneute Anmeldung reicht dafür nicht aus."
              : <>{closureCopy.text("For these actions a second factor means")}{" "}
            {stepUpAcceptedFactorPhrase(
              data.stepUpReadiness?.requireStepUpForApprove?.acceptedFactors ?? REVIEW_ACCEPTED_FACTORS,
            )}{closureCopy.text(". A password or a fresh sign-in is not accepted instead.")}</>}</p>
          <details className="review-disclosure" data-review-sla-policy-always-on>
            <summary className="app-field-help">{closureCopy.text("Rules that always apply, and actions that never ask")}</summary>
            <p className="app-field-help" style={{ marginBottom: 2 }}>{closureCopy.text("These always apply, whatever is selected here:")}</p>
            <ul className="app-field-help" style={{ margin: "0 0 8px 1.5rem" }}>
              {reviewStepUpAlwaysOn(viewer?.verification).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="app-field-help" style={{ marginBottom: 2 }}>{closureCopy.text("These never ask for a second factor:")}</p>
            <ul className="app-field-help" style={{ margin: "0 0 0 1.5rem" }} data-review-sla-policy-never>
              {REVIEW_ACTIONS_WITHOUT_STEP_UP.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        </div>
      </section>

      <section className="app-panel" aria-labelledby="review-policy-title" data-review-policy-section>
        <div className="app-panel__head">
          <h2 className="app-panel__title" id="review-policy-title">{closureCopy.text("Review policy")}</h2>
        </div>
        <div className="app-panel__body">
          <p className="app-field-help">{closureCopy.text("Rules every review in this workspace follows. They change who may decide, never past decisions.")}</p>
          {REVIEW_POLICY_FIELDS.map((f) => {
            const value = Boolean(flagDraft[f.key] ?? flags[f.key] ?? false);
            const helpId = `review-policy-${f.key}-help`;
            const since =
              f.key === "reviewRequiresCompleteCoding" && flags.reviewRequiresCompleteCoding && flags.reviewRequiresCompleteCodingSince
                ? ` On since ${formatUserDateTime(flags.reviewRequiresCompleteCodingSince)}.`
                : "";
            return canEdit ? (
              <div key={f.key}>
                <label className="review-check-row">
                  <input
                    type="checkbox"
                    className="app-checkbox"
                    checked={value}
                    aria-describedby={helpId}
                    data-review-policy-flag-input={f.key}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFlagDraft((p) => ({ ...p, [f.key]: checked }));
                    }}
                  />
                  <span>{closureCopy.text(f.label)}</span>
                </label>
                <p id={helpId} className="app-field-help" style={{ margin: "2px 0 8px 1.5rem" }}>
                  {closureCopy.text(f.help)}
                  {since}
                </p>
              </div>
            ) : (
              <div key={f.key}>
                <div className="review-check-row" data-review-policy-flag={f.key}>
                  <span>{closureCopy.text(f.label)}{closureCopy.text(":")}</span>
                  <AppStatusText tone={value ? "green" : "slate"}>{value ? closureCopy.text("On") : closureCopy.text("Off")}</AppStatusText>
                </div>
                <p className="app-field-help" style={{ margin: "2px 0 8px 1.5rem" }}>
                  {closureCopy.text(f.help)}
                  {since}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="app-panel" aria-labelledby="review-sla-inactivity-title">
        <div className="app-panel__head">
          <h2 className="app-panel__title" id="review-sla-inactivity-title">{closureCopy.text("Reviewer inactivity")}</h2>
        </div>
        <div className="app-panel__body">
          {canEdit ? (
            <div className="review-field-grid">
              <div>
                <label className="app-field-label" htmlFor="review-sla-inactivity">{closureCopy.text("Reminder after (hours)")}</label>
                <input
                  id="review-sla-inactivity"
                  type="number"
                  min={1}
                  max={720}
                  className="app-input"
                  aria-label={closureCopy.text("Reviewer inactivity threshold in hours")}
                  value={flagDraft.reviewerInactivityHours ?? flags.reviewerInactivityHours ?? ""}
                  placeholder={closureCopy.text("Off")}
                  onChange={(e) => {
                    const n = e.target.value === "" ? null : Number(e.target.value);
                    setFlagDraft((p: Partial<Flags>) => ({
                      ...p,
                      reviewerInactivityHours: n === null || Number.isFinite(n) ? n : undefined,
                    }));
                  }}
                  aria-invalid={inactivityInvalid || undefined}
                />
                {inactivityInvalid ? (
                  <p className="app-field-error" data-review-sla-policy-field-error="reviewerInactivityHours">{closureCopy.text("Enter whole hours from ")}{HOURS_MIN}{closureCopy.text(" to ")}{HOURS_MAX}{closureCopy.text(", or leave it blank to turn reminders off.")}</p>
                ) : null}
                <p className="app-field-help">{closureCopy.text("When set, a reminder is raised if an assigned reviewer has not touched a review for this long.")}</p>
              </div>
            </div>
          ) : (
            <p className="app-field-help">
              {flags.reviewerInactivityHours
                ? closureCopy.text(`Reminder after ${flags.reviewerInactivityHours} h without activity.`)
                : closureCopy.text("Off.")}
            </p>
          )}
        </div>
      </section>

      {canEdit ? (
        <div className="review-panel__actions" data-review-sla-policy-actions>
          <button
            type="button"
            className="app-secondary-action"
            onClick={reset}
            disabled={busy || !dirty}
            data-review-sla-policy-reset
          >{closureCopy.text("Reset")}</button>
          {needsFactor && dirty && !saveBlockedReason ? (
            // Closure 2026-11-29 (UX-01) — the continuation, not a dead Save:
            // the draft is kept, the person sets up a factor and comes back.
            <a href={enrollHref} className="app-primary-action" data-review-sla-policy-save data-review-sla-policy-save-needs-factor>{closureCopy.text("Set up two-factor to save")}</a>
          ) : (
            <button
              type="submit"
              className="app-primary-action"
              disabled={busy || saveBlockedReason !== null}
              aria-busy={busy || undefined}
              title={saveBlockedReason ?? undefined}
              aria-describedby={saveBlockedReason ? "review-sla-save-reason" : undefined}
              data-disabled-reason={saveBlockedReason ?? undefined}
              data-review-sla-policy-save
            >
              {busy ? (awaitingConfirmation ? closureCopy.text("Waiting for confirmation…") : closureCopy.text("Saving…")) : closureCopy.text("Save policy")}
            </button>
          )}
          {saveBlockedReason ? (
            <span id="review-sla-save-reason" className="app-field-help" data-review-sla-policy-save-reason style={{ margin: 0 }}>
              {saveBlockedReason}
            </span>
          ) : null}
          {/* 2026-12-01 — draft vs stored, stated plainly. */}
          <span className="app-field-help" role="status" data-review-sla-policy-draft-state={dirty ? "unsaved" : "saved"} style={{ margin: 0 }}>
            {dirty
              ? closureCopy.text("Unsaved changes")
              : savedVersion && savedVersion.teamId === teamId
                ? closureCopy.text("Saved. Showing the stored values.")
                : closureCopy.text("No unsaved changes. Showing the stored values.")}
          </span>
        </div>
      ) : null}
    </form>
    {/* Outside the form: a submit inside the step-up dialog must not bubble
        (through the portal) into the policy form. */}
    <StepUpModal control={stepUp} />
    </>
  );
}

export default ReviewerSlaPolicyPanel;
