"use client";
import { useBusinessCopy as useExpansionCopy } from "../../lib/business-copy/use-business-copy";

/**
 * PHASE 13 — organization membership lifecycle (the reversible half).
 *
 *   POST /v1/orgs/:id/members/:memberId/suspend
 *   POST /v1/orgs/:id/members/:memberId/restore
 *
 * Both routes have existed since ARCH-004 and had no product surface: the
 * only membership control the console offered was DELETE, so "pause this
 * person's access" was performed as "remove and re-invite", which destroyed
 * the history. These are the controls that make the reversible transition
 * reachable.
 *
 * Contract, read from services/api/src/routes/organizations.routes.ts:1740:
 *
 *   body      { reason?: string(1..400), expectedGeneration?: int }
 *   200       { membershipId, status, generation, changed }
 *   403       caller is not ORG_ADMIN+, or an ORG_OWNER target acted on by a
 *             non-owner
 *   404       membership not found
 *   409       self-action · last ORG_OWNER · STALE_MEMBERSHIP_GENERATION ·
 *             ILLEGAL_MEMBERSHIP_TRANSITION
 *
 * Suspension is destructive (it revokes live sessions), so it requires an
 * explicit confirmation step AND a typed reason before the request leaves.
 * Restore is reversible and goes straight through.
 *
 * STATE: the roster projects the membership lifecycle (NEW-031), so this
 * component offers ONLY the transition that applies to the row's current
 * status — Suspend for ACTIVE, Restore for SUSPENDED, neither for REVOKED.
 * The server's ILLEGAL_MEMBERSHIP_TRANSITION conflict is still handled, but it
 * is now a RACE (someone else changed the row) rather than the normal way to
 * discover which button does anything.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "../ui/Button";
import { apiFetch } from "../../lib/api";
// The ONE timestamp authority for the web app. Formatting a date inline here
// would use the browser's own locale and zone, which is how two people looking
// at the same suspension read two different dates — and it is what
// `timestamp-policy.contract.test.ts` refuses outside `lib/date`.
import { formatUserDate } from "../../lib/date";
import { toSafeUserError } from "../../lib/feedback/toSafeUserError";

type Action = "suspend" | "restore";

const MAX_REASON = 400;

export interface OrgMemberLifecycleControlsProps {
  orgId: string;
  membershipId: string;
  /** Display name / email — used in confirmation + announcement copy. */
  memberLabel: string;
  /** ORG_ADMIN+ projection from GET /v1/orgs/:id (callerRole). */
  canManage: boolean;
  /** The route refuses self-action with a 409; the control says so first. */
  isSelf: boolean;
  /** The membership's CURRENT lifecycle state, from the roster projection. */
  status: "ACTIVE" | "SUSPENDED" | "REVOKED";
  /**
   * PV-DIS-003 — the two roles that decide the route's owner rule: an
   * ORG_OWNER membership may only be suspended or restored by an owner. Known
   * here, the control is disabled with that reason instead of offered and then
   * refused with a 403.
   */
  targetRole?: string | null;
  callerRole?: string | null;
  suspendedAtUtc?: string | null;
  suspensionReason?: string | null;
  revokedAtUtc?: string | null;
  revocationReason?: string | null;
  /** Re-reads the roster. Never a local mutation. */
  onChanged: () => void | Promise<void>;
}

function denialCopy(err: unknown, action: Action): string {
  const e = err as { statusCode?: number; code?: string };
  const status = typeof e.statusCode === "number" ? e.statusCode : 0;
  const code = typeof e.code === "string" ? e.code : "";

  if (status === 403) {
    return "You don't have permission to change this member's status. Organization admins can suspend and restore members; only an owner can act on another owner.";
  }
  if (status === 404) {
    return "That membership no longer exists. The roster has been reloaded.";
  }
  if (code === "STALE_MEMBERSHIP_GENERATION") {
    return "This membership changed while you were looking at it. The roster has been reloaded — review it and try again.";
  }
  if (code === "ILLEGAL_MEMBERSHIP_TRANSITION") {
    return action === "suspend"
      ? "This membership is not active, so it cannot be suspended."
      : "This membership is not suspended, so there is nothing to restore.";
  }
  if (code === "OWNERSHIP_TRANSFER_REQUIRED") {
    return "This person owns a workspace of the organization. Transfer that workspace's ownership first.";
  }
  if (code === "WORKSPACE_SEAT_LIMIT_REACHED" || code === "COLLABORATION_TEAM_CAPACITY_REACHED") {
    return "A workspace this person returns to has no seat or group place left. Free one, then restore again.";
  }
  if (status === 409) {
    return "That change isn't allowed: you cannot change your own membership, and the last remaining owner cannot be suspended.";
  }
  // >= 500 and anything unexpected — bounded, sanitized, never a raw body.
  return toSafeUserError(err, {
    message:
      action === "suspend"
        ? "Could not suspend this member. Nothing was changed."
        : "Could not restore this member. Nothing was changed.",
  }).message;
}

