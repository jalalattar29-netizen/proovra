"use client";
import { useBusinessCopy as useExpansionCopy } from "../../../../../lib/business-copy/use-business-copy";

/**
 * Phase 2.2 — Team member offboarding dialog.
 *
 * Replaces the bare `window.confirm("Remove this member from the workspace?")`
 * (read-only audit P0) with a real dialog that:
 *
 *   1. Calls `GET /v1/teams/:id/members/:memberId/removal-impact` to
 *      surface EXACTLY which records the member owns (so the operator
 *      knows what they are about to re-assign).
 *   2. If `impact.requiresTransfer` is true, blocks "Remove" until a
 *      transfer target is picked. If no eligible ADMIN+ members exist,
 *      the dialog explains the gap rather than silently failing with
 *      a 409 toast after the click.
 *   3. Calls `DELETE /v1/teams/:id/members/:memberId` with
 *      `transferToUserId` so the backend transactionally re-assigns
 *      ownership atomically with the removal (Phase 2.1 backend).
 *
 * Hard rules (re-stated from Phase 2.1 backend):
 *   - Never orphan owned evidence or cases.
 *   - Never reveal the email of a non-ADMIN+ member to a non-ADMIN+
 *     requester (the impact endpoint is ADMIN+ gated, so eligible
 *     emails are safe to surface here — but we still treat them as
 *     workspace-internal and do not log them).
 *   - Never call DELETE without an explicit operator click.
 *   - Backend is authoritative: even if a stale UI passes a bad
 *     transferToUserId, the DELETE returns 400 INVALID_TRANSFER_TARGET
 *     and we surface that.
 */

import { AppListbox } from "../../../../../components/app-primitives/AppListbox";
import { identifierLabel } from "@proovra/shared";
import { toSafeUserError } from "../../../../../lib/feedback/toSafeUserError";
import { isRankInsufficient, RANK_INSUFFICIENT_MESSAGE } from "./WorkspaceMembersPanel";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Modal } from "../../../../../components/cases-experience/matter-modals/Modal";
import { Button } from "../../../../../components/ui";
import { apiFetch } from "../../../../../lib/api";
import {
  StepUpModal,
  useStepUpAction,
} from "../../../../../components/identity-security/StepUpModal";
import { captureException } from "../../../../../lib/sentry";

type RemovalImpactResponse = {
  member: {
    memberId: string;
    userId: string;
    role: string;
  };
  impact: {
    ownedEvidence: number;
    ownedCases: number;
    /** Older API name for ACTIVE case assignments (= `caseAssignments`). */
    openAssignments: number;
    /**
     * Team remediation T-101 — what the removal releases, counted with the
     * release's own predicates. Absent on an older API.
     */
    caseAssignments?: number;
    heldReviews?: number;
    heldReviewsInProgress?: number;
    heldEscalations?: number;
    restrictedCaseGrants?: number;
    heldWork?: Record<string, number>;
    requiresTransfer: boolean;
  };
  eligibleTransferTargets: Array<{
    memberId: string;
    userId: string;
    email: string | null;
    displayName: string | null;
    role: string;
  }>;
};

export type MemberRemovalDialogProps = {
  open: boolean;
  teamId: string;
  member: {
    /**
     * `TeamMember.id` (the row PK), NOT `userId`. The Fastify routes
     * `/v1/teams/:id/members/:memberId(/removal-impact)` look up by
     * `TeamMember.id`. Passing `userId` here would return 404.
     */
    memberId: string;
    userId: string;
    label: string;
    role: string;
  } | null;
  onCancel: () => void;
  /**
   * Called after the DELETE succeeds. The parent should refresh its
   * local member list and surface a success toast — this component
   * does NOT mutate parent state.
   */
  onRemoved: (args: { transferToUserId: string | null }) => void;
};