export function OrgMemberLifecycleControls({
  orgId,
  membershipId,
  memberLabel,
  canManage,
  isSelf,
  status,
  targetRole = null,
  callerRole = null,
  suspendedAtUtc = null,
  suspensionReason = null,
  revokedAtUtc = null,
  revocationReason = null,
  onChanged,
}: OrgMemberLifecycleControlsProps) {
  const expansionCopy = useExpansionCopy();
  const [busy, setBusy] = useState<Action | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Stale-response protection: a response is applied only when it belongs to
  // the newest request AND the component is still mounted.
  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(
    async (action: Action) => {
      const trimmed = reason.trim();
      if (action === "suspend") {
        if (trimmed.length === 0) {
          setValidationError("Give a reason — it is recorded on the audit event.");
          return;
        }
        if (trimmed.length > MAX_REASON) {
          setValidationError(`Keep the reason under ${MAX_REASON} characters.`);
          return;
        }
      }
      setValidationError(null);
      setError(null);
      setNotice(null);
      setBusy(action);
      const seq = ++seqRef.current;

      try {
        await apiFetch(`/v1/orgs/${orgId}/members/${membershipId}/${action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            action === "suspend" && trimmed ? { reason: trimmed } : {},
          ),
        });
        if (!mountedRef.current || seq !== seqRef.current) return;
        setConfirming(false);
        setReason("");
        setNotice(
          action === "suspend"
            ? `${memberLabel} is suspended. Their access to this organization's workspaces is paused, and sessions signed in through this organization's single sign-on end; their own account and Personal Space are not affected.`
            : `${memberLabel} is active again, with the workspace access the suspension paused.`,
        );
        await onChanged();
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setError(denialCopy(err, action));
        const e = err as { statusCode?: number; code?: string };
        if (e.statusCode === 404 || e.code === "STALE_MEMBERSHIP_GENERATION") {
          await onChanged();
        }
      } finally {
        if (mountedRef.current && seq === seqRef.current) setBusy(null);
      }
    },
    [reason, orgId, membershipId, memberLabel, onChanged],
  );

  const ownerTargetLocked =
    canManage && !isSelf && targetRole === "ORG_OWNER" && callerRole !== "ORG_OWNER";
  const disabled = !canManage || isSelf || ownerTargetLocked || busy !== null;
  // The one reason in force, so each disabled button names it
  // (aria-describedby) rather than sitting next to it.
  const reasonId = !canManage
    ? `member-lifecycle-forbidden-${membershipId}`
    : isSelf
      ? `member-lifecycle-self-${membershipId}`
      : ownerTargetLocked
        ? `member-lifecycle-owner-${membershipId}`
        : undefined;

  /**
   * Which transition the CURRENT state admits.
   *
   * REVOKED offers neither transition here.
   *
   * PRO-T2-03 — this is a SERVER rule as well as a product one:
   * `restoreOrganizationMembership` admits `SUSPENDED -> ACTIVE` only, and the
   * restore route answers 409 `ILLEGAL_MEMBERSHIP_TRANSITION` for a REVOKED
   * row. A membership that ended (the person left, or was removed) comes back
   * only through a new invitation the person accepts. An API deployed before
   * that rule still permitted `REVOKED -> ACTIVE`; the control was never
   * offered for it here either.
   */
  const canSuspend = status === "ACTIVE";
  const canRestore = status === "SUSPENDED";

  return (
    <div data-business-ui={expansionCopy.locale === "de" ? "de" : undefined} data-german-expansion={expansionCopy.locale === "de" ? "de" : undefined}
      data-org-member-lifecycle={membershipId}
      aria-busy={busy !== null}
      style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}
    >
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {expansionCopy.text(canSuspend ? (
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled || confirming}
          loading={busy === "suspend"}
          onClick={() => {
            setError(null);
            setNotice(null);
            setValidationError(null);
            setConfirming(true);
          }}
          data-action="suspend-org-member"
          data-testid={`member-suspend-${membershipId}`}
          aria-label={expansionCopy.text(`Suspend ${memberLabel}`)}
          aria-describedby={reasonId}
        >{expansionCopy.text("Suspend…")}</Button>
        ) : null)}
        {expansionCopy.text(canRestore ? (
        <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled}
          loading={busy === "restore"}
          onClick={() => void run("restore")}
          data-action="restore-org-member"
          data-testid={`member-restore-${membershipId}`}
          aria-label={expansionCopy.text(`Restore ${memberLabel}`)}
          aria-describedby={reasonId}
        >{expansionCopy.text("Restore")}</Button>
        ) : null)}
      </div>

      {/* Why no transition is offered, said plainly rather than left blank. */}
      {expansionCopy.text(status === "REVOKED" ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          data-state="revoked-terminal"
          style={{ margin: 0, fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}
        >{expansionCopy.text("This membership was revoked")}{expansionCopy.text(revokedAtUtc ? ` on ${formatUserDate(revokedAtUtc)}` : "")}
          {expansionCopy.text(revocationReason ? ` — ${revocationReason}` : "")}{expansionCopy.text(". Revoking is final; invite the person again to restore access.")}</p>
      ) : null)}
      {expansionCopy.text(status === "SUSPENDED" && (suspendedAtUtc || suspensionReason) ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
          data-state="suspended-detail"
          style={{ margin: 0, fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}
        >{expansionCopy.text("Suspended")}{expansionCopy.text(suspendedAtUtc ? ` on ${formatUserDate(suspendedAtUtc)}` : "")}
          {expansionCopy.text(suspensionReason ? ` — ${suspensionReason}` : "")}{expansionCopy.text(".")}</p>
      ) : null)}

      {expansionCopy.text(!canManage ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={`member-lifecycle-forbidden-${membershipId}`} data-state="forbidden" style={{ margin: 0, fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}>{expansionCopy.text("You don't have permission to change member status.")}</p>
      ) : null)}
      {expansionCopy.text(canManage && isSelf ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={`member-lifecycle-self-${membershipId}`} data-state="self-action-blocked" style={{ margin: 0, fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}>{expansionCopy.text("You can't change your own membership status.")}</p>
      ) : null)}
      {expansionCopy.text(ownerTargetLocked ? (
        <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} id={`member-lifecycle-owner-${membershipId}`} data-state="owner-target-blocked" style={{ margin: 0, fontSize: 12, color: "var(--ink-muted, #94a3b8)" }}>{expansionCopy.text("Only an owner can suspend or restore another owner.")}</p>
      ) : null)}

      {/* Explicit confirmation step — the request does not leave until the
          operator confirms AND supplies a reason. */}
      {expansionCopy.text(confirming ? (
        <div
          data-org-member-suspend-confirm={membershipId}
          style={{
            marginTop: 4,
            padding: "10px 12px",
            border: "1px solid var(--border-default, rgba(15,23,42,0.14))",
            borderRadius: 10,
            background: "var(--surface-card, #ffffff)",
            maxWidth: 420,
          }}
        >
          <p data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined} style={{ margin: 0, fontSize: 12.5, color: "var(--ink-secondary, #475569)" }}>{expansionCopy.text("Suspend ")}<strong>{memberLabel}</strong>{expansionCopy.text("? Their organization access and their access to this organization's workspaces stop immediately, and sessions signed in through this organization's single sign-on end. Their own account and Personal Space are not affected. The membership and its history are kept, and restoring it returns the workspace access this suspension paused.")}</p>
          <label data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
            htmlFor={`suspend-reason-${membershipId}`}
            style={{ display: "block", marginTop: 8, fontSize: 12, fontWeight: 600, color: "var(--ink-secondary, #475569)" }}
          >{expansionCopy.text("Reason (recorded on the audit event)")}</label>
          <input
            id={`suspend-reason-${membershipId}`}
            type="text"
            value={reason}
            maxLength={MAX_REASON}
            onChange={(e) => {
              setReason(e.target.value);
              if (validationError) setValidationError(null);
            }}
            disabled={busy !== null}
            data-testid={`member-suspend-reason-${membershipId}`}
            aria-invalid={validationError ? true : undefined}
            style={{
              marginTop: 4,
              width: "100%",
              minHeight: 34,
              padding: "0 10px",
              fontSize: 13,
              border: "1px solid var(--border-default, rgba(15,23,42,0.14))",
              borderRadius: 8,
              background: "var(--surface-card, #ffffff)",
              color: "var(--ink-primary, #0f172a)",
            }}
          />
          {expansionCopy.text(validationError ? (
            <p
              data-state="invalid"
              style={{ margin: "6px 0 0", fontSize: 12, color: "var(--status-risk-fg, #991b1b)" }}
            >
              {validationError}
            </p>
          ) : null)}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              variant="destructive"
              size="sm"
              loading={busy === "suspend"}
              disabled={busy !== null}
              onClick={() => void run("suspend")}
              data-action="confirm-suspend-org-member"
              data-testid={`member-suspend-confirm-${membershipId}`}
            >{expansionCopy.text("Confirm suspension")}</Button>
            <Button data-owned-german-copy={expansionCopy.locale === "de" ? "true" : undefined}
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => {
                setConfirming(false);
                setReason("");
                setValidationError(null);
              }}
              data-action="cancel-suspend-org-member"
            >{expansionCopy.text("Keep active")}</Button>
          </div>
        </div>
      ) : null)}

      {/* One announcement region for both outcomes. */}
      <div
        role="status"
        aria-live="polite"
        data-org-member-lifecycle-status={membershipId}
        style={{ fontSize: 12, color: error ? "var(--status-risk-fg, #991b1b)" : "var(--ink-secondary, #475569)" }}
      >
        {expansionCopy.text(busy === "suspend"
          ? "Suspending…"
          : busy === "restore"
            ? "Restoring…"
            : error
              ? error
              : notice
                ? notice
                : "")}
      </div>
    </div>
  );
}

export default OrgMemberLifecycleControls;