export function MemberRemovalDialog({
  open,
  teamId,
  member,
  onCancel,
  onRemoved,
}: MemberRemovalDialogProps) {
  const expansionCopy = useExpansionCopy();
  const [loading, setLoading] = useState(false);
  const [impact, setImpact] = useState<RemovalImpactResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [transferToUserId, setTransferToUserId] = useState<string>("");
  // Members audit SEC-08 — their reviewer shares and external-review grants
  // end with the membership unless the owner keeps them working.
  const [keepShareGrants, setKeepShareGrants] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Reset state every time the dialog opens for a new member. Without
  // this, switching from member A to member B without unmounting would
  // briefly render A's impact under B's name.
  useEffect(() => {
    if (!open) return;
    setImpact(null);
    setLoadError(null);
    setTransferToUserId("");
    setSubmitError(null);
  }, [open, member?.memberId]);

  useEffect(() => {
    if (!open || !teamId || !member?.memberId) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const data = (await apiFetch(
          `/v1/teams/${teamId}/members/${member.memberId}/removal-impact`,
        )) as RemovalImpactResponse;
        if (cancelled) return;
        setImpact(data);
      } catch (err) {
        if (cancelled) return;
        const e = err as { statusCode?: number; message?: string };
        captureException(err, {
          feature: "team_member_remove_impact",
          teamId,
          memberId: member.memberId,
        });
        if (isRankInsufficient(err)) {
          setLoadError(RANK_INSUFFICIENT_MESSAGE);
        } else if (e.statusCode === 403) {
          setLoadError(
            "You don't have permission to view this member's removal impact.",
          );
        } else if (e.statusCode === 404) {
          setLoadError(
            "This member is no longer in the workspace — refresh the page.",
          );
        } else {
          setLoadError(
            toSafeUserError(e, { message: "Failed to load removal impact. Try again." }).message,
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();

    return () => {
      cancelled = true;
    };
  }, [open, teamId, member?.memberId]);

  const requiresTransfer = impact?.impact.requiresTransfer === true;
  const hasEligibleTargets =
    (impact?.eligibleTransferTargets?.length ?? 0) > 0;

  // Submit is allowed when:
  //   - impact has loaded
  //   - if transfer is required, a target is selected
  //   - we're not already submitting
  const canSubmit = useMemo(() => {
    if (!impact || submitting) return false;
    if (requiresTransfer) {
      if (!hasEligibleTargets) return false;
      if (!transferToUserId) return false;
    }
    return true;
  }, [impact, submitting, requiresTransfer, hasEligibleTargets, transferToUserId]);

  const stepUp = useStepUpAction({ teamId: teamId ?? null });

  const handleConfirm = useCallback(async () => {
    if (!teamId || !member?.memberId || !canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const body =
        (requiresTransfer && transferToUserId) || keepShareGrants
          ? {
              ...(requiresTransfer && transferToUserId ? { transferToUserId } : {}),
              ...(keepShareGrants ? { transferShareGrantsToOwner: true } : {}),
            }
          : undefined;
      // Removing access needs a fresh step-up (members audit ROLE-01); the
      // shared modal runs the challenge and the request is retried with it.
      await stepUp.runStepUpAction((headers) =>
        apiFetch(`/v1/teams/${teamId}/members/${member.memberId}`, {
          method: "DELETE",
          headers: {
            ...(body ? { "Content-Type": "application/json" } : {}),
            ...(headers ?? {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      );
      onRemoved({ transferToUserId: transferToUserId || null });
    } catch (err) {
      const e = err as {
        statusCode?: number;
        code?: string;
        message?: string;
      };
      captureException(err, {
        feature: "team_member_remove",
        teamId,
        memberId: member.memberId,
      });
      // Backend is authoritative — surface its codes verbatim so the
      // operator sees what the server told us, not a generic toast.
      // NEW-RG-26-1 — the engine's own in-transaction refusal says the same.
      if (e.code === "TRANSFER_TARGET_REQUIRED" || e.code === "owned_records_handover_required") {
        // PRO-T1-03 — the server is the rule: records reached this member
        // after the preview (or an older API counted differently), so the
        // transfer selector is shown now instead of a sentence pointing at a
        // control that is not there.
        setImpact((prev) =>
          prev ? { ...prev, impact: { ...prev.impact, requiresTransfer: true } } : prev,
        );
        setSubmitError(
          "This member still owns active records. Pick a transfer target above before removing.",
        );
      } else if (e.code === "INVALID_TRANSFER_TARGET") {
        setSubmitError(
          "That transfer target isn't eligible anymore — refresh and try again.",
        );
      } else if (isRankInsufficient(e)) {
        // TEAM MEMBERSHIP (2026-11-23) — a peer ADMIN cannot remove an ADMIN.
        setSubmitError(RANK_INSUFFICIENT_MESSAGE);
      } else if (e.statusCode === 403 && !e.code) {
        setSubmitError(
          "You don't have permission to remove members from this workspace.",
        );
      } else {
        setSubmitError(toSafeUserError(e, { message: "Failed to remove member." }).message);
      }
    } finally {
      setSubmitting(false);
    }
  }, [
    teamId,
    member?.memberId,
    canSubmit,
    requiresTransfer,
    transferToUserId,
    keepShareGrants,
    onRemoved,
    stepUp,
  ]);

  if (!member) return null;

  return (
    <>
    <StepUpModal control={stepUp} />
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onCancel();
      }}
      title={expansionCopy.text(`Remove ${member.label}`)}
      description={expansionCopy.text(`Confirm removal of ${member.label} from this workspace. Their owned records may need to be transferred first.`)}
      testid="team-member-removal"
      dismissDisabled={submitting}
      footer={
        <>
          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            variant="secondary"
            onClick={onCancel}
            disabled={submitting}
            data-member-removal-cancel
          >{expansionCopy.text("Cancel")}</Button>
          <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            onClick={() => void handleConfirm()}
            disabled={!canSubmit}
            data-member-removal-confirm
          >
            {expansionCopy.text(submitting ? "Removing…" : "Remove member")}
          </Button>
        </>
      }
    >
      <div data-member-removal-body>
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          style={{
            margin: "0 0 12px",
            fontSize: 14,
          }}
        >{expansionCopy.text("You're about to remove")}{expansionCopy.text(" ")}
          <strong data-member-removal-target>{member.label}</strong>{expansionCopy.text(" (")}<span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ opacity: 0.85 }}>{expansionCopy.text(identifierLabel(member.role))}</span>{expansionCopy.text(") from the workspace.")}</p>

        {expansionCopy.text(loading ? (
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            style={{ margin: 0, opacity: 0.75, fontSize: 13 }}
            data-member-removal-loading
          >{expansionCopy.text("Checking what they own in this workspace…")}</p>
        ) : null)}

        {expansionCopy.text(loadError ? (
          <p
            style={{
              margin: 0,
              padding: "10px 12px",
              background: "rgba(220, 70, 70, 0.08)",
              border: "1px solid rgba(220, 70, 70, 0.25)",
              borderRadius: 8,
              fontSize: 13,
            }}
            data-member-removal-load-error
          >
            {loadError}
          </p>
        ) : null)}

        {!loading && !loadError && impact ? (
          <>
            <div
              data-member-removal-impact
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: 8,
                margin: "0 0 14px",
              }}
            >
              <ImpactStat
                label={expansionCopy.text("Evidence owned")}
                value={impact.impact.ownedEvidence}
                testid="member-removal-impact-evidence"
                tone={impact.impact.ownedEvidence > 0 ? "warn" : "neutral"}
              />
              <ImpactStat
                label={expansionCopy.text("Cases owned")}
                value={impact.impact.ownedCases}
                testid="member-removal-impact-cases"
                tone={impact.impact.ownedCases > 0 ? "warn" : "neutral"}
              />
              {expansionCopy.text(typeof impact.impact.heldReviews === "number" ? (
                <ImpactStat
                  label={expansionCopy.text("Reviews held")}
                  value={impact.impact.heldReviews}
                  detail={
                    (impact.impact.heldReviewsInProgress ?? 0) > 0
                      ? `${impact.impact.heldReviewsInProgress} in progress`
                      : undefined
                  }
                  testid="member-removal-impact-reviews"
                  tone={impact.impact.heldReviews > 0 ? "warn" : "neutral"}
                />
              ) : null)}
              {expansionCopy.text(typeof impact.impact.heldEscalations === "number" ? (
                <ImpactStat
                  label={expansionCopy.text("Escalations held")}
                  value={impact.impact.heldEscalations}
                  testid="member-removal-impact-escalations"
                  tone={impact.impact.heldEscalations > 0 ? "warn" : "neutral"}
                />
              ) : null)}
              <ImpactStat
                label={expansionCopy.text("Case assignments")}
                value={impact.impact.caseAssignments ?? impact.impact.openAssignments}
                testid="member-removal-impact-assignments"
                tone="neutral"
              />
              {expansionCopy.text(typeof impact.impact.restrictedCaseGrants === "number" ? (
                <ImpactStat
                  label={expansionCopy.text("Restricted-case access")}
                  value={impact.impact.restrictedCaseGrants}
                  testid="member-removal-impact-grants"
                  tone="neutral"
                />
              ) : null)}
            </div>

            {expansionCopy.text(typeof impact.impact.heldReviews === "number" ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                style={{ margin: "0 0 12px", fontSize: 13 }}
                data-member-removal-release-summary
              >
                {expansionCopy.text(describeRemovalRelease(impact.impact))}
              </p>
            ) : null)}

            {requiresTransfer ? (
              hasEligibleTargets ? (
                <div data-member-removal-transfer-section>
                  <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    htmlFor="member-removal-transfer-target"
                    style={{
                      display: "block",
                      fontSize: 13,
                      fontWeight: 600,
                      marginBottom: 6,
                    }}
                  >{expansionCopy.text("Transfer ownership to")}</label>
                  <AppListbox
                    id="member-removal-transfer-target"
                    value={transferToUserId}
                    placeholder={expansionCopy.text("Choose an admin to receive these records…")}
                    options={impact.eligibleTransferTargets.map((t) => {
                      const label =
                        t.displayName?.trim() ||
                        t.email ||
                        `User ${t.userId.slice(0, 8)}`;
                      return { value: t.userId, label: `${label} (${identifierLabel(t.role)})` };
                    })}
                    onChange={setTransferToUserId}
                    disabled={submitting}
                    triggerProps={{ "data-member-removal-transfer-select": "" }} wrapValue={expansionCopy.locale === "de"}
                  />
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                    style={{
                      margin: "8px 0 0",
                      fontSize: 12,
                      opacity: 0.7,
                    }}
                  >{expansionCopy.text("Only ADMIN-or-OWNER members are eligible. Ownership transfer happens atomically with the removal — no record will be orphaned.")}</p>
                </div>
              ) : (
                <div
                  data-member-removal-no-targets
                  style={{
                    padding: "10px 12px",
                    background: "#FFF6E5",
                    border: "1px solid rgba(168,102,18,0.17)",
                    color: "#A86612",
                    borderRadius: 8,
                    fontSize: 13,
                  }}
                >
                  <strong data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Removal blocked — no eligible transfer target.")}</strong>
                  <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: "6px 0 0" }}>{expansionCopy.text("This member owns active records but the workspace has no other ADMIN or OWNER to receive them. Promote another member to ADMIN first, then re-open this dialog.")}</p>
                </div>
              )
            ) : (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                style={{
                  margin: 0,
                  fontSize: 13,
                  opacity: 0.85,
                }}
                data-member-removal-no-transfer
              >{expansionCopy.text("This member doesn't own any active evidence or cases in this workspace. Removing them won't transfer any ownership.")}</p>
            )}

            <label
              style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "12px 0 0", fontSize: 13 }}
              data-member-removal-keep-shares
            >
              <input
                type="checkbox"
                checked={keepShareGrants}
                onChange={(e) => setKeepShareGrants(e.target.checked)}
              />
              <span data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}>{expansionCopy.text("Keep the reviewer shares and external review invitations they created working, by transferring them to the workspace owner. Otherwise they stop working when this member is removed.")}</span>
            </label>

            {expansionCopy.text(submitError ? (
              <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
                style={{
                  margin: "12px 0 0",
                  padding: "10px 12px",
                  background: "rgba(220, 70, 70, 0.08)",
                  border: "1px solid rgba(220, 70, 70, 0.25)",
                  borderRadius: 8,
                  fontSize: 13,
                }}
                data-member-removal-submit-error
              >
                {expansionCopy.text(submitError)}
              </p>
            ) : null)}
          </>
        ) : null}
      </div>
    </Modal>
    </>
  );
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * T-101 — what removing this person does to what they hold, in one sentence,
 * from the extended removal-impact counts.
 */
export function describeRemovalRelease(impact: RemovalImpactResponse["impact"]): string {
  const reviews = impact.heldReviews ?? 0;
  const inProgress = impact.heldReviewsInProgress ?? 0;
  const escalations = impact.heldEscalations ?? 0;
  const cases = impact.caseAssignments ?? impact.openAssignments ?? 0;
  const grants = impact.restrictedCaseGrants ?? 0;
  const parts: string[] = [];
  if (reviews > 0) {
    parts.push(
      `${plural(reviews, "review", "reviews")} they hold will go back to the queue (${inProgress} ${inProgress === 1 ? "was" : "were"} in progress)`,
    );
  }
  if (escalations > 0) parts.push(`${plural(escalations, "escalation", "escalations")} will be unassigned`);
  if (cases > 0) parts.push(`${plural(cases, "case assignment", "case assignments")} will end`);
  if (grants > 0) parts.push(`their access to ${plural(grants, "restricted case", "restricted cases")} will end`);
  if (parts.length === 0) {
    return "They hold no reviews, escalations, case assignments or restricted-case access here.";
  }
  const sentence = `When they are removed, ${parts.join(", ")}.`;
  return sentence;
}

function ImpactStat({
  label,
  value,
  detail,
  testid,
  tone,
}: {
  label: string;
  value: number;
  /** A short qualifier under the figure (e.g. "2 in progress"). */
  detail?: string;
  testid: string;
  tone: "neutral" | "warn";
}) {
  const expansionCopy = useExpansionCopy();
  const palette =
    tone === "warn"
      ? {
          border: "1px solid rgba(168,102,18,0.17)",
          background: "#FFF6E5",
        }
      : {
          border: "1px solid rgba(15,23,42,0.06)",
          background: "rgba(255,255,255,0.70)",
        };
  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-testid={testid}
      style={{
        ...palette,
        padding: "10px 12px",
        borderRadius: 8,
      }}
    >
      <div
        style={{
          fontSize: 11,
          opacity: 0.7,
          textTransform: "uppercase",
          letterSpacing: 0.5,
        }}
      >
        {label}
      </div>
      <div
        style={{
          marginTop: 4,
          fontSize: 18,
          fontWeight: 700,
          fontVariantNumeric: "tabular-nums",
        }}
        data-impact-value
      >
        {value}
      </div>
      {expansionCopy.text(detail ? (
        <div style={{ fontSize: 12, opacity: 0.8 }} data-impact-detail>
          {detail}
        </div>
      ) : null)}
    </div>
  );
}
